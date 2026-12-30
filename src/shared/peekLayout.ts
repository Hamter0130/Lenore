/**
 * Peek window geometry shared by the main engine and the Peek header view.
 * Peek is a native frameless child BrowserWindow: Windows handles moving and
 * resizing it, while the engine keeps the embedded page view below this header.
 */
export const PEEK_HEADER_HEIGHT = 44
export const PEEK_MIN_WIDTH = 420
export const PEEK_MIN_HEIGHT = 320
export const PEEK_DEFAULT_RATIO = 0.72
export const PEEK_DEFAULT_MAX_WIDTH = 1120
export const PEEK_DEFAULT_MAX_HEIGHT = 820

export interface PeekRect {
  x: number
  y: number
  width: number
  height: number
}

function toFinite(value: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * Places the floating Peek window over the main window: 72% of the main
 * window's bounds, clamped to the min/max sizes and centered. When a display
 * work area is supplied the window is also kept fully on screen.
 */
export function computePeekWindowBounds(
  main: { x: number; y: number; width: number; height: number },
  workArea?: { x: number; y: number; width: number; height: number } | null
): PeekRect {
  const mx = toFinite(main.x, 0)
  const my = toFinite(main.y, 0)
  const mw = Math.max(1, Math.round(toFinite(main.width, 1280)))
  const mh = Math.max(1, Math.round(toFinite(main.height, 800)))

  const preferredW = Math.round(mw * PEEK_DEFAULT_RATIO)
  const width = Math.min(
    mw,
    Math.max(Math.min(mw, PEEK_MIN_WIDTH), Math.min(preferredW, PEEK_DEFAULT_MAX_WIDTH))
  )
  const preferredH = Math.round(mh * PEEK_DEFAULT_RATIO)
  const height = Math.min(
    mh,
    Math.max(Math.min(mh, PEEK_MIN_HEIGHT), Math.min(preferredH, PEEK_DEFAULT_MAX_HEIGHT))
  )

  let x = mx + Math.round((mw - width) / 2)
  let y = my + Math.round((mh - height) / 2)

  if (workArea) {
    const aw = Math.round(toFinite(workArea.width, 0))
    const ah = Math.round(toFinite(workArea.height, 0))
    if (aw > 0 && ah > 0) {
      const ax = toFinite(workArea.x, 0)
      const ay = toFinite(workArea.y, 0)
      x = Math.min(Math.max(ax, ax + aw - width), Math.max(ax, x))
      y = Math.min(Math.max(ay, ay + ah - height), Math.max(ay, y))
    }
  }

  return { x, y, width, height }
}
