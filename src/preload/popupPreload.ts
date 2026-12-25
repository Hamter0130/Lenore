import { contextBridge, ipcRenderer } from 'electron'
import { scopeSettingsPatch } from '../shared/settingsScope'
import type { BrowserSettings } from '../shared/types'
import { commonBridge } from './bridge/common'
import { popupBridge } from './bridge/popup'

/**
 * SEC-01 Phase 2: bridge for popup views (Shields, extensions menu, downloads
 * popover, find bar, Lenore Mini window). Exposes only the common + popup
 * methods; shell-only and overlay-only methods are not defined on this object.
 *
 * `updateSettings` is scoped to the popup keys (the Shields third-party cookie
 * toggle); main drops anything outside that set as well.
 */
const updateSettings = (patch: Partial<BrowserSettings>): void => {
  const { patch: allowed, rejected } = scopeSettingsPatch<Partial<BrowserSettings>>('popup', patch)
  if (rejected.length) {
    console.warn(`[lenore] popup settings write dropped for key(s): ${rejected.join(', ')}`)
  }
  if (Object.keys(allowed).length > 0) ipcRenderer.send('lenore:update-settings', allowed)
}

contextBridge.exposeInMainWorld('lenore', {
  ...commonBridge,
  ...popupBridge,
  updateSettings
})
