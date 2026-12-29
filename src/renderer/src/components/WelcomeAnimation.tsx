import React, { useEffect, useRef } from 'react'
import { WELCOME_GLYPHS } from './welcomeGlyphs'

/**
 * First-run welcome animation (ported from the supplied lenore-welcome-animation
 * reference): the Lenore flame morphs into the LENORE wordmark, then each
 * letter flows shape-by-shape into the "Surf in Style" tagline.
 *
 * Only the animation is reused from the reference — not its brown backdrop or
 * click-to-replay handler. The loop runs once and stops after the tagline
 * settles; with prefers-reduced-motion the final tagline is drawn immediately.
 * The ink colour follows the active Light/Dark UI mode.
 */

type Pt = [number, number]
type Piece = [number[], number[]]

const CANVAS_W = 900
const CANVAS_H = 700
const WELCOME_FONT = '700 340px "Space Grotesk Welcome", "Space Grotesk", system-ui, sans-serif'

function ease(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10)
}

function trace(m: Uint8Array, W: number, H: number): Pt[] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && m[y * W + x] === 1
  const D: Pt[] = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1]
  ]
  let best: Pt[] = []
  const seen = new Uint8Array(W * H)
  for (let sy = 0; sy < H; sy++) {
    for (let sx = 0; sx < W; sx++) {
      if (!on(sx, sy) || on(sx - 1, sy) || seen[sy * W + sx]) continue
      let cx = sx
      let cy = sy
      let d = 6
      let first = -1
      const o: Pt[] = []
      for (let n = 0; n < W * H; n++) {
        let k = 0
        let nd = 0
        for (; k < 8; k++) {
          nd = (d + 6 + k) % 8
          if (on(cx + D[nd][0], cy + D[nd][1])) break
        }
        if (k === 8 || (cx === sx && cy === sy && nd === first)) break
        if (first < 0) first = nd
        o.push([cx, cy])
        seen[cy * W + cx] = 1
        cx += D[nd][0]
        cy += D[nd][1]
        d = nd
      }
      if (o.length > best.length) best = o
    }
  }
  return best
}

function hole(m: Uint8Array, W: number, H: number): Pt {
  const out = new Uint8Array(W * H)
  const q: number[] = [0]
  out[0] = 1
  while (q.length) {
    const i = q.pop() as number
    for (const j of [i - 1, i + 1, i - W, i + W]) {
      if (j >= 0 && j < W * H && !m[j] && !out[j]) {
        out[j] = 1
        q.push(j)
      }
    }
  }
  let sx = 0
  let sy = 0
  let n = 0
  for (let i = 0; i < W * H; i++) {
    if (!m[i] && !out[i]) {
      sx += i % W
      sy += (i / W) | 0
      n++
    }
  }
  return n ? [(sx / n) | 0, (sy / n) | 0] : [(W / 2) | 0, (H / 2) | 0]
}

function resample(p: Pt[], N: number): Pt[] {
  const q = p.concat([p[0]])
  const d = [0]
  for (let i = 1; i < q.length; i++) {
    d.push(d[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]))
  }
  let k = 1
  let area = 0
  const r: Pt[] = Array.from({ length: N }, (_, j) => {
    const l = (d[d.length - 1] * j) / N
    while (d[k] < l) k++
    const t = (l - d[k - 1]) / (d[k] - d[k - 1] || 1)
    return [q[k - 1][0] + (q[k][0] - q[k - 1][0]) * t, q[k - 1][1] + (q[k][1] - q[k - 1][1]) * t] as Pt
  })
  r.forEach((a, i) => {
    const b = r[(i + 1) % N]
    area += a[0] * b[1] - b[0] * a[1]
  })
  return area < 0 ? r.reverse() : r
}

function mean(p: Pt[]): Pt {
  return p.reduce<Pt>((s, a) => [s[0] + a[0] / p.length, s[1] + a[1] / p.length], [0, 0])
}

/** Trace the LENORE wordmark into contour pieces sized for the 900x700 stage. */
function traceLenore(): Pt[][] {
  const W = 440
  const H = 460
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const t = c.getContext('2d', { willReadFrequently: true })
  if (!t) return []
  const font = WELCOME_FONT
  t.font = font
  const word = [...'LENORE']
  const adv = word.map((ch) => t.measureText(ch).width / 2)
  const gap = 12
  const total = adv.reduce((a, b) => a + b, 0) + gap * 5
  const sc = Math.min(1, 780 / total)
  const cap = t.measureText('E').actualBoundingBoxAscent / 2
  let left = 450 - (total * sc) / 2
  const pieces: Pt[][] = []
  word.forEach((ch, i) => {
    const maskOf = (): Uint8Array => {
      const d = t.getImageData(0, 0, W, H).data
      const m = new Uint8Array(W * H)
      for (let j = 0; j < m.length; j++) m[j] = d[j * 4 + 3] > 127 ? 1 : 0
      return m
    }
    const draw = (clip: number[] | null): Uint8Array => {
      t.clearRect(0, 0, W, H)
      t.save()
      if (clip) {
        t.beginPath()
        t.rect(clip[0], clip[1], clip[2], clip[3])
        t.clip()
      }
      t.font = font
      t.fillText(ch, 40, 370)
      t.restore()
      return maskOf()
    }
    let clips: (number[] | null)[] = [null]
    if (ch === 'O' || ch === 'R') {
      const [hx, hy] = hole(draw(null), W, H)
      clips =
        ch === 'O'
          ? [
              [0, 0, hx + 2, H],
              [hx - 2, 0, W - hx + 2, H]
            ]
          : [
              [0, 0, W, hy + 2],
              [0, hy - 2, W, H - hy + 2]
            ]
    }
    for (const clip of clips) {
      const o = trace(draw(clip), W, H)
      if (o.length) {
        pieces.push(
          o.map(([X, Y]) => [
            left + ((X - 40) / 2) * sc,
            330 + (cap * sc) / 2 + ((Y - 370) / 2) * sc
          ])
        )
      }
    }
    left += (adv[i] + gap) * sc
  })
  return pieces
}

/** Trace the tagline the same way, so each piece of LENORE can flow into it. */
function tagPieces(text: string, size: number): Pt[][] {
  const W = 440
  const H = 460
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const t = c.getContext('2d', { willReadFrequently: true })
  if (!t) return []
  const font = '700 ' + size * 2 + 'px "Space Grotesk Welcome", "Space Grotesk", system-ui, sans-serif'
  t.font = font
  let left = 450 - t.measureText(text).width / 4
  const out: Pt[][] = []
  ;[...text].forEach((ch) => {
    const mask = (clip: number[] | null): Uint8Array => {
      t.clearRect(0, 0, W, H)
      t.save()
      if (clip) {
        t.beginPath()
        t.rect(clip[0], clip[1], clip[2], clip[3])
        t.clip()
      }
      t.font = font
      t.fillText(ch, 40, 370)
      t.restore()
      const d = t.getImageData(0, 0, W, H).data
      const m = new Uint8Array(W * H)
      for (let j = 0; j < m.length; j++) m[j] = d[j * 4 + 3] > 127 ? 1 : 0
      return m
    }
    if (ch !== ' ') {
      let clips: (number[] | null)[] = [null]
      if (ch === 'e') {
        const hy = hole(mask(null), W, H)[1]
        clips = [
          [0, 0, W, hy + 2],
          [0, hy - 2, W, H - hy + 2]
        ]
      }
      if (ch === 'i') {
        const m = mask(null)
        let seen = false
        for (let y = 0; y < H; y++) {
          const on = m.subarray(y * W, (y + 1) * W).includes(1)
          if (on) seen = true
          else if (seen) {
            clips = [
              [0, 0, W, y],
              [0, y, W, H - y]
            ]
            break
          }
        }
      }
      for (const clip of clips) {
        const o = trace(mask(clip), W, H)
        if (o.length) out.push(o.map(([X, Y]) => [left + (X - 40) / 2, 370 + (Y - 370) / 2]))
      }
    }
    t.font = font
    left += t.measureText(ch).width / 2
  })
  return out
}

/** Map the traced LENORE pieces onto the 8 flame pieces by aligned resampling. */
function prepareLetters(glyphs: Piece[]): void {
  const L = traceLenore()
  if (L.length !== glyphs.length) return
  L.sort((a, b) => mean(a)[0] - mean(b)[0])
  glyphs.forEach((pair, i) => {
    const a: Pt[] = []
    for (let j = 0; j < pair[0].length; j += 2) a.push([pair[0][j], pair[0][j + 1]])
    const N = a.length
    const b = resample(L[i], N)
    const ma = mean(a)
    const mb = mean(b)
    let best = 0
    let min = Infinity
    for (let k = 0; k < N; k++) {
      let e = 0
      for (let j = 0; j < N; j++) {
        const q = b[(j + k) % N]
        e += (a[j][0] - ma[0] - q[0] + mb[0]) ** 2 + (a[j][1] - ma[1] - q[1] + mb[1]) ** 2
      }
      if (e < min) {
        min = e
        best = k
      }
    }
    pair[1] = a.flatMap((_, j) => b[(j + best) % N])
  })
}

/** Map each LENORE letter onto a tagline contour, rotation-aligned. */
function prepareTag(glyphs: Piece[]): [Pt[], Pt[]][] {
  const N = 240
  const L = glyphs.map((pair) => {
    const a: Pt[] = []
    for (let j = 0; j < pair[1].length; j += 2) a.push([pair[1][j], pair[1][j + 1]])
    return resample(a, N)
  })
  const G = tagPieces('Surf in Style', 112).sort((a, b) => mean(a)[0] - mean(b)[0])
  return G.map((g, i) => {
    const a = L[Math.floor((i * L.length) / G.length)]
    const b = resample(g, N)
    const ma = mean(a)
    const mb = mean(b)
    let best = 0
    let min = Infinity
    for (let k = 0; k < N; k++) {
      let e = 0
      for (let j = 0; j < N; j++) {
        const q = b[(j + k) % N]
        e += (a[j][0] - ma[0] - q[0] + mb[0]) ** 2 + (a[j][1] - ma[1] - q[1] + mb[1]) ** 2
      }
      if (e < min) {
        min = e
        best = k
      }
    }
    return [a, a.map((_, j) => b[(j + best) % N])] as [Pt[], Pt[]]
  })
}

export interface WelcomeAnimationProps {
  /** Stroke/fill ink colour: white on dark UI, black on light UI. */
  ink: string
  /** Fired once when the animation has finished (or immediately if motion is reduced). */
  onDone?: () => void
  /** Skip straight to the finished tagline (returning to Welcome after it already played). */
  still?: boolean
  className?: string
}

export function WelcomeAnimation({
  ink,
  onDone,
  still: startStill = false,
  className
}: WelcomeAnimationProps): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const inkRef = useRef(ink)
  inkRef.current = ink
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    const x = cv.getContext('2d')
    if (!x) return
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    cv.width = CANVAS_W * dpr
    cv.height = CANVAS_H * dpr
    x.setTransform(1, 0, 0, 1, 0, 0)
    x.scale(dpr, dpr)

    let cancelled = false
    let raf = 0
    let p = 0
    let v = 0
    let goal = 0
    let last = 0
    let start: number | null = null
    const still =
      startStill ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches)

    // Deep-copy the bundled contours before the letter mapping rewrites pair[1].
    const glyphs: Piece[] = WELCOME_GLYPHS.map(([a, b]): Piece => [Array.from(a), Array.from(b)])
    let T: [Pt[], Pt[]][] = []

    const drawTag = (m: number): void => {
      for (let i = 0; i < T.length; i++) {
        const [a, b] = T[i]
        const k = ease((m - 0.018 * i) / (1 - 0.018 * (T.length - 1)))
        const lift = -26 * Math.sin(Math.PI * k)
        x.beginPath()
        for (let j = 0; j < a.length; j++) {
          const q = a[j]
          const r = b[j]
          x.lineTo(q[0] + (r[0] - q[0]) * k, q[1] + (r[1] - q[1]) * k + lift)
        }
        x.fill()
      }
    }

    const frame = (now: number): void => {
      if (cancelled) return
      const dt = Math.min(50, now - last || 16) / 1000
      last = now
      if (start === null) start = now
      const t = still ? 9 : (now - start) / 1000
      goal = t > 0.55 ? 1 : 0
      if (still) {
        p = 1
        v = 0
      }
      const m = still ? 1 : Math.max(0, Math.min(1, (t - 1.6) / 0.85))
      for (let n = 0; n < 4; n++) {
        v += (64 * (goal - p) - 16 * v) * (dt / 4)
        p += (v * dt) / 4
      }
      if (Math.abs(goal - p) < 0.002 && Math.abs(v) < 0.02) {
        p = goal
        v = 0
      }
      x.clearRect(0, 0, CANVAS_W, CANVAS_H)
      x.fillStyle = inkRef.current
      x.shadowColor = '#0005'
      x.shadowBlur = 14 * dpr
      if (!m) {
        glyphs.forEach(([a, b], i) => {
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
      }
      if (m) drawTag(m)
      if (t < 2.6) {
        raf = requestAnimationFrame(frame)
      } else {
        onDoneRef.current?.()
      }
    }

    void Promise.all([
      document.fonts ? document.fonts.load(WELCOME_FONT) : Promise.resolve([]),
      document.fonts ? document.fonts.ready : Promise.resolve()
    ])
      .catch(() => undefined)
      .then(() => {
        if (cancelled) return
        prepareLetters(glyphs)
        T = prepareTag(glyphs)
        if (still) {
          x.clearRect(0, 0, CANVAS_W, CANVAS_H)
          x.fillStyle = inkRef.current
          x.shadowColor = '#0005'
          x.shadowBlur = 14 * dpr
          drawTag(1)
          onDoneRef.current?.()
          return
        }
        raf = requestAnimationFrame(frame)
      })

    return () => {
      cancelled = true
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      className={className}
      width={CANVAS_W}
      height={CANVAS_H}
      role="img"
      aria-label="Lenore. Surf in Style."
    />
  )
}
