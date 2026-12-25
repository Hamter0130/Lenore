import type { MemorySnapshot, TabMemorySample } from '../shared/types'

/** How often the main process samples RAM while the expanded sidebar is visible. */
export const MEMORY_SAMPLE_INTERVAL_MS = 4000

/** Minimal shape of Electron's ProcessMetric that the sampler needs. */
export interface MemoryMetricLike {
  pid: number
  type?: string
  /** Electron reports workingSetSize in KB. */
  memory?: { workingSetSize?: number }
}

/** One awake tab and the OS process id of its page renderer. */
export interface AwakeTabProcess {
  tabId: string
  pid: number
}

/**
 * Aggregates Electron's per-process metrics into a per-tab memory snapshot.
 *
 * - Total RAM is the sum of every Lenore process's working set.
 * - Each awake tab is matched to its renderer process by OS pid; views with no
 *   pid yet (renderer still spawning) are counted as awake but have no entry.
 * - When several tabs share one renderer process (Chromium process reuse),
 *   that process's RAM is split evenly across those tabs, so per-tab badges
 *   never add up to more than the real total.
 * - Easels/homepages have no view and therefore never appear here.
 */
export function buildMemorySnapshot(
  metrics: MemoryMetricLike[],
  awake: AwakeTabProcess[],
  sleepingTabs: number,
  now: number = Date.now()
): MemorySnapshot {
  let totalKb = 0
  const workingSetByPid = new Map<number, number>()
  for (const metric of metrics) {
    const kb = Math.max(0, Number(metric.memory?.workingSetSize) || 0)
    totalKb += kb
    if (metric.pid > 0) {
      workingSetByPid.set(metric.pid, (workingSetByPid.get(metric.pid) || 0) + kb)
    }
  }

  const tabsByPid = new Map<number, string[]>()
  const tabs: TabMemorySample[] = []
  const seen = new Set<string>()
  for (const { tabId, pid } of awake) {
    if (seen.has(tabId)) continue
    seen.add(tabId)
    // A view whose renderer has no OS pid yet (just created) has no reading
    // to report; it is still counted as awake and shows up on the next sample.
    if (!(pid > 0)) continue
    const list = tabsByPid.get(pid)
    if (list) list.push(tabId)
    else tabsByPid.set(pid, [tabId])
  }
  for (const [pid, tabIds] of tabsByPid) {
    const kb = workingSetByPid.get(pid) || 0
    const shareMb = kb / tabIds.length / 1024
    for (const tabId of tabIds) {
      tabs.push({ tabId, pid, memoryMb: Math.max(0, Math.round(shareMb)) })
    }
  }
  tabs.sort((a, b) => b.memoryMb - a.memoryMb || a.tabId.localeCompare(b.tabId))

  return {
    timestamp: now,
    totalMemoryMb: Math.round(totalKb / 1024),
    processCount: metrics.length,
    awakeTabs: seen.size,
    sleepingTabs: Math.max(0, Math.round(Number(sleepingTabs) || 0)),
    tabs
  }
}
