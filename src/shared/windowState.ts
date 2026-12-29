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

/** Compact first-run setup window (device-independent pixels). */
export const SETUP_WINDOW_WIDTH = 1000
export const SETUP_WINDOW_HEIGHT = 700
export const SETUP_WINDOW_MIN_WIDTH = 560
export const SETUP_WINDOW_MIN_HEIGHT = 420
export const SETUP_WINDOW_MARGIN = 28

/**
 * Finish/Skip exit, in two phases. Phase 1 eases the native window from the
 * compact setup bounds to the browser bounds while the Done surface still
 * covers the (hidden) workspace, so no heavy layout repaints during resize.
 * Phase 2 fades the Done surface away over the full-size homepage.
 * Keep in sync with the fr-exit / fr-done-out CSS animations
 * (420 ms delay + 200 ms fade = 620 ms total).
 */
export const SETUP_EXIT_RESIZE_MS = 420
export const SETUP_EXIT_FADE_MS = 200
export const SETUP_EXIT_ANIMATION_MS = SETUP_EXIT_RESIZE_MS + SETUP_EXIT_FADE_MS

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
 * Compact, centered bounds for the first-run setup window. Electron bounds and
 * display work areas are already in device-independent pixels, so 125% / 150%
 * display scaling is handled by the OS. The window shrinks to stay inside
 * smaller work areas (with a tighter margin when space is tight), and the
 * browser's saved bounds are never derived from these values.
 */
export function setupWindowBounds(workArea: WorkArea | null): WindowBounds {
  if (!workArea || workArea.width <= 0 || workArea.height <= 0) {
    return { x: 0, y: 0, width: SETUP_WINDOW_WIDTH, height: SETUP_WINDOW_HEIGHT }
  }
  const tight =
    workArea.width < SETUP_WINDOW_WIDTH + SETUP_WINDOW_MARGIN * 2 + 24 ||
    workArea.height < SETUP_WINDOW_HEIGHT + SETUP_WINDOW_MARGIN * 2 + 24
  const margin = tight ? 12 : SETUP_WINDOW_MARGIN
  const width = Math.max(1, Math.round(Math.min(SETUP_WINDOW_WIDTH, workArea.width - margin * 2)))
  const height = Math.max(
    1,
    Math.round(Math.min(SETUP_WINDOW_HEIGHT, workArea.height - margin * 2))
  )
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height
  }
}

/**
 * Minimum resizable size while the setup window is showing. It never exceeds
 * the compact bounds, so a small display can still shrink the window to fit.
 */
export function setupWindowMinSize(bounds: Pick<WindowBounds, 'width' | 'height'>): {
  width: number
  height: number
} {
  return {
    width: Math.min(SETUP_WINDOW_MIN_WIDTH, Math.max(1, Math.round(bounds.width))),
    height: Math.min(SETUP_WINDOW_MIN_HEIGHT, Math.max(1, Math.round(bounds.height)))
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

/** Cubic bezier progress on one axis for parameter u in [0, 1]. */
function cubicBezierAxis(u: number, p1: number, p2: number): number {
  const inv = 1 - u
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u
}

/**
 * Interpolates the main window from the compact setup bounds to the browser
 * bounds on the same cubic-bezier(0.4, 0, 0.2, 1) curve as the frosted fr-exit
 * fade, so the resize and the fade finish together. Progress is clamped.
 */
export function interpolateSetupExitBounds(
  from: WindowBounds,
  to: WindowBounds,
  progress: number
): WindowBounds {
  const t = Math.max(0, Math.min(1, progress))
  let low = 0
  let high = 1
  let u = t
  for (let i = 0; i < 18; i++) {
    u = (low + high) / 2
    if (cubicBezierAxis(u, 0.4, 0.2) < t) low = u
    else high = u
  }
  const eased = cubicBezierAxis(u, 0, 1)
  return {
    x: Math.round(from.x + (to.x - from.x) * eased),
    y: Math.round(from.y + (to.y - from.y) * eased),
    width: Math.round(from.width + (to.width - from.width) * eased),
    height: Math.round(from.height + (to.height - from.height) * eased)
  }
}
