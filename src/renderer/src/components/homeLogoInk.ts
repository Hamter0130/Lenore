import type { SpaceTheme } from '../../../shared/types'
import { buildThemeGradient } from '../../../shared/themes'
import { themeGradientStops } from '../../../shared/themeTokens'
import { transparencyAlphaFactor } from '../../../shared/appearance'

/**
 * Ink choice for the homepage logo morph.
 *
 * The logo is drawn in pure black or pure white ink, picked from what is
 * actually behind it. We rasterise the sample box (the union of the rest and
 * word hit boxes: canvas x 60..840, y 90..530) into a small grid, score every
 * pixel with WCAG relative luminance and compare the WORST 10% of pixels for
 * each ink (not the average):
 *
 *   black ink contrast = (L + 0.05) / 0.05   -> limited by the darkest decile
 *   white ink contrast = 1.05 / (L + 0.05)   -> limited by the brightest decile
 *
 * The higher worst-case contrast wins; a near tie keeps the UI-mode ink
 * (black on Light UI, white on dark UI). If neither ink reaches 3:1 on its
 * worst 10%, a subtle opposite-colour halo is enabled.
 *
 * Where the pixels come from:
 *  - Wallpaper: the real image (object-cover, centred in the homepage box),
 *    drawn into an offscreen 2D canvas and read with getImageData. Custom
 *    lenore-wallpaper:// images are decoded through the app's privileged
 *    scheme, and any decode/SecurityError falls back safely.
 *  - Plain canvas (no wallpaper): the OS Acrylic/Mica desktop behind the
 *    window is composited by Windows, so its pixels cannot be read from the
 *    renderer. The layers Lenore itself paints are reproduced here instead -
 *    the shell's buildThemeGradient() over the theme's opaque base stops, then
 *    the homepage's own `background` stack - which is exact whenever the
 *    window is opaque and a close approximation over a transparent Acrylic
 *    surface. If any layer cannot be parsed, the UI-mode ink plus halo is
 *    used and the reason is reported.
 */

export type LogoInk = '#000' | '#fff'
export type LogoInkSource = 'pending' | 'wallpaper' | 'css-gradient' | 'fallback'

export interface LogoInkResolution {
  ink: LogoInk
  /** True when neither ink reaches 3:1 and the opposite-colour shadow/glow is drawn. */
  halo: boolean
  source: LogoInkSource
  /** Short human-readable explanation (also exposed as data-logo-ink-reason). */
  reason: string
  /** Worst-10% contrast of white ink (null when no pixels were sampled). */
  worstWhite: number | null
  /** Worst-10% contrast of black ink (null when no pixels were sampled). */
  worstBlack: number | null
  sampleCount: number
}

export interface RectLike {
  left: number
  top: number
  width: number
  height: number
}

export interface ViewportSample {
  x0: number
  y0: number
  width: number
  height: number
  cols: number
  rows: number
}

export interface SampledPixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** Worst-10% contrast an ink must clear before the halo is added. */
export const INK_MIN_CONTRAST = 3
/** Contrast difference inside which the UI-mode ink is kept (avoids flicker). */
const INK_NEAR_TIE = 0.05
/** CSS-pixel sample box on the 900x700 logical canvas: union of both hit boxes. */
export const LOGO_SAMPLE_BOX = { x0: 60, x1: 840, y0: 90, y1: 530 } as const
/** Grid width the sample box is rasterised to (rows follow its aspect ratio). */
export const SAMPLE_COLS = 160

export function uiInkFor(isLightBg: boolean): LogoInk {
  return isLightBg ? '#000' : '#fff'
}

export function inkName(ink: LogoInk): 'black' | 'white' {
  return ink === '#000' ? 'black' : 'white'
}

export function fallbackInkResolution(
  uiInk: LogoInk,
  reason: string,
  source: LogoInkSource = 'fallback'
): LogoInkResolution {
  return { ink: uiInk, halo: true, source, reason, worstWhite: null, worstBlack: null, sampleCount: 0 }
}

export function pendingInkResolution(uiInk: LogoInk): LogoInkResolution {
  return fallbackInkResolution(uiInk, 'Sampling the background behind the logo…', 'pending')
}

/**
 * Maps the canvas-relative sample box onto the viewport and picks the raster
 * grid size (160 wide, height from the box's on-screen aspect ratio ~ 160x90).
 */
export function viewportSampleFor(canvasRect: RectLike): ViewportSample | null {
  if (!(canvasRect.width > 0 && canvasRect.height > 0)) return null
  const x0 = canvasRect.left + (LOGO_SAMPLE_BOX.x0 / 900) * canvasRect.width
  const x1 = canvasRect.left + (LOGO_SAMPLE_BOX.x1 / 900) * canvasRect.width
  const y0 = canvasRect.top + (LOGO_SAMPLE_BOX.y0 / 700) * canvasRect.height
  const y1 = canvasRect.top + (LOGO_SAMPLE_BOX.y1 / 700) * canvasRect.height
  const width = x1 - x0
  const height = y1 - y0
  if (!(width > 0 && height > 0)) return null
  const cols = SAMPLE_COLS
  const rows = Math.max(1, Math.round((cols * height) / width))
  return { x0, y0, width, height, cols, rows }
}

function srgbToLinear(channel: number): number {
  const v = channel / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

/** WCAG 2.x relative luminance of an sRGB colour (channels 0..255). */
export function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

/**
 * Picks the ink from RGBA pixels.
 *
 * Luminances are sorted ascending. For black ink the worst case is the
 * brightest pixel of the darkest 10% (index ceil(n * 0.1) - 1); for white ink
 * it is the darkest pixel of the brightest 10% (index n - ceil(n * 0.1)).
 * Contrast at those two luminances is the minimum contrast the ink can rely on
 * across its hostile decile; the better of the two wins and a halo is added
 * when even the winner is below 3:1.
 */
export function decideInkFromPixels(
  data: Uint8ClampedArray,
  uiInk: LogoInk,
  source: LogoInkSource = 'css-gradient'
): LogoInkResolution {
  const n = Math.floor(data.length / 4)
  if (n === 0) return fallbackInkResolution(uiInk, 'No background pixels were available to sample.')
  const lums = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const o = i * 4
    lums[i] = relativeLuminance(data[o], data[o + 1], data[o + 2])
  }
  lums.sort()
  const tail = Math.max(1, Math.ceil(n * 0.1))
  const darkTailBrightest = lums[tail - 1]
  const lightTailDarkest = lums[n - tail]
  const worstBlack = (darkTailBrightest + 0.05) / 0.05
  const worstWhite = 1.05 / (lightTailDarkest + 0.05)

  const preferred: LogoInk = uiInk
  const other: LogoInk = uiInk === '#000' ? '#fff' : '#000'
  const preferredScore = preferred === '#000' ? worstBlack : worstWhite
  const otherScore = other === '#000' ? worstBlack : worstWhite
  const ink: LogoInk =
    Math.abs(preferredScore - otherScore) <= INK_NEAR_TIE
      ? preferred
      : otherScore > preferredScore
        ? other
        : preferred

  const best = Math.max(worstBlack, worstWhite)
  const halo = best < INK_MIN_CONTRAST
  const inkLabel = ink === '#000' ? 'Black' : 'White'
  const basis = halo
    ? `neither ink clears ${INK_MIN_CONTRAST}:1 on its worst 10% -> halo`
    : `worst 10% clears ${INK_MIN_CONTRAST}:1`
  return {
    ink,
    halo,
    source,
    reason: `${inkLabel} ink (${basis}; black ${worstBlack.toFixed(2)}:1, white ${worstWhite.toFixed(2)}:1).`,
    worstWhite,
    worstBlack,
    sampleCount: n
  }
}

/**
 * Rasterises the wallpaper the way `<img class="object-cover">` paints it
 * (centred crop inside the homepage box), sampling only the logo sample box.
 * Non-opaque wallpaper pixels are composited over `under` when provided.
 */
export function sampleWallpaper(
  img: HTMLImageElement,
  rootRect: RectLike,
  vp: ViewportSample,
  under: SampledPixels | null
): SampledPixels | { error: string } {
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  if (!(nw > 0 && nh > 0)) return { error: 'The wallpaper image has no decoded pixels yet.' }
  if (!(rootRect.width > 0 && rootRect.height > 0)) {
    return { error: 'The homepage has no layout box to fit the wallpaper to.' }
  }
  // CSS object-fit: cover with the default object-position: 50% 50%.
  const scale = Math.max(rootRect.width / nw, rootRect.height / nh)
  const drawW = nw * scale
  const drawH = nh * scale
  const dx = rootRect.left + (rootRect.width - drawW) / 2
  const dy = rootRect.top + (rootRect.height - drawH) / 2
  const sx = (vp.x0 - dx) / scale
  const sy = (vp.y0 - dy) / scale
  const sw = vp.width / scale
  const sh = vp.height / scale

  const canvas = document.createElement('canvas')
  canvas.width = vp.cols
  canvas.height = vp.rows
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return { error: 'A 2D canvas is unavailable in this renderer.' }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  try {
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, vp.cols, vp.rows)
    const data = ctx.getImageData(0, 0, vp.cols, vp.rows).data
    if (under && under.data.length === data.length) {
      let hasAlpha = false
      for (let o = 3; o < data.length; o += 4) {
        if (data[o] < 255) {
          hasAlpha = true
          break
        }
      }
      if (hasAlpha) {
        for (let o = 0; o < data.length; o += 4) {
          const a = data[o + 3] / 255
          if (a < 1) {
            data[o] = Math.round(data[o] * a + under.data[o] * (1 - a))
            data[o + 1] = Math.round(data[o + 1] * a + under.data[o + 1] * (1 - a))
            data[o + 2] = Math.round(data[o + 2] * a + under.data[o + 2] * (1 - a))
            data[o + 3] = 255
          }
        }
      }
    }
    return { data, width: vp.cols, height: vp.rows }
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    return { error: `The wallpaper pixels could not be read (${detail}).` }
  }
}

// ---- CSS background rasteriser (plain canvas, no wallpaper) ----------------

interface RGBA {
  r: number
  g: number
  b: number
  a: number
}

interface GradientStop extends RGBA {
  pos: number
}

type BackgroundLayer =
  | { kind: 'color'; color: RGBA }
  | { kind: 'linear'; angleDeg: number; stops: GradientStop[] }
  | { kind: 'radial'; cx: number; cy: number; rx: number; ry: number; stops: GradientStop[] }

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/** Splits on commas that sit outside parentheses (`rgba(...)`, gradients). */
function splitTopLevel(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      parts.push(input.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(input.slice(start).trim())
  return parts
}

function parseCssColor(token: string): RGBA | null {
  const t = token.trim().toLowerCase()
  if (!t) return null
  if (t === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  if (t.startsWith('#')) {
    const hex = t.slice(1)
    let r: number
    let g: number
    let b: number
    let a = 1
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0] + hex[0], 16)
      g = parseInt(hex[1] + hex[1], 16)
      b = parseInt(hex[2] + hex[2], 16)
      if (hex.length === 4) a = parseInt(hex[3] + hex[3], 16) / 255
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16)
      g = parseInt(hex.slice(2, 4), 16)
      b = parseInt(hex.slice(4, 6), 16)
      if (hex.length === 8) a = parseInt(hex.slice(6, 8), 16) / 255
    } else {
      return null
    }
    if (![r, g, b, a].every(Number.isFinite)) return null
    return { r, g, b, a }
  }
  const m = t.match(/^rgba?\(([^)]+)\)$/)
  if (!m) return null
  const comps = m[1].split(/[\s,/]+/).filter(Boolean)
  if (comps.length < 3) return null
  const channel = (s: string): number => (s.endsWith('%') ? parseFloat(s) * 2.55 : parseFloat(s))
  const r = Math.max(0, Math.min(255, channel(comps[0])))
  const g = Math.max(0, Math.min(255, channel(comps[1])))
  const b = Math.max(0, Math.min(255, channel(comps[2])))
  let a = 1
  if (comps.length >= 4) {
    a = comps[3].endsWith('%') ? parseFloat(comps[3]) / 100 : parseFloat(comps[3])
    a = clamp01(a)
  }
  if (![r, g, b, a].every(Number.isFinite)) return null
  return { r, g, b, a }
}

function parseStop(token: string, fallbackPos: number): GradientStop | null {
  const m = token.match(/^(.*\S)\s+(-?\d+(?:\.\d+)?)%\s*$/)
  const colorToken = m ? m[1] : token
  const pos = m ? parseFloat(m[2]) / 100 : fallbackPos
  const color = parseCssColor(colorToken)
  if (!color || !Number.isFinite(pos)) return null
  return { pos, ...color }
}

function parseBackgroundLayer(raw: string): BackgroundLayer | null {
  const s = raw.trim()
  const solid = parseCssColor(s)
  if (solid) return { kind: 'color', color: solid }
  const gm = s.match(/^(linear|radial)-gradient\(([\s\S]*)\)$/i)
  if (!gm) return null
  const kind = gm[1].toLowerCase()
  const args = splitTopLevel(gm[2])
  if (!args.length) return null

  if (kind === 'linear') {
    // buildThemeGradient / HomePage only emit `<angle>deg` or a bare stop list
    // (which CSS treats as 180deg, top to bottom).
    let angleDeg = 180
    let start = 0
    const am = args[0].match(/^(-?\d+(?:\.\d+)?)deg$/i)
    if (am) {
      angleDeg = parseFloat(am[1])
      start = 1
    }
    const stops: GradientStop[] = []
    for (let i = start; i < args.length; i++) {
      const st = parseStop(args[i], stops.length ? stops[stops.length - 1].pos : 0)
      if (!st) return null
      stops.push(st)
    }
    return stops.length ? { kind: 'linear', angleDeg, stops } : null
  }

  // radial-gradient([shape] [rx% ry%] [at x% y%], stops...)
  let cx = 0.5
  let cy = 0.5
  let rx = 0.5
  let ry = 0.5
  let start = 0
  if (!/^(?:rgba?\(|#[0-9a-f]{3,8}(?:\s|$)|transparent(?:\s|$))/i.test(args[0])) {
    start = 1
    let desc = args[0].trim()
    const sm = desc.match(/^(ellipse|circle)\b\s*/i)
    if (sm) desc = desc.slice(sm[0].length).trim()
    const atParts = desc.split(/\s+at\s+/i)
    const sizePart = atParts[0].trim()
    const posPart = atParts.length > 1 ? atParts[1].trim() : ''
    const pct = (t: string): number | null => {
      const pm = t.match(/^(-?\d+(?:\.\d+)?)%$/)
      return pm ? parseFloat(pm[1]) / 100 : null
    }
    if (sizePart) {
      const vals = sizePart
        .split(/\s+/)
        .filter(Boolean)
        .map(pct)
        .filter((v): v is number => v !== null)
      // A single percentage uses the same radius on both axes, which covers
      // every percentage-sized layer these builders emit.
      if (vals.length >= 2) {
        rx = vals[0]
        ry = vals[1]
      } else if (vals.length === 1) {
        rx = vals[0]
        ry = vals[0]
      }
    }
    if (posPart) {
      const toks = posPart.split(/\s+/).filter(Boolean)
      const xs = toks[0] ? pct(toks[0]) : null
      const ys = toks[1] ? pct(toks[1]) : null
      if (xs !== null) cx = xs
      if (ys !== null) cy = ys
    }
  }
  if (!(rx > 0 && ry > 0)) return null
  const stops: GradientStop[] = []
  for (let i = start; i < args.length; i++) {
    const st = parseStop(args[i], stops.length ? stops[stops.length - 1].pos : 0)
    if (!st) return null
    stops.push(st)
  }
  return stops.length ? { kind: 'radial', cx, cy, rx, ry, stops } : null
}

function parseBackgroundLayers(css: string): BackgroundLayer[] | null {
  const parts = splitTopLevel(css)
  const layers: BackgroundLayer[] = []
  for (const part of parts) {
    const layer = parseBackgroundLayer(part)
    if (!layer) return null
    layers.push(layer)
  }
  return layers.length ? layers : null
}

/** CSS gradients interpolate in premultiplied alpha by default. */
function mixStopsPremultiplied(a: GradientStop, b: GradientStop, f: number): RGBA {
  const alpha = a.a + (b.a - a.a) * f
  if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 }
  const r = (a.r * a.a + (b.r * b.a - a.r * a.a) * f) / alpha
  const g = (a.g * a.a + (b.g * b.a - a.g * a.a) * f) / alpha
  const bl = (a.b * a.a + (b.b * b.a - a.b * a.a) * f) / alpha
  return { r, g, b: bl, a: alpha }
}

function evalStops(stops: GradientStop[], t: number): RGBA {
  const first = stops[0]
  if (t <= first.pos) return { r: first.r, g: first.g, b: first.b, a: first.a }
  const last = stops[stops.length - 1]
  if (t >= last.pos) return { r: last.r, g: last.g, b: last.b, a: last.a }
  for (let i = 1; i < stops.length; i++) {
    const b = stops[i]
    if (t <= b.pos) {
      const a = stops[i - 1]
      const span = b.pos - a.pos
      return mixStopsPremultiplied(a, b, span > 0 ? clamp01((t - a.pos) / span) : 1)
    }
  }
  return { r: last.r, g: last.g, b: last.b, a: last.a }
}

function evalLayer(
  layer: BackgroundLayer,
  u: number,
  v: number,
  boxW: number,
  boxH: number
): RGBA {
  if (layer.kind === 'color') return layer.color
  if (layer.kind === 'linear') {
    const rad = (layer.angleDeg * Math.PI) / 180
    const dirX = Math.sin(rad)
    const dirY = -Math.cos(rad)
    const len = Math.abs(boxW * dirX) + Math.abs(boxH * dirY)
    const t = len > 0 ? 0.5 + ((u - 0.5) * boxW * dirX + (v - 0.5) * boxH * dirY) / len : 0.5
    return evalStops(layer.stops, t)
  }
  const dx = (u - layer.cx) / layer.rx
  const dy = (v - layer.cy) / layer.ry
  return evalStops(layer.stops, Math.hypot(dx, dy))
}

/** Source-over compositing; `dst` may be translucent. */
function sourceOver(src: RGBA, dst: RGBA): RGBA {
  const sa = src.a
  const da = dst.a
  if (sa <= 0) return dst
  const outA = sa + da * (1 - sa)
  if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 }
  return {
    r: (src.r * sa + dst.r * da * (1 - sa)) / outA,
    g: (src.g * sa + dst.g * da * (1 - sa)) / outA,
    b: (src.b * sa + dst.b * da * (1 - sa)) / outA,
    a: outA
  }
}

export interface PlainBackgroundInputs {
  theme: SpaceTheme
  transparency: number
  /** HomePage root `background` CSS string (sheen, glows, tint wash). */
  homeBackgroundCss: string
  /** `[data-lenore-shell]` box (the shell's buildThemeGradient paints here). */
  shellRect: RectLike
  /** `[data-lenore-home]` box (the homepage background stack paints here). */
  homeRect: RectLike
}

/**
 * Rasterises the no-wallpaper background for the sample grid: the theme's
 * opaque base gradient (a stand-in for the unreadable desktop behind Mica /
 * Acrylic), then the shell gradient layers, then the homepage layers on top.
 * Returns `{ error }` if a layer is not understood.
 */
export function samplePlainBackground(
  inputs: PlainBackgroundInputs,
  vp: ViewportSample
): SampledPixels | { error: string } {
  if (!(inputs.shellRect.width > 0 && inputs.shellRect.height > 0)) {
    return { error: 'The shell has no layout box.' }
  }
  if (!(inputs.homeRect.width > 0 && inputs.homeRect.height > 0)) {
    return { error: 'The homepage has no layout box.' }
  }
  const alphaFactor = transparencyAlphaFactor(inputs.transparency)
  const shellCss = buildThemeGradient(inputs.theme, alphaFactor)
  const shellLayers = parseBackgroundLayers(shellCss)
  if (!shellLayers) {
    return { error: 'The shell gradient could not be reproduced for sampling.' }
  }
  const homeLayers = parseBackgroundLayers(inputs.homeBackgroundCss)
  if (!homeLayers) {
    return { error: 'The homepage background stack could not be reproduced for sampling.' }
  }

  const stops = themeGradientStops(inputs.theme)
  const start = parseCssColor(stops.start) ?? { r: 0, g: 0, b: 0, a: 1 }
  const mid = parseCssColor(stops.mid) ?? start
  const end = parseCssColor(stops.end) ?? start
  const baseLayer: BackgroundLayer = {
    kind: 'linear',
    angleDeg: inputs.theme.angle,
    stops: [
      { pos: 0, ...start, a: 1 },
      { pos: 0.48, ...mid, a: 1 },
      { pos: 1, ...end, a: 1 }
    ]
  }

  const { cols, rows } = vp
  const data = new Uint8ClampedArray(cols * rows * 4)
  const shellW = inputs.shellRect.width
  const shellH = inputs.shellRect.height
  const homeW = inputs.homeRect.width
  const homeH = inputs.homeRect.height

  for (let j = 0; j < rows; j++) {
    const vy = vp.y0 + ((j + 0.5) / rows) * vp.height
    for (let i = 0; i < cols; i++) {
      const vx = vp.x0 + ((i + 0.5) / cols) * vp.width
      const su = (vx - inputs.shellRect.left) / shellW
      const sv = (vy - inputs.shellRect.top) / shellH
      const hu = (vx - inputs.homeRect.left) / homeW
      const hv = (vy - inputs.homeRect.top) / homeH

      // CSS paints the first background layer on top, so composite in reverse.
      let color = evalLayer(baseLayer, su, sv, shellW, shellH)
      color.a = 1
      for (let k = shellLayers.length - 1; k >= 0; k--) {
        color = sourceOver(evalLayer(shellLayers[k], su, sv, shellW, shellH), color)
      }
      for (let k = homeLayers.length - 1; k >= 0; k--) {
        color = sourceOver(evalLayer(homeLayers[k], hu, hv, homeW, homeH), color)
      }

      // The stand-in backdrop is opaque, so `color` should be opaque too; if
      // layered translucency leaves any alpha, resolve it against the base.
      const o = (j * cols + i) * 4
      data[o] = Math.round(color.r)
      data[o + 1] = Math.round(color.g)
      data[o + 2] = Math.round(color.b)
      data[o + 3] = 255
    }
  }
  return { data, width: cols, height: rows }
}
