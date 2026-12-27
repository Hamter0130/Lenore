# Lenore Password Manager — Design & Threat Model

Status: approved design; phase 1 (plumbing + auth-window skeleton) in implementation.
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
  Export never writes plaintext and requires the vault to be unlocked.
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
entry in `IPC_ROLE_POLICIES` (deny-by-default). New sender role: `vault-auth`.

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
| `vault:matches-tab` | shell | `{tabId}` | Resolve that tab's WebContents; HTTPS top-frame origin, no cert interstitial, unlocked; metadata for exact-origin matches. |
| `vault:autofill` | shell | `{tabId, entryId}` | Re-verify unlock, tab ownership, HTTPS, no interstitial, exact origin; send `lenore:page-fill`. |
| `vault:lock` | shell | – | Manual lock. |

**No `vault:reveal` in v1:** passwords are write-only from the shell's perspective. The edit form
shows a blank password field with "Leave blank to keep current password"; the generator inserts into
that field; passwords leave the vault only via `vault:copy` or `vault:autofill`.

Main → shell events: `vault:locked`, `vault:changed`. Main → page: one-way
`tabWebContents.mainFrame.send('lenore:page-fill', { origin, username, password, fillId })`; there
is no page → main vault channel. Lock zeroes the in-memory key (`Buffer.fill(0)`), clears decrypted
state, pending fills and the clipboard timer (clearing the clipboard if it still holds our secret),
and closes the auth window if open.

All handlers validate argument types/shapes, return typed error codes without entry data, and never
log arguments or error messages that could contain secrets.

## 6. Autofill

- **Trigger:** explicit user action only. "For this site" shows entries from `vault:matches-tab`
  for the active tab; the user clicks **Fill**. No auto-submit, no page-rendered dropdown, no fill
  on page load.
- **Main-side verification:** resolve tab id to the engine's actual WebContents; require unlocked;
  require main-frame URL scheme `https:`; require no active/previous certificate interstitial;
  compute canonical origin (`new URL(...).origin`) and match the stored origin exactly (scheme +
  host + port, punycode-normalized; no suffix/subdomain matching). Re-check main-frame URL
  immediately before sending.
- **Expected origin in the message:** `mainFrame.send('lenore:page-fill', { origin, username, password, fillId })`.
  Only the top frame's preload receives WebContents-level messages; `webViewPreload.ts` also
  requires `process.isMainFrame && window.top === window` (the same preload runs in subframes via
  `nodeIntegrationInSubFrames`, so subframe instances ignore `lenore:page-fill` entirely).
- **Immediate re-check in the preload:** just before filling and again immediately before writing
  each value, check `location.protocol === 'https:'` and `new URL(location.href).origin === origin`
  from the message. On any mismatch or navigation/DOM replacement, abort without filling and without
  logging. A queued message surviving a navigation cannot fill the new document because its
  `location.origin` will not match. `fillId` lets the preload ignore stale fills.
- **Fill implementation:** isolated preload world; small deterministic heuristic finds visible,
  editable, enabled fields in the top document (type=password for password; nearest preceding
  text/email/tel input or autocomplete attributes for username; single-password fallback); set via
  the native value setter; dispatch bubbling `input` and `change`. Values are never exposed on
  `window`, persisted, or sent anywhere except the form fields.
- Sensitive operations are driven only by main-initiated IPC, never page-dispatched DOM events.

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

## 9. Threat model

**Protects against:** offline theft of `vault.json`, `vault.bak.json`, timestamped pre-import
copies and export files (AES-256-GCM, Argon2id/scrypt + per-vault salt); tampering (GCM + AAD);
wrong-origin fill, cross-origin iframe fill, fill after navigation (main re-check + expected-origin
check in preload + top-frame only); pages requesting credentials (no vault IPC for `page`, preload
exposes nothing); shell reading the master password (dedicated sandboxed auth window, separate
preload, disjoint IPC roles); shell reading stored passwords (write-only vault; copy and autofill in
main); network leakage (no network APIs in vault code); logs/temp files (ciphertext only, typed
errors, no secret logging); Windows clipboard history/cloud sync (registered exclusion formats when
verified, UI warning otherwise); crash recovery (fsync + atomic rename + authenticated backup;
refuse create over backup; restore/import flows); test hooks leaking into production (compile-time
module selection + build check).

**Does not protect against:** malware/keyloggers/OS compromise or admin; a compromised auth window
or Electron itself; a compromised shell renderer acting as an unlocked user (metadata, edits,
deletes, copy, autofill — but not the master password or password readout); a website reading values
after the user chooses to fill; malicious extensions with page access; third-party clipboard managers
ignoring Windows markers, or clipboard contents while present; memory paging/hibernation/crash
dumps; rollback to an older valid vault file; deletion/DoS by someone with filesystem write access;
forgotten master password (no recovery by design); field-heuristic misfill within the correct origin.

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

**Real-app tests (fake data, temp `--user-data-dir`, test-build launcher; user profile untouched):**
a scripted launcher runs the real test build with hooks that shorten timeouts, emit simulated
`lock-screen`/`suspend` through the same handler as `powerMonitor`, and inject write-failure fault
points; it never weakens vault checks. Local test pages use fake HTTPS origins via test-only host
mapping and test certificate handling from the test-build-only module. Scenarios:
1. **Wrong origins:** entry for `https://alpha.test`; `https://beta.test` → no matches, autofill
   rejected, fields empty, page has no vault API.
2. **Iframes:** cross-origin iframes with matching-looking forms → only top-frame fields of the
   matching top origin are filled; iframe fields stay empty; subframe preload ignores fill messages.
3. **Navigation during fill:** race fill with top-level navigation (wrong origin and same-origin
   document replacement) → no credentials appear in the new page; stale messages ignored.
4. **Locking:** manual, inactivity, simulated lock-screen, simulated suspend, quit/relaunch → locked;
   list/autofill/copy refuse; clipboard cleared if it held the secret; auth window closed; no secrets
   in DOM or logs.
5. **Crash recovery:** hard-kill main after save → entry present and decrypts. Killed between backup
   replacement and primary rename, and between tmp write and fsync → relaunch decrypts primary or
   backup. Corrupt primary → restore from backup via auth window. Verify `.tmp`/`.bak` files
   contain no plaintext fake secrets.
6. **Clipboard in the real app:** copy fake password, inspect clipboard for exclusion markers and
   DWORD 0 payloads (or confirm UI warning path), confirm auto-clear without clobbering a user copy.
7. **Export/import:** encrypted export with no plaintext; import in a second temp profile with
   correct/wrong password; refuse create when backup exists; restore flow; import over unlocked vault
   creates timestamped copy and requires confirmation.

All pre-existing unit tests and Theme Studio performance guardrails stay green throughout.

## 11. Implementation phases

1. **Plumbing + auth-window skeleton (current):** explicit `sandbox: true` on the main window; add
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
6. **Autofill:** `vault:matches-tab`, `vault:autofill`, expected-origin `lenore:page-fill`,
   top-frame/origin immediate checks in `webViewPreload`, fill heuristics, "For this site" UI; tests.
7. **Real-app test suite + hardening pass:** end-to-end scenarios in the test-build launcher with
   temp profiles and fake data; static guardrails (no network imports in vault modules, no secret
   logging); tighten shell `frame-src` if safe; docs/limitations; full typecheck, unit tests, build
   and package check.
