import type { CollectionDelta } from './types'

/**
 * PERF-01: incremental sync for the history and downloads collections.
 *
 * The main process keeps a copy of the last published view of each collection
 * (`diffCollection`) and sends only what changed; views merge those deltas with
 * `applyCollectionDelta`. Both sides are pure so they can be unit-tested
 * without Electron.
 */

/** Above this many changed entries in one flush the delta is replaced by a full refetch. */
export const MAX_DELTA_ENTRIES = 32

function cloneEntry<T extends object>(entry: T): T {
  return { ...entry }
}

function shallowEqualEntry(a: object, b: object): boolean {
  if (a === b) return true
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  const ra = a as Record<string, unknown>
  const rb = b as Record<string, unknown>
  for (const k of ka) {
    if (!Object.is(ra[k], rb[k])) return false
  }
  return true
}

function sameIds(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export interface CollectionDiffResult<T> {
  /** The delta to publish. When `changed` is false it carries no entries. */
  delta: CollectionDelta<T>
  /** Fresh published copies (owned by the caller) for the next diff. */
  published: T[]
  /** False when the published view would be identical to the previous one. */
  changed: boolean
}

/**
 * Compares the last published view of a collection with the live store array
 * and returns the smallest delta that turns one into the other.
 *
 * `revision` is the revision to stamp on the delta (the caller bumps its
 * counter only when `changed` is true). Entries are cloned into `published` so
 * in-place mutations of store objects (e.g. download progress) are detected on
 * the next diff.
 */
export function diffCollection<T extends { id: string }>(
  prev: T[],
  current: T[],
  revision: number,
  limit: number
): CollectionDiffResult<T> {
  const next = current.slice(0, limit).map(cloneEntry)
  const prevById = new Map<string, T>()
  for (const p of prev) prevById.set(p.id, p)
  const nextIds = new Set<string>()
  for (const n of next) nextIds.add(n.id)

  const removedIds: string[] = []
  for (const p of prev) {
    if (!nextIds.has(p.id)) removedIds.push(p.id)
  }

  // Order check on the ids present in both views: any entry that appears earlier
  // than it used to has "moved to front". One revisit is a single move; a
  // rotation decomposes into successive front-moves.
  const movedToFront: string[] = []
  const prevSurviving = prev.map((p) => p.id).filter((id) => nextIds.has(id))
  const nextSurviving = next.filter((n) => prevById.has(n.id)).map((n) => n.id)
  const orderChanged = !sameIds(prevSurviving, nextSurviving)
  let orderOk = true
  if (orderChanged) {
    const rest = prevSurviving.slice()
    const want = nextSurviving.slice()
    let tooMany = false
    while (!sameIds(rest, want)) {
      const first = want[0]
      const at = first === undefined ? -1 : rest.indexOf(first)
      if (at <= 0) {
        // Not a pure move-to-front pattern: fall back to a full refetch.
        tooMany = true
        break
      }
      movedToFront.push(first)
      rest.splice(at, 1)
      want.splice(0, 1)
      if (movedToFront.length > MAX_DELTA_ENTRIES || rest.length === 0) {
        if (!sameIds(rest, want)) tooMany = true
        break
      }
    }
    if (tooMany) orderOk = false
  }

  const updated: T[] = []
  const added: T[] = []
  for (const n of next) {
    const p = prevById.get(n.id)
    if (!p) {
      added.push(n)
    } else if (!shallowEqualEntry(p, n)) {
      // A moved entry whose fields changed is both updated in place and pulled
      // to the front (applyCollectionDelta runs `updated` before `movedToFront`).
      updated.push(n)
    }
  }

  // Added entries are published as one block at the front of the view. If the
  // new window does not start with exactly that block (e.g. a deletion pulled
  // an older row in at the tail), a front-insert delta would misplace it, so
  // fall back to a reset/refetch.
  let addedPrefixOk = true
  for (let i = 0; i < added.length; i++) {
    if (next[i]?.id !== added[i].id) {
      addedPrefixOk = false
      break
    }
  }

  const changed =
    removedIds.length > 0 || orderChanged || updated.length > 0 || added.length > 0
  if (!changed) {
    return { delta: { revision, count: next.length }, published: next, changed: false }
  }

  if (
    !orderOk ||
    !addedPrefixOk ||
    removedIds.length > MAX_DELTA_ENTRIES ||
    updated.length > MAX_DELTA_ENTRIES ||
    added.length > MAX_DELTA_ENTRIES ||
    movedToFront.length > MAX_DELTA_ENTRIES
  ) {
    return { delta: { revision, count: next.length, reset: true }, published: next, changed: true }
  }

  const delta: CollectionDelta<T> = { revision, count: next.length }
  if (removedIds.length) delta.removedIds = removedIds
  if (updated.length) delta.updated = updated
  if (movedToFront.length) delta.movedToFront = movedToFront
  if (added.length) delta.added = added
  return { delta, published: next, changed: true }
}

/**
 * Applies a delta to the view's local copy of a collection. Returns the new
 * array, or null when the delta cannot be applied (reset requested, revision
 * gap handled by the caller, or the local copy is out of sync) — the caller
 * must then refetch the full collection.
 */
export function applyCollectionDelta<T extends { id: string }>(
  prev: T[],
  delta: CollectionDelta<T>
): T[] | null {
  if (delta.reset) return null
  let list = prev.slice()

  if (delta.removedIds && delta.removedIds.length > 0) {
    const removed = new Set(delta.removedIds)
    list = list.filter((entry) => !removed.has(entry.id))
  }

  if (delta.updated && delta.updated.length > 0) {
    const replacements = new Map<string, T>()
    for (const entry of delta.updated) replacements.set(entry.id, entry)
    for (let i = 0; i < list.length; i++) {
      const replacement = replacements.get(list[i].id)
      if (replacement) {
        list[i] = replacement
        replacements.delete(list[i].id)
      }
    }
    // An update for an entry we do not hold means we missed something.
    if (replacements.size > 0) return null
  }

  if (delta.movedToFront && delta.movedToFront.length > 0) {
    const positions = new Map<string, number>()
    for (let i = 0; i < list.length; i++) positions.set(list[i].id, i)
    const moved: T[] = []
    for (const id of delta.movedToFront) {
      const at = positions.get(id)
      if (at === undefined) return null
      moved.push(list[at])
    }
    const movedIds = new Set(delta.movedToFront)
    list = [...moved, ...list.filter((entry) => !movedIds.has(entry.id))]
  }

  if (delta.added && delta.added.length > 0) {
    const existing = new Set<string>()
    for (const entry of list) existing.add(entry.id)
    for (const entry of delta.added) {
      if (existing.has(entry.id)) return null
    }
    list = [...delta.added, ...list]
  }

  if (list.length > delta.count) list = list.slice(0, delta.count)
  if (list.length !== delta.count) return null
  return list
}
