// Pure manifest helpers for extension toolbar actions. Kept free of Electron
// imports so the main process, renderer, and unit tests can share them.

export type ExtensionActionKind = 'action' | 'browser_action' | 'none'

/**
 * Which manifest toolbar-action key an extension declares.
 * MV3 `action` wins when both keys are present, matching what Chromium loads.
 */
export function actionKindOf(manifest: unknown): ExtensionActionKind {
  const m = manifest && typeof manifest === 'object' ? (manifest as Record<string, unknown>) : {}
  if (m.action && typeof m.action === 'object') return 'action'
  if (m.browser_action && typeof m.browser_action === 'object') return 'browser_action'
  return 'none'
}
