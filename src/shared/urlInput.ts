// Address-bar input handling, shared by the main process (`normalizeUrl`) and
// the shell command palette (URL vs. Search badge).
//
// Free text that merely contains a dot is not a URL: `speedmeter3.1`,
// `batman2.1`, `node20.11` and `v2.1` are version/decimal strings, not hosts.
// A bare input only gets `https://` (or `http://` for localhost) when it
// actually looks like a host:
//   - an explicit scheme is already present (http://, https://, lenore://,
//     chrome-extension://, about:)
//   - `localhost` with an optional :port and /path
//   - a valid dotted-quad IPv4 address (octets 0-255) or a bracketed IPv6
//     literal, each with an optional :port and /path
//   - a dotted hostname whose final label (ignoring a trailing dot) is an
//     alphabetic TLD of 2+ characters or a punycode `xn--` TLD.
// Everything else goes to the default search engine.

export type AddressInputKind = 'url' | 'search'

const EXPLICIT_SCHEME_RE = /^(?:https?:\/\/|lenore:\/\/|chrome-extension:\/\/|about:)/i
const LOCALHOST_RE = /^localhost$/i
const IPV4_OCTET_RE = /^\d{1,3}$/
const BRACKETED_IPV6_RE = /^\[[0-9a-f:.]+\]$/i
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i
const ALPHA_TLD_RE = /^[a-z]{2,}$/i
const PUNYCODE_TLD_RE = /^xn--[a-z0-9-]+$/i
const PORT_RE = /^\d{1,5}$/

function isValidPort(port: string): boolean {
  if (!PORT_RE.test(port)) return false
  const n = Number(port)
  return n >= 1 && n <= 65535
}

function isIPv4(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => IPV4_OCTET_RE.test(part) && Number(part) <= 255)
}

/**
 * Splits a bare input into `host[:port]` + the trailing `/path?query#hash`
 * remainder. Returns null for anything that cannot be a bare host (whitespace
 * or userinfo in the authority, bad port, etc.).
 */
function parseBareAuthority(input: string): { host: string; port: string; rest: string } | null {
  const end = input.search(/[/?#]/)
  const authority = end === -1 ? input : input.slice(0, end)
  const rest = end === -1 ? '' : input.slice(end)
  if (!authority || /\s/.test(authority) || authority.includes('@')) return null

  // Bracketed IPv6 literal: [::1] or [2001:db8::1]:8080
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']')
    if (close === -1) return null
    const host = authority.slice(0, close + 1)
    const portPart = authority.slice(close + 1)
    if (!BRACKETED_IPV6_RE.test(host) || !host.includes(':')) return null
    if (portPart) {
      if (!portPart.startsWith(':') || !isValidPort(portPart.slice(1))) return null
      return { host, port: portPart.slice(1), rest }
    }
    return { host, port: '', rest }
  }

  const colon = authority.lastIndexOf(':')
  if (colon !== -1) {
    const host = authority.slice(0, colon)
    const port = authority.slice(colon + 1)
    // A second colon means an unbracketed IPv6 literal or garbage: not a bare host.
    if (!host || host.includes(':') || !isValidPort(port)) return null
    return { host, port, rest }
  }
  return { host: authority, port: '', rest }
}

/** Returns the URL to load for a bare host, or null when it is not a host. */
function bareInputToUrl(input: string): string | null {
  const parsed = parseBareAuthority(input)
  if (!parsed) return null
  const { host, port, rest } = parsed
  const authority = port ? `${host}:${port}` : host

  if (LOCALHOST_RE.test(host)) return `http://${authority}${rest}`
  if (isIPv4(host) || host.startsWith('[')) return `https://${authority}${rest}`

  // Use plain characters only; strip one trailing dot (FQDN form) for the TLD check.
  const fqdn = host.endsWith('.') ? host.slice(0, -1) : host
  const labels = fqdn.split('.')
  if (labels.length < 2) return null
  if (!labels.every((label) => label.length <= 63 && HOST_LABEL_RE.test(label))) return null
  const tld = labels[labels.length - 1]
  if (!ALPHA_TLD_RE.test(tld) && !PUNYCODE_TLD_RE.test(tld)) return null
  return `https://${authority}${rest}`
}

/** True when the input (trimmed) would be loaded as a URL rather than searched. */
export function classifyAddressInput(input: string): AddressInputKind {
  const trimmed = String(input ?? '').trim()
  if (!trimmed) return 'search'
  if (EXPLICIT_SCHEME_RE.test(trimmed)) return 'url'
  return bareInputToUrl(trimmed) ? 'url' : 'search'
}

/**
 * Turns raw address-bar / omnibox text into a URL to load: explicit-scheme
 * input is kept as-is, plausible bare hosts get a scheme, and everything else
 * is routed to the default search engine template.
 */
export function normalizeUrlInput(input: string, searchEngineUrl?: string): string {
  const trimmed = String(input ?? '').trim()
  if (!trimmed) return 'https://duckduckgo.com/'
  if (EXPLICIT_SCHEME_RE.test(trimmed)) return trimmed
  const bareUrl = bareInputToUrl(trimmed)
  if (bareUrl) return bareUrl
  const template = searchEngineUrl || 'https://duckduckgo.com/?q=%s'
  return template.replace('%s', encodeURIComponent(trimmed))
}
