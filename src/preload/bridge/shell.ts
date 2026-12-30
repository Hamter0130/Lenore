import { ipcRenderer, webUtils } from 'electron'
import type {
  AirTrafficRule,
  AppInfo,
  ArcImportResult,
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
import type { UpdateStatus } from '../../shared/updates'
import type {
  BookmarksHtmlImportResult,
  OnboardingBrowserInfo,
  OnboardingFinishPayload,
  OnboardingFinishResult
} from '../../shared/onboarding'
import type { BrowserImportResult, BrowserImportSelection } from '../../shared/browserImport'
import type { VaultAuthMode, VaultOpenAuthResult, VaultStatus } from '../../shared/vaultAuth'
import type {
  VaultChangedEvent,
  VaultCopyField,
  VaultCopyResult,
  VaultCsvApplyResult,
  VaultCsvCancelResult,
  VaultCsvCleanupResult,
  VaultCsvDeleteResult,
  VaultCsvPreviewResult,
  VaultDeleteResult,
  VaultExportResult,
  VaultGenerateInput,
  VaultGenerateResult,
  VaultGetForEditResult,
  VaultListResult,
  VaultLockedEvent,
  VaultNeverSaveResult,
  VaultSaveInput,
  VaultSaveResult,
  VaultShellResult
} from '../../shared/vault'

/**
 * SEC-01 Phase 2: shell-only bridge methods (main browser window). Never
 * loaded by overlay or popup preloads.
 */
export const shellBridge = {
  addBookmark: (input: {
    url: string
    title?: string
    favicon?: string
    spaceId?: string
  }): Promise<Bookmark> => ipcRenderer.invoke('lenore:bookmark-add', input),
  /** Applies a saved wallpaper (file name from the library) as the active one. */
  applySavedWallpaper: (file: string): Promise<HomeWallpaper | null> =>
    ipcRenderer.invoke('lenore:apply-saved-wallpaper', file),
  beginSplitDrag: (): void => ipcRenderer.send('lenore:split-drag-start'),
  captureWebForEasel: (
    easelId: string,
    url: string,
    itemId?: string
  ): Promise<EaselItem | null> =>
    ipcRenderer.invoke('lenore:capture-easel', { easelId, url, itemId }),
  chooseCustomMediaTool: (tool: MediaToolName): Promise<MediaToolsState | null> =>
    ipcRenderer.invoke('lenore:media-tool-choose', tool),
  chooseDownloadDirectory: (): Promise<string | null> =>
    ipcRenderer.invoke('lenore:downloads-choose-dir'),
  clearBrowsingData: (options: {
    history?: boolean
    cookies?: boolean
    cache?: boolean
    downloads?: boolean
    since?: number
  }): Promise<void> => ipcRenderer.invoke('lenore:clear-browsing-data', options),
  clearCustomMediaTool: (tool: MediaToolName): Promise<MediaToolsState> =>
    ipcRenderer.invoke('lenore:media-tool-clear-custom', tool),
  clearDownloads: (): Promise<void> => ipcRenderer.invoke('lenore:downloads-clear'),
  clearHistory: (sinceMs?: number): Promise<void> =>
    ipcRenderer.invoke('lenore:history-clear', sinceMs),
  clearSpaceData: (spaceId?: string): Promise<void> =>
    ipcRenderer.invoke('lenore:privacy-clear-space-data', spaceId),
  closePeek: (): void => ipcRenderer.send('lenore:close-peek'),
  closeShieldsPopup: (): void => ipcRenderer.send('lenore:close-shields-popup'),
  closeSplit: (): void => ipcRenderer.send('lenore:close-split'),
  closeUblockPopup: (): void => ipcRenderer.send('lenore:close-ublock-popup'),
  createSpace: (name: string, emoji: string, themePresetId?: string): Promise<Space> =>
    ipcRenderer.invoke('lenore:create-space', { name, emoji, themePresetId }),
  deleteAirTrafficRule: (ruleId: string): void => ipcRenderer.send('lenore:delete-atc', ruleId),
  deleteBoost: (boostId: string): void => ipcRenderer.send('lenore:delete-boost', boostId),
  deleteEasel: (easelId: string): void => ipcRenderer.send('lenore:delete-easel', easelId),

  // History & Bookmarks
  deleteHistoryEntry: (id: string): Promise<void> =>
    ipcRenderer.invoke('lenore:history-delete', id),
  deleteSavedWallpaper: (file: string): Promise<boolean> =>
    ipcRenderer.invoke('lenore:delete-saved-wallpaper', file),
  deleteSpace: (spaceId: string): void => ipcRenderer.send('lenore:delete-space', spaceId),
  expandPeek: (): Promise<void> => ipcRenderer.invoke('lenore:expand-peek'),
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke('lenore:app-info'),
  /** In-app auto-update status / check / download / install (shell only). */
  getUpdateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke('lenore:update-status'),
  checkForUpdates: (): Promise<UpdateStatus> =>
    ipcRenderer.invoke('lenore:update-check', { manual: true }),
  downloadUpdate: (): Promise<UpdateStatus> => ipcRenderer.invoke('lenore:update-download'),
  installUpdate: (): Promise<UpdateStatus> => ipcRenderer.invoke('lenore:update-install'),
  openUpdateRelease: (url: string): Promise<boolean> =>
    ipcRenderer.invoke('lenore:update-open-release', { url }),
  onUpdateStatus: (cb: (status: UpdateStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: UpdateStatus) => {
      if (payload && typeof payload === 'object' && typeof payload.state === 'string') cb(payload)
    }
    ipcRenderer.on('lenore:update-status-changed', handler)
    return () => ipcRenderer.removeListener('lenore:update-status-changed', handler)
  },
  /** First-run onboarding: install detection plus read-only profile summaries. */
  detectOnboardingBrowsers: (): Promise<OnboardingBrowserInfo[]> =>
    ipcRenderer.invoke('lenore:onboarding-detect-browsers'),
  /**
   * Import selected bookmarks/settings/extensions (and Arc Spaces) from one
   * discovered browser profile. Uses the existing onboarding channel; the
   * payload is validated against a fresh discovery pass in main.
   */
  importFromBrowserProfile: (selection: BrowserImportSelection): Promise<BrowserImportResult> =>
    ipcRenderer.invoke('lenore:onboarding-import-bookmarks', selection),
  /** Pick a bookmarks HTML export the user chooses and import its http(s) links. */
  importBookmarksHtmlFromFile: (): Promise<BookmarksHtmlImportResult> =>
    ipcRenderer.invoke('lenore:onboarding-import-bookmarks'),
  /** Validate and persist the wizard choices (or safe defaults when skipped). */
  completeOnboarding: (payload: OnboardingFinishPayload): Promise<OnboardingFinishResult> =>
    ipcRenderer.invoke('lenore:onboarding-complete', payload),
  /** Pick an Arc StorableSidebar.json and import its Spaces, folders and tabs. */
  importArcFromFile: (): Promise<ArcImportResult> =>
    // Carried on the shell-only create-space invoke: the IPC role allowlist is
    // frozen, so Arc import (which creates Spaces) shares that channel rather
    // than adding a new one.
    ipcRenderer.invoke('lenore:create-space', { importArc: true }),
  getMediaStreams: (): Promise<DetectedStream[]> => ipcRenderer.invoke('lenore:media-streams'),
  /** Managed yt-dlp / ffmpeg status (managed copy, custom override, PATH). */
  getMediaToolsState: (refresh?: boolean): Promise<MediaToolsState> =>
    ipcRenderer.invoke('lenore:media-tools-state', Boolean(refresh)),

  // Privacy Transparency panel
  getPrivacyState: (): Promise<PrivacyPanelState> =>
    ipcRenderer.invoke('lenore:get-privacy-state'),
  // getProcessStats lives in overlay.ts now (PERF-01): the shell bridge folds
  // that module in, and the floating sidebar subscribes to stats too.
  hibernateInactiveTabs: (): Promise<number> => ipcRenderer.invoke('lenore:hibernate-inactive'),
  hibernateTab: (tabId: string): void => ipcRenderer.send('lenore:hibernate-tab', tabId),
  installExtension: (
    input: string
  ): Promise<{ extension: InstalledExtension; extensions: InstalledExtension[] }> =>
    ipcRenderer.invoke('lenore:extensions-install', input),
  loadUnpackedExtension: (dir?: string): Promise<InstalledExtension | null> =>
    ipcRenderer.invoke('lenore:extensions-load-unpacked', dir),
  navigateTab: (tabId: string, url: string): void =>
    ipcRenderer.send('lenore:navigate-tab', { tabId, url }),
  openChromeWebStore: (query?: string): Promise<void> =>
    ipcRenderer.invoke('lenore:extensions-open-store', query),
  openLenoreMini: (url?: string, spaceId?: string): Promise<string> =>
    ipcRenderer.invoke('lenore:open-mini', { url, spaceId }),

  /**
   * Case Files cross-window copy: main validates the card and stores it in its
   * in-memory card buffer (rejected payloads leave the buffer unchanged).
   */
  writeCaseCardBuffer: (raw: string): Promise<boolean> =>
    ipcRenderer.invoke('lenore:write-case-card', raw),
  /**
   * Case Files cross-window paste: returns only main's buffered, validated
   * Case Card payload, or null when the buffer is empty.
   */
  readCaseCardBuffer: (): Promise<string | null> =>
    ipcRenderer.invoke('lenore:read-case-card'),

  // Peek & Lemini
  openPeek: (url: string, sourceTabId?: string | null): Promise<void> =>
    ipcRenderer.invoke('lenore:open-peek', { url, sourceTabId }),

  // uBlock & Settings
  openUblockPopup: (anchor?: {
    x: number
    y: number
    width: number
    height: number
  }): Promise<void> => ipcRenderer.invoke('lenore:open-ublock-popup', anchor),
  // Homepage wallpaper
  pickHomeWallpaper: (): Promise<HomeWallpaper | null> =>
    ipcRenderer.invoke('lenore:pick-home-wallpaper'),
  /**
   * Live glass preview: main relays these tokens to the shell and the floating
   * sidebar overlay so `--glass-blur` / `--glass-alpha` / `--glass-saturate`
   * update on every slider input event (no debounce, no reopen needed).
   */
  previewGlass: (vars: GlassPreviewVars): void =>
    ipcRenderer.send('lenore:glass-preview', {
      '--glass-blur': String(vars['--glass-blur'] ?? ''),
      '--glass-alpha': String(vars['--glass-alpha'] ?? ''),
      '--glass-saturate': String(vars['--glass-saturate'] ?? ''),
      '--fp-glass-tint': vars['--fp-glass-tint'] !== undefined ? String(vars['--fp-glass-tint']) : undefined,
      '--fp-glass-blur': vars['--fp-glass-blur'] !== undefined ? String(vars['--fp-glass-blur']) : undefined,
      '--fp-glass-darken': vars['--fp-glass-darken'] !== undefined ? String(vars['--fp-glass-darken']) : undefined
    }),
  /** Re-runs palette extraction on the active wallpaper. */
  reextractWallpaperColors: (): Promise<HomeWallpaper | null> =>
    ipcRenderer.invoke('lenore:reextract-home-wallpaper'),
  removeBookmark: (id: string): Promise<void> =>
    ipcRenderer.invoke('lenore:bookmark-remove', id),
  removeHomeWallpaper: (): Promise<void> => ipcRenderer.invoke('lenore:remove-home-wallpaper'),
  /** Deletes Lenore's managed copy (custom override / PATH are untouched). */
  removeMediaTool: (tool: MediaToolName): Promise<MediaToolsState> =>
    ipcRenderer.invoke('lenore:media-tool-remove', tool),
  resetSitePermissions: (tabId?: string | null): Promise<void> =>
    ipcRenderer.invoke('lenore:shields-reset-permissions', tabId || undefined),
  restoreArchivedTab: (archivedId: string): Promise<void> =>
    ipcRenderer.invoke('lenore:restore-archived', archivedId),
  deleteArchivedTab: (archivedId: string): Promise<void> =>
    ipcRenderer.invoke('lenore:delete-archived', archivedId),
  clearArchivedTabs: (): Promise<void> => ipcRenderer.invoke('lenore:clear-archived'),

  // Air Traffic Control
  routeIncomingUrl: (
    url: string,
    sourceApp?: string
  ): Promise<{ spaceId: string; lenoreMini: boolean; ruleName?: string }> =>
    ipcRenderer.invoke('lenore:route-incoming', { url, sourceApp }),
  /** Saves the active wallpaper into the persistent Saved Wallpapers library. */
  saveHomeWallpaper: (): Promise<HomeWallpaper | null> =>
    ipcRenderer.invoke('lenore:save-home-wallpaper'),
  setContentBounds: (bounds: { x: number; y: number; width: number; height: number }): void =>
    ipcRenderer.send('lenore:set-content-bounds', bounds),
  setDnsSettings: (patch: {
    dnsMode?: 'system' | 'secure'
    dnsProvider?: 'cloudflare' | 'quad9' | 'adguard' | 'custom'
    dnsCustomServer?: string
  }): Promise<PrivacyPanelState> => ipcRenderer.invoke('lenore:privacy-set-dns', patch),
  setExtensionEnabled: (id: string, enabled: boolean): Promise<InstalledExtension[]> =>
    ipcRenderer.invoke('lenore:extensions-set-enabled', { id, enabled }),
  /** Keeps the floating sidebar overlay on screen while the Theme Studio is open. */
  setFloatingSidebarPreview: (open: boolean): void =>
    ipcRenderer.send('lenore:floating-sidebar-preview', Boolean(open)),
  setHomeWallpaper: (filePath: string): Promise<HomeWallpaper | null> =>
    ipcRenderer.invoke('lenore:set-home-wallpaper', filePath),
  setOverlayOpen: (open: boolean): void => ipcRenderer.send('lenore:set-overlay-open', open),
  /** A shell menu covers the page area: let the page view yield while open. */
  setShellPopupOpen: (open: boolean): void =>
    ipcRenderer.send('lenore:set-shell-popup-open', open === true),
  setSpaceIsolation: (spaceId: string, isolation: SpaceIsolation): Promise<void> =>
    ipcRenderer.invoke('lenore:privacy-set-space-isolation', { spaceId, isolation }),
  /** Forces Light / Dark for websites in the active Space ('auto' follows the system). */
  setWebsiteTheme: (mode: WebsiteTheme): void =>
    ipcRenderer.send('lenore:set-website-theme', mode),
  testAirTrafficRoute: (
    url: string,
    sourceApp?: string
  ): Promise<{ spaceId: string; lenoreMini: boolean; ruleName?: string }> =>
    ipcRenderer.invoke('lenore:test-air-traffic', { url, sourceApp }),
  // Chrome-style Downloads popover (anchored overlay view)
  toggleDownloadsPopup: (anchor?: {
    x: number
    y: number
    width: number
    height: number
  }): Promise<void> => ipcRenderer.invoke('lenore:toggle-downloads-popup', anchor),

  // Lenore Shields (Brave-style privacy / security controls)
  toggleShieldsPopup: (anchor?: {
    x: number
    y: number
    width: number
    height: number
  }): Promise<void> => ipcRenderer.invoke('lenore:toggle-shields-popup', anchor),
  /** Split view: swap the left and right panes (focus follows the tab). */
  swapSplit: (): void =>
    // Split-view channels are frozen in the IPC allowlist; 'swap' rides the
    // existing shell-only toggle-split channel (no argument = toggle).
    ipcRenderer.send('lenore:toggle-split', 'swap'),
  /** Split view: toggle with the last-used tab, add a tab beside the focused one, or close. */
  toggleSplit: (): void => ipcRenderer.send('lenore:toggle-split'),
  toggleZapMode: (): Promise<boolean> => ipcRenderer.invoke('lenore:toggle-zap'),
  uninstallExtension: (id: string): Promise<InstalledExtension[]> =>
    ipcRenderer.invoke('lenore:extensions-uninstall', id),
  updateBookmark: (id: string, patch: { title?: string; url?: string }): Promise<void> =>
    ipcRenderer.invoke('lenore:bookmark-update', { id, patch }),
  updateEasel: (easel: Easel): void => ipcRenderer.send('lenore:update-easel', easel),
  updateFilterListsNow: (): Promise<UblockUpdateResult> =>
    ipcRenderer.invoke('lenore:privacy-update-ublock'),
  upsertAirTrafficRule: (rule: AirTrafficRule): void =>
    ipcRenderer.send('lenore:upsert-atc', rule),

  // Boosts & Zap
  upsertBoost: (boost: BoostRule): void => ipcRenderer.send('lenore:upsert-boost', boost),

  // Window & Layout
  windowAction: (action: 'minimize' | 'maximize' | 'close'): void =>
    ipcRenderer.send('lenore:window-action', action),
  endSplitDrag: (): void => ipcRenderer.send('lenore:split-drag-end'),
  /** Success notices for managed tool installs/updates (shown as the shell toast). */
  onMediaToolNotice: (cb: (text: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: { text?: unknown } | null) => {
      const text = payload?.text
      if (typeof text === 'string' && text.trim()) cb(text)
    }
    ipcRenderer.on('lenore:media-tool-notice', handler)
    return () => ipcRenderer.removeListener('lenore:media-tool-notice', handler)
  },
  // Password manager: shell-only, write-only vault surface. The shell never
  // receives the master password, any auth-window IPC channel, stored
  // passwords or a reveal channel; `vaultCopy` returns only the clear
  // timeout and exclusion status.
  openVaultAuth: (mode: VaultAuthMode): Promise<VaultOpenAuthResult> =>
    ipcRenderer.invoke('vault:open-auth', { mode }),
  vaultStatus: (): Promise<VaultStatus> => ipcRenderer.invoke('vault:status'),
  vaultList: (query?: string): Promise<VaultListResult> =>
    ipcRenderer.invoke('vault:list', { query }),
  vaultGetForEdit: (id: string): Promise<VaultGetForEditResult> =>
    ipcRenderer.invoke('vault:get-for-edit', { id }),
  vaultSave: (input: VaultSaveInput): Promise<VaultSaveResult> =>
    ipcRenderer.invoke('vault:save', input),
  vaultDelete: (id: string): Promise<VaultDeleteResult> =>
    ipcRenderer.invoke('vault:delete', { id }),
  vaultGenerate: (input: VaultGenerateInput): Promise<VaultGenerateResult> =>
    ipcRenderer.invoke('vault:generate', input),
  vaultCopy: (id: string, field: VaultCopyField): Promise<VaultCopyResult> =>
    ipcRenderer.invoke('vault:copy', { id, field }),
  /** Encrypted export (phase 5): main asks for a save path and writes ciphertext only. */
  vaultExport: (): Promise<VaultExportResult> => ipcRenderer.invoke('vault:export'),
  /** CSV import: main picks/parses the file; the shell gets counts only, never rows or passwords. */
  vaultCsvPreview: (): Promise<VaultCsvPreviewResult> => ipcRenderer.invoke('vault:csv-preview'),
  vaultCsvImport: (
    importId: string,
    options?: { overwriteConflicts?: boolean }
  ): Promise<VaultCsvApplyResult> =>
    ipcRenderer.invoke('vault:csv-import', {
      importId,
      overwriteConflicts: options?.overwriteConflicts === true
    }),
  vaultCsvCancel: (importId?: string): Promise<VaultCsvCancelResult> =>
    ipcRenderer.invoke('vault:csv-cancel', importId ? { importId } : {}),
  /** Last imported CSV still awaiting cleanup (opaque token + file name only). */
  vaultCsvCleanup: (): Promise<VaultCsvCleanupResult> =>
    ipcRenderer.invoke('vault:csv-cleanup'),
  vaultCsvDelete: (importId: string, confirm: boolean): Promise<VaultCsvDeleteResult> =>
    ipcRenderer.invoke('vault:csv-delete', { importId, confirm: confirm === true }),
  /** Remove one origin from the never-save list (plaintext metadata, phase 6). */
  vaultRemoveNeverOrigin: (origin: string): Promise<VaultNeverSaveResult> =>
    ipcRenderer.invoke('vault:remove-never-origin', { origin }),
  vaultLock: (): Promise<VaultShellResult> => ipcRenderer.invoke('vault:lock'),
  onVaultLocked: (cb: (event: VaultLockedEvent) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: VaultLockedEvent) => {
      if (payload && typeof payload === 'object') cb(payload)
    }
    ipcRenderer.on('vault:locked', handler)
    return () => ipcRenderer.removeListener('vault:locked', handler)
  },
  onVaultChanged: (cb: (event: VaultChangedEvent) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: VaultChangedEvent) => {
      if (payload && typeof payload === 'object') cb(payload)
    }
    ipcRenderer.on('vault:changed', handler)
    return () => ipcRenderer.removeListener('vault:changed', handler)
  },
  /** Absolute path of a dropped File (for drag-and-drop wallpaper upload). */
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  }
}
