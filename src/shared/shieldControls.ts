// Shields popup copy helpers: make per-site overrides explicit.
//
// The popup only showed the EFFECTIVE value for the current site. With a
// global default of "Block scripts: on" and a per-site override of off, the
// row read "off" and looked like a global setting, so users believed the
// shield was off everywhere. These helpers append a plain-language note
// whenever the effective value was overridden for this site.

/**
 * Short note for a control whose effective value differs from the global
 * default (Settings > Privacy). Returns an empty string when the value is
 * just the global default, when Shields are down for this site (the master
 * switch explains the "off" state), or when effective === global.
 */
export function shieldOverrideNote(
  effective: boolean,
  global: boolean,
  shieldsEnabled = true
): string {
  if (!shieldsEnabled) return ''
  if (effective === global) return ''
  return effective
    ? 'On for this site only - off by default for other sites (Settings > Privacy).'
    : 'Off for this site only - still on by default for other sites (Settings > Privacy).'
}

/** Base tooltip text plus the override note, when there is one. */
export function withShieldOverrideNote(
  base: string,
  effective: boolean,
  global: boolean,
  shieldsEnabled = true
): string {
  const note = shieldOverrideNote(effective, global, shieldsEnabled)
  const trimmed = String(base || '').trim()
  if (!note) return trimmed
  return trimmed ? `${trimmed} ${note}` : note
}

/** Fields needed to count how many controls differ from the global defaults. */
export interface ShieldOverrideComparison {
  enabled: boolean
  httpsUpgrade: boolean
  blockFingerprinting: boolean
  stripTrackingParams: boolean
  blockScripts: boolean
  forgetOnClose: boolean
  globalHttpsUpgrade: boolean
  globalBlockFingerprinting: boolean
  globalStripTrackingParams: boolean
  globalBlockScripts: boolean
  globalForgetOnClose: boolean
}

/**
 * Number of per-site overrides that differ from the global defaults
 * (Settings > Privacy). Mirrors the rows that show the "site override" badge,
 * so it is zero while Shields are down for the site (the master switch, not an
 * individual override, explains the off state).
 */
export function shieldOverrideCount(s: ShieldOverrideComparison): number {
  if (!s.enabled) return 0
  let count = 0
  if (s.httpsUpgrade !== s.globalHttpsUpgrade) count += 1
  if (s.blockFingerprinting !== s.globalBlockFingerprinting) count += 1
  if (s.stripTrackingParams !== s.globalStripTrackingParams) count += 1
  if (s.blockScripts !== s.globalBlockScripts) count += 1
  if (s.forgetOnClose !== s.globalForgetOnClose) count += 1
  return count
}

/** Plain-language summary for the override bar in the Shields popup. */
export function shieldOverrideSummary(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return ''
  return count === 1
    ? '1 setting is overridden for this site.'
    : `${Math.floor(count)} settings are overridden for this site.`
}
