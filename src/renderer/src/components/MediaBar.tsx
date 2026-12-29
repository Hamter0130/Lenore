import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Music2, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import type { BrowserTab, MediaState, SpaceTheme } from '../../../shared/types'

interface MediaBarProps {
  /** Active space theme; drives the card's palette so it follows the browser theme */
  theme: SpaceTheme
  /** Tabs from the snapshot, used to fall back to the playing tab's favicon as art */
  tabs: BrowserTab[]
  /** 'card' = expanded sidebar mini player, 'rail' = single tile in the compact rail */
  variant?: 'card' | 'rail'
}

interface RGB {
  r: number
  g: number
  b: number
}

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)))
}

function parseColor(input: string | undefined | null): RGB | null {
  if (!input) return null
  const s = String(input).trim()
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i)
  if (hex) {
    const h = hex[1]
    if (h.length === 3) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16)
      }
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16)
    }
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (rgb) {
    return { r: clamp255(+rgb[1]), g: clamp255(+rgb[2]), b: clamp255(+rgb[3]) }
  }
  return null
}

function mix(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t))
  return {
    r: clamp255(a.r + (b.r - a.r) * k),
    g: clamp255(a.g + (b.g - a.g) * k),
    b: clamp255(a.b + (b.b - a.b) * k)
  }
}

function toHex(c: RGB): string {
  const part = (v: number): string => clamp255(v).toString(16).padStart(2, '0')
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`
}

function rgba(c: RGB, alpha: number): string {
  return `rgba(${clamp255(c.r)}, ${clamp255(c.g)}, ${clamp255(c.b)}, ${Math.max(0, Math.min(1, alpha))})`
}

/** Relative luminance 0..1 (sRGB, gamma aware). */
function luminance(c: RGB): number {
  const lin = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

/** Picks the most representative vivid colour out of a loaded artwork image. */
function dominantFromImage(img: HTMLImageElement): RGB | null {
  const size = 28
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, size, size)
  const data = ctx.getImageData(0, 0, size, size).data
  let r = 0
  let g = 0
  let b = 0
  let weightSum = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 160) continue
    const c = { r: data[i], g: data[i + 1], b: data[i + 2] }
    const mx = Math.max(c.r, c.g, c.b)
    const mn = Math.min(c.r, c.g, c.b)
    const sat = (mx - mn) / 255
    const lum = luminance(c)
    // Favour colourful mid-tone pixels; near-black / near-white pixels make dull tints.
    const weight =
      (0.08 + sat * 1.15) * (1 - Math.min(1, Math.abs(lum - 0.4) * 1.35) * 0.85)
    if (weight < 0.02) continue
    r += c.r * weight
    g += c.g * weight
    b += c.b * weight
    weightSum += weight
  }
  if (!weightSum) return null
  const avg = { r: r / weightSum, g: g / weightSum, b: b / weightSum }
  // Boost saturation a little so the tint reads as a colour, not mud.
  const gray = (avg.r + avg.g + avg.b) / 3
  const boost = 1.35
  return {
    r: clamp255(gray + (avg.r - gray) * boost),
    g: clamp255(gray + (avg.g - gray) * boost),
    b: clamp255(gray + (avg.b - gray) * boost)
  }
}

/**
 * Extracts the dominant colour of the artwork for the "dynamic theme" tint.
 * Artwork served without CORS headers fails to read back; that's fine and the
 * card simply falls back to the pure space-theme palette.
 */
function useAlbumColor(src: string): RGB | null {
  const [color, setColor] = useState<RGB | null>(null)
  useEffect(() => {
    if (!src) {
      setColor(null)
      return
    }
    let cancelled = false
    setColor(null)
    try {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.decoding = 'async'
      img.onload = () => {
        if (cancelled) return
        try {
          setColor(dominantFromImage(img))
        } catch {
          setColor(null)
        }
      }
      img.onerror = () => {
        if (!cancelled) setColor(null)
      }
      img.src = src
    } catch {
      setColor(null)
    }
    return () => {
      cancelled = true
    }
  }, [src])
  return color
}

interface Palette {
  isLight: boolean
  background: string
  border: string
  text: string
  textMuted: string
  timeText: string
  track: string
  accent: string
  accentSoft: string
  thumb: string
  shadow: string
  artFallback: string
  seed: string
}

/**
 * Builds the card palette from the active space theme (gradient stops, accent
 * and contrast) blended with the album's dominant colour when available, so
 * the player always belongs to the current browser theme.
 */
function buildPalette(theme: SpaceTheme, album: RGB | null): Palette {
  const c0 = parseColor(theme.colors?.[0]) || { r: 96, g: 88, b: 176 }
  const c1 = parseColor(theme.colors?.[1]) || c0
  const accent = parseColor(theme.accent) || mix(c0, { r: 255, g: 255, b: 255 }, 0.3)
  const isLight = theme.contrast === 'dark'
  const themeSeed = mix(accent, c0, 0.4)
  // The browser theme leads the palette; album colours add a dynamic tint on
  // top so the card still clearly belongs to the active space theme.
  const seed = album ? mix(themeSeed, album, isLight ? 0.3 : 0.35) : themeSeed
  const white: RGB = { r: 255, g: 255, b: 255 }
  const black: RGB = { r: 0, g: 0, b: 0 }
  const ink: RGB = { r: 24, g: 24, b: 27 }

  if (isLight) {
    const top = mix(seed, white, 0.62)
    const bottom = mix(mix(seed, c1, 0.35), white, 0.8)
    // Keep the progress fill readable on the pale card surface.
    const accentOnCard = luminance(accent) > 0.5 ? mix(accent, black, 0.45) : accent
    return {
      isLight: true,
      background: `linear-gradient(165deg, ${toHex(top)} 0%, ${toHex(bottom)} 100%)`,
      border: 'rgba(0, 0, 0, 0.12)',
      text: '#18181b',
      textMuted: rgba(ink, 0.66),
      timeText: rgba(ink, 0.82),
      track: 'rgba(0, 0, 0, 0.16)',
      accent: toHex(accentOnCard),
      accentSoft: rgba(accentOnCard, 0.35),
      thumb: toHex(accentOnCard),
      shadow: `0 10px 24px -14px ${rgba(mix(seed, black, 0.3), 0.55)}`,
      artFallback: `linear-gradient(135deg, ${toHex(c0)} 0%, ${toHex(c1)} 100%)`,
      seed: toHex(seed)
    }
  }

  const top = mix(mix(seed, c1, 0.25), { r: 12, g: 12, b: 20 }, 0.36)
  const bottom = mix(seed, { r: 8, g: 8, b: 14 }, 0.66)
  // Keep the progress fill readable on the dark card surface.
  const accentOnCard = luminance(accent) < 0.32 ? mix(accent, white, 0.42) : accent
  return {
    isLight: false,
    background: `linear-gradient(165deg, ${toHex(top)} 0%, ${toHex(bottom)} 100%)`,
    border: 'rgba(255, 255, 255, 0.16)',
    text: '#ffffff',
    textMuted: 'rgba(255, 255, 255, 0.70)',
    timeText: 'rgba(255, 255, 255, 0.86)',
    track: 'rgba(255, 255, 255, 0.20)',
    accent: toHex(accentOnCard),
    accentSoft: rgba(accentOnCard, 0.4),
    thumb: '#ffffff',
    shadow: `0 12px 26px -14px rgba(0, 0, 0, 0.6), 0 8px 22px -14px ${rgba(seed, 0.7)}`,
    artFallback: `linear-gradient(135deg, ${toHex(c0)} 0%, ${toHex(c1)} 100%)`,
    seed: toHex(seed)
  }
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`
}

/**
 * Theme-matched "dynamic theme" mini media controller for the bottom of the
 * sidebar. Mirrors the tab's MediaSession metadata + media element (title,
 * artist, artwork, progress), tints itself from the active space theme (and
 * the album's dominant colour when readable), and sends transport commands
 * back through the tab preload.
 */
export const MediaBar: React.FC<MediaBarProps> = ({ theme, tabs, variant = 'card' }) => {
  const [media, setMedia] = useState<MediaState | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [artFailed, setArtFailed] = useState(false)
  const [iconFailed, setIconFailed] = useState(false)
  const [dragging, setDragging] = useState<number | null>(null)
  const [optimisticPaused, setOptimisticPaused] = useState<boolean | null>(null)
  const [seekLocal, setSeekLocal] = useState<{ position: number; at: number } | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const optimisticTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    window.lenore
      .getMediaState()
      .then((state) => {
        if (!cancelled) {
          setMedia(state)
          setNow(Date.now())
        }
      })
      .catch(() => {
        // ignore
      })
    const unsub = window.lenore.onMediaState((state) => {
      if (!cancelled) {
        setMedia(state)
        setNow(Date.now())
      }
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  // New track / new art: clear transient control state.
  useEffect(() => {
    setArtFailed(false)
    setIconFailed(false)
    setDragging(null)
    setSeekLocal(null)
    setOptimisticPaused(null)
  }, [media?.tabId, media?.artworkUrl])

  // Clear optimistic play/pause once the page actually reports the new state.
  useEffect(() => {
    setOptimisticPaused(null)
  }, [media?.paused])

  // Clear the local seek preview once a fresh position report comes back.
  useEffect(() => {
    setSeekLocal(null)
  }, [media?.reportedAt])

  useEffect(() => {
    return () => {
      if (optimisticTimerRef.current) window.clearTimeout(optimisticTimerRef.current)
    }
  }, [])

  const artSrc = media && media.artworkUrl && !artFailed ? media.artworkUrl : ''
  const albumColor = useAlbumColor(artSrc)
  const palette = useMemo(() => buildPalette(theme, albumColor), [theme, albumColor])

  const mediaPaused = media ? media.paused : true
  const effectivePaused = optimisticPaused ?? mediaPaused

  // Smooth progress between page reports.
  useEffect(() => {
    if (!media || effectivePaused) return
    const id = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(id)
  }, [media?.tabId, effectivePaused])

  if (!media) return null

  const playingTab = tabs.find((t) => t.id === media.tabId)
  const fallbackIcon = playingTab?.favicon || ''
  const duration = media.duration
  const hasTimeline = Number.isFinite(duration) && duration > 0

  const base = seekLocal ?? { position: media.position, at: media.reportedAt }
  const elapsed = effectivePaused
    ? 0
    : (Math.max(0, now - base.at) / 1000) * (media.rate || 1)
  const rawPos = base.position + elapsed
  const position = hasTimeline ? Math.min(duration, Math.max(0, rawPos)) : Math.max(0, rawPos)
  const shownPos = dragging !== null ? dragging * duration : position
  const fraction = hasTimeline ? Math.min(1, Math.max(0, shownPos / duration)) : 0

  const favSrc = !artSrc && fallbackIcon && !iconFailed ? fallbackIcon : ''

  const toggle = (): void => {
    const wantPlay = effectivePaused
    setOptimisticPaused(!wantPlay)
    const anchorNow = Date.now()
    setNow(anchorNow)
    // Re-anchor progress so resuming does not jump by the paused interval.
    setSeekLocal({ position: wantPlay ? position : shownPos, at: anchorNow })
    window.lenore.mediaCommand(wantPlay ? 'play' : 'pause')
    if (optimisticTimerRef.current) window.clearTimeout(optimisticTimerRef.current)
    optimisticTimerRef.current = window.setTimeout(() => setOptimisticPaused(null), 1600)
  }

  const skip = (dir: 'prev' | 'next'): void => {
    window.lenore.mediaCommand(dir)
  }

  const seekTo = (target: number): void => {
    if (!hasTimeline) return
    const clamped = Math.min(duration, Math.max(0, target))
    const anchorNow = Date.now()
    setSeekLocal({ position: clamped, at: anchorNow })
    setNow(anchorNow)
    window.lenore.mediaCommand('seek', clamped)
  }

  if (variant === 'rail') {
    return (
      <button
        type="button"
        data-media-rail
        onClick={toggle}
        aria-label={effectivePaused ? `Play ${media.title}` : `Pause ${media.title}`}
        title={`${media.title}${media.artist ? ` - ${media.artist}` : ''} (click to ${
          effectivePaused ? 'play' : 'pause'
        })`}
        style={{
          background: palette.background,
          borderColor: palette.border,
          color: palette.text,
          boxShadow: palette.shadow
        }}
        className="group relative w-10 h-10 rounded-xl border overflow-hidden flex items-center justify-center transition shrink-0"
      >
        {artSrc ? (
          <img
            src={artSrc}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            decoding="async"
            className="w-full h-full object-cover"
            onError={() => setArtFailed(true)}
          />
        ) : favSrc ? (
          <img
            src={favSrc}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            decoding="async"
            className="w-4 h-4 object-contain"
            onError={() => setIconFailed(true)}
          />
        ) : (
          <Music2 className="w-4 h-4 opacity-80" />
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
          {effectivePaused ? (
            <Play className="w-4 h-4 fill-current" />
          ) : (
            <Pause className="w-4 h-4 fill-current" />
          )}
        </span>
        {!effectivePaused && (
          <span
            data-media-dot
            className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full pointer-events-none"
            style={{
              backgroundColor: palette.accent,
              boxShadow: `0 0 6px ${palette.accent}`
            }}
          />
        )}
      </button>
    )
  }

  const seekFraction = (clientX: number): number => {
    const rect = barRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }

  const overlayBtn =
    'pointer-events-auto flex items-center justify-center rounded-[10px] border border-white/40 bg-black/30 text-white backdrop-blur-md shadow-lg transition hover:bg-black/45 active:scale-95 disabled:opacity-35 disabled:cursor-default disabled:hover:bg-black/30'

  return (
    <div
      data-media-bar
      data-media-tab={media.tabId}
      data-media-seed={palette.seed}
      style={{
        background: palette.background,
        borderColor: palette.border,
        color: palette.text,
        boxShadow: palette.shadow
      }}
      className="lenore-surface mb-2 border overflow-hidden transition-colors duration-300"
    >
      {/* Album artwork (full-bleed, clickable to jump to the playing tab) */}
      <div
        className="relative w-full overflow-hidden"
        style={{
          aspectRatio: '16 / 9',
          background: artSrc ? '#0b0b10' : palette.artFallback
        }}
      >
        {artSrc ? (
          <img
            src={artSrc}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
            onError={() => setArtFailed(true)}
          />
        ) : favSrc ? (
          <img
            src={favSrc}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            decoding="async"
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 object-contain opacity-90 pointer-events-none"
            onError={() => setIconFailed(true)}
          />
        ) : (
          <Music2 className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-9 h-9 text-white/75 pointer-events-none" />
        )}

        {/* Soft foot gradient so the frosted controls stay readable on any art */}
        <div
          className="absolute inset-x-0 bottom-0 h-14 pointer-events-none"
          style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.42), rgba(0,0,0,0))' }}
        />

        {/* First button in the bar = open the playing tab */}
        <button
          type="button"
          data-media-open
          onClick={() => void window.lenore.activateTab(media.tabId)}
          aria-label={`Open ${media.title} in its tab`}
          title={`${media.title}${playingTab ? ` - open ${playingTab.customTitle || playingTab.title}` : ''}`}
          className="absolute inset-0 z-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-inset"
        />

        <div className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-media-prev
              onClick={() => skip('prev')}
              disabled={!media.canPrev}
              className={`${overlayBtn} w-7 h-7`}
              aria-label="Previous track"
              title={media.canPrev ? 'Previous' : 'Previous (not available on this page)'}
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-media-next
              onClick={() => skip('next')}
              disabled={!media.canNext}
              className={`${overlayBtn} w-7 h-7`}
              aria-label="Next track"
              title={media.canNext ? 'Next' : 'Next (not available on this page)'}
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            data-media-toggle
            onClick={toggle}
            aria-label={effectivePaused ? 'Play' : 'Pause'}
            title={effectivePaused ? 'Play' : 'Pause'}
            className={`${overlayBtn} w-9 h-9 rounded-[11px]`}
          >
            {effectivePaused ? (
              <Play className="w-4 h-4 fill-current translate-x-[1px]" />
            ) : (
              <Pause className="w-4 h-4 fill-current" />
            )}
          </button>
        </div>
      </div>

      {/* Track info + progress, centred under the artwork */}
      <div className="px-3 pt-2.5 pb-3 text-center">
        <div
          data-media-title
          className="text-[13px] font-semibold truncate leading-tight"
          style={{ color: palette.text }}
          title={media.title}
        >
          {media.title}
        </div>
        <div
          data-media-artist
          className="text-[11px] truncate leading-tight mt-1"
          style={{ color: palette.textMuted }}
          title={media.artist}
        >
          {media.artist || 'Now playing'}
        </div>

        {hasTimeline ? (
          <div className="mt-2.5 flex items-center gap-2">
            <span
              data-media-position
              className="text-[10px] font-semibold tabular-nums leading-none w-7 text-right shrink-0"
              style={{ color: palette.timeText }}
            >
              {formatTime(shownPos)}
            </span>
            <div
              ref={barRef}
              data-media-progress
              role="slider"
              tabIndex={0}
              aria-label="Seek"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(shownPos)}
              aria-valuetext={`${formatTime(shownPos)} of ${formatTime(duration)}`}
              onPointerDown={(e) => {
                e.preventDefault()
                try {
                  e.currentTarget.setPointerCapture(e.pointerId)
                } catch {
                  // ignore
                }
                setNow(Date.now())
                setDragging(seekFraction(e.clientX))
              }}
              onPointerMove={(e) => {
                if (dragging === null) return
                setDragging(seekFraction(e.clientX))
              }}
              onPointerUp={(e) => {
                if (dragging === null) return
                const target = seekFraction(e.clientX) * duration
                setDragging(null)
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId)
                } catch {
                  // ignore
                }
                seekTo(target)
              }}
              onPointerCancel={() => setDragging(null)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  e.stopPropagation()
                  const step = e.key === 'ArrowRight' ? 5 : -5
                  seekTo(position + step)
                } else if (e.key === 'Home') {
                  e.preventDefault()
                  seekTo(0)
                } else if (e.key === 'End') {
                  e.preventDefault()
                  seekTo(duration)
                }
              }}
              className="relative flex-1 h-4 flex items-center cursor-pointer group outline-none touch-none"
            >
              <div
                className="h-[5px] w-full rounded-full overflow-hidden"
                style={{ backgroundColor: palette.track }}
              >
                <div
                  data-media-fill
                  className={`h-full rounded-full ${
                    dragging === null ? 'transition-[width] duration-200 ease-linear' : ''
                  }`}
                  style={{ width: `${fraction * 100}%`, backgroundColor: palette.accent }}
                />
              </div>
              <span
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full shadow pointer-events-none transition-opacity ${
                  dragging !== null ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                }`}
                style={{
                  left: `${fraction * 100}%`,
                  backgroundColor: palette.thumb,
                  boxShadow: `0 0 0 2px ${palette.accentSoft}`
                }}
              />
            </div>
            <span
              data-media-duration
              className="text-[10px] font-semibold tabular-nums leading-none w-7 text-left shrink-0"
              style={{ color: palette.timeText }}
            >
              {formatTime(duration)}
            </span>
          </div>
        ) : (
          <div className="mt-2.5 flex items-center gap-2">
            <span
              className="flex items-center gap-1 text-[9.5px] font-semibold tracking-wider leading-none shrink-0"
              style={{ color: palette.accent }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full animate-pulse"
                style={{ backgroundColor: palette.accent }}
              />
              LIVE
            </span>
            <div
              className="flex-1 h-[5px] rounded-full overflow-hidden"
              style={{ backgroundColor: palette.track }}
            >
              <div
                className="h-full w-full"
                style={{ backgroundColor: palette.accentSoft }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
