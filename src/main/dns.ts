import { app, session } from 'electron'
import {
  normalizeDnsMode,
  normalizeDnsProvider,
  resolveDohServer,
  type DnsMode,
  type DnsProviderId
} from '../shared/dns'
import type { BrowserSettings } from '../shared/types'

// ---------------------------------------------------------------------------
// DNS configuration (System DNS vs Secure DoH)
// ---------------------------------------------------------------------------
// `app.configureHostResolver` is the only switch Chromium exposes for
// DNS-over-HTTPS. It can be called once the app is ready; changes apply to
// new host lookups right away. We flush resolver caches + close idle
// connections on every Space session so open pages reconnect immediately.
//
// Tracked separately from settings so the Privacy panel can show what is
// actually active (and warn if a settings change failed to apply).

export interface AppliedDns {
  mode: DnsMode
  /** DoH endpoint in use when mode is 'secure', otherwise null. */
  server: string | null
  /** Settings mode requested by the user (may differ from applied before the first apply). */
  requestedMode: DnsMode
  provider: DnsProviderId
  /** True when the requested secure mode has no valid endpoint and fell back to System DNS. */
  fallback: boolean
  appliedAt: number
}

let applied: AppliedDns | null = null

export function getAppliedDns(): AppliedDns | null {
  return applied
}

/**
 * Applies the saved DNS mode to Chromium's host resolver. Must be called
 * after `app.whenReady()`. Returns the effective configuration.
 */
export function applyDnsSettings(settings: BrowserSettings): AppliedDns {
  const requestedMode = normalizeDnsMode(settings.dnsMode)
  const provider = normalizeDnsProvider(settings.dnsProvider)
  const server = resolveDohServer(settings)

  if (requestedMode === 'secure' && server) {
    app.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: [server] })
    applied = {
      mode: 'secure',
      server,
      requestedMode,
      provider,
      fallback: false,
      appliedAt: Date.now()
    }
    return applied
  }

  // System DNS: DoH fully off. Also the safe fallback when "Secure DoH" is
  // selected but the custom endpoint is missing/invalid.
  app.configureHostResolver({ secureDnsMode: 'off' })
  applied = {
    mode: 'system',
    server: null,
    requestedMode,
    provider,
    fallback: requestedMode === 'secure' && !server,
    appliedAt: Date.now()
  }
  return applied
}

/**
 * Flushes resolver caches and closes idle sockets in every Space session (plus
 * the shell's default session) so a DNS mode change takes effect on the next
 * connection from already-open pages.
 */
export async function flushDnsAfterChange(partitions: string[]): Promise<void> {
  const sessions = new Set<Electron.Session>([session.defaultSession])
  for (const partition of partitions) {
    if (!partition) continue
    sessions.add(session.fromPartition(partition))
  }
  await Promise.all(
    [...sessions].map(async (ses) => {
      try {
        await ses.clearHostResolverCache()
      } catch {
        // best effort
      }
      try {
        await ses.closeAllConnections()
      } catch {
        // best effort
      }
    })
  )
}
