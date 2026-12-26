import type {
  GlassPreviewVars,
  GlassStyle,
  LiquidGlassTuning,
  SpaceTheme
} from '../../shared/types'
import {
  normalizeGlassBlur,
  normalizeGlassDarken,
  normalizeGlassStyle,
  normalizeGlassTint
} from '../../shared/themes'
import { isPureBlackTheme, themeGradientStops } from '../../shared/themeTokens'
import {
  liquidGlassTintFill,
  liquidGlassTintLayer,
  normalizeLiquidGlassTuning
} from '../../shared/sidebarStyle'
import { resolveGlassTintPlan } from '../../shared/coloredPicker'

export { liquidGlassTintFill, liquidGlassTintLayer } from '../../shared/sidebarStyle'

export interface RGB {
  r: number
  g: number
  b: number
}

const WHITE: RGB = { r: 255, g: 255, b: 255 }
const BLACK: RGB = { r: 0, g: 0, b: 0 }
/** Lenore's original emerald-400, used when a space has no usable accent color. */
const FALLBACK_ACCENT: RGB = { r: 52, g: 211, b: 153 }

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)))
}

/** Parses the hex / rgb() colours used by SpaceTheme accents and gradient stops. */
export function parseThemeColor(input: string | undefined | null): RGB | null {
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

export function mixThemeColors(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t))
  return {
    r: clamp255(a.r + (b.r - a.r) * k),
    g: clamp255(a.g + (b.g - a.g) * k),
    b: clamp255(a.b + (b.b - a.b) * k)
  }
}

export function themeColorHex(c: RGB): string {
  const part = (v: number): string => clamp255(v).toString(16).padStart(2, '0')
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`
}

export function themeColorRgba(c: RGB, alpha: number): string {
  // Round alpha so layered gradients get tidy, stable values like 0.71.
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 1000) / 1000
  return `rgba(${clamp255(c.r)}, ${clamp255(c.g)}, ${clamp255(c.b)}, ${a})`
}

/** Relative luminance 0..1 (sRGB, gamma aware). */
export function themeColorLuminance(c: RGB): number {
  const lin = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

const mix = mixThemeColors
const toHex = themeColorHex
const rgba = themeColorRgba
const luminance = themeColorLuminance

/** The space's accent colour, falling back to its first gradient stop. */
export function getThemeAccentColor(theme: SpaceTheme | null | undefined): RGB {
  return (
    parseThemeColor(theme?.accent) ||
    parseThemeColor(theme?.colors?.[0]) ||
    FALLBACK_ACCENT
  )
}

/** Lightens very dark accents until they read clearly on the dark settings surface. */
function ensureVisible(c: RGB, minLuminance: number): RGB {
  let out = c
  for (let t = 0.08; t <= 0.92; t += 0.08) {
    if (luminance(out) >= minLuminance) break
    out = mix(c, WHITE, t)
  }
  return out
}

export interface ThemeAccent {
  /** Hex accent used for swatches and the logo gradient */
  accent: string
  /**
   * Inline CSS custom properties. Overriding Tailwind's `--color-emerald-*`
   * scale on a subtree re-tints every emerald utility inside it (buttons,
   * toggles, selected states, focus rings, gradients) to the space accent.
   */
  cssVars: Record<string, string>
}

/**
 * Derives a full accent scale (Tailwind's emerald 50..500 stops) from a
 * space's theme so UI chrome like the Settings modal follows the browser theme.
 */
export function getThemeAccent(theme: SpaceTheme | null | undefined): ThemeAccent {
  const raw = getThemeAccentColor(theme)
  // 400 is the primary accent (dots, focus rings, icons); 500 is the fill shade.
  // Only very dark accents get lifted so they stay legible on the dark modal.
  const base = ensureVisible(raw, 0.22)
  const deeper = ensureVisible(mix(base, BLACK, 0.12), 0.16)

  const scale: Record<number, RGB> = {
    50: mix(base, WHITE, 0.9),
    100: mix(base, WHITE, 0.78),
    200: mix(base, WHITE, 0.6),
    300: mix(base, WHITE, 0.38),
    400: base,
    500: deeper
  }
  const cssVars: Record<string, string> = {}
  for (const [stop, color] of Object.entries(scale)) {
    cssVars[`--color-emerald-${stop}`] = toHex(color)
  }

  // Brand tile gradient: accent into the theme's last gradient stop.
  const colors = theme?.colors || []
  const second = parseThemeColor(colors[colors.length - 1]) || deeper
  const logoTo = ensureVisible(mix(base, second, 0.6), 0.22)
  cssVars['--settings-accent-gradient'] = `linear-gradient(135deg, ${rgba(base, 0.92)} 0%, ${rgba(logoTo, 0.92)} 100%)`

  return { accent: toHex(base), cssVars }
}

export interface FloatingAccent {
  /** Raw theme accent hex (kept for data attributes) */
  accent: string
  /** Accent actually mixed into the glass (lifted on dark glass when very dark) */
  usable: string
  /** Opaque base colours for the glass gradient, before alpha is applied */
  baseTop: RGB
  baseBottom: RGB
  /** Soft radial accent washes layered over the glass */
  glowTop: string
  glowBottom: string
  /** Accent-tinted panel border */
  border: string
  /** Accent glow used in the panel's drop shadow */
  shadowTint: string
  /** Selected space / active tab pill in the floating sidebar */
  activeFill: string
  activeBorder: string
  activeShadow: string
  activeText: string
}

/**
 * A restrained slice of the space accent for the floating frosted sidebar.
 * The overlay view has no theme gradient behind it (it blurs the page), so
 * without this it reads as plain grey glass while the rest of the browser
 * chrome follows the theme. Works for both dark and light space themes.
 */
export function getFloatingAccent(
  theme: SpaceTheme | null | undefined,
  isLightBg: boolean
): FloatingAccent {
  const raw = getThemeAccentColor(theme)
  if (isLightBg) {
    return {
      accent: toHex(raw),
      usable: toHex(raw),
      // Milky white glass with only a breath of the accent (never grey, never
      // a coloured slab).
      baseTop: mix(WHITE, raw, 0.09),
      baseBottom: mix({ r: 250, g: 250, b: 253 }, raw, 0.05),
      glowTop: rgba(raw, 0.1),
      glowBottom: rgba(raw, 0.05),
      border: 'rgba(255,255,255,0.45)',
      shadowTint: rgba(raw, 0.26),
      activeFill: rgba(mix(raw, WHITE, 0.86), 0.9),
      activeBorder: rgba(mix(raw, BLACK, 0.15), 0.26),
      activeShadow: `0 3px 12px -8px ${rgba(raw, 0.35)}, inset 0 1px 0 rgba(255,255,255,0.9)`,
      activeText: '#18181b'
    }
  }
  if (isPureBlackTheme(theme)) {
    // Pure Black (OLED): elevated #0A0A0E -> #050507 glass surfaces with a
    // crisp 8% white hairline, a faint neutral rim and zero milky glow.
    return {
      accent: toHex(raw),
      usable: toHex(raw),
      baseTop: { r: 10, g: 10, b: 14 },
      baseBottom: { r: 5, g: 5, b: 7 },
      glowTop: rgba(raw, 0),
      glowBottom: rgba(raw, 0),
      border: 'rgba(255,255,255,0.08)',
      shadowTint: 'rgba(0, 0, 0, 0.6)',
      activeFill: 'rgba(236, 234, 239, 0.10)',
      activeBorder: 'rgba(255, 255, 255, 0.14)',
      activeShadow: '0 4px 14px -10px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
      activeText: '#ECEAEF'
    }
  }
  const accent = ensureVisible(raw, 0.16)
  // Deep #12131a / #181a24 anchor family carrying the Space's own gradient
  // stops, so the floating glass and top bar read as a richer shade of THIS
  // theme rather than a generic charcoal with a breath of accent.
  const stops = themeGradientStops(theme)
  const anchorStart = parseThemeColor(stops.start) || { r: 18, g: 19, b: 26 }
  const anchorMid = parseThemeColor(stops.mid) || { r: 24, g: 26, b: 36 }
  return {
    accent: toHex(raw),
    usable: toHex(accent),
    baseTop: mix(anchorMid, accent, 0.16),
    baseBottom: mix(anchorStart, accent, 0.08),
    glowTop: rgba(accent, 0.26),
    glowBottom: rgba(accent, 0.12),
    border: 'rgba(255,255,255,0.08)',
    shadowTint: rgba(accent, 0.36),
    // Quiet tinted pill with a soft inner luminance for the active row.
    activeFill: rgba(mix(accent, WHITE, 0.1), 0.2),
    activeBorder: rgba(mix(accent, WHITE, 0.3), 0.32),
    activeShadow: `0 4px 14px -10px ${rgba(accent, 0.5)}, inset 0 1px 0 rgba(255,255,255,0.14)`,
    activeText: '#ffffff'
  }
}

export interface GlassRecipe {
  style: GlassStyle
  /**
   * Chromatic tint colour resolved from the picker's colorTintSource for this
   * mode (null when the mode's own tint control is off / Solid).
   */
  tintColor: string | null
  /** Origin of tintColor: picker source, legacy accent fallback, or none. */
  tintSource: 'picker' | 'accent' | 'none'
  /** Blur radius in px derived from the Glass slider (0..32). */
  blurPx: number
  /** Saturation applied by the sidebar backdrop-filter (`--glass-saturate`, percent). */
  saturate: number
  /**
   * Base tint alpha of the sidebar surface (`--glass-alpha`, 1 = opaque).
   * Frosted keeps this low so the blurred colour behind the pane shows through.
   */
  alpha: number
  /** Base tint alpha at the top / bottom of the sidebar gradient (1 = opaque). */
  tintTop: number
  tintBottom: number
  /**
   * CSS `backdrop-filter` value for the sidebar panels. Solid is `none`; Acrylic
   * and Frosted both read `blur(var(--glass-blur)) saturate(var(--glass-saturate))`
   * so the Blur & tint slider drives them live.
   */
  backdropFilter: string
  /** Prefixed mirror of `backdropFilter` for the Electron/WebKit compositor. */
  webkitBackdropFilter: string
  /** Sidebar border colour (Frosted uses the shared `--surface-border` token). */
  border: string
  /** Inset specular highlights; components append their own outer elevation. */
  highlight: string
  /**
   * Outer drop shadow for the floating card (dark, soft, no glow). Empty for
   * styles that paint no outer elevation. Frosted uses `0 12px 32px
   * rgba(0,0,0,0.35)`; the outer wrapper applies it (the rim span sits inside
   * an overflow-hidden box, so an outer shadow there would be clipped).
   */
  outerShadow: string
  /** Extra background layers (gloss) for the Frosted pane ('' otherwise). */
  frostSheen: string
  /** Bottom background layer: the tinted gradient fill for the sidebar panel. */
  fill: string
  /**
   * Fill for the top bar / main frame in Frosted chrome. Kept as the lighter
   * translucent theme wash so the theme gradient still shows through the chrome
   * while the sidebar itself stays dense and readable.
   */
  chromeFill: string
  /** Inline custom properties to spread on the sidebar panel element. */
  cssVars: Record<string, string>
  /**
   * Sidebar ink appearance resolved from the resulting surface luminance:
   * 'light' = pale glass that needs dark ink, 'dark' = deep glass that needs
   * crisp light ink. Frosted and Liquid Glass follow the page sampled behind
   * the card; Solid and Acrylic follow the Space contrast.
   */
  appearance: 'light' | 'dark'
}

/** Backdrop filter shared by the docked and floating sidebars (Acrylic + Frosted). */
export const GLASS_BACKDROP = 'blur(var(--glass-blur)) saturate(var(--glass-saturate))'

/** Extracts the live tokens the Theme Studio pushes over IPC on every slider input. */
export function glassPreviewVars(recipe: GlassRecipe): GlassPreviewVars {
  const vars: GlassPreviewVars = {
    '--glass-blur': recipe.cssVars['--glass-blur'],
    '--glass-alpha': recipe.cssVars['--glass-alpha'],
    '--glass-saturate': recipe.cssVars['--glass-saturate']
  }
  if (recipe.cssVars['--glass-tint-source'] !== undefined) {
    vars['--glass-tint-source'] = recipe.cssVars['--glass-tint-source']
  }
  // Frostpane layered material tokens (Frosted only): the Blur slider drives the
  // `::before` backdrop blur and the Tint slider drives the strength of the
  // active theme color in the `::after` overlay (mixed in CSS via color-mix()).
  if (recipe.cssVars['--fp-glass-tint'] !== undefined) {
    vars['--fp-glass-tint'] = recipe.cssVars['--fp-glass-tint']
  }
  if (recipe.cssVars['--fp-glass-blur'] !== undefined) {
    vars['--fp-glass-blur'] = recipe.cssVars['--fp-glass-blur']
  }
  // Frostpane darkening layer: the Darken slider drives how much black is laid
  // over the blurred page + theme-colour tint in the `::after` overlay.
  if (recipe.cssVars['--fp-glass-darken'] !== undefined) {
    vars['--fp-glass-darken'] = recipe.cssVars['--fp-glass-darken']
  }
  return vars
}

/** Live glass tokens for a theme (used by the Theme Studio slider while dragging). */
export function getGlassPreviewVars(
  theme: SpaceTheme | null | undefined,
  isLightBg: boolean
): GlassPreviewVars {
  return glassPreviewVars(getGlassRecipe(theme, isLightBg, getFloatingAccent(theme, isLightBg)))
}

function clamp01(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Frosted Glass shared material (floating sidebar only): a "fog" pane - a
 * vertical white-fog gradient (dense at the top, fading to fully clear by
 * ~56% height) over a strong live backdrop blur + saturation lift, edged by a
 * crisp subtle 1px rim + a single dark outer drop shadow. No white glow/halo,
 * no painted diagonal sheen, no accent washed into the fill.
 */
export const FROSTED_SHEEN = ''
/** Crisp subtle 1px rim around the floating frosted card (dark UI). */
export const FROSTED_BORDER = 'rgba(255,255,255,0.11)'
/** Light UI rim: restrained dark hairline so the milky card reads on white pages. */
export const FROSTED_BORDER_LIGHT = 'rgba(15,18,28,0.1)'
/** Rim highlight: a single 1px inner top light, no glowing halo (dark UI). */
export const FROSTED_INSET_HIGHLIGHT = 'inset 0 1px 0 rgba(255,255,255,0.09)'
/** Light UI: 1px inner top light (no glow). */
export const FROSTED_INSET_HIGHLIGHT_LIGHT = 'inset 0 1px 0 rgba(255,255,255,0.7)'
/** Outer elevation for the floating frosted card: dark, soft drop shadow only. */
export const FROSTED_OUTER_SHADOW = '0 12px 32px rgba(0,0,0,0.35)'
/** Light UI outer elevation: same soft shape, lighter weight. */
export const FROSTED_OUTER_SHADOW_LIGHT = '0 12px 32px rgba(0,0,0,0.22)'

/**
 * Frosted pane backdrop: slider-driven blur + a strong saturation lift so the
 * real colours behind the glass stay vibrant (no dirty grey veil). No extra
 * brightness filter — the white-fog gradient does the lifting.
 */
export const FROSTED_BACKDROP =
  'blur(var(--glass-blur, 21px)) saturate(var(--glass-saturate, 200%))'

/**
 * Hard cap (px) on the rendered Frostpane backdrop blur in the floating
 * sidebar. The Blur slider maps 0..100% to 0px..24px, but past ~16px the blur
 * only adds GPU backdrop-sampling cost behind the fog scrim without a visible
 * gain, so the live layer is clamped (CSS also guards with min()).
 */
export const FROSTED_MAX_BLUR_PX = 16

/**
 * Clean frosted blur chain for the chrome around the sidebar (top bar, frame):
 * never below 22px so the page melts into soft colour, with a
 * saturation/brightness lift that reads as glass instead of a flat wash. The
 * sidebar panels themselves use GLASS_BACKDROP so the Blur slider drives them.
 */
export function getFrostedBackdrop(isLightBg: boolean, blurPx: number): string {
  const radius = Math.max(22, Math.round(blurPx))
  return isLightBg
    ? `blur(${radius}px) saturate(175%) brightness(1.04)`
    : `blur(${radius}px) saturate(180%) brightness(1.05)`
}

/** Pane luminance thresholds: at/above the light bound the pane is light (dark ink); at/below the dark bound it is deep (light ink); between keeps the previous appearance. */
const PANE_LIGHT_AT = 0.24
const PANE_DARK_AT = 0.18

/**
 * Effective ink appearance of the page-sampling floating glass panes (Frosted
 * and Liquid Glass) for the page colour sampled behind them (by main).
 *
 * Frosted mirrors what the Frostpane layers paint: the blurred page is lifted
 * by brightness(1.15), mixed with the active theme colour at the Tint
 * percentage, then covered by the black Darken layer.
 *
 * Liquid Glass mirrors what is painted over the refracted backdrop: the single
 * bipolar tint layer (white for negative values, black for positive values,
 * nothing at 0).
 *
 * A bright resulting pane gets dark ink ('light'), a deep one light ink
 * ('dark'). `bg` null/undefined = no sample (home tab, capture failure): the
 * Space's own light/dark contrast decides. `previous` keeps the last
 * appearance inside the hysteresis band so small page changes never flicker
 * the ink.
 */
export function glassPaneAppearance(
  theme: SpaceTheme | null | undefined,
  isLightBg: boolean,
  accent: FloatingAccent,
  bg: RGB | null | undefined,
  tuning?: LiquidGlassTuning,
  previous?: 'light' | 'dark'
): 'light' | 'dark' {
  if (!bg) return isLightBg ? 'light' : 'dark'
  const accentRgb = parseThemeColor(accent.usable) ?? getThemeAccentColor(theme)
  const glassStyle = normalizeGlassStyle(theme?.glassStyle)
  let final: RGB
  if (glassStyle === 'liquid-glass') {
    const lg = normalizeLiquidGlassTuning(tuning)
    const plan = resolveGlassTintPlan({
      style: 'liquid-glass',
      colorTintSource: theme?.colorTintSource,
      fallbackAccent: theme?.accent ?? theme?.colors?.[0],
      glassOpacity: theme?.glassOpacity,
      glassTint: theme?.glassTint,
      liquidTint: lg.tint
    })
    const layer = liquidGlassTintLayer(lg.tint, plan.source === 'picker' ? plan.color : null)
    final = layer.alpha > 0 ? mix(bg, layer.rgb, layer.alpha) : bg
  } else {
    const rawOpacity = clamp01(Number(theme?.glassOpacity ?? 0.25) || 0, 0, 1)
    const tintAmt = normalizeGlassTint(theme?.glassTint, rawOpacity)
    const darkenAmt = normalizeGlassDarken(theme?.glassDarken)
    const plan = resolveGlassTintPlan({
      style: glassStyle,
      colorTintSource: theme?.colorTintSource,
      fallbackAccent: theme?.accent ?? theme?.colors?.[0],
      glassOpacity: rawOpacity,
      glassTint: tintAmt
    })
    const tintRgb = (plan.color && parseThemeColor(plan.color)) || accentRgb
    const lifted: RGB = {
      r: Math.min(255, bg.r * 1.15),
      g: Math.min(255, bg.g * 1.15),
      b: Math.min(255, bg.b * 1.15)
    }
    // Tint is gated to zero when the Tint slider is off (plan.strength 0).
    const tinted = mix(lifted, tintRgb, plan.strength > 0 ? tintAmt : 0)
    final = mix(tinted, BLACK, darkenAmt)
  }
  const lum = luminance(final)
  if (lum >= PANE_LIGHT_AT) return 'light'
  if (lum <= PANE_DARK_AT) return 'dark'
  return previous ?? (lum >= 0.21 ? 'light' : 'dark')
}

/**
 * Sidebar glass recipe. The floating overlay sidebar follows the theme's
 * Glass Style (App forces the opaque `solid` recipe for the docked sidebar:
 * Acrylic/Frosted glass is a floating-only material).
 *  - solid:   no backdrop-filter, opaque theme-matched fill (also the docked
 *             sidebar surface in every glass mode).
 *  - acrylic: frosted blur whose radius follows the Blur & tint slider, over
 *             an accent-tinted gradient.
 *  - liquid-glass: refracted pane with a bipolar white/transparent/black tint
 *             over the backdrop. Its ink appearance follows the page behind
 *             it automatically: pass the
 *             effective appearance computed by `glassPaneAppearance()` as
 *             `paneAppearance`; without it the Space contrast decides.
 *  - frosted: the floating Frostpane card (CSS ::before blur + ::after tint /
 *             darken layers). Its ink appearance follows the page behind it
 *             the same way (`paneAppearance`). The recipe's fill is the
 *             neutral fog gradient kept for previews and non-Frostpane
 *             fallbacks.
 */
export function getGlassRecipe(
  theme: SpaceTheme | null | undefined,
  isLightBg: boolean,
  accent: FloatingAccent,
  tuning?: LiquidGlassTuning,
  paneAppearance?: 'light' | 'dark'
): GlassRecipe {
  const style = normalizeGlassStyle(theme?.glassStyle)
  const rawOpacity = clamp01(Number(theme?.glassOpacity ?? 0.25) || 0, 0, 1)
  // Explicit Color-Tint Source Rule: resolve the picker's tint source through
  // the active mode's OWN slider/toggle. At 0 (or Solid) the plan is gated
  // off so no multi-node chromatic tint leaks into the glass.
  const tintPlan = resolveGlassTintPlan({
    style: style === 'liquid-glass' && !tuning ? 'acrylic' : style,
    colorTintSource: theme?.colorTintSource,
    fallbackAccent: theme?.accent ?? theme?.colors?.[0],
    glassOpacity: rawOpacity,
    glassTint: normalizeGlassTint(theme?.glassTint, rawOpacity),
    liquidTint: tuning?.tint
  })
  const tintSourceVar = tintPlan.color ?? 'transparent'
  // Readability floor for the acrylic tint; the blur itself honours 0% exactly.
  const glassOpacity = clamp01(rawOpacity, 0.1, 0.9)
  // Blur & tint slider 0-100%: Solid/Acrylic scale the blur radius up to 32px.
  // Frosted maps the FULL slider across its own range: a low 7px floor (shapes
  // behind the card stay recognizable at the lowest setting) up to 34px at the
  // top. `--glass-blur` is applied verbatim by `blur(var(--glass-blur))` - no
  // hidden minimum offset is added anywhere.
  const FROSTED_BLUR_MIN = 7
  const FROSTED_BLUR_MAX = 34
  const blurPx =
    style === 'frosted'
      ? Math.round(FROSTED_BLUR_MIN + rawOpacity * (FROSTED_BLUR_MAX - FROSTED_BLUR_MIN))
      : Math.round(rawOpacity * 32)

  if (style === 'liquid-glass' && tuning) {
    // Liquid Glass: real SVG displacement refraction (lens rim + chromatic
    // fringe) applied inline by `useLiquidGlass` on the floating sidebar. The
    // recipe's fill is the tint painted over the refracted backdrop; the
    // backdropFilter here is the clean blur fallback for engines that parse
    // url() in backdrop-filter but do not paint it.
    const lg = normalizeLiquidGlassTuning(tuning)
    // Single bipolar tint: negative lightens, 0 is transparent, positive
    // darkens. New picker profiles tint with their colorTintSource; legacy
    // profiles keep the original white/black mix (sourceHex omitted).
    const fill = liquidGlassTintFill(
      lg.tint,
      tintPlan.source === 'picker' ? tintPlan.color : null
    )
    const fallback = `blur(${Math.max(lg.blur, 10)}px) saturate(180%)`
    return {
      style,
      tintColor: tintPlan.color,
      tintSource: tintPlan.source,
      blurPx: Math.max(lg.blur, 10),
      saturate: 180,
      alpha: 0,
      tintTop: 0,
      tintBottom: 0,
      backdropFilter: fallback,
      webkitBackdropFilter: fallback,
      border: 'transparent',
      highlight: 'inset 0 0 4px 0px rgba(250, 250, 250, 0.5)',
      // No drop shadow cast onto the page: Liquid Glass keeps only the inset
      // specular highlight and its 1px outer rim (the panel's own edge).
      outerShadow: '0 0 1px rgba(255, 255, 255, 0.8)',
      frostSheen: '',
      fill,
      chromeFill: fill,
      // Ink follows the page sampled behind the refracted glass; without a
      // sample (home tab, capture failure) the Space contrast decides.
      appearance: paneAppearance ?? (isLightBg ? 'light' : 'dark'),
      cssVars: {
        '--glass-blur': `${Math.max(lg.blur, 10)}px`,
        '--glass-saturate': '180%',
        '--glass-alpha': '0',
        '--glass-tint-source': tintSourceVar,
        '--accent': accent.usable
      }
    }
  }

  if (style === 'solid') {
    const opaqueFill = `linear-gradient(180deg, ${themeColorRgba(accent.baseTop, 1)}, ${themeColorRgba(
      accent.baseBottom,
      1
    )})`
    return {
      style,
      tintColor: null,
      tintSource: 'none',
      blurPx,
      saturate: 100,
      alpha: 1,
      tintTop: 1,
      tintBottom: 1,
      backdropFilter: 'none',
      webkitBackdropFilter: 'none',
      border: accent.border,
      highlight: isLightBg
        ? 'inset 0 1px 0 rgba(255,255,255,0.6)'
        : 'inset 0 1px 0 rgba(255,255,255,0.08)',
      outerShadow: '',
      frostSheen: '',
      fill: opaqueFill,
      chromeFill: opaqueFill,
      appearance: isLightBg ? 'light' : 'dark',
      cssVars: {
        '--glass-blur': `${blurPx}px`,
        '--glass-saturate': '100%',
        '--glass-alpha': '1',
        '--glass-tint-source': 'transparent',
        '--accent': accent.usable
      }
    }
  }

  if (style === 'frosted') {
    // Frosted glass — the "fog card" from the reference:
    //  1. a vertical white-fog gradient scrim (not a flat tint, no accent in
    //     it): dense at the top (alpha = --glass-alpha, ~0.28 at the slider
    //     midpoint in dark UI), thinning to 0 by ~56% height and staying fully
    //     clear to the bottom, so the blurred page shows through cleanly below
    //     the top third and is lifted into pale fog at the top;
    //  2. strong live blur + saturation (`blur(--glass-blur) saturate(200%)`);
    //  3. crisp subtle 1px rim (`FROSTED_BORDER`) + 1px inner top light
    //     (`FROSTED_INSET_HIGHLIGHT`) + dark outer drop shadow
    //     (`FROSTED_OUTER_SHADOW`) - no white glow around the border;
    //  4. ultra-subtle grain overlay - a ::before feTurbulence layer in CSS
    //     (floating only).
    // The gradient is expressed with var(--glass-alpha) + calc(), so the live
    // Blur & tint slider re-fogs the pane on every input event.
    // Light UI: a milky white fog (higher alpha) with dark ink.
    const saturate = 200
    const accentRgb = parseThemeColor(accent.usable) ?? getThemeAccentColor(theme)
    const baseAlpha = isLightBg
      ? clamp01(0.54 + glassOpacity * 0.2, 0.56, 0.72)
      : clamp01(0.2 + glassOpacity * 0.16, 0.21, 0.35)
    // Neutral fog gradient: pure white fog for the dark UI, milky white for the
    // light UI. (The Frostpane card itself paints its tint + darken in CSS; this
    // fill is kept for previews and non-Frostpane fallbacks.)
    const alpha = Math.round(clamp01(baseAlpha, 0.2, 0.92) * 100) / 100
    const tint: RGB = isLightBg ? { r: 248, g: 249, b: 252 } : WHITE
    const profilePos = isLightBg ? [0, 0.34, 0.68, 1] : [0, 0.3, 0.56, 1]
    const baseStops = isLightBg ? [1, 0.78, 0.3, 0.14] : [1, 0.64, 0, 0]
    const stopF = baseStops
    const stopPct = profilePos.map((p) => `${Math.round(p * 100)}%`)
    const fill = `linear-gradient(180deg, ${rgba(
      tint,
      alpha * stopF[0]
    )} ${stopPct[0]}, ${rgba(tint, alpha * stopF[1])} ${stopPct[1]}, ${rgba(
      tint,
      alpha * stopF[2]
    )} ${stopPct[2]}, ${rgba(tint, alpha * stopF[3])} 100%)`
    // Ink appearance is automatic: the overlay passes the effective appearance
    // derived from the page behind the card (glassPaneAppearance). Without a
    // sample (home tab, capture failure) the Space contrast decides.
    const appearance: 'light' | 'dark' = paneAppearance ?? (isLightBg ? 'light' : 'dark')
    const surfaceLight = appearance === 'light'

    // Chrome (top bar / frame) keeps the same restrained alpha wash, but its
    // colour now comes from the theme's own gradient stops (#121117/#161822
    // anchors on dark UI, paper anchors on light UI) so the frame is a richer
    // shade of the Space instead of a neutral smoke/white sheet.
    const chromeTintTop = isLightBg
      ? clamp01(0.28 + glassOpacity * 0.1, 0.26, 0.38)
      : clamp01(0.34 + glassOpacity * 0.14, 0.34, 0.48)
    const chromeTintBottom = isLightBg
      ? clamp01(0.22 + glassOpacity * 0.08, 0.2, 0.32)
      : clamp01(0.26 + glassOpacity * 0.12, 0.26, 0.4)
    const gradientStops = themeGradientStops(theme)
    const stopStart = parseThemeColor(gradientStops.start) || { r: 18, g: 17, b: 23 }
    const stopMid = parseThemeColor(gradientStops.mid) || { r: 22, g: 24, b: 34 }
    const fillTop = isLightBg
      ? mix(stopStart, accentRgb, 0.05)
      : mix(stopMid, accentRgb, 0.14)
    const fillBottom = isLightBg
      ? mix(stopMid, accentRgb, 0.04)
      : mix(stopStart, accentRgb, 0.06)
    const chromeFill = `linear-gradient(145deg, ${themeColorRgba(
      fillTop,
      chromeTintTop
    )} 0%, ${themeColorRgba(fillBottom, chromeTintBottom)} 100%)`
    // Frostpane layered material (floating sidebar only): Blur and Tint are two
    // independent sliders. Blur maps 0..100% to a 0px..24px backdrop blur on the
    // `::before` layer. Tint maps 0..100% to the opacity of the ACTIVE THEME
    // COLOR layered onto the pane: CSS mixes var(--accent) with the tint
    // percentage (`color-mix(in srgb, var(--fp-theme-color) var(--fp-glass-tint),
    // transparent)`), so changing the swatch / hue dial / wallpaper updates the
    // tint instantly. Profiles saved before the split have no glassBlur /
    // glassTint and fall back to their legacy glassOpacity, so they look the
    // same until either slider moves.
    // Rendered blur is clamped to FROSTED_MAX_BLUR_PX (16px); the slider itself
    // still spans 0..100% so existing saved profiles keep their position.
    const fpBlurPx = Math.min(
      FROSTED_MAX_BLUR_PX,
      Math.round(normalizeGlassBlur(theme?.glassBlur, rawOpacity) * 24)
    )
    const fpTintPct = Math.round(normalizeGlassTint(theme?.glassTint, rawOpacity) * 100)
    // Darken slider (0..100%): opacity of a black layer over the tint and the
    // blurred page. Independent of Blur and Tint; 0% keeps the glass unchanged.
    const fpDarkenPct = Math.round(normalizeGlassDarken(theme?.glassDarken) * 100)
    return {
      style,
      tintColor: tintPlan.color,
      tintSource: tintPlan.source,
      blurPx,
      saturate,
      alpha,
      // Fog strength at the very top / bottom of the pane.
      tintTop: alpha,
      tintBottom: alpha * stopF[3],
      backdropFilter: FROSTED_BACKDROP,
      webkitBackdropFilter: FROSTED_BACKDROP,
      border: surfaceLight ? FROSTED_BORDER_LIGHT : FROSTED_BORDER,
      highlight: surfaceLight ? FROSTED_INSET_HIGHLIGHT_LIGHT : FROSTED_INSET_HIGHLIGHT,
      outerShadow: surfaceLight ? FROSTED_OUTER_SHADOW_LIGHT : FROSTED_OUTER_SHADOW,
      // The fog scrim is the fill itself; no separate sheen layer.
      frostSheen: '',
      fill,
      chromeFill,
      appearance,
      cssVars: {
        '--glass-blur': `${blurPx}px`,
        '--glass-saturate': `${saturate}%`,
        '--glass-alpha': alpha.toFixed(2),
        // Frostpane layered material tokens (consumed by the floating sidebar's
        // ::before backdrop layer and ::after tint overlay). --fp-glass-bg itself
        // is left to CSS so color-mix() can pair --fp-glass-tint with --accent.
        '--fp-glass-tint': `${fpTintPct}%`,
        '--fp-glass-blur': `${fpBlurPx}px`,
        '--fp-glass-darken': `${fpDarkenPct}%`,
        // Color source for the Frostpane ::after tint mix. 'transparent' when
        // the Tint slider is off, so no picker chroma can leak through.
        '--glass-tint-source': tintSourceVar,
        '--accent': accent.usable
      }
    }
  }

  // Acrylic: clean frosted glass. True Zen translucency: lower tint alphas
  // (dark 0.30-0.52, light 0.36-0.58) so the Mica backdrop and page blur show
  // through the pane instead of an opaque slab. Pure Black (OLED) instead uses
  // the opaque elevated #0A0A0E -> #050507 pair so its sidebar stays a crisp
  // near-black surface with no haze.
  const oled = isPureBlackTheme(theme)
  const tintTop = oled
    ? 1
    : isLightBg
      ? Math.min(0.58, 0.42 + glassOpacity * 0.16)
      : Math.min(0.52, 0.36 + glassOpacity * 0.18)
  const tintBottom = oled
    ? 1
    : isLightBg
      ? Math.max(0.38, Math.min(0.52, 0.36 + glassOpacity * 0.16))
      : Math.min(0.46, 0.3 + glassOpacity * 0.18)
  // Acrylic tint colour: the picker's colorTintSource when the Blur & tint
  // slider is above 0. At 0 (gated) the fill falls back to neutral anchors so
  // no picker chroma leaks; legacy profiles without a picker use their accent
  // via the plan's accent fallback, keeping the old look.
  const tintAccent = tintPlan.color
    ? getFloatingAccent(
        { ...((theme ?? {}) as SpaceTheme), accent: tintPlan.color },
        isLightBg
      )
    : null
  const neutralTop: RGB = isLightBg ? { r: 248, g: 249, b: 252 } : { r: 18, g: 19, b: 26 }
  const neutralBottom: RGB = isLightBg ? { r: 244, g: 245, b: 250 } : { r: 12, g: 13, b: 18 }
  const acrylicFill = oled
    ? 'linear-gradient(180deg, #0A0A0E 0%, #050507 100%)'
    : `linear-gradient(180deg, ${themeColorRgba(
        tintAccent?.baseTop ?? neutralTop,
        tintTop
      )}, ${themeColorRgba(tintAccent?.baseBottom ?? neutralBottom, tintBottom)})`
  return {
    style,
    tintColor: tintPlan.color,
    tintSource: tintPlan.source,
    blurPx,
    saturate: 165,
    alpha: tintTop,
    tintTop,
    tintBottom,
    backdropFilter: GLASS_BACKDROP,
    webkitBackdropFilter: GLASS_BACKDROP,
    border: tintAccent
      ? tintAccent.border
      : isLightBg
        ? 'rgba(15,18,28,0.12)'
        : 'rgba(255,255,255,0.08)',
    highlight: isLightBg
      ? 'inset 0 1px 0 rgba(255,255,255,0.5)'
      : 'inset 0 1px 0 rgba(255,255,255,0.12)',
    outerShadow: '',
    frostSheen: '',
    fill: acrylicFill,
    chromeFill: acrylicFill,
    appearance: isLightBg ? 'light' : 'dark',
    cssVars: {
      '--glass-blur': `${blurPx}px`,
      '--glass-saturate': '165%',
      '--glass-alpha': tintTop.toFixed(2),
      '--glass-tint-source': tintSourceVar,
      '--accent': accent.usable
    }
  }
}
