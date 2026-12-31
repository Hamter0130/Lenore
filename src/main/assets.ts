import { protocol, session } from 'electron'
import { FAVICON_FALLBACK_PARTITION, isFaviconProviderUrl } from '../shared/favicon'

// ---------------------------------------------------------------------------
// lenore-asset:// — favicons and media artwork fetched by the main process
// ---------------------------------------------------------------------------
// Tab favicons and now-playing artwork used to be drawn by the shell renderer
// with their remote URLs, which sent those requests through Electron's default
// session (outside any Space's isolation and privacy settings). They are now
// requested by the main process through the owning Space's own session and
// returned to the shell from an in-memory cache, so the shell makes no
// page-driven network requests.

export const ASSET_SCHEME = 'lenore-asset'

const PARTITION_RE = /^(persist:[\w.-]+|ephemeral:[\w.-]+|lenore-[\w-]+)$/
const MAX_BYTES = 4 * 1024 * 1024
const MAX_ENTRIES = 400
const TTL_MS = 30 * 60 * 1000

interface CacheEntry {
  at: number
  body: Uint8Array
  contentType: string
}

const cache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<CacheEntry | null>>()

function cacheGet(key: string): CacheEntry | null {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > TTL_MS) {
    cache.delete(key)
    return null
  }
  // Refresh LRU position.
  cache.delete(key)
  cache.set(key, hit)
  return hit
}

function cacheSet(key: string, entry: CacheEntry): void {
  cache.set(key, entry)
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

/**
 * Builds the scheme URL the shell should use for a remote image that belongs
 * to a Space. Non-http(s) values (data: URLs, empty) pass through untouched.
 */
export function buildAssetUrl(
  kind: 'favicon' | 'artwork',
  partition: string,
  remoteUrl: string | undefined
): string | undefined {
  if (!remoteUrl) return remoteUrl
  if (!/^https?:\/\//i.test(remoteUrl)) return remoteUrl
  if (!partition) return remoteUrl
  return `${ASSET_SCHEME}://${kind}/?p=${encodeURIComponent(partition)}&u=${encodeURIComponent(remoteUrl)}`
}

/** Recovers the original remote URL from a lenore-asset:// URL (idempotent). */
export function unwrapAssetUrl(url: string | undefined): string | undefined {
  if (!url || !url.startsWith(`${ASSET_SCHEME}://`)) return url
  try {
    return new URL(url).searchParams.get('u') || url
  } catch {
    return url
  }
}

async function fetchIntoSpace(
  key: string,
  partition: string,
  remoteUrl: string
): Promise<CacheEntry | null> {
  const existing = inflight.get(key)
  if (existing) return existing
  const task = (async (): Promise<CacheEntry | null> => {
    try {
      const ses = session.fromPartition(partition)
      let referer = ''
      try {
        referer = `${new URL(remoteUrl).origin}/`
      } catch {
        referer = ''
      }
      const headers: Record<string, string> = { Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' }
      if (referer) headers.Referer = referer
      const res = await ses.fetch(remoteUrl, { headers })
      if (!res.ok) {
        try {
          await res.body?.cancel()
        } catch {
          // ignore
        }
        return null
      }
      const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
      if (contentType && !contentType.startsWith('image/')) {
        try {
          await res.body?.cancel()
        } catch {
          // ignore
        }
        return null
      }
      const buf = new Uint8Array(await res.arrayBuffer())
      if (buf.byteLength === 0 || buf.byteLength > MAX_BYTES) return null
      const entry: CacheEntry = {
        at: Date.now(),
        body: buf,
        contentType: contentType || 'image/png'
      }
      cacheSet(key, entry)
      return entry
    } catch {
      return null
    } finally {
      inflight.delete(key)
    }
  })()
  inflight.set(key, task)
  return task
}

/** Registers the protocol handler on the default session (used by the shell). */
export function registerAssetProtocol(): void {
  protocol.handle(ASSET_SCHEME, async (request) => {
    try {
      const reqUrl = new URL(request.url)
      const kind = reqUrl.hostname
      if (kind !== 'favicon' && kind !== 'artwork') {
        return new Response('Not found', { status: 404 })
      }
      const partition = reqUrl.searchParams.get('p') || ''
      const remoteUrl = reqUrl.searchParams.get('u') || ''
      if (!PARTITION_RE.test(partition)) return new Response('Forbidden', { status: 403 })
      if (!/^https?:\/\//i.test(remoteUrl)) return new Response('Bad request', { status: 400 })
      // Public fallback-favicon providers are fetched through the dedicated
      // in-memory session that never has uBlock Origin or the native Shields
      // blocker attached. Otherwise those filters could cancel the icon
      // request and fresh Favorites tiles would stay on the Globe fallback.
      const fetchPartition = isFaviconProviderUrl(remoteUrl)
        ? FAVICON_FALLBACK_PARTITION
        : partition
      const key = `${fetchPartition}\n${remoteUrl}`
      const entry = cacheGet(key) || (await fetchIntoSpace(key, fetchPartition, remoteUrl))
      if (!entry) return new Response('Not found', { status: 404 })
      return new Response(entry.body, {
        status: 200,
        headers: {
          'content-type': entry.contentType,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}