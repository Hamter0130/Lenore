/**
 * Widevine opt-in: known protected-playback sites + per-site prompt decision
 * (pure; no Electron imports).
 *
 * Lenore ships DRM playback OFF by default. Instead of asking on first
 * launch, the shell offers to enable it only when the ACTIVE tab is on a
 * known site whose web player actually serves Widevine-protected playback
 * (DRM_SITES below). The check runs in the MAIN process against the tab's
 * real (committed) URL hostname — nothing is injected into pages, and there
 * is no EME/site sniffing. Matching is exact-hostname only: lookalikes such
 * as "open.spotify.com.evil.example" or "sub.open.spotify.com" never match.
 *
 * "Yes" turns on the existing drmPlayback setting (the Widevine module then
 * downloads via the Chromium component updater on the next launch, after the
 * offered restart). "Not now" records that HOSTNAME in the persisted
 * dismissal list so that site never prompts again; other listed sites still
 * can, and the Privacy panel switch always works.
 *
 * Nothing bundles Widevine files — the CDM is only ever fetched by Chromium's
 * component updater into the user profile (src/main/drm.ts).
 */

/**
 * The one clear list of known DRM sites: exact hostnames (lowercase, no
 * scheme/port/path) whose web player serves Widevine-protected playback.
 * Deliberately conservative:
 *  - Apple TV+ is excluded (FairPlay, not Widevine);
 *  - amazon.com is excluded (shopping; the player lives on Prime Video hosts);
 *  - YouTube is excluded (most playback is not DRM-gated).
 * Apex hosts are included only where they serve/redirect to the player.
 * Regional Prime Video hosts (primevideo.com is global; some regions use
 * amazon.<tld> video paths) are intentionally not wildcarded.
 */
export const DRM_SITES: ReadonlyArray<{ host: string; name: string }> = [
  { host: 'open.spotify.com', name: 'Spotify' },
  { host: 'netflix.com', name: 'Netflix' },
  { host: 'www.netflix.com', name: 'Netflix' },
  { host: 'primevideo.com', name: 'Prime Video' },
  { host: 'www.primevideo.com', name: 'Prime Video' },
  { host: 'disneyplus.com', name: 'Disney+' },
  { host: 'www.disneyplus.com', name: 'Disney+' },
  { host: 'max.com', name: 'Max' },
  { host: 'www.max.com', name: 'Max' },
  { host: 'paramountplus.com', name: 'Paramount+' },
  { host: 'www.paramountplus.com', name: 'Paramount+' },
  { host: 'peacocktv.com', name: 'Peacock' },
  { host: 'www.peacocktv.com', name: 'Peacock' }
]

const DRM_SITE_BY_HOST = new Map(DRM_SITES.map((s) => [s.host, s.name]))

/** Lowercase + trim a hostname-ish string; preserves exactness otherwise. */
export function normalizeHostname(raw: string | null | undefined): string {
  if (!raw) return ''
  return String(raw).trim().toLowerCase().replace(/\.$/, '')
}

/** Display name for an exact listed host, or null when not listed. */
export function drmSiteNameForHost(hostname: string | null | undefined): string | null {
  return DRM_SITE_BY_HOST.get(normalizeHostname(hostname)) ?? null
}

/** Extract the hostname from a URL string ('' when unparseable). */
export function hostnameOfUrl(url: string | null | undefined): string {
  if (!url) return ''
  try {
    return normalizeHostname(new URL(url).hostname)
  } catch {
    return ''
  }
}

/**
 * Main-process decision for a tab navigation: given the tab's real URL and
 * the persisted settings, return the site to prompt for, or null. All of
 * these must hold — DRM off, host exactly listed, host not dismissed.
 * Pure so it is unit-testable without Electron.
 */
export function drmPromptForUrl(
  url: string | null | undefined,
  settings: { drmPlayback?: boolean; drmOptInDismissedHosts?: unknown },
  extraHosts?: ReadonlyArray<{ host: string; name: string }>
): { host: string; name: string } | null {
  if (settings?.drmPlayback === true) return null
  const host = hostnameOfUrl(url)
  if (!host) return null
  const listed = extraHosts?.find((s) => normalizeHostname(s.host) === host)
  const name = listed?.name ?? drmSiteNameForHost(host)
  if (!name) return null
  if (normalizeDismissedHosts(settings?.drmOptInDismissedHosts).includes(host)) return null
  return { host, name }
}

/** Clean a persisted dismissal list: exact hostnames, deduped, capped. */
export function normalizeDismissedHosts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const host = normalizeHostname(entry)
    // Keep only plausible hostnames (no scheme/path separators). Real listed
    // hosts are dotted; 'localhost' stays valid for test-extra hosts.
    if (!host || /[^a-z0-9.-]/.test(host) || (!host.includes('.') && host !== 'localhost')) continue
    if (seen.has(host)) continue
    seen.add(host)
    out.push(host)
    if (out.length >= 64) break
  }
  return out
}

/** Settings patch for "Yes": enable DRM playback (download at next launch). */
export function drmOptInYesPatch(): { drmPlayback: boolean } {
  return { drmPlayback: true }
}

/** Settings patch for "Not now": record this host as dismissed forever. */
export function drmOptInDismissedPatch(
  settings: { drmOptInDismissedHosts?: unknown },
  host: string
): { drmOptInDismissedHosts: string[] } {
  const next = normalizeDismissedHosts(settings?.drmOptInDismissedHosts)
  const normalized = normalizeHostname(host)
  if (normalized && !next.includes(normalized)) next.push(normalized)
  return { drmOptInDismissedHosts: next.slice(-64) }
}

/** Legacy first-launch-only shape, kept for existing persisted profiles. */
export interface DrmOptInSettings {
  drmPlayback?: boolean
  /** @deprecated first-launch flag (pre site-triggered prompt); ignored now. */
  drmOptInPromptSeen?: boolean
  drmOptInDismissedHosts?: unknown
}

/**
 * @deprecated The prompt is no longer first-launch: it is driven by
 * drmPromptForUrl() against the active tab's real URL. Kept only so old
 * profiles carrying drmOptInPromptSeen keep loading; always false.
 */
export function shouldPromptDrmOptIn(_settings: DrmOptInSettings): boolean {
  return false
}
