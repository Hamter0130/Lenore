import { SURFACE_RADIUS, normalizeCornerRadius } from '../../shared/sidebarStyle'

/**
 * Live global corner radius (px) for the current renderer view. Main pushes
 * settings.cornerRadius with the theme tokens; `applyThemeTokens` writes the
 * `--lenore-radius` CSS variable and mirrors the value here so the Liquid
 * Glass refraction map (which is generated in JS and cannot read CSS vars) can
 * rebuild whenever the global Corner radius slider moves.
 */
let current = SURFACE_RADIUS
const listeners = new Set<() => void>()

export function getCornerRadius(): number {
  return current
}

export function setCornerRadius(value: unknown): void {
  const next = normalizeCornerRadius(value)
  if (next === current) return
  current = next
  for (const fn of listeners) fn()
}

export function subscribeCornerRadius(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
