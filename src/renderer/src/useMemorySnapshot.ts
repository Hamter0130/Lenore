import { useEffect, useState } from 'react'
import type { MemorySnapshot } from '../../shared/types'

/**
 * Subscribes to the main process's lightweight memory samples. Main only
 * pushes them (at most once every 4 s) while the expanded sidebar is on
 * screen, so a hidden or collapsed sidebar receives nothing. One on-demand
 * sample is requested on mount so the first paint already has RAM figures.
 */
export function useMemorySnapshot(): MemorySnapshot | null {
  const [memory, setMemory] = useState<MemorySnapshot | null>(null)

  useEffect(() => {
    let cancelled = false
    const accept = (sample: MemorySnapshot | null | undefined): void => {
      if (!sample || cancelled) return
      // Keep whichever sample is newer (a push and the on-demand reply can race).
      setMemory((prev) => (!prev || sample.timestamp >= prev.timestamp ? sample : prev))
    }
    const unsub = window.lenore.onMemorySnapshot(accept)
    void window.lenore
      .getMemorySnapshot()
      .then(accept)
      .catch(() => undefined)
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  return memory
}
