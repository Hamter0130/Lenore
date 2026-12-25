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
  DownloadsCollection,
  DownloadsDelta,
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
  PrivacyPanelState,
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

// Buffer the latest resolved theme tokens so every view (shell, menus, flyouts,
// popovers, Find bar, Lenore Mini) applies the active accent + surface tokens
// even when main's broadcast lands before the renderer subscribes.
let themeTokensCache: ThemeTokenPayload | null = null
ipcRenderer.on('lenore:theme-tokens', (_e, payload: ThemeTokenPayload) => {
  if (payload && typeof payload === 'object') themeTokensCache = payload
})

/**
 * SEC-01 Phase 2: methods shared by every shell-preload view (shell, overlay,
 * popup). Only snapshot/theme sync, the shell-event relay and the settings
 * entry point live here; role entries override `updateSettings` to scope keys.
 */
export const commonBridge = {
  getSnapshot: (): Promise<AppSnapshot> => ipcRenderer.invoke('lenore:get-snapshot'),
  onSnapshot: (cb: (snapshot: AppSnapshot) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: AppSnapshot) => cb(data)
    ipcRenderer.on('lenore:snapshot', handler)
    return () => ipcRenderer.removeListener('lenore:snapshot', handler)
  },
  // PERF-01 downloads collection: full read for (re)baselining, then bounded
  // deltas from main. Shared by shell, overlay and popup views.
  getDownloads: (): Promise<DownloadsCollection> => ipcRenderer.invoke('lenore:get-downloads'),
  onDownloadsDelta: (cb: (delta: DownloadsDelta) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, delta: DownloadsDelta) => cb(delta)
    ipcRenderer.on('lenore:downloads-delta', handler)
    return () => ipcRenderer.removeListener('lenore:downloads-delta', handler)
  },
  /** Resolved theme tokens (accent + surface vars) for the active Space. */
  getThemeTokens: (): Promise<ThemeTokenPayload> => ipcRenderer.invoke('lenore:get-theme-tokens'),
  onThemeTokens: (cb: (payload: ThemeTokenPayload) => void): (() => void) => {
    if (themeTokensCache) cb(themeTokensCache)
    const handler = (_e: Electron.IpcRendererEvent, payload: ThemeTokenPayload) => {
      if (payload && typeof payload === 'object') cb(payload)
    }
    ipcRenderer.on('lenore:theme-tokens', handler)
    return () => ipcRenderer.removeListener('lenore:theme-tokens', handler)
  },
  onShellEvent: (channel: string, cb: (payload: unknown) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: unknown) => cb(data)
    ipcRenderer.on(channel, handler)
    return () => ipcRenderer.removeListener(channel, handler)
  },
  updateSettings: (patch: Partial<BrowserSettings>): void =>
    ipcRenderer.send('lenore:update-settings', patch),
}
