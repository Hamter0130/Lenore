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
 * Site-owned favicon variants that depend on the shell's light/dark
 * appearance. GitHub serves a white mark for dark surfaces; DuckDuckGo's
 * provider only has the black mark, which disappears on dark tiles.
 */
export function themeFaviconUrls(url: string | undefined, dark = false): string[] {
  if (!dark) return []
  const host = faviconProviderHostname(url)
  if (host === 'github.com') {
    return ['https://github.githubassets.com/favicons/favicon-dark.png']
  }
  return []
}

/**
 * Public, cookie-less favicon endpoints tried when a tab has no stored icon.
 * The theme-specific variant comes first, then DuckDuckGo (transparent site
 * icon), then Google S2 (secondary; it often pads icons onto an opaque white
 * square). `dark` reflects the surface the tile is drawn on.
 */
export function fallbackFaviconUrls(url: string | undefined, dark = false): string[] {
  const host = faviconProviderHostname(url)
  if (!host) return []
  const encoded = encodeURIComponent(host)
  return [
    ...themeFaviconUrls(url, dark),
    `https://icons.duckduckgo.com/ip3/${encoded}.ico`,
    `https://www.google.com/s2/favicons?domain=${encoded}&sz=64`
  ]
}

/** True when `url` is one of the favicon fallback / theme-variant endpoints. */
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
    if (host === 'github.githubassets.com') {
      return (
        parsed.pathname === '/favicons/favicon-dark.png' ||
        parsed.pathname === '/favicons/favicon-dark.svg'
      )
    }
    return false
  } catch {
    return false
  }
}

/**
 * Returns the raw provider URL behind a stored fallback favicon, or null when
 * the stored value is a real site icon. Stored fallbacks can be raw URLs or
 * wrapped in lenore-asset:// by main, so both forms are recognized. Renderer
 * fallbacks are re-resolved from the current theme instead of trusting the
 * stored provider URL, so switching light/dark picks the matching variant.
 */
export function storedFallbackProviderUrl(value: string | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (isFaviconProviderUrl(trimmed)) return trimmed
  if (!trimmed.startsWith('lenore-asset://')) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.hostname !== 'favicon') return null
    const remote = parsed.searchParams.get('u') || ''
    return isFaviconProviderUrl(remote) ? remote : null
  } catch {
    return null
  }
}

/**
 * Wraps a provider URL as a lenore-asset:// URL fetched without Shields
 * filtering. Used by the renderer when it has no stored favicon to show yet.
 */
export function fallbackFaviconAssetUrl(remoteUrl: string): string {
  return `lenore-asset://favicon/?p=${encodeURIComponent(FAVICON_FALLBACK_PARTITION)}&u=${encodeURIComponent(remoteUrl)}`
}
