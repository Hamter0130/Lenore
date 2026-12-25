/**
 * Liquid Glass helpers for the `liquid-glass` Glass mode (floating sidebar).
 *
 * A backdrop-filter can only blur. To make the glass actually REFRACT the page
 * behind it we feed a generated SVG displacement map into
 * `backdrop-filter: url(...)`: the map's red channel holds the horizontal
 * displacement and its green channel the vertical displacement, so flat in
 * the middle of the pane and bending sharply around the rounded rim (that bend
 * is the "liquid" lens edge). Three displacement passes at slightly different
 * scales, one per colour channel and recombined with screen blends, add the
 * subtle chromatic fringe real thick glass has.
 */
import type { LiquidGlassTuning } from '../../shared/types'
import { SURFACE_RADIUS, normalizeCornerRadius } from '../../shared/sidebarStyle'

export interface DisplacementOptions {
  height: number
  width: number
  radius: number
  depth: number
  strength?: number
  chromaticAberration?: number
}

/**
 * SVG displacement map (as a data URL) for a rounded pane. Red encodes the
 * horizontal bend, green the vertical bend, and the neutral grey plate keeps
 * the centre of the pane undispaced. The rounded inner rectangle blurred by
 * `depth` produces the curved lens rim.
 */
export const getDisplacementMap = ({
  height,
  width,
  radius,
  depth
}: Omit<DisplacementOptions, 'strength' | 'chromaticAberration'>): string =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(`<svg height="${height}" width="${width}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <style>.mix { mix-blend-mode: screen; }</style>
  <defs>
    <linearGradient id="Y" x1="0" x2="0" y1="${Math.ceil((radius / height) * 15)}%" y2="${Math.floor(100 - (radius / height) * 15)}%">
      <stop offset="0%" stop-color="#0F0"/>
      <stop offset="100%" stop-color="#000"/>
    </linearGradient>
    <linearGradient id="X" x1="${Math.ceil((radius / width) * 15)}%" x2="${Math.floor(100 - (radius / width) * 15)}%" y1="0%" y2="0%">
      <stop offset="0%" stop-color="#F00"/>
      <stop offset="100%" stop-color="#000"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" height="${height}" width="${width}" fill="#808080"/>
  <g filter="blur(2px)">
    <rect x="0" y="0" height="${height}" width="${width}" fill="#000080"/>
    <rect x="0" y="0" height="${height}" width="${width}" fill="url(#Y)" class="mix"/>
    <rect x="0" y="0" height="${height}" width="${width}" fill="url(#X)" class="mix"/>
    <rect x="${depth}" y="${depth}" height="${height - 2 * depth}" width="${width - 2 * depth}" fill="#808080" rx="${radius}" ry="${radius}" filter="blur(${depth}px)"/>
  </g>
</svg>`)

/**
 * SVG filter (as a data URL, `#displace` fragment included) that displaces the
 * backdrop using the generated map. `strength` scales the refraction and
 * `chromaticAberration` spreads the red/blue passes for a colour fringe.
 */
export const getDisplacementFilter = ({
  height,
  width,
  radius,
  depth,
  strength = 100,
  chromaticAberration = 0
}: DisplacementOptions): string =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(`<svg height="${height}" width="${width}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <filter id="displace" color-interpolation-filters="sRGB">
      <feImage x="0" y="0" height="${height}" width="${width}" href="${getDisplacementMap({ height, width, radius, depth })}" result="displacementMap"/>
      <feDisplacementMap transform-origin="center" in="SourceGraphic" in2="displacementMap" scale="${strength + chromaticAberration * 2}" xChannelSelector="R" yChannelSelector="G"/>
      <feColorMatrix type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="displacedR"/>
      <feDisplacementMap in="SourceGraphic" in2="displacementMap" scale="${strength + chromaticAberration}" xChannelSelector="R" yChannelSelector="G"/>
      <feColorMatrix type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="displacedG"/>
      <feDisplacementMap in="SourceGraphic" in2="displacementMap" scale="${strength}" xChannelSelector="R" yChannelSelector="G"/>
      <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="displacedB"/>
      <feBlend in="displacedR" in2="displacedG" mode="screen"/>
      <feBlend in2="displacedB" mode="screen"/>
    </filter>
  </defs>
</svg>`) + '#displace'

let backdropUrlSupport: boolean | null = null

/**
 * True only when the engine actually PAINTS `backdrop-filter: url(...)`.
 * `CSS.supports` alone is not enough: Safari and Firefox parse `url()` in the
 * backdrop-filter grammar but render nothing for it, so they would lose even
 * the blur. Chromium is the only engine that renders it today.
 */
export const supportsBackdropFilterUrl = (): boolean => {
  if (backdropUrlSupport !== null) return backdropUrlSupport
  try {
    if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') {
      backdropUrlSupport = false
      return backdropUrlSupport
    }
    if (!CSS.supports('backdrop-filter', 'url("#displace")')) {
      backdropUrlSupport = false
      return backdropUrlSupport
    }
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
    // Real WebKit UAs carry a `Version/x` token; Chrome/Chromium UAs never do.
    backdropUrlSupport = /Chrome\/|Chromium\//.test(ua) && !/Version\/\d/.test(ua)
  } catch {
    backdropUrlSupport = false
  }
  return backdropUrlSupport
}

export interface ApplyLiquidGlassOptions {
  /** Write the inline corner radius (default true). */
  radius?: boolean
  /**
   * Corner radius in px: the global Corner radius setting. When omitted the
   * root `--lenore-radius` CSS variable is read, falling back to SURFACE_RADIUS.
   */
  cornerRadius?: number
}

/** Resolves the surface radius (px) for the refraction map and inline style. */
function resolveCornerRadius(value?: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return normalizeCornerRadius(value)
  try {
    const px = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lenore-radius'))
    if (Number.isFinite(px)) return normalizeCornerRadius(px)
  } catch {
    // No DOM (tests): use the default.
  }
  return SURFACE_RADIUS
}

/**
 * Applies Liquid Glass to any element: measures its box, writes the SVG
 * displacement backdrop-filter (+ corner radius) and keeps it in sync with a
 * ResizeObserver so resizing / collapse-expand rebuilds the refraction map.
 * Returns a cleanup that disconnects the observer and clears every inline
 * property this helper wrote, leaving Solid / Acrylic / Frosted untouched.
 */
export function applyLiquidGlass(
  el: HTMLElement,
  tuning: LiquidGlassTuning,
  options: ApplyLiquidGlassOptions = {}
): () => void {
  const manageRadius = options.radius !== false
  let lastKey = ''
  const apply = (): void => {
    const width = Math.round(el.clientWidth)
    const height = Math.round(el.clientHeight)
    if (width < 2 || height < 2) return
    // Corners can never exceed half the shortest side, and the map's inner
    // plate must keep a positive width/height whatever the depth. The panel
    // corner radius follows the global Corner radius setting.
    const cornerRadius = resolveCornerRadius(options.cornerRadius)
    const radius = Math.max(0, Math.min(cornerRadius, width / 2, height / 2))
    const depth = Math.max(
      0,
      Math.min(tuning.depth, Math.floor(Math.min(width, height) / 2) - 1)
    )
    const key = `${width}x${height}|${cornerRadius}|${depth}|${tuning.strength}|${tuning.chromaticAberration}|${tuning.blur}`
    if (key === lastKey) return
    lastKey = key
    if (manageRadius) el.style.borderRadius = `${cornerRadius}px`
    if (supportsBackdropFilterUrl()) {
      const filter = `blur(${tuning.blur / 2}px) url('${getDisplacementFilter({
        height,
        width,
        radius,
        depth,
        strength: tuning.strength,
        chromaticAberration: tuning.chromaticAberration
      })}') blur(${tuning.blur}px) brightness(1.1) saturate(1.5)`
      el.style.backdropFilter = filter
      // WebKit-prefixed twin (same longhand as style.webkitBackdropFilter).
      el.style.setProperty('-webkit-backdrop-filter', filter)
    } else {
      // Engines that parse url() in backdrop-filter but do not paint it get a
      // clean frosted blur instead (never a blank, unblurred panel).
      const fallback = `blur(${Math.max(tuning.blur, 10)}px) saturate(180%)`
      el.style.backdropFilter = fallback
      el.style.setProperty('-webkit-backdrop-filter', fallback)
    }
  }
  apply()
  const observer = new ResizeObserver(apply)
  observer.observe(el)
  return () => {
    observer.disconnect()
    // Clear every inline property this helper wrote. Non-Liquid-Glass styles
    // read their blur from CSS variables (never inline backdrop-filter), so
    // this can never wipe another glass mode's blur.
    el.style.backdropFilter = ''
    el.style.removeProperty('-webkit-backdrop-filter')
    if (manageRadius) el.style.borderRadius = ''
  }
}
