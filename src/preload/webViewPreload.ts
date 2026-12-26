import { contextBridge, ipcRenderer } from 'electron'
import { shortcutActionFor, shortcutInputFromEvent } from '../shared/shortcuts'

// Tab-level listeners and the media hook belong to the top document only. With
// nodeIntegrationInSubFrames enabled this same preload also runs in iframes
// (for the fingerprint guard below), where page-level relays must stay quiet.
if (process.isMainFrame) {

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
    // Same table as the shell's before-input-event handler; the main process
    // decides whether the key was consumed (Escape is relayed but never
    // suppressed so the page keeps its native Escape).
    const action = shortcutActionFor(shortcutInputFromEvent(event))
    if (!action) return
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

  // Record handlers without replacing the page's own registrations.
  try {
    const nav = navigator as unknown as { mediaSession?: { setActionHandler?: (...a: unknown[]) => unknown } }
    const proto = nav.mediaSession
      ? Object.getPrototypeOf(nav.mediaSession)
      : null
    const original = proto?.setActionHandler as
      | ((this: unknown, action: string, handler: unknown) => unknown)
      | undefined
    if (proto && typeof original === 'function') {
      proto.setActionHandler = function (this: unknown, action: string, handler: unknown) {
        try {
          setRecordedHandler(action, handler)
        } catch {
          // ignore
        }
        return original.call(this, action, handler)
      }
    }
  } catch {
    // ignore
  }

  let activeMedia: HTMLMediaElement | null = null

  const collectMedia = (): HTMLMediaElement[] => {
    const out: HTMLMediaElement[] = []
    try {
      document.querySelectorAll('video, audio').forEach((el) => {
        if (el instanceof HTMLMediaElement) out.push(el)
      })
    } catch {
      // ignore
    }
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

  const artworkOf = (meta: unknown): string => {
    const art = (meta as { artwork?: unknown } | null)?.artwork
    if (!Array.isArray(art)) return ''
    const items = art
      .map((a) => ({
        src: typeof (a as { src?: unknown })?.src === 'string' ? String((a as { src: string }).src) : '',
        sizes: typeof (a as { sizes?: unknown })?.sizes === 'string' ? String((a as { sizes: string }).sizes) : ''
      }))
      .filter((a) => a.src)
    if (!items.length) return ''
    const scored = items.map((a) => {
      const m = a.sizes.match(/(\d+)\s*x\s*(\d+)/i)
      return { ...a, px: m ? parseInt(m[1], 10) : 0 }
    })
    // Smallest artwork that is still crisp enough for the sidebar tile.
    const enough = scored.filter((a) => a.px >= 96).sort((a, b) => a.px - b.px)
    if (enough.length) return enough[0].src
    return scored.sort((a, b) => b.px - a.px)[0].src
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
    const playing = Boolean(media && !media.paused && !media.ended)
    const state = ms?.playbackState === 'playing'

    if (!media || (!playing && media.ended && !media.loop)) {
      stopTicker()
      if (lastKey !== '__empty__') {
        lastKey = '__empty__'
        lastPos = -1
        send({ hasMedia: false, pageUrl })
      }
      return
    }

    const metaTitle = typeof (meta as { title?: unknown })?.title === 'string' ? (meta as { title: string }).title : ''
    const metaArtist = typeof (meta as { artist?: unknown })?.artist === 'string' ? (meta as { artist: string }).artist : ''
    const metaAlbum = typeof (meta as { album?: unknown })?.album === 'string' ? (meta as { album: string }).album : ''
    const docTitle = (document.title || '').trim()
    let host = location.hostname.replace(/^www\./i, '')
    const title = (metaTitle || docTitle || host || 'Playing media').trim()
    const artist = (metaArtist || (metaTitle ? host : '') || host).trim()
    const duration =
      Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0
    const position = Number.isFinite(media.currentTime) ? Math.max(0, media.currentTime) : 0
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
      duration,
      position,
      paused: !playing && !state,
      rate: media.playbackRate || 1,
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

}

// ---------------------------------------------------------------------------
// Lenore Shields: fingerprinting protection
// ---------------------------------------------------------------------------
// Installed in the page's MAIN world before page scripts run when the host
// says this site has fingerprinting protection enabled. Overrides are
// deterministic for the whole browser session (seeded noise), so a site
// cannot average repeated reads back to the real values, yet results stay
// stable enough not to break canvas/WebGL-heavy apps.
function installPageFingerprintGuard(config: { seed: number }): void {
  // Self-contained: serialized and evaluated in the page's MAIN world.
  // `config.seed` is already scoped to this frame's origin by the host
  // (main process), so everything derived from it differs between a
  // first-party page and a third-party frame while staying stable across
  // repeated reads inside the same origin.
  const w = window as unknown as Record<string, unknown>
  if (w.__lenoreFingerprintGuard) return
  w.__lenoreFingerprintGuard = true

  const seed = (Number(config && config.seed) || 0x9e3779b9) >>> 0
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
}

try {
  const shieldConfig = ipcRenderer.sendSync('lenore:shield-frame-config', {
    frameUrl: window.location.href,
    isTopFrame: window === window.top
  }) as { fingerprint?: boolean; seed?: number } | null
  if (shieldConfig && shieldConfig.fingerprint) {
    contextBridge.executeInMainWorld({
      func: installPageFingerprintGuard,
      args: [{ seed: Number(shieldConfig.seed) || 0 }]
    })
  }
} catch {
  // Shields unavailable: keep browsing without the guard.
}
