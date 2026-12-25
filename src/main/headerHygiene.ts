// ---------------------------------------------------------------------------
// PRIV-02: Privacy Hardening request-header hygiene (pure, no Electron deps)
// ---------------------------------------------------------------------------
// Applied by the host onBeforeSendHeaders hook while uBlock Origin is off, and
// mirrored by the header-hygiene listener Lenore adds to uBO's own background
// page while uBlock Origin is on (Electron allows only one webRequest owner).
// Keep both paths in lockstep:
//   - remove `X-Client-Data` (Chrome's experiment/telemetry header) in ANY case
//   - force `Sec-GPC: 1` and `DNT: 1` (replacing any existing casing/values)

export type HeaderMap = Record<string, string | string[]>

const HYGIENE_OWNED = new Set(['x-client-data', 'sec-gpc', 'dnt'])

/**
 * Returns a new header map with X-Client-Data stripped (case-insensitive) and
 * Sec-GPC/DNT forced to "1". Never mutates the input. Mirrors the uBO-side
 * listener exactly: first Sec-GPC/DNT occurrence is replaced in place (any
 * casing, duplicates dropped); missing ones are appended Sec-GPC then DNT.
 */
export function applyPrivacyHardeningHeaders(input: HeaderMap): HeaderMap {
  const out: HeaderMap = {}
  let hasGpc = false
  let hasDnt = false
  for (const [name, value] of Object.entries(input)) {
    const lower = name.toLowerCase()
    if (lower === 'x-client-data') continue
    if (lower === 'sec-gpc') {
      if (!hasGpc) {
        out['Sec-GPC'] = '1'
        hasGpc = true
      }
      continue
    }
    if (lower === 'dnt') {
      if (!hasDnt) {
        out['DNT'] = '1'
        hasDnt = true
      }
      continue
    }
    out[name] = value
  }
  if (!hasGpc) out['Sec-GPC'] = '1'
  if (!hasDnt) out['DNT'] = '1'
  return out
}

/** True for the header names Privacy Hardening owns (exposed for tests/docs). */
export function isPrivacyHardeningHeader(name: string): boolean {
  return HYGIENE_OWNED.has(name.toLowerCase())
}
