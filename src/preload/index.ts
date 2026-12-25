import { contextBridge } from 'electron'
import { commonBridge } from './bridge/common'
import { overlayBridge } from './bridge/overlay'
import { popupBridge } from './bridge/popup'
import { shellBridge } from './bridge/shell'

/**
 * SEC-01 Phase 2: role-scoped preload bridges.
 *
 * This entry point is the shell bridge: the main browser window receives the
 * complete `window.lenore` API. Overlay views load `overlayPreload.ts` and
 * popup views load `popupPreload.ts` (see electron.vite.config.ts and
 * src/main/browserEngine.ts), so each view's exposed surface is limited to
 * the methods it can actually use. Main enforces the same role policy on every
 * channel (src/main/ipcPolicies.ts), so the scoped bridges are defence in
 * depth rather than the only barrier.
 */
export const lenoreApi = {
  ...commonBridge,
  ...overlayBridge,
  ...popupBridge,
  ...shellBridge
}

contextBridge.exposeInMainWorld('lenore', lenoreApi)
