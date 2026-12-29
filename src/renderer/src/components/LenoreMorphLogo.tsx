import React, { useEffect, useRef, useState } from 'react'
import type { SpaceTheme } from '../../../shared/types'
import { LENORE_MORPH_POINTS } from './lenoreMorphPoints'
import { ensureMorphLetters } from './lenoreMorphLetters'
import {
  decideInkFromPixels,
  fallbackInkResolution,
  inkName,
  pendingInkResolution,
  samplePlainBackground,
  sampleWallpaper,
  uiInkFor,
  viewportSampleFor,
  type LogoInkResolution
} from './homeLogoInk'

/**
 * Homepage Lenore mark: one monochrome flame that morphs into the word LENORE
 * on hover / touch tap / keyboard focus.
 *
 * Source of truth: `src/renderer/src/assets/lenore-home-white.html` (white
 * ink) and `lenore-home-black.html` (black ink), saved byte-for-byte from the
 * attachments. The morph point tables (`lenoreMorphPoints.ts`), letter tracing
 * (`lenoreMorphLetters.ts`), spring, easing, rotation, draw order and the
 * pointer / focus rules are the demo's own code with TypeScript types added.
 * The demo carried two copies of the file that differed only in ink and the
 * default shadow colour; here a single component takes the ink from
 * `homeLogoInk.ts`, which samples the pixels behind the logo on mount, on
 * background load/change, on theme change and on resize (debounced, never per
 * animation frame).
 *
 * Integration around the ported code (same spirit as the previous logo):
 *  - the rAF loop stops once the morph has settled (rest or fully morphed);
 *    an idle canvas repaints only when the ink/halo, DPR or traced letters
 *    change;
 *  - prefers-reduced-motion switches between flame and word instantly;
 *  - the backing store follows devicePixelRatio (capped at 3) so the flame and
 *    the traced word stay sharp on high-DPI displays;
 *  - the canvas keeps the demo's 900x700 framing inside `.home-morph-logo`,
 *    which positions it around the 112px logo slot, so its transparent margins
 *    never block clicks on the search bar or anything else.
 */

export interface LenoreMorphLogoProps {
  /** Wallpaper painted full-bleed behind the logo, or null for the plain canvas. */
  wallpaperUrl: string | null
  /** Theme drawn on the homepage (its opaque stops stand in for the OS backdrop). */
  theme: SpaceTheme
  isLightBg: boolean
  isOled: boolean
  /** Global Transparency slider value (0-100). */
  transparency: number
  /** Effective grain layer opacity; only its changes matter (noise veil is ~3%). */
  grainOpacity: number
  /** HomePage root `background` CSS string (sheen, glows, tint wash). */
  homeBackgroundCss: string
  /**
   * Externally controlled morph target (0 = flame, 1 = LENORE word). When set,
   * pointer / focus interaction is ignored and the parent drives the
   * animation (the first-run hero autoplays flame -> LENORE). Null/undefined
   * keeps the homepage hover / tap / focus behaviour.
   */
  controlledGoal?: number | null
  style?: React.CSSProperties
}

function clampGoal(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.max(0, Math.min(1, value))
}

const INK_DEBOUNCE_MS = 120

function sameResolution(a: LogoInkResolution, b: LogoInkResolution): boolean {
  return a.ink === b.ink && a.halo === b.halo && a.source === b.source && a.reason === b.reason
}

export const LenoreMorphLogo: React.FC<LenoreMorphLogoProps> = ({
  wallpaperUrl,
  theme,
  isLightBg,
  isOled,
  transparency,
  grainOpacity,
  homeBackgroundCss,
  controlledGoal = null,
  style
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  // Latest externally controlled goal (null = homepage hover / tap behaviour).
  const controlledGoalRef = useRef<number | null>(clampGoal(controlledGoal))
  // Set by the animation effect so prop changes can retarget the spring.
  const applyControlledRef = useRef<((next: number | null) => void) | null>(null)
  // Latest resolved ink; read by render() on every frame / idle redraw.
  const lookRef = useRef<LogoInkResolution>(pendingInkResolution(uiInkFor(isLightBg)))
  // Set by the animation effect: repaints the canvas when the loop is idle.
  const redrawRef = useRef<(() => void) | null>(null)
  const generationRef = useRef(0)
  const [inkState, setInkState] = useState<LogoInkResolution>(() =>
    pendingInkResolution(uiInkFor(isLightBg))
  )
  // Bumped (throttled) when the homepage box resizes, so the ink is re-sampled.
  const [layoutTick, setLayoutTick] = useState(0)

  // ---- ported animation (runs once per mount) --------------------------------
  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    const ctx2d = cv.getContext('2d')
    if (!ctx2d) return
    const x: CanvasRenderingContext2D = ctx2d
    let disposed = false

    // Letter targets are traced from the locally bundled Space Grotesk face
    // (same sequence as the demo): load the font, rewrite pair[1] in place.
    void ensureMorphLetters().then((updated) => {
      if (!disposed && updated) redrawRef.current?.()
    })

    // Backing store: 900x700 logical units scaled by the device pixel ratio
    // (same cap as the demo). Re-applied when the window moves to another
    // display / DPI so the mark stays sharp.
    let dpr = 0
    const syncDpr = (): boolean => {
      const next = Math.min(3, window.devicePixelRatio || 1)
      if (next === dpr) return false
      dpr = next
      cv.width = 900 * dpr
      cv.height = 700 * dpr
      x.setTransform(dpr, 0, 0, dpr, 0, 0)
      return true
    }

    let p = 0
    let v = 0
    let goal = controlledGoalRef.current ?? 0
    let last = 0
    let pin = false
    let raf = 0
    const ease = (t: number): number =>
      t < 0 ? 0 : t > 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10)

    // Draws the current state p with the latest ink / halo. Split out of the
    // demo's frame() so the same drawing code serves the spring loop, the
    // instant reduced-motion switch and idle redraws (ink, DPI, letters).
    function render(): void {
      const look = lookRef.current
      x.clearRect(0, 0, 900, 700)
      x.fillStyle = look.ink
      // Demo default: white ink carries #0005, black ink #0002, blur 14*dpr.
      // Halo (neither ink clears 3:1 on the background): a stronger
      // opposite-colour shadow / glow around the same silhouette.
      if (look.halo) {
        x.shadowColor = look.ink === '#fff' ? 'rgba(0, 0, 0, 0.72)' : 'rgba(255, 255, 255, 0.8)'
        x.shadowBlur = 18 * dpr
      } else {
        x.shadowColor = look.ink === '#fff' ? '#0005' : '#0002'
        x.shadowBlur = 14 * dpr
      }
      LENORE_MORPH_POINTS.forEach(([a, b], i) => {
        const k = ease((p - 0.03 * i) / 0.79)
        const r = -0.2 * Math.sin(Math.PI * k)
        const c = Math.cos(r)
        const s = Math.sin(r)
        x.beginPath()
        for (let j = 0; j < a.length; j += 2) {
          const X = a[j] + (b[j] - a[j]) * k - 450
          const Y = a[j + 1] + (b[j + 1] - a[j + 1]) * k - 330
          x.lineTo(450 + X * c - Y * s, 330 + X * s + Y * c)
        }
        x.fill()
      })
      x.shadowColor = 'transparent'
      x.shadowBlur = 0
    }

    function frame(now: number): void {
      raf = 0
      if (disposed) return
      // The demo runs rAF continuously; here the loop pauses while settled.
      // Resume as if one normal 16 ms frame had elapsed so the first step is
      // the same small step a continuous loop would have taken.
      if (last === 0) last = now - 16
      const dt = Math.min(50, now - last || 16) / 1000
      last = now
      for (let n = 0; n < 4; n++) {
        v += ((64 * (goal - p) - 16 * v) * dt) / 4
        p += (v * dt) / 4
      }
      let settled = false
      if (Math.abs(goal - p) < 0.002 && Math.abs(v) < 0.02) {
        p = goal
        v = 0
        settled = true
      }
      render()
      if (!settled) raf = requestAnimationFrame(frame)
    }

    const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reduced = reducedQuery.matches

    // Start / restart the loop, or jump straight to the target when the user
    // prefers reduced motion (the demo has no reduced-motion path; this keeps
    // the earlier logo's accessibility behaviour).
    function kick(): void {
      if (disposed) return
      if (reduced) {
        if (raf) {
          cancelAnimationFrame(raf)
          raf = 0
        }
        p = goal
        v = 0
        last = 0
        render()
        return
      }
      if (!raf) {
        last = 0
        raf = requestAnimationFrame(frame)
      }
    }

    function setGoal(next: number): void {
      if (goal === next) return
      goal = next
      kick()
    }

    // Controlled mode (first-run hero): the parent retargets the spring; when
    // control is released the mark settles back to the flame at rest.
    const applyControlled = (next: number | null): void => {
      setGoal(next === null ? 0 : next)
    }
    applyControlledRef.current = applyControlled

    // ---- demo hit-testing and pointer / focus rules, with setGoal() --------
    const hit = (e: PointerEvent): boolean => {
      const r = cv.getBoundingClientRect()
      const mx = ((e.clientX - r.left) * 900) / r.width
      const my = ((e.clientY - r.top) * 700) / r.height
      return goal
        ? mx > 60 && mx < 840 && my > 90 && my < 530
        : mx > 230 && mx < 670 && my > 90 && my < 530
    }
    const refreshDpr = (): void => {
      if (syncDpr() && !raf) render()
    }
    const onPointerMove = (e: PointerEvent): void => {
      refreshDpr()
      if (controlledGoalRef.current !== null) return
      if (e.pointerType === 'mouse' && !pin) setGoal(hit(e) ? 1 : 0)
    }
    const onPointerLeave = (e: PointerEvent): void => {
      if (controlledGoalRef.current !== null) return
      if (e.pointerType === 'mouse' && !pin) setGoal(0)
    }
    const onClick = (e: MouseEvent): void => {
      if (controlledGoalRef.current !== null) return
      if ((e as PointerEvent).pointerType === 'mouse') return
      pin = !pin
      setGoal(pin ? 1 : 0)
    }
    const onFocus = (): void => {
      refreshDpr()
      if (controlledGoalRef.current !== null) return
      if (cv.matches(':focus-visible')) setGoal(1)
    }
    const onBlur = (): void => {
      if (controlledGoalRef.current !== null) return
      setGoal(0)
      pin = false
    }
    const onReducedChange = (): void => {
      reduced = reducedQuery.matches
      kick()
    }
    const onResize = refreshDpr

    // devicePixelRatio can change without a window resize (dragging the window
    // to another display, browser zoom). A resolution media query is the main
    // signal; re-arm it for the new ratio each time. Pointer / focus
    // interaction also re-checks the ratio, so a missed event heals on the
    // next hover or Tab.
    let dprQuery: MediaQueryList | null = null
    const onDprChange = (): void => {
      watchDpr()
      refreshDpr()
    }
    function watchDpr(): void {
      if (dprQuery) dprQuery.removeEventListener('change', onDprChange)
      const ratio = Math.round((window.devicePixelRatio || 1) * 100) / 100
      dprQuery = window.matchMedia('(resolution: ' + ratio + 'dppx)')
      dprQuery.addEventListener('change', onDprChange)
    }
    watchDpr()

    cv.addEventListener('pointermove', onPointerMove)
    cv.addEventListener('pointerleave', onPointerLeave)
    cv.addEventListener('click', onClick)
    cv.addEventListener('focus', onFocus)
    cv.addEventListener('blur', onBlur)
    reducedQuery.addEventListener('change', onReducedChange)
    window.addEventListener('resize', onResize)

    const redraw = (): void => {
      if (!disposed && !raf) render()
    }
    redrawRef.current = redraw

    // Draw the initial frame once. Normally goal = 0 / p = 0 (idle at rest);
    // a controlled mount at goal 1 (reduced motion) or a later prop change
    // kicks the spring from here.
    syncDpr()
    render()
    if (goal !== p) kick()

    return () => {
      disposed = true
      if (redrawRef.current === redraw) redrawRef.current = null
      if (applyControlledRef.current === applyControlled) applyControlledRef.current = null
      cv.removeEventListener('pointermove', onPointerMove)
      cv.removeEventListener('pointerleave', onPointerLeave)
      cv.removeEventListener('click', onClick)
      cv.removeEventListener('focus', onFocus)
      cv.removeEventListener('blur', onBlur)
      reducedQuery.removeEventListener('change', onReducedChange)
      window.removeEventListener('resize', onResize)
      if (dprQuery) {
        dprQuery.removeEventListener('change', onDprChange)
        dprQuery = null
      }
      if (raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
  }, [])

  // ---- external goal changes (first-run hero autoplay) ------------------
  useEffect(() => {
    const next = clampGoal(controlledGoal)
    controlledGoalRef.current = next
    applyControlledRef.current?.(next)
  }, [controlledGoal])

  // ---- ink changes: keep the ref current and repaint an idle canvas -------
  useEffect(() => {
    lookRef.current = inkState
    redrawRef.current?.()
  }, [inkState])

  // ---- layout: re-sample when the homepage box / window size changes ------
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const root = canvas.closest('[data-lenore-home]') as HTMLElement | null
    const target = root ?? canvas
    const initial = target.getBoundingClientRect()
    let lastW = initial.width
    let lastH = initial.height
    let raf = 0
    let forcePending = false
    const bump = (force: boolean): void => {
      forcePending = forcePending || force
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const forceNow = forcePending
        forcePending = false
        if (!canvas.isConnected) return
        const r = target.getBoundingClientRect()
        if (!forceNow && r.width === lastW && r.height === lastH) return
        lastW = r.width
        lastH = r.height
        setLayoutTick((t) => t + 1)
      })
    }
    const onWindowResize = (): void => bump(true)
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => bump(false))
        : null
    if (ro) {
      ro.observe(target)
      if (root) ro.observe(canvas)
    }
    window.addEventListener('resize', onWindowResize)
    return () => {
      if (ro) ro.disconnect()
      window.removeEventListener('resize', onWindowResize)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  // ---- background sampling: mount, background load / change, theme, size ---
  useEffect(() => {
    const uiInk = uiInkFor(isLightBg)
    let cancelled = false
    const gen = ++generationRef.current
    let img: HTMLImageElement | null = null

    const apply = (result: LogoInkResolution): void => {
      if (cancelled || gen !== generationRef.current) return
      setInkState((prev) => (sameResolution(prev, result) ? prev : result))
    }
    const fallback = (why: string): void => {
      apply(fallbackInkResolution(uiInk, `${why} Using ${inkName(uiInk)} ink with a halo instead.`))
    }

    const run = (): void => {
      if (cancelled || gen !== generationRef.current) return
      const canvas = canvasRef.current
      if (!canvas || !canvas.isConnected) return
      const vp = viewportSampleFor(canvas.getBoundingClientRect())
      if (!vp) return
      const root = canvas.closest('[data-lenore-home]') as HTMLElement | null
      const homeRect = root ? root.getBoundingClientRect() : canvas.getBoundingClientRect()
      if (!(homeRect.width > 0 && homeRect.height > 0)) return

      if (!wallpaperUrl) {
        // Plain canvas: reproduce the shell + homepage CSS layers over an
        // opaque theme base (the OS Acrylic desktop itself is unreadable).
        const shell = document.querySelector('[data-lenore-shell]') as HTMLElement | null
        const plain = samplePlainBackground(
          {
            theme,
            transparency,
            homeBackgroundCss,
            shellRect: shell ? shell.getBoundingClientRect() : homeRect,
            homeRect
          },
          vp
        )
        if ('error' in plain) fallback(`${plain.error}`)
        else apply(decideInkFromPixels(plain.data, uiInk, 'css-gradient'))
        return
      }

      // Wallpaper: sample the real image the way object-cover paints it. The
      // plain approximation is only needed underneath a translucent wallpaper.
      // The CORS request lets the main process's wallpaper scheme return the
      // grant that keeps the offscreen canvas untainted; without it (or if
      // the grant is refused) onerror fires and the fallback ink + halo is
      // used with the reason reported.
      const probe = new Image()
      img = probe
      probe.crossOrigin = 'anonymous'
      probe.decoding = 'async'
      probe.onload = (): void => {
        if (cancelled || gen !== generationRef.current) return
        const shell = document.querySelector('[data-lenore-shell]') as HTMLElement | null
        const plain = samplePlainBackground(
          {
            theme,
            transparency,
            homeBackgroundCss,
            shellRect: shell ? shell.getBoundingClientRect() : homeRect,
            homeRect
          },
          vp
        )
        const sampled = sampleWallpaper(probe, homeRect, vp, 'error' in plain ? null : plain)
        if ('error' in sampled) {
          fallback(`${sampled.error}`)
          return
        }
        apply(decideInkFromPixels(sampled.data, uiInk, 'wallpaper'))
      }
      probe.onerror = (): void => {
        if (cancelled || gen !== generationRef.current) return
        fallback('The wallpaper image could not be loaded.')
      }
      probe.src = wallpaperUrl
    }

    const timer = window.setTimeout(run, INK_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      if (img) {
        img.onload = null
        img.onerror = null
      }
    }
    // `isOled` and `grainOpacity` do not change the CSS parser inputs, but a
    // theme / Appearance change that flips them should re-check the pixels.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallpaperUrl, theme, isLightBg, isOled, transparency, grainOpacity, homeBackgroundCss, layoutTick])

  return (
    <canvas
      ref={canvasRef}
      data-home-logo
      data-logo-ink={inkState.ink === '#000' ? 'black' : 'white'}
      data-logo-halo={inkState.halo ? 'true' : 'false'}
      data-logo-ink-source={inkState.source}
      data-logo-ink-reason={inkState.reason}
      width={900}
      height={700}
      tabIndex={clampGoal(controlledGoal) === null ? 0 : -1}
      role="img"
      aria-label="Lenore logo"
      className="home-morph-logo"
      style={style}
    />
  )
}
