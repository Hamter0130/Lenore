import { useEffect, useState } from 'react'
import type { ShieldsSnapshot } from '../../shared/types'

/**
 * PERF-01: live shield / privacy counters on their own coalesced channel
 * (`lenore:shields-updated`). Used by the shell (toolbar shield chip, Privacy
 * panel) and the Shields popover — the views that render per-tab block counts.
 * Copies are ordered by `privacy.generatedAt` so a slow initial read can never
 * overwrite a fresher push.
 */
export function useShieldsState(): ShieldsSnapshot | null {
  const [state, setState] = useState<ShieldsSnapshot | null>(null)

  useEffect(() => {
    let cancelled = false
    const accept = (next: ShieldsSnapshot | null | undefined): void => {
      if (!next || cancelled) return
      setState((prev) =>
        !prev || next.privacy.generatedAt >= prev.privacy.generatedAt ? next : prev
      )
    }
    const unsub = window.lenore.onShieldsState(accept)
    void window.lenore
      .getShieldsState()
      .then(accept)
      .catch(() => undefined)
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  return state
}
