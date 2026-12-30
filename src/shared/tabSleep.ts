import { isHomeUrl } from './internalPages.ts'
import type { TabTier } from './types'

/**
 * Idle tab sleeping: pure, dependency-free helpers shared by the main-process
 * engine, the Settings UI and unit tests. Sleeping discards a tab's
 * WebContentsView (0 renderer processes) while keeping its URL, title, favicon,
 * Space and sidebar entry; clicking the tab recreates the view and reloads.
 */

export const TAB_SLEEP_OPTIONS = [
  { value: 0, label: 'Off' },
  { value: 900, label: '15m' },
  { value: 1800, label: '30m' },
  { value: 3600, label: '1h' }
] as const

export type TabSleepOptionSeconds = (typeof TAB_SLEEP_OPTIONS)[number]['value']

/** Default: sleep idle background tabs after 30 minutes. */
export const DEFAULT_TAB_SLEEP_SECONDS: TabSleepOptionSeconds = 1800

export const MIN_AWAKE_TABS = 1
export const MAX_AWAKE_TABS = 10
/**
 * Default live-view cap. Kept generous relative to the old 3-tab cap so the
 * 30-minute idle timer (not the cap) drives normal sleeping; pinned, audio,
 * active and split-view tabs are never evicted by the cap either.
 */
export const DEFAULT_MAX_AWAKE_TABS = 6

/**
 * Only the four Settings options are valid. Legacy/unrecognized values (e.g.
 * the old 45 second default) migrate to the 30-minute default; an explicit
 * 0 ("Off") is preserved.
 */
function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return Number.NaN
}

export function normalizeTabSleepSeconds(value: unknown): TabSleepOptionSeconds {
  const n = toFiniteNumber(value)
  for (const option of TAB_SLEEP_OPTIONS) {
    if (option.value === n) return option.value
  }
  return DEFAULT_TAB_SLEEP_SECONDS
}

export function normalizeMaxAwakeTabs(value: unknown): number {
  const n = toFiniteNumber(value)
  if (!Number.isFinite(n)) return DEFAULT_MAX_AWAKE_TABS
  return Math.min(MAX_AWAKE_TABS, Math.max(MIN_AWAKE_TABS, Math.round(n)))
}

export interface SleepGuardTab {
  id: string
  tier?: TabTier
  spaceId?: string
  isAudioPlaying?: boolean
  easelId?: string | null
  url?: string
  lastActiveAt?: number
}

export interface TabSleepGuard {
  activeTabId: string | null
  splitTabs?: readonly string[] | null
  /**
   * Spaces with at least one progressing download. Tabs in those Spaces stay
   * awake so sleeping never interrupts an active transfer.
   */
  activeDownloadSpaceIds?: ReadonlySet<string>
}

/**
 * Tabs that must never be slept automatically: the active tab, both Split View
 * panes, pinned tabs, tabs playing audio, tabs in a Space with an active
 * download, and shell-rendered tabs (homepage / easels, which have no page view
 * to discard).
 */
export function isSleepProtected(tab: SleepGuardTab, guard: TabSleepGuard): boolean {
  if (tab.id === guard.activeTabId) return true
  if (guard.splitTabs?.includes(tab.id)) return true
  if (tab.tier === 'pinned') return true
  if (tab.isAudioPlaying === true) return true
  if (tab.easelId || isHomeUrl(tab.url)) return true
  if (tab.spaceId && guard.activeDownloadSpaceIds?.has(tab.spaceId)) return true
  return false
}

export interface TabSleepContext extends TabSleepGuard {
  sleepAfterSeconds: number
  now: number
}

/** True when the idle auto-sleep policy may discard this tab's view right now. */
export function canSleepTab(tab: SleepGuardTab, ctx: TabSleepContext): boolean {
  const timeout = Number(ctx.sleepAfterSeconds)
  if (!Number.isFinite(timeout) || timeout <= 0) return false
  if (isSleepProtected(tab, ctx)) return false
  const lastActive = typeof tab.lastActiveAt === 'number' && Number.isFinite(tab.lastActiveAt)
    ? tab.lastActiveAt
    : 0
  const now = Number.isFinite(ctx.now) ? ctx.now : Date.now()
  return now - lastActive >= timeout * 1000
}
