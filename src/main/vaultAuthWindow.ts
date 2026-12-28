import { app, BrowserWindow } from 'electron'
import { getAppIcon } from './appIcon'
import {
  createVaultAuthUrlGuard,
  hardenVaultAuthWebContents,
  resolveDevRendererUrl
} from './navigationGuard'
import {
  VAULT_AUTH_PARTITION,
  isVaultAuthMode,
  type VaultAuthMode,
  type VaultAuthStatus
} from '../shared/vaultAuth'
import type { UiSkin } from '../shared/uiSkin'

/**
 * Fixed per-mode window heights (DIP), measured from the rendered content in
 * both skins. Each value fits one line of every mode plus the space for a
 * two-line error message in `.auth-message`, so short modes no longer sit in
 * a tall empty dialog and long errors never scroll or clip.
 */
const AUTH_WINDOW_HEIGHTS: Record<UiSkin, Record<VaultAuthMode, number>> = {
  default: {
    create: 352,
    unlock: 284,
    change: 482,
    restore: 346,
    import: 410,
    'delete-all': 424
  },
  journal: {
    create: 356,
    unlock: 288,
    change: 486,
    restore: 350,
    import: 432,
    'delete-all': 448
  }
}

export function authWindowHeight(mode: VaultAuthMode, skin: UiSkin): number {
  return AUTH_WINDOW_HEIGHTS[skin][mode]
}

export interface VaultOpenResult {
  ok: boolean
  error?: 'invalid-mode' | 'unavailable'
}

export interface VaultAuthController {
  /** Open (or focus) the modal auth window for the requested mode. */
  open(mode: unknown): VaultOpenResult
  /** Close and discard the auth window, if any. */
  close(): void
  /** Mode of the currently open auth window, or null when closed. */
  getMode(): VaultAuthMode | null
  /** Status payload for `vault-auth:status` (presence flags only, no secrets). */
  getStatus(): Promise<VaultAuthStatus>
  /** Whether this WebContents is the current auth window's sender. */
  isAuthWebContents(webContents: Electron.WebContents | null | undefined): boolean
}

/**
 * Owns the dedicated, sandboxed password-manager auth window.
 *
 * Security invariants enforced here:
 *  - modal child of the main window, frameless, fixed size, no devtools;
 *  - its own isolated preload (`vaultAuthPreload.js`) and in-memory session
 *    partition (`lenore-vault-auth`, never persisted);
 *  - sender role `vault-auth` bound through `hardenVaultAuthWebContents` with
 *    an exact-document URL allowlist, no subframes, no webviews, no popups;
 *  - destroyed on cancel, close or success; state is dropped with it.
 */
export function createVaultAuthController(deps: {
  getParentWindow: () => BrowserWindow | null
  preloadPath: string
  authHtmlPath: string
  devRendererUrl?: string
  /** Non-secret vault presence for `vault-auth:status`. */
  getVaultPresence?: () => Promise<{ hasPrimary: boolean; hasBackup: boolean }>
  /** Current presentational UI skin, so the auth window matches the shell. */
  getSkin?: () => UiSkin
  /** Called when the auth window is closed (cancel, Escape, X or programmatic). */
  onClosed?: () => void
}): VaultAuthController {
  let win: BrowserWindow | null = null
  let mode: VaultAuthMode | null = null

  const close = (): void => {
    const current = win
    win = null
    mode = null
    if (current && !current.isDestroyed()) current.close()
    // `closed` is emitted synchronously by close(); because `win` is already
    // null the event handler below sees the window as no longer current and
    // does not fire this callback twice.
    deps.onClosed?.()
  }

  const open = (modeInput: unknown): VaultOpenResult => {
    if (!isVaultAuthMode(modeInput)) return { ok: false, error: 'invalid-mode' }

    if (win && !win.isDestroyed()) {
      if (mode === modeInput) {
        win.focus()
        return { ok: true }
      }
      close()
    }

    const parent = deps.getParentWindow()
    if (!parent || parent.isDestroyed()) return { ok: false, error: 'unavailable' }

    const requestedMode = modeInput
    const skin: UiSkin = deps.getSkin ? deps.getSkin() : 'default'
    const created = new BrowserWindow({
      parent,
      modal: true,
      width: 420,
      height: authWindowHeight(requestedMode, skin),
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      frame: false,
      show: false,
      backgroundColor: skin === 'journal' ? '#f6e6c4' : '#15161f',
      title: 'Lenore Passwords',
      icon: getAppIcon(),
      webPreferences: {
        preload: deps.preloadPath,
        // No `persist:` prefix -> Electron keeps this session in memory only.
        partition: VAULT_AUTH_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        devTools: false,
        webviewTag: false
      }
    })

    win = created
    mode = requestedMode
    created.setMenuBarVisibility(false)

    const devRendererUrl = resolveDevRendererUrl(deps.devRendererUrl, app.isPackaged)
    hardenVaultAuthWebContents(created.webContents, {
      isAllowedUrl: createVaultAuthUrlGuard(deps.authHtmlPath, devRendererUrl, { isPackaged: app.isPackaged })
    })

    created.on('closed', () => {
      if (win === created) {
        win = null
        mode = null
        deps.onClosed?.()
      }
    })
    created.once('ready-to-show', () => {
      if (!created.isDestroyed()) created.show()
    })

    if (devRendererUrl) {
      const base = devRendererUrl.replace(/\/+$/, '')
      void created
        .loadURL(
          `${base}/vault-auth.html?mode=${encodeURIComponent(requestedMode)}&skin=${skin}`
        )
        .catch(() => {})
    } else {
      void created
        .loadFile(deps.authHtmlPath, {
          query: { mode: requestedMode, skin: skin === 'journal' ? 'journal' : 'default' }
        })
        .catch(() => {})
    }

    return { ok: true }
  }

  const getStatus = async (): Promise<VaultAuthStatus> => {
    let presence = { hasPrimary: false, hasBackup: false }
    if (deps.getVaultPresence) {
      try {
        presence = await deps.getVaultPresence()
      } catch {
        presence = { hasPrimary: false, hasBackup: false }
      }
    }
    return {
      mode: win && !win.isDestroyed() && mode ? mode : 'unlock',
      hasPrimary: presence.hasPrimary,
      hasBackup: presence.hasBackup,
      backupRestorableHint: presence.hasBackup
    }
  }

  return {
    open,
    close,
    getMode: () => (win && !win.isDestroyed() ? mode : null),
    getStatus,
    isAuthWebContents: (webContents) =>
      Boolean(win && !win.isDestroyed() && webContents && win.webContents.id === webContents.id)
  }
}
