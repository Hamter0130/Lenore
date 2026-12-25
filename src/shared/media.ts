/**
 * Pure media helpers shared by the passive media sniffer (main process) and
 * the Downloads popover (renderer).
 *
 * Policy: Lenore never bypasses DRM and never scrapes a site's player inside
 * `will-download`. YouTube plays video through protected, segmented streams
 * (separate audio/video range responses bound to the player session), so those
 * responses are NOT "detected media": the popover explains this on YouTube
 * video pages and offers Copy URL plus an optional yt-dlp hand-off instead.
 */

export type YouTubePageKind = 'watch' | 'shorts' | 'short-link'

/** Hosts that belong to YouTube's pages and its playback CDN. */
export function isYouTubeHost(url: string | null | undefined): boolean {
  if (!url) return false
  try {
    const host = new URL(url).hostname.toLowerCase()
    return (
      host === 'youtu.be' ||
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com') ||
      host === 'googlevideo.com' ||
      host.endsWith('.googlevideo.com')
    )
  } catch {
    return false
  }
}

/**
 * Recognises YouTube video pages where the player (not the passive sniffer)
 * delivers the video: `youtube.com/watch`, `youtube.com/shorts/<id>` and
 * `youtu.be/<id>`, including the www / m / music subdomains. Returns null for
 * every other URL (home page, channels, search, other sites).
 */
export function youtubeVideoPage(url: string | null | undefined): YouTubePageKind | null {
  if (!url) return null
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '')
    const path = u.pathname.toLowerCase()
    if (host === 'youtu.be') {
      return path.split('/').filter(Boolean).length > 0 ? 'short-link' : null
    }
    if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
      if (path === '/watch' || path.startsWith('/watch/')) return 'watch'
      if (path === '/shorts' || path.startsWith('/shorts/')) return 'shorts'
    }
    return null
  } catch {
    return null
  }
}
