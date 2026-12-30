/**
 * Reduced Transparency mode sync (automatic OS preference + manual setting).
 *
 * Writes `data-reduced-transparency="true"` on <html> whenever the user
 * enabled "Reduced Transparency" in Settings > Appearance OR the OS asks for
 * `prefers-reduced-transparency: reduce` (or the compositor cannot blur).
 * CSS keyed off that attribute replaces glass/blur with crisp solid themed
 * surfaces; components that render inline filters (Sheet, Liquid Glass) read
 * the same store so they stay in lockstep.
 */
const REDUCE_QUERY = '(prefers-reduced-transparency: reduce)'

let manual = false
let osReduce = false
let active = false
let installed = false
const listeners = new Set<() => void>()

function backdropFilterSupported(): boolean {
  try {
    return (
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      (CSS.supports('backdrop-filter', 'blur(2px)') ||
        CSS.supports('-webkit-backdrop-filter', 'blur(2px)'))
    )
  } catch {
    return false
  }
}

function apply(): void {
  if (typeof document === 'undefined') return
  const next = manual || osReduce || !backdropFilterSupported()
  if (next) document.documentElement.dataset.reducedTransparency = 'true'
  else delete document.documentElement.dataset.reducedTransparency
  if (next !== active) {
    active = next
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // A subscriber must never break the mode switch.
      }
    }
  }
}

export function installReducedTransparencySync(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  try {
    const query = window.matchMedia(REDUCE_QUERY)
    osReduce = query.matches === true
    query.addEventListener?.('change', (event) => {
      osReduce = event.matches === true
      apply()
    })
  } catch {
    osReduce = false
  }
  apply()
}

export function setManualReducedTransparency(enabled: boolean): void {
  const next = enabled === true
  if (manual === next) return
  manual = next
  apply()
}

/** Current effective state (OS or manual or compositor fallback). */
export function getReducedTransparencyActive(): boolean {
  return active
}

export function subscribeReducedTransparency(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
