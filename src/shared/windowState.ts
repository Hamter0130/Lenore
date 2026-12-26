/**
 * Main-window geometry helpers shared by the main process, the store and unit
 * tests. Pure functions only: no Electron imports so they can run under node.
 */

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface WorkArea {
  x: number
  y: number
  width: number
  height: number
}

export const DEFAULT_WINDOW_WIDTH = 1420
export const DEFAULT_WINDOW_HEIGHT = 900
export const MIN_WINDOW_WIDTH = 920
export const MIN_WINDOW_HEIGHT = 620

/** Structural validation for main-window bounds read from store.json. */
export function normalizeWindowBounds(raw: unknown): WindowBounds | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const values = [record.x, record.y, record.width, record.height]
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return null
  }
  const [x, y, width, height] = (values as number[]).map((value) => Math.round(value))
  if (
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined ||
    width < MIN_WINDOW_WIDTH ||
    height < MIN_WINDOW_HEIGHT ||
    width > 100000 ||
    height > 100000
  ) {
    return null
  }
  return { x, y, width, height }
}

/**
 * Fit saved normal bounds onto the current display layout. Picks the display
 * with the largest overlap, rejects rectangles that would reopen almost
 * entirely off-screen (so the caller can fall back to the default window),
 * and clamps size/position into that display's work area so a monitor change
 * can never strand or oversize the window.
 */
export function resolveWindowBounds(
  saved: WindowBounds | null,
  workAreas: readonly WorkArea[]
): WindowBounds | null {
  if (!saved || workAreas.length === 0) return null
  const width = Math.max(MIN_WINDOW_WIDTH, Math.round(saved.width))
  const height = Math.max(MIN_WINDOW_HEIGHT, Math.round(saved.height))

  let best: WorkArea | null = null
  let bestOverlap = 0
  for (const area of workAreas) {
    const overlapX = Math.min(saved.x + width, area.x + area.width) - Math.max(saved.x, area.x)
    const overlapY = Math.min(saved.y + height, area.y + area.height) - Math.max(saved.y, area.y)
    const overlap = Math.max(0, overlapX) * Math.max(0, overlapY)
    if (overlap > bestOverlap) {
      bestOverlap = overlap
      best = area
    }
  }
  if (!best) return null

  const visibleX = Math.min(saved.x + width, best.x + best.width) - Math.max(saved.x, best.x)
  const visibleY = Math.min(saved.y + height, best.y + best.height) - Math.max(saved.y, best.y)
  if (visibleX < Math.min(160, width) || visibleY < Math.min(80, height)) return null

  const clampedWidth = Math.min(width, best.width)
  const clampedHeight = Math.min(height, best.height)
  const x = Math.min(
    Math.max(saved.x, best.x),
    Math.max(best.x, best.x + best.width - clampedWidth)
  )
  const y = Math.min(
    Math.max(saved.y, best.y),
    Math.max(best.y, best.y + best.height - clampedHeight)
  )
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(clampedWidth),
    height: Math.round(clampedHeight)
  }
}
/**
 * Default bounds for a first launch (or when saved bounds can no longer be
 * used). Keeps the designed 1420x900 window when it fits the primary display,
 * otherwise shrinks it to the work area and centers it, leaving a small margin
 * when the display is smaller than the default so it opens like a normal
 * window rather than filling or exceeding the screen.
 */
export function defaultWindowBounds(workArea: WorkArea | null): WindowBounds {
  if (!workArea || workArea.width <= 0 || workArea.height <= 0) {
    return { x: 0, y: 0, width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT }
  }
  const fits =
    DEFAULT_WINDOW_WIDTH <= workArea.width && DEFAULT_WINDOW_HEIGHT <= workArea.height
  const margin = fits ? 0 : 16
  const maxWidth = Math.max(MIN_WINDOW_WIDTH, workArea.width - margin * 2)
  const maxHeight = Math.max(MIN_WINDOW_HEIGHT, workArea.height - margin * 2)
  const width = Math.min(DEFAULT_WINDOW_WIDTH, maxWidth)
  const height = Math.min(DEFAULT_WINDOW_HEIGHT, maxHeight)
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height
  }
}
