import { useEffect, useSyncExternalStore } from 'react'
import type { LiquidGlassTuning } from '../../shared/types'
import { getCornerRadius, subscribeCornerRadius } from './cornerRadius'
import { applyLiquidGlass } from './liquidGlass'
import {
  getReducedTransparencyActive,
  subscribeReducedTransparency
} from './reducedTransparency'

export interface UseLiquidGlassOptions {
  /**
   * Write the inline corner radius from the global Corner radius setting
   * (default true). Pass false for surfaces that keep their own corner radius.
   */
  radius?: boolean
}

/**
 * React binding for `applyLiquidGlass`: while `enabled` is true the element
 * gets the Liquid Glass refraction filter (+ corner radius) and a ResizeObserver
 * that rebuilds the displacement map on size changes. Moving the global Corner
 * radius slider re-runs it (the refraction map is generated in JS and must
 * follow the CSS radius). Switching `enabled` off or unmounting disconnects the
 * observer and clears the inline backdropFilter / -webkit-backdrop-filter /
 * borderRadius properties.
 */
export function useLiquidGlass<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  enabled: boolean,
  tuning: LiquidGlassTuning,
  options: UseLiquidGlassOptions = {}
): void {
  const manageRadius = options.radius !== false
  const cornerRadius = useSyncExternalStore(subscribeCornerRadius, getCornerRadius, getCornerRadius)
  const reducedTransparency = useSyncExternalStore(
    subscribeReducedTransparency,
    getReducedTransparencyActive,
    getReducedTransparencyActive
  )
  const { depth, strength, chromaticAberration, blur, tint } = tuning
  useEffect(() => {
    // Reduced Transparency mode replaces the refraction filter with opaque
    // solid surfaces: let the cleanup clear inline backdrop-filter/radius.
    if (!enabled || reducedTransparency) return
    const el = ref.current
    if (!el) return
    return applyLiquidGlass(
      el,
      { depth, strength, chromaticAberration, blur, tint },
      { radius: manageRadius, cornerRadius }
    )
  }, [
    enabled,
    ref,
    depth,
    strength,
    chromaticAberration,
    blur,
    tint,
    manageRadius,
    cornerRadius,
    reducedTransparency
  ])
}
