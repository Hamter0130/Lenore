/**
 * Geometry and hover state for the Chrome-style "Exit full screen" affordance
 * that main paints in a small transparent overlay view above an HTML-fullscreen
 * page view (HTML5 video, YouTube, ...).
 *
 * Pure functions only: browserEngine.ts uses them for the native overlay view
 * and tests/fullscreen-exit-overlay.test.mjs covers the state machine without
 * Electron.
 */

export interface FullscreenExitPoint {
  x: number
  y: number
}

export interface FullscreenExitRect {
  x: number
  y: number
  width: number
  height: number
}

/** Pointer at or above this many px below the content top reveals the button. */
export const FULLSCREEN_EXIT_TRIGGER_ZONE = 48
/** Once revealed, the pointer must drop below this many px to hide it again. */
export const FULLSCREEN_EXIT_HIDE_ZONE = 72
export const FULLSCREEN_EXIT_BUTTON_WIDTH = 152
export const FULLSCREEN_EXIT_BUTTON_HEIGHT = 38
/** Gap between the content top and the button's top edge. */
export const FULLSCREEN_EXIT_TOP_GAP = 8
/** Cursor poll cadence while an HTML-fullscreen page is showing (ms). */
export const FULLSCREEN_EXIT_POLL_MS = 40
/**
 * Action name sent through the existing overlay->main relay
 * (`floatingSidebarAction` -> `lenore:floating-sidebar-action`) so the exit
 * button needs no new IPC channel and no preload change.
 */
export const EXIT_FULLSCREEN_ACTION = 'exit-html-fullscreen'

/**
 * Bounds of the transparent overlay view that holds the exit button:
 * top-centre of the content area, clamped so tiny windows never overflow.
 */
export function fullscreenExitButtonRect(
  contentWidth: number,
  contentHeight: number
): FullscreenExitRect {
  const cw = Math.max(0, Math.floor(Number.isFinite(contentWidth) ? contentWidth : 0))
  const ch = Math.max(0, Math.floor(Number.isFinite(contentHeight) ? contentHeight : 0))
  const width = Math.min(FULLSCREEN_EXIT_BUTTON_WIDTH, cw)
  const height = Math.min(FULLSCREEN_EXIT_BUTTON_HEIGHT, ch)
  const x = Math.max(0, Math.round((cw - width) / 2))
  const y = Math.max(0, Math.min(FULLSCREEN_EXIT_TOP_GAP, ch - height))
  return { x, y, width, height }
}

/**
 * Hover state machine. `pointer` is the cursor relative to the content area
 * (or null when the window is not focused). The trigger zone is the top band
 * of the viewport; hysteresis between TRIGGER and HIDE stops flicker when the
 * pointer rests just below the band. Leaving the window hides it immediately.
 */
export function nextFullscreenExitVisible(
  prevVisible: boolean,
  pointer: FullscreenExitPoint | null,
  contentWidth: number,
  contentHeight: number
): boolean {
  if (!pointer) return false
  if (contentWidth <= 0 || contentHeight <= 0) return false
  if (pointer.x < 0 || pointer.y < 0 || pointer.x >= contentWidth || pointer.y >= contentHeight) {
    return false
  }
  if (pointer.y <= FULLSCREEN_EXIT_TRIGGER_ZONE) return true
  if (pointer.y > FULLSCREEN_EXIT_HIDE_ZONE) return false
  return prevVisible
}
