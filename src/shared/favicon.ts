/**
 * Favicon fallback helpers shared by the main process and the shell renderer.
 *
 * Fresh profiles have favorite/pinned tabs that were never loaded, so no
 * page-favicon-updated event has fired yet and no favicon is stored. These
 * deterministic provider URLs give those tiles a real icon immediately.
 *
 * Provider requests are fetched by the main process through the dedicated
 * in-memory FAVICON_FALLBACK_PARTITION session (see src/main/assets.ts), which
 * never has uBlock Origin or the native Shields blocker attached. That keeps
 * request filtering from cancelling the fallback icon requests.
 */

export const FAVICON_FALLBACK_PARTITION = 'lenore-favicon'

/** Hostname used for provider requests: lower-case, without a leading www. */
export function faviconProviderHostname(url: string | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '')
    return host && host.includes('.') ? host : null
  } catch {
    return null
  }
}

/**
 * Public, cookie-less favicon endpoints tried when a tab has no stored icon.
 * DuckDuckGo's service comes first because it returns the site's own icon
 * with a transparent background (Google's S2 service often pads icons onto an
 * opaque white square, which shows as a white box on the tiles). Google S2 is
 * kept as the secondary fallback for hostnames DuckDuckGo has no icon for.
 */
export function fallbackFaviconUrls(url: string | undefined): string[] {
  const host = faviconProviderHostname(url)
  if (!host) return []
  const encoded = encodeURIComponent(host)
  return [
    `https://icons.duckduckgo.com/ip3/${encoded}.ico`,
    `https://www.google.com/s2/favicons?domain=${encoded}&sz=64`
  ]
}

/** True when `url` is one of the fallback favicon provider endpoints. */
export function isFaviconProviderUrl(url: string | undefined): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '')
    if (host === 'icons.duckduckgo.com') {
      return parsed.pathname.startsWith('/ip3/') && parsed.pathname.endsWith('.ico')
    }
    if (host === 'google.com') {
      return parsed.pathname === '/s2/favicons'
    }
    return false
  } catch {
    return false
  }
}

/**
 * Wraps a provider URL as a lenore-asset:// URL fetched without Shields
 * filtering. Used by the renderer when it has no stored favicon to show yet.
 */
export function fallbackFaviconAssetUrl(remoteUrl: string): string {
  return `lenore-asset://favicon/?p=${encodeURIComponent(FAVICON_FALLBACK_PARTITION)}&u=${encodeURIComponent(remoteUrl)}`
}
