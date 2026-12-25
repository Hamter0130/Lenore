import type { CollectionDelta } from '../../shared/types'
import { applyCollectionDelta } from '../../shared/collectionDelta'

/**
 * PERF-01: incremental collection sync state machine (history / downloads).
 *
 * Keeps one rev-ordered collection in sync with main: a full fetch establishes
 * (or recovers) the baseline, then bounded deltas are applied strictly in
 * revision order. A gap, a `reset` delta or an inconsistent local copy triggers
 * a fresh fetch; deltas that arrive while that fetch is in flight are buffered
 * and replayed only when newer than the fetched revision.
 *
 * This module is pure (no `window.lenore` access) so both the shell/overlay
 * snapshot hook and the popup-only downloads hook can share it without pulling
 * extra bridge methods into a view's import closure.
 */

export interface CollectionSync<T extends { id: string }, D extends CollectionDelta<T>> {
  start: () => void
  push: (delta: D) => void
  stop: () => void
}

function tryApplyDelta<T extends { id: string }>(
  prev: T[] | null,
  delta: CollectionDelta<T>
): T[] | null {
  if (!prev || delta.reset) return null
  return applyCollectionDelta(prev, delta)
}

export function createCollectionSync<T extends { id: string }, D extends CollectionDelta<T>>(options: {
  fetch: () => Promise<{ revision: number; entries: T[] }>
  onEntries: (entries: T[]) => void
}): CollectionSync<T, D> {
  const { fetch, onEntries } = options
  let stopped = false
  let syncing = false
  let resyncQueued = false
  /** Revision of `entries`; -1 means there is no trustworthy local baseline. */
  let revision = -1
  let entries: T[] | null = null
  /** Deltas that arrived while a fetch was in flight. */
  let buffer: D[] = []

  const resync = (): void => {
    if (stopped) return
    if (syncing) {
      resyncQueued = true
      return
    }
    syncing = true
    resyncQueued = false
    buffer = []
    void fetch()
      .then((res) => {
        if (stopped) return
        // The reply reflects main's state when the request was served, so it
        // becomes the new base. Deltas that raced in during the fetch are
        // newer than or equal to that revision; replay only the newer ones.
        let current: T[] = res.entries
        let currentRevision = res.revision
        let ok = true
        for (const delta of buffer) {
          if (delta.revision <= currentRevision) continue
          const next: T[] | null =
            delta.revision === currentRevision + 1 ? tryApplyDelta(current, delta) : null
          if (next === null) {
            ok = false
            break
          }
          current = next
          currentRevision = delta.revision
        }
        buffer = []
        revision = currentRevision
        entries = current
        onEntries(current)
        if (!ok) resyncQueued = true
      })
      .catch(() => {
        if (stopped) return
        // Unknown base: keep whatever we had (or an empty placeholder so the UI
        // is not blocked) and let the next delta trigger a fresh fetch.
        buffer = []
        revision = -1
        if (entries === null) {
          entries = []
          onEntries(entries)
        }
      })
      .finally(() => {
        syncing = false
        if (resyncQueued && !stopped) resync()
      })
  }

  const push = (delta: D): void => {
    if (stopped) return
    if (syncing) {
      buffer.push(delta)
      return
    }
    if (revision >= 0 && delta.revision <= revision) return
    if (entries === null || revision < 0 || delta.revision !== revision + 1) {
      resync()
      return
    }
    const next = tryApplyDelta(entries, delta)
    if (next === null) {
      resync()
      return
    }
    entries = next
    revision = delta.revision
    onEntries(entries)
  }

  return {
    start: () => resync(),
    push,
    stop: () => {
      stopped = true
    }
  }
}
