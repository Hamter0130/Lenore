import type { NotchShelfTheme, SpaceTheme } from '../../shared/types'

// Mirrors the explicit `:root[data-mode='dark']` / `:root[data-mode='light']`
// token sets in index.css so the hover notch's inline ink never reuses a
// dark-mode value in Light Mode.
const TEXT_PRIMARY_DARK = '#ECEAEF'
const TEXT_MUTED_DARK = '#9E9AA6'
const SURFACE_HOVER_DARK = 'rgba(255, 255, 255, 0.08)'
const TEXT_PRIMARY_LIGHT = '#17161C'
const TEXT_MUTED_LIGHT = '#5B5766'
const SURFACE_HOVER_LIGHT = 'rgba(24, 24, 27, 0.08)'

/**
 * Colours for the Horizontal Compact hover notch.
 *
 * The notch hangs flush from the favicon strip. Both are painted from the
 * strip's own `--surface-tabstrip` token (in `index.css`) — a dark shade of
 * the active Space's accent — so the seam stays invisible in every theme, and
 * neither follows the Space's Glass style or opacity (the fill stays opaque in
 * Solid, Acrylic, Frosted and Liquid Glass). Dark Spaces keep light labels;
 * light Spaces (`contrast: 'dark'`) sit on the light tint of the same token
 * and flip to dark ink, like the Classic top bar. The Space accent tints the
 * ambient glow via `--accent` in CSS, clamped low there.
 */
export function notchShelfTheme(theme: SpaceTheme | null | undefined): NotchShelfTheme {
  // `contrast: 'dark'` means the theme wants dark text on a light background.
  const isLight = theme?.contrast === 'dark'
  return {
    mode: isLight ? 'light' : 'dark',
    textPrimary: isLight ? TEXT_PRIMARY_LIGHT : TEXT_PRIMARY_DARK,
    textMuted: isLight ? TEXT_MUTED_LIGHT : TEXT_MUTED_DARK,
    surfaceHover: isLight ? SURFACE_HOVER_LIGHT : SURFACE_HOVER_DARK
  }
}
