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

function clampPercentRaw(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(100, n))
}

function clampPercent(value: unknown, fallback: number): number {
  return Math.round(clampPercentRaw(value, fallback))
}

export function normalizeGrainIntensity(value: unknown): number {
  return clampPercent(value, GRAIN_INTENSITY_DEFAULT)
}

export function normalizeTransparency(value: unknown): number {
  return clampPercent(value, TRANSPARENCY_DEFAULT)
}

/** Opacity slider default (%), the inverse of TRANSPARENCY_DEFAULT. */
export const OPACITY_PERCENT_DEFAULT = 100 - TRANSPARENCY_DEFAULT

/** Normalizes a picker Opacity % to an integer 0-100. */
export function normalizeOpacityPercent(value: unknown): number {
  return clampPercent(value, OPACITY_PERCENT_DEFAULT)
}

/**
 * Inverse mapping between picker Opacity % and GLASS & GRAIN Transparency %.
 * Both directions round to whole percentages and clamp to 0-100 so every step
 * round-trips without drift.
 */
export function opacityToTransparency(opacity: unknown): number {
  return Math.round(100 - clampPercentRaw(opacity, OPACITY_PERCENT_DEFAULT))
}

export function transparencyToOpacity(transparency: unknown): number {
  return Math.round(100 - clampPercentRaw(transparency, TRANSPARENCY_DEFAULT))
}

/**
 * Canonical shared Appearance values plus the unit (0..1) mirror stored on
 * ColoredPickerState. Grain is 1:1; Opacity is the inverse of Transparency.
 */
export interface PickerAppearanceMap {
  grainIntensity: number
  transparency: number
  grainPercent: number
  opacityPercent: number
  /** 0..1 mirror for theme.colorPicker.grain. */
  grain: number
  /** 0..1 mirror for theme.colorPicker.opacity. */
  opacity: number
}

export function pickerAppearanceFromSettings(
  grainIntensity: unknown,
  transparency: unknown
): PickerAppearanceMap {
  const grain = normalizeGrainIntensity(grainIntensity)
  const trans = normalizeTransparency(transparency)
  const opacityPct = transparencyToOpacity(trans)
  return {
    grainIntensity: grain,
    transparency: trans,
    grainPercent: grain,
    opacityPercent: opacityPct,
    grain: grain / 100,
    opacity: opacityPct / 100
  }
}

/** Minimal canonical Appearance pair exchanged with the main process. */
export interface AppearancePair {
  grainIntensity: number
  transparency: number
}

/**
 * Builds the smallest settings patch that moves `sent` to `desired`.
 * Empty when both values already match, which lets the Theme studio coalesce
 * and flush local slider state without echoing unchanged values back to IPC.
 */
export function appearancePatch(
  desired: AppearancePair,
  sent: AppearancePair
): { grainIntensity?: number; transparency?: number } {
  const patch: { grainIntensity?: number; transparency?: number } = {}
  if (desired.grainIntensity !== sent.grainIntensity) {
    patch.grainIntensity = desired.grainIntensity
  }
  if (desired.transparency !== sent.transparency) {
    patch.transparency = desired.transparency
  }
  return patch
}

export interface CanonicalAppearanceResolution {
  grainIntensity: number
  transparency: number
  migratedGrain: boolean
  migratedTransparency: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** Returns a valid explicitly stored percentage, or null when absent/invalid. */
function usableStoredPercent(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null
  }
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.round(Math.max(0, Math.min(100, n)))
}

/** Reads an explicitly stored legacy picker unit (0..1) as a whole percent. */
function explicitLegacyUnitPercent(
  payload: Record<string, unknown> | null,
  key: 'opacity' | 'grain'
): number | null {
  if (!payload || !Object.prototype.hasOwnProperty.call(payload, key)) return null
  const raw = payload[key]
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return null
  const n = Number(raw)
  if (!Number.isFinite(n)) return null
  return Math.round(Math.max(0, Math.min(1, n)) * 100)
}

/**
 * Finds explicit legacy picker opacity/grain values in raw Space/theme data.
 * Spaces are checked in the order given (the active Space first in store load).
 */
function legacyPickerTuningFromSpaces(
  spaces: readonly unknown[] | undefined,
  key: 'opacity' | 'grain'
): number | null {
  if (!Array.isArray(spaces)) return null
  for (const entry of spaces) {
    if (!isRecord(entry)) continue
    const theme = isRecord(entry.theme) ? entry.theme : entry
    const rawPicker =
      theme.colorPicker ?? theme.coloredPicker ?? theme.colorPickerNodes ?? theme.colorNodes
    const payload = isRecord(rawPicker) ? rawPicker : null
    const pct = explicitLegacyUnitPercent(payload, key)
    if (pct !== null) return pct
  }
  return null
}

/**
 * Resolves the canonical shared Appearance settings from a raw store load.
 * Explicit settings percentages always win. If a canonical key is absent
 * (older profile), an explicit legacy picker-only opacity/grain value seeds it
 * (Opacity is inverted to Transparency; Grain maps 1:1). Missing values fall
 * back to the tuned defaults.
 */
export function resolveCanonicalAppearance(
  rawSettings: unknown,
  spaces?: readonly unknown[]
): CanonicalAppearanceResolution {
  const settings = isRecord(rawSettings) ? rawSettings : {}
  const storedGrain = usableStoredPercent(settings.grainIntensity)
  const storedTransparency = usableStoredPercent(settings.transparency)
  const legacyGrain = legacyPickerTuningFromSpaces(spaces, 'grain')
  const legacyOpacity = legacyPickerTuningFromSpaces(spaces, 'opacity')
  const grainIntensity =
    storedGrain ?? (legacyGrain !== null ? normalizeGrainIntensity(legacyGrain) : GRAIN_INTENSITY_DEFAULT)
  const transparency =
    storedTransparency ??
    (legacyOpacity !== null ? opacityToTransparency(legacyOpacity) : TRANSPARENCY_DEFAULT)
  return {
    grainIntensity: normalizeGrainIntensity(grainIntensity),
    transparency: normalizeTransparency(transparency),
    migratedGrain: storedGrain === null && legacyGrain !== null,
    migratedTransparency: storedTransparency === null && legacyOpacity !== null
  }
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
