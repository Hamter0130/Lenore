import { BrowserWindow } from 'electron'
import { getAppIcon } from './appIcon'
import { createVaultAuthUrlGuard, hardenVaultAuthWebContents } from './navigationGuard'
import {
  VAULT_AUTH_PARTITION,
  isVaultAuthMode,
  type VaultAuthMode,
  type VaultAuthStatus
} from '../shared/vaultAuth'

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
    const created = new BrowserWindow({
      parent,
      modal: true,
      width: 420,
      height: 540,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      frame: false,
      show: false,
      backgroundColor: '#14141c',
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

    hardenVaultAuthWebContents(created.webContents, {
      isAllowedUrl: createVaultAuthUrlGuard(deps.authHtmlPath, deps.devRendererUrl)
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

    if (deps.devRendererUrl) {
      const base = deps.devRendererUrl.replace(/\/+$/, '')
      void created
        .loadURL(`${base}/vault-auth.html?mode=${encodeURIComponent(requestedMode)}`)
        .catch(() => {})
    } else {
      void created
        .loadFile(deps.authHtmlPath, { query: { mode: requestedMode } })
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
