# Lenore Password Manager — Design & Threat Model

Status: approved design; phases 1–4 implemented; phase 6 design revised (Chrome-like overlay suggestions and save/update prompt), awaiting approval.
Scope of v1: built-in, local-only password manager. No sync, no network calls, no telemetry.

## 0. Approved amendments folded into this document

1. **Import over an existing vault** requires the current vault to be unlocked and authenticated
   with its own key, saves that current vault to a separate timestamped encrypted file, and asks the
   user to confirm before replacing the active vault. If the current vault is damaged, a copy of it
   is kept and the only backup is never overwritten silently (§4.5).
2. **After changing the master password**, the backup is re-created under the new password without
   ever leaving the user with no valid copy. The UI tells the user that older exports still use the
   old password (§4.4).
3. **Test hooks and test certificate handling are excluded from production builds at compile time**
   (not merely disabled by an environment variable). A production-build check proves their absence
   (§8, §10).
4. Master-password creation, unlock and change happen in a dedicated sandboxed window with its own
   minimal preload, sender role, strict CSP and navigation guard. The main shell never receives the
   master password (§2).
5. There is **no `vault:reveal`** channel in v1. Passwords are write-only from the shell's point
   of view (§5).
6. Autofill sends the expected origin with the fill message; the page preload checks it matches
   `location.origin`, top frame only, immediately before filling (§6).
7. Backup is only replaced by a vault that passes authentication; restore flow included; refuse to
   create a new vault if a backup exists; encrypted export/import included in v1 (§4).
8. File size and KDF parameter limits are validated before any key derivation; derivation runs
   asynchronously so the browser does not freeze (§3).
9. No reliance on mode `0600` on Windows; protection is encryption plus Windows per-user profile
   ACLs (§4.7).
10. Windows clipboard history/cloud-clipboard exclusion is attempted with registered formats and
    verified after writing; if it cannot be verified the UI warns explicitly (§7).
11. Phase 2 proves Argon2id loads and derives in a locally packaged build (no publish/install);
    otherwise scrypt is used (§3).
12. Real-app tests with fake data cover wrong origins, iframes, navigation during fill, locking and
    crash recovery (§10).
13. **Phase 6 revised (Chrome-like autofill and save prompt):** a trusted native overlay (role
    `vault-overlay`, own preload, never receives passwords) shows saved usernames when the user
    focuses a login field on an HTTPS top frame, and offers Unlock when the vault is locked;
    clicking a username is the only fill trigger. After a trusted top-frame login submission, the
    overlay offers Save / Update / Not now / Never for this site. Origin comes only from the
    sending WebContents; HTTPS and top frame only; script-generated events are ignored; captured
    passwords live only in main memory for at most 60 s and are zeroed on decision, expiry, lock,
    tab close or quit; overlay rows and buttons ignore clicks for 500 ms after appearing or moving;
    new page→main and overlay→main channels are one-way and never return vault data (§5.1, §6).

## 1. Principles

- Data stays local. Vault code has no network APIs.
- The master password is never stored, logged, included in errors or crash reports, or written to
  plain temporary files.
- Use platform cryptography only: AES-256-GCM and Argon2id (or scrypt fallback) from vetted
  libraries. No custom crypto.
- Keys and decrypted vault state live only in the main process. Renderer pages never reach the vault.
- Locked on restart, inactivity, Windows lock-screen, suspend, and manual lock.

## 2. Master password: dedicated sandboxed auth window

Creation, unlock, restore, import and change-master happen in a small modal child `BrowserWindow`,
not in the main shell. The shell never receives the master password.

- Own bundled document `vault-auth.html` and own minimal preload `src/preload/vaultAuthPreload.ts`
  exposing only `window.vaultAuth`: `status`, `create`, `unlock`, `changeMaster`,
  `restoreBackup`, `pickImportFile`, `importFile`, `cancel`. No settings, snapshot, tabs,
  clipboard, autofill or vault-listing methods.
- `webPreferences`: `contextIsolation: true`, `nodeIntegration: false`, `nodeIntegrationInSubFrames: false`,
  `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `spellcheck: false`,
  `devTools: false`, `webviewTag: false`, and the non-persistent in-memory session partition
  `lenore-vault-auth` (no `persist:` prefix; nothing is written to disk).
- New sender role `vault-auth`, registered through `hardenVaultAuthWebContents`:
  - `will-navigate` / `will-redirect`: only the exact `vault-auth.html` file may be navigated to
    (dev server allowed only for that document during development). Anything else is prevented and
    the role is revoked.
  - Subframe navigations are prevented, `<webview>` attachment is prevented, window-open is always
    denied with `{ action: 'deny' }`.
  - The role is bound to the auth WebContents only; it is not allowed to call any `vault:*` shell
    channel and the shell/overlay/popup/page roles are not allowed to call any `vault-auth:*`
    channel.
- Strict CSP in production:
  `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'none'; connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`.
  No inline scripts or styles, no remote resources, no forms submitting anywhere.
- Password inputs are `type="password" autocomplete="off" spellcheck="false" autocapitalize="off"`;
  values are read from the DOM and cleared immediately on submit; nothing is written to
  `localStorage`, `sessionStorage` or IndexedDB (the in-memory session enforces this too). Cancel,
  Escape and window close discard whatever was typed.
- Main receives the password over `vault-auth:*` IPC as a string, converts it immediately to a
  bounded `Buffer` for derivation, and zeroizes/discards it. It is never forwarded, logged, included
  in errors, persisted, or sent back.
- The auth window is modal to the main window, frameless, fixed size, not resizable/minimizable/
  maximizable, and destroyed on success, cancel or close. If the vault locks while it is open, it is
  closed.
- Shell requests the window through `vault:open-auth` with `{ mode: 'create' | 'unlock' | 'change' | 'restore' | 'import' }`.
  The shell's exposure is limited to `vault:open-auth` and `vault:status` (the latter returns
  presence/locked flags and timeout settings, never secrets).

Residual risk: a compromised shell can act as an authenticated unlocked user (list metadata, edit,
delete, copy, autofill) while the vault is unlocked, but cannot read the master password, make main
derive keys from it, or read stored passwords.

## 3. Crypto, KDF validation and responsiveness

- **KDF:** Argon2id via `@node-rs/argon2` (prebuilt N-API). Parameters: memory 65 536 KiB,
  timeCost 3, parallelism 1, 32-byte output, 16-byte random salt, parameters stored in the envelope
  header. **Fallback:** Node built-in `crypto.scrypt` (`N = 2^17, r = 8, p = 1`, maxmem about
  256 MiB, 32-byte output, 16-byte salt).
- **Phase-2 packaging proof:** add the dependency, build a local unpacked package
  (`electron-builder --win --dir` / the existing local packaging path, into `dist/`), confirm the
  native binary is unpacked from asar, launch `dist/win-unpacked` in a smoke mode that derives a
  key with Argon2id and prints only pass/fail (no secrets). No publishing, no installing. If it does
  not load or derive in the packaged build, switch to scrypt, remove the dependency and record
  Argon2id as deferred.
- **Validate before deriving:** for every envelope (primary, backup, import file), before any KDF
  call:
  - file size cap 2 MiB; decode/parse JSON only after the size check; reject unknown shapes.
  - `format === 'lenore-vault'`, `version === 1`, cipher `aes-256-gcm`, nonce 12 bytes, tag 16
    bytes, ciphertext at most ~1.5 MiB, valid base64.
  - KDF allowlist: `argon2id` (or `scrypt`); salt exactly 16 bytes; Argon2id `memoryKiB`
    16 384–262 144, `timeCost` 1–10, `parallelism` 1–4; scrypt `N` a power of two in
    2^14–2^20, `r` 1–16, `p` 1–4; output length fixed 32. Out-of-limits values are rejected with
    a typed error and the KDF is never called.
  - Payload schema after decrypt (before accepting): at most 10 000 entries; title ≤ 256, URL ≤ 4096,
    username ≤ 512, password ≤ 4096, notes ≤ 10 000; `https:` URLs only.
- **Password input limits:** minimum 12 characters on create/change; maximum 1024 characters /
  4096 UTF-8 bytes on all paths, enforced before derivation.
- **Async derivation:** async Argon2id API / `crypto.scrypt` callback form only; no `*Sync`
  crypto on the unlock path. One derivation or write at a time (queue); busy UI; inactivity/lock
  events keep being processed; a lock or cancel during derivation discards the result.
- **AES-256-GCM** via `node:crypto`, fresh 12-byte random nonce on every write; header string as
  AAD so KDF/cipher parameters cannot be swapped or downgraded.

## 4. Vault files, backup, restore, export/import

Files under `userData/lenore-data/vault/`: `vault.json` (primary), `vault.bak.json` (previous
authenticated encrypted generation), temp files only during atomic replace. The envelope holds
header, KDF params, salt, nonce, ciphertext, tag and `updatedAt`; every entry field (title, URL,
origin, username, password, notes, timestamps) is inside the ciphertext.

### 4.1 Atomic write path (save/edit/delete/change-master)

1. Encrypt the new payload in memory with a fresh nonce.
2. Write `vault.json.tmp` and fsync it.
3. Authenticate the current on-disk `vault.json` (size/KDF limits, decrypt with the current key,
   GCM tag, payload validation). Only if it authenticates, atomically replace `vault.bak.json`
   with those authenticated bytes (`vault.bak.json.tmp` → fsync → rename). If the current primary
   is missing or fails authentication, leave the existing backup untouched.
4. Rename `vault.json.tmp` over `vault.json` and best-effort fsync the directory.

A crash at any point leaves a valid primary or backup, and no temp file ever contains plaintext.

### 4.2 Refuse to create a new vault if a backup exists

`vault-auth:create` fails with `vault-present` if either `vault.json` or `vault.bak.json`
exists, even if the primary is missing or corrupt. The auth window offers **Restore from backup**
and **Import encrypted file** instead. There is no "start fresh over it" path in v1; removing files
requires the user to do it outside the app.

### 4.3 Restore flow

When the primary is missing or fails authentication and a backup exists, the locked view offers
"Restore the last encrypted backup". In `restore` mode the auth window collects the master
password; main loads `vault.bak.json` with its own KDF header (after limits validation), derives
asynchronously, decrypts and requires GCM + payload validation. Only then is the recovered envelope
written atomically to `vault.json` (the unreadable primary is not promoted to backup) and the vault
unlocked. A wrong password or corrupt backup fails cleanly without touching any file.

### 4.4 Change master password

The auth window collects current + new + confirm. Main authenticates the current password by
decrypting the vault, derives the new key with a fresh salt, re-encrypts with a fresh nonce and
writes via the safe write path. **After changing the master password, the backup is re-created under
the new password without ever leaving no valid copy:** the new primary is written and fsynced, then
re-encrypted, authenticated and written as `vault.bak.json`, then the old backup is replaced by
atomic rename; at every intermediate point at least one valid copy (old or new) remains. The UI
then tells the user that **older exported `.lenorevault` files still use the old master password**.

### 4.5 Encrypted export and import (v1)

- **Export:** unlocked sheet → "Export encrypted vault" → main save dialog → writes a copy of the
  current encrypted envelope (ciphertext only, no decryption) with a `.lenorevault` extension.
  Export never writes plaintext and requires the vault to be unlocked. Targets inside the vault
  directory are refused after resolving symlinks/junctions on the target and its nearest existing
  ancestor (so non-existent paths under a linked folder are caught); if resolution fails the
  export fails closed.
- **Import (no existing vault, or damaged primary):** from the create/restore screen → "Import
  encrypted vault" → main open dialog (main holds the chosen path; the renderer only gets a file
  name) → size cap, header/KDF limits validation → password in the auth window → derive with the
  imported header's KDF parameters → authenticate and validate payload → adopt the imported envelope
  as the active vault, write atomically to `vault.json`, unlock.
- **Import over an existing vault (amendment 1):** the current vault must be **unlocked** and is
  **authenticated with its own key**. Main saves the current authenticated encrypted envelope to a
  separate timestamped file (for example `vault.pre-import-<timestamp>.json`) and asks the user
  to **confirm** before replacing the active vault with the imported one. If the current vault is
  damaged (fails authentication while unlocked state is impossible, or is found corrupt during the
  pre-import copy), main keeps a copy of the damaged file under a separate timestamped name and
  never overwrites the only existing backup silently; the user is told the current vault could not
  be authenticated and must explicitly confirm before anything replaces it. Import never merges into
  an existing vault.

### 4.5.1 Plaintext CSV password import

- **Scope:** the unlocked Passwords sheet adds **Import CSV…**. Supported unmodified exports are
  Chrome/Edge (`name,url,username,password[,note]`), Firefox (`url,username,password` plus the
  standard extra Firefox columns) and Bitwarden (`name,login_uri,login_username,login_password`
  plus standard extra Bitwarden columns). Any unknown, missing or duplicate header column stops
  the whole file with `unrecognized-columns`/`missing-columns`; no partial import is attempted.
- **Main-process parsing:** main opens the picker and reads the chosen file once with a 2 MB byte
  cap, 5000-row cap, 64-column cap and 16 KiB per-field cap. Parsing handles RFC-4180 quotes,
  escaped quotes, embedded CR/LF, a UTF-8 BOM and non-English text; invalid UTF-8 or malformed CSV
  is rejected. Row-level problems (non-HTTPS or malformed URLs, URLs with embedded credentials,
  empty passwords, wrong column counts, unknown Bitwarden item types, oversized fields, capacity
  overflow) are counted as skipped. Only `https:` URLs are accepted.
- **Preview and apply:** parsed rows and passwords remain in main memory keyed by an opaque
  `importId`; the shell receives only `fileName`, detected format and counts for new, duplicate,
  conflicting and skipped rows. Duplicate/conflict detection uses the canonical origin + username
  key and known-password sets (existing vault entries plus earlier rows in the same file). Apply
  recomputes decisions, keeps existing conflicting entries by default (an unchecked-by-default
  option opts into replacing conflicting passwords), and saves all changes in one atomic
  `saveVault` call so the previous authenticated primary ciphertext becomes the encrypted backup.
  If the vault locks before apply starts, nothing is written and the result is `locked`;
  a lock during the atomic write returns `locked` and the locked session discards the pending
  preview and decrypted state. Cancel discards the pending preview without writing.
- **Cleanup:** Lenore never copies, moves or modifies the CSV and never logs its contents. After
  import the sheet reminds the user to delete the original plaintext export; deletion is offered
  only after explicit confirmation, runs in main against the exact picked path held by main (the
  shell never supplies a path), and is refused if the path resolves inside the vault directory.
  The reminder is persisted in an encrypted main-only sidecar (`vault.csv-cleanup`) so it survives
  lock, restart and master-password changes. To keep the reminder consistent with the vault commit
  across a crash or I/O failure, main first writes an encrypted pending commit proof
  (`vault.csv-cleanup.pending`) containing the same record plus a digest of the entries about to
  be committed, then performs the atomic vault save, writes the committed sidecar and removes the
  pending proof. On unlock a pending proof is promoted to the committed reminder only when its
  digest matches the decrypted vault payload (recovering a crash or failed sidecar write between
  the vault commit and the sidecar write); otherwise it is discarded and any prior committed
  reminder is kept. Changing the master password re-encrypts the sidecar under the new key; create,
  encrypted import and confirmed CSV deletion remove both sidecars.

### 4.6 Backup replacement rule

`vault.bak.json` is only ever replaced by encrypted bytes that passed full authentication with
the key that decrypts them. A corrupt or missing primary never causes the backup to be overwritten.

### 4.7 What actually protects the files

On Windows, mode `0600` is ignored and is not claimed as protection. The file is protected by
(a) **encryption** — disk contents are only the AES-256-GCM envelope, useless without the master
password — and (b) **Windows per-user profile ACLs** on `%APPDATA%\Lenore` (normal ACL inheritance
to the user's account; other standard users cannot read it). Anything running as the same user, an
administrator, SYSTEM, backup software or malware can read/modify/delete the file; encryption keeps
the contents safe there and GCM authentication detects tampering. On POSIX `0600` is set as
hygiene, not as the security boundary. No DPAPI wrapping in v1.

## 5. IPC interface

All `ipcMain` channels register through the guarded `handle`/`on` wrappers and need an explicit
entry in `IPC_ROLE_POLICIES` (deny-by-default). Sender roles: `vault-auth` and, for the Phase 6
overlay, `vault-overlay`; page preloads may call only the one-way channels in §5.1.

| Channel | Allowed role | Input | Result / effect |
|---|---|---|---|
| `vault:open-auth` | shell | `{mode:'create'\|'unlock'\|'change'\|'restore'\|'import'}` | Opens/focuses the modal auth window; shell gets no secrets. |
| `vault-auth:status` | vault-auth | – | `{mode, hasPrimary, hasBackup, backupRestorableHint}` |
| `vault-auth:create` | vault-auth | `{password}` | Refused if primary or backup exists; bounds; async KDF, fresh salt; atomic write; unlock; destroy window. |
| `vault-auth:unlock` | vault-auth | `{password}` | Limits → async KDF → GCM auth; typed `invalid`/`throttled`; unlock; destroy window. |
| `vault-auth:change-master` | vault-auth | `{current, next}` | Verify current, fresh salt + nonce, safe write + backup under new password (§4.4); destroy window. |
| `vault-auth:restore-backup` | vault-auth | `{password}` | Authenticate backup; write primary atomically; unlock; destroy window. |
| `vault-auth:pick-import-file` | vault-auth | – | Dialog in main; returns `{picked, fileName}` only. |
| `vault-auth:import-file` | vault-auth | `{password}` | Validate limits, derive with imported header, authenticate, adopt + write; destroy window. |
| `vault-auth:cancel` | vault-auth | – | Close window, clear state. |
| `vault:status` | shell | – | `{exists, hasBackup, locked, autoLockMs, clipboardClearMs, clipboardWarning}` |
| `vault:list` | shell | `{query?}` | Metadata only `[{id,title,username,origin,updatedAt}]`; search in main, never logged. |
| `vault:get-for-edit` | shell | `{id}` | `{id,title,url,username,notes,hasPassword}` — never the password. |
| `vault:save` | shell | `{id?, title, url, username, password?, notes?}` | `https:` URL + canonical origin; blank password keeps existing on edit; fresh nonce; atomic write. |
| `vault:delete` | shell | `{id}` | Re-encrypt, atomic write. |
| `vault:generate` | shell | `{length, upper, lower, digits, symbols}` | `crypto.randomBytes` unbiased selection, bounds-checked. |
| `vault:copy` | shell | `{id, field:'password'\|'username'}` | Clipboard write with exclusion formats + verification + conditional auto-clear; returns `{clearedInMs, historyExcluded}`; never returns the secret. |
| `vault:export` | shell | – | Save dialog, writes current encrypted envelope copy. |
| `vault:csv-preview` | shell | - | Main open dialog, bounded read and strict parse; returns `fileName`, format and counts (or `unrecognized-columns`/`missing-columns`); never rows or passwords. |
| `vault:csv-import` | shell | `{importId, overwriteConflicts?}` | Recomputes decisions and applies in one atomic save with encrypted backup; default keeps existing conflicts; `locked` if vault locked. |
| `vault:csv-cancel` | shell | `{importId?}` | Discards the pending preview without touching the vault or CSV. |
| `vault:csv-delete` | shell | `{importId, confirm}` | Deletes the exact main-held CSV path only when `confirm === true` and the path is outside the vault directory. |
| ~~`vault:matches-tab`~~ | – | – | Removed by the Phase 6 revision (§6); the shell never asks for matches. |
| ~~`vault:autofill`~~ | – | – | Removed by the Phase 6 revision (§6); fills are driven only by main from an overlay click. |
| `vault:lock` | shell | – | Manual lock. |

### 5.1 Phase 6 page and overlay channels (one-way, no reply value)

Registered with `ipcMain.on`; the preload side uses `ipcRenderer.send` and receives `undefined`, so
neither a page nor the overlay can obtain vault data by calling them. Every payload is validated
and treated as an untrusted hint; identity and origin always come from the sending WebContents.

| Channel | Allowed sender | Payload (hints only) | Main's effect |
|---|---|---|---|
| `lenore-page:field` | page, top frame of a live tab | `{action:'focus'\|'blur'\|'rect'\|'dismiss', kind:'username'\|'password', fieldToken, rect?}` | Show, move or hide the suggestion overlay for this tab's own origin (§6.3). |
| `lenore-page:login-capture` | page, top frame of a live tab | `{username, password, fieldToken, formToken}` | Hold one submitted login in main memory for a possible prompt (§6.6). |
| `lenore-page:login-state` | page, top frame of a live tab | `{formToken, state:'form-gone'}` | Confirms an SPA login left the form behind so a pending capture may be prompted. |
| `lenore-page:suggest-dismiss` | page, top frame of a live tab | `{reason:'scroll'\|'resize'\|'blur'}` | Hides the overlay without touching the vault. |
| `vault-overlay:choose` | vault-overlay | `{sessionId, key}` | Click-to-fill for the live suggestion session only (§6.5). |
| `vault-overlay:unlock` | vault-overlay | `{sessionId}` | Open the auth window in `unlock` mode for that session (§6.4). |
| `vault-overlay:prompt-response` | vault-overlay | `{promptId, choice:'save'\|'update'\|'not-now'\|'never'\|'dismiss'}` | Answer a live prompt (§6.6). |
| `vault-overlay:dismiss` | vault-overlay | `{sessionId?}` | Hide the overlay and end the session. |

Main → overlay (`vault-overlay:state`, one-way): `{mode:'hidden'\|'locked'\|'suggestions'\|'prompt'\|'notice', ...}`
containing only main-derived origin/host text, usernames, opaque keys, prompt copy and timer hints —
never a password, notes, master password or raw entry id. Main → page: one-way
`lenore:page-fill` extended with `fieldToken` (§6.5); there is no page → main channel that returns
anything. The overlay's preload exposes nothing to its document; the overlay window has
`sandbox:true`, `contextIsolation:true`, `nodeIntegration:false`, its own in-memory session partition
(`lenore-vault-overlay`), strict CSP, and blocks navigation, window.open and webviews; it loads only
the bundled overlay HTML and is never given vault APIs or the auth role.

**No `vault:reveal` in v1:** passwords are write-only from the shell's perspective. The edit form
shows a blank password field with "Leave blank to keep current password"; the generator inserts into
that field; passwords leave the vault only via `vault:copy` or an overlay-click-driven fill (§6.5).
The shell has no fill or match channel after the Phase 6 revision.

Main → shell events: `vault:locked`, `vault:changed`. Main → page: one-way
`tabWebContents.mainFrame.send('lenore:page-fill', { origin, username, password, fillId, fieldToken })`.
The only page → main channels are the one-way login-field and capture hints in §5.1. Lock zeroes the
in-memory key (`Buffer.fill(0)`), clears decrypted state, pending fills, suggestion sessions, any
captured login (password buffer overwritten), hides the overlay, and clears the clipboard timer
(clearing the clipboard if it still holds our secret), and closes the auth window if open.

All handlers validate argument types/shapes, return typed error codes without entry data, and never
log arguments or error messages that could contain secrets.

## 6. Autofill, unlock offer and save/update prompt (Phase 6 revision)

This replaces the shell-driven "For this site" autofill (`vault:matches-tab` / `vault:autofill`)
with two Chrome-like features driven entirely by main: a username suggestion overlay on focusing a
login field, and a Save / Update prompt after a login submission. The overlay is a trusted native
window; nothing is drawn inside the page.

### 6.1 Hard rules for every path

- **HTTPS and top frame only.** Main resolves the sending WebContents to its tab (engine ownership
  map) and requires: sender frame is that tab's main frame (`webContents.mainFrame`), the top URL
  is `https:`, and no certificate interstitial is active or was just shown for the tab. Origin is
  the canonical `new URL(topUrl).origin` (scheme + host + port, punycode-normalized; no suffix or
  subdomain matching) taken from the WebContents, never from page data. Any `origin`, `host`,
  `url` or `pageUrl` field in a page message is ignored.
- **Locked means closed.** While locked, main returns no matches, shows no usernames, sends no fill
  and stores no capture (a capture arriving while locked is dropped without buffering). If no vault
  exists at all, no overlay is ever shown.
- **Trusted events only.** The page preload accepts focus, submit, click and Enter only when
  `event.isTrusted === true`. Focus hints additionally require a trusted pointer/key event in the
  top frame's document within the last 5 s (fresh documents start with transient user activation,
  so the preload does not trust `navigator.userActivation.isActive`), so page-load `autofocus`
  and scripted `element.focus()` do not open the overlay. Because clicking an already-focused
  field fires no new `focusin`, a trusted primary `click` on the focused eligible field reports
  the same focus hint through the same helper and origin/activation checks (synthetic clicks and
  non-primary buttons are ignored). Script-dispatched events have `isTrusted === false` and are
  ignored. `form.submit()` fires no submit event and `requestSubmit()` fires an untrusted one, so
  both are ignored (the page may still navigate; no capture or prompt happens).
- **One-way channels.** Every page → main and overlay → main channel is `ipcMain.on` with no reply
  value (§5.1). Pages have no vault API; the overlay never receives passwords, notes, the master
  password, or raw entry ids. Passwords move only main → tab main frame in `lenore:page-fill`.
- **Main memory only.** A captured password exists only as a main-owned `Buffer` in a pending
  capture record; the preload sends its value once and keeps no copy, and the overlay never sees it.
  Nothing is logged, written to disk, sent to the shell, or included in errors.
- **Explicit action only.** Fill happens only from a click on the overlay and never auto-submits.
  Saving happens only from a click in the prompt. Dismissing the overlay fills nothing.

### 6.2 Roles, windows and controller

- **Main controller (new `AutofillController` next to the vault manager):** owns suggestion sessions,
  pending fills, pending captures, prompts, the never-save list lookup, and overlay positioning. It
  consults the vault manager only through its existing in-main methods (exact-origin lookup,
  read-secret-for-fill, save/update, lock state).
- **Page preload (`webViewPreload.ts`, top frame only):** adds trusted-event reporting, a
  per-document random `fieldToken` / `formToken` map held in the isolated world, and the extended
  fill receiver. It still exposes zero globals to the page. Subframe preload instances stay inert
  because of the existing `process.isMainFrame` guard.
- **Overlay window:** separate `BrowserWindow` created lazily and kept hidden: child/parented to the
  main window, `frame:false`, transparent, non-resizable, `skipTaskbar:true`, non-activating
  (`focusable:false`), shown with `showInactive()` so keyboard focus stays in the page; it never
  steals focus and never floats above other applications. It uses a dedicated preload
  (`vaultOverlayPreload.ts`), `sandbox:true`, `contextIsolation:true`, `nodeIntegration:false`,
  its own in-memory session partition `lenore-vault-overlay`, a strict CSP, and loads only the
  bundled overlay HTML. Navigation, redirects, `window.open`, webviews and permission requests are
  denied. Its role is `vault-overlay`; it has no `vault:*` or `vault-auth:*` access.
- **Overlay renderer:** a small trusted UI with two modes (suggestion list, prompt) plus a brief
  notice. It receives only main-derived view state over `vault-overlay:state` and replies only with
  the one-way intents in §5.1. It renders text with `textContent`, never HTML from page or vault
  data. **Click guard:** every time the overlay appears, changes state or moves, its rows and
  buttons ignore pointer clicks for 500 ms (main also enforces the same 500 ms guard with its own
  clock before accepting any `vault-overlay:*` intent for that session/prompt, so a page-supplied
  rect cannot shorten it). Clicks during the guard are swallowed by the overlay and never pass
  through to the page.

### 6.3 Suggestion popup on focusing a login field

1. **Field hint.** On a trusted `focusin` with recent user activation, the preload checks that the
   target is a visible, editable, enabled username/email/tel or password field of an HTTPS top
   document. It suppresses the hint when the field's form/container has two or more password fields,
   when the password field has `autocomplete="new-password"`, or when the field is inside a closed
   shadow root. Search controls are never treated as login fields for hints, the locked offer or
   login capture: fields inside `<search>` or `role="search"`/`role="searchbox"` landmarks, search
   forms/buttons, `type="search"`, `enterkeyhint="search"`, `inputmode="search"`,
   `role="searchbox"`/`role="search"`, `name="q"`, and ids/names/classes/labels/placeholders/titles
   containing search/query tokens are excluded. This is still attribute- and label-based: a search
   box with none of those signals cannot be told apart from a login field without page-specific
   logic. Otherwise it sends `lenore-page:field {action:'focus', kind, fieldToken, rect}`
   (viewport rect only, no values). Scroll and resize send `lenore-page:suggest-dismiss {reason}`;
   blur, focus moves and dismissals send `blur`/`dismiss` for the same token.
2. **Main resolution.** Main looks up the sender as a live tab, requires the tab to be active and
   top-frame HTTPS, and derives the origin itself. Inactive tabs never show the overlay (a hint
   from an inactive or background tab is ignored; on tab activation the tab's focused field needs a
   fresh hint).
3. **Unlocked with matches.** Main lists vault entries whose stored origin equals the derived origin
   (exact match). If at least one exists, it creates a suggestion session with a random `sessionId`
   and random opaque `key` per entry and sends `{mode:'suggestions', sessionId, origin, host,
   items:[{key, username}], anchor}`. Only usernames are shown (an entry with no username shows
   "(no username)"). Titles, URLs, notes and passwords are never sent to the overlay. If no entry
   matches, the overlay stays hidden.
4. **Locked vault.** If a vault exists and is locked, main does not and cannot know whether the
   origin has a saved login without weakening encryption, so it shows a generic one-button offer:
   "Unlock Lenore Passwords to fill saved logins." No usernames and no site-match hint are shown
   (§6.4).
5. **Positioning.** The overlay anchor is a hint only. Main intersects the tab's page rect with the
   active tab's content bounds in the main window, converts to screen coordinates (zoom and scale
   aware), and clamps so the overlay lies only over page content — never over browser toolbar,
   sidebar, auth window or outside the main window. It follows `rect` updates when possible.
   The overlay is hidden immediately on page blur, tab switch, tab close, navigation, main-window
   blur/minimize, vault lock or `vault-overlay:dismiss`.
6. **Click to fill.** A user click on a username row sends `vault-overlay:choose {sessionId, key}`.
   Rows ignore clicks for 500 ms after the overlay appears or moves (§6.2); main also rejects any
   intent that arrives within 500 ms of its last show/move for that session. Main verifies the
   overlay sender, a live session, that the session's tab is still active with
   the same top-frame HTTPS origin, that the vault is still unlocked, and that the field token is
   still the focused field of the same document. Only then does it resolve `key` inside its own
   session table (the page and overlay never learn entry ids), read that entry's username/password
   in main, send one `lenore:page-fill` (§6.5), hide the overlay and end the session.
7. **No keyboard grab.** Because the overlay never takes focus, arrow-key/Enter selection is not
   available in v1; the user can keep typing or Tab as usual and dismiss with Escape/blur
   (§6.9). After a fill, the overlay stays hidden for that field until it is focused again.

### 6.4 Locked vault: offer to unlock

- The offer is shown for any HTTPS login field while a vault exists and is locked; it never reveals
  whether the site has a saved login.
- Clicking **Unlock** sends `vault-overlay:unlock {sessionId}`. Main hides the overlay and opens the
  auth window in `unlock` mode (same window, preload, KDF limits and rate limits as §2/§3). The
  pending field session is remembered in main only as tab + origin + fieldToken + timestamp.
- After a successful unlock, if that tab is still active, the same top-frame HTTPS origin still
  holds and the same field token is still focused, main recomputes exact-origin matches and shows
  the username suggestions; if there are none it shows a brief non-interactive "No saved login for
  this site" notice and hides. Nothing is filled automatically: the user must click a username.
- Cancel, failed unlock, tab switch/close, origin change or lock hides the offer and forgets the
  pending session. While locked, overlay state never contains usernames or match counts.

### 6.5 Fill path

- **Message:** `tabWebContents.mainFrame.send('lenore:page-fill', { origin, username, password, fillId, fieldToken })`
  with a fresh random `fillId` and a short pending-fill lifetime (2 s). Only main can send it.
- **Receiver guards:** only the top frame (`process.isMainFrame && window.top === window`) handles
  it; the same preload runs in subframes and ignores it there. Immediately on receipt and again
  directly before writing each value, the preload checks `location.protocol === 'https:'` and
  `new URL(location.href).origin === origin`, and that the preload's per-document token still
  matches `fieldToken` for a visible, editable, focused field in the same document. Any mismatch,
  navigation, document swap, blur or stale `fillId` aborts silently.
- **Field resolution:** scoped to the focused field's form (or nearest common container when there
  is no form). If the focused field is the username field, the username goes there and the password
  goes to the single visible password field in the same form. If the focused field is the password
  field, the password goes there and the username goes to the same form's visible username field
  (nearest preceding text/email/tel input or `autocomplete="username"`) when present; with no
  username field only the password is filled. Forms with two or more password fields are never
  suggested, so they are not filled either.
- **Write mechanics:** isolated preload world, native value setter, bubbling `input` and `change`
  events, no synthetic submit/click/Enter. Values are never put on `window`, in storage, or in
  logs; local references are dropped after writing.
- **Main-side invalidation:** main clears a pending fill and hides/ends the suggestion session on
  blur, tab switch/close, navigation, timeout, overlay dismiss or lock, and re-checks origin and
  unlock state immediately before sending. A queued message that survives a navigation cannot fill
  the new document because the expected origin and per-document token no longer match.

### 6.6 "Save password?" / "Update password?" prompt

**Capture (preload).** Capture is considered only in the top frame of an HTTPS page when the user
triggers login submission:

- a trusted `submit` event in the capture phase; or
- for JS-handled SPA logins that never fire `submit`: a trusted Enter `keydown` in the password
  field, or a trusted click on a visible submit control in the same form/container. These are held
  for 150 ms and dropped if a trusted `submit` for the same form arrives, so one submission yields
  at most one capture.

The preload reads values only from the eligible form: exactly one password field with a non-empty
value; it must not be `autocomplete="new-password"`, read-only or disabled, and the form must not
contain a second password field (excludes signup and password-change forms; a form with two
password fields is ignored entirely). The username is the visible text/email/tel field before the
password field, `autocomplete="username"`, or a hidden username input in the same form (needed for
two-step logins). Empty username is allowed for password-only forms. Oversized values (beyond the
vault field limits) are dropped. The preload sends one
`lenore-page:login-capture {username, password, fieldToken, formToken}` message and keeps no copy.

**Acceptance (main).** Main accepts a capture only when the sender is the live top frame of an
active (or recently submitted) tab, the top URL is HTTPS with no interstitial, the vault is
unlocked, the origin is not in the never-save list, and the form/message passes shape and size
validation. It converts the password immediately into a main-owned `Buffer` and records
`{captureId, origin, tabId, webContentsId, username, passwordBuf, fieldToken, formToken, capturedAt}`.
Only one capture per tab is kept; a newer accepted capture zeroes and replaces the previous one.
Captures arriving while locked, after lock, or from non-top frames are dropped without storing
anything.

**When to prompt (completion signals).** A failed login usually leaves the form in place, so the
prompt is not shown at submit time. The capture waits in a pending stage for at most 10 s:

- **Full navigation (two-step / classic multi-page login):** the tab commits a top-level
  `did-navigate` to an HTTPS URL without interstitial. The credential origin stays the capture
  origin (so a redirect to a different host still offers to save for the login origin).
- **In-page navigation (SPA):** a `did-navigate-in-page` that changes path or query, or a
  `form-gone` message from the same tab/document/formToken, which the preload sends after the
  captured password field has been disconnected, hidden or disabled continuously for 500 ms after
  submit.
- **Two-step logins where step 1 submits only the username:** no password was captured in step 1,
  so nothing is stored and no prompt appears; the capture happens at step 2, where the page's
  hidden username input supplies the username. If a site keeps step 1 and step 2 in one document
  and step 2 submits via fetch/XHR and then removes the form, the SPA `form-gone` signal covers it.
  If step 2 changes the document without a full navigation, `did-navigate-in-page` or `form-gone`
  does; if the form stays visible after login (no signal), nothing prompts (§6.9).

If no completion signal arrives within the 10 s pending window, the capture is zeroed and no
prompt appears. A capture is never prompted while the vault is locked; a lock during the pending
stage zeroes it.

**Deciding Save vs Update (main, on decrypted entries).**

- Same origin + same username + identical password already stored → no prompt; zeroize at once.
- Same origin + same username with a different password → **"Update password?"** with **Update**,
  **Not now**, **Never for this site**.
- No entry with that origin + username → **"Save password?"** with **Save**, **Not now**,
  **Never for this site** (an entry for the same origin with another username does not count as a
  match; Save creates a second entry).
- Username comparison is exact string equality; origin comparison is exact canonical origin.

**Prompt UI.** When completion is detected and a decision is needed, main binds a random
`promptId` and sends `{mode:'prompt', promptId, kind:'save'|'update', origin, host, username}` to
the overlay. The overlay is anchored by main to the main window's page content area (not to a
page-supplied rect) and shows host, username and buttons only — never the password. Prompt buttons
obey the same 500 ms click guard after appearing or moving (§6.2), re-armed whenever the prompt is
re-shown. There is one active prompt at a time; a newer prompt replaces and zeroes an older capture. The prompt is visible
only while its tab is active; switching tabs or blurring/minimizing the main window hides it, and
it reappears on return only if the capture is still within its lifetime. Navigation of the tab
after the prompt appears, tab close, lock, window close or expiry dismisses the prompt and zeroes
the capture.

**Choices.**

- **Save / Update:** main verifies the overlay sender, live prompt, unlocked state, then writes via
  the vault manager's existing encrypt-and-atomic-write path. Update changes only the password of
  the matched origin + username entry, keeping its title, URL and notes. Save creates a new entry
  with title = host, URL = `origin + '/'`, username, password and empty notes. If both Save and
  Update are somehow applicable, precedence is Update. On disk/write failure main zeroes the
  capture and tells the overlay to show a brief "Couldn't save password" notice (no secret, no
  automatic retry loop).
- **Not now / dismiss:** zeroize the capture, hide the prompt, persist nothing and suppress nothing;
  the next submission may prompt again.
- **Never for this site:** add the canonical origin to the never-save list, zeroize the capture and
  hide the prompt. Existing entries for that origin are untouched. Future captures and focus
  suggestions for that origin: captures are dropped (no save/update prompts); suggestions for
  already saved entries still work (Never only stops saving/updating). The list lives with local
  settings (`store.json`, key `vaultNeverSaveOrigins`, canonical origins, capped at 200, oldest
  dropped), is not secret but reveals sites you declined to save, and is never returned to page
  preloads. Saving an entry manually for that origin in the Passwords sheet removes the origin from
  the list; the sheet's settings area lists these origins with a remove button.
- **Never list unavailable/corrupt:** treated as empty rather than blocking vault operation; it is
  written atomically like other settings.

**Zeroization.** Every terminal event — Save/Update/Not now/Never/dismiss, pending timeout, 60 s hard
expiry, decision error, lock, tab close, navigation while a prompt is showing, window close or quit
— calls `passwordBuf.fill(0)` and drops the record. The hard cap is 60 s from `capturedAt` for the
whole lifetime including prompt display; the prompt is force-hidden at that point.

### 6.7 Lifecycle summary

| Event | Effect on overlay, sessions, captures |
|---|---|
| User dismisses suggestion | Hide overlay, end session; nothing stored. |
| Click username (valid) | Fill once via `lenore:page-fill`, end session, hide overlay. |
| Vault locks (manual, inactivity, lock-screen, suspend, window close) | Hide overlay immediately, drop suggestion sessions and pending fills, zeroize every pending capture, drop cached usernames. |
| Tab switches or main window blurs/minimizes | Hide overlay; suggestion session ends on tab switch; prompt is hidden (tab switch keeps capture until expiry only if not navigated/closed). |
| Tab closes | Zeroize that tab's captures, clear sessions and pending fills. |
| Page navigates (before completion) | Completion signal for a pending capture; suggestion session and pending fill invalidated. |
| Page navigates after prompt shows | Close prompt, zeroize capture. |
| 10 s pending timeout without completion | Zeroize capture silently. |
| 60 s hard expiry | Zeroize capture; hide prompt/notice. |
| Save / Update / Not now / Never / dismiss | Zeroize capture; persist only per chosen action. |
| Window close / app quit | Zeroize all captures, hide overlay, allow main window/child overlay to close. |

### 6.8 Single-page and two-step login handling (summary)

- **Classic full-page POST:** trusted submit captures; `did-navigate` prompts on the destination
  page (credential origin stays the form origin). Failed login that reloads the form without
  navigating triggers no completion signal, so nothing prompts until the 10 s pending window
  expires and zeroes the capture.
- **Single-page app (fetch/XHR login):** trusted submit or JS-handled click/Enter captures; the
  login succeeds when the SPA changes path/query (`did-navigate-in-page`) or removes/hides the
  password form for 500 ms (`form-gone`). Routing with only a hash change or a modal that hides the
  form without removing it relies on `form-gone`'s visibility check; a login that swaps to an
  error message without hiding the form produces no signal (no false prompt, no save).
- **Two-step (username page, then password page):** step 1 has no password, so nothing is captured
  or stored. On step 2 the password is captured and the username comes from the hidden/visible
  username field the site carries into the second page. The origin used is the origin of the step-2
  password submission; if a site moves step 2 to a different origin, that origin is saved.
- **Redirects after submit:** a top-level HTTPS redirect chain produces one `did-navigate`; prompt
  appears once on the final page for the capture origin.

### 6.9 What will not work (v1 limitations)

- Forms with two or more password fields (signup, confirm-password, password-change) are ignored
  for both suggestions and saving; login forms marked `autocomplete="new-password"` are ignored.
- Pages that put fields in closed shadow roots or cross-origin iframes; overlay and fill apply only
  to the top document.
- Iframes or embedded login widgets (OAuth popups): only top-frame HTTPS pages are handled; a
  login completed in a popup window is not captured.
- Sites that wipe the password field or replace/remove it at submit time before the preload reads
  it (rare scripts that clear `value` synchronously in a submit handler before our capture): capture
  may be skipped rather than combining signals, to avoid capturing the wrong value.
- Logins submitted without any trusted event, or triggered by scripts/timers, get no prompt.
  SPA logins that leave the login form visible, never change the URL path/query, and show success
  elsewhere (for example an inline welcome banner) produce no completion signal, so nothing is
  saved automatically.
- When the vault is locked, suggestions cannot say whether the current site has a login; the offer
  is generic. After unlock the user must click the username (no automatic fill).
- **No save prompt while locked:** captures submitted while the vault is locked are dropped without
  being buffered, and locking while a capture is pending zeroes it, so a login submitted while
  locked never produces a Save/Update prompt, even if the vault is unlocked moments later. The user
  must sign in again (or add the entry manually in the Passwords sheet).
- Keyboard-only selection of suggestions: overlay is non-activating, so arrow/Enter navigation in
  the list is not available; the field's own keyboard behavior is unchanged. Escape/dismiss and
  Tab/typing work in the page.
- Origin matching is exact: `https://www.example.test` and `https://example.test` (or different
  ports/subdomains) do not share entries; logins that post from `accounts.example.test` are saved
  for that origin only.
- `http:`, certificate-error pages, browser error pages/interstitials, file URLs and non-top frames
  never trigger overlay, fill or capture.
- "Never for this site" applies to the exact origin (not the whole registrable domain); there is no
  per-page exception.
- Unlock from the overlay opens the normal auth window, which takes focus; the suggestion list is
  recomputed on return, not while the auth window is open.
- Passwords generated or pasted into a non-login form are not offered for saving; only a captured
  form submission is.

### 6.10 Privacy and risks (documented residuals)

- **Usernames in the overlay:** while a suggestion session exists, the overlay renderer holds
  usernames (not passwords or titles) for the focused origin; it is a local bundled page with a
  strict CSP, sandbox and no remote content, and is hidden and cleared on lock. Usernames are still
  sensitive metadata visible to someone looking at the screen.
- **Capture window in main memory:** a submitted password exists as a Buffer in main for up to 60 s
  (usually only until the prompt is answered). It is zeroized on all terminal events listed above,
  but V8/Chromium copies made during IPC serialization, page form state, crash dumps, swap/hibernation
  and OS-level memory inspection are outside our control; zeroization is best-effort for the buffer
  we own (the same class of residual as the in-memory vault key).
- **Heuristic false positives:** a non-login form with one password field submitted around a
  navigation or SPA route change could produce a Save prompt with the wrong context; the user can
  decline or choose Never. A failed login inside an SPA that hides the form for 500 ms could prompt;
  the TTL bounds how long a mistaken capture exists.
- **Never-save list is plaintext metadata:** `store.json` lists origins where the user declined to
  save; it is not encrypted and visible to anyone who can read the profile directory.
- **Page controls the anchor hint:** a malicious page can supply any rect, so the overlay could be
  positioned over any part of its own content; it remains main-drawn, click targets are only its own
  rows/buttons, and main clamps it to page content bounds. Clicks on the overlay never pass through
  to the page beneath.
- **Not a defense against the page after fill:** any script on the origin can read fields after
  the user clicks to fill (same as typing); malicious same-origin scripts can also submit forms and
  read values they already have access to. The overlay does not protect credentials from the site
  they were given to.
- **Residual user activation:** `requestSubmit()` called synchronously inside a real click handler
  executes while the page has transient activation, so a page can cause a navigation during the
  activation window; submit events generated that way are untrusted and are not captured. The
  preload itself only listens for trusted events and never accepts page-supplied origins.
- **Compromised shell/overlay renderer:** shell cannot request matches or fills and never sees
  passwords; overlay never receives passwords; a compromised overlay could click on the user's
  behalf only while a live session exists and still cannot read the password. Compromise of main
  is out of scope, as in §9.

## 7. Clipboard

- `vault:copy` runs entirely in main; the secret is never returned to the shell.
- **Windows exclusion:** one atomic `clipboard.write([new ClipboardItem({...})])` with
  `text/plain` plus the registered raw formats `ExcludeClipboardContentFromMonitorProcessing`,
  `CanIncludeInClipboardHistory` (DWORD 0) and `CanUploadToCloudClipboard` (DWORD 0), addressed
  as `electron application/osclipboard;format="<name>"`. All MIME keys are static constants in
  main, never built from IPC input.
- **Verify after write:** read the clipboard back; `historyExcluded: true` only if the exclusion
  marker formats (and DWORD 0 values) are present. Otherwise `historyExcluded: false` and the UI
  shows the explicit warning: "Copied. Lenore could not exclude this from Windows clipboard history
  or cloud sync — clear it from Win+V after pasting." When verified, the toast says "Copied —
  excluded from Windows clipboard history/cloud sync; clears in Ns."
- **Auto-clear:** configurable timeout (10/20/30/60 s, default 20). At expiry, clear only if the
  clipboard still equals what we wrote; otherwise leave the user's newer copy alone. Lock also clears
  immediately if it still holds our secret. A new vault copy cancels the pending timer.
- **Residual limitation (documented in help and threat model):** third-party clipboard managers that
  ignore the markers, other apps reading the clipboard while the secret is present, and system
  settings that disable the standard exclusions can still capture a copied password.

## 8. Production builds exclude test hooks and test certificate handling

Real-app tests need hooks (shortened timeouts, simulated lock-screen/suspend, injected write-failure
fault points) and test-only certificate trust for fake HTTPS origins. Those must never exist in a
production build.

- The test support module (`src/main/testSupport.test.ts`) and the production stub
  (`src/main/testSupport.prod.ts`) are selected **at build time** by
  `electron.vite.config.ts` via a module alias (`@lenore/test-support`). The test module is chosen
  only when the build is started with `LENORE_TEST_BUILD=1`; every normal `npm run build`,
  `npm run package` and dev launch resolves the production stub, whose `installTestHooks` is a
  no-op and whose `isTestCertificateTrusted` always returns `false`. No runtime environment
  variable can enable test hooks or certificate handling in a production build.
- `scripts/check-production-build.mjs` runs as part of `npm run build` and scans every file in
  `out/` for the test module's markers and test-certificate environment names; it fails the build
  if any are present. A unit test also proves the markers exist in the test module, are absent from
  the production stub, and that the scanner detects a planted marker.

### 8.1 Packaged launch hardening: fuses and NODE_OPTIONS

- `scripts/apply-electron-fuses.cjs` (`afterPack`, before signing and EVS VMP) disables the
  Electron fuses `RunAsNode`, `EnableNodeCliInspectArguments` and
  `EnableNodeOptionsEnvironmentVariable`.
- Disabling `EnableNodeOptionsEnvironmentVariable` makes the packaged Electron runtime ignore
  `NODE_OPTIONS`: `NODE_OPTIONS` is stripped by the fuse, not refused: the fuse acts before
  main-process JavaScript runs, so `--inspect`, `--require`, `--import` and `--loader`
  smuggled through `NODE_OPTIONS` never apply and the launch guard never sees the value.
- Command-line switches are refused by `findForbiddenDebugLaunch()` in
  `src/main/launchGuard.ts` before single-instance bootstrap and window creation:
  `--remote-debugging-port`, `--remote-debugging-pipe`, Node inspect switches,
  `--require`/`--import`/`--loader` and dangerous `--js-flags=` values exit the packaged
  process.
- The guard also contains a `NODE_OPTIONS` token check, but it is defense-in-depth only (for
  example if the fuse wiring ever regresses or the fuse was not applied). On a normal packaged
  launch the fused Electron runtime has already stripped `NODE_OPTIONS` before main JavaScript
  runs, so that check cannot be reached there.
- Dev and test builds keep debugging enabled (guard bypassed); the test-build flag is compile-time
  only (§8).

## 9. Threat model

**Protects against:** offline theft of `vault.json`, `vault.bak.json`, timestamped pre-import
copies and export files (AES-256-GCM, Argon2id/scrypt + per-vault salt); tampering (GCM + AAD);
wrong-origin suggestions/fill, cross-origin iframe fill, fill after navigation (origin taken from
the sending WebContents, main re-check + expected-origin and fieldToken check in preload,
top-frame only); script-generated focus/submit/click events (isTrusted checks + recent user
activation for focus); pages requesting credentials or vault data (no reply-bearing page → main
channel, preload exposes nothing, page-supplied origin/host ignored); credential leaks to the shell
or overlay renderer (overlay gets usernames/copy only, never passwords; captures live only in main
and are zeroed on decision, expiry, lock, tab close or quit); stale overlay acting on the wrong tab
or origin (session/id/token re-checks); shell reading the master password (dedicated sandboxed auth
window, separate preload, disjoint IPC roles); shell reading stored passwords (write-only vault;
copy and overlay-click fill in main; removed match/fill shell channels); network leakage (no network
APIs in vault code); logs/temp files (ciphertext only, typed errors, no secret logging); Windows
clipboard history/cloud sync (registered exclusion formats when verified, UI warning otherwise);
crash recovery (fsync + atomic rename + authenticated backup; refuse create over backup;
restore/import flows); test hooks leaking into production (compile-time module selection + build
check).

**Does not protect against:** malware/keyloggers/OS compromise or admin; a compromised auth window
or Electron itself; a compromised shell renderer acting as an unlocked user (metadata, edits,
deletes, copy, autofill — but not the master password or password readout); a website reading values
after the user chooses to fill; malicious extensions with page access; third-party clipboard managers
ignoring Windows markers, or clipboard contents while present; memory paging/hibernation/crash
dumps; rollback to an older valid vault file; deletion/DoS by someone with filesystem write access;
forgotten master password (no recovery by design); field-heuristic misfill within the correct origin;
usernames visible to someone watching the screen while a suggestion overlay is open; page-controlled
overlay anchor positioning over its own content (clamped to page bounds, overlay never passes clicks
through); heuristic false Save/Update prompts after a mistaken completion signal; a page reading
credentials after the user clicks to fill; plaintext metadata in `store.json` including the never-save
origin list; transient V8/Chromium/IPC copies of a captured password outside the main-owned Buffer,
swap/hibernation/crash dumps, or memory inspection during the 60 s capture window; a compromised
overlay renderer clicking a live session's suggestion or prompt (still cannot read passwords);
script-triggered `requestSubmit()`/navigations during user activation (untrusted events are not
captured, so no credential is stored or filled).

## 10. Tests

**Unit / module tests:** crypto round trip, wrong password generic failure, tampered
ciphertext/tag/AAD/header, fresh nonce per write, KDF/size limits rejected before KDF is called,
async derivation does not block the event loop, generator bounds/randomness; exact origin matching
and interstitial blocking; storage backup replaced only after authentication, corrupt/missing primary
leaves backup untouched, crash at each step leaves decryptable primary or backup, refuse create when
backup exists, restore/import write only after authenticated decrypt, pre-import timestamped copy and
confirmation, change-master backup under new password never leaves no valid copy; clipboard exclusion
formats/DWORD 0 verification/warning path/auto-clear/lock clear; IPC policy allowlists
(`vault:*` only shell, `vault-auth:*` only vault-auth, no `vault:reveal`), auth preload exposure,
CSP, top-frame/origin guard in the page preload; lifecycle lock triggers and key wiping; production
build exclusion of test hooks and test certificate handling.

**Phase 6 autofill/prompt unit tests (new):** IPC policies allow each page one-way channel only for
live top-frame page senders and overlay channels only for `vault-overlay`, with no reply channel and
no page/overlay access to `vault:*` or `vault-auth:*`; overlay preload exposes nothing, overlay CSP
and navigation guards, overlay state payloads never contain a password, notes or raw entry id;
origin always derived from the sending WebContents and page-supplied `origin`/`host`/`url` ignored;
HTTPS-only, top-frame-only and interstitial/tab-ownership checks; focus hint requires trusted event
plus recent activation and is suppressed for multi-password/new-password forms; exact-origin match
and username-only suggestion lists; locked state produces generic offer with zero usernames and no
match information, nonexistent vault produces no overlay; unlock-offer recovery re-checks tab,
origin, field token and freshness; overlay click validation (session live, same tab active, same
origin, unlocked, focused token) and opaque-key resolution in main; 500 ms click guard on all
overlay rows/buttons (main clock) — intents within 500 ms of initial show, state change or move are
rejected for suggestions, prompts and notices, and accepted once 500 ms has elapsed, with the guard
re-armed on each move/re-show; fill message invalidation on
blur/session end/navigation/timeout/lock and preload rejection of stale `fillId`/wrong origin;
capture acceptance rules (unlocked only, never-list origin dropped, size/shape bounds, single
password field, `autocomplete=new-password` and 2+ password fields rejected, top frame only);
trusted submit and coalesced JS-handled Enter/click triggers, script-dispatched events ignored;
pending 10 s timeout, hard 60 s expiry,
and zeroized Buffer on every terminal event (decision,
dismiss, expiry, lock, tab close, navigation after prompt, quit); Save vs Update vs identical vs
different-username precedence; Save title/url/username defaults, Update keeps title/url/notes; Not
now persists nothing; Never adds canonical origin once, caps the list, leaves existing entries,
suppresses only capture/prompt while suggestions still work, and manual Save in the sheet removes
the origin; SPA completion via `did-navigate-in-page` and `form-gone` (500 ms hidden/disconnected),
two-step hidden-username capture, cross-origin redirect prompt for the capture origin, failed login
no-prompt; overlay positioning clamped to active tab content bounds and hidden on tab switch,
window blur, navigation and lock.

**Real-app tests (fake data, temp `--user-data-dir`, test-build launcher; user profile untouched):**
a scripted launcher runs the real test build with hooks that shorten timeouts, emit simulated
`lock-screen`/`suspend` through the same handler as `powerMonitor`, and inject write-failure fault
points; it never weakens vault checks. Local test pages use fake HTTPS origins via test-only host
mapping and test certificate handling from the test-build-only module. Scenarios:
1. **Wrong origins:** entry for `https://alpha.test`; `https://beta.test` → focusing its login
   field shows no suggestion overlay, no fill can be triggered, fields stay empty, page has no vault
   API; `http://alpha.test` shows no overlay at all.
2. **Iframes:** cross-origin iframes with matching-looking login forms → focusing or submitting in
   the iframe shows no overlay and stores no capture; only top-frame fields of the matching top
   origin are offered/filled; subframe preload ignores fill messages.
3. **Navigation during fill:** race fill with top-level navigation (wrong origin and same-origin
   document replacement) → no credentials appear in the new page; stale messages ignored.
4. **Locking:** manual, inactivity, simulated lock-screen, simulated suspend, quit/relaunch → locked;
   list/copy refuse, overlay hides immediately with no usernames retained, suggestion sessions and
   pending fills end, any pending capture is zeroed and never prompts, captures submitted while
   locked are dropped; clipboard cleared if it held the secret; auth window closed; no secrets in
   DOM, overlay state or logs.
5. **Crash recovery:** hard-kill main after save → entry present and decrypts. Killed between backup
   replacement and primary rename, and between tmp write and fsync → relaunch decrypts primary or
   backup. Corrupt primary → restore from backup via auth window. Verify `.tmp`/`.bak` files
   contain no plaintext fake secrets.
6. **Clipboard in the real app:** copy fake password, inspect clipboard for exclusion markers and
   DWORD 0 payloads (or confirm UI warning path), confirm auto-clear without clobbering a user copy.
7. **Export/import:** encrypted export with no plaintext; import in a second temp profile with
   correct/wrong password; refuse create when backup exists; restore flow; import over unlocked vault
   creates timestamped copy and requires confirmation.
8. **Overlay suggestions and fill:** in the built test build with fake HTTPS pages and test-only
   certificate trust, focus a login field on the saved origin after a real click → native overlay
   appears above page content showing usernames only (no titles/URLs/passwords in overlay DOM or
   state), page keeps keyboard focus; a click on a username row within ~500 ms of the overlay
   appearing (or of a move) is ignored and fills nothing, while a click after the guard fills
   username and password with no auto-submit; clicking outside/blur/tab switch/navigation hides it
   without filling; scripted
   `focus()`, `autofocus` without a gesture, and synthetic click/submit events neither open the
   overlay nor store captures; page-crafted `rect` is clamped to page content and the overlay is
   not visible over toolbar/chrome. Verify no `vault:matches-tab`/`vault:autofill` handler exists.
9. **Locked offer and unlock:** lock vault, focus login field on a saved site and a never-saved site
   → identical generic Unlock offer with no usernames/match hint; click Unlock → auth window opens,
   overlay hidden; correct master password → suggestions appear only for the saved site's field
   still focused, no automatic fill; wrong password/cancel keeps vault locked and overlay hidden.
10. **Save / Update / Never and SPA / two-step:** (a) classic fake HTTPS form, valid submit → form
    disappears/navigates, Save prompt with host/username (no password) appears; Save writes a new
    entry (title=host, url=origin), copy it from the Passwords sheet to confirm exact fake password,
    relaunch → entry persists; (b) same login resubmitted with a different fake password → Update
    prompt, Update replaces password, keeps title/url/notes; (c) same credentials resubmitted → no
    prompt; (d) Not now → no entry, next submit prompts again; (e) Never for this site → origin in
    `store.json` never-save list, later submits store nothing and show no prompt, focus suggestions
    for an existing saved entry still work, manual Save for that origin removes it from the list;
    (f) failed login leaving the form visible → no prompt, capture zeroed after timeout; (g) SPA
    page (history.pushState or form removed) → prompt; two-step login with hidden username input →
    prompt carries the step-1 username; cross-origin HTTPS redirect after submit → prompt names the
    capture origin; (h) signup/confirm-password form and `autocomplete=new-password` → no capture or
    prompt; (i) while a prompt is pending/visible, verify tab close, navigation, vault lock and
    expiry (10 s pending, 60 s hard cap) hide/zero the capture with no subsequent prompt or save,
    and that prompt buttons ignore clicks in the first ~500 ms after the prompt appears or moves; (j) scan shell DOM, overlay
    DOM/state, store, vault files and logs for the fake password during and after each stage → no
    hits; overlay never holds the password at any point; (k) real-app check that the overlay is a
    non-activating window that never appears over browser chrome or outside the main window.

All pre-existing unit tests and Theme Studio performance guardrails stay green throughout.

### 10.1 Phase 7 real-app E2E suite and residual limitations

**Running the suite:** `npm run test:e2e` builds a test-only bundle into `.e2e-out/`
(`LENORE_TEST_BUILD=1`, `LENORE_E2E_OUT=1`), starts fake HTTPS servers on
`localhost:8443/8444/8445` (test certificate) and a plain HTTP server, and runs the 14
scenarios sequentially in temp profiles under the OS temp directory. Use
`--skip-build` to reuse `.e2e-out/`, `--only=name1,name2` to select scenarios and
`--list` to list them. Production `npm run build` writes `out/` (never the test bundle)
and `scripts/check-production-build.mjs` fails if any test-build marker is present.
The launcher never touches the user's installed app or profile.

**Phase 7 findings / notes:**
- Overlay clamping is correct against the main window's content rect (including the
  sidebar offset and shell chrome), so the suggestion overlay stays inside the window even
  when a field sits in the bottom-right corner. The E2E assertion compares against the shell
  window rect because a page's `window.screenX`/`innerWidth` do not include the sidebar
  offset.
- **Autofocus click (fixed after phase 7 review):** if a page autofocuses a login field on
  load, clicking that already-focused field produces no `focusin`. A trusted primary `click`
  listener now re-reports the focus hint through the same `vaultReportFieldFocus` helper, so
  the 5 s trusted pointer/key activation rule, top-frame HTTPS origin checks and the
  controller's 500 ms overlay click guard are unchanged; synthetic clicks are ignored. The
  core E2E scenario asserts autofocus alone (and a synthetic click) opens nothing, then a
  direct trusted click opens suggestions.
- The shell `frame-src` directive was not tightened to `'none'`: Case Files intentionally
  embeds web pages and PDF previews in iframes, which requires `'self' https: http: blob:`.
  The vault auth and overlay documents use their own strict CSP (`frame-src 'none'`).
- Static guardrails (`tests/vault-guardrails.test.mjs`) assert vault modules make no
  network imports/requests, do not log to the console, never log password/secret/master
  values, contain no eval/dynamic code loading, and use their strict CSP placeholders.

**Residual limitations / untested in E2E:**
- The 60 s hard capture cap is covered by unit tests with a fake clock, not waited out in
  the real-app suite; E2E covers the 10 s pending expiry, lock, tab close and navigation
  zeroization. The unlock-pending session timeout is likewise unit-tested.
- OS-native lock-screen/suspend/shutdown events are exercised by writing the same
  `lockForPowerEvent` handler through a test-build-only control file; real OS power
  transitions were not automated.
- Clipboard exclusion markers and DWORD 0 payloads are verified through an Electron helper;
  how each third-party clipboard manager honours those Windows formats is not testable
  here.
- The suite is Windows-oriented (PowerShell/taskkill helpers, fake localhost cert) and is
  not part of `npm run test:unit`.
- Packaged-app verification is a local `npm run package` plus a temp-profile smoke launch;
  no installer is installed or published.

## 11. Implementation phases

1. **Plumbing + auth-window skeleton (done):** explicit `sandbox: true` on the main window; add
   `vault-auth.html`, `vaultAuthPreload.ts`, role `vault-auth`, strict CSP, navigation/redirect/
   subframe/webview/window-open guards, in-memory partition, modal auth window, `vault:open-auth`
   and `vault:status` plus auth channel entries with fail-closed stubs; shell bridge exposes only
   status/open-auth; compile-time test-support alias + production-build check; tests for IPC
   policies, guards, auth preload exposure and build exclusion. No password storage.
2. **Argon2id packaging proof + crypto/storage core:** dependency, local unpacked build, packaged
   smoke test (no publish/install); otherwise scrypt. Envelope format, limits validation before KDF,
   async derivation, AES-256-GCM seal/open, atomic store with authenticated-backup promotion,
   refuse-create-over-backup; unit tests incl. fault injection.
3. **Vault manager + lifecycle + shell IPC:** create/unlock/change-master handlers on
   `vault-auth:*`; lock on manual/inactivity/lock-screen/suspend/quit; KDF queue; rate limiting;
   metadata list/search/get-for-edit/save/delete/generator; copy with Windows exclusion + verification
   + conditional auto-clear; events; unit tests.
4. **Auth-window UI + Passwords sheet:** create/unlock/change forms in the auth window; shell sheet
   locked/unlocked/add/edit/delete/search/generator/copy/lock/timeouts; write-only password; clipboard
   warning surfaced; live check in both skins.
5. **Backup restore + encrypted export/import:** restore-from-backup on missing/corrupt primary;
   export dialog; import with confirmation over unlocked vault (timestamped copy of current vault,
   damaged-vault handling), refusal to create over backup; change-master backup under new password
   with user notice about older exports; UI entry points; unit tests.
6. **Chrome-like autofill and save prompt (design revised, awaiting approval):** remove
   `vault:matches-tab`/`vault:autofill`; add one-way page/overlay channels and role
   `vault-overlay`; add the non-activating native overlay window, `vaultOverlayPreload.ts`,
   `overlay.html` with strict CSP, and `AutofillController` in main; focus suggestions with recent
   user activation and HTTPS/top-frame/sender-origin checks; locked-vault generic Unlock offer;
   click-only fill via extended `lenore:page-fill` (`fieldToken`); trusted-submit capture in main
   memory with completion signals for classic navigation, SPA route/form-gone and two-step hidden
   usernames; Save / Update / Not now / Never for this site with prompt overlay, dedupe, 10 s
   pending and 60 s hard expiry, zeroization on decisions/expiry/lock/tab close/quit; 500 ms
   click guard on overlay rows/buttons after appearing or moving; never-save
   origin list in `store.json` with undo via manual save; unit tests and the §10 real-app scenarios
   8–10.
7. **Real-app test suite + hardening pass:** end-to-end scenarios in the test-build launcher with
   temp profiles and fake data (including overlay suggestions, locked unlock offer, Save/Update/Not
   now/Never, SPA/two-step and expiry/zeroization scenarios); static guardrails (no network imports
   in vault modules, no secret logging); tighten shell `frame-src` if safe; docs/limitations; full
   typecheck, unit tests, build and package check.
