import { useEffect, useMemo, useState } from 'react'
import type {
  AppSnapshot,
  AppViewSnapshot,
  DownloadEntry,
  DownloadsDelta,
  HistoryDelta,
  HistoryEntry,
  ProcessStats
} from '../../shared/types'
import { createCollectionSync } from './useCollectionSync'
import { setManualReducedTransparency } from './reducedTransparency'

/**
 * PERF-01: split snapshot subscription.
 *
 * The structural snapshot (`lenore:snapshot`) no longer carries history,
 * downloads, process stats or live shield counters. Views that render those
 * fetch them once (`getHistory`, `getDownloads`, `getProcessStats`) and then
 * follow their dedicated channels:
 *  - `lenore:stats-updated`  → coalesced ProcessStats
 *  - `lenore:history-delta`  → bounded history deltas (revision-checked)
 *  - `lenore:downloads-delta`→ bounded downloads deltas (revision-checked)
 *
 * A collection delta is applied only when it is exactly the next revision;
 * anything else (gap, reset, inconsistent local copy) triggers a full refetch,
 * with the reply adopted only if it is at least as new as the local revision.
 */

/** Placeholder counters shown only when the initial stats read fails. */
const EMPTY_PROCESS_STATS: ProcessStats = {
  totalProcesses: 0,
  rendererProcesses: 0,
  awakeTabs: 0,
  sleepingTabs: 0,
  totalMemoryMb: 0,
  blockedRequests: 0,
  ublockLoaded: false,
  thirdPartyCookiesBlocked: false
}

/**
 * Snapshot hook for the main shell and the floating sidebar overlay. Returns
 * null until the structural snapshot and the initial stats / history /
 * downloads reads have landed, so existing `if (!snapshot) return` guards keep
 * working and no consumer ever sees placeholder counters.
 */
export function useLenoreSnapshot(): AppViewSnapshot | null {
  const [base, setBase] = useState<AppSnapshot | null>(null)
  const [stats, setStats] = useState<ProcessStats | null>(null)
  const [history, setHistory] = useState<HistoryEntry[] | null>(null)
  const [downloads, setDownloads] = useState<DownloadEntry[] | null>(null)

  // Manual Reduced Transparency setting: every view that receives the
  // snapshot (shell, floating sidebar, overlays) mirrors the setting into the
  // <html data-reduced-transparency> root attribute, layered over the OS pref.
  const reducedTransparency = base?.settings.reducedTransparency === true
  useEffect(() => {
    setManualReducedTransparency(reducedTransparency)
  }, [reducedTransparency])

  useEffect(() => {
    let cancelled = false
    let gotBroadcast = false
    // Subscribe first so an early broadcast can never be overwritten by the
    // (possibly older) snapshot resolved by the initial invoke.
    const unsubSnap = window.lenore.onSnapshot((next) => {
      gotBroadcast = true
      if (!cancelled) setBase(next)
    })
    void window.lenore
      .getSnapshot()
      .then((initial) => {
        if (!cancelled && !gotBroadcast) setBase(initial)
      })
      .catch(() => undefined)

    const unsubStats = window.lenore.onStatsUpdated((next) => {
      if (!cancelled) setStats(next)
    })
    void window.lenore
      .getProcessStats()
      .then((initial) => {
        // A pushed value that beat the reply is at least as fresh.
        if (!cancelled) setStats((prev) => prev ?? initial)
      })
      .catch(() => {
        if (!cancelled) setStats((prev) => prev ?? EMPTY_PROCESS_STATS)
      })

    const historySync = createCollectionSync<HistoryEntry, HistoryDelta>({
      fetch: () => window.lenore.getHistory(),
      onEntries: (entries) => {
        if (!cancelled) setHistory(entries)
      }
    })
    const downloadsSync = createCollectionSync<DownloadEntry, DownloadsDelta>({
      fetch: () => window.lenore.getDownloads(),
      onEntries: (entries) => {
        if (!cancelled) setDownloads(entries)
      }
    })
    const unsubHistory = window.lenore.onHistoryDelta((delta) => historySync.push(delta))
    const unsubDownloads = window.lenore.onDownloadsDelta((delta) => downloadsSync.push(delta))
    historySync.start()
    downloadsSync.start()

    return () => {
      cancelled = true
      unsubSnap()
      unsubStats()
      unsubHistory()
      unsubDownloads()
      historySync.stop()
      downloadsSync.stop()
    }
  }, [])

  return useMemo(() => {
    if (!base || !stats || !history || !downloads) return null
    return { ...base, stats, history, downloads }
  }, [base, stats, history, downloads])
}
