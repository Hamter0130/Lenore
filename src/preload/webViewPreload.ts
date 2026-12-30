import { contextBridge, ipcRenderer } from 'electron'
import { shortcutActionFor, shortcutInputFromEvent } from '../shared/shortcuts'
import { applyGoogleSignInCompatFromShieldConfig } from './googleSignInCompat'

// Tab-level listeners and the media hook belong to the top document only. With
// nodeIntegrationInSubFrames enabled this same preload also runs in iframes
// (for the fingerprint guard below), where page-level relays must stay quiet.
if (process.isMainFrame) {

// First-paint acknowledgement for a new page view's temporary dark pre-paint
// base. Chromium's paint timing entry fires right after the first rendered
// frame (even while slow subresources are still loading); a double
// requestAnimationFrame after load is the fallback when paint timing is
// unavailable. Main ignores stale documents and leaves hidden views on the
// dark base until they become visible and paint.
{
  let reported = false
  const reportPainted = (): void => {
    if (reported) return
    reported = true
    try {
      ipcRenderer.send('lenore:webview-page-painted', { href: location.href })
    } catch {
      // preload may be torn down with its document
    }
  }
  const scheduleFirstPaint = (): void => {
    requestAnimationFrame(() => requestAnimationFrame(reportPainted))
  }
  try {
    const paintObserver = new PerformanceObserver((list) => {
      if (list.getEntries().some((entry) => entry.name === 'first-paint')) {
        paintObserver.disconnect()
        reportPainted()
      }
    })
    paintObserver.observe({ type: 'paint', buffered: true })
  } catch {
    // Fall through to the load/rAF fallback.
  }
  if (document.readyState === 'complete') scheduleFirstPaint()
  else window.addEventListener('load', scheduleFirstPaint, { once: true })
}

// Sandboxed preload for external web pages:
// Exposes ZERO globals to window. Only relays Shift+Click (Peek) and browser shell shortcuts.
window.addEventListener(
  'click',
  (event) => {
    if (!event.shiftKey || event.button !== 0) return
    const target = event.target as HTMLElement | null
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!anchor || !anchor.href) return
    if (anchor.href.startsWith('http://') || anchor.href.startsWith('https://')) {
      event.preventDefault()
      event.stopPropagation()
      ipcRenderer.send('lenore:webview-peek', anchor.href)
    }
  },
  true
)

// Certificate interstitial buttons ("Go back to safety" / "Proceed ... (unsafe)").
// The main process only accepts these while the sender is actually showing
// the interstitial it generated for that tab (see BrowserEngine.handleCertAction).
window.addEventListener(
  'click',
  (event) => {
    const target = event.target as HTMLElement | null
    const button = target?.closest?.('[data-lenore-cert-action]') as HTMLElement | null
    if (!button) return
    const action = button.getAttribute('data-lenore-cert-action')
    if (action !== 'back' && action !== 'proceed') return
    event.preventDefault()
    event.stopPropagation()
    ipcRenderer.send('lenore:cert-action', action)
  },
  true
)

window.addEventListener(
  'keydown',
  (event) => {
    // Only real user key presses may drive browser shortcuts; scripted
    // dispatchEvent / synthetic KeyboardEvent objects are never relayed.
    if (!event.isTrusted) return
    // Same table as the shell's before-input-event handler; the main process
    // decides whether the key was consumed (Escape is relayed but never
    // suppressed so the page keeps its native Escape).
    const action = shortcutActionFor(shortcutInputFromEvent(event))
    if (!action) return
    // DevTools is owned by main's before-input-event (F12 / Ctrl+Shift+I);
    // pages must never trigger the DevTools relay.
    if (action === 'devtools') return
    if (action !== 'escape') event.preventDefault()
    ipcRenderer.send('lenore:webview-shortcut', action)
  },
  true
)

// A split-view divider drag ends wherever the mouse button is released, which
// is usually over a page (the shell DOM never sees that mouseup).
window.addEventListener(
  'mouseup',
  (event) => {
    if (event.button === 0) ipcRenderer.send('lenore:split-drag-end')
  },
  true
)

// ---------------------------------------------------------------------------
// Sidebar media controller bridge
// ---------------------------------------------------------------------------
// The page-side hook runs in the page's MAIN world (installed synchronously by
// the preload, before page scripts run) so it can see the page's own
// MediaSession metadata and action handlers. Reports/commands cross worlds as
// JSON strings on DOM CustomEvents; the isolated preload relays them over IPC.
const MEDIA_REPORT_EVENT = '__lenore_media_report__'
const MEDIA_COMMAND_EVENT = '__lenore_media_command__'

/**
 * Runs in the page's main world. Must be fully self-contained: it is
 * serialized and evaluated in another JavaScript world.
 */
function installPageMediaHook(): void {
  const w = window as unknown as Record<string, unknown>
  if (w.__lenoreMediaHook) return
  w.__lenoreMediaHook = true

  // NOTE: this function is serialized and evaluated in the page's MAIN world,
  // so every value it uses must be defined inside it (no outer constants).
  const reportEvent = '__lenore_media_report__'
  const commandEvent = '__lenore_media_command__'

  type ActionHandler = (details?: Record<string, unknown>) => void
  const handlers: Record<string, ActionHandler> = {}

  const setRecordedHandler = (action: string, handler: unknown): void => {
    if (typeof handler === 'function') handlers[action] = handler as ActionHandler
    else delete handlers[action]
  }

  // MediaSession interception: record action handlers, capture position state
  // (setPositionState has no getter) and report immediately on metadata /
  // playbackState / seek updates. This keeps the sidebar accurate even when a
  // page keeps its media element off-DOM or exposes duration as 0/Infinity.
  let positionState: {
    duration: number
    playbackRate: number
    position: number
    at: number
  } | null = null
  let notifyChange: (delay: number) => void = () => {}

  try {
    const nav = navigator as unknown as { mediaSession?: Record<string, unknown> }
    const ms = nav.mediaSession as unknown
    const proto = ms ? (Object.getPrototypeOf(ms) as Record<string, unknown> | null) : null
    if (proto) {
      // Record handlers without replacing the page's own registrations.
      const originalSetAction = proto.setActionHandler
      if (typeof originalSetAction === 'function') {
        proto.setActionHandler = function (this: unknown, action: string, handler: unknown) {
          try {
            setRecordedHandler(action, handler)
          } catch {
            // ignore
          }
          return (originalSetAction as (...a: unknown[]) => unknown).call(this, action, handler)
        }
      }
      const originalSetPosition = proto.setPositionState
      if (typeof originalSetPosition === 'function') {
        proto.setPositionState = function (this: unknown, state?: Record<string, unknown>) {
          try {
            if (state && typeof state === 'object') {
              const d = Number(state.duration)
              const p = Number(state.position)
              const r = Number(state.playbackRate)
              if (Number.isFinite(d) && d >= 0) {
                positionState = {
                  duration: d,
                  playbackRate: Number.isFinite(r) && r > 0 ? r : 1,
                  position: Number.isFinite(p) ? Math.max(0, d > 0 ? Math.min(d, p) : p) : 0,
                  at: Date.now()
                }
                notifyChange(0)
              }
            }
          } catch {
            // ignore
          }
          return (originalSetPosition as (...a: unknown[]) => unknown).apply(
            this,
            arguments as unknown as unknown[]
          )
        }
      }
      const wrapAccessor = (prop: string, afterSet: () => void): void => {
        try {
          const desc = Object.getOwnPropertyDescriptor(proto, prop)
          if (!desc || typeof desc.set !== 'function' || !desc.configurable) return
          const originalSet = desc.set
          Object.defineProperty(proto, prop, {
            configurable: true,
            enumerable: desc.enumerable,
            get: desc.get,
            set: function (this: unknown, value: unknown) {
              originalSet.call(this, value)
              try {
                afterSet()
              } catch {
                // ignore
              }
            }
          })
        } catch {
          // ignore
        }
      }
      wrapAccessor('metadata', () => notifyChange(0))
      wrapAccessor('playbackState', () => notifyChange(0))
    }
  } catch {
    // Older runtimes without MediaSession keep the element-only tracking.
  }

  // Track media elements the page creates off-DOM (new Audio(), createElement)
  // in addition to document.querySelectorAll: some players never append their
  // audio element to the document.
  const knownMedia: HTMLMediaElement[] = []
  const rememberMedia = (el: unknown): void => {
    if (!(el instanceof HTMLMediaElement)) return
    for (let i = 0; i < knownMedia.length; i++) if (knownMedia[i] === el) return
    if (knownMedia.length >= 64) knownMedia.shift()
    knownMedia.push(el)
  }
  try {
    const docProto = Document.prototype as unknown as {
      createElement: (this: Document, tagName: string, options?: ElementCreationOptions) => Element
      __lenoreMediaCreatePatched?: boolean
    }
    if (!docProto.__lenoreMediaCreatePatched) {
      docProto.__lenoreMediaCreatePatched = true
      const originalCreate = docProto.createElement
      docProto.createElement = function (
        this: Document,
        name: string,
        options?: ElementCreationOptions
      ) {
        const el = originalCreate.call(this, name, options)
        try {
          rememberMedia(el)
        } catch {
          // ignore
        }
        return el
      }
    }
    const OriginalAudio = window.Audio
    if (
      typeof OriginalAudio === 'function' &&
      !(OriginalAudio as unknown as { __lenoreWrapped?: boolean }).__lenoreWrapped
    ) {
      const WrappedAudio = function (this: unknown, src?: string) {
        const el = new OriginalAudio(src)
        try {
          rememberMedia(el)
        } catch {
          // ignore
        }
        return el
      } as unknown as typeof Audio
      WrappedAudio.prototype = OriginalAudio.prototype
      try {
        Object.setPrototypeOf(WrappedAudio, OriginalAudio)
      } catch {
        // ignore
      }
      ;(WrappedAudio as unknown as { __lenoreWrapped?: boolean }).__lenoreWrapped = true
      window.Audio = WrappedAudio
    }
  } catch {
    // ignore
  }

  let activeMedia: HTMLMediaElement | null = null

  const collectMedia = (): HTMLMediaElement[] => {
    const out: HTMLMediaElement[] = []
    const seen = new Set<HTMLMediaElement>()
    const add = (el: unknown): void => {
      if (!(el instanceof HTMLMediaElement) || seen.has(el)) return
      seen.add(el)
      out.push(el)
    }
    try {
      document.querySelectorAll('video, audio').forEach(add)
    } catch {
      // ignore
    }
    for (let i = 0; i < knownMedia.length; i++) add(knownMedia[i])
    return out
  }

  /** Audibly playing element, else the element the user last played (paused). */
  const pickMedia = (): HTMLMediaElement | null => {
    const all = collectMedia()
    const playing = all.filter(
      (m) => !m.paused && !m.ended && m.readyState >= 2 && !m.muted && m.volume > 0
    )
    if (playing.length) {
      if (activeMedia && playing.includes(activeMedia)) return activeMedia
      // Prefer a real video/audio over tiny or hidden players.
      const visible = playing.filter((m) => {
        const r = m.getBoundingClientRect()
        return r.width > 0 && r.height > 0
      })
      return visible[0] || playing[0]
    }
    if (activeMedia && all.includes(activeMedia) && !activeMedia.ended) return activeMedia
    return null
  }

  const artworkEntries = (meta: unknown): Array<{ src: string; sizes: string }> => {
    const art = (meta as { artwork?: unknown } | null)?.artwork
    if (!Array.isArray(art)) return []
    const out: Array<{ src: string; sizes: string }> = []
    for (const item of art) {
      const src = typeof (item as { src?: unknown })?.src === 'string' ? String((item as { src: string }).src).trim() : ''
      if (!src || src.length > 900_000) continue
      const sizes = typeof (item as { sizes?: unknown })?.sizes === 'string' ? String((item as { sizes: string }).sizes) : ''
      out.push({ src, sizes })
      if (out.length >= 16) break
    }
    return out
  }

  const artworkOf = (meta: unknown): string => {
    const scored = artworkEntries(meta).map((a) => {
      const m = a.sizes.match(/(\d+)\s*x\s*(\d+)/i)
      const px = m ? Math.max(parseInt(m[1], 10) || 0, parseInt(m[2], 10) || 0) : 0
      return { src: a.src, px }
    })
    if (!scored.length) return ''
    // Best size for the sidebar tile: smallest >= 256px, else largest known.
    const enough = scored.filter((a) => a.px >= 256).sort((a, b) => a.px - b.px)
    if (enough.length) return enough[0].src
    const sized = scored.filter((a) => a.px > 0).sort((a, b) => b.px - a.px)
    return (sized[0] || scored[0]).src
  }

  // Blob artwork URLs only resolve inside the page, so inline them as data URLs.
  const blobArtwork = new Map<string, string>()

  const send = (payload: Record<string, unknown>): void => {
    try {
      window.dispatchEvent(
        new CustomEvent(reportEvent, { detail: JSON.stringify(payload) })
      )
    } catch {
      // ignore
    }
  }

  let lastKey = ''
  let lastPos = -1
  let lastSentAt = 0

  // Progress ticker for the sidebar bar. It only exists while media is
  // actually playing: pages without media (or paused media) cost zero timers.
  // Media events (play/timeupdate/pause/...) schedule their own reports.
  let tickerId: number | null = null
  const startTicker = (): void => {
    if (tickerId !== null) return
    tickerId = window.setInterval(() => report(), 650)
  }
  const stopTicker = (): void => {
    if (tickerId === null) return
    window.clearInterval(tickerId)
    tickerId = null
  }

  const report = (force = false): void => {
    const media = pickMedia()
    let ms: { metadata?: unknown; playbackState?: string } | null = null
    try {
      ms = (navigator as unknown as { mediaSession?: { metadata?: unknown; playbackState?: string } })
        .mediaSession || null
    } catch {
      ms = null
    }
    const meta = ms?.metadata || null
    const pageUrl = location.href
    const metaTitle = typeof (meta as { title?: unknown })?.title === 'string' ? (meta as { title: string }).title : ''
    const metaArtist = typeof (meta as { artist?: unknown })?.artist === 'string' ? (meta as { artist: string }).artist : ''
    const metaAlbum = typeof (meta as { album?: unknown })?.album === 'string' ? (meta as { album: string }).album : ''
    const rawArtwork = artworkEntries(meta)
    const hasMetaInfo = Boolean(metaTitle.trim() || metaArtist.trim() || metaAlbum.trim() || rawArtwork.length)
    const sessionPlaying = ms?.playbackState === 'playing'
    const sessionPaused = ms?.playbackState === 'paused'
    const mediaPlaying = Boolean(media && !media.paused && !media.ended)
    const playing = mediaPlaying || sessionPlaying

    // Nothing reported by a media element or MediaSession: page is idle.
    if (!media && !hasMetaInfo && !sessionPlaying && !sessionPaused) {
      stopTicker()
      if (lastKey !== '__empty__') {
        lastKey = '__empty__'
        lastPos = -1
        send({ hasMedia: false, pageUrl })
      }
      return
    }

    const docTitle = (document.title || '').trim()
    const host = location.hostname.replace(/^www\./i, '')
    const title = (metaTitle || docTitle || host || 'Playing media').trim()
    const artist = (metaArtist || (metaTitle ? host : '') || host).trim()

    // Duration/position: trust a media element with a real timeline; otherwise
    // use the latest MediaSession position state extrapolated while playing.
    // Spotify's MSE player exposes duration 0/Infinity on the element, so the
    // session position state is what turns the LIVE badge into a real bar.
    const elDuration =
      media && Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0
    const elPosition =
      media && Number.isFinite(media.currentTime) ? Math.max(0, media.currentTime) : null
    let psDuration = 0
    let psPosition: number | null = null
    let psRate = 0
    if (positionState) {
      const elapsed = playing
        ? Math.max(0, (Date.now() - positionState.at) / 1000) * positionState.playbackRate
        : 0
      psRate = positionState.playbackRate
      psDuration = positionState.duration > 0 ? positionState.duration : 0
      const rawPos = positionState.position + elapsed
      psPosition = psDuration > 0 ? Math.min(psDuration, Math.max(0, rawPos)) : Math.max(0, rawPos)
    }
    const duration = elDuration || psDuration
    let position: number
    if (elDuration > 0 && elPosition !== null) position = elPosition
    else if (psPosition !== null && (elPosition === null || psPosition > 0 || elPosition === 0)) position = psPosition
    else position = elPosition ?? 0
    if (duration > 0) position = Math.min(duration, position)
    const rate =
      media && Number.isFinite(media.playbackRate) && media.playbackRate > 0
        ? media.playbackRate
        : psRate > 0
          ? psRate
          : 1

    let artwork = artworkOf(meta)
    if (artwork.startsWith('blob:')) {
      const cached = blobArtwork.get(artwork)
      if (cached) {
        artwork = cached
      } else if (!blobArtwork.has(artwork)) {
        blobArtwork.set(artwork, '')
        const blobUrl = artwork
        try {
          fetch(blobUrl)
            .then((res) => res.blob())
            .then((blob) => {
              if (blob.size > 600 * 1024) return
              const reader = new FileReader()
              reader.onload = () => {
                const data = typeof reader.result === 'string' ? reader.result : ''
                if (data.startsWith('data:image/')) {
                  blobArtwork.set(blobUrl, data)
                  report(true)
                }
              }
              reader.readAsDataURL(blob)
            })
            .catch(() => {})
        } catch {
          // ignore
        }
        artwork = ''
      } else {
        artwork = ''
      }
    }

    const payload = {
      hasMedia: true,
      title,
      artist,
      album: metaAlbum,
      artworkUrl: artwork,
      artwork: rawArtwork,
      duration,
      position,
      paused: !playing,
      rate,
      canNext: typeof handlers.nexttrack === 'function',
      canPrev: typeof handlers.previoustrack === 'function',
      pageUrl,
      documentTitle: docTitle
    }
    const key = [
      payload.title,
      payload.artist,
      payload.album,
      payload.artworkUrl,
      payload.artwork.map((a) => a.src + ' ' + a.sizes).join(','),
      payload.duration,
      payload.paused,
      payload.canNext,
      payload.canPrev,
      pageUrl
    ].join('\u0001')
    if (payload.paused) stopTicker()
    else startTicker()
    const now = Date.now()
    const identityChanged = key !== lastKey
    if (!force && !identityChanged) {
      // Same track: only send progress updates (throttled by the ticker).
      if (payload.paused) return
      if (now - lastSentAt < 450 && Math.abs(position - lastPos) < 0.2) return
    }
    lastKey = key
    lastPos = position
    lastSentAt = now
    send(payload)
  }

  let reportTimer: number | null = null
  const scheduleReport = (delay: number): void => {
    if (reportTimer !== null) {
      if (delay > 0) return
      window.clearTimeout(reportTimer)
    }
    reportTimer = window.setTimeout(() => {
      reportTimer = null
      report()
    }, delay)
  }
  notifyChange = (delay: number): void => scheduleReport(delay)

  const onMediaEvent = (event: Event): void => {
    const target = event.target
    if (!(target instanceof HTMLMediaElement)) return
    if (event.type === 'play' || event.type === 'playing') {
      if (!target.muted && target.volume > 0) activeMedia = target
      scheduleReport(0)
    } else if (event.type === 'pause') {
      scheduleReport(60)
    } else if (event.type === 'ended') {
      if (activeMedia === target && !target.loop) activeMedia = null
      scheduleReport(60)
    } else if (event.type === 'emptied') {
      if (activeMedia === target) activeMedia = null
      scheduleReport(60)
    } else if (event.type === 'timeupdate') {
      scheduleReport(450)
    } else if (
      event.type === 'durationchange' ||
      event.type === 'loadedmetadata' ||
      event.type === 'seeked' ||
      event.type === 'ratechange' ||
      event.type === 'volumechange'
    ) {
      scheduleReport(80)
    }
  }

  for (const type of [
    'play',
    'playing',
    'pause',
    'ended',
    'emptied',
    'timeupdate',
    'durationchange',
    'loadedmetadata',
    'seeked',
    'ratechange',
    'volumechange'
  ]) {
    document.addEventListener(type, onMediaEvent, true)
  }

  window.addEventListener(commandEvent, (event: Event) => {
    const detail = (event as CustomEvent).detail
    if (typeof detail !== 'string') return
    let cmd: { action?: string; value?: number }
    try {
      cmd = JSON.parse(detail)
    } catch {
      return
    }
    const action = cmd?.action
    if (!action) return
    const media = pickMedia()
    let ms: { playbackState?: string } | null = null
    try {
      ms = (navigator as unknown as { mediaSession?: { playbackState?: string } }).mediaSession || null
    } catch {
      ms = null
    }
    const callAction = (name: string, arg?: Record<string, unknown>): boolean => {
      const fn = handlers[name]
      if (typeof fn !== 'function') return false
      try {
        fn(arg)
        return true
      } catch {
        return false
      }
    }
    if (action === 'play' || action === 'pause' || action === 'toggle') {
      const wantPlay =
        action === 'toggle'
          ? media
            ? media.paused || media.ended
            : ms?.playbackState !== 'playing'
          : action === 'play'
      if (wantPlay) {
        if (media) {
          try {
            const result = media.play()
            if (result && typeof (result as Promise<void>).catch === 'function') {
              ;(result as Promise<void>).catch(() => {})
            }
          } catch {
            // ignore
          }
        } else {
          callAction('play')
        }
      } else if (media) {
        try {
          media.pause()
        } catch {
          // ignore
        }
      } else {
        callAction('pause')
      }
    } else if (action === 'next') {
      callAction('nexttrack')
    } else if (action === 'prev') {
      callAction('previoustrack')
    } else if (action === 'seek') {
      const target = Number(cmd.value)
      if (!Number.isFinite(target)) return
      const max = media && Number.isFinite(media.duration) && media.duration > 0 ? media.duration : Infinity
      const clamped = Math.max(0, Math.min(target, max))
      if (media) {
        try {
          media.currentTime = clamped
        } catch {
          // ignore
        }
        callAction('seekto', { seekTime: clamped, fastSeek: false })
      } else {
        callAction('seekto', { seekTime: clamped, fastSeek: false })
      }
    } else {
      return
    }
    window.setTimeout(() => report(true), 120)
    window.setTimeout(() => report(true), 650)
  })

  // One initial probe; afterwards the event listeners and the playing-only
  // ticker above take over (no always-on timer in idle pages).
  window.setTimeout(() => report(true), 0)
}

try {
  contextBridge.executeInMainWorld({ func: installPageMediaHook })
} catch {
  // Older runtimes without executeInMainWorld simply get no media bar.
}

window.addEventListener(MEDIA_REPORT_EVENT, (event: Event) => {
  const detail = (event as CustomEvent).detail
  if (typeof detail !== 'string' || detail.length > 900_000) return
  try {
    const payload = JSON.parse(detail)
    if (payload && typeof payload === 'object') {
      ipcRenderer.send('lenore:media-report', payload)
    }
  } catch {
    // ignore malformed reports
  }
})

ipcRenderer.on('lenore:media-command', (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object') return
  try {
    window.dispatchEvent(
      new CustomEvent(MEDIA_COMMAND_EVENT, { detail: JSON.stringify(payload) })
    )
  } catch {
    // ignore
  }
})

// ---------------------------------------------------------------------------
// Password-manager autofill (phase 6): trusted field hints, login capture and
// the fill receiver. Top frame only (inside this process.isMainFrame block).
// Exposes ZERO globals; per-document tokens live only in this isolated world.
// ---------------------------------------------------------------------------
const VAULT_MAX_USERNAME_CHARS = 512
const VAULT_MAX_PASSWORD_CHARS = 4096
const VAULT_ACTIVATION_FALLBACK_MS = 5000
const VAULT_SUBMIT_GESTURE_MS = 1000
const VAULT_CAPTURE_COALESCE_MS = 150
const VAULT_FORM_GONE_MS = 500
const VAULT_FORM_GONE_POLL_MS = 100
const VAULT_FORM_GONE_WATCH_MAX_MS = 15000

// Never fall back to a non-cryptographic PRNG: predictable tokens would let
// page script guess the field/form handles that gate hints, capture and fill.
function vaultRandomToken(): string | null {
  const bytes = new Uint8Array(16)
  try {
    crypto.getRandomValues(bytes)
  } catch {
    return null
  }
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

const vaultFieldTokens = new Map<string, HTMLInputElement>()
const vaultFieldMeta = new WeakMap<HTMLInputElement, { fieldToken: string; scopeToken: string }>()
const vaultScopeTokens = new WeakMap<Element, string>()
const vaultHandledFillIds: string[] = []

function vaultTopHttps(): boolean {
  try {
    return window.top === window && location.protocol === 'https:'
  } catch {
    return false
  }
}

function vaultInClosedShadow(el: Element): boolean {
  try {
    let node: Node | null = el
    while (node) {
      if (node instanceof ShadowRoot) return node.mode === 'closed'
      node = node.parentNode
    }
  } catch {
    return true
  }
  return false
}

function vaultSearchTokens(raw: string | null | undefined): string[] {
  if (!raw) return []
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function vaultHasSearchToken(raw: string | null | undefined): boolean {
  return vaultSearchTokens(raw).some(
    (word) =>
      word === 'search' ||
      word.startsWith('search') ||
      word === 'query' ||
      word.startsWith('query')
  )
}

function vaultElementSearchAttrs(el: Element): boolean {
  return (
    vaultHasSearchToken(el.getAttribute('id')) ||
    vaultHasSearchToken(el.getAttribute('name')) ||
    vaultHasSearchToken(el.getAttribute('class')) ||
    vaultHasSearchToken(el.getAttribute('aria-label')) ||
    vaultHasSearchToken(el.getAttribute('placeholder')) ||
    vaultHasSearchToken(el.getAttribute('title'))
  )
}

function vaultFormLooksLikeSearch(form: HTMLFormElement): boolean {
  if (vaultHasSearchToken(form.getAttribute('action'))) return true
  if (vaultElementSearchAttrs(form)) return true
  const role = form.getAttribute('role')
  return Boolean(
    role && vaultSearchTokens(role).some((word) => word === 'search' || word === 'searchbox')
  )
}

function vaultInSearchLandmark(el: Element): boolean {
  let node: Element | null = el
  while (node && node !== document.documentElement) {
    if (node.tagName && node.tagName.toLowerCase() === 'search') return true
    const role = node.getAttribute('role')
    if (
      role &&
      vaultSearchTokens(role).some((word) => word === 'search' || word === 'searchbox')
    ) {
      return true
    }
    node = node.parentElement
  }
  return false
}

function vaultIsSearchControl(el: Element): boolean {
  try {
    if (vaultInSearchLandmark(el)) return true
    if (el instanceof HTMLFormElement && vaultFormLooksLikeSearch(el)) return true
    if (el instanceof HTMLInputElement) {
      if ((el.getAttribute('name') || '').trim().toLowerCase() === 'q') return true
      if (el.type === 'search') return true
      if ((el.getAttribute('enterkeyhint') || '').toLowerCase() === 'search') return true
      if ((el.getAttribute('inputmode') || '').trim().toLowerCase() === 'search') return true
      const role = (el.getAttribute('role') || '').trim().toLowerCase()
      if (role === 'searchbox' || role === 'search') return true
      if (el.form && vaultFormLooksLikeSearch(el.form)) return true
      if (el.labels) {
        for (const label of el.labels) {
          if (vaultHasSearchToken(label.textContent)) return true
        }
      }
    }
    if (vaultElementSearchAttrs(el)) return true
    if (el instanceof HTMLButtonElement) {
      return vaultHasSearchToken(el.textContent)
    }
    if (
      el instanceof HTMLInputElement &&
      (el.type === 'button' || el.type === 'submit' || el.type === 'image')
    ) {
      return vaultHasSearchToken(el.value)
    }
  } catch {
    return false
  }
  return false
}

function vaultKindOf(el: Element): 'username' | 'password' | null {
  if (!(el instanceof HTMLInputElement)) return null
  if (vaultInSearchLandmark(el)) return null
  const type = el.type
  if (type !== 'password' && type !== 'text' && type !== 'email' && type !== 'tel') return null
  // A password or text input whose own label/form/attributes read as search
  // is never a login field, even outside a <search>/role=search landmark.
  if (vaultIsSearchControl(el)) return null
  return type === 'password' ? 'password' : 'username'
}

function vaultIsVisible(el: HTMLInputElement): boolean {
  if (!el.isConnected) return false
  if (el.type === 'hidden') return false
  try {
    const rects = el.getClientRects()
    let any = false
    for (const rect of rects) {
      if (rect.width > 0 && rect.height > 0) {
        any = true
        break
      }
    }
    if (!any) return false
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return false
    }
    if (style.opacity !== '' && Number(style.opacity) === 0) return false
  } catch {
    return false
  }
  return true
}

function vaultAutocompleteHas(el: HTMLInputElement, token: string): boolean {
  const raw = el.getAttribute('autocomplete')
  if (!raw) return false
  return raw.toLowerCase().split(/\s+/).includes(token)
}

function vaultPasswordFieldsIn(scope: Element): HTMLInputElement[] {
  const out: HTMLInputElement[] = []
  const nodes = scope.querySelectorAll('input')
  for (const node of nodes) {
    if (
      node instanceof HTMLInputElement &&
      node.type === 'password' &&
      !vaultIsSearchControl(node)
    ) {
      out.push(node)
    }
  }
  return out
}

function vaultScopeOf(el: Element): Element {
  if (el instanceof HTMLInputElement || el instanceof HTMLButtonElement) {
    const form = el.form
    if (form) return form
  }
  let node: Element | null = el.parentElement
  while (node && node !== document.body && node !== document.documentElement) {
    const inputs = node.querySelectorAll('input').length
    const passwords = node.querySelectorAll('input[type="password"]').length
    if (passwords > 1) return node
    if (passwords > 0 && inputs >= 2) return node
    node = node.parentElement
  }
  return document.body ?? document.documentElement
}

function vaultScopeTokenFor(scope: Element): string | null {
  const existing = vaultScopeTokens.get(scope)
  if (existing) return existing
  const token = vaultRandomToken()
  if (!token) return null
  vaultScopeTokens.set(scope, token)
  return token
}

function vaultMetaFor(el: HTMLInputElement): { fieldToken: string; scopeToken: string } | null {
  let meta = vaultFieldMeta.get(el)
  if (!meta) {
    const fieldToken = vaultRandomToken()
    const scopeToken = vaultScopeTokenFor(vaultScopeOf(el))
    if (!fieldToken || !scopeToken) return null
    meta = { fieldToken, scopeToken }
    vaultFieldMeta.set(el, meta)
    vaultFieldTokens.set(meta.fieldToken, el)
    if (vaultFieldTokens.size > 256) {
      for (const [token, node] of vaultFieldTokens) {
        if (!node.isConnected) vaultFieldTokens.delete(token)
      }
    }
  }
  return meta
}

function vaultHintEligible(el: HTMLInputElement): 'username' | 'password' | null {
  const kind = vaultKindOf(el)
  if (!kind) return null
  if (el.disabled || el.readOnly) return null
  if (!vaultIsVisible(el)) return null
  if (vaultInClosedShadow(el)) return null
  const scope = vaultScopeOf(el)
  const passwords = vaultPasswordFieldsIn(scope)
  if (passwords.length >= 2) return null
  if (vaultAutocompleteHas(el, 'new-password')) return null
  for (const pw of passwords) {
    if (vaultAutocompleteHas(pw, 'new-password')) return null
  }
  return kind
}

let vaultFocused: { el: HTMLInputElement; token: string; kind: 'username' | 'password' } | null = null
let vaultSuggestionDismissed = false
let vaultSuggestionsOpen = false
let vaultSuggestionArmed = false
let vaultLastTrustedInput = 0

function vaultHasRecentActivation(): boolean {
  // Chromium hands a fresh top-level document transient user activation, so
  // the page's transient-activation flag is already set right after load (and
  // stays set for ~5 s) with no user interaction at all. Trusting it would let
  // page-load autofocus and scripted element.focus() open the overlay, so the
  // gate is the timestamp of a trusted pointer/key event in this document.
  return Date.now() - vaultLastTrustedInput <= VAULT_ACTIVATION_FALLBACK_MS
}

for (const type of ['pointerdown', 'mousedown', 'keydown', 'touchstart'] as const) {
  window.addEventListener(
    type,
    (event) => {
      if (event.isTrusted) vaultLastTrustedInput = Date.now()
    },
    true
  )
}

function vaultSendRect(el: HTMLInputElement, kind: 'username' | 'password', token: string): void {
  try {
    const rect = el.getBoundingClientRect()
    if (
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height)
    ) {
      return
    }
    ipcRenderer.send('lenore-page:field', {
      action: 'rect',
      kind,
      fieldToken: token,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    })
  } catch {
    // ignore
  }
}

function vaultReportFieldFocus(target: HTMLInputElement): void {
  if (!vaultTopHttps()) return
  const kind = vaultHintEligible(target)
  if (!kind) return
  if (!vaultHasRecentActivation()) return
  const meta = vaultMetaFor(target)
  if (!meta) return
  if (vaultFocused && vaultFocused.el !== target) {
    ipcRenderer.send('lenore-page:field', {
      action: 'blur',
      kind: vaultFocused.kind,
      fieldToken: vaultFocused.token
    })
  }
  vaultFocused = { el: target, token: meta.fieldToken, kind }
  vaultSuggestionDismissed = false
  vaultSuggestionArmed = false
  ipcRenderer.send('lenore-page:field', {
    action: 'focus',
    kind,
    fieldToken: meta.fieldToken
  })
  vaultSendRect(target, kind, meta.fieldToken)
}

window.addEventListener(
  'focusin',
  (event) => {
    if (!event.isTrusted) return
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    vaultReportFieldFocus(target)
  },
  true
)

// A page that autofocuses a login field fires its focusin before any user
// activation, so that hint is ignored. Clicking the already-focused field
// produces no new focusin; a real (trusted) primary click reports the same
// focus hint through the normal activation/top-frame checks. The controller
// still arms its overlay click guard for the resulting session.
window.addEventListener(
  'click',
  (event) => {
    if (!event.isTrusted) return
    if (event.button !== 0) return
    if (!vaultTopHttps()) return
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    if (document.activeElement !== target) return
    if (vaultFocused && vaultFocused.el === target) return
    vaultReportFieldFocus(target)
  },
  true
)

window.addEventListener(
  'focusout',
  (event) => {
    if (!event.isTrusted) return
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    if (!vaultFocused || vaultFocused.el !== target) return
    const { token, kind } = vaultFocused
    vaultFocused = null
    vaultSuggestionDismissed = false
    vaultSuggestionArmed = false
    ipcRenderer.send('lenore-page:field', { action: 'blur', kind, fieldToken: token })
  },
  true
)

window.addEventListener(
  'keydown',
  (event) => {
    if (!event.isTrusted) return
    if (!vaultFocused) return
    if (event.target !== vaultFocused.el) return
    if (event.key === 'Escape') {
      if (vaultSuggestionDismissed) return
      vaultSuggestionDismissed = true
      ipcRenderer.send('lenore-page:field', {
        action: 'dismiss',
        kind: vaultFocused.kind,
        fieldToken: vaultFocused.token
      })
      return
    }
    if (!vaultSuggestionsOpen || vaultSuggestionDismissed) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopImmediatePropagation()
      vaultSuggestionArmed = true
      ipcRenderer.send('lenore-page:field', {
        action: 'move',
        kind: vaultFocused.kind,
        fieldToken: vaultFocused.token,
        delta: event.key === 'ArrowDown' ? 1 : -1
      })
      return
    }
    // Plain Enter without arrow navigation must reach the page so a form can
    // submit normally; only an explicitly highlighted entry consumes Enter.
    if (!vaultSuggestionArmed) return
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.isComposing
    ) {
      event.preventDefault()
      event.stopImmediatePropagation()
      ipcRenderer.send('lenore-page:field', {
        action: 'accept',
        kind: vaultFocused.kind,
        fieldToken: vaultFocused.token
      })
    }
  },
  true
)

function vaultDismissSuggestion(reason: 'scroll' | 'resize' | 'blur'): void {
  if (!vaultFocused) return
  if (vaultSuggestionDismissed) return
  vaultSuggestionDismissed = true
  ipcRenderer.send('lenore-page:suggest-dismiss', { reason })
}

window.addEventListener('scroll', () => vaultDismissSuggestion('scroll'), true)
window.addEventListener('resize', () => vaultDismissSuggestion('resize'))
window.addEventListener('blur', () => vaultDismissSuggestion('blur'))

// --- login capture ---------------------------------------------------------

type VaultLoginSnapshot = {
  username: string
  password: string
  fieldToken: string
  formToken: string
  passwordEl: HTMLInputElement
}

type VaultPendingCapture = {
  timer: number
  snapshot: VaultLoginSnapshot
}

const vaultPendingCaptures = new Map<Element, VaultPendingCapture>()
// Chromium marks the submit event fired by a scripted form requestSubmit or
// button click as trusted, so a trusted submit alone is not proof of a user
// action. Only accept a submit that follows a trusted click on a submit
// control or a trusted Enter keydown in the same scope, within a short window.
const vaultSubmitGestures = new Map<Element, number>()
let vaultFormGoneTimer: number | null = null

function vaultNoteSubmitGesture(scope: Element): void {
  const now = Date.now()
  vaultSubmitGestures.set(scope, now)
  if (vaultSubmitGestures.size > 32) {
    for (const [entryScope, at] of vaultSubmitGestures) {
      if (now - at > VAULT_SUBMIT_GESTURE_MS) vaultSubmitGestures.delete(entryScope)
    }
  }
}

function vaultConsumeSubmitGesture(scope: Element): boolean {
  const at = vaultSubmitGestures.get(scope)
  if (at === undefined) return false
  vaultSubmitGestures.delete(scope)
  return Date.now() - at <= VAULT_SUBMIT_GESTURE_MS
}

function vaultInputCanImplicitlySubmit(el: HTMLInputElement): boolean {
  switch (el.type) {
    case 'button':
    case 'submit':
    case 'reset':
    case 'image':
    case 'checkbox':
    case 'radio':
    case 'file':
    case 'hidden':
    case 'color':
    case 'range':
      return false
    default:
      return true
  }
}

function vaultFindUsername(scope: Element, passwordEl: HTMLInputElement): string {
  const inputs: HTMLInputElement[] = []
  for (const node of scope.querySelectorAll('input')) {
    if (node instanceof HTMLInputElement) inputs.push(node)
  }
  const pwIndex = inputs.indexOf(passwordEl)
  const visibleUsers = inputs.filter(
    (input) =>
      input !== passwordEl &&
      vaultKindOf(input) === 'username' &&
      vaultIsVisible(input) &&
      !input.disabled
  )
  const named = visibleUsers.find((input) => vaultAutocompleteHas(input, 'username'))
  const before = visibleUsers.filter(
    (input) => pwIndex < 0 || inputs.indexOf(input) < pwIndex
  )
  const chosen = named ?? (before.length > 0 ? before[before.length - 1] : null)
  if (chosen && chosen.value !== '') return chosen.value
  const hidden = inputs.find((input) => {
    if (input === passwordEl || input.type !== 'hidden') return false
    if (vaultAutocompleteHas(input, 'username')) return true
    const marker = (input.name + ' ' + input.id).toLowerCase()
    return /user|email|login|account/.test(marker)
  })
  if (hidden) return hidden.value
  return chosen ? chosen.value : ''
}

function vaultSnapshotLogin(scope: Element): VaultLoginSnapshot | null {
  if (!vaultTopHttps()) return null
  if (vaultInClosedShadow(scope)) return null
  if (scope instanceof HTMLFormElement && vaultIsSearchControl(scope)) return null
  const passwords = vaultPasswordFieldsIn(scope)
  if (passwords.length !== 1) return null
  const passwordEl = passwords[0]
  if (!passwordEl || !passwordEl.isConnected) return null
  if (passwordEl.disabled || passwordEl.readOnly) return null
  if (vaultAutocompleteHas(passwordEl, 'new-password')) return null
  const password = passwordEl.value
  if (typeof password !== 'string' || password.length === 0) return null
  let passwordChars = 0
  for (const _ of password) {
    passwordChars += 1
    if (passwordChars > VAULT_MAX_PASSWORD_CHARS) return null
  }
  const username = vaultFindUsername(scope, passwordEl)
  if (typeof username !== 'string') return null
  let usernameChars = 0
  for (const _ of username) {
    usernameChars += 1
    if (usernameChars > VAULT_MAX_USERNAME_CHARS) return null
  }
  const meta = vaultMetaFor(passwordEl)
  if (!meta) return null
  return {
    username,
    password,
    fieldToken: meta.fieldToken,
    formToken: meta.scopeToken,
    passwordEl
  }
}

function vaultStopFormGoneWatcher(): void {
  if (vaultFormGoneTimer !== null) {
    window.clearInterval(vaultFormGoneTimer)
    vaultFormGoneTimer = null
  }
}

function vaultEligibleForFormGone(pw: HTMLInputElement): boolean {
  return pw.isConnected && vaultIsVisible(pw) && !pw.disabled
}

function vaultStartFormGoneWatcher(pw: HTMLInputElement, formToken: string): void {
  vaultStopFormGoneWatcher()
  const startedAt = Date.now()
  let goneSince = 0
  vaultFormGoneTimer = window.setInterval(() => {
    if (Date.now() - startedAt > VAULT_FORM_GONE_WATCH_MAX_MS) {
      vaultStopFormGoneWatcher()
      return
    }
    if (vaultEligibleForFormGone(pw)) {
      goneSince = 0
      return
    }
    const now = Date.now()
    if (goneSince === 0) {
      goneSince = now
      return
    }
    if (now - goneSince >= VAULT_FORM_GONE_MS) {
      vaultStopFormGoneWatcher()
      ipcRenderer.send('lenore-page:login-state', { formToken, state: 'form-gone' })
    }
  }, VAULT_FORM_GONE_POLL_MS)
}

function vaultSendCapture(snapshot: VaultLoginSnapshot): void {
  if (!vaultTopHttps()) return
  const payload = {
    username: snapshot.username,
    password: snapshot.password,
    fieldToken: snapshot.fieldToken,
    formToken: snapshot.formToken
  }
  const pw = snapshot.passwordEl
  const formToken = snapshot.formToken
  snapshot.password = ''
  snapshot.username = ''
  ipcRenderer.send('lenore-page:login-capture', payload)
  vaultStartFormGoneWatcher(pw, formToken)
}

function vaultClearPendingCaptures(scope?: Element): void {
  if (scope) {
    const pending = vaultPendingCaptures.get(scope)
    if (pending) {
      window.clearTimeout(pending.timer)
      pending.snapshot.password = ''
      pending.snapshot.username = ''
      vaultPendingCaptures.delete(scope)
    }
    return
  }
  for (const pending of vaultPendingCaptures.values()) {
    window.clearTimeout(pending.timer)
    pending.snapshot.password = ''
    pending.snapshot.username = ''
  }
  vaultPendingCaptures.clear()
}

function vaultScheduleCapture(scope: Element): void {
  if (!vaultTopHttps()) return
  const snapshot = vaultSnapshotLogin(scope)
  if (!snapshot) return
  const existing = vaultPendingCaptures.get(scope)
  if (existing) {
    window.clearTimeout(existing.timer)
    existing.snapshot.password = ''
    existing.snapshot.username = ''
    vaultPendingCaptures.delete(scope)
  }
  const pending: VaultPendingCapture = { timer: 0, snapshot }
  pending.timer = window.setTimeout(() => {
    const current = vaultPendingCaptures.get(scope)
    if (!current || current !== pending) return
    vaultPendingCaptures.delete(scope)
    if (!pending.snapshot.passwordEl.isConnected) return
    vaultSendCapture(pending.snapshot)
  }, VAULT_CAPTURE_COALESCE_MS)
  vaultPendingCaptures.set(scope, pending)
}

window.addEventListener(
  'submit',
  (event) => {
    if (!event.isTrusted) return
    if (!vaultTopHttps()) return
    const target = event.target
    if (!(target instanceof HTMLFormElement)) return
    if (vaultIsSearchControl(target)) return
    if (!vaultConsumeSubmitGesture(target)) return
    vaultClearPendingCaptures(target)
    const snapshot = vaultSnapshotLogin(target)
    if (!snapshot) return
    vaultSendCapture(snapshot)
  },
  true
)

window.addEventListener(
  'keydown',
  (event) => {
    if (!event.isTrusted) return
    if (event.key !== 'Enter' || event.repeat) return
    if (!vaultTopHttps()) return
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    if (target.disabled || target.readOnly) return
    if (vaultIsSearchControl(target)) return
    const scope = vaultScopeOf(target)
    if (vaultInputCanImplicitlySubmit(target)) vaultNoteSubmitGesture(scope)
    if (target.type !== 'password') return
    vaultScheduleCapture(scope)
  },
  true
)

function vaultIsSubmitControl(el: Element): boolean {
  if (el instanceof HTMLButtonElement) {
    const rawType = (el.getAttribute('type') || '').toLowerCase()
    if (rawType === '' || rawType === 'submit') return true
    if (rawType === 'button') {
      const label = (
        (el.textContent || '') +
        ' ' +
        (el.getAttribute('aria-label') || '') +
        ' ' +
        el.name +
        ' ' +
        el.id +
        ' ' +
        el.className
      ).toLowerCase()
      return /log[\s_-]?in|sign[\s_-]?in|submit|continue|next|anmelden|connexion/.test(label)
    }
    return false
  }
  if (el instanceof HTMLInputElement) {
    const type = el.type
    if (type === 'submit' || type === 'image') return true
    if (type === 'button') {
      const label = ((el.value || '') + ' ' + el.name + ' ' + el.id + ' ' + el.className).toLowerCase()
      return /log[\s_-]?in|sign[\s_-]?in|submit|continue|next|anmelden|connexion/.test(label)
    }
  }
  return false
}

window.addEventListener(
  'click',
  (event) => {
    if (!event.isTrusted) return
    if (event.button !== 0) return
    if (!vaultTopHttps()) return
    const target = event.target
    if (!(target instanceof Element)) return
    const control = target.closest('button, input[type="submit"], input[type="image"], input[type="button"]')
    if (!control) return
    if (!vaultIsSubmitControl(control)) return
    if (vaultIsSearchControl(control)) return
    if (!vaultIsVisible(control as HTMLInputElement)) return
    const scope = vaultScopeOf(control)
    vaultNoteSubmitGesture(scope)
    vaultScheduleCapture(scope)
  },
  true
)

// --- fill receiver ---------------------------------------------------------

function vaultNativeSetValue(el: HTMLInputElement, value: string): void {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
    if (descriptor && typeof descriptor.set === 'function') descriptor.set.call(el, value)
    else el.value = value
  } catch {
    try {
      el.value = value
    } catch {
      // ignore
    }
  }
  try {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  } catch {
    // ignore
  }
}

function vaultFillTargetEligible(el: HTMLInputElement): boolean {
  return (
    el.isConnected &&
    vaultIsVisible(el) &&
    !el.disabled &&
    !el.readOnly &&
    vaultKindOf(el) !== null
  )
}

function vaultFindFillUsername(scope: Element, passwordEl: HTMLInputElement): HTMLInputElement | null {
  const inputs: HTMLInputElement[] = []
  for (const node of scope.querySelectorAll('input')) {
    if (node instanceof HTMLInputElement) inputs.push(node)
  }
  const pwIndex = inputs.indexOf(passwordEl)
  const candidates = inputs.filter(
    (input) =>
      input !== passwordEl &&
      vaultKindOf(input) === 'username' &&
      vaultFillTargetEligible(input)
  )
  const named = candidates.find((input) => vaultAutocompleteHas(input, 'username'))
  if (named) return named
  const before = candidates.filter((input) => pwIndex < 0 || inputs.indexOf(input) < pwIndex)
  if (before.length > 0) return before[before.length - 1]
  return null
}

function vaultOriginMatches(origin: string): boolean {
  try {
    return window.top === window && location.protocol === 'https:' && new URL(location.href).origin === origin
  } catch {
    return false
  }
}

ipcRenderer.on('lenore:page-suggest-state', (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return
  const data = payload as Record<string, unknown>
  if (typeof data.open !== 'boolean') return
  vaultSuggestionsOpen = data.open
  if (!data.open) vaultSuggestionArmed = false
})

ipcRenderer.on('lenore:page-fill', (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return
  const data = payload as Record<string, unknown>
  const origin = data.origin
  const username = data.username
  const password = data.password
  const fillId = data.fillId
  const fieldToken = data.fieldToken
  if (
    typeof origin !== 'string' ||
    origin.length === 0 ||
    origin.length > 512 ||
    typeof username !== 'string' ||
    username.length > VAULT_MAX_USERNAME_CHARS ||
    typeof password !== 'string' ||
    password.length === 0 ||
    password.length > VAULT_MAX_PASSWORD_CHARS * 4 ||
    typeof fillId !== 'string' ||
    fillId.length === 0 ||
    fillId.length > 128 ||
    typeof fieldToken !== 'string' ||
    fieldToken.length === 0 ||
    fieldToken.length > 128
  ) {
    return
  }
  if (vaultHandledFillIds.includes(fillId)) return
  if (!vaultOriginMatches(origin)) return

  const focused = vaultFocused
  if (!focused || focused.token !== fieldToken) return
  const field = vaultFieldTokens.get(fieldToken)
  if (!field || field !== focused.el) return
  if (document.activeElement !== field) return
  if (!vaultFillTargetEligible(field)) return
  const focusedKind = vaultKindOf(field)
  if (!focusedKind) return

  const scope = vaultScopeOf(field)
  const passwords = vaultPasswordFieldsIn(scope)
  if (passwords.length > 1) return
  const passwordEl = passwords.length === 1 ? passwords[0] : null
  const passwordTarget =
    focusedKind === 'password' ? field : passwordEl && vaultFillTargetEligible(passwordEl) ? passwordEl : null
  if (focusedKind === 'username' && !vaultFillTargetEligible(field)) return

  let usernameTarget: HTMLInputElement | null = null
  if (focusedKind === 'username') usernameTarget = field
  else if (passwordTarget && passwordTarget !== field) usernameTarget = null
  else if (passwordTarget) usernameTarget = vaultFindFillUsername(scope, passwordTarget)

  const recheck = (): boolean =>
    vaultOriginMatches(origin) &&
    vaultFocused === focused &&
    vaultFocused.token === fieldToken &&
    vaultFieldTokens.get(fieldToken) === field &&
    document.activeElement === field &&
    vaultFillTargetEligible(field)

  if (!recheck()) return
  if (usernameTarget && vaultFillTargetEligible(usernameTarget)) {
    vaultNativeSetValue(usernameTarget, username)
  }
  if (passwordTarget && passwordTarget !== usernameTarget) {
    if (!recheck()) return
    if (vaultFillTargetEligible(passwordTarget)) {
      vaultNativeSetValue(passwordTarget, password)
    }
  }
  vaultHandledFillIds.push(fillId)
  if (vaultHandledFillIds.length > 64) vaultHandledFillIds.shift()
})

}

// ---------------------------------------------------------------------------
// Lenore Shields: fingerprinting protection
// ---------------------------------------------------------------------------
// Installed in the page's MAIN world before page scripts run when the host
// says this site has fingerprinting protection enabled. Overrides are
// deterministic for the whole browser session (seeded noise), so a site
// cannot average repeated reads back to the real values, yet results stay
// stable enough not to break canvas/WebGL-heavy apps.
//
// Two tiers:
//  - standard: canvas readback noise, WebGL vendor/renderer + readPixels
//    noise, hardware concurrency/device memory caps, plugin subset and
//    native-code masquerade (the original guard).
//  - extreme: standard plus AudioContext/Analyser noise, screen metrics,
//    timezone (getTimezoneOffset + Intl resolvedOptions) and measureText
//    noise. Opt-in only; it can break media players, CAPTCHAs, date/time
//    pickers and text-layout-heavy apps.
function installPageFingerprintGuard(config: { seed: number; mode?: string }): void {
  // Self-contained: serialized and evaluated in the page's MAIN world.
  // `config.seed` is already scoped to this frame's origin by the host
  // (main process), so everything derived from it differs between a
  // first-party page and a third-party frame while staying stable across
  // repeated reads inside the same origin.
  const w = window as unknown as Record<string, unknown>
  if (w.__lenoreFingerprintGuard) return
  w.__lenoreFingerprintGuard = true

  const seed = (Number(config && config.seed) || 0x9e3779b9) >>> 0
  // Extreme is strictly opt-in: only the exact string 'extreme' enables the
  // heavier spoofing surface; everything else stays on Standard.
  const extreme = Boolean(config && config.mode === 'extreme')
  const hashSeed = (text: string): number => {
    let h = (seed ^ 0x811c9dc5) >>> 0
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    return h || 0x9e3779b9
  }
  const makeRng = (text: string): (() => number) => {
    let s = hashSeed(text)
    return () => {
      s ^= (s << 13) >>> 0
      s >>>= 0
      s ^= s >>> 17
      s ^= (s << 5) >>> 0
      s >>>= 0
      return s / 4294967296
    }
  }
  // --- Native-code masquerade ------------------------------------------------
  // Patched methods/getters are Proxies around the original native functions
  // (so `name`, `length` and property descriptors stay identical), and
  // Function.prototype.toString is taught to print them like real native
  // code: "function getImageData() { [native code] }".
  const masked = new WeakMap<object, string>()
  const nativeLabel = (name: string): string => 'function ' + name + '() { [native code] }'
  const mask = (fn: object, name: string): void => {
    try {
      masked.set(fn, nativeLabel(name))
    } catch {
      // ignore
    }
  }
  const proxyFn = (
    orig: unknown,
    name: string,
    apply: (thisArg: unknown, args: unknown[], fallback: () => unknown) => unknown
  ): unknown => {
    if (typeof orig !== 'function') return orig
    const target = orig as (...a: unknown[]) => unknown
    const proxy = new Proxy(target, {
      apply(t, thisArg, args) {
        return apply(thisArg, args, () => Reflect.apply(t, thisArg, args))
      }
    })
    mask(proxy, name)
    return proxy
  }
  const replaceMethod = (
    proto: unknown,
    name: string,
    apply: (thisArg: unknown, args: unknown[], fallback: () => unknown) => unknown
  ): void => {
    try {
      const target = proto as Record<string, unknown> | null
      if (!target) return
      const orig = target[name]
      if (typeof orig !== 'function') return
      target[name] = proxyFn(orig, name, apply)
    } catch {
      // Non-writable/non-configurable: leave the original alone.
    }
  }
  const replaceGetter = (proto: unknown, name: string, map: (real: unknown) => unknown): void => {
    try {
      if (!proto) return
      let owner: object | null = proto as object
      let desc: PropertyDescriptor | undefined
      while (owner && !desc) {
        desc = Object.getOwnPropertyDescriptor(owner, name)
        owner = owner ? (Object.getPrototypeOf(owner) as object | null) : null
      }
      if (!desc || typeof desc.get !== 'function') return
      const getter = proxyFn(desc.get, 'get ' + name, (_thisArg, _args, fallback) =>
        map(fallback())
      )
      Object.defineProperty(proto as object, name, {
        get: getter as () => unknown,
        set: desc.set,
        enumerable: desc.enumerable,
        configurable: true
      })
    } catch {
      // ignore
    }
  }

  try {
    const origToString = Function.prototype.toString
    const toStringProxy = new Proxy(origToString, {
      apply(target, thisArg, args) {
        try {
          if (thisArg && (typeof thisArg === 'function' || typeof thisArg === 'object')) {
            const label = masked.get(thisArg as object)
            if (label) return label
          }
        } catch {
          // ignore
        }
        return Reflect.apply(target, thisArg, args)
      }
    })
    mask(toStringProxy, 'toString')
    Function.prototype.toString = toStringProxy as typeof Function.prototype.toString
  } catch {
    // ignore
  }

  // --- Hardware / device surface --------------------------------------------
  // Same class of machine, but plausible per-origin values so the reported
  // core count / memory cannot be used to link first- and third-party sites.
  try {
    replaceGetter(Navigator.prototype, 'hardwareConcurrency', (real) => {
      if (typeof real !== 'number' || !(real >= 1)) return real
      // Pick a plausible even logical-core count (2..64). Deriving the range
      // from the real core count gave too few outcomes: first- and
      // third-party origins then reported the same number often enough that
      // fingerprinting tests treated the value as a stable identifier.
      return 2 * (1 + Math.floor(makeRng('hardware')() * 32))
    })
  } catch {
    // ignore
  }
  try {
    replaceGetter(Navigator.prototype, 'deviceMemory', (real) => {
      if (typeof real !== 'number' || !(real > 0)) return real
      const opts = [2, 4, 8].filter((v) => v <= real)
      if (!opts.length) return real
      const idx = Math.floor(makeRng('memory')() * opts.length)
      return opts[idx >= 0 && idx < opts.length ? idx : 0]
    })
  } catch {
    // ignore
  }

  // --- Plugin list: per-origin subset of the built-in PDF viewers -----------
  // Keeps the reported plugins plausible while varying which are exposed.
  try {
    replaceGetter(Navigator.prototype, 'plugins', (real) => {
      try {
        const list = real as { length?: number; [index: number]: unknown } | null
        if (!list || typeof list.length !== 'number') return real
        const n = list.length
        if (!n) return real
        // Seeded non-empty subset of the exposed plugins (2^n - 1 outcomes)
        // rather than just a prefix of the list. A prefix only had n possible
        // serializations, so first- and third-party origins collided often
        // (1 in n) and the plugin string stayed a stable cross-site value.
        const rng = makeRng('plugins:' + n)
        let picks: (i: number) => boolean
        if (n <= 20) {
          const mask = 1 + Math.floor(rng() * ((1 << n) - 1))
          picks = (i) => (mask & (1 << i)) !== 0
        } else {
          picks = () => rng() < 0.5
        }
        type PluginList = unknown[] & {
          item?: (i: number) => unknown
          namedItem?: (name: string) => unknown
          refresh?: () => void
        }
        const out: PluginList = []
        for (let i = 0; i < n; i++) {
          if (picks(i)) out.push(list[i])
        }
        if (!out.length) out.push(list[0])
        out.item = (i: number) => (i >= 0 && i < out.length ? out[i] : null)
        out.namedItem = (name: string) =>
          out.find((p) => p && (p as { name?: string }).name === name) ?? null
        out.refresh = () => undefined
        return out
      } catch {
        return real
      }
    })
  } catch {
    // ignore
  }

  // --- Canvas readback: per-origin seeded +-1 noise on exported pixels ------
  // noiseBytes is driven only by the (origin-scoped) seed and a size key, so
  // repeated reads of the same canvas return identical bytes, while another
  // origin sees a different noise stream.
  const noiseBytes = (data: Uint8ClampedArray | Uint8Array, key: string, maxSamples: number): void => {
    const pixels = data.length >> 2
    if (pixels <= 0) return
    const rnd = makeRng(key)
    const samples = Math.min(pixels, maxSamples)
    for (let i = 0; i < samples; i++) {
      const px = Math.floor(rnd() * pixels) * 4
      const ch = Math.floor(rnd() * 3)
      const delta = rnd() < 0.5 ? -1 : 1
      const next = data[px + ch] + delta
      data[px + ch] = next < 0 ? 0 : next > 255 ? 255 : next
    }
  }

  let origGetImageData:
    | ((this: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number) => ImageData)
    | null = null
  try {
    const ctxProto = CanvasRenderingContext2D.prototype
    origGetImageData = ctxProto.getImageData
    replaceMethod(ctxProto, 'getImageData', (_thisArg, args, fallback) => {
      const image = fallback() as ImageData
      try {
        noiseBytes(image.data, 'img:' + args[2] + 'x' + args[3], 500)
      } catch {
        // ignore
      }
      return image
    })
  } catch {
    // ignore
  }

  const cloneNoised = (source: HTMLCanvasElement, key: string): HTMLCanvasElement | null => {
    try {
      const width = source.width
      const height = source.height
      if (!width || !height || width * height > 12_000_000) return null
      const copy = document.createElement('canvas')
      copy.width = width
      copy.height = height
      const ctx = copy.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(source, 0, 0)
      if (origGetImageData) {
        const image = origGetImageData.call(ctx, 0, 0, width, height)
        noiseBytes(image.data, key + ':' + width + 'x' + height, 700)
        ctx.putImageData(image, 0, 0)
      }
      return copy
    } catch {
      return null
    }
  }

  try {
    const proto = HTMLCanvasElement.prototype
    const origToDataURL = proto.toDataURL
    replaceMethod(proto, 'toDataURL', (thisArg, args, fallback) => {
      const copy = cloneNoised(thisArg as HTMLCanvasElement, 'dataurl')
      if (copy) {
        try {
          return Reflect.apply(origToDataURL, copy, args)
        } catch {
          // fall through to the untouched canvas
        }
      }
      return fallback()
    })
    const origToBlob = proto.toBlob
    replaceMethod(proto, 'toBlob', (thisArg, args, fallback) => {
      const copy = cloneNoised(thisArg as HTMLCanvasElement, 'blob')
      if (copy) {
        try {
          return Reflect.apply(origToBlob, copy, args)
        } catch {
          // fall through to the untouched canvas
        }
      }
      return fallback()
    })
  } catch {
    // ignore
  }

  // --- WebGL: vendor/renderer strings, readPixels noise ---------------------
  const patchGl = (proto: unknown): void => {
    if (!proto) return
    replaceMethod(proto, 'getParameter', (_thisArg, args, fallback) => {
      const param = args[0]
      // GL_VENDOR / GL_RENDERER / UNMASKED_VENDOR_WEBGL / UNMASKED_RENDERER_WEBGL
      // Report a generic, widely shared GPU profile. Branded strings like
      // "Lenore" would be a unique value that fingerprints the browser and
      // immediately advertises that the strings are spoofed.
      if (param === 0x1f00 || param === 0x9245) return 'Intel Inc.'
      if (param === 0x1f01 || param === 0x9246) return 'Intel Iris OpenGL Engine'
      return fallback()
    })
    replaceMethod(proto, 'readPixels', (_thisArg, args, fallback) => {
      const out = fallback()
      try {
        const pixels = args[6]
        // Only 8-bit RGBA-style readbacks: UNSIGNED_BYTE into a Uint8Array.
        if (args[5] === 0x1401 && pixels instanceof Uint8Array && pixels.length > 0) {
          const rnd = makeRng(
            'readpixels:' + args[0] + ',' + args[1] + ':' + args[2] + 'x' + args[3]
          )
          const samples = Math.min(pixels.length, 512)
          for (let i = 0; i < samples; i++) {
            const idx = Math.floor(rnd() * pixels.length)
            const delta = rnd() < 0.5 ? -1 : 1
            const next = pixels[idx] + delta
            pixels[idx] = next < 0 ? 0 : next > 255 ? 255 : next
          }
        }
      } catch {
        // ignore
      }
      return out
    })
  }
  try {
    patchGl(typeof WebGLRenderingContext !== 'undefined' ? WebGLRenderingContext.prototype : null)
  } catch {
    // ignore
  }
  try {
    patchGl(typeof WebGL2RenderingContext !== 'undefined' ? WebGL2RenderingContext.prototype : null)
  } catch {
    // ignore
  }

  // --- Extreme tier: everything below is opt-in only --------------------------
  if (extreme) {
    // --- Audio: deterministic relative noise on rendered samples + analyser ----
    // getChannelData returns the buffer's live Float32Array; noise is applied
    // once per (buffer, channel) so repeated reads are stable and never drift.
    // Zero samples stay zero, and the offset is ~-86 dB relative to the sample.
    const noisedChannels = new WeakMap<object, Record<number, boolean>>()
    try {
      const abCtor = (window as unknown as { AudioBuffer?: { prototype: object } }).AudioBuffer
      const abProto = abCtor ? abCtor.prototype : null
      if (abProto) {
        replaceMethod(abProto, 'getChannelData', (thisArg, args, fallback) => {
          const data = fallback() as Float32Array
          try {
            if (data && data.length && thisArg && typeof thisArg === 'object') {
              let seen = noisedChannels.get(thisArg as object)
              if (!seen) {
                seen = {}
                noisedChannels.set(thisArg as object, seen)
              }
              const ch = Number(args[0]) || 0
              if (!seen[ch]) {
                seen[ch] = true
                const rnd = makeRng('audio:' + ch + ':' + data.length)
                for (let i = 0; i < data.length; i++) {
                  const v = data[i]
                  if (v === 0 || !Number.isFinite(v)) continue
                  data[i] = v + (rnd() * 2 - 1) * Math.max(1e-6, Math.abs(v) * 5e-5)
                }
              }
            }
          } catch {
            // ignore
          }
          return data
        })
      }
    } catch {
      // ignore
    }
    try {
      const anCtor = (window as unknown as { AnalyserNode?: { prototype: object } }).AnalyserNode
      const anProto = anCtor ? anCtor.prototype : null
      if (anProto) {
        replaceMethod(anProto, 'getFloatFrequencyData', (_thisArg, args, fallback) => {
          const out = fallback()
          try {
            const arr = args[0] as Float32Array | null
            if (arr && typeof arr.length === 'number' && arr.length > 0) {
              const rnd = makeRng('analyser:' + arr.length)
              for (let i = 0; i < arr.length; i++) {
                const v = arr[i]
                if (!Number.isFinite(v)) continue
                arr[i] = v + (rnd() * 2 - 1) * 0.01
              }
            }
          } catch {
            // ignore
          }
          return out
        })
      }
    } catch {
      // ignore
    }

    // --- Screen metrics: stable per-origin resolution + colour depth ---------
    try {
      const screens: Array<[number, number]> = [
        [1280, 720],
        [1280, 800],
        [1366, 768],
        [1440, 900],
        [1536, 864],
        [1600, 900],
        [1920, 1080],
        [2560, 1440]
      ]
      const pick = screens[Math.floor(makeRng('screen')() * screens.length)] || screens[0]
      const screenCtor = typeof Screen !== 'undefined' ? Screen : null
      const screenProto = screenCtor ? screenCtor.prototype : null
      if (screenProto) {
        replaceGetter(screenProto, 'width', () => pick[0])
        replaceGetter(screenProto, 'height', () => pick[1])
        replaceGetter(screenProto, 'availWidth', () => pick[0])
        replaceGetter(screenProto, 'availHeight', () => Math.max(1, pick[1] - 40))
        replaceGetter(screenProto, 'colorDepth', () => 24)
        replaceGetter(screenProto, 'pixelDepth', () => 24)
      }
    } catch {
      // ignore
    }

    // --- Timezone: stable per-origin offset + Intl region --------------------
    // Only the reported zone is changed (getTimezoneOffset + resolvedOptions);
    // Date's local-time getters still follow the real OS clock, so apps that
    // mix both can notice the mismatch - hence the Extreme warning.
    try {
      const zones: Array<[string, number]> = [
        ['America/Los_Angeles', 480],
        ['America/Denver', 420],
        ['America/Chicago', 360],
        ['America/New_York', 300],
        ['Europe/London', 0],
        ['Europe/Berlin', -60],
        ['Asia/Tokyo', -540],
        ['Australia/Sydney', -600]
      ]
      const zone = zones[Math.floor(makeRng('timezone')() * zones.length)] || zones[0]
      try {
        replaceMethod(Date.prototype, 'getTimezoneOffset', () => zone[1])
      } catch {
        // ignore
      }
      try {
        const dtfProto =
          typeof Intl !== 'undefined' && Intl.DateTimeFormat ? Intl.DateTimeFormat.prototype : null
        if (dtfProto) {
          replaceMethod(dtfProto, 'resolvedOptions', (_thisArg, _args, fallback) => {
            const res = fallback() as Record<string, unknown>
            try {
              if (res && typeof res === 'object' && typeof res.timeZone === 'string') {
                return { ...res, timeZone: zone[0] }
              }
            } catch {
              // ignore
            }
            return res
          })
        }
      } catch {
        // ignore
      }
    } catch {
      // ignore
    }

    // --- Text measurement: deterministic noise on canvas measureText width ---
    // Font detection relies on tiny width differences between fallback fonts;
    // a seeded per-text offset blurs that signal while staying stable per
    // origin. Returned metrics are wrapped in a Proxy so other fields (and
    // native-code masking) stay intact.
    try {
      const ctxCtor =
        typeof CanvasRenderingContext2D !== 'undefined' ? CanvasRenderingContext2D : null
      const ctxProto = ctxCtor ? ctxCtor.prototype : null
      if (ctxProto) {
        replaceMethod(ctxProto, 'measureText', (_thisArg, args, fallback) => {
          const metrics = fallback() as TextMetrics
          try {
            const text = String(args[0] == null ? '' : args[0])
            if (metrics && typeof metrics.width === 'number' && Number.isFinite(metrics.width)) {
              const rnd = makeRng('measureText:' + text)
              const delta = (rnd() < 0.5 ? -1 : 1) * (0.25 + rnd() * 0.75)
              const width = metrics.width + delta
              return new Proxy(metrics, {
                get(target, prop, receiver) {
                  if (prop === 'width') return width
                  const value = Reflect.get(target, prop, receiver)
                  return typeof value === 'function' ? value.bind(target) : value
                }
              })
            }
          } catch {
            // ignore
          }
          return metrics
        })
      }
    } catch {
      // ignore
    }
  }
}

try {
  const shieldConfig = ipcRenderer.sendSync('lenore:shield-frame-config', {
    frameUrl: window.location.href,
    isTopFrame: window === window.top
  }) as {
    fingerprint?: boolean
    seed?: number
    mode?: string
    googleSignIn?: { major?: string; fullVersion?: string } | null
  } | null
  if (shieldConfig && shieldConfig.fingerprint) {
    contextBridge.executeInMainWorld({
      func: installPageFingerprintGuard,
      args: [
        {
          seed: Number(shieldConfig.seed) || 0,
          mode: shieldConfig.mode === 'extreme' ? 'extreme' : 'standard'
        }
      ]
    })
  }
  // Google sign-in/OAuth only: make navigator.userAgentData match the
  // Chrome-branded request headers the host sends on those hosts.
  applyGoogleSignInCompatFromShieldConfig(shieldConfig)
} catch {
  // Shields unavailable: keep browsing without the guard.
}
