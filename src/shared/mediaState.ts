// Sidebar media normalization + audible-tab fallback. Pure helpers shared by
// the main-process browser engine and unit tests (no Electron imports).
import type { MediaState } from './types'

/** How long a "no media" report may sit before an existing entry is cleared. */
export const MEDIA_EMPTY_GRACE_MS = 1800

export type MediaCoreState = Omit<MediaState, 'tabId' | 'isActiveTab'>

export interface MediaReportFallbacks {
  pageUrl?: string
  documentTitle?: string
  now?: number
}

export type NormalizedMediaReport =
  | { hasMedia: false; pageUrl: string; documentTitle: string }
  | { hasMedia: true; pageUrl: string; documentTitle: string; state: MediaCoreState }

export interface FallbackMediaInput {
  pageUrl: string
  tabTitle?: string
  isPlaying?: boolean
  now?: number
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Lower-case hostname without a leading www. label; empty for invalid URLs. */
export function mediaHost(pageUrl: string | undefined | null): string {
  const raw = String(pageUrl ?? '').trim()
  if (!raw) return ''
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

interface MusicService {
  label: string
  /** Hosts matched by equality or as a subdomain suffix. */
  hosts: readonly string[]
  /** Optional hostname prefix family (music.amazon.*). */
  prefix?: string
}

const MUSIC_SERVICES: readonly MusicService[] = [
  { label: 'Spotify', hosts: ['spotify.com'] },
  { label: 'YouTube Music', hosts: ['music.youtube.com'] },
  { label: 'SoundCloud', hosts: ['soundcloud.com'] },
  { label: 'Apple Music', hosts: ['music.apple.com'] },
  { label: 'Deezer', hosts: ['deezer.com'] },
  { label: 'TIDAL', hosts: ['tidal.com'] },
  { label: 'Pandora', hosts: ['pandora.com'] },
  { label: 'Amazon Music', hosts: ['music.amazon.com'], prefix: 'music.amazon.' }
]

function musicServiceForHost(host: string): MusicService | null {
  if (!host) return null
  for (const service of MUSIC_SERVICES) {
    if (service.prefix && host.startsWith(service.prefix)) return service
    for (const h of service.hosts) {
      if (host === h || host.endsWith(`.${h}`)) return service
    }
  }
  return null
}

/** Human site name for a page: "Spotify" for open.spotify.com, else the host. */
export function mediaSiteLabel(pageUrl: string | undefined | null): string {
  const host = mediaHost(pageUrl)
  if (!host) return ''
  return musicServiceForHost(host)?.label || host
}

/** True for known music services whose fallback UI can offer next/previous. */
export function isMediaSkipService(pageUrl: string | undefined | null): boolean {
  return Boolean(musicServiceForHost(mediaHost(pageUrl)))
}

/**
 * Validates artwork URLs before they reach the sidebar: only http(s) and inline
 * data:image URLs are accepted. Remote artwork is proxied by the caller.
 */
export function normalizeArtworkUrl(value: unknown): string {
  const raw = text(value, 900_000)
  if (!raw) return ''
  if (/^data:image\//i.test(raw)) return raw
  if (!/^https?:\/\//i.test(raw)) return ''
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.toString()
  } catch {
    return ''
  }
}

/** Minimum album-art edge length that stays crisp in the sidebar card. */
export const MEDIA_ARTWORK_TARGET_PX = 256

/**
 * Chooses the best-sized artwork from a MediaSession metadata artwork list
 * (or a plain URL string). Every candidate is sanitized with
 * normalizeArtworkUrl first, so blob:, file: and javascript: entries are
 * skipped. Prefers the smallest image at least MEDIA_ARTWORK_TARGET_PX wide
 * (Spotify ships 64/300/640), else the largest known size, else the first
 * valid entry.
 */
export function pickArtworkUrl(artwork: unknown): string {
  if (typeof artwork === 'string') return normalizeArtworkUrl(artwork)
  if (!Array.isArray(artwork)) return ''
  const candidates: Array<{ src: string; px: number }> = []
  for (const entry of artwork.slice(0, 32)) {
    if (!entry || typeof entry !== 'object') continue
    const rawSrc = (entry as { src?: unknown }).src
    const src = normalizeArtworkUrl(typeof rawSrc === 'string' ? rawSrc : '')
    if (!src) continue
    const rawSizes = (entry as { sizes?: unknown }).sizes
    const sizes = typeof rawSizes === 'string' ? rawSizes : ''
    const match = sizes.match(/(\d+)\s*x\s*(\d+)/i)
    let px = 0
    if (match) {
      const width = parseInt(match[1], 10)
      const height = parseInt(match[2], 10)
      px = Math.max(Number.isFinite(width) ? width : 0, Number.isFinite(height) ? height : 0)
    }
    candidates.push({ src, px })
  }
  if (!candidates.length) return ''
  const enough = candidates
    .filter((c) => c.px >= MEDIA_ARTWORK_TARGET_PX)
    .sort((a, b) => a.px - b.px)
  if (enough.length) return enough[0].src
  const sized = candidates.filter((c) => c.px > 0).sort((a, b) => b.px - a.px)
  return (sized[0] || candidates[0]).src
}

const GENERIC_SERVICE_SEGMENTS = new Set([
  '',
  'web player',
  'webplayer',
  'music for everyone',
  'listen to music',
  'online music',
  'home',
  'homepage',
  'stream music',
  'music',
  'spotify',
  'youtube music',
  'soundcloud',
  'apple music',
  'deezer',
  'tidal',
  'pandora',
  'amazon music'
])

function stripGenericServiceSegments(raw: string, service: MusicService): string {
  const segments = raw
    .split(/\s+(?:-|\u2013|\u2014|\||\u00b7|\u2022)\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
  const names = new Set([service.label.toLowerCase(), ...service.hosts, service.hosts[0].replace(/\.(com|co\.uk)$/i, '')])
  const kept = segments.filter((segment) => {
    const lower = segment.toLowerCase()
    if (names.has(lower)) return false
    if (GENERIC_SERVICE_SEGMENTS.has(lower)) return false
    if (/^web ?player\b/i.test(lower)) return false
    if (/music for everyone/i.test(lower)) return false
    return true
  })
  return kept[0] || ''
}

/**
 * Derives a title/artist pair from a page/document title. Known music services
 * lose redundant brand suffixes ("Track - Spotify" -> "Track"); generic
 * players ("Spotify – Web Player") fall back to the service name.
 */
export function parseMediaDocumentTitle(
  rawTitle: string | undefined | null,
  pageUrl: string | undefined | null
): { title: string; artist: string } {
  const raw = text(rawTitle, 240)
  const host = mediaHost(pageUrl)
  const service = musicServiceForHost(host)
  const siteLabel = service?.label || host || 'Playing media'

  if (service) {
    const cleaned = stripGenericServiceSegments(raw, service)
    if (cleaned) {
      const artist = cleaned.toLowerCase() === siteLabel.toLowerCase() ? host || siteLabel : siteLabel
      return { title: cleaned, artist }
    }
    return { title: siteLabel, artist: 'Web Player' }
  }

  if (raw) {
    return { title: raw, artist: host || 'Playing media' }
  }
  return { title: host || 'Playing media', artist: host || 'Playing media' }
}

/**
 * Normalizes an untrusted page-hook payload. Reports without media carry only
 * the page identity so the main process can keep a short grace window.
 */
export function normalizeMediaReport(
  raw: unknown,
  fallbacks: MediaReportFallbacks = {}
): NormalizedMediaReport | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const pageUrl = text(data.pageUrl, 2048) || text(fallbacks.pageUrl, 2048)
  const documentTitle = text(data.documentTitle, 240) || text(fallbacks.documentTitle, 240)
  if (!data.hasMedia) {
    return { hasMedia: false, pageUrl, documentTitle }
  }

  const now = finiteNumber(fallbacks.now, Date.now()) || Date.now()
  const parsedFallback = parseMediaDocumentTitle(documentTitle, pageUrl)
  const rawTitle = text(data.title, 240)
  let title = rawTitle || parsedFallback.title
  if (!title) {
    title = mediaSiteLabel(pageUrl) || mediaHost(pageUrl) || 'Playing media'
  }
  let artist = text(data.artist, 160) || parsedFallback.artist
  if (!artist) artist = mediaSiteLabel(pageUrl) || mediaHost(pageUrl) || 'Playing media'

  const duration = Math.max(0, finiteNumber(data.duration))
  const rawPosition = Math.max(0, finiteNumber(data.position))
  const position = duration > 0 ? Math.min(duration, rawPosition) : rawPosition
  const rate = Math.min(4, Math.max(0.25, finiteNumber(data.rate, 1) || 1))

  // Prefer the best-sized entry from a MediaSession artwork list when the
  // page sends one; fall back to the single artworkUrl (which also carries
  // blob -> data: URLs resolved inside the page).
  const artworkUrl = pickArtworkUrl(data.artwork) || normalizeArtworkUrl(data.artworkUrl)

  const state: MediaCoreState = {
    title,
    artist,
    album: text(data.album, 160),
    artworkUrl,
    duration,
    position,
    paused: Boolean(data.paused),
    rate,
    canNext: Boolean(data.canNext),
    canPrev: Boolean(data.canPrev),
    reportedAt: now
  }
  return { hasMedia: true, pageUrl, documentTitle, state }
}

/**
 * Builds a generic now-playing entry for an audible tab whose page hook has not
 * (or cannot) report a DOM media element. Known music services get skip
 * controls because their MediaSession handlers usually still respond.
 */
export function buildFallbackMediaState(input: FallbackMediaInput): MediaCoreState | null {
  const host = mediaHost(input.pageUrl)
  if (!host) return null
  const site = mediaSiteLabel(input.pageUrl) || host
  const parsed = parseMediaDocumentTitle(input.tabTitle, input.pageUrl)
  const title = parsed.title || site
  let artist = parsed.artist || site
  // Avoid two identical lines ("Spotify" / "Spotify") in the compact media bar.
  if (artist.toLowerCase() === title.toLowerCase() && site.toLowerCase() !== title.toLowerCase()) {
    artist = site
  } else if (artist.toLowerCase() === title.toLowerCase()) {
    artist = host !== title.toLowerCase() ? host : 'Web Player'
  }
  const now = finiteNumber(input.now, Date.now()) || Date.now()
  const canSkip = isMediaSkipService(input.pageUrl)
  return {
    title,
    artist,
    album: '',
    artworkUrl: '',
    duration: 0,
    position: 0,
    paused: input.isPlaying === false,
    rate: 1,
    canNext: canSkip,
    canPrev: canSkip,
    reportedAt: now
  }
}
