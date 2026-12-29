/**
 * Segmented HTTP(S) download accelerator (IDM/Neat style) for Lenore.
 *
 * Design:
 * - `probeDownload()` inspects a URL with a ranged GET (`Range: bytes=0-0`)
 *   and reports whether the server supports byte ranges, the total size and a
 *   filename. Anything unusual (redirect to another origin, auth required,
 *   HTML response, encoded content, no range support, blob:/data: URLs) is
 *   reported as unsupported so the caller can fall back to Chromium's regular
 *   `will-download` DownloadItem.
 * - `SegmentedDownloadTask` splits the file into parallel byte-range segments.
 *   Each segment is stored in its own `.lenore-part/seg-<index>.part` file next
 *   to the target; the file's size on disk is the authoritative, verified byte
 *   count for that segment. When every segment is complete the part files are
 *   concatenated into a temp file and atomically renamed into place. Cookies/
 *   headers are passed in by the caller as a snapshot taken when the download
 *   started, so the task never touches a (possibly wiped) Space session.
 * - Pause keeps the part files untouched (never truncating or deleting them);
 *   resume stats every part file, skips finished segments, and requests
 *   `Range: bytes=${seg.start + partSize}-${seg.end}` for the others, appending
 *   to the part file with `flags: 'a'`. A segment only starts from 0 when its
 *   part file is missing/corrupt or the server answers 200 OK instead of 206.
 *   Failed segments retry with backoff a few times before the task is reported
 *   as interrupted (parts are kept for Retry).
 * - Every run gets a fresh epoch (`runId`) and every fetch attempt a fresh
 *   AbortController and write stream. Pause, cancel, failure, completion and
 *   resume invalidate all in-flight attempts: their listeners are detached,
 *   requests/responses destroyed and streams closed, so a late `data`/`end`/
 *   `error` callback can never write to a stream it no longer owns. A resume
 *   waits for the old streams to release their handles, re-reads offsets from
 *   the part files and opens new append streams at those offsets.
 * - If the server refuses to continue a range (412 If-Range mismatch, 416, or a
 *   moved Content-Range) the task falls back once to a clean restart from byte
 *   0. A 200 answer for a resumed segment resets only that segment, and its
 *   full-file body is consumed by skipping to the segment's range.
 */
import {
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
  type WriteStream
} from 'node:fs'
import { open } from 'node:fs/promises'
import { request as httpRequest, type IncomingMessage, type ClientRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { join } from 'node:path'
import { downloadDebugLog } from '../shared/debug'

/** Suffix of the scratch folder that holds in-flight segment data and metadata. */
export const PART_DIR_SUFFIX = '.lenore-part'
/** Smallest useful segment; files below 2× this stay a single segment. */
const MIN_SEGMENT_BYTES = 512 * 1024
/** Attempts per segment before the whole task is marked interrupted. */
const MAX_SEGMENT_ATTEMPTS = 4
/** Base delay for segment retry backoff (doubles per attempt). */
const RETRY_BASE_DELAY_MS = 350
const REQUEST_TIMEOUT_MS = 30_000
/** How often a server may reject a resumed range before the task gives up (per run). */
const MAX_RANGE_RESTARTS = 1
/** How often progress/speed is reported to the caller. */
const PROGRESS_INTERVAL_MS = 300
/** How often a LENORE_DEBUG_DOWNLOADS summary line is written during a transfer. */
const DIAG_PROGRESS_INTERVAL_MS = 5_000
/** File name prefix of one segment's on-disk part file inside `.lenore-part`. */
const SEGMENT_FILE_PREFIX = 'seg-'
const SEGMENT_FILE_SUFFIX = '.part'
const MAX_REDIRECTS = 8

export class CancelledError extends Error {
  constructor() {
    super('cancelled')
    this.name = 'CancelledError'
  }
}

/**
 * The server refused to continue from the requested byte offset: 412
 * (If-Range validator changed), 416 (offset not satisfiable) or a
 * Content-Range that does not start where we asked. When `restartable` is true
 * the task falls back to one clean restart from byte 0; when false (the file
 * changed size) retrying would assemble a corrupt file.
 */
class RangeRejectedError extends Error {
  constructor(
    message: string,
    readonly restartable: boolean,
    readonly status?: number
  ) {
    super(message)
    this.name = 'RangeRejectedError'
  }
}

/**
 * The server answered a mid-segment range request with 200 OK (the whole
 * file) instead of 206. Only this segment's part is discarded and fetched
 * again from its own start; sibling segments keep their progress.
 */
class SegmentResetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SegmentResetError'
  }
}

// ---------------------------------------------------------------------------
// Header / URL helpers
// ---------------------------------------------------------------------------

function headerValue(headers: IncomingMessage['headers'], name: string): string | undefined {
  const v = headers[name.toLowerCase()]
  if (Array.isArray(v)) return v[0]
  return typeof v === 'string' ? v : undefined
}

function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return '(invalid-url)'
  }
}

function formatRate(bytes: number, elapsedMs: number): string {
  if (!(bytes > 0) || !(elapsedMs > 0)) return '0.00 MB/s'
  return `${(bytes / (elapsedMs / 1000) / (1024 * 1024)).toFixed(2)} MB/s`
}

/** Decodes RFC 5987 ext-value (e.g. UTF-8''na%C3%AFve.txt) or a plain token. */
function decode5987(value: string): string {
  const m = value.trim().match(/^([^']*)'[^']*'(.*)$/)
  const raw = m ? m[2] : value.trim()
  try {
    return decodeURIComponent(m ? raw : raw.replace(/^"|"$/g, ''))
  } catch {
    return raw
  }
}

/** Extracts a filename from a Content-Disposition header (filename* or filename). */
export function filenameFromDisposition(header: string | undefined): string | null {
  if (!header) return null
  const star = header.match(/filename\*\s*=\s*([^;]+)/i)
  if (star) {
    const name = decode5987(star[1]).trim()
    if (name) return name
  }
  const plain = header.match(/filename\s*=\s*"((?:[^"\\]|\\.)*)"/i) || header.match(/filename\s*=\s*([^;]+)/i)
  if (plain) {
    const name = plain[1].replace(/\\(.)/g, '$1').trim()
    if (name) return name
  }
  return null
}

/** Guesses a download filename from the URL path (last path segment). */
export function filenameFromUrl(url: string): string {
  try {
    const u = new URL(url)
    const seg = u.pathname.split('/').filter(Boolean).pop() || ''
    let name = seg
    try {
      name = decodeURIComponent(seg)
    } catch {
      // keep raw segment
    }
    name = name.replace(/[\\/:*?"<>|]/g, '_').trim()
    return name || 'download'
  } catch {
    return 'download'
  }
}

/** True when a filename looks like a generic placeholder rather than a real name. */
export function isGenericFilename(name: string): boolean {
  return !name || /^(download|file|index|get|stream|media|video|audio|resource)(\.[a-z0-9]{1,5})?$/i.test(name.trim())
}

function parseContentRangeTotal(header: string | undefined): number | null {
  if (!header) return null
  const m = header.match(/bytes\s+\d+-\d+\/(\d+|\*)/i)
  if (!m || m[1] === '*') return null
  const n = Number(m[1])
  return Number.isFinite(n) && n > 0 ? n : null
}

function parseContentRangeStart(header: string | undefined): number | null {
  if (!header) return null
  const m = header.match(/bytes\s+(\d+)-\d+\/(\d+|\*)/i)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) ? n : null
}

/** Headers that must not be forwarded to a different origin on redirect. */
const SENSITIVE_HEADERS = new Set(['cookie', 'authorization', 'proxy-authorization'])
/** Request headers removed when following a redirect (the range belongs to the first hop). */
function stripSensitive(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (!SENSITIVE_HEADERS.has(k.toLowerCase())) out[k] = v
  }
  return out
}

interface FollowedResponse {
  res: IncomingMessage
  finalUrl: string
  crossOrigin: boolean
  redirectChain: string[]
}

/**
 * Opens a GET request and follows redirects manually so each hop's origin can
 * be compared (cookies/auth headers are dropped on cross-origin hops) and the
 * extra Range header is only sent on the final hop.
 */
function requestFollowing(
  url: string,
  options: {
    headers: Record<string, string>
    timeoutMs?: number
    /** Called for every ClientRequest created so the task can abort on pause. */
    onRequest?: (req: ClientRequest) => void
    /** Called when a request (including intermediate redirect hops) closes. */
    onRelease?: (req: ClientRequest) => void
    /** Aborting destroys the in-flight request (including between redirect hops). */
    signal?: AbortSignal
    method?: string
  }
): Promise<FollowedResponse> {
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  const method = options.method || 'GET'
  if (options.signal?.aborted) {
    return Promise.reject(new CancelledError())
  }
  return new Promise<FollowedResponse>((resolve, reject) => {
    let settled = false
    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      reject(err)
    }
    const done = (value: FollowedResponse): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    let current = url
    let headers: Record<string, string> = { ...options.headers }
    let crossOrigin = false
    const chain: string[] = []
    let startOrigin: string
    try {
      startOrigin = new URL(url).origin
    } catch {
      fail(new Error('Invalid URL'))
      return
    }

    const hop = (hopUrl: string, hopHeaders: Record<string, string>, redirectsLeft: number): void => {
      let parsed: URL
      try {
        parsed = new URL(hopUrl)
      } catch {
        fail(new Error('Invalid redirect URL'))
        return
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        fail(new Error(`Unsupported protocol ${parsed.protocol}`))
        return
      }
      const isHttps = parsed.protocol === 'https:'
      const requester = isHttps ? httpsRequest : httpRequest
      let req: ClientRequest
      try {
        req = requester(
          parsed,
          { method, headers: hopHeaders, timeout: timeoutMs },
          (res) => {
            const status = res.statusCode || 0
            const location = headerValue(res.headers, 'location')
            if (status >= 300 && status < 400 && location) {
              res.resume()
              if (redirectsLeft <= 0) {
                fail(new Error('Too many redirects'))
                return
              }
              let nextUrl: string
              try {
                nextUrl = new URL(location, parsed).toString()
              } catch {
                fail(new Error('Invalid redirect location'))
                return
              }
              chain.push(nextUrl)
              const nextOrigin = new URL(nextUrl).origin
              if (nextOrigin !== startOrigin) crossOrigin = true
              // Cookies/auth stay on the original origin only; the range header
              // is re-sent by the caller on the final hop.
              hopHeaders = nextOrigin === startOrigin ? options.headers : stripSensitive(options.headers)
              hop(nextUrl, { ...hopHeaders }, redirectsLeft - 1)
              return
            }
            current = parsed.toString()
            done({ res, finalUrl: current, crossOrigin, redirectChain: chain })
          }
        )
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)))
        return
      }
      options.onRequest?.(req)
      const onAbort = (): void => {
        // Destroying the request rejects this hop; the final response (if any)
        // is owned by the caller and torn down there.
        try {
          req.destroy(new CancelledError())
        } catch {
          // ignore
        }
        fail(new CancelledError())
      }
      if (options.signal) {
        if (options.signal.aborted) {
          onAbort()
          return
        }
        options.signal.addEventListener('abort', onAbort, { once: true })
        req.once('close', () => options.signal?.removeEventListener('abort', onAbort))
      }
      req.on('close', () => options.onRelease?.(req))
      req.on('timeout', () => req.destroy(new Error('Request timed out')))
      req.on('error', (err) => fail(err))
      req.end()
    }

    hop(current, headers, MAX_REDIRECTS)
  })
}

// ---------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------

export interface DownloadProbe {
  /** True when the segmented accelerator can handle this URL. */
  supported: boolean
  /** Machine-readable reason when unsupported (for logs/diagnostics). */
  reason: string
  finalUrl: string
  status: number
  totalBytes: number
  acceptsRanges: boolean
  /** Raw Accept-Ranges response header (null when the server sent none). */
  acceptRangesHeader: string | null
  mimeType: string
  /** Filename from Content-Disposition, when the server sent a usable one. */
  filename: string | null
  etag: string | null
  lastModified: string | null
}

function unsupportedProbe(reason: string, extra: Partial<DownloadProbe> = {}): DownloadProbe {
  return {
    supported: false,
    reason,
    finalUrl: extra.finalUrl ?? '',
    status: extra.status ?? 0,
    totalBytes: extra.totalBytes ?? 0,
    acceptsRanges: false,
    acceptRangesHeader: extra.acceptRangesHeader ?? null,
    mimeType: extra.mimeType ?? '',
    filename: extra.filename ?? null,
    etag: extra.etag ?? null,
    lastModified: extra.lastModified ?? null
  }
}

/**
 * Checks whether `url` can be fetched as parallel byte ranges. Never throws;
 * every failure comes back as `supported: false` plus a reason.
 *
 * A single `GET Range: bytes=0-0` request is used: a 206 with `Content-Range:
 * bytes 0-0/<total>` proves range support and gives the exact total size. A
 * 200 means the server ignored the range (no parallel segments possible).
 */
export async function probeDownload(
  url: string,
  headers: Record<string, string>,
  options: { timeoutMs?: number } = {}
): Promise<DownloadProbe> {
  if (!isHttpUrl(url)) return unsupportedProbe('not-http')
  // Ask for the first byte only; identity encoding keeps byte offsets honest.
  // Cookies/auth stay on the probe: same-origin requests keep them, and the
  // redirect follower drops them on any cross-origin hop.
  const probeHeaders: Record<string, string> = { ...headers }
  for (const key of Object.keys(probeHeaders)) {
    const lower = key.toLowerCase()
    if (lower === 'accept-encoding') delete probeHeaders[key]
    if (lower === 'range') delete probeHeaders[key]
  }
  probeHeaders['Accept-Encoding'] = 'identity'
  probeHeaders['Range'] = 'bytes=0-0'
  if (!Object.keys(probeHeaders).some((k) => k.toLowerCase() === 'accept')) probeHeaders['Accept'] = '*/*'

  let followed: FollowedResponse
  try {
    followed = await requestFollowing(url, {
      headers: probeHeaders,
      timeoutMs: options.timeoutMs ?? 20_000
    })
  } catch (err) {
    return unsupportedProbe(`probe-error: ${err instanceof Error ? err.message : String(err)}`)
  }
  const { res, finalUrl, crossOrigin } = followed
  const status = res.statusCode || 0
  const mimeType = (headerValue(res.headers, 'content-type') || '').split(';')[0].trim().toLowerCase()
  const dispositionName = filenameFromDisposition(headerValue(res.headers, 'content-disposition'))
  const etag = headerValue(res.headers, 'etag') || null
  const lastModified = headerValue(res.headers, 'last-modified') || null
  const acceptRangesHeader = headerValue(res.headers, 'accept-ranges') || null
  const contentEncoding = (headerValue(res.headers, 'content-encoding') || '').toLowerCase()
  const contentLength = Number(headerValue(res.headers, 'content-length') || '0')
  // The headers are all we need: release the socket immediately.
  res.destroy()

  const base = {
    finalUrl,
    status,
    mimeType,
    filename: dispositionName,
    etag,
    lastModified,
    acceptRangesHeader
  }
  if (crossOrigin) return unsupportedProbe('cross-origin-redirect', base)
  if (status === 401 || status === 403 || status === 407) {
    return unsupportedProbe(`auth-required (${status})`, base)
  }
  if (mimeType === 'text/html' || mimeType === 'application/xhtml+xml') {
    return unsupportedProbe('html-response', base)
  }
  if (contentEncoding && contentEncoding !== 'identity') {
    return unsupportedProbe(`encoded-response (${contentEncoding})`, base)
  }
  if (status === 416) return unsupportedProbe('range-not-satisfiable (416)', base)
  if (status === 206) {
    const total = parseContentRangeTotal(headerValue(res.headers, 'content-range'))
    if (!total || total <= 0) return unsupportedProbe('missing-content-range-total', base)
    return { ...base, supported: true, reason: 'range-supported', totalBytes: total, acceptsRanges: true }
  }
  if (status === 200) {
    // Server ignored Range: resumable/parallel fetching is not available.
    return unsupportedProbe('no-range-support', { ...base, totalBytes: contentLength > 0 ? contentLength : 0 })
  }
  return unsupportedProbe(`unexpected-status (${status})`, base)
}

// ---------------------------------------------------------------------------
// Segmented task
// ---------------------------------------------------------------------------

interface Segment {
  index: number
  start: number
  end: number
  /** Bytes on disk for this segment (0..length). */
  done: number
}

/**
 * Layout of a part folder (version 2). Each segment lives in its own
 * `seg-<index>.part` file; the file's size on disk is the authoritative count
 * of verified bytes for that segment, so metadata only records the layout and
 * the validators needed to decide whether the folder still belongs to this
 * download.
 */
interface PartsMeta {
  version: 2
  url: string
  totalBytes: number
  etag: string | null
  lastModified: string | null
  segments: { start: number; end: number }[]
  updatedAt: number
}

/** Legacy (version 1) metadata: one preallocated `data` file + done counters. */
interface LegacyPartsMeta {
  version: 1
  url: string
  totalBytes: number
  etag: string | null
  lastModified: string | null
  segments: { start: number; end: number; done: number }[]
}

export interface SegmentedProgress {
  receivedBytes: number
  totalBytes: number
  speedBps: number
  activeSegments: number
  segmentCount: number
}

export interface SegmentedTaskOptions {
  /** URL the ranges are fetched from (final URL after redirects). */
  url: string
  /** Snapshot of cookies/headers taken when the download started. */
  headers: Record<string, string>
  finalPath: string
  totalBytes: number
  etag?: string | null
  lastModified?: string | null
  /** Parallel connections (1-8). */
  concurrency: number
  onProgress?: (progress: SegmentedProgress) => void
  /**
   * State callback. 'paused' fires for user pauses; 'interrupted' carries the
   * failure reason; 'cancelled' means cancel() removed the part folder.
   */
  onStateChange?: (
    state: 'completed' | 'interrupted' | 'paused' | 'cancelled',
    detail?: { error?: string }
  ) => void
}

/**
 * One worker's fetch attempt for one segment. Nothing in here may outlive the
 * attempt: abort() detaches every response listener and destroys the request,
 * the response and the write stream, so late data/end/error callbacks are
 * inert even if pause() and start() race each other.
 */
interface SegmentAttempt {
  seg: Segment
  /** The task run (epoch) this attempt belongs to. */
  runId: number
  /** False from the moment the attempt is finished or invalidated. */
  active: boolean
  controller: AbortController
  reqs: Set<ClientRequest>
  res: IncomingMessage | null
  writer: WriteStream | null
  /** Settles the attempt promise (rejects with CancelledError when aborted). */
  finish: ((err?: Error) => void) | null
  /** Removes response listeners and destroys the response socket. */
  detach: (() => void) | null
  /** Resolves once the attempt's write stream has fully closed (fd released). */
  closed: Promise<void>
  markClosed: () => void
}

/**
 * Ends or destroys a segment write stream and resolves once its descriptor is
 * released ('close'). Graceful end flushes queued writes first; a failure path
 * destroys immediately. Never rejects; an 'error' during teardown is swallowed
 * because 'close' still follows.
 */
function closeWriteStream(writer: WriteStream, graceful: boolean): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      resolve()
    }
    if (writer.closed) {
      finish()
      return
    }
    writer.once('close', finish)
    writer.once('error', () => {
      // Swallowed: a destroyed stream still emits 'close'.
    })
    // Safety net in case a stream never reports 'close'.
    const guard = setTimeout(finish, 3000)
    guard.unref?.()
    void writer.once('close', () => clearTimeout(guard))
    try {
      if (graceful && !writer.writableEnded && !writer.destroyed) writer.end()
      else writer.destroy()
    } catch {
      finish()
    }
  })
}

/**
 * Concatenates the segment part files, in order, into `target` and resolves
 * with the total number of bytes written. Uses plain async file handles with a
 * reusable chunk buffer so large downloads are not loaded into memory.
 */
async function assembleSegmentFiles(files: string[], target: string): Promise<number> {
  const out = await open(target, 'w')
  let total = 0
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024)
    for (const file of files) {
      const input = await open(file, 'r')
      try {
        for (;;) {
          const { bytesRead } = await input.read(buf, 0, buf.length, null)
          if (bytesRead <= 0) break
          await out.write(buf, 0, bytesRead)
          total += bytesRead
        }
      } finally {
        await input.close()
      }
    }
  } finally {
    await out.close()
  }
  return total
}

interface SegmentWorker {
  runId: number
  index: number
}

export class SegmentedDownloadTask {
  readonly url: string
  readonly finalPath: string
  readonly totalBytes: number
  readonly partDir: string
  private readonly metaPath: string
  private readonly headers: Record<string, string>
  private etag: string | null
  private lastModified: string | null
  private readonly concurrency: number
  private readonly onProgress?: SegmentedTaskOptions['onProgress']
  private readonly onStateChange?: SegmentedTaskOptions['onStateChange']

  private segments: Segment[] = []
  /** Live attempts of the current run, by segment index. */
  private attempts = new Map<number, SegmentAttempt>()
  /** Workers launched in the current run, by segment index (settle after abort). */
  private workers = new Map<number, SegmentWorker>()
  /** Write-streams being torn down; start() awaits them before reopening files. */
  private closing = new Set<Promise<void>>()
  private waiters = new Set<() => void>()

  /**
   * Run epoch. Bumped whenever pause/dispose/cancel/fail/complete/restart/start
   * invalidates everything in flight. A worker or callback whose captured
   * `runId` no longer matches belongs to a dead run and must not touch shared
   * state (seg.done, metadata, writers, callbacks).
   */
  private runId = 0
  /** Range-resume fallbacks used by the current run (reset in start()). */
  private rangeRestarts = 0

  private paused = false
  private aborted = false
  private running = false
  private finished = false

  private active = 0
  private peakActive = 0
  private speedBps = 0
  private lastSampleAt = 0
  private lastSampleBytes = 0
  private startedAt = 0
  private diagLastAt = 0
  private progressTimer: NodeJS.Timeout | null = null

  constructor(options: SegmentedTaskOptions) {
    this.url = options.url
    this.finalPath = options.finalPath
    this.totalBytes = Math.max(0, Math.floor(options.totalBytes))
    this.headers = { ...options.headers }
    this.etag = options.etag ?? null
    this.lastModified = options.lastModified ?? null
    this.concurrency = Math.max(1, Math.min(8, Math.round(options.concurrency || 8) || 8))
    this.onProgress = options.onProgress
    this.onStateChange = options.onStateChange
    if (!Number.isFinite(this.totalBytes) || this.totalBytes <= 0) {
      throw new Error('Segmented download needs a known positive size.')
    }
    this.partDir = `${this.finalPath}${PART_DIR_SUFFIX}`
    this.metaPath = join(this.partDir, 'meta.json')
    this.prepare()
  }

  get segmentCount(): number {
    return this.segments.length
  }

  get receivedBytes(): number {
    return this.segments.reduce((sum, s) => sum + s.done, 0)
  }

  get isPaused(): boolean {
    return this.paused && !this.finished && !this.aborted
  }

  /** Number of segments the file will be split into for a given size/concurrency. */
  static plan(totalBytes: number, concurrency: number): number {
    const c = Math.max(1, Math.min(8, Math.round(concurrency || 8) || 8))
    if (totalBytes <= MIN_SEGMENT_BYTES) return 1
    return Math.max(1, Math.min(c, Math.ceil(totalBytes / MIN_SEGMENT_BYTES)))
  }

  /**
   * Builds the segment table, reusing the part folder when its metadata
   * matches this URL/size/validators (crash- or pause-resume), otherwise
   * starting clean.
   */
  private prepare(): void {
    const reusable = this.tryLoadParts(this.totalBytes) ?? this.tryMigrateLegacyParts(this.totalBytes)
    if (reusable) {
      this.segments = reusable
      return
    }
    this.resetParts()
  }

  /** Path of one segment's part file inside the part folder. */
  private segmentFile(index: number): string {
    return join(this.partDir, `${SEGMENT_FILE_PREFIX}${index}${SEGMENT_FILE_SUFFIX}`)
  }

  /**
   * Size on disk of a segment's part file, clamped to its length. A missing
   * file counts as 0 bytes; an oversized file is corrupt and is removed so the
   * segment restarts from 0.
   */
  private partSize(seg: Segment): number {
    const length = seg.end - seg.start + 1
    let size = -1
    try {
      size = statSync(this.segmentFile(seg.index)).size
    } catch {
      size = -1
    }
    if (size < 0) return 0
    if (size > length) {
      console.warn(
        `[Downloader] Segment ${seg.index + 1} part is ${size} bytes, expected at most ${length}; discarding it`
      )
      try {
        rmSync(this.segmentFile(seg.index), { force: true })
      } catch {
        // ignore
      }
      return 0
    }
    return size
  }

  /**
   * Deletes the part folder and lays out a fresh empty segment table. Used for
   * a first run and for the clean from-zero fallback when the server refuses
   * the range resume. Callers must make sure no worker or write stream of this
   * task is still alive.
   */
  private resetParts(): void {
    const total = this.totalBytes
    rmSync(this.partDir, { recursive: true, force: true })
    mkdirSync(this.partDir, { recursive: true })
    const count = SegmentedDownloadTask.plan(total, this.concurrency)
    const base = Math.floor(total / count)
    let start = 0
    const segments: Segment[] = []
    for (let i = 0; i < count; i++) {
      const len = i === count - 1 ? total - start : base
      segments.push({ index: i, start, end: start + len - 1, done: 0 })
      start += len
    }
    this.segments = segments
    this.persistMeta()
  }

  /** True when a stored layout describes exactly [0, total) without gaps. */
  private layoutIsValid(segments: { start: number; end: number }[], total: number): boolean {
    if (!Array.isArray(segments) || segments.length === 0) return false
    let cursor = 0
    for (const s of segments) {
      if (
        !s ||
        !Number.isFinite(s.start) ||
        !Number.isFinite(s.end) ||
        s.start !== cursor ||
        s.end < s.start
      ) {
        return false
      }
      cursor = s.end + 1
    }
    return cursor === total
  }

  /**
   * Reuses the part folder when its metadata matches this URL/size/validators.
   * Every segment's progress is read from the size of its own part file on
   * disk, never from a counter that could be stale after a pause or crash.
   */
  private tryLoadParts(total: number): Segment[] | null {
    try {
      if (!existsSync(this.metaPath)) return null
      const meta = JSON.parse(readFileSync(this.metaPath, 'utf8')) as PartsMeta
      if (!meta || meta.version !== 2) return null
      if (meta.url !== this.url || meta.totalBytes !== total) return null
      if (this.etag && meta.etag && this.etag !== meta.etag) return null
      if (this.lastModified && meta.lastModified && this.lastModified !== meta.lastModified) return null
      if (!this.layoutIsValid(meta.segments, total)) return null
      const segments: Segment[] = meta.segments.map((s, i) => ({
        index: i,
        start: s.start,
        end: s.end,
        done: 0
      }))
      for (const seg of segments) seg.done = this.partSize(seg)
      return segments
    } catch {
      return null
    }
  }

  /**
   * One-time migration of a version 1 part folder (preallocated `data` file +
   * `done` counters) into per-segment part files so downloads paused by older
   * builds keep their progress. Only the verified prefix of each segment is
   * copied; the untouched tail of the old data file is dropped.
   */
  private tryMigrateLegacyParts(total: number): Segment[] | null {
    try {
      if (!existsSync(this.metaPath)) return null
      const meta = JSON.parse(readFileSync(this.metaPath, 'utf8')) as LegacyPartsMeta
      if (!meta || meta.version !== 1) return null
      const legacyData = join(this.partDir, 'data')
      if (!existsSync(legacyData)) return null
      if (meta.url !== this.url || meta.totalBytes !== total) return null
      if (this.etag && meta.etag && this.etag !== meta.etag) return null
      if (this.lastModified && meta.lastModified && this.lastModified !== meta.lastModified) return null
      if (statSync(legacyData).size !== total) return null
      if (!Array.isArray(meta.segments) || meta.segments.length === 0) return null
      let cursor = 0
      const done: number[] = []
      for (const s of meta.segments) {
        if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start !== cursor || s.end < s.start) {
          return null
        }
        const length = s.end - s.start + 1
        done.push(Math.max(0, Math.min(length, Math.floor(Number(s.done) || 0))))
        cursor = s.end + 1
      }
      if (cursor !== total) return null
      const input = openSync(legacyData, 'r')
      try {
        const buf = Buffer.allocUnsafe(1024 * 1024)
        for (let i = 0; i < meta.segments.length; i++) {
          const s = meta.segments[i]
          let remaining = done[i]
          if (remaining <= 0) continue
          const out = openSync(this.segmentFile(i), 'w')
          try {
            let offset = s.start
            while (remaining > 0) {
              const want = Math.min(buf.length, remaining)
              const read = readSync(input, buf, 0, want, offset)
              if (read <= 0) break
              writeSync(out, buf, 0, read)
              offset += read
              remaining -= read
            }
          } finally {
            closeSync(out)
          }
        }
      } finally {
        closeSync(input)
      }
      rmSync(legacyData, { force: true })
      const segments: Segment[] = meta.segments.map((s, i) => ({
        index: i,
        start: s.start,
        end: s.end,
        done: done[i]
      }))
      this.segments = segments
      for (const seg of segments) seg.done = this.partSize(seg)
      this.persistMeta()
      return segments
    } catch {
      return null
    }
  }

  /** Writes the part-folder layout metadata (progress lives in file sizes). */
  private persistMeta(): void {
    try {
      const meta: PartsMeta = {
        version: 2,
        url: this.url,
        totalBytes: this.totalBytes,
        etag: this.etag,
        lastModified: this.lastModified,
        segments: this.segments.map((s) => ({ start: s.start, end: s.end })),
        updatedAt: Date.now()
      }
      writeFileSync(this.metaPath, JSON.stringify(meta))
    } catch (err) {
      console.warn('[Downloader] Could not persist segment metadata:', err)
    }
  }

  /** True while `runId` is the current run and it may still touch shared state. */
  private isRunActive(runId: number): boolean {
    return runId === this.runId && !this.paused && !this.aborted && !this.finished
  }

  /**
   * Begins (or continues) downloading. No-op while already running or finished.
   *
   * Resume safety: every run gets a fresh epoch and fresh append streams for
   * the unfinished segments, positioned after the exact byte count found in
   * each `seg-<n>.part` file on disk. Streams of an earlier run are aborted
   * (and awaited) before any new stream touches a part file, so a stale worker
   * can never write into a stream owned by the new run.
   */
  start(): void {
    if (this.finished || this.aborted || this.running) return
    // Anything still registered belongs to an older run: invalidate it BEFORE
    // claiming this run's epoch (abortInFlight bumps the epoch itself, which
    // must not invalidate the run we are about to launch).
    if (this.attempts.size > 0 || this.workers.size > 0) this.abortInFlight()
    const runId = ++this.runId
    this.paused = false
    this.running = true
    this.rangeRestarts = 0
    this.lastSampleAt = Date.now()
    this.lastSampleBytes = this.receivedBytes
    this.speedBps = 0
    if (this.startedAt === 0) this.startedAt = this.lastSampleAt
    this.diagLastAt = this.lastSampleAt
    downloadDebugLog(
      `[DownloadDiag] segmented start host=${hostOf(this.url)} segments=${this.segments.length} concurrency=${this.concurrency} total=${this.totalBytes} resumeBytes=${this.receivedBytes}`
    )
    if (!this.progressTimer) {
      this.progressTimer = setInterval(() => this.emitProgress(), PROGRESS_INTERVAL_MS)
      this.progressTimer.unref?.()
    }
    // Wait (off the caller's stack) for the previous run's streams to release
    // their handles, then reconcile offsets and launch this run's workers.
    void (async () => {
      await this.waitForClosing()
      if (!this.isRunActive(runId)) return
      try {
        this.reconcileSegments()
      } catch (err) {
        if (runId === this.runId) this.fail(err instanceof Error ? err.message : String(err))
        return
      }
      this.pump(runId)
    })()
  }

  /**
   * Stops network activity and keeps every segment part file exactly as it is
   * on disk for a later resume. 'paused' is reported once the old streams have
   * released their handles, after segment counts are re-read from the part
   * files so the paused progress is the exact verified byte count on disk.
   */
  pause(): void {
    if (this.finished || this.aborted || !this.running) return
    this.paused = true
    this.running = false
    this.abortInFlight()
    this.stopTimer()
    this.emitProgress(true)
    const epoch = this.runId
    void (async () => {
      await this.waitForClosing()
      // A resume, cancel or failure issued while the streams were closing wins.
      if (this.runId !== epoch || !this.paused || this.aborted || this.finished) return
      this.reconcileSegments()
      this.persistMeta()
      this.emitProgress(true)
      downloadDebugLog(
        `[DownloadDiag] segmented paused host=${hostOf(this.url)} received=${this.receivedBytes}/${this.totalBytes} peakActiveSegments=${this.peakActive}`
      )
      this.onStateChange?.('paused')
    })()
  }

  /** Pauses like pause() but stays silent (used at app shutdown; parts are kept). */
  dispose(): void {
    if (this.finished || this.aborted) return
    this.paused = true
    this.running = false
    this.abortInFlight()
    this.stopTimer()
    this.persistMeta()
  }

  /** Aborts and deletes the part folder (user removed/cancelled the download). */
  cancel(): void {
    if (this.aborted) return
    const wasFinished = this.finished
    this.aborted = true
    this.running = false
    this.paused = false
    this.abortInFlight()
    this.stopTimer()
    this.wakeWaiters()
    try {
      rmSync(this.partDir, { recursive: true, force: true })
    } catch {
      // ignore locked/missing part folder
    }
    if (!wasFinished) this.onStateChange?.('cancelled')
  }

  private stopTimer(): void {
    if (this.progressTimer) {
      clearInterval(this.progressTimer)
      this.progressTimer = null
    }
  }

  /**
   * Immediately invalidates everything in flight: bumps the run epoch (so no
   * stale callback may touch shared state), ends every live attempt (listeners
   * detached, requests/responses aborted, streams closed) and wakes workers
   * sleeping in retry backoff so they exit without relaunching.
   */
  private abortInFlight(): void {
    this.runId += 1
    for (const att of [...this.attempts.values()]) {
      this.endAttempt(att, new CancelledError())
    }
    this.attempts.clear()
    this.workers.clear()
    this.active = 0
    this.wakeWaiters()
  }

  /** Resolves once every write stream that is being torn down has closed. */
  private async waitForClosing(): Promise<void> {
    while (this.closing.size > 0) {
      await Promise.allSettled([...this.closing])
    }
  }

  private trackClosing(p: Promise<void>): void {
    this.closing.add(p)
    void p.finally(() => this.closing.delete(p))
  }

  /**
   * An attempt has ended: from here on its data/end/error callbacks are inert.
   * The attempt's writer is ended gracefully only when `reason` is absent
   * (segment finished); otherwise it is destroyed. Either way the fd is
   * released asynchronously and `att.closed` resolves when that is done.
   */
  private endAttempt(att: SegmentAttempt, reason?: Error): void {
    if (!att.active) return
    att.active = false
    if (this.attempts.get(att.seg.index) === att) this.attempts.delete(att.seg.index)
    try {
      att.controller.abort()
    } catch {
      // ignore
    }
    const finish = att.finish
    att.finish = null
    try {
      att.detach?.()
    } catch {
      // ignore
    }
    att.detach = null
    const res = att.res
    att.res = null
    if (res) {
      try {
        res.destroy()
      } catch {
        // ignore
      }
    }
    for (const req of [...att.reqs]) {
      try {
        req.destroy()
      } catch {
        // ignore
      }
    }
    att.reqs.clear()
    const writer = att.writer
    att.writer = null
    if (writer) {
      this.trackClosing(closeWriteStream(writer, !reason).then(() => att.markClosed()))
    } else {
      att.markClosed()
    }
    if (finish) finish(reason)
  }

  private wakeWaiters(): void {
    for (const wake of [...this.waiters]) wake()
  }

  private wait(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.waiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.waiters.add(done)
    })
  }

  private emitProgress(silent = false): void {
    const received = this.receivedBytes
    const now = Date.now()
    const dt = Math.max(1, now - this.lastSampleAt) / 1000
    const delta = Math.max(0, received - this.lastSampleBytes)
    if (this.running && !this.paused) {
      const instant = delta / dt
      // Exponential moving average: reacts quickly to a new rate but smooths
      // bursty chunk arrival; decays to 0 when no bytes arrive.
      this.speedBps = delta > 0 ? this.speedBps * 0.55 + instant * 0.45 : this.speedBps * 0.4
      if (this.speedBps < 512) this.speedBps = 0
    } else {
      this.speedBps = 0
    }
    this.lastSampleAt = now
    this.lastSampleBytes = received
    if (silent) return
    if (this.running && !this.paused && now - this.diagLastAt >= DIAG_PROGRESS_INTERVAL_MS) {
      this.diagLastAt = now
      downloadDebugLog(
        `[DownloadDiag] segmented progress host=${hostOf(this.url)} activeSegments=${this.active} segments=${this.segments.length} received=${received}/${this.totalBytes} speed=${(this.speedBps / (1024 * 1024)).toFixed(2)} MB/s`
      )
    }
    this.onProgress?.({
      receivedBytes: received,
      totalBytes: this.totalBytes,
      speedBps: this.speedBps,
      activeSegments: this.active,
      segmentCount: this.segments.length
    })
  }

  /** Starts workers up to the concurrency limit for unfinished segments. */
  private pump(runId: number): void {
    if (!this.isRunActive(runId)) return
    const pending = this.segments.filter((s) => s.done < s.end - s.start + 1)
    if (pending.length === 0) {
      this.checkComplete(runId)
      return
    }
    for (const seg of pending) {
      if (this.active >= this.concurrency) break
      if (this.workers.has(seg.index) || this.attempts.has(seg.index)) continue
      this.active++
      if (this.active > this.peakActive) this.peakActive = this.active
      this.workers.set(seg.index, { runId, index: seg.index })
      void this.runSegment(seg, runId)
        .catch((err: unknown) => {
          if (runId !== this.runId) return
          if (
            err instanceof RangeRejectedError &&
            err.restartable &&
            this.rangeRestarts < MAX_RANGE_RESTARTS
          ) {
            this.restartFromZero(err)
            return
          }
          this.fail(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          // A worker of an older run must never release a newer run's slot.
          if (runId !== this.runId) return
          this.workers.delete(seg.index)
          this.active = Math.max(0, this.active - 1)
          this.pump(runId)
        })
    }
  }

  /**
   * Clean fallback when the server refuses to continue a range (200 instead of
   * 206, 412 If-Range mismatch, 416, or a moved Content-Range): stop every
   * worker of this run, wipe the part folder and start again from byte 0.
   */
  private restartFromZero(reason: RangeRejectedError): void {
    if (!this.running || this.paused || this.aborted || this.finished) return
    this.rangeRestarts += 1
    console.warn(
      `[Downloader] Server rejected range resume (${reason.message}); restarting the download from byte 0`
    )
    // Invalidate the run and tear down every worker/attempt before touching files.
    this.abortInFlight()
    if (reason.status === 412) {
      // The validator no longer matches the file: stop sending If-Range.
      this.etag = null
      this.lastModified = null
    }
    const runId = ++this.runId
    this.lastSampleAt = Date.now()
    this.lastSampleBytes = 0
    this.speedBps = 0
    this.startedAt = this.lastSampleAt
    this.diagLastAt = this.lastSampleAt
    this.peakActive = 0
    downloadDebugLog(
      `[DownloadDiag] segmented restart-from-zero host=${hostOf(this.url)} reason="${reason.message}"`
    )
    void (async () => {
      await this.waitForClosing()
      if (!this.isRunActive(runId)) return
      try {
        this.resetParts()
      } catch (err) {
        if (runId === this.runId) this.fail(err instanceof Error ? err.message : String(err))
        return
      }
      this.pump(runId)
    })()
  }

  /**
   * Brings in-memory segment offsets in line with what is actually on disk
   * before a (re)start or after a pause: each segment counts exactly the bytes
   * in its own part file (a missing file is 0, an oversized one is discarded).
   * Finished segments keep their full part file and are skipped by the pump.
   */
  private reconcileSegments(): void {
    if (this.segments.length === 0) {
      this.resetParts()
      return
    }
    for (const seg of this.segments) seg.done = this.partSize(seg)
  }

  /**
   * One worker: drives its segment to completion through attempts. Each
   * attempt owns a fresh write stream and a fresh AbortController, and is ended
   * (and its fd awaited) before the next one starts. A worker whose run has
   * been superseded exits without touching shared state or reporting anything.
   */
  private async runSegment(seg: Segment, runId: number): Promise<void> {
    const length = seg.end - seg.start + 1
    for (let attempt = 0; attempt < MAX_SEGMENT_ATTEMPTS; attempt++) {
      if (!this.isRunActive(runId)) return
      if (seg.done >= length) break
      let att: SegmentAttempt | null = null
      let failure: Error | null = null
      try {
        att = this.createAttempt(seg, runId)
        if (!att) {
          // The part file on disk already holds the whole segment.
          if (seg.done >= length) break
          throw new Error('segment part file could not be opened')
        }
        await this.fetchSegmentOnce(att)
        if (seg.done < length) {
          // Stream ended early: the next attempt continues from the part file.
          failure = new Error('Connection closed before the segment finished')
        }
      } catch (err) {
        if (att && !att.active && !this.isRunActive(runId)) return
        failure = err instanceof Error ? err : new Error(String(err))
      } finally {
        // Always tear the attempt down (detach listeners, destroy request and
        // response, close its writer) and wait for the fd before retrying.
        if (att) {
          this.endAttempt(att, failure ?? undefined)
          await att.closed
        }
      }
      if (!this.isRunActive(runId)) return
      if (seg.done >= length) break
      if (!failure) continue
      if (failure instanceof RangeRejectedError) throw failure
      if (failure instanceof SegmentResetError) {
        // 200 OK instead of 206 for a resumed segment: discard only this
        // segment's part and fetch it again from its own start.
        console.warn(`[Downloader] ${failure.message}; restarting segment ${seg.index + 1} from 0`)
        seg.done = 0
        try {
          rmSync(this.segmentFile(seg.index), { force: true })
        } catch {
          // ignore
        }
        continue
      }
      const message = failure.message
      if (attempt >= MAX_SEGMENT_ATTEMPTS - 1) {
        throw new Error(`segment ${seg.index + 1}/${this.segments.length}: ${message}`)
      }
      console.warn(
        `[Downloader] Segment ${seg.index + 1} attempt ${attempt + 1} failed (${message}); retrying`
      )
      await this.wait(RETRY_BASE_DELAY_MS * Math.pow(2, attempt))
    }
    if (!this.isRunActive(runId)) return
    if (seg.done >= length) {
      this.emitProgress()
      this.checkComplete(runId)
    }
  }

  /**
   * Registers a new attempt for a segment with its own AbortController and a
   * fresh append stream (`flags: 'a'`) on the segment's own part file. Before
   * opening, the verified byte count is re-read from the file size on disk, so
   * the Range request continues at `seg.start + partSize` and append mode can
   * only add bytes after that prefix — never overwrite or truncate it.
   * Returns null when the part file already holds the complete segment.
   */
  private createAttempt(seg: Segment, runId: number): SegmentAttempt | null {
    seg.done = this.partSize(seg)
    const length = seg.end - seg.start + 1
    if (seg.done >= length) return null
    let markClosed!: () => void
    const closed = new Promise<void>((resolve) => {
      let settled = false
      markClosed = () => {
        if (settled) return
        settled = true
        resolve()
      }
    })
    const writer = createWriteStream(this.segmentFile(seg.index), { flags: 'a' })
    const att: SegmentAttempt = {
      seg,
      runId,
      active: true,
      controller: new AbortController(),
      reqs: new Set(),
      res: null,
      writer,
      finish: null,
      detach: null,
      closed,
      markClosed
    }
    writer.on('error', (err) => {
      // A stream destroyed while a write was queued reports the queued write's
      // error after teardown: that is expected and the attempt is already over.
      if (!att.active) return
      console.warn(`[Downloader] Segment ${seg.index + 1} writer error:`, err)
      // A broken stream ends this attempt; the worker retries with a fresh one.
      {
        try {
          att.finish?.(err instanceof Error ? err : new Error(String(err)))
        } catch {
          // ignore
        }
      }
    })
    this.attempts.set(seg.index, att)
    return att
  }

  /**
   * One HTTP request for the remaining bytes of a segment (up to `end`).
   * Everything here is scoped to `att`: the promise settles at most once and
   * only while the attempt is active in the current run. When the attempt is
   * ended, all listeners are detached and the socket destroyed, so late
   * data/end/error events can never write to or close a stream they no longer
   * own.
   */
  private fetchSegmentOnce(att: SegmentAttempt): Promise<void> {
    const seg = att.seg
    return new Promise<void>((resolve, reject) => {
      const runId = att.runId
      if (!att.active || !this.isRunActive(runId)) {
        reject(new CancelledError())
        return
      }
      const from = seg.start + seg.done
      const to = seg.end
      const length = seg.end - seg.start + 1
      const headers: Record<string, string> = { ...this.headers }
      for (const key of Object.keys(headers)) {
        const lower = key.toLowerCase()
        if (lower === 'range' || lower === 'accept-encoding') delete headers[key]
      }
      headers['Accept-Encoding'] = 'identity'
      headers['Range'] = `bytes=${from}-${to}`
      if (this.etag) headers['If-Range'] = this.etag
      else if (this.lastModified) headers['If-Range'] = this.lastModified

      let done = false
      let endSeen = false
      /** Chunks handed to the writer whose write callbacks have not fired yet. */
      let pendingWrites = 0
      /** Bytes in those pending writes, reserved against the segment length. */
      let inFlightBytes = 0
      /** True while the response is paused waiting for the writer to drain. */
      let waitingDrain = false
      /** Leading body bytes to skip when a 200 response starts at byte 0. */
      let discard = 0

      const finish = (err?: Error): void => {
        if (done) return
        done = true
        if (att.finish === finish) att.finish = null
        // Detach first: from now on nothing on this response can reach us.
        try {
          att.detach?.()
        } catch {
          // ignore
        }
        const res = att.res
        att.res = null
        // Always release the socket: either the segment is complete (stop
        // reading leftover bytes) or the attempt failed and will be torn down.
        if (res) {
          try {
            res.destroy()
          } catch {
            // ignore
          }
        }
        if (err) reject(err)
        else resolve()
      }
      att.finish = finish

      requestFollowing(this.url, {
        headers,
        method: 'GET',
        timeoutMs: REQUEST_TIMEOUT_MS,
        signal: att.controller.signal,
        onRequest: (req) => {
          if (!att.active || done) {
            try {
              req.destroy(new CancelledError())
            } catch {
              // ignore
            }
            return
          }
          att.reqs.add(req)
        },
        onRelease: (req) => {
          att.reqs.delete(req)
        }
      })
        .then(({ res, crossOrigin }) => {
          const status = res.statusCode || 0
          // The attempt may have been invalidated while headers were in flight.
          if (!att.active || done || !this.isRunActive(runId)) {
            try {
              res.destroy()
            } catch {
              // ignore
            }
            finish(new CancelledError())
            return
          }
          if (crossOrigin) {
            try {
              res.destroy()
            } catch {
              // ignore
            }
            finish(new Error('download redirected to another origin'))
            return
          }
          // A 200 answer to a mid-segment resume means the server ignored the
          // Range header: this segment cannot be continued, so its worker
          // discards only this segment's part and starts that segment from 0.
          // A 200 for a range that already starts at the segment's own offset
          // (done === 0, or segment 0) is the full file: skip the bytes before
          // the segment start and consume this segment's bytes from the body.
          if (status === 200 && from > seg.start) {
            try {
              res.destroy()
            } catch {
              // ignore
            }
            finish(new SegmentResetError('the server ignored the Range header (answered 200)'))
            return
          }
          const fullBody = status === 200
          if (fullBody) {
            discard = seg.start
          } else if (status === 412 || status === 416) {
            try {
              res.destroy()
            } catch {
              // ignore
            }
            const why =
              status === 412
                ? 'the file changed on the server (If-Range check failed)'
                : `the requested range ${from}-${to} is not satisfiable (416)`
            // A validator miss is always worth one clean restart; a lost range
            // only when we were resuming mid-segment (bytes before `from` are
            // already on disk and would be lost by a different layout).
            const restartable = status === 412 || from > seg.start
            finish(new RangeRejectedError(why, restartable, status))
            return
          }
          if (status !== 206 && !fullBody) {
            try {
              res.destroy()
            } catch {
              // ignore
            }
            finish(new Error(`server answered ${status} to a range request`))
            return
          }
          const rangeHeader = status === 206 ? headerValue(res.headers, 'content-range') : undefined
          const rangeStart = parseContentRangeStart(rangeHeader)
          const rangeTotal = parseContentRangeTotal(rangeHeader)
          if (rangeStart !== null && rangeStart !== from) {
            try {
              res.destroy()
            } catch {
              // ignore
            }
            finish(
              new RangeRejectedError(
                `server sent bytes from ${rangeStart}, expected ${from}`,
                from > seg.start,
                206
              )
            )
            return
          }
          if (rangeTotal !== null && rangeTotal !== this.totalBytes) {
            try {
              res.destroy()
            } catch {
              // ignore
            }
            finish(
              new RangeRejectedError(
                `the file size changed on the server (${rangeTotal} bytes, expected ${this.totalBytes})`,
                false,
                206
              )
            )
            return
          }

          att.res = res
          const attemptWriter = att.writer
          const onDrain = (): void => {
            waitingDrain = false
            if (done || !att.active || !this.isRunActive(runId)) return
            try {
              res.resume()
            } catch {
              // ignore
            }
          }
          attemptWriter?.on('drain', onDrain)

          const onData = (chunk: Buffer): void => {
            if (done) return
            if (!att.active || !this.isRunActive(runId)) {
              finish(new CancelledError())
              return
            }
            let data = chunk
            if (discard > 0) {
              // Body of a 200 reply: the bytes before this segment's start are
              // not ours. Dropping them costs nothing (no pause, no write).
              if (data.length <= discard) {
                discard -= data.length
                return
              }
              data = data.subarray(discard)
              discard = 0
            }
            const remaining = length - seg.done - inFlightBytes
            if (remaining <= 0) {
              // Every byte of this segment is already queued or written: ignore
              // any extra body bytes and let the pending writes settle 'end'.
              return
            }
            const slice = data.length > remaining ? data.subarray(0, remaining) : data
            const writer = att.writer
            // Never write to a stream that is gone, ending, or belongs to a
            // superseded attempt or run.
            if (
              !writer ||
              writer !== att.writer ||
              writer.destroyed ||
              writer.writableEnded ||
              writer.closed
            ) {
              finish(new Error('segment writer is no longer available'))
              return
            }
            const sliceLength = slice.length
            pendingWrites += 1
            inFlightBytes += sliceLength
            let settled = false
            const onWritten = (werr?: Error | null): void => {
              if (settled) return
              settled = true
              pendingWrites -= 1
              inFlightBytes -= sliceLength
              if (done) return
              if (werr) {
                finish(
                  !att.active || !this.isRunActive(runId) || att.writer !== writer
                    ? new CancelledError()
                    : werr instanceof Error
                      ? werr
                      : new Error(String(werr))
                )
                return
              }
              // A write that completes after the attempt or run was invalidated
              // must not advance the shared offset: the next attempt re-reads
              // the exact byte count from the part file's size on disk.
              if (!att.active || !this.isRunActive(runId) || att.writer !== writer) {
                finish(new CancelledError())
                return
              }
              seg.done += sliceLength
              if (seg.done >= length) {
                finish()
                return
              }
              if (endSeen && pendingWrites === 0) {
                finish()
                return
              }
            }
            try {
              const ok = writer.write(slice, onWritten)
              // Standard stream backpressure: pause the response only when the
              // writer's buffer is full, and resume when it drains. Chunks no
              // longer wait for the previous chunk's write callback.
              if (!ok && !waitingDrain) {
                waitingDrain = true
                res.pause()
              }
            } catch (err) {
              // write() throws synchronously once the stream is destroyed.
              onWritten(err instanceof Error ? err : new Error(String(err)))
            }
          }
          const onEnd = (): void => {
            // 'end' can arrive while chunks are still queued to the writer: let
            // the pending writes settle first, then finish (the worker retries
            // from the new offset if the segment is still short).
            endSeen = true
            if (pendingWrites === 0) finish()
          }
          const onError = (err: Error): void =>
            finish(err instanceof Error ? err : new Error(String(err)))
          const onAborted = (): void => finish(new Error('connection aborted'))
          const onClose = (): void => {
            if (done) return
            // Node emits 'close' right after 'end' once the response is
            // complete, possibly while queued writes are still flushing to
            // disk. Completion is decided by onEnd/write callbacks in that case;
            // only a close without 'end' is a premature disconnect.
            if (endSeen) return
            finish(new Error('connection closed before the segment finished'))
          }
          att.detach = (): void => {
            res.removeListener('data', onData)
            res.removeListener('end', onEnd)
            res.removeListener('aborted', onAborted)
            res.removeListener('close', onClose)
            res.removeListener('error', onError)
            attemptWriter?.removeListener('drain', onDrain)
            // Keep a no-op handler: a reset during teardown must never surface
            // as an uncaught 'error' event.
            res.on('error', () => {})
          }
          res.on('data', onData)
          res.on('end', onEnd)
          res.on('error', onError)
          res.on('aborted', onAborted)
          res.on('close', onClose)
        })
        .catch((err: unknown) => {
          if (!att.active || done || !this.isRunActive(runId)) finish(new CancelledError())
          else finish(err instanceof Error ? err : new Error(String(err)))
        })
    })
  }

  private fail(message: string): void {
    if (this.finished || this.aborted) return
    this.finished = true
    this.running = false
    this.active = 0
    this.stopTimer()
    // The layout metadata is enough: segment progress is the part-file sizes.
    this.persistMeta()
    // Invalidate the epoch and tear down every attempt and worker so sibling
    // segments release their sockets and file handles.
    this.runId += 1
    for (const att of [...this.attempts.values()]) {
      this.endAttempt(att, new Error('transfer failed'))
    }
    this.attempts.clear()
    this.workers.clear()
    this.wakeWaiters()
    downloadDebugLog(
      `[DownloadDiag] segmented interrupted host=${hostOf(this.url)} segments=${this.segments.length} peakActiveSegments=${this.peakActive} received=${this.receivedBytes}/${this.totalBytes} error="${message}"`
    )
    this.onStateChange?.('interrupted', { error: message })
  }

  private checkComplete(runId: number): void {
    if (!this.isRunActive(runId)) return
    if (this.segments.some((s) => s.done < s.end - s.start + 1)) return
    // Completion is finalized asynchronously: wait until every worker of every
    // run has released its file handle (the last segment's write stream may
    // still be closing even though all bytes landed), verify each part file's
    // size against its segment, then assemble the parts in order into a temp
    // file and atomically rename it into place. Several calls may race here;
    // the first one to finish bumps runId, which makes the others no-ops.
    void (async () => {
      await this.waitForClosing()
      if (!this.isRunActive(runId)) return
      this.reconcileSegments()
      if (this.segments.some((s) => s.done < s.end - s.start + 1)) {
        // A part file went missing or shrank: continue from what is on disk.
        this.pump(runId)
        return
      }
      this.finished = true
      this.running = false
      this.runId += 1
      this.active = 0
      this.workers.clear()
      this.stopTimer()
      const assembled = join(this.partDir, 'assembled')
      try {
        const size = await assembleSegmentFiles(
          this.segments.map((s) => this.segmentFile(s.index)),
          assembled
        )
        if (size !== this.totalBytes) {
          throw new Error(`assembled file is ${size} bytes, expected ${this.totalBytes}`)
        }
        // Atomic on the same volume: the target only appears once complete.
        renameSync(assembled, this.finalPath)
        rmSync(this.partDir, { recursive: true, force: true })
      } catch (err) {
        try {
          rmSync(assembled, { force: true })
        } catch {
          // ignore
        }
        this.finished = false
        this.fail(err instanceof Error ? err.message : String(err))
        return
      }
      this.speedBps = 0
      const elapsedMs = this.startedAt > 0 ? Date.now() - this.startedAt : 0
      downloadDebugLog(
        `[DownloadDiag] segmented completed host=${hostOf(this.url)} segments=${this.segments.length} activeSegments=0 peakActiveSegments=${this.peakActive} bytes=${this.totalBytes} elapsed=${(elapsedMs / 1000).toFixed(2)}s throughput=${formatRate(this.totalBytes, elapsedMs)}`
      )
      this.onProgress?.({
        receivedBytes: this.totalBytes,
        totalBytes: this.totalBytes,
        speedBps: 0,
        activeSegments: 0,
        segmentCount: this.segments.length
      })
      this.onStateChange?.('completed')
    })()
  }
}

/** Removes a leftover part folder for a target path (used when entries are removed). */
export function removePartFolder(finalPath: string): void {
  if (!finalPath) return
  try {
    rmSync(`${finalPath}${PART_DIR_SUFFIX}`, { recursive: true, force: true })
  } catch {
    // ignore
  }
}

/** True when a path has segment scratch data on disk (for Retry diagnostics). */
export function hasPartFolder(finalPath: string): boolean {
  return Boolean(finalPath) && existsSync(`${finalPath}${PART_DIR_SUFFIX}`)
}

/** Builds a non-colliding sibling filename when a rename target is taken. */
export function withSuffix(path: string, suffix: number): string {
  const m = path.match(/^(.*?)(\.[^./\\]+)?$/)
  const stem = m?.[1] ?? path
  const ext = m?.[2] ?? ''
  return `${stem} (${suffix})${ext}`
}
