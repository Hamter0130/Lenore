import type { BrowserSettings, LiquidGlassTuning, SidebarStyle } from './types'

/** Width (px) of the collapsed icon rail in both sidebar styles. */
export const SIDEBAR_COLLAPSED_WIDTH = 56
/** Width (px) of the expanded Futuristic panel. */
export const FUTURISTIC_SIDEBAR_WIDTH = 260
/**
 * Extra transparent width (px) reserved to the right of the floating collapsed
 * Futuristic rail while a hover tooltip or the footer popover is open. The
 * overlay view is only as wide as the glass card otherwise, so flyouts need
 * this spare strip to stay inside the view instead of being clipped.
 */
export const FUTURISTIC_FLYOUT_SLACK = 260

/**
 * Normalizes a stored / patched sidebar style; anything unknown is Classic.
 * Older profiles may still have `liquid-glass` saved in the sidebar style slot
 * (Liquid Glass moved to the Glass selector): it migrates to Classic, the
 * original default, while the Liquid Glass tuning lives on in settings.liquidGlass.
 */
export function normalizeSidebarStyle(value: unknown): SidebarStyle {
  if (value === 'futuristic') return 'futuristic'
  return 'classic'
}

/**
 * Default corner radius (px) shared by every browser surface: sidebars, glass
 * panes, the main frame, pop-up menus, the command bar and overlays. Mirrors
 * the `--lenore-radius` CSS custom property in index.css and is the fallback
 * when settings.cornerRadius is missing. The user can change it with the
 * global Corner radius slider in Settings.
 */
export const SURFACE_RADIUS = 17

/**
 * Previous default (px). Profiles that still store this untouched value are
 * moved to SURFACE_RADIUS on load so the new default reaches existing users
 * (see StoreManager.load).
 */
export const LEGACY_SURFACE_RADIUS = 26

/** Inclusive range (px) accepted for the global corner radius. */
export const CORNER_RADIUS_MIN = 0
export const CORNER_RADIUS_MAX = 40

/**
 * Clamps a stored / patched corner radius into the valid range; anything
 * non-numeric falls back to the 17px default.
 */
export function normalizeCornerRadius(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return SURFACE_RADIUS
  return Math.round(Math.max(CORNER_RADIUS_MIN, Math.min(CORNER_RADIUS_MAX, n)))
}

/** Default Liquid Glass tuning values (also used when a field is missing). */
export const LIQUID_GLASS_DEFAULTS: LiquidGlassTuning = {
  depth: 10,
  strength: 100,
  chromaticAberration: 12,
  blur: 2,
  tint: 0
}

/** Inclusive numeric ranges accepted for each Liquid Glass tuning field. */
export const LIQUID_GLASS_RANGES = {
  depth: { min: 0, max: 40 },
  strength: { min: 0, max: 200 },
  chromaticAberration: { min: 0, max: 40 },
  blur: { min: 0, max: 20 },
  tint: { min: -100, max: 100 }
} as const

function clampLiquidGlassNumber(
  value: unknown,
  fallback: number,
  range: { min: number; max: number }
): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(range.max, Math.max(range.min, n))
}

/**
 * Legacy Liquid Glass profiles stored `tint: 'transparent' | 'white' | 'black'`
 * plus a separate `tintOpacity` (0..100) accent overlay. The single bipolar
 * slider replaces both: white maps to the negative (lighter) side, black to the
 * positive (darker) side, and the old opacity stretches that side's strength.
 * A fully transparent legacy profile migrates to 0 (the neutral midpoint).
 */
const LEGACY_GLASS_TINT_BASE = 60
const LEGACY_GLASS_TINT_OPACITY_GAIN = 0.4

function normalizeLiquidGlassTint(value: unknown, legacyOpacity?: unknown): number {
  const range = LIQUID_GLASS_RANGES.tint
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))
        ? Number(value)
        : NaN
  if (Number.isFinite(numeric)) {
    return Math.round(Math.max(range.min, Math.min(range.max, numeric)))
  }
  if (value === 'white' || value === 'black') {
    const opacity = clampLiquidGlassNumber(legacyOpacity, 0, { min: 0, max: 100 })
    const magnitude = Math.min(
      range.max,
      Math.round(LEGACY_GLASS_TINT_BASE + opacity * LEGACY_GLASS_TINT_OPACITY_GAIN)
    )
    return value === 'white' ? -magnitude : magnitude
  }
  return LIQUID_GLASS_DEFAULTS.tint
}

/**
 * Liquid Glass bipolar tint layer: negative values mix white (lighter glass),
 * positive values mix near-black (darker glass), 0 adds nothing. The maximum
 * white/black alphas match the old White (#fafafa60) and Black (#09090b80)
 * base tints at the ends of the slider.
 */
export interface LiquidGlassTintRgb {
  r: number
  g: number
  b: number
}

const LIQUID_GLASS_LIGHT_TINT: LiquidGlassTintRgb = { r: 250, g: 250, b: 250 }
const LIQUID_GLASS_DARK_TINT: LiquidGlassTintRgb = { r: 9, g: 9, b: 11 }
const LIQUID_GLASS_LIGHT_MAX_ALPHA = 0x60 / 255
const LIQUID_GLASS_DARK_MAX_ALPHA = 0x80 / 255

/** Parses '#rgb' / '#rrggbb' into an RGB triple, or null when not a hex colour. */
function parseLiquidTintSource(sourceHex: string | null | undefined): LiquidGlassTintRgb | null {
  if (typeof sourceHex !== 'string') return null
  const raw = sourceHex.trim().replace(/^#/, '')
  let hex = raw
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    hex = raw
      .split('')
      .map((c) => c + c)
      .join('')
  } else if (!/^[0-9a-f]{6}$/i.test(raw)) {
    return null
  }
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16)
  }
}

function mixLiquidTint(a: LiquidGlassTintRgb, b: LiquidGlassTintRgb, t: number): LiquidGlassTintRgb {
  const k = Math.max(0, Math.min(1, t))
  return {
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k)
  }
}

/**
 * Liquid Glass bipolar tint layer. Without a source colour this keeps the
 * original white (negative) / near-black (positive) mixes. When a picker
 * colorTintSource is supplied, the same alphas tint the picker colour: lighter
 * values mix it 55% toward #fafafa, darker values 55% toward #09090b.
 */
export function liquidGlassTintLayer(
  tint: number,
  sourceHex?: string | null
): { rgb: LiquidGlassTintRgb; alpha: number } {
  const value = Math.max(-100, Math.min(100, Number.isFinite(tint) ? tint : 0))
  const source = parseLiquidTintSource(sourceHex)
  if (value < 0) {
    const rgb = source ? mixLiquidTint(source, LIQUID_GLASS_LIGHT_TINT, 0.55) : LIQUID_GLASS_LIGHT_TINT
    return { rgb, alpha: (-value / 100) * LIQUID_GLASS_LIGHT_MAX_ALPHA }
  }
  if (value > 0) {
    const rgb = source ? mixLiquidTint(source, LIQUID_GLASS_DARK_TINT, 0.55) : LIQUID_GLASS_DARK_TINT
    return { rgb, alpha: (value / 100) * LIQUID_GLASS_DARK_MAX_ALPHA }
  }
  return { rgb: LIQUID_GLASS_DARK_TINT, alpha: 0 }
}

/** CSS colour of the Liquid Glass tint layer (#09090b00 when transparent). */
export function liquidGlassTintFill(tint: number, sourceHex?: string | null): string {
  const layer = liquidGlassTintLayer(tint, sourceHex)
  if (!(layer.alpha > 0)) return '#09090b00'
  const alpha = Math.round(Math.max(0, Math.min(1, layer.alpha)) * 1000) / 1000
  return `rgba(${layer.rgb.r}, ${layer.rgb.g}, ${layer.rgb.b}, ${alpha})`
}

/** Formats the bipolar Liquid Glass tint for sliders and summaries. */
export function formatLiquidGlassTint(value: number): string {
  const n = Math.round(
    Math.max(
      LIQUID_GLASS_RANGES.tint.min,
      Math.min(LIQUID_GLASS_RANGES.tint.max, Number.isFinite(value) ? value : 0)
    )
  )
  return `${n > 0 ? '+' : ''}${n}%`
}

/**
 * Normalizes a stored / patched Liquid Glass tuning object: every numeric
 * value is clamped into its range, missing / corrupt values fall back to the
 * defaults, and legacy tint/tintOpacity profiles migrate to the bipolar tint.
 */
export function normalizeLiquidGlassTuning(value: unknown): LiquidGlassTuning {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<LiquidGlassTuning> & {
    tintOpacity?: unknown
  }
  return {
    depth: clampLiquidGlassNumber(
      raw.depth,
      LIQUID_GLASS_DEFAULTS.depth,
      LIQUID_GLASS_RANGES.depth
    ),
    strength: clampLiquidGlassNumber(
      raw.strength,
      LIQUID_GLASS_DEFAULTS.strength,
      LIQUID_GLASS_RANGES.strength
    ),
    chromaticAberration: clampLiquidGlassNumber(
      raw.chromaticAberration,
      LIQUID_GLASS_DEFAULTS.chromaticAberration,
      LIQUID_GLASS_RANGES.chromaticAberration
    ),
    blur: clampLiquidGlassNumber(raw.blur, LIQUID_GLASS_DEFAULTS.blur, LIQUID_GLASS_RANGES.blur),
    tint: normalizeLiquidGlassTint(raw.tint, raw.tintOpacity)
  }
}

/**
 * Width (px) of the sidebar panel for the current settings. Classic keeps its
 * user-resizable width; Futuristic uses its fixed ~260px expanded panel and the
 * same 56px collapsed rail. Shared by the
 * shell, the floating overlay and main (overlay view bounds / auto-hide
 * geometry) so they never disagree.
 */
export function getSidebarPanelWidth(
  settings: Pick<BrowserSettings, 'sidebarCollapsed' | 'sidebarWidth' | 'sidebarStyle'>
): number {
  if (normalizeSidebarStyle(settings.sidebarStyle) === 'futuristic') {
    return settings.sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : FUTURISTIC_SIDEBAR_WIDTH
  }
  return settings.sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : settings.sidebarWidth
}
