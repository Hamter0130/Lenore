import { ipcRenderer } from 'electron'
import type {
  AirTrafficRule,
  AppInfo,
  AppSnapshot,
  Bookmark,
  BoostRule,
  BrowserSettings,
  BrowserTab,
  DetectedStream,
  DockedSidebarFlyoutState,
  DownloadEntry,
  Easel,
  EaselItem,
  ExtensionActionInfo,
  ExtensionOpenResult,
  ExternalMediaTools,
  GlassPreviewVars,
  HistoryCollection,
  HistoryDelta,
  HomeWallpaper,
  InstalledExtension,
  LenoreMiniState,
  MediaState,
  MediaToolName,
  MediaToolProgress,
  MediaToolsState,
  SidebarBgSample,
  MemorySnapshot,
  PrivacyPanelState,
  ProcessStats,
  SitePermissionId,
  ShieldSiteRule,
  Space,
  SpaceIsolation,
  SpaceTheme,
  TabFolder,
  TabGroupMenuState,
  TabGroupMenuTarget,
  TabTier,
  ThemeTokenPayload,
  UblockUpdateResult,
  WebsiteTheme
} from '../../shared/types'

// Buffer the floating sidebar's presence so a state change sent before the
// overlay renderer subscribes is never missed.
let floatingSidebarShown: boolean | null = null
ipcRenderer.on('lenore:floating-sidebar-presence', (_e, shown: boolean) => {
  floatingSidebarShown = Boolean(shown)
})

// Buffer the docked Futuristic rail flyout (tooltip / footer popover) so its
// popup renderer shows the current state immediately on load.
let dockedFlyoutKnown = false
let dockedFlyoutCache: DockedSidebarFlyoutState | null = null
ipcRenderer.on('lenore:docked-sidebar-flyout-state', (_e, state: DockedSidebarFlyoutState | null) => {
  dockedFlyoutKnown = true
  dockedFlyoutCache = state || null
})

// Buffer the tab / tab-group menu state so its overlay view shows the current
// menu (or nothing) the moment its renderer subscribes.
let tabGroupMenuKnown = false
let tabGroupMenuCache: TabGroupMenuState | null = null
ipcRenderer.on('lenore:tab-group-menu-state', (_e, state: TabGroupMenuState | null) => {
  tabGroupMenuKnown = true
  tabGroupMenuCache = state && typeof state === 'object' ? state : null
})

// Buffer the latest live glass tokens so the floating sidebar overlay picks
// them up even if the slider moved before its renderer subscribed.
let glassPreviewCache: GlassPreviewVars | null = null
ipcRenderer.on('lenore:glass-preview', (_e, vars: GlassPreviewVars) => {
  if (vars) glassPreviewCache = vars
})

// Buffer the latest page colour sampled behind the floating Frosted / Liquid
// Glass sidebar so a freshly created overlay picks readable ink immediately.
let sidebarBgKnown = false
let sidebarBgCache: SidebarBgSample | null = null
const cleanSidebarBg = (sample: unknown): SidebarBgSample | null => {
  if (!sample || typeof sample !== 'object') return null
  const s = sample as Record<string, unknown>
  const ch = (v: unknown): number | null => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.max(0, Math.min(255, Math.round(n))) : null
  }
  const r = ch(s.r)
  const g = ch(s.g)
  const b = ch(s.b)
  return r === null || g === null || b === null ? null : { r, g, b }
}
ipcRenderer.on('lenore:sidebar-bg-sample', (_e, sample: unknown) => {
  sidebarBgKnown = true
  sidebarBgCache = cleanSidebarBg(sample)
})

// Buffer the latest now-playing state the same way, so the media bar renders
// immediately even if it subscribes after main's first broadcast.
let mediaStateKnown = false
let mediaStateCache: MediaState | null = null
ipcRenderer.on('lenore:media-state', (_e, state: MediaState | null) => {
  mediaStateCache = state || null
  mediaStateKnown = true
})

// Buffer the latest memory sample so the sidebar footer renders immediately
// when its renderer subscribes, without an extra round trip.
let memorySnapshotCache: MemorySnapshot | null = null
ipcRenderer.on('lenore:memory-snapshot', (_e, snapshot: MemorySnapshot | null) => {
  if (snapshot) memorySnapshotCache = snapshot
})

/**
 * SEC-01 Phase 2: overlay bridge (floating sidebar, docked sidebar flyout,
 * tab-group menu). Loaded by overlayPreload.ts and also folded into the full
 * shell bridge. Only the tab/folder/media/sidebar-overlay methods these views
 * actually use are defined here.
 */
export const overlayBridge = {

  // Tabs
  activateTab: (tabId: string): Promise<void> => ipcRenderer.invoke('lenore:activate-tab', tabId),
  beginTabDrag: (tabId: string): void => ipcRenderer.send('lenore:tab-drag-start', tabId),
  clearTodayTabs: (spaceId: string): void => ipcRenderer.send('lenore:clear-today', spaceId),
  closeTab: (tabId: string): Promise<void> => ipcRenderer.invoke('lenore:close-tab', tabId),

  // Easels
  createEasel: (
    spaceId: string,
    title?: string
  ): Promise<{ easel: Easel; tab: BrowserTab }> =>
    ipcRenderer.invoke('lenore:create-easel', { spaceId, title }),

  // Folders
  createFolder: (
    spaceId: string,
    name: string,
    emoji?: string,
    parentId?: string | null
  ): Promise<TabFolder> =>
    ipcRenderer.invoke('lenore:create-folder', { spaceId, name, emoji, parentId }),
  createTab: (opts: {
    url?: string
    title?: string
    tier?: TabTier
    spaceId?: string
    folderId?: string | null
    activate?: boolean
  }): Promise<BrowserTab> => ipcRenderer.invoke('lenore:create-tab', opts),
  deleteFolder: (folderId: string): void => ipcRenderer.send('lenore:delete-folder', folderId),
  endTabDrag: (): void => ipcRenderer.send('lenore:tab-drag-end'),
  // Sidebar media controller
  getMediaState: (): Promise<MediaState | null> => ipcRenderer.invoke('lenore:get-media-state'),

  // Memory monitor (sampled only while the expanded sidebar is on screen)
  getMemorySnapshot: (): Promise<MemorySnapshot> =>
    ipcRenderer.invoke('lenore:get-memory-snapshot'),
  // PERF-01: process / shield counters and the history collection travel on
  // their own channels instead of the structural snapshot. The shell bridge
  // folds this module in, so both the shell and the floating sidebar use them.
  getProcessStats: (): Promise<ProcessStats> => ipcRenderer.invoke('lenore:get-stats'),
  onStatsUpdated: (cb: (stats: ProcessStats) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, stats: ProcessStats) => cb(stats)
    ipcRenderer.on('lenore:stats-updated', handler)
    return () => ipcRenderer.removeListener('lenore:stats-updated', handler)
  },
  getHistory: (): Promise<HistoryCollection> => ipcRenderer.invoke('lenore:get-history'),
  onHistoryDelta: (cb: (delta: HistoryDelta) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, delta: HistoryDelta) => cb(delta)
    ipcRenderer.on('lenore:history-delta', handler)
    return () => ipcRenderer.removeListener('lenore:history-delta', handler)
  },
  mediaCommand: (
    action: 'play' | 'pause' | 'toggle' | 'next' | 'prev' | 'seek',
    value?: number
  ): void => ipcRenderer.send('lenore:media-command', { action, value }),
  moveFolder: (
    folderId: string,
    target: {
      parentId: string | null
      targetFolderId?: string
      position?: 'before' | 'after'
    }
  ): void => ipcRenderer.send('lenore:move-folder', { folderId, target }),
  moveTab: (
    tabId: string,
    target: {
      tier: TabTier
      folderId?: string | null
      spaceId?: string
      targetTabId?: string
      position?: 'before' | 'after'
    }
  ): void => ipcRenderer.send('lenore:move-tab', { tabId, target }),
  /**
   * Tab / tab-group context menu: hand the target to main, which paints the
   * menu in a transparent overlay view above the page views (the active page
   * is never hidden). `closeTabGroupMenu(seq)` only closes the menu opened
   * with that id, so stale async handlers cannot dismiss a newer menu.
   */
  openTabGroupMenu: (target: TabGroupMenuTarget): void =>
    ipcRenderer.send('lenore:open-tab-group-menu', target),
  /** Futuristic rail (docked, collapsed): hand the tooltip / footer popover to main, which paints it above the page view. */
  setDockedSidebarFlyout: (state: DockedSidebarFlyoutState | null): void =>
    ipcRenderer.send('lenore:docked-sidebar-flyout', state || null),
  /** Futuristic rail (floating overlay): reserve / release transparent flyout width (tooltip, footer popover). */
  setFloatingSidebarFlyout: (open: boolean): void =>
    ipcRenderer.send('lenore:floating-sidebar-flyout', Boolean(open)),
  /** Tells main whether the expanded sidebar is visible so it can poll RAM. */
  setSidebarMemoryWatch: (source: 'shell' | 'floating', visible: boolean): void =>
    ipcRenderer.send('lenore:set-memory-watch', { source, visible }),
  /** Manual per-tab sleep: discards the page view, keeps URL/title/favicon/Space. */
  sleepTab: (tabId: string): Promise<boolean> => ipcRenderer.invoke('lenore:sleep-tab', tabId),
  splitWithTab: (tabId: string): void => ipcRenderer.send('lenore:split-with-tab', tabId),

  // Spaces & Themes
  switchSpace: (spaceId: string): Promise<void> =>
    ipcRenderer.invoke('lenore:switch-space', spaceId),
  tabAction: (
    tabId: string,
    action: 'back' | 'forward' | 'reload' | 'hard-reload' | 'stop' | 'mute' | 'devtools'
  ): void => ipcRenderer.send('lenore:tab-action', { tabId, action }),
  updateFolder: (
    folderId: string,
    patch: Partial<Pick<TabFolder, 'name' | 'emoji' | 'collapsed' | 'parentId' | 'color'>>
  ): void => ipcRenderer.send('lenore:update-folder', { folderId, patch }),
  updateSpace: (
    spaceId: string,
    patch: { name?: string; emoji?: string; theme?: SpaceTheme; isolation?: SpaceIsolation }
  ): void => ipcRenderer.send('lenore:update-space', { spaceId, patch }),
  updateTabMeta: (
    tabId: string,
    patch: Partial<Pick<BrowserTab, 'tier' | 'folderId' | 'customTitle' | 'spaceId' | 'order'>>
  ): void => ipcRenderer.send('lenore:update-tab-meta', { tabId, patch }),
  /** Manual per-tab wake: recreates a sleeping tab's page view in the background. */
  wakeTab: (tabId: string): Promise<boolean> => ipcRenderer.invoke('lenore:wake-tab', tabId),
  closeTabGroupMenu: (seq?: number): void =>
    ipcRenderer.send('lenore:close-tab-group-menu', typeof seq === 'number' ? seq : undefined),
  /** Docked rail flyout popup: dismiss itself (Escape, item click, pointer entering a tooltip). */
  dismissDockedSidebarFlyout: (kind?: 'tooltip' | 'popover'): void =>
    ipcRenderer.send('lenore:docked-sidebar-flyout-dismiss', kind),
  floatingSidebarAction: (action: string, payload?: { tab?: string }): void =>
    ipcRenderer.send('lenore:floating-sidebar-action', { action, tab: payload?.tab }),
  /** Docked rail flyout popup: report its natural content size so main can size / position the view. */
  setDockedSidebarFlyoutSize: (size: {
    kind: 'tooltip' | 'popover'
    width: number
    height: number
  }): void => ipcRenderer.send('lenore:docked-sidebar-flyout-size', size),
  onMemorySnapshot: (cb: (snapshot: MemorySnapshot) => void): (() => void) => {
    if (memorySnapshotCache) cb(memorySnapshotCache)
    const handler = (_e: Electron.IpcRendererEvent, snapshot: MemorySnapshot | null) => {
      if (snapshot) cb(snapshot)
    }
    ipcRenderer.on('lenore:memory-snapshot', handler)
    return () => ipcRenderer.removeListener('lenore:memory-snapshot', handler)
  },
  onMediaState: (cb: (state: MediaState | null) => void): (() => void) => {
    if (mediaStateKnown) cb(mediaStateCache)
    const handler = (_e: Electron.IpcRendererEvent, state: MediaState | null) => cb(state || null)
    ipcRenderer.on('lenore:media-state', handler)
    return () => ipcRenderer.removeListener('lenore:media-state', handler)
  },
  onFloatingSidebarPresence: (cb: (shown: boolean) => void): (() => void) => {
    if (floatingSidebarShown !== null) cb(floatingSidebarShown)
    const handler = (_e: Electron.IpcRendererEvent, shown: boolean) => cb(Boolean(shown))
    ipcRenderer.on('lenore:floating-sidebar-presence', handler)
    return () => ipcRenderer.removeListener('lenore:floating-sidebar-presence', handler)
  },
  onDockedSidebarFlyout: (cb: (state: DockedSidebarFlyoutState | null) => void): (() => void) => {
    if (dockedFlyoutKnown) cb(dockedFlyoutCache)
    const handler = (_e: Electron.IpcRendererEvent, state: DockedSidebarFlyoutState | null) =>
      cb(state || null)
    ipcRenderer.on('lenore:docked-sidebar-flyout-state', handler)
    return () => ipcRenderer.removeListener('lenore:docked-sidebar-flyout-state', handler)
  },
  onTabGroupMenuState: (cb: (state: TabGroupMenuState | null) => void): (() => void) => {
    if (tabGroupMenuKnown) cb(tabGroupMenuCache)
    const handler = (_e: Electron.IpcRendererEvent, state: TabGroupMenuState | null) =>
      cb(state && typeof state === 'object' ? state : null)
    ipcRenderer.on('lenore:tab-group-menu-state', handler)
    return () => ipcRenderer.removeListener('lenore:tab-group-menu-state', handler)
  },
  onGlassPreview: (cb: (vars: GlassPreviewVars) => void): (() => void) => {
    if (glassPreviewCache) cb(glassPreviewCache)
    const handler = (_e: Electron.IpcRendererEvent, vars: GlassPreviewVars) => cb(vars)
    ipcRenderer.on('lenore:glass-preview', handler)
    return () => ipcRenderer.removeListener('lenore:glass-preview', handler)
  },
  /**
   * Mean colour of the page behind the floating Frosted / Liquid Glass
   * sidebar, pushed by main while either material is active (null = no sample
   * right now, e.g. home tab or the sidebar is hidden). The overlay derives
   * readable ink from it automatically.
   */
  onSidebarBgSample: (cb: (sample: SidebarBgSample | null) => void): (() => void) => {
    if (sidebarBgKnown) cb(sidebarBgCache)
    const handler = (_e: Electron.IpcRendererEvent, sample: unknown) => cb(cleanSidebarBg(sample))
    ipcRenderer.on('lenore:sidebar-bg-sample', handler)
    return () => ipcRenderer.removeListener('lenore:sidebar-bg-sample', handler)
  },
}
