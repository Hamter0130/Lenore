import { nativeImage } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { getDataDir } from './store'
import { clampAccentForContrast, paletteFromTheme } from '../shared/themeTokens'
import type { HomeWallpaper, SpaceTheme } from '../shared/types'

/** Custom protocol used to serve the homepage wallpaper to the renderer. */
export const WALLPAPER_SCHEME = 'lenore-wallpaper'

/**
 * Image files the homepage wallpaper picker offers. Electron's nativeImage
 * only decodes PNG and JPEG, which is what palette extraction relies on.
 */
export const WALLPAPER_EXTENSIONS = ['png', 'jpg', 'jpeg']
const ALLOWED_EXT = new Set(WALLPAPER_EXTENSIONS.map((ext) => `.${ext}`))

interface RGB {
  r: number
  g: number
  b: number
}

const WHITE: RGB = { r: 255, g: 255, b: 255 }
const BLACK: RGB = { r: 0, g: 0, b: 0 }

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function toHex(c: RGB): string {
  const part = (v: number): string => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`
}

function mix(a: RGB, b: RGB, t: number): RGB {
  const k = clamp(t, 0, 1)
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k }
}

/** Perceived brightness 0..1 (used for the light/dark chrome decision). */
function luma(c: RGB): number {
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255
}

/** Relative sRGB luminance 0..1 (used for accent legibility). */
function relativeLuminance(c: RGB): number {
  const lin = (v: number): number => {
    const s = clamp(v, 0, 255) / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

function saturation(c: RGB): number {
  const max = Math.max(c.r, c.g, c.b)
  const min = Math.min(c.r, c.g, c.b)
  if (max === min) return 0
  const l = (max + min) / 510
  return l > 0.5 ? (max - min) / (510 - max - min) : (max - min) / (max + min)
}

function distSq(a: RGB, b: RGB): number {
  return (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2
}

/** Minimum number of extracted colors offered as dial stops / swatches. */
const MIN_SWATCHES = 6
/** Maximum number of extracted colors offered as dial stops / swatches. */
const MAX_SWATCHES = 8
/** Two extracted colors closer than this (RGB euclidean) are treated as one. */
const SWATCH_MIN_DIST = 44

/**
 * Extracts up to MAX_SWATCHES dominant colors from the sampled pixels with a
 * deterministic 4-bit-per-channel histogram: the most populated color buckets
 * win, near-duplicates are skipped, and the result is ordered dark → light.
 * Flat images are topped up with lighter/deeper variants of the accent so the
 * dial always has enough stops to step through.
 */
function extractSwatches(pixels: RGB[], accent: RGB): RGB[] {
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>()
  for (const p of pixels) {
    const key = ((p.r >> 4) << 8) | ((p.g >> 4) << 4) | (p.b >> 4)
    const b = buckets.get(key)
    if (b) {
      b.r += p.r
      b.g += p.g
      b.b += p.b
      b.n++
    } else {
      buckets.set(key, { r: p.r, g: p.g, b: p.b, n: 1 })
    }
  }
  const ranked = [...buckets.values()].sort((a, b) => b.n - a.n)
  const picked: RGB[] = []
  for (const b of ranked) {
    if (picked.length >= MAX_SWATCHES) break
    const c = { r: b.r / b.n, g: b.g / b.n, b: b.b / b.n }
    if (picked.some((p) => distSq(p, c) < SWATCH_MIN_DIST * SWATCH_MIN_DIST)) continue
    picked.push(c)
  }
  if (picked.length < MAX_SWATCHES) {
    // Second pass with a looser threshold so busy-but-similar images still
    // yield distinct stops before falling back to tonal variants.
    for (const b of ranked) {
      if (picked.length >= MAX_SWATCHES) break
      const c = { r: b.r / b.n, g: b.g / b.n, b: b.b / b.n }
      if (picked.some((p) => distSq(p, c) < 28 * 28)) continue
      picked.push(c)
    }
  }
  if (picked.length < MIN_SWATCHES) {
    const base = picked[0] || accent
    const variants: RGB[] = [
      mix(accent, WHITE, 0.34),
      mix(accent, BLACK, 0.28),
      mix(base, WHITE, 0.55),
      mix(base, BLACK, 0.45),
      mix(accent, WHITE, 0.62),
      mix(accent, BLACK, 0.52)
    ]
    for (const v of variants) {
      if (picked.length >= MIN_SWATCHES) break
      if (picked.some((p) => distSq(p, v) < 24 * 24)) continue
      picked.push(v)
    }
    // Absolute floor: keep adding tonal steps even if everything is close.
    let t = 0.2
    while (picked.length < MIN_SWATCHES && t < 0.96) {
      const v = mix(accent, picked.length % 2 === 0 ? WHITE : BLACK, t)
      if (!picked.some((p) => distSq(p, v) < 8 * 8)) picked.push(v)
      t += 0.12
    }
  }
  return picked.sort((a, b) => luma(a) - luma(b))
}

/** SHA-1 of a file's bytes; identifies the same image across active/saved copies. */
export function wallpaperFileHash(filePath: string): string | null {
  try {
    return createHash('sha1').update(readFileSync(filePath)).digest('hex')
  } catch {
    return null
  }
}

/**
 * Derives a SpaceTheme from a wallpaper image: k-means dominant colors become
 * the gradient stops and the most vivid color becomes the accent. The derived
 * theme is always Dark UI (`contrast: 'light'`, `toneMode: 'dark'`): Lenore
 * defaults every theme and Space to Dark Mode, so a bright wallpaper no longer
 * flips the chrome to a pale light surface on its own. The palette still keeps
 * both pre-clamped accents so an explicit Tone = Light choice can use it.
 */
export function deriveWallpaperTheme(sourcePath: string): SpaceTheme | null {
  const image = nativeImage.createFromPath(sourcePath)
  if (image.isEmpty()) return null

  // Downscale first: a 48×48 sample is plenty for palette extraction and keeps
  // the k-means pass trivially fast.
  const small = image.resize({ width: 48, height: 48, quality: 'good' })
  const { width, height } = small.getSize()
  const bitmap = small.toBitmap() // BGRA, 4 bytes per pixel
  const pixels: RGB[] = []
  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    const b = bitmap[i]
    const g = bitmap[i + 1]
    const r = bitmap[i + 2]
    const a = bitmap[i + 3]
    if (a < 32) continue
    pixels.push({ r, g, b })
  }
  if (pixels.length === 0 || width === 0 || height === 0) return null

  const avg: RGB = {
    r: pixels.reduce((sum, p) => sum + p.r, 0) / pixels.length,
    g: pixels.reduce((sum, p) => sum + p.g, 0) / pixels.length,
    b: pixels.reduce((sum, p) => sum + p.b, 0) / pixels.length
  }
  // Dark Mode default: a wallpaper never flips the chrome to Light UI by
  // itself (only an explicit Tone = Light choice does).
  const contrast: SpaceTheme['contrast'] = 'light'

  // --- k-means (k = 3), seeded by luminance percentiles for stable results ---
  const sorted = [...pixels].sort((a, b) => luma(a) - luma(b))
  const centroids: RGB[] = [0.12, 0.5, 0.88].map((q) => ({
    ...sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))]
  }))
  const counts = [0, 0, 0]
  for (let iter = 0; iter < 10; iter++) {
    const sums = centroids.map(() => ({ r: 0, g: 0, b: 0, n: 0 }))
    for (const p of pixels) {
      let best = 0
      let bestD = Infinity
      for (let i = 0; i < centroids.length; i++) {
        const d = distSq(p, centroids[i])
        if (d < bestD) {
          bestD = d
          best = i
        }
      }
      sums[best].r += p.r
      sums[best].g += p.g
      sums[best].b += p.b
      sums[best].n++
    }
    for (let i = 0; i < centroids.length; i++) {
      counts[i] = sums[i].n
      if (sums[i].n > 0) {
        centroids[i] = { r: sums[i].r / sums[i].n, g: sums[i].g / sums[i].n, b: sums[i].b / sums[i].n }
      }
    }
  }

  // Keep the most populated clusters, drop near-duplicates, then order them
  // dark → light so the gradient flows like a soft sky.
  const ranked = centroids
    .map((c, i) => ({ c, count: counts[i] }))
    .sort((a, b) => b.count - a.count)
  const distinct: RGB[] = []
  for (const { c } of ranked) {
    if (!distinct.some((d) => distSq(d, c) < 20 * 20)) distinct.push(c)
  }
  // Blend stops slightly toward the average so contrasting regions (e.g. a
  // sunset highlight) stay harmonious instead of clashing.
  const stops = distinct
    .slice(0, 3)
    .map((c) => mix(c, avg, 0.1))
    .sort((a, b) => relativeLuminance(a) - relativeLuminance(b))
  let colors: [string, string] | [string, string, string]
  if (stops.length >= 3) {
    colors = [toHex(stops[0]), toHex(stops[1]), toHex(stops[2])]
  } else if (stops.length === 2) {
    colors = [toHex(stops[0]), toHex(stops[1])]
  } else {
    const base = stops[0] || avg
    const pair = mix(base, WHITE, 0.16)
    colors = [toHex(base), toHex(pair)]
  }

  // --- Accent: the most vivid pixel, lifted/darkened until it reads on chrome ---
  let vivid: RGB | null = null
  let vividScore = 0
  for (const p of pixels) {
    const s = saturation(p)
    if (s < 0.14) continue
    const l = relativeLuminance(p)
    // Favour saturated mid-tones; very dark/bright colors make poor accents.
    const score = s * (0.5 + 0.5 * (1 - Math.abs(luma(p) - 0.5) * 1.4))
    if (score > vividScore) {
      vividScore = score
      vivid = p
    }
  }
  const rawAccent: RGB = vivid ? { ...vivid } : mix(avg, WHITE, 0.5)
  // Pre-clamp the accent for BOTH chrome modes (dark UI and light UI) so the
  // Theme Engine can switch Light/Dark without re-reading the image. Dark UI
  // tolerates lighter accents (0.7 ceiling); light UI needs deeper ones (0.46).
  const rawAccentHex = toHex(rawAccent)
  const accentOnDark = clampAccentForContrast(rawAccentHex, 'light')
  const accentOnLight = clampAccentForContrast(rawAccentHex, 'dark')

  // Extracted dominant colors (dark → light) power the "From wallpaper"
  // swatches and the Advanced Dial's stops.
  const swatches = extractSwatches(pixels, rawAccent).map(toHex)

  return {
    id: 'wallpaper',
    name: 'Wallpaper',
    colors,
    angle: 145,
    grain: 0,
    glassOpacity: 0.24,
    accent: accentOnDark,
    contrast,
    toneMode: 'dark',
    vibrancy: 0.9,
    harmony: 'analogous',
    presetSource: 'custom',
    wallpaperPalette: { colors, accentOnDark, accentOnLight, contrast, swatches }
  }
}

// ---------------------------------------------------------------------------
// Wallpaper storage (inside the app's data folder so the image keeps working
// even if the user moves or deletes the original file).
// ---------------------------------------------------------------------------

export function wallpapersDir(): string {
  const dir = join(getDataDir(), 'wallpapers')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function wallpaperUrl(file: string, version: number): string {
  return `${WALLPAPER_SCHEME}://home/${encodeURIComponent(file)}?v=${version}`
}

/** Resolves a stored wallpaper file name to a path (null if missing/unsafe). */
export function resolveWallpaperPath(file: string | null | undefined): string | null {
  if (!file || /[\\/]/.test(file) || file.includes('..')) return null
  const candidate = join(wallpapersDir(), file)
  return existsSync(candidate) ? candidate : null
}

export function wallpaperFileExists(file: string): boolean {
  return resolveWallpaperPath(file) !== null
}

/** Deletes the stored wallpaper file (if any). */
export function deleteWallpaperFile(file: string | null | undefined): void {
  const p = resolveWallpaperPath(file)
  if (!p) return
  try {
    unlinkSync(p)
  } catch {
    // ignore
  }
}

/**
 * Validates, copies and analyses a wallpaper image. Throws a user-facing
 * message when the file is not a supported image.
 */
export function buildHomeWallpaper(sourcePath: string): HomeWallpaper {
  const ext = extname(sourcePath).toLowerCase()
  if (!ALLOWED_EXT.has(ext)) {
    throw new Error('Unsupported image type. Choose a PNG or JPG image.')
  }
  const theme = deriveWallpaperTheme(sourcePath)
  if (!theme) {
    throw new Error("Couldn't read that image. Try a PNG or JPG file.")
  }
  const dir = wallpapersDir()
  // Only one active homepage wallpaper is kept at a time. Saved library
  // copies (`saved-*`) live in the same folder and must survive this cleanup.
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('home-')) continue
    try {
      unlinkSync(join(dir, name))
    } catch {
      // ignore
    }
  }
  const file = `home-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
  copyFileSync(sourcePath, join(dir, file))
  const addedAt = Date.now()
  const palette = paletteFromTheme(theme, file)
  if (palette) theme.wallpaperPalette = palette
  const hash = wallpaperFileHash(join(dir, file))
  const record: HomeWallpaper = { file, url: wallpaperUrl(file, addedAt), theme, addedAt }
  if (hash) record.hash = hash
  return record
}

/**
 * Copies an existing image file into the Saved Wallpapers library
 * (`saved-*` in the wallpapers folder) and derives its palette. Never touches
 * the active `home-*` file.
 */
export function buildSavedWallpaper(sourcePath: string): HomeWallpaper {
  const ext = extname(sourcePath).toLowerCase()
  if (!ALLOWED_EXT.has(ext)) {
    throw new Error('Unsupported image type. Choose a PNG or JPG image.')
  }
  const theme = deriveWallpaperTheme(sourcePath)
  if (!theme) {
    throw new Error("Couldn't read that image. Try a PNG or JPG file.")
  }
  const dir = wallpapersDir()
  const file = `saved-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
  const dest = join(dir, file)
  copyFileSync(sourcePath, dest)
  const addedAt = Date.now()
  const palette = paletteFromTheme(theme, file)
  if (palette) theme.wallpaperPalette = palette
  const hash = wallpaperFileHash(dest)
  const record: HomeWallpaper = { file, url: wallpaperUrl(file, addedAt), theme, addedAt }
  if (hash) record.hash = hash
  return record
}

/** Removes a saved-library file (only `saved-*` names are ever deleted here). */
export function deleteSavedWallpaperFile(file: string | null | undefined): void {
  if (!file || !file.startsWith('saved-')) return
  deleteWallpaperFile(file)
}
