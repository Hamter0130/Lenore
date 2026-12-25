/**
 * Pure classification helpers for the media sniffer: decides whether an HTTP
 * response is an HLS playlist, a DASH manifest, or a direct video/audio file.
 *
 * Deliberately conservative:
 * - No DRM handling, no key/decryption logic, no site-specific scraping.
 * - HLS/DASH are recognised by extension or declared MIME type only.
 * - HLS/DASH media segments (.ts, .m4s, video/mp2t) are ignored so a single
 *   playback does not flood the list with hundreds of segment URLs.
 * - YouTube playback is never listed: the player fetches protected, segmented
 *   range responses from its own CDN, which the passive sniffer cannot turn
 *   into a downloadable file. The Downloads popover explains this on YouTube
 *   video pages and offers Copy URL / an optional yt-dlp hand-off instead.
 */
import { isYouTubeHost } from '../shared/media'
import type { DetectedStreamKind } from '../shared/types'

const HLS_MIMES = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'application/mpegurl'
])
const DASH_MIMES = new Set(['application/dash+xml'])

const VIDEO_EXTENSIONS = ['.mp4', '.m4v', '.webm', '.mkv', '.mov', '.avi', '.ogv', '.flv', '.wmv', '.3gp']
const AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.flac', '.wav', '.wma']
/** Extensions that are almost always HLS/DASH *segments*, not standalone media. */
const SEGMENT_EXTENSIONS = ['.ts', '.m4s', '.cmfv', '.cmfa', '.fmp4']

/** Smallest direct media response Lenore will list (filters icons/sound effects/previews). */
const MIN_DIRECT_MEDIA_BYTES = 128 * 1024

function urlPath(url: string): string {
  try {
    return new URL(url).pathname.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * Classifies a 2xx HTTP response. `totalBytes` is the full resource size when
 * known (Content-Length for a 200, or the total from Content-Range for a 206).
 * Returns null when the response is not something the sniffer should list.
 */
export function classifyMediaResponse(
  url: string,
  mimeType: string,
  status: number,
  totalBytes: number
): DetectedStreamKind | null {
  if (status < 200 || status >= 300) return null
  if (!/^https?:/i.test(url)) return null
  // YouTube (pages + googlevideo CDN): protected, segmented playback that is
  // outside the passive sniffer. Never list it as detected media, whether it
  // looks like a direct video/audio range or a manifest.
  if (isYouTubeHost(url)) return null
  const path = urlPath(url)
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase()

  // HLS playlist
  if (path.endsWith('.m3u8') || path.endsWith('.m3u') || HLS_MIMES.has(mime)) return 'hls'
  // DASH manifest
  if (path.endsWith('.mpd') || DASH_MIMES.has(mime)) return 'dash'

  // Media segments and playlists fetched as range chunks are not standalone files.
  if (SEGMENT_EXTENSIONS.some((ext) => path.endsWith(ext))) return null
  if (mime === 'video/mp2t') return null

  const isVideoMime = mime.startsWith('video/')
  const isAudioMime = mime.startsWith('audio/')
  const isVideoExt = VIDEO_EXTENSIONS.some((ext) => path.endsWith(ext))
  const isAudioExt = AUDIO_EXTENSIONS.some((ext) => path.endsWith(ext))

  let kind: DetectedStreamKind | null = null
  if (isVideoMime || isVideoExt) kind = 'video'
  else if (isAudioMime || isAudioExt) kind = 'audio'
  if (!kind) return null

  // A partial (206) response only proves a real media file when the whole
  // resource is big enough to be a video/song rather than a short range probe.
  if (status === 206) {
    if (!(totalBytes >= MIN_DIRECT_MEDIA_BYTES)) return null
    return kind
  }
  if (totalBytes > 0 && totalBytes < MIN_DIRECT_MEDIA_BYTES) return null
  return kind
}

/** Human-readable label for a stream kind (used in logs/notices). */
export function streamKindLabel(kind: DetectedStreamKind): string {
  switch (kind) {
    case 'hls':
      return 'HLS'
    case 'dash':
      return 'DASH'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
  }
}
