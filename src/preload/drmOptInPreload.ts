import { contextBridge, ipcRenderer } from 'electron'

/**
 * Minimal dedicated preload for the Widevine opt-in overlay card ONLY.
 *
 * Separate from the vault overlay (different role, channels and session) and
 * from the popup bridge: it exposes only the card's three intents plus the
 * state subscription. No window.lenore full bridge, no settings access — the
 * main process decides everything and accepts intents only from this view's
 * sender role. Yes/Not-now carry no host: main applies them to the prompt it
 * currently shows for the active tab, never to renderer-supplied values.
 */
export interface DrmOptInOverlayState {
  host: string
  name: string
  restartOffered: boolean
}

// Buffer the latest theme tokens so the card follows the active Space even
// when a broadcast lands before the renderer subscribes (mirrors common.ts).
import type { ThemeTokenPayload } from '../shared/types'
let themeTokensCache: ThemeTokenPayload | null = null
ipcRenderer.on('lenore:theme-tokens', (_e, payload: ThemeTokenPayload) => {
  if (payload && typeof payload === 'object') themeTokensCache = payload
})

contextBridge.exposeInMainWorld('drmOptIn', {
  onThemeTokens: (cb: (payload: ThemeTokenPayload) => void): (() => void) => {
    if (themeTokensCache) cb(themeTokensCache)
    const handler = (_e: Electron.IpcRendererEvent, payload: ThemeTokenPayload) => {
      if (payload && typeof payload === 'object') cb(payload)
    }
    ipcRenderer.on('lenore:theme-tokens', handler)
    return () => ipcRenderer.removeListener('lenore:theme-tokens', handler)
  },
  getThemeTokens: (): Promise<ThemeTokenPayload> => ipcRenderer.invoke('lenore:get-theme-tokens'),
  onState: (cb: (state: DrmOptInOverlayState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: DrmOptInOverlayState) => {
      if (state && typeof state === 'object') cb(state)
    }
    ipcRenderer.on('lenore:drm-optin-state', handler)
    return () => ipcRenderer.removeListener('lenore:drm-optin-state', handler)
  },
  yes: (): void => ipcRenderer.send('lenore:drm-optin-yes'),
  notNow: (): void => ipcRenderer.send('lenore:drm-optin-not-now'),
  restartNow: (): void => ipcRenderer.send('lenore:drm-optin-restart-now')
})
