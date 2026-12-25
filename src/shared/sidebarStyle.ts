import type {
  BrowserSettings,
  LiquidGlassTint,
  LiquidGlassTuning,
  SidebarStyle
} from './types'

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
  tint: 'transparent',
  tintOpacity: 0
}

/** Inclusive numeric ranges accepted for each Liquid Glass tuning field. */
export const LIQUID_GLASS_RANGES = {
  depth: { min: 0, max: 40 },
  strength: { min: 0, max: 200 },
  chromaticAberration: { min: 0, max: 40 },
  blur: { min: 0, max: 20 },
  tintOpacity: { min: 0, max: 100 }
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

function normalizeLiquidGlassTint(value: unknown): LiquidGlassTint {
  return value === 'white' || value === 'black' ? value : 'transparent'
}

/**
 * Normalizes a stored / patched Liquid Glass tuning object: every numeric
 * value is clamped into its range (missing / corrupt values fall back to the
 * defaults) and the tint must be one of the three known values.
 */
export function normalizeLiquidGlassTuning(value: unknown): LiquidGlassTuning {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<LiquidGlassTuning>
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
    tint: normalizeLiquidGlassTint(raw.tint),
    tintOpacity: clampLiquidGlassNumber(
      raw.tintOpacity,
      LIQUID_GLASS_DEFAULTS.tintOpacity,
      LIQUID_GLASS_RANGES.tintOpacity
    )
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
