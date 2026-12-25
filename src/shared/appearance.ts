/**
 * Global Appearance tuning (Settings > Appearance): Grain intensity and
 * Transparency. Both are percentages (0-100) stored in BrowserSettings.
 *
 * Scope: the homepage canvas + grain, the outer window frame/borders and a
 * DOCKED sidebar. The floating sidebar overlay never reads these values - its
 * own Blur / Tint / Darken (and Liquid Glass) sliders stay the only control.
 */

/** Default micro-grain slider value (%). Tuned to the Zen Mica/Acrylic look. */
export const GRAIN_INTENSITY_DEFAULT = 15
export const GRAIN_INTENSITY_MIN = 0
export const GRAIN_INTENSITY_MAX = 100

/**
 * Effective grain layer opacity at 100% slider strength. At the 15% default
 * this yields ~0.034, matching the original Mica/Acrylic micro-grain band
 * (MICA_GRAIN_OPACITY) so existing profiles look unchanged until adjusted.
 */
export const GRAIN_OPACITY_AT_MAX = 0.227

/** Default Transparency slider value (%). Matches the Zen Acrylic look. */
export const TRANSPARENCY_DEFAULT = 70
export const TRANSPARENCY_MIN = 0
export const TRANSPARENCY_MAX = 100

/**
 * Alpha multiplier applied at 0% Transparency (fully opaque). At the 70%
 * default the multiplier is 1 (base alphas stay exactly as designed); above
 * the default it fades linearly to 0 at 100%.
 */
export const TRANSPARENCY_OPAQUE_MULTIPLIER = 5

function clampPercent(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.round(Math.max(0, Math.min(100, n)))
}

export function normalizeGrainIntensity(value: unknown): number {
  return clampPercent(value, GRAIN_INTENSITY_DEFAULT)
}

export function normalizeTransparency(value: unknown): number {
  return clampPercent(value, TRANSPARENCY_DEFAULT)
}

/** Effective layer opacity (0..GRAIN_OPACITY_AT_MAX) for a Grain % value. */
export function grainLayerOpacity(grainIntensity: unknown): number {
  const pct = normalizeGrainIntensity(grainIntensity)
  return Math.round((pct / 100) * GRAIN_OPACITY_AT_MAX * 1000) / 1000
}

/**
 * Multiplier for surface/tint/border alphas at a Transparency % value:
 * - 70% (default) -> 1 (current Zen Acrylic alphas unchanged)
 * - 0%           -> TRANSPARENCY_OPAQUE_MULTIPLIER (opaque)
 * - 100%         -> 0 (fully transparent)
 */
export function transparencyAlphaFactor(transparency: unknown): number {
  const pct = normalizeTransparency(transparency) / 100
  const def = TRANSPARENCY_DEFAULT / 100
  if (pct >= def) {
    return Math.round(((1 - pct) / (1 - def)) * 1000) / 1000
  }
  const k = 1 + ((def - pct) / def) * (TRANSPARENCY_OPAQUE_MULTIPLIER - 1)
  return Math.round(k * 1000) / 1000
}
