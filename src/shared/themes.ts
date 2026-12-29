import type { GlassStyle, HomeWallpaper, SpaceTheme, ThemeHarmony, WallpaperPalette } from './types'
import { derivePickerTheme } from './coloredPicker.ts'
import {
  clampAccentForContrast,
  isLightUiTheme,
  isPureBlackTheme,
  normalizeWallpaperPalette,
  paletteFromTheme,
  parseCssColor,
  themeGradientStops
} from './themeTokens.ts'

/** Normalizes any stored/raw value into a valid glass style (default 'acrylic'). */
export function normalizeGlassStyle(value: unknown): GlassStyle {
  // The retired 'liquid' lens mode is migrated to its frosted replacement.
  if (value === 'liquid') return 'frosted'
  return value === 'solid' ||
    value === 'frosted' ||
    value === 'liquid-glass' ||
    value === 'acrylic'
    ? value
    : 'acrylic'
}

/** Clamps a 0..1 glass slider value to two decimals; unusable input uses the fallback. */
function normalizeGlassUnit(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return fallback
  }
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.round(Math.max(0, Math.min(1, n)) * 100) / 100
}

/**
 * Frosted Blur slider 0..1: maps to a 0px..24px backdrop blur on the floating
 * Frosted sidebar. Older profiles that predate the split pass their legacy
 * glassOpacity as `fallback`, so they look unchanged until the slider moves.
 */
export function normalizeGlassBlur(value: unknown, fallback: unknown = 0.25): number {
  return normalizeGlassUnit(value, normalizeGlassUnit(fallback, 0.25))
}

/**
 * Frosted Tint slider 0..1: opacity of the active theme color layered onto the
 * floating Frosted sidebar (0 = clear glass, 1 = full theme color). Falls back
 * to the legacy glassOpacity on older profiles, like the Blur slider.
 */
export function normalizeGlassTint(value: unknown, fallback: unknown = 0.25): number {
  return normalizeGlassUnit(value, normalizeGlassUnit(fallback, 0.25))
}

/**
 * Frosted Darken slider 0..1: opacity of the black layer over the floating
 * Frosted sidebar (0 = untouched glass, 1 = black glass). Profiles saved before
 * the slider existed default to 0, so their glass looks the same.
 */
export function normalizeGlassDarken(value: unknown): number {
  return normalizeGlassUnit(value, 0)
}

/**
 * Resolves the wallpaper palette that applies to a Space: its own attached
 * palette when it matches the current wallpaper, otherwise one derived from
 * the wallpaper's stored theme (older profiles) — or null when no wallpaper
 * is set.
 */
export function wallpaperPaletteFor(
  theme: SpaceTheme,
  wallpaper: HomeWallpaper | null | undefined
): WallpaperPalette | null {
  const derivedOk =
    wallpaper?.theme && Array.isArray(wallpaper.theme.colors) && wallpaper.theme.colors.length >= 2
  if (!wallpaper || !derivedOk) return null
  const attached = normalizeWallpaperPalette(theme?.wallpaperPalette)
  if (attached && (!attached.sourceFile || attached.sourceFile === wallpaper.file)) {
    return { ...attached, sourceFile: wallpaper.file }
  }
  return paletteFromTheme(wallpaper.theme, wallpaper.file)
}

/** Which UI mode a Space renders in (Dark is Lenore's default for every theme). */
export type UiMode = 'dark' | 'light'

/**
 * Single source of truth for a Space's UI mode. Every theme and Space defaults
 * to Dark Mode: ONLY an explicit Tone choice of 'light' (Theme Studio > Tone >
 * Light or the Space popover Dark/Light toggle, both of which write
 * `toneMode`) selects Light UI. Unset / 'auto' / 'dark' all resolve to Dark,
 * so neither the OS appearance nor a pastel preset's luminance can flip the
 * browser to a pale surface on its own.
 */
export function resolveUiMode(theme: SpaceTheme | null | undefined): UiMode {
  return theme?.toneMode === 'light' ? 'light' : 'dark'
}

/**
 * Maps a UI mode onto SpaceTheme.contrast, whose legacy naming is inverted:
 * 'dark' = Light UI (dark ink on pale chrome), 'light' = Dark UI (light ink on
 * deep chrome).
 */
export function contrastForUiMode(mode: UiMode): SpaceTheme['contrast'] {
  return mode === 'light' ? 'dark' : 'light'
}

/** Returns the theme with `toneMode` + `contrast` normalised to its resolved UI mode. */
export function withUiMode(theme: SpaceTheme): SpaceTheme {
  const mode = resolveUiMode(theme)
  return { ...theme, toneMode: mode, contrast: contrastForUiMode(mode) }
}

/**
 * The theme that should be drawn for a Space: the palette derived from the
 * homepage wallpaper when one is set (and the user hasn't explicitly
 * overridden it with a manual preset), otherwise the colors the user chose.
 *
 * The wallpaper contributes its palette (dominant colors + a mode-clamped
 * accent); Glass Style, Blur & tint, the forced website
 * appearance and the dark/light tone choice all stay the Space's own, and the
 * tone is driven solely by `resolveUiMode` (Dark unless `toneMode === 'light'`).
 */
export function themeWithWallpaper(
  theme: SpaceTheme,
  wallpaper: HomeWallpaper | null | undefined
): SpaceTheme {
  if (!theme) return theme
  const mode = resolveUiMode(theme)
  const contrast = contrastForUiMode(mode)
  const palette = wallpaperPaletteFor(theme, wallpaper)
  if (!palette) return withUiMode(theme)

  // A manual preset picked while a wallpaper is set wins over the wallpaper,
  // unless the user picked one of the wallpaper's "From wallpaper" colors: the
  // chosen tint drives the accent over the wallpaper's dominant colors, while
  // the Space's own base preset stays stored underneath for when the
  // wallpaper is removed.
  if (theme.wallpaperOverride === true) {
    const tint = typeof theme.wallpaperTint === 'string' ? theme.wallpaperTint.trim() : ''
    if (!tint || !parseCssColor(tint)) return withUiMode(theme)
    // The picked color drives the whole theme: its gradient stops are derived
    // from the color itself (shell backdrop, sidebar fill, tab strip, panels),
    // not from the wallpaper behind it, so the browser follows the picker.
    // Multi-node picker profiles derive ordered gradient stops + accent from
    // the nodes, polarity, opacity and grain instead of a single tint.
    const derived = theme.colorPicker
      ? derivePickerTheme(theme.colorPicker, { polarity: mode })
      : null
    const pickedColors = derived?.colors ?? colorsFromPickedColor(tint, contrast)
    return {
      ...theme,
      id: 'wallpaper-tint',
      name: 'Picked Color',
      colors: pickedColors ?? palette.colors,
      accent: derived?.accent ?? clampAccentForContrast(tint, contrast),
      contrast,
      toneMode: mode,
      grain: 0,
      presetSource: 'custom',
      wallpaperTint: tint,
      glassStyle: normalizeGlassStyle(theme.glassStyle),
      // Blur & Tint are separate sliders now (legacy profiles fall back to glassOpacity).
      glassBlur: normalizeGlassBlur(theme.glassBlur, theme.glassOpacity ?? 0.25),
      glassTint: normalizeGlassTint(theme.glassTint, theme.glassOpacity ?? 0.25),
      glassDarken: normalizeGlassDarken(theme.glassDarken)
    }
  }

  const accent = mode === 'light' ? palette.accentOnLight : palette.accentOnDark
  const drawn: SpaceTheme = {
    ...theme,
    id: 'wallpaper',
    name: 'Wallpaper',
    colors: palette.colors,
    accent,
    contrast,
    toneMode: mode,
    grain: 0,
    presetSource: 'custom',
    glassStyle: normalizeGlassStyle(theme.glassStyle),
    glassBlur: normalizeGlassBlur(theme.glassBlur, theme.glassOpacity ?? 0.25),
    glassTint: normalizeGlassTint(theme.glassTint, theme.glassOpacity ?? 0.25),
    glassDarken: normalizeGlassDarken(theme.glassDarken)
  }
  delete drawn.wallpaperTint
  return drawn
}

export const THEME_PRESETS: SpaceTheme[] = [
  // Default neutral bases: pure shades of grey with no hue, so menus, chrome
  // and surfaces read apart from page content. Lenore Dark is the lead preset.
  {
    id: 'lenore-dark',
    name: 'Lenore Dark',
    colors: ['#121117', '#191920', '#24242c'],
    angle: 145,
    grain: 0,
    glassOpacity: 0.28,
    glassStyle: 'acrylic',
    accent: '#c9c9d2',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.85,
    harmony: 'monochrome',
    presetSource: 'calm'
  },
  // Pure Black (OLED): true #000000 canvas, elevated #050507-#0A0A0E surfaces
  // and crisp 8% white hairlines. No colour pools, no milky haze, no grain.
  {
    id: 'lenore-pure-black',
    name: 'Lenore Pure Black',
    colors: ['#000000', '#050507', '#0a0a0e'],
    angle: 145,
    grain: 0,
    glassOpacity: 0.28,
    glassStyle: 'acrylic',
    accent: '#eceaef',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.7,
    harmony: 'monochrome',
    presetSource: 'calm'
  },
  {
    id: 'lenore-light',
    name: 'Lenore Light',
    colors: ['#f7f7f8', '#e8e8eb', '#d6d6db'],
    angle: 145,
    grain: 0,
    glassOpacity: 0.5,
    glassStyle: 'acrylic',
    accent: '#4a4a52',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.8,
    harmony: 'monochrome',
    presetSource: 'calm'
  },
  // Lenore Vivid Themes
  {
    id: 'lenore-twilight',
    name: 'Lenore Twilight',
    colors: ['#1e1348', '#6d28d9', '#db2777'],
    angle: 135,
    grain: 0,
    glassOpacity: 0.24,
    glassStyle: 'acrylic',
    accent: '#c4b5fd',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 1.0,
    harmony: 'analogous',
    presetSource: 'vivid'
  },
  {
    id: 'lenore-mint',
    name: 'Lenore Mint',
    colors: ['#c4f1e2', '#86e0c6', '#a5d8ff'],
    angle: 145,
    grain: 0,
    glassOpacity: 0.54,
    glassStyle: 'acrylic',
    accent: '#059669',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.9,
    harmony: 'analogous',
    presetSource: 'vivid'
  },
  {
    id: 'lenore-lavender',
    name: 'Lenore Lavender',
    colors: ['#cfe0fd', '#cfc6fb', '#f6b8dc'],
    angle: 130,
    grain: 0,
    glassOpacity: 0.58,
    glassStyle: 'acrylic',
    accent: '#6366f1',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.9,
    harmony: 'analogous',
    presetSource: 'vivid'
  },
  {
    id: 'lenore-sunset',
    name: 'Lenore Sunset',
    colors: ['#4c0f2a', '#c2410c', '#f59e0b'],
    angle: 120,
    grain: 0,
    glassOpacity: 0.28,
    glassStyle: 'acrylic',
    accent: '#fde68a',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 1.1,
    harmony: 'analogous',
    presetSource: 'vivid'
  },
  {
    id: 'lenore-ocean',
    name: 'Lenore Cobalt',
    colors: ['#0f1f4e', '#1d4ed8', '#0891b2'],
    angle: 140,
    grain: 0,
    glassOpacity: 0.24,
    glassStyle: 'acrylic',
    accent: '#7dd3fc',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 1.0,
    harmony: 'analogous',
    presetSource: 'vivid'
  },
  {
    id: 'lenore-graphite',
    name: 'Lenore Graphite',
    // Cool steel-blue graphite: keeps the metallic monochrome identity while
    // giving the pools real colour energy instead of a flat grey slate.
    colors: ['#0f1420', '#1e2a45', '#3a4a72'],
    angle: 160,
    grain: 0,
    glassOpacity: 0.35,
    glassStyle: 'acrylic',
    accent: '#9db8ee',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.95,
    harmony: 'monochrome',
    presetSource: 'vivid'
  },
  // Lenore Calm Themes
  {
    id: 'lenore-nebula',
    name: 'Lenore Nebula',
    colors: ['#130f33', '#31237a', '#6d28d9'],
    angle: 135,
    grain: 0,
    glassOpacity: 0.24,
    glassStyle: 'acrylic',
    accent: '#a78bfa',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 1.0,
    harmony: 'analogous',
    presetSource: 'calm'
  },
  {
    id: 'lenore-forest',
    name: 'Lenore Matcha Forest',
    colors: ['#0f2617', '#166534', '#65a30d'],
    angle: 150,
    grain: 0,
    glassOpacity: 0.24,
    glassStyle: 'acrylic',
    accent: '#a3e635',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.95,
    harmony: 'analogous',
    presetSource: 'calm'
  },
  {
    id: 'lenore-paper',
    name: 'Lenore Warm Paper',
    colors: ['#f7efe6', '#e9dcd0', '#d9c3b2'],
    angle: 145,
    grain: 0,
    glassOpacity: 0.62,
    glassStyle: 'acrylic',
    accent: '#9c6644',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.75,
    harmony: 'monochrome',
    presetSource: 'calm'
  },
  {
    id: 'lenore-nord',
    name: 'Lenore Nord Frost',
    colors: ['#1c2638', '#35557d', '#5e9fc4'],
    angle: 140,
    grain: 0,
    glassOpacity: 0.3,
    glassStyle: 'acrylic',
    accent: '#88c0d0',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.8,
    harmony: 'monochrome',
    presetSource: 'calm'
  },
  {
    id: 'lenore-rose-quartz',
    name: 'Lenore Rose Quartz',
    colors: ['#3a1530', '#8a2c6b', '#d63f8f'],
    angle: 130,
    grain: 0,
    glassOpacity: 0.25,
    glassStyle: 'acrylic',
    accent: '#f9a8d4',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 1.0,
    harmony: 'analogous',
    presetSource: 'calm'
  },
  {
    id: 'lenore-midnight-amber',
    name: 'Lenore Midnight Amber',
    colors: ['#17130f', '#4a2410', '#b45309'],
    angle: 145,
    grain: 0,
    glassOpacity: 0.28,
    glassStyle: 'acrylic',
    accent: '#fbbf24',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.95,
    harmony: 'analogous',
    presetSource: 'calm'
  },
  // Lenore Cozy Themes — moodboard-led palettes tuned to stay warm and hueful
  // instead of washing into grey. Three are Dark UI (Quiet Forest, Minimal
  // Green, Misty Slate) and three are Light UI (Arabica & Crema, Eucalyptus &
  // Plaster, Dusty Rose & Taupe); each opens in the tone it was designed for
  // and Tone can still flip it. Their swatches are deliberately one step more
  // chromatic than the raw moodboard chips (moss, eucalyptus and plum are
  // lifted out of grey), and `themeTokens.ts` routes ONLY these six preset ids
  // through its Cozy blend path (`COZY_THEME_IDS`), which honours their hue
  // for stops, pools, panels and the accent-tinted hairline.
  {
    // Quiet Forest: deep pine-charcoal base, moss mid, slate-blue end, honey
    // sand accent — basalt + moss + sand dune from the moodboard.
    id: 'lenore-quiet-forest',
    name: 'Quiet Forest',
    colors: ['#1F2521', '#5B7652', '#73838C'],
    angle: 145,
    grain: 0,
    glassOpacity: 0.28,
    glassStyle: 'acrylic',
    accent: '#DFBB82',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.85,
    harmony: 'monochrome',
    presetSource: 'calm'
  },
  {
    // Minimal Green: deep teal-forest #062420 → #17493D → #2B6B52 with a calm
    // sage accent; the pale mist anchor stays in the bloom layer.
    id: 'lenore-minimal-green',
    name: 'Minimal Green',
    colors: ['#062420', '#17493D', '#2B6B52'],
    angle: 150,
    grain: 0,
    glassOpacity: 0.26,
    glassStyle: 'acrylic',
    accent: '#93C4A0',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.85,
    harmony: 'analogous',
    presetSource: 'calm'
  },
  {
    // Arabica & Crema: light UI. Crema → caramel → arabica with a roasted
    // espresso-olive accent; dark ink clears 6.4:1 on the deepest wash stop.
    id: 'lenore-arabica-crema',
    name: 'Arabica & Crema',
    colors: ['#FAE7C9', '#E4BF80', '#B58D5F'],
    angle: 140,
    grain: 0,
    glassOpacity: 0.54,
    glassStyle: 'acrylic',
    accent: '#6F5422',
    contrast: 'dark',
    toneMode: 'light',
    vibrancy: 0.8,
    harmony: 'analogous',
    presetSource: 'calm'
  },
  {
    // Misty Slate: deep blue-cinder → blue chimney → misty sea-lion gradient
    // with a pale blue-dolphin accent so the slate family never reads neutral.
    id: 'lenore-misty-slate',
    name: 'Misty Slate',
    colors: ['#1D2733', '#3E556A', '#6F8AA0'],
    angle: 150,
    grain: 0,
    glassOpacity: 0.28,
    glassStyle: 'acrylic',
    accent: '#C2D3E2',
    contrast: 'light',
    toneMode: 'dark',
    vibrancy: 0.85,
    harmony: 'monochrome',
    presetSource: 'calm'
  },
  {
    // Eucalyptus & Plaster: light UI. Warm plaster → eucalyptus → mist-blue
    // with a deep eucalyptus accent driving pills, underline and tints.
    id: 'lenore-eucalyptus-plaster',
    name: 'Eucalyptus & Plaster',
    colors: ['#F6F2E6', '#86AE97', '#A5C6D9'],
    angle: 140,
    grain: 0,
    glassOpacity: 0.56,
    glassStyle: 'acrylic',
    accent: '#3F6F5C',
    contrast: 'dark',
    toneMode: 'light',
    vibrancy: 0.8,
    harmony: 'analogous',
    presetSource: 'calm'
  },
  {
    // Dusty Rose & Taupe: light UI. Blush-cream → dusty rose → muted blue
    // grey with a dusty plum accent driving pills, underline and tints.
    id: 'lenore-dusty-rose-taupe',
    name: 'Dusty Rose & Taupe',
    colors: ['#F5EBE4', '#DDB7AC', '#96A6C2'],
    angle: 140,
    grain: 0,
    glassOpacity: 0.56,
    glassStyle: 'acrylic',
    accent: '#7E4C6E',
    contrast: 'dark',
    toneMode: 'light',
    vibrancy: 0.8,
    harmony: 'analogous',
    presetSource: 'calm'
  }
]

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6)
  const num = parseInt(full, 16)
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255]
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`
}

export function hslToHex(h: number, s: number, l: number): string {
  const sn = Math.max(0, Math.min(100, s)) / 100
  const ln = Math.max(0, Math.min(100, l)) / 100
  const a = sn * Math.min(ln, 1 - ln)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    const color = ln - a * Math.max(Math.min(k - 3, 9 - k, 1), -1)
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

/** RGB (0-255) -> HSL (h in degrees 0..360, s and l in percent 0..100). */
function rgbToHsl(rgb: { r: number; g: number; b: number }): { h: number; s: number; l: number } {
  const r = rgb.r / 255
  const g = rgb.g / 255
  const b = rgb.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d > 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60
    else if (max === g) h = ((b - r) / d + 2) * 60
    else h = ((r - g) / d + 4) * 60
  }
  return { h, s: s * 100, l: l * 100 }
}

function clampNumber(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value))
}

/**
 * Builds the three gradient stops of a theme from one picked color, so the
 * whole browser — shell backdrop, sidebar fill, tab strip and panels — follows
 * the color chosen in the Advanced Color Picker instead of keeping the
 * wallpaper's (or old preset's) palette with only the accent changed.
 *
 * `contrast` follows the Space theme convention: 'light' = dark chrome with
 * light ink (deep hue-tinted stops rising to a richer bloom); 'dark' = pale
 * chrome with dark ink (airy pastel stops in the same hue family). Neutral
 * picks stay neutral. Returns null when the input is not a usable color.
 */
export function colorsFromPickedColor(
  input: string | null | undefined,
  contrast: 'light' | 'dark'
): [string, string, string] | null {
  const rgb = parseCssColor(input)
  if (!rgb) return null
  const { h, s, l } = rgbToHsl(rgb)
  const hue = ((h % 360) + 360) % 360
  if (contrast === 'dark') {
    return [
      hslToHex(hue, clampNumber(s * 0.55, 0, 64), clampNumber(92 - l * 0.08, 86, 94)),
      hslToHex((hue + 12) % 360, clampNumber(s * 0.7, 0, 74), clampNumber(81 - l * 0.1, 74, 86)),
      hslToHex(
        (hue + 26) % 360,
        clampNumber(s * 0.9 + 4, 0, 88),
        clampNumber(68 - l * 0.12, 58, 72)
      )
    ]
  }
  // Dark chrome (obsidian base): the picked hue only tints the charcoal stops
  // and rises to a muted bloom, so any picked colour lands as an atmospheric
  // accent instead of a saturated single-hue sheet.
  return [
    hslToHex(hue, clampNumber(s * 0.55, 0, 62), clampNumber(14 + l * 0.1, 13, 22)),
    hslToHex((hue + 12) % 360, clampNumber(s * 0.72, 0, 72), clampNumber(23 + l * 0.14, 22, 34)),
    hslToHex((hue + 26) % 360, clampNumber(s * 0.9 + 2, 0, 86), clampNumber(33 + l * 0.24, 31, 52))
  ]
}

export function computeLuminanceContrast(colors: string[]): 'light' | 'dark' {
  let total = 0
  for (const c of colors) {
    const [r, g, b] = hexToRgb(c)
    total += (0.299 * r + 0.587 * g + 0.114 * b) / 255
  }
  const avg = total / Math.max(1, colors.length)
  return avg > 0.6 ? 'dark' : 'light'
}

export function generateLenoreHarmonyPalette(
  hue: number,
  saturation: number,
  lightness: number,
  harmony: ThemeHarmony,
  vibrancy = 1
): { colors: [string, string, string]; accent: string; contrast: 'light' | 'dark' } {
  const sat = Math.max(8, Math.min(96, saturation * vibrancy))
  const c1 = hslToHex(hue, sat, lightness)

  let h2 = hue
  let h3 = hue
  let l2 = lightness
  let l3 = lightness

  switch (harmony) {
    case 'analogous':
      h2 = (hue + 28) % 360
      h3 = (hue + 56) % 360
      l2 = Math.max(12, Math.min(92, lightness + (lightness > 50 ? -6 : 8)))
      l3 = Math.max(10, Math.min(90, lightness + (lightness > 50 ? -10 : 12)))
      break
    case 'complementary':
      h2 = (hue + 35) % 360
      h3 = (hue + 180) % 360
      l2 = Math.max(12, Math.min(90, lightness + (lightness > 50 ? -5 : 6)))
      l3 = Math.max(14, Math.min(88, lightness + (lightness > 50 ? -8 : 10)))
      break
    case 'triadic':
      h2 = (hue + 120) % 360
      h3 = (hue + 240) % 360
      break
    case 'monochrome':
      h2 = hue
      h3 = hue
      l2 = Math.max(10, Math.min(94, lightness + (lightness > 50 ? -10 : 12)))
      l3 = Math.max(8, Math.min(96, lightness + (lightness > 50 ? -18 : 22)))
      break
  }

  const c2 = hslToHex(h2, sat, l2)
  const c3 = hslToHex(h3, Math.min(98, sat * 1.05), l3)
  // Generated palettes are drawn by the dark UI (SpaceTheme.contrast: 'light'),
  // so the accent is pinned to the dark-UI lightness band.
  const contrast: 'light' | 'dark' = 'light'
  const accent = hslToHex((hue + 24) % 360, Math.min(95, sat + 15), 74)

  return { colors: [c1, c2, c3], accent, contrast }
}

export const MICRO_GRAIN_BACKGROUND =
  'url("data:image/svg+xml,%3Csvg viewBox=%270 0 128 128%27 width=%27128%27 height=%27128%27 xmlns=%27http://www.w3.org/2000/svg%27%3E%3Cfilter id=%27n%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%272.6%27 numOctaves=%272%27 stitchTiles=%27stitch%27/%3E%3CfeColorMatrix type=%27saturate%27 values=%270%27/%3E%3C/filter%3E%3Crect width=%27128%27 height=%27128%27 filter=%27url(%23n)%27/%3E%3C/svg%3E")'

/**
 * Film-grain tile as a tiny pre-rasterized PNG. The old SVG used feTurbulence,
 * which Chromium re-evaluates on the GPU every frame the blended layer is
 * composited (and it covers the whole window). A cached bitmap tiles for free.
 * Built once per process on a 128px canvas; falls back to the SVG on the main
 * process where there is no DOM.
 */
type GrainCanvas2D = {
  createImageData(w: number, h: number): { data: Uint8ClampedArray }
  putImageData(data: { data: Uint8ClampedArray }, x: number, y: number): void
}
type GrainCanvas = {
  width: number
  height: number
  getContext(id: '2d'): GrainCanvas2D | null
  toDataURL(type?: string): string
}
let grainTextureCache: string | null = null
export function getGrainTexture(): string {
  if (grainTextureCache) return grainTextureCache
  // shared/ is compiled by the main tsconfig too (no DOM lib), so reach the
  // canvas through a narrow structural type instead of `document`.
  const doc = (globalThis as { document?: { createElement(tag: 'canvas'): GrainCanvas } })
    .document
  if (!doc) return MICRO_GRAIN_BACKGROUND
  try {
    const size = 128
    const canvas = doc.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) return MICRO_GRAIN_BACKGROUND
    const image = ctx.createImageData(size, size)
    const data = image.data
    // Deterministic PRNG so every launch gets the same pleasant grain.
    let seed = 0x9e3779b9
    const rand = () => {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      return (seed >>> 0) / 4294967296
    }
    for (let i = 0; i < data.length; i += 4) {
      const v = 96 + Math.floor(rand() * 96)
      data[i] = v
      data[i + 1] = v
      data[i + 2] = v
      data[i + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
    grainTextureCache = `url("${canvas.toDataURL('image/png')}")`
    return grainTextureCache
  } catch {
    return MICRO_GRAIN_BACKGROUND
  }
}

/**
 * Opacity of the Mica/Acrylic micro-grain overlay painted over every theme
 * surface (a cached 128px noise tile, `getGrainTexture`). Kept inside the
 * 2-4% band: enough to break up gradient banding, never a visible texture.
 */
export const MICA_GRAIN_OPACITY = 0.034

/**
 * Builds a Lenore Zen-Mica surface from the theme's own multi-stop tokens
 * (`themeGradientStops`) as three TRUE-TRANSLUCENCY layers, never an opaque
 * sheet:
 *
 *  0. Pure Black (OLED) returns a flat `#000000` canvas - no pools, no sheen,
 *     no milky haze - so OLED pixels stay off and the elevated #050507-#0A0A0E
 *     chrome reads as crisp steps above it.
 *  1. Base tint - a translucent atmospheric diagonal (alpha 0.46-0.54 on dark
 *     UI, 0.80-0.86 on light UI) so the OS Mica/Acrylic backdrop behind the
 *     window (or the blur of what is beneath) actually breathes through the
 *     shell instead of sitting under a flat matte slab.
 *  2. Three off-centre, wide-spread radial colour pools (the palette's last
 *     stop, the accent, and its middle stop; raw palette in light UI,
 *     hue-controlled vivid tints in dark UI). Each pool has a soft mid stop
 *     and a wide 70-76% falloff, at medium opacity, so colour drifts
 *     organically across the glass instead of a hard spotlight.
 *  3. (Painted by the shell, see `MICA_GRAIN_OPACITY`.) A 3% micro-grain
 *     overlay that removes banding from the tint and pools (not on OLED).
 *
 * Every Space derives its tints and pools from its own palette, so Twilight,
 * Mint, Nebula, Graphite and custom palettes stay clearly distinct.
 */
export function buildThemeGradient(theme: SpaceTheme, alphaScale = 1): string {
  // Pure Black (OLED): a true #000000 canvas - no pools, no sheen, no haze.
  if (isPureBlackTheme(theme)) return '#000000'
  // Appearance > Transparency scales every layer alpha (1 = the tuned Zen
  // Acrylic look, 0 = fully transparent, >1 = denser up to opaque).
  const scale = Number.isFinite(alphaScale) ? Math.max(0, alphaScale) : 1
  const scaled = (alpha: number): number => Math.round(Math.min(1, alpha * scale) * 1000) / 1000
  const rad = (theme.angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  // Pool centres drift off-centre against the base direction: the primary
  // pool sits low-right of the angle, the secondary pool bottom-left, and the
  // accent light bleeds in from the top edge on the opposite side.
  const px = Math.round(50 + cos * 42)
  const py = Math.round(50 + sin * 42)
  const sx = Math.round(50 - cos * 40)
  const sy = Math.round(50 - sin * 40)
  const tx = Math.round(50 - cos * 30)
  const ty = Math.max(4, Math.round(2 + Math.abs(sin) * 10))
  // Accept the full range the Theme Studio vibrancy dial offers (up to 1.3)
  // while clamping every pool to its mode's opacity band: 32-54% centres on
  // dark UI and 18-42% on light UI (the base beneath is translucent, so the
  // pools stay readable without ever covering the Mica backdrop).
  const vib = Math.max(0.25, Math.min(1.3, theme.vibrancy ?? 0.9))
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
  const stops = themeGradientStops(theme)
  // Translucent base tint: the hex stops become rgba so the OS Mica/Acrylic
  // backdrop shows through the shell by (1 - alpha) in every stop.
  const base = (top: number, middle: number, bottom: number): string =>
    `linear-gradient(${theme.angle}deg, ${hexToRgba(stops.start, top)} 0%, ${hexToRgba(
      stops.mid,
      middle
    )} 48%, ${hexToRgba(stops.end, bottom)} 100%)`
  // A soft Mica pool: solid-ish core, a 55%-strength mid stop, then a wide
  // fade to transparent - so the colour melts across the surface instead of
  // ending in a visible ring.
  const pool = (
    shape: string,
    at: string,
    hex: string,
    alpha: number,
    mid: number,
    edge: number
  ): string =>
    `radial-gradient(${shape} at ${at}, ${hexToRgba(hex, scaled(alpha))} 0%, ${hexToRgba(
      hex,
      scaled(Math.round(alpha * 0.55 * 100) / 100)
    )} ${mid}%, transparent ${edge}%)`

  if (isLightUiTheme(theme)) {
    // Light UI: frosted cool-alabaster base (mostly opaque so dark ink keeps
    // its contrast over any desktop behind the glass) under a softer white top
    // light, then three richer pools of the raw palette drifting across it so
    // the tinted base stops and pools read as clear surface variation.
    return [
      `radial-gradient(120% 80% at 20% 0%, rgba(255,255,255,${scaled(0.4)}) 0%, transparent 62%)`,
      pool('ellipse 62% 56%', `${px}% ${py}%`, stops.bloomA, clamp(0.36 * vib, 0.22, 0.42), 32, 72),
      pool('ellipse 96% 76%', `${tx}% ${ty}%`, stops.bloomB, clamp(0.3 * vib, 0.18, 0.34), 34, 76),
      pool('ellipse 56% 52%', `${sx}% ${sy}%`, stops.bloomC, clamp(0.3 * vib, 0.18, 0.34), 30, 70),
      base(scaled(0.86), scaled(0.8), scaled(0.84))
    ].join(', ')
  }

  // Dark UI: glass tint, not paint. A thin deep-tint base (14-22% alpha) +
  // three wide off-centre pools at low-medium opacity (centres 20-40%, softer
  // mid stop at ~55%, wide 70-76% falloff) so the OS Acrylic backdrop (the
  // blurred desktop wallpaper) clearly shows through the shell, homepage and
  // docked sidebar while the theme still carries its colour.
  return [
    pool('ellipse 64% 58%', `${px}% ${py}%`, stops.bloomA, clamp(0.34 * vib, 0.24, 0.4), 32, 74),
    pool('ellipse 96% 74%', `${tx}% ${ty}%`, stops.bloomB, clamp(0.28 * vib, 0.2, 0.34), 34, 76),
    pool('ellipse 58% 54%', `${sx}% ${sy}%`, stops.bloomC, clamp(0.28 * vib, 0.2, 0.34), 30, 70),
    base(scaled(0.22), scaled(0.14), scaled(0.18))
  ].join(', ')
}
