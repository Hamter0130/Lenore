import { themeGradientStops } from '../../shared/themeTokens'
import type { SpaceTheme } from '../../shared/types'
import { mixThemeColors, parseThemeColor, themeColorLuminance, themeColorRgba, type RGB } from './themeAccent'

/**
 * Full-screen Lenore menu backdrop atmosphere (Settings and Theme Studio).
 * Both sheets are always the dark obsidian style: a #0d0a0d -> #0d0a11 base
 * under four faint radial glows (a primary bloom on the left, a warm wash
 * under the header, a second-hue bloom at mid-right and a soft ambient behind
 * the content column). Originally those glows were hard-wired crimson /
 * violet; now their hues come from the drawn theme's palette (the same
 * enriched blooms the shell gradient uses) while the glow geometry, alphas
 * and — via linear-light shading to these exact luminance targets — the
 * darkness of every colour stay identical to the original crimson/violet
 * sheet, so the page keeps its deep black look and only the two shine colours
 * follow the theme.
 */
const GLOW_ORIGINAL = {
  primary: { r: 156, g: 30, b: 44 }, // #9c1e2c
  wash: { r: 140, g: 42, b: 60 }, // #8c2a3c
  secondary: { r: 66, g: 60, b: 158 }, // #423c9e
  ambient: { r: 90, g: 82, b: 150 } // #5a5296
} as const
const GLOW_LUMINANCE: Record<keyof typeof GLOW_ORIGINAL, number> = {
  primary: themeColorLuminance(GLOW_ORIGINAL.primary),
  wash: themeColorLuminance(GLOW_ORIGINAL.wash),
  secondary: themeColorLuminance(GLOW_ORIGINAL.secondary),
  ambient: themeColorLuminance(GLOW_ORIGINAL.ambient)
}

/** sRGB channel -> linear light (mirrors themeColorLuminance). */
function srgbToLinear(v: number): number {
  const s = v / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

/** Linear light -> sRGB channel (rounded, clamped). */
function linearToSrgb(l: number): number {
  const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(Math.max(0, l), 1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(s * 255)))
}

/**
 * Shades a colour to a target relative luminance by scaling its linear-light
 * channels (hue and saturation are preserved). Darker sources are left as-is,
 * so a glow is never brightened past the original shade depth.
 */
function shadeGlowToLuminance(rgb: RGB, targetLuminance: number): RGB {
  const lum = themeColorLuminance(rgb)
  if (!(lum > 0) || lum <= targetLuminance) return rgb
  const k = targetLuminance / lum
  return {
    r: linearToSrgb(srgbToLinear(rgb.r) * k),
    g: linearToSrgb(srgbToLinear(rgb.g) * k),
    b: linearToSrgb(srgbToLinear(rgb.b) * k)
  }
}

/** Background shorthand value: obsidian base + theme-hued glows at the original shade depth. */
export function themeBackdropFor(theme: SpaceTheme | undefined): string {
  const stops = themeGradientStops(theme)
  const bloomPrimary = parseThemeColor(stops.bloomA) || GLOW_ORIGINAL.primary
  const bloomWash = parseThemeColor(stops.bloomC) || GLOW_ORIGINAL.wash
  const bloomSecondary = parseThemeColor(stops.bloomB) || GLOW_ORIGINAL.secondary
  const primary = shadeGlowToLuminance(bloomPrimary, GLOW_LUMINANCE.primary)
  const wash = shadeGlowToLuminance(bloomWash, GLOW_LUMINANCE.wash)
  const secondary = shadeGlowToLuminance(bloomSecondary, GLOW_LUMINANCE.secondary)
  const ambient = shadeGlowToLuminance(
    mixThemeColors(bloomSecondary, bloomPrimary, 0.35),
    GLOW_LUMINANCE.ambient
  )
  return [
    `radial-gradient(44% 44% at 25% 48%, ${themeColorRgba(primary, 0.23)} 0%, ${themeColorRgba(
      primary,
      0.09
    )} 40%, ${themeColorRgba(primary, 0)} 74%)`,
    `radial-gradient(36% 30% at 48% 0%, ${themeColorRgba(wash, 0.16)} 0%, ${themeColorRgba(wash, 0)} 72%)`,
    `radial-gradient(44% 46% at 88% 50%, ${themeColorRgba(secondary, 0.16)} 0%, ${themeColorRgba(
      secondary,
      0
    )} 72%)`,
    `radial-gradient(40% 36% at 56% 58%, ${themeColorRgba(ambient, 0.09)} 0%, ${themeColorRgba(
      ambient,
      0
    )} 72%)`,
    'linear-gradient(180deg, #0d0a0d 0%, #0d0a0d 26%, #0d0a11 100%)'
  ].join(', ')
}
