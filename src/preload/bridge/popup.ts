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
  HomeWallpaper,
  InstalledExtension,
  LenoreMiniState,
  MediaState,
  MediaToolName,
  MediaToolProgress,
  MediaToolsState,
  SidebarBgSample,
  MemorySnapshot,
  PeekState,
  PrivacyPanelState,
  SitePermissionId,
  ShieldSiteRule,
  ShieldsSnapshot,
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

/**
 * SEC-01 Phase 2: popup bridge (Shields, extensions menu, downloads popover,
 * find bar, Lemini and Peek windows). Loaded by popupPreload.ts and also
 * folded into the full shell bridge.
 */
export const popupBridge = {
  clearCompletedDownloads: (): Promise<void> =>
    ipcRenderer.invoke('lenore:downloads-clear-completed'),
  clearMediaStreams: (): Promise<void> => ipcRenderer.invoke('lenore:media-streams-clear'),
  clearShieldSiteData: (tabId?: string | null): Promise<void> =>
    ipcRenderer.invoke('lenore:shields-clear-site-data', tabId || undefined),
  closeDownloadsPopup: (): void => ipcRenderer.send('lenore:close-downloads-popup'),
  closeExtensionsMenu: (): void => ipcRenderer.send('lenore:close-extensions-menu'),
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('lenore:copy-text', text),
  downloadMediaStream: (
    id: string
  ): Promise<{ mode: string; note?: string }> => ipcRenderer.invoke('lenore:media-download', id),
  downloadWithYtDlp: (
    url: string,
    opts?: { titleHint?: string }
  ): Promise<DownloadEntry> => ipcRenderer.invoke('lenore:ytdlp-download', url, opts || {}),
  getExtensionActionInfo: (id: string): Promise<ExtensionActionInfo | null> =>
    ipcRenderer.invoke('lenore:extensions-action-info', id),
  getMediaTools: (refresh?: boolean): Promise<ExternalMediaTools> =>
    ipcRenderer.invoke('lenore:media-tools', Boolean(refresh)),
  // PERF-01: live shield / privacy counters (shell shield chip + Shields popover).
  getShieldsState: (): Promise<ShieldsSnapshot> =>
    ipcRenderer.invoke('lenore:get-shields-state'),
  onShieldsState: (cb: (state: ShieldsSnapshot) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: ShieldsSnapshot) => cb(state)
    ipcRenderer.on('lenore:shields-updated', handler)
    return () => ipcRenderer.removeListener('lenore:shields-updated', handler)
  },
  /** Downloads the latest official build into `<userData>/bin` (install or update). */
  installMediaTool: (tool: MediaToolName): Promise<MediaToolsState> =>
    ipcRenderer.invoke('lenore:media-tool-install', tool),

  // Chrome Web Store extensions
  listExtensions: (): Promise<InstalledExtension[]> =>
    ipcRenderer.invoke('lenore:extensions-list'),

  // Downloads & browsing data
  openDownload: (id: string): Promise<void> => ipcRenderer.invoke('lenore:download-open', id),
  openDownloadsFolder: (): Promise<void> => ipcRenderer.invoke('lenore:downloads-open-folder'),
  openDownloadsSettings: (): Promise<void> =>
    ipcRenderer.invoke('lenore:downloads-open-settings'),
  openExtensionOptions: (id: string): Promise<void> =>
    ipcRenderer.invoke('lenore:extensions-open-options', id),
  openExtensionPopup: (
    id: string,
    anchor?: { x: number; y: number; width: number; height: number },
    opts?: { floating?: boolean }
  ): Promise<ExtensionOpenResult> =>
    ipcRenderer.invoke('lenore:extensions-open-popup', {
      id,
      anchor,
      floating: Boolean(opts?.floating)
    }),
  openExtensionsManager: (): Promise<void> =>
    ipcRenderer.invoke('lenore:extensions-open-manager'),
  openUblockDashboard: (): Promise<void> => ipcRenderer.invoke('lenore:open-ublock-dashboard'),
  pauseDownload: (id: string): Promise<void> => ipcRenderer.invoke('lenore:download-pause', id),
  relaunchApp: (): Promise<void> => ipcRenderer.invoke('lenore:relaunch-app'),
  removeDownload: (id: string): Promise<void> => ipcRenderer.invoke('lenore:download-remove', id),
  resetShieldRule: (tabId?: string | null): Promise<void> =>
    ipcRenderer.invoke('lenore:shields-reset-rule', tabId || undefined),
  resumeDownload: (id: string): Promise<void> => ipcRenderer.invoke('lenore:download-resume', id),
  retryDownload: (id: string): Promise<void> => ipcRenderer.invoke('lenore:download-retry', id),
  downloadInLenoreInstead: (id: string): Promise<void> =>
    ipcRenderer.invoke('lenore:download-in-lenore', id),
  /** Enable/disable an extension from the Extensions popover. */
  setExtensionEnabled: (id: string, enabled: boolean): Promise<InstalledExtension[]> =>
    ipcRenderer.invoke('lenore:extensions-set-enabled', { id, enabled }),
  /** Per-Space pinned extension list (top bar + sidebar shortcuts). */
  setPinnedExtensions: (spaceId: string, ids: string[]): Promise<void> =>
    ipcRenderer.invoke('lenore:extensions-set-pinned', { spaceId, ids }),
  setShieldCompatibilityMode: (tabId: string | null, enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('lenore:shields-compat', { tabId: tabId || undefined, enabled }),
  setShieldRule: (tabId: string | null, patch: Partial<ShieldSiteRule>): Promise<void> =>
    ipcRenderer.invoke('lenore:shields-set-rule', { tabId: tabId || undefined, patch }),
  setSitePermission: (
    tabId: string | null,
    permission: SitePermissionId,
    action: 'allow' | 'block' | 'reset'
  ): Promise<void> =>
    ipcRenderer.invoke('lenore:shields-set-permission', {
      tabId: tabId || undefined,
      permission,
      action
    }),
  showDownloadInFolder: (id: string): Promise<void> =>
    ipcRenderer.invoke('lenore:download-show', id),
  /** Native Pin/Unpin + open/options menu for a pinned icon or popover row. */
  showExtensionContextMenu: (id: string): Promise<void> =>
    ipcRenderer.invoke('lenore:extensions-context-menu', id),
  // Puzzle-piece Extensions popover (anchored overlay view)
  toggleExtensionsMenu: (anchor?: {
    x: number
    y: number
    width: number
    height: number
  }): Promise<void> => ipcRenderer.invoke('lenore:toggle-extensions-menu', anchor),
  updateMediaTool: (tool: MediaToolName): Promise<MediaToolsState> =>
    ipcRenderer.invoke('lenore:media-tool-install', tool),
  closeFindBar: (): void => ipcRenderer.send('lenore:close-find-bar'),

  // Find bar (anchored overlay view above the active page)
  findQuery: (text: string): void => ipcRenderer.send('lenore:find-query', String(text ?? '')),
  findStep: (forward: boolean): void =>
    ipcRenderer.send('lenore:find-step', { forward: Boolean(forward) }),
  getPeekState: (id: string): Promise<PeekState | null> =>
    ipcRenderer.invoke('lenore:get-peek-state', id),
  peekAction: (id: string, action: 'expand' | 'lemini' | 'close'): void =>
    ipcRenderer.send('lenore:peek-action', { id, action }),
  onPeekState: (cb: (state: PeekState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: PeekState) => cb(data)
    ipcRenderer.on('lenore:peek-state', handler)
    return () => ipcRenderer.removeListener('lenore:peek-state', handler)
  },
  getLenoreMiniState: (id: string): Promise<LenoreMiniState | null> =>
    ipcRenderer.invoke('lenore:get-mini-state', id),
  lenoreMiniAction: (
    id: string,
    action: 'back' | 'forward' | 'reload' | 'promote' | 'close',
    url?: string
  ): void => ipcRenderer.send('lenore:mini-action', { id, action, url }),
  setDownloadsPopupSize: (width: number, height: number): void =>
    ipcRenderer.send('lenore:downloads-popup-size', { width, height }),
  setExtensionsMenuSize: (width: number, height: number): void =>
    ipcRenderer.send('lenore:extensions-menu-size', { width, height }),
  setShieldsPopupSize: (width: number, height: number): void =>
    ipcRenderer.send('lenore:shields-popup-size', { width, height }),
  onLenoreMiniState: (cb: (state: LenoreMiniState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: LenoreMiniState) => cb(data)
    ipcRenderer.on('lenore:mini-state', handler)
    return () => ipcRenderer.removeListener('lenore:mini-state', handler)
  },
  /** Live install/update progress for yt-dlp / ffmpeg. */
  onMediaToolProgress: (cb: (progress: MediaToolProgress) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, progress: MediaToolProgress) => cb(progress)
    ipcRenderer.on('lenore:media-tool-progress', handler)
    return () => ipcRenderer.removeListener('lenore:media-tool-progress', handler)
  },
}
