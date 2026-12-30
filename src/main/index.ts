import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  screen,
  shell,
  systemPreferences
} from 'electron'
import { release } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { getAppIcon } from './appIcon'
import { BrowserEngine } from './browserEngine'
import { applyShieldLaunchSwitches } from './shields'
import { applyGlobalUserAgentFallback, buildChromeUserAgent } from './userAgent'
import { ASSET_SCHEME, registerAssetProtocol } from './assets'
import { applyDnsSettings } from './dns'
import { storeManager } from './store'
import { configureDrm } from './drm'
import { IPC_ROLE_POLICIES } from './ipcPolicies'
import { assertSenderRole, requireSenderRole, resolveSenderRole } from './senderGuard'
import {
  createRendererUrlGuard,
  hardenPrivilegedWebContents,
  resolveDevRendererUrl
} from './navigationGuard'
import { createVaultAuthController, type VaultAuthController } from './vaultAuthWindow'
import { createVaultOverlayWindow, type VaultOverlayWindow } from './vaultOverlayWindow'
import { createAutofillController, type AutofillController } from './autofillController'
import { canonicalHttpsOrigin } from '../shared/vaultAutofill'
import { createCaseCardBuffer } from './caseCardBuffer'
import { createVaultManager, type VaultManager } from './vault/manager'
import { nodeVaultFs } from './vault/store'
import { createElectronVaultClipboard } from './vault/electronClipboard'
import { vaultDirFor } from './vault/store'
import {
  installTestHooks,
  isTestBuild,
  pickCsvPathOverride,
  pickExportPathOverride,
  pickImportPathOverride,
  registerTestControl,
  vaultTimingOverrides,
  wrapVaultFs
} from '@lenore/test-support'
import { runVaultKdfSmokeCli } from '@lenore/vault-kdf-smoke'
import {
  VAULT_DEFAULT_AUTO_LOCK_MS,
  VAULT_DEFAULT_CLIPBOARD_CLEAR_MS,
  type VaultAuthStatus
} from '../shared/vaultAuth'
import { WALLPAPER_SCHEME, resolveWallpaperPath } from './wallpaper'
import { normalizeWebsiteTheme, websiteThemeToSource } from './websiteTheme'
import type { BrowserSettings, GlassPreviewVars, MediaToolName, ShieldSiteRule } from '../shared/types'
import { scopeSettingsPatch } from '../shared/settingsScope'
import { resolveUiSkin } from '../shared/uiSkin'
import {
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  SETUP_EXIT_RESIZE_MS,
  defaultWindowBounds,
  interpolateSetupExitBounds,
  normalizeWindowBounds,
  resolveWindowBounds,
  setupWindowBounds,
  setupWindowMinSize,
  type WindowBounds
} from '../shared/windowState'
import { shouldShowFirstRun } from '../shared/onboarding'
import { EXIT_FULLSCREEN_ACTION } from '../shared/fullscreenExitOverlay'
import {
  OVERLAY_SCROLLBAR_RELAUNCH_ENV,
  overlayScrollbarRelaunchArgs
} from '../shared/chromiumFlags'
import { findForbiddenDebugLaunch } from './launchGuard'
import { createUpdateService, type UpdateService } from './updater'
import {
  idleUpdateStatus,
  parseUpdateCheckRequest,
  parseUpdateEmptyRequest,
  parseUpdateOpenReleaseRequest
} from '../shared/updates'

// Packaged production builds must reject debug launch switches before
// anything else happens: no relaunch, no single-instance lock, no window,
// no vault unlock. Dev and test builds keep debugging available.
const forbiddenDebugLaunch = findForbiddenDebugLaunch(process.argv.slice(1), process.env, {
  isPackaged: app.isPackaged,
  isTestBuild
})
if (forbiddenDebugLaunch) {
  console.error(`[Lenore] refusing to start: ${forbiddenDebugLaunch}`)
  app.exit(1)
}

// Scrollbar parity with Chrome/Helium: the native `OverlayScrollbar` feature
// (auto-hiding overlay scrollbars that follow the OS preference, zero layout
// gutter) is read by Chromium before this script runs in Electron 44+, so
// `app.commandLine.appendSwitch('enable-features', ...)` cannot enable it
// (electron/electron#53350). Relaunch once with the switch merged onto the
// real command line. Explicit `--enable-features=OverlayScrollbar:mode/...` or
// `--disable-features=OverlayScrollbar` arguments are respected and skip this.
// `app.exit(0)` terminates the process immediately, so nothing below runs in
// the instance that requested the relaunch.
if (!process.env[OVERLAY_SCROLLBAR_RELAUNCH_ENV]) {
  const relaunchArgs = overlayScrollbarRelaunchArgs(process.argv.slice(1), process.platform)
  if (relaunchArgs) {
    process.env[OVERLAY_SCROLLBAR_RELAUNCH_ENV] = '1'
    app.relaunch({ args: relaunchArgs })
    app.exit(0)
  }
}

// Serve the homepage wallpaper through a private, secure scheme so the
// sandboxed shell renderer can draw local images without file:// access.
// `lenore-asset://` serves favicons and media artwork that the main process
// fetched through the owning Space's session, keeping the shell's default
// session free of page-driven network requests.
protocol.registerSchemesAsPrivileged([
  {
    // corsEnabled lets the shell read wallpaper pixels for the logo ink
    // sampler; the handler below only grants CORS to the shell's own origin.
    scheme: WALLPAPER_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
  },
  {
    scheme: ASSET_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
])

// Debloating. Electron 45 still loads the unpacked MV2
// uBlock Origin build even though Chrome's MV2 feature gates are gone.
app.commandLine.appendSwitch(
  'disable-features',
  [
    'OptimizationHints',
    'MediaRouter',
    'Translate',
    'InterestFeedContentSuggestions',
    'AutofillServerCommunication',
    'CalculateNativeWinOcclusion',
    // Network-time queries (used for certificate/clock checks) are not needed.
    'NetworkTimeServiceQuerying'
  ].join(',')
)
app.commandLine.appendSwitch('disable-background-networking')
// The Chromium component updater is gated at runtime by src/main/drm.ts
// (Privacy panel -> DRM playback, OFF by default): when disabled,
// components.updatesEnabled = false stops the updater from fetching anything,
// including the Widevine CDM. When enabled, castlabs ECS downloads/refreshes
// the CDM on demand and the updater is switched back off once it settles.
app.commandLine.appendSwitch('disable-domain-reliability')
app.commandLine.appendSwitch('disable-sync')
app.commandLine.appendSwitch('disable-breakpad')
app.commandLine.appendSwitch('disable-field-trial-config')
app.commandLine.appendSwitch('disable-client-side-phishing-detection')
app.commandLine.appendSwitch('dns-prefetch-disable')
app.commandLine.appendSwitch('no-first-run')
app.commandLine.appendSwitch('no-default-browser-check')
app.commandLine.appendSwitch('metrics-recording-only')
app.commandLine.appendSwitch('no-pings')
app.commandLine.appendSwitch('enable-quic')

let mainWindow: BrowserWindow | null = null
// True while the main window is presenting the compact first-run setup. Its
// geometry is temporary: it is never persisted as the browser window state.
let setupWindowActive = false
// Per-frame timer that eases the window back to the browser bounds while the
// setup overlay fades out. Cleared when setup is re-entered or the window closes.
let setupExitTimer: ReturnType<typeof setInterval> | null = null
let engine: BrowserEngine | null = null
let updateService: UpdateService | null = null
let vaultAuth: VaultAuthController | null = null
let vaultManager: VaultManager | null = null
let vaultOverlay: VaultOverlayWindow | null = null
let autofillController: AutofillController | null = null

// Test-build-only packaged KDF proof (selected at build time via the alias;
// the production stub always returns false, so this block is just the normal
// single-instance launch path in production).
const smokeRequested = runVaultKdfSmokeCli(process.argv, {
  exit: (code) => app.exit(code)
})
if (!smokeRequested) {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.exit(0)
  } else {
    bootstrapApp()
  }
}

function bootstrapApp(): void {
  // PRIV-01: set the process-wide UA fallback before any session or worker
  // exists. Session overrides alone leave SharedWorker/ServiceWorker requests
  // on Electron's default UA, which makes Cloudflare Turnstile fail (600010).
  applyGlobalUserAgentFallback(app, buildChromeUserAgent())

  // Match the AppUserModelID baked into the Start-menu/desktop shortcuts so
  // Windows groups and badges the taskbar button under Lenore's own icon.
  if (process.platform === 'win32') app.setAppUserModelId('com.lenore.browser')

  // Lenore Shields launch switches (Global Privacy Control + third-party
  // cookie blocking) must be applied before Chromium initializes.
  const bootStore = storeManager.load()
  applyShieldLaunchSwitches(bootStore.settings)
  // App-wide WebRTC IP handling policy (public interfaces only) must be set
  // before Chromium starts. It cannot be overridden per site; the Privacy
  // panel can switch it off for the next launch and applies "default" to
  // live views immediately.
  if (bootStore.settings.webrtcLeakProtection !== false) {
    app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'default_public_interface_only')
  }

  app.on('second-instance', (_event, argv) => {
    const url = extractUrlFromArgv(argv)
    if (url && engine) {
      void engine.routeIncomingUrl(url, 'External')
    } else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  let quitting = false

  app.whenReady().then(async () => {
    // Test-build-only hooks; production resolves a no-op stub at build time.
    installTestHooks()
    // Widevine / component updater gate (Privacy panel -> DRM playback).
    // Off by default: no component-updater connection or CDM download runs.
    // Applied before any window exists (Electron 45 starts the component
    // updater at launch). Never awaited here - enabling DRM must not hold up
    // the window, and the CDM install continues in the background.
    configureDrm(storeManager.get().settings.drmPlayback === true, true)
    const bootStore = storeManager.load()
    // Restore the forced website appearance before any window or page view
    // exists, so the first Chromium loads already see the saved preference.
    const bootSpace =
      bootStore.spaces.find((s) => s.id === bootStore.activeSpaceId) || bootStore.spaces[0]
    nativeTheme.themeSource = websiteThemeToSource(
      normalizeWebsiteTheme(bootSpace?.theme.websiteAppearance ?? bootStore.settings.websiteTheme)
    )
    // Origins that may read wallpaper bytes through CORS: the packaged shell
    // (loaded from file://, which sends Origin: null) and, during development,
    // the Vite dev server. Anything else gets the plain no-CORS response.
    const wallpaperCorsOrigins = new Set<string>(['null'])
    const devRendererUrl = resolveDevRendererUrl(
      process.env['ELECTRON_RENDERER_URL'],
      app.isPackaged
    )
    if (devRendererUrl) {
      try {
        wallpaperCorsOrigins.add(new URL(devRendererUrl).origin)
      } catch {
        // ignore a malformed dev URL
      }
    }
    protocol.handle(WALLPAPER_SCHEME, async (request) => {
      try {
        const url = new URL(request.url)
        // lenore-wallpaper://home/<encoded file name>
        const file = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
        const imagePath = url.hostname === 'home' ? resolveWallpaperPath(file) : null
        if (!imagePath) return new Response('Not found', { status: 404 })
        const response = await net.fetch(pathToFileURL(imagePath).toString())
        const origin = request.headers.get('origin')
        if (!origin || !wallpaperCorsOrigins.has(origin)) return response
        const headers = new Headers(response.headers)
        headers.set('Access-Control-Allow-Origin', origin)
        headers.append('Vary', 'Origin')
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers
        })
      } catch {
        return new Response('Bad request', { status: 400 })
      }
    })
    registerAssetProtocol()
    // DNS mode (System DNS by default, or Secure DoH only) applies to new
    // host lookups from here on; must be called after `ready`.
    try {
      applyDnsSettings(bootStore.settings)
    } catch (err) {
      console.warn('[DNS] Could not configure host resolver:', err)
    }
    mainWindow = createMainWindow()
    engine = new BrowserEngine(
      resolveDevRendererUrl(process.env['ELECTRON_RENDERER_URL'], app.isPackaged),
      join(__dirname, '../renderer/index.html')
    )
    // Warm the active Space's session (uBlock Origin load) now, in parallel
    // with the rest of window/vault startup. The fail-closed readiness gate is
    // unchanged: external documents still wait for readyToFilter.
    engine.warmActiveSpaceSession()
    // Local-only password manager: main owns the keys, decrypted vault state,
    // operation queue, rate limiting, auto-lock and clipboard policy. The
    // renderers only ever receive the shell/auth IPC surfaces.
    const vaultTiming = vaultTimingOverrides()
    vaultManager = createVaultManager({
      dir: vaultDirFor(app.getPath('userData')),
      clipboard: createElectronVaultClipboard(),
      fs: wrapVaultFs(nodeVaultFs),
      autoLockMs: vaultTiming.autoLockMs,
      clipboardClearMs: vaultTiming.clipboardClearMs,
      getNeverSaveOrigins: () => storeManager.getVaultNeverSaveOrigins(),
      emit: (channel, payload) => {
        // Autofill overlay reacts to lock/change before the shell re-renders.
        try {
          if (channel === 'vault:locked') autofillController?.notifyVaultLocked()
          else if (channel === 'vault:changed') autofillController?.notifyVaultChanged()
        } catch {
          // ignore
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(channel, payload)
        }
      },
      closeAuthWindow: () => vaultAuth?.close(),
      pickImportPath: async () => {
        const override = pickImportPathOverride()
        if (override !== null) return override
        const result = await dialog.showOpenDialog({
          title: 'Import encrypted vault',
          properties: ['openFile'],
          filters: [
            { name: 'Lenore encrypted vault', extensions: ['lenorevault'] },
            { name: 'All files', extensions: ['*'] }
          ]
        })
        if (result.canceled || result.filePaths.length === 0) return null
        return result.filePaths[0] ?? null
      },
      pickCsvPath: async () => {
        const override = pickCsvPathOverride()
        if (override !== null) return override
        const result = await dialog.showOpenDialog({
          title: 'Import passwords from CSV',
          properties: ['openFile'],
          filters: [
            { name: 'Password CSV', extensions: ['csv'] },
            { name: 'All files', extensions: ['*'] }
          ]
        })
        if (result.canceled || result.filePaths.length === 0) return null
        return result.filePaths[0] ?? null
      },
      pickExportPath: async (suggestedName) => {
        const override = pickExportPathOverride(suggestedName)
        if (override !== null) return override
        const options: Electron.SaveDialogOptions = {
          title: 'Export encrypted vault',
          defaultPath: join(app.getPath('documents'), suggestedName),
          filters: [
            { name: 'Lenore encrypted vault', extensions: ['lenorevault'] },
            { name: 'All files', extensions: ['*'] }
          ],
          properties: ['createDirectory', 'showOverwriteConfirmation']
        }
        const parent = mainWindow
        const result =
          parent && !parent.isDestroyed()
            ? await dialog.showSaveDialog(parent, options)
            : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) return null
        return result.filePath
      }
    })
    const currentUiSkin = () => resolveUiSkin(storeManager.get().settings)
    // Dedicated password-manager auth window controller.
    vaultAuth = createVaultAuthController({
      getParentWindow: () => mainWindow,
      preloadPath: join(__dirname, '../preload/vaultAuthPreload.js'),
      authHtmlPath: join(__dirname, '../renderer/vault-auth.html'),
      devRendererUrl: resolveDevRendererUrl(
        process.env['ELECTRON_RENDERER_URL'],
        app.isPackaged
      ),
      getSkin: currentUiSkin,
      getVaultPresence: () =>
        vaultManager
          ? vaultManager.getPresence()
          : Promise.resolve({ hasPrimary: false, hasBackup: false }),
      onClosed: () => {
        vaultManager?.cancelAuth()
        autofillController?.onAuthWindowClosed()
      }
    })
    // Password-manager autofill overlay (phase 6): a separate, lazy,
    // non-activating hidden window. Main owns the state machine and computes
    // all origins from the engine's WebContents snapshot; the page and overlay
    // only ever exchange one-way messages through the guarded controllers.
    vaultOverlay = createVaultOverlayWindow({
      getParentWindow: () => mainWindow,
      preloadPath: join(__dirname, '../preload/vaultOverlayPreload.js'),
      overlayHtmlPath: join(__dirname, '../renderer/vault-overlay.html'),
      devRendererUrl: resolveDevRendererUrl(
        process.env['ELECTRON_RENDERER_URL'],
        app.isPackaged
      ),
      getSkin: currentUiSkin
    })
    autofillController = createAutofillController({
      engine: {
        getTabState: (tabId) => engine?.getAutofillTabState(tabId) ?? null,
        sendFill: (tabId, message) => engine?.sendAutofillFill(tabId, message) ?? false,
        sendSuggestionState: (tabId, state) =>
          engine?.sendAutofillSuggestState(tabId, state) ?? false
      },
      vault: {
        isLocked: () => vaultManager?.isLocked() ?? true,
        getPresence: () =>
          vaultManager
            ? vaultManager.getPresence()
            : Promise.resolve({ hasPrimary: false, hasBackup: false }),
        matchesForOrigin: (origin) =>
          vaultManager
            ? vaultManager.matchesForOrigin(origin)
            : Promise.resolve({ ok: false, error: 'locked' as const }),
        readForFill: (entryId) =>
          vaultManager
            ? vaultManager.readForFill(entryId)
            : Promise.resolve({ ok: false, error: 'locked' as const }),
        classifyCapture: (origin, username, password) =>
          vaultManager
            ? vaultManager.classifyCapture(origin, username, password)
            : Promise.resolve({ ok: false, error: 'locked' as const }),
        commitCapture: (origin, username, password) =>
          vaultManager
            ? vaultManager.commitCapture(origin, username, password)
            : Promise.resolve({ ok: false, error: 'locked' as const }),
        requestUnlock: () => {
          void vaultAuth?.open('unlock')
        },
        getNeverSaveOrigins: () => storeManager.getVaultNeverSaveOrigins(),
        addNeverSaveOrigin: (origin) => {
          storeManager.addVaultNeverSaveOrigin(origin)
        }
      },
      overlay: {
        show: (bounds, state) => vaultOverlay?.show(bounds, state),
        update: (bounds, state) => vaultOverlay?.update(bounds, state),
        hide: (state) => vaultOverlay?.hide(state),
        isVisible: () => vaultOverlay?.isVisible() ?? false
      }
    })
    engine.setAutofillObserver({
      onActiveTabChanged: (tabId) => autofillController?.notifyActiveTabChanged(tabId),
      onTabClosed: (tabId) => autofillController?.notifyTabClosed(tabId),
      onNavigationStart: (tabId, wcId, url) =>
        autofillController?.notifyNavigationStart(tabId, wcId, url),
      onNavigationCommit: (tabId, wcId, url, isInPage, pathOrQueryChanged) =>
        autofillController?.notifyNavigationCommit(
          tabId,
          wcId,
          url,
          isInPage,
          pathOrQueryChanged
        ),
      onLayoutChanged: () => autofillController?.notifyLayoutChanged()
    })
    // OS session events lock the vault immediately (not queued). The test
    // launcher drives the same handler through test-build-only hooks.
    const lockForPowerEvent = (reason: 'lock-screen' | 'suspend' | 'shutdown'): void => {
      void vaultManager?.lock(reason)
    }
    powerMonitor.on('lock-screen', () => lockForPowerEvent('lock-screen'))
    powerMonitor.on('suspend', () => lockForPowerEvent('suspend'))
    powerMonitor.on('shutdown', () => lockForPowerEvent('shutdown'))
    registerTestControl({
      lockScreen: () => lockForPowerEvent('lock-screen'),
      suspend: () => lockForPowerEvent('suspend'),
      shutdown: () => lockForPowerEvent('shutdown')
    })
    mainWindow.on('focus', () => autofillController?.notifyMainWindowFocus())
    mainWindow.on('blur', () => autofillController?.notifyMainWindowBlur())
    mainWindow.on('minimize', () => autofillController?.notifyMainWindowMinimized())
    mainWindow.on('restore', () => autofillController?.notifyMainWindowRestore())
    const layoutChanged = (): void => autofillController?.notifyLayoutChanged()
    mainWindow.on('move', layoutChanged)
    mainWindow.on('resize', layoutChanged)
    mainWindow.on('maximize', layoutChanged)
    mainWindow.on('unmaximize', layoutChanged)
    mainWindow.on('enter-full-screen', layoutChanged)
    mainWindow.on('leave-full-screen', layoutChanged)
    mainWindow.on('show', layoutChanged)
    // In-app auto-updates via electron-updater (GitHub Releases). Shell-only
    // IPC, disabled cleanly in dev and portable builds; downloads and installs
    // only run when the user chooses them in Settings > About.
    updateService = createUpdateService({
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      platform: process.platform,
      env: process.env,
      isAutoCheckEnabled: () => storeManager.get().settings.updateChecksEnabled !== false,
      onStatus: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lenore:update-status-changed', status)
        }
      }
    })
    registerIpc(engine)
    // Closing the main window ends the browser: quit explicitly rather than
    // relying only on `window-all-closed`, so no helper window or background
    // page can keep the process tree alive after the user closed the browser.
    mainWindow.on('closed', () => {
      // Zeroize any captured/queued secret and hide the overlay before the
      // vault lock and window teardown.
      try {
        autofillController?.notifyMainWindowClosed()
      } catch {
        // ignore
      }
      disposeAutofill()
      // Lock first: wipes the key/decrypted state, closes the auth window and
      // clears our clipboard secret if it is still there.
      void vaultManager?.lock('window-closed')
      updateService?.dispose()
      updateService = null
      // The auth window is modal to the main window; close it explicitly so no
      // vault-auth WebContents can outlive the shell it belongs to.
      vaultAuth?.close()
      cancelSetupExitAnimation()
      mainWindow = null
      if (process.platform !== 'darwin' && !quitting) app.quit()
    })
    await engine.init(mainWindow)
    // One-time update check after startup settles; it never blocks the
    // window and makes no request when disabled (portable/dev/off).
    updateService?.scheduleStartupCheck()

    const initialUrl = extractUrlFromArgv(process.argv)
    if (initialUrl) {
      void engine.routeIncomingUrl(initialUrl, 'External')
    }
  })

  let forgetFlushed = false
  const lockVaultOnQuit = (): Promise<void> => {
    if (!vaultManager || vaultManager.isLocked()) return Promise.resolve()
    return vaultManager.lock('quit')
  }
  app.on('before-quit', (event) => {
    quitting = true
    // Capture the final geometry before the store is written so quitting
    // through any path (app menu, OS shutdown, window close) remembers it.
    persistMainWindowState()
    if (!forgetFlushed && engine) {
      // "Forget me when I close this site": clear marked sites before exit,
      // but never hold shutdown hostage for more than a moment.
      event.preventDefault()
      forgetFlushed = true
      const finish = (): void => {
        // Clearing our clipboard secret is synchronous on Windows; the race
        // only guards against a stuck clipboard read.
        const lockTimeout = new Promise<void>((resolve) => setTimeout(resolve, 300))
        void Promise.race([lockVaultOnQuit(), lockTimeout]).then(() => {
          persistMainWindowState()
          storeManager.saveImmediate()
          try {
            autofillController?.notifyMainWindowClosed()
          } catch {
            // ignore
          }
          disposeAutofill()
          engine?.destroy()
          app.quit()
        })
      }
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, 1200))
      void Promise.race([engine.flushForgetOnClose(), timeout]).then(finish, finish)
      return
    }
    void lockVaultOnQuit()
    storeManager.saveImmediate()
    disposeAutofill()
    engine?.destroy()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}

function disposeAutofill(): void {
  try {
    engine?.setAutofillObserver(null)
  } catch {
    // ignore
  }
  try {
    autofillController?.destroy()
  } catch {
    // ignore
  }
  autofillController = null
  try {
    vaultOverlay?.destroy()
  } catch {
    // ignore
  }
  vaultOverlay = null
}

function extractUrlFromArgv(argv: string[]): string | null {
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('http://') || arg.startsWith('https://')) {
      return arg
    }
  }
  return null
}

/**
 * Windows 11 22H2 (build 22621)+ can paint the DWM Mica backdrop behind the
 * window. With a transparent window background colour the shell's translucent
 * theme tint then lets the OS Mica glass (desktop wallpaper, blurred and
 * hue-shifted by DWM) breathe through the whole browser. Older Windows builds
 * keep the solid #0e0e14 fallback.
 */
function osMicaAvailable(): boolean {
  if (process.platform !== 'win32') return false
  const build = Number(release().split('.')[2] ?? 0)
  return Number.isFinite(build) && build >= 22621
}

/** Snapshot a window's normal bounds and maximized state into the store. */
function persistWindowGeometry(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed() || win.isFullScreen()) return
  // The compact setup window is not the browser window: ignore its size,
  // position and maximize state so Finish/Skip (or quitting midway) always
  // returns to the user's saved browser geometry.
  if (setupWindowActive) return
  const normal = win.getNormalBounds()
  const data = storeManager.get()
  data.windowBounds = {
    x: normal.x,
    y: normal.y,
    width: normal.width,
    height: normal.height
  }
  data.windowMaximized = win.isMaximized()
}

function persistMainWindowState(): void {
  persistWindowGeometry(mainWindow)
}

/**
 * Apply bounds and nudge for Electron's Windows rounding: on scaled displays
 * setBounds()/getBounds() can round a frameless window a pixel or two larger
 * than requested, and saving that rounded result every launch makes the
 * window creep. Re-query the real bounds and correct the request until it
 * matches the target (or stops improving).
 */
function applyWindowBounds(win: BrowserWindow, target: WindowBounds): void {
  const tried = new Set<string>()
  let request: WindowBounds = { ...target }
  let bestRequest: WindowBounds = { ...target }
  let bestDiff = Number.POSITIVE_INFINITY
  for (let attempt = 0; attempt < 6; attempt++) {
    const key = `${request.x},${request.y},${request.width},${request.height}`
    if (tried.has(key)) break
    tried.add(key)
    win.setBounds(request)
    const actual = win.getBounds()
    const diff =
      Math.abs(actual.x - target.x) +
      Math.abs(actual.y - target.y) +
      Math.abs(actual.width - target.width) +
      Math.abs(actual.height - target.height)
    if (diff === 0) return
    if (diff < bestDiff) {
      bestDiff = diff
      bestRequest = { ...request }
    }
    const next: WindowBounds = {
      x: request.x + (target.x - actual.x),
      y: request.y + (target.y - actual.y),
      width: request.width + (target.width - actual.width),
      height: request.height + (target.height - actual.height)
    }
    if (
      next.x === request.x &&
      next.y === request.y &&
      next.width === request.width &&
      next.height === request.height
    ) {
      break
    }
    request = next
  }
  win.setBounds(bestRequest)
}

/** Bounds the normal browser window should return to on Finish/Skip. */
function browserWindowBounds(): WindowBounds {
  const persisted = storeManager.get()
  const saved = resolveWindowBounds(
    normalizeWindowBounds(persisted.windowBounds),
    screen.getAllDisplays().map((display) => display.workArea)
  )
  return saved ?? defaultWindowBounds(screen.getPrimaryDisplay().workArea)
}

function cancelSetupExitAnimation(): void {
  if (setupExitTimer !== null) {
    clearInterval(setupExitTimer)
    setupExitTimer = null
  }
}

/**
 * Temporarily turns the main window into the compact, centered first-run
 * setup window (used for a fresh profile and when setup is replayed from
 * Settings). No new IPC surface: the window stays the same BrowserWindow.
 */
function enterSetupWindow(win: BrowserWindow): void {
  if (win.isDestroyed() || setupWindowActive) return
  cancelSetupExitAnimation()
  setupWindowActive = true
  const workArea = screen.getDisplayMatching(win.getBounds()).workArea
  const bounds = setupWindowBounds(workArea)
  const min = setupWindowMinSize(bounds)
  if (win.isFullScreen()) win.setFullScreen(false)
  if (win.isMaximized()) win.unmaximize()
  win.setMinimumSize(min.width, min.height)
  win.setMaximizable(false)
  win.setFullScreenable(false)
  applyWindowBounds(win, bounds)
}

/**
 * Ends the compact setup presentation at the browser's saved bounds/maximized
 * state. The setup geometry was never persisted.
 */
function finishLeaveSetupWindow(
  win: BrowserWindow,
  target: WindowBounds,
  restoreMaximized: boolean
): void {
  if (win.isDestroyed()) return
  setupWindowActive = false
  win.setMinimumSize(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
  win.setMaximizable(true)
  win.setFullScreenable(true)
  applyWindowBounds(win, target)
  if (restoreMaximized) win.maximize()
}

/**
 * Restores the normal minimum size and the browser's saved bounds / maximized
 * state immediately (used when setup is closed without the wizard exit, e.g.
 * replaying setup and turning firstRunCompleted back on).
 */
function leaveSetupWindow(win: BrowserWindow): void {
  if (win.isDestroyed() || !setupWindowActive) return
  cancelSetupExitAnimation()
  finishLeaveSetupWindow(
    win,
    browserWindowBounds(),
    storeManager.get().windowMaximized === true
  )
}

/**
 * Finish/Skip phase 1: grows the compact window to the browser bounds over
 * SETUP_EXIT_RESIZE_MS on the same cubic-bezier(0.4, 0, 0.2, 1) curve as the
 * CSS fade. While this runs the renderer keeps the heavy workspace hidden
 * behind the Done surface, so each resize only repaints the lightweight setup
 * overlay instead of re-laying out the whole browser UI. Bounds are eased once
 * per display frame (~60 fps) with a time-based 8 ms interval, because a 16 ms
 * interval gets coalesced to ~31 ms on Windows. The browser minimum size and
 * saved maximize state are restored when the resize ends; phase 2 then fades
 * the overlay away over the full-size homepage. Under OS reduced motion (and
 * when already at the target size) bounds are restored immediately.
 */
function animateLeaveSetupWindow(win: BrowserWindow): void {
  if (win.isDestroyed() || !setupWindowActive) return
  cancelSetupExitAnimation()
  const restoreMaximized = storeManager.get().windowMaximized === true
  const target = browserWindowBounds()
  const from = win.getBounds()
  const alreadyThere =
    from.x === target.x &&
    from.y === target.y &&
    from.width === target.width &&
    from.height === target.height
  const reducedMotion = systemPreferences.getAnimationSettings().prefersReducedMotion
  if (reducedMotion || alreadyThere) {
    finishLeaveSetupWindow(win, target, restoreMaximized)
    return
  }
  const startedAt = performance.now()
  let lastAppliedAt = 0
  const step = (): void => {
    if (win.isDestroyed() || !setupWindowActive) {
      cancelSetupExitAnimation()
      return
    }
    const now = performance.now()
    const progress = (now - startedAt) / SETUP_EXIT_RESIZE_MS
    if (progress >= 1) {
      cancelSetupExitAnimation()
      finishLeaveSetupWindow(win, target, restoreMaximized)
      return
    }
    // On high-resolution timers this caps the resize at one update per
    // display frame instead of resizing every 8 ms tick.
    if (now - lastAppliedAt < 14) return
    lastAppliedAt = now
    win.setBounds(interpolateSetupExitBounds(from, target, progress))
  }
  step()
  setupExitTimer = setInterval(step, 8)
}

function createMainWindow(): BrowserWindow {
  // Note: the backdrop material needs `backgroundColor: '#00000000'` with
  // `backgroundMaterial`, never `transparent: true` (layered windows disable
  // the DWM material). Acrylic (DWMSBT_TRANSIENTWINDOW) is used instead of
  // Mica because it blurs the actual desktop wallpaper behind the window and
  // keeps updating as windows move - that is the see-through Zen look the
  // translucent shell, homepage and docked sidebar are built to sit on. Mica
  // is only a dim, system-tinted derivative of the wallpaper and reads almost
  // opaque under any theme tint.
  const persisted = storeManager.get()
  const workAreas = screen.getAllDisplays().map((display) => display.workArea)
  const primaryWorkArea = screen.getPrimaryDisplay().workArea
  const setupMode = shouldShowFirstRun(persisted.settings)
  const savedBounds = resolveWindowBounds(normalizeWindowBounds(persisted.windowBounds), workAreas)
  const browserBounds = savedBounds ?? defaultWindowBounds(primaryWorkArea)
  // Fresh profiles open at the compact setup size, centered on the primary
  // display; Finish/Skip later restores the normal browser bounds/state.
  const compactBounds = setupMode ? setupWindowBounds(primaryWorkArea) : null
  const compactMin = compactBounds ? setupWindowMinSize(compactBounds) : null
  const initialBounds = compactBounds ?? browserBounds
  const restoreMaximized = !setupMode && persisted.windowMaximized === true
  setupWindowActive = setupMode
  const useOsMica = osMicaAvailable()
  const win = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: compactMin ? compactMin.width : MIN_WINDOW_WIDTH,
    minHeight: compactMin ? compactMin.height : MIN_WINDOW_HEIGHT,
    maximizable: !setupMode,
    fullscreenable: !setupMode,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: useOsMica ? '#00000000' : '#0e0e14',
    ...(useOsMica ? { backgroundMaterial: 'acrylic' as const } : {}),
    icon: getAppIcon(),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  // SEC-01 Phase 2: the main browser window is the only `shell`-role sender,
  // and it may only ever navigate to the bundled renderer (or dev server URL).
  // Any other top-level navigation is blocked and revokes the shell role.
  const devRendererUrl = resolveDevRendererUrl(
    process.env['ELECTRON_RENDERER_URL'],
    app.isPackaged
  )
  hardenPrivilegedWebContents(win.webContents, {
    role: 'shell',
    isAllowedUrl: createRendererUrlGuard(join(__dirname, '../renderer/index.html'), devRendererUrl, { isPackaged: app.isPackaged })
  })

  // Geometry events fired while the window is still being constructed or
  // positioned must not overwrite the saved state with intermediate values.
  let geometryReady = false
  win.once('ready-to-show', () => {
    // Correct any high-DPI rounding before the window is ever visible, then
    // re-maximize before showing so it never flashes at its normal size.
    applyWindowBounds(win, initialBounds)
    if (restoreMaximized) win.maximize()
    win.show()
    geometryReady = true
  })

  // Remember normal size/position and maximized state across launches. The
  // normal bounds are kept while maximized so unmaximizing after a restart
  // returns to the size the user last had.
  const rememberGeometry = (): void => {
    if (!geometryReady || setupWindowActive) return
    persistWindowGeometry(win)
    storeManager.scheduleSave()
  }
  win.on('resize', rememberGeometry)
  win.on('move', rememberGeometry)
  win.on('maximize', rememberGeometry)
  win.on('unmaximize', rememberGeometry)
  win.on('close', rememberGeometry)

  // Shell keyboard shortcuts (shared registry in shared/shortcutRegistry.ts).
  // The same actions are reachable from a focused page through the webview
  // preload relay below, and from the floating sidebar overlay in browserEngine.
  // While the Settings shortcut recorder is armed, keys reach the shell
  // renderer untouched so it can capture the chord.
  win.webContents.on('before-input-event', (event, input) => {
    if (engine) engine.noteLinkModifierInput(input)
    if (input.type !== 'keyDown') return
    if (!engine || engine.isShortcutRecording()) return
    if (
      engine.runShortcutFromInput({
        key: input.key,
        control: input.control,
        meta: input.meta,
        alt: input.alt,
        shift: input.shift
      })
    ) {
      event.preventDefault()
    }
  })

  const devUrl = devRendererUrl
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

/** Rate-limited warning for settings keys stripped from a scoped role. */
const settingsScopeWarnAt = new Map<string, number>()
function warnSettingsScope(role: string, rejected: string[]): void {
  const key = `${role}|${[...rejected].sort().join(',')}`
  const now = Date.now()
  const previous = settingsScopeWarnAt.get(key)
  if (previous !== undefined && now - previous < 5000) return
  if (settingsScopeWarnAt.size > 200) settingsScopeWarnAt.clear()
  settingsScopeWarnAt.set(key, now)
  console.warn(`[ipc-guard] ${role} update-settings stripped key(s): ${rejected.join(', ')}`)
}

function registerIpc(eng: BrowserEngine): void {
  // SEC-01: deny-by-default sender-role guard around every ipcMain channel.
  // The allowlist for each channel lives in src/main/ipcPolicies.ts; a channel
  // with no policy entry is blocked (never reachable) and logged, so adding a
  // new IPC handler without a role entry fails closed. `handle` rejections
  // throw so invoke() rejects explicitly; `on` rejections drop the message.
  const handle = (
    channel: string,
    listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown
  ): void => {
    const allowed = IPC_ROLE_POLICIES[channel]
    if (!allowed) {
      ipcMain.handle(channel, (event) => {
        requireSenderRole(event, channel, [])
      })
      return
    }
    ipcMain.handle(channel, (event, ...args) => {
      requireSenderRole(event, channel, allowed)
      return listener(event, ...args)
    })
  }
  const on = (
    channel: string,
    listener: (event: Electron.IpcMainEvent, ...args: any[]) => void
  ): void => {
    const allowed = IPC_ROLE_POLICIES[channel]
    if (!allowed) {
      ipcMain.on(channel, (event) => {
        assertSenderRole(event, channel, [])
      })
      return
    }
    ipcMain.on(channel, (event, ...args) => {
      if (!assertSenderRole(event, channel, allowed)) return
      listener(event, ...args)
    })
  }

  handle('lenore:get-snapshot', () => eng.getSnapshot())
  // Initial fetch for resolved theme tokens (accent + surfaces); live updates
  // arrive on the `lenore:theme-tokens` channel via broadcastThemeTokens().
  handle('lenore:get-theme-tokens', () => eng.getThemeTokens())
  handle('lenore:get-stats', () => eng.getProcessStats())
  // PERF-01: counters and collections are fetched on their own channels; live
  // updates arrive via `lenore:stats-updated`, `lenore:shields-updated`,
  // `lenore:history-delta` and `lenore:downloads-delta` (main -> renderer).
  handle('lenore:get-shields-state', () => eng.getShieldsSnapshot())
  handle('lenore:get-history', () => eng.getHistoryCollection())
  handle('lenore:get-downloads', () => eng.getDownloadsCollection())

  // Memory monitor: on-demand sample, visibility watch, per-tab sleep/wake.
  handle('lenore:get-memory-snapshot', () => eng.getMemorySnapshot())
  on('lenore:set-memory-watch', (_e, payload) => {
    const source = payload?.source === 'floating' ? 'floating' : 'shell'
    eng.setMemoryWatch(source, Boolean(payload?.visible))
  })
  handle('lenore:sleep-tab', (_e, tabId: string) => eng.sleepTab(tabId))
  handle('lenore:wake-tab', (_e, tabId: string) => eng.wakeTabById(tabId))

  on('lenore:window-action', (event, action: 'minimize' | 'maximize' | 'close') => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (action === 'minimize') win.minimize()
    else if (action === 'maximize') {
      // The compact setup window stays compact; only the browser maximizes.
      if (setupWindowActive) return
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    } else if (action === 'close') win.close()
  })

  on('lenore:set-content-bounds', (_e, bounds) => eng.setContentBounds(bounds))
  on('lenore:set-overlay-open', (_e, open: boolean) => eng.setOverlayOpen(open))
  on('lenore:set-shell-popup-open', (_e, open: boolean) => eng.setShellPopupOpen(open === true))

  // Tabs
  handle('lenore:activate-tab', (_e, tabId: string) => eng.activateTab(tabId))
  handle('lenore:create-tab', (_e, opts) => eng.createTab(opts))
  handle('lenore:close-tab', (_e, tabId: string) => eng.closeTab(tabId))
  on('lenore:navigate-tab', (_e, { tabId, url }) => eng.navigateTab(tabId, url))
  on('lenore:tab-action', (_e, { tabId, action }) => eng.tabAction(tabId, action))
  on('lenore:update-tab-meta', (_e, { tabId, patch }) => eng.updateTabMeta(tabId, patch))
  on('lenore:move-tab', (_e, { tabId, target }) => eng.moveTab(tabId, target))
  on('lenore:clear-today', (_e, spaceId: string) => eng.clearTodayTabs(spaceId))
  // 'swap' (from the divider button) rides this shell-only channel because the
  // IPC role allowlist is frozen; no argument keeps the toggle behaviour.
  on('lenore:toggle-split', (_e, op?: unknown) => {
    if (op === 'swap') eng.swapSplit()
    else void eng.toggleSplit()
  })
  on('lenore:split-with-tab', (_e, tabId: string) => void eng.splitWithTab(tabId))
  on('lenore:close-split', () => eng.closeSplit())
  on('lenore:split-drag-start', () => eng.beginSplitDrag())
  on('lenore:split-drag-end', () => eng.endSplitDrag())
  on('lenore:tab-drag-start', (_e, tabId: string) => eng.beginTabDrag(tabId))
  on('lenore:tab-drag-end', () => eng.endTabDrag())
  handle('lenore:restore-archived', (_e, id: string) => eng.restoreArchivedTab(id))
  handle('lenore:delete-archived', (_e, id: string) => {
    if (typeof id === 'string' && id) eng.deleteArchivedTab(id)
  })
  handle('lenore:clear-archived', () => eng.clearArchivedTabs())
  handle('lenore:hibernate-inactive', () => eng.hibernateInactiveTabs())
  on('lenore:hibernate-tab', (_e, tabId: string) => eng.hibernateTab(tabId))

  // Spaces
  handle('lenore:switch-space', (_e, spaceId: string) => eng.switchSpace(spaceId))
  handle('lenore:create-space', (_e, payload) => {
    // Arc import (Settings > General) creates Spaces from a StorableSidebar.json
    // export. It rides this shell-only invoke because the IPC role allowlist is
    // frozen and a new channel would be rejected by the sender guard.
    if (payload && typeof payload === 'object' && payload.importArc === true) {
      return eng.importArcFromFile()
    }
    const { name, emoji, themePresetId } = (payload || {}) as {
      name?: string
      emoji?: string
      themePresetId?: string
    }
    return eng.createSpace(name || '', emoji || '', themePresetId)
  })
  on('lenore:update-space', (_e, { spaceId, patch }) => eng.updateSpace(spaceId, patch))
  on('lenore:delete-space', (_e, spaceId: string) => eng.deleteSpace(spaceId))

  // Folders
  handle('lenore:create-folder', (_e, { spaceId, name, emoji, parentId }) =>
    eng.createFolder(spaceId, name, emoji, parentId)
  )
  on('lenore:update-folder', (_e, { folderId, patch }) => eng.updateFolder(folderId, patch))
  on('lenore:delete-folder', (_e, folderId: string) => eng.deleteFolder(folderId))
  on('lenore:move-folder', (_e, { folderId, target }) => eng.moveFolder(folderId, target))

  // Peek & Lemini
  handle('lenore:open-peek', (_e, { url, sourceTabId }) => eng.openPeek(url, sourceTabId))
  on('lenore:close-peek', () => eng.closePeek())
  handle('lenore:expand-peek', () => eng.expandPeekToTab())
  handle('lenore:get-peek-state', (_e, id: unknown) =>
    typeof id === 'string' ? eng.getPeekState(id) : null
  )
  on('lenore:peek-action', (_e, payload: { id?: unknown; action?: unknown } | null) => {
    if (!payload || typeof payload !== 'object') return
    const id = typeof payload.id === 'string' ? payload.id : ''
    const action = payload.action
    if (!id || (action !== 'expand' && action !== 'lemini' && action !== 'close')) return
    eng.peekAction(id, action)
  })
  handle('lenore:open-mini', (_e, opts) => eng.openLenoreMini(opts?.url, opts?.spaceId))
  handle('lenore:get-mini-state', (_e, id: string) => eng.getLenoreMiniState(id))
  on('lenore:mini-action', (_e, { id, action, url }) =>
    eng.lenoreMiniAction(id, action, url)
  )

  // WebView preload relays
  on('lenore:webview-peek', (event, url: string) => {
    if (typeof url !== 'string' || !url) return
    eng.handleWebviewPeek(event.sender, url)
  })
  on('lenore:webview-shortcut', (_e, action: string) => {
    eng.runShortcutFromLegacyRelay(String(action || ''))
  })
  on('lenore:webview-page-painted', (event, payload) => {
    // The page preload sends this only from the top document; reject subframe
    // senders (they share the preload for the fingerprint guard).
    try {
      const frame = event.senderFrame
      const main = event.sender.mainFrame
      if (!frame || !main) return
      const sameFrame =
        frame === main ||
        (frame.processId === main.processId && frame.routingId === main.routingId)
      if (!sameFrame) return
    } catch {
      return
    }
    eng.handleWebviewPagePainted(event.sender, payload)
  })

  // Sidebar media controller (tab preload -> main -> shell/sidebar)
  on('lenore:media-report', (e, payload) => eng.handleMediaReport(e.sender.id, payload))
  handle('lenore:get-media-state', () => eng.getMediaState())
  on('lenore:media-command', (_e, payload: { action?: string; value?: number }) => {
    if (!payload || typeof payload !== 'object') return
    eng.mediaCommand(String(payload.action || ''), payload.value)
  })

  // Air Traffic Control
  handle('lenore:route-incoming', (_e, { url, sourceApp }) =>
    eng.routeIncomingUrl(url, sourceApp)
  )
  handle('lenore:test-air-traffic', (_e, { url, sourceApp }) =>
    eng.testIncomingUrl(url, sourceApp)
  )
  on('lenore:upsert-atc', (_e, rule) => eng.upsertAirTrafficRule(rule))
  on('lenore:delete-atc', (_e, ruleId: string) => eng.deleteAirTrafficRule(ruleId))

  // Boosts & Zap
  on('lenore:upsert-boost', (_e, boost) => eng.upsertBoost(boost))
  on('lenore:delete-boost', (_e, boostId: string) => eng.deleteBoost(boostId))
  handle('lenore:toggle-zap', () => eng.toggleZapMode())

  // Easels
  handle('lenore:create-easel', (_e, { spaceId, title }) =>
    eng.createEasel(spaceId, title)
  )
  on('lenore:update-easel', (_e, easel) => eng.updateEasel(easel))
  on('lenore:delete-easel', (_e, easelId: string) => eng.deleteEasel(easelId))
  handle('lenore:capture-easel', (_e, { easelId, url, itemId }) =>
    eng.captureWebForEasel(easelId, url, itemId)
  )

  // uBlock & Settings
  handle('lenore:open-ublock-popup', (_e, anchor) =>
    eng.openUblockPopupWindow(anchor)
  )
  on('lenore:close-ublock-popup', () => eng.closeExtensionPopup())
  handle('lenore:open-ublock-dashboard', () => eng.openUblockDashboard())

  // Lenore Shields (Brave-style privacy controls)
  on('lenore:shield-frame-config', (event, payload) => {
    event.returnValue = eng.getShieldFrameConfig(event.sender.id, payload)
  })
  handle('lenore:toggle-shields-popup', (_e, anchor) => eng.toggleShieldsPopup(anchor))
  on('lenore:close-shields-popup', () => eng.closeShieldsPopup())
  handle(
    'lenore:shields-set-rule',
    (_e, payload: { tabId?: string; patch?: Partial<ShieldSiteRule> }) =>
      eng.setShieldRule(payload?.tabId, payload?.patch ?? {})
  )
  handle('lenore:shields-reset-rule', (_e, tabId?: string) =>
    eng.resetShieldRule(tabId)
  )
  handle('lenore:shields-clear-site-data', (_e, tabId?: string) =>
    eng.clearShieldSiteData(tabId)
  )
  handle(
    'lenore:shields-compat',
    (_e, payload: { tabId?: string; enabled?: boolean }) =>
      eng.setShieldCompatibilityMode(payload?.tabId, Boolean(payload?.enabled))
  )
  handle(
    'lenore:shields-set-permission',
    (
      _e,
      payload: { tabId?: string; permission?: string; action?: string }
    ) => {
      const permission = payload?.permission as
        | 'camera'
        | 'microphone'
        | 'geolocation'
        | 'notifications'
        | 'screen-capture'
        | 'clipboard-read'
      const action =
        payload?.action === 'allow' || payload?.action === 'block' ? payload.action : 'reset'
      return eng.setSitePermission(payload?.tabId, permission, action)
    }
  )
  handle('lenore:shields-reset-permissions', (_e, tabId?: string) =>
    eng.resetSitePermissions(tabId)
  )

  // Privacy Transparency panel
  handle('lenore:get-privacy-state', () => eng.getPrivacyStateFresh())
  handle('lenore:privacy-update-ublock', () => eng.updateFilterListsNow())
  handle(
    'lenore:privacy-set-space-isolation',
    (_e, payload: { spaceId?: string; isolation?: string }) =>
      eng.setSpaceIsolation(
        payload?.spaceId || storeManager.get().activeSpaceId,
        payload?.isolation === 'ephemeral' ? 'ephemeral' : 'persistent'
      )
  )
  handle('lenore:privacy-clear-space-data', (_e, spaceId?: string) =>
    eng.clearSpaceData(spaceId)
  )
  handle(
    'lenore:privacy-set-dns',
    (
      _e,
      patch: { dnsMode?: unknown; dnsProvider?: unknown; dnsCustomServer?: unknown }
    ) => eng.setDnsSettings(patch && typeof patch === 'object' ? patch : {})
  )
  on('lenore:shields-popup-size', (_e, size: { width?: number; height?: number }) => {
    if (size && typeof size.width === 'number' && typeof size.height === 'number') {
      eng.setShieldsPopupSize(size.width, size.height)
    }
  })
  handle('lenore:relaunch-app', async () => {
    try {
      await engine?.flushForgetOnClose()
    } catch {
      // ignore
    }
    storeManager.saveImmediate()
    app.relaunch()
    app.exit(0)
  })

  // Chrome Web Store extensions
  handle('lenore:extensions-list', () => eng.getExtensions())
  handle('lenore:extensions-install', (_e, input: string) =>
    eng.installStoreExtension(input)
  )
  handle('lenore:extensions-uninstall', (_e, id: string) => eng.uninstallExtension(id))
  handle('lenore:extensions-set-enabled', (_e, payload: { id: string; enabled: boolean }) =>
    eng.setExtensionEnabled(payload.id, Boolean(payload.enabled))
  )
  handle('lenore:extensions-load-unpacked', (_e, dir?: string) =>
    eng.loadUnpackedExtension(dir)
  )
  handle('lenore:extensions-open-store', (_e, query?: string) =>
    eng.openChromeWebStore(query)
  )
  handle(
    'lenore:extensions-open-popup',
    (
      _e,
      payload: {
        id: string
        anchor?: { x: number; y: number; width: number; height: number }
        floating?: boolean
      }
    ) => eng.openStoreExtensionPopup(payload.id, payload.anchor, Boolean(payload.floating))
  )
  handle('lenore:extensions-open-options', (_e, id: string) =>
    eng.openStoreExtensionOptions(id)
  )
  handle('lenore:extensions-action-info', (_e, id: string) =>
    eng.getExtensionActionInfo(id)
  )
  handle('lenore:extensions-set-pinned', (_e, payload: { spaceId?: string; ids?: unknown }) => {
    if (payload && typeof payload.spaceId === 'string') eng.setPinnedExtensions(payload.spaceId, payload.ids)
  })
  handle('lenore:extensions-context-menu', (_e, id: string) =>
    eng.showExtensionContextMenu(id)
  )
  handle('lenore:extensions-open-manager', () => eng.openExtensionsManager())
  handle('lenore:toggle-extensions-menu', (_e, anchor) => eng.toggleExtensionsMenu(anchor))
  on('lenore:close-extensions-menu', () => eng.closeExtensionsMenu())
  on('lenore:extensions-menu-size', (_e, size: { width?: number; height?: number }) => {
    if (size && typeof size.width === 'number' && typeof size.height === 'number') {
      eng.setExtensionsMenuSize(size.width, size.height)
    }
  })

  // History & Bookmarks
  handle('lenore:history-delete', (_e, id: string) => eng.deleteHistoryEntry(id))
  handle('lenore:history-clear', (_e, since?: number) => eng.clearHistory(since))
  handle(
    'lenore:bookmark-add',
    (_e, input: { url: string; title?: string; favicon?: string; spaceId?: string }) =>
      eng.addBookmark(input)
  )
  handle('lenore:bookmark-remove', (_e, id: string) => eng.removeBookmark(id))
  handle(
    'lenore:bookmark-update',
    (_e, payload: { id: string; patch: { title?: string; url?: string } }) =>
      eng.updateBookmark(payload.id, payload.patch)
  )

  // Downloads & browsing data
  handle('lenore:download-open', (_e, id: string) => eng.openDownload(id))
  handle('lenore:download-show', (_e, id: string) => eng.showDownloadInFolder(id))
  handle('lenore:download-remove', (_e, id: string) => eng.removeDownload(id))
  handle('lenore:downloads-clear', () => eng.clearDownloads())
  handle('lenore:downloads-clear-completed', () => eng.clearCompletedDownloads())
  handle('lenore:downloads-open-settings', () => eng.openDownloadsSettings())
  handle('lenore:toggle-downloads-popup', (_e, anchor) => eng.toggleDownloadsPopup(anchor))
  on('lenore:close-downloads-popup', () => eng.closeDownloadsPopup())
  on('lenore:downloads-popup-size', (_e, size: { width?: number; height?: number }) => {
    if (size && typeof size.width === 'number' && typeof size.height === 'number') {
      eng.setDownloadsPopupSize(size.width, size.height)
    }
  })
  // Find in page bar (Ctrl+F) + interstitial buttons (certificate / load error)
  on('lenore:find-query', (_e, text: string) => eng.findQuery(String(text ?? '')))
  on('lenore:find-step', (_e, payload: { forward?: boolean }) =>
    eng.findStep(Boolean(payload?.forward))
  )
  on('lenore:close-find-bar', () => eng.closeFindBar())
  // Widevine opt-in card (dedicated drm-optin role; main applies each intent
  // to the prompt it currently shows - the renderer never sends a host).
  on('lenore:drm-optin-yes', () => eng.drmOptInYes())
  on('lenore:drm-optin-not-now', () => eng.drmOptInNotNow())
  on('lenore:drm-optin-restart-now', () => void eng.drmOptInRestartNow())
  on('lenore:cert-action', (e, action: string) =>
    eng.handleCertAction(e.sender, String(action ?? ''))
  )
  handle('lenore:downloads-open-folder', () => eng.openDownloadsFolder())
  handle('lenore:downloads-choose-dir', () => eng.chooseDownloadDirectory())
  handle('lenore:download-pause', (_e, id: string) => eng.pauseDownload(id))
  handle('lenore:download-resume', (_e, id: string) => eng.resumeDownload(id))
  handle('lenore:download-retry', (_e, id: string) => eng.retryDownload(id))
  handle('lenore:download-in-lenore', (_e, id: string) => eng.downloadInLenoreInstead(id))
  handle('lenore:media-streams', () => eng.getMediaStreams())
  handle('lenore:media-streams-clear', () => eng.clearMediaStreams())
  handle('lenore:media-download', (_e, id: string) => eng.downloadMediaStream(id))
  handle('lenore:ytdlp-download', (_e, url: string, opts?: { titleHint?: string }) =>
    eng.startYtDlpDownload(url, opts || {})
  )
  handle('lenore:media-tools', (_e, refresh?: boolean) =>
    eng.getExternalMediaTools(Boolean(refresh))
  )
  // Managed yt-dlp / ffmpeg: status, in-app install/update, remove, overrides.
  handle('lenore:media-tools-state', (_e, refresh?: boolean) =>
    eng.readMediaToolsState(Boolean(refresh))
  )
  handle('lenore:media-tool-install', (_e, tool: MediaToolName) =>
    eng.installMediaTool(tool)
  )
  handle('lenore:media-tool-remove', (_e, tool: MediaToolName) =>
    eng.removeMediaTool(tool)
  )
  handle('lenore:media-tool-choose', (_e, tool: MediaToolName) =>
    eng.chooseCustomMediaTool(tool)
  )
  handle('lenore:media-tool-clear-custom', (_e, tool: MediaToolName) =>
    eng.clearCustomMediaTool(tool)
  )
  handle('lenore:copy-text', (_e, text: string) => {
    if (typeof text === 'string' && text.length > 0) clipboard.writeText(text.slice(0, 8192))
  })

  // Homepage wallpaper
  handle('lenore:pick-home-wallpaper', () => eng.pickHomeWallpaper())
  handle('lenore:set-home-wallpaper', (_e, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath.trim()) return null
    return eng.setHomeWallpaper(filePath)
  })
  handle('lenore:remove-home-wallpaper', () => eng.removeHomeWallpaper())
  handle('lenore:save-home-wallpaper', () => eng.saveHomeWallpaper())
  handle('lenore:apply-saved-wallpaper', (_e, file: string) => {
    if (typeof file !== 'string' || !file.trim()) return null
    return eng.applySavedWallpaper(file)
  })
  handle('lenore:delete-saved-wallpaper', (_e, file: string) => {
    if (typeof file !== 'string' || !file.trim()) return false
    return eng.deleteSavedWallpaper(file)
  })
  handle('lenore:reextract-home-wallpaper', () => eng.reextractHomeWallpaper())
  handle(
    'lenore:clear-browsing-data',
    (
      _e,
      options: { history?: boolean; cookies?: boolean; cache?: boolean; downloads?: boolean; since?: number }
    ) => eng.clearBrowsingData(options || {})
  )
  handle('lenore:app-info', () => eng.getAppInfo())
  // In-app auto-update IPC. Only the shell bridge can reach these
  // (IPC_ROLE_POLICIES = SHELL); payloads are strictly validated.
  handle('lenore:update-status', () =>
    updateService ? updateService.getStatus() : idleUpdateStatus(app.getVersion())
  )
  handle('lenore:update-check', (_e, payload: unknown) => {
    const request = parseUpdateCheckRequest(payload)
    if (!request) throw new Error('Invalid update check request')
    if (!updateService) return idleUpdateStatus(app.getVersion())
    return updateService.check({ manual: request.manual })
  })
  handle('lenore:update-download', (_e, payload: unknown) => {
    if (!parseUpdateEmptyRequest(payload)) throw new Error('Invalid update download request')
    if (!updateService) return idleUpdateStatus(app.getVersion())
    return updateService.downloadUpdate()
  })
  handle('lenore:update-install', (_e, payload: unknown) => {
    if (!parseUpdateEmptyRequest(payload)) throw new Error('Invalid update install request')
    if (!updateService) return idleUpdateStatus(app.getVersion())
    return updateService.installUpdate()
  })
  handle('lenore:update-open-release', async (_e, payload: unknown) => {
    const url = parseUpdateOpenReleaseRequest(payload)
    if (!url) throw new Error('Invalid update release URL')
    await shell.openExternal(url)
    return true
  })

  // First-run onboarding: shell-only channels with validated payloads. With a
  // browser-profile selection the importer reads only allow-listed files from
  // the discovered profile; without a payload (the small "Other browser"
  // option) it opens a picker for an exported bookmarks HTML file. Either way
  // history/passwords/cookies are never touched and nothing is written to
  // another browser. Finish/skip is validated in main.
  handle('lenore:onboarding-detect-browsers', () => eng.detectOnboardingBrowsers())
  handle('lenore:onboarding-import-bookmarks', (_e, payload?: unknown) =>
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? eng.importFromBrowserProfile(payload)
      : eng.importBookmarksHtmlFromFile()
  )
  handle('lenore:onboarding-complete', (_e, payload: unknown) => {
    const result = eng.completeOnboarding(payload)
    // Finish or Skip ends the compact setup presentation: the window eases
    // back to the browser bounds while the frosted overlay fades away.
    if (result && result.ok && mainWindow) animateLeaveSetupWindow(mainWindow)
    return result
  })

  // SEC-01 Phase 2: `update-settings` is scoped per role. The shell keeps full
  // settings writes; overlays (sidebar collapse / auto-hide / tab layout) and
  // popups (Shields third-party cookie toggle) may patch only their own keys.
  // Anything outside the role's set is stripped and logged, never applied.
  on('lenore:update-settings', (event, patch) => {
    const role = resolveSenderRole(event.sender)
    if (role !== 'shell' && role !== 'overlay' && role !== 'popup') return
    const { patch: scoped, rejected } = scopeSettingsPatch<Partial<BrowserSettings>>(role, patch)
    if (rejected.length > 0) warnSettingsScope(role, rejected)
    // Never-save origins are main-owned metadata written only by the autofill
    // controller / explicit shell removal; a settings patch may never inject them.
    if (scoped && typeof scoped === 'object' && 'vaultNeverSaveOrigins' in scoped) {
      delete (scoped as Partial<BrowserSettings>).vaultNeverSaveOrigins
      warnSettingsScope(role, ['vaultNeverSaveOrigins'])
    }
    if (Object.keys(scoped).length > 0) eng.updateSettings(scoped)
    // Replaying setup from Settings resets firstRunCompleted; the window
    // temporarily becomes the compact setup window again (and restores the
    // moment setup is finished, skipped, or the app closes).
    if (role === 'shell' && scoped.firstRunCompleted === false && mainWindow && !setupWindowActive) {
      enterSetupWindow(mainWindow)
    } else if (
      role === 'shell' &&
      scoped.firstRunCompleted === true &&
      mainWindow &&
      setupWindowActive
    ) {
      leaveSetupWindow(mainWindow)
    }
    // Purely presentational: the autofill overlay window mirrors the shell's
    // UI skin (default / journal) and reloads its document when it changes.
    if ('experimentalJournalUi' in scoped) vaultOverlay?.refreshSkin()
  })

  // Theme Engine → forced Light / Dark for websites.
  on('lenore:set-website-theme', (_e, mode) => {
    if (engine) engine.setWebsiteTheme(normalizeWebsiteTheme(mode))
  })

  // Floating sidebar overlay relays modal requests to the main shell renderer.
  on('lenore:floating-sidebar-action', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return
    const action = typeof payload.action === 'string' ? payload.action : ''
    // Fullscreen exit overlay button (top-centre pill): leave HTML fullscreen
    // directly instead of relaying to the shell. Reuses this existing overlay
    // channel so no new IPC channel / preload method is needed.
    if (action === EXIT_FULLSCREEN_ACTION) {
      eng.exitHtmlFullscreen()
      return
    }
    eng.emitShellEvent('lenore:floating-action', {
      action,
      tab: typeof payload.tab === 'string' ? payload.tab : undefined
    })
  })

  // Theme Studio Blur & tint slider: relay live glass tokens to the sidebars on
  // every input event, and keep the floating sidebar visible while it is open.
  on('lenore:glass-preview', (_e, vars) => {
    if (!vars || typeof vars !== 'object') return
    const relayed: GlassPreviewVars = {
      '--glass-blur': String(vars['--glass-blur'] ?? ''),
      '--glass-alpha': String(vars['--glass-alpha'] ?? ''),
      '--glass-saturate': String(vars['--glass-saturate'] ?? '')
    }
    // Frostpane tokens (Frosted only): forwarded as-is so the overlay can update
    // the ::before blur and the ::after theme-color tint strength live while
    // either slider is dragged.
    if (vars['--fp-glass-tint'] !== undefined) {
      relayed['--fp-glass-tint'] = String(vars['--fp-glass-tint'])
    }
    if (vars['--fp-glass-blur'] !== undefined) {
      relayed['--fp-glass-blur'] = String(vars['--fp-glass-blur'])
    }
    if (vars['--fp-glass-darken'] !== undefined) {
      relayed['--fp-glass-darken'] = String(vars['--fp-glass-darken'])
    }
    if (vars['--glass-tint-source'] !== undefined) {
      relayed['--glass-tint-source'] = String(vars['--glass-tint-source'])
    }
    eng.previewGlassVars(relayed)
  })
  on('lenore:floating-sidebar-preview', (_e, open: boolean) => {
    eng.setFloatingSidebarPreview(Boolean(open))
  })
  on('lenore:floating-sidebar-flyout', (_e, open: boolean) => {
    eng.setFloatingSidebarFlyout(Boolean(open))
  })
  // Docked Futuristic rail: shell hands its hover tooltip / footer popover to
  // main, which paints it in a transparent popup view above the page view.
  on('lenore:docked-sidebar-flyout', (_e, state: unknown) => {
    eng.setDockedSidebarFlyout(state)
  })
  on('lenore:docked-sidebar-flyout-dismiss', (_e, kind: unknown) => {
    eng.dismissDockedSidebarFlyout(kind === 'tooltip' || kind === 'popover' ? kind : undefined)
  })
  on('lenore:docked-sidebar-flyout-size', (_e, size: unknown) => {
    if (size && typeof size === 'object') {
      eng.setDockedSidebarFlyoutSize(size as { kind?: unknown; width?: unknown; height?: unknown })
    }
  })
  // Tab / tab-group context menu: the shell asks main to open (or dismiss) the
  // menu in its own transparent overlay view above the page views.
  on('lenore:open-tab-group-menu', (_e, target: unknown) => {
    eng.openTabGroupMenu(target)
  })
  on('lenore:close-tab-group-menu', (_e, seq: unknown) => {
    eng.closeTabGroupMenu(true, typeof seq === 'number' ? seq : undefined)
  })

  // --- Password manager (v1, local only) ------------------------------------
  // Policies in ipcPolicies.ts keep `vault:*` (shell only) and `vault-auth:*`
  // (auth window only) disjoint. Main holds a master password only for the
  // duration of one auth request (never logged, never echoed); decrypted vault
  // state and the key live only inside VaultManager. Autofill (phase 6) is
  // driven by the one-way page/overlay channels below; there is no shell
  // matches/autofill API and passwords only travel main -> tab main frame.
  const asObject = (payload: unknown): Record<string, unknown> =>
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {}
  const isSenderMainFrame = (event: Electron.IpcMainEvent): boolean => {
    try {
      const frame = event.senderFrame
      const main = event.sender.mainFrame
      if (!frame || !main) return false
      return (
        frame === main ||
        (frame.processId === main.processId && frame.routingId === main.routingId)
      )
    } catch {
      return false
    }
  }
  const resolvePageTab = (
    event: Electron.IpcMainEvent
  ): { tabId: string; webContentsId: number } | null => {
    if (!isSenderMainFrame(event)) return null
    return eng.resolveAutofillTabByWebContents(event.sender)
  }

  handle('vault:open-auth', (_e, payload: unknown) => {
    const mode =
      payload && typeof payload === 'object' ? (payload as { mode?: unknown }).mode : undefined
    if (!vaultAuth) return { ok: false, error: 'unavailable' }
    return vaultAuth.open(mode)
  })
  handle('vault:status', async () => {
    const neverSaveOrigins = storeManager.getVaultNeverSaveOrigins()
    if (!vaultManager) {
      return {
        exists: false,
        hasBackup: false,
        locked: true,
        autoLockMs: VAULT_DEFAULT_AUTO_LOCK_MS,
        clipboardClearMs: VAULT_DEFAULT_CLIPBOARD_CLEAR_MS,
        clipboardWarning: false,
        neverSaveOrigins
      }
    }
    const status = await vaultManager.status()
    return { ...status, neverSaveOrigins }
  })
  handle('vault:list', (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.list(asObject(payload).query)
  })
  handle('vault:get-for-edit', (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.getForEdit(asObject(payload).id)
  })
  handle('vault:save', async (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const result = await vaultManager.save(payload)
    // A manual save (including re-adding a password for a never-saved origin)
    // clears that origin from the never-save list.
    if (result.ok) {
      const origin = canonicalHttpsOrigin(asObject(payload).url)
      if (origin) {
        try {
          storeManager.removeVaultNeverSaveOrigin(origin)
        } catch {
          // ignore metadata cleanup failure
        }
      }
    }
    return result
  })
  handle('vault:remove-never-origin', (_e, payload: unknown) => {
    const origin = canonicalHttpsOrigin(asObject(payload).origin)
    if (!origin) return { ok: false, error: 'invalid-input' }
    try {
      const origins = storeManager.removeVaultNeverSaveOrigin(origin)
      return { ok: true, origins }
    } catch {
      return { ok: false, error: 'io-error' }
    }
  })
  handle('vault:delete', (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.remove(asObject(payload).id)
  })
  handle('vault:generate', (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.generate(payload)
  })
  handle('vault:copy', (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const p = asObject(payload)
    return vaultManager.copy(p.id, p.field)
  })
  handle('vault:export', () => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.exportVault()
  })
  // CSV import: main picks and parses the file; parsed rows and passwords
  // stay in main. The shell receives counts and an opaque importId only, and
  // deletion runs solely on that token after explicit confirmation.
  handle('vault:csv-preview', () => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.csvPreview()
  })
  handle('vault:csv-import', (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const p = asObject(payload)
    return vaultManager.csvApply(p.importId, {
      overwriteConflicts: p.overwriteConflicts === true
    })
  })
  handle('vault:csv-cancel', (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.csvCancel(asObject(payload).importId)
  })
  handle('vault:csv-cleanup', () => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.getCsvCleanup()
  })
  handle('vault:csv-delete', (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const p = asObject(payload)
    return vaultManager.csvDelete(p.importId, p.confirm === true)
  })
  // Case Files cross-window copy/paste (fix 1): cards travel through a main
  // process in-memory buffer, never the system clipboard. Copy validates and
  // stores only a strict Case Card payload; paste reads only that buffer. No
  // path returns OS clipboard contents to any shell window.
  const caseCardBuffer = createCaseCardBuffer()
  handle('lenore:read-case-card', () => {
    return caseCardBuffer.read()
  })
  handle('lenore:write-case-card', (_e, raw: unknown) => {
    return caseCardBuffer.write(raw)
  })
  // Phase 6 autofill: one-way page and overlay channels (ipcMain.on, no
  // reply). Page senders are re-bound to the live tab by WebContents in main
  // and must be the main frame; overlay senders must be the dedicated overlay
  // window. Main derives origin and tab identity itself, never from payloads.
  on('lenore-page:field', (event, payload) => {
    const info = resolvePageTab(event)
    if (!info) return
    autofillController?.handlePageField(info.tabId, info.webContentsId, payload)
  })
  on('lenore-page:suggest-dismiss', (event, payload) => {
    const info = resolvePageTab(event)
    if (!info) return
    autofillController?.handlePageSuggestDismiss(info.tabId, info.webContentsId, payload)
  })
  on('lenore-page:login-capture', (event, payload) => {
    const info = resolvePageTab(event)
    if (!info) return
    autofillController?.handlePageLoginCapture(info.tabId, info.webContentsId, payload)
  })
  on('lenore-page:login-state', (event, payload) => {
    const info = resolvePageTab(event)
    if (!info) return
    autofillController?.handlePageLoginState(info.tabId, info.webContentsId, payload)
  })
  on('vault-overlay:choose', (event, payload) => {
    if (!isSenderMainFrame(event)) return
    if (!vaultOverlay?.isOverlayWebContents(event.sender)) return
    autofillController?.handleOverlayChoose(payload)
  })
  on('vault-overlay:unlock', (event, payload) => {
    if (!isSenderMainFrame(event)) return
    if (!vaultOverlay?.isOverlayWebContents(event.sender)) return
    autofillController?.handleOverlayUnlock(payload)
  })
  on('vault-overlay:prompt-response', (event, payload) => {
    if (!isSenderMainFrame(event)) return
    if (!vaultOverlay?.isOverlayWebContents(event.sender)) return
    autofillController?.handleOverlayPromptResponse(payload)
  })
  on('vault-overlay:dismiss', (event, payload) => {
    if (!isSenderMainFrame(event)) return
    if (!vaultOverlay?.isOverlayWebContents(event.sender)) return
    autofillController?.handleOverlayDismiss(payload)
  })

  handle('vault:lock', async () => {
    if (vaultManager) await vaultManager.lock('manual')
    return { ok: true }
  })

  handle('vault-auth:status', (): VaultAuthStatus | Promise<VaultAuthStatus> => {
    if (!vaultAuth) {
      return { mode: 'unlock', hasPrimary: false, hasBackup: false, backupRestorableHint: false }
    }
    return vaultAuth.getStatus()
  })
  handle('vault-auth:create', async (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const result = await vaultManager.create(asObject(payload).password)
    if (result.ok) vaultAuth?.close()
    return result
  })
  handle('vault-auth:unlock', async (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const result = await vaultManager.unlock(asObject(payload).password)
    if (result.ok) vaultAuth?.close()
    return result
  })
  handle('vault-auth:change-master', async (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const p = asObject(payload)
    const result = await vaultManager.changeMaster(p.current, p.next)
    if (result.ok) vaultAuth?.close()
    return result
  })
  handle('vault-auth:restore-backup', async (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const result = await vaultManager.restoreBackup(asObject(payload).password)
    if (result.ok) vaultAuth?.close()
    return result
  })
  handle('vault-auth:delete-all', async (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const result = await vaultManager.removeAll(asObject(payload).password)
    if (result.ok) vaultAuth?.close()
    return result
  })
  handle('vault-auth:pick-import-file', () => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    return vaultManager.pickImportFile()
  })
  handle('vault-auth:import-file', async (_e, payload: unknown) => {
    if (!vaultManager) return { ok: false, error: 'unavailable' }
    const p = asObject(payload)
    const result = await vaultManager.importFile(p.password, {
      confirmReplace: p.confirmReplace === true,
      allowDamagedCurrent: p.allowDamagedCurrent === true
    })
    if (result.ok) vaultAuth?.close()
    return result
  })
  handle('vault-auth:cancel', () => {
    vaultManager?.cancelAuth()
    vaultAuth?.close()
  })
}


