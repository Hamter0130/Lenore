import { app, BrowserWindow, type Rectangle, type WebContents } from 'electron'
import {
  createVaultOverlayUrlGuard,
  hardenVaultOverlayWebContents,
  resolveDevRendererUrl
} from './navigationGuard'
import {
  VAULT_OVERLAY_PARTITION,
  VAULT_OVERLAY_STATE_CHANNEL,
  type VaultOverlayState
} from '../shared/vaultAutofill'
import type { UiSkin } from '../shared/uiSkin'

export interface VaultOverlayWindow {
  /** Show (non-activating) at screen bounds with the given state. */
  show(bounds: Rectangle, state: VaultOverlayState): void
  /** Reposition/re-send state while shown (also re-arms the click guard). */
  update(bounds: Rectangle, state: VaultOverlayState): void
  /** Hide and deliver a final state (typically {mode:'hidden'}). */
  hide(state?: VaultOverlayState): void
  /** Reload the (lazy) overlay document when the presentational skin changed. */
  refreshSkin(): void
  isVisible(): boolean
  getWebContents(): WebContents | null
  isOverlayWebContents(webContents: WebContents | null | undefined): boolean
  destroy(): void
}

/**
 * Owns the separate, lazy, hidden-by-default password-manager autofill overlay
 * window.
 *
 * Security invariants enforced here:
 *  - frameless, transparent, non-resizable, skipTaskbar, non-activating
 *    (focusable:false, shown with showInactive) so keyboard focus stays in the
 *    page and it never floats above other applications;
 *  - child of the main window, in-memory session partition only;
 *  - dedicated expose-nothing preload, sandbox, contextIsolation, no node
 *    integration, no subframes, no devtools, no webview tag;
 *  - exact-document URL allowlist, navigation/redirect/subframe/window.open
 *    denied, permission requests denied, role vault-overlay.
 */
export function createVaultOverlayWindow(deps: {
  getParentWindow: () => BrowserWindow | null
  preloadPath: string
  overlayHtmlPath: string
  devRendererUrl?: string
  /** Current presentational UI skin; the overlay document mirrors it. */
  getSkin?: () => UiSkin
}): VaultOverlayWindow {
  const readSkin = (): UiSkin => (deps.getSkin ? deps.getSkin() : 'default')
  let win: BrowserWindow | null = null
  let loaded = false
  let loadedSkin: UiSkin = readSkin()
  let pendingBounds: Rectangle | null = null
  let pendingState: VaultOverlayState | null = null
  let lastState: VaultOverlayState | null = null
  let wantVisible = false

  const sendState = (state: VaultOverlayState): void => {
    const current = win
    if (!current || current.isDestroyed()) return
    if (current.webContents.isDestroyed()) return
    lastState = state
    if (!loaded) {
      pendingState = state
      return
    }
    pendingState = null
    try {
      current.webContents.send(VAULT_OVERLAY_STATE_CHANNEL, state)
    } catch {
      // The renderer may be tearing down; main still clears its own state.
    }
  }

  const loadDocument = (current: BrowserWindow): void => {
    const skin = loadedSkin
    const devRendererUrl = resolveDevRendererUrl(deps.devRendererUrl, app.isPackaged)
    if (devRendererUrl) {
      const base = devRendererUrl.replace(/\/+$/, '')
      void current
        .loadURL(`${base}/vault-overlay.html?skin=${encodeURIComponent(skin)}`)
        .catch(() => {})
    } else {
      void current
        .loadFile(deps.overlayHtmlPath, { query: { skin } })
        .catch(() => {})
    }
  }

  const applyPending = (): void => {
    const current = win
    if (!current || current.isDestroyed()) return
    if (pendingBounds) {
      current.setBounds(pendingBounds)
      pendingBounds = null
    }
    if (pendingState) sendState(pendingState)
    if (wantVisible) {
      // showInactive keeps keyboard focus in the page's WebContents.
      current.showInactive()
    }
  }

  const ensureWindow = (): BrowserWindow | null => {
    if (win && !win.isDestroyed()) return win
    const parent = deps.getParentWindow()
    if (!parent || parent.isDestroyed()) return null
    const created = new BrowserWindow({
      parent,
      modal: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      acceptFirstMouse: false,
      hasShadow: false,
      show: false,
      width: 1,
      height: 1,
      title: 'Lenore Passwords',
      webPreferences: {
        preload: deps.preloadPath,
        // No `persist:` prefix -> Electron keeps this session in memory only.
        partition: VAULT_OVERLAY_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        devTools: false,
        webviewTag: false,
        backgroundThrottling: false
      }
    })
    win = created
    loaded = false
    created.setMenuBarVisibility(false)
    created.setAlwaysOnTop(false)

    const devRendererUrl = resolveDevRendererUrl(deps.devRendererUrl, app.isPackaged)
    hardenVaultOverlayWebContents(created.webContents, {
      isAllowedUrl: createVaultOverlayUrlGuard(deps.overlayHtmlPath, devRendererUrl, { isPackaged: app.isPackaged })
    })

    created.webContents.on('did-finish-load', () => {
      if (win !== created || created.isDestroyed()) return
      loaded = true
      applyPending()
    })
    created.webContents.on('render-process-gone', () => {
      if (win !== created) return
      loaded = false
      wantVisible = false
      pendingBounds = null
      pendingState = null
    })
    created.on('closed', () => {
      if (win === created) {
        win = null
        loaded = false
        pendingBounds = null
        pendingState = null
        wantVisible = false
      }
    })

    loadedSkin = readSkin()
    loadDocument(created)
    return created
  }

  return {
    show(bounds, state) {
      const current = ensureWindow()
      if (!current) return
      pendingBounds = { ...bounds }
      pendingState = state
      wantVisible = true
      if (loaded) {
        applyPending()
      } else {
        // Keep the window hidden until the document (and CSP) is ready.
        if (current.isVisible()) current.hide()
      }
    },
    update(bounds, state) {
      const current = win
      if (!current || current.isDestroyed()) return
      pendingBounds = { ...bounds }
      pendingState = state
      if (!loaded) return
      current.setBounds(bounds)
      pendingBounds = null
      sendState(state)
    },
    hide(state) {
      wantVisible = false
      pendingBounds = null
      const current = win
      if (!current || current.isDestroyed()) {
        pendingState = null
        return
      }
      if (current.isVisible()) current.hide()
      if (loaded) {
        // Deliver the hidden state so the renderer drops usernames/DOM now.
        sendState(state ?? { mode: 'hidden' })
      } else {
        // Not loaded yet: never let a stale visible state apply on first load.
        pendingState = state ?? null
      }
    },
    refreshSkin() {
      const skin = readSkin()
      if (skin === loadedSkin) return
      loadedSkin = skin
      const current = win
      if (!current || current.isDestroyed()) return
      // Reload the hidden overlay document so the new skin applies; the
      // pending bounds/state are re-applied once the document finishes loading.
      loaded = false
      if (wantVisible) {
        pendingBounds = current.getBounds()
        pendingState = lastState
        if (current.isVisible()) current.hide()
      }
      loadDocument(current)
    },
    isVisible() {
      return Boolean(win && !win.isDestroyed() && win.isVisible())
    },
    getWebContents() {
      return win && !win.isDestroyed() ? win.webContents : null
    },
    isOverlayWebContents(webContents) {
      return Boolean(
        win && !win.isDestroyed() && webContents && win.webContents.id === webContents.id
      )
    },
    destroy() {
      wantVisible = false
      pendingBounds = null
      pendingState = null
      const current = win
      win = null
      loaded = false
      if (current && !current.isDestroyed()) current.destroy()
    }
  }
}
