import type { DownloadEntry } from './types'

/**
 * Keeps a download list bounded without ever dropping entries that were handed
 * to an external download manager. Those placeholders are only removed by an
 * explicit user action ("Download in Lenore instead", remove, or clear list).
 */
export function capDownloadsKeepingHandedOff<T extends { state?: string }>(
  entries: readonly T[],
  maxRegular: number
): T[] {
  const limit = Number.isFinite(maxRegular) ? Math.max(0, Math.floor(maxRegular)) : 0
  if (entries.length <= limit) return entries.slice()
  const kept: T[] = []
  let regular = 0
  for (const entry of entries) {
    if (entry.state === 'handed-off') {
      kept.push(entry)
      continue
    }
    if (regular < limit) {
      kept.push(entry)
      regular += 1
    }
  }
  return kept
}

/** Status text for an entry handed to an extension download manager. */
export function handedOffLabel(
  entry: Pick<DownloadEntry, 'state' | 'handedOffTo'>
): string | undefined {
  if (entry.state !== 'handed-off') return undefined
  const name = typeof entry.handedOffTo === 'string' ? entry.handedOffTo.trim() : ''
  return name && name !== 'external' ? `Handed to ${name}` : 'Handed off'
}

/** Engine line for an entry handed to an extension download manager. */
export function handedOffEngineLabel(
  entry: Pick<DownloadEntry, 'state' | 'handedOffTo'>
): string | undefined {
  if (entry.state !== 'handed-off') return undefined
  const name = typeof entry.handedOffTo === 'string' ? entry.handedOffTo.trim() : ''
  return name && name !== 'external'
    ? `${name} (external download manager)`
    : 'External download manager'
}
