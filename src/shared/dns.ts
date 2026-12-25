// ---------------------------------------------------------------------------
// DNS mode: System DNS (OS resolver) vs Secure DoH (DNS-over-HTTPS)
// ---------------------------------------------------------------------------
// Shared by the main process (app.configureHostResolver), the store and the
// Privacy panel. Secure DoH uses Chromium's `secureDnsMode: 'secure'`, which
// only performs DoH lookups and never falls back to plaintext DNS.

export type DnsMode = 'system' | 'secure'

export type DnsProviderId = 'cloudflare' | 'quad9' | 'adguard' | 'custom'

export interface DnsProviderInfo {
  id: Exclude<DnsProviderId, 'custom'>
  name: string
  server: string
  note: string
}

export const DOH_PROVIDERS: DnsProviderInfo[] = [
  {
    id: 'cloudflare',
    name: 'Cloudflare (1.1.1.1)',
    server: 'https://cloudflare-dns.com/dns-query',
    note: 'Fast, logs retained for 24 hours for abuse diagnostics only.'
  },
  {
    id: 'quad9',
    name: 'Quad9 (9.9.9.9)',
    server: 'https://dns.quad9.net/dns-query',
    note: 'Blocks known malicious domains; no personal data logged.'
  },
  {
    id: 'adguard',
    name: 'AdGuard DNS',
    server: 'https://dns.adguard-dns.com/dns-query',
    note: 'Blocks ads and trackers at the DNS level; query logs are not stored.'
  }
]

export function normalizeDnsMode(value: unknown): DnsMode {
  return value === 'secure' ? 'secure' : 'system'
}

export function normalizeDnsProvider(value: unknown): DnsProviderId {
  return value === 'quad9' || value === 'adguard' || value === 'custom' ? value : 'cloudflare'
}

/** Returns a valid https:// DoH template, or '' when the input is not usable. */
export function normalizeDohServer(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 300) return ''
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:') return ''
    if (!url.hostname || !url.hostname.includes('.')) return ''
    return url.toString()
  } catch {
    return ''
  }
}

/**
 * Resolves the active DoH endpoint for a settings object, or null when the
 * mode is System DNS (or a custom provider has no valid https:// server yet).
 */
export function resolveDohServer(settings: {
  dnsMode?: DnsMode
  dnsProvider?: DnsProviderId
  dnsCustomServer?: string
}): string | null {
  if (normalizeDnsMode(settings.dnsMode) !== 'secure') return null
  const provider = normalizeDnsProvider(settings.dnsProvider)
  if (provider === 'custom') {
    const custom = normalizeDohServer(settings.dnsCustomServer)
    return custom || null
  }
  return DOH_PROVIDERS.find((p) => p.id === provider)?.server || null
}

export function dohProviderLabel(provider: DnsProviderId): string {
  if (provider === 'custom') return 'Custom server'
  return DOH_PROVIDERS.find((p) => p.id === provider)?.name || provider
}
