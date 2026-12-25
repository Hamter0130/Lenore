// ---------------------------------------------------------------------------
// Tracking-parameter stripping
// ---------------------------------------------------------------------------
// Conservative, documented list of click-id / campaign parameters. Anything
// that could be functional (state, code, redirect_uri, v, list, t, id, q, ...)
// is deliberately left untouched. Names are matched case-insensitively on the
// query string only; fragments are never modified.

const TRACKING_PARAM_EXACT = new Set([
  'fbclid',
  'gclid',
  'gbraid',
  'wbraid',
  'dclid',
  'msclkid',
  'twclid',
  'yclid',
  'ttclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'srsltid',
  'vero_id',
  'rb_clickid',
  'wickedid',
  '_openstat'
])

const TRACKING_PARAM_PREFIXES = ['utm_', 'pk_']

/** True when a query parameter name is a known tracking / campaign parameter. */
export function isTrackingParamName(name: string): boolean {
  const key = name.trim().toLowerCase()
  if (!key) return false
  if (TRACKING_PARAM_EXACT.has(key)) return true
  return TRACKING_PARAM_PREFIXES.some((prefix) => key.startsWith(prefix))
}

export interface StripTrackingResult {
  /** The URL with tracking parameters removed (identical when nothing matched). */
  url: string
  /** Names that were removed (one entry per occurrence, lowercased). */
  stripped: string[]
}

/**
 * Removes known tracking parameters from an http(s) URL's query string.
 * Works textually so the surviving parameters keep their exact encoding and
 * order, and the path/host are never re-normalized.
 */
export function stripTrackingParams(rawUrl: string, enabled = true): StripTrackingResult {
  if (!enabled || typeof rawUrl !== 'string') return { url: rawUrl, stripped: [] }
  if (!/^https?:\/\//i.test(rawUrl)) return { url: rawUrl, stripped: [] }
  const hashAt = rawUrl.indexOf('#')
  const hash = hashAt >= 0 ? rawUrl.slice(hashAt) : ''
  const beforeHash = hashAt >= 0 ? rawUrl.slice(0, hashAt) : rawUrl
  const queryAt = beforeHash.indexOf('?')
  if (queryAt < 0) return { url: rawUrl, stripped: [] }
  const base = beforeHash.slice(0, queryAt)
  const query = beforeHash.slice(queryAt + 1)
  if (!query) return { url: rawUrl, stripped: [] }

  const kept: string[] = []
  const stripped: string[] = []
  for (const part of query.split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const rawKey = eq >= 0 ? part.slice(0, eq) : part
    let key = rawKey
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '))
    } catch {
      // Malformed escape: fall back to the raw key.
    }
    if (isTrackingParamName(key)) {
      stripped.push(key.trim().toLowerCase())
    } else {
      kept.push(part)
    }
  }
  if (stripped.length === 0) return { url: rawUrl, stripped: [] }
  const nextQuery = kept.length ? `?${kept.join('&')}` : ''
  return { url: `${base}${nextQuery}${hash}`, stripped }
}
