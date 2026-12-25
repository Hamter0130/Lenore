import type { SpaceTheme, ThemeTokenPayload, WallpaperPalette } from './types'

/**
 * IPC channel carrying resolved theme tokens (`ThemeTokenPayload`) from main to
 * the shell and every overlay/popover renderer. Shared by main, preload and the
 * renderer so all views stay in sync with the active Space's drawn theme.
 */
export const THEME_TOKEN_CHANNEL = 'lenore:theme-tokens'

export interface RGB {
  r: number
  g: number
  b: number
}

const WHITE: RGB = { r: 255, g: 255, b: 255 }
const BLACK: RGB = { r: 0, g: 0, b: 0 }
/** Lenore's original emerald-400, used when a theme has no usable accent. */
const FALLBACK_ACCENT: RGB = { r: 52, g: 211, b: 153 }

/** Parses the hex / rgb() colors used by SpaceTheme accents and gradient stops. */
export function parseCssColor(input: string | undefined | null): RGB | null {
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

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)))
}

/** Mixes a → b; `t` is the weight of `b` (0 = a, 1 = b). */
export function mixColors(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t))
  return {
    r: clamp255(a.r + (b.r - a.r) * k),
    g: clamp255(a.g + (b.g - a.g) * k),
    b: clamp255(a.b + (b.b - a.b) * k)
  }
}

export function colorHex(c: RGB): string {
  const part = (v: number): string => clamp255(v).toString(16).padStart(2, '0')
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`
}

export function colorRgba(c: RGB, alpha: number): string {
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 1000) / 1000
  return `rgba(${clamp255(c.r)}, ${clamp255(c.g)}, ${clamp255(c.b)}, ${a})`
}

/** Relative luminance 0..1 (sRGB, gamma aware). */
export function colorLuminance(c: RGB): number {
  const lin = (v: number): number => {
    const s = clamp255(v) / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

/** Lightens very dark colors until they read clearly on dark chrome. */
export function ensureVisible(c: RGB, minLuminance: number): RGB {
  let out = c
  for (let t = 0.08; t <= 0.92; t += 0.08) {
    if (colorLuminance(out) >= minLuminance) break
    out = mixColors(c, WHITE, t)
  }
  return out
}

/**
 * Zen-style surface anchors. Dark UI fills sit on a deep obsidian/slate pair
 * (#12131a start / #181a24 mid) and only carry the Space's own hue as a deep,
 * hue-controlled twilight tint (see `zenTwilightTint`), so every theme stays
 * moody and high-contrast instead of washing out to a pastel grey, taupe or
 * beige. Light UI (`contrast: 'dark'`, only reachable through an explicit
 * Tone = Light choice) uses a crisp cool-alabaster / paper pair (#F5F4F8
 * start / #ECEAF1 mid) with only a low-opacity breath of theme colour, so
 * text, icons, the URL bar and homepage controls stay legible.
 */
const ZEN_ANCHOR_START: RGB = { r: 18, g: 19, b: 26 } // #12131a
const ZEN_ANCHOR_MID: RGB = { r: 24, g: 26, b: 36 } // #181a24
const ZEN_ANCHOR_RAISED: RGB = { r: 30, g: 33, b: 46 } // #1e212e
const PAPER_ANCHOR_START: RGB = { r: 245, g: 244, b: 248 } // #F5F4F8 (cool alabaster)
const PAPER_ANCHOR_MID: RGB = { r: 236, g: 234, b: 241 } // #ECEAF1 (cool paper)
const PAPER_ANCHOR_RAISED: RGB = { r: 28, g: 29, b: 38 } // #1c1d26

export interface ThemeGradientStops {
  /** Deep anchor tinted with the theme's first stop (hex). */
  start: string
  /** Deep anchor tinted with the theme's middle stop (hex). */
  mid: string
  /** Rich blend of the theme's last stop and its accent (hex). */
  end: string
  /** Ambient/rim glow colour (rgba) for --theme-glow-color. */
  glow: string
  /** Radial bloom centre #1 (hex): the palette's last stop, hue-controlled in dark UI. */
  bloomA: string
  /** Top accent light bloom centre (hex): the accent, hue-controlled in dark UI. */
  bloomB: string
  /** Radial bloom centre #2 (hex): the palette's middle stop, hue-controlled in dark UI. */
  bloomC: string
}

/** RGB (0-255) -> HSL (h degrees 0..360, s and l percent 0..100). */
function rgbToHsl(c: RGB): { h: number; s: number; l: number } {
  const r = c.r / 255
  const g = c.g / 255
  const b = c.b / 255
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

/** HSL (h degrees, s/l percent) -> RGB (0-255). */
function hslToRgb(h: number, s: number, l: number): RGB {
  const sn = Math.max(0, Math.min(100, s)) / 100
  const ln = Math.max(0, Math.min(100, l)) / 100
  const a = sn * Math.min(ln, 1 - ln)
  const f = (n: number): number => {
    const k = (n + h / 30) % 12
    return 255 * (ln - a * Math.max(Math.min(k - 3, 9 - k, 1), -1))
  }
  return { r: clamp255(f(0)), g: clamp255(f(8)), b: clamp255(f(4)) }
}

/**
 * Re-pins a palette colour into the Zen twilight band: keeps its hue, clamps
 * saturation into a sane range, and pins lightness. Dark UI stops and radial
 * blooms run palette colours through this, so pastel / warm / near-white
 * presets (Lenore Light, Warm Paper, Mint, Lavender, ...) still contribute a
 * deep hue-tinted slate or a rich twilight bloom rather than washing the
 * canvas out to pale taupe/beige. The saturation boost fades in with the
 * source's own saturation (0 at <= 10%, full at >= 40%), so neutral slate /
 * warm-grey presets (Lenore Dark, Lenore Light, Graphite, Warm Paper) are not
 * pushed to a spurious saturated hue; when the boost is weak the source
 * lightness nudges the stop slightly so neutral presets stay distinct.
 */
function zenTwilightTint(c: RGB, lightness: number, satMin: number, satMax: number): RGB {
  const { h, s, l } = rgbToHsl(c)
  const strength = Math.max(0, Math.min(1, (s - 10) / 30))
  const boosted = Math.max(satMin, Math.min(satMax, s))
  const sat = s + (boosted - s) * strength
  const neutralLift = (1 - strength) * (l - 50) * 0.08
  return hslToRgb(h, sat, lightness + neutralLift)
}

/**
 * Whether a theme draws the Light UI (pale chrome, dark ink). Mirrors
 * `resolveUiMode` in themes.ts (which cannot be imported here: themes.ts
 * imports this module): ONLY an explicit `toneMode === 'light'` selects Light
 * UI; unset / 'auto' / 'dark' / legacy themes always draw Dark UI.
 */
export function isLightUiTheme(theme: SpaceTheme | null | undefined): boolean {
  return theme?.toneMode === 'light'
}

/** Preset id of the Pure Black (OLED) theme: true #000000 canvas, no haze. */
export const PURE_BLACK_THEME_ID = 'lenore-pure-black'

/**
 * Highest RGB channel (0-255) a palette colour may have to count as OLED
 * black. 16 admits the elevated #0A0A0E (14) surface while still excluding
 * every non-OLED dark preset (the deepest, Lenore Dark, starts at #121117).
 */
const PURE_BLACK_MAX_CHANNEL = 16

/**
 * Whether a theme draws the Pure Black (OLED) surface: the preset itself, or
 * any custom palette whose stops are all near-black, in Dark UI only. An
 * explicit Light Mode tone still draws the crisp alabaster Light recipe, so
 * Pure Black + Light never produces a broken black-on-black surface.
 */
export function isPureBlackTheme(theme: SpaceTheme | null | undefined): boolean {
  if (!theme || isLightUiTheme(theme)) return false
  if (theme.id === PURE_BLACK_THEME_ID) return true
  const colors = Array.isArray(theme.colors) ? theme.colors : []
  if (!colors.length) return false
  return colors.every((c) => {
    const rgb = parseCssColor(c)
    return !!rgb && Math.max(rgb.r, rgb.g, rgb.b) <= PURE_BLACK_MAX_CHANNEL
  })
}

/**
 * Preset ids of Lenore's six Cozy themes. ONLY these ids take the dedicated
 * Cozy blend path in `themeGradientStops` / `buildThemeTokens`: their
 * moodboard colours are earthy and low-chroma by design, so the generic Zen
 * blend (which fades its saturation lift out below ~10-40% source saturation
 * and dilutes light-UI washes into cool alabaster) neutralized them into flat
 * grey. Every other preset, custom theme and wallpaper palette stays on the
 * original math, byte-for-byte unchanged.
 */
export const COZY_THEME_IDS: readonly string[] = [
  'lenore-quiet-forest',
  'lenore-minimal-green',
  'lenore-misty-slate',
  'lenore-arabica-crema',
  'lenore-eucalyptus-plaster',
  'lenore-dusty-rose-taupe'
]
const COZY_THEME_ID_SET: ReadonlySet<string> = new Set(COZY_THEME_IDS)

/** Whether the theme is one of the six built-in Cozy presets (matched by preset id). */
export function isCozyTheme(theme: SpaceTheme | null | undefined): boolean {
  return !!theme && typeof theme.id === 'string' && COZY_THEME_ID_SET.has(theme.id)
}

/**
 * Cozy dark-UI tint. Unlike `zenTwilightTint` (which fades its saturation
 * boost out for low-chroma sources so neutral presets stay neutral), a Cozy
 * palette's hue is always honoured: chromatic sources are lifted into the
 * [satMin, satMax] band so moss, emerald, cinder and plum read as themselves
 * instead of grey, while the band cap keeps earthy swatches cozy rather than
 * neon. Achromatic sources (basalt black, cinder shadow) borrow `hueFrom`'s
 * hue so the stop still sits in the palette's colour family; with no donor a
 * pure grey stays grey.
 */
function cozyDarkTint(
  c: RGB,
  lightness: number,
  satMin: number,
  satMax: number,
  hueFrom?: RGB
): RGB {
  const src = rgbToHsl(c)
  const borrow = src.s < 4 && !!hueFrom
  if (src.s < 1 && !borrow) return hslToRgb(src.h, 0, lightness)
  const donor = borrow && hueFrom ? rgbToHsl(hueFrom) : src
  const seed = borrow ? donor.s + 16 : donor.s
  const sat = Math.max(satMin, Math.min(satMax, seed))
  return hslToRgb(donor.h, sat, lightness)
}

/**
 * Per-theme Mica/Acrylic layer tokens. Every Space derives its own stops from
 * its own palette (no shared blue-teal hardcode):
 *  - base tint (`start`/`mid`/`end`): dark UI anchors on the #12131a ->
 *    #181a24 obsidian/slate pair with a deep, hue-controlled twilight tint on
 *    every stop; light UI anchors on the crisp cool-alabaster/paper pair
 *    (#F5F4F8 -> #ECEAF1) with only a low-opacity theme tint.
 *  - colour pools (`bloomA`/`bloomB`/`bloomC`): the last stop, the accent and
 *    the middle stop, resolved per mode so `buildThemeGradient` can lay them
 *    out as wide, off-centre radial pools.
 *  - ambient glow (`glow`): the accent-tinted rim/glow colour.
 * No theme shares a flat tinted sheet.
 */
export function themeGradientStops(theme: SpaceTheme | null | undefined): ThemeGradientStops {
  const colors = Array.isArray(theme?.colors) ? theme.colors : []
  const c0 = parseCssColor(colors[0]) || FALLBACK_ACCENT
  const c1 = parseCssColor(colors[1]) || c0
  const c2 = parseCssColor(colors[2]) || c1
  const accent = parseCssColor(theme?.accent) || c2
  if (isPureBlackTheme(theme)) {
    // Pure Black (OLED): true #000000 canvas. The stops only describe the
    // elevated near-black surfaces (#050507 -> #0A0A0E) used by tab strips and
    // panels; there are no colour pools and the glow is a faint neutral rim.
    return {
      start: '#050507',
      mid: '#07070a',
      end: '#0a0a0e',
      glow: 'rgba(236, 234, 239, 0.14)',
      bloomA: '#050507',
      bloomB: '#0a0a0e',
      bloomC: '#07070a'
    }
  }
  if (isCozyTheme(theme)) {
    if (isLightUiTheme(theme)) {
      if (colorLuminance(c0) < 0.4) {
        // A dark-UI Cozy preset flipped to Light UI: its stops are deep moss
        // / cinder / emerald, so they cannot act as paper. Build the wash on
        // a warm cream anchor pair instead of the generic cool alabaster one.
        const warmStart: RGB = { r: 250, g: 246, b: 240 }
        const warmMid: RGB = { r: 242, g: 236, b: 228 }
        const start = mixColors(warmStart, c1, 0.18)
        const mid = mixColors(warmMid, c1, 0.4)
        const end = mixColors(warmMid, mixColors(c2, accent, 0.4), 0.5)
        return {
          start: colorHex(start),
          mid: colorHex(mid),
          end: colorHex(end),
          glow: colorRgba(mixColors(accent, c2, 0.35), 0.24),
          bloomA: colorHex(c2),
          bloomB: colorHex(accent),
          bloomC: colorHex(c1)
        }
      }
      // Cozy Light UI: warm paper built from the palette's own lightest swatch
      // (crema / plaster / dusty rose) instead of the cool #F5F4F8 / #ECEAF1
      // alabaster pair, with the moodboard hues carried at full strength
      // (58-62% mixes) so the wash reads as coffee-cream, sage-plaster or
      // rose-taupe rather than cool grey. The deepest stop still clears 6.4:1
      // against the #17161C ink, so text stays crisp.
      const start = mixColors(c0, WHITE, 0.32)
      const mid = mixColors(c0, c1, 0.58)
      const end = mixColors(c1, mixColors(c2, accent, 0.35), 0.62)
      return {
        start: colorHex(start),
        mid: colorHex(mid),
        end: colorHex(end),
        glow: colorRgba(mixColors(accent, c2, 0.3), 0.3),
        bloomA: colorHex(c2),
        bloomB: colorHex(accent),
        bloomC: colorHex(c1)
      }
    }
    // Cozy Dark UI: deep anchor family carrying a rich, always-honoured hue
    // (moss / emerald / blue-slate + warm sand, sage or ice accent) instead of
    // the generic twilight tint's low-chroma fade to grey.
    const hueDonor = rgbToHsl(c1).s >= rgbToHsl(c2).s ? c1 : c2
    const start = mixColors(ZEN_ANCHOR_START, cozyDarkTint(c0, 22, 34, 58, hueDonor), 0.66)
    const mid = mixColors(ZEN_ANCHOR_MID, cozyDarkTint(c1, 31, 38, 64, accent), 0.72)
    const end = mixColors(
      ZEN_ANCHOR_MID,
      cozyDarkTint(mixColors(c2, accent, 0.35), 46, 42, 68, accent),
      0.78
    )
    return {
      start: colorHex(start),
      mid: colorHex(mid),
      end: colorHex(end),
      glow: colorRgba(cozyDarkTint(mixColors(accent, c2, 0.3), 64, 56, 84, c1), 0.46),
      bloomA: colorHex(cozyDarkTint(c2, 58, 52, 78, c1)),
      bloomB: colorHex(cozyDarkTint(accent, 68, 60, 86, c2)),
      bloomC: colorHex(cozyDarkTint(c1, 52, 48, 74, accent))
    }
  }
  if (isLightUiTheme(theme)) {
    // Light UI Mica: frosted cool-alabaster/paper anchors carrying a clearly
    // readable breath of the theme's own hue (16-52% on the base, 24% glow),
    // with crisp saturated pools so the shell, header and panels show distinct
    // tints and edges while dark ink stays high-contrast.
    const start = mixColors(PAPER_ANCHOR_START, c0, 0.16)
    const mid = mixColors(PAPER_ANCHOR_MID, c1, 0.38)
    const end = mixColors(PAPER_ANCHOR_MID, mixColors(c2, accent, 0.4), 0.52)
    return {
      start: colorHex(start),
      mid: colorHex(mid),
      end: colorHex(end),
      glow: colorRgba(mixColors(accent, c2, 0.35), 0.24),
      bloomA: colorHex(c2),
      bloomB: colorHex(accent),
      bloomC: colorHex(c0)
    }
  }
  // Dark UI Mica: #12131a -> #181a24 anchor family carrying a vivid,
  // hue-controlled tint of the palette (never a pastel, never a grey haze).
  // Each stop is mixed further toward the palette hue (0.62-0.74) and the
  // saturation bands run high (48-96%), so Twilight, Mint, Nebula, Graphite
  // and custom palettes read as expressive colour rather than slate haze.
  const start = mixColors(ZEN_ANCHOR_START, zenTwilightTint(c0, 24, 50, 86), 0.62)
  const mid = mixColors(ZEN_ANCHOR_MID, zenTwilightTint(c1, 33, 58, 90), 0.68)
  const end = mixColors(
    ZEN_ANCHOR_MID,
    zenTwilightTint(mixColors(c2, accent, 0.45), 48, 68, 94),
    0.74
  )
  const glowTint = zenTwilightTint(mixColors(accent, c2, 0.35), 62, 64, 92)
  return {
    start: colorHex(start),
    mid: colorHex(mid),
    end: colorHex(end),
    glow: colorRgba(glowTint, 0.42),
    bloomA: colorHex(zenTwilightTint(c2, 56, 72, 94)),
    bloomB: colorHex(zenTwilightTint(accent, 62, 74, 96)),
    bloomC: colorHex(zenTwilightTint(c1, 50, 66, 92))
  }
}

/**
 * Light-UI docked sidebar fill for the six Cozy presets. The generic Light UI
 * recipe (white + 15-25% raw accent at 0.82/0.74 alpha) collapses to an almost
 * white sheet with these darkened accents, so next to the richer cozy backdrop
 * the docked sidebar read as colourless. Cozy presets instead paint the pane
 * with their own light paper stops (the same start/mid/end the shell gradient
 * and tab strip carry), lifted slightly toward white so dark ink stays crisp,
 * as a translucent wash over the shell gradient. Returns null for every other
 * theme, so their original light-UI fill stays byte-for-byte unchanged.
 */
export function cozyLightSidebarFill(
  theme: SpaceTheme | null | undefined,
  alphaFactor = 1
): string | null {
  if (!isCozyTheme(theme) || !isLightUiTheme(theme)) return null
  const stops = themeGradientStops(theme)
  const start = parseCssColor(stops.start)
  const mid = parseCssColor(stops.mid)
  const end = parseCssColor(stops.end)
  if (!start || !mid || !end) return null
  // A dark-UI Cozy preset flipped to Light UI builds its stops from the deep
  // palette swatches, so the pane's middle run sits a step deeper than the
  // designed light presets do; lift that sheet a little further toward white
  // so the small muted labels stay >= 4.5:1 where they sit mid-pane.
  const c0 = parseCssColor(theme?.colors?.[0]) || start
  const flipped = colorLuminance(c0) < 0.4
  const alpha = (v: number): number => Math.min(1, Math.round(v * alphaFactor * 1000) / 1000)
  const top = mixColors(mixColors(start, mid, 0.4), WHITE, flipped ? 0.1 : 0)
  const middle = mixColors(mid, WHITE, flipped ? 0.28 : 0.1)
  const bottom = mixColors(mixColors(mid, end, 0.42), WHITE, flipped ? 0.13 : 0.08)
  return `linear-gradient(180deg, ${colorRgba(top, alpha(0.92))} 0%, ${colorRgba(middle, alpha(0.9))} 46%, ${colorRgba(bottom, alpha(0.86))} 100%)`
}

/**
 * Clamps an accent for legibility on the given chrome contrast:
 * - `'light'` (dark UI): lift very dark colors, cap luminance at 0.7.
 * - `'dark'` (light UI): lift very dark colors, cap luminance at 0.46.
 */
function clampAccentRgb(raw: RGB, uiContrast: 'light' | 'dark'): RGB {
  const maxLum = uiContrast === 'dark' ? 0.46 : 0.7
  let out = raw
  for (let i = 0; i < 16 && colorLuminance(out) < 0.2; i++) out = mixColors(out, WHITE, 0.1)
  for (let i = 0; i < 16 && colorLuminance(out) > maxLum; i++) out = mixColors(out, BLACK, 0.08)
  return out
}

/** Parses + clamps a raw accent string for the given UI contrast (see clampAccentRgb). */
export function clampAccentForContrast(
  raw: string | undefined | null,
  uiContrast: 'light' | 'dark'
): string {
  const parsed = parseCssColor(raw) || FALLBACK_ACCENT
  return colorHex(clampAccentRgb(parsed, uiContrast))
}

function normalizeColorStops(
  colors: unknown
): [string, string] | [string, string, string] | null {
  if (!Array.isArray(colors)) return null
  const valid: string[] = []
  for (const c of colors) {
    if (typeof c !== 'string' || !parseCssColor(c)) continue
    valid.push(c.trim())
    if (valid.length === 3) break
  }
  if (valid.length < 2) return null
  return valid.length === 3
    ? [valid[0], valid[1], valid[2]]
    : [valid[0], valid[1]]
}

/**
 * Builds a wallpaper palette from a theme derived by the image analyser. Used
 * as a fallback for wallpapers saved before palettes were stored, and to
 * normalise stored palettes.
 */
/** Normalises untrusted extracted colors: lowercase #rrggbb, deduped, max 12. */
export function normalizeSwatches(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: string[] = []
  for (const c of value) {
    const rgb = typeof c === 'string' ? parseCssColor(c) : null
    if (!rgb) continue
    const hex = colorHex(rgb)
    if (out.includes(hex)) continue
    out.push(hex)
    if (out.length >= 12) break
  }
  return out.length ? out : undefined
}

export function paletteFromTheme(
  theme: SpaceTheme | null | undefined,
  sourceFile?: string
): WallpaperPalette | null {
  if (!theme) return null
  const colors = normalizeColorStops(theme.colors)
  if (!colors) return null
  const raw = parseCssColor(theme.accent) || parseCssColor(colors[0]) || FALLBACK_ACCENT
  const contrast: 'light' | 'dark' = theme.contrast === 'dark' ? 'dark' : 'light'
  const palette: WallpaperPalette = {
    colors,
    accentOnDark: colorHex(clampAccentRgb(raw, 'light')),
    accentOnLight: colorHex(clampAccentRgb(raw, 'dark')),
    contrast
  }
  const swatches = normalizeSwatches(theme.wallpaperPalette?.swatches)
  if (swatches) palette.swatches = swatches
  if (typeof sourceFile === 'string' && sourceFile) palette.sourceFile = sourceFile
  return palette
}

/** Validates an untrusted/stored value into a WallpaperPalette (null when unusable). */
export function normalizeWallpaperPalette(
  value: unknown,
  sourceFile?: string
): WallpaperPalette | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<WallpaperPalette> & { accent?: unknown }
  const colors = normalizeColorStops(raw.colors)
  if (!colors) return null
  const fallbackRaw =
    (typeof raw.accent === 'string' && parseCssColor(raw.accent)) ||
    parseCssColor(colors[0]) ||
    FALLBACK_ACCENT
  const accentOnDark =
    typeof raw.accentOnDark === 'string' && parseCssColor(raw.accentOnDark)
      ? raw.accentOnDark.trim()
      : colorHex(clampAccentRgb(fallbackRaw, 'light'))
  const accentOnLight =
    typeof raw.accentOnLight === 'string' && parseCssColor(raw.accentOnLight)
      ? raw.accentOnLight.trim()
      : colorHex(clampAccentRgb(fallbackRaw, 'dark'))
  // A palette without a stored contrast defaults to the dark-UI value
  // ('light'); a wallpaper's brightness never flips the browser to Light UI.
  const contrast: 'light' | 'dark' =
    raw.contrast === 'dark' || raw.contrast === 'light' ? raw.contrast : 'light'
  const palette: WallpaperPalette = { colors, accentOnDark, accentOnLight, contrast }
  const src =
    typeof sourceFile === 'string' && sourceFile
      ? sourceFile
      : typeof raw.sourceFile === 'string' && raw.sourceFile
        ? raw.sourceFile
        : undefined
  if (src) palette.sourceFile = src
  const swatches = normalizeSwatches(raw.swatches)
  if (swatches) palette.swatches = swatches
  return palette
}

/**
 * Accent candidates sampled from a wallpaper palette for the Theme sheet's
 * "from wallpaper" color options: the dominant gradient colors, the
 * pre-clamped accents, then lighter/deeper tonal variants of the accent until
 * `limit` distinct colors are offered.
 */
export function wallpaperTintSwatches(
  palette: WallpaperPalette | null | undefined,
  limit = 8
): string[] {
  const norm = normalizeWallpaperPalette(palette)
  if (!norm || limit <= 0) return []
  // Colors extracted straight from the image win: the "From wallpaper" row and
  // the Advanced Dial stops both read this list, so they always match exactly.
  if (norm.swatches && norm.swatches.length) return norm.swatches.slice(0, limit)
  const picked: RGB[] = []
  const tooClose = (a: RGB, b: RGB): boolean =>
    (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2 < 24 * 24
  const add = (c: RGB): void => {
    if (picked.length >= limit || picked.some((p) => tooClose(p, c))) return
    picked.push(c)
  }
  for (const c of [...norm.colors, norm.accentOnDark, norm.accentOnLight]) {
    const rgb = parseCssColor(c)
    if (rgb) add(rgb)
  }
  const accent = parseCssColor(norm.accentOnDark) || picked[picked.length - 1] || FALLBACK_ACCENT
  for (const t of [0.32, 0.58, 0.18]) {
    add(mixColors(accent, WHITE, t))
    add(mixColors(accent, BLACK, t * 0.8))
  }
  return picked.map(colorHex)
}

/**
 * Resolves the root-level theme tokens for an effective (already wallpaper-
 * merged) theme: accent, accent-tinted tab strip + panel surfaces, the emerald
 * scale used by Tailwind utilities, and the settings brand gradient.
 */
export function buildThemeTokens(theme: SpaceTheme | null | undefined): ThemeTokenPayload {
  const raw =
    parseCssColor(theme?.accent) ||
    parseCssColor(theme?.colors?.[0]) ||
    FALLBACK_ACCENT
  // Single source of truth for the mode: Light UI only when the Space's Tone is
  // explicitly 'light'; every other state (unset / 'auto' / 'dark' / legacy
  // profiles whose contrast still says 'dark') resolves to Dark UI.
  const appearance: 'light' | 'dark' = theme?.toneMode === 'light' ? 'light' : 'dark'
  const isLight = appearance === 'light'

  const base = ensureVisible(raw, 0.22)
  const deeper = ensureVisible(mixColors(base, BLACK, 0.12), 0.16)
  const scale: Record<number, RGB> = {
    50: mixColors(base, WHITE, 0.9),
    100: mixColors(base, WHITE, 0.78),
    200: mixColors(base, WHITE, 0.6),
    300: mixColors(base, WHITE, 0.38),
    400: base,
    500: deeper
  }

  const vars: Record<string, string> = {}
  for (const [stop, color] of Object.entries(scale)) {
    vars[`--color-emerald-${stop}`] = colorHex(color)
  }

  const colors = theme?.colors || []
  const second = parseCssColor(colors[colors.length - 1]) || deeper
  const logoTo = ensureVisible(mixColors(base, second, 0.6), 0.22)
  vars['--settings-accent-gradient'] =
    `linear-gradient(135deg, ${colorRgba(base, 0.92)} 0%, ${colorRgba(logoTo, 0.92)} 100%)`

  // Active accent.
  vars['--accent'] = colorHex(raw)

  // Per-theme multi-stop gradient tokens (deep #121117 / #161822 anchors for
  // dark UI, paper anchors for light UI) + the glow/rim colour derived from the
  // same palette, so every Space stays distinct and no surface double-tints
  // into a pastel grey.
  const stops = themeGradientStops(theme)
  vars['--theme-grad-start'] = stops.start
  vars['--theme-grad-mid'] = stops.mid
  vars['--theme-grad-end'] = stops.end
  vars['--theme-glow-color'] = stops.glow

  // Foreground / wash / border tokens (`--text-primary`, `--text-muted`,
  // `--surface-pill`, `--border-hairline`, `--popup-bg`, plus the legacy
  // `--border-subtle` / `--surface-hover` aliases) are NOT emitted inline:
  // `themeSync.ts` marks `<html data-mode="dark|light">` from `appearance`
  // below and index.css owns the two explicit `:root[data-mode=...]` sets, so
  // dark ink/borders can never leak into Light Mode through inline overrides.

  // Opaque tab strip surfaces (mirrors `.lenore-notch-bar` / `.topbar-tabs`):
  // the same deep gradient stops as the canvas, so the tab strip and the
  // hanging hover notch read as a richer band of the theme rather than a flat
  // grey slab.
  vars['--surface-tabstrip'] = stops.mid
  vars['--surface-tabstrip-top'] = stops.start
  vars['--surface-tabstrip-bar'] = `linear-gradient(180deg, ${stops.start} 0%, ${stops.mid} 100%)`

  // Accent-tinted panel surfaces for popovers, menus and the Command Bar: deep
  // #161822 anchor (dark UI) or ink-blue (light UI) carrying the Space accent.
  // They stay dark so the light-on-dark text inside stays legible. Pure Black
  // (OLED) pins them to the elevated #050507 / #0A0A0E pair with a crisp 8%
  // white hairline instead.
  // Cozy themes keep the same dark-panel contract but take their own deep
  // hue (moss-slate, pine, blue-cinder, coffee, eucalyptus-pine, plum-taupe)
  // at 2-3x the generic accent weight, with an accent-tinted hairline, so
  // cards/menus/popovers never fall back to neutral charcoal.
  const oled = isPureBlackTheme(theme)
  const cozy = !oled && isCozyTheme(theme)
  let panel: RGB
  let raised: RGB
  let panelBorder: string
  if (oled) {
    panel = { r: 5, g: 5, b: 7 }
    raised = { r: 10, g: 10, b: 14 }
    panelBorder = 'rgba(255, 255, 255, 0.08)'
  } else if (cozy) {
    const cozyColors = theme?.colors || []
    const cozyMid = parseCssColor(cozyColors[1]) || raw
    const cozyEnd = parseCssColor(cozyColors[2]) || cozyMid
    if (isLight) {
      panel = cozyDarkTint(cozyMid, 15, 22, 34, raw)
      raised = cozyDarkTint(cozyEnd, 21, 26, 40, raw)
    } else {
      panel = mixColors(ZEN_ANCHOR_MID, cozyDarkTint(cozyMid, 20, 30, 46, raw), 0.7)
      raised = mixColors(ZEN_ANCHOR_RAISED, cozyDarkTint(cozyEnd, 26, 34, 52, raw), 0.72)
    }
    panelBorder = colorRgba(mixColors(raw, WHITE, 0.28), 0.2)
  } else {
    panel = mixColors(isLight ? PAPER_ANCHOR_RAISED : ZEN_ANCHOR_MID, raw, isLight ? 0.14 : 0.18)
    raised = mixColors(isLight ? { r: 38, g: 40, b: 52 } : ZEN_ANCHOR_RAISED, raw, isLight ? 0.18 : 0.24)
    panelBorder = isLight ? 'rgba(15, 18, 28, 0.10)' : 'rgba(255, 255, 255, 0.08)'
  }
  vars['--surface-panel'] = colorHex(panel)
  vars['--surface-panel-raised'] = colorHex(raised)
  vars['--surface-panel-border'] = panelBorder
  vars['--notch-glow'] = stops.glow

  const id = typeof theme?.id === 'string' ? theme.id : undefined
  return {
    vars,
    appearance,
    source: id === 'wallpaper' ? 'wallpaper' : id
  }
}
