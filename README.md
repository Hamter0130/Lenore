# Lenore

Lenore is an ultra-lean, privacy-first Chromium browser for Windows, built on castLabs Electron for Content Security (ECS). It ships with built-in uBlock Origin, a Three-Tier Sidebar, Spaces, a Command Bar, Lenore Mini, Peek, Air Traffic Control, Boosts, Easels and a local-only password vault — in a dark frosted-glass interface.

## Privacy posture

- **Ad and tracker blocking is fail-closed.** uBlock Origin is bundled and runs at startup; external http(s) documents wait behind a readiness gate until uBO reports filtering is ready. If it never becomes ready, navigation fails closed rather than loading unfiltered. Local/internal pages are never gated.
- **No telemetry.** Lenore has no analytics, crash reporting or usage tracking, and makes no background calls home.
- **Your data stays local.** Spaces, history, permissions, case files and the password vault live in your local profile. The vault is encrypted locally (Argon2id + authenticated encryption); there is no cloud sync or recovery service.
- **Filter lists update on demand.** uBO auto-update is disabled; bundled lists are used and newer lists are fetched only when you press "Update filter lists now".
- **In-app updates.** Installed builds check GitHub Releases for newer versions and let you download them in-app, then restart to install from Settings > About. Updates never install without your action, and automatic checks can be turned off in Settings > About. Downloaded updates are verified against the SHA-512 hash in latest.yml. Portable builds skip update checks entirely and make no update network request.

## Code Signing Policy

Lenore is free, open-source software released under the GPL-3.0 license. Every release is built from the public source in this repository with the pinned castLabs Electron runtime and build scripts, and published on GitHub Releases, so the source, version tag and release assets can be inspected by anyone.

Code signing for Windows is pending through the SignPath Foundation's open-source signing program. Until that is approved, the installer and portable executable are **not Authenticode-signed** and Windows SmartScreen may show "Windows protected your PC" on first launch - a temporary warning while SignPath Foundation signing is pending:

1. Click **More info**.
2. Click **Run anyway**.

Only run builds you built yourself or downloaded from the official GitHub Releases page. A VMP signature from castLabs EVS is **not** an Authenticode signature and does not remove the SmartScreen warning.

## Build from source

Requirements: Windows 10/11 x64, Node.js 20 or newer, npm, and Git. The castLabs ECS Electron runtime is pinned in `package.json` and `electron-builder.yml`.

```powershell
npm install
npm run dev       # development (electron-vite dev)
npm run typecheck # TypeScript checks for main/preload and renderer
npm run test:unit # unit tests
npm run build     # production renderer/main build + production-build guard
npm run package   # build and package Windows installer + portable
```

`npm run package` writes to `dist/`:

- `dist/Lenore Setup 1.0.0.exe` — NSIS installer (silent install supported with `/S`)
- `dist/Lenore 1.0.0.exe` — portable build

The packaging step also applies hardened Electron fuses (RunAsNode off, Node inspect/`NODE_OPTIONS` off, cookie encryption on, embedded asar integrity and asar-only loading on) before any signing hooks run.

### Optional: castLabs EVS VMP signing

Widevine streaming services that enforce VMP reject the development VMP signature in public ECS builds. To apply a production VMP signature during packaging, install Python 3.7+, `castlabs-evs`, and sign in with a free EVS account, then set `LENORE_EVS_VMP=1`:

```powershell
python -m pip install --upgrade castlabs-evs
python -m castlabs_evs.account signup   # once; use `reauth` when tokens expire
$env:LENORE_EVS_VMP = "1"
npm run package
```

The `afterSign` hook (`scripts/evs-vmp-after-sign.cjs`) runs only when `LENORE_EVS_VMP=1`. Credentials can be passed non-interactively via `EVS_ACCOUNT_NAME` / `EVS_PASSWD`. Optional overrides:

- `LENORE_EVS_PYTHON` — Python executable (default `python`)
- `LENORE_EVS_PERSISTENT=1` — request a persistent-download VMP signature (not needed for streaming-only use)

Without a real Authenticode certificate the hook still signs the unpacked app directory, but the Windows SmartScreen warning remains. Never store EVS credentials in the repository; keep them in your local environment.

## License

Lenore is licensed under the **GNU General Public License v3.0 only** (`GPL-3.0-only`). See [LICENSE](LICENSE). This keeps the project cleanly compatible with the bundled GPLv3 uBlock Origin extension.

## Third-party credits

- **[uBlock Origin](https://github.com/gorhill/uBlock)** — GPL-3.0. Its Chromium build is bundled under `extensions/ublock-origin/uBlock0.chromium` (with its license and third-party notices). Lenore carries a local patch in `extensions/ublock-origin/uBlock0.chromium/js/vapi-background.js`: `cacheManagedStorage` skips rewriting an unchanged managed-storage cache (and skips caching an empty policy) to avoid a slow first storage write stalling startup. The bundled source, including this modification, is part of this repository.
- **Fonts** — Space Grotesk, Caveat, Nunito and Patrick Hand are bundled under the SIL Open Font License 1.1 (`src/renderer/src/assets/fonts/`); Inter and JetBrains Mono are used on the website under the OFL. License texts are included alongside the font files. The bundled uBlock Origin includes Inter, Metropolis and Font Awesome assets under their own notices.
- **castLabs Electron for Content Security (ECS)** — Lenore is built on `electron 45.5.0+wvcus` from the public [castlabs/electron-releases](https://github.com/castlabs/electron-releases) project, which provides Widevine CDM support. Optional VMP signing uses castLabs EVS. Lenore is not affiliated with or endorsed by castLabs.
- **Other dependencies** — see `package.json` and `package-lock.json`; their license texts are available in `node_modules` after `npm install`.

Lenore is an independent project and is not affiliated with Google, Chromium, uBlock Origin's maintainers, or the browser vendors whose import formats it supports.
