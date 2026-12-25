import { LENORE_MORPH_POINTS } from './lenoreMorphPoints'

/**
 * Letter tracing for the homepage morph.
 *
 * Ported verbatim from the reference demo `lenore-home-black.html` /
 * `lenore-home-white.html`: `trace`, `hole`, `resample`, `letters` and
 * `useLetters` are the demo's own functions with TypeScript types added and
 * nothing else changed. The demo ran:
 *
 *   document.fonts.load('700 340px "Space Grotesk"').catch(()=>{}).then(useLetters)
 *
 * so this module exposes the same sequence as a module-level singleton
 * (`ensureMorphLetters`): load the locally bundled Space Grotesk face, trace
 * LENORE from it, and rewrite `pair[1]` of the generated morph points. The
 * flame points (`pair[0]`) are never touched. If the font cannot load, the
 * canvas falls back to `system-ui` exactly like the demo (no error thrown).
 */

type Pt = [number, number]
type Clip = [number, number, number, number] | null

// Letter shapes are traced from Space Grotesk, so the logo can morph into them
function trace(m: Uint8Array, W: number, H: number): Pt[] {
  const on = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && !!m[y * W + x]
  const D = [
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
  for (let sy = 0; sy < H; sy++)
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
  return best
}

function hole(m: Uint8Array, W: number, H: number): [number, number] {
  const out = new Uint8Array(W * H)
  const q: number[] = [0]
  out[0] = 1
  while (q.length) {
    const i = q.pop() as number
    for (const j of [i - 1, i + 1, i - W, i + W])
      if (j >= 0 && j < W * H && !m[j] && !out[j]) {
        out[j] = 1
        q.push(j)
      }
  }
  let sx = 0
  let sy = 0
  let n = 0
  for (let i = 0; i < W * H; i++)
    if (!m[i] && !out[i]) {
      sx += i % W
      sy += (i / W) | 0
      n++
    }
  return n ? [(sx / n) | 0, (sy / n) | 0] : [(W / 2) | 0, (H / 2) | 0]
}

function resample(p: Pt[], N: number): Pt[] {
  const q = p.concat([p[0]])
  const d = [0]
  for (let i = 1; i < q.length; i++)
    d.push(d[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]))
  let k = 1
  let area = 0
  const r = Array.from({ length: N }, (_, j): Pt => {
    const l = (d[d.length - 1] * j) / N
    while (d[k] < l) k++
    const t = (l - d[k - 1]) / (d[k] - d[k - 1] || 1)
    return [q[k - 1][0] + (q[k][0] - q[k - 1][0]) * t, q[k - 1][1] + (q[k][1] - q[k - 1][1]) * t]
  })
  r.forEach((a, i) => {
    const b = r[(i + 1) % N]
    area += a[0] * b[1] - b[0] * a[1]
  })
  return area < 0 ? r.reverse() : r
}

function letters(): Pt[][] {
  const W = 440
  const H = 460
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const t = c.getContext('2d', { willReadFrequently: true })
  if (!t) return []
  const font = '700 340px "Space Grotesk",system-ui,sans-serif'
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
    const mask = (): Uint8Array => {
      const d = t.getImageData(0, 0, W, H).data
      const m = new Uint8Array(W * H)
      for (let j = 0; j < m.length; j++) m[j] = d[j * 4 + 3] > 127 ? 1 : 0
      return m
    }
    const draw = (clip: Clip): Uint8Array => {
      t.clearRect(0, 0, W, H)
      t.save()
      if (clip) {
        t.beginPath()
        t.rect(...clip)
        t.clip()
      }
      t.font = font
      t.fillText(ch, 40, 370)
      t.restore()
      return mask()
    }
    let clips: Clip[] = [null]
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
      if (o.length)
        pieces.push(
          o.map(
            ([X, Y]): Pt => [
              left + ((X - 40) / 2) * sc,
              330 + (cap * sc) / 2 + ((Y - 370) / 2) * sc
            ]
          )
        )
    }
    left += (adv[i] + gap) * sc
  })
  return pieces
}

function useLetters(): boolean {
  const mean = (p: Pt[]): Pt =>
    p.reduce((s, a): Pt => [s[0] + a[0] / p.length, s[1] + a[1] / p.length], [0, 0])
  const L = letters()
  if (L.length !== LENORE_MORPH_POINTS.length) return false
  L.sort((a, b) => mean(a)[0] - mean(b)[0])
  LENORE_MORPH_POINTS.forEach((pair, i) => {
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
  return true
}

let pending: Promise<boolean> | null = null

/**
 * Loads the bundled Space Grotesk face once, then rewrites the morph's letter
 * targets from the traced glyphs. Resolves `true` when the points were updated
 * (so an idle canvas should repaint), `false` when tracing was skipped (font
 * fell back and produced an unexpected piece count, or 2D canvas is missing).
 */
export function ensureMorphLetters(): Promise<boolean> {
  if (!pending) {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    if (!fonts) {
      pending = Promise.resolve(false)
    } else {
      pending = fonts
        .load('700 340px "Space Grotesk"')
        .catch(() => [])
        .then(() => {
          try {
            return useLetters()
          } catch {
            return false
          }
        })
    }
  }
  return pending
}
