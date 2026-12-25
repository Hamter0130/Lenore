import { contextBridge, ipcRenderer } from 'electron'
import { scopeSettingsPatch } from '../shared/settingsScope'
import type { BrowserSettings } from '../shared/types'
import { commonBridge } from './bridge/common'
import { overlayBridge } from './bridge/overlay'

/**
 * SEC-01 Phase 2: bridge for overlay views (floating sidebar, docked sidebar
 * flyout, tab-group menu). Exposes only the common + overlay methods; the
 * shell-only and popup methods are not defined on this object at all.
 *
 * `updateSettings` is scoped to the overlay keys (sidebar collapse / auto-hide
 * / tab layout); main drops anything outside that set as well.
 */
const updateSettings = (patch: Partial<BrowserSettings>): void => {
  const { patch: allowed, rejected } = scopeSettingsPatch<Partial<BrowserSettings>>('overlay', patch)
  if (rejected.length) {
    console.warn(`[lenore] overlay settings write dropped for key(s): ${rejected.join(', ')}`)
  }
  if (Object.keys(allowed).length > 0) ipcRenderer.send('lenore:update-settings', allowed)
}

contextBridge.exposeInMainWorld('lenore', {
  ...commonBridge,
  ...overlayBridge,
  updateSettings
})
