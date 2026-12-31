import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeTheme,
  screen,
  session,
  shell,
  webContents,
  WebContentsView,
  type BrowserWindowConstructorOptions,
  type Extension,
  type MessageBoxOptions,
  type Rectangle,
  type Session,
  type WebContents,
  type ServiceWorkerMain
} from 'electron'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync
} from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { getAppIcon } from './appIcon'
import type {
  AirTrafficRule,
  AppInfo,
  AppSnapshot,
  ArcImportResult,
  Bookmark,
  BoostRule,
  BrowserSettings,
  BrowserTab,
  DetectedStream,
  DockedSidebarFlyoutState,
  DownloadEntry,
  DownloadsCollection,
  DownloadsDelta,
  DownloadsPopupState,
  CaseCard,
  Easel,
  EaselItem,
  ExtensionActionInfo,
  ExtensionOpenResult,
  ExtensionPopupState,
  ExtensionsMenuState,
  ExternalMediaTools,
  GlassPreviewVars,
  HistoryCollection,
  HistoryDelta,
  HistoryEntry,
  HomeWallpaper,
  InstalledExtension,
  LenoreMiniState,
  MediaState,
  MediaToolName,
  MediaToolProgress,
  MediaToolsState,
  MemorySnapshot,
  PeekState,
  PrivacyPanelState,
  ProcessStats,
  ShieldSiteRule,
  ShieldsPopupState,
  ShieldsSnapshot,
  ShieldTabState,
  SidebarBgSample,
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
} from '../shared/types'
import {
  THEME_PRESETS,
  contrastForUiMode,
  normalizeGlassStyle,
  resolveUiMode,
  themeWithWallpaper,
  wallpaperPaletteFor
} from '../shared/themes'
import { THEME_TOKEN_CHANNEL, buildThemeTokens, paletteFromTheme } from '../shared/themeTokens'
import { stripTrackingParams } from '../shared/privacy'
import {
  PEEK_HEADER_HEIGHT,
  PEEK_MIN_HEIGHT,
  PEEK_MIN_WIDTH,
  computePeekWindowBounds
} from '../shared/peekLayout'
import { diffCollection } from '../shared/collectionDelta'
import {
  canSleepTab,
  isSleepProtected,
  normalizeMaxAwakeTabs,
  normalizeTabSleepSeconds,
  type TabSleepGuard
} from '../shared/tabSleep'
import {
  DEFAULT_TAB_GROUP_EMOJI,
  DEFAULT_TAB_GROUP_NAME,
  folderSubtreeIds,
  nextTabGroupColor,
  normalizeTabGroupColor
} from '../shared/tabGroups'
import {
  parseArcSidebar,
  type ArcImportItem,
  type ArcImportPlan
} from '../shared/arcImport'
import {
  MAX_BOOKMARKS_HTML_BYTES,
  ONBOARDING_BROWSERS,
  detectBrowsers,
  formatBookmarksImportMessage,
  parseBookmarksHtml,
  resolveOnboardingPlan,
  type BookmarksHtmlImportResult,
  type OnboardingBrowserId,
  type OnboardingBrowserInfo,
  type OnboardingFinishResult
} from '../shared/onboarding'
import {
  countImportedSettings,
  type BrowserImportResult,
  type BrowserImportSelection
} from '../shared/browserImport'
import {
  bookmarksFromProfile,
  discoverBrowserProfiles,
  publicBrowserProfiles,
  settingsFromProfile,
  type DiscoveredBrowserProfile
} from './browserProfiles'
import {
  addCaseCard,
  createCaseId,
  createDefaultFolder,
  ensureCaseFilesHub,
  normalizeCaseTitle,
  normalizeCaseUrl,
  pinUrlToEaselHub,
  seedNextCardPosition,
  updateCaseCard
} from '../shared/caseFiles'
import { buildAssetUrl, unwrapAssetUrl } from './assets'
import { FAVICON_FALLBACK_PARTITION, isFaviconProviderUrl } from '../shared/favicon'
import { buildPrivacyServices } from './privacy'
import { configureDrm, getDrmStatus } from './drm'
import { drmPromptForUrl, hostnameOfUrl, normalizeDismissedHosts } from './drmOptIn'
import { permissionManager, type SitePermissionAction, type SitePermissionId } from './permissions'
import { attachPageContextMenu } from './contextMenu'
import { applyDnsSettings, flushDnsAfterChange, getAppliedDns } from './dns'
import { normalizeDnsMode, normalizeDnsProvider, normalizeDohServer } from '../shared/dns'
import { normalizeFingerprintMode } from '../shared/fingerprintMode'
import {
  normalizeWebsiteTheme,
  prepaintWebsiteViewBackground,
  websiteThemeCss,
  websiteThemeToSource,
  websiteViewBackground
} from './websiteTheme'
import { HOME_URL, isHomeUrl } from '../shared/internalPages'
import {
  DEFAULT_LINK_MODIFIERS,
  getEffectiveCombos,
  legacyRelayActionAllowed,
  legacyRelayToActionId,
  linkModifierFromMouseEvent,
  normalizeCombo,
  normalizeLinkModifier,
  normalizeShortcutOverrides,
  normalizeShortcutPreset,
  resolveLinkModifierAction,
  resolveShortcutAction,
  type LinkClickModifier
} from '../shared/shortcutRegistry'
import { TAB_SPLIT_DWELL_MS, tabSplitDropZone } from '../shared/tabDragSplit'
import {
  FULLSCREEN_EXIT_POLL_MS,
  fullscreenExitButtonRect,
  nextFullscreenExitVisible
} from '../shared/fullscreenExitOverlay'
import { buildCertInterstitialDataUrl } from './certInterstitial'
import { buildLoadErrorDataUrl } from './loadErrorPage'
import { isExternalHttpUrl } from '../shared/ublockGate'
import { normalizeUrlInput } from '../shared/urlInput'
import {
  MEDIA_EMPTY_GRACE_MS,
  buildFallbackMediaState,
  normalizeMediaReport
} from '../shared/mediaState'
import { normalizeMemoryBadgeThreshold } from '../shared/memoryFormat'
import {
  normalizeGrainIntensity,
  normalizeTransparency,
  pickerAppearanceFromSettings
} from '../shared/appearance'
import {
  EDGE_KEEP_OPEN_SLACK_PX as EDGE_TOOLBAR_KEEP_OPEN_SLACK_PX,
  EDGE_REVEAL_PX as EDGE_TOOLBAR_REVEAL_PX,
  edgeHidesToolbar,
  edgeNeedsReactiveShell,
  edgeSidebarAutoHide,
  edgeSidebarFloating,
  edgeToolbarChromeHeight,
  normalizeEdgeToEdge
} from '../shared/edgeToEdge'
import {
  legacyWorkspacePartitions,
  workspaceSessionPartition
} from '../shared/workspaceSession'
import { debugLog, downloadDebugLog } from '../shared/debug'
import { capDownloadsKeepingHandedOff } from '../shared/downloads'
import {
  authorizeExtensionOp,
  authorizeNavigationUrl,
  canReadTabDetails,
  extractExtensionIdFromScope,
  permissionPolicyFromManifest,
  sanitizeDownloadFilename,
  validateDownloadUrl,
  validateEraseQuery,
  type ExtensionPermissionPolicy
} from '../shared/extensionBridgePolicy'
import {
  DownloadHandoff,
  isHandoffEligibleUrl,
  shouldOfferDownloadHandoff,
  type PendingDownloadClaim
} from './downloadHandoff'
import { DownloadSpeedMeter } from './downloadSpeed'
import { registerSenderRole } from './senderGuard'
import {
  planPageWindowOpen,
  type PopupWindowBounds
} from './windowOpenPolicy'
import {
  createExtensionPopupUrlGuard,
  createRendererUrlGuard,
  hardenPrivilegedWebContents,
  resolveDevRendererUrl
} from './navigationGuard'
import { drmExtraSiteHosts, isTestCertificateTrusted } from '@lenore/test-support'
import {
  FUTURISTIC_FLYOUT_SLACK,
  SIDEBAR_COLLAPSED_WIDTH,
  getSidebarPanelWidth,
  normalizeCornerRadius,
  normalizeLiquidGlassTuning,
  normalizeSidebarStyle
} from '../shared/sidebarStyle'
import {
  MEMORY_SAMPLE_INTERVAL_MS,
  buildMemorySnapshot,
  type AwakeTabProcess
} from './memorySampler'
import { adblockManager } from './adblocker'
import { applySessionUserAgent, buildChromeUserAgent } from './userAgent'
import {
  buildHomeWallpaper,
  buildSavedWallpaper,
  deleteSavedWallpaperFile,
  deleteWallpaperFile,
  deriveWallpaperTheme,
  resolveWallpaperPath,
  wallpaperFileHash
} from './wallpaper'
import { extensionManager } from './extensions'
import {
  filenameFromUrl,
  probeDownload,
  removePartFolder,
  SegmentedDownloadTask,
  type DownloadProbe
} from './downloader'
import {
  detectExternalTools,
  getMediaToolsState,
  getMediaToolsStateSync,
  invalidateExternalToolsCache,
  managedBinDir,
  probeToolVersion,
  refreshMediaToolsVersions,
  rememberToolVersion,
  startFfmpeg,
  startYtDlp,
  validCustomToolPath,
  type ExternalHandle
} from './ytdlp'
import {
  installMediaToolBinary,
  isMediaToolJobRunning,
  removeManagedToolBinary
} from './mediaToolInstaller'
import { classifyMediaResponse } from './mediaSniffer'
import {
  applyWebRtcPolicy,
  areThirdPartyCookiesBlocked,
  isWebRtcLeakProtectionOn,
  shieldManager,
  siteDomainFromUrl,
  type ShieldFrameConfig
} from './shields'
import { resolveAirTrafficRoute } from './airTraffic'
import {
  VAULT_PAGE_FILL_CHANNEL,
  VAULT_PAGE_SUGGEST_STATE_CHANNEL,
  pathAndQueryOf,
  type VaultPageFillMessage,
  type VaultPageSuggestState
} from '../shared/vaultAutofill'
import { applyBoostsToWebContents, ZAP_MODE_SCRIPT } from './boostEngine'
import { getDataDir, storeManager, withWallpaperPalette } from './store'

interface LiveViewEntry {
  tabId: string
  partition: string
  view: WebContentsView
}

/** Plain-data view of a tab used by the password-manager autofill controller. */
export interface AutofillTabState {
  tabId: string
  webContentsId: number
  isActive: boolean
  /** Current main-frame URL from the WebContents (empty for sleeping tabs). */
  topUrl: string
  hasInterstitial: boolean
  windowFocused: boolean
  windowMinimized: boolean
  windowVisible: boolean
  /** True when the tab's page pane is actually on screen in the main window layout. */
  visible: boolean
  /** Page content rect in screen DIP coordinates (zero-sized when not visible). */
  contentRect: { x: number; y: number; width: number; height: number }
  zoomFactor: number
}

export interface AutofillEngineObserver {
  onActiveTabChanged?(tabId: string | null): void
  onTabClosed?(tabId: string): void
  onNavigationStart?(tabId: string, webContentsId: number, url: string): void
  onNavigationCommit?(
    tabId: string,
    webContentsId: number,
    url: string,
    isInPage: boolean,
    pathOrQueryChanged: boolean
  ): void
  onLayoutChanged?(): void
}

interface LenoreMiniEntry {
  win: BrowserWindow
  view: WebContentsView
  state: LenoreMiniState
  htmlFullscreen: boolean
  /** Live session partition the mini window's page view runs in. */
  partition: string
}

/** Storage buckets wiped by "Clear browsing data", "Clear this Space's data" and ephemeral Spaces. */
const CLEAR_STORAGE_TYPES = [
  'cookies',
  'filesystem',
  'indexdb',
  'localstorage',
  'shadercache',
  'serviceworkers',
  'cachestorage'
] as const

const DEFAULT_CONTENT_BOUNDS: Rectangle = { x: 268, y: 54, width: 1000, height: 700 }
/** PERF-01: collection sizes published to views (newest first). */
const SNAPSHOT_HISTORY_LIMIT = 400
const SNAPSHOT_DOWNLOADS_LIMIT = 100
/** Width of the hot edge along the window's left side that reveals an auto-hidden sidebar. */
const EDGE_REVEAL_PX = 12
/** Keep-open slack to the right of the sidebar before it auto-hides again. */
const EDGE_KEEP_OPEN_SLACK_PX = 48
/** Time (ms) the floating panel's exit animation takes before its view is hidden (matches --spring-close-duration). */
const FLOATING_SIDEBAR_HIDE_MS = 280
/** Duration (ms) of the floating panel's width spring (matches `.floating-sidebar-panel`). */
const FLOATING_SIDEBAR_WIDTH_MS = 520
/**
 * Transparent inset (px) on every side of the floating glass card inside its
 * overlay view: the view is the panel plus 2 × inset so the card floats with an
 * even gap at all four corners. Must match OVERLAY_INSET in FloatingSidebarView.
 */
const FLOATING_SIDEBAR_INSET = 8
/** Sidebar background sampler (floating Frosted + Liquid Glass): interpolation tick (ms) and samples per tick window. */
const SIDEBAR_BG_TICK_MS = 120
const SIDEBAR_BG_SAMPLE_EVERY = 5
/**
 * Frosted-only sampling cadence (120ms x 13 = ~1.56s): the Frosted overlay
 * samples the page only to pick its automatic ink, so Liquid Glass keeps its
 * 600ms cadence while Frosted cuts capturePage() work by ~60%. Frosted also
 * skips sampling while the window is unfocused (see tickSidebarBg).
 */
const SIDEBAR_BG_FROSTED_SAMPLE_EVERY = 13
/** How long a ProcessStats reading (app.getAppMetrics walk) is reused. */
const PROCESS_STATS_TTL_MS = 1000
/**
 * Upper bound for one page capture. A hidden or occluded page view can leave
 * capturePage() pending indefinitely; the capture is abandoned after this so
 * the sampler never stalls on a stuck capture.
 */
const SIDEBAR_BG_CAPTURE_TIMEOUT_MS = 1500

/**
 * Evaluates a CSS cubic-bezier(x1, y1, x2, y2) easing curve at progress t
 * (0..1) by bisecting the curve parameter, so JS-driven view bounds can follow
 * a CSS width transition frame for frame.
 */
function cubicBezierEase(x1: number, y1: number, x2: number, y2: number, t: number): number {
  if (t <= 0) return 0
  if (t >= 1) return 1
  const curve = (a: number, b: number, u: number): number =>
    3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u
  let lo = 0
  let hi = 1
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (curve(x1, x2, mid) < t) lo = mid
    else hi = mid
  }
  return curve(y1, y2, (lo + hi) / 2)
}

/**
 * Picks a non-colliding path inside dir for a download filename. `taken` lets
 * the caller reserve paths for downloads that are still in flight: Chromium
 * only creates the file when data arrives, so two simultaneous downloads with
 * the same name would otherwise pick the same target.
 */
function uniqueDownloadPath(
  dir: string,
  filename: string,
  taken?: (candidate: string) => boolean
): string {
  const safe = (filename || 'download').replace(/[\\/:*?"<>|]/g, '_').trim() || 'download'
  const isFree = (candidate: string): boolean =>
    !existsSync(candidate) && !(taken ? taken(candidate) : false)
  let candidate = join(dir, safe)
  if (isFree(candidate)) return candidate
  const ext = extname(safe)
  const base = safe.slice(0, safe.length - ext.length)
  for (let i = 1; i < 1000; i++) {
    candidate = join(dir, `${base} (${i})${ext}`)
    if (isFree(candidate)) return candidate
  }
  return join(dir, `${base} (${Date.now()})${ext}`)
}

/** Normalises a save path for case-insensitive reservation checks on Windows. */
function downloadPathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

function downloadDiagHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return '(invalid-url)'
  }
}

/**
 * One-line accelerator decision diagnostic for LENORE_DEBUG_DOWNLOADS=1.
 * Logs hosts (never full URLs or cookies), probe status, Accept-Ranges header
 * and the exact accept/skip reason.
 */
function logAcceleratorDiagnostic(
  action: 'accepted' | 'skipped',
  context: string,
  reason: string,
  requestedUrl: string,
  probe: DownloadProbe | null,
  extraFields: string[] = [],
  finalUrlOverride?: string
): void {
  const finalHost = downloadDiagHost(finalUrlOverride || probe?.finalUrl || requestedUrl)
  const parts = [
    `[DownloadDiag] accelerator ${action}`,
    `context=${context}`,
    `reason=${reason}`,
    `host=${finalHost}`,
    `requestedHost=${downloadDiagHost(requestedUrl)}`,
    `status=${probe ? probe.status : 'n/a'}`,
    `206=${probe ? (probe.status === 206 ? 'yes' : 'no') : 'n/a'}`,
    `acceptRanges=${probe ? probe.acceptRangesHeader ?? '(none)' : 'n/a'}`
  ]
  if (extraFields.length > 0) parts.push(...extraFields)
  downloadDebugLog(parts.join(' '))
}

/**
 * Chromium's DownloadItem writes to a private scratch folder (one per item)
 * instead of the user's final path. Cancelling a DownloadItem makes Chromium
 * delete its target file asynchronously; if the segmented accelerator assembled
 * a file at that same path, that clean-up would wipe the finished download.
 * Keeping the two paths apart also means the accelerator's final file is only
 * ever created by its own atomic rename.
 */
function createDownloadStagingDir(): string | null {
  try {
    const dir = join(app.getPath('temp'), 'lenore-download-staging', randomUUID())
    mkdirSync(dir, { recursive: true })
    return dir
  } catch (err) {
    console.warn('[Downloads] Could not create a scratch folder for the browser download:', err)
    return null
  }
}

/** Best-effort removal of a scratch folder (Chromium may still hold the file briefly). */
function removeStagingDir(dir: string | null | undefined): void {
  if (!dir) return
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 })
  } catch {
    // Left for a later scheduled attempt or the OS temp clean-up.
  }
}

/** Moves a finished browser download from its scratch file to the user's chosen path. */
function moveDownloadIntoPlace(from: string, to: string): void {
  if (downloadPathKey(from) === downloadPathKey(to)) return
  try {
    renameSync(from, to)
    return
  } catch (renameErr) {
    // Different volume (or a transient lock): fall back to copy + remove.
    try {
      copyFileSync(from, to)
    } catch {
      throw renameErr
    }
    try {
      unlinkSync(from)
    } catch {
      // The scratch copy goes away with its staging folder.
    }
  }
}

/** Converts a CSS rgb()/rgba()/hex color into a value Electron accepts for setBackgroundColor. */
function cssColorToHex(color: string): string | null {
  const trimmed = color.trim()
  if (trimmed.startsWith('#')) return trimmed
  const match = trimmed.match(
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/
  )
  if (!match) return null
  const channel = (value: string): string =>
    Math.max(0, Math.min(255, Math.round(Number(value)))).toString(16).padStart(2, '0')
  const rgb = `${channel(match[1])}${channel(match[2])}${channel(match[3])}`
  if (match[4] === undefined) return `#${rgb}`
  let alpha = match[4].endsWith('%') ? Number(match[4].slice(0, -1)) / 100 : Number(match[4])
  if (!Number.isFinite(alpha)) alpha = 1
  alpha = Math.max(0, Math.min(1, alpha))
  if (alpha >= 1) return `#${rgb}`
  const alphaHex = Math.round(alpha * 255).toString(16).padStart(2, '0')
  return `#${alphaHex}${rgb}`
}

/**
 * Tab favicons accepted from the shell (page-favicon-updated pushes and the
 * renderer's fallback resolution): remote http(s) URLs or inline image data
 * URLs. Stored values are always raw (never lenore-asset://) and capped so a
 * bad payload cannot bloat the saved store.
 */
function sanitizeTabFavicon(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 512 * 1024) return undefined
  const remote = unwrapAssetUrl(trimmed)
  if (!remote) return undefined
  if (/^https?:\/\//i.test(remote)) {
    try {
      const parsed = new URL(remote)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return remote
    } catch {
      return undefined
    }
  }
  if (/^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i.test(remote)) return remote
  return undefined
}

/**
 * Window after a programmatic split layout change during which focus events on
 * the non-active pane view are treated as a side effect of attaching/relaying
 * out the native views (Windows focuses a freshly attached view, sometimes a
 * beat later) instead of the user clicking into that pane.
 */
const SPLIT_FOCUS_GUARD_MS = 650

export class BrowserEngine {
  private mainWin: BrowserWindow | null = null
  private views = new Map<string, LiveViewEntry>()
  /** In-flight beforeunload checks for closeTab, one per tab being closed. */
  private unloadChecks = new Map<string, Promise<boolean>>()
  /** In-flight silent unsaved-form probes used by automatic sleep paths. */
  private silentUnloadChecks = new Map<string, Promise<boolean>>()
  /** Guards the 15-second maintenance pass against overlapping slow probes. */
  private maintenanceInFlight = false
  /** Floating frameless child window that hosts the Peek header and page view. */
  private peekWindow: BrowserWindow | null = null
  private peekView: WebContentsView | null = null
  private peekState: PeekState = {
    isOpen: false,
    id: '',
    url: '',
    title: '',
    isLoading: false,
    sourceTabId: null,
    spaceId: ''
  }
  private lenoreMiniWindows = new Map<string, LenoreMiniEntry>()
  private contentBounds: Rectangle = { ...DEFAULT_CONTENT_BOUNDS }
  private overlayOpen = false
  /**
   * A shell context menu (tab / group menu) is open and its rectangle overlaps
   * the page WebContentsView, which sits above the shell DOM. While set, page
   * views yield (same path as modals) so the whole menu is visible and clicks
   * outside it reach the shell backdrop. Distinct from `overlayOpen` so a menu
   * does not carry modal side effects.
   */
  private shellPopupOpen = false
  private zapActive = false
  private maintenanceTimer: NodeJS.Timeout | null = null
  private statsBroadcastTimer: NodeJS.Timeout | null = null
  /** Coalesces structural snapshot broadcasts for stream sniffing (PERF-01). */
  private structuralBroadcastTimer: NodeJS.Timeout | null = null
  /**
   * PERF-01 incremental collection sync: revision counters + the last view of
   * history / downloads published to renderers. `flushCollectionChanges()`
   * diffs the live store against these and emits bounded deltas.
   */
  private historyRevision = 0
  private downloadsRevision = 0
  private publishedHistory: HistoryEntry[] = []
  private publishedDownloads: DownloadEntry[] = []
  /**
   * 1 s TTL cache for the app.getAppMetrics() process walk in
   * getProcessStats(). Snapshot broadcasts happen far more often than process
   * memory/CPU changes meaningfully, while the cheap derived fields (awake /
   * sleeping tab counts, blocked counter, uBO state) are still read live.
   */
  private processMetricsCache: {
    at: number
    metrics: ReturnType<typeof app.getAppMetrics>
  } | null = null
  /** Shield stats polling stays on only while the popover is open or pages load. */
  private shieldPollGraceUntil = 0
  private shieldPollGraceTimer: NodeJS.Timeout | null = null
  private edgeWatcherTimer: NodeJS.Timeout | null = null
  private splitDragTimer: NodeJS.Timeout | null = null
  private tabDragTimer: NodeJS.Timeout | null = null
  private tabDragState: {
    tabId: string
    candidate: 'left' | 'right' | null
    candidateSince: number
    side: 'left' | 'right' | null
    startedAt: number
  } | null = null
  private edgeHovered = false
  private edgeLeaveTimestamp = 0
  /** Top-edge hover: reveals the hidden top chrome in Edge-to-Edge hide-toolbar / hide-both. */
  private toolbarEdgeHovered = false
  private toolbarEdgeLeaveTimestamp = 0
  /**
   * True while the shell webContents has background throttling disabled
   * because an Edge-to-Edge mode leaves it fully covered by a page view.
   */
  private shellReactive = false
  private htmlFullscreenTabId: string | null = null
  private peekHtmlFullscreen = false
  private sidebarOverlayView: WebContentsView | null = null
  private sidebarOverlayPresent = false
  /** Theme Studio is open: keep the floating sidebar on screen for its live glass preview. */
  private floatingSidebarPreview = false
  /** Latest live glass tokens pushed by the Blur & tint slider (relayed to both sidebars). */
  private glassPreviewVars: GlassPreviewVars | null = null
  /**
   * Sidebar background sampler (floating Frosted + Liquid Glass sidebars):
   * samples the page colour behind the floating card and eases the live RGB
   * sample toward it, so the overlay can pick readable ink automatically.
   */
  private sidebarBgTimer: NodeJS.Timeout | null = null
  private sidebarBgTarget: SidebarBgSample | null = null
  private sidebarBgCurrent: SidebarBgSample | null = null
  private sidebarBgSent: SidebarBgSample | null = null
  private sidebarBgLastSampleAt = 0
  private sidebarBgCaptureBusy = false
  private sidebarBgNavKey = ''
  private sidebarOverlayHideTimer: NodeJS.Timeout | null = null
  /**
   * Memory monitor: the shell / floating overlay renderers report whether the
   * expanded sidebar is on screen. The sampler timer exists only while it is.
   */
  private memoryWatchShell = false
  private memoryWatchFloating = false
  private memorySampleTimer: NodeJS.Timeout | null = null
  /** Running collapse width spring: the overlay view shrinks with the panel. */
  private sidebarOverlayWidthAnim: {
    timer: NodeJS.Timeout
    from: number
    goal: number
    startedAt: number
    target: Rectangle
  } | null = null
  private sidebarOverlayBounds: Rectangle | null = null
  /** Panel width (not view width) used for the previous overlay sync, to tell a panel collapse from flyout slack. */
  private sidebarOverlayPanelWidth: number | null = null
  /**
   * Futuristic collapsed rail: a hover tooltip or the footer popover is open in
   * the floating overlay, so the view temporarily reserves transparent width to
   * the right of the rail (they would otherwise be clipped by the view bounds).
   */
  private sidebarOverlayFlyoutOpen = false
  /** New page views still showing the temporary dark pre-paint base, by webContents id. */
  private pendingViewBackgrounds = new Set<number>()
  /** Inserted color-scheme CSS key per page webContents id (forced website theme). */
  private websiteThemeCssKeys = new Map<number, string>()
  /** Bumped on every re-apply so a stale insertCSS result is discarded. */
  private websiteThemeCssGen = new Map<number, number>()
  /** Sessions that already carry the will-download handler (deduped by object identity). */
  private downloadHookedSessions = new WeakSet<Session>()
  /** Labels of hooked sessions, for diagnostics / cleanup of retired ephemeral partitions. */
  private downloadHookedPartitions = new Set<string>()
  /** Save paths reserved by in-flight downloads (avoids two same-name downloads colliding). */
  private reservedDownloadPaths = new Set<string>()
  /** Download URLs that must show the native Save-as dialog even when askWhereToSave is off. */
  private forceSaveDialogUrls = new Set<string>()
  /** Pause-claim-resume handoff for loaded extension download managers (session+URL+filename keyed). */
  private downloadHandoff = new DownloadHandoff()
  /** Stable per-session tokens for handoff keys (WeakMap keeps sessions collectable). */
  private downloadSessionKeys = new WeakMap<Session, number>()
  private nextDownloadSessionKey = 1
  /** URLs started by chrome.downloads.download so their re-entrant will-download skips handoff. */
  private extInitiatedDownloads = new WeakMap<Session, Map<string, number>>()
  /** Active segmented-accelerator tasks keyed by download entry id. */
  private downloadTasks = new Map<string, SegmentedDownloadTask>()
  /** Chromium DownloadItems tracked by the fallback path, for pause/resume. */
  private downloadItems = new Map<string, Electron.DownloadItem>()
  /**
   * Scratch folder + file each tracked DownloadItem was pointed at (silent-save
   * downloads only), keyed by download entry id. Removed once the item is
   * finished, cancelled or its entry is removed.
   */
  private downloadStagingDirs = new Map<string, { dir: string; file: string }>()
  /**
   * Cookie/header snapshots taken when a download started, keyed by entry id.
   * Kept in memory only: they make Retry work even after an ephemeral Space
   * was wiped, and are dropped once the download completes or is removed.
   */
  private downloadRequestSnapshots = new Map<
    string,
    {
      url: string
      headers: Record<string, string>
      etag: string | null
      lastModified: string | null
      totalBytes: number
    }
  >()
  /**
   * Entry ids with a resume/retry currently in flight. Guards resumeDownload
   * and retryDownload against re-entrancy: both public entry points share this
   * set, and their internal helpers never call the public methods, so a paused
   * entry with no live task/item (the post-restart case) cannot bounce
   * resume <-> retry until the stack overflows.
   */
  private downloadResumeRetryInFlight = new Set<string>()
  /** Running yt-dlp / ffmpeg child processes keyed by download entry id. */
  private activeExternalDownloads = new Map<string, ExternalHandle>()
  /** In-app install/update progress for managed yt-dlp / ffmpeg, keyed by tool. */
  private mediaToolProgress = new Map<MediaToolName, MediaToolProgress>()
  /** Last time a progress event was pushed per tool (throttles shell events). */
  private mediaToolEmitAt = new Map<MediaToolName, number>()
  /** Pending snapshot broadcast coalesced from progress updates. */
  private mediaToolBroadcastTimer: ReturnType<typeof setTimeout> | null = null
  /** Timers that clear a finished ("done") progress entry after it was shown. */
  private mediaToolClearTimers = new Map<MediaToolName, ReturnType<typeof setTimeout>>()
  /**
   * URLs the engine itself asked Chromium to download again. Every marker
   * suppresses the extension handoff for the next will-download (preventing a
   * handoff loop). Fallback/retry markers also skip accelerator triage because
   * the server already failed the range probe; handoff-timeout reissues set
   * skipAccelerator=false so they enter the segmented accelerator.
   */
  private reissueMarkers = new WeakMap<
    Session,
    Map<string, { at: number; skipAccelerator: boolean }>
  >()
  /** Media streams sniffed per Space id (newest first, capped). */
  private mediaStreams = new Map<string, DetectedStream[]>()
  private mediaHookSessions = new WeakSet<Session>()
  /** Hidden probe windows used for window.open() requests that carry downloads/POST bodies. */
  private windowOpenProbes = new Set<BrowserWindow>()
  /** Visible child windows for OAuth / GIS / popup-feature window.open() requests. */
  private pagePopupWindows = new Set<BrowserWindow>()
  /** Allowed window.open kinds per opener webContents id, consumed in did-create-window. */
  private pendingWindowOpens = new Map<number, Array<'popup' | 'probe'>>()
  /** Now-playing state per tab webContents id, feeding the sidebar media bar. */
  private mediaEntries = new Map<number, { tabId: string; state: MediaState }>()
  /** One-shot timers that clear an entry after a transient "no media" report. */
  private mediaGraceTimers = new Map<number, ReturnType<typeof setTimeout>>()
  private lastMediaPushKey = '\u0000init'
  private lastMediaPushAt = 0
  private lastMediaPushPos = -1
  private extensionPopupView: WebContentsView | null = null
  private extensionPopupState: ExtensionPopupState = {
    isOpen: false,
    x: 0,
    y: 0,
    width: 0,
    height: 0
  }
  private extensionPopupInsets: { right: number; left: number | null; top: number } = {
    right: 18,
    left: null,
    top: 54
  }
  /** Extension that owns the open action popup (so clicking another one switches). */
  private extensionPopupOwnerId: string | null = null
  private extensionPopupContentSize: { width: number; height: number } | null = null
  private extensionPopupRevealTimer: NodeJS.Timeout | null = null
  private extensionPopupBroadcastTimer: NodeJS.Timeout | null = null
  /** Lenore Shields per-site popover (own overlay view above the page). */
  private shieldsPopupView: WebContentsView | null = null
  private shieldsPopupState: ShieldsPopupState = {
    isOpen: false,
    tabId: null,
    x: 0,
    y: 0,
    width: 0,
    height: 0
  }
  private shieldsPopupAnchor: { x: number; y: number; width: number; height: number } | null = null
  private shieldsPopupContentSize: { width: number; height: number } | null = null
  /**
   * Tab / tab-group context menu (own transparent full-window view above the
   * page views). Reused between opens; `tabGroupMenuState === null` = closed.
   */
  private tabGroupMenuView: WebContentsView | null = null
  private tabGroupMenuState: TabGroupMenuState | null = null
  private tabGroupMenuSeq = 0
  private tabGroupMenuLoaded = false
  private tabGroupMenuVisible = false
  /**
   * Chrome-style "Exit full screen" affordance for HTML-fullscreen pages
   * (HTML5 video, YouTube, ...): a small transparent overlay view pinned
   * top-centre above the fullscreen page view. It only exists while a tab is
   * in HTML fullscreen and is revealed only while the pointer is inside the
   * top hover band, polled from main so it never blocks the video itself.
   */
  private fullscreenExitView: WebContentsView | null = null
  private fullscreenExitVisible = false
  private fullscreenExitTimer: NodeJS.Timeout | null = null
  /**
   * Docked Futuristic rail flyout (hover tooltip / footer popover). In docked
   * mode the page view covers the shell DOM to the right of the rail, so the
   * flyout is painted in its own transparent view above the page views.
   */
  private dockedFlyoutView: WebContentsView | null = null
  private dockedFlyoutState: DockedSidebarFlyoutState | null = null
  private dockedFlyoutSizes: Partial<
    Record<'tooltip' | 'popover', { width: number; height: number }>
  > = {}
  private dockedFlyoutVisible = false
  /** Puzzle-piece Extensions popover (its own anchored overlay view). */
  private extensionsMenuView: WebContentsView | null = null
  private extensionsMenuState: ExtensionsMenuState = {
    isOpen: false,
    x: 0,
    y: 0,
    width: 0,
    height: 0
  }
  private extensionsMenuAnchor: { x: number; y: number; width: number; height: number } | null = null
  private extensionsMenuContentSize: { width: number; height: number } | null = null
  /** Chrome-style Downloads popover (its own anchored overlay view). */
  private downloadsPopupView: WebContentsView | null = null
  private downloadsPopupState: DownloadsPopupState = {
    isOpen: false,
    x: 0,
    y: 0,
    width: 0,
    height: 0
  }
  private downloadsPopupAnchor: { x: number; y: number; width: number; height: number } | null = null
  private downloadsPopupContentSize: { width: number; height: number } | null = null
  /**
   * Find in page bar (Ctrl+F): its own small overlay view anchored top-right
   * inside the active tab area. State below mirrors what the bar shows so
   * `found-in-page` updates can be filtered and pushed without a round trip.
   */
  private findBarView: WebContentsView | null = null
  private findBarOpen = false
  private findBarTabId: string | null = null
  private findBarQuery = ''
  private findBarActive = 0
  private findBarTotal = 0
  private findBarRequestId = 0
  /**
   * Widevine opt-in card: its own native WebContentsView floating ABOVE the
   * active page (never shell DOM, never shrinking the page). Created lazily
   * when the main-process prompt decision is non-null; hidden on tab switch,
   * navigation away, shell modals/popups or fullscreen. After Yes it stays
   * mounted in restart-offer mode until Later/dismiss or the site changes.
   */
  private drmOptInView: WebContentsView | null = null
  private drmOptInState: { host: string; name: string; restartOffered: boolean } | null = null
  private drmOptInLoaded = false
  /**
   * Local interstitial per tab webContents id, while that page is shown:
   * `cert` for failed certificate verification, `load` for failed main-frame
   * loads (DNS, refused connection, offline, blocked...). `dataUrl` identifies
   * the local interstitial document in navigation events.
   */
  private certInterstitials = new Map<
    number,
    {
      kind: 'cert' | 'load'
      tabId: string
      url: string
      host: string
      errorCode: string
      dataUrl: string
    }
  >()
  /**
   * Session-only certificate exceptions: tab id -> hosts the user explicitly
   * proceeded to from that tab's interstitial. Cleared when the tab closes,
   * hibernates or Lenore exits; never persisted.
   */
  private certAllowedHosts = new Map<string, Set<string>>()
  /**
   * Local interstitial entries to scrub from a tab's back/forward history once
   * the next document commits (the active entry cannot be removed in place, so
   * Proceed / reload / Go back clean up right after the navigation lands).
   */
  private certHistoryCleanup = new Map<number, { dataUrl: string; failedUrl: string }>()
  /** Pending https upgrade per tab webContents id, for one-shot http fallback. */
  private httpsFallback = new Map<number, { httpUrl: string; httpsUrl: string }>()
  /** Ephemeral Spaces: the live per-visit in-memory partition + a per-Space counter. */
  private ephemeralLive = new Map<string, string>()
  private ephemeralCounter = new Map<string, number>()
  /** PRIV-01: clean User-Agent applied to each Space partition's session. */
  private spaceUserAgents = new Map<string, string>()
  /** Cached uBlock Origin filter-list stats per partition (Local-Only updates). */
  private ublockStatsCache = new Map<
    string,
    { listCount: number; lastUpdatedAt: number | null }
  >()
  private ublockUpdating = new Set<string>()
  /** Per-partition uBlock readiness continuations (avoid duplicate hook work). */
  private ublockReadyHooks = new Map<string, { ses: Session; cancelled: boolean }>()
  // SEC-01 Phase 2: role-scoped preload entry points. Overlay and popup views
  // never load the full shell bridge (index.js); the main window is the only
  // consumer of that entry point (see src/main/index.ts).
  private overlayPreloadPath = join(__dirname, '../preload/overlayPreload.js')
  private popupPreloadPath = join(__dirname, '../preload/popupPreload.js')
  private webViewPreloadPath = join(__dirname, '../preload/webViewPreload.js')
  /** Minimal identity preload for hidden window.open popups (Google OAuth POST/about:blank flows). */
  private googleSignInPreloadPath = join(__dirname, '../preload/googleSignInPreload.js')
  /** Phase 6 password-manager hooks (one-way notifications to the controller). */
  private autofillObserver: AutofillEngineObserver | null = null
  private lastAutofillActiveTabId: string | null | undefined = undefined
  private autofillPathQuery = new Map<string, string>()
  /** Timestamp an interstitial was last shown per page WebContents id. */
  private interstitialShownAt = new Map<number, number>()
  private extensionPopupPreloadPath = join(__dirname, '../preload/extensionPopupPreload.js')
  private drmOptInPreloadPath = join(__dirname, '../preload/drmOptInPreload.js')
  /** MV3 service-worker shim preload (registered per session, never a webContents preload). */
  private extServiceWorkerPreloadPath = join(
    __dirname,
    '../preload/extensionServiceWorkerPreload.js'
  )
  /** Sessions that already carry the MV3 service-worker shim registration. */
  private extShimRegisteredSessions = new WeakSet<Session>()
  /** Pending action.onClicked dispatches awaiting the worker ack. */
  private extActionWaiters = new Map<string, (ok: boolean) => void>()
  /** Split-focus guard: keeps programmatic view attachment from promoting a pane's tab. */
  private splitFocusGuard: { tabId: string; until: number } | null = null
  /** Transient: Settings is recording a shortcut; shell keys pass through. Never persisted. */
  private shortcutRecording = false
  /** Last time a registry action ran from a live key event (suppresses stale relay echoes). */
  private lastShortcutRun = new Map<string, number>()
  /** Fresh left-button mouse-down modifier per page webContents id (link click actions). */
  private lastLinkMouse = new Map<number, { modifier: LinkClickModifier | null; at: number }>()
  private static readonly LINK_MOUSE_TTL_MS = 1500
  /**
   * Held keyboard modifiers mirrored from before-input-event. Electron's
   * before-mouse-event does not carry modifier flags on Windows, so the live
   * key state is the source of truth for link-click modifiers (Peek / Split).
   */
  private heldLinkModifierKeys = { shift: false, control: false, alt: false, meta: false, at: 0 }
  private static readonly HELD_MODIFIER_TTL_MS = 15000
  /** Rate-limited [ext-api] missing-API log keys (extId + api). */
  private extApiMissingWarned = new Map<string, number>()
  /**
   * activeTab grants issued when the user clicks an extension's toolbar row
   * and Lenore dispatches chrome.action.onClicked. Scoped to the extension,
   * the Space and the tab that was active at click time; revoked when that
   * tab navigates or closes and after 5 minutes at most.
   */
  private extActiveTabGrants = new Map<
    string,
    { extId: string; spaceId: string; tabId: string; expiresAt: number }
  >()
  /**
   * Basename hints from chrome.downloads.download({filename}), consumed by the
   * next will-download for the same session + URL (nothing in the download
   * pipeline can take a filename any other way).
   */
  private extDownloadFilenameHints = new WeakMap<
    Session,
    Map<string, { filename: string; at: number }>
  >()
  /** Sessions subscribed to extension service-worker registration events. */
  private extBridgedSessions = new Set<Session>()
  /** Per-worker handler attachment (set by registerExtensionServiceWorkerBridge). */
  private extAttachWorker: ((candidate: unknown) => ServiceWorkerMain | null) | null = null
  private attachExtensionWorkerIpc: (
    worker: ServiceWorkerMain,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ipc: any
  ) => void = () => undefined
  /** Subscribe a session to SW registration events (set by the bridge registration). */
  private extSubscribeWorkerSession: ((ses: Session) => void) | null = null
  private rendererUrl: string | undefined
  private rendererHtmlPath: string
  /** Allowlist predicate for privileged shell-preload views (bundled renderer or dev server). */
  private isTrustedRendererUrl: (url: string) => boolean
  /** In-flight Space session setup keyed by partition, so concurrent warmups share one task. */
  private spaceSessionTasks = new Map<string, Promise<Session>>()
  /** Active Space session warmup kicked off as early as startup allows. */
  private activeSpaceWarmup: { spaceId: string; promise: Promise<void> } | null = null

  constructor(rendererUrl: string | undefined, rendererHtmlPath: string) {
    // Packaged builds never trust ELECTRON_RENDERER_URL, even if main passed it.
    this.rendererUrl = resolveDevRendererUrl(rendererUrl, app.isPackaged)
    this.rendererHtmlPath = rendererHtmlPath
    this.isTrustedRendererUrl = createRendererUrlGuard(rendererHtmlPath, this.rendererUrl, { isPackaged: app.isPackaged })
    adblockManager.setOnBlockedChange(() => this.scheduleStatsBroadcast())
    // Lenore Shields: per-tab fallback blocker counts, uBO bridge stats and
    // the active tab's poll feed all flow through the debounced stats tick.
    adblockManager.setOnNativeBlocked((webContentsId, hostname) =>
      shieldManager.noteNativeBlocked(webContentsId, hostname)
    )
    shieldManager.setUblockResolver((partition) => adblockManager.getUblockInfo(partition))
    shieldManager.setOnChange(() => this.scheduleStatsBroadcast())
    shieldManager.setPollSource(() => this.getShieldPollTargets())
    // Extension sync/install must use each Space's live partition, because
    // ephemeral Spaces run in a per-visit in-memory session.
    extensionManager.setPartitionResolver((space) => this.partitionForSpace(space))
    this.registerExtensionServiceWorkerBridge()
  }

  // ---------------------------------------------------------------------------
  // Space sessions: persistent vs ephemeral storage isolation
  // ---------------------------------------------------------------------------

  /**
   * The partition a Space is (or will next be) using. Ephemeral Spaces report
   * their live per-visit partition, or the next name that will be allocated.
   */
  private partitionForSpace(space: Space | null | undefined): string {
    if (!space) return ''
    if (space.isolation === 'ephemeral') {
      const live = this.ephemeralLive.get(space.id)
      if (live) return live
      return `ephemeral:${space.id}-${(this.ephemeralCounter.get(space.id) || 0) + 1}`
    }
    return this.persistedPartitionFor(space)
  }

  /**
   * Canonical on-disk session partition for a persistent Space
   * (`persist:workspace-<key>`). Every persistent lookup goes through this so
   * a Space can never drift back to a legacy partition name at runtime.
   */
  private persistedPartitionFor(space: Space): string {
    return workspaceSessionPartition(space.id)
  }

  private isEphemeralSpaceId(spaceId: string | undefined | null): boolean {
    if (!spaceId) return false
    return storeManager.get().spaces.find((s) => s.id === spaceId)?.isolation === 'ephemeral'
  }

  /** Allocates the in-memory session partition for an ephemeral Space once per visit. */
  private ensureEphemeralPartition(space: Space): string {
    if (space.isolation !== 'ephemeral') return this.persistedPartitionFor(space)
    const live = this.ephemeralLive.get(space.id)
    if (live) return live
    const next = (this.ephemeralCounter.get(space.id) || 0) + 1
    this.ephemeralCounter.set(space.id, next)
    const partition = `ephemeral:${space.id}-${next}`
    this.ephemeralLive.set(space.id, partition)
    return partition
  }

  /** Clears cookies, storage, cache, code cache and auth cache for one session. */
  private async wipeSessionData(ses: Session): Promise<void> {
    try {
      await ses.clearStorageData({ storages: [...CLEAR_STORAGE_TYPES] })
    } catch {
      // best effort
    }
    try {
      await ses.clearCache()
    } catch {
      // best effort
    }
    try {
      await ses.clearCodeCaches({ urls: ['*'] })
    } catch {
      // best effort
    }
    try {
      await ses.clearAuthCache()
    } catch {
      // best effort
    }
    try {
      await ses.clearHostResolverCache()
    } catch {
      // best effort
    }
    try {
      await ses.closeAllConnections()
    } catch {
      // best effort
    }
  }

  /** Removes the on-disk data folder of a persisted partition, once its session is torn down. */
  private removePersistedPartitionDir(partition: string): void {
    if (!partition.startsWith('persist:')) return
    const name = partition.slice('persist:'.length)
    if (!/^[\w.-]+$/.test(name)) return
    const dir = join(app.getPath('userData'), 'Partitions', name)
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 })
    } catch (err) {
      console.warn(`[Privacy] Could not remove partition folder for ${partition}:`, err)
    }
  }

  /**
   * Ends an ephemeral Space's current visit: every live view in its in-memory
   * session is closed, uBlock Origin is unloaded, the data is wiped and the
   * partition is forgotten so the next visit starts from a brand-new session.
   */
  private async retireEphemeralSpace(space: Space): Promise<void> {
    const partition = this.ephemeralLive.get(space.id)
    if (!partition) return
    this.ephemeralLive.delete(space.id)
    const ses = session.fromPartition(partition)
    for (const entry of [...this.views.values()]) {
      if (entry.partition === partition) this.hibernateTab(entry.tabId)
    }
    if (
      this.peekView &&
      !this.peekView.webContents.isDestroyed() &&
      this.peekView.webContents.session === ses
    ) {
      this.closePeek(false)
    }
    for (const [id, mini] of [...this.lenoreMiniWindows.entries()]) {
      if (!mini.win.isDestroyed() && !mini.view.webContents.isDestroyed() && mini.view.webContents.session === ses) {
        this.lenoreMiniWindows.delete(id)
        mini.win.close()
      }
    }
    this.cancelUblockReadyHook(partition)
    shieldManager.forgetPartition(partition)
    extensionManager.forgetPartition(partition)
    permissionManager.forgetPartition(partition)
    if (this.extensionPopupOwnerId && storeManager.get().activeSpaceId === space.id) {
      this.closeExtensionPopup(false)
    }
    try {
      await adblockManager.retirePartition(ses, partition)
    } catch {
      // best effort
    }
    await this.wipeSessionData(ses)
    this.ublockStatsCache.delete(partition)
    this.spaceUserAgents.delete(partition)
    // The in-memory session is never reused (the next visit gets a new
    // partition name); drop its bookkeeping. In-flight downloads keep their
    // will-download listeners, reserved paths and header snapshots until they
    // finish — active segmented/yt-dlp downloads already copied their cookies.
    this.downloadHookedPartitions.delete(partition)
    // Sniffed streams belonged to the wiped session: forget them too.
    this.mediaStreams.delete(space.id)
  }

  /** Turns off uBlock Origin's automatic filter-list updates, then caches its list stats. */
  private async enableLocalOnlyUblock(partition: string): Promise<void> {
    if (!adblockManager.getUblockInfo(partition).loaded) return
    await shieldManager.enforceUblockLocalOnly(partition)
    // uBO's background is up: start (or keep) the host-bridge loop that feeds
    // it navigation events and applies its cosmetic CSS.
    shieldManager.armUblockBridge(partition)
    // PRIV-02: arm uBO's own header-hygiene rule (X-Client-Data removal,
    // Sec-GPC/DNT: 1) because the host webRequest hook cannot coexist with
    // uBlock Origin. Not awaited: a slow background boot must not hold up the
    // session; the stats tick republishes Privacy state once it settles.
    void shieldManager
      .pushHeaderHygieneToUbo(partition)
      .then(() => this.scheduleStatsBroadcast())
      .catch(() => undefined)
    await this.refreshUblockStatsForPartition(partition)
    this.scheduleStatsBroadcast()
  }

  private async refreshUblockStatsForPartition(partition: string): Promise<void> {
    if (!partition || !adblockManager.getUblockInfo(partition).loaded) return
    const stats = await shieldManager.getUblockListStats(partition)
    if (!stats) return
    this.ublockStatsCache.set(partition, {
      listCount: stats.listCount,
      lastUpdatedAt: stats.lastUpdatedAt
    })
  }

  /** Prepares a main-frame URL: tracking-parameter strip, then HTTPS upgrade. */
  private prepareMainFrameUrl(
    rawUrl: string,
    partition: string
  ): { url: string; httpUrl: string; httpsUpgraded: boolean; strippedParams: string[] } {
    const stripped = shieldManager.stripTrackers(rawUrl, partition)
    const upgraded = shieldManager.prepareNavigation(stripped.url, partition)
    return {
      url: upgraded.url,
      httpUrl: stripped.url,
      httpsUpgraded: upgraded.httpsUpgraded,
      strippedParams: stripped.strippedParams
    }
  }

  async init(mainWin: BrowserWindow): Promise<void> {
    this.mainWin = mainWin
    // Held modifier keys are global to the window; clear them whenever the
    // window loses focus so a missed keyUp (Alt+Tab, lock screen) cannot turn
    // the next plain link click into Peek / Split View.
    mainWin.on('blur', () => this.clearLinkModifierKeys())
    // Downloads: the default session is hooked eagerly, every Space partition
    // the moment its session is created (lazily on first use, so no idle
    // renderer processes), including partitions created by other modules.
    this.hookDownloads(session.defaultSession, 'default')
    // PRIV-01: the default session (internal views, popup UIs) also uses the
    // clean Chrome UA instead of Electron's default token.
    applySessionUserAgent(session.defaultSession)
    // The SW bridge creates the default session and every Space partition in
    // its constructor, before this hook exists, so those sessions never fired
    // 'session-created' for us. Wire them now (idempotent) so the MV3
    // service-worker shim is registered before any extension can be loaded
    // into them: enabling or installing an extension loads it into every
    // Space session, including Spaces not opened yet this run, and a worker
    // that starts without the preload would run without the bridge.
    this.handleSessionCreated(session.defaultSession)
    for (const space of storeManager.get().spaces) {
      try {
        this.handleSessionCreated(session.fromPartition(this.partitionForSpace(space)))
      } catch {
        // ignore sessions that cannot be resolved
      }
    }
    app.on('session-created', this.handleSessionCreated)
    // Certificate errors fail closed by default and never downgrade to http;
    // the only exception is a host the user explicitly proceeded to from the
    // interstitial, for that tab and this session only.
    app.on('certificate-error', this.handleCertificateError)
    // Keep an HTML-fullscreen video covering the entire window, and recover
    // cleanly if the user leaves OS fullscreen through the system UI.
    mainWin.on('resize', this.handleWindowResize)
    mainWin.on('leave-full-screen', this.handleWindowLeaveFullScreen)
    // Un-minimizing puts the sidebar back on screen: resume memory sampling.
    mainWin.on('restore', this.handleWindowRestore)
    // A minimized window never needs the reactive shell; drop it right away.
    mainWin.on('minimize', this.handleWindowMinimize)
    // A shell reload / crash recovery drops every DOM menu: release the page
    // and dismiss any open tab / tab-group menu overlay.
    mainWin.webContents.on('did-finish-load', () => {
      if (this.shellPopupOpen) this.setShellPopupOpen(false)
      if (this.tabGroupMenuState) this.closeTabGroupMenu(false)
    })
    // Clicking the shell chrome outside the Shields button dismisses the
    // Shields popover. Clicks on the page go to the tab view (handled there).
    mainWin.webContents.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type !== 'mouseDown') return
      const inAnchor = (
        anchor: { x: number; y: number; width: number; height: number } | null
      ): boolean =>
        anchor !== null &&
        mouse.x >= anchor.x - 2 &&
        mouse.x <= anchor.x + anchor.width + 2 &&
        mouse.y >= anchor.y - 2 &&
        mouse.y <= anchor.y + anchor.height + 2
      if (this.shieldsPopupState.isOpen && !inAnchor(this.shieldsPopupAnchor)) {
        this.closeShieldsPopup()
      }
      // Same for the puzzle-piece Extensions popover: its own button toggles it,
      // so leave clicks on that anchor alone.
      if (this.extensionsMenuState.isOpen && !inAnchor(this.extensionsMenuAnchor)) {
        this.closeExtensionsMenu()
      }
      // Same for the Downloads popover: its toolbar button toggles it.
      if (this.downloadsPopupState.isOpen && !inAnchor(this.downloadsPopupAnchor)) {
        this.closeDownloadsPopup()
      }
      // Docked Futuristic rail flyouts (hover tooltip / Space popover) close on
      // any shell press; the shell treats a press on the avatar as the closing
      // toggle so the popover never re-opens from the same click.
      if (this.dockedFlyoutState) this.dismissDockedSidebarFlyout()
    })
    const store = storeManager.get()

    // Configure active Space's session eagerly (others lazily on first use -> 0 idle processes)
    const activeSpace =
      store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    if (activeSpace) {
      // Restore the persisted forced website appearance before any page view
      // is created, so the first loads already see the right prefers-color-scheme.
      this.setWebsiteTheme(
        normalizeWebsiteTheme(activeSpace.theme.websiteAppearance ?? store.settings.websiteTheme)
      )
      // Reuse the early warmup task if index.ts already kicked it off; never
      // run the active Space's initial session setup twice.
      const warm = this.activeSpaceWarmup
      if (warm && warm.spaceId === activeSpace.id) {
        await warm.promise
      } else {
        await this.ensureSpaceSession(activeSpace)
      }
    }

    const startup = store.settings.startupBehavior ?? 'continue'
    if (startup === 'newtab') {
      // Chrome-style "Open the New Tab page": start on Lenore's homepage
      // without waking the previously active tab.
      store.activeTabId = null
      store.splitTabs = null
      storeManager.scheduleSave()
    } else if (startup === 'urls' && (store.settings.startupUrls || []).length > 0) {
      const urls = store.settings.startupUrls.map((u) => u.trim()).filter(Boolean)
      let firstId: string | null = null
      for (const url of urls) {
        const tab = await this.createTab({ url, tier: 'today', activate: false })
        if (!firstId) firstId = tab.id
      }
      if (firstId) await this.activateTab(firstId)
    } else if (store.activeTabId) {
      // Continue where you left off: wake active tab if it's a web URL
      const activeTab = store.tabs.find((t) => t.id === store.activeTabId)
      if (activeTab && !activeTab.easelId) {
        await this.activateTab(activeTab.id)
      }
    }

    // Periodic tab hibernation + 12h Today Tab auto-archiver
    this.maintenanceTimer = setInterval(() => {
      void this.runMaintenance()
    }, 15_000)
    this.maintenanceTimer.unref?.()

    this.syncEdgeWatcher()
    this.syncFloatingSidebar()
    // Starts only if a renderer already reported a visible expanded sidebar.
    this.syncMemorySampler()
    this.broadcastSnapshot()
  }

  destroy(): void {
    this.autofillObserver = null
    this.autofillPathQuery.clear()
    this.interstitialShownAt.clear()
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.removeListener('resize', this.handleWindowResize)
      this.mainWin.removeListener('leave-full-screen', this.handleWindowLeaveFullScreen)
      this.mainWin.removeListener('restore', this.handleWindowRestore)
      this.mainWin.removeListener('minimize', this.handleWindowMinimize)
    }
    if (this.maintenanceTimer) {
      clearInterval(this.maintenanceTimer)
      this.maintenanceTimer = null
    }
    this.stopMemorySampler()
    if (this.statsBroadcastTimer) {
      clearTimeout(this.statsBroadcastTimer)
      this.statsBroadcastTimer = null
    }
    if (this.structuralBroadcastTimer) {
      clearTimeout(this.structuralBroadcastTimer)
      this.structuralBroadcastTimer = null
    }
    if (this.shieldPollGraceTimer) {
      clearTimeout(this.shieldPollGraceTimer)
      this.shieldPollGraceTimer = null
    }
    for (const timer of [
      this.sidebarOverlayHideTimer,
      this.extensionPopupRevealTimer,
      this.extensionPopupBroadcastTimer
    ]) {
      if (timer) clearTimeout(timer)
    }
    this.sidebarOverlayHideTimer = null
    this.stopSidebarOverlayWidthAnim()
    this.extensionPopupRevealTimer = null
    this.extensionPopupBroadcastTimer = null
    shieldManager.setLivePolling(false)
    this.stopEdgeWatcher()
    this.restoreShellBackgroundThrottling()
    this.endSplitDrag()
    this.cancelTabDrag()
    for (const entry of this.views.values()) {
      try {
        if (!entry.view.webContents.isDestroyed()) {
          entry.view.webContents.close()
        }
      } catch {
        // ignore
      }
    }
    this.views.clear()
    for (const timer of this.mediaGraceTimers.values()) clearTimeout(timer)
    this.mediaGraceTimers.clear()
    this.mediaEntries.clear()
    // In-flight downloads: keep part folders (resume after restart) but drop
    // every socket; external yt-dlp/ffmpeg children are stopped.
    for (const task of this.downloadTasks.values()) {
      try {
        task.dispose()
      } catch {
        // ignore
      }
    }
    this.downloadTasks.clear()
    for (const handle of this.activeExternalDownloads.values()) {
      try {
        handle.cancel()
      } catch {
        // ignore
      }
    }
    this.activeExternalDownloads.clear()
    this.mediaStreams.clear()
    this.destroySidebarOverlayView()
    this.destroyDockedSidebarFlyout(false)
    this.closePeek()
    this.closeExtensionPopup(false)
    this.closeShieldsPopup(false)
    this.closeExtensionsMenu(false)
    this.closeDownloadsPopup(false)
    this.closeFindBar(false)
    this.closeTabGroupMenu(false)
    this.destroyTabGroupMenuView()
    this.teardownFullscreenExitOverlay()
    this.certInterstitials.clear()
    this.certAllowedHosts.clear()
    this.certHistoryCleanup.clear()
    this.httpsFallback.clear()
    shieldManager.dispose()
    for (const la of this.lenoreMiniWindows.values()) {
      if (!la.win.isDestroyed()) la.win.close()
    }
    this.lenoreMiniWindows.clear()
    for (const probe of [...this.windowOpenProbes]) {
      if (!probe.isDestroyed()) probe.destroy()
    }
    this.windowOpenProbes.clear()
    for (const popup of [...this.pagePopupWindows]) {
      if (!popup.isDestroyed()) popup.destroy()
    }
    this.pagePopupWindows.clear()
    this.pendingWindowOpens.clear()
    try {
      app.removeListener('session-created', this.handleSessionCreated)
      app.removeListener('certificate-error', this.handleCertificateError)
    } catch {
      // ignore
    }
  }

  /** Runs uBO-dependent hooks once in background; no duplicate work per partition. */
  private scheduleUblockReadyHook(ses: Session, partition: string): void {
    if (this.ublockReadyHooks.has(partition)) return
    const token = { ses, cancelled: false }
    this.ublockReadyHooks.set(partition, token)
    void adblockManager
      .whenUblockReady(partition)
      .then(async (ready) => {
        if (token.cancelled) return
        try {
          if (session.fromPartition(partition) !== ses) return
        } catch {
          return
        }
        if (!storeManager.get().settings.enableUblockOrigin) return
        if (ready && adblockManager.getUblockInfo(partition).loaded) {
          this.unhookMediaDetection(ses)
          // Filter-list updates are Local-Only: turn off uBO's automatic updater.
          await this.enableLocalOnlyUblock(partition)
        } else {
          // Fail-closed for external pages; internal pages still work with the
          // native fallback and the live privacy-header hook.
          this.ublockStatsCache.delete(partition)
          this.hookMediaDetection(ses)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (this.ublockReadyHooks.get(partition) === token) {
          this.ublockReadyHooks.delete(partition)
        }
      })
  }

  private cancelUblockReadyHook(partition: string): void {
    const token = this.ublockReadyHooks.get(partition)
    if (!token) return
    token.cancelled = true
    this.ublockReadyHooks.delete(partition)
  }

  /**
   * Starts the active Space's session setup (and therefore uBlock Origin's
   * background load) as early as the app is ready, in parallel with the rest
   * of startup. Idempotent: repeated calls share the same in-flight task, and
   * uBlock Origin itself deduplicates loading per partition. The external-load
   * gate remains closed until `readyToFilter`, so this never weakens fail-closed
   * protection.
   */
  warmActiveSpaceSession(): void {
    const store = storeManager.get()
    const activeSpace =
      store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    if (!activeSpace) return
    if (this.activeSpaceWarmup?.spaceId === activeSpace.id) return
    const promise = this.ensureSpaceSession(activeSpace).then(() => undefined)
    // Keep the early task from becoming an unhandled rejection; init() still
    // awaits the same promise and surfaces any failure there.
    promise.catch((err) => {
      console.warn('[Startup] Active Space session warmup failed:', err)
    })
    this.activeSpaceWarmup = { spaceId: activeSpace.id, promise }
  }

  private ensureSpaceSession(space: Space): Promise<Session> {
    const partition = this.ensureEphemeralPartition(space)
    const inFlight = this.spaceSessionTasks.get(partition)
    if (inFlight) return inFlight
    const task = this.setupSpaceSession(space, partition).finally(() => {
      if (this.spaceSessionTasks.get(partition) === task) {
        this.spaceSessionTasks.delete(partition)
      }
    })
    this.spaceSessionTasks.set(partition, task)
    return task
  }

  private async setupSpaceSession(space: Space, partition: string): Promise<Session> {
    const ses = session.fromPartition(partition)
    // PRIV-01: clean, Chrome-aligned User-Agent per Space session (no
    // "Electron/<ver>" token). Set before any WebContents exists for this
    // session: session.setUserAgent does not affect existing ones. Uses no
    // webRequest hook, so uBlock Origin keeps exclusive network ownership.
    this.spaceUserAgents.set(
      partition,
      applySessionUserAgent(ses, this.spaceUserAgents.get(partition) || buildChromeUserAgent())
    )
    const settings = storeManager.get().settings
    const ublockEnabled = settings.enableUblockOrigin === true
    // No dictionary downloads or spellcheck network traffic on any Space session.
    try {
      ses.setSpellCheckerEnabled(false)
    } catch {
      // ignore sessions that reject the call
    }
    // uBlock Origin needs EXCLUSIVE ownership of session.webRequest: Electron
    // only proxies requests through an extension's webRequestBlocking hooks
    // while the embedder holds no listener at all (even a passive
    // `onResponseStarted` sniffer). Step the media sniffer aside beforehand.
    if (ublockEnabled) this.unhookMediaDetection(ses)
    // MV3 shim + worker-bridge subscription must precede configureSession /
    // loadForSession, which load extensions into this session.
    this.registerExtensionServiceWorkerPreload(ses)
    this.extSubscribeWorkerSession?.(ses)
    // configureSession arms the readiness gate and starts uBlock Origin in the
    // background; it no longer awaits readyToFilter, so shell startup and
    // internal pages never wait on the extension. External http(s) loads wait
    // on the gate before their first document.
    await adblockManager.configureSession(ses, partition, {
      enableUblockOrigin: ublockEnabled,
      enableNativeBlocker: settings.enableNativeBlocker
    })
    if (ublockEnabled) {
      this.scheduleUblockReadyHook(ses, partition)
    } else {
      this.ublockStatsCache.delete(partition)
    }
    await extensionManager.loadForSession(ses, partition)
    // Reconcile enable state on EVERY call: loadForSession no-ops once a
    // partition is marked loaded, so a disable issued while this Space was
    // unopened (or an interrupted setEnabled) would otherwise never land here.
    await extensionManager.reconcileDisabled(ses)
    this.hookDownloads(ses, partition)
    if (ublockEnabled) {
      // Keep session.webRequest free while uBlock Origin loads or runs; the
      // ready continuation re-hooks the sniffer only if the gate failed.
      this.unhookMediaDetection(ses)
    } else {
      this.hookMediaDetection(ses)
    }
    return ses
  }

  /** Any session Electron creates after startup (Space partitions, popup UI) gets hooked. */
  private handleSessionCreated = (ses: Session): void => {
    // PRIV-01: every session starts with the clean Chrome UA. Space sessions
    // are re-confirmed in ensureSpaceSession before their first WebContents.
    applySessionUserAgent(ses)
    // Register the MV3 shim BEFORE any extension loads into this session, so
    // workers started later in this session actually run it (registering after
    // loadExtension has no effect on already-started workers).
    this.registerExtensionServiceWorkerPreload(ses)
    this.extSubscribeWorkerSession?.(ses)
    this.hookDownloads(ses, '')
  }

  /** True when this Space's session is (or would be) the given Session object. */
  private spaceUsesSession(space: Space, ses: Session): boolean {
    const partition =
      space.isolation === 'ephemeral'
        ? this.ephemeralLive.get(space.id)
        : this.persistedPartitionFor(space)
    if (!partition) return false
    try {
      return session.fromPartition(partition) === ses
    } catch {
      return false
    }
  }

  /** The Space that owns a download's session, falling back to the active Space. */
  private spaceIdForSession(ses: Session): string {
    const store = storeManager.get()
    const space = store.spaces.find((s) => this.spaceUsesSession(s, ses))
    return space?.id || store.activeSpaceId
  }

  /** Surfaces a download problem in the shell (same toast channel as extension notices). */
  private notifyDownloadProblem(text: string): void {
    console.warn('[Downloads]', text)
    this.emitShellEvent('lenore:extension-notice', { text })
  }

  /**
   * Registers the per-session download handler exactly once. Attached to every
   * Space partition session (persistent + ephemeral), the default session and
   * any session Electron creates later. A will-download listener must never
   * throw or leave the item without a save target: Electron would then either
   * prompt unexpectedly or fail the transfer with no feedback.
   */
  private hookDownloads(ses: Session, partition: string): void {
    if (partition) this.downloadHookedPartitions.add(partition)
    if (this.downloadHookedSessions.has(ses)) return
    this.downloadHookedSessions.add(ses)
    let label = partition
    if (!label) {
      // Session created outside ensureSpaceSession (e.g. by Electron itself):
      // derive a readable name from its storage path.
      try {
        label = ses.storagePath ? basename(ses.storagePath) : 'in-memory'
      } catch {
        label = 'unknown'
      }
    }
    debugLog(`[Downloads] will-download attached to session "${label}"`)
    ses.on('will-download', (event, item, sourceWc) => {
      // A modifier-click (Alt+Click by default) on a link is turned into a
      // Chromium "download link" action, so it never reaches will-navigate.
      // Reroute those clicks into Peek / Split View and cancel the download;
      // genuine downloads (no fresh link modifier) fall through untouched.
      try {
        if (this.handleLinkModifierDownload(event, item, sourceWc)) return
      } catch (err) {
        debugLog('[Shortcuts] Link modifier download reroute failed:', err)
      }
      // Never event.preventDefault() here for ordinary downloads: that
      // silently drops the download.
      try {
        this.handleWillDownload(ses, item)
      } catch (err) {
        // Last-resort guard: assign a save target even if tracking failed.
        const message = err instanceof Error ? err.message : String(err)
        console.warn('[Downloads] Could not track download:', err)
        let assigned = false
        try {
          const dir = app.getPath('downloads')
          mkdirSync(dir, { recursive: true })
          item.setSavePath(uniqueDownloadPath(dir, item.getFilename() || 'download'))
          assigned = true
        } catch {
          // fall through to cancellation + notice
        }
        if (!assigned) {
          try {
            item.cancel()
          } catch {
            // ignore
          }
          this.notifyDownloadProblem(
            `Download failed to start: ${item.getFilename() || 'file'} (${message}).`
          )
        } else {
          this.notifyDownloadProblem(
            `Download started, but Lenore could not add ${item.getFilename() || 'file'} to the download list (${message}).`
          )
        }
      }
    })
  }

  /**
   * Chooses where a download is saved. Order: the configured folder (or the
   * Save-as dialog when the user asked for it), then the system Downloads
   * folder, then the Save-as dialog as a last resort. Only if every option
   * fails is the item cancelled — always with a visible notice.
   */
  /** Chromium closes and deletes its scratch file asynchronously after cancel/done. */
  private scheduleStagingCleanup(dir: string): void {
    setTimeout(() => removeStagingDir(dir), 300)
    setTimeout(() => removeStagingDir(dir), 3000)
    setTimeout(() => removeStagingDir(dir), 12000)
  }

  private assignDownloadTarget(
    item: Electron.DownloadItem,
    forceDialog: boolean,
    filenameOverride?: string
  ): {
    ok: boolean
    path: string
    dialog: boolean
    fallbackNote: string | null
    error: string | null
    /** Silent-save downloads only: where Chromium actually writes (temp scratch). */
    staging: { dir: string; file: string } | null
  } {
    const settings = storeManager.get().settings
    // The override is the sanitized basename from chrome.downloads.download;
    // it never contains path separators or traversal segments.
    const filename = (filenameOverride || item.getFilename() || '').trim() || 'download'
    const systemDir = app.getPath('downloads')
    const configuredDir = (settings.downloadDirectory || '').trim()
    const preferredDir = configuredDir || systemDir

    const openDialog = (dir: string): { ok: boolean; path: string; error: string | null } => {
      const defaultPath = uniqueDownloadPath(dir, filename)
      try {
        item.setSaveDialogOptions({
          title: forceDialog ? 'Save image as' : 'Save file',
          defaultPath
        })
        return { ok: true, path: defaultPath, error: null }
      } catch (err) {
        return {
          ok: false,
          path: defaultPath,
          error: err instanceof Error ? err.message : String(err)
        }
      }
    }

    if (settings.askWhereToSave || forceDialog) {
      const dialog = openDialog(preferredDir)
      return {
        ok: dialog.ok,
        path: dialog.path,
        dialog: dialog.ok,
        fallbackNote: null,
        error: dialog.error,
        staging: null
      }
    }

    const candidates: string[] = []
    if (preferredDir) candidates.push(preferredDir)
    if (systemDir && downloadPathKey(systemDir) !== downloadPathKey(preferredDir)) {
      candidates.push(systemDir)
    }
    let lastError: string | null = null
    for (const dir of candidates) {
      let staging: { dir: string; file: string } | null = null
      try {
        mkdirSync(dir, { recursive: true })
        const candidate = uniqueDownloadPath(dir, filename, (p) =>
          this.reservedDownloadPaths.has(downloadPathKey(p))
        )
        // Chromium writes into a temp scratch folder; the finished file is
        // moved to `candidate` once the transfer is complete. If temp is not
        // writable, fall back to writing straight to the final path.
        const stagingDir = createDownloadStagingDir()
        const itemPath = stagingDir ? uniqueDownloadPath(stagingDir, filename) : candidate
        if (stagingDir) staging = { dir: stagingDir, file: itemPath }
        item.setSavePath(itemPath)
        this.reservedDownloadPaths.add(downloadPathKey(candidate))
        const note =
          downloadPathKey(dir) !== downloadPathKey(preferredDir) && configuredDir
            ? `Saved to the system Downloads folder because "${configuredDir}" is not available.`
            : null
        return {
          ok: true,
          path: candidate,
          dialog: false,
          fallbackNote: note,
          error: null,
          staging
        }
      } catch (err) {
        if (staging) removeStagingDir(staging.dir)
        lastError = err instanceof Error ? err.message : String(err)
        console.warn(`[Downloads] Could not prepare ${dir}:`, err)
      }
    }

    // Nothing is writable: let Electron ask for a location rather than drop it.
    const dialog = openDialog(systemDir)
    if (dialog.ok) {
      return {
        ok: true,
        path: dialog.path,
        dialog: true,
        fallbackNote: null,
        error: null,
        staging: null
      }
    }
    return {
      ok: false,
      path: dialog.path,
      dialog: false,
      fallbackNote: null,
      error: dialog.error || lastError,
      staging: null
    }
  }

  private handleWillDownload(ses: Session, item: Electron.DownloadItem): void {
    const store = storeManager.get()
    const url = item.getURL()

    // "Save image as…" from the right-click menu always shows the Save-as
    // dialog, even when ordinary downloads save silently to the download folder.
    let forceDialog = false
    try {
      forceDialog = this.forceSaveDialogUrls.delete(url)
    } catch {
      forceDialog = false
    }

    // A filename passed to chrome.downloads.download (already reduced to a
    // sanitized basename by the extension bridge) applies to the next
    // download for this session + URL.
    let filenameHint: string | undefined
    try {
      filenameHint = this.consumeExtDownloadFilenameHint(ses, url)
    } catch {
      filenameHint = undefined
    }
    /** Runs the normal Lenore download path (save target + entry + accelerator triage). */
    let lenoreStarted = false
    const startLenoreDownload = (): void => {
    if (lenoreStarted) return
    lenoreStarted = true
    const target = this.assignDownloadTarget(item, forceDialog, filenameHint)
    if (!target.ok) {
      try {
        item.cancel()
      } catch {
        // ignore
      }
      this.notifyDownloadProblem(
        `Download failed to start: ${item.getFilename() || 'file'} could not be saved (${target.error || 'no writable folder'}). Check the download folder in Settings.`
      )
      return
    }
    if (target.fallbackNote) this.notifyDownloadProblem(target.fallbackNote)

    const reservedKey = !target.dialog ? downloadPathKey(target.path) : null

    /**
     * The existing will-download path: used for blob:/data: URLs, servers
     * without byte-range support, auth/redirect edge cases, Save-as dialog
     * downloads and anything the accelerator rejects. Also the fallback if
     * triage itself throws.
     */
    const runDownloadItem = (): void => {
      const entry: DownloadEntry = {
        id: randomUUID(),
        filename: basename(target.path),
        url,
        path: target.path,
        mimeType: item.getMimeType(),
        totalBytes: Math.max(0, item.getTotalBytes()),
        receivedBytes: 0,
        state: 'progressing',
        startedAt: Date.now(),
        spaceId: this.spaceIdForSession(ses),
        engine: 'browser'
      }
      store.downloads.unshift(entry)
      store.downloads = capDownloadsKeepingHandedOff(store.downloads, 100)
      this.downloadItems.set(entry.id, item)
      const staging = target.staging
      if (staging) this.downloadStagingDirs.set(entry.id, staging)
      // Browser DownloadItems do not report a speed themselves (this path is
      // also used for re-issued downloads after an unclaimed handoff), so
      // derive a smoothed bytes/sec value from progress samples.
      const speedMeter = new DownloadSpeedMeter()
      speedMeter.reset(Math.max(0, item.getReceivedBytes()), Date.now())
      storeManager.scheduleSave()
      this.broadcastSnapshot()

      let failureNotified = false
      const finalize = (state: 'completed' | 'cancelled' | 'interrupted'): void => {
        this.downloadItems.delete(entry.id)
        entry.activeSegments = 0
        entry.speedBps = 0
        speedMeter.pause()
        entry.receivedBytes = Math.max(0, item.getReceivedBytes())
        entry.totalBytes = Math.max(0, item.getTotalBytes())
        let settled: 'completed' | 'cancelled' | 'interrupted' = state
        if (staging) {
          // entry.path / entry.filename already name the final destination.
          if (state === 'completed') {
            try {
              moveDownloadIntoPlace(staging.file, target.path)
              entry.path = target.path
              entry.filename = basename(target.path)
            } catch (err) {
              const detail = err instanceof Error ? err.message : String(err)
              settled = 'interrupted'
              entry.error = `The finished download could not be moved to "${target.path}": ${detail}`
              console.warn('[Downloads] Could not move the finished download into place:', err)
            }
          }
          if (settled !== 'interrupted') {
            // Completed: the scratch file was moved out. Cancelled: Chromium
            // deletes it. Interrupted: keep the scratch file so Resume can
            // continue the download.
            if (this.downloadStagingDirs.get(entry.id) === staging) {
              this.downloadStagingDirs.delete(entry.id)
            }
            this.scheduleStagingCleanup(staging.dir)
          }
        } else {
          // Save-as dialog downloads: the user may have picked another path.
          const finalPath = item.getSavePath()
          if (finalPath) {
            entry.path = finalPath
            entry.filename = basename(finalPath)
          }
        }
        const unchanged = entry.state === settled && typeof entry.endedAt === 'number'
        entry.state = settled
        entry.endedAt = Date.now()
        if (settled === 'interrupted') {
          entry.error =
            entry.error ||
            'The browser download path failed. Use Retry to start it again.'
        } else {
          entry.error = undefined
        }
        if (reservedKey) this.reservedDownloadPaths.delete(reservedKey)
        if (!unchanged) {
          storeManager.scheduleSave()
          this.broadcastSnapshot()
        }
        // Interrupted means the transfer failed (network error, disk full, file
        // locked…). "cancelled" is the user closing the Save dialog or cancelling.
        if (settled === 'interrupted' && state !== 'interrupted') {
          // The transfer itself finished but the finished file could not be
          // moved into the download folder.
          if (!failureNotified) {
            failureNotified = true
            this.notifyDownloadProblem(`Download failed: ${entry.filename} — ${entry.error}`)
          }
        } else if (settled === 'interrupted' && !failureNotified) {
          failureNotified = true
          this.notifyDownloadProblem(
            `Download failed: ${entry.filename}. Check your connection, then try again.`
          )
        }
      }

      item.on('updated', (_e, state) => {
        const now = Date.now()
        const receivedBytes = Math.max(0, item.getReceivedBytes())
        entry.receivedBytes = receivedBytes
        entry.totalBytes = Math.max(0, item.getTotalBytes())
        if (state === 'interrupted') {
          // Electron 45 does not reliably emit 'done' for an interrupted
          // transfer (a dropped connection just reports state 'interrupted'
          // here and stops). Settle the entry and raise the failure toast now;
          // a later 'done' (if any) simply confirms the same outcome.
          finalize('interrupted')
        } else {
          let paused = false
          try {
            paused = item.isPaused()
          } catch {
            paused = false
          }
          if (paused) {
            entry.state = 'paused'
            entry.speedBps = 0
            entry.activeSegments = 0
            speedMeter.pause()
          } else {
            const resumed = entry.state !== 'progressing'
            if (resumed) {
              // Resumed after a pause/interruption.
              entry.state = 'progressing'
              entry.endedAt = undefined
              entry.error = undefined
              speedMeter.reset(receivedBytes, now)
              entry.speedBps = 0
            } else {
              entry.speedBps = speedMeter.sample(receivedBytes, now)
            }
          }
          this.scheduleStatsBroadcast()
        }
      })

      item.once('done', (_e, state) => {
        finalize(
          state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted'
        )
      })

      // The item may already have settled while the accelerator probe was
      // running (small/fast files): 'done' will not fire again for us.
      try {
        const current = item.getState()
        if (current === 'completed') finalize('completed')
        else if (current === 'cancelled') finalize('cancelled')
        else if (current === 'interrupted') finalize('interrupted')
      } catch {
        // ignore items that are already destroyed
      }
    }

    // Triage: only plain http(s), silently-saved downloads are candidates for
    // the segmented accelerator. Dialog downloads, blob:/data: URLs and URLs
    // the engine itself re-issued stay on the DownloadItem path untouched.
    const skipEngine =
      forceDialog ||
      target.dialog ||
      !target.path ||
      !/^https?:/i.test(url) ||
      skipAcceleratorForReissue
    if (skipEngine) {
      const skipReason = [
        forceDialog ? 'force-dialog' : '',
        target.dialog ? 'save-as-dialog' : '',
        !target.path ? 'no-target-path' : '',
        !/^https?:/i.test(url) ? 'non-http-url' : '',
        skipAcceleratorForReissue ? 'reissued-accelerator-skip' : ''
      ]
        .filter(Boolean)
        .join('+')
      logAcceleratorDiagnostic('skipped', 'will-download', skipReason, url, null)
      runDownloadItem()
      return
    }
    void this.tryInterceptWithEngine(ses, item, url, target.path, reservedKey, target.staging)
      .then((handled) => {
        if (!handled) runDownloadItem()
      })
      .catch((err) => {
        console.warn('[Downloads] Accelerator triage failed; using the download path:', err)
        runDownloadItem()
      })
    }

    // External download manager handoff: any loaded extension with the
    // "downloads" permission may claim a plain http(s) browser download. If no
    // extension claims it, the download is re-issued in Lenore automatically.
    const extInitiated = this.consumeExtInitiatedDownload(ses, url)
    // Consumed once here so both accelerator triage and handoff see the same
    // reissue state. Handoff-timeout reissues suppress only the handoff and
    // still enter the segmented accelerator.
    const reissue = this.consumeReissueMarker(ses, url)
    const reissuedDownload = reissue.reissued
    const skipAcceleratorForReissue = reissue.skipAccelerator
    // The handoff decision is independent of askWhereToSave: when a downloads
    // extension is enabled the browser item is cancelled before any save
    // target is chosen, so the Save As dialog can only open once the claim
    // window ends unclaimed.
    const handoffCandidates =
      !forceDialog && !extInitiated && !reissuedDownload && isHandoffEligibleUrl(url)
        ? this.extensionsWithDownloadsPermission(ses)
        : []
    if (
      shouldOfferDownloadHandoff({
        url,
        forceDialog,
        extensionInitiated: extInitiated,
        reissued: reissuedDownload,
        hasDownloadsExtension: handoffCandidates.length > 0
      })
    ) {
      const targets = handoffCandidates
      if (targets.length > 0) {
        const handoffFilename = (filenameHint || item.getFilename() || '').trim() || 'download'
        const handoffSpaceId = this.spaceIdForSession(ses)
        const handoffStartedAt = Date.now()
        let handoffMime = ''
        let handoffTotal = 0
        try {
          handoffMime = item.getMimeType() || ''
          handoffTotal = Math.max(0, item.getTotalBytes())
        } catch {
          // item metadata is best-effort
        }
        // Cancel the browser item immediately instead of pausing: Electron
        // opens its default native Save As dialog for any will-download item
        // without a save path once this handler returns, and a buffered tiny
        // download can finish during the claim window. Extensions still
        // receive synthetic download events; if none claims it, resumeInLenore
        // re-issues the URL through the normal Lenore download path.
        let cancelledForHandoff = false
        try {
          item.cancel()
          cancelledForHandoff = true
        } catch (err) {
          console.warn('[Downloads] Could not cancel download for handoff:', err)
        }
        if (cancelledForHandoff) {
          logAcceleratorDiagnostic(
            'skipped',
            'will-download',
            'extension-handoff-window',
            url,
            null,
            [`extensions=${targets.length}`]
          )
          let pendingClaimId: string | null = null
          const cancelPending = (): void => {
            if (!pendingClaimId) return
            this.downloadHandoff.cancel(pendingClaimId)
            pendingClaimId = null
          }
          const resumeInLenore = (): void => {
            cancelPending()
            // Cookie-bearing URLs still enter the handoff window: download
            // manager extensions commonly trigger their own fetch from the
            // same response (often using the cookies permission), so
            // re-issuing in Lenore early would duplicate that download. An
            // extension must claim the handoff; if it does not, the timeout
            // re-issues the URL in Lenore with the browser's cookies intact.
            try {
              this.setExtDownloadFilenameHint(ses, url, handoffFilename)
            } catch {
              // filename hint is best-effort
            }
            logAcceleratorDiagnostic(
              'skipped',
              'will-download',
              'extension-handoff-unclaimed-reissued',
              url,
              null
            )
            if (!this.reissueViaDownloadItem(ses, url, { skipAccelerator: false })) {
              try {
                this.clearExtDownloadFilenameHint(ses, url)
              } catch {
                // ignore
              }
            }
          }
          try {
            const claim = this.downloadHandoff.begin({
              sessionId: this.downloadSessionKey(ses),
              url,
              filename: handoffFilename,
              onClaim: (claimed) => {
                // An extension claimed this exact download: record only the
                // handed-off placeholder; the browser item was already
                // cancelled, so nothing else can save or duplicate it.
                pendingClaimId = null
                logAcceleratorDiagnostic(
                  'skipped',
                  'will-download',
                  'extension-handoff-claimed',
                  claimed.url || url,
                  null,
                  [`claimedBy=${claimed.claimedBy || 'external'}`],
                  url
                )
                this.recordHandedOffDownload({
                  filename: claimed.filename || handoffFilename,
                  url: claimed.url,
                  mimeType: handoffMime,
                  totalBytes: handoffTotal,
                  startedAt: handoffStartedAt,
                  spaceId: handoffSpaceId,
                  handedOffTo: claimed.claimedBy || 'external'
                })
              },
              onResume: () => {
                // Nobody claimed it in time: re-issue into Lenore's own path.
                pendingClaimId = null
                resumeInLenore()
              }
            })
            if (!claim) {
              resumeInLenore()
            } else {
              pendingClaimId = claim.claimId
              this.emitExtensionDownloadEvent(ses, targets, claim, item, {
                mimeType: handoffMime,
                totalBytes: handoffTotal
              })
            }
          } catch (err) {
            console.warn(
              '[Downloads] Download handoff failed; keeping the download in Lenore:',
              err
            )
            cancelPending()
            resumeInLenore()
          }
          return
        }
      }
    }
    startLenoreDownload()
  }

  /** Creates the persistent placeholder for a download claimed by an external manager. */
  private recordHandedOffDownload(input: {
    filename: string
    url: string
    mimeType: string
    totalBytes: number
    startedAt: number
    spaceId: string
    handedOffTo?: string
  }): void {
    const store = storeManager.get()
    const entry: DownloadEntry = {
      id: randomUUID(),
      filename: input.filename || 'download',
      url: input.url,
      path: '',
      mimeType: input.mimeType || '',
      totalBytes: Math.max(0, input.totalBytes),
      receivedBytes: 0,
      state: 'handed-off',
      startedAt: input.startedAt,
      endedAt: Date.now(),
      spaceId: input.spaceId,
      engine: 'browser',
      handedOffTo: input.handedOffTo || 'external'
    }
    store.downloads.unshift(entry)
    store.downloads = capDownloadsKeepingHandedOff(store.downloads, 100)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /** Parallel connections for the accelerator, clamped to 1-8 (default 8). */
  private clampDownloadConcurrency(value: unknown): number {
    const n = Math.round(Number(value))
    if (!Number.isFinite(n) || n <= 0) return 8
    return Math.max(1, Math.min(8, n))
  }

  /**
   * Takes the cookie/user-agent snapshot for a URL from the Space's session
   * right now. Segmented/external downloads keep this snapshot, so wiping or
   * leaving an ephemeral Space (or switching Space) never breaks them.
   */
  private async snapshotDownloadRequest(
    ses: Session,
    url: string
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = { Accept: '*/*', 'Accept-Encoding': 'identity' }
    try {
      const ua = ses.getUserAgent()
      if (ua) headers['User-Agent'] = ua
    } catch {
      // ignore sessions without a user agent
    }
    try {
      const cookies = await ses.cookies.get({ url })
      if (cookies.length > 0) {
        headers['Cookie'] = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
      }
    } catch (err) {
      console.warn('[Downloads] Could not snapshot cookies for the accelerator:', err)
    }
    return headers
  }

  /** Resolves the configured download folder, falling back to system Downloads. */
  private prepareDownloadDir(): {
    ok: boolean
    dir: string
    fallbackNote: string | null
    error: string | null
  } {
    const settings = storeManager.get().settings
    const systemDir = app.getPath('downloads')
    const configuredDir = (settings.downloadDirectory || '').trim()
    const preferredDir = configuredDir || systemDir
    const candidates: string[] = []
    if (preferredDir) candidates.push(preferredDir)
    if (systemDir && downloadPathKey(systemDir) !== downloadPathKey(preferredDir)) {
      candidates.push(systemDir)
    }
    let lastError: string | null = null
    for (const dir of candidates) {
      try {
        mkdirSync(dir, { recursive: true })
        const note =
          downloadPathKey(dir) !== downloadPathKey(preferredDir) && configuredDir
            ? `Saved to the system Downloads folder because "${configuredDir}" is not available.`
            : null
        return { ok: true, dir, fallbackNote: note, error: null }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
        console.warn(`[Downloads] Could not prepare ${dir}:`, err)
      }
    }
    return { ok: false, dir: systemDir, fallbackNote: null, error: lastError || 'no writable folder' }
  }

  /**
   * Asks the segmented accelerator to take over a just-started DownloadItem.
   * Returns true when it did (the DownloadItem is cancelled and replaced by a
   * tracked segmented entry); false means the caller should track the
   * DownloadItem normally.
   */
  private async tryInterceptWithEngine(
    ses: Session,
    item: Electron.DownloadItem,
    url: string,
    finalPath: string,
    reservedKey: string | null,
    staging: { dir: string; file: string } | null
  ): Promise<boolean> {
    const settings = storeManager.get().settings
    const concurrency = this.clampDownloadConcurrency(settings.downloadConcurrency)
    // Snapshot headers/cookies before any await so an ephemeral Space wipe
    // cannot race the request.
    const headers = await this.snapshotDownloadRequest(ses, url)
    const probe = await probeDownload(url, headers, { timeoutMs: 20_000 })
    debugLog(
      `[Downloads] accelerator probe ${url.slice(0, 140)} -> supported=${probe.supported} (${probe.reason}) total=${probe.totalBytes} ranges=${probe.acceptsRanges}`
    )
    if (!probe.supported || !probe.finalUrl || probe.totalBytes <= 0) {
      const reason = !probe.supported
        ? probe.reason
        : !probe.finalUrl
          ? 'missing-final-url'
          : 'missing-total-bytes'
      logAcceleratorDiagnostic('skipped', 'will-download', reason, url, probe, [
        `concurrency=${concurrency}`
      ])
      return false
    }
    // The DownloadItem may have finished (or been cancelled) while the probe
    // was running. A finished item means the file is already in the scratch
    // folder: leave it to the normal path so runDownloadItem moves it into the
    // download folder and records its real outcome. (The DownloadItem never
    // writes to `finalPath`, so Chromium's cancel clean-up cannot touch the
    // accelerator's file.)
    let progressing = true
    let itemState = 'unknown'
    try {
      itemState = String(item.getState())
      if (itemState === 'cancelled') {
        logAcceleratorDiagnostic(
          'skipped',
          'will-download',
          'item-cancelled-during-probe',
          url,
          probe,
          [`concurrency=${concurrency}`]
        )
        return true
      }
      progressing = itemState === 'progressing'
    } catch {
      itemState = 'destroyed'
      // item already gone: fall through and let cancel() handle it
    }
    if (progressing) {
      let cancelFailed = false
      try {
        item.cancel()
      } catch (err) {
        cancelFailed = true
        console.warn('[Downloads] Could not cancel the browser item for the accelerator:', err)
      }
      if (cancelFailed) {
        let stateNow = ''
        try {
          stateNow = String(item.getState())
        } catch {
          stateNow = 'destroyed'
        }
        // Completed/interrupted in the meantime: let the normal path settle it.
        if (stateNow !== 'cancelled') {
          logAcceleratorDiagnostic(
            'skipped',
            'will-download',
            `item-cancel-failed (state=${stateNow})`,
            url,
            probe,
            [`concurrency=${concurrency}`]
          )
          return false
        }
      }
    } else {
      logAcceleratorDiagnostic(
        'skipped',
        'will-download',
        `item-not-progressing (state=${itemState})`,
        url,
        probe,
        [`concurrency=${concurrency}`]
      )
      return false
    }
    // Chromium deletes its scratch file on cancel; drop the scratch folder too.
    if (staging) this.scheduleStagingCleanup(staging.dir)
    if (reservedKey) this.reservedDownloadPaths.delete(reservedKey)
    const plannedSegments = SegmentedDownloadTask.plan(probe.totalBytes, concurrency)
    logAcceleratorDiagnostic(
      'accepted',
      'will-download',
      probe.reason || 'range-supported',
      url,
      probe,
      [`total=${probe.totalBytes}`, `concurrency=${concurrency}`, `segments=${plannedSegments}`]
    )
    this.beginSegmentedDownload({
      id: randomUUID(),
      url,
      finalUrl: probe.finalUrl,
      headers,
      finalPath,
      totalBytes: probe.totalBytes,
      mimeType: probe.mimeType,
      filename: basename(finalPath),
      etag: probe.etag,
      lastModified: probe.lastModified,
      spaceId: this.spaceIdForSession(ses),
      concurrency
    })
    return true
  }

  /**
   * Creates/resumes a segmented download entry and starts its task. Shared by
   * triage (will-download handover), media downloads and Retry.
   */
  private beginSegmentedDownload(args: {
    id: string
    url: string
    finalUrl: string
    headers: Record<string, string>
    finalPath: string
    totalBytes: number
    mimeType: string
    filename: string
    etag: string | null
    lastModified: string | null
    spaceId: string
    concurrency: number
  }): DownloadEntry {
    const store = storeManager.get()
    let entry = store.downloads.find((d) => d.id === args.id)
    if (!entry) {
      entry = {
        id: args.id,
        filename: args.filename,
        url: args.url,
        path: args.finalPath,
        mimeType: args.mimeType || '',
        totalBytes: args.totalBytes,
        receivedBytes: 0,
        state: 'progressing',
        startedAt: Date.now(),
        spaceId: args.spaceId,
        engine: 'segmented',
        segments: 0,
        activeSegments: 0,
        speedBps: 0
      }
      store.downloads.unshift(entry)
      store.downloads = capDownloadsKeepingHandedOff(store.downloads, 100)
    }
    entry.engine = 'segmented'
    entry.url = args.url
    entry.path = args.finalPath
    entry.filename = args.filename
    if (args.mimeType) entry.mimeType = args.mimeType
    entry.totalBytes = args.totalBytes
    entry.state = 'progressing'
    entry.endedAt = undefined
    entry.error = undefined
    entry.speedBps = 0
    entry.activeSegments = 0
    const id = entry.id
    this.downloadRequestSnapshots.set(id, {
      url: args.finalUrl,
      headers: args.headers,
      etag: args.etag,
      lastModified: args.lastModified,
      totalBytes: args.totalBytes
    })
    try {
      const task = new SegmentedDownloadTask({
        url: args.finalUrl,
        headers: args.headers,
        finalPath: args.finalPath,
        totalBytes: args.totalBytes,
        etag: args.etag,
        lastModified: args.lastModified,
        concurrency: args.concurrency,
        onProgress: (p) => {
          const cur = storeManager.get().downloads.find((d) => d.id === id)
          if (!cur || cur.state !== 'progressing') return
          cur.receivedBytes = p.receivedBytes
          cur.totalBytes = p.totalBytes
          cur.segments = p.segmentCount
          cur.activeSegments = p.activeSegments
          cur.speedBps = Math.round(p.speedBps)
          this.scheduleStatsBroadcast()
        },
        onStateChange: (state, detail) => this.onSegmentedStateChange(id, state, detail)
      })
      this.downloadTasks.set(id, task)
      entry.segments = task.segmentCount
      // A resumed task may already have bytes on disk from the last attempt.
      entry.receivedBytes = task.receivedBytes
      debugLog(
        `[Downloads] segmented task started: ${entry.filename} (${task.segmentCount} segment(s), concurrency ${args.concurrency})`
      )
      task.start()
    } catch (err) {
      this.downloadTasks.delete(id)
      entry.state = 'interrupted'
      entry.endedAt = Date.now()
      entry.speedBps = 0
      entry.activeSegments = 0
      entry.error = err instanceof Error ? err.message : String(err)
      this.notifyDownloadProblem(`Download failed: ${entry.filename} — ${entry.error}`)
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return entry
  }

  /** State transitions reported by a segmented task. */
  private onSegmentedStateChange(
    id: string,
    state: 'completed' | 'interrupted' | 'paused' | 'cancelled',
    detail?: { error?: string }
  ): void {
    const entry = storeManager.get().downloads.find((d) => d.id === id)
    if (state === 'paused') {
      // The task object stays in downloadTasks so Resume can restart it.
      if (!entry) return
      entry.state = 'paused'
      entry.speedBps = 0
      entry.activeSegments = 0
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      return
    }
    this.downloadTasks.delete(id)
    if (state === 'cancelled') {
      // removeDownload/clearDownloads also removes the entry; nothing else to do.
      if (entry) {
        this.downloadRequestSnapshots.delete(id)
        this.reservedDownloadPaths.delete(downloadPathKey(entry.path))
      }
      return
    }
    if (!entry) {
      this.downloadRequestSnapshots.delete(id)
      return
    }
    if (state === 'completed') {
      entry.state = 'completed'
      entry.endedAt = Date.now()
      entry.receivedBytes = entry.totalBytes
      entry.speedBps = 0
      entry.activeSegments = 0
      entry.error = undefined
      this.downloadRequestSnapshots.delete(id)
      // The finished file now exists, so the path is naturally taken.
      this.reservedDownloadPaths.delete(downloadPathKey(entry.path))
      debugLog(`[Downloads] segmented task completed: ${entry.path}`)
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      return
    }
    // Interrupted: keep the part folder and the header snapshot so Retry resumes.
    entry.state = 'interrupted'
    entry.endedAt = Date.now()
    entry.speedBps = 0
    entry.activeSegments = 0
    entry.error = detail?.error || 'transfer failed'
    console.warn(`[Downloads] segmented task failed: ${entry.filename}: ${entry.error}`)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    this.notifyDownloadProblem(`Download failed: ${entry.filename} — ${entry.error}. Use Retry to resume.`)
  }

  /**
   * Marks a URL for the next will-download so the extension handoff is still
   * suppressed. Fallback/retry callers also skip accelerator triage by default
   * (the server already failed the range probe); handoff-timeout reissues pass
   * skipAccelerator:false so the reissued download can use the accelerator.
   */
  private reissueViaDownloadItem(
    ses: Session,
    url: string,
    options: { skipAccelerator?: boolean } = {}
  ): boolean {
    let map = this.reissueMarkers.get(ses)
    if (!map) {
      map = new Map()
      this.reissueMarkers.set(ses, map)
    }
    const skipAccelerator = options.skipAccelerator !== false
    map.set(url, { at: Date.now(), skipAccelerator })
    try {
      ses.downloadURL(url)
      downloadDebugLog(
        `[DownloadDiag] reissued via DownloadItem host=${downloadDiagHost(url)} (handoff suppressed; accelerator ${skipAccelerator ? 'suppressed' : 'eligible'})`
      )
      return true
    } catch (err) {
      map.delete(url)
      this.notifyDownloadProblem(
        `Could not start the download: ${err instanceof Error ? err.message : String(err)}`
      )
      return false
    }
  }

  private consumeReissueMarker(
    ses: Session,
    url: string
  ): { reissued: boolean; skipAccelerator: boolean } {
    const map = this.reissueMarkers.get(ses)
    if (!map) return { reissued: false, skipAccelerator: false }
    const marker = map.get(url)
    if (marker === undefined) return { reissued: false, skipAccelerator: false }
    map.delete(url)
    if (Date.now() - marker.at >= 60_000) return { reissued: false, skipAccelerator: false }
    return { reissued: true, skipAccelerator: marker.skipAccelerator }
  }

  /** Resolves the Space session + fresh header snapshot for a stored entry. */
  private async sessionContextForEntry(entry: DownloadEntry): Promise<{
    space: Space
    ses: Session
    headers: Record<string, string>
  }> {
    const store = storeManager.get()
    const space =
      store.spaces.find((s) => s.id === entry.spaceId) ||
      store.spaces.find((s) => s.id === store.activeSpaceId) ||
      store.spaces[0]
    if (!space) throw new Error('No Space is available to retry this download.')
    const ses = await this.ensureSpaceSession(space)
    const headers = await this.snapshotDownloadRequest(ses, entry.url)
    return { space, ses, headers }
  }

  // ---------------------------------------------------------------------------
  // Download controls (pause / resume / retry / external tools)
  // ---------------------------------------------------------------------------

  async pauseDownload(id: string): Promise<void> {
    const entry = storeManager.get().downloads.find((d) => d.id === id)
    if (!entry) throw new Error('Download not found.')
    if (entry.state !== 'progressing') return
    const task = this.downloadTasks.get(id)
    if (task) {
      task.pause()
      return
    }
    const item = this.downloadItems.get(id)
    if (item && entry.engine !== 'yt-dlp' && entry.engine !== 'ffmpeg') {
      try {
        item.pause()
        entry.state = 'paused'
        entry.speedBps = 0
        storeManager.scheduleSave()
        this.broadcastSnapshot()
        return
      } catch (err) {
        throw new Error(
          `This download cannot be paused: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }
    throw new Error('Pause is not available for this download type.')
  }

  async resumeDownload(id: string): Promise<void> {
    if (this.downloadResumeRetryInFlight.has(id)) return
    this.downloadResumeRetryInFlight.add(id)
    try {
      const store = storeManager.get()
      const entry = store.downloads.find((d) => d.id === id)
      if (!entry) throw new Error('Download not found.')
      if (entry.state === 'paused') {
        const task = this.downloadTasks.get(id)
        if (task) {
          entry.state = 'progressing'
          entry.endedAt = undefined
          entry.error = undefined
          storeManager.scheduleSave()
          this.broadcastSnapshot()
          task.start()
          return
        }
        const item = this.downloadItems.get(id)
        if (item && entry.engine !== 'yt-dlp' && entry.engine !== 'ffmpeg') {
          try {
            if (!item.canResume()) throw new Error('the server does not allow resuming')
            item.resume()
            entry.state = 'progressing'
            entry.endedAt = undefined
            entry.error = undefined
            storeManager.scheduleSave()
            this.broadcastSnapshot()
            return
          } catch (err) {
            throw new Error(
              `This download cannot be resumed: ${err instanceof Error ? err.message : String(err)}. Use Retry to start it again.`
            )
          }
        }
        // No in-memory task/DownloadItem (e.g. paused before an app restart):
        // restart from the persisted part folder via the internal helper.
        // Never call retryDownload() here — that used to bounce back into
        // resumeDownload() and overflow the stack.
        await this.restartDownloadEntry(entry)
        return
      }
      if (entry.state === 'interrupted') {
        await this.restartDownloadEntry(entry)
      }
    } finally {
      this.downloadResumeRetryInFlight.delete(id)
    }
  }

  /**
   * Retries an interrupted download. Segmented entries resume from their part
   * folder (in-memory header snapshot, or a fresh probe after a restart).
   * yt-dlp/ffmpeg entries relaunch the tool. Browser-fallback entries are
   * replaced by a fresh attempt through the normal download path.
   */
  async retryDownload(id: string): Promise<void> {
    if (this.downloadResumeRetryInFlight.has(id)) return
    this.downloadResumeRetryInFlight.add(id)
    try {
      const store = storeManager.get()
      const entry = store.downloads.find((d) => d.id === id)
      if (!entry) throw new Error('Download not found.')
      if (entry.state === 'progressing') return
      if (entry.state === 'paused') {
        // Paused with a live task/item: resume it in place. Without one
        // (post-restart), fall through to the restart logic below instead of
        // calling resumeDownload() back (the old mutual-recursion loop).
        const task = this.downloadTasks.get(id)
        if (task) {
          entry.state = 'progressing'
          entry.endedAt = undefined
          entry.error = undefined
          storeManager.scheduleSave()
          this.broadcastSnapshot()
          task.start()
          return
        }
        const item = this.downloadItems.get(id)
        if (item && entry.engine !== 'yt-dlp' && entry.engine !== 'ffmpeg') {
          try {
            if (!item.canResume()) throw new Error('the server does not allow resuming')
            item.resume()
            entry.state = 'progressing'
            entry.endedAt = undefined
            entry.error = undefined
            storeManager.scheduleSave()
            this.broadcastSnapshot()
            return
          } catch (err) {
            throw new Error(
              `This download cannot be resumed: ${err instanceof Error ? err.message : String(err)}. Use Retry to start it again.`
            )
          }
        }
      }
      await this.restartDownloadEntry(entry)
    } finally {
      this.downloadResumeRetryInFlight.delete(id)
    }
  }

  /**
   * Replaces a handed-off placeholder with a real Lenore download of
   * the same URL (explicit user action). The re-issue marker makes the next
   * will-download skip both the external handoff and the accelerator, so it
   * always goes through Lenore's normal browser-download path.
   */
  async downloadInLenoreInstead(id: string): Promise<void> {
    const entry = this.getDownload(id)
    if (!entry) throw new Error('Download not found.')
    if (entry.state !== 'handed-off') {
      throw new Error('This download was not handed to an external download manager.')
    }
    if (!/^https?:/i.test(entry.url)) {
      throw new Error('This download cannot be restarted in Lenore.')
    }
    const ctx = await this.sessionContextForEntry(entry)
    this.setExtDownloadFilenameHint(ctx.ses, entry.url, entry.filename)
    const started = this.reissueViaDownloadItem(ctx.ses, entry.url)
    if (!started) {
      this.clearExtDownloadFilenameHint(ctx.ses, entry.url)
      return
    }
    this.removeDownload(id)
  }

  /**
   * Internal, non-recursive restart path shared by resumeDownload and
   * retryDownload. Neither public method calls the other any more; both call
   * this helper once. Segmented entries resume from their persisted part
   * folder (in-memory header snapshot if present, else a fresh re-probe with
   * fresh cookies after a restart). yt-dlp/ffmpeg entries relaunch the tool.
   * Browser-fallback entries are replaced by a fresh attempt through the
   * normal download path.
   */
  private async restartDownloadEntry(entry: DownloadEntry): Promise<void> {
    const store = storeManager.get()
    const id = entry.id
    if (!/^https?:/i.test(entry.url)) {
      throw new Error('This download cannot be retried automatically. Start it again from the page.')
    }
    const concurrency = this.clampDownloadConcurrency(store.settings.downloadConcurrency)
    const snapshot = this.downloadRequestSnapshots.get(id)
    if (entry.engine === 'segmented') {
      if (snapshot) {
        const segments = SegmentedDownloadTask.plan(snapshot.totalBytes, concurrency)
        logAcceleratorDiagnostic(
          'accepted',
          'retry-snapshot',
          'resume-part-folder',
          entry.url,
          null,
          [`total=${snapshot.totalBytes}`, `concurrency=${concurrency}`, `segments=${segments}`],
          snapshot.url
        )
        this.beginSegmentedDownload({
          id: entry.id,
          url: entry.url,
          finalUrl: snapshot.url,
          headers: snapshot.headers,
          finalPath: entry.path,
          totalBytes: snapshot.totalBytes,
          mimeType: entry.mimeType,
          filename: entry.filename,
          etag: snapshot.etag,
          lastModified: snapshot.lastModified,
          spaceId: entry.spaceId,
          concurrency
        })
        return
      }
      // After an app restart the snapshot is gone: re-probe with fresh cookies.
      const ctx = await this.sessionContextForEntry(entry)
      const probe = await probeDownload(entry.url, ctx.headers, { timeoutMs: 15_000 })
      if (probe.supported && probe.finalUrl && probe.totalBytes > 0) {
        this.reservedDownloadPaths.add(downloadPathKey(entry.path))
        const segments = SegmentedDownloadTask.plan(probe.totalBytes, concurrency)
        logAcceleratorDiagnostic(
          'accepted',
          'retry-reprobe',
          probe.reason || 'range-supported',
          entry.url,
          probe,
          [`total=${probe.totalBytes}`, `concurrency=${concurrency}`, `segments=${segments}`]
        )
        this.beginSegmentedDownload({
          id: entry.id,
          url: entry.url,
          finalUrl: probe.finalUrl,
          headers: ctx.headers,
          finalPath: entry.path,
          totalBytes: probe.totalBytes,
          mimeType: probe.mimeType || entry.mimeType,
          filename: entry.filename,
          etag: probe.etag,
          lastModified: probe.lastModified,
          spaceId: ctx.space.id,
          concurrency
        })
        return
      }
      // The server no longer offers ranges: restart as a browser download.
      const fallbackReason = !probe.supported
        ? probe.reason
        : !probe.finalUrl
          ? 'missing-final-url'
          : 'missing-total-bytes'
      logAcceleratorDiagnostic('skipped', 'retry-reprobe', fallbackReason, entry.url, probe, [
        `concurrency=${concurrency}`
      ])
      debugLog(
        `[Downloads] Retry for ${entry.filename}: accelerator unsupported (${probe.reason}); restarting as a browser download`
      )
    }
    if (entry.engine === 'yt-dlp') {
      const ctx = await this.sessionContextForEntry(entry)
      const headers = snapshot?.headers || ctx.headers
      const tools = detectExternalTools(true)
      if (!tools.ytDlp) throw new Error("yt-dlp isn't installed any more. Install it again from Settings > Downloads.")
      const dirRes = this.prepareDownloadDir()
      if (!dirRes.ok) throw new Error(`Could not prepare the download folder (${dirRes.error}).`)
      if (dirRes.fallbackNote) this.notifyDownloadProblem(dirRes.fallbackNote)
      this.launchYtDlpTask(entry, entry.url, headers, dirRes.dir, tools)
      return
    }
    if (entry.engine === 'ffmpeg') {
      const ctx = await this.sessionContextForEntry(entry)
      const headers = snapshot?.headers || ctx.headers
      const tools = detectExternalTools(true)
      if (!tools.ffmpeg) throw new Error("ffmpeg isn't installed any more. Install it again from Settings > Downloads.")
      const outputBase = entry.path.replace(/\.(mp4|ts)$/i, '')
      const kind: 'hls' | 'dash' = /\.mpd(\?|$)/i.test(entry.url) ? 'dash' : 'hls'
      this.launchFfmpegTask(entry, entry.url, headers, outputBase || join(app.getPath('downloads'), 'stream'), kind, tools)
      return
    }
    // Browser-fallback entry (or a segmented one the server stopped ranging):
    // replace it with a fresh attempt through the normal download path.
    const ctx = await this.sessionContextForEntry(entry)
    this.removeEntryInternal(entry.id)
    this.reissueViaDownloadItem(ctx.ses, entry.url)
  }

  /** Starts an external yt-dlp download for a page URL the user chose. */
  async startYtDlpDownload(
    url: string,
    opts: { titleHint?: string; headers?: Record<string, string> } = {}
  ): Promise<DownloadEntry> {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) {
      throw new Error('Enter an http(s) page URL to download with yt-dlp.')
    }
    const target = url.trim()
    const store = storeManager.get()
    const tools = detectExternalTools(true)
    if (!tools.ytDlp) {
      throw new Error(
        "yt-dlp isn't installed yet. Install yt-dlp and ffmpeg from the Downloads popover or Settings > Downloads, then try again."
      )
    }
    const duplicate = store.downloads.find(
      (d) => d.engine === 'yt-dlp' && d.url === target && d.state === 'progressing'
    )
    if (duplicate) throw new Error(`${duplicate.filename} is already downloading with yt-dlp.`)
    const dirRes = this.prepareDownloadDir()
    if (!dirRes.ok) {
      throw new Error(`Could not prepare the download folder (${dirRes.error}). Check the download folder in Settings.`)
    }
    if (dirRes.fallbackNote) this.notifyDownloadProblem(dirRes.fallbackNote)
    let headers = opts.headers
    if (!headers) {
      try {
        const ctx = await this.sessionContextForEntry({
          id: '',
          filename: '',
          url: target,
          path: '',
          mimeType: '',
          totalBytes: 0,
          receivedBytes: 0,
          state: 'progressing',
          startedAt: 0,
          spaceId: store.activeSpaceId
        })
        headers = ctx.headers
      } catch {
        headers = {}
      }
    }
    const hint = (opts.titleHint || '').trim()
    const entry: DownloadEntry = {
      id: randomUUID(),
      filename: hint ? `${hint.slice(0, 90)}.mp4` : filenameFromUrl(target),
      url: target,
      path: '',
      mimeType: '',
      totalBytes: 0,
      receivedBytes: 0,
      state: 'progressing',
      startedAt: Date.now(),
      spaceId: store.activeSpaceId,
      engine: 'yt-dlp',
      speedBps: 0,
      segments: 0,
      activeSegments: 0
    }
    store.downloads.unshift(entry)
    store.downloads = capDownloadsKeepingHandedOff(store.downloads, 100)
    this.downloadRequestSnapshots.set(entry.id, {
      url: target,
      headers: headers || {},
      etag: null,
      lastModified: null,
      totalBytes: 0
    })
    this.launchYtDlpTask(entry, target, headers || {}, dirRes.dir, tools)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return entry
  }

  /** Spawns yt-dlp for an existing entry (new download or retry). */
  private launchYtDlpTask(
    entry: DownloadEntry,
    url: string,
    headers: Record<string, string>,
    outputDir: string,
    tools: ExternalMediaTools
  ): void {
    if (!tools.ytDlp) {
      entry.state = 'interrupted'
      entry.error = "yt-dlp isn't installed. Install it from Settings > Downloads."
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      this.notifyDownloadProblem(`Download failed: ${entry.filename} — ${entry.error}`)
      return
    }
    const id = entry.id
    entry.engine = 'yt-dlp'
    entry.state = 'progressing'
    entry.endedAt = undefined
    entry.error = undefined
    entry.ytDlpVersion = undefined
    entry.failedFormat = undefined
    entry.speedBps = 0
    entry.totalBytes = 0
    entry.receivedBytes = 0
    entry.segments = 0
    entry.activeSegments = 0
    debugLog(
      `[Downloads] yt-dlp started (${entry.id}): yt-dlp=${tools.ytDlp} ffmpeg=${tools.ffmpeg || '(not found)'} url=${url.slice(0, 120)}`
    )
    const handle = startYtDlp({
      url,
      outputDir,
      ytDlpPath: tools.ytDlp,
      ffmpegPath: tools.ffmpeg,
      headers,
      onProgress: (p) => {
        const cur = storeManager.get().downloads.find((d) => d.id === id)
        if (!cur || cur.state !== 'progressing') return
        if (p.destination) {
          cur.path = p.destination
          cur.filename = basename(p.destination)
        }
        if (typeof p.totalBytes === 'number' && p.totalBytes > 0) cur.totalBytes = p.totalBytes
        if (typeof p.receivedBytes === 'number' && p.receivedBytes > cur.receivedBytes) {
          cur.receivedBytes = p.receivedBytes
        }
        if (typeof p.speedBps === 'number' && p.speedBps > 0) cur.speedBps = Math.round(p.speedBps)
        this.scheduleStatsBroadcast()
      },
      onDone: (result) => {
        this.activeExternalDownloads.delete(id)
        const cur = storeManager.get().downloads.find((d) => d.id === id)
        if (!cur) return
        cur.endedAt = Date.now()
        cur.speedBps = 0
        if (result.ok && result.path) {
          cur.state = 'completed'
          cur.path = result.path
          cur.filename = basename(result.path)
          cur.error = undefined
          cur.ytDlpVersion = undefined
          cur.failedFormat = undefined
          try {
            const size = statSync(result.path).size
            if (size > 0) {
              cur.totalBytes = size
              cur.receivedBytes = size
            }
          } catch {
            // keep parsed progress
          }
          this.downloadRequestSnapshots.delete(id)
          debugLog(`[Downloads] yt-dlp completed: ${result.path}`)
        } else {
          cur.state = 'interrupted'
          cur.error = result.error || 'yt-dlp failed'
          cur.ytDlpVersion = result.version || undefined
          cur.failedFormat = result.failedFormat || undefined
          console.warn(`[Downloads] yt-dlp failed for ${cur.filename}: ${cur.error}`)
          this.notifyDownloadProblem(`Download failed: ${cur.filename} — ${cur.error}`)
        }
        storeManager.scheduleSave()
        this.broadcastSnapshot()
      }
    })
    if (entry.state === 'progressing') {
      this.activeExternalDownloads.set(id, { cancel: () => handle.cancel(), pid: () => handle.pid() })
    }
  }

  /** Starts an ffmpeg remux download for an HLS/DASH stream (explicit user action). */
  private async startFfmpegDownload(
    url: string,
    spaceId: string,
    kind: 'hls' | 'dash',
    headers: Record<string, string>,
    tools: ExternalMediaTools
  ): Promise<DownloadEntry> {
    if (!tools.ffmpeg) {
      throw new Error("ffmpeg isn't installed yet. Install it from Settings > Downloads, then try again.")
    }
    const dirRes = this.prepareDownloadDir()
    if (!dirRes.ok) {
      throw new Error(`Could not prepare the download folder (${dirRes.error}). Check the download folder in Settings.`)
    }
    if (dirRes.fallbackNote) this.notifyDownloadProblem(dirRes.fallbackNote)
    let base = filenameFromUrl(url).replace(/\.(m3u8|mpd)$/i, '') || 'stream'
    if (/^(master|index|playlist|manifest|stream|video|chunklist)$/i.test(base)) {
      base = `stream-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)}`
    }
    const finalPath = uniqueDownloadPath(dirRes.dir, `${base}.mp4`, (p) =>
      this.reservedDownloadPaths.has(downloadPathKey(p))
    )
    this.reservedDownloadPaths.add(downloadPathKey(finalPath))
    const store = storeManager.get()
    const entry: DownloadEntry = {
      id: randomUUID(),
      filename: basename(finalPath),
      url,
      path: finalPath,
      mimeType: kind === 'hls' ? 'video/mp2t' : 'video/mp4',
      totalBytes: 0,
      receivedBytes: 0,
      state: 'progressing',
      startedAt: Date.now(),
      spaceId,
      engine: 'ffmpeg',
      speedBps: 0,
      segments: 0,
      activeSegments: 0
    }
    store.downloads.unshift(entry)
    store.downloads = capDownloadsKeepingHandedOff(store.downloads, 100)
    this.downloadRequestSnapshots.set(entry.id, {
      url,
      headers,
      etag: null,
      lastModified: null,
      totalBytes: 0
    })
    this.launchFfmpegTask(entry, url, headers, finalPath.replace(/\.(mp4|ts)$/i, ''), kind, tools)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return entry
  }

  /** Spawns ffmpeg for an existing entry (new download or retry). */
  private launchFfmpegTask(
    entry: DownloadEntry,
    url: string,
    headers: Record<string, string>,
    outputBase: string,
    kind: 'hls' | 'dash',
    tools: ExternalMediaTools
  ): void {
    if (!tools.ffmpeg) {
      entry.state = 'interrupted'
      entry.error = "ffmpeg isn't installed. Install it from Settings > Downloads."
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      this.notifyDownloadProblem(`Download failed: ${entry.filename} — ${entry.error}`)
      return
    }
    const id = entry.id
    entry.engine = 'ffmpeg'
    entry.state = 'progressing'
    entry.endedAt = undefined
    entry.error = undefined
    entry.speedBps = 0
    entry.receivedBytes = 0
    entry.totalBytes = 0
    debugLog(
      `[Downloads] ffmpeg started (${entry.id}): ${kind} ${url.slice(0, 120)} -> ${outputBase}.mp4`
    )
    const handle = startFfmpeg({
      url,
      outputBase,
      kind,
      ffmpegPath: tools.ffmpeg,
      headers,
      onProgress: (p) => {
        const cur = storeManager.get().downloads.find((d) => d.id === id)
        if (!cur || cur.state !== 'progressing') return
        if (p.receivedBytes > cur.receivedBytes) cur.receivedBytes = p.receivedBytes
        this.scheduleStatsBroadcast()
      },
      onDone: (result) => {
        this.activeExternalDownloads.delete(id)
        const cur = storeManager.get().downloads.find((d) => d.id === id)
        if (!cur) return
        cur.endedAt = Date.now()
        cur.speedBps = 0
        if (result.ok && result.path) {
          cur.state = 'completed'
          cur.path = result.path
          cur.filename = basename(result.path)
          cur.error = undefined
          this.reservedDownloadPaths.delete(downloadPathKey(cur.path))
          try {
            const size = statSync(result.path).size
            if (size > 0) {
              cur.totalBytes = size
              cur.receivedBytes = size
            }
          } catch {
            // keep parsed progress
          }
          this.downloadRequestSnapshots.delete(id)
          debugLog(`[Downloads] ffmpeg completed: ${result.path}`)
        } else {
          cur.state = 'interrupted'
          cur.error = result.error || 'ffmpeg failed'
          console.warn(`[Downloads] ffmpeg failed for ${cur.filename}: ${cur.error}`)
          this.notifyDownloadProblem(`Download failed: ${cur.filename} — ${cur.error}`)
        }
        storeManager.scheduleSave()
        this.broadcastSnapshot()
      }
    })
    if (entry.state === 'progressing') {
      this.activeExternalDownloads.set(id, { cancel: () => handle.cancel(), pid: () => handle.pid() })
    }
  }

  /** Starts a direct URL download chosen from the media sniffer. */
  private async startDirectUrlDownload(
    url: string,
    spaceId: string,
    ses: Session,
    headers: Record<string, string>
  ): Promise<'segmented' | 'browser'> {
    const concurrency = this.clampDownloadConcurrency(storeManager.get().settings.downloadConcurrency)
    const probe: DownloadProbe = await probeDownload(url, headers, { timeoutMs: 15_000 })
    if (probe.supported && probe.finalUrl && probe.totalBytes > 0) {
      const dirRes = this.prepareDownloadDir()
      if (!dirRes.ok) {
        throw new Error(`Could not prepare the download folder (${dirRes.error}). Check the download folder in Settings.`)
      }
      if (dirRes.fallbackNote) this.notifyDownloadProblem(dirRes.fallbackNote)
      const filename = probe.filename || filenameFromUrl(probe.finalUrl || url)
      const finalPath = uniqueDownloadPath(dirRes.dir, filename, (p) =>
        this.reservedDownloadPaths.has(downloadPathKey(p))
      )
      this.reservedDownloadPaths.add(downloadPathKey(finalPath))
      const segments = SegmentedDownloadTask.plan(probe.totalBytes, concurrency)
      logAcceleratorDiagnostic(
        'accepted',
        'media-direct',
        probe.reason || 'range-supported',
        url,
        probe,
        [`total=${probe.totalBytes}`, `concurrency=${concurrency}`, `segments=${segments}`]
      )
      this.beginSegmentedDownload({
        id: randomUUID(),
        url,
        finalUrl: probe.finalUrl,
        headers,
        finalPath,
        totalBytes: probe.totalBytes,
        mimeType: probe.mimeType,
        filename: basename(finalPath),
        etag: probe.etag,
        lastModified: probe.lastModified,
        spaceId,
        concurrency
      })
      return 'segmented'
    }
    const fallbackReason = !probe.supported
      ? probe.reason
      : !probe.finalUrl
        ? 'missing-final-url'
        : 'missing-total-bytes'
    logAcceleratorDiagnostic('skipped', 'media-direct', fallbackReason, url, probe, [
      `concurrency=${concurrency}`
    ])
    debugLog(
      `[Downloads] Direct URL falling back to the browser download path (${probe.reason})`
    )
    this.reissueViaDownloadItem(ses, url)
    return 'browser'
  }

  getExternalMediaTools(refresh = false): ExternalMediaTools {
    return detectExternalTools(Boolean(refresh))
  }

  // ---------------------------------------------------------------------------
  // Managed yt-dlp / ffmpeg (in-app installer, updater and removal)
  // ---------------------------------------------------------------------------

  private static normalizeToolName(tool: MediaToolName): MediaToolName {
    return tool === 'ffmpeg' ? 'ffmpeg' : 'yt-dlp'
  }

  /** Full status (managed copy, custom override, PATH fallback) with versions. */
  async readMediaToolsState(refresh = false): Promise<MediaToolsState> {
    return getMediaToolsState(Boolean(refresh))
  }

  /** Current install/update progress entries (empty when idle). */
  getMediaToolProgress(): MediaToolProgress[] {
    return Array.from(this.mediaToolProgress.values()).map((p) => ({ ...p }))
  }

  private reportMediaToolProgress(
    tool: MediaToolName,
    next: Omit<MediaToolProgress, 'updatedAt'>
  ): void {
    const prev = this.mediaToolProgress.get(tool)
    const full: MediaToolProgress = { ...next, updatedAt: Date.now() }
    this.mediaToolProgress.set(tool, full)
    const clearTimer = this.mediaToolClearTimers.get(tool)
    if (clearTimer) {
      clearTimeout(clearTimer)
      this.mediaToolClearTimers.delete(tool)
    }
    const now = Date.now()
    const last = this.mediaToolEmitAt.get(tool) || 0
    const terminal = next.phase === 'done' || next.phase === 'error'
    const phaseChanged = !prev || prev.phase !== next.phase
    if (terminal || phaseChanged || now - last >= 140) {
      this.mediaToolEmitAt.set(tool, now)
      this.emitShellEvent('lenore:media-tool-progress', full)
      // Coalesce snapshot broadcasts (the Downloads popover and Settings read
      // the same state from the snapshot stream).
      if (!this.mediaToolBroadcastTimer) {
        this.mediaToolBroadcastTimer = setTimeout(() => {
          this.mediaToolBroadcastTimer = null
          this.broadcastSnapshot()
        }, 160)
      }
    }
    if (next.phase === 'done') {
      // Keep the success state visible briefly, then fall back to idle.
      const timer = setTimeout(() => {
        this.mediaToolClearTimers.delete(tool)
        const cur = this.mediaToolProgress.get(tool)
        if (cur && cur.phase === 'done' && cur.updatedAt === full.updatedAt) {
          this.mediaToolProgress.delete(tool)
          this.mediaToolEmitAt.delete(tool)
          this.broadcastSnapshot()
        }
      }, 4500)
      this.mediaToolClearTimers.set(tool, timer)
    }
  }

  /** Installs or updates the Lenore-managed copy of yt-dlp / ffmpeg. */
  async installMediaTool(tool: MediaToolName): Promise<MediaToolsState> {
    const name = BrowserEngine.normalizeToolName(tool)
    if (isMediaToolJobRunning(name)) throw new Error(`${name} is already being installed.`)
    const initialState = getMediaToolsStateSync()
    const alreadyInstalled = name === 'ffmpeg'
      ? initialState.ffmpeg.managed.installed
      : initialState.ytDlp.managed.installed
    this.reportMediaToolProgress(name, {
      tool: name,
      phase: 'preparing',
      percent: 0,
      receivedBytes: 0,
      totalBytes: 0,
      message: `${alreadyInstalled ? 'Updating' : 'Installing'} ${name}…`
    })
    try {
      const result = await installMediaToolBinary(name, (p) => this.reportMediaToolProgress(name, p))
      invalidateExternalToolsCache()
      // The installer already ran `<tool> --version` on the new file; reuse it
      // instead of paying another cold start, then probe the other candidates.
      rememberToolVersion(result.path, result.version)
      await refreshMediaToolsVersions(false)
      const state = getMediaToolsStateSync(true)
      this.emitShellEvent('lenore:media-tool-notice', {
        text: `${name} ${result.version} is ready to use${name === 'yt-dlp' ? '' : ' for merging streams'}.`
      })
      this.broadcastSnapshot()
      return state
    } catch (err) {
      invalidateExternalToolsCache()
      const message = err instanceof Error ? err.message : String(err)
      this.notifyDownloadProblem(`Could not install ${name}: ${message}`)
      this.broadcastSnapshot()
      throw new Error(message)
    }
  }

  /** Deletes Lenore's managed copy (custom overrides and PATH are untouched). */
  async removeMediaTool(tool: MediaToolName): Promise<MediaToolsState> {
    const name = BrowserEngine.normalizeToolName(tool)
    try {
      removeManagedToolBinary(name)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.notifyDownloadProblem(`Could not remove ${name}: ${message}`)
      throw new Error(message)
    }
    const clearTimer = this.mediaToolClearTimers.get(name)
    if (clearTimer) {
      clearTimeout(clearTimer)
      this.mediaToolClearTimers.delete(name)
    }
    this.mediaToolProgress.delete(name)
    this.mediaToolEmitAt.delete(name)
    invalidateExternalToolsCache()
    await refreshMediaToolsVersions(true)
    const state = getMediaToolsStateSync(true)
    this.broadcastSnapshot()
    return state
  }

  /** Lets the user pick a custom yt-dlp / ffmpeg executable (Settings > Downloads). */
  async chooseCustomMediaTool(tool: MediaToolName): Promise<MediaToolsState | null> {
    const name = BrowserEngine.normalizeToolName(tool)
    if (!this.mainWin || this.mainWin.isDestroyed()) return null
    const settings = storeManager.get().settings
    const raw = name === 'ffmpeg' ? settings.ffmpegPath || '' : settings.ytDlpPath || ''
    const current = validCustomToolPath(raw, name)
    const result = await dialog.showOpenDialog(this.mainWin, {
      title: `Choose the ${name} executable`,
      defaultPath: current ? dirname(current) : managedBinDir(),
      properties: ['openFile'],
      filters: process.platform === 'win32'
        ? [
            { name: name, extensions: ['exe'] },
            { name: 'All files', extensions: ['*'] }
          ]
        : undefined
    })
    if (result.canceled || !result.filePaths[0]) return null
    const picked = result.filePaths[0]
    const version = await probeToolVersion(name, picked, true)
    if (!version) {
      const message = `That file could not be run as ${name}. Pick the ${name} executable itself.`
      this.notifyDownloadProblem(message)
      throw new Error(message)
    }
    if (name === 'ffmpeg') settings.ffmpegPath = picked
    else settings.ytDlpPath = picked
    invalidateExternalToolsCache()
    storeManager.scheduleSave()
    await refreshMediaToolsVersions(true)
    const state = getMediaToolsStateSync(true)
    this.broadcastSnapshot()
    return state
  }

  /** Drops a custom override so resolution falls back to managed copy, then PATH. */
  async clearCustomMediaTool(tool: MediaToolName): Promise<MediaToolsState> {
    const name = BrowserEngine.normalizeToolName(tool)
    const settings = storeManager.get().settings
    if (name === 'ffmpeg') settings.ffmpegPath = ''
    else settings.ytDlpPath = ''
    invalidateExternalToolsCache()
    storeManager.scheduleSave()
    await refreshMediaToolsVersions(true)
    const state = getMediaToolsStateSync(true)
    this.broadcastSnapshot()
    return state
  }

  // ---------------------------------------------------------------------------
  // Media sniffer (HLS / DASH / direct media seen in a Space's session)
  // ---------------------------------------------------------------------------

  /**
   * Attaches the passive response sniffer to a Space session exactly once.
   * Only used while uBlock Origin is off: uBO's chrome.webRequest listeners
   * are bypassed by Electron whenever the embedder holds ANY session.webRequest
   * listener, even a read-only one.
   */
  private hookMediaDetection(ses: Session): void {
    if (this.mediaHookSessions.has(ses)) return
    this.mediaHookSessions.add(ses)
    try {
      ses.webRequest.onResponseStarted({ urls: ['http://*/*', 'https://*/*'] }, (details) => {
        try {
          this.observeMediaResponse(ses, details)
        } catch {
          // A sniffer problem must never affect page loading.
        }
      })
    } catch (err) {
      console.warn('[Media] Could not attach the media sniffer:', err)
    }
  }

  /** Removes the media sniffer listener so uBlock Origin can intercept requests. */
  private unhookMediaDetection(ses: Session): void {
    if (!this.mediaHookSessions.has(ses)) return
    this.mediaHookSessions.delete(ses)
    try {
      ses.webRequest.onResponseStarted(null)
    } catch {
      // Session may already be gone.
    }
  }

  /** The Space that owns this session, or null for non-Space sessions. */
  private spaceIdForSessionStrict(ses: Session): string | null {
    const store = storeManager.get()
    const space = store.spaces.find((s) => this.spaceUsesSession(s, ses))
    return space?.id || null
  }

  private observeMediaResponse(ses: Session, details: Electron.OnResponseStartedListenerDetails): void {
    if (details.statusCode < 200 || details.statusCode >= 300) return
    const url = details.url
    if (!url || !/^https?:/i.test(url)) return
    const headers = details.responseHeaders || {}
    const getHeader = (name: string): string => {
      for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === name) return Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '')
      }
      return ''
    }
    const mime = getHeader('content-type').split(';')[0].trim().toLowerCase()
    let total = Number(getHeader('content-length') || 0) || 0
    const contentRange = getHeader('content-range')
    if (contentRange) {
      const m = contentRange.match(/\/\s*(\d+)\s*$/)
      if (m) total = Number(m[1]) || total
    }
    const kind = classifyMediaResponse(url, mime, details.statusCode, total)
    if (!kind) return
    const spaceId = this.spaceIdForSessionStrict(ses)
    if (!spaceId) return
    let pageUrl: string | undefined
    let pageTitle: string | undefined
    try {
      const wc =
        typeof details.webContentsId === 'number' ? webContents.fromId(details.webContentsId) : undefined
      if (wc && !wc.isDestroyed()) {
        pageUrl = wc.getURL()
        pageTitle = wc.getTitle()
      }
    } catch {
      // page info is optional
    }
    const id = createHash('sha1').update(`${spaceId}\n${url}`).digest('hex').slice(0, 16)
    const list = this.mediaStreams.get(spaceId) || []
    const existing = list.find((s) => s.id === id)
    if (existing) {
      existing.kind = kind
      if (mime) existing.mimeType = mime
      if (total > 0) existing.totalBytes = total
      if (pageUrl) existing.pageUrl = pageUrl
      if (pageTitle) existing.pageTitle = pageTitle
      existing.detectedAt = Date.now()
      // Move the refreshed stream to the front.
      this.mediaStreams.set(spaceId, [existing, ...list.filter((s) => s.id !== id)])
    } else {
      const stream: DetectedStream = {
        id,
        url,
        kind,
        mimeType: mime,
        totalBytes: total,
        pageUrl,
        pageTitle,
        spaceId,
        detectedAt: Date.now()
      }
      list.unshift(stream)
      if (list.length > 40) list.length = 40
      this.mediaStreams.set(spaceId, list)
      debugLog(`[Media] Detected ${kind} stream in ${spaceId}: ${url.slice(0, 160)}`)
    }
    // mediaStreams is structural snapshot data: coalesce a real snapshot so the
    // Downloads popover and media tooling see the new stream (PERF-01: the
    // stats tick no longer rebuilds the structural snapshot).
    if (storeManager.get().activeSpaceId === spaceId) this.scheduleStructuralBroadcast()
  }

  /** Detected streams for the active Space (newest first). */
  getMediaStreams(): DetectedStream[] {
    const store = storeManager.get()
    return (this.mediaStreams.get(store.activeSpaceId) || []).map((s) => ({ ...s }))
  }

  clearMediaStreams(): void {
    const store = storeManager.get()
    if (!this.mediaStreams.delete(store.activeSpaceId)) return
    this.broadcastSnapshot()
  }

  /**
   * "Download" on a detected stream:
   * - direct video/audio -> segmented accelerator (or browser fallback),
   * - HLS/DASH -> yt-dlp if present, else ffmpeg, else the playlist file +
   *   a notice explaining how to install an external tool for the full media.
   */
  async downloadMediaStream(id: string): Promise<{ mode: string; note?: string }> {
    const store = storeManager.get()
    const space =
      store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const stream = space
      ? (this.mediaStreams.get(space.id) || []).find((s) => s.id === id)
      : undefined
    if (!space || !stream) {
      throw new Error('That stream is no longer in the list. Reload the page and try again.')
    }
    const ses = await this.ensureSpaceSession(space)
    const headers = await this.snapshotDownloadRequest(ses, stream.url)
    const tools = detectExternalTools(true)
    if (stream.kind === 'hls' || stream.kind === 'dash') {
      if (tools.ytDlp) {
        await this.startYtDlpDownload(stream.url, {
          titleHint: stream.pageTitle || undefined,
          headers
        })
        return { mode: 'yt-dlp' }
      }
      if (tools.ffmpeg) {
        await this.startFfmpegDownload(stream.url, space.id, stream.kind, headers, tools)
        return { mode: 'ffmpeg' }
      }
      const mode = await this.startDirectUrlDownload(stream.url, space.id, ses, headers)
      const label = stream.kind === 'hls' ? 'HLS playlist' : 'DASH manifest'
      const note =
        mode === 'segmented'
          ? `Only the ${label} was saved. Install yt-dlp (or ffmpeg) from Settings > Downloads to download and merge the media segments.`
          : `Only the ${label} was saved by the browser. Install yt-dlp (or ffmpeg) from Settings > Downloads to download and merge the media segments.`
      this.notifyDownloadProblem(note)
      return { mode: 'manifest', note }
    }
    const mode = await this.startDirectUrlDownload(stream.url, space.id, ses, headers)
    return { mode }
  }

  /** Removes a download entry and its in-memory bookkeeping (no broadcast). */
  private removeEntryInternal(id: string): void {
    const store = storeManager.get()
    const index = store.downloads.findIndex((d) => d.id === id)
    if (index < 0) return
    const entry = store.downloads[index]
    this.downloadRequestSnapshots.delete(id)
    const staged = this.downloadStagingDirs.get(id)
    if (staged) {
      this.downloadStagingDirs.delete(id)
      this.scheduleStagingCleanup(staged.dir)
    }
    // Removing the entry discards its scratch data; a finished file (already
    // renamed out of the part folder) is never touched.
    if (entry.engine === 'segmented') {
      removePartFolder(entry.path)
      if (entry.state !== 'completed') {
        this.reservedDownloadPaths.delete(downloadPathKey(entry.path))
      }
    }
    store.downloads.splice(index, 1)
  }

  getProcessStats(): ProcessStats {
    const now = Date.now()
    let metrics: ReturnType<typeof app.getAppMetrics> | null =
      this.processMetricsCache && now - this.processMetricsCache.at < PROCESS_STATS_TTL_MS
        ? this.processMetricsCache.metrics
        : null
    if (!metrics) {
      metrics = app.getAppMetrics()
      this.processMetricsCache = { at: now, metrics }
    }
    const store = storeManager.get()
    const rendererMetrics = metrics.filter((m) => m.type === 'Tab')
    const totalMemoryKb = metrics.reduce((acc, m) => acc + (m.memory?.workingSetSize || 0), 0)
    const activeSpace = store.spaces.find((s) => s.id === store.activeSpaceId)
    const ublock = activeSpace
      ? adblockManager.getUblockInfo(this.partitionForSpace(activeSpace))
      : { loaded: false }

    const awakeTabs = this.views.size
    const totalWebTabs = store.tabs.filter((t) => !t.easelId && !isHomeUrl(t.url)).length
    const sleepingTabs = Math.max(0, totalWebTabs - awakeTabs)

    return {
      totalProcesses: metrics.length,
      rendererProcesses: rendererMetrics.length,
      awakeTabs,
      sleepingTabs,
      totalMemoryMb: Math.round(totalMemoryKb / 1024),
      blockedRequests: adblockManager.getBlockedCount(),
      ublockLoaded: ublock.loaded,
      ublockId: ublock.id,
      ublockPopupUrl: ublock.popupUrl,
      ublockDashboardUrl: ublock.dashboardUrl,
      thirdPartyCookiesBlocked: areThirdPartyCookiesBlocked()
    }
  }

  /** Drops the cached process metrics so the next call samples fresh ones. */
  invalidateProcessStatsCache(): void {
    this.processMetricsCache = null
  }

  // ---------------------------------------------------------------------------
  // Memory monitor (sidebar footer + per-tab RAM badges)
  // ---------------------------------------------------------------------------

  /**
   * Sidebar visibility reported by the shell ('shell') or the floating overlay
   * ('floating'). Sampling runs only while the expanded sidebar is on screen.
   */
  setMemoryWatch(source: 'shell' | 'floating', visible: boolean): void {
    if (source === 'floating') {
      if (this.memoryWatchFloating === visible) return
      this.memoryWatchFloating = visible
    } else {
      if (this.memoryWatchShell === visible) return
      this.memoryWatchShell = visible
    }
    this.syncMemorySampler()
  }

  /**
   * True only while the expanded sidebar is actually on screen: sidebar layout
   * (not top bar), not collapsed to the rail, the window is not minimized, and
   * the renderer that owns the visible sidebar asked for updates.
   */
  private shouldSampleMemory(): boolean {
    const win = this.mainWin
    if (!win || win.isDestroyed() || win.isMinimized()) return false
    const settings = storeManager.get().settings
    const layout = settings.tabLayout ?? 'sidebar'
    // Neither horizontal layout (Classic tabs or the Compact notch strip) has a
    // sidebar or per-tab RAM badges to refresh.
    if (layout !== 'sidebar') return false
    // The Classic compact rail shows no footer or badges, so there is nothing
    // to refresh. The Futuristic rail keeps its memory ring and meter live.
    if (settings.sidebarCollapsed && normalizeSidebarStyle(settings.sidebarStyle) !== 'futuristic') {
      return false
    }
    if (this.isFloatingSidebarEnabled()) {
      return (
        this.memoryWatchFloating &&
        this.sidebarOverlayPresent &&
        !this.overlayOpen
      )
    }
    return this.memoryWatchShell
  }

  /** Starts or stops the 4 s sampler; a hidden sidebar leaves no timer behind. */
  private syncMemorySampler(): void {
    if (!this.shouldSampleMemory()) {
      this.stopMemorySampler()
      return
    }
    if (this.memorySampleTimer) return
    this.memorySampleTimer = setInterval(() => {
      if (!this.shouldSampleMemory()) {
        this.stopMemorySampler()
        return
      }
      this.pushMemorySnapshot()
    }, MEMORY_SAMPLE_INTERVAL_MS)
    this.memorySampleTimer.unref?.()
    // Sample right away so the footer populates without waiting a full tick.
    this.pushMemorySnapshot()
  }

  private stopMemorySampler(): void {
    if (this.memorySampleTimer) {
      clearInterval(this.memorySampleTimer)
      this.memorySampleTimer = null
    }
  }

  /** Maps live page views to renderer OS pids and aggregates app metrics. */
  private collectMemorySnapshot(): MemorySnapshot {
    const store = storeManager.get()
    const awake: AwakeTabProcess[] = []
    for (const [tabId, entry] of this.views) {
      // A view whose webContents was closed through the beforeunload path can
      // still be in the map for a tick; skip it instead of crashing the sampler.
      const wc = entry.view.webContents
      if (!wc || wc.isDestroyed()) continue
      let pid = 0
      try {
        pid = wc.getOSProcessId()
      } catch {
        pid = 0
      }
      awake.push({ tabId, pid })
    }
    const totalWebTabs = store.tabs.filter((t) => !t.easelId && !isHomeUrl(t.url)).length
    const sleepingTabs = Math.max(0, totalWebTabs - awake.length)
    return buildMemorySnapshot(app.getAppMetrics(), awake, sleepingTabs)
  }

  /** On-demand fresh sample for `lenore:get-memory-snapshot`. */
  getMemorySnapshot(): MemorySnapshot {
    return this.collectMemorySnapshot()
  }

  /**
   * Sends just the memory sample (never a full snapshot) to whichever
   * renderer is showing the expanded sidebar: the overlay in floating mode,
   * otherwise the shell. Called at most once per 4 s while visible.
   */
  private pushMemorySnapshot(): MemorySnapshot {
    const sample = this.collectMemorySnapshot()
    if (this.isFloatingSidebarEnabled()) {
      const overlay = this.sidebarOverlayView
      if (this.memoryWatchFloating && overlay && !overlay.webContents.isDestroyed()) {
        overlay.webContents.send('lenore:memory-snapshot', sample)
      }
    } else if (this.memoryWatchShell && this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send('lenore:memory-snapshot', sample)
    }
    return sample
  }

  /**
   * Rewrites a stored remote favicon URL into a lenore-asset:// URL so the
   * shell never fetches it through its own default session: the main process
   * fetches it inside the owning Space's session instead. Stored values are
   * never asset URLs, so unwrapping first keeps this idempotent.
   */
  private faviconForSpace(favicon: string | undefined, spaceId: string | undefined, isFavorite: boolean): string | undefined {
    if (!favicon) return favicon
    const remote = unwrapAssetUrl(favicon)
    if (!remote || !/^https?:\/\//i.test(remote)) return favicon
    // Fallback favicon providers use the unfiltered session in assets.ts so
    // Shields/uBlock can never cancel them.
    if (isFaviconProviderUrl(remote)) {
      return buildAssetUrl('favicon', FAVICON_FALLBACK_PARTITION, remote) || favicon
    }
    const store = storeManager.get()
    const space = isFavorite
      ? store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
      : store.spaces.find((s) => s.id === spaceId) || store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const partition = this.partitionForSpace(space)
    return buildAssetUrl('favicon', partition, remote) || favicon
  }

  /**
   * PERF-01: structural browser state only. History, downloads, process stats
   * and live shield/privacy counters are served by their own channels (see
   * AppSnapshot docs in src/shared/types.ts); this keeps each structural
   * broadcast small and independent of counter churn.
   */
  // ---------------------------------------------------------------------------
  // Password-manager autofill engine hooks (phase 6)
  // ---------------------------------------------------------------------------

  setAutofillObserver(observer: AutofillEngineObserver | null): void {
    this.autofillObserver = observer
  }

  private notifyAutofillLayout(): void {
    try {
      this.autofillObserver?.onLayoutChanged?.()
    } catch {
      // observer errors must never break browser layout
    }
  }

  private notifyAutofillActiveTab(activeTabId: string | null): void {
    try {
      this.autofillObserver?.onActiveTabChanged?.(activeTabId)
    } catch {
      // ignore
    }
  }

  private notifyAutofillTabClosed(tabId: string): void {
    this.autofillPathQuery.delete(tabId)
    try {
      this.autofillObserver?.onTabClosed?.(tabId)
    } catch {
      // ignore
    }
  }

  private isAutofillInterstitialActive(wcId: number): boolean {
    if (this.certInterstitials.has(wcId)) return true
    const shownAt = this.interstitialShownAt.get(wcId)
    return shownAt !== undefined && Date.now() - shownAt < 3000
  }

  /** Resolve an IPC sender WebContents to the live main-window page tab that owns it. */
  resolveAutofillTabByWebContents(
    webContents: WebContents | null | undefined
  ): { tabId: string; webContentsId: number } | null {
    if (!webContents || webContents.isDestroyed()) return null
    for (const [tabId, entry] of this.views.entries()) {
      const wc = entry.view.webContents
      if (!wc || wc.isDestroyed() || wc !== webContents) continue
      if (!storeManager.get().tabs.some((t) => t.id === tabId)) return null
      return { tabId, webContentsId: wc.id }
    }
    return null
  }

  /** Snapshot of a tab's autofill-relevant state and screen geometry. */
  getAutofillTabState(tabId: string | null | undefined): AutofillTabState | null {
    if (!tabId) return null
    const win = this.mainWin
    if (!win || win.isDestroyed()) return null
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return null
    const entry = this.views.get(tabId)
    const wc = entry?.view.webContents
    const alive = Boolean(wc && !wc.isDestroyed())
    const isActive = store.activeTabId === tabId
    const contentRect = { x: 0, y: 0, width: 0, height: 0 }
    let visible = false
    if (isActive && alive && entry && wc) {
      let pane: Rectangle | null = null
      if (this.htmlFullscreenTabId) {
        if (this.htmlFullscreenTabId === tabId) {
          const [cw, ch] = win.getContentSize()
          pane = { x: 0, y: 0, width: cw, height: ch }
        }
      } else {
        const hideAll = this.overlayOpen || this.shellPopupOpen
        if (!hideAll) {
          const splitPair = this.getSplitPair()
          if (splitPair) {
            const rects = this.splitRects(this.contentBounds)
            if (splitPair[0].id === tabId) pane = rects[0]
            else if (splitPair[1].id === tabId) pane = rects[1]
          } else if (!tab.easelId && !isHomeUrl(tab.url)) {
            pane = this.contentBounds
          }
        }
      }
      if (pane) {
        visible = true
        const winContent = win.getContentBounds()
        contentRect.x = winContent.x + pane.x
        contentRect.y = winContent.y + pane.y
        contentRect.width = pane.width
        contentRect.height = pane.height
      }
    }
    const topUrl = alive && wc ? wc.getURL() : ''
    let zoomFactor = 1
    if (alive && wc) {
      try {
        zoomFactor = wc.getZoomFactor()
      } catch {
        zoomFactor = 1
      }
    }
    return {
      tabId,
      webContentsId: alive && wc ? wc.id : -1,
      isActive,
      topUrl,
      hasInterstitial: alive && wc ? this.isAutofillInterstitialActive(wc.id) : false,
      windowFocused: win.isFocused(),
      windowMinimized: win.isMinimized(),
      windowVisible: win.isVisible(),
      visible,
      contentRect,
      zoomFactor
    }
  }

  /** Send a one-way fill message to a tab's main frame (main → page only). */
  sendAutofillFill(tabId: string, message: VaultPageFillMessage): boolean {
    const entry = this.views.get(tabId)
    const wc = entry?.view.webContents
    if (!entry || !wc || wc.isDestroyed()) return false
    try {
      const frame = wc.mainFrame
      if (!frame) return false
      frame.send(VAULT_PAGE_FILL_CHANNEL, message)
      return true
    } catch {
      return false
    }
  }

  /** Tell a tab's main frame whether the suggestion list is open (no secrets). */
  sendAutofillSuggestState(tabId: string, state: VaultPageSuggestState): boolean {
    const entry = this.views.get(tabId)
    const wc = entry?.view.webContents
    if (!entry || !wc || wc.isDestroyed()) return false
    try {
      const frame = wc.mainFrame
      if (!frame) return false
      frame.send(VAULT_PAGE_SUGGEST_STATE_CHANNEL, { open: state.open === true })
      return true
    } catch {
      return false
    }
  }

  getSnapshot(): AppSnapshot {
    const store = storeManager.get()
    // Favicon URL rewrites are pure for the duration of one snapshot (they
    // depend only on the favicon, the Space and favorite status). Memoize per
    // snapshot so each distinct (favorite, Space, favicon) pair is built once.
    const activeSpace = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const activePartition = activeSpace ? this.partitionForSpace(activeSpace) : null
    const faviconMemo = new Map<string, string | undefined>()
    const faviconRewrite = (
      favicon: string | undefined,
      spaceId: string | undefined,
      isFavorite = false
    ) => this.rewriteFavicon(faviconMemo, favicon, spaceId, isFavorite)
    return {
      spaces: store.spaces,
      activeSpaceId: store.activeSpaceId,
      tabs: store.tabs.map((t) =>
        t.favicon ? { ...t, favicon: faviconRewrite(t.favicon, t.spaceId, t.tier === 'favorite') } : t
      ),
      activeTabId: store.activeTabId,
      splitTabs: store.splitTabs ? [...store.splitTabs] : null,
      folders: store.folders,
      archivedTabs: store.archivedTabs.map((a) =>
        a.favicon ? { ...a, favicon: faviconRewrite(a.favicon, a.spaceId) } : a
      ),
      bookmarks: store.bookmarks.map((b) =>
        b.favicon ? { ...b, favicon: faviconRewrite(b.favicon, b.spaceId) } : b
      ),
      historyRevision: this.historyRevision,
      historyCount: Math.min(store.history.length, SNAPSHOT_HISTORY_LIMIT),
      downloadsRevision: this.downloadsRevision,
      downloadsCount: capDownloadsKeepingHandedOff(store.downloads, SNAPSHOT_DOWNLOADS_LIMIT).length,
      mediaStreams: this.getMediaStreams(),
      mediaTools: getMediaToolsStateSync(),
      mediaToolProgress: this.getMediaToolProgress(),
      airTrafficRules: store.airTrafficRules,
      boosts: store.boosts,
      easels: store.easels,
      extensions: extensionManager.listForPartition(activePartition),
      settings: store.settings,
      peek: { ...this.peekState },
      extensionPopup: { ...this.extensionPopupState },
      shieldsPopup: { ...this.shieldsPopupState },
      extensionsMenu: { ...this.extensionsMenuState },
      downloadsPopup: { ...this.downloadsPopupState }
    }
  }

  /** Favicon URL rewrite memoized per snapshot / collection view build. */
  private rewriteFavicon(
    memo: Map<string, string | undefined>,
    favicon: string | undefined,
    spaceId: string | undefined,
    isFavorite = false
  ): string | undefined {
    if (!favicon) return favicon
    const key = `${isFavorite ? '1' : '0'}|${spaceId ?? ''}|${favicon}`
    if (memo.has(key)) return memo.get(key)
    const rewritten = this.faviconForSpace(favicon, spaceId, isFavorite)
    memo.set(key, rewritten)
    return rewritten
  }

  /** History rows as views see them: newest first, capped, favicon URLs rewritten. */
  private buildHistoryView(): HistoryEntry[] {
    const memo = new Map<string, string | undefined>()
    return storeManager
      .get()
      .history.slice(0, SNAPSHOT_HISTORY_LIMIT)
      .map((h) => (h.favicon ? { ...h, favicon: this.rewriteFavicon(memo, h.favicon, h.spaceId) } : { ...h }))
  }

  /** Downloads rows as views see them: newest first, capped, detached copies. */
  private buildDownloadsView(): DownloadEntry[] {
    return capDownloadsKeepingHandedOff(
      storeManager.get().downloads,
      SNAPSHOT_DOWNLOADS_LIMIT
    ).map((d) => ({ ...d }))
  }

  /** Full history collection for `lenore:get-history` (carries its revision). */
  getHistoryCollection(): HistoryCollection {
    return { revision: this.historyRevision, entries: this.buildHistoryView() }
  }

  /** Full downloads collection for `lenore:get-downloads` (carries its revision). */
  getDownloadsCollection(): DownloadsCollection {
    return { revision: this.downloadsRevision, entries: this.buildDownloadsView() }
  }

  /** Live shield / privacy counters for `lenore:get-shields-state` (PERF-01). */
  getShieldsSnapshot(): ShieldsSnapshot {
    return { activeTabShields: this.getActiveTabShields(), privacy: this.getPrivacyState() }
  }

  /** Sidebar overlay webContents when it is mounted and alive. */
  private overlayWebContents(): WebContents | null {
    const view = this.sidebarOverlayView
    if (!view || view.webContents.isDestroyed()) return null
    return view.webContents
  }

  /** Coalesced process / shield counters for the shell + floating sidebar. */
  private broadcastStats(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const stats = this.getProcessStats()
    this.mainWin.webContents.send('lenore:stats-updated', stats)
    this.overlayWebContents()?.send('lenore:stats-updated', stats)
  }

  /** Coalesced per-tab shield counters + privacy state for shell + open Shields popover. */
  private broadcastShields(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const payload = this.getShieldsSnapshot()
    this.mainWin.webContents.send('lenore:shields-updated', payload)
    if (this.shieldsPopupState.isOpen && this.shieldsPopupView) {
      const popupWc = this.shieldsPopupView.webContents
      if (!popupWc.isDestroyed()) popupWc.send('lenore:shields-updated', payload)
    }
  }

  /**
   * PERF-01: publishes incremental history / downloads changes. Runs at the
   * start of every structural broadcast and on each coalesced stats tick, so
   * download progress and new history rows reach views without resending the
   * full collections or rebuilding the structural snapshot.
   */
  private flushCollectionChanges(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const store = storeManager.get()
    const overlayWc = this.overlayWebContents()

    const history = diffCollection(
      this.publishedHistory,
      store.history,
      this.historyRevision + 1,
      SNAPSHOT_HISTORY_LIMIT
    )
    if (history.changed) {
      this.historyRevision += 1
      this.publishedHistory = history.published
      const delta: HistoryDelta = history.delta
      this.mainWin.webContents.send('lenore:history-delta', delta)
      overlayWc?.send('lenore:history-delta', delta)
    }

    const downloadsCurrent = capDownloadsKeepingHandedOff(
      store.downloads,
      SNAPSHOT_DOWNLOADS_LIMIT
    )
    const downloads = diffCollection(
      this.publishedDownloads,
      downloadsCurrent,
      this.downloadsRevision + 1,
      downloadsCurrent.length
    )
    if (downloads.changed) {
      this.downloadsRevision += 1
      this.publishedDownloads = downloads.published
      const delta: DownloadsDelta = downloads.delta
      this.mainWin.webContents.send('lenore:downloads-delta', delta)
      overlayWc?.send('lenore:downloads-delta', delta)
      if (this.downloadsPopupState.isOpen && this.downloadsPopupView) {
        const popupWc = this.downloadsPopupView.webContents
        if (!popupWc.isDestroyed()) popupWc.send('lenore:downloads-delta', delta)
      }
    }
  }

  private scheduleStatsBroadcast(): void {
    if (this.statsBroadcastTimer) return
    // Stats tick (blocked counter, download progress, live shield counts):
    // coalesce more loosely so a busy page does not force a full snapshot
    // clone + React render 3x/sec. Only the small coalesced payloads go out
    // here (collection deltas, process stats, shield counters); the structural
    // snapshot is left untouched unless something structural changed (PERF-01).
    // While the Downloads popover is open with a live transfer, follow the
    // engine's 300 ms progress cadence so its rows and the toolbar bar move
    // smoothly instead of stepping every ~0.8 s.
    const popoverWatchingDownloads =
      this.downloadsPopupState.isOpen &&
      storeManager.get().downloads.some((d) => d.state === 'progressing')
    this.statsBroadcastTimer = setTimeout(() => {
      this.statsBroadcastTimer = null
      this.flushCollectionChanges()
      this.broadcastStats()
      this.broadcastShields()
    }, popoverWatchingDownloads ? 300 : 750)
  }

  /** Coalesces structural snapshot broadcasts for stream sniffing (not user actions). */
  private scheduleStructuralBroadcast(): void {
    if (this.structuralBroadcastTimer) return
    this.structuralBroadcastTimer = setTimeout(() => {
      this.structuralBroadcastTimer = null
      this.broadcastSnapshot()
    }, 400)
  }

  broadcastSnapshot(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const autofillActiveId = storeManager.get().activeTabId
    if (
      this.lastAutofillActiveTabId !== undefined &&
      this.lastAutofillActiveTabId !== autofillActiveId
    ) {
      this.notifyAutofillActiveTab(autofillActiveId)
    }
    this.lastAutofillActiveTabId = autofillActiveId
    // Publish pending history / downloads deltas first so views holding the
    // incremental state see them before the snapshot that carries the new
    // revisions / counts.
    this.flushCollectionChanges()
    const snapshot = this.getSnapshot()
    this.mainWin.webContents.send('lenore:snapshot', snapshot)
    // The floating sidebar lives in its own transparent overlay view and needs
    // the same snapshot stream as the main shell.
    if (this.sidebarOverlayView && !this.sidebarOverlayView.webContents.isDestroyed()) {
      this.sidebarOverlayView.webContents.send('lenore:snapshot', snapshot)
    }
    // The Shields popover is its own view and needs live snapshot updates too.
    if (this.shieldsPopupState.isOpen && this.shieldsPopupView) {
      const popupWc = this.shieldsPopupView.webContents
      if (!popupWc.isDestroyed()) popupWc.send('lenore:snapshot', snapshot)
    }
    // The puzzle-piece Extensions popover likewise (pin toggles, space switches).
    if (this.extensionsMenuState.isOpen && this.extensionsMenuView) {
      const menuWc = this.extensionsMenuView.webContents
      if (!menuWc.isDestroyed()) menuWc.send('lenore:snapshot', snapshot)
    }
    // The Downloads popover gets the same live stream (progress, media streams,
    // Space switches) so its controls stay current while it is open.
    if (this.downloadsPopupState.isOpen && this.downloadsPopupView) {
      const downloadsWc = this.downloadsPopupView.webContents
      if (!downloadsWc.isDestroyed()) downloadsWc.send('lenore:snapshot', snapshot)
    }
    // The docked Futuristic rail flyout (Space popover) follows live Space /
    // theme / accent changes too.
    if (this.dockedFlyoutView && !this.dockedFlyoutView.webContents.isDestroyed()) {
      this.dockedFlyoutView.webContents.send('lenore:snapshot', snapshot)
    }
    // The tab / tab-group context menu overlay keeps its rename, colour and
    // member-count state live while it is open.
    if (
      this.tabGroupMenuState &&
      this.tabGroupMenuView &&
      !this.tabGroupMenuView.webContents.isDestroyed()
    ) {
      this.tabGroupMenuView.webContents.send('lenore:snapshot', snapshot)
    }
    // The fullscreen exit overlay follows the journal-skin setting while shown.
    if (this.fullscreenExitView && !this.fullscreenExitView.webContents.isDestroyed()) {
      this.fullscreenExitView.webContents.send('lenore:snapshot', snapshot)
    }
    // Keep the coalesced derived payloads in step with structural changes (tab
    // switch, sleep/wake, rule changes) without baking them into the snapshot.
    this.broadcastStats()
    this.broadcastShields()
    // Widevine card follows the same prompt decision every broadcast carries.
    this.syncDrmOptInCard()
    // Keep isActiveTab / tab list in sync for the sidebar media bar (no-op when
    // nothing about now-playing changed).
    this.pushMediaState(false)
    // Root accent/surface tokens for the shell + every overlay/popover view.
    this.broadcastThemeTokens()
  }

  // ---------------------------------------------------------------------------
  // Theme tokens: resolved accent + surface tokens for the active Space
  // ---------------------------------------------------------------------------

  /** The drawn theme for the active Space (wallpaper palette unless overridden). */
  private effectiveThemeForActiveSpace(): { theme: SpaceTheme; spaceId?: string } {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    if (!space) return { theme: THEME_PRESETS[0] }
    return {
      theme: themeWithWallpaper(space.theme, store.settings.homeWallpaper ?? null),
      spaceId: space.id
    }
  }

  /** Whether the active Space draws the Light UI (dark unless explicitly light). */
  private isLightUiMode(): boolean {
    const store = storeManager.get()
    const activeSpace = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const theme = activeSpace
      ? themeWithWallpaper(activeSpace.theme, store.settings.homeWallpaper ?? null)
      : null
    return resolveUiMode(theme) === 'light'
  }

  /** Current resolved theme tokens (root CSS vars + appearance) for the active Space. */
  getThemeTokens(): ThemeTokenPayload {
    const { theme, spaceId } = this.effectiveThemeForActiveSpace()
    // The global corner radius rides along with the theme tokens so every
    // renderer view (shell, floating sidebar, popups, find bar, flyouts)
    // gets --lenore-radius live, including the buffered replay on load.
    return {
      ...buildThemeTokens(theme),
      spaceId,
      radius: normalizeCornerRadius(storeManager.get().settings.cornerRadius)
    }
  }

  private sendThemeTokensTo(wc: WebContents | null | undefined): void {
    if (!wc || wc.isDestroyed()) return
    try {
      wc.send(THEME_TOKEN_CHANNEL, this.getThemeTokens())
    } catch {
      // The view may be tearing down; the next broadcast covers fresh views.
    }
  }

  /** Pushes the resolved theme tokens to the shell and all open overlay views. */
  broadcastThemeTokens(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const payload = this.getThemeTokens()
    const send = (wc: WebContents | null | undefined): void => {
      if (!wc || wc.isDestroyed()) return
      try {
        wc.send(THEME_TOKEN_CHANNEL, payload)
      } catch {
        // ignore
      }
    }
    send(this.mainWin.webContents)
    send(this.sidebarOverlayView?.webContents)
    send(this.dockedFlyoutView?.webContents)
    send(this.shieldsPopupView?.webContents)
    send(this.extensionsMenuView?.webContents)
    send(this.downloadsPopupView?.webContents)
    send(this.findBarView?.webContents)
    send(this.drmOptInView?.webContents)
    send(this.tabGroupMenuView?.webContents)
    send(this.fullscreenExitView?.webContents)
    for (const entry of this.lenoreMiniWindows.values()) {
      if (entry.win && !entry.win.isDestroyed()) send(entry.win.webContents)
    }
  }

  emitShellEvent(channel: string, payload?: unknown): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    this.mainWin.webContents.send(channel, payload)
  }

  // ---------------------------------------------------------------------------
  // Split view (side-by-side tabs)
  // ---------------------------------------------------------------------------

  /** Gap between the two panes; mirrored by the shell's split layout. */
  private static readonly SPLIT_GAP = 8

  /**
   * The tabs currently shown side by side, or null when split view is off.
   * Self-heals if a tab was removed or the active Space changed underneath it.
   */
  private getSplitPair(): [BrowserTab, BrowserTab] | null {
    const store = storeManager.get()
    const pair = store.splitTabs
    if (!pair) return null
    const left = store.tabs.find((t) => t.id === pair[0])
    const right = store.tabs.find((t) => t.id === pair[1])
    const inView = (t: BrowserTab): boolean =>
      t.tier === 'favorite' || t.spaceId === store.activeSpaceId
    if (!left || !right || left.id === right.id || !inView(left) || !inView(right)) {
      store.splitTabs = null
      return null
    }
    return [left, right]
  }

  /** Pane rectangles for the current content bounds and split ratio. */
  private splitRects(bounds: Rectangle): [Rectangle, Rectangle] {
    const gap = BrowserEngine.SPLIT_GAP
    const rawRatio = Number(storeManager.get().settings.splitRatio)
    const ratio = Number.isFinite(rawRatio) ? Math.max(0.2, Math.min(0.8, rawRatio)) : 0.5
    const usable = Math.max(240, bounds.width - gap)
    const leftWidth = Math.max(120, Math.min(usable - 120, Math.round(usable * ratio)))
    return [
      { x: bounds.x, y: bounds.y, width: leftWidth, height: bounds.height },
      {
        x: bounds.x + leftWidth + gap,
        y: bounds.y,
        width: usable - leftWidth,
        height: bounds.height
      }
    ]
  }

  /**
   * Makes sure a tab has a live view (or is a shell-rendered page: home/easel).
   * Shared by activateTab and the split view paths.
   */
  private async wakeTab(tabId: string): Promise<void> {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return
    if (tab.easelId || isHomeUrl(tab.url)) {
      tab.isSleeping = false
      return
    }
    const activeSpace = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    if (!activeSpace) return
    // If a Favorite tab was previously opened under a different Space partition,
    // recreate it in the active Space's isolated session. Ephemeral Spaces use
    // a fresh in-memory partition per visit.
    const existing = this.views.get(tab.id)
    if (existing && existing.partition !== this.partitionForSpace(activeSpace)) {
      this.hibernateTab(tab.id)
    }
    if (!this.views.has(tab.id)) {
      tab.isSleeping = false
      await this.createWebViewForTab(tab, activeSpace)
    } else {
      tab.isSleeping = false
    }
  }

  /**
   * Re-asserts keyboard focus on the tab the user is working in after a split
   * layout change. Attaching the second pane's WebContentsView makes Windows
   * give it OS focus, and that focus event can arrive a beat later, which would
   * otherwise promote the other pane (see the wc.on('focus') handler). For the
   * next SPLIT_FOCUS_GUARD_MS the guard ignores that synthetic focus on the
   * non-active pane and re-applies focus to the active tab immediately and on
   * the next two beats. For shell-drawn tabs (Home / Easel) focus goes back to
   * the shell renderer instead.
   */
  private focusActiveSplitView(tabId: string | null): void {
    if (!tabId) return
    this.splitFocusGuard = { tabId, until: Date.now() + SPLIT_FOCUS_GUARD_MS }
    this.applySplitFocus(tabId)
    const retry = (): void => {
      const guard = this.splitFocusGuard
      if (!guard || guard.tabId !== tabId) return
      if (Date.now() > guard.until) {
        if (this.splitFocusGuard === guard) this.splitFocusGuard = null
        return
      }
      const store = storeManager.get()
      if (store.activeTabId !== tabId || !store.splitTabs) return
      this.applySplitFocus(tabId)
    }
    setTimeout(retry, 80).unref?.()
    setTimeout(retry, 240).unref?.()
  }

  private applySplitFocus(tabId: string): void {
    const entry = this.views.get(tabId)
    if (entry && !entry.view.webContents.isDestroyed()) {
      entry.view.webContents.focus()
      return
    }
    if (this.mainWin && !this.mainWin.isDestroyed()) this.mainWin.webContents.focus()
  }

  /**
   * Opens `tabId` beside the focused tab. If a split is already open, the new
   * tab takes the unfocused pane; if `tabId` is already in the split it simply
   * receives focus.
   */
  async splitWithTab(tabId: string): Promise<void> {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const inView = tab.tier === 'favorite' || tab.spaceId === store.activeSpaceId
    if (!inView) return

    this.closeExtensionPopup(false)
    if (this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
    if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
    if (this.downloadsPopupState.isOpen) this.closeDownloadsPopup(false)

    const existing = this.getSplitPair()
    if (existing) {
      if (existing[0].id === tabId || existing[1].id === tabId) {
        store.activeTabId = tabId
        tab.lastActiveAt = Date.now()
        await this.wakeTab(tabId)
        await this.enforceMaxAwakeTabs(tabId)
        this.syncVisibleViews()
        this.focusActiveSplitView(tabId)
        storeManager.scheduleSave()
        this.broadcastSnapshot()
        return
      }
      // Replace whichever pane does not hold the focused tab.
      const focusedId = store.activeTabId
      const slot = focusedId === existing[0].id ? 1 : 0
      const next: [string, string] = [existing[0].id, existing[1].id]
      next[slot] = tabId
      store.splitTabs = next
      tab.lastActiveAt = Date.now()
      this.leaveHtmlFullscreenIfOther(store.activeTabId)
      await this.wakeTab(store.activeTabId || '')
      await this.wakeTab(tabId)
      await this.enforceMaxAwakeTabs(store.activeTabId || tabId)
      this.syncVisibleViews()
      this.focusActiveSplitView(store.activeTabId)
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      return
    }

    const focusedId = store.activeTabId
    const focused = focusedId ? store.tabs.find((t) => t.id === focusedId) : null
    if (!focused || focused.id === tabId) return
    store.splitTabs = [focused.id, tabId]
    tab.lastActiveAt = Date.now()
    this.leaveHtmlFullscreenIfOther(focused.id)
    await this.wakeTab(focused.id)
    await this.wakeTab(tabId)
    await this.enforceMaxAwakeTabs(focused.id)
    this.syncVisibleViews()
    this.focusActiveSplitView(focused.id)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /**
   * Side-aware split: puts `tabId` in the left or right pane (used when a tab
   * is dragged to an edge of the window). If the dragged tab is already
   * focused, it is paired with the last-used other tab (or a fresh homepage
   * tab) in the opposite pane.
   */
  async splitTabAt(tabId: string, side: 'left' | 'right'): Promise<void> {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return
    if (!(tab.tier === 'favorite' || tab.spaceId === store.activeSpaceId)) return

    this.closeExtensionPopup(false)
    if (this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
    if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
    if (this.downloadsPopupState.isOpen) this.closeDownloadsPopup(false)

    const slot = side === 'left' ? 0 : 1
    const existing = this.getSplitPair()
    if (existing && (existing[0].id === tabId || existing[1].id === tabId)) {
      // Already part of the split: just focus it.
      store.activeTabId = tabId
      tab.lastActiveAt = Date.now()
      await this.wakeTab(tabId)
      this.syncVisibleViews()
      this.focusActiveSplitView(tabId)
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      return
    }

    let pair: [string, string]
    if (existing) {
      // Drop into an existing split: the dragged tab takes that side.
      pair = [existing[0].id, existing[1].id]
      pair[slot] = tabId
    } else {
      const focusedId = store.activeTabId
      let other = focusedId ? store.tabs.find((t) => t.id === focusedId) : null
      if (!other || other.id === tabId) {
        other =
          store.tabs
            .filter(
              (t) =>
                t.id !== tabId &&
                (t.tier === 'favorite' || t.spaceId === store.activeSpaceId)
            )
            .sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0] || null
      }
      if (!other) {
        other = await this.createTab({ tier: 'today', activate: false })
      }
      pair = slot === 0 ? [tabId, other.id] : [other.id, tabId]
    }

    store.splitTabs = pair
    store.activeTabId = tabId
    tab.lastActiveAt = Date.now()
    this.leaveHtmlFullscreenIfOther(tabId)
    await this.wakeTab(pair[0])
    await this.wakeTab(pair[1])
    await this.enforceMaxAwakeTabs(tabId)
    this.syncVisibleViews()
    this.focusActiveSplitView(tabId)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /**
   * Tab drag-to-edge split: while a tab is dragged out of the
   * sidebar the main process follows the OS cursor, because the page views
   * sit above the shell and swallow its drag events. Hovering long enough in
   * an outside drop zone arms that side; releasing there splits the window
   * with the dragged tab on that side.
   *
   * The floating sidebar overlays the page's left edge and receives the drag
   * itself (tab reorder / hover), so its on-screen rect is excluded from the
   * hit-test: the left drop zone only begins after the pointer has left the
   * sidebar and cleared the outside-drag margin (see shared/tabDragSplit).
   */
  beginTabDrag(tabId: string): void {
    this.cancelTabDrag()
    this.tabDragState = {
      tabId,
      candidate: null,
      candidateSince: 0,
      side: null,
      startedAt: Date.now()
    }
    this.tabDragTimer = setInterval(() => this.pollTabDrag(), 30)
    this.tabDragTimer.unref?.()
  }

  /** Ends a tab drag; commits a split only if the drop itself lands in an armed zone. */
  endTabDrag(): void {
    const state = this.tabDragState
    const dropSide = state?.side ? this.tabDragSideAtCursor() : null
    this.cancelTabDrag()
    // Re-hit-test at drop time: a drag released over the floating sidebar (or
    // the margin around it) must never commit, even if the previous poll armed
    // the split just before the pointer re-entered.
    if (state?.side && dropSide === state.side) {
      void this.splitTabAt(state.tabId, state.side).catch(() => undefined)
    }
  }

  /** Stops the drag tracker without committing a split. */
  private cancelTabDrag(): void {
    if (this.tabDragTimer) {
      clearInterval(this.tabDragTimer)
      this.tabDragTimer = null
    }
    const wasArmed = Boolean(this.tabDragState?.side)
    this.tabDragState = null
    if (wasArmed) this.emitShellEvent('lenore:tab-drag-hover', null)
  }

  /**
   * Page-relative rect of the floating sidebar overlay while it is actually on
   * screen and intercepting pointer events, else null (docked, hidden or
   * destroyed). The overlay is a child of the window's content view positioned
   * from `contentBounds`, so its page-relative origin is normally (0, 0); the
   * offsets are kept explicit so both coordinate spaces stay in sync.
   */
  private floatingSidebarPointerRect(): Rectangle | null {
    if (!this.isFloatingSidebarEnabled()) return null
    const view = this.sidebarOverlayView
    if (!view || view.webContents.isDestroyed()) return null
    if (!view.getVisible()) return null
    const bounds = this.sidebarOverlayBounds
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null
    const page = this.contentBounds
    return {
      x: bounds.x - page.x,
      y: bounds.y - page.y,
      width: bounds.width,
      height: bounds.height
    }
  }

  /**
   * Page-relative position of the OS cursor while it is inside the window, or
   * null when it has left the window (or there is no window). The page viewport
   * starts at `contentBounds` inside the window's content area and sits below
   * the shell header / tab strip.
   */
  private tabDragCursorPoint(): { relX: number; relY: number } | null {
    const win = this.mainWin
    if (!win || win.isDestroyed()) return null
    const cursor = screen.getCursorScreenPoint()
    const windowRect = win.getBounds()
    if (
      cursor.x < windowRect.x ||
      cursor.y < windowRect.y ||
      cursor.x >= windowRect.x + windowRect.width ||
      cursor.y >= windowRect.y + windowRect.height
    ) {
      return null
    }
    const origin = win.getContentBounds()
    const page = this.contentBounds
    return {
      relX: cursor.x - origin.x - page.x,
      relY: cursor.y - origin.y - page.y
    }
  }

  /** Resolves the split drop zone under the live OS cursor, if any. */
  private tabDragSideAtCursor(): 'left' | 'right' | null {
    const point = this.tabDragCursorPoint()
    if (!point) return null
    return tabSplitDropZone(
      point.relX,
      point.relY,
      this.contentBounds,
      this.floatingSidebarPointerRect()
    )
  }

  private pollTabDrag(): void {
    const state = this.tabDragState
    const win = this.mainWin
    if (!state) return
    if (!win || win.isDestroyed() || Date.now() - state.startedAt > 30_000) {
      this.cancelTabDrag()
      return
    }
    const store = storeManager.get()
    if (!store.tabs.some((t) => t.id === state.tabId)) {
      this.cancelTabDrag()
      return
    }
    const point = this.tabDragCursorPoint()
    if (!point) {
      this.cancelTabDrag()
      return
    }
    // Hit-test the page, tab strip and floating sidebar overlay afresh every
    // tick: the sidebar rect moves with its reveal/collapse animation, and a
    // pointer that re-enters it clears any pending or armed split preview.
    const candidate = tabSplitDropZone(
      point.relX,
      point.relY,
      this.contentBounds,
      this.floatingSidebarPointerRect()
    )
    const now = Date.now()
    if (candidate !== state.candidate) {
      state.candidate = candidate
      state.candidateSince = now
    }
    // Require a short dwell so merely crossing an edge on the way somewhere
    // else doesn't flash (or commit) a split.
    let armed: 'left' | 'right' | null = state.side
    if (candidate && now - state.candidateSince >= TAB_SPLIT_DWELL_MS) {
      armed = candidate
    } else if (!candidate) {
      armed = null
    }
    if (armed !== state.side) {
      state.side = armed
      this.emitShellEvent('lenore:tab-drag-hover', armed)
    }
  }

  /** Leaves HTML fullscreen when a split is opened while a page is fullscreen. */
  private leaveHtmlFullscreenIfOther(activeTabId: string | null): void {
    if (this.htmlFullscreenTabId && this.htmlFullscreenTabId !== activeTabId) {
      this.leaveHtmlFullscreen()
    }
  }

  /** Turns split view off; the focused tab stays open at full width. */
  closeSplit(): void {
    const store = storeManager.get()
    if (!store.splitTabs) return
    store.splitTabs = null
    const focusedId = store.activeTabId
    const done = (): void => {
      this.syncVisibleViews()
      storeManager.scheduleSave()
      this.broadcastSnapshot()
    }
    if (focusedId) void this.wakeTab(focusedId).then(done)
    else done()
  }

  /**
   * Swaps the left and right panes. Focus follows the tab, not the pane, so
   * `activeTabId` stays on whichever tab was focused and simply moves to the
   * other side. No-op when split view is off.
   */
  swapSplit(): void {
    const store = storeManager.get()
    const pair = this.getSplitPair()
    if (!pair) return
    store.splitTabs = [pair[1].id, pair[0].id]
    this.syncVisibleViews()
    // Focus follows the tab, not the pane: after the views trade sides the
    // active tab's view must still own keyboard focus.
    this.focusActiveSplitView(store.activeTabId)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /** Keyboard/header toggle: opens a split with the last-used tab, or closes one. */
  async toggleSplit(): Promise<void> {
    const store = storeManager.get()
    if (this.getSplitPair()) {
      this.closeSplit()
      return
    }
    this.closeExtensionPopup(false)
    if (this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
    if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
    if (this.downloadsPopupState.isOpen) this.closeDownloadsPopup(false)
    const activeId = store.activeTabId
    const active = activeId ? store.tabs.find((t) => t.id === activeId) : null
    if (!active) {
      // Nothing focused: start a split with two fresh homepage tabs.
      const first = await this.createTab({ tier: 'today', activate: true })
      const second = await this.createTab({ tier: 'today', activate: false })
      await this.splitWithTab(second.id)
      return
    }
    // Most recently used other tab in this Space (or a Favorite).
    const candidate = store.tabs
      .filter(
        (t) =>
          t.id !== active.id && (t.tier === 'favorite' || t.spaceId === store.activeSpaceId)
      )
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0]
    if (candidate) {
      await this.splitWithTab(candidate.id)
      return
    }
    // Only one tab open: give the new tab the right pane.
    const created = await this.createTab({ tier: 'today', activate: false })
    await this.splitWithTab(created.id)
  }

  /**
   * Divider drag for split view. Page views are native children above the
   * shell DOM, so the shell loses pointer events as soon as the cursor enters
   * a pane; the main process follows the OS cursor instead until mouseup
   * (reported by the shell or a page preload) or until it leaves the window.
   */
  beginSplitDrag(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    if (!storeManager.get().splitTabs) return
    if (this.splitDragTimer) return
    this.splitDragTimer = setInterval(() => this.pollSplitDrag(), 24)
    this.splitDragTimer.unref?.()
  }

  endSplitDrag(): void {
    if (this.splitDragTimer) {
      clearInterval(this.splitDragTimer)
      this.splitDragTimer = null
    }
  }

  private pollSplitDrag(): void {
    const win = this.mainWin
    if (!win || win.isDestroyed()) {
      this.endSplitDrag()
      return
    }
    const cursor = screen.getCursorScreenPoint()
    const winBounds = win.getBounds()
    if (
      cursor.x < winBounds.x ||
      cursor.y < winBounds.y ||
      cursor.x >= winBounds.x + winBounds.width ||
      cursor.y >= winBounds.y + winBounds.height
    ) {
      this.endSplitDrag()
      return
    }
    const contentOrigin = win.getContentBounds()
    const gap = BrowserEngine.SPLIT_GAP
    const usable = this.contentBounds.width - gap
    if (usable <= 0) return
    // Keep the divider centred under the cursor.
    const raw = (cursor.x - contentOrigin.x - this.contentBounds.x - gap / 2) / usable
    const ratio = Math.round(Math.max(0.2, Math.min(0.8, raw)) * 1000) / 1000
    const store = storeManager.get()
    if (Math.abs(ratio - (store.settings.splitRatio ?? 0.5)) < 0.002) return
    store.settings.splitRatio = ratio
    this.syncVisibleViews()
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  setContentBounds(bounds: Rectangle): void {
    // The renderer reports the chrome viewport, which changes while a video is
    // fullscreen. The window flips to fullscreen just before the page emits
    // enter-html-full-screen, so ignore updates whenever the window is
    // fullscreen too, otherwise the windowed layout is overwritten.
    if (this.htmlFullscreenTabId) return
    if (this.mainWin && !this.mainWin.isDestroyed() && this.mainWin.isFullScreen()) return
    this.contentBounds = {
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(0, Math.round(bounds.y)),
      width: Math.max(200, Math.round(bounds.width)),
      height: Math.max(150, Math.round(bounds.height))
    }
    this.syncVisibleViews()
  }

  setOverlayOpen(open: boolean): void {
    const wasPopupOpen = this.extensionPopupState.isOpen
    if (open && wasPopupOpen) this.closeExtensionPopup(false)
    if (open && this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
    if (open && this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
    if (open && this.downloadsPopupState.isOpen) this.closeDownloadsPopup(false)
    // A modal scrim covers the chrome: tuck the tab / tab-group menu overlay
    // away (no focus restore — the modal owns focus) so it cannot float over it.
    if (open && this.tabGroupMenuState) this.closeTabGroupMenu(false)
    // A modal covers the rail; drop any docked rail flyout (and let the shell
    // clear its popover state) before the page views go away.
    if (open) this.dismissDockedSidebarFlyout()
    // The shelf hovers above the page; a modal scrim covers it, so tuck it away.
    if (open) this.dismissNotchShelf()
    this.overlayOpen = open
    if (open && this.mainWin && !this.mainWin.isDestroyed()) {
      // The floating sidebar overlay or an extension popup may hold keyboard
      // focus; hand it back to the shell so modal inputs receive keystrokes.
      this.mainWin.webContents.focus()
    }
    this.syncVisibleViews()
    if (open && wasPopupOpen) this.broadcastSnapshot()
  }

  /**
   * Shell → main: a DOM menu is open over the page area (`true`) or closed
   * (`false`). The renderer only reports `true` when the menu rectangle really
   * intersects the page viewport, so menus that live inside the sidebar column
   * leave the page untouched.
   */
  setShellPopupOpen(open: boolean): void {
    const next = Boolean(open)
    if (this.shellPopupOpen === next) return
    this.shellPopupOpen = next
    if (next) {
      // Views layered above the shell would cover the menu (and clicks meant
      // for it), so fold them away like a modal does.
      if (this.extensionPopupState.isOpen) this.closeExtensionPopup(false)
      if (this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
      if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
      if (this.downloadsPopupState.isOpen) this.closeDownloadsPopup(false)
      this.dismissDockedSidebarFlyout()
      this.dismissNotchShelf()
      if (this.mainWin && !this.mainWin.isDestroyed()) this.mainWin.webContents.focus()
    }
    this.syncVisibleViews()
  }

  private syncVisibleViews(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const store = storeManager.get()

    if (this.htmlFullscreenTabId) {
      const fullscreenEntry = this.views.get(this.htmlFullscreenTabId)
      if (fullscreenEntry) {
        const [width, height] = this.mainWin.getContentSize()
        const fullBounds: Rectangle = { x: 0, y: 0, width, height }
        for (const [tabId, entry] of this.views.entries()) {
          if (tabId === this.htmlFullscreenTabId) {
            entry.view.setBounds(fullBounds)
            entry.view.setVisible(true)
            if (!this.mainWin.contentView.children.includes(entry.view)) {
              this.mainWin.contentView.addChildView(entry.view)
            }
          } else {
            if (this.mainWin.contentView.children.includes(entry.view)) {
              this.mainWin.contentView.removeChildView(entry.view)
            }
            entry.view.setVisible(false)
          }
        }
        this.drmOptInView?.setVisible(false)
        // Attach / raise the top-centre exit button above the fullscreen page.
        this.syncFullscreenExitOverlay(true)
        this.syncFloatingSidebar()
        this.syncDockedSidebarFlyout()
        this.notifyAutofillLayout()
        return
      }
      // The fullscreen tab was closed/hibernated; fall through and restore.
      this.htmlFullscreenTabId = null
    }

    const activeTab = store.tabs.find((t) => t.id === store.activeTabId)
    const hideAll = this.overlayOpen || this.shellPopupOpen
    const splitPair = hideAll ? null : this.getSplitPair()
    // Native page views: one per pane in split view, otherwise the active tab.
    const panes: Array<{ tabId: string; bounds: Rectangle }> = []
    if (!hideAll) {
      if (splitPair) {
        const [leftRect, rightRect] = this.splitRects(this.contentBounds)
        panes.push({ tabId: splitPair[0].id, bounds: leftRect })
        panes.push({ tabId: splitPair[1].id, bounds: rightRect })
      } else if (activeTab && !activeTab.easelId && !isHomeUrl(activeTab.url)) {
        panes.push({ tabId: activeTab.id, bounds: this.contentBounds })
      }
    }

    // Attach/raise the visible pane views first with their final bounds already
    // applied, so dismissing Settings / Theme Studio (or switching tabs) paints
    // the page in one step instead of flashing during the update.
    const visiblePaneIds = new Set<string>()
    for (const pane of panes) {
      const entry = this.views.get(pane.tabId)
      if (!entry) continue
      visiblePaneIds.add(pane.tabId)
      entry.view.setBounds(pane.bounds)
      entry.view.setVisible(true)
      if (!this.mainWin.contentView.children.includes(entry.view)) {
        this.mainWin.contentView.addChildView(entry.view)
      }
    }
    // Detach hidden page views from the compositor, symmetric with the
    // add-if-missing above. The view objects stay alive (background-throttled)
    // until the sleep timer/cap hibernates them, but hidden tabs and other
    // Spaces stop costing compositor/GPU work while covered or inactive.
    for (const [tabId, entry] of this.views.entries()) {
      if (visiblePaneIds.has(tabId)) continue
      if (this.mainWin.contentView.children.includes(entry.view)) {
        this.mainWin.contentView.removeChildView(entry.view)
      }
      entry.view.setVisible(false)
    }

    if (this.extensionPopupState.isOpen && this.extensionPopupView) {
      this.layoutExtensionPopup()
    }
    if (this.shieldsPopupState.isOpen && this.shieldsPopupView) {
      if (this.overlayOpen) {
        this.shieldsPopupView.setVisible(false)
      } else {
        this.layoutShieldsPopup()
      }
    }
    if (this.extensionsMenuState.isOpen && this.extensionsMenuView) {
      if (this.overlayOpen) {
        this.extensionsMenuView.setVisible(false)
      } else {
        this.layoutExtensionsMenu()
      }
    }
    if (this.downloadsPopupState.isOpen && this.downloadsPopupView) {
      if (this.overlayOpen) {
        this.downloadsPopupView.setVisible(false)
      } else {
        this.layoutDownloadsPopup()
      }
    }
    if (this.findBarView) {
      if (!this.findBarOpen || this.overlayOpen) {
        this.findBarView.setVisible(false)
      } else {
        this.layoutFindBar()
      }
    }
    this.syncFullscreenExitOverlay(false)
    this.syncFloatingSidebar()
    this.syncDockedSidebarFlyout()
    this.raiseExtensionsMenu()
    this.raiseFindBar()
    this.syncDrmOptInCard()
    this.raiseDrmOptInCard()
    this.notifyAutofillLayout()
  }

  private handleWindowResize = (): void => {
    if (this.extensionPopupState.isOpen) {
      this.layoutExtensionPopup()
      this.scheduleExtensionPopupBroadcast()
    }
    if (this.shieldsPopupState.isOpen) {
      this.layoutShieldsPopup()
      this.broadcastSnapshot()
    }
    if (this.extensionsMenuState.isOpen) {
      this.layoutExtensionsMenu()
      this.broadcastSnapshot()
    }
    if (this.downloadsPopupState.isOpen) {
      this.layoutDownloadsPopup()
      this.broadcastSnapshot()
    }
    if (this.findBarOpen && this.findBarView) {
      if (this.overlayOpen) this.findBarView.setVisible(false)
      else this.layoutFindBar()
    }
    if (this.drmOptInState) this.syncDrmOptInCard()
    if (this.htmlFullscreenTabId) this.syncVisibleViews()
    this.syncFloatingSidebar()
    if (this.dockedFlyoutState) this.layoutDockedSidebarFlyout()
    if (this.tabGroupMenuState) this.layoutTabGroupMenu()
    this.syncMemorySampler()
    this.notifyAutofillLayout()
  }

  /** Restoring from minimized brings the sidebar (and its memory monitor) back. */
  private handleWindowRestore = (): void => {
    this.syncShellBackgroundThrottling()
    this.syncFloatingSidebar()
    this.syncMemorySampler()
    this.notifyAutofillLayout()
  }

  /** Minimizing does not need the shell to react; let Chromium throttle it. */
  private handleWindowMinimize = (): void => {
    this.syncShellBackgroundThrottling()
  }

  private handleWindowLeaveFullScreen = (): void => {
    if (this.htmlFullscreenTabId) {
      const tabId = this.htmlFullscreenTabId
      this.htmlFullscreenTabId = null
      const entry = this.views.get(tabId)
      if (entry && !entry.view.webContents.isDestroyed()) {
        void entry.view.webContents
          .executeJavaScript('document.exitFullscreen?.().catch(() => {})')
          .catch(() => {})
      }
    }
    this.syncVisibleViews()
  }

  private enterHtmlFullscreen(tabId: string): void {
    const store = storeManager.get()
    if (store.activeTabId !== tabId) {
      // A background tab must not take over the window.
      const entry = this.views.get(tabId)
      if (entry && !entry.view.webContents.isDestroyed()) {
        void entry.view.webContents
          .executeJavaScript('document.exitFullscreen?.().catch(() => {})')
          .catch(() => {})
      }
      return
    }
    if (this.htmlFullscreenTabId === tabId) return
    this.closeExtensionPopup(false)
    this.htmlFullscreenTabId = tabId
    this.syncVisibleViews()
  }

  private leaveHtmlFullscreen(tabId?: string): void {
    if (!this.htmlFullscreenTabId) return
    if (tabId && this.htmlFullscreenTabId !== tabId) return
    this.htmlFullscreenTabId = null
    if (this.mainWin && !this.mainWin.isDestroyed() && this.mainWin.isFullScreen()) {
      this.mainWin.setFullScreen(false)
    }
    this.syncVisibleViews()
  }

  /**
   * Exits HTML fullscreen: asks the page to leave fullscreen, flips the window
   * back and restores the shell layout (which also tears down the fullscreen
   * exit overlay). Shared by the Escape shortcut and the top-centre exit
   * button, which reaches this through the existing overlay-to-main relay
   * (`lenore:floating-sidebar-action` -> EXIT_FULLSCREEN_ACTION). Returns true
   * when a fullscreen page was actually exited.
   */
  exitHtmlFullscreen(): boolean {
    if (this.htmlFullscreenTabId) {
      const entry = this.views.get(this.htmlFullscreenTabId)
      if (entry && !entry.view.webContents.isDestroyed()) {
        void entry.view.webContents
          .executeJavaScript('document.exitFullscreen?.().catch(() => {})')
          .catch(() => {})
      }
      this.leaveHtmlFullscreen()
      return true
    }
    if (this.peekHtmlFullscreen) {
      this.peekHtmlFullscreen = false
      if (this.peekView && !this.peekView.webContents.isDestroyed()) {
        void this.peekView.webContents
          .executeJavaScript('document.exitFullscreen?.().catch(() => {})')
          .catch(() => {})
      }
      if (this.peekWindow && !this.peekWindow.isDestroyed() && this.peekWindow.isFullScreen()) {
        this.peekWindow.setFullScreen(false)
      }
      this.layoutPeekView()
      return true
    }
    return false
  }

  /**
   * Escape from the page or the shell. When a video is fullscreen we exit it
   * explicitly so the player cannot swallow the key and strand the user in an
   * OS-fullscreen window with the chrome viewport still letterboxed.
   */
  handleEscape(): void {
    if (this.exitHtmlFullscreen()) return
    if (this.findBarOpen) {
      this.closeFindBar()
      return
    }
    if (this.downloadsPopupState.isOpen) {
      this.closeDownloadsPopup()
      return
    }
    if (this.extensionsMenuState.isOpen) {
      this.closeExtensionsMenu()
      return
    }
    if (this.shieldsPopupState.isOpen) {
      this.closeShieldsPopup()
      return
    }
    if (this.extensionPopupState.isOpen) {
      this.closeExtensionPopup()
      return
    }
    for (const entry of this.lenoreMiniWindows.values()) {
      if (!entry.htmlFullscreen) continue
      entry.htmlFullscreen = false
      if (!entry.view.webContents.isDestroyed()) {
        void entry.view.webContents
          .executeJavaScript('document.exitFullscreen?.().catch(() => {})')
          .catch(() => {})
      }
      if (!entry.win.isDestroyed() && entry.win.isFullScreen()) {
        entry.win.setFullScreen(false)
      }
      return
    }
    this.emitShellEvent('lenore:shortcut', 'escape')
  }

  private normalizeUrl(input: string): string {
    // Only plausible hosts (explicit scheme, localhost, IP literal, or a
    // hostname with a real alphabetic/punycode TLD) become URLs; dotted free
    // text such as "speedmeter3.1" or "batman2.1" goes to the search engine.
    return normalizeUrlInput(input, storeManager.get().settings.searchEngineUrl)
  }

  /** Default-engine search URL for free text (never treats the text as a domain). */
  private searchUrlFor(query: string): string {
    const template = storeManager.get().settings.searchEngineUrl || 'https://duckduckgo.com/?q=%s'
    return template.replace('%s', encodeURIComponent(query))
  }

  /**
   * Takes ownership of a hidden window created for a window.open()/form POST
   * that a plain tab load cannot replay. If the hidden window commits a real
   * page it is promoted to a normal Lenore tab; if the response is a file
   * download, will-download fires on the Space's session as usual and the
   * hidden window is simply closed.
   */
  private adoptWindowOpenProbe(child: BrowserWindow, _requestedUrl: string): void {
    const wc = child.webContents
    this.windowOpenProbes.add(child)
    let settled = false
    let timer: NodeJS.Timeout | null = null
    const cleanup = (): void => {
      if (timer) clearTimeout(timer)
      timer = null
      this.windowOpenProbes.delete(child)
    }
    const closeChild = (): void => {
      cleanup()
      if (!child.isDestroyed()) {
        try {
          child.destroy()
        } catch {
          // already gone
        }
      }
    }
    const promote = (url: string): void => {
      if (settled) return
      settled = true
      closeChild()
      if (/^https?:\/\//i.test(url)) {
        void this.createTab({ url, tier: 'today', activate: true }).catch(() => undefined)
      }
    }
    child.once('closed', cleanup)
    wc.on('did-navigate', (_e, url) => {
      if (url && url !== 'about:blank') promote(url)
    })
    // Safety net: never leave an invisible window around if the popup only
    // existed to start a download (or did nothing at all).
    timer = setTimeout(() => {
      if (!settled) {
        settled = true
        closeChild()
      }
    }, 6000)
    timer.unref?.()
  }

  private pushPendingWindowOpen(wcId: number, kind: 'popup' | 'probe'): void {
    const queue = this.pendingWindowOpens.get(wcId) ?? []
    queue.push(kind)
    this.pendingWindowOpens.set(wcId, queue)
  }

  private takePendingWindowOpen(wcId: number): 'popup' | 'probe' | null {
    const queue = this.pendingWindowOpens.get(wcId)
    if (!queue || queue.length === 0) return null
    const kind = queue.shift() ?? null
    if (queue.length === 0) this.pendingWindowOpens.delete(wcId)
    return kind
  }

  private pagePopupWindowOptions(
    ses: Session,
    bounds: PopupWindowBounds
  ): BrowserWindowConstructorOptions {
    const options: BrowserWindowConstructorOptions = {
      show: true,
      width: bounds.width,
      height: bounds.height,
      minWidth: 320,
      minHeight: 320,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        session: ses,
        preload: this.googleSignInPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    }
    if (typeof bounds.x === 'number') options.x = bounds.x
    if (typeof bounds.y === 'number') options.y = bounds.y
    return options
  }

  private hiddenWindowOpenProbeOptions(ses: Session): BrowserWindowConstructorOptions {
    return {
      show: false,
      width: 480,
      height: 640,
      webPreferences: {
        session: ses,
        preload: this.googleSignInPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    }
  }

  /**
   * Sets up a native child window allowed for an OAuth / GIS / popup-feature
   * window.open(). It stays in the opener's Space session partition, so uBlock
   * Origin, header hygiene, third-party cookie blocking and the Google
   * sign-in UA / Sec-CH-UA* rewrite apply to every document it loads, and
   * window.opener / postMessage / window.closed work natively while the page
   * runs sandboxed with context isolation and no Node integration.
   */
  private setupPagePopupWindow(child: BrowserWindow, ses: Session, partition: string): void {
    const wc = child.webContents
    const wcId = wc.id
    // Bind the `page` sender role so the minimal identity preload's
    // synchronous shield-frame-config IPC is answered (Google sign-in
    // navigator.userAgentData / window.chrome compat); unbound senders are
    // rejected as `unknown`.
    registerSenderRole(wc, 'page')
    this.pagePopupWindows.add(child)
    const forget = (): void => {
      this.pagePopupWindows.delete(child)
      this.pendingWindowOpens.delete(wcId)
    }
    child.once('closed', forget)
    wc.once('destroyed', forget)
    // Nested window.open() from a popup follows the same policy: native
    // popups stay child windows, ordinary http(s) targets open as tabs.
    wc.setWindowOpenHandler((details) => {
      const plan = planPageWindowOpen(details)
      if (plan.kind === 'native-popup') {
        this.pushPendingWindowOpen(wcId, 'popup')
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.pagePopupWindowOptions(ses, plan.bounds)
        }
      }
      if (plan.kind === 'hidden-probe') {
        this.pushPendingWindowOpen(wcId, 'probe')
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.hiddenWindowOpenProbeOptions(ses)
        }
      }
      const nextUrl = details.url || ''
      const meta = shieldManager.getMeta(wcId)
      const stripped = meta
        ? shieldManager.stripTrackers(nextUrl, meta.partition)
        : shieldManager.stripTrackers(nextUrl, partition)
      if (stripped.strippedParams.length > 0) {
        shieldManager.noteStrippedParams(null, stripped.strippedParams)
      }
      void this.createTab({ url: stripped.url, tier: 'today', activate: true })
      return { action: 'deny' }
    })
    wc.on('did-create-window', (nested, details) => {
      const kind = this.takePendingWindowOpen(wcId)
      if (kind === 'popup') this.setupPagePopupWindow(nested, ses, partition)
      else this.adoptWindowOpenProbe(nested, details.url)
    })
  }

  /**
   * Native right-click menu for a page view. New tabs and searches open in the
   * active Space through the normal createTab pipeline (tracking-parameter
   * stripping, HTTPS upgrade and Space isolation still apply).
   */
  private attachContextMenu(wc: WebContents, getWindow: () => BrowserWindow | null): void {
    attachPageContextMenu(
      wc,
      {
        openInNewTab: (url) => {
          void this.createTab({ url, tier: 'today', activate: true })
        },
        searchInNewTab: (query) => {
          if (!query) return
          void this.createTab({ url: this.searchUrlFor(query), tier: 'today', activate: true })
        },
        saveAs: (url) => {
          this.forceSaveDialogUrls.add(url)
          try {
            wc.downloadURL(url)
          } catch (err) {
            this.forceSaveDialogUrls.delete(url)
            const message = err instanceof Error ? err.message : String(err)
            this.notifyDownloadProblem(`Could not start saving the image (${message}).`)
          }
        },
        // "Add page / Pin link to Case Files": drop a webpage or link card into
        // the active Space's Case Files board (active folder if one is open).
        pinToEasel: (input) => {
          this.pinUrlToEasel(storeManager.get().activeSpaceId, input)
        }
      },
      getWindow
    )
  }

  private recordHistory(spaceId: string, rawUrl: string, title: string, favicon?: string): void {
    // Ephemeral Spaces keep no history at all.
    if (this.isEphemeralSpaceId(spaceId)) return
    // History always stores the cleaned URL (tracking parameters removed).
    const url = stripTrackingParams(rawUrl, true).url
    if (!url || url.startsWith('lenore://') || url.startsWith('chrome-extension://') || url === 'about:blank') {
      return
    }
    const store = storeManager.get()
    const existing = store.history.find((h) => h.spaceId === spaceId && h.url === url)
    if (existing) {
      existing.title = title || existing.title
      existing.favicon = favicon || existing.favicon
      existing.visitedAt = Date.now()
      existing.visitCount += 1
      // Keep the list ordered newest-first so revisits move back to the top.
      const idx = store.history.indexOf(existing)
      if (idx > 0) {
        store.history.splice(idx, 1)
        store.history.unshift(existing)
      }
    } else {
      store.history.unshift({
        id: randomUUID(),
        spaceId,
        url,
        title: title || url,
        favicon,
        visitedAt: Date.now(),
        visitCount: 1
      })
      if (store.history.length > 600) {
        store.history.length = 600
      }
    }
    storeManager.scheduleSave()
  }

  private async createWebViewForTab(tab: BrowserTab, space: Space): Promise<WebContentsView> {
    const ses = await this.ensureSpaceSession(space)
    const partition = this.partitionForSpace(space)
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: this.webViewPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        // Also run the sandboxed preload in iframes (fingerprinting guard only).
        nodeIntegrationInSubFrames: true,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    // Start a new view on the UI-matched base in dark mode so an Auto/Light
    // website cannot flash white before its first frame; light UI keeps the
    // normal Chromium base. The real website base is restored once the page
    // paints, so transparent pages still use the normal UA canvas.
    const websiteTheme = normalizeWebsiteTheme(storeManager.get().settings.websiteTheme)
    const finalBackground = websiteViewBackground(websiteTheme)
    const initialBackground = prepaintWebsiteViewBackground(this.isLightUiMode(), websiteTheme)
    view.setBackgroundColor(initialBackground)

    const wc = view.webContents
    if (initialBackground !== finalBackground) this.pendingViewBackgrounds.add(wc.id)
    // SEC-01: sandboxed page view running the webview preload.
    registerSenderRole(wc, 'page')
    // App-wide WebRTC IP handling policy (local/LAN candidates hidden).
    applyWebRtcPolicy(wc, isWebRtcLeakProtectionOn())
    // Forced Light/Dark: inject the `color-scheme` hint for this page view and
    // forget its tracking entries once the view goes away.
    this.applyWebsiteThemeToWebContents(wc)
    const wcId = wc.id
    wc.once('destroyed', () => {
      this.pendingViewBackgrounds.delete(wcId)
      this.websiteThemeCssKeys.delete(wcId)
      this.websiteThemeCssGen.delete(wcId)
      this.pendingWindowOpens.delete(wcId)
    })

    // Clicking the page while an extension popup or the Shields popover is
    // open dismisses it first (like Chrome/Edge), then the click proceeds to
    // the page. Only press/wheel events count: 'before-mouse-event' also fires
    // for pointer movement, which must not dismiss the popup.
    // Live keyboard shortcuts for a focused page view, resolved through the
    // shared registry/preset/overrides. before-input-event runs ahead of the
    // page and its preload; consumed keys never reach page scripts. Modifier
    // key state is mirrored for link-click modifiers (Peek / Split View).
    wc.on('before-input-event', (event, input) => {
      this.noteLinkModifierInput(input)
      if (input.type !== 'keyDown' || this.shortcutRecording) return
      if (
        this.runShortcutFromInput({
          key: input.key,
          control: input.control,
          meta: input.meta,
          alt: input.alt,
          shift: input.shift
        })
      ) {
        event.preventDefault()
      }
    })

    wc.on('before-mouse-event', (_event, mouse) => {
      // Remember the exact modifier set on a left press so link clicks can be
      // classified (Peek / Split / normal) without trusting page scripts.
      if (mouse.type === 'mouseDown' && mouse.button === 'left') {
        const mods = new Set(mouse.modifiers || [])
        const held = this.heldLinkModifierKeys
        const heldFresh = this.heldLinkModifierKeysFresh()
        const modifier = linkModifierFromMouseEvent({
          control:
            mods.has('control') || mods.has('ctrl') || (heldFresh && held.control),
          meta:
            mods.has('meta') ||
            mods.has('command') ||
            mods.has('cmd') ||
            (heldFresh && held.meta),
          alt: mods.has('alt') || (heldFresh && held.alt),
          shift: mods.has('shift') || (heldFresh && held.shift)
        })
        this.lastLinkMouse.set(wc.id, { modifier, at: Date.now() })
        if (this.lastLinkMouse.size > 64) {
          const cutoff = Date.now() - BrowserEngine.LINK_MOUSE_TTL_MS
          for (const [id, entry] of this.lastLinkMouse) {
            if (entry.at < cutoff) this.lastLinkMouse.delete(id)
          }
        }
      }
      // A docked rail hover tooltip floats over the page view: any pointer
      // activity that lands on the page means the pointer left the rail.
      if (this.dockedFlyoutState?.kind === 'tooltip') this.dismissDockedSidebarFlyout('tooltip')
      if (mouse.type !== 'mouseDown' && mouse.type !== 'mouseUp' && mouse.type !== 'mouseWheel') {
        return
      }
      if (this.extensionPopupState.isOpen) this.closeExtensionPopup()
      if (this.shieldsPopupState.isOpen) this.closeShieldsPopup()
      if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu()
      if (this.downloadsPopupState.isOpen) this.closeDownloadsPopup()
      if (this.dockedFlyoutState) this.dismissDockedSidebarFlyout()
    })

    // Native right-click menu (Electron has no default one).
    this.attachContextMenu(wc, () => this.mainWin)

    wc.on('enter-html-full-screen', () => this.enterHtmlFullscreen(tab.id))
    wc.on('leave-html-full-screen', () => this.leaveHtmlFullscreen(tab.id))

    // New windows open in a Lenore tab: strip tracking parameters before the
    // URL is stored or loaded (the new tab's loadTabUrl handles HTTPS). Two
    // kinds of window.open() a plain tab load cannot replay — form POSTs
    // (postBody) and non-http targets (about:blank / blob: / data: popups that
    // then navigate to a file) — run in a short-lived hidden window inside the
    // same Space session, so a download response still reaches the session's
    // will-download handler instead of being denied and dropped.
    wc.setWindowOpenHandler((details) => {
      const url = details.url || ''
      const plan = planPageWindowOpen(details)
      if (plan.kind === 'native-popup') {
        // OAuth / GIS / popup-feature window.open(): a real child window in
        // the same Space session keeps window.opener, postMessage and
        // window.close() working (a detached tab would leave opener null).
        this.pushPendingWindowOpen(wc.id, 'popup')
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.pagePopupWindowOptions(ses, plan.bounds)
        }
      }
      if (plan.kind === 'hidden-probe') {
        this.pushPendingWindowOpen(wc.id, 'probe')
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.hiddenWindowOpenProbeOptions(ses)
        }
      }
      // Modifier-clicked target=_blank / window.open links follow the same
      // Peek / Split View rules as ordinary link clicks.
      if (this.consumeLinkModifierNavigation(wc, url)) return { action: 'deny' }
      const meta = shieldManager.getMeta(wc.id)
      const stripped = meta ? shieldManager.stripTrackers(url, meta.partition) : { url, strippedParams: [] }
      if (stripped.strippedParams.length > 0) {
        shieldManager.noteStrippedParams(null, stripped.strippedParams)
      }
      void this.createTab({ url: stripped.url, tier: 'today', activate: true })
      return { action: 'deny' }
    })
    wc.on('did-create-window', (child, details) => {
      const kind = this.takePendingWindowOpen(wc.id)
      if (kind === 'popup') this.setupPagePopupWindow(child, ses, partition)
      else this.adoptWindowOpenProbe(child, details.url)
    })

    wc.on('did-start-loading', () => {
      // Only main-frame navigations drive the tab's loading state. Electron's
      // did-start-loading / did-stop-loading also fire for subframes and
      // iframes (ads, embeds, SPA test frames), which used to flip the shell's
      // URL bar spinner and broadcast a snapshot on every iframe load.
      if (wc.isLoadingMainFrame()) {
        const t = storeManager.get().tabs.find((x) => x.id === tab.id)
        if (t && (!t.isLoading || t.isSleeping)) {
          t.isLoading = true
          t.isSleeping = false
          this.broadcastSnapshot()
        }
      }
      this.bumpShieldPollGrace()
    })

    wc.on('did-stop-loading', () => {
      const t = storeManager.get().tabs.find((x) => x.id === tab.id)
      if (t) {
        const back = wc.canGoBack()
        const forward = wc.canGoForward()
        const changed = t.isLoading || t.canGoBack !== back || t.canGoForward !== forward
        t.isLoading = false
        t.canGoBack = back
        t.canGoForward = forward
        // Subframe stop events arrive with nothing changed: skip the
        // snapshot broadcast so the shell header does not re-render.
        if (changed) this.broadcastSnapshot()
      }
      this.bumpShieldPollGrace()
    })

    wc.on('did-finish-load', () => {
      void applyBoostsToWebContents(wc, storeManager.get().boosts)
      this.refreshShieldsForWebContents(wc, tab.id)
    })

    // Find in page results for this tab (only while its Find bar is open).
    wc.on('found-in-page', (_event, result) => {
      if (!this.findBarOpen || this.findBarTabId !== tab.id) return
      // Drop late results from a superseded query ("a" arriving after "ab").
      if (this.findBarRequestId && result.requestId !== this.findBarRequestId) return
      const matches = Math.max(0, result.matches || 0)
      this.findBarTotal = matches
      this.findBarActive =
        matches > 0 ? Math.min(Math.max(1, result.activeMatchOrdinal || 1), matches) : 0
      this.pushFindState()
    })

    // Lenore Shields: HTTPS-first navigation upgrade + one-shot http fallback.
    // External http(s) navigations also wait on the shared uBlock readiness
    // gate (fail-closed); internal/local URLs bypass it.
    wc.on('will-navigate', (event, navUrl) => {
      if (this.consumeLinkModifierNavigation(wc, navUrl, event)) return
      this.guardExternalNavigation(wc, navUrl, event, 'navigate')
    })
    wc.on('will-redirect', (event, navUrl, _isInPlace, isMainFrame) => {
      if (isMainFrame) this.guardExternalNavigation(wc, navUrl, event, 'redirect')
    })
    wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return
      // ERR_ABORTED (-3) means the navigation was superseded or stopped by the
      // user; that must not trigger the plain-http fallback or an interstitial.
      if (errorCode === -3) return
      // Certificate failures (ERR_CERT_*, -200..-219): fail closed, never
      // downgrade to plain http, and replace Chromium's blank fail page with
      // the readable Lenore interstitial (Go back to safety / Proceed unsafe).
      if ((errorCode <= -200 && errorCode >= -219) || /^ERR_CERT_/.test(errorDescription || '')) {
        this.showCertInterstitial(tab.id, wc, validatedURL, errorDescription || 'ERR_CERT_INVALID')
        return
      }
      // HTTPS-first: one-shot fallback to the original plain-http address.
      // Certificate failures already returned above and never downgrade.
      const fb = this.httpsFallback.get(wc.id)
      if (fb && this.sameUrl(validatedURL, fb.httpsUrl)) {
        this.httpsFallback.delete(wc.id)
        shieldManager.setTopUrl(wc.id, fb.httpUrl)
        void wc.loadURL(fb.httpUrl).catch(() => {
          // ignore aborted fallback navigation
        })
        return
      }
      // Any other main-frame failure (DNS, refused, offline, timeout, blocked)
      // would leave Electron's blank fail canvas: show the readable Lenore
      // error page instead. The tab keeps the attempted URL.
      if (/^https?:\/\//i.test(validatedURL || '')) {
        this.showLoadErrorInterstitial(
          tab.id,
          wc,
          validatedURL,
          errorCode,
          errorDescription || 'ERR_FAILED'
        )
      }
    })

    // A new document in the tab replaces whatever was playing there.
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        this.dropMediaForWebContents(wc.id)
        // A new document invalidates any Find session on this tab: close the
        // bar so a stale "3/9" can never linger over different content.
        if (this.findBarOpen && this.findBarTabId === tab.id) this.closeFindBar(false)
        const fb = this.httpsFallback.get(wc.id)
        if (!this.sameUrl(details.url, fb?.httpsUrl || '')) {
          shieldManager.resetPageStats(wc.id)
          shieldManager.setTopUrl(wc.id, details.url)
        }
        // Tell uBlock Origin a new main-frame navigation is starting
        // (webNavigation.onBeforeNavigate): its scriptlet engine registers the
        // hostname now so the commit below can inject the scriptlet code.
        shieldManager.noteTabStart(wc.id, details.url)
        // Best-effort: put the destination's no-scripting switch in place
        // before its response headers reach uBO's CSP hook (link clicks,
        // redirects, script navigations). The did-navigate commit below
        // verifies it and reloads once if this arrived too late.
        void shieldManager.prepareForNavigation(wc.id, details.url).catch(() => undefined)
        if (this.shieldsPopupState.isOpen) this.scheduleStatsBroadcast()
        try {
          this.autofillObserver?.onNavigationStart?.(tab.id, wc.id, details.url)
        } catch {
          // observer errors must never break navigation
        }
      }
    })
    wc.once('destroyed', () => {
      this.dropMediaForWebContents(wc.id)
      this.lastLinkMouse.delete(wc.id)
      this.httpsFallback.delete(wc.id)
      this.certInterstitials.delete(wc.id)
      this.certHistoryCleanup.delete(wc.id)
      this.interstitialShownAt.delete(wc.id)
      if (this.findBarTabId === tab.id) this.closeFindBar(false)
      shieldManager.noteTabClosed(wc.id)
      shieldManager.unregisterWebContents(wc.id)
    })

    // Split view: clicking into a pane focuses its tab so the toolbar (URL,
    // back/forward, Shields) follows the side the user is working in.
    wc.on('focus', () => {
      const s = storeManager.get()
      if (!s.splitTabs || !s.splitTabs.includes(tab.id)) return
      if (s.activeTabId === tab.id) return
      // Opening or re-laying-out a split natively focuses whichever pane view
      // was just attached, and that focus event can land a beat later. Ignore
      // it while the layout guard is active and hand focus back to the active
      // tab so the pane the user was working in stays focused.
      const guard = this.splitFocusGuard
      if (guard && guard.tabId === s.activeTabId && Date.now() < guard.until) {
        this.applySplitFocus(guard.tabId)
        return
      }
      s.activeTabId = tab.id
      const t = s.tabs.find((x) => x.id === tab.id)
      if (t) t.lastActiveAt = Date.now()
      storeManager.scheduleSave()
      this.broadcastSnapshot()
    })

    wc.on('did-navigate', (_e, navUrl) => {
      // Password-manager autofill: main-frame commit is a navigation/completion
      // signal. Interstitial documents (data: URLs) are reported too so the
      // controller can drop pending state; they never count as HTTPS completion.
      const autofillInterstitialDoc =
        navUrl.startsWith('data:') || this.certInterstitials.has(wc.id)
      if (!autofillInterstitialDoc) {
        this.interstitialShownAt.delete(wc.id)
        this.autofillPathQuery.set(tab.id, pathAndQueryOf(navUrl) ?? '')
      }
      try {
        this.autofillObserver?.onNavigationCommit?.(tab.id, wc.id, navUrl, false, true)
      } catch {
        // observer errors must never break navigation
      }
      // A new document committed: an activeTab grant is bound to the document
      // the user invoked the extension on, so drop it here.
      this.revokeExtActiveTabGrantsForTab(tab.id)
      // A document committed after Proceed / reload / Go back: drop the local
      // interstitial surface (and the failed https entry) from back/forward
      // history so the tab's history reads like a normal navigation.
      if (this.certHistoryCleanup.has(wc.id)) this.scrubCertHistory(wc)
      const interstitial = this.certInterstitials.get(wc.id)
      if (interstitial && navUrl === interstitial.dataUrl) {
        // The interstitial is a local surface: the tab keeps the failing https
        // address (URL bar, history) instead of the data: URL.
        const it = storeManager.get().tabs.find((x) => x.id === tab.id)
        if (it) {
          it.isLoading = false
          it.canGoBack = wc.canGoBack()
          it.canGoForward = wc.canGoForward()
          storeManager.scheduleSave()
          this.broadcastSnapshot()
        }
        this.bumpShieldPollGrace()
        return
      }
      if (interstitial) this.certInterstitials.delete(wc.id)
      const t = storeManager.get().tabs.find((x) => x.id === tab.id)
      if (t) {
        t.url = navUrl
        t.canGoBack = wc.canGoBack()
        t.canGoForward = wc.canGoForward()
        this.recordHistory(space.id, navUrl, t.title, t.favicon)
        storeManager.scheduleSave()
        this.broadcastSnapshot()
      }
      shieldManager.setTopUrl(wc.id, navUrl)
      // The main frame committed a new document: uBO gets webNavigation
      // onBeforeNavigate + onCommitted and rebuilds its tab context/page store.
      shieldManager.noteTabNavigation(wc.id, navUrl, 'commit', t?.title || '')
      // Guarantee that a "Block scripts" site did not run its first document
      // before uBO's no-scripting switch was in place (one cache-bypassing
      // reload at most; the push records readiness, so it cannot loop).
      this.ensureDocumentScriptPolicy(wc, tab.id, navUrl)
      const fb = this.httpsFallback.get(wc.id)
      if (fb && (this.sameUrl(navUrl, fb.httpsUrl) || this.sameUrl(navUrl, fb.httpUrl))) {
        this.httpsFallback.delete(wc.id)
      }
      this.scheduleStatsBroadcast()
      void applyBoostsToWebContents(wc, storeManager.get().boosts)
    })

    wc.on('did-navigate-in-page', (_e, navUrl, isMainFrame) => {
      if (this.certInterstitials.has(wc.id)) return
      // Subframe hash/history navigations (embeds, SPA widgets, test frames)
      // must never overwrite the tab's address or churn the shell snapshot.
      if (!isMainFrame) return
      const t = storeManager.get().tabs.find((x) => x.id === tab.id)
      if (t) {
        const back = wc.canGoBack()
        const forward = wc.canGoForward()
        const changed = t.url !== navUrl || t.canGoBack !== back || t.canGoForward !== forward
        t.url = navUrl
        t.canGoBack = back
        t.canGoForward = forward
        if (changed) this.broadcastSnapshot()
      }
      shieldManager.setTopUrl(wc.id, navUrl)
      shieldManager.noteTabNavigation(wc.id, navUrl, 'update', t?.title || '')
      const prevPathQuery =
        this.autofillPathQuery.get(tab.id) ?? pathAndQueryOf(t?.url || '') ?? ''
      const nextPathQuery = pathAndQueryOf(navUrl)
      const pathOrQueryChanged = nextPathQuery !== null && nextPathQuery !== prevPathQuery
      if (nextPathQuery !== null) this.autofillPathQuery.set(tab.id, nextPathQuery)
      try {
        this.autofillObserver?.onNavigationCommit?.(
          tab.id,
          wc.id,
          navUrl,
          true,
          pathOrQueryChanged
        )
      } catch {
        // observer errors must never break navigation
      }
      this.bumpShieldPollGrace()
      this.scheduleStatsBroadcast()
    })

    wc.on('page-title-updated', (_e, title) => {
      // Keep the failing address as the tab title while a certificate or
      // load-error interstitial is shown (a local surface, not the site's title).
      if (this.certInterstitials.has(wc.id)) return
      const t = storeManager.get().tabs.find((x) => x.id === tab.id)
      if (t) {
        t.title = title || t.url
        this.recordHistory(space.id, t.url, t.title, t.favicon)
        storeManager.scheduleSave()
        this.broadcastSnapshot()
      }
    })

    wc.on('page-favicon-updated', (_e, favicons) => {
      const t = storeManager.get().tabs.find((x) => x.id === tab.id)
      if (t && favicons.length > 0) {
        t.favicon = favicons[0]
        storeManager.scheduleSave()
        this.broadcastSnapshot()
      }
    })

    wc.on('media-started-playing', () => {
      const t = storeManager.get().tabs.find((x) => x.id === tab.id)
      if (t) {
        t.isAudioPlaying = true
        this.markMediaPlaying(wc.id, tab.id)
        this.broadcastSnapshot()
      }
    })

    wc.on('media-paused', () => {
      const t = storeManager.get().tabs.find((x) => x.id === tab.id)
      if (t) {
        t.isAudioPlaying = false
        this.markMediaPaused(wc.id, tab.id)
        this.broadcastSnapshot()
      }
    })

    wc.on('console-message', (details) => {
      const message = details.message || ''
      if (message.startsWith('__LENORE_ZAP__:')) {
        const selector = message.slice('__LENORE_ZAP__:'.length).trim()
        if (selector) {
          this.addZappedSelectorForUrl(wc.getURL(), selector)
        }
      } else if (message === '__LENORE_ZAP_EXIT__') {
        this.zapActive = false
        this.emitShellEvent('lenore:zap-state', false)
      }
    })

    this.views.set(tab.id, { tabId: tab.id, partition, view })
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.contentView.addChildView(view)
      // Keep the floating sidebar overlay and any open popover above freshly
      // appended page views (a new tab must never cover the Extensions menu).
      this.syncFloatingSidebar()
      this.raiseExtensionPopup()
      this.raiseExtensionsMenu()
      this.raiseFindBar()
    }

    const targetUrl = this.normalizeUrl(tab.url)
    // Register BEFORE the first load so the page preload can read its
    // fingerprinting config synchronously at document start.
    shieldManager.registerWebContents(wc.id, tab.id, partition, targetUrl)
    void this.loadTabUrl(wc, targetUrl).catch(() => {
      // ignore aborted navigation
    })

    return view
  }

  private sameUrl(a: string, b: string): boolean {
    if (!a || !b) return false
    try {
      return new URL(a).href === new URL(b).href
    } catch {
      return a === b
    }
  }

  /**
   * Page preload first-paint acknowledgement. Only the tab's main frame for its
   * current document may clear the temporary dark pre-paint base, so a late
   * signal from a superseded page cannot restore the website background early.
   */
  handleWebviewPagePainted(sender: WebContents, payload: unknown): void {
    if (!sender || sender.isDestroyed()) return
    if (!this.pendingViewBackgrounds.has(sender.id)) return
    const href =
      payload && typeof payload === 'object' && typeof (payload as { href?: unknown }).href === 'string'
        ? (payload as { href: string }).href
        : ''
    const current = sender.getURL()
    if (!href || !current || !this.sameUrl(href, current)) return
    this.pendingViewBackgrounds.delete(sender.id)
    const baseBackground = websiteViewBackground(
      normalizeWebsiteTheme(storeManager.get().settings.websiteTheme)
    )
    for (const entry of this.views.values()) {
      if (entry.view.webContents === sender) {
        if (!entry.view.webContents.isDestroyed()) {
          entry.view.setBackgroundColor(baseBackground)
        }
        break
      }
    }
  }

  /**
   * Fail-closed readiness check for external http(s) page loads. Internal /
   * local URLs bypass it completely; once uBlock Origin is ready the gate is
   * a single synchronous Map lookup.
   */
  private async waitForExternalUblock(partition: string, url: string): Promise<boolean> {
    if (!isExternalHttpUrl(url)) return true
    if (!partition) return false
    if (adblockManager.isUblockReadyForNavigation(partition)) return true
    return adblockManager.whenUblockReady(partition)
  }

  /** Small local blocked page for overlay surfaces (peek / mini / popups). */
  private showBlockedLocalPage(wc: WebContents, url: string): void {
    if (wc.isDestroyed()) return
    const host =
      this.hostOfUrl(url) || url.replace(/^https?:\/\//i, '').split('/')[0] || url
    const dataUrl = buildLoadErrorDataUrl({
      host,
      url,
      errorCode: 'ERR_BLOCKED_BY_CLIENT',
      blocked: true
    })
    void wc.loadURL(dataUrl).catch(() => {
      // view closed or navigated meanwhile
    })
  }

  /** Loads a non-tab page (peek / mini / popup) through the same gate. */
  private loadPageWhenReady(
    wc: WebContents,
    partition: string,
    url: string,
    onBlocked?: () => void
  ): void {
    void this.waitForExternalUblock(partition, url).then((ready) => {
      if (wc.isDestroyed()) return
      if (!ready) {
        onBlocked?.()
        this.showBlockedLocalPage(wc, url)
        return
      }
      return wc.loadURL(url).catch(() => {
        // aborted navigation / view closed
      })
    })
  }

  /**
   * Gate for user/link navigations and redirects: internal/local URLs proceed
   * straight to the HTTPS upgrade path, while external http(s) URLs falling
   * before uBlock readiness are deferred and then reloaded through loadTabUrl
   * (which re-runs the pre-load script-policy sync) or fail closed.
   */
  private guardExternalNavigation(
    wc: Electron.WebContents,
    navUrl: string,
    event: { preventDefault: () => void },
    source: 'navigate' | 'redirect'
  ): void {
    if (!isExternalHttpUrl(navUrl)) {
      this.maybeUpgradeNavigation(wc, navUrl, event, source)
      return
    }
    const meta = shieldManager.getMeta(wc.id)
    if (!meta) {
      event.preventDefault()
      this.showBlockedLocalPage(wc, navUrl)
      return
    }
    if (adblockManager.isUblockReadyForNavigation(meta.partition)) {
      this.maybeUpgradeNavigation(wc, navUrl, event, source)
      return
    }
    event.preventDefault()
    void adblockManager.whenUblockReady(meta.partition).then((ready) => {
      if (wc.isDestroyed()) return
      if (!ready) {
        this.showLoadErrorInterstitial(
          meta.tabId,
          wc,
          navUrl,
          -20,
          'ERR_BLOCKED_BY_CLIENT'
        )
        return
      }
      void this.loadTabUrl(wc, navUrl).catch(() => undefined)
    })
  }

  /**
   * Loads a URL into a tab: strips known tracking parameters, then upgrades
   * the initial http:// navigation when Shields allow it.
   */
  private async loadTabUrl(wc: Electron.WebContents, rawUrl: string): Promise<void> {
    if (wc.isDestroyed()) return
    const meta = shieldManager.getMeta(wc.id)
    if (!meta) {
      await wc.loadURL(rawUrl)
      return
    }
    const prepared = this.prepareMainFrameUrl(rawUrl, meta.partition)
    if (prepared.strippedParams.length > 0) {
      shieldManager.noteStrippedParams(wc.id, prepared.strippedParams)
    }
    if (prepared.httpsUpgraded) {
      shieldManager.noteHttpsUpgrade(wc.id)
      this.httpsFallback.set(wc.id, { httpUrl: prepared.httpUrl, httpsUrl: prepared.url })
    }
    if (prepared.url !== rawUrl) shieldManager.setTopUrl(wc.id, prepared.url)
    // Fail closed before the first external document if uBlock Origin is not
    // ready (pending, timed out, failed or rejected). Internal/local pages
    // skip this check and render immediately.
    if (!(await this.waitForExternalUblock(meta.partition, prepared.url))) {
      if (!wc.isDestroyed()) {
        this.httpsFallback.delete(wc.id)
        this.showLoadErrorInterstitial(
          meta.tabId,
          wc,
          prepared.url,
          -20,
          'ERR_BLOCKED_BY_CLIENT'
        )
      }
      return
    }
    if (wc.isDestroyed()) return
    // Programmatic loads (new tab, address bar, restore, interstitial retry)
    // push trust + the no-scripting switch for the destination BEFORE the
    // first byte is requested. Without this the site's first document runs
    // scripts even while Block scripts is on, because uBO's CSP decision is
    // made when the response headers arrive (the post-load sync is too late).
    await shieldManager.syncForNavigation(wc.id, prepared.url).catch(() => false)
    if (wc.isDestroyed()) return
    await wc.loadURL(prepared.url)
  }

  /**
   * Rewrites http:// -> https:// for main-frame navigations when Shields allow
   * it. If the https site cannot be reached, did-fail-load falls back once to
   * the original http URL.
   */
  private maybeUpgradeNavigation(
    wc: Electron.WebContents,
    navUrl: string,
    event: { preventDefault: () => void },
    source: 'navigate' | 'redirect'
  ): void {
    const meta = shieldManager.getMeta(wc.id)
    if (!meta) return
    const pending = this.httpsFallback.get(wc.id)
    if (pending) {
      if (source === 'redirect') return
      if (this.sameUrl(navUrl, pending.httpsUrl) || this.sameUrl(navUrl, pending.httpUrl)) return
      // A fresh user navigation supersedes the pending upgrade.
      this.httpsFallback.delete(wc.id)
    }
    const prepared = this.prepareMainFrameUrl(navUrl, meta.partition)
    if (!prepared || prepared.url === navUrl) return
    event.preventDefault()
    shieldManager.resetPageStats(wc.id)
    if (prepared.strippedParams.length > 0) {
      shieldManager.noteStrippedParams(wc.id, prepared.strippedParams)
    }
    shieldManager.setTopUrl(wc.id, prepared.url)
    if (prepared.httpsUpgraded) {
      shieldManager.noteHttpsUpgrade(wc.id)
      this.httpsFallback.set(wc.id, { httpUrl: prepared.httpUrl, httpsUrl: prepared.url })
    }
    // Same pre-load guarantee as loadTabUrl: the no-scripting switch must be
    // in uBO before this document's response headers arrive.
    void (async () => {
      await shieldManager.syncForNavigation(wc.id, prepared.url).catch(() => false)
      if (wc.isDestroyed()) return
      await wc.loadURL(prepared.url).catch(() => {
        // did-fail-load handles the fallback
      })
    })()
    this.scheduleStatsBroadcast()
  }

  /**
   * Guarantees that a committed main-frame document whose site has "Block
   * scripts" on was loaded with uBO's no-scripting switch already set.
   * Navigations that skip loadTabUrl (link clicks, redirects, meta refreshes)
   * can reach uBO's header hook before the best-effort push from
   * did-start-navigation lands; that document would then run scripts while
   * Shields reports Block scripts on. Push now and reload once, bypassing the
   * cache (same reason setShieldRule does). The push records readiness, so
   * the reloaded document never triggers a second reload.
   */
  private ensureDocumentScriptPolicy(
    wc: Electron.WebContents,
    tabId: string,
    navUrl: string
  ): void {
    if (wc.isDestroyed()) return
    if (!shieldManager.needsBlockScriptsPolicy(wc.id, navUrl)) return
    void shieldManager
      .syncForNavigation(wc.id, navUrl)
      .then((ready) => {
        if (!ready || wc.isDestroyed()) return
        if (this.views.get(tabId)?.view.webContents !== wc) return
        if (!storeManager.get().tabs.some((t) => t.id === tabId)) return
        const live = wc.getURL()
        if (live && !this.sameUrl(live, navUrl)) return
        wc.reloadIgnoringCache()
      })
      .catch(() => undefined)
  }

  /** Pushes stored site rules into the network blocker, then refreshes counts. */
  private refreshShieldsForWebContents(wc: Electron.WebContents, tabId: string): void {
    if (wc.isDestroyed()) return
    const wcId = wc.id
    setTimeout(() => {
      if (wc.isDestroyed()) return
      void shieldManager
        .syncTab(wcId)
        .then(() => shieldManager.refreshTabStats(tabId, wcId, true))
        .then(() => this.scheduleStatsBroadcast())
        .catch(() => undefined)
    }, 300)
  }

  /**
   * Shared sleep guard for auto-sleep, cap eviction, manual hibernate and
   * Space-switch hibernation. Progressing downloads protect their whole Space
   * so a background tab sleep can never interrupt a transfer.
   */
  private buildSleepGuard(
    activeTabId: string | null,
    splitTabs: readonly string[] | null = null
  ): TabSleepGuard {
    const activeDownloadSpaceIds = new Set<string>()
    for (const download of storeManager.get().downloads) {
      if (download.state === 'progressing' && download.spaceId) {
        activeDownloadSpaceIds.add(download.spaceId)
      }
    }
    return { activeTabId, splitTabs, activeDownloadSpaceIds }
  }

  /** True when a progressing download belongs to the tab's Space. */
  private hasActiveDownloadForTab(tab: { spaceId?: string; tier?: string }): boolean {
    const store = storeManager.get()
    const spaces = new Set<string>()
    if (tab.spaceId) spaces.add(tab.spaceId)
    if (tab.tier === 'favorite' && store.activeSpaceId) spaces.add(store.activeSpaceId)
    return store.downloads.some(
      (download) =>
        download.state === 'progressing' &&
        Boolean(download.spaceId) &&
        spaces.has(download.spaceId)
    )
  }

  /**
   * Non-prompting unsaved-form probe shared by every automatic discard path.
   * Returns false when the tab is blocked by an active download or its page
   * would prevent unload; true when it is safe to call hibernateTab().
   */
  private async probeHibernateGuard(tabId: string): Promise<boolean> {
    const entry = this.views.get(tabId)
    if (!entry) return false
    const tab = storeManager.get().tabs.find((t) => t.id === tabId)
    if (!tab || this.hasActiveDownloadForTab(tab)) return false
    const wc = entry.view.webContents
    if (!wc || wc.isDestroyed()) return true
    let check = this.silentUnloadChecks.get(tabId)
    if (!check) {
      check = this.confirmPageUnload(wc, 'probe').finally(() =>
        this.silentUnloadChecks.delete(tabId)
      )
      this.silentUnloadChecks.set(tabId, check)
    }
    return check
  }

  /**
   * Discards a tab's page view only when the download and unsaved-form guards
   * allow it. Returns true when the view was actually hibernated.
   */
  private async tryHibernateTab(tabId: string): Promise<boolean> {
    const entry = this.views.get(tabId)
    if (!entry) return false
    const allowed = await this.probeHibernateGuard(tabId)
    if (!allowed) return false
    // A concurrent wake/close may have replaced the view while the probe ran.
    if (this.views.get(tabId) !== entry) return false
    this.hibernateTab(tabId)
    return true
  }

  /**
   * Space-switch counterpart of the deleteSpace hibernation loop: discards the
   * previous Space's live tab views while respecting the shared sleep guards
   * (pinned, audio, active downloads) and the unsaved-form probe.
   */
  private async hibernateSpaceTabs(spaceId: string): Promise<number> {
    const store = storeManager.get()
    let count = 0
    for (const tabId of [...this.views.keys()]) {
      const tab = store.tabs.find((t) => t.id === tabId)
      if (!tab || tab.spaceId !== spaceId || tab.tier === 'favorite') continue
      const guard = this.buildSleepGuard(store.activeTabId, store.splitTabs)
      if (isSleepProtected(tab, guard)) continue
      if (await this.tryHibernateTab(tabId)) count++
    }
    return count
  }

  private async enforceMaxAwakeTabs(
    protectedTabId: string,
    extraProtected: string[] = []
  ): Promise<void> {
    const store = storeManager.get()
    const limit = normalizeMaxAwakeTabs(store.settings.maxAwakeTabs)
    if (this.views.size <= limit) return
    // Both split-view panes (and the focused tab) always stay awake; pinned
    // tabs, tabs playing audio and Spaces with active downloads are protected
    // too (shared sleep guard).
    const guard = this.buildSleepGuard(protectedTabId, store.splitTabs)
    const extraIds = new Set<string>([protectedTabId, ...extraProtected])

    const candidates = store.tabs
      .filter(
        (t) =>
          this.views.has(t.id) &&
          !extraIds.has(t.id) &&
          !isSleepProtected(t, guard)
      )
      .sort((a, b) => a.lastActiveAt - b.lastActiveAt)

    for (const candidate of candidates) {
      if (this.views.size <= limit) break
      // Re-check against a fresh guard: a candidate may have become active,
      // started audio, or started a download while an earlier probe awaited.
      const tab = store.tabs.find((t) => t.id === candidate.id)
      const freshGuard = this.buildSleepGuard(protectedTabId, store.splitTabs)
      if (!tab || extraIds.has(tab.id) || isSleepProtected(tab, freshGuard)) continue
      await this.tryHibernateTab(tab.id)
    }
  }

  hibernateTab(tabId: string): void {
    const entry = this.views.get(tabId)
    if (!entry) return
    this.notifyAutofillTabClosed(tabId)
    // closeTab runs the page's beforeunload handler first, and an allowed
    // unload already destroys the webContents; `view.webContents` is then
    // undefined, so every use below is guarded.
    const wc = entry.view.webContents
    const alive = Boolean(wc) && !wc!.isDestroyed()
    if (alive) this.dropMediaForWebContents(wc!.id)
    if (alive) this.certInterstitials.delete(wc!.id)
    if (alive) this.certHistoryCleanup.delete(wc!.id)
    if (alive) this.interstitialShownAt.delete(wc!.id)
    this.autofillPathQuery.delete(tabId)
    // The view (and any session-only certificate exception / Find bar) dies
    // with the tab's webContents.
    this.certAllowedHosts.delete(tabId)
    if (this.findBarTabId === tabId) this.closeFindBar(false)
    if (this.htmlFullscreenTabId === tabId) this.leaveHtmlFullscreen(tabId)
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      try {
        this.mainWin.contentView.removeChildView(entry.view)
      } catch {
        // ignore
      }
    }
    try {
      if (alive) wc!.close()
    } catch {
      // ignore
    }
    this.views.delete(tabId)
    const tab = storeManager.get().tabs.find((t) => t.id === tabId)
    if (tab) {
      tab.isSleeping = true
      tab.isLoading = false
      tab.isAudioPlaying = false
    }
    this.broadcastSnapshot()
  }

  async hibernateInactiveTabs(): Promise<number> {
    const store = storeManager.get()
    // Manual "Hibernate Inactive" respects the same guards as auto-sleep:
    // active, both split panes, pinned tabs, tabs playing audio, tabs in a
    // Space with an active download and shell-rendered homepage/easel tabs
    // are left alone. Pages with an unsaved form cancel their silent probe
    // and stay awake too.
    let count = 0
    for (const tabId of [...this.views.keys()]) {
      const tab = store.tabs.find((t) => t.id === tabId)
      const guard = this.buildSleepGuard(store.activeTabId, store.splitTabs)
      if (!tab || isSleepProtected(tab, guard)) continue
      if (await this.tryHibernateTab(tabId)) count++
    }
    this.broadcastSnapshot()
    return count
  }

  /**
   * Manual "Sleep tab" (per-tab discard): closes the tab's page view and marks
   * it sleeping while keeping its URL, title, favicon, tier and Space intact.
   * Hompages and easels are shell-rendered (no renderer process) so they are
   * left alone. If the tab was focused or part of a split, focus moves to the
   * other pane or to the homepage so the content area never goes blank.
   * Returns true when a live view was actually discarded.
   */
  async sleepTab(tabId: string): Promise<boolean> {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return false
    if (tab.easelId || isHomeUrl(tab.url)) return false
    if (!this.views.has(tabId)) {
      // Already sleeping: make sure the flag is consistent, nothing else to do.
      if (!tab.isSleeping) {
        tab.isSleeping = true
        this.broadcastSnapshot()
      }
      return false
    }
    // Download and unsaved-form guards run before any focus/split mutation so
    // a blocked tab is left exactly as it was.
    const entry = this.views.get(tabId)
    if (!entry) return false
    const allowed = await this.probeHibernateGuard(tabId)
    if (!allowed || this.views.get(tabId) !== entry) return false
    if (store.splitTabs?.includes(tabId)) {
      const other = store.splitTabs[0] === tabId ? store.splitTabs[1] : store.splitTabs[0]
      store.splitTabs = null
      if (store.activeTabId === tabId) store.activeTabId = other
    } else if (store.activeTabId === tabId) {
      // No split: the shell falls back to the homepage ready screen.
      store.activeTabId = null
    }
    this.hibernateTab(tabId)
    this.syncVisibleViews()
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    // Manual discard: refresh the sidebar RAM figures without waiting a tick.
    if (this.memorySampleTimer) this.pushMemorySnapshot()
    return true
  }

  /**
   * Manual "Wake tab": recreates a sleeping tab's page view in the background
   * (hidden until activated). Only tabs the sidebar can show — Favorites or the
   * active Space's tabs — can be woken, because the view loads in the active
   * Space's session. Returns true when the tab has a live view afterwards.
   */
  async wakeTabById(tabId: string): Promise<boolean> {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return false
    if (tab.easelId || isHomeUrl(tab.url)) return false
    if (this.views.has(tabId)) {
      if (tab.isSleeping) {
        tab.isSleeping = false
        this.broadcastSnapshot()
      }
      return true
    }
    if (tab.tier !== 'favorite' && tab.spaceId !== store.activeSpaceId) return false
    await this.wakeTab(tabId)
    // An explicit wake must not be undone immediately by the awake-tab cap.
    await this.enforceMaxAwakeTabs(store.activeTabId || tabId, [tabId])
    this.syncVisibleViews()
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    if (this.memorySampleTimer) this.pushMemorySnapshot()
    return this.views.has(tabId)
  }

  private async runMaintenance(): Promise<void> {
    // The idle probe can await a beforeunload response for a few seconds; never
    // let the 15-second timer start a second overlapping pass.
    if (this.maintenanceInFlight) return
    this.maintenanceInFlight = true
    try {
      await this.runMaintenancePass()
    } finally {
      this.maintenanceInFlight = false
    }
  }

  private async runMaintenancePass(): Promise<void> {
    const store = storeManager.get()
    const now = Date.now()
    const sleepAfterSeconds = normalizeTabSleepSeconds(store.settings.sleepAfterSeconds)
    const archiveMs = store.settings.autoArchiveHours * 3600 * 1000
    let changed = false
    // Focused tab and both split-view panes are never hibernated or archived.
    const awakeIds = new Set<string>([
      ...(store.activeTabId ? [store.activeTabId] : []),
      ...(store.splitTabs || [])
    ])
    const sleepGuard = this.buildSleepGuard(store.activeTabId, store.splitTabs)

    // 1. Sleep idle background tabs (zero idle processes). Shared guard keeps
    // active, Split View, pinned, audio and shell-rendered tabs awake.
    if (sleepAfterSeconds > 0) {
      for (const tabId of [...this.views.keys()]) {
        const tab = store.tabs.find((t) => t.id === tabId)
        if (
          !tab ||
          !canSleepTab(tab, { ...sleepGuard, sleepAfterSeconds, now })
        ) {
          continue
        }
        // The silent probe can cancel on an unsaved form; the tab is only
        // hibernated when the guard allows the unload.
        if (await this.tryHibernateTab(tabId)) changed = true
      }
    }

    // 2. Auto-archive Today Tabs after 12 hours
    if (archiveMs > 0) {
      const remaining: BrowserTab[] = []
      for (const tab of store.tabs) {
        if (
          tab.tier === 'today' &&
          !awakeIds.has(tab.id) &&
          !tab.easelId &&
          !isHomeUrl(tab.url) &&
          now - tab.lastActiveAt >= archiveMs
        ) {
          // A protected tab (active download / audio) or a page with an
          // unsaved form stays open rather than being archived and discarded.
          if (isSleepProtected(tab, sleepGuard)) {
            remaining.push(tab)
            continue
          }
          if (this.views.has(tab.id) && !(await this.tryHibernateTab(tab.id))) {
            remaining.push(tab)
            continue
          }
          // Ephemeral Spaces never keep history or archived tabs.
          if (this.isEphemeralSpaceId(tab.spaceId)) {
            changed = true
            continue
          }
          store.archivedTabs.unshift({
            id: tab.id,
            spaceId: tab.spaceId,
            url: tab.url,
            title: tab.customTitle || tab.title,
            favicon: tab.favicon,
            archivedAt: now
          })
          changed = true
        } else {
          remaining.push(tab)
        }
      }
      if (store.archivedTabs.length > 300) {
        store.archivedTabs.length = 300
      }
      store.tabs = remaining
    }

    if (changed) {
      storeManager.scheduleSave()
      this.broadcastSnapshot()
    }
  }

  async activateTab(tabId: string): Promise<void> {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return
    this.closeExtensionPopup(false)
    if (this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
    if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
    // The Find bar belongs to the tab it was opened on: switching tabs closes
    // it (clearing the page's find highlights) so stale counts never linger.
    if (this.findBarOpen && this.findBarTabId && this.findBarTabId !== tabId) {
      this.closeFindBar(false)
    }
    if (this.htmlFullscreenTabId && this.htmlFullscreenTabId !== tabId) {
      this.leaveHtmlFullscreen()
    }

    // Split view: selecting a tab that is not already one of the two panes
    // replaces the focused pane; selecting a pane just focuses it.
    // Switching to another Space ends any split from the previous one.
    const switchingSpace = tab.tier !== 'favorite' && tab.spaceId !== store.activeSpaceId
    if (switchingSpace) {
      const previousSpace = store.spaces.find((s) => s.id === store.activeSpaceId)
      if (previousSpace && previousSpace.id !== tab.spaceId && previousSpace.isolation === 'ephemeral') {
        await this.retireEphemeralSpace(previousSpace)
      }
      const nextSpace = store.spaces.find((s) => s.id === tab.spaceId)
      if (nextSpace?.isolation === 'ephemeral') this.ensureEphemeralPartition(nextSpace)
      store.splitTabs = null
      store.activeSpaceId = tab.spaceId
    }
    const previousActiveId = store.activeTabId
    if (store.splitTabs && !store.splitTabs.includes(tab.id) && !switchingSpace) {
      const slot = previousActiveId === store.splitTabs[1] ? 1 : 0
      const pair: [string, string] = [store.splitTabs[0], store.splitTabs[1]]
      pair[slot] = tab.id
      store.splitTabs = pair
    }

    store.activeTabId = tab.id
    tab.lastActiveAt = Date.now()

    if (tab.easelId || isHomeUrl(tab.url)) {
      // Easels and the built-in homepage are rendered by the shell itself, so
      // they never need a page view (and cost zero renderer processes).
      tab.isSleeping = false
      this.syncVisibleViews()
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      return
    }

    await this.wakeTab(tab.id)
    await this.enforceMaxAwakeTabs(tab.id)
    this.syncVisibleViews()
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  private syncEdgeWatcher(): void {
    this.stopEdgeWatcher()
    const settings = storeManager.get().settings
    // Keep the shell rendering only while a mode can leave it fully covered.
    this.syncShellBackgroundThrottling()
    // Left edge: the sidebar layout auto-hides on its own setting or when
    // Edge-to-Edge hides the sidebar. Horizontal layouts have no sidebar.
    const watchSidebar = edgeSidebarAutoHide(settings)
    // Top edge: Edge-to-Edge hide-toolbar / hide-both reveal the top chrome.
    const watchToolbar = edgeHidesToolbar(settings.edgeToEdge)
    if (!watchSidebar && !watchToolbar) return
    this.edgeWatcherTimer = setInterval(() => this.pollCursorEdge(), 120)
    this.edgeWatcherTimer.unref?.()
  }

  /**
   * Chromium marks the shell document hidden and throttles its frames/timers
   * once an Edge-to-Edge page view covers the whole shell, which deadlocks the
   * hover reveal (the CSS width transition and ResizeObserver never run, so
   * setContentBounds is never called and the page view stays full-window).
   * Disable background throttling for the shell only while a mode needs the
   * hidden shell to react; restore the default otherwise. A minimized window
   * never needs it (the edge watcher skips while minimized), so the shell is
   * still frozen and its timers stay throttled there, just like before.
   */
  private syncShellBackgroundThrottling(): void {
    const needsReactiveShell =
      edgeNeedsReactiveShell(storeManager.get().settings) &&
      Boolean(this.mainWin && !this.mainWin.isDestroyed() && !this.mainWin.isMinimized())
    if (!needsReactiveShell) {
      this.restoreShellBackgroundThrottling()
      return
    }
    if (this.shellReactive) return
    try {
      this.mainWin!.webContents.setBackgroundThrottling(false)
      this.shellReactive = true
    } catch {
      // Window is shutting down; throttling stays enabled.
    }
  }

  private restoreShellBackgroundThrottling(): void {
    if (!this.shellReactive) return
    this.shellReactive = false
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    try {
      this.mainWin.webContents.setBackgroundThrottling(true)
    } catch {
      // Window is shutting down; throttling goes away with it.
    }
  }

  private stopEdgeWatcher(): void {
    if (this.edgeWatcherTimer) {
      clearInterval(this.edgeWatcherTimer)
      this.edgeWatcherTimer = null
    }
    this.edgeLeaveTimestamp = 0
    this.toolbarEdgeLeaveTimestamp = 0
    if (this.edgeHovered) {
      this.setEdgeHovered(false)
    }
    if (this.toolbarEdgeHovered) {
      this.setToolbarEdgeHovered(false)
    }
  }

  private setEdgeHovered(hovered: boolean): void {
    this.edgeHovered = hovered
    this.emitShellEvent('lenore:sidebar-edge-hover', hovered)
    this.syncFloatingSidebar()
  }

  private setToolbarEdgeHovered(hovered: boolean): void {
    if (this.toolbarEdgeHovered === hovered) return
    this.toolbarEdgeHovered = hovered
    this.emitShellEvent('lenore:toolbar-edge-hover', hovered)
  }

  private pollCursorEdge(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || this.mainWin.isMinimized()) return
    const settings = storeManager.get().settings
    const watchSidebar = edgeSidebarAutoHide(settings)
    const watchToolbar = edgeHidesToolbar(settings.edgeToEdge)
    if (!watchSidebar && !watchToolbar) return

    // Nothing to do while another app has focus and every reveal is tucked
    // away: skip the cursor query entirely instead of polling the OS every 120 ms.
    const focused = this.mainWin.isFocused()
    if (!focused && !this.edgeHovered && !this.toolbarEdgeHovered) return
    const pt = screen.getCursorScreenPoint()
    const win = this.mainWin.getBounds()
    const inVertically = pt.y >= win.y && pt.y <= win.y + win.height
    const inHorizontally = pt.x >= win.x && pt.x <= win.x + win.width
    const relX = pt.x - win.x
    const relY = pt.y - win.y

    if (watchSidebar) {
      // Hot edge: reveal only when the cursor touches the left edge
      // of the focused window. The hidden sidebar no longer reserves a rail, so a
      // cursor simply resting near the left side while browsing must not reveal it.
      if (focused && inVertically && relX >= -8 && relX <= EDGE_REVEAL_PX) {
        this.edgeLeaveTimestamp = 0
        if (!this.edgeHovered) {
          this.setEdgeHovered(true)
        }
      } else if (this.edgeHovered) {
        const sidebarWidth = getSidebarPanelWidth(settings)
        const keepOpenLimit = sidebarWidth + EDGE_KEEP_OPEN_SLACK_PX
        if (focused && inVertically && relX >= -8 && relX <= keepOpenLimit) {
          this.edgeLeaveTimestamp = 0
        } else {
          const now = Date.now()
          if (this.edgeLeaveTimestamp === 0) {
            this.edgeLeaveTimestamp = now
          } else if (now - this.edgeLeaveTimestamp >= 500) {
            this.edgeLeaveTimestamp = 0
            this.setEdgeHovered(false)
          }
        }
      }
    }

    if (watchToolbar) {
      // Hot edge: the top strip of the focused window drops the hidden top
      // chrome (tab strip + toolbar) in. The keep-open band spans the revealed
      // chrome plus a little slack so its controls stay usable while hovering.
      const keepOpenLimit =
        edgeToolbarChromeHeight(settings.tabLayout) + EDGE_TOOLBAR_KEEP_OPEN_SLACK_PX
      if (focused && inHorizontally && relY >= -8 && relY <= EDGE_TOOLBAR_REVEAL_PX) {
        this.toolbarEdgeLeaveTimestamp = 0
        if (!this.toolbarEdgeHovered) {
          this.setToolbarEdgeHovered(true)
        }
      } else if (this.toolbarEdgeHovered) {
        if (focused && inHorizontally && relY >= -8 && relY <= keepOpenLimit) {
          this.toolbarEdgeLeaveTimestamp = 0
        } else {
          const now = Date.now()
          if (this.toolbarEdgeLeaveTimestamp === 0) {
            this.toolbarEdgeLeaveTimestamp = now
          } else if (now - this.toolbarEdgeLeaveTimestamp >= 500) {
            this.toolbarEdgeLeaveTimestamp = 0
            this.setToolbarEdgeHovered(false)
          }
        }
      }
    }
  }

  private isFloatingSidebarEnabled(): boolean {
    // Floating sidebar mode or an Edge-to-Edge mode that hides the sidebar
    // (both only exist in the vertical Sidebar tab layout).
    return edgeSidebarFloating(storeManager.get().settings)
  }

  // ---------------------------------------------------------------------------
  // Horizontal Compact tabs hover notch
  // ---------------------------------------------------------------------------

  /**
   * Relays the Theme Studio's live glass tokens (`--glass-blur`,
   * `--glass-alpha`, `--glass-saturate`) to the shell (docked sidebar) and the
   * floating sidebar overlay on every Blur & tint slider input event, so both
   * update live without waiting for the debounced theme save.
   */
  previewGlassVars(vars: GlassPreviewVars): void {
    this.glassPreviewVars = { ...vars }
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      try {
        this.mainWin.webContents.send('lenore:glass-preview', vars)
      } catch {
        // ignore
      }
    }
    const overlay = this.sidebarOverlayView
    if (overlay && !overlay.webContents.isDestroyed()) {
      try {
        overlay.webContents.send('lenore:glass-preview', vars)
      } catch {
        // ignore
      }
    }
  }

  /**
   * Futuristic rail flyouts (hover tooltip / footer popover): while one is open
   * the floating overlay view reserves transparent width to the right of the
   * collapsed rail so the flyout is not clipped at the view edge. Only the
   * collapsed Futuristic rail needs the slack; expanded panels keep their own
   * popover inside the panel box.
   */
  setFloatingSidebarFlyout(open: boolean): void {
    const next = Boolean(open)
    if (this.sidebarOverlayFlyoutOpen === next) return
    this.sidebarOverlayFlyoutOpen = next
    this.syncFloatingSidebar()
  }

  /**
   * Pins the floating sidebar overlay on screen while the Theme Studio modal is
   * open, so the Blur & tint slider previews directly on the real sidebar.
   */
  setFloatingSidebarPreview(open: boolean): void {
    if (this.floatingSidebarPreview === open) return
    this.floatingSidebarPreview = open
    this.syncFloatingSidebar()
  }

  // ---------------------------------------------------------------------------
  // Docked Futuristic rail flyouts (hover tooltip / footer Space popover)
  // ---------------------------------------------------------------------------
  // In docked mode the page WebContentsView sits above the shell DOM, so a
  // flyout that extends past the 56px rail would be hidden behind the page.
  // The shell reports it here and main paints it in a small transparent popup
  // view (same architecture as the Shields / Downloads popovers), sized to its
  // own content. Floating mode keeps its flyouts inside the overlay view.

  private dockedFlyoutEligible(): boolean {
    const settings = storeManager.get().settings
    return (
      (settings.sidebarMode ?? 'docked') !== 'floating' &&
      (settings.tabLayout ?? 'sidebar') === 'sidebar' &&
      normalizeSidebarStyle(settings.sidebarStyle) === 'futuristic' &&
      Boolean(settings.sidebarCollapsed)
    )
  }

  private static normalizeDockedFlyoutState(raw: unknown): DockedSidebarFlyoutState | null {
    if (!raw || typeof raw !== 'object') return null
    const r = raw as Record<string, unknown>
    if (r.kind === 'popover') {
      const left = Number(r.left)
      const bottom = Number(r.bottom)
      const width = Number(r.width)
      if (![left, bottom, width].every(Number.isFinite)) return null
      return {
        kind: 'popover',
        left,
        bottom,
        width: Math.max(160, Math.min(360, Math.round(width))),
        light: r.light === true
      }
    }
    if (r.kind === 'tooltip') {
      const x = Number(r.x)
      const y = Number(r.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null
      const label = typeof r.label === 'string' ? r.label.slice(0, 200) : ''
      if (!label) return null
      return {
        kind: 'tooltip',
        label,
        x,
        y,
        badge: typeof r.badge === 'string' && r.badge ? r.badge.slice(0, 80) : undefined,
        shortcut:
          typeof r.shortcut === 'string' && r.shortcut ? r.shortcut.slice(0, 40) : undefined
      }
    }
    return null
  }

  /** Shell → main: show / replace / clear the docked rail flyout. */
  setDockedSidebarFlyout(raw: unknown): void {
    if (!this.dockedFlyoutEligible()) {
      if (this.dockedFlyoutState || this.dockedFlyoutView) this.destroyDockedSidebarFlyout(false)
      return
    }
    const state = BrowserEngine.normalizeDockedFlyoutState(raw)
    if (!state) {
      const had = this.dockedFlyoutState !== null
      this.dockedFlyoutState = null
      this.hideDockedSidebarFlyoutView()
      // Clear the popup renderer too, so a hidden view never keeps a stale pill.
      if (had) this.broadcastDockedSidebarFlyoutState()
      return
    }
    const prev = this.dockedFlyoutState
    const prevKind = prev?.kind ?? null
    // Re-broadcasts on every snapshot are common (memory samples): skip the
    // whole round trip when the flyout descriptor is unchanged.
    if (JSON.stringify(prev) === JSON.stringify(state) && this.dockedFlyoutVisible) return
    this.dockedFlyoutState = state
    this.broadcastDockedSidebarFlyoutState()
    this.layoutDockedSidebarFlyout()
    if (state.kind === 'popover' && prevKind !== 'popover') {
      // Give the popover keyboard focus (Escape / Tab); tooltips never take
      // focus away from the page while hovering the rail.
      const wc = this.dockedFlyoutView?.webContents
      if (wc && !wc.isDestroyed()) wc.focus()
    }
  }

  /** Dismiss the docked rail flyout (from its own view, an outside click, or main). */
  dismissDockedSidebarFlyout(kind?: 'tooltip' | 'popover'): void {
    const state = this.dockedFlyoutState
    if (!state) return
    if (kind && state.kind !== kind) return
    this.dockedFlyoutState = null
    this.hideDockedSidebarFlyoutView()
    this.broadcastDockedSidebarFlyoutState()
    this.emitShellEvent('lenore:sidebar-flyout-dismissed', { kind: state.kind })
  }

  /** Flyout popup → main: natural content size, so the view hugs the pill / card. */
  setDockedSidebarFlyoutSize(raw: { kind?: unknown; width?: unknown; height?: unknown }): void {
    const kind = raw?.kind === 'popover' ? 'popover' : raw?.kind === 'tooltip' ? 'tooltip' : null
    const w = Number(raw?.width)
    const h = Number(raw?.height)
    if (!kind || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return
    const next = {
      width: Math.min(520, Math.max(1, Math.ceil(w))),
      height: Math.min(900, Math.max(1, Math.ceil(h)))
    }
    const prev = this.dockedFlyoutSizes[kind]
    if (prev && prev.width === next.width && prev.height === next.height) return
    this.dockedFlyoutSizes[kind] = next
    if (this.dockedFlyoutState?.kind === kind) this.layoutDockedSidebarFlyout()
  }

  /** Settings / layout changed: drop the popup unless the docked Futuristic rail is still collapsed. */
  private syncDockedSidebarFlyout(): void {
    if (!this.dockedFlyoutEligible()) {
      if (this.dockedFlyoutState || this.dockedFlyoutView) this.destroyDockedSidebarFlyout(false)
      return
    }
    const state = this.dockedFlyoutState
    if (!state) {
      // Pre-warm the popup view (hidden) so the first hover tooltip / footer
      // popover appears without waiting for the renderer bundle to load.
      if (
        !this.overlayOpen &&
        !this.shellPopupOpen &&
        !this.htmlFullscreenTabId
      ) {
        this.ensureDockedFlyoutView()
      }
      return
    }
    if (
      this.overlayOpen ||
      this.shellPopupOpen ||
      this.htmlFullscreenTabId
    ) {
      this.hideDockedSidebarFlyoutView()
    } else {
      this.layoutDockedSidebarFlyout()
    }
  }

  private broadcastDockedSidebarFlyoutState(): void {
    const wc = this.dockedFlyoutView?.webContents
    if (!wc || wc.isDestroyed()) return
    try {
      wc.send('lenore:docked-sidebar-flyout-state', this.dockedFlyoutState)
    } catch {
      // ignore
    }
  }

  private hideDockedSidebarFlyoutView(): void {
    const view = this.dockedFlyoutView
    if (!view || view.webContents.isDestroyed()) {
      this.dockedFlyoutVisible = false
      return
    }
    if (this.dockedFlyoutVisible && view.webContents.isFocused()) {
      // Hand keyboard focus back to the shell when the popover closes.
      const shellWc = this.mainWin && !this.mainWin.isDestroyed() ? this.mainWin.webContents : null
      if (shellWc && !shellWc.isDestroyed()) shellWc.focus()
    }
    this.dockedFlyoutVisible = false
    view.setVisible(false)
  }

  private destroyDockedSidebarFlyout(notifyShell: boolean): void {
    const state = this.dockedFlyoutState
    this.dockedFlyoutState = null
    this.dockedFlyoutSizes = {}
    this.dockedFlyoutVisible = false
    const view = this.dockedFlyoutView
    this.dockedFlyoutView = null
    if (view) {
      if (this.mainWin && !this.mainWin.isDestroyed()) {
        try {
          this.mainWin.contentView.removeChildView(view)
        } catch {
          // ignore
        }
      }
      try {
        if (!view.webContents.isDestroyed()) view.webContents.close()
      } catch {
        // ignore
      }
    }
    if (notifyShell && state) {
      this.emitShellEvent('lenore:sidebar-flyout-dismissed', { kind: state.kind })
    }
  }

  private ensureDockedFlyoutView(): WebContentsView | null {
    if (!this.mainWin || this.mainWin.isDestroyed()) return null
    if (this.dockedFlyoutView && !this.dockedFlyoutView.webContents.isDestroyed()) {
      return this.dockedFlyoutView
    }
    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition('lenore-sidebar-flyout'),
        preload: this.overlayPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        transparent: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#00000000')
    this.dockedFlyoutView = view
    this.dockedFlyoutVisible = false

    const wc = view.webContents
    // SEC-01 Phase 2: docked sidebar flyout view — overlay bridge only, and it
    // may only ever navigate to the bundled renderer document.
    hardenPrivilegedWebContents(wc, { role: 'overlay', isAllowedUrl: this.isTrustedRendererUrl })
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'Escape') {
        event.preventDefault()
        this.dismissDockedSidebarFlyout()
      }
    })
    // Pointer entering the popup surface: a hover tooltip has done its job, so
    // drop it (and the view with it) before it can swallow a click meant for
    // the page beneath.
    wc.on('before-mouse-event', (_event, mouse) => {
      if (!this.dockedFlyoutState) return
      if (
        this.dockedFlyoutState.kind === 'tooltip' &&
        (mouse.type === 'mouseMove' || mouse.type === 'mouseDown' || mouse.type === 'mouseWheel')
      ) {
        this.dismissDockedSidebarFlyout('tooltip')
      }
    })
    wc.on('did-finish-load', () => {
      const cur = this.dockedFlyoutView
      if (cur !== view) return
      this.sendThemeTokensTo(wc)
      this.broadcastDockedSidebarFlyoutState()
      if (this.dockedFlyoutState) {
        this.layoutDockedSidebarFlyout()
        if (this.dockedFlyoutState.kind === 'popover') wc.focus()
      }
    })
    if (this.rendererUrl) {
      void wc.loadURL(`${this.rendererUrl}?mode=sidebar-flyout`).catch(() => {})
    } else {
      void wc.loadFile(this.rendererHtmlPath, { query: { mode: 'sidebar-flyout' } }).catch(() => {})
    }
    return view
  }

  private layoutDockedSidebarFlyout(): void {
    const state = this.dockedFlyoutState
    if (!state || !this.mainWin || this.mainWin.isDestroyed()) return
    if (
      this.overlayOpen ||
      this.shellPopupOpen ||
      this.htmlFullscreenTabId
    ) {
      this.hideDockedSidebarFlyoutView()
      return
    }
    const view = this.ensureDockedFlyoutView()
    if (!view || view.webContents.isDestroyed()) return
    const [winWidth, winHeight] = this.getWindowContentSize()
    const measured = this.dockedFlyoutSizes[state.kind]
    let x: number
    let y: number
    let width: number
    let height: number
    // The popup renderer pads its root so the pill / card drop shadow is not
    // clipped at the view edge (must match .ft-flyout-root--tip / --pop CSS).
    const TIP_PAD_X = 4
    const POP_PAD_L = 10
    const POP_PAD_T = 10
    const POP_PAD_R = 14
    const POP_PAD_B = 14
    if (state.kind === 'popover') {
      width = state.width + POP_PAD_L + POP_PAD_R
      height = measured?.height ?? 300
      x = Math.round(state.left) - POP_PAD_L
      y = Math.round(winHeight - state.bottom + POP_PAD_B - height)
    } else {
      width = measured?.width ?? 196
      height = measured?.height ?? 54
      x = Math.round(state.x) - TIP_PAD_X
      y = Math.round(state.y - height / 2)
    }
    x = Math.max(0, Math.min(Math.max(0, winWidth - width), x))
    y = Math.max(0, Math.min(Math.max(0, winHeight - height), y))
    // Re-adding an existing child moves it to the top of the z-order so the
    // flyout always sits above every page view.
    this.mainWin.contentView.addChildView(view)
    if (!this.dockedFlyoutVisible) {
      // Show before sizing: a hidden WebContentsView reports a 0x0 viewport to
      // its renderer, so bounds set while hidden do not reach the page. Setting
      // them again after the view is visible guarantees the popup lays out.
      view.setVisible(true)
      this.dockedFlyoutVisible = true
    }
    view.setBounds({ x, y, width, height })
  }

  /**
   * The hover notch is painted inside the shell's own tab strip (over the
   * nav-bar strip, above the native page view), so main keeps no view for it.
   * This relay lets main ask the shell to drop an open notch whenever an
   * overlay view is about to open over it or the tab layout changes.
   */
  dismissNotchShelf(): void {
    this.emitShellEvent('lenore:notch-shelf-dismiss')
  }

  // ---------------------------------------------------------------------------
  // Tab / tab-group context menu (dedicated transparent overlay view)
  // ---------------------------------------------------------------------------

  /**
   * Opens the right-click menu for a tab or a group chip. The shell DOM always
   * paints *below* the native page view, so a shell-DOM menu could only be
   * seen by hiding the active page view (which blanked the whole viewport).
   * This overlay is its own transparent full-window WebContentsView layered
   * above the page views instead: the active page stays composited underneath
   * and the menu is clamped inside the window by the overlay renderer.
   */
  openTabGroupMenu(raw: unknown): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const target = normalizeTabGroupMenuTarget(raw)
    if (!target) return
    // Not over a modal scrim or an HTML-fullscreen video.
    if (this.overlayOpen || this.htmlFullscreenTabId) {
      return
    }
    const [winWidth, winHeight] = this.getWindowContentSize()
    if (winWidth <= 0 || winHeight <= 0) return
    // One floating popover at a time (same rule the Shields popover follows).
    if (this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
    if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
    if (this.downloadsPopupState.isOpen) this.closeDownloadsPopup(false)
    if (this.extensionPopupState.isOpen) this.closeExtensionPopup(false)
    this.dismissNotchShelf()

    const view = this.ensureTabGroupMenuView()
    if (!view || view.webContents.isDestroyed()) return
    this.tabGroupMenuState = { seq: ++this.tabGroupMenuSeq, target }
    // Full-window view: raise it above every page view, make it visible first
    // (a hidden view reports a 0x0 viewport) and only then apply its bounds.
    this.raiseTabGroupMenuView(view)
    view.setBounds({ x: 0, y: 0, width: winWidth, height: winHeight })
    if (this.tabGroupMenuLoaded) {
      this.sendTabGroupMenuState()
      view.webContents.focus()
    }
  }

  /**
   * Dismisses the tab / tab-group menu. `restoreFocus` hands keyboard focus
   * back to the active page (or shell); pass `false` when a modal or a shell
   * reload is taking over. A close request carrying `seq` only applies to the
   * menu opened with that id, so a stale async handler cannot close a newer one.
   */
  closeTabGroupMenu(restoreFocus = true, seq?: number): void {
    if (typeof seq === 'number' && this.tabGroupMenuState && this.tabGroupMenuState.seq !== seq) {
      return
    }
    const wasOpen = this.tabGroupMenuState !== null
    this.tabGroupMenuState = null
    const view = this.tabGroupMenuView
    if (view) {
      const wc = view.webContents
      if (!wc.isDestroyed()) {
        try {
          wc.send('lenore:tab-group-menu-state', null)
        } catch {
          // view tearing down
        }
      }
      this.hideTabGroupMenuView(view)
    }
    if (wasOpen && restoreFocus) this.focusActiveSurface()
  }

  private ensureTabGroupMenuView(): WebContentsView | null {
    if (!this.mainWin || this.mainWin.isDestroyed()) return null
    if (this.tabGroupMenuView && !this.tabGroupMenuView.webContents.isDestroyed()) {
      return this.tabGroupMenuView
    }
    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition('lenore-tab-group-menu'),
        preload: this.overlayPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        transparent: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#00000000')
    this.tabGroupMenuView = view
    this.tabGroupMenuLoaded = false
    this.tabGroupMenuVisible = false

    const wc = view.webContents
    // SEC-01 Phase 2: tab-group menu view — overlay bridge only, renderer-only navigation.
    hardenPrivilegedWebContents(wc, { role: 'overlay', isAllowedUrl: this.isTrustedRendererUrl })
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'Escape') {
        event.preventDefault()
        this.closeTabGroupMenu()
      }
    })
    wc.on('did-finish-load', () => {
      if (this.tabGroupMenuView !== view) return
      this.tabGroupMenuLoaded = true
      this.sendThemeTokensTo(wc)
      if (this.tabGroupMenuState) {
        // Opened while the view was still loading: show the pending menu now.
        this.sendTabGroupMenuState()
        this.layoutTabGroupMenu()
        wc.focus()
      }
    })
    wc.on('did-fail-load', () => {
      if (this.tabGroupMenuView === view) this.closeTabGroupMenu(false)
    })
    wc.on('render-process-gone', () => {
      if (this.tabGroupMenuView === view) {
        this.tabGroupMenuView = null
        this.tabGroupMenuLoaded = false
        this.tabGroupMenuVisible = false
        this.closeTabGroupMenu(false)
        try {
          view.setVisible(false)
        } catch {
          // window tearing down
        }
      }
    })
    if (this.rendererUrl) {
      void wc
        .loadURL(`${this.rendererUrl}?mode=tab-group-menu`)
        .catch(() => {
          if (this.tabGroupMenuView === view) this.closeTabGroupMenu(false)
        })
    } else {
      void wc
        .loadFile(this.rendererHtmlPath, { query: { mode: 'tab-group-menu' } })
        .catch(() => {
          if (this.tabGroupMenuView === view) this.closeTabGroupMenu(false)
        })
    }
    return view
  }

  /** Pushes the current menu state (or `null`) to the overlay renderer. */
  private sendTabGroupMenuState(): void {
    const wc = this.tabGroupMenuView?.webContents
    if (!wc || wc.isDestroyed()) return
    try {
      wc.send('lenore:tab-group-menu-state', this.tabGroupMenuState)
    } catch {
      // view tearing down
    }
  }

  /** Re-adds the overlay as the topmost child view so it paints above every page view. */
  private raiseTabGroupMenuView(view: WebContentsView): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    try {
      this.mainWin.contentView.addChildView(view)
    } catch {
      // window closing
    }
    if (!this.tabGroupMenuVisible) {
      view.setVisible(true)
      this.tabGroupMenuVisible = true
    }
  }

  private hideTabGroupMenuView(view: WebContentsView): void {
    this.tabGroupMenuVisible = false
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      try {
        this.mainWin.contentView.removeChildView(view)
      } catch {
        // already detached
      }
    }
    // Keep the webContents alive (pre-warmed) for the next open; just hide it.
    try {
      if (!view.webContents.isDestroyed()) view.setVisible(false)
    } catch {
      // view tearing down
    }
  }

  /** Keeps the open menu overlay sized to the window (bounds are the full content area). */
  private layoutTabGroupMenu(): void {
    const view = this.tabGroupMenuView
    if (!this.tabGroupMenuState || !view || view.webContents.isDestroyed()) return
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    if (this.overlayOpen) {
      this.closeTabGroupMenu(false)
      return
    }
    const [winWidth, winHeight] = this.getWindowContentSize()
    if (winWidth <= 0 || winHeight <= 0) return
    this.raiseTabGroupMenuView(view)
    view.setBounds({ x: 0, y: 0, width: winWidth, height: winHeight })
  }

  /** Tears down the overlay view's webContents (window teardown). */
  private destroyTabGroupMenuView(): void {
    const view = this.tabGroupMenuView
    this.tabGroupMenuView = null
    this.tabGroupMenuLoaded = false
    this.tabGroupMenuVisible = false
    if (!view) return
    try {
      if (!view.webContents.isDestroyed()) view.webContents.close()
    } catch {
      // ignore
    }
  }

  // ---------------------------------------------------------------------------
  // HTML-fullscreen "Exit full screen" overlay (top-centre, hover-to-reveal)
  // ---------------------------------------------------------------------------

  /**
   * Creates the tiny transparent overlay view that hosts the exit button.
   * It only lives while a tab is in HTML fullscreen and is destroyed on exit,
   * so no renderer process lingers after playback.
   */
  private ensureFullscreenExitView(): WebContentsView | null {
    if (!this.mainWin || this.mainWin.isDestroyed()) return null
    if (this.fullscreenExitView && !this.fullscreenExitView.webContents.isDestroyed()) {
      return this.fullscreenExitView
    }
    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition('lenore-fullscreen-exit'),
        preload: this.overlayPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        transparent: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#00000000')
    view.setVisible(false)
    this.fullscreenExitView = view
    this.fullscreenExitVisible = false

    const wc = view.webContents
    // SEC-01 Phase 2: fullscreen-exit overlay view — overlay bridge only,
    // renderer-only navigation.
    hardenPrivilegedWebContents(wc, { role: 'overlay', isAllowedUrl: this.isTrustedRendererUrl })
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'Escape' || input.key === 'Enter' || input.key === ' ') {
        event.preventDefault()
        this.exitHtmlFullscreen()
      }
    })
    wc.on('did-finish-load', () => {
      if (this.fullscreenExitView !== view) return
      this.sendThemeTokensTo(wc)
      if (this.fullscreenExitVisible) this.positionFullscreenExitView()
      // Loading the overlay must not keep keyboard focus away from the page.
      this.restoreFullscreenPageFocus()
    })
    wc.on('did-fail-load', () => {
      if (this.fullscreenExitView === view) this.teardownFullscreenExitOverlay()
    })
    wc.on('render-process-gone', () => {
      if (this.fullscreenExitView !== view) return
      this.fullscreenExitView = null
      this.fullscreenExitVisible = false
      if (this.fullscreenExitTimer) {
        clearInterval(this.fullscreenExitTimer)
        this.fullscreenExitTimer = null
      }
      try {
        view.setVisible(false)
      } catch {
        // window tearing down
      }
    })
    if (this.rendererUrl) {
      void wc.loadURL(`${this.rendererUrl}?mode=fullscreen-exit`).catch(() => {
        if (this.fullscreenExitView === view) this.teardownFullscreenExitOverlay()
      })
    } else {
      void wc
        .loadFile(this.rendererHtmlPath, { query: { mode: 'fullscreen-exit' } })
        .catch(() => {
          if (this.fullscreenExitView === view) this.teardownFullscreenExitOverlay()
        })
    }
    return view
  }

  /**
   * A newly attached or loaded overlay can grab keyboard focus from the page.
   * Hand it straight back so Escape, Space and arrow keys keep controlling the
   * fullscreen video. Only pulls focus when the overlay itself holds it, so the
   * shell and other overlays are never disturbed.
   */
  private restoreFullscreenPageFocus(): void {
    const view = this.fullscreenExitView
    if (!view || view.webContents.isDestroyed() || !view.webContents.isFocused()) return
    if (!this.htmlFullscreenTabId) return
    const entry = this.views.get(this.htmlFullscreenTabId)
    if (entry && !entry.view.webContents.isDestroyed()) entry.view.webContents.focus()
  }

  /** Sizes the button view to its top-centre slot inside the content area. */
  private positionFullscreenExitView(): void {
    const view = this.fullscreenExitView
    if (!view || view.webContents.isDestroyed()) return
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const [width, height] = this.mainWin.getContentSize()
    if (width <= 0 || height <= 0) return
    const rect = fullscreenExitButtonRect(width, height)
    view.setBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
  }

  /** Shows / hides the transparent button view without detaching it. */
  private setFullscreenExitShown(show: boolean): void {
    const view = this.fullscreenExitView
    if (!view || view.webContents.isDestroyed()) return
    if (show === this.fullscreenExitVisible) return
    this.fullscreenExitVisible = show
    try {
      if (!show) {
        view.setVisible(false)
        return
      }
      // A hidden view reports a 0x0 viewport: make it visible first and then
      // apply the bounds so the renderer lays out at the right size.
      view.setVisible(true)
      this.positionFullscreenExitView()
      // Revealing the pill on hover is passive: keyboard focus stays with the page.
      this.restoreFullscreenPageFocus()
    } catch {
      // window tearing down
    }
  }

  /**
   * Syncs the overlay with the current fullscreen state. `active` is true only
   * while a tab page is in HTML fullscreen (not Peek / Lemini): the view
   * is created, attached as the topmost child view above the page and polled
   * against the OS cursor; otherwise it is torn down.
   */
  private syncFullscreenExitOverlay(active: boolean): void {
    if (!active || !this.mainWin || this.mainWin.isDestroyed()) {
      this.teardownFullscreenExitOverlay()
      return
    }
    const view = this.ensureFullscreenExitView()
    if (!view || view.webContents.isDestroyed()) return
    // Re-add as the last child so it paints above the fullscreen page view.
    try {
      this.mainWin.contentView.addChildView(view)
    } catch {
      return
    }
    if (this.fullscreenExitVisible) this.positionFullscreenExitView()
    if (!this.fullscreenExitTimer) {
      this.fullscreenExitTimer = setInterval(
        () => this.pollFullscreenExitOverlay(),
        FULLSCREEN_EXIT_POLL_MS
      )
      this.fullscreenExitTimer.unref?.()
    }
    this.pollFullscreenExitOverlay()
    // Attaching/creating the view can focus it; the fullscreen page keeps keys.
    this.restoreFullscreenPageFocus()
  }

  /**
   * Main-authoritative hover check: the pointer is read from the OS cursor and
   * compared with the content area, so the overlay never has to cover the video
   * to know when to reveal itself. Reveal inside the top band; hide once the
   * pointer drops below the hysteresis band, leaves the window, or the window
   * loses focus (clean hide on blur).
   */
  private pollFullscreenExitOverlay(): void {
    if (!this.htmlFullscreenTabId || !this.mainWin || this.mainWin.isDestroyed()) {
      this.teardownFullscreenExitOverlay()
      return
    }
    const view = this.fullscreenExitView
    if (!view || view.webContents.isDestroyed()) return
    const [width, height] = this.mainWin.getContentSize()
    let pointer: { x: number; y: number } | null = null
    if (this.mainWin.isFocused()) {
      const content = this.mainWin.getContentBounds()
      const cursor = screen.getCursorScreenPoint()
      pointer = { x: cursor.x - content.x, y: cursor.y - content.y }
    }
    const show = nextFullscreenExitVisible(this.fullscreenExitVisible, pointer, width, height)
    this.setFullscreenExitShown(show)
  }

  /** Stops cursor polling and destroys the overlay view + its webContents. */
  private teardownFullscreenExitOverlay(): void {
    if (this.fullscreenExitTimer) {
      clearInterval(this.fullscreenExitTimer)
      this.fullscreenExitTimer = null
    }
    this.fullscreenExitVisible = false
    const view = this.fullscreenExitView
    this.fullscreenExitView = null
    if (!view) return
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      try {
        this.mainWin.contentView.removeChildView(view)
      } catch {
        // already detached
      }
    }
    try {
      if (!view.webContents.isDestroyed()) view.webContents.close()
    } catch {
      // ignore
    }
  }

  private ensureSidebarOverlayView(): WebContentsView | null {
    if (!this.mainWin || this.mainWin.isDestroyed()) return null
    if (this.sidebarOverlayView && !this.sidebarOverlayView.webContents.isDestroyed()) {
      return this.sidebarOverlayView
    }
    const view = new WebContentsView({
      webPreferences: {
        preload: this.overlayPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        transparent: true,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#00000000')
    this.sidebarOverlayView = view

    const wc = view.webContents
    // SEC-01 Phase 2: floating sidebar view — overlay bridge only, renderer-only navigation.
    hardenPrivilegedWebContents(wc, { role: 'overlay', isAllowedUrl: this.isTrustedRendererUrl })
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    // Keyboard shortcuts while the floating sidebar has focus (the shell's own
    // before-input-event handler only sees the shell webContents).
    wc.on('before-input-event', (event, input) => {
      this.noteLinkModifierInput(input)
      if (input.type !== 'keyDown' || this.shortcutRecording) return
      if (
        this.runShortcutFromInput({
          key: input.key,
          control: input.control,
          meta: input.meta,
          alt: input.alt,
          shift: input.shift
        })
      ) {
        event.preventDefault()
      }
    })
    wc.on('did-finish-load', () => {
      // Re-announce presence after every load; earlier messages were sent
      // before the overlay renderer could listen.
      this.sidebarOverlayPresent = false
      this.broadcastSnapshot()
      if (this.glassPreviewVars) {
        try {
          wc.send('lenore:glass-preview', this.glassPreviewVars)
        } catch {
          // ignore
        }
      }
      this.syncFloatingSidebar()
    })

    if (this.rendererUrl) {
      void wc.loadURL(`${this.rendererUrl}?mode=floating-sidebar`).catch(() => {})
    } else {
      void wc.loadFile(this.rendererHtmlPath, { query: { mode: 'floating-sidebar' } }).catch(() => {})
    }
    return view
  }

  /**
   * Shows/hides and positions the floating sidebar overlay (floating sidebar
   * mode only). The overlay is a transparent WebContentsView hovering above the
   * active page view: the page keeps its full bounds (no reflow) and the panel's
   * CSS backdrop-filter blurs the page behind it like frosted glass.
   */
  private destroySidebarOverlayView(): void {
    if (this.sidebarOverlayHideTimer) {
      clearTimeout(this.sidebarOverlayHideTimer)
      this.sidebarOverlayHideTimer = null
    }
    this.stopSidebarOverlayWidthAnim()
    this.sidebarOverlayPresent = false
    this.sidebarOverlayBounds = null
    this.sidebarOverlayPanelWidth = null
    this.sidebarOverlayFlyoutOpen = false
    // The overlay renderer is going away: forget its memory-watch request.
    this.memoryWatchFloating = false
    this.syncMemorySampler()
    // Overlay closed: stop background sampling and drop the live sample.
    this.stopSidebarBgSampler()
    if (!this.sidebarOverlayView) return
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      try {
        this.mainWin.contentView.removeChildView(this.sidebarOverlayView)
      } catch {
        // ignore
      }
    }
    try {
      if (!this.sidebarOverlayView.webContents.isDestroyed()) {
        this.sidebarOverlayView.webContents.close()
      }
    } catch {
      // ignore
    }
    this.sidebarOverlayView = null
  }

  private notifySidebarOverlayPresent(view: WebContentsView, present: boolean): void {
    if (this.sidebarOverlayPresent === present) return
    this.sidebarOverlayPresent = present
    try {
      if (!view.webContents.isDestroyed()) {
        view.webContents.send('lenore:floating-sidebar-presence', present)
      }
    } catch {
      // ignore
    }
    // Overlay hidden -> stop sampling; overlay shown -> (re)start once the
    // renderer confirms the sidebar is expanded.
    this.syncMemorySampler()
    this.syncSidebarBgSampler()
  }

  // ---------------------------------------------------------------------------
  // Sidebar background sampler (floating Frosted + Liquid Glass sidebars)
  // ---------------------------------------------------------------------------

  /**
   * Active Space's theme when its floating sidebar samples the page behind it
   * for automatic ink (Frosted and Liquid Glass), else null.
   */
  private sidebarBgTheme(): SpaceTheme | null {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const theme = space?.theme
    if (!theme) return null
    const style = normalizeGlassStyle(theme.glassStyle)
    if (style !== 'frosted' && style !== 'liquid-glass') return null
    return theme
  }

  /** True when the active floating sidebar uses the Frosted material (not Liquid Glass). */
  private isFrostedSidebarBg(): boolean {
    const theme = this.sidebarBgTheme()
    return !!theme && normalizeGlassStyle(theme.glassStyle) === 'frosted'
  }

  /** Sampling runs only while a page-sampling floating sidebar (Frosted / Liquid Glass) is actually on screen. */
  private shouldSampleSidebarBg(): boolean {
    const win = this.mainWin
    if (!win || win.isDestroyed() || win.isMinimized()) return false
    if (!this.isFloatingSidebarEnabled()) return false
    const view = this.sidebarOverlayView
    if (!view || view.webContents.isDestroyed()) return false
    // Paused while the floating sidebar is hidden or closed.
    if (!this.sidebarOverlayPresent || !view.getVisible()) return false
    const theme = this.sidebarBgTheme()
    if (theme === null) return false
    // Frosted only: when Windows asks for reduced transparency the Frostpane
    // drops its live blur layer (CSS fallback), so skip the page captures too
    // and let the overlay keep the Space-contrast ink. Liquid Glass unchanged.
    if (nativeTheme.prefersReducedTransparency && normalizeGlassStyle(theme.glassStyle) === 'frosted') {
      return false
    }
    return true
  }

  /** Starts/stops the background sampler; a hidden or non-sampling sidebar leaves no timer. */
  private syncSidebarBgSampler(): void {
    if (!this.shouldSampleSidebarBg()) {
      this.stopSidebarBgSampler()
      return
    }
    if (this.sidebarBgTimer) return
    this.sidebarBgTimer = setInterval(() => this.tickSidebarBg(), SIDEBAR_BG_TICK_MS)
    this.sidebarBgTimer.unref?.()
    this.sidebarBgLastSampleAt = 0
    this.tickSidebarBg()
  }

  private stopSidebarBgSampler(): void {
    if (this.sidebarBgTimer) {
      clearInterval(this.sidebarBgTimer)
      this.sidebarBgTimer = null
    }
    const hadSample = this.sidebarBgSent !== null || this.sidebarBgCurrent !== null
    this.sidebarBgTarget = null
    this.sidebarBgCurrent = null
    this.sidebarBgSent = null
    this.sidebarBgCaptureBusy = false
    this.sidebarBgNavKey = ''
    this.sidebarBgLastSampleAt = 0
    // No sample available (overlay hidden/closed or Frosted / Liquid Glass
    // turned off): the overlay falls back to the theme-derived ink until the
    // next sample.
    if (hadSample) this.sendSidebarBgSample(null)
  }

  private sendSidebarBgSample(sample: SidebarBgSample | null): void {
    // Only the floating overlay paints the Frosted / Liquid Glass card from the sampled page.
    const overlay = this.sidebarOverlayView
    if (overlay && !overlay.webContents.isDestroyed()) {
      try {
        overlay.webContents.send('lenore:sidebar-bg-sample', sample)
      } catch {
        // ignore
      }
    }
  }

  private tickSidebarBg(): void {
    if (!this.shouldSampleSidebarBg()) {
      this.stopSidebarBgSampler()
      return
    }
    const now = Date.now()
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === store.activeTabId) || null
    const navKey = tab ? `${tab.id}|${tab.url}` : ''
    const navChanged = navKey !== this.sidebarBgNavKey
    if (navChanged) {
      this.sidebarBgNavKey = navKey
      this.sidebarBgLastSampleAt = 0
    }
    // A page tab needs a live page view to be captured. Home tabs / easels have
    // none, and a newly created tab's view may still be on its way. While a
    // modal hides the views an existing view still captures fine (it keeps
    // painting offscreen); a capture that does not settle is abandoned by the
    // timeout in sampleSidebarBg() so the sampler can never stall.
    const entry = tab && !tab.easelId && !isHomeUrl(tab.url) ? this.views.get(tab.id) : undefined
    const canCapture = !!entry && !entry.view.webContents.isDestroyed()
    // Frosted-only throttles: a slower cadence (~1.56s instead of 600ms) and
    // no page captures while the main window is in the background (the last
    // sample stays; navChanged reset lastSampleAt above, so the first focused
    // tick samples the new page). Liquid Glass keeps the original cadence.
    const frosted = this.isFrostedSidebarBg()
    const sampleInterval =
      SIDEBAR_BG_TICK_MS * (frosted ? SIDEBAR_BG_FROSTED_SAMPLE_EVERY : SIDEBAR_BG_SAMPLE_EVERY)
    const captureDue =
      canCapture &&
      (!frosted || this.mainWin?.isFocused() === true) &&
      (navChanged || now - this.sidebarBgLastSampleAt >= sampleInterval)
    if (!canCapture && navChanged) {
      // The active page has nothing to capture yet (home tab, view not created
      // yet): drop the previous page's sample so the overlay falls back to the
      // Space-contrast ink straight away. The new page is sampled on the first
      // due tick once its view exists.
      if (this.sidebarBgSent !== null) this.sendSidebarBgSample(null)
      this.sidebarBgTarget = null
      this.sidebarBgCurrent = null
      this.sidebarBgSent = null
      this.sidebarBgLastSampleAt = now
    } else if (captureDue) {
      this.sidebarBgLastSampleAt = now
      void this.sampleSidebarBg(tab, navChanged)
    }
    const target = this.sidebarBgTarget
    if (target === null) return
    let cur = this.sidebarBgCurrent
    if (cur === null) {
      cur = { ...target }
    } else {
      // Exponential ease per channel: smooth, no flicker while scrolling.
      const ease = (from: number, to: number): number => {
        const diff = to - from
        return Math.abs(diff) < 0.5 ? to : from + Math.sign(diff) * Math.max(1.5, Math.abs(diff) * 0.2)
      }
      cur.r = ease(cur.r, target.r)
      cur.g = ease(cur.g, target.g)
      cur.b = ease(cur.b, target.b)
    }
    this.sidebarBgCurrent = cur
    const rounded: SidebarBgSample = {
      r: Math.round(cur.r),
      g: Math.round(cur.g),
      b: Math.round(cur.b)
    }
    const sent = this.sidebarBgSent
    if (!sent || sent.r !== rounded.r || sent.g !== rounded.g || sent.b !== rounded.b) {
      this.sidebarBgSent = rounded
      this.sendSidebarBgSample(rounded)
    }
  }

  /**
   * Captures the strip of page behind the floating Frosted / Liquid Glass
   * sidebar, averages its colour and updates the sampler target (with
   * hysteresis). `null` when the pixels are unavailable (home tab, capture
   * failure): the overlay then falls back to the Space-contrast ink.
   */
  private async sampleSidebarBg(tab: BrowserTab | null, force: boolean): Promise<void> {
    if (this.sidebarBgCaptureBusy) return
    this.sidebarBgCaptureBusy = true
    const navKey = this.sidebarBgNavKey
    let rgb: SidebarBgSample | null = null
    let timeout: NodeJS.Timeout | null = null
    try {
      const entry =
        tab && !tab.easelId && !isHomeUrl(tab.url) ? this.views.get(tab.id) : undefined
      const wc = entry?.view.webContents
      if (wc && !wc.isDestroyed()) {
        const settings = storeManager.get().settings
        const page = this.contentBounds
        const panelWidth = getSidebarPanelWidth(settings)
        // Region behind the floating card, in the page view's own coordinates.
        const width = Math.max(1, Math.round(Math.min(page.width, panelWidth)))
        const height = Math.max(1, Math.round(page.height))
        // Abandon captures that never settle so sampling always keeps going.
        const shot = await Promise.race([
          wc.capturePage({ x: 0, y: 0, width, height }),
          new Promise<null>((resolve) => {
            timeout = setTimeout(() => resolve(null), SIDEBAR_BG_CAPTURE_TIMEOUT_MS)
            timeout.unref?.()
          })
        ])
        if (shot && !shot.isEmpty()) rgb = this.averageNativeImageColor(shot)
      }
    } catch {
      rgb = null
    } finally {
      if (timeout) clearTimeout(timeout)
      this.sidebarBgCaptureBusy = false
    }
    if (!this.shouldSampleSidebarBg()) return
    // The active page changed while this capture was in flight: the colour
    // belongs to the previous page. Drop it; the next tick samples the new one.
    if (this.sidebarBgNavKey !== navKey) return
    if (rgb === null) {
      // Page gone / unreadable: drop the target and tell the overlay to fall
      // back to the theme-derived ink straight away.
      if (this.sidebarBgSent !== null) this.sendSidebarBgSample(null)
      this.sidebarBgTarget = null
      this.sidebarBgCurrent = null
      this.sidebarBgSent = null
      return
    }
    const target: SidebarBgSample = {
      r: Math.round(Math.max(0, Math.min(255, rgb.r))),
      g: Math.round(Math.max(0, Math.min(255, rgb.g))),
      b: Math.round(Math.max(0, Math.min(255, rgb.b)))
    }
    // Hysteresis: ignore small colour jitters (scrolling over images).
    const prev = this.sidebarBgTarget
    if (
      !force &&
      prev !== null &&
      Math.max(Math.abs(target.r - prev.r), Math.abs(target.g - prev.g), Math.abs(target.b - prev.b)) < 10
    ) {
      return
    }
    this.sidebarBgTarget = target
  }

  /** Mean colour (0..255 sRGB) of a captured image (null when unreadable). */
  private averageNativeImageColor(image: Electron.NativeImage): SidebarBgSample | null {
    try {
      const small = image.resize({ width: 16, height: 16, quality: 'good' })
      const { width, height } = small.getSize()
      if (width < 1 || height < 1) return null
      const bmp = small.toBitmap() // BGRA
      if (!bmp || bmp.length < width * height * 4) return null
      let sr = 0
      let sg = 0
      let sb = 0
      let count = 0
      const px = width * height
      for (let i = 0; i < px; i++) {
        const b = bmp[i * 4]
        const g = bmp[i * 4 + 1]
        const r = bmp[i * 4 + 2]
        const a = bmp[i * 4 + 3]
        if (a === 0) continue
        sr += r
        sg += g
        sb += b
        count++
      }
      if (count === 0) return null
      return { r: sr / count, g: sg / count, b: sb / count }
    } catch {
      return null
    }
  }

  private syncFloatingSidebar(): void {
    const win = this.mainWin
    if (!win || win.isDestroyed()) return
    if (!this.isFloatingSidebarEnabled()) {
      // Docked mode (or top bar layout): release the overlay renderer so it does
      // not sit around as an idle process.
      this.destroySidebarOverlayView()
      return
    }
    const view = this.ensureSidebarOverlayView()
    if (!view) return
    const settings = storeManager.get().settings
    // Edge-to-Edge hide-sidebar / hide-both auto-hide the floating overlay too.
    const autoHide = edgeSidebarAutoHide(settings)
    const revealed = !autoHide || this.edgeHovered
    // A modal (`overlayOpen`) normally hides the overlay too; the Theme Studio
    // is the exception so the Blur & tint slider previews live on the sidebar.
    const visible =
      revealed &&
      (!this.overlayOpen || this.floatingSidebarPreview) &&
      !this.htmlFullscreenTabId
    if (!visible) {
      // A flyout can never stay open while the overlay itself is hidden; clear
      // the slack so the next reveal starts from the plain panel width.
      this.sidebarOverlayFlyoutOpen = false
      if (this.sidebarOverlayPresent) {
        // Let the panel play its spring slide-out, then hide the whole view so
        // the transparent margins stop intercepting clicks meant for the page.
        this.notifySidebarOverlayPresent(view, false)
        if (!this.sidebarOverlayHideTimer) {
          this.sidebarOverlayHideTimer = setTimeout(() => {
            this.sidebarOverlayHideTimer = null
            this.syncFloatingSidebar()
          }, FLOATING_SIDEBAR_HIDE_MS)
        }
      } else {
        this.stopSidebarOverlayWidthAnim()
        this.sidebarOverlayBounds = null
        this.sidebarOverlayPanelWidth = null
        view.setVisible(false)
      }
      // Floating sidebar hidden: pause Frosted background sampling until it reappears.
      this.syncSidebarBgSampler()
      return
    }
    if (this.sidebarOverlayHideTimer) {
      clearTimeout(this.sidebarOverlayHideTimer)
      this.sidebarOverlayHideTimer = null
    }
    const panelWidth = getSidebarPanelWidth(settings)
    // Futuristic collapsed rail with a flyout (tooltip / footer popover) open:
    // reserve extra transparent width to the right so the flyout stays inside
    // the overlay view instead of being clipped at its edge.
    const flyoutSlack =
      normalizeSidebarStyle(settings.sidebarStyle) === 'futuristic' &&
      settings.sidebarCollapsed &&
      this.sidebarOverlayFlyoutOpen
        ? FUTURISTIC_FLYOUT_SLACK
        : 0
    // Hover over the page viewport only (not the toolbar), so browser controls
    // stay visible and clickable behind the glass. The view covers the page
    // viewport (same x/y/height) and is the panel width plus an 8px transparent
    // inset on each side: the glass card then sits inset from the top, left and
    // bottom edges with the same gap on the right, so all four rounded corners
    // are visible and the animation never clips against the view boundary. The
    // panel's CSS backdrop blur frosts the page.
    const page = this.contentBounds
    const width = Math.max(
      1,
      Math.min(
        page.width,
        Math.max(1, panelWidth) + FLOATING_SIDEBAR_INSET * 2 + flyoutSlack
      )
    )
    const target: Rectangle = { x: page.x, y: page.y, width, height: page.height }
    const prev = this.sidebarOverlayBounds
    const wasVisible = view.getVisible()
    // Re-adding an existing child moves it to the top of the z-order, above
    // any tab page views appended later.
    win.contentView.addChildView(view)
    view.setVisible(true)
    this.raiseExtensionPopup()
    this.raiseExtensionsMenu()
    this.notifySidebarOverlayPresent(view, true)

    // A collapse spring is already running towards this same width: keep it
    // going (it owns the bounds until it lands) and only refresh its base rect.
    if (this.sidebarOverlayWidthAnim) {
      if (this.sidebarOverlayWidthAnim.goal === width) {
        this.sidebarOverlayWidthAnim.target = target
        return
      }
      this.stopSidebarOverlayWidthAnim()
    }
    const prevPanelWidth = this.sidebarOverlayPanelWidth
    this.sidebarOverlayPanelWidth = panelWidth
    // Only a real panel collapse (rail spring) animates the view bounds. A
    // flyout closing shrinks just the transparent slack, so snap that at once.
    const panelCollapsing =
      wasVisible &&
      prev &&
      width < prev.width - 1 &&
      (prevPanelWidth === null || panelWidth < prevPanelWidth - 1)
    if (panelCollapsing && prev) {
      // Collapsing to the rail: shrink the view in lockstep with the panel's
      // CSS width spring so the view is never wider than the glass. Holding
      // the old wider bounds for the whole spring leaves the transparent strip
      // right of the panel sitting over the page as a band at the old edge.
      this.startSidebarOverlayWidthAnim(prev.width, target)
      return
    }
    this.stopSidebarOverlayWidthAnim()
    view.setBounds(target)
    this.sidebarOverlayBounds = target
    this.raiseExtensionPopup()
    // Sidebar visible: (re)start Frosted background sampling when Frosted is active.
    this.syncSidebarBgSampler()
  }

  /** Stops the collapse width spring (if any). */
  private stopSidebarOverlayWidthAnim(): void {
    if (this.sidebarOverlayWidthAnim) {
      clearInterval(this.sidebarOverlayWidthAnim.timer)
      this.sidebarOverlayWidthAnim = null
    }
  }

  /**
   * Shrinks the overlay view from `fromWidth` down to `target.width` following
   * the same 520 ms cubic-bezier(0.32, 0.72, 0, 1) curve as the panel's CSS
   * width transition, and caches the live width in `sidebarOverlayBounds`.
   */
  private startSidebarOverlayWidthAnim(fromWidth: number, target: Rectangle): void {
    this.stopSidebarOverlayWidthAnim()
    const anim = {
      timer: null as unknown as NodeJS.Timeout,
      from: fromWidth,
      goal: target.width,
      startedAt: Date.now(),
      target
    }
    const step = (): void => {
      if (this.sidebarOverlayWidthAnim !== anim) return
      const v = this.sidebarOverlayView
      if (!v || v.webContents.isDestroyed()) {
        this.stopSidebarOverlayWidthAnim()
        return
      }
      const t = Math.min(1, (Date.now() - anim.startedAt) / FLOATING_SIDEBAR_WIDTH_MS)
      const span = anim.from - anim.goal
      const w =
        t >= 1
          ? anim.goal
          : Math.max(anim.goal, Math.round(anim.from - span * cubicBezierEase(0.32, 0.72, 0, 1, t)))
      const rect: Rectangle = { ...anim.target, width: w }
      v.setBounds(rect)
      this.sidebarOverlayBounds = rect
      if (t >= 1) {
        this.stopSidebarOverlayWidthAnim()
        v.setBounds(anim.target)
        this.sidebarOverlayBounds = anim.target
        this.raiseExtensionPopup()
      }
    }
    anim.timer = setInterval(step, 16)
    this.sidebarOverlayWidthAnim = anim
    step()
  }

  async createTab(opts: {
    url?: string
    title?: string
    tier?: TabTier
    spaceId?: string
    folderId?: string | null
    activate?: boolean
    easelId?: string
  }): Promise<BrowserTab> {
    const store = storeManager.get()
    const spaceId = opts.spaceId || store.activeSpaceId
    const tier: TabTier = opts.tier || 'today'
    const now = Date.now()
    let url = opts.easelId
      ? `lenore://easel/${opts.easelId}`
      : opts.url && !isHomeUrl(opts.url)
        ? this.normalizeUrl(opts.url)
        : HOME_URL
    // Tracking parameters are stripped before the tab (and any later history
    // or archive entry) ever stores the URL. HTTPS upgrade + one-shot http
    // fallback are handled when the page view actually loads.
    if (/^https?:\/\//i.test(url)) {
      const targetSpaceForUrl = store.spaces.find((s) => s.id === spaceId)
      const stripped = shieldManager.stripTrackers(url, this.partitionForSpace(targetSpaceForUrl))
      if (stripped.strippedParams.length > 0) {
        url = stripped.url
        shieldManager.noteStrippedParams(null, stripped.strippedParams)
      }
    }

    // Only a pinned tab can start inside a group, and only a group of its own
    // Space; anything else falls back to an ungrouped tab.
    const startFolder =
      tier === 'pinned' && opts.folderId
        ? store.folders.find((f) => f.id === opts.folderId && f.spaceId === spaceId)
        : undefined
    const startFolderId = startFolder ? startFolder.id : null
    if (startFolder) startFolder.collapsed = false

    // Place new tabs after the highest existing order in the same bucket
    // (tier + Space + group) so repeated creations after deletions never reuse
    // an order value and the sidebar / strip ordering stays stable.
    const groupMaxOrder = store.tabs
      .filter(
        (t) =>
          t.spaceId === spaceId && t.tier === tier && (t.folderId ?? null) === startFolderId
      )
      .reduce((max, t) => Math.max(max, t.order), -1)

    const tab: BrowserTab = {
      id: randomUUID(),
      spaceId,
      tier,
      folderId: startFolderId,
      url,
      title: opts.title || (opts.easelId ? 'Untitled Easel' : isHomeUrl(url) ? 'New Tab' : url),
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isMuted: false,
      isAudioPlaying: false,
      isSleeping: !opts.easelId && !isHomeUrl(url),
      lastActiveAt: now,
      createdAt: now,
      order: groupMaxOrder + 1,
      easelId: opts.easelId
    }

    store.tabs.push(tab)
    storeManager.scheduleSave()

    if (opts.activate !== false) {
      await this.activateTab(tab.id)
    } else {
      this.broadcastSnapshot()
    }
    return tab
  }

  /**
   * Runs the page's beforeunload handler through Chromium's own close path
   * (`wc.close({ waitForBeforeUnload: true })`).
   *  - No handler / handler allows the unload: the webContents closes and the
   *    promise resolves true (the tab can be torn down).
   *  - Handler blocks the unload: `will-prevent-unload` fires, the page stays
   *    alive, and a native "Leave site?" prompt asks the user. Only "Leave"
   *    resolves true; "Stay" (also Enter and Esc) resolves false.
   *  - A renderer that never answers (busy/blocked) is not allowed to wedge
   *    the close: after a short grace period the tab closes normally.
   */
  /**
   * Runs the page's beforeunload handler before its WebContents is closed.
   *
   * - `prompt` (manual tab close): a blocking page gets the native Leave/Stay
   *   dialog; "Stay" leaves it alive.
   * - `probe` (automatic sleeping): never prompts; a blocking page simply
   *   cancels the unload and stays alive, so idle sleep skips it.
   *
   * Resolves true when the page may be torn down (it is already destroying),
   * false when the page blocked unload and must stay awake.
   */
  private confirmPageUnload(
    wc: WebContents,
    mode: 'prompt' | 'probe' = 'prompt'
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false
      let timer: NodeJS.Timeout | null = null
      const clear = (): void => {
        wc.removeListener('destroyed', onDestroyed)
        wc.removeListener('will-prevent-unload', onPrevented)
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
      }
      const onDestroyed = (): void => {
        if (settled) return
        settled = true
        clear()
        resolve(true)
      }
      const onPrevented = (): void => {
        if (settled) return
        settled = true
        clear()
        if (mode === 'probe') {
          // No prompt and no preventDefault(): Chromium cancels this unload
          // attempt, so the page and its unsaved form stay alive. Auto-sleep
          // skips this tab instead of discarding it.
          resolve(false)
          return
        }
        // The page stays alive while the prompt is up: Chromium cancels this
        // unload attempt, and the user's answer decides what happens next.
        const win = BrowserWindow.fromWebContents(wc)
        const options: Electron.MessageBoxOptions = {
          type: 'warning',
          title: 'Leave site? - Lenore',
          message: 'Leave site?',
          detail: 'Changes you made may not be saved.',
          buttons: ['Stay', 'Leave'],
          defaultId: 0, // Enter = Stay
          cancelId: 0, // Esc / closing the prompt = Stay
          noLink: true
        }
        const prompt =
          win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)
        void prompt
          .then((result) => resolve(result.response === 1 && !wc.isDestroyed()))
          .catch(() => resolve(false))
      }
      wc.once('destroyed', onDestroyed)
      wc.once('will-prevent-unload', onPrevented)
      timer = setTimeout(() => {
        if (settled) return
        settled = true
        clear()
        // A probe that never settles must keep the tab awake; a manual close
        // keeps its historical assume-allowed fallback.
        resolve(mode === 'probe' ? false : true)
      }, 4000)
      try {
        wc.close({ waitForBeforeUnload: true })
      } catch {
        if (!settled) {
          settled = true
          clear()
          resolve(true)
        }
      }
    })
  }

  async closeTab(tabId: string): Promise<void> {
    const store = storeManager.get()
    const idx = store.tabs.findIndex((t) => t.id === tabId)
    if (idx === -1) return
    // Capture the live URL/partition before the view is torn down so "Forget
    // me when I close this site" can clear data once the last tab for the site
    // is gone.
    const closingEntry = this.views.get(tabId)
    const closingWc =
      closingEntry && !closingEntry.view.webContents.isDestroyed()
        ? closingEntry.view.webContents
        : null
    const closingUrl = closingWc ? closingWc.getURL() || undefined : undefined
    const closingPartition = closingEntry?.partition
    const closingDomain =
      closingPartition && closingUrl && shieldManager.shouldForgetOnClose(closingPartition, closingUrl)
        ? siteDomainFromUrl(closingUrl)
        : ''

    // Unsaved-form guard: let Chromium run the page's beforeunload handler
    // before anything is torn down. Pages without one (or that allow the
    // unload) close as before; a blocking page gets a native Leave / Stay
    // prompt and "Stay" leaves the tab exactly as it is.
    if (closingWc) {
      let check = this.unloadChecks.get(tabId)
      if (!check) {
        check = this.confirmPageUnload(closingWc).finally(() => this.unloadChecks.delete(tabId))
        this.unloadChecks.set(tabId, check)
      }
      const allowed = await check
      if (!allowed) return
      // The tab may have been closed by something else while the prompt was up.
      if (store.tabs.findIndex((t) => t.id === tabId) === -1) return
    }

    const [removed] = store.tabs.splice(idx, 1)
    this.revokeExtActiveTabGrantsForTab(tabId)
    if (this.findBarTabId === tabId) this.closeFindBar(false)
    this.certAllowedHosts.delete(tabId)
    this.hibernateTab(tabId)
    this.notifyAutofillTabClosed(tabId)

    // Closing a split-view tab ends the split; its partner takes the window.
    let splitPartnerId: string | null = null
    if (store.splitTabs && store.splitTabs.includes(tabId)) {
      splitPartnerId = store.splitTabs[0] === tabId ? store.splitTabs[1] : store.splitTabs[0]
      store.splitTabs = null
    }

    if (closingPartition && closingDomain) {
      const stillOpen = store.tabs.some((t) => {
        if (t.easelId) return false
        const v = this.views.get(t.id)
        if (v && v.partition === closingPartition) {
          const u = v.view.webContents.isDestroyed() ? t.url : v.view.webContents.getURL() || t.url
          return siteDomainFromUrl(u) === closingDomain
        }
        const sp = store.spaces.find((s) => s.id === t.spaceId)
        return this.partitionForSpace(sp) === closingPartition && siteDomainFromUrl(t.url) === closingDomain
      })
      if (!stillOpen) {
        const urls = [closingUrl, removed.url].filter((u): u is string => Boolean(u))
        void shieldManager.forgetSiteData(closingPartition, closingDomain, urls).catch(() => undefined)
      }
    }

    if (
      removed.tier === 'today' &&
      !removed.easelId &&
      !isHomeUrl(removed.url) &&
      !this.isEphemeralSpaceId(removed.spaceId)
    ) {
      store.archivedTabs.unshift({
        id: removed.id,
        spaceId: removed.spaceId,
        url: removed.url,
        title: removed.customTitle || removed.title,
        favicon: removed.favicon,
        archivedAt: Date.now()
      })
    }

    if (store.activeTabId === tabId) {
      this.closeExtensionPopup(false)
      if (this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
      if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
      if (this.downloadsPopupState.isOpen) this.closeDownloadsPopup(false)
      const spaceTabs = store.tabs.filter(
        (t) => t.spaceId === store.activeSpaceId || t.tier === 'favorite'
      )
      const next =
        (splitPartnerId ? store.tabs.find((t) => t.id === splitPartnerId) : null) ||
        spaceTabs[spaceTabs.length - 1] ||
        store.tabs[0] ||
        null
      store.activeTabId = next ? next.id : null
      if (next) {
        await this.activateTab(next.id)
      } else {
        this.syncVisibleViews()
      }
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  navigateTab(tabId: string, rawInput: string): void {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return
    let url = this.normalizeUrl(rawInput)
    if (/^https?:\/\//i.test(url)) {
      const liveEntry = this.views.get(tabId)
      const tabSpace = store.spaces.find((s) => s.id === tab.spaceId)
      const partition = liveEntry?.partition || this.partitionForSpace(tabSpace)
      const stripped = shieldManager.stripTrackers(url, partition)
      if (stripped.strippedParams.length > 0) {
        url = stripped.url
        const liveWc =
          liveEntry && !liveEntry.view.webContents.isDestroyed() ? liveEntry.view.webContents.id : null
        shieldManager.noteStrippedParams(liveWc, stripped.strippedParams)
      }
    }
    const wasHome = isHomeUrl(tab.url)
    tab.url = url
    tab.lastActiveAt = Date.now()

    if (isHomeUrl(url)) {
      // The built-in homepage lives in the shell renderer, not in a page view.
      delete tab.easelId
      tab.title = 'New Tab'
      tab.favicon = undefined
      tab.isLoading = false
      if (this.views.has(tabId)) this.hibernateTab(tabId)
      tab.isSleeping = false
      if (tab.id === store.activeTabId) this.syncVisibleViews()
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      return
    }
    if (wasHome) delete tab.easelId

    const entry = this.views.get(tabId)
    if (entry && !entry.view.webContents.isDestroyed()) {
      const wc = entry.view.webContents
      // Programmatic loads skip will-navigate, so run the HTTPS upgrade here.
      this.httpsFallback.delete(wc.id)
      shieldManager.resetPageStats(wc.id)
      shieldManager.setTopUrl(wc.id, url)
      void this.loadTabUrl(wc, url).catch(() => {
        // ignore aborted navigation
      })
    } else {
      void this.activateTab(tabId)
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /**
   * Main-process-only DevTools toggle for a page tab (F12 / Ctrl+Shift+I).
   * Deliberately NOT reachable through the renderer-facing tabAction / IPC
   * bridge: a compromised shell must not be able to open DevTools on a page.
   */
  private toggleDevToolsForTab(tabId: string): void {
    const entry = this.views.get(tabId)
    if (!entry || entry.view.webContents.isDestroyed()) return
    const wc = entry.view.webContents
    if (wc.isDevToolsOpened()) wc.closeDevTools()
    else wc.openDevTools({ mode: 'detach' })
  }

  tabAction(
    tabId: string,
    action: 'back' | 'forward' | 'reload' | 'hard-reload' | 'stop' | 'mute'
  ): void {
    const entry = this.views.get(tabId)
    const tab = storeManager.get().tabs.find((t) => t.id === tabId)
    if (!entry || entry.view.webContents.isDestroyed()) {
      if ((action === 'reload' || action === 'hard-reload') && tab) void this.activateTab(tabId)
      return
    }
    const wc = entry.view.webContents
    // While a certificate or load-error interstitial is shown, reload retries
    // the failed address (as in Chrome) instead of reloading the local surface.
    const interstitial = this.certInterstitials.get(wc.id)
    if (interstitial && (action === 'reload' || action === 'hard-reload')) {
      this.certInterstitials.delete(wc.id)
      this.certHistoryCleanup.set(wc.id, { dataUrl: interstitial.dataUrl, failedUrl: interstitial.url })
      void this.loadTabUrl(wc, interstitial.url).catch(() => {})
      return
    }
    switch (action) {
      case 'back':
        if (wc.canGoBack()) wc.goBack()
        break
      case 'forward':
        if (wc.canGoForward()) wc.goForward()
        break
      case 'reload':
        wc.reload()
        break
      case 'hard-reload':
        wc.reloadIgnoringCache()
        break
      case 'stop':
        wc.stop()
        break
      case 'mute':
        if (tab) {
          tab.isMuted = !tab.isMuted
          wc.setAudioMuted(tab.isMuted)
          this.broadcastSnapshot()
        }
        break
    }
  }

  /**
   * Tabs of the active Space in sidebar order (Pinned, then Today). Favorites
   * are app-wide shortcuts rather than members of a Space, so they are not
   * part of the Ctrl+Tab / Ctrl+1..9 cycle.
   */
  private shortcutTabOrder(): BrowserTab[] {
    const store = storeManager.get()
    const spaceId = store.activeSpaceId
    const byOrder = (a: BrowserTab, b: BrowserTab): number => a.order - b.order
    return [
      ...store.tabs.filter((t) => t.tier === 'pinned' && t.spaceId === spaceId).sort(byOrder),
      ...store.tabs.filter((t) => t.tier === 'today' && t.spaceId === spaceId).sort(byOrder)
    ]
  }

  /**
   * Hands keyboard focus to whatever the active tab renders in after a
   * keyboard tab switch. Without this the keys keep going to the surface that
   * was focused before the switch (often a now-hidden page view), so the next
   * shortcut or keystroke is lost. Mirrors Chrome: the new tab's page gets
   * focus; tabs drawn by the shell itself (easel, home) focus the shell.
   */
  private focusActiveSurface(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === store.activeTabId)
    const entry = tab ? this.views.get(tab.id) : undefined
    const pageVisible = !this.overlayOpen && !this.shellPopupOpen
    if (entry && pageVisible && !entry.view.webContents.isDestroyed()) {
      entry.view.webContents.focus()
    } else {
      this.mainWin.webContents.focus()
    }
  }

  /** Ctrl+Tab / Ctrl+Shift+Tab: cycle through the active Space's tabs (wrapping). */
  cycleTab(delta: number): void {
    const store = storeManager.get()
    const tabs = this.shortcutTabOrder()
    if (tabs.length === 0) return
    const current = tabs.findIndex((t) => t.id === store.activeTabId)
    let nextIndex: number
    if (current === -1) nextIndex = delta > 0 ? 0 : tabs.length - 1
    else nextIndex = (current + delta + tabs.length) % tabs.length
    const target = tabs[nextIndex]
    if (target && target.id !== store.activeTabId) {
      void this.activateTab(target.id).then(() => this.focusActiveSurface())
    }
  }

  /**
   * Ctrl+1..Ctrl+8: jump to the nth tab of the active Space (clamped to the
   * last tab, as in Chrome). Ctrl+9 ('last'): always the last tab.
   */
  jumpToTab(position: number | 'last'): void {
    const tabs = this.shortcutTabOrder()
    if (tabs.length === 0) return
    const target =
      position === 'last' ? tabs[tabs.length - 1] : tabs[Math.max(0, Math.min(tabs.length - 1, position))]
    if (target && target.id !== storeManager.get().activeTabId) {
      void this.activateTab(target.id).then(() => this.focusActiveSurface())
    }
  }

  /** Ctrl+P: hand the active page to Chromium's print dialog. */
  printTab(tabId: string): void {
    const print = (wc: WebContents): void => {
      try {
        wc.print({ silent: false, printBackground: true })
      } catch {
        // destroyed or busy between the check and the call
      }
    }
    const entry = this.views.get(tabId)
    if (entry && !entry.view.webContents.isDestroyed()) {
      print(entry.view.webContents)
      return
    }
    // Sleeping tab: wake it through the normal activation path, then print as
    // soon as it has content.
    const tab = storeManager.get().tabs.find((t) => t.id === tabId)
    if (!tab) return
    void this.activateTab(tabId).then(() => {
      const awake = this.views.get(tabId)
      if (!awake || awake.view.webContents.isDestroyed()) return
      const wc = awake.view.webContents
      if (wc.isLoading()) wc.once('did-finish-load', () => { if (!wc.isDestroyed()) print(wc) })
      else print(wc)
    })
  }

  /** Transient recording flag set by the Settings shortcut recorder. */
  isShortcutRecording(): boolean {
    return this.shortcutRecording
  }

  /**
   * Resolves a live key event through the active preset + overrides and runs
   * it. Returns true when the key press should be consumed by the browser.
   */
  runShortcutFromInput(input: {
    key: string
    control?: boolean
    meta?: boolean
    alt?: boolean
    shift?: boolean
  }): boolean {
    const store = storeManager.get()
    const action = resolveShortcutAction(
      {
        key: input.key,
        ctrl: Boolean(input.control),
        meta: Boolean(input.meta),
        alt: Boolean(input.alt),
        shift: Boolean(input.shift)
      },
      normalizeShortcutPreset(store.settings.shortcutPreset),
      normalizeShortcutOverrides(store.settings.shortcutOverrides)
    )
    if (!action) return false
    this.lastShortcutRun.set(action, Date.now())
    return this.runShortcut(action)
  }

  /**
   * Legacy action relay from the frozen page preload. Accepted only while one
   * of the action's legacy static combos is still bound in the active preset /
   * overrides, and suppressed briefly after the same live key ran in main.
   */
  runShortcutFromLegacyRelay(legacyAction: string): void {
    const store = storeManager.get()
    const actionId = legacyRelayToActionId(legacyAction)
    if (!actionId) return
    const preset = normalizeShortcutPreset(store.settings.shortcutPreset)
    const overrides = normalizeShortcutOverrides(store.settings.shortcutOverrides)
    if (!legacyRelayActionAllowed(legacyAction, preset, overrides)) return
    const last = this.lastShortcutRun.get(actionId) ?? 0
    if (Date.now() - last < 150) return
    this.lastShortcutRun.set(actionId, Date.now())
    this.runShortcut(actionId)
  }

  private linkModifierActionFor(modifier: LinkClickModifier | null): 'peek' | 'split' | null {
    return resolveLinkModifierAction(modifier, storeManager.get().settings)
  }

  /**
   * Keep the mirror of currently held keyboard modifiers in sync for link
   * clicks. Called for both page views and the shell so holding Alt/Shift on
   * either surface is seen when a link is clicked in a page. Key-up of a
   * modifier adjusts that flag after syncing the event's modifier flags.
   */
  noteLinkModifierInput(input: {
    type: string
    key: string
    control?: boolean
    meta?: boolean
    alt?: boolean
    shift?: boolean
  }): void {
    const type = input.type || ''
    const down = type === 'keyDown' || type === 'rawKeyDown'
    const up = type === 'keyUp'
    if (!down && !up) return
    const held = this.heldLinkModifierKeys
    held.control = Boolean(input.control)
    held.meta = Boolean(input.meta)
    held.alt = Boolean(input.alt)
    held.shift = Boolean(input.shift)
    const key = (input.key || '').toLowerCase()
    if (key === 'shift') held.shift = down
    else if (key === 'control' || key === 'ctrl') held.control = down
    else if (key === 'alt' || key === 'option') held.alt = down
    else if (
      key === 'meta' ||
      key === 'command' ||
      key === 'cmd' ||
      key === 'super' ||
      key === 'os'
    ) {
      held.meta = down
    } else if (key === 'altgraph') {
      held.alt = down
      held.control = down
    }
    held.at = Date.now()
  }

  private heldLinkModifierKeysFresh(): boolean {
    const held = this.heldLinkModifierKeys
    if (held.at <= 0) return false
    if (Date.now() - held.at > BrowserEngine.HELD_MODIFIER_TTL_MS) {
      this.clearLinkModifierKeys()
      return false
    }
    return held.shift || held.control || held.alt || held.meta
  }

  clearLinkModifierKeys(): void {
    const held = this.heldLinkModifierKeys
    held.shift = false
    held.control = false
    held.alt = false
    held.meta = false
    held.at = 0
  }

  /**
   * Consume the fresh left-button mouse-down modifier for a page webContents.
   * Returns undefined when there is no fresh click state.
   */
  private takeLinkMouseModifier(wcId: number): LinkClickModifier | null | undefined {
    const entry = this.lastLinkMouse.get(wcId)
    if (!entry) return undefined
    this.lastLinkMouse.delete(wcId)
    if (Date.now() - entry.at > BrowserEngine.LINK_MOUSE_TTL_MS) return undefined
    return entry.modifier
  }

  /** Open a link in the split pane beside its source tab (ublock-gated path). */
  private openLinkInSplit(url: string, sourceTabId: string | null): void {
    void (async () => {
      const store = storeManager.get()
      if (sourceTabId && store.tabs.some((t) => t.id === sourceTabId)) {
        if (store.activeTabId !== sourceTabId) await this.activateTab(sourceTabId)
      }
      const created = await this.createTab({
        url: this.normalizeUrl(url),
        tier: 'today',
        spaceId: storeManager.get().activeSpaceId,
        activate: false
      })
      await this.splitWithTab(created.id)
    })().catch(() => undefined)
  }

  /**
   * IPC relay from the sandboxed page preload: the user Shift+clicked an
   * http(s) link. The preload already prevented the default click; decide from
   * the real mouse-down modifiers whether that is Peek, Split View or an
   * ordinary navigation in the sending tab.
   */
  handleWebviewPeek(sender: WebContents, url: string): void {
    if (!url || sender.isDestroyed()) return
    const store = storeManager.get()
    const peekWc =
      this.peekView && !this.peekView.webContents.isDestroyed() ? this.peekView.webContents : null
    const tabId =
      this.tabIdForWebContents(sender) ??
      (peekWc && peekWc.id === sender.id ? this.peekState.sourceTabId ?? store.activeTabId : null)
    if (!tabId) return
    const modifier = this.takeLinkMouseModifier(sender.id) ?? 'Shift+Click'
    const action = this.linkModifierActionFor(modifier)
    if (action === 'peek') {
      void this.openPeek(url, tabId)
    } else if (action === 'split') {
      this.openLinkInSplit(url, tabId)
    } else {
      // Unmapped or disabled modifier: behave like an ordinary click in the tab.
      this.navigateTab(tabId, url)
    }
  }

  /**
   * Chromium treats Alt+Click on a link as "download link" instead of a
   * navigation, so will-navigate never fires for the default Split View
   * chord. The session will-download handler forwards the source webContents
   * here: when that page has a fresh left-button modifier state mapped to
   * Peek or Split View, cancel the download and open the URL through the
   * normal gated Peek / Split paths instead.
   */
  private handleLinkModifierDownload(
    event: Electron.Event,
    item: Electron.DownloadItem,
    sourceWc: Electron.WebContents | undefined
  ): boolean {
    if (!sourceWc || sourceWc.isDestroyed()) return false
    const url = item.getURL()
    if (!/^https?:\/\//i.test(url || '')) return false
    const entry = this.lastLinkMouse.get(sourceWc.id)
    if (!entry) return false
    if (Date.now() - entry.at > BrowserEngine.LINK_MOUSE_TTL_MS) {
      this.lastLinkMouse.delete(sourceWc.id)
      return false
    }
    const action = this.linkModifierActionFor(entry.modifier)
    if (!action) return false
    this.lastLinkMouse.delete(sourceWc.id)
    event.preventDefault()
    const peekWc =
      this.peekView && !this.peekView.webContents.isDestroyed() ? this.peekView.webContents : null
    const sourceTabId =
      this.tabIdForWebContents(sourceWc) ??
      (peekWc && peekWc.id === sourceWc.id
        ? this.peekState.sourceTabId ?? storeManager.get().activeTabId
        : null)
    if (action === 'peek') void this.openPeek(url, sourceTabId)
    else this.openLinkInSplit(url, sourceTabId)
    return true
  }

  /**
   * will-navigate / window-open interception for link-click modifiers the
   * frozen page preload does not catch itself (Alt+Click, Ctrl+Alt+Click...).
   * Returns true when the navigation was consumed by Peek or Split View.
   */
  private consumeLinkModifierNavigation(
    wc: WebContents,
    url: string,
    event?: { preventDefault: () => void }
  ): boolean {
    if (!/^https?:\/\//i.test(url || '')) return false
    const modifier = this.takeLinkMouseModifier(wc.id)
    if (modifier === undefined) return false
    const action = this.linkModifierActionFor(modifier)
    if (!action) return false
    event?.preventDefault()
    const peekWc =
      this.peekView && !this.peekView.webContents.isDestroyed() ? this.peekView.webContents : null
    const sourceTabId =
      this.tabIdForWebContents(wc) ??
      (peekWc && peekWc.id === wc.id
        ? this.peekState.sourceTabId ?? storeManager.get().activeTabId
        : null)
    if (action === 'peek') void this.openPeek(url, sourceTabId)
    else this.openLinkInSplit(url, sourceTabId)
    return true
  }

  /** Cycle through tabs ordered by most-recent activation. */
  private cycleRecentTab(delta: number): void {
    const store = storeManager.get()
    const tabs = this.shortcutTabOrder()
    if (tabs.length <= 1) return
    const ordered = [...tabs].sort((a, b) => b.lastActiveAt - a.lastActiveAt)
    const idx = ordered.findIndex((t) => t.id === store.activeTabId)
    const next = ordered[((idx === -1 ? 0 : idx) + delta + ordered.length) % ordered.length]
    if (next && next.id !== store.activeTabId) {
      void this.activateTab(next.id).then(() => this.focusActiveSurface())
    }
  }

  /** Cycle through Spaces (wrapping) via the normal Space switch path. */
  private cycleSpace(delta: number): void {
    const store = storeManager.get()
    if (store.spaces.length <= 1) return
    const idx = store.spaces.findIndex((s) => s.id === store.activeSpaceId)
    const next =
      store.spaces[((idx === -1 ? 0 : idx) + delta + store.spaces.length) % store.spaces.length]
    if (next && next.id !== store.activeSpaceId) void this.switchSpace(next.id)
  }

  /** Zoom the focused page (and same-host awake views / Peek) by one step. */
  private zoomActivePage(direction: 1 | -1 | 0): void {
    const store = storeManager.get()
    const activeId = store.activeTabId
    const entry = activeId ? this.views.get(activeId) : undefined
    const wc = entry && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null
    if (!wc) return
    const current = wc.getZoomFactor()
    const next =
      direction === 0
        ? 1
        : Math.max(0.25, Math.min(3, Math.round((current * (direction > 0 ? 1.1 : 1 / 1.1)) * 100) / 100))
    const host = this.hostOfUrl(wc.getURL())
    const targets: WebContents[] = [wc]
    if (host) {
      for (const other of this.views.values()) {
        const otherWc = other.view.webContents
        if (otherWc.id !== wc.id && !otherWc.isDestroyed() && this.hostOfUrl(otherWc.getURL()) === host) {
          targets.push(otherWc)
        }
      }
      const peekWc =
        this.peekView && !this.peekView.webContents.isDestroyed() ? this.peekView.webContents : null
      if (peekWc && peekWc.id !== wc.id && this.hostOfUrl(peekWc.getURL()) === host) {
        targets.push(peekWc)
      }
    }
    for (const target of targets) {
      try {
        target.setZoomFactor(next)
      } catch {
        // view went away mid-zoom
      }
    }
  }

  /**
   * Runs one shortcut action (registry ids in shared/shortcutRegistry.ts, plus
   * legacy ids from older callers) coming from the shell's before-input-event,
   * the floating sidebar overlay or a page view. Returns true when the key
   * press was consumed.
   */
  runShortcut(action: string): boolean {
    const store = storeManager.get()
    const activeId = store.activeTabId
    switch (action) {
      case 'command-bar':
        this.emitShellEvent('lenore:shortcut', 'command-bar')
        return true
      case 'toggle-sidebar':
        this.emitShellEvent('lenore:shortcut', 'toggle-sidebar')
        return true
      case 'focus-url':
        // Keyboard focus may sit in a page view; hand it back to the shell so
        // the renderer can focus + select the URL bar.
        if (this.mainWin && !this.mainWin.isDestroyed()) this.mainWin.webContents.focus()
        this.emitShellEvent('lenore:shortcut', 'focus-url')
        return true
      case 'copy-url': {
        // Ctrl+Shift+C: copy the focused tab's URL (in split view that is the
        // focused pane) with a small shell toast instead of opening DevTools.
        const tab = activeId ? store.tabs.find((t) => t.id === activeId) : undefined
        if (!tab || !tab.url || isHomeUrl(tab.url) || tab.url.startsWith('lenore://easel/')) {
          this.emitShellEvent('lenore:shortcut', 'copy-url-empty')
          return true
        }
        clipboard.writeText(tab.url)
        this.emitShellEvent('lenore:shortcut', 'url-copied')
        return true
      }
      case 'toggle-pin': {
        // Ctrl+D: Temporary (Today) <-> Persistent (Pinned) inside the tab's
        // own Space. Favorites are app-wide and stay untouched.
        const tab = activeId ? store.tabs.find((t) => t.id === activeId) : undefined
        if (!tab) {
          this.emitShellEvent('lenore:shortcut', 'pin-no-tab')
          return true
        }
        if (tab.tier === 'favorite') {
          this.emitShellEvent('lenore:shortcut', 'pin-favorite')
          return true
        }
        const nextTier: TabTier = tab.tier === 'today' ? 'pinned' : 'today'
        const nextOrder =
          store.tabs
            .filter((t) => t.spaceId === tab.spaceId && t.tier === nextTier)
            .reduce((max, t) => Math.max(max, t.order), -1) + 1
        this.updateTabMeta(tab.id, { tier: nextTier, folderId: null, order: nextOrder })
        this.emitShellEvent('lenore:shortcut', nextTier === 'pinned' ? 'tab-pinned' : 'tab-unpinned')
        return true
      }
      case 'toggle-bookmark':
      case 'open-history':
      case 'toggle-downloads':
        this.emitShellEvent('lenore:shortcut', action)
        return true
      case 'lenore-mini':
        void this.openLenoreMini()
        return true
      case 'close-tab':
        if (activeId) void this.closeTab(activeId)
        return true
      case 'reopen-tab': {
        const newest = store.archivedTabs[0]
        if (newest) void this.restoreArchivedTab(newest.id)
        return true
      }
      case 'clear-today-tabs':
        this.clearTodayTabs(store.activeSpaceId)
        return true
      case 'toggle-tab-layout': {
        // Cycles Vertical Sidebar → Horizontal Classic → Horizontal Compact →
        // Vertical Sidebar so every layout is reachable from the shortcut
        // without a settings trip.
        const current = store.settings.tabLayout ?? 'sidebar'
        const next: 'sidebar' | 'topbar' | 'notch' =
          current === 'sidebar' ? 'topbar' : current === 'topbar' ? 'notch' : 'sidebar'
        this.updateSettings({ tabLayout: next })
        return true
      }
      case 'toggle-split':
        void this.toggleSplit()
        return true
      case 'split-close':
        this.closeSplit()
        return true
      case 'toggle-compact-mode': {
        const next = store.settings.edgeToEdge === 'hide-both' ? 'off' : 'hide-both'
        this.updateSettings({ edgeToEdge: next })
        this.emitShellEvent(
          'lenore:shortcut',
          next === 'off' ? 'compact-mode-off' : 'compact-mode-on'
        )
        return true
      }
      case 'toggle-floating-sidebar': {
        const next = store.settings.sidebarMode === 'floating' ? 'docked' : 'floating'
        this.updateSettings({ sidebarMode: next })
        this.emitShellEvent(
          'lenore:shortcut',
          next === 'floating' ? 'floating-sidebar-on' : 'floating-sidebar-off'
        )
        return true
      }
      case 'next-tab':
        this.cycleTab(1)
        return true
      case 'prev-tab':
        this.cycleTab(-1)
        return true
      case 'next-recent-tab':
        this.cycleRecentTab(1)
        return true
      case 'prev-recent-tab':
        this.cycleRecentTab(-1)
        return true
      case 'prev-space':
        this.cycleSpace(-1)
        return true
      case 'next-space':
        this.cycleSpace(1)
        return true
      case 'last-tab':
        this.jumpToTab('last')
        return true
      case 'reload':
      case 'hard-reload':
      case 'back':
      case 'forward':
        if (activeId) this.tabAction(activeId, action)
        return true
      case 'devtools':
        if (activeId) this.toggleDevToolsForTab(activeId)
        return true
      case 'copy-url-markdown': {
        const tab = activeId ? store.tabs.find((t) => t.id === activeId) : undefined
        if (!tab || !tab.url || isHomeUrl(tab.url) || tab.url.startsWith('lenore://easel/')) {
          this.emitShellEvent('lenore:shortcut', 'copy-url-empty')
          return true
        }
        const rawTitle = tab.customTitle || tab.title || tab.url
        const title = rawTitle.replace(/([\[\]\\])/g, '\\$1')
        clipboard.writeText(`[${title}](${tab.url})`)
        this.emitShellEvent('lenore:shortcut', 'url-markdown-copied')
        return true
      }
      case 'find-next':
        this.findStep(true)
        return true
      case 'find-prev':
        this.findStep(false)
        return true
      case 'zoom-in':
        this.zoomActivePage(1)
        return true
      case 'zoom-out':
        this.zoomActivePage(-1)
        return true
      case 'zoom-reset':
        this.zoomActivePage(0)
        return true
      case 'print':
        if (activeId) this.printTab(activeId)
        return true
      case 'find':
        this.openFindBar()
        return true
      case 'open-settings':
        this.emitShellEvent('lenore:shortcut', 'open-settings')
        return true
      case 'escape':
        this.handleEscape()
        return false
    }
    if (action.startsWith('jump-tab:')) {
      const index = Number(action.slice('jump-tab:'.length))
      if (Number.isInteger(index) && index >= 0 && index <= 8) {
        if (index === 8) this.jumpToTab('last')
        else this.jumpToTab(index)
        return true
      }
    }
    if (action.startsWith('jump-space:')) {
      const index = Number(action.slice('jump-space:'.length))
      if (Number.isInteger(index) && index >= 0 && index <= 8) {
        const space = store.spaces[index]
        if (space) void this.switchSpace(space.id)
        return true
      }
    }
    return false
  }

  updateTabMeta(
    tabId: string,
    patch: Partial<Pick<BrowserTab, 'tier' | 'folderId' | 'customTitle' | 'spaceId' | 'order' | 'favicon'>>
  ): void {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab || !patch) return
    const next = { ...patch }
    if (next.favicon !== undefined) {
      // Normalize renderer-supplied fallback favicons: unwrap any lenore-asset
      // URL, accept only http(s) or image data URLs, and never store a
      // javascript:/file:/oversized value from a compromised shell payload.
      const cleaned = sanitizeTabFavicon(next.favicon)
      if (cleaned) next.favicon = cleaned
      else delete next.favicon
    }
    // A tab can only sit in a group while it is pinned in that group's Space.
    // Validate `folderId` against the (possibly patched) tier/space so a stale
    // or foreign folder id can never strand a tab outside every view.
    const nextTier = next.tier ?? tab.tier
    const nextSpaceId = next.spaceId ?? tab.spaceId
    if (next.folderId !== undefined || next.tier !== undefined || next.spaceId !== undefined) {
      const candidate = next.folderId !== undefined ? next.folderId : tab.folderId
      const folder =
        nextTier === 'pinned' && candidate
          ? store.folders.find((f) => f.id === candidate && f.spaceId === nextSpaceId)
          : undefined
      next.folderId = folder ? folder.id : null
      if (folder) folder.collapsed = false
    }
    Object.assign(tab, next)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  moveTab(
    tabId: string,
    target: {
      tier: TabTier
      folderId?: string | null
      spaceId?: string
      targetTabId?: string
      position?: 'before' | 'after'
    }
  ): void {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === tabId)
    if (!tab) return

    const destSpaceId = target.spaceId || store.activeSpaceId
    const destTier = target.tier
    // Groups only contain pinned tabs of their own Space: a Today tab or a
    // folder from another Space can never be linked (that used to hide tabs
    // from both the sidebar tree and the horizontal strips).
    const requestedFolder = destTier === 'pinned' && target.folderId
      ? store.folders.find((f) => f.id === target.folderId && f.spaceId === destSpaceId)
      : undefined
    const destFolderId = requestedFolder ? requestedFolder.id : null

    tab.tier = destTier
    tab.folderId = destFolderId
    if (destTier !== 'favorite') {
      tab.spaceId = destSpaceId
    }

    // Auto-expand destination folder if collapsed
    if (destFolderId) {
      const folder = store.folders.find((f) => f.id === destFolderId)
      if (folder) folder.collapsed = false
    }

    // Reindex order within destination group
    const siblings = store.tabs
      .filter((t) => {
        if (t.id === tab.id) return false
        if (destTier === 'favorite') return t.tier === 'favorite'
        return t.tier === destTier && t.spaceId === destSpaceId && (t.folderId ?? null) === destFolderId
      })
      .sort((a, b) => a.order - b.order)

    let insertAt = siblings.length
    if (target.targetTabId) {
      const idx = siblings.findIndex((s) => s.id === target.targetTabId)
      if (idx !== -1) {
        insertAt = target.position === 'after' ? idx + 1 : idx
      }
    }

    siblings.splice(insertAt, 0, tab)
    siblings.forEach((s, i) => {
      s.order = i
    })

    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  clearTodayTabs(spaceId: string): void {
    const store = storeManager.get()
    const now = Date.now()
    const kept: BrowserTab[] = []
    let droppedSplitMember = false
    for (const tab of store.tabs) {
      if (tab.spaceId === spaceId && tab.tier === 'today') {
        this.hibernateTab(tab.id)
        this.notifyAutofillTabClosed(tab.id)
        if (store.splitTabs?.includes(tab.id)) droppedSplitMember = true
        // Homepage tabs are disposable, and ephemeral Spaces keep no archive.
        if (!isHomeUrl(tab.url) && !this.isEphemeralSpaceId(tab.spaceId)) {
          store.archivedTabs.unshift({
            id: tab.id,
            spaceId: tab.spaceId,
            url: tab.url,
            title: tab.customTitle || tab.title,
            favicon: tab.favicon,
            archivedAt: now
          })
        }
        if (store.activeTabId === tab.id) {
          store.activeTabId = null
        }
      } else {
        kept.push(tab)
      }
    }
    store.tabs = kept
    if (droppedSplitMember) store.splitTabs = null
    if (!store.activeTabId) {
      const fallback = store.tabs.find((t) => t.spaceId === spaceId || t.tier === 'favorite')
      if (fallback) {
        void this.activateTab(fallback.id)
      } else {
        this.syncVisibleViews()
      }
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  async restoreArchivedTab(archivedId: string): Promise<void> {
    const store = storeManager.get()
    const idx = store.archivedTabs.findIndex((a) => a.id === archivedId)
    if (idx === -1) return
    const [item] = store.archivedTabs.splice(idx, 1)
    await this.createTab({
      url: item.url,
      title: item.title,
      tier: 'today',
      spaceId: item.spaceId,
      activate: true
    })
  }

  /** Permanently removes one archived tab without restoring it. */
  deleteArchivedTab(archivedId: string): void {
    const store = storeManager.get()
    const next = store.archivedTabs.filter((a) => a.id !== archivedId)
    if (next.length === store.archivedTabs.length) return
    store.archivedTabs = next
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /** Permanently removes every archived tab. */
  clearArchivedTabs(): void {
    const store = storeManager.get()
    if (store.archivedTabs.length === 0) return
    store.archivedTabs = []
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  // Spaces & Themes
  async switchSpace(spaceId: string): Promise<void> {
    this.closeExtensionPopup(false)
    if (this.extensionsMenuState.isOpen) this.closeExtensionsMenu(false)
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === spaceId)
    if (!space) return
    // Keep the Space's attached wallpaper palette in sync with the active
    // wallpaper (attaches when missing/stale, clears when none is set).
    space.theme = withWallpaperPalette(
      space.theme,
      wallpaperPaletteFor(space.theme, store.settings.homeWallpaper ?? null)
    )
    // Leaving an ephemeral Space ends its visit: the in-memory session is
    // wiped and discarded, so the next visit starts logged out and empty.
    const previousSpace = store.spaces.find((s) => s.id === store.activeSpaceId)
    if (previousSpace && previousSpace.id !== spaceId && previousSpace.isolation === 'ephemeral') {
      await this.retireEphemeralSpace(previousSpace)
    }
    if (space.isolation === 'ephemeral') this.ensureEphemeralPartition(space)
    store.activeSpaceId = spaceId
    // Split view pairs tabs from one Space; switching ends it.
    store.splitTabs = null
    // Each Space carries its own forced website appearance; apply it now.
    const spaceWebsiteTheme = normalizeWebsiteTheme(space.theme.websiteAppearance)
    if (normalizeWebsiteTheme(store.settings.websiteTheme) !== spaceWebsiteTheme) {
      this.setWebsiteTheme(spaceWebsiteTheme)
    }
    await this.ensureSpaceSession(space)

    // Pick last active tab in this space (or favorite)
    const spaceTabs = store.tabs
      .filter((t) => t.spaceId === spaceId)
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
    const target = spaceTabs[0] || store.tabs.find((t) => t.tier === 'favorite') || null
    store.activeTabId = target ? target.id : null
    if (target) {
      await this.activateTab(target.id)
    } else {
      this.syncVisibleViews()
    }
    // Leaving a persistent Space discards its background tab views (same
    // pattern as deleteSpace) so they stop holding invisible renderer RAM.
    // Pinned, audio, active-download and unsaved-form tabs stay guarded.
    if (previousSpace && previousSpace.id !== spaceId) {
      await this.hibernateSpaceTabs(previousSpace.id)
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    // A different Space can have its own Glass Style (Frosted sampler).
    this.syncFloatingSidebar()
    this.syncSidebarBgSampler()
  }

  async createSpace(name: string, emoji: string, themePresetId?: string): Promise<Space> {
    const store = storeManager.get()
    const id = `space-${randomUUID().slice(0, 8)}`
    const preset =
      THEME_PRESETS.find((t) => t.id === themePresetId) ||
      THEME_PRESETS[store.spaces.length % THEME_PRESETS.length]

    const space: Space = {
      id,
      name: name.trim() || 'New Space',
      emoji: emoji || '✨',
      partition: workspaceSessionPartition(id),
      theme: { ...preset },
      isolation: 'persistent',
      pinnedExtensionIds: [],
      createdAt: Date.now()
    }
    store.spaces.push(space)
    await this.switchSpace(space.id)
    return space
  }

  updateSpace(
    spaceId: string,
    patch: { name?: string; emoji?: string; theme?: SpaceTheme; isolation?: SpaceIsolation }
  ): void {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === spaceId)
    if (!space) return
    if (patch.isolation === 'persistent' || patch.isolation === 'ephemeral') {
      void this.setSpaceIsolation(spaceId, patch.isolation)
    }
    if (patch.name !== undefined) space.name = patch.name
    if (patch.emoji !== undefined) space.emoji = patch.emoji
    if (patch.theme !== undefined) {
      const incoming = patch.theme
      if (incoming.id === 'wallpaper') {
        // Callers that spread the *drawn* wallpaper theme (e.g. the Dark/Light
        // toggle) must not persist the wallpaper palette as a manual preset:
        // merge only the chrome/tone keys onto the Space's own stored theme
        // and keep its palette + override flag.
        const prev = space.theme
        const merged: SpaceTheme = { ...prev }
        if (incoming.contrast === 'light' || incoming.contrast === 'dark') merged.contrast = incoming.contrast
        if (incoming.toneMode !== undefined) merged.toneMode = incoming.toneMode
        if (incoming.glassStyle !== undefined) merged.glassStyle = incoming.glassStyle
        if (typeof incoming.glassOpacity === 'number') merged.glassOpacity = incoming.glassOpacity
        if (typeof incoming.glassBlur === 'number') merged.glassBlur = incoming.glassBlur
        if (typeof incoming.glassTint === 'number') merged.glassTint = incoming.glassTint
        if (typeof incoming.glassDarken === 'number') merged.glassDarken = incoming.glassDarken
        if (incoming.websiteAppearance !== undefined) merged.websiteAppearance = incoming.websiteAppearance
        // Colored Picker state / tint source: copy when the caller sends them,
        // otherwise keep the Space's stored picker on the merged theme.
        if (incoming.colorPicker !== undefined) merged.colorPicker = incoming.colorPicker
        if (incoming.colorTintSource !== undefined) merged.colorTintSource = incoming.colorTintSource
        if (typeof incoming.wallpaperOverride === 'boolean') merged.wallpaperOverride = incoming.wallpaperOverride
        // A tint is only kept when the caller explicitly sends one; the plain
        // Wallpaper theme clears any previous tint.
        if (typeof incoming.wallpaperTint === 'string' && incoming.wallpaperTint.trim()) {
          merged.wallpaperTint = incoming.wallpaperTint.trim()
        } else {
          delete merged.wallpaperTint
        }
        if (prev.wallpaperPalette !== undefined) merged.wallpaperPalette = prev.wallpaperPalette
        // Dark Mode is every Space's default: only an explicit Tone 'light'
        // selects Light UI, and `contrast` always follows the resolved mode
        // ('auto' is kept as a preference but resolves to Dark UI).
        const mode = resolveUiMode(merged)
        merged.toneMode = mode === 'light' ? 'light' : merged.toneMode === 'auto' ? 'auto' : 'dark'
        merged.contrast = contrastForUiMode(mode)
        space.theme = merged
      } else {
        // Preserve the attached wallpaper palette / override when the incoming
        // theme omits them (older callers); explicit values (incl. false) win.
        // The wallpaper tint is never preserved: preset/hue picks clear it.
        const next: SpaceTheme = { ...incoming }
        if (next.wallpaperPalette === undefined && space.theme.wallpaperPalette !== undefined) {
          next.wallpaperPalette = space.theme.wallpaperPalette
        }
        if (next.wallpaperOverride === undefined && space.theme.wallpaperOverride !== undefined) {
          next.wallpaperOverride = space.theme.wallpaperOverride
        }
        // Dark Mode default: unset / 'auto' / 'dark' all draw Dark UI (and get
        // the dark-UI contrast); only an explicit 'light' stays Light UI.
        const mode = resolveUiMode(next)
        next.toneMode = mode === 'light' ? 'light' : next.toneMode === 'auto' ? 'auto' : 'dark'
        next.contrast = contrastForUiMode(mode)
        space.theme = next
      }
      // The Theme Engine stores the forced website appearance on the Space
      // theme; mirror it into the live setting when that Space is active.
      const mode = normalizeWebsiteTheme(space.theme.websiteAppearance)
      if (spaceId === store.activeSpaceId && normalizeWebsiteTheme(store.settings.websiteTheme) !== mode) {
        this.setWebsiteTheme(mode)
      }
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    // Glass Style may have changed for the active Space (Frosted sampler).
    this.syncSidebarBgSampler()
  }

  async deleteSpace(spaceId: string): Promise<void> {
    const store = storeManager.get()
    if (store.spaces.length <= 1) return
    const space = store.spaces.find((s) => s.id === spaceId)
    // Collect every partition this Space ever used: its persistent one and
    // the live per-visit partition if it is currently ephemeral.
    const partitions = new Set<string>()
    if (space) {
      partitions.add(this.persistedPartitionFor(space))
      // Also sweep any legacy partition name this Space may still have data under.
      for (const legacy of legacyWorkspacePartitions(space.id, space.partition)) {
        partitions.add(legacy)
      }
    }
    const liveEphemeral = this.ephemeralLive.get(spaceId)
    if (liveEphemeral) partitions.add(liveEphemeral)
    const persistedPartition = space ? this.persistedPartitionFor(space) : undefined

    store.spaces = store.spaces.filter((s) => s.id !== spaceId)
    for (const tab of store.tabs) {
      if (tab.spaceId === spaceId && tab.tier !== 'favorite') {
        this.hibernateTab(tab.id)
      }
    }
    store.tabs = store.tabs.filter((t) => t.spaceId !== spaceId || t.tier === 'favorite')
    if (store.splitTabs && !store.splitTabs.every((id) => store.tabs.some((t) => t.id === id))) {
      store.splitTabs = null
    }
    store.folders = store.folders.filter((f) => f.spaceId !== spaceId)
    // Ephemeral Spaces never wrote history or archived tabs, but also drop any
    // leftovers for the deleted Space so "delete Space" really removes its data.
    store.history = store.history.filter((h) => h.spaceId !== spaceId)
    store.archivedTabs = store.archivedTabs.filter((a) => a.spaceId !== spaceId)
    store.settings.shieldSiteRules = Object.fromEntries(
      Object.entries(store.settings.shieldSiteRules || {}).filter(
        ([key]) => ![...partitions].some((p) => key.startsWith(`${p}|`))
      )
    )

    this.ephemeralLive.delete(spaceId)
    this.ephemeralCounter.delete(spaceId)

    // Clear each partition's storage, cookies, cache and code cache, unload
    // uBlock Origin from it, and remove its on-disk folder (persisted part).
    for (const partition of partitions) {
      const ses = session.fromPartition(partition)
      this.cancelUblockReadyHook(partition)
      shieldManager.forgetPartition(partition)
      extensionManager.forgetPartition(partition)
      permissionManager.forgetPartition(partition)
      try {
        await adblockManager.retirePartition(ses, partition)
      } catch {
        // best effort
      }
      await this.wipeSessionData(ses)
      this.ublockStatsCache.delete(partition)
      this.spaceUserAgents.delete(partition)
      this.removePersistedPartitionDir(partition)
    }
    if (persistedPartition) this.removePersistedPartitionDir(persistedPartition)

    if (store.activeSpaceId === spaceId) {
      await this.switchSpace(store.spaces[0].id)
    } else {
      storeManager.scheduleSave()
      this.broadcastSnapshot()
    }
  }

  /**
   * Switches a Space between persistent storage and ephemeral (per-visit)
   * storage. Turning ephemeral on wipes the Space's saved session data;
   * turning it off discards the in-memory session. Either way the Space's
   * tabs are reloaded in a fresh session.
   */
  async setSpaceIsolation(spaceId: string, isolation: SpaceIsolation): Promise<void> {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === spaceId)
    if (!space) return
    const previous: SpaceIsolation = space.isolation === 'ephemeral' ? 'ephemeral' : 'persistent'
    if (previous === isolation) return
    space.isolation = isolation
    storeManager.scheduleSave()

    if (isolation === 'ephemeral') {
      // Persistent -> Ephemeral: end every live view in the persisted session,
      // tear down uBlock, wipe its data and remove its on-disk folder.
      const partition = this.persistedPartitionFor(space)
      for (const entry of [...this.views.values()]) {
        if (entry.partition === partition) this.hibernateTab(entry.tabId)
      }
      const ses = session.fromPartition(partition)
      this.cancelUblockReadyHook(partition)
      shieldManager.forgetPartition(partition)
      extensionManager.forgetPartition(partition)
      permissionManager.forgetPartition(partition)
      try {
        await adblockManager.retirePartition(ses, partition)
      } catch {
        // best effort
      }
      await this.wipeSessionData(ses)
      this.ublockStatsCache.delete(partition)
      this.spaceUserAgents.delete(partition)
      this.removePersistedPartitionDir(partition)
      for (const legacy of legacyWorkspacePartitions(spaceId, space.partition)) {
        this.removePersistedPartitionDir(legacy)
      }
      this.ephemeralLive.delete(spaceId)
    } else {
      // Ephemeral -> Persistent: discard the in-memory visit.
      await this.retireEphemeralSpace(space)
    }

    if (store.activeSpaceId === spaceId) {
      await this.ensureSpaceSession(space)
      const active = store.activeTabId
        ? store.tabs.find((t) => t.id === store.activeTabId && (t.spaceId === spaceId || t.tier === 'favorite'))
        : undefined
      if (active && !active.easelId && !isHomeUrl(active.url)) {
        this.hibernateTab(active.id)
        await this.activateTab(active.id)
      } else {
        this.syncVisibleViews()
      }
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /**
   * "Clear this Space's data": wipes cookies, storage, cache, code cache and
   * HTTP auth cache for the Space's live session, drops its history and
   * reloads its open pages.
   */
  async clearSpaceData(spaceId?: string): Promise<void> {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === (spaceId || store.activeSpaceId))
    if (!space) return
    const partition = this.partitionForSpace(space)
    const ses = session.fromPartition(partition)
    await this.wipeSessionData(ses)
    store.history = store.history.filter((h) => h.spaceId !== space.id)
    if (space.isolation !== 'ephemeral') {
      store.archivedTabs = store.archivedTabs.filter((a) => a.spaceId !== space.id)
    }
    for (const entry of [...this.views.values()]) {
      if (entry.partition !== partition) continue
      const wc = entry.view.webContents
      if (!wc.isDestroyed()) wc.reload()
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  // Folders (nestable tab groups)
  createFolder(spaceId: string, name: string, emoji?: string, parentId: string | null = null): TabFolder {
    const store = storeManager.get()
    // Tolerate callers that omit the emoji or pass an empty one (the renderer
    // used to send placeholders and end up with literal "??" labels).
    const cleanEmoji = typeof emoji === 'string' && emoji.trim() ? emoji.trim() : DEFAULT_TAB_GROUP_EMOJI
    const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : DEFAULT_TAB_GROUP_NAME
    const targetSpace = store.spaces.find((s) => s.id === spaceId) ? spaceId : store.activeSpaceId
    const spaceFolders = store.folders.filter((f) => f.spaceId === targetSpace)
    // Only nest under a folder that actually lives in the same Space.
    const parent = parentId ? spaceFolders.find((f) => f.id === parentId) : undefined
    const resolvedParentId = parent ? parent.id : null
    if (parent) parent.collapsed = false
    const folder: TabFolder = {
      id: randomUUID(),
      spaceId: targetSpace,
      parentId: resolvedParentId,
      name: cleanName,
      emoji: cleanEmoji,
      color: nextTabGroupColor(spaceFolders.length),
      collapsed: false,
      order:
        spaceFolders
          .filter((f) => (f.parentId ?? null) === resolvedParentId)
          .reduce((max, f) => Math.max(max, f.order), -1) + 1
    }
    store.folders.push(folder)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return folder
  }

  updateFolder(folderId: string, patch: Partial<Pick<TabFolder, 'name' | 'emoji' | 'collapsed' | 'parentId' | 'color'>>): void {
    const store = storeManager.get()
    const folder = store.folders.find((f) => f.id === folderId)
    if (!folder || !patch || typeof patch !== 'object') return

    // Whitelist and sanitise every field: the renderer may only change label,
    // glyph, colour, collapsed state and (validated) parent.
    if (typeof patch.name === 'string') {
      const trimmed = patch.name.trim().slice(0, 60)
      if (trimmed) folder.name = trimmed
    }
    if (typeof patch.emoji === 'string' && patch.emoji.trim()) {
      folder.emoji = patch.emoji.trim().slice(0, 8)
    }
    if (typeof patch.collapsed === 'boolean') folder.collapsed = patch.collapsed
    if (patch.color === null) {
      // `color: null` clears the stored colour -> views fall back to the palette.
      delete folder.color
    } else if (patch.color !== undefined) {
      const color = normalizeTabGroupColor(patch.color)
      if (color) folder.color = color
    }
    if (patch.parentId !== undefined && patch.parentId !== folder.parentId) {
      const spaceFolders = store.folders.filter((f) => f.spaceId === folder.spaceId)
      const nextParentId = patch.parentId
      // Refuse self-parenting, cycles and parents from another Space.
      const subtree = folderSubtreeIds(spaceFolders, folder.id)
      const validParent =
        nextParentId === null ? null : spaceFolders.find((f) => f.id === nextParentId && !subtree.has(f.id))?.id ?? null
      if (nextParentId === null || validParent) {
        folder.parentId = validParent
        if (validParent) {
          const parent = spaceFolders.find((f) => f.id === validParent)
          if (parent) parent.collapsed = false
        }
        const siblings = spaceFolders
          .filter((f) => f.id !== folder.id && (f.parentId ?? null) === validParent)
          .sort((a, b) => a.order - b.order)
        siblings.push(folder)
        siblings.forEach((f, i) => {
          f.order = i
        })
      }
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  deleteFolder(folderId: string): void {
    const store = storeManager.get()
    const folder = store.folders.find((f) => f.id === folderId)
    if (!folder) return
    // Delete the whole subtree: removing a parent used to orphan its nested
    // folders (they were never rendered again, and their tabs vanished from
    // the sidebar while still pointing at a missing folder).
    const removed = folderSubtreeIds(store.folders, folderId)
    store.folders = store.folders.filter((f) => !removed.has(f.id))
    for (const tab of store.tabs) {
      if (tab.folderId && removed.has(tab.folderId)) tab.folderId = null
    }
    // Close the gap left in the parent's sibling order.
    const siblings = store.folders
      .filter((f) => f.spaceId === folder.spaceId && (f.parentId ?? null) === (folder.parentId ?? null))
      .sort((a, b) => a.order - b.order)
    siblings.forEach((f, i) => {
      f.order = i
    })
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  moveFolder(
    folderId: string,
    target: {
      parentId: string | null
      targetFolderId?: string
      position?: 'before' | 'after'
    }
  ): void {
    const store = storeManager.get()
    const folder = store.folders.find((f) => f.id === folderId)
    if (!folder) return

    // Validate the destination parent against this folder's own Space.
    // Self-parenting and moving under a descendant are refused outright; a
    // stale or foreign-Space parent id falls back to the top level so the
    // folder (and everything nested under it) can never be stranded.
    const sameSpace = store.folders.filter((f) => f.spaceId === folder.spaceId)
    const subtree = folderSubtreeIds(sameSpace, folder.id)
    const requestedParentId =
      typeof target.parentId === 'string' && target.parentId ? target.parentId : null
    const requestedParent = requestedParentId
      ? sameSpace.find((f) => f.id === requestedParentId)
      : undefined
    if (requestedParent && subtree.has(requestedParent.id)) return
    const parentId = requestedParent ? requestedParent.id : null

    folder.parentId = parentId
    if (requestedParent) requestedParent.collapsed = false

    const siblings = store.folders
      .filter(
        (f) =>
          f.id !== folder.id &&
          f.spaceId === folder.spaceId &&
          (f.parentId ?? null) === parentId
      )
      .sort((a, b) => a.order - b.order)

    let insertAt = siblings.length
    if (target.targetFolderId) {
      const idx = siblings.findIndex((s) => s.id === target.targetFolderId)
      if (idx !== -1) {
        insertAt = target.position === 'after' ? idx + 1 : idx
      }
    }

    siblings.splice(insertAt, 0, folder)
    siblings.forEach((s, i) => {
      s.order = i
    })

    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  // ---------------------------------------------------------------------------
  // Arc import (Settings > General > Import from Arc)
  // ---------------------------------------------------------------------------

  /**
   * Lets the user pick an Arc `StorableSidebar.json`, confirms the plan and
   * imports it as new Spaces (nested folders -> TabFolder tree, pinned ->
   * Persistent tabs, unpinned -> Temporary Today tabs, top apps -> Favorites).
   * Existing Spaces are never modified. Returns `{ ok: false, message }` for
   * user-facing failures instead of throwing across IPC.
   */
  async importArcFromFile(): Promise<ArcImportResult> {
    const win = this.mainWin && !this.mainWin.isDestroyed() ? this.mainWin : null
    const options: Electron.OpenDialogOptions = {
      title: 'Import from Arc',
      buttonLabel: 'Import',
      properties: ['openFile'],
      filters: [
        { name: 'Arc sidebar export (StorableSidebar.json)', extensions: ['json'] },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) {
      return { ok: false, message: 'Arc import cancelled.' }
    }
    return this.importArcFromPath(picked.filePaths[0])
  }

  private async importArcFromPath(filePath: string): Promise<ArcImportResult> {
    let plan: ArcImportPlan
    try {
      if (!filePath || !existsSync(filePath)) throw new Error('That file no longer exists.')
      const info = statSync(filePath)
      if (!info.isFile()) throw new Error('Choose an Arc StorableSidebar.json file.')
      if (info.size > 64 * 1024 * 1024) {
        throw new Error('That file is too large to be an Arc StorableSidebar.json export.')
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(readFileSync(filePath, 'utf-8'))
      } catch {
        throw new Error('That file is not valid JSON. Choose Arc\'s StorableSidebar.json.')
      }
      plan = parseArcSidebar(parsed)
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }

    const s = plan.stats
    const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
    const win = this.mainWin && !this.mainWin.isDestroyed() ? this.mainWin : null
    const box: MessageBoxOptions = {
      type: 'question',
      buttons: ['Import', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      title: 'Import from Arc',
      message: `Import ${plural(s.spaces, 'Arc Space')} into Lenore?`,
      detail: `${plural(s.favorites, 'Favorite')}, ${plural(s.pinnedTabs, 'Persistent (pinned) tab')} in ${plural(s.folders, 'folder')}, and ${plural(s.todayTabs, 'Temporary (Today) tab')} will be added as new Spaces. Existing Spaces are not changed.`
    }
    const confirmed = win ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box)
    if (confirmed.response !== 0) return { ok: false, message: 'Arc import cancelled.' }

    return this.applyArcImport(plan)
  }

  private async applyArcImport(
    plan: ArcImportPlan
  ): Promise<ArcImportResult & { ok: true; message: string }> {
    const store = storeManager.get()
    const now = Date.now()
    const createdSpaceIds: string[] = []
    const existingNames = new Set(store.spaces.map((s) => s.name.trim().toLowerCase()))
    let folderCount = 0
    let pinnedCount = 0
    let todayCount = 0
    let favoriteCount = 0

    // Tabs and folders are built directly (no per-item view wake or snapshot
    // broadcast) so importing hundreds of items stays fast. Every imported
    // tab is asleep until it is activated or clicked.
    const makeTab = (
      spaceId: string,
      tier: TabTier,
      url: string,
      title: string,
      order: number,
      folderId: string | null = null
    ): BrowserTab => ({
      id: randomUUID(),
      spaceId,
      tier,
      folderId,
      url,
      title: title || url,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isMuted: false,
      isAudioPlaying: false,
      isSleeping: true,
      lastActiveAt: now,
      createdAt: now,
      order
    })

    const addItems = (
      spaceId: string,
      items: ArcImportItem[],
      parentFolderId: string | null,
      siblingOrders: Map<string, number>,
      tabOrder: { next: number }
    ): void => {
      for (const item of items) {
        if (item.type === 'tab') {
          store.tabs.push(
            makeTab(spaceId, 'pinned', item.url, item.title, tabOrder.next++, parentFolderId)
          )
          pinnedCount++
          continue
        }
        const parentKey = parentFolderId ?? ''
        const order = siblingOrders.get(parentKey) ?? 0
        siblingOrders.set(parentKey, order + 1)
        const folder: TabFolder = {
          id: randomUUID(),
          spaceId,
          parentId: parentFolderId,
          name: item.title.slice(0, 60) || DEFAULT_TAB_GROUP_NAME,
          emoji: item.emoji || DEFAULT_TAB_GROUP_EMOJI,
          color: nextTabGroupColor(folderCount),
          collapsed: false,
          order
        }
        store.folders.push(folder)
        folderCount++
        addItems(spaceId, item.items, folder.id, siblingOrders, tabOrder)
      }
    }

    for (const arcSpace of plan.spaces) {
      let name = (arcSpace.title || 'Arc Space').trim().slice(0, 60) || 'Arc Space'
      if (existingNames.has(name.toLowerCase())) {
        let n = 2
        while (existingNames.has(`${name} (${n})`.toLowerCase())) n++
        name = `${name} (${n})`
      }
      existingNames.add(name.toLowerCase())
      // Same shape as createSpace(), pushed directly so the active Space (and
      // a live ephemeral visit) is not switched mid-import.
      const spaceId = `space-${randomUUID().slice(0, 8)}`
      const preset = THEME_PRESETS[store.spaces.length % THEME_PRESETS.length]
      const space: Space = {
        id: spaceId,
        name,
        emoji: arcSpace.emoji || '🗂️',
        partition: workspaceSessionPartition(spaceId),
        theme: { ...preset },
        isolation: 'persistent',
        pinnedExtensionIds: [],
        createdAt: Date.now()
      }
      store.spaces.push(space)
      createdSpaceIds.push(spaceId)

      addItems(spaceId, arcSpace.pinned, null, new Map<string, number>(), { next: 0 })
      let todayOrder = 0
      for (const tab of arcSpace.today) {
        store.tabs.push(makeTab(spaceId, 'today', tab.url, tab.title, todayOrder++))
        todayCount++
      }
    }

    // Favorites are app-wide; they belong to the Space that is active after
    // the import (the first imported Space is activated below).
    const favoriteSpaceId = createdSpaceIds[0] || store.activeSpaceId
    let favoriteOrder =
      store.tabs
        .filter((t) => t.tier === 'favorite')
        .reduce((max, t) => Math.max(max, t.order), -1) + 1
    for (const favorite of plan.favorites) {
      store.tabs.push(
        makeTab(favoriteSpaceId, 'favorite', favorite.url, favorite.title, favoriteOrder++)
      )
      favoriteCount++
    }

    // Land on the first imported Space so the result is immediately visible.
    await this.switchSpace(createdSpaceIds[0])
    storeManager.scheduleSave()
    this.broadcastSnapshot()

    const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
    return {
      ok: true,
      spaces: createdSpaceIds.length,
      folders: folderCount,
      pinnedTabs: pinnedCount,
      todayTabs: todayCount,
      favorites: favoriteCount,
      message: `Imported ${plural(createdSpaceIds.length, 'Space')}: ${plural(pinnedCount, 'Persistent tab')} in ${plural(folderCount, 'folder')}, ${plural(todayCount, 'Today tab')}, ${plural(favoriteCount, 'Favorite')}.`
    }
  }

  /** Keeps the embedded Peek page below the 44px header, or full-bleed in HTML fullscreen. */
  private layoutPeekView(): void {
    const win = this.peekWindow
    const view = this.peekView
    if (!win || win.isDestroyed() || !view) return
    const [width, height] = win.getContentSize()
    if (this.peekHtmlFullscreen) {
      view.setBounds({ x: 0, y: 0, width, height })
    } else {
      view.setBounds({
        x: 0,
        y: PEEK_HEADER_HEIGHT,
        width,
        height: Math.max(100, height - PEEK_HEADER_HEIGHT)
      })
    }
  }

  /** Emits the Peek window's current state to its header and the main shell snapshot. */
  private emitPeekState(): void {
    const win = this.peekWindow
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('lenore:peek-state', { ...this.peekState })
    }
    this.broadcastSnapshot()
  }

  private resetPeekState(): void {
    this.peekState = {
      isOpen: false,
      id: '',
      url: '',
      title: '',
      isLoading: false,
      sourceTabId: null,
      spaceId: ''
    }
    this.peekHtmlFullscreen = false
  }

  /**
   * Floats Peek in its own frameless, resizable child window over the main
   * window, so the page behind stays visible and live instead of being hidden
   * by a full-window overlay. The embedded page view sits under the draggable
   * header rendered by `?mode=peek`.
   */
  async openPeek(url: string, sourceTabId: string | null = null): Promise<void> {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const ses = await this.ensureSpaceSession(space)
    const partition = this.partitionForSpace(space)
    const normalized = this.normalizeUrl(url)

    this.closePeek(false)
    if (!this.mainWin || this.mainWin.isDestroyed()) return

    const id = randomUUID()
    const mainBounds = this.mainWin.getBounds()
    const workArea = screen.getDisplayMatching(mainBounds).workArea
    const windowBounds = computePeekWindowBounds(mainBounds, workArea)
    const win = new BrowserWindow({
      x: windowBounds.x,
      y: windowBounds.y,
      width: windowBounds.width,
      height: windowBounds.height,
      minWidth: PEEK_MIN_WIDTH,
      minHeight: PEEK_MIN_HEIGHT,
      parent: this.mainWin,
      frame: false,
      resizable: true,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: true,
      skipTaskbar: true,
      show: false,
      backgroundColor: '#14141c',
      title: 'Peek',
      icon: getAppIcon(),
      webPreferences: {
        preload: this.popupPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false
      }
    })
    // SEC-01: Peek's header window uses the narrowed popup bridge; the embedded
    // page view below is registered as `page`.
    hardenPrivilegedWebContents(win.webContents, {
      role: 'popup',
      isAllowedUrl: this.isTrustedRendererUrl
    })

    const peek = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: this.webViewPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        // Also run the sandboxed preload in iframes (fingerprinting guard only).
        nodeIntegrationInSubFrames: true,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    peek.setBackgroundColor('#ffffff')
    this.peekWindow = win
    this.peekView = peek
    this.peekHtmlFullscreen = false
    const wc = peek.webContents
    // SEC-01: sandboxed peek preview page view.
    registerSenderRole(wc, 'page')
    // Live keyboard shortcuts for this page view resolve through the shared
    // registry in main (same as tabs); scripted page events never reach here.
    wc.on('before-input-event', (event, input) => {
      this.noteLinkModifierInput(input)
      if (input.type !== 'keyDown' || this.shortcutRecording) return
      if (
        this.runShortcutFromInput({
          key: input.key,
          control: input.control,
          meta: input.meta,
          alt: input.alt,
          shift: input.shift
        })
      ) {
        event.preventDefault()
      }
    })
    applyWebRtcPolicy(win.webContents, isWebRtcLeakProtectionOn())
    applyWebRtcPolicy(wc, isWebRtcLeakProtectionOn())
    // Peek previews load in the active Space's session with the same Shields
    // and fingerprinting guard as tabs (scoped to a synthetic tab id).
    shieldManager.registerWebContents(wc.id, 'peek', partition, normalized)
    this.attachContextMenu(wc, () => win)
    const prepared = this.prepareMainFrameUrl(normalized, partition)
    if (prepared.strippedParams.length > 0) {
      shieldManager.noteStrippedParams(wc.id, prepared.strippedParams)
    }
    this.peekState = {
      isOpen: true,
      id,
      url: prepared.url,
      title: prepared.url,
      isLoading: true,
      sourceTabId,
      spaceId: space.id
    }

    const isCurrentPeek = (): boolean =>
      this.peekWindow === win && this.peekView === peek && this.peekState.id === id
    const emit = (): void => {
      if (isCurrentPeek()) this.emitPeekState()
    }

    win.on('resize', () => this.layoutPeekView())
    win.on('leave-full-screen', () => {
      if (this.peekWindow !== win || !this.peekHtmlFullscreen) return
      this.peekHtmlFullscreen = false
      if (!wc.isDestroyed()) {
        void wc.executeJavaScript('document.exitFullscreen?.().catch(() => {})').catch(() => {})
      }
      this.layoutPeekView()
    })
    win.on('closed', () => {
      // A newer Peek may already have replaced this window.
      if (this.peekWindow !== win) return
      this.peekWindow = null
      this.peekView = null
      this.resetPeekState()
      try {
        if (!wc.isDestroyed()) wc.close()
      } catch {
        // ignore
      }
      this.broadcastSnapshot()
    })

    wc.on('did-finish-load', () => {
      if (!isCurrentPeek()) return
      this.peekState.isLoading = false
      void applyBoostsToWebContents(wc, storeManager.get().boosts)
      emit()
    })
    wc.on('did-fail-load', (_e, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      // Stale view or an aborted load (e.g. Peek closed mid-navigation).
      if (!isCurrentPeek() || !isMainFrame || errorCode === -3) return
      this.peekState.isLoading = false
      this.peekState.title = errorDescription || this.peekState.url
      emit()
    })
    wc.on('page-title-updated', (_e, title) => {
      if (!isCurrentPeek()) return
      this.peekState.title = title || this.peekState.url
      emit()
    })
    wc.on('did-navigate', (_e, navUrl) => {
      if (!isCurrentPeek()) return
      this.peekState.url = navUrl
      shieldManager.setTopUrl(wc.id, navUrl)
      emit()
    })
    wc.once('destroyed', () => {
      this.pendingWindowOpens.delete(wc.id)
      shieldManager.noteTabClosed(wc.id)
      shieldManager.unregisterWebContents(wc.id)
    })
    wc.setWindowOpenHandler((details) => {
      const nextUrl = details.url || ''
      const plan = planPageWindowOpen(details)
      if (plan.kind === 'native-popup') {
        this.pushPendingWindowOpen(wc.id, 'popup')
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.pagePopupWindowOptions(ses, plan.bounds)
        }
      }
      if (plan.kind === 'hidden-probe') {
        this.pushPendingWindowOpen(wc.id, 'probe')
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.hiddenWindowOpenProbeOptions(ses)
        }
      }
      const next = this.prepareMainFrameUrl(nextUrl, partition)
      if (next.strippedParams.length > 0) shieldManager.noteStrippedParams(wc.id, next.strippedParams)
      this.loadPageWhenReady(wc, partition, next.url)
      return { action: 'deny' }
    })
    wc.on('did-create-window', (child, details) => {
      const kind = this.takePendingWindowOpen(wc.id)
      if (kind === 'popup') this.setupPagePopupWindow(child, ses, partition)
      else this.adoptWindowOpenProbe(child, details.url)
    })
    wc.on('enter-html-full-screen', () => {
      if (!isCurrentPeek()) return
      this.peekHtmlFullscreen = true
      this.layoutPeekView()
    })
    wc.on('leave-html-full-screen', () => {
      if (!isCurrentPeek()) return
      this.peekHtmlFullscreen = false
      if (!win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false)
      this.layoutPeekView()
    })

    // Escape in the Peek header closes it; the page view handles Escape through
    // the shared shortcut registry (handleEscape -> shell relay -> closePeek).
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.key !== 'Escape' || this.peekWindow !== win) return
      event.preventDefault()
      this.closePeek()
    })
    win.webContents.on('did-finish-load', () => {
      if (!win.isDestroyed()) this.sendThemeTokensTo(win.webContents)
    })

    this.broadcastSnapshot()
    this.loadPageWhenReady(wc, partition, prepared.url, () => {
      if (!isCurrentPeek()) return
      this.peekState.isLoading = false
      emit()
    })
    try {
      if (this.rendererUrl) {
        await win.loadURL(`${this.rendererUrl}?mode=peek&id=${id}`)
      } else {
        await win.loadFile(this.rendererHtmlPath, { query: { mode: 'peek', id } })
      }
    } catch {
      // The window may have been closed while its header was loading.
      if (this.peekWindow === win) this.closePeek()
      return
    }
    if (win.isDestroyed() || this.peekWindow !== win) return
    win.contentView.addChildView(peek)
    this.layoutPeekView()
    win.show()
    if (!wc.isDestroyed()) wc.focus()
    emit()
  }

  closePeek(broadcast = true): void {
    const win = this.peekWindow
    const view = this.peekView
    if (!win && !view) {
      if (this.peekState.isOpen) {
        this.resetPeekState()
        if (broadcast) this.broadcastSnapshot()
      }
      return
    }
    if (this.peekHtmlFullscreen) {
      if (view && !view.webContents.isDestroyed()) {
        void view.webContents
          .executeJavaScript('document.exitFullscreen?.().catch(() => {})')
          .catch(() => {})
      }
      if (win && !win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false)
    }
    // Detach state first so the window's `closed` handler becomes a no-op.
    this.peekWindow = null
    this.peekView = null
    this.resetPeekState()
    if (view) {
      try {
        if (win && !win.isDestroyed()) win.contentView.removeChildView(view)
      } catch {
        // ignore
      }
      try {
        if (!view.webContents.isDestroyed()) view.webContents.close()
      } catch {
        // ignore
      }
    }
    if (win && !win.isDestroyed()) {
      try {
        win.close()
      } catch {
        try {
          win.destroy()
        } catch {
          // ignore
        }
      }
    }
    this.syncVisibleViews()
    if (broadcast) this.broadcastSnapshot()
  }

  async expandPeekToTab(): Promise<void> {
    if (!this.peekState.isOpen) return
    const { url, title, spaceId } = this.peekState
    this.closePeek()
    await this.createTab({
      url,
      title,
      tier: 'today',
      spaceId: spaceId || undefined,
      activate: true
    })
    if (this.mainWin && !this.mainWin.isDestroyed()) this.mainWin.focus()
  }

  /** Snapshot for the Peek window's own header renderer. */
  getPeekState(id: string): PeekState | null {
    if (!this.peekState.isOpen || this.peekState.id !== id) return null
    return { ...this.peekState }
  }

  /** Header actions for the Peek window: open as Lemini, expand to a tab, or close. */
  peekAction(id: string, action: 'expand' | 'lemini' | 'close'): void {
    if (!this.peekState.isOpen || this.peekState.id !== id) return
    if (action === 'close') {
      this.closePeek()
      return
    }
    if (action === 'expand') {
      void this.expandPeekToTab()
      return
    }
    const { url, spaceId } = this.peekState
    this.closePeek()
    void this.openLenoreMini(url, spaceId)
  }

  // Lemini Window
  async openLenoreMini(url = 'https://duckduckgo.com/', spaceId?: string): Promise<string> {
    const store = storeManager.get()
    const targetSpace =
      store.spaces.find((s) => s.id === (spaceId || store.activeSpaceId)) || store.spaces[0]
    const ses = await this.ensureSpaceSession(targetSpace)
    const partition = this.partitionForSpace(targetSpace)
    const id = randomUUID()
    const normalized = this.normalizeUrl(url)

    const win = new BrowserWindow({
      width: 560,
      height: 680,
      minWidth: 380,
      minHeight: 420,
      frame: false,
      backgroundColor: '#14141c',
      title: 'Lemini',
      icon: getAppIcon(),
      webPreferences: {
        preload: this.popupPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false
      }
    })
    // SEC-01: Lemini window is a popup view using the narrowed popup
    // bridge; its embedded page view right below is registered as `page`.
    hardenPrivilegedWebContents(win.webContents, {
      role: 'popup',
      isAllowedUrl: this.isTrustedRendererUrl
    })

    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: this.webViewPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        // Also run the sandboxed preload in iframes (fingerprinting guard only).
        nodeIntegrationInSubFrames: true,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#ffffff')

    const wc = view.webContents
    // SEC-01: sandboxed page view inside the Lemini window.
    registerSenderRole(wc, 'page')
    // Live keyboard shortcuts for this page view resolve through the shared
    // registry in main (same as tabs); scripted page events never reach here.
    wc.on('before-input-event', (event, input) => {
      this.noteLinkModifierInput(input)
      if (input.type !== 'keyDown' || this.shortcutRecording) return
      if (
        this.runShortcutFromInput({
          key: input.key,
          control: input.control,
          meta: input.meta,
          alt: input.alt,
          shift: input.shift
        })
      ) {
        event.preventDefault()
      }
    })
    applyWebRtcPolicy(win.webContents, isWebRtcLeakProtectionOn())
    applyWebRtcPolicy(wc, isWebRtcLeakProtectionOn())
    // Registered with Shields so fingerprinting protection + tab-scoped
    // counters apply inside Lemini as well.
    shieldManager.registerWebContents(wc.id, `mini:${id}`, partition, normalized)
    this.attachContextMenu(wc, () => win)
    const prepared = this.prepareMainFrameUrl(normalized, partition)
    if (prepared.strippedParams.length > 0) {
      shieldManager.noteStrippedParams(wc.id, prepared.strippedParams)
    }

    const state: LenoreMiniState = {
      id,
      url: prepared.url,
      title: prepared.url,
      spaceId: targetSpace.id,
      isLoading: true,
      canGoBack: false,
      canGoForward: false
    }

    const entry: LenoreMiniEntry = { win, view, state, htmlFullscreen: false, partition }
    this.lenoreMiniWindows.set(id, entry)

    const layoutView = (): void => {
      if (win.isDestroyed()) return
      const [w, h] = win.getContentSize()
      if (entry.htmlFullscreen) {
        view.setBounds({ x: 0, y: 0, width: w, height: h })
      } else {
        view.setBounds({ x: 0, y: 46, width: w, height: Math.max(100, h - 46) })
      }
    }

    win.on('resize', layoutView)
    win.on('leave-full-screen', () => {
      if (!entry.htmlFullscreen) return
      entry.htmlFullscreen = false
      layoutView()
    })
    win.on('closed', () => {
      try {
        if (!view.webContents.isDestroyed()) view.webContents.close()
      } catch {
        // ignore
      }
      this.lenoreMiniWindows.delete(id)
    })

    const emitLenoreMiniState = (): void => {
      if (!win.isDestroyed()) {
        win.webContents.send('lenore:mini-state', { ...state })
      }
    }

    wc.once('destroyed', () => {
      shieldManager.noteTabClosed(wc.id)
      shieldManager.unregisterWebContents(wc.id)
    })
    wc.on('enter-html-full-screen', () => {
      entry.htmlFullscreen = true
      layoutView()
    })
    wc.on('leave-html-full-screen', () => {
      entry.htmlFullscreen = false
      layoutView()
    })
    wc.on('did-start-loading', () => {
      state.isLoading = true
      emitLenoreMiniState()
    })
    wc.on('did-stop-loading', () => {
      state.isLoading = false
      state.canGoBack = wc.canGoBack()
      state.canGoForward = wc.canGoForward()
      emitLenoreMiniState()
    })
    wc.on('did-navigate', (_e, navUrl) => {
      state.url = navUrl
      state.canGoBack = wc.canGoBack()
      state.canGoForward = wc.canGoForward()
      shieldManager.setTopUrl(wc.id, navUrl)
      emitLenoreMiniState()
    })
    wc.on('page-title-updated', (_e, title) => {
      state.title = title || state.url
      emitLenoreMiniState()
    })
    wc.on('did-finish-load', () => {
      void applyBoostsToWebContents(wc, storeManager.get().boosts)
    })
    wc.on('did-fail-load', (_e, errorCode, _errorDescription, _validatedURL, isMainFrame) => {
      // Ignore aborted loads (e.g. the user navigated away mid-load).
      if (!isMainFrame || errorCode === -3) return
      state.isLoading = false
      emitLenoreMiniState()
    })

    win.webContents.on('did-finish-load', () => {
      this.sendThemeTokensTo(win.webContents)
    })
    if (this.rendererUrl) {
      await win.loadURL(`${this.rendererUrl}?mode=lenore-mini&id=${id}&spaceId=${targetSpace.id}`)
    } else {
      await win.loadFile(this.rendererHtmlPath, {
        query: { mode: 'lenore-mini', id, spaceId: targetSpace.id }
      })
    }

    win.contentView.addChildView(view)
    layoutView()
    this.loadPageWhenReady(wc, entry.partition, prepared.url, () => {
      state.isLoading = false
      emitLenoreMiniState()
    })
    emitLenoreMiniState()
    return id
  }

  getLenoreMiniState(id: string): LenoreMiniState | null {
    return this.lenoreMiniWindows.get(id)?.state ?? null
  }

  lenoreMiniAction(id: string, action: 'back' | 'forward' | 'reload' | 'promote' | 'close', url?: string): void {
    const entry = this.lenoreMiniWindows.get(id)
    if (!entry) return
    const wc = entry.view.webContents
    switch (action) {
      case 'back':
        if (wc.canGoBack()) wc.goBack()
        break
      case 'forward':
        if (wc.canGoForward()) wc.goForward()
        break
      case 'reload':
        if (!url) wc.reload()
        break
      case 'promote':
        void this.createTab({
          url: entry.state.url,
          title: entry.state.title,
          tier: 'today',
          spaceId: entry.state.spaceId,
          activate: true
        })
        if (!entry.win.isDestroyed()) entry.win.close()
        this.mainWin?.focus()
        break
      case 'close':
        if (!entry.win.isDestroyed()) entry.win.close()
        break
    }
    if (url) {
      const next = this.prepareMainFrameUrl(this.normalizeUrl(url), entry.partition)
      if (next.strippedParams.length > 0 && !wc.isDestroyed()) {
        shieldManager.noteStrippedParams(wc.id, next.strippedParams)
      }
      this.loadPageWhenReady(wc, entry.partition, next.url)
    }
  }

  // Air Traffic Control
  private resolveIncomingRoute(url: string, sourceApp: string) {
    const store = storeManager.get()
    return resolveAirTrafficRoute(
      store.airTrafficRules,
      url,
      store.activeSpaceId,
      sourceApp,
      store.settings.defaultLenoreMiniForExternal
    )
  }

  testIncomingUrl(
    url: string,
    sourceApp = '*'
  ): { spaceId: string; lenoreMini: boolean; ruleName?: string } {
    const route = this.resolveIncomingRoute(url, sourceApp)
    return {
      spaceId: route.spaceId,
      lenoreMini: route.openInLenoreMini,
      ruleName: route.matchedRule?.name
    }
  }

  async routeIncomingUrl(url: string, sourceApp = '*'): Promise<{ spaceId: string; lenoreMini: boolean; ruleName?: string }> {
    const route = this.resolveIncomingRoute(url, sourceApp)
    if (route.openInLenoreMini) {
      await this.openLenoreMini(url, route.spaceId)
    } else {
      await this.switchSpace(route.spaceId)
      await this.createTab({ url, tier: 'today', spaceId: route.spaceId, activate: true })
      this.mainWin?.show()
      this.mainWin?.focus()
    }
    return {
      spaceId: route.spaceId,
      lenoreMini: route.openInLenoreMini,
      ruleName: route.matchedRule?.name
    }
  }

  upsertAirTrafficRule(rule: AirTrafficRule): void {
    const store = storeManager.get()
    const idx = store.airTrafficRules.findIndex((r) => r.id === rule.id)
    if (idx >= 0) store.airTrafficRules[idx] = rule
    else store.airTrafficRules.push(rule)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  deleteAirTrafficRule(ruleId: string): void {
    const store = storeManager.get()
    store.airTrafficRules = store.airTrafficRules.filter((r) => r.id !== ruleId)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  // Boosts & Zap Tool
  upsertBoost(boost: BoostRule): void {
    const store = storeManager.get()
    const idx = store.boosts.findIndex((b) => b.id === boost.id)
    if (idx >= 0) store.boosts[idx] = boost
    else store.boosts.push(boost)
    storeManager.scheduleSave()
    this.reapplyAllBoosts()
    this.broadcastSnapshot()
  }

  deleteBoost(boostId: string): void {
    const store = storeManager.get()
    store.boosts = store.boosts.filter((b) => b.id !== boostId)
    storeManager.scheduleSave()
    this.reapplyAllBoosts()
    this.broadcastSnapshot()
  }

  private reapplyAllBoosts(): void {
    const boosts = storeManager.get().boosts
    for (const entry of this.views.values()) {
      void applyBoostsToWebContents(entry.view.webContents, boosts)
    }
  }

  private addZappedSelectorForUrl(urlStr: string, selector: string): void {
    let hostname = ''
    try {
      hostname = new URL(urlStr).hostname
    } catch {
      return
    }
    if (!hostname) return
    const store = storeManager.get()
    let rule = store.boosts.find((b) => b.domain.toLowerCase() === hostname.toLowerCase())
    if (!rule) {
      rule = {
        id: randomUUID(),
        domain: hostname,
        enabled: true,
        name: `${hostname} Boost`,
        customCss: '',
        zappedSelectors: []
      }
      store.boosts.push(rule)
    }
    if (!rule.zappedSelectors.includes(selector)) {
      rule.zappedSelectors.push(selector)
    }
    rule.enabled = true
    storeManager.scheduleSave()
    this.reapplyAllBoosts()
    this.broadcastSnapshot()
  }

  async toggleZapMode(): Promise<boolean> {
    const store = storeManager.get()
    if (!store.activeTabId) return false
    const entry = this.views.get(store.activeTabId)
    if (!entry || entry.view.webContents.isDestroyed()) return false
    this.zapActive = !this.zapActive
    await entry.view.webContents.executeJavaScript(ZAP_MODE_SCRIPT).catch(() => {})
    this.emitShellEvent('lenore:zap-state', this.zapActive)
    return this.zapActive
  }

  // Case Files (Easel hubs) + Live Web Captures
  /**
   * Writes a normalized Case Files hub back into the store. The record's id and
   * Space membership never change through an update, the title is sanitized and
   * every tab open on the hub picks up the new title.
   */
  private commitCaseHub(easelId: string, hub: Easel): Easel | null {
    const store = storeManager.get()
    const idx = store.easels.findIndex((e) => e.id === easelId)
    if (idx < 0) return null
    const prev = store.easels[idx]
    const next = ensureCaseFilesHub(hub)
    next.id = prev.id
    next.spaceId = prev.spaceId
    next.title = normalizeCaseTitle(next.title)
    next.updatedAt = Date.now()
    store.easels[idx] = next
    for (const tab of store.tabs) {
      if (tab.easelId === next.id) tab.title = next.title
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return next
  }

  /** Id of the first card present in `after` but not in `before`. */
  private findAddedCaseCardId(before: Easel, after: Easel): string | null {
    for (const folder of after.folders ?? []) {
      const prev = before.folders?.find((f) => f.id === folder.id)
      const known = new Set((prev?.cards ?? []).map((c) => c.id))
      const added = folder.cards.find((c) => !known.has(c.id))
      if (added) return added.id
    }
    return null
  }

  async createEasel(
    spaceId: string,
    title = 'New Case Files Board'
  ): Promise<{ easel: Easel; tab: BrowserTab }> {
    const store = storeManager.get()
    const now = Date.now()
    // Open the brand-new board straight onto its first folder: creating a board
    // should land on the canvas (like the Easel it replaces), not on a lobby
    // that holds a single untouched folder. "Back" still shows the hub home.
    const firstFolder = { ...createDefaultFolder(), name: 'CASE 01' }
    const easel = ensureCaseFilesHub({
      id: randomUUID(),
      spaceId,
      title: normalizeCaseTitle(title, 'New Case Files Board'),
      backgroundColor: '#211a16',
      updatedAt: now,
      folders: [firstFolder],
      activeFolderId: firstFolder.id
    })
    store.easels.push(easel)
    const tab = await this.createTab({
      title: easel.title,
      tier: 'pinned',
      spaceId,
      easelId: easel.id,
      activate: true
    })
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return { easel, tab }
  }

  updateEasel(easel: Easel): void {
    if (!easel || typeof easel !== 'object' || typeof easel.id !== 'string' || !easel.id) return
    this.commitCaseHub(easel.id, easel)
  }

  async deleteEasel(easelId: string): Promise<void> {
    const store = storeManager.get()
    const idx = store.easels.findIndex((e) => e.id === easelId)
    if (idx < 0) return
    store.easels.splice(idx, 1)
    const removedTabIds = new Set(store.tabs.filter((t) => t.easelId === easelId).map((t) => t.id))
    store.tabs = store.tabs.filter((t) => t.easelId !== easelId)
    for (const removedId of removedTabIds) this.notifyAutofillTabClosed(removedId)

    // Deleting a hub closes its tabs; a split view involving one of them ends
    // and its surviving partner takes over the window.
    let splitPartnerId: string | null = null
    let splitCleared = false
    if (store.splitTabs && store.splitTabs.some((id) => removedTabIds.has(id))) {
      splitPartnerId = store.splitTabs.find((id) => !removedTabIds.has(id)) ?? null
      store.splitTabs = null
      splitCleared = true
    }

    if (store.activeTabId && removedTabIds.has(store.activeTabId)) {
      const spaceTabs = store.tabs.filter(
        (t) => t.spaceId === store.activeSpaceId || t.tier === 'favorite'
      )
      const next =
        (splitPartnerId ? store.tabs.find((t) => t.id === splitPartnerId) : null) ||
        spaceTabs[spaceTabs.length - 1] ||
        store.tabs[0] ||
        null
      store.activeTabId = next ? next.id : null
      if (next) await this.activateTab(next.id)
      else this.syncVisibleViews()
    } else if (splitCleared) {
      this.syncVisibleViews()
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /**
   * Pins a page or link URL to a Case Files board in the given Space (page
   * context menu → "Add page to Case Files" / "Pin link to Case Files"). The
   * card goes into the hub's active folder, or its first folder. Chooses the
   * hub open in the active tab, else one with an open folder, else the most
   * recently updated hub in that Space; creates a board when the Space has none.
   */
  pinUrlToEasel(
    spaceId: string,
    input: { url: string; title?: string; kind?: 'webpage' | 'link' }
  ): { easelId: string; cardId: string } | null {
    const url = normalizeCaseUrl(input?.url)
    if (!url) return null
    const store = storeManager.get()
    const targetSpace = store.spaces.find((s) => s.id === spaceId) ?? store.spaces[0]
    if (!targetSpace) return null
    const payload = { url, title: input.title, kind: input.kind }
    const inSpace = store.easels.filter((e) => e.spaceId === targetSpace.id)
    const activeTab = store.tabs.find((t) => t.id === store.activeTabId)
    const target =
      inSpace.find((e) => e.id === activeTab?.easelId) ??
      inSpace.find((e) => Boolean(e.activeFolderId)) ??
      inSpace.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]

    if (target) {
      const before = ensureCaseFilesHub(target)
      const after = pinUrlToEaselHub(before, payload)
      if (after === before) return null
      const committed = this.commitCaseHub(target.id, after)
      if (!committed) return null
      const cardId = this.findAddedCaseCardId(before, committed)
      return cardId ? { easelId: committed.id, cardId } : null
    }

    const now = Date.now()
    const base = ensureCaseFilesHub({
      id: randomUUID(),
      spaceId: targetSpace.id,
      title: 'Case Files',
      backgroundColor: '#211a16',
      updatedAt: now,
      folders: [{ ...createDefaultFolder(), name: 'EVIDENCE' }]
    })
    const pinned = pinUrlToEaselHub(base, payload)
    if (pinned === base) return null
    pinned.updatedAt = now
    store.easels.push(pinned)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    const cardId = this.findAddedCaseCardId(base, pinned)
    return cardId ? { easelId: pinned.id, cardId } : null
  }

  async captureWebForEasel(easelId: string, url: string, itemId?: string): Promise<EaselItem | null> {
    const store = storeManager.get()
    const easel = store.easels.find((e) => e.id === easelId)
    if (!easel) return null

    const space = store.spaces.find((s) => s.id === easel.spaceId) || store.spaces[0]
    const ses = await this.ensureSpaceSession(space)
    const partition = this.partitionForSpace(space)
    const prepared = this.prepareMainFrameUrl(this.normalizeUrl(url), partition)
    const normalized = prepared.url
    if (prepared.strippedParams.length > 0) shieldManager.noteStrippedParams(null, prepared.strippedParams)

    let dataUrl = ''
    let capturedTitle = normalized

    // Fast path: reuse an already-awake WebContentsView if same URL
    for (const entry of this.views.values()) {
      if (!entry.view.webContents.isDestroyed() && entry.view.webContents.getURL() === normalized) {
        const image = await entry.view.webContents.capturePage()
        dataUrl = image.toJPEG(82).toString('base64')
        dataUrl = `data:image/jpeg;base64,${dataUrl}`
        capturedTitle = entry.view.webContents.getTitle() || normalized
        break
      }
    }

    // Offscreen temporary capture view (destroyed immediately -> 0 lingering processes)
    if (!dataUrl) {
      const capWin = new BrowserWindow({
        show: false,
        width: 1120,
        height: 760,
        webPreferences: {
          session: ses,
          // Same sandboxed page preload as tabs so fingerprinting protection
          // (and Shields site rules) apply to the capture view too.
          preload: this.webViewPreloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: true,
          sandbox: true,
          spellcheck: false
        }
      })
      applyWebRtcPolicy(capWin.webContents, isWebRtcLeakProtectionOn())
      // SEC-01: offscreen capture window loads untrusted pages with the
      // sandboxed page preload, so it only gets the `page` role.
      registerSenderRole(capWin.webContents, 'page')
      shieldManager.registerWebContents(capWin.webContents.id, `easel:${easelId}`, partition, normalized)
      try {
        if (await this.waitForExternalUblock(partition, normalized)) {
          await capWin.loadURL(normalized)
          await new Promise((r) => setTimeout(r, 900))
          capturedTitle = capWin.webContents.getTitle() || normalized
          const img = await capWin.webContents.capturePage()
          dataUrl = `data:image/jpeg;base64,${img.toJPEG(82).toString('base64')}`
        }
      } catch (err) {
        console.warn('[Easel Capture] Failed:', err)
      } finally {
        if (!capWin.isDestroyed()) {
          shieldManager.unregisterWebContents(capWin.webContents.id)
          capWin.close()
        }
      }
    }

    if (!dataUrl) return null

    // The board may have been edited while the capture was in flight, so apply
    // the snapshot to the live record instead of the stale reference fetched
    // before the awaits (otherwise concurrent edits would be lost).
    const live = storeManager.get().easels.find((e) => e.id === easelId)
    if (!live) return null
    let hub = ensureCaseFilesHub(live)
    const now = Date.now()
    let targetFolderId =
      hub.activeFolderId && hub.folders.some((f) => f.id === hub.activeFolderId)
        ? hub.activeFolderId
        : hub.folders[0]?.id
    let card: CaseCard | null = null

    // Refresh path: `itemId` names an existing capture card on any folder.
    if (typeof itemId === 'string' && itemId) {
      const holder = hub.folders.find((f) =>
        f.cards.some((c) => c.id === itemId && c.type === 'capture')
      )
      if (holder) {
        const prev = holder.cards.find((c) => c.id === itemId)
        if (prev) {
          hub = updateCaseCard(hub, holder.id, itemId, {
            url: normalized,
            snapshotDataUrl: dataUrl,
            lastCapturedAt: now,
            // Keep a user-edited card title; fill in the page title otherwise.
            title: prev.title.trim() ? prev.title : capturedTitle
          })
          card =
            hub.folders.find((f) => f.id === holder.id)?.cards.find((c) => c.id === itemId) ?? null
        }
      }
    }

    // New capture card (or a requested id that no longer exists): pin it into
    // the active folder at the next grid slot.
    if (!card) {
      const folderId = targetFolderId ?? hub.folders[0]?.id
      if (!folderId) return null
      const folder = hub.folders.find((f) => f.id === folderId)
      if (!folder) return null
      const pos = seedNextCardPosition(folder.cards)
      const requestedId = typeof itemId === 'string' && itemId.trim() ? itemId.trim().slice(0, 80) : ''
      const newCardId = requestedId && !hub.folders.some((f) => f.cards.some((c) => c.id === requestedId))
        ? requestedId
        : createCaseId('c')
      hub = addCaseCard(hub, folderId, {
        id: newCardId,
        type: 'capture',
        title: capturedTitle,
        content: '',
        x: pos.x,
        y: pos.y,
        rot: 0,
        priority: 'medium',
        url: normalized,
        snapshotDataUrl: dataUrl,
        lastCapturedAt: now,
        refreshIntervalSec: 0
      })
      targetFolderId = folderId
      const nextFolder = hub.folders.find((f) => f.id === folderId)
      card = nextFolder?.cards.find((c) => c.id === newCardId) ?? null
    }

    if (!card) return null
    if (!this.commitCaseHub(easelId, hub)) return null

    // Legacy EaselItem shape (width/height kept for the preload bridge type).
    return {
      id: card.id,
      type: 'capture',
      x: card.x,
      y: card.y,
      width: 380,
      height: 260,
      url: card.url,
      title: card.title,
      content: card.content,
      snapshotDataUrl: card.snapshotDataUrl,
      lastCapturedAt: card.lastCapturedAt,
      refreshIntervalSec: card.refreshIntervalSec
    }
  }

  // uBlock Origin Dashboard / Popup
  async openUblockDashboard(): Promise<void> {
    this.closeExtensionPopup(false)
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId)
    if (!space) return
    const info = adblockManager.getUblockInfo(this.partitionForSpace(space))
    if (info.dashboardUrl) {
      await this.createTab({
        url: info.dashboardUrl,
        title: 'uBlock Origin Dashboard',
        tier: 'today',
        spaceId: space.id,
        activate: true
      })
    }
  }

  /**
   * Opens the extension action popup as an anchored panel inside the window
   * (like Chrome/Edge/Dia) instead of a separate OS window. The panel is a
   * rounded WebContentsView layered over the page, and the shell renders a
   * click-catcher + shadow behind it so it closes on outside clicks/Esc.
   */
  async openUblockPopupWindow(anchor?: {
    x: number
    y: number
    width: number
    height: number
  }): Promise<void> {
    const ownerId = 'ublock-origin'
    if (this.extensionPopupState.isOpen && this.extensionPopupOwnerId === ownerId) {
      this.closeExtensionPopup()
      return
    }
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId)
    if (!space) return
    const info = adblockManager.getUblockInfo(this.partitionForSpace(space))
    if (!info.popupUrl) return

    const ses = await this.ensureSpaceSession(space)
    const activeEntry = store.activeTabId ? this.views.get(store.activeTabId) : undefined
    const tabParam =
      activeEntry && !activeEntry.view.webContents.isDestroyed()
        ? `?tabId=${activeEntry.view.webContents.id}`
        : ''

    this.openExtensionPopupView(ses, `${info.popupUrl}${tabParam}`, anchor, space.id, ownerId)
  }

  /** Short notice surfaced as a shell toast (top bar and popover both route here). */
  private notifyExtensionNotice(text: string): void {
    this.emitShellEvent('lenore:extension-notice', { text })
  }

  /**
   * Resolves an extension action against the active Space's live session
   * (ensuring the Space session and its extensions are loaded first).
   */
  private async resolveExtensionAction(id: string): Promise<{
    space: Space
    ses: Session
    action: ExtensionActionInfo
  } | null> {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId)
    if (!space) return null
    const ses = await this.ensureSpaceSession(space)
    const action = extensionManager.resolveAction(
      id,
      this.partitionForSpace(space),
      space.isolation === 'ephemeral'
    )
    if (!action) return null
    return { space, ses, action }
  }

  /** Action metadata for an extension icon in the active Space. */
  async getExtensionActionInfo(id: string): Promise<ExtensionActionInfo | null> {
    const resolved = await this.resolveExtensionAction(id)
    return resolved ? resolved.action : null
  }

  /**
   * Left-click / Open routing for an extension action:
   * - default_popup declared and loaded → anchored popup WebContentsView;
   * - no default_popup, options page declared and loaded → open the options
   *   page in a new tab;
   * - declared popup/options page but not loaded in this Space's session →
   *   notice only;
   * - nothing openable (no popup, no options page) → notice with the host's
   *   explanation. No-popup actions dispatch chrome.action.onClicked into the
   *   extension's own worker (see dispatchExtensionActionClicked); the
   *   options page is only a fallback when no click handler acks. Space
   *   ON/OFF is never driven by the icon click.
   */
  async openStoreExtensionPopup(
    extensionId: string,
    anchor?: { x: number; y: number; width: number; height: number },
    floatingSidebar = false
  ): Promise<ExtensionOpenResult> {
    // Clicking the same pinned extension twice toggles its popup closed;
    // clicking a different extension switches the popup over to it.
    if (this.extensionPopupState.isOpen && this.extensionPopupOwnerId === extensionId) {
      this.closeExtensionPopup()
      return { outcome: 'popup' }
    }
    if (!this.mainWin || this.mainWin.isDestroyed()) {
      return { outcome: 'none', note: 'The Lenore window is not available for this extension action.' }
    }
    const resolved = await this.resolveExtensionAction(extensionId)
    if (!resolved) {
      return {
        outcome: 'none',
        note: 'This extension is not installed in the active Space (or the ID is unknown).'
      }
    }
    const { space, ses, action } = resolved
    if (!action.enabled) {
      return { outcome: 'none', note: `${action.name} is turned off in Settings › Extensions.` }
    }
    if (action.popupUrl && action.loadedInSession) {
      // Anchors measured inside the floating sidebar overlay are relative to the
      // overlay WebContentsView, which sits at the page viewport origin.
      // Without an explicit anchor (Extensions popover row, Settings panel),
      // open under the puzzle-piece toolbar button so the popup lines up with it.
      const windowAnchor =
        anchor && floatingSidebar
          ? {
              x: anchor.x + this.contentBounds.x,
              y: anchor.y + this.contentBounds.y,
              width: anchor.width,
              height: anchor.height
            }
          : (anchor ?? this.extensionsMenuAnchor ?? undefined)
      this.openExtensionPopupView(ses, action.popupUrl, windowAnchor, space.id, extensionId, () => {
        // The declared popup page failed to load: report it; do not hijack the
        // click into Options or Settings.
        this.notifyExtensionNotice(`${action.name}: its popup could not be loaded in this Space.`)
      })
      return { outcome: 'popup' }
    }
    if (action.popupUrl) {
      // Declares a popup, but this Space's session does not have it loaded.
      const note = `${action.name} is not loaded in ${space.name}, so its popup cannot open here.${
        space.isolation === 'ephemeral' ? ' Ephemeral Space sessions reset on each visit.' : ''
      }`
      this.notifyExtensionNotice(note)
      return { outcome: 'none', note }
    }
    // No default_popup: dispatch chrome.action.onClicked into the
    // extension's own worker so its handler decides what to open (Local
    // Memory opens dashboard.html via tabs.create). Electron registers the
    // listener but never fires it; the SW shim preload replays the click.
    if (!action.loadedInSession) {
      const note =
        action.issue ||
        `${action.name} is not loaded in ${space.name}, so its action cannot open here.${
          space.isolation === 'ephemeral' ? ' Ephemeral Space sessions reset on each visit.' : ''
        }`
      this.notifyExtensionNotice(note)
      return { outcome: 'none', note }
    }
    if (action.actionKind !== 'none') {
      const dispatched = await this.dispatchExtensionActionClicked(ses, extensionId, space.id)
      if (dispatched) return { outcome: 'action' }
      if (action.optionsUrl) {
        await this.openStoreExtensionOptions(extensionId)
        return { outcome: 'options' }
      }
      const note =
        action.issue ||
        `${action.name}: no popup or options page is declared, and the extension did not respond to the toolbar click.`
      this.notifyExtensionNotice(note)
      return { outcome: 'none', note }
    }
    const note =
      action.issue || `${action.name} declares no toolbar action, popup, or options page.`
    this.notifyExtensionNotice(note)
    return { outcome: 'none', note }
  }

  /**
   * Registers the MV3 service-worker shim preload on a session exactly once.
   * Sessions without MV3 extensions are unaffected (no worker ever runs the
   * preload). Registration failures are logged, never fatal.
   */
  private registerExtensionServiceWorkerPreload(ses: Session): void {
    if (this.extShimRegisteredSessions.has(ses)) return
    this.extShimRegisteredSessions.add(ses)
    try {
      const api = ses as unknown as {
        registerPreloadScript?: (script: {
          type: 'service-worker'
          filePath: string
          id: string
        }) => string
      }
      if (typeof api.registerPreloadScript === 'function') {
        const registeredId = api.registerPreloadScript({
          type: 'service-worker',
          filePath: this.extServiceWorkerPreloadPath,
          id: 'lenore-ext-sw-shim'
        })
        // Dev diagnostic: confirm Electron kept the registration (a duplicate
        // id is silently ignored, and an unreadable filePath would fail at
        // worker start, so log what the session actually holds).
        try {
          const scripts = (
            ses as unknown as {
              getPreloadScripts?: () => Array<{
                id?: string
                type?: string
                filePath?: string
              }>
            }
          ).getPreloadScripts?.()
          console.warn(
            '[ext-api] SW preload registered:',
            registeredId,
            JSON.stringify(scripts)
          )
        } catch {
          // ignore diagnostic failures
        }
      } else {
        console.warn('[ext-api] session.registerPreloadScript unavailable; MV3 shims not installed')
      }
    } catch (err) {
      console.warn('[ext-api] Could not register the MV3 service-worker shim preload:', err)
    }
  }

  /** Structured, rate-limited dev log for chrome.* APIs the host does not implement. */
  private logExtMissingApi(extId: string, api: string): void {
    const key = `${extId}|${api}`
    const now = Date.now()
    const last = this.extApiMissingWarned.get(key)
    if (last !== undefined && now - last < 30_000) return
    if (this.extApiMissingWarned.size > 500) this.extApiMissingWarned.clear()
    this.extApiMissingWarned.set(key, now)
    console.warn(`[ext-api] ${extId || '(unknown extension)'} accessed unimplemented ${api}`)
  }

  /** Active tab of a Space in chrome.tab shape (for action.onClicked payloads). */
  private chromeTabForSpace(spaceId: string): Record<string, unknown> | undefined {
    const store = storeManager.get()
    const tab =
      store.tabs.find((t) => t.id === store.activeTabId && t.spaceId === spaceId) ||
      store.tabs.find((t) => t.spaceId === spaceId)
    if (!tab) return undefined
    const entry = this.views.get(tab.id)
    const wc = entry && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null
    return {
      id: this.chromeTabId(tab.id),
      url: wc ? wc.getURL() : tab.url,
      title: wc ? wc.getTitle() : tab.title,
      active: tab.id === store.activeTabId,
      windowId: 1,
      index: store.tabs.filter((t) => t.spaceId === spaceId).findIndex((t) => t.id === tab.id)
    }
  }

  /** Stable numeric chrome.tab id for a Lenore tab id. */
  private chromeTabId(lenoreTabId: string): number {
    let hash = 5381
    for (let i = 0; i < lenoreTabId.length; i++) {
      hash = ((hash << 5) + hash + lenoreTabId.charCodeAt(i)) | 0
    }
    return Math.abs(hash) % 2_000_000_000
  }

  private lenoreTabIdForChromeId(chromeId: number): string | undefined {
    return storeManager
      .get()
      .tabs.find((t) => this.chromeTabId(t.id) === chromeId)?.id
  }

  /** Live URL of a tab (page view URL when attached, else the stored URL). */
  private extensionTabUrl(tab: BrowserTab): string {
    const entry = this.views.get(tab.id)
    const wc = entry && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null
    return (wc ? wc.getURL() : '') || tab.url || ''
  }

  /**
   * Records an activeTab grant for the Space's active tab. Called only from
   * the user's toolbar-row click path (dispatchExtensionActionClicked), which
   * is the Lenore equivalent of Chrome's activeTab gesture.
   */
  private grantExtActiveTab(extId: string, spaceId: string): void {
    const now = Date.now()
    for (const [key, grant] of this.extActiveTabGrants) {
      if (grant.expiresAt <= now) this.extActiveTabGrants.delete(key)
    }
    const store = storeManager.get()
    const active =
      store.tabs.find((t) => t.id === store.activeTabId && t.spaceId === spaceId) ||
      store.tabs.find((t) => t.spaceId === spaceId)
    if (!active) return
    const key = `${extId}|${spaceId}|${active.id}`
    this.extActiveTabGrants.set(key, {
      extId,
      spaceId,
      tabId: active.id,
      expiresAt: now + 5 * 60_000
    })
  }

  private hasExtActiveTabGrant(extId: string, spaceId: string, tabId: string): boolean {
    const grant = this.extActiveTabGrants.get(`${extId}|${spaceId}|${tabId}`)
    if (!grant) return false
    if (grant.expiresAt <= Date.now()) {
      this.extActiveTabGrants.delete(`${extId}|${spaceId}|${tabId}`)
      return false
    }
    return true
  }

  /** Drops every activeTab grant bound to a tab (it navigated or closed). */
  private revokeExtActiveTabGrantsForTab(tabId: string): void {
    if (this.extActiveTabGrants.size === 0) return
    for (const [key, grant] of this.extActiveTabGrants) {
      if (grant.tabId === tabId) this.extActiveTabGrants.delete(key)
    }
  }

  /** Stores the sanitized basename the download pipeline should use for a URL. */
  private setExtDownloadFilenameHint(ses: Session, url: string, filename: string): void {
    const now = Date.now()
    let hints = this.extDownloadFilenameHints.get(ses)
    if (!hints) {
      hints = new Map()
      this.extDownloadFilenameHints.set(ses, hints)
    }
    for (const [key, hint] of hints) {
      if (now - hint.at > 60_000 || hints.size > 32) hints.delete(key)
    }
    hints.set(url, { filename, at: now })
  }

  /** Single-use: returns and removes the filename hint for this session + URL. */
  private consumeExtDownloadFilenameHint(ses: Session, url: string): string | undefined {
    const hints = this.extDownloadFilenameHints.get(ses)
    if (!hints) return undefined
    const hint = hints.get(url)
    if (!hint) return undefined
    hints.delete(url)
    if (Date.now() - hint.at > 60_000) return undefined
    return hint.filename
  }

  /** Drops a hint that will not be consumed (download never started). */
  private clearExtDownloadFilenameHint(ses: Session, url: string): void {
    this.extDownloadFilenameHints.get(ses)?.delete(url)
  }

  /** Stable token for a Session object, used in handoff keys. */
  private downloadSessionKey(ses: Session): string {
    let id = this.downloadSessionKeys.get(ses)
    if (id === undefined) {
      id = this.nextDownloadSessionKey++
      this.downloadSessionKeys.set(ses, id)
    }
    return `s${id}`
  }

  /** Display name for a verified extension id, for generic handoff labels. */
  private extensionNameForId(extId: string): string {
    try {
      const installed = extensionManager.get(extId)
      if (installed?.name) return installed.name
    } catch {
      // ignore: fall back to the generic label
    }
    return 'External download manager'
  }

  /** Loaded extensions in this session whose manifest grants the "downloads" permission. */
  private extensionsWithDownloadsPermission(ses: Session): string[] {
    const ids: string[] = []
    try {
      const list = ses.extensions?.getAllExtensions?.() || []
      for (const ext of list) {
        try {
          if (permissionPolicyFromManifest(ext.manifest).permissions.includes('downloads')) {
            if (typeof ext.id === 'string' && !ids.includes(ext.id)) ids.push(ext.id)
          }
        } catch {
          // ignore malformed manifests
        }
      }
    } catch {
      // session without extensions support
    }
    return ids
  }

  /** Marks a URL as started by chrome.downloads.download for this session. */
  private markExtInitiatedDownload(ses: Session, url: string): void {
    let map = this.extInitiatedDownloads.get(ses)
    if (!map) {
      map = new Map()
      this.extInitiatedDownloads.set(ses, map)
    }
    const now = Date.now()
    for (const [key, at] of map) {
      if (now - at > 60_000 || map.size > 32) map.delete(key)
    }
    map.set(url, now)
  }

  /** Single-use: true when this URL was started by an extension's downloads.download. */
  private consumeExtInitiatedDownload(ses: Session, url: string): boolean {
    const map = this.extInitiatedDownloads.get(ses)
    if (!map) return false
    const at = map.get(url)
    if (at === undefined) return false
    map.delete(url)
    return Date.now() - at < 60_000
  }

  private clearExtInitiatedDownload(ses: Session, url: string): void {
    this.extInitiatedDownloads.get(ses)?.delete(url)
  }

  /** Read-only check for a pending re-issue marker (does not consume it). */
  private peekReissueMarker(ses: Session, url: string): boolean {
    const marker = this.reissueMarkers.get(ses)?.get(url)
    return marker !== undefined && Date.now() - marker.at < 60_000
  }

  /**
   * Sends chrome.downloads.onCreated then onDeterminingFilename for a
   * handoff download to every loaded extension with the "downloads"
   * permission in this session. Electron 45 has no native chrome.downloads
   * events for browser downloads (verified by spike), so the host dispatches
   * them over the service-worker channel the shim listens on. Best-effort,
   * never throws.
   */
  private emitExtensionDownloadEvent(
    ses: Session,
    extensionIds: string[],
    claim: PendingDownloadClaim,
    item: Electron.DownloadItem,
    metadata?: { mimeType: string; totalBytes: number }
  ): void {
    const downloadId = claim.downloadId
    let mime = metadata?.mimeType || ''
    let totalBytes = Math.max(0, metadata?.totalBytes || 0)
    if (!metadata) {
      try {
        mime = item.getMimeType() || ''
        totalBytes = Math.max(0, item.getTotalBytes())
      } catch {
        // item already destroyed
      }
    }
    const downloadItem = {
      id: downloadId,
      url: claim.url,
      finalUrl: claim.url,
      filename: claim.filename,
      mime,
      totalBytes,
      receivedBytes: 0,
      state: 'in_progress',
      paused: false,
      canResume: false,
      danger: 'safe',
      exists: false,
      startTime: new Date().toISOString()
    }
    void (async () => {
      const sws = (ses as unknown as { serviceWorkers?: Session['serviceWorkers'] }).serviceWorkers
      if (!sws) return
      for (const extId of extensionIds) {
        const scope = `chrome-extension://${extId}/`
        let worker: ServiceWorkerMain | undefined
        try {
          const running = typeof sws.getAllRunning === 'function' ? sws.getAllRunning() : {}
          for (const key of Object.keys(running)) {
            const versionId = Number(key)
            const rawInfo =
              typeof sws.getInfoFromVersionID === 'function'
                ? (sws.getInfoFromVersionID(versionId) as unknown)
                : (running as Record<string, unknown>)[key]
            const info = (rawInfo && typeof rawInfo === 'object' ? rawInfo : {}) as {
              scope?: unknown
            }
            if (typeof info.scope === 'string' && info.scope.startsWith(scope)) {
              worker =
                typeof sws.getWorkerFromVersionID === 'function'
                  ? sws.getWorkerFromVersionID(versionId)
                  : undefined
              break
            }
          }
          if (!worker && typeof sws.startWorkerForScope === 'function') {
            worker = await sws.startWorkerForScope(scope)
          }
        } catch (err) {
          debugLog('[Downloads] Could not start extension worker for handoff:', err)
          continue
        }
        if (!worker || typeof worker.send !== 'function') continue
        try {
          this.extAttachWorker?.(worker)
        } catch {
          // ignore: dispatch below still happens
        }
        for (const type of ['onCreated', 'onDeterminingFilename'] as const) {
          try {
            worker.send('lenore:ext-download-event', {
              extId,
              type,
              claimId: claim.claimId,
              item: downloadItem
            })
          } catch (err) {
            debugLog('[Downloads] Could not dispatch download event to extension:', err)
          }
        }
      }
    })()
  }

  /**
   * Finds the running MV3 service worker for an extension in a session and
   * dispatches chrome.action.onClicked into it. Returns true when the worker
   * acknowledged (a listener ran); false when no worker/listener responded,
   * so the caller can fall back to the options page.
   *
   * Electron 45 exposes startWorkerForScope/getWorkerFromVersionID on
   * ses.serviceWorkers and worker.send() over the dedicated SW IPC channel.
   * The shim preload (extensionServiceWorkerPreload.ts) records listeners and
   * replays them, then acks on 'lenore:ext-action-clicked-ack'.
   */
  private async dispatchExtensionActionClicked(
    ses: Session,
    extensionId: string,
    spaceId: string
  ): Promise<boolean> {
    // The user just clicked this extension's toolbar row: that is the
    // activeTab gesture, so allow it to script the Space's active tab until
    // that tab navigates/closes (or 5 minutes pass).
    this.grantExtActiveTab(extensionId, spaceId)
    const scope = `chrome-extension://${extensionId}/`
    const sws = (ses as unknown as { serviceWorkers?: Session['serviceWorkers'] }).serviceWorkers
    if (!sws || typeof sws.getAllRunning !== 'function') return false

    let worker: ServiceWorkerMain | undefined
    try {
      const running = sws.getAllRunning()
      for (const key of Object.keys(running)) {
        const versionId = Number(key)
        const rawInfo =
          typeof sws.getInfoFromVersionID === 'function'
            ? (sws.getInfoFromVersionID(versionId) as unknown)
            : (running as Record<string, unknown>)[key]
        const info = (rawInfo && typeof rawInfo === 'object' ? rawInfo : {}) as {
          scope?: unknown
        }
        if (typeof info.scope === 'string' && info.scope.startsWith(scope)) {
          worker =
            typeof sws.getWorkerFromVersionID === 'function'
              ? sws.getWorkerFromVersionID(versionId)
              : undefined
          break
        }
      }
      if (!worker && typeof sws.startWorkerForScope === 'function') {
        worker = await sws.startWorkerForScope(scope)
      }
    } catch {
      return false
    }
    if (!worker || typeof worker.send !== 'function') return false
    // Make sure the bridge handlers are attached to this worker before the
    // click is dispatched, otherwise the ack can never come back.
    try {
      this.extAttachWorker?.(worker)
    } catch {
      // ignore: dispatch still attempts and times out to the fallback
    }

    const tab = this.chromeTabForSpace(spaceId)
    return await new Promise<boolean>((resolve) => {
      const waiterKey = `${extensionId}:${worker!.versionId}`
      const timer = setTimeout(() => {
        this.extActionWaiters.delete(waiterKey)
        resolve(false)
      }, 1500)
      this.extActionWaiters.set(waiterKey, (ok) => {
        clearTimeout(timer)
        this.extActionWaiters.delete(waiterKey)
        resolve(ok)
      })
      try {
        worker!.send('lenore:ext-action-clicked', { tab, extId: extensionId })
      } catch {
        clearTimeout(timer)
        this.extActionWaiters.delete(waiterKey)
        resolve(false)
      }
    })
  }

  /**
   * Service-worker bridge: method invocations from the MV3 shim preload.
   * Runs on Electron's dedicated IpcMainServiceWorker channel (never ipcMain),
   * so senderGuard/ipcPolicies are neither consulted nor weakened. Every op
   * is scoped to the calling worker's session and resolved Space.
   */
  private registerExtensionServiceWorkerBridge(): void {
    type SwWorker = ServiceWorkerMain & {
      ipc?: {
        handle: (
          channel: string,
          listener: (event: SwEvent, ...args: unknown[]) => unknown
        ) => void
        on: (channel: string, listener: (event: SwEvent, ...args: unknown[]) => void) => void
      }
    }
    type SwEvent = {
      serviceWorker?: SwWorker
      session?: Session
    }
    // There is no top-level ipcMainServiceWorker export in Electron 45: the
    // per-worker `worker.ipc` (an IpcMainServiceWorker) is created lazily by
    // Electron when a worker registers. We attach handlers as workers
    // appear (registration-completed + a periodic sweep of running workers),
    // and dispatchExtensionActionClicked attaches on demand as well.
    const attachedWorkers = new WeakSet<object>()
    const attachWorker = (candidate: unknown): SwWorker | null => {
      if (!candidate || typeof candidate !== 'object') return null
      const worker = candidate as SwWorker
      if (attachedWorkers.has(worker)) return worker
      const ipc = worker.ipc
      if (!ipc || typeof ipc.handle !== 'function') return null
      attachedWorkers.add(worker)
      this.attachExtensionWorkerIpc(worker, ipc)
      return worker
    }
    this.extAttachWorker = attachWorker
    void attachedWorkers
    /**
     * Resolves the calling extension and its owning Space from the worker
     * Electron reports for this IPC message. Identity is bound server-side:
     * the extension ID comes from the worker's verified scope, the manifest
     * (and therefore permissions) from the loaded extension in that session,
     * and the Space from the session the message arrived on. Payload fields
     * such as `extId` are self-asserted by the extension and are ignored.
     * Returns null (fail closed) when any step cannot be verified.
     */
    const callerForEvent = (
      event: SwEvent
    ): {
      extId: string
      policy: ExtensionPermissionPolicy
      space: Space
      session: Session
    } | null => {
      const worker = event?.serviceWorker
      const ses = event?.session
      if (!worker || !ses) return null
      const extId = extractExtensionIdFromScope(worker.scope)
      if (!extId) return null
      // Strict Space binding: the worker's session must be exactly one
      // Space's session. No fallback to the active Space.
      const space = storeManager.get().spaces.find((s) => this.spaceUsesSession(s, ses))
      if (!space) return null
      let extension: Extension | null = null
      try {
        extension = ses.getExtension(extId)
      } catch {
        extension = null
      }
      if (!extension || extension.id !== extId) return null
      return {
        extId,
        policy: permissionPolicyFromManifest(extension.manifest),
        space,
        session: ses
      }
    }

    const handled = async (event: SwEvent, raw: unknown) => {
      const payload = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
      const op = String(payload.op || '')
      const caller = callerForEvent(event)
      if (!caller) {
        // Fail closed: an unverifiable worker (no extension scope, no owning
        // Space, or an extension that is not loaded in that session) gets
        // nothing. The payload's self-asserted `extId` is never consulted.
        throw new Error(
          `[ext-bridge] Rejected "${op || 'request'}": calling worker is not a loaded extension bound to a Space`
        )
      }
      const { extId, policy, space } = caller
      /** Throws a clear, extension-visible error when the op is not allowed. */
      const authorize = (targetUrl?: string | null, activeTabGranted = false): void => {
        const decision = authorizeExtensionOp({
          op,
          extId,
          policy,
          targetUrl: targetUrl ?? null,
          activeTabGranted
        })
        if (!decision.allowed) {
          const message = `${op} denied for extension ${extId}: ${decision.reason || 'permission not granted'}`
          console.warn('[ext-api]', message)
          throw new Error(message)
        }
      }
      /** Resolves a chrome tab id to a tab in the caller's own Space only. */
      const resolveTab = (record: Record<string, unknown>): BrowserTab | undefined => {
        const store = storeManager.get()
        const tabId = typeof record.tabId === 'number' ? record.tabId : undefined
        if (tabId === undefined) return undefined
        const id = this.lenoreTabIdForChromeId(tabId)
        if (!id) return undefined
        return store.tabs.find((t) => t.id === id && t.spaceId === space.id)
      }
      /** chrome.tab shape; url/title only when the caller may read them. */
      const tabForExtension = (tab: BrowserTab): Record<string, unknown> => {
        const entry = this.views.get(tab.id)
        const wc = entry && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null
        const url = (wc ? wc.getURL() : '') || tab.url
        const details = canReadTabDetails(policy, url)
        return {
          id: this.chromeTabId(tab.id),
          ...(details ? { url, title: (wc ? wc.getTitle() : '') || tab.title } : {}),
          active: tab.id === storeManager.get().activeTabId,
          windowId: 1
        }
      }
      switch (op) {
        case 'action.setState': {
          // Toolbar badge/title reported by the calling worker. Identity and
          // Space come from the verified worker scope + session, never from
          // the payload, so one extension cannot overwrite another's state.
          const partition = this.partitionForSpace(space)
          const before = extensionManager.getActionState(partition, extId)
          const changed = extensionManager.updateActionState(partition, extId, payload)
          if (changed) {
            const after = extensionManager.getActionState(partition, extId)
            if (
              !before ||
              !after ||
              before.badgeText !== after.badgeText ||
              before.badgeBackgroundColor !== after.badgeBackgroundColor ||
              before.title !== after.title
            ) {
              this.broadcastSnapshot()
            }
          }
          return undefined
        }
        case 'tabs.create': {
          authorize(typeof payload.url === 'string' ? payload.url : null)
          const nav = authorizeNavigationUrl(extId, policy, payload.url)
          const tab = await this.createTab({
            url: nav.ok ? nav.url : undefined,
            tier: 'today',
            spaceId: space.id,
            activate: payload.active !== false
          })
          return tabForExtension(tab)
        }
        case 'tabs.remove': {
          const ids = Array.isArray(payload.tabIds) ? (payload.tabIds as unknown[]) : []
          const store = storeManager.get()
          const targets: string[] = []
          for (const chromeId of ids) {
            if (typeof chromeId !== 'number') continue
            const id = this.lenoreTabIdForChromeId(chromeId)
            if (!id) continue
            const tab = store.tabs.find((t) => t.id === id)
            // Tabs outside the caller's Space are invisible to it.
            if (!tab || tab.spaceId !== space.id) continue
            targets.push(id)
          }
          // Authorize every target before closing any of them, so a partially
          // permitted call has no effect (Chrome rejects the whole call).
          for (const id of targets) {
            const tab = store.tabs.find((t) => t.id === id)
            if (tab) authorize(this.extensionTabUrl(tab))
          }
          for (const id of targets) {
            if (store.tabs.some((t) => t.id === id)) await this.closeTab(id)
          }
          return undefined
        }
        case 'windows.create': {
          authorize(typeof payload.url === 'string' ? payload.url : null)
          const nav = authorizeNavigationUrl(extId, policy, payload.url)
          const tab = await this.createTab({
            url: nav.ok ? nav.url : undefined,
            tier: 'today',
            spaceId: space.id,
            activate: payload.focused !== false
          })
          return {
            id: 1,
            focused: true,
            tabs: [{ ...tabForExtension(tab), active: true }]
          }
        }
        case 'windows.getAll': {
          return [
            {
              id: 1,
              focused: true,
              tabs: storeManager
                .get()
                .tabs.filter((t) => t.spaceId === space.id)
                .map((t) => tabForExtension(t))
            }
          ]
        }
        case 'windows.get': {
          return {
            id: 1,
            focused: true,
            tabs: storeManager
              .get()
              .tabs.filter((t) => t.spaceId === space.id)
              .map((t) => tabForExtension(t))
          }
        }
        case 'scripting.executeScript': {
          const tab = resolveTab(payload)
          if (!tab) {
            // Still evaluate the permission so an extension without
            // "scripting" is rejected instead of silently getting [].
            authorize(null)
            return []
          }
          authorize(
            this.extensionTabUrl(tab),
            this.hasExtActiveTabGrant(extId, space.id, tab.id)
          )
          const entry = this.views.get(tab.id)
          const wc = entry && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null
          if (!wc) return []
          const funcSrc = typeof payload.func === 'string' ? payload.func : undefined
          const args = Array.isArray(payload.args) ? payload.args : []
          const files = Array.isArray(payload.files) ? payload.files : []
          const results: Array<{ result?: unknown }> = []
          if (funcSrc) {
            try {
              const value = await wc.executeJavaScript(
                `(${funcSrc}).apply(null, ${JSON.stringify(args)})`,
                true
              )
              results.push({ result: value })
            } catch (err) {
              console.warn('[ext-api] scripting.executeScript (func) failed:', err)
            }
          }
          if (files.length > 0) {
            // `files`: read each script from the CALLER's own package (the
            // verified extension ID from the worker scope, never the
            // self-asserted payload field) and evaluate it in order in the
            // target tab (last result wins, as in Chrome). Path traversal
            // outside the package is rejected by extensionManager.readExtensionFile.
            let lastValue: unknown = undefined
            let ranAny = false
            for (const file of files) {
              if (typeof file !== 'string' || !file) continue
              const source = extensionManager.readExtensionFile(extId, file)
              if (source === null) {
                console.warn(`[ext-api] scripting.executeScript: cannot read ${file} for ${extId}`)
                continue
              }
              try {
                lastValue = await wc.executeJavaScript(source, true)
                ranAny = true
              } catch (err) {
                console.warn(`[ext-api] scripting.executeScript (${file}) failed:`, err)
              }
            }
            if (ranAny) results.push({ result: lastValue })
          }
          return results
        }
        case 'scripting.insertCSS': {
          const tab = resolveTab(payload)
          if (!tab) {
            authorize(null)
            return undefined
          }
          authorize(
            this.extensionTabUrl(tab),
            this.hasExtActiveTabGrant(extId, space.id, tab.id)
          )
          const entry = this.views.get(tab.id)
          const wc = entry && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null
          if (!wc) return undefined
          const css = typeof payload.css === 'string' ? payload.css : undefined
          if (css) {
            try {
              await wc.insertCSS(css)
            } catch (err) {
              console.warn('[ext-api] scripting.insertCSS failed:', err)
            }
          }
          return undefined
        }
        case 'scripting.removeCSS': {
          const tab = resolveTab(payload)
          if (!tab) {
            authorize(null)
            return undefined
          }
          authorize(
            this.extensionTabUrl(tab),
            this.hasExtActiveTabGrant(extId, space.id, tab.id)
          )
          const entry = this.views.get(tab.id)
          const wc = entry && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null
          if (!wc) return undefined
          const css = typeof payload.css === 'string' ? payload.css : undefined
          if (css) {
            try {
              await wc.removeInsertedCSS(css)
            } catch (err) {
              console.warn('[ext-api] scripting.removeCSS failed:', err)
            }
          }
          return undefined
        }
        case 'downloads.download': {
          authorize(null)
          const urlDecision = validateDownloadUrl(payload.url)
          if (!urlDecision.ok) {
            throw new Error(`chrome.downloads.download: ${urlDecision.reason}`)
          }
          // Applies the sanitized basename: traversal, absolute paths and
          // drive prefixes are rejected; any other path collapses to its
          // basename and the name is scrubbed for Windows-reserved characters.
          const filenameDecision = sanitizeDownloadFilename(payload.filename)
          if (!filenameDecision.ok) {
            throw new Error(`chrome.downloads.download: ${filenameDecision.reason}`)
          }
          const filename = filenameDecision.filename ?? undefined
          const url = urlDecision.url
          const ses = caller.session
          // If this matches a browser download offered to the generic
          // extension handoff, the claim records the handed-off placeholder
          // so the extension's own download is the only copy.
          this.downloadHandoff.claimMatchingDownload({
            sessionId: this.downloadSessionKey(ses),
            url,
            filename,
            claimedBy: this.extensionNameForId(extId)
          })
          // Mark every extension-started download so its re-entrant
          // will-download skips the handoff instead of looping.
          this.markExtInitiatedDownload(ses, url)
          if (filename) this.setExtDownloadFilenameHint(ses, url, filename)
          if (payload.saveAs === true && filename) {
            this.forceSaveDialogUrls.add(url)
          }
          const before = new Set(storeManager.get().downloads.map((d) => d.id))
          try {
            ses.downloadURL(url)
          } catch (err) {
            if (filename) this.clearExtDownloadFilenameHint(ses, url)
            this.clearExtInitiatedDownload(ses, url)
            throw err
          }
          // The will-download pipeline creates the tracked entry
          // synchronously for inline items; poll briefly for accelerator paths.
          for (let i = 0; i < 40; i++) {
            const fresh = storeManager.get().downloads.find((d) => !before.has(d.id))
            if (fresh) return this.chromeDownloadId(fresh.id)
            await new Promise((r) => setTimeout(r, 25))
          }
          // Nothing consumed the hint (the pipeline refused the download).
          if (filename) this.clearExtDownloadFilenameHint(ses, url)
          throw new Error('Download did not start in the host pipeline')
        }
        case 'downloads.search': {
          authorize(null)
          const query = (payload.query || {}) as Record<string, unknown>
          const state = typeof query.state === 'string' ? query.state : undefined
          const limit = typeof query.limit === 'number' ? query.limit : 100
          return storeManager
            .get()
            .downloads.filter((d) => {
              if (state === 'complete' && d.state !== 'completed') return false
              if (state === 'in_progress' && d.state !== 'progressing') return false
              if (typeof query.filename === 'string' && d.filename !== query.filename) return false
              if (typeof query.url === 'string' && d.url !== query.url) return false
              return true
            })
            .slice(0, limit)
            .map((d) => this.toChromeDownload(d))
        }
        case 'downloads.cancel': {
          authorize(null)
          // A download manager extension claims its handoff download by calling
          // cancel on the exact synthetic id it was given. Accepted only after
          // the "downloads" permission check above, for this caller's session
          // and a matching pending handoff id.
          const claimed = this.downloadHandoff.claimByDownloadId(
            payload.downloadId,
            this.downloadSessionKey(caller.session),
            this.extensionNameForId(extId)
          )
          if (claimed) return undefined
          const id = this.lenoreDownloadIdForChrome(payload.downloadId)
          if (id) this.stopDownloadActivity(id)
          return undefined
        }
        case 'downloads.pause': {
          authorize(null)
          const id = this.lenoreDownloadIdForChrome(payload.downloadId)
          if (id) await this.pauseDownload(id)
          return undefined
        }
        case 'downloads.resume': {
          authorize(null)
          const id = this.lenoreDownloadIdForChrome(payload.downloadId)
          if (id) await this.resumeDownload(id)
          return undefined
        }
        case 'downloads.erase': {
          authorize(null)
          const queryDecision = validateEraseQuery(payload.query)
          if (!queryDecision.ok) {
            throw new Error(`chrome.downloads.erase: ${queryDecision.reason}`)
          }
          const query = queryDecision.query
          // erase({id}) is the second half of the same claim sequence; accept
          // it only for the exact handoff download in the caller's session.
          if (
            query.id !== undefined &&
            this.downloadHandoff.claimByDownloadId(
              query.id,
              this.downloadSessionKey(caller.session),
              this.extensionNameForId(extId)
            )
          ) {
            return undefined
          }
          const targetId =
            query.id !== undefined ? this.lenoreDownloadIdForChrome(query.id) : undefined
          for (const d of [...storeManager.get().downloads]) {
            if (query.id !== undefined && (targetId === undefined || d.id !== targetId)) continue
            if (query.filename && d.filename !== query.filename) continue
            if (query.url && d.url !== query.url) continue
            this.removeDownload(d.id)
          }
          return undefined
        }
        case 'downloads.show': {
          authorize(null)
          const id = this.lenoreDownloadIdForChrome(payload.downloadId)
          if (id) {
            try {
              this.showDownloadInFolder(id)
            } catch {
              // ignore: show is best-effort
            }
          }
          return undefined
        }
        case 'downloads.suggest': {
          authorize(null)
          // A worker may only claim a pending handoff in its own session;
          // claimId is the random token delivered with the download event.
          this.downloadHandoff.claimById(
            payload.claimId,
            this.downloadSessionKey(caller.session),
            this.extensionNameForId(extId)
          )
          return undefined
        }
        default:
          this.logExtMissingApi(extId, `chrome bridge op "${op}"`)
          return undefined
      }
    }

    const onMissing = (event: SwEvent, raw: unknown) => {
      const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
      const api = typeof data.api === 'string' ? data.api : 'unknown api'
      // Diagnostics only: the extension ID comes from the worker scope, never
      // from the self-asserted payload (which could attribute logs to another
      // extension).
      const extId = extractExtensionIdFromScope(event?.serviceWorker?.scope) || ''
      this.logExtMissingApi(extId, api)
    }

    const onAck = (event: SwEvent, raw: unknown) => {
      void raw
      // The ack is matched by the worker that sent it (scope + version), not
      // by the extId the worker claims in its payload.
      const worker = event?.serviceWorker
      const extId = extractExtensionIdFromScope(worker?.scope)
      const versionId = worker?.versionId
      if (!extId || versionId === undefined) return
      const waiter = this.extActionWaiters.get(`${extId}:${versionId}`)
      if (waiter) waiter(true)
    }

    this.attachExtensionWorkerIpc = (
      worker: ServiceWorkerMain,
      ipc: {
        handle: (channel: string, listener: (event: SwEvent, ...args: unknown[]) => unknown) => void
        on: (channel: string, listener: (event: SwEvent, ...args: unknown[]) => void) => void
      }
    ): void => {
      void worker
      ipc.handle('lenore:ext-bridge', handled)
      ipc.on('lenore:ext-missing-api', onMissing)
      ipc.on('lenore:ext-action-clicked-ack', onAck)
    }

    // Attach as workers appear. `registration-completed` fires on the
    // session's ServiceWorkers with just a scope; resolve the running worker
    // from there. Also sweep already-running workers on an interval so a
    // worker started before this bridge existed still gets handlers.
    const sweepSession = (ses: Session): void => {
      try {
        const sws = (ses as unknown as { serviceWorkers?: Session['serviceWorkers'] }).serviceWorkers
        if (!sws || typeof sws.getAllRunning !== 'function') return
        const running = sws.getAllRunning()
        for (const key of Object.keys(running)) {
          const versionId = Number(key)
          const worker =
            typeof sws.getWorkerFromVersionID === 'function'
              ? sws.getWorkerFromVersionID(versionId)
              : undefined
          if (worker) attachWorker(worker)
        }
      } catch {
        // ignore: sweep is best-effort
      }
    }
    const subscribeSession = (ses: Session): void => {
      if (this.extBridgedSessions.has(ses)) return
      this.extBridgedSessions.add(ses)
      try {
        const sws = (ses as unknown as { serviceWorkers?: Session['serviceWorkers'] }).serviceWorkers
        if (sws && typeof sws.on === 'function') {
          sws.on('registration-completed', (_event: unknown, details: { scope?: string }) => {
            void details
            sweepSession(ses)
          })
        }
      } catch {
        // ignore
      }
      sweepSession(ses)
    }
    this.extSubscribeWorkerSession = subscribeSession
    // Default session + every Space session created later.
    try {
      subscribeSession(session.defaultSession)
    } catch {
      // ignore
    }
    for (const space of storeManager.get().spaces) {
      try {
        subscribeSession(session.fromPartition(this.partitionForSpace(space)))
      } catch {
        // ignore
      }
    }
    const sweepTimer = setInterval(() => {
      for (const ses of this.extBridgedSessions) sweepSession(ses)
    }, 5000)
    // Do not keep the process alive solely for this sweep.
    if (typeof sweepTimer === 'object' && sweepTimer && 'unref' in sweepTimer) {
      ;(sweepTimer as unknown as { unref: () => void }).unref()
    }
  }

  /** Stable numeric chrome.downloads id for a Lenore download entry id. */
  private chromeDownloadId(lenoreId: string): number {
    let hash = 5381
    for (let i = 0; i < lenoreId.length; i++) {
      hash = ((hash << 5) + hash + lenoreId.charCodeAt(i)) | 0
    }
    return Math.abs(hash) % 2_000_000_000
  }

  private lenoreDownloadIdForChrome(chromeId: unknown): string | undefined {
    if (typeof chromeId !== 'number') return undefined
    return storeManager.get().downloads.find((d) => this.chromeDownloadId(d.id) === chromeId)?.id
  }

  private toChromeDownload(d: DownloadEntry): Record<string, unknown> {
    return {
      id: this.chromeDownloadId(d.id),
      url: d.url,
      filename: d.filename,
      mime: d.mimeType,
      state:
        d.state === 'completed'
          ? 'complete'
          : d.state === 'progressing'
            ? 'in_progress'
            : 'interrupted',
      totalBytes: d.totalBytes,
      bytesReceived: d.receivedBytes,
      startTime: new Date(d.startedAt).toISOString(),
      endTime: d.endedAt ? new Date(d.endedAt).toISOString() : undefined,
      paused: d.state === 'paused',
      canResume: d.state === 'paused' || d.state === 'interrupted',
      fileSize: d.totalBytes
    }
  }

  /** Explicit Options action (from the menu / popover Options button). */
  async openStoreExtensionOptions(extensionId: string): Promise<void> {
    const resolved = await this.resolveExtensionAction(extensionId)
    if (!resolved) return
    const { action, space } = resolved
    if (action.enabled && action.loadedInSession && action.optionsUrl) {
      this.closeExtensionPopup(false)
      this.closeExtensionsMenu(false)
      this.closeDownloadsPopup(false)
      await this.createTab({
        url: action.optionsUrl,
        title: `${action.name} Options`,
        tier: 'today',
        spaceId: space.id,
        activate: true
      })
      return
    }
    this.notifyExtensionNotice(
      action.optionsUrl
        ? `${action.name} is not loaded in ${space.name}, so its options page cannot open here.`
        : `${action.name} has no options page.`
    )
  }

  private openExtensionPopupView(
    ses: Session,
    popupUrl: string,
    anchor: { x: number; y: number; width: number; height: number } | undefined,
    spaceId: string,
    ownerId: string | null = null,
    /** Called when the popup URL itself fails to load (missing page, blocked session, …). */
    onLoadFail?: () => void
  ): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    this.closeExtensionPopup(false)
    this.closeShieldsPopup(false)
    this.closeExtensionsMenu(false)
    this.closeDownloadsPopup(false)
    this.extensionPopupOwnerId = ownerId

    const [contentWidth] = this.getWindowContentSize()
    // An anchor inside the page area on the left belongs to the sidebar (or
    // compact rail): open the popup beside it instead of covering the sidebar.
    // Toolbar buttons sit above the page viewport and still open below.
    const sidebarAnchor =
      anchor !== undefined &&
      anchor.x < contentWidth * 0.4 &&
      anchor.y >= this.contentBounds.y - 2
    this.extensionPopupInsets = sidebarAnchor
      ? {
          right: 18,
          left: Math.round(anchor.x + anchor.width + 10),
          top: Math.max(12, Math.round(anchor.y + anchor.height / 2 - 24))
        }
      : {
          right: anchor ? Math.max(12, Math.round(contentWidth - (anchor.x + anchor.width))) : 18,
          left: null,
          top: anchor ? Math.round(anchor.y + anchor.height + 8) : 54
        }

    this.extensionPopupContentSize = null

    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: this.extensionPopupPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    })
    view.setBackgroundColor('#1b1b22')
    view.setBorderRadius(normalizeCornerRadius(storeManager.get().settings.cornerRadius))
    this.extensionPopupView = view

    const wc = view.webContents
    // SEC-01 Phase 2: extension popup view. It talks to main only through the
    // per-WebContents `wc.ipc` channel (extensionPopupPreload), never ipcMain.
    // It may only navigate within the popup's own extension origin; any other
    // navigation is blocked and revokes the role.
    hardenPrivilegedWebContents(wc, {
      role: 'extension-popup',
      isAllowedUrl: createExtensionPopupUrlGuard(popupUrl)
    })
    // The popup preload reports the document's real content size so the panel
    // hugs its content (Chrome-like) instead of showing a large empty box.
    wc.ipc.on('lenore:extension-popup-pending', () => {
      if (this.extensionPopupView !== view || this.extensionPopupContentSize) return
      // Preload is alive but the popup is still rendering (extension popups
      // often wait on their background page). Give it more time to report.
      this.clearExtensionPopupRevealTimer()
      this.extensionPopupRevealTimer = setTimeout(() => {
        this.extensionPopupRevealTimer = null
        if (this.extensionPopupView === view && this.extensionPopupState.isOpen) {
          this.layoutExtensionPopup(true)
          this.scheduleExtensionPopupBroadcast()
        }
      }, 3000)
    })
    wc.ipc.on('lenore:extension-popup-fit', (_event, raw: unknown) => {
      if (this.extensionPopupView !== view || !raw || typeof raw !== 'object') return
      const fit = raw as { width?: unknown; height?: unknown; background?: unknown }
      if (typeof fit.width === 'number' && typeof fit.height === 'number') {
        const width = Math.round(fit.width)
        const height = Math.round(fit.height)
        if (width > 0 && height > 0 && width <= 2000 && height <= 2000) {
          const prev = this.extensionPopupContentSize
          if (!prev || prev.width !== width || prev.height !== height) {
            this.extensionPopupContentSize = { width, height }
            this.clearExtensionPopupRevealTimer()
            this.layoutExtensionPopup()
            this.scheduleExtensionPopupBroadcast()
          }
        }
      }
      if (typeof fit.background === 'string') {
        const hex = cssColorToHex(fit.background)
        if (hex && !wc.isDestroyed()) view.setBackgroundColor(hex)
      }
    })
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'Escape' || ((input.control || input.meta) && input.key.toLowerCase() === 'w')) {
        event.preventDefault()
        this.closeExtensionPopup()
      }
    })
    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('chrome-extension://') || url.startsWith('http')) {
        this.closeExtensionPopup(false)
        void this.createTab({ url, tier: 'today', spaceId, activate: true })
      }
      return { action: 'deny' }
    })
    wc.once('did-finish-load', () => {
      if (!wc.isDestroyed()) wc.focus()
      this.broadcastSnapshot()
    })

    this.layoutExtensionPopup()
    this.broadcastSnapshot()
    // The panel stays hidden until the preload reports the content size, so it
    // never flashes at the fallback size. Reveal it anyway if no report arrives
    // (e.g. a popup that fails to load its preload).
    this.clearExtensionPopupRevealTimer()
    this.extensionPopupRevealTimer = setTimeout(() => {
      this.extensionPopupRevealTimer = null
      if (this.extensionPopupView === view && this.extensionPopupState.isOpen) {
        this.layoutExtensionPopup(true)
      }
    }, 450)
    void wc.loadURL(popupUrl).catch((err) => {
      // Superseded or dismissed on purpose: the view is no longer the current
      // one, so this rejection is not a load failure.
      if (this.extensionPopupView !== view) return
      console.warn(`[Extensions] Could not load extension popup ${popupUrl}:`, err)
      this.closeExtensionPopup(false)
      onLoadFail?.()
    })
  }

  private clearExtensionPopupRevealTimer(): void {
    if (this.extensionPopupRevealTimer) {
      clearTimeout(this.extensionPopupRevealTimer)
      this.extensionPopupRevealTimer = null
    }
  }

  closeExtensionPopup(broadcast = true): void {
    this.clearExtensionPopupRevealTimer()
    if (this.extensionPopupBroadcastTimer) {
      clearTimeout(this.extensionPopupBroadcastTimer)
      this.extensionPopupBroadcastTimer = null
    }
    if (this.extensionPopupView) {
      if (this.mainWin && !this.mainWin.isDestroyed()) {
        try {
          this.mainWin.contentView.removeChildView(this.extensionPopupView)
        } catch {
          // ignore
        }
      }
      try {
        if (!this.extensionPopupView.webContents.isDestroyed()) {
          this.extensionPopupView.webContents.close()
        }
      } catch {
        // ignore
      }
      this.extensionPopupView = null
    }
    const wasOpen = this.extensionPopupState.isOpen
    this.extensionPopupContentSize = null
    this.extensionPopupOwnerId = null
    this.extensionPopupState = { isOpen: false, x: 0, y: 0, width: 0, height: 0 }
    if (wasOpen && broadcast) this.broadcastSnapshot()
  }

  /** Keeps the open action popup above the floating sidebar overlay. */
  private raiseExtensionPopup(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.extensionPopupView) return
    if (!this.extensionPopupState.isOpen) return
    if (this.mainWin.contentView.children.includes(this.extensionPopupView)) {
      this.mainWin.contentView.addChildView(this.extensionPopupView)
    }
    this.raiseShieldsPopup()
  }

  /**
   * Window content size, hardened against Windows reporting a zero/tiny area
   * while the frame is being reactivated. Falls back to the outer bounds.
   */
  private getWindowContentSize(): [number, number] {
    if (!this.mainWin || this.mainWin.isDestroyed()) return [1280, 800]
    let [width, height] = this.mainWin.getContentSize()
    if (width < 320 || height < 320) {
      const bounds = this.mainWin.getBounds()
      width = Math.max(width, bounds.width - 2)
      height = Math.max(height, bounds.height - 2)
    }
    return [width, height]
  }

  private layoutExtensionPopup(forceVisible = false): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.extensionPopupView) return
    const [winWidth, winHeight] = this.getWindowContentSize()
    const top = Math.max(16, this.extensionPopupInsets.top)
    const maxWidth = Math.max(220, Math.min(800, winWidth - 24))
    const maxHeight = Math.max(120, winHeight - top - 16)
    const content = this.extensionPopupContentSize
    // Size the panel to the popup's measured content (like Chrome's extension
    // popups), falling back to a sensible default until the first measurement.
    const width = content
      ? Math.max(200, Math.min(content.width, maxWidth))
      : Math.min(380, maxWidth)
    const height = content
      ? Math.max(60, Math.min(content.height, maxHeight))
      : Math.min(420, maxHeight)
    const left = this.extensionPopupInsets.left
    const x =
      left !== null
        ? Math.max(12, Math.min(left, winWidth - width - 12))
        : Math.max(12, winWidth - this.extensionPopupInsets.right - width)
    const y = Math.max(12, Math.min(top, winHeight - height - 12))

    if (!this.mainWin.contentView.children.includes(this.extensionPopupView)) {
      this.mainWin.contentView.addChildView(this.extensionPopupView)
    }
    this.extensionPopupView.setBounds({ x, y, width, height })
    this.extensionPopupView.setVisible(Boolean(content) || forceVisible)
    this.extensionPopupState = { isOpen: true, x, y, width, height }
  }

  private scheduleExtensionPopupBroadcast(): void {
    if (this.extensionPopupBroadcastTimer) return
    this.extensionPopupBroadcastTimer = setTimeout(() => {
      this.extensionPopupBroadcastTimer = null
      this.broadcastSnapshot()
    }, 120)
  }

  // ---------------------------------------------------------------------------
  // Lenore Shields (Brave-style per-site privacy controls)
  // ---------------------------------------------------------------------------
  /** Keeps live shield stats polling on for a short window after page loads. */
  private bumpShieldPollGrace(ms = 6000): void {
    this.shieldPollGraceUntil = Date.now() + ms
    if (this.shieldPollGraceTimer) clearTimeout(this.shieldPollGraceTimer)
    this.shieldPollGraceTimer = setTimeout(() => {
      this.shieldPollGraceTimer = null
      this.syncShieldPolling()
    }, ms)
    this.syncShieldPolling()
  }

  private syncShieldPolling(): void {
    const live = this.shieldsPopupState.isOpen || Date.now() < this.shieldPollGraceUntil
    shieldManager.setLivePolling(live)
  }

  private getShieldPollTargets(): Array<{ tabId: string; wcId: number }> {
    const store = storeManager.get()
    const entry = store.activeTabId ? this.views.get(store.activeTabId) : undefined
    if (!entry || entry.view.webContents.isDestroyed()) return []
    return [{ tabId: entry.tabId, wcId: entry.view.webContents.id }]
  }

  private getActiveTabShields(): ShieldTabState | null {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === store.activeTabId)
    if (!tab) return null
    const entry = this.views.get(tab.id)
    const wc = entry && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null
    const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const partition = entry?.partition || this.partitionForSpace(space)
    if (!partition) return null
    const url = wc ? wc.getURL() || tab.url : tab.url
    const state = shieldManager.getTabState(partition, tab.id, wc ? wc.id : null, url)
    return {
      ...state,
      permissions: permissionManager.getSitePermissions(partition, url)
    }
  }

  /** Sync handler for the sandboxed tab preload: fingerprinting config at document start. */
  getShieldFrameConfig(
    wcId: number,
    payload: { frameUrl?: string; isTopFrame?: boolean } | undefined
  ): ShieldFrameConfig {
    return shieldManager.getFrameConfig(
      wcId,
      typeof payload?.frameUrl === 'string' ? payload.frameUrl : '',
      Boolean(payload?.isTopFrame)
    )
  }

  private resolveShieldTarget(tabId?: string): {
    tab: BrowserTab
    wc: Electron.WebContents
    partition: string
    domain: string
  } | null {
    const store = storeManager.get()
    const id = tabId || store.activeTabId
    const tab = store.tabs.find((t) => t.id === id)
    if (!tab) return null
    const entry = this.views.get(tab.id)
    if (!entry || entry.view.webContents.isDestroyed()) return null
    const wc = entry.view.webContents
    const url = wc.getURL() || tab.url
    const domain = siteDomainFromUrl(url)
    if (!domain) return null
    return { tab, wc, partition: entry.partition, domain }
  }

  async setShieldRule(tabId: string | undefined, patch: Partial<ShieldSiteRule>): Promise<void> {
    const target = this.resolveShieldTarget(tabId)
    if (!target || !patch || typeof patch !== 'object') return
    const { tab, wc, partition, domain } = target
    const clean: Partial<ShieldSiteRule> = {}
    if (typeof patch.enabled === 'boolean') clean.enabled = patch.enabled
    if (typeof patch.blockAdsTrackers === 'boolean') clean.blockAdsTrackers = patch.blockAdsTrackers
    if (typeof patch.httpsUpgrade === 'boolean') clean.httpsUpgrade = patch.httpsUpgrade
    if (typeof patch.blockFingerprinting === 'boolean') {
      clean.blockFingerprinting = patch.blockFingerprinting
    }
    if (typeof patch.blockScripts === 'boolean') clean.blockScripts = patch.blockScripts
    if (typeof patch.forgetOnClose === 'boolean') clean.forgetOnClose = patch.forgetOnClose
    if (typeof patch.stripTrackingParams === 'boolean') {
      clean.stripTrackingParams = patch.stripTrackingParams
    }
    if (Object.keys(clean).length === 0) return

    shieldManager.setRule(partition, domain, clean)
    // Brave-style immediate feedback: the rule is already persisted, so the
    // popup, toolbar chip and any open view get the new effective state right
    // away. Pushing to uBlock Origin and reloading continue below.
    this.broadcastSnapshot()
    await shieldManager.applyRuleToTab(wc.id, clean)
    this.broadcastSnapshot()

    const needsReload =
      'enabled' in clean ||
      'blockAdsTrackers' in clean ||
      'blockFingerprinting' in clean ||
      'blockScripts' in clean ||
      'httpsUpgrade' in clean ||
      'stripTrackingParams' in clean
    if (needsReload) {
      // Like Brave, re-apply protections to the page right away. Give uBlock
      // a beat to persist the whitelist/switch update before reloading.
      // Ignore the cache: Chromium serves subresources from its in-memory
      // cache without firing webRequest, so a script that loaded while
      // blocking was off would otherwise slip past uBlock on the reload.
      setTimeout(() => {
        if (wc.isDestroyed()) return
        if (this.views.get(tab.id)?.view.webContents !== wc) return
        if (!storeManager.get().tabs.some((t) => t.id === tab.id)) return
        wc.reloadIgnoringCache()
      }, 180)
    }
  }

  /**
   * Compatibility mode for one site: switches every protection off for that
   * domain (Shields, ad/tracker blocking, tracking-parameter stripping and
   * fingerprinting protection) and reloads ignoring cache. WebRTC is app-wide
   * and is NOT changed here. Turning it off is the same as Reset to defaults.
   */
  async setShieldCompatibilityMode(tabId: string | undefined, enabled: boolean): Promise<void> {
    if (!enabled) {
      await this.resetShieldRule(tabId)
      return
    }
    await this.setShieldRule(tabId, {
      enabled: false,
      blockAdsTrackers: false,
      stripTrackingParams: false,
      blockFingerprinting: false
    })
  }

  async resetShieldRule(tabId: string | undefined): Promise<void> {
    const target = this.resolveShieldTarget(tabId)
    if (!target) return
    const { tab, wc, partition, domain } = target
    shieldManager.resetRule(partition, domain)
    // Publish the inherited (global default) state immediately; the uBlock
    // Origin sync and reload follow.
    this.broadcastSnapshot()
    await shieldManager.syncTab(wc.id)
    this.broadcastSnapshot()
    setTimeout(() => {
      if (wc.isDestroyed()) return
      if (this.views.get(tab.id)?.view.webContents !== wc) return
      if (!storeManager.get().tabs.some((t) => t.id === tab.id)) return
      wc.reloadIgnoringCache()
    }, 180)
  }

  async clearShieldSiteData(tabId: string | undefined): Promise<void> {
    const target = this.resolveShieldTarget(tabId)
    if (!target) return
    const { tab, wc, partition, domain } = target
    // Include every open tab's URL for this site so port-qualified origins are cleared too.
    const urls = storeManager
      .get()
      .tabs.filter((t) => {
        const sp = storeManager.get().spaces.find((s) => s.id === t.spaceId)
        const live = this.views.get(t.id)
        return (live?.partition || this.partitionForSpace(sp)) === partition && siteDomainFromUrl(t.url) === domain
      })
      .map((t) => t.url)
    if (!wc.isDestroyed() && wc.getURL()) urls.push(wc.getURL())
    await shieldManager.forgetSiteData(partition, domain, urls)
    if (!wc.isDestroyed() && this.views.get(tab.id)?.view.webContents === wc) {
      wc.reload()
    }
    this.broadcastSnapshot()
  }

  /** Best-effort "forget on close" sweep for every open tab (used on quit). */
  async flushForgetOnClose(): Promise<void> {
    const entries: Array<{ partition: string; url: string }> = []
    for (const entry of this.views.values()) {
      const wc = entry.view.webContents
      if (wc.isDestroyed()) continue
      const url = wc.getURL()
      if (url) entries.push({ partition: entry.partition, url })
    }
    try {
      await shieldManager.forgetOpenSites(entries)
    } catch {
      // best effort on shutdown
    }
  }

  // ---------------------------------------------------------------------------
  // Privacy Transparency panel
  // ---------------------------------------------------------------------------

  /** Privacy panel: DNS mode (System DNS vs Secure DoH). Applies immediately; no relaunch required. */
  async setDnsSettings(patch: {
    dnsMode?: unknown
    dnsProvider?: unknown
    dnsCustomServer?: unknown
  }): Promise<PrivacyPanelState> {
    const store = storeManager.get()
    const settings = store.settings
    if (patch.dnsMode !== undefined) settings.dnsMode = normalizeDnsMode(patch.dnsMode)
    if (patch.dnsProvider !== undefined) settings.dnsProvider = normalizeDnsProvider(patch.dnsProvider)
    if (patch.dnsCustomServer !== undefined) settings.dnsCustomServer = normalizeDohServer(patch.dnsCustomServer)
    // Keep a custom endpoint that is being typed but not yet valid out of the
    // way: it is stored only when it is a valid https:// URL.
    try {
      this.applyDnsNow()
    } catch (err) {
      console.warn('[DNS] Could not apply DNS settings:', err)
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return this.getPrivacyState()
  }

  /** Applies the saved DNS mode to Chromium and flushes caches/connections. */
  private applyDnsNow(): void {
    const store = storeManager.get()
    const applied = applyDnsSettings(store.settings)
    if (applied.mode !== 'system' || applied.requestedMode === 'system') {
      const partitions = new Set<string>()
      for (const space of store.spaces) {
        partitions.add(this.persistedPartitionFor(space))
        const live = this.ephemeralLive.get(space.id)
        if (live) partitions.add(live)
      }
      void flushDnsAfterChange([...partitions]).catch(() => undefined)
    }
  }

  /** Snapshot-fast privacy state (uses the cached uBlock list stats). */
  getPrivacyState(): PrivacyPanelState {
    const store = storeManager.get()
    const settings = store.settings
    const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const partition = this.partitionForSpace(space)
    const summary = shieldManager.getPrivacySummary()
    const info = adblockManager.getUblockInfo(partition)
    const uboStats = this.ublockStatsCache.get(partition)
    const webrtcOn = settings.webrtcLeakProtection !== false
    const drm = getDrmStatus()
    const appliedDns = getAppliedDns()
    const requestedDnsMode = normalizeDnsMode(settings.dnsMode)
    const dnsState: PrivacyPanelState['dns'] = appliedDns
      ? {
          mode: appliedDns.mode,
          requestedMode: requestedDnsMode,
          provider: normalizeDnsProvider(settings.dnsProvider),
          server: appliedDns.server,
          customServer: normalizeDohServer(settings.dnsCustomServer),
          fallback: appliedDns.requestedMode === 'secure' && appliedDns.mode === 'system',
          appliedAt: appliedDns.appliedAt
        }
      : {
          // Host resolver not configured yet (should not happen after init).
          mode: 'system',
          requestedMode: requestedDnsMode,
          provider: normalizeDnsProvider(settings.dnsProvider),
          server: null,
          customServer: normalizeDohServer(settings.dnsCustomServer),
          fallback: requestedDnsMode === 'secure',
          appliedAt: 0
        }
    // PRIV-01/02 documentation inputs: the clean UA applied to this Space's
    // session (or the one that will be applied on first use), and whether
    // uBO's own background header rule confirmed it was armed.
    const userAgent = this.spaceUserAgents.get(partition) || buildChromeUserAgent()
    return {
      dns: dnsState,
      permissions: {
        grants: permissionManager.countGrants(),
        autoAllow: false
      },
      blockedRequests: summary.blockedRequests,
      blockedDomains: summary.blockedDomains,
      httpsUpgrades: summary.httpsUpgrades,
      fingerprintProtectedViews: summary.fingerprintProtectedViews,
      fingerprintDefault: shieldManager.isFingerprintDefaultOn(),
      fingerprintMode: normalizeFingerprintMode(settings.shieldsFingerprintMode),
      webrtcLeakProtection: webrtcOn,
      webrtcPolicy: webrtcOn ? 'default_public_interface_only' : 'default',
      drmPlayback: settings.drmPlayback === true,
      drmReady: drm.ready,
      drmInstalling: drm.installing,
      drmRestartRequired: drm.restartRequired,
      drmError: drm.lastError,
      drmOptInPrompt: this.drmOptInPromptForActiveTab(settings),
      stripTrackingParams:
        settings.shieldsEnabled !== false && settings.shieldsStripTrackingParams !== false,
      strippedParams: { total: summary.strippedTotal, names: summary.strippedNames },
      ublock: {
        active: info.loaded,
        autoUpdate: false,
        lastUpdatedAt: uboStats?.lastUpdatedAt ?? null,
        listCount: uboStats?.listCount ?? 0,
        updating: this.ublockUpdating.has(partition)
      },
      space: {
        id: space?.id || '',
        name: space?.name || '',
        isolation: space?.isolation === 'ephemeral' ? 'ephemeral' : 'persistent',
        partition
      },
      services: buildPrivacyServices({
        settings,
        activeSpace: space,
        effectivePartition: partition,
        ublockActive: info.loaded,
        ublockLastUpdatedAt: uboStats?.lastUpdatedAt ?? null,
        ublockUpdating: this.ublockUpdating.has(partition),
        nativeBlockerAttached: adblockManager.isNativeBlockerAttached(partition),
        dns: dnsState,
        permissionGrants: permissionManager.countGrants(),
        userAgent,
        uboHeaderHygieneApplied: shieldManager.isUboHeaderHygieneApplied(partition)
      }),
      generatedAt: Date.now()
    }
  }

  /** Shields panel: explicit allow / block / reset for one sensitive permission on the active page's site. */
  async setSitePermission(
    tabId: string | undefined,
    permission: SitePermissionId,
    action: SitePermissionAction
  ): Promise<void> {
    const target = this.resolveShieldTarget(tabId)
    if (!target) return
    const wcUrl = !target.wc.isDestroyed() ? target.wc.getURL() || target.tab.url : target.tab.url
    if (!permissionManager.setSitePermission(target.partition, wcUrl, permission, action)) return
    this.broadcastSnapshot()
    // A permission state change may affect APIs the page already queried; do
    // not force a reload (that would drop in-progress input), but refresh the
    // tab's view so the Shields popover reflects the new state immediately.
    if (action !== 'allow' && !target.wc.isDestroyed()) {
      // Nothing extra required: Chromium re-checks on the next API call.
    }
  }

  /** Shields panel: reset every remembered sensitive permission for the site. */
  async resetSitePermissions(tabId: string | undefined): Promise<void> {
    const target = this.resolveShieldTarget(tabId)
    if (!target) return
    const wcUrl = !target.wc.isDestroyed() ? target.wc.getURL() || target.tab.url : target.tab.url
    if (!permissionManager.resetSitePermissions(target.partition, wcUrl)) return
    this.broadcastSnapshot()
  }

  /** Fresh privacy state: refreshes uBlock list stats for the active Space first. */
  /**
   * Widevine opt-in prompt for the ACTIVE tab only, decided here in the main
   * process from the tab's real (store) URL. Recomputed on every privacy
   * snapshot (navigations, tab switches, settings changes all rebroadcast),
   * so redirects and tab switches update it without any page injection.
   */
  private drmOptInPromptForActiveTab(
    settings: { drmPlayback?: boolean; drmOptInDismissedHosts?: unknown }
  ): { host: string; name: string } | null {
    const store = storeManager.get()
    const tab = store.activeTabId ? store.tabs.find((t) => t.id === store.activeTabId) : null
    if (!tab) return null
    return drmPromptForUrl(tab.url, settings, drmExtraSiteHosts())
  }

  async getPrivacyStateFresh(): Promise<PrivacyPanelState> {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    const partition = this.partitionForSpace(space)
    if (partition && adblockManager.getUblockInfo(partition).loaded) {
      await this.refreshUblockStatsForPartition(partition)
    }
    return this.getPrivacyState()
  }

  /** Privacy panel: "Update filter lists now" (Local-Only — automatic updates stay off). */
  async updateFilterListsNow(): Promise<UblockUpdateResult> {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    if (!space) return { ok: false, message: 'No active Space.' }
    const partition = this.partitionForSpace(space)
    await this.ensureSpaceSession(space)
    if (!adblockManager.getUblockInfo(partition).loaded) {
      return { ok: false, message: 'uBlock Origin is not active in this Space.' }
    }
    if (this.ublockUpdating.has(partition)) return { ok: true }
    this.ublockUpdating.add(partition)
    this.broadcastSnapshot()
    try {
      await shieldManager.enforceUblockLocalOnly(partition)
      const result = await shieldManager.updateUblockFiltersNow(partition)
      await this.refreshUblockStatsForPartition(partition)
      return result
    } finally {
      this.ublockUpdating.delete(partition)
      this.broadcastSnapshot()
    }
  }

  /** App-wide WebRTC leak-protection toggle (applies to every live view immediately). */
  setWebRtcLeakProtection(enabled: boolean): void {
    this.updateSettings({ webrtcLeakProtection: Boolean(enabled) })
  }

  async toggleShieldsPopup(anchor?: {
    x: number
    y: number
    width: number
    height: number
  }): Promise<void> {
    if (this.shieldsPopupState.isOpen) {
      this.closeShieldsPopup()
      return
    }
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    this.closeExtensionPopup(false)
    this.closeExtensionsMenu(false)
    this.closeDownloadsPopup(false)
    const [winWidth] = this.getWindowContentSize()
    this.shieldsPopupAnchor =
      anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)
        ? anchor
        : { x: winWidth - 132, y: 42, width: 36, height: 28 }
    this.shieldsPopupContentSize = null

    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition('lenore-shields-popup'),
        preload: this.popupPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#15151c')
    view.setBorderRadius(normalizeCornerRadius(storeManager.get().settings.cornerRadius))
    this.shieldsPopupView = view
    const wc = view.webContents
    // SEC-01 Phase 2: Shields popup view — popup bridge only, renderer-only navigation.
    hardenPrivilegedWebContents(wc, { role: 'popup', isAllowedUrl: this.isTrustedRendererUrl })

    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'Escape') {
        event.preventDefault()
        this.closeShieldsPopup()
      }
    })
    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        this.closeShieldsPopup(false)
        const store = storeManager.get()
        const space = store.spaces.find((s) => s.id === store.activeSpaceId)
        void this.createTab({ url, tier: 'today', spaceId: space?.id, activate: true })
      }
      return { action: 'deny' }
    })
    wc.once('did-finish-load', () => {
      if (!wc.isDestroyed()) wc.focus()
      this.broadcastSnapshot()
    })

    this.layoutShieldsPopup()
    this.syncShieldPolling()
    this.broadcastSnapshot()
    if (this.rendererUrl) {
      void wc.loadURL(`${this.rendererUrl}?mode=shields-popup`).catch(() => this.closeShieldsPopup())
    } else {
      void wc
        .loadFile(this.rendererHtmlPath, { query: { mode: 'shields-popup' } })
        .catch(() => this.closeShieldsPopup())
    }
  }

  setShieldsPopupSize(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return
    const w = Math.max(300, Math.min(480, Math.round(width)))
    const h = Math.max(140, Math.min(900, Math.round(height)))
    const prev = this.shieldsPopupContentSize
    if (prev && prev.width === w && prev.height === h) return
    this.shieldsPopupContentSize = { width: w, height: h }
    if (this.shieldsPopupState.isOpen) this.layoutShieldsPopup()
  }

  closeShieldsPopup(broadcast = true): void {
    if (this.shieldsPopupView) {
      if (this.mainWin && !this.mainWin.isDestroyed()) {
        try {
          this.mainWin.contentView.removeChildView(this.shieldsPopupView)
        } catch {
          // ignore
        }
      }
      try {
        if (!this.shieldsPopupView.webContents.isDestroyed()) {
          this.shieldsPopupView.webContents.close()
        }
      } catch {
        // ignore
      }
      this.shieldsPopupView = null
    }
    const wasOpen = this.shieldsPopupState.isOpen
    this.shieldsPopupContentSize = null
    this.shieldsPopupState = { isOpen: false, tabId: null, x: 0, y: 0, width: 0, height: 0 }
    if (wasOpen) {
      this.syncShieldPolling()
      if (broadcast) this.broadcastSnapshot()
    }
  }

  /** Keeps the open Shields popover above the floating sidebar overlay. */
  private raiseShieldsPopup(): void {
    if (this.mainWin && !this.mainWin.isDestroyed() && this.shieldsPopupView) {
      if (this.shieldsPopupState.isOpen) {
        if (this.mainWin.contentView.children.includes(this.shieldsPopupView)) {
          this.mainWin.contentView.addChildView(this.shieldsPopupView)
        }
      }
    }
    this.raiseExtensionsMenu()
  }

  private layoutShieldsPopup(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.shieldsPopupView) return
    const [winWidth, winHeight] = this.getWindowContentSize()
    const anchor = this.shieldsPopupAnchor ?? { x: winWidth - 120, y: 44, width: 36, height: 28 }
    const content = this.shieldsPopupContentSize
    const width = Math.min(content?.width ?? 372, Math.max(260, winWidth - 24))
    const y = Math.max(12, Math.round(anchor.y + anchor.height + 8))
    const maxHeight = Math.max(160, winHeight - y - 12)
    const height = Math.min(content?.height ?? 520, maxHeight)
    const x = Math.max(12, Math.min(Math.round(anchor.x + anchor.width - width), winWidth - width - 12))
    if (!this.mainWin.contentView.children.includes(this.shieldsPopupView)) {
      this.mainWin.contentView.addChildView(this.shieldsPopupView)
    }
    this.shieldsPopupView.setBounds({ x, y, width, height })
    this.shieldsPopupView.setVisible(true)
    this.shieldsPopupState = {
      isOpen: true,
      tabId: storeManager.get().activeTabId,
      x,
      y,
      width,
      height
    }
  }

  // ---------------------------------------------------------------------------
  // Puzzle-piece Extensions popover (per-Space pinning)
  // ---------------------------------------------------------------------------

  /**
   * Opens (or closes) the puzzle-piece Extensions popover anchored under the
   * toolbar button. It is a small overlay WebContentsView like the Shields
   * popover, so it floats above the page view without heavy DOM blur/shadow.
   */
  async toggleExtensionsMenu(anchor?: {
    x: number
    y: number
    width: number
    height: number
  }): Promise<void> {
    if (this.extensionsMenuState.isOpen) {
      this.closeExtensionsMenu()
      return
    }
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    this.closeExtensionPopup(false)
    if (this.shieldsPopupState.isOpen) this.closeShieldsPopup(false)
    this.closeDownloadsPopup(false)
    const [winWidth] = this.getWindowContentSize()
    this.extensionsMenuAnchor =
      anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)
        ? anchor
        : { x: winWidth - 190, y: 42, width: 28, height: 28 }
    this.extensionsMenuContentSize = null

    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition('lenore-extensions-menu'),
        preload: this.popupPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#15151c')
    view.setBorderRadius(normalizeCornerRadius(storeManager.get().settings.cornerRadius))
    this.extensionsMenuView = view
    const wc = view.webContents
    // SEC-01 Phase 2: extensions menu popup view — popup bridge only, renderer-only navigation.
    hardenPrivilegedWebContents(wc, { role: 'popup', isAllowedUrl: this.isTrustedRendererUrl })

    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'Escape' || ((input.control || input.meta) && input.key.toLowerCase() === 'w')) {
        event.preventDefault()
        this.closeExtensionsMenu()
      }
    })
    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        this.closeExtensionsMenu(false)
        const store = storeManager.get()
        const space = store.spaces.find((s) => s.id === store.activeSpaceId)
        void this.createTab({ url, tier: 'today', spaceId: space?.id, activate: true })
      }
      return { action: 'deny' }
    })
    wc.once('did-finish-load', () => {
      if (!wc.isDestroyed()) wc.focus()
      this.broadcastSnapshot()
    })

    this.layoutExtensionsMenu()
    this.broadcastSnapshot()
    if (this.rendererUrl) {
      void wc
        .loadURL(`${this.rendererUrl}?mode=extensions-menu`)
        .catch(() => this.closeExtensionsMenu())
    } else {
      void wc
        .loadFile(this.rendererHtmlPath, { query: { mode: 'extensions-menu' } })
        .catch(() => this.closeExtensionsMenu())
    }
  }

  setExtensionsMenuSize(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return
    const w = Math.max(240, Math.min(440, Math.round(width)))
    const h = Math.max(120, Math.min(760, Math.round(height)))
    const prev = this.extensionsMenuContentSize
    if (prev && prev.width === w && prev.height === h) return
    this.extensionsMenuContentSize = { width: w, height: h }
    if (this.extensionsMenuState.isOpen) this.layoutExtensionsMenu()
  }

  closeExtensionsMenu(broadcast = true): void {
    if (this.extensionsMenuView) {
      if (this.mainWin && !this.mainWin.isDestroyed()) {
        try {
          this.mainWin.contentView.removeChildView(this.extensionsMenuView)
        } catch {
          // ignore
        }
      }
      try {
        if (!this.extensionsMenuView.webContents.isDestroyed()) {
          this.extensionsMenuView.webContents.close()
        }
      } catch {
        // ignore
      }
      this.extensionsMenuView = null
    }
    const wasOpen = this.extensionsMenuState.isOpen
    this.extensionsMenuContentSize = null
    this.extensionsMenuState = { isOpen: false, x: 0, y: 0, width: 0, height: 0 }
    if (wasOpen && broadcast) this.broadcastSnapshot()
  }

  /** Keeps the open Extensions popover above the floating sidebar overlay. */
  private raiseExtensionsMenu(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.extensionsMenuView) return
    if (!this.extensionsMenuState.isOpen) return
    if (this.mainWin.contentView.children.includes(this.extensionsMenuView)) {
      this.mainWin.contentView.addChildView(this.extensionsMenuView)
    }
    this.raiseDownloadsPopup()
  }

  /** Keeps the open Downloads popover above the other overlay views. */
  private raiseDownloadsPopup(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.downloadsPopupView) return
    if (!this.downloadsPopupState.isOpen) return
    if (this.mainWin.contentView.children.includes(this.downloadsPopupView)) {
      this.mainWin.contentView.addChildView(this.downloadsPopupView)
    }
  }

  private layoutExtensionsMenu(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.extensionsMenuView) return
    const [winWidth, winHeight] = this.getWindowContentSize()
    const anchor = this.extensionsMenuAnchor ?? { x: winWidth - 190, y: 42, width: 28, height: 28 }
    const content = this.extensionsMenuContentSize
    const width = Math.min(content?.width ?? 304, Math.max(240, winWidth - 24))
    const y = Math.max(12, Math.round(anchor.y + anchor.height + 8))
    const maxHeight = Math.max(140, winHeight - y - 12)
    const height = Math.min(content?.height ?? 340, maxHeight)
    const x = Math.max(12, Math.min(Math.round(anchor.x + anchor.width - width), winWidth - width - 12))
    if (!this.mainWin.contentView.children.includes(this.extensionsMenuView)) {
      this.mainWin.contentView.addChildView(this.extensionsMenuView)
    }
    this.extensionsMenuView.setBounds({ x, y, width, height })
    this.extensionsMenuView.setVisible(true)
    this.extensionsMenuState = { isOpen: true, x, y, width, height }
  }

  // ---------------------------------------------------------------------------
  // Chrome-style Downloads popover (toolbar button beside the window controls)
  // ---------------------------------------------------------------------------

  /**
   * Opens (or closes) the Downloads popover anchored under the toolbar download
   * button. Like Shields and Extensions it is a small overlay WebContentsView,
   * so it floats above pages; it receives live snapshots and its download and
   * media lists are global (downloads are shared across Spaces), which keeps
   * entries and controls working while Spaces switch or an ephemeral Space closes.
   */
  toggleDownloadsPopup(anchor?: {
    x: number
    y: number
    width: number
    height: number
  }): void {
    if (this.downloadsPopupState.isOpen) {
      this.closeDownloadsPopup()
      return
    }
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    this.closeExtensionPopup(false)
    this.closeShieldsPopup(false)
    this.closeExtensionsMenu(false)
    const [winWidth] = this.getWindowContentSize()
    this.downloadsPopupAnchor =
      anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)
        ? anchor
        : { x: winWidth - 232, y: 42, width: 30, height: 28 }
    this.downloadsPopupContentSize = null

    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition('lenore-downloads-popup'),
        preload: this.popupPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#15151c')
    view.setBorderRadius(normalizeCornerRadius(storeManager.get().settings.cornerRadius))
    this.downloadsPopupView = view
    const wc = view.webContents
    // SEC-01 Phase 2: downloads popover view — popup bridge only, renderer-only navigation.
    hardenPrivilegedWebContents(wc, { role: 'popup', isAllowedUrl: this.isTrustedRendererUrl })

    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      const mod = input.control || input.meta
      const key = input.key.toLowerCase()
      // Esc closes the popover; Ctrl+J (the shortcut that opened it) toggles
      // it closed again even while the popover owns keyboard focus.
      if (input.key === 'Escape' || (mod && !input.alt && !input.shift && key === 'j')) {
        event.preventDefault()
        this.closeDownloadsPopup()
      }
    })
    wc.once('did-finish-load', () => {
      if (!wc.isDestroyed()) wc.focus()
      this.broadcastSnapshot()
    })

    this.layoutDownloadsPopup()
    this.broadcastSnapshot()
    if (this.rendererUrl) {
      void wc
        .loadURL(`${this.rendererUrl}?mode=downloads-popup`)
        .catch(() => this.closeDownloadsPopup())
    } else {
      void wc
        .loadFile(this.rendererHtmlPath, { query: { mode: 'downloads-popup' } })
        .catch(() => this.closeDownloadsPopup())
    }
  }

  setDownloadsPopupSize(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return
    const w = Math.max(320, Math.min(460, Math.round(width)))
    const h = Math.max(180, Math.min(760, Math.round(height)))
    const prev = this.downloadsPopupContentSize
    if (prev && prev.width === w && prev.height === h) return
    this.downloadsPopupContentSize = { width: w, height: h }
    if (this.downloadsPopupState.isOpen) this.layoutDownloadsPopup()
  }

  closeDownloadsPopup(broadcast = true): void {
    if (this.downloadsPopupView) {
      if (this.mainWin && !this.mainWin.isDestroyed()) {
        try {
          this.mainWin.contentView.removeChildView(this.downloadsPopupView)
        } catch {
          // ignore
        }
      }
      try {
        if (!this.downloadsPopupView.webContents.isDestroyed()) {
          this.downloadsPopupView.webContents.close()
        }
      } catch {
        // ignore
      }
      this.downloadsPopupView = null
    }
    const wasOpen = this.downloadsPopupState.isOpen
    this.downloadsPopupContentSize = null
    this.downloadsPopupState = { isOpen: false, x: 0, y: 0, width: 0, height: 0 }
    if (wasOpen && broadcast) this.broadcastSnapshot()
  }

  private layoutDownloadsPopup(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.downloadsPopupView) return
    const [winWidth, winHeight] = this.getWindowContentSize()
    const anchor = this.downloadsPopupAnchor ?? {
      x: winWidth - 232,
      y: 42,
      width: 30,
      height: 28
    }
    const content = this.downloadsPopupContentSize
    const width = Math.min(content?.width ?? 380, Math.max(300, winWidth - 24))
    const y = Math.max(12, Math.round(anchor.y + anchor.height + 8))
    const maxHeight = Math.max(180, winHeight - y - 12)
    const height = Math.min(content?.height ?? 420, maxHeight)
    const x = Math.max(12, Math.min(Math.round(anchor.x + anchor.width - width), winWidth - width - 12))
    if (!this.mainWin.contentView.children.includes(this.downloadsPopupView)) {
      this.mainWin.contentView.addChildView(this.downloadsPopupView)
    }
    this.downloadsPopupView.setBounds({ x, y, width, height })
    this.downloadsPopupView.setVisible(true)
    this.downloadsPopupState = { isOpen: true, x, y, width, height }
  }

  // ---------------------------------------------------------------------------
  // Find in page (Ctrl+F)
  // ---------------------------------------------------------------------------
  // A compact, opaque dark bar in its own small overlay view anchored top-right
  // inside the active tab area (no blur, no transparent compositing). Typing
  // drives `webContents.findInPage`; `found-in-page` pushes the live counter
  // back to the bar. Closing or leaving the tab calls
  // `stopFindInPage('clearSelection')` so highlights never outlive the bar.

  /** The active tab's live page, or null when it has no page view (home/easel). */
  private findTarget(): { tabId: string; wc: WebContents } | null {
    const store = storeManager.get()
    const tab = store.tabs.find((t) => t.id === store.activeTabId)
    if (!tab) return null
    const entry = this.views.get(tab.id)
    const wc = entry?.view.webContents
    if (!wc || wc.isDestroyed()) return null
    return { tabId: tab.id, wc }
  }

  /** Pushes the live match counter to the Find bar (the bar owns the query text). */
  private pushFindState(): void {
    const wc = this.findBarView?.webContents
    if (!wc || wc.isDestroyed()) return
    wc.send('lenore:find-state', { active: this.findBarActive, total: this.findBarTotal })
  }

  /** Keeps the Find bar above page views (new tabs are appended on top). */
  private raiseFindBar(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.findBarView) return
    if (!this.findBarOpen) return
    if (this.mainWin.contentView.children.includes(this.findBarView)) {
      this.mainWin.contentView.addChildView(this.findBarView)
    }
  }

  /** Ctrl+F: opens the Find bar, or focuses + selects its text when already open. */
  openFindBar(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const target = this.findTarget()
    if (!target) return
    if (this.findBarOpen && this.findBarView && !this.findBarView.webContents.isDestroyed()) {
      this.findBarView.webContents.focus()
      this.findBarView.webContents.send('lenore:find-focus')
      return
    }
    if (this.downloadsPopupState.isOpen) this.closeDownloadsPopup(false)
    this.closeShieldsPopup(false)
    this.closeExtensionPopup(false)

    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition('lenore-find-bar'),
        preload: this.popupPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true
      }
    })
    // Opaque flat surface: no transparency or blur, so the bar costs one small
    // rectangle of compositing over the page.
    view.setBackgroundColor('#1a1a21')
    view.setBorderRadius(normalizeCornerRadius(storeManager.get().settings.cornerRadius))
    this.findBarView = view
    this.findBarOpen = true
    this.findBarTabId = target.tabId
    this.findBarQuery = ''
    this.findBarActive = 0
    this.findBarTotal = 0
    this.findBarRequestId = 0
    const wc = view.webContents
    // SEC-01 Phase 2: find bar view — popup bridge only, renderer-only navigation.
    hardenPrivilegedWebContents(wc, { role: 'popup', isAllowedUrl: this.isTrustedRendererUrl })

    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      // Browser shortcuts keep working while the Find bar owns keyboard focus.
      if (!this.shortcutRecording) {
        if (
          this.runShortcutFromInput({
            key: input.key,
            control: input.control,
            meta: input.meta,
            alt: input.alt,
            shift: input.shift
          })
        ) {
          event.preventDefault()
          return
        }
      }
      // Esc closes the bar (and clears the highlights) from anywhere inside it.
      if (input.key === 'Escape' && !input.control && !input.meta && !input.alt) {
        event.preventDefault()
        this.closeFindBar()
      }
    })
    wc.once('did-finish-load', () => {
      if (wc.isDestroyed()) return
      wc.focus()
      this.sendThemeTokensTo(wc)
      this.pushFindState()
    })

    if (this.rendererUrl) {
      void wc
        .loadURL(`${this.rendererUrl}?mode=find-bar`)
        .catch(() => this.closeFindBar(false))
    } else {
      void wc
        .loadFile(this.rendererHtmlPath, { query: { mode: 'find-bar' } })
        .catch(() => this.closeFindBar(false))
    }
    this.layoutFindBar()
  }

  /** Closes the Find bar, clears the page's find highlights and refocuses the page. */
  closeFindBar(refocus = true): void {
    const wasOpen = this.findBarOpen
    const tabId = this.findBarTabId
    this.findBarOpen = false
    this.findBarTabId = null
    this.findBarQuery = ''
    this.findBarActive = 0
    this.findBarTotal = 0
    this.findBarRequestId = 0
    if (tabId) {
      const entry = this.views.get(tabId)
      const wc = entry?.view.webContents
      if (wc && !wc.isDestroyed()) {
        try {
          wc.stopFindInPage('clearSelection')
        } catch {
          // page went away between the check and the call
        }
      }
    }
    if (this.findBarView) {
      if (this.mainWin && !this.mainWin.isDestroyed()) {
        try {
          this.mainWin.contentView.removeChildView(this.findBarView)
        } catch {
          // ignore
        }
      }
      try {
        if (!this.findBarView.webContents.isDestroyed()) this.findBarView.webContents.close()
      } catch {
        // ignore
      }
      this.findBarView = null
    }
    if (wasOpen && refocus) this.focusActiveSurface()
  }

  private layoutFindBar(): void {
    const view = this.findBarView
    if (!view || !this.mainWin || this.mainWin.isDestroyed() || !this.findBarOpen) return
    const cb = this.contentBounds
    const width = Math.min(360, Math.max(240, cb.width - 24))
    const height = 40
    const x = Math.max(cb.x + 8, cb.x + cb.width - width - 10)
    const y = cb.y + 10
    if (!this.mainWin.contentView.children.includes(view)) {
      this.mainWin.contentView.addChildView(view)
    }
    view.setBounds({ x, y, width, height })
    view.setVisible(true)
  }

  // ---------------------------------------------------------------------------
  // Widevine opt-in card (native overlay view above the active page)
  // ---------------------------------------------------------------------------

  /** Pushes the current card state to the card view (no-op until it loads). */
  private pushDrmOptInState(): void {
    const wc = this.drmOptInView?.webContents
    if (!wc || wc.isDestroyed() || !this.drmOptInLoaded || !this.drmOptInState) return
    try {
      wc.send('lenore:drm-optin-state', this.drmOptInState)
    } catch {
      // view tearing down; syncDrmOptInCard covers the next show
    }
  }

  /**
   * Reconciles the card with the main-process prompt decision. Called from
   * broadcastSnapshot (every navigation/tab switch/settings change) and from
   * syncVisibleViews. Shows the card only while the decision is non-null
   * (or a restart offer is pending after Yes on the same site/tab), hidden
   * whenever a shell modal/popup/peek/fullscreen covers the page.
   */
  private syncDrmOptInCard(): void {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const store = storeManager.get()
    const prompt = this.drmOptInPromptForActiveTab(store.settings)
    const covered =
      this.overlayOpen || this.shellPopupOpen || Boolean(this.htmlFullscreenTabId)
    if (prompt && this.drmOptInState?.restartOffered && this.drmOptInState.host !== prompt.host) {
      this.drmOptInState = null
    }
    const activeTabId = store.activeTabId ?? null
    // Restart offer survives only while still on the prompted tab/site.
    if (this.drmOptInState?.restartOffered) {
      const tab = store.tabs.find((t) => t.id === activeTabId)
      const stillOnSite = Boolean(tab && hostnameOfUrl(tab.url) === this.drmOptInState.host)
      if (!stillOnSite) this.drmOptInState = null
    }
    // Covered (modal/popup/fullscreen): keep state, just hide - the card
    // returns when the cover closes. Prompt state is recomputed from the
    // active tab URL on the next sync anyway, so nothing goes stale.
    if (covered && this.drmOptInState && !this.drmOptInState.restartOffered) {
      this.drmOptInView?.setVisible(false)
      return
    }
    const desired = prompt
      ? { host: prompt.host, name: prompt.name, restartOffered: false }
      : this.drmOptInState?.restartOffered
        ? this.drmOptInState
        : null
    if (!desired) {
      this.drmOptInState = null
      // Send the clear BEFORE hiding: a message sent to an already-hidden
      // view can be dropped, which would leave stale card DOM behind (the
      // manual Later-click regression: click landed, host dismissed, but the
      // restart-offer card stayed in the document).
      this.pushDrmOptInHidden()
      this.drmOptInView?.setVisible(false)
      return
    }
    const changed =
      !this.drmOptInState ||
      this.drmOptInState.host !== desired.host ||
      this.drmOptInState.name !== desired.name ||
      this.drmOptInState.restartOffered !== desired.restartOffered
    this.drmOptInState = desired
    this.ensureDrmOptInView()
    if (!this.drmOptInView) return
    if (covered) {
      this.drmOptInView.setVisible(false)
      return
    }
    this.layoutDrmOptInCard()
    if (changed) this.pushDrmOptInState()
  }

  private ensureDrmOptInView(): void {
    if (this.drmOptInView && !this.drmOptInView.webContents.isDestroyed()) return
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const store = storeManager.get()
    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition('lenore-drm-optin'),
        preload: this.drmOptInPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        spellcheck: false,
        devTools: false,
        webviewTag: false,
        backgroundThrottling: true
      }
    })
    view.setBackgroundColor('#09090b')
    view.setBorderRadius(normalizeCornerRadius(store.settings.cornerRadius))
    this.drmOptInView = view
    this.drmOptInLoaded = false
    const wc = view.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    // Dedicated minimal preload + role: separate from the popup bridge and
    // the vault overlay (own session, own channels, no window.lenore).
    hardenPrivilegedWebContents(wc, { role: 'drm-optin', isAllowedUrl: this.isTrustedRendererUrl, denyAllPermissions: true })
    wc.once('did-finish-load', () => {
      if (wc.isDestroyed()) return
      this.drmOptInLoaded = true
      this.sendThemeTokensTo(wc)
      this.pushDrmOptInState()
      this.syncDrmOptInCard()
    })
    wc.on('destroyed', () => {
      this.drmOptInLoaded = false
      if (this.drmOptInView === view) this.drmOptInView = null
    })
    if (this.rendererUrl) {
      void wc.loadURL(`${this.rendererUrl}?mode=drm-optin`).catch(() => this.destroyDrmOptInView())
    } else {
      void wc.loadFile(this.rendererHtmlPath, { query: { mode: 'drm-optin' } }).catch(() => this.destroyDrmOptInView())
    }
  }

  private destroyDrmOptInView(): void {
    if (this.drmOptInView) {
      if (this.mainWin && !this.mainWin.isDestroyed()) {
        try { this.mainWin.contentView.removeChildView(this.drmOptInView) } catch { /* ignore */ }
      }
      try {
        if (!this.drmOptInView.webContents.isDestroyed()) this.drmOptInView.webContents.close()
      } catch { /* ignore */ }
      this.drmOptInView = null
    }
    this.drmOptInLoaded = false
  }

  /** Tells the card view to render nothing (state cleared in main). */
  private pushDrmOptInHidden(): void {
    const wc = this.drmOptInView?.webContents
    if (!wc || wc.isDestroyed() || !this.drmOptInLoaded) return
    try {
      wc.send('lenore:drm-optin-state', { host: '', name: '', restartOffered: false })
    } catch {
      // view tearing down
    }
  }

  /** Card intents (sender role drm-optin enforced in ipcPolicies). */
  drmOptInYes(): void {
    const st = this.drmOptInState
    if (!st || st.restartOffered) return
    this.drmOptInState = { ...st, restartOffered: true }
    this.updateSettings({ drmPlayback: true })
    this.pushDrmOptInState()
    this.syncDrmOptInCard()
  }

  drmOptInNotNow(): void {
    const store = storeManager.get()
    const host = this.drmOptInState?.host
    this.drmOptInState = null
    if (host) {
      this.updateSettings({
        drmOptInDismissedHosts: [...(store.settings.drmOptInDismissedHosts ?? []), host]
      })
    }
    this.syncDrmOptInCard()
  }

  async drmOptInRestartNow(): Promise<void> {
    try { await this.flushForgetOnClose() } catch { /* ignore */ }
    storeManager.saveImmediate()
    app.relaunch()
    app.exit(0)
  }

  /** Keeps the card on top: re-adds it as the last child so it paints above page views. */
  private raiseDrmOptInCard(): void {
    if (!this.mainWin || this.mainWin.isDestroyed() || !this.drmOptInView) return
    if (!this.drmOptInState) return
    if (this.mainWin.contentView.children.includes(this.drmOptInView)) {
      this.mainWin.contentView.addChildView(this.drmOptInView)
    }
  }

  private layoutDrmOptInCard(): void {
    const view = this.drmOptInView
    if (!view || !this.mainWin || this.mainWin.isDestroyed() || !this.drmOptInState) return
    const cb = this.contentBounds
    // Clamp inside BOTH the page area and the actual window content rect:
    // contentBounds can momentarily lag a resize, and on displays smaller
    // than the default window the page area can extend past the visible
    // window - the card must always stay fully inside the window.
    const wb = this.mainWin.getContentBounds()
    // Also stay inside the display's visible work area: if the window
    // itself extends past the screen edge (oversized default size on a
    // small/scaled display), the card must still land on-screen.
    const wa = screen.getDisplayMatching(wb).workArea
    const winRight = Math.min(wb.x + wb.width, wa.x + wa.width)
    const winBottom = Math.min(wb.y + wb.height, wa.y + wa.height)
    const availW = Math.max(200, Math.min(cb.width, winRight - cb.x))
    const width = Math.max(260, Math.min(380, availW - 24))
    const height = width < 320 ? 208 : 172
    const rightEdge = Math.min(cb.x + cb.width, winRight) - 12
    const bottomEdge = Math.min(cb.y + cb.height, winBottom) - 12
    const x = Math.max(cb.x + 8, Math.min(cb.x + cb.width - width - 12, rightEdge - width))
    const y = Math.min(cb.y + 12, Math.max(cb.y + 8, bottomEdge - height))
    if (!this.mainWin.contentView.children.includes(view)) {
      this.mainWin.contentView.addChildView(view)
    }
    view.setBounds({ x, y, width, height })
    view.setVisible(true)
    this.raiseDrmOptInCard()
  }

  /** Live search as the user types in the Find bar. Empty text clears highlights. */
  findQuery(text: string): void {
    if (!this.findBarOpen) return
    const target = this.findTarget()
    this.findBarQuery = text
    this.findBarRequestId = 0
    this.findBarActive = 0
    this.findBarTotal = 0
    if (!target) {
      this.pushFindState()
      return
    }
    try {
      if (!text) {
        target.wc.stopFindInPage('clearSelection')
      } else {
        // A fresh query starts from the current selection/caret, forward.
        this.findBarRequestId = target.wc.findInPage(text, { forward: true, findNext: false })
      }
    } catch {
      // page went away mid-query
    }
    this.pushFindState()
  }

  /** Enter (next) / Shift+Enter (previous): step through the current matches. */
  findStep(forward: boolean): void {
    if (!this.findBarOpen || !this.findBarQuery) return
    const target = this.findTarget()
    if (!target) return
    try {
      this.findBarRequestId = target.wc.findInPage(this.findBarQuery, {
        forward,
        findNext: true
      })
    } catch {
      // page went away mid-step
    }
  }

  // ---------------------------------------------------------------------------
  // Certificate error interstitial
  // ---------------------------------------------------------------------------

  /** The tab id owning a page webContents, or null for any other webContents. */
  private tabIdForWebContents(wc: WebContents): string | null {
    for (const [tabId, entry] of this.views.entries()) {
      const page = entry.view.webContents
      if (page && !page.isDestroyed() && page.id === wc.id) return tabId
    }
    return null
  }

  /** Host (with port when present) of a URL, or '' when unparseable. */
  private hostOfUrl(rawUrl: string): string {
    try {
      return new URL(rawUrl).host || ''
    } catch {
      return ''
    }
  }

  /**
   * app `certificate-error`: fail closed. The only certificates trusted are for
   * hosts the user explicitly proceeded to from that tab's interstitial, and
   * only for that tab, in this session.
   */
  private handleCertificateError = (
    event: Electron.Event,
    wc: WebContents,
    url: string,
    _error: string,
    _certificate: Electron.Certificate,
    callback: (isTrusted: boolean) => void
  ): void => {
    event.preventDefault()
    // Test-build-only certificate trust for fake HTTPS origins. The production
    // module answers `false` unconditionally and contains no test logic.
    if (isTestCertificateTrusted(url)) {
      callback(true)
      return
    }
    try {
      if (wc && !wc.isDestroyed()) {
        const tabId = this.tabIdForWebContents(wc)
        const host = this.hostOfUrl(url)
        const allowed = tabId ? this.certAllowedHosts.get(tabId) : undefined
        if (tabId && host && allowed && allowed.has(host)) {
          callback(true)
          return
        }
      }
    } catch {
      // fall through to the fail-closed answer
    }
    callback(false)
  }

  /**
   * Replaces Chromium's blank fail page for a main-frame certificate error with
   * the readable in-page interstitial. The tab keeps the failing https URL.
   */
  private showCertInterstitial(
    tabId: string,
    wc: WebContents,
    failedUrl: string,
    errorDescription: string
  ): void {
    if (wc.isDestroyed()) return
    const host = this.hostOfUrl(failedUrl) || failedUrl.replace(/^https?:\/\//i, '').split('/')[0] || failedUrl
    const errorCode = (errorDescription || 'ERR_CERT_INVALID').replace(/^net::/i, '')
    const dataUrl = buildCertInterstitialDataUrl({ host, url: failedUrl, errorCode })
    this.interstitialShownAt.set(wc.id, Date.now())
    this.certInterstitials.set(wc.id, {
      kind: 'cert',
      tabId,
      url: failedUrl,
      host,
      errorCode,
      dataUrl
    })
    const tab = storeManager.get().tabs.find((t) => t.id === tabId)
    if (tab) {
      tab.isLoading = false
      this.broadcastSnapshot()
    }
    void wc.loadURL(dataUrl).catch(() => {
      // tab closed or navigated meanwhile
    })
  }

  /**
   * Replaces Electron's blank fail canvas for a main-frame load error (DNS
   * failure, refused connection, offline, timeout, blocked navigation...) with
   * the readable Lenore error page. The tab keeps the failing address.
   */
  private showLoadErrorInterstitial(
    tabId: string,
    wc: WebContents,
    failedUrl: string,
    errorCode: number,
    errorDescription: string
  ): void {
    if (wc.isDestroyed()) return
    const host =
      this.hostOfUrl(failedUrl) || failedUrl.replace(/^https?:\/\//i, '').split('/')[0] || failedUrl
    const code = (errorDescription || 'ERR_FAILED').replace(/^net::/i, '')
    const blocked = errorCode === -20 || /^ERR_BLOCKED/i.test(code)
    const dataUrl = buildLoadErrorDataUrl({ host, url: failedUrl, errorCode: code, blocked })
    this.interstitialShownAt.set(wc.id, Date.now())
    this.certInterstitials.set(wc.id, {
      kind: 'load',
      tabId,
      url: failedUrl,
      host,
      errorCode: code,
      dataUrl
    })
    const tab = storeManager.get().tabs.find((t) => t.id === tabId)
    if (tab) {
      tab.isLoading = false
      this.broadcastSnapshot()
    }
    void wc.loadURL(dataUrl).catch(() => {
      // tab closed or navigated meanwhile
    })
  }

  /**
   * Removes the local interstitial entry and the failed https entry from a
   * tab's back/forward history (every entry except the active one). Chromium
   * only lets non-active entries be removed, so this runs from `did-navigate`
   * once the document that replaces the interstitial has committed.
   */
  private scrubCertHistory(wc: WebContents): void {
    const cleanup = this.certHistoryCleanup.get(wc.id)
    if (!cleanup) return
    this.certHistoryCleanup.delete(wc.id)
    try {
      const nav = wc.navigationHistory
      for (let i = nav.getAllEntries().length - 1; i >= 0; i--) {
        if (i === nav.getActiveIndex()) continue
        const entryUrl = nav.getAllEntries()[i]?.url || ''
        if (entryUrl === cleanup.dataUrl || this.sameUrl(entryUrl, cleanup.failedUrl)) {
          nav.removeEntryAtIndex(i)
        }
      }
    } catch {
      // history unavailable (tab closing) — nothing to scrub
    }
  }

  /**
   * Interstitial buttons (certificate error and load error pages), relayed by
   * the sandboxed page preload. Only accepted while the sending webContents is
   * actually showing the interstitial the main process generated for it.
   *  - 'back': leave the failed host for the last real page before it (skipping
   *    the interstitial and failed entries), else the Lenore home page.
   *  - 'proceed': on a certificate page, trust the failing host for this tab,
   *    for this session only, then retry the https address (nothing is
   *    persisted). On a load-error page the same relay token is the "Try
   *    again" button: simply retry the failed address.
   */
  handleCertAction(sender: WebContents, action: string): void {
    if (!sender || sender.isDestroyed()) return
    const interstitial = this.certInterstitials.get(sender.id)
    if (!interstitial) return
    if (action === 'back') {
      this.certInterstitials.delete(sender.id)
      const allowed = this.certAllowedHosts.get(interstitial.tabId)
      if (allowed) {
        allowed.delete(interstitial.host)
        if (allowed.size === 0) this.certAllowedHosts.delete(interstitial.tabId)
      }
      // Never "go back" onto the failed entry itself: walk the history entries
      // before the interstitial and pick the first real page, if any.
      let targetIndex = -1
      try {
        const nav = sender.navigationHistory
        const entries = nav.getAllEntries()
        for (let i = Math.min(nav.getActiveIndex(), entries.length) - 1; i >= 0; i--) {
          const entryUrl = entries[i]?.url || ''
          if (!entryUrl || entryUrl === interstitial.dataUrl || /^data:/i.test(entryUrl)) continue
          if (this.sameUrl(entryUrl, interstitial.url)) continue
          targetIndex = i
          break
        }
        if (targetIndex >= 0) {
          this.certHistoryCleanup.set(sender.id, {
            dataUrl: interstitial.dataUrl,
            failedUrl: interstitial.url
          })
          nav.goToIndex(targetIndex)
        }
      } catch {
        targetIndex = -1
      }
      if (targetIndex < 0) this.navigateTab(interstitial.tabId, HOME_URL)
      return
    }
    if (action === 'proceed') {
      if (interstitial.kind === 'load') {
        // "Try again" on the load-error page: retry the same address. The
        // local page is scrubbed from history once the next document commits.
        this.certInterstitials.delete(sender.id)
        this.certHistoryCleanup.set(sender.id, {
          dataUrl: interstitial.dataUrl,
          failedUrl: interstitial.url
        })
        const tab = storeManager.get().tabs.find((t) => t.id === interstitial.tabId)
        if (tab) tab.url = interstitial.url
        void this.loadTabUrl(sender, interstitial.url).catch(() => {
          // did-fail-load runs again if the retry still fails
        })
        return
      }
      this.certInterstitials.delete(sender.id)
      let allowed = this.certAllowedHosts.get(interstitial.tabId)
      if (!allowed) {
        allowed = new Set<string>()
        this.certAllowedHosts.set(interstitial.tabId, allowed)
      }
      allowed.add(interstitial.host)
      this.certHistoryCleanup.set(sender.id, { dataUrl: interstitial.dataUrl, failedUrl: interstitial.url })
      const tab = storeManager.get().tabs.find((t) => t.id === interstitial.tabId)
      if (tab) tab.url = interstitial.url
      void this.loadTabUrl(sender, interstitial.url).catch(() => {
        // did-fail-load runs again if the retry still fails
      })
    }
  }

  /**
   * Replaces the pinned-extension list for one Space. Pinning is per-Space so
   * each Space can keep its own top-bar/sidebar extension shortcuts.
   */
  setPinnedExtensions(spaceId: string, ids: unknown): void {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === spaceId)
    if (!space) return
    const seen = new Set<string>()
    const clean: string[] = []
    if (Array.isArray(ids)) {
      for (const raw of ids) {
        if (typeof raw !== 'string' || !/^[a-p]{32}$/.test(raw) || seen.has(raw)) continue
        seen.add(raw)
        clean.push(raw)
      }
    }
    const prev = space.pinnedExtensionIds || []
    if (prev.length === clean.length && prev.every((id, i) => id === clean[i])) return
    space.pinnedExtensionIds = clean
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /**
   * Native right-click menu for a pinned top-bar icon or a row in the
   * Extensions popover. Clean items only: Open, Options, Pin/Unpin from top
   * bar, Manage extensions. Electron limitation notes live in tooltips and in
   * Settings › Extensions, never as a truncated disabled menu row.
   */
  async showExtensionContextMenu(id: string): Promise<void> {
    if (!this.mainWin || this.mainWin.isDestroyed()) return
    const resolved = await this.resolveExtensionAction(id)
    if (!resolved) return
    const { space, action } = resolved
    const pinned = (space.pinnedExtensionIds || []).includes(id)
    const canOptions = action.enabled && action.loadedInSession && Boolean(action.optionsUrl)
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'Open',
        enabled: action.enabled,
        click: () => void this.openStoreExtensionPopup(id)
      },
      {
        label: 'Options',
        enabled: canOptions,
        click: () => void this.openStoreExtensionOptions(id)
      },
      { type: 'separator' },
      {
        label: pinned ? 'Unpin from top bar' : 'Pin to top bar',
        enabled: action.enabled,
        click: () => {
          const current = space.pinnedExtensionIds || []
          this.setPinnedExtensions(
            space.id,
            pinned ? current.filter((x) => x !== id) : [...current, id]
          )
        }
      },
      { type: 'separator' },
      { label: 'Manage extensions', click: () => this.openExtensionsManager() }
    ]
    Menu.buildFromTemplate(template).popup({ window: this.mainWin })
  }

  /** Closes the Extensions popover and asks the shell to open Settings › Extensions. */
  openExtensionsManager(): void {
    this.closeExtensionsMenu(false)
    this.closeShieldsPopup(false)
    this.closeDownloadsPopup(false)
    this.emitShellEvent('lenore:floating-action', { action: 'settings', tab: 'extensions' })
  }

  // ---------------------------------------------------------------------------
  // Sidebar media controller
  // ---------------------------------------------------------------------------
  private dropMediaForWebContents(wcId: number): void {
    this.clearMediaGraceTimer(wcId)
    if (this.mediaEntries.delete(wcId)) this.pushMediaState(true)
  }

  private clearMediaGraceTimer(wcId: number): void {
    const timer = this.mediaGraceTimers.get(wcId)
    if (timer === undefined) return
    clearTimeout(timer)
    this.mediaGraceTimers.delete(wcId)
  }

  /**
   * A page hook can briefly report "no media" while a player swaps elements
   * (Spotify, YouTube navigations). Keep the entry for a short one-shot grace
   * window instead of blinking the sidebar; a real resume cancels the timer.
   */
  private scheduleMediaGraceClear(wcId: number): void {
    if (this.mediaGraceTimers.has(wcId)) return
    const timer = setTimeout(() => {
      this.mediaGraceTimers.delete(wcId)
      if (this.mediaEntries.delete(wcId)) this.pushMediaState(true)
    }, MEDIA_EMPTY_GRACE_MS)
    this.mediaGraceTimers.set(wcId, timer)
  }

  /** Live URL + stored title for a tab view. */
  private mediaPageInfo(
    viewEntry: LiveViewEntry | undefined,
    tab: BrowserTab | undefined
  ): { pageUrl: string; documentTitle: string } {
    let liveUrl = ''
    try {
      const wc = viewEntry?.view.webContents
      if (wc && !wc.isDestroyed()) liveUrl = wc.getURL() || ''
    } catch {
      // ignore destroyed / transitioning views
    }
    const pageUrl = /^https?:\/\//i.test(liveUrl) ? liveUrl : tab?.url || liveUrl || ''
    return { pageUrl, documentTitle: tab?.title || '' }
  }

  /** Chromium says this tab became audible: cancel grace and show something now. */
  private markMediaPlaying(wcId: number, tabId: string): void {
    this.clearMediaGraceTimer(wcId)
    const existing = this.mediaEntries.get(wcId)
    if (existing && existing.tabId === tabId) {
      existing.state = { ...existing.state, paused: false, reportedAt: Date.now() }
      this.pushMediaState(false)
      return
    }
    if (existing) this.mediaEntries.delete(wcId)
    const tab = storeManager.get().tabs.find((t) => t.id === tabId)
    const page = this.mediaPageInfo(this.views.get(tabId), tab)
    const fallback = buildFallbackMediaState({
      pageUrl: page.pageUrl,
      tabTitle: page.documentTitle || tab?.title || '',
      isPlaying: true
    })
    if (!fallback) return
    this.mediaEntries.set(wcId, {
      tabId,
      state: { tabId, ...fallback, isActiveTab: false }
    })
    this.pushMediaState(false)
  }

  /** Tab went silent: keep the entry paused; never cancel a pending empty timer. */
  private markMediaPaused(wcId: number, tabId: string): void {
    const existing = this.mediaEntries.get(wcId)
    if (!existing || existing.tabId !== tabId || existing.state.paused) return
    existing.state = { ...existing.state, paused: true, reportedAt: Date.now() }
    this.pushMediaState(false)
  }

  /** Receives a now-playing report from a tab's page hook (via its preload). */
  handleMediaReport(senderId: number, raw: unknown): void {
    const viewEntry = [...this.views.values()].find(
      (v) => !v.view.webContents.isDestroyed() && v.view.webContents.id === senderId
    )
    if (!viewEntry) return
    const tab = storeManager.get().tabs.find((t) => t.id === viewEntry.tabId)
    const page = this.mediaPageInfo(viewEntry, tab)
    const normalized = normalizeMediaReport(raw, {
      pageUrl: page.pageUrl,
      documentTitle: page.documentTitle,
      now: Date.now()
    })
    if (!normalized) return
    if (!normalized.hasMedia) {
      // Existing entries get one short grace window; a repeated empty report
      // does not extend it. Fallback/audible state is re-derived in getMediaState.
      if (this.mediaEntries.has(senderId)) this.scheduleMediaGraceClear(senderId)
      else this.clearMediaGraceTimer(senderId)
      return
    }
    this.clearMediaGraceTimer(senderId)
    let artworkUrl = normalized.state.artworkUrl
    // Remote artwork is fetched by the main process through the tab's own
    // Space session (lenore-asset://) instead of by the shell's default session.
    if (/^https?:\/\//i.test(artworkUrl)) {
      artworkUrl = buildAssetUrl('artwork', viewEntry.partition, artworkUrl) || artworkUrl
    }
    const state: MediaState = {
      tabId: viewEntry.tabId,
      ...normalized.state,
      artworkUrl,
      isActiveTab: false
    }
    this.mediaEntries.set(senderId, { tabId: viewEntry.tabId, state })
    this.pushMediaState(false)
  }

  /**
   * The media the sidebar should control: audio actually playing wins, then
   * the active tab, then the most recently reported paused player. Audible tabs
   * without a page report get a generic fallback entry so playback is still
   * visible (and controllable) on pages with opaque MediaSession players.
   */
  getMediaState(): MediaState | null {
    const store = storeManager.get()
    const tabsById = new Map(store.tabs.map((t) => [t.id, t]))
    const candidates: MediaState[] = []
    const covered = new Set<string>()
    for (const [wcId, entry] of [...this.mediaEntries.entries()]) {
      const tab = tabsById.get(entry.tabId)
      if (!tab) {
        this.clearMediaGraceTimer(wcId)
        this.mediaEntries.delete(wcId)
        continue
      }
      covered.add(entry.tabId)
      candidates.push({
        ...entry.state,
        // Chromium's audible flag is the tie-breaker for stale "paused" reports.
        paused: entry.state.paused && !tab.isAudioPlaying,
        isActiveTab: entry.tabId === store.activeTabId
      })
    }
    for (const tab of store.tabs) {
      if (!tab.isAudioPlaying || covered.has(tab.id)) continue
      const fallback = buildFallbackMediaState({
        pageUrl: tab.url,
        tabTitle: tab.title,
        isPlaying: true,
        now: Date.now()
      })
      if (!fallback) continue
      candidates.push({
        tabId: tab.id,
        ...fallback,
        isActiveTab: tab.id === store.activeTabId
      })
    }
    if (!candidates.length) return null
    const playing = candidates.filter((c) => !c.paused)
    const pool = playing.length ? playing : candidates
    pool.sort((a, b) => {
      if (a.isActiveTab !== b.isActiveTab) return a.isActiveTab ? -1 : 1
      return b.reportedAt - a.reportedAt
    })
    return pool[0]
  }

  private pushMediaState(force = false): void {
    const state = this.getMediaState()
    const now = Date.now()
    const key = state
      ? [
          state.tabId,
          state.title,
          state.artist,
          state.album,
          state.artworkUrl,
          state.duration,
          state.paused,
          state.canNext,
          state.canPrev,
          state.isActiveTab
        ].join('\u0001')
      : ''
    const sameIdentity = key === this.lastMediaPushKey
    if (!force && sameIdentity) {
      if (!state) return
      if (state.paused) return
      const posDelta = Math.abs(state.position - this.lastMediaPushPos)
      if (now - this.lastMediaPushAt < 350 || posDelta < 0.2) return
    }
    this.lastMediaPushKey = key
    this.lastMediaPushAt = now
    this.lastMediaPushPos = state ? state.position : -1
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send('lenore:media-state', state)
    }
    if (this.sidebarOverlayView && !this.sidebarOverlayView.webContents.isDestroyed()) {
      this.sidebarOverlayView.webContents.send('lenore:media-state', state)
    }
  }

  /** Sends a media control command to the page that owns the current media. */
  mediaCommand(action: string, value?: number): void {
    if (!['play', 'pause', 'toggle', 'next', 'prev', 'seek'].includes(action)) return
    const state = this.getMediaState()
    if (!state) return
    const viewEntry = this.views.get(state.tabId)
    if (!viewEntry || viewEntry.view.webContents.isDestroyed()) return
    viewEntry.view.webContents.send('lenore:media-command', {
      action,
      value: typeof value === 'number' && Number.isFinite(value) ? value : undefined
    })
  }

  // ---------------------------------------------------------------------------
  // History
  // ---------------------------------------------------------------------------
  deleteHistoryEntry(id: string): void {
    const store = storeManager.get()
    const next = store.history.filter((h) => h.id !== id)
    if (next.length === store.history.length) return
    store.history = next
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /** Clears history; pass a timestamp to only remove entries visited at/after it. */
  clearHistory(sinceMs?: number): void {
    const store = storeManager.get()
    const cutoff = typeof sinceMs === 'number' && sinceMs > 0 ? sinceMs : 0
    store.history = cutoff ? store.history.filter((h) => h.visitedAt < cutoff) : []
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  // ---------------------------------------------------------------------------
  // Bookmarks
  // ---------------------------------------------------------------------------
  addBookmark(input: {
    url: string
    title?: string
    favicon?: string
    spaceId?: string
  }): Bookmark {
    const store = storeManager.get()
    const url = stripTrackingParams(this.normalizeUrl(input.url || ''), true).url
    // The shell renders favicons through lenore-asset:// URLs; stored values
    // always stay the original remote URL.
    const favicon = unwrapAssetUrl(input.favicon)
    const existing = store.bookmarks.find((b) => b.url === url)
    if (existing) {
      if (input.title?.trim()) existing.title = input.title.trim()
      if (favicon) existing.favicon = favicon
      storeManager.scheduleSave()
      this.broadcastSnapshot()
      return existing
    }
    const activeTab = store.tabs.find((t) => t.id === store.activeTabId)
    const bookmark: Bookmark = {
      id: randomUUID(),
      title: (input.title || activeTab?.title || url).trim() || url,
      url,
      favicon: favicon || activeTab?.favicon,
      spaceId: input.spaceId || store.activeSpaceId,
      createdAt: Date.now()
    }
    store.bookmarks.unshift(bookmark)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return bookmark
  }

  removeBookmark(id: string): void {
    const store = storeManager.get()
    const next = store.bookmarks.filter((b) => b.id !== id)
    if (next.length === store.bookmarks.length) return
    store.bookmarks = next
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  updateBookmark(id: string, patch: { title?: string; url?: string }): void {
    const store = storeManager.get()
    const bookmark = store.bookmarks.find((b) => b.id === id)
    if (!bookmark) return
    if (patch.title !== undefined) bookmark.title = patch.title.trim() || bookmark.url
    if (patch.url !== undefined && patch.url.trim()) {
      bookmark.url = stripTrackingParams(this.normalizeUrl(patch.url.trim()), true).url
      bookmark.favicon = undefined
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  // ---------------------------------------------------------------------------
  // First-run onboarding (Prompt 7)
  // ---------------------------------------------------------------------------

  /**
   * Lists the supported browsers, whether their executable is installed, and
   * the read-only profile summaries discovered for the Import step. Executable
   * detection only probes standard install paths; profile discovery only reads
   * allow-listed bookmark/preference/extension files (see browserProfiles.ts).
   */
  detectOnboardingBrowsers(): OnboardingBrowserInfo[] {
    const env = process.env as Record<string, string | undefined>
    const home = app.getPath('home')
    return detectBrowsers(
      (candidate) => existsSync(candidate),
      process.platform,
      env,
      home
    ).map((info) => {
      let profiles: DiscoveredBrowserProfile[] = []
      if (info.detected) {
        try {
          profiles = discoverBrowserProfiles(info.id, process.platform, env, home)
        } catch {
          profiles = []
        }
      }
      // "Detected" means the browser is installed AND has a real, usable
      // profile store. Neither an executable alone nor leftover profile data
      // from an uninstalled browser (e.g. an old Zen folder) is enough.
      const detected = info.detected && profiles.length > 0
      return {
        ...info,
        detected,
        profiles: detected ? publicBrowserProfiles(profiles) : []
      }
    })
  }

  /**
   * Imports the selected read-only data from one browser profile into Lenore:
   *  - bookmarks into the active Space (deduped, tracking params stripped),
   *  - search engine and startup pages into Lenore settings,
   *  - extension folders copied into Lenore's own data directory and loaded,
   *  - Arc spaces/folders/pinned tabs from StorableSidebar.json when the Arc
   *    sidebar box is ticked (on by default).
   * The selection is validated against a fresh discovery pass so only profiles
   * found by the allow-listed scanner can be read. History, passwords, cookies
   * and web-data databases are never opened and nothing is written back to the
   * source browser.
   */
  async importFromBrowserProfile(payload: unknown): Promise<BrowserImportResult> {
    const fail = (message: string): BrowserImportResult => ({ ok: false, message })
    const raw =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : null
    if (!raw) return fail('Choose a browser profile to import from.')
    const browser = ONBOARDING_BROWSERS.find((item) => item.id === raw.browserId)
    if (!browser) return fail('That browser is not supported for import.')
    const browserId: OnboardingBrowserId = browser.id
    const profileId = typeof raw.profileId === 'string' ? raw.profileId.trim() : ''
    if (!profileId || profileId.length > 120) return fail('Choose a browser profile to import from.')
    const selection: BrowserImportSelection = {
      browserId,
      profileId,
      bookmarks: raw.bookmarks === true,
      settings: raw.settings === true,
      extensions: raw.extensions === true,
      arcSidebar: raw.arcSidebar !== false
    }
    const wantsArcSidebar = browserId === 'arc' && selection.arcSidebar !== false
    if (
      !selection.bookmarks &&
      !selection.settings &&
      !selection.extensions &&
      !wantsArcSidebar
    ) {
      return fail('Choose at least one thing to import.')
    }

    const env = process.env as Record<string, string | undefined>
    const home = app.getPath('home')
    let discovered: DiscoveredBrowserProfile[] = []
    try {
      discovered = discoverBrowserProfiles(browserId, process.platform, env, home)
    } catch {
      discovered = []
    }
    const entry = discovered.find((candidate) => candidate.profile.id === profileId)
    if (!entry) {
      return fail(
        `${browser.name} profile is no longer available. Nothing was changed.`
      )
    }

    const store = storeManager.get()
    const warnings: string[] = []
    let bookmarksAdded = 0
    let settingsApplied = 0
    let extensionsImported = 0
    let arcSpaces = 0
    let arcFolders = 0
    let arcPinnedTabs = 0

    if (selection.bookmarks) {
      const items = bookmarksFromProfile(entry)
      const existing = new Set(store.bookmarks.map((bookmark) => bookmark.url))
      const activeSpaceId = store.activeSpaceId
      const now = Date.now()
      for (const item of items) {
        const url = stripTrackingParams(item.url, true).url
        if (!url || existing.has(url)) continue
        existing.add(url)
        store.bookmarks.unshift({
          id: randomUUID(),
          title: item.title,
          url,
          spaceId: activeSpaceId,
          createdAt: now + bookmarksAdded
        })
        bookmarksAdded += 1
      }
    }

    if (selection.settings) {
      const parsed = settingsFromProfile(entry)
      const patch: Partial<BrowserSettings> = {}
      if (parsed.searchEngineUrl) patch.searchEngineUrl = parsed.searchEngineUrl
      if (parsed.startupBehavior) {
        patch.startupBehavior = parsed.startupBehavior
        if (parsed.startupBehavior === 'urls') {
          const urls = (parsed.startupUrls || [])
            .filter((url) => /^https?:\/\//i.test(url))
            .slice(0, 50)
          if (urls.length > 0) patch.startupUrls = urls
          else patch.startupBehavior = 'newtab'
        }
      }
      settingsApplied =
        (patch.searchEngineUrl ? 1 : 0) + (patch.startupBehavior ? 1 : 0)
      if (settingsApplied > 0) this.updateSettings(patch)
    }

    if (selection.extensions) {
      if (browserId === 'firefox' || browserId === 'zen') {
        warnings.push(
          `${browser.name} extensions are packed .xpi add-ons and cannot be copied automatically.`
        )
      } else {
        for (const ext of entry.extensionDirs) {
          try {
            const version = basename(ext.dir)
            const dest = join(
              getDataDir(),
              'ImportedExtensions',
              browserId,
              ext.id,
              version
            )
            rmSync(dest, { recursive: true, force: true })
            cpSync(ext.dir, dest, { recursive: true })
            await extensionManager.loadUnpacked(dest)
            extensionsImported += 1
          } catch (err) {
            const label = /^[A-Za-z0-9_-]+$/.test(ext.id) ? ext.id : 'extension'
            warnings.push(
              `Could not import ${label}: ${err instanceof Error ? err.message : String(err)}`
            )
          }
        }
      }
    }

    // Arc: Spaces, folders and pinned tabs come over from the profile's
    // StorableSidebar.json when the user keeps the Arc sidebar box ticked.
    if (browserId === 'arc' && selection.arcSidebar !== false && entry.arcSidebarPath) {
      try {
        const info = statSync(entry.arcSidebarPath)
        if (!info.isFile() || info.size > 64 * 1024 * 1024) {
          throw new Error('Arc sidebar file is missing or too large.')
        }
        const parsedSidebar: unknown = JSON.parse(readFileSync(entry.arcSidebarPath, 'utf-8'))
        const plan = parseArcSidebar(parsedSidebar)
        if (plan.spaces.length > 0) {
          const arcResult = await this.applyArcImport(plan)
          arcSpaces = arcResult.spaces ?? 0
          arcFolders = arcResult.folders ?? 0
          arcPinnedTabs = arcResult.pinnedTabs ?? 0
        } else {
          warnings.push('Arc sidebar had no Spaces to bring over.')
        }
      } catch (err) {
        warnings.push(
          `Could not import Arc Spaces: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }

    if (bookmarksAdded > 0) {
      storeManager.scheduleSave()
      if (arcSpaces === 0) this.broadcastSnapshot()
    }

    const parts: string[] = []
    if (bookmarksAdded > 0) {
      parts.push(`${bookmarksAdded} ${bookmarksAdded === 1 ? 'bookmark' : 'bookmarks'}`)
    }
    if (settingsApplied > 0) {
      parts.push(`${settingsApplied} ${settingsApplied === 1 ? 'setting' : 'settings'}`)
    }
    if (extensionsImported > 0) {
      parts.push(
        `${extensionsImported} ${extensionsImported === 1 ? 'extension' : 'extensions'}`
      )
    }
    if (arcSpaces > 0) {
      parts.push(`${arcSpaces} Arc ${arcSpaces === 1 ? 'Space' : 'Spaces'}`)
    }
    const source = `${browser.name} profile "${entry.profile.name}"`
    const message =
      parts.length > 0
        ? `Imported ${parts.join(', ')} from ${source}.`
        : `Nothing new to import from ${source}.`
    return {
      ok: true,
      message,
      bookmarksAdded,
      settingsApplied,
      extensionsImported,
      arcSpaces,
      arcFolders,
      arcPinnedTabs,
      warnings: warnings.length > 0 ? warnings : undefined
    }
  }

  /**
   * Opens a picker for a Netscape bookmarks HTML export (Chrome, Brave, Edge,
   * Firefox, Zen) and imports its http(s) links into the active Space. The
   * file is read only when the user explicitly chooses it; no browser profile
   * is ever touched.
   */
  async importBookmarksHtmlFromFile(): Promise<BookmarksHtmlImportResult> {
    const win = this.mainWin && !this.mainWin.isDestroyed() ? this.mainWin : null
    const options: Electron.OpenDialogOptions = {
      title: 'Import bookmarks',
      buttonLabel: 'Import',
      properties: ['openFile'],
      filters: [
        { name: 'Bookmarks HTML', extensions: ['html', 'htm'] },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) {
      return {
        ok: false,
        added: 0,
        skipped: 0,
        folders: 0,
        message: 'Bookmark import cancelled.'
      }
    }
    return this.importBookmarksHtmlFromPath(picked.filePaths[0])
  }

  private importBookmarksHtmlFromPath(filePath: string): BookmarksHtmlImportResult {
    const fail = (message: string): BookmarksHtmlImportResult => ({
      ok: false,
      added: 0,
      skipped: 0,
      folders: 0,
      message
    })
    try {
      if (!filePath || !existsSync(filePath)) return fail('That file no longer exists.')
      const info = statSync(filePath)
      if (!info.isFile()) return fail('Choose a bookmarks HTML file.')
      if (info.size > MAX_BOOKMARKS_HTML_BYTES) {
        return fail('That file is too large to be a bookmarks HTML export.')
      }
      const parsed = parseBookmarksHtml(readFileSync(filePath, 'utf-8'))
      const store = storeManager.get()
      const existing = new Set(store.bookmarks.map((bookmark) => bookmark.url))
      const activeSpaceId = store.activeSpaceId
      const now = Date.now()
      let added = 0
      let duplicates = 0
      for (const item of parsed.bookmarks) {
        const url = stripTrackingParams(item.url, true).url
        if (!url || existing.has(url)) {
          duplicates += 1
          continue
        }
        existing.add(url)
        store.bookmarks.unshift({
          id: randomUUID(),
          title: item.title,
          url,
          spaceId: activeSpaceId,
          createdAt: now + added
        })
        added += 1
      }
      if (added > 0) {
        storeManager.scheduleSave()
        this.broadcastSnapshot()
      }
      const skipped = parsed.skipped + duplicates
      const message = formatBookmarksImportMessage({
        ok: true,
        added,
        skipped,
        folders: parsed.folders
      })
      return {
        ok: true,
        added,
        skipped,
        folders: parsed.folders,
        message: parsed.truncated ? message + ' The file was truncated.' : message
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * Applies the validated first-run choices (or safe defaults when skipped)
   * and marks setup complete so the wizard never returns on this profile.
   */
  completeOnboarding(payload: unknown): OnboardingFinishResult {
    const plan = resolveOnboardingPlan(payload)
    let themeApplied = false
    if (plan.theme) {
      const store = storeManager.get()
      const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
      if (space) {
        // Setup no longer offers a glass picker. Keep the Space's existing
        // glass finish (the default on a fresh profile, or the user's saved
        // choice) when applying the chosen preset; Theme Studio edits it.
        const existingGlass = space.theme?.glassStyle
        const theme = existingGlass
          ? { ...plan.theme, glassStyle: normalizeGlassStyle(existingGlass) }
          : plan.theme
        this.updateSpace(space.id, { theme })
        themeApplied = true
      }
    }
    if (plan.spaceIsolation) {
      const store = storeManager.get()
      const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
      const currentIsolation: SpaceIsolation =
        space?.isolation === 'ephemeral' ? 'ephemeral' : 'persistent'
      if (space && currentIsolation !== plan.spaceIsolation) {
        void this.setSpaceIsolation(space.id, plan.spaceIsolation)
      }
    }
    // A fresh profile opens with the starter Welcome Easel active behind the
    // setup window. Finish/Skip should reveal the built-in homepage instead
    // of that Easel. Split view is left alone; only the single starter tab is
    // cleared so the shell's ready homepage renders.
    const store = storeManager.get()
    if (!store.splitTabs) {
      const active = store.tabs.find((t) => t.id === store.activeTabId)
      if (active?.easelId === 'easel-welcome') store.activeTabId = null
    }
    // Persist the completion flag last so the workspace appears with the
    // chosen theme and privacy defaults already applied.
    this.updateSettings(plan.settingsPatch)
    return { ok: true, skipped: plan.skipped, themeApplied }
  }

  // ---------------------------------------------------------------------------
  // Downloads
  // ---------------------------------------------------------------------------
  private getDownload(id: string): DownloadEntry | undefined {
    return storeManager.get().downloads.find((d) => d.id === id)
  }

  async openDownload(id: string): Promise<void> {
    const entry = this.getDownload(id)
    if (!entry) throw new Error('Download not found.')
    if (!existsSync(entry.path)) throw new Error(`File no longer exists at ${entry.path}`)
    const error = await shell.openPath(entry.path)
    if (error) throw new Error(error)
  }

  showDownloadInFolder(id: string): void {
    const entry = this.getDownload(id)
    if (entry && existsSync(entry.path)) shell.showItemInFolder(entry.path)
  }

  /** Stops everything a download entry may have running (task, item or tool). */
  private stopDownloadActivity(id: string): void {
    const task = this.downloadTasks.get(id)
    if (task) {
      this.downloadTasks.delete(id)
      try {
        task.cancel()
      } catch {
        // ignore
      }
    }
    const handle = this.activeExternalDownloads.get(id)
    if (handle) {
      this.activeExternalDownloads.delete(id)
      try {
        handle.cancel()
      } catch {
        // ignore
      }
    }
    const item = this.downloadItems.get(id)
    if (item) {
      this.downloadItems.delete(id)
      try {
        item.cancel()
      } catch {
        // ignore
      }
    }
    const staged = this.downloadStagingDirs.get(id)
    if (staged) {
      this.downloadStagingDirs.delete(id)
      this.scheduleStagingCleanup(staged.dir)
    }
  }

  removeDownload(id: string): void {
    const store = storeManager.get()
    if (!store.downloads.some((d) => d.id === id)) return
    this.stopDownloadActivity(id)
    this.removeEntryInternal(id)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  clearDownloads(): void {
    const store = storeManager.get()
    if (store.downloads.length === 0) return
    for (const entry of store.downloads) {
      this.stopDownloadActivity(entry.id)
      this.downloadRequestSnapshots.delete(entry.id)
      if (entry.engine === 'segmented') {
        removePartFolder(entry.path)
        if (entry.path) this.reservedDownloadPaths.delete(downloadPathKey(entry.path))
      }
    }
    store.downloads = []
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /**
   * Removes finished/cancelled entries from the list (part of the popover's
   * "Clear completed"). Active, paused and failed entries stay; files on disk
   * are never touched.
   */
  clearCompletedDownloads(): void {
    const store = storeManager.get()
    const done = store.downloads.filter((d) => d.state === 'completed' || d.state === 'cancelled')
    if (done.length === 0) return
    for (const entry of done) {
      this.stopDownloadActivity(entry.id)
      this.removeEntryInternal(entry.id)
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /** Closes the Downloads popover and asks the shell to open Settings > Downloads. */
  openDownloadsSettings(): void {
    this.closeDownloadsPopup(false)
    this.emitShellEvent('lenore:floating-action', { action: 'settings', tab: 'downloads' })
  }

  async openDownloadsFolder(): Promise<void> {
    const configured = storeManager.get().settings.downloadDirectory?.trim() || ''
    const systemDir = app.getPath('downloads')
    const candidates = [configured || systemDir]
    if (downloadPathKey(systemDir) !== downloadPathKey(candidates[0])) candidates.push(systemDir)
    let lastError = ''
    for (const dir of candidates) {
      try {
        // The configured folder may not exist yet (or be unavailable); create
        // it, and fall back to the system Downloads folder if that fails.
        mkdirSync(dir, { recursive: true })
        const error = await shell.openPath(dir)
        if (!error) return
        lastError = error
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
      }
    }
    throw new Error(lastError || 'Could not open the download folder.')
  }

  async chooseDownloadDirectory(): Promise<string | null> {
    if (!this.mainWin || this.mainWin.isDestroyed()) return null
    const settings = storeManager.get().settings
    const result = await dialog.showOpenDialog(this.mainWin, {
      title: 'Choose download folder',
      defaultPath: settings.downloadDirectory?.trim() || app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    this.updateSettings({ downloadDirectory: result.filePaths[0] })
    return result.filePaths[0]
  }

  // ---------------------------------------------------------------------------
  // Homepage wallpaper (the image + the theme derived from its colors)
  // ---------------------------------------------------------------------------
  async pickHomeWallpaper(): Promise<HomeWallpaper | null> {
    if (!this.mainWin || this.mainWin.isDestroyed()) return null
    const result = await dialog.showOpenDialog(this.mainWin, {
      title: 'Choose a homepage wallpaper',
      defaultPath: app.getPath('pictures'),
      properties: ['openFile'],
      // Offer every common image type, like an accept="image/*" picker; the
      // analyser still only decodes PNG/JPG and reports a clear error otherwise.
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }
      ]
    })
    if (result.canceled || !result.filePaths[0]) return null
    return this.setHomeWallpaper(result.filePaths[0])
  }

  /** Validates, copies and applies a wallpaper; throws a user-facing error. */
  setHomeWallpaper(sourcePath: string): HomeWallpaper {
    const store = storeManager.get()
    // buildHomeWallpaper replaces any previously stored image file.
    const wallpaper = buildHomeWallpaper(sourcePath)
    const palette = paletteFromTheme(wallpaper.theme, wallpaper.file)
    store.settings.homeWallpaper = wallpaper
    // Every Space carries the new wallpaper's palette so switching Spaces or
    // Dark/Light re-syncs instantly; a fresh image also lifts any previous
    // manual wallpaper override so the wallpaper color is what gets drawn.
    if (palette) {
      wallpaper.theme.wallpaperPalette = palette
      store.spaces = store.spaces.map((s) => {
        const theme = withWallpaperPalette(s.theme, palette)
        theme.wallpaperOverride = false
        delete theme.wallpaperTint
        return { ...s, theme }
      })
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return wallpaper
  }

  removeHomeWallpaper(): void {
    const store = storeManager.get()
    const previous = store.settings.homeWallpaper
    if (previous?.file) deleteWallpaperFile(previous.file)
    store.settings.homeWallpaper = null
    // Drop the attached palette + override from every Space: chrome falls back
    // cleanly to each Space's own manual preset.
    store.spaces = store.spaces.map((s) => ({
      ...s,
      theme: withWallpaperPalette(s.theme, null)
    }))
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /** Saves the active wallpaper into the persistent Saved Wallpapers library. */
  saveHomeWallpaper(): HomeWallpaper | null {
    const store = storeManager.get()
    const active = store.settings.homeWallpaper
    if (!active) return null
    const activePath = resolveWallpaperPath(active.file)
    if (!activePath) return null
    if (!active.hash) {
      const hash = wallpaperFileHash(activePath)
      if (hash) active.hash = hash
    }
    const saved = Array.isArray(store.settings.savedWallpapers)
      ? store.settings.savedWallpapers
      : []
    const existing = active.hash ? saved.find((s) => s.hash === active.hash) : undefined
    if (existing) return existing
    const entry = buildSavedWallpaper(activePath)
    store.settings.savedWallpapers = [entry, ...saved]
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return entry
  }

  /** Applies a saved wallpaper (by its file name) as the active wallpaper. */
  applySavedWallpaper(file: string): HomeWallpaper | null {
    const store = storeManager.get()
    const saved = Array.isArray(store.settings.savedWallpapers)
      ? store.settings.savedWallpapers
      : []
    const entry = saved.find((s) => s.file === file)
    if (!entry) return null
    const sourcePath = resolveWallpaperPath(entry.file)
    if (!sourcePath) return null
    // setHomeWallpaper copies it into a fresh `home-*` file, re-extracts the
    // palette and lifts manual overrides so the wallpaper color is drawn. The
    // `saved-*` file stays in the library.
    return this.setHomeWallpaper(sourcePath)
  }

  /** Removes one entry (and its image file) from the Saved Wallpapers library. */
  deleteSavedWallpaper(file: string): boolean {
    const store = storeManager.get()
    const saved = Array.isArray(store.settings.savedWallpapers)
      ? store.settings.savedWallpapers
      : []
    const idx = saved.findIndex((s) => s.file === file)
    if (idx < 0) return false
    store.settings.savedWallpapers = saved.filter((_, i) => i !== idx)
    deleteSavedWallpaperFile(file)
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return true
  }

  /** Re-runs palette extraction on the active wallpaper and refreshes every Space. */
  reextractHomeWallpaper(): HomeWallpaper | null {
    const store = storeManager.get()
    const active = store.settings.homeWallpaper
    if (!active) return null
    const activePath = resolveWallpaperPath(active.file)
    if (!activePath) return null
    const theme = deriveWallpaperTheme(activePath)
    if (!theme) return null
    const palette = paletteFromTheme(theme, active.file)
    if (palette) theme.wallpaperPalette = palette
    active.theme = theme
    const hash = wallpaperFileHash(activePath)
    if (hash) active.hash = hash
    if (palette) {
      // Keep any manual override / picked tint; only the extracted colors change.
      store.spaces = store.spaces.map((s) => ({
        ...s,
        theme: withWallpaperPalette(s.theme, palette)
      }))
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
    return active
  }

  // ---------------------------------------------------------------------------
  // Clear browsing data (Chrome-style dialog options)
  // ---------------------------------------------------------------------------
  async clearBrowsingData(options: {
    history?: boolean
    cookies?: boolean
    cache?: boolean
    downloads?: boolean
    since?: number
  }): Promise<void> {
    const store = storeManager.get()
    if (options.history) {
      const cutoff = typeof options.since === 'number' && options.since > 0 ? options.since : 0
      store.history = cutoff ? store.history.filter((h) => h.visitedAt < cutoff) : []
    }
    if (options.downloads) {
      for (const entry of store.downloads) {
        this.stopDownloadActivity(entry.id)
        this.downloadRequestSnapshots.delete(entry.id)
        if (entry.engine === 'segmented' && entry.path) {
          removePartFolder(entry.path)
          this.reservedDownloadPaths.delete(downloadPathKey(entry.path))
        }
      }
      store.downloads = []
    }
    if (options.cookies || options.cache) {
      // Every Space partition that can hold data: the persisted partition of
      // each Space plus the live in-memory partition of any ephemeral Space.
      const partitions = new Set<string>()
      for (const space of store.spaces) {
        partitions.add(this.persistedPartitionFor(space))
        const live = this.ephemeralLive.get(space.id)
        if (live) partitions.add(live)
      }
      for (const partition of partitions) {
        const ses = session.fromPartition(partition)
        try {
          if (options.cookies) {
            // Cookie/storage clearing is always all-time (Chromium's storage
            // API has no time range); code + HTTP auth caches are wiped too.
            await ses.clearStorageData({ storages: [...CLEAR_STORAGE_TYPES] })
            await ses.clearAuthCache()
          }
          if (options.cache) {
            await ses.clearCache()
            await ses.clearCodeCaches({ urls: ['*'] })
          }
        } catch (err) {
          console.warn(`[Privacy] Failed to clear data for ${partition}:`, err)
        }
      }
      if (options.cache) {
        // The shell's default session and the Shields popup partition hold no
        // site data, but their caches are still cleared so nothing lingers.
        for (const ses of [session.defaultSession, session.fromPartition('lenore-shields-popup')]) {
          try {
            await ses.clearCache()
            await ses.clearCodeCaches({ urls: ['*'] })
          } catch {
            // best effort
          }
        }
      }
    }
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  // ---------------------------------------------------------------------------
  // Extensions (Chrome-style page)
  // ---------------------------------------------------------------------------
  /** Installed extensions decorated with the active Space's action state. */
  private extensionsForActiveSpace(): InstalledExtension[] {
    const store = storeManager.get()
    const space = store.spaces.find((s) => s.id === store.activeSpaceId) || store.spaces[0]
    return extensionManager.listForPartition(space ? this.partitionForSpace(space) : null)
  }

  async getExtensions(): Promise<InstalledExtension[]> {
    await extensionManager.syncAcrossSessions()
    return this.extensionsForActiveSpace()
  }

  async installStoreExtension(input: string): Promise<{
    extension: InstalledExtension
    extensions: InstalledExtension[]
  }> {
    const result = await extensionManager.installFromStore(input)
    this.broadcastSnapshot()
    return result
  }

  async uninstallExtension(id: string): Promise<InstalledExtension[]> {
    const list = await extensionManager.uninstall(id)
    if (this.extensionPopupOwnerId === id) this.closeExtensionPopup(false)
    this.broadcastSnapshot()
    return list
  }

  async setExtensionEnabled(id: string, enabled: boolean): Promise<InstalledExtension[]> {
    const list = await extensionManager.setEnabled(id, enabled)
    if (!enabled && this.extensionPopupOwnerId === id) this.closeExtensionPopup(false)
    this.broadcastSnapshot()
    return list
  }

  async loadUnpackedExtension(dir?: string): Promise<InstalledExtension | null> {
    if (!storeManager.get().settings.developerMode) {
      throw new Error('Turn on Developer mode to load unpacked extensions.')
    }
    let target = dir?.trim()
    if (!target) {
      if (!this.mainWin || this.mainWin.isDestroyed()) return null
      const result = await dialog.showOpenDialog(this.mainWin, {
        title: 'Load unpacked extension',
        properties: ['openDirectory']
      })
      if (result.canceled || !result.filePaths[0]) return null
      target = result.filePaths[0]
    }
    const extension = await extensionManager.loadUnpacked(target)
    this.broadcastSnapshot()
    return extension
  }

  async openChromeWebStore(query?: string): Promise<void> {
    const q = query?.trim()
    const url = q
      ? `https://chromewebstore.google.com/search/${encodeURIComponent(q)}`
      : 'https://chromewebstore.google.com/'
    await this.createTab({
      url,
      title: 'Chrome Web Store',
      tier: 'today',
      activate: true
    })
  }

  getAppInfo(): AppInfo {
    return {
      version: app.getVersion(),
      electron: process.versions.electron || '',
      chrome: process.versions.chrome || '',
      node: process.versions.node || '',
      isPackaged: app.isPackaged,
      isDefaultBrowser: app.isDefaultProtocolClient('http') && app.isDefaultProtocolClient('https'),
      platform: process.platform
    }
  }

  /**
   * Forces Light / Dark for websites. `nativeTheme.themeSource` switches the
   * `prefers-color-scheme` Chromium reports to every site (auto → system), and
   * each awake page view gets a tiny `color-scheme` stylesheet so a forced
   * tone also applies to UA controls, scrollbars and the default canvas —
   * without inverting images or overriding the page's own colours.
   */
  setWebsiteTheme(mode: WebsiteTheme): void {
    const next = normalizeWebsiteTheme(mode)
    nativeTheme.themeSource = websiteThemeToSource(next)
    const store = storeManager.get()
    if (store.settings.websiteTheme !== next) {
      store.settings.websiteTheme = next
      storeManager.scheduleSave()
    }
    // Keep each page view's compositor base in step with the forced mode:
    // Light/Auto stay on Chromium's white base, only Dark goes dark.
    const baseBackground = websiteViewBackground(next)
    for (const entry of this.views.values()) {
      const viewWc = entry.view.webContents
      if (!viewWc.isDestroyed() && !this.pendingViewBackgrounds.has(viewWc.id)) {
        entry.view.setBackgroundColor(baseBackground)
      }
      this.applyWebsiteThemeToWebContents(viewWc)
    }
    if (this.peekView && !this.peekView.webContents.isDestroyed()) {
      this.applyWebsiteThemeToWebContents(this.peekView.webContents)
    }
    this.broadcastSnapshot()
  }

  /** Replaces the injected forced color-scheme CSS on one page view. */
  private applyWebsiteThemeToWebContents(wc: WebContents): void {
    if (wc.isDestroyed()) return
    const id = wc.id
    const existing = this.websiteThemeCssKeys.get(id)
    if (existing !== undefined) {
      this.websiteThemeCssKeys.delete(id)
      void wc.removeInsertedCSS(existing).catch(() => undefined)
    }
    const gen = (this.websiteThemeCssGen.get(id) ?? 0) + 1
    this.websiteThemeCssGen.set(id, gen)
    const css = websiteThemeCss(normalizeWebsiteTheme(storeManager.get().settings.websiteTheme))
    if (!css) return
    void wc
      .insertCSS(css, { cssOrigin: 'user' })
      .then((key) => {
        if (wc.isDestroyed() || this.websiteThemeCssGen.get(id) !== gen) {
          // A newer apply (or navigation teardown) superseded this insert.
          if (!wc.isDestroyed()) void wc.removeInsertedCSS(key).catch(() => undefined)
          return
        }
        this.websiteThemeCssKeys.set(id, key)
      })
      .catch(() => undefined)
  }

  updateSettings(patch: Partial<BrowserSettings>): void {
    const store = storeManager.get()
    // Transient shortcut-recorder flag: honored in memory, never persisted or
    // broadcast with the settings snapshot.
    const rawPatch = patch as Partial<BrowserSettings> & { shortcutRecording?: unknown }
    if (rawPatch.shortcutRecording !== undefined) {
      this.shortcutRecording = rawPatch.shortcutRecording === true
    }
    patch = { ...rawPatch }
    delete (patch as Record<string, unknown>).shortcutRecording
    if (Object.keys(patch).length === 0) return
    Object.assign(store.settings, patch)
    if (patch.shieldsFingerprintMode !== undefined) {
      // Fingerprinting tier: only the exact string 'extreme' opts in; missing
      // or malformed values fall back to Standard.
      store.settings.shieldsFingerprintMode = normalizeFingerprintMode(patch.shieldsFingerprintMode)
    }
    if (patch.firstRunCompleted !== undefined) {
      // First-run onboarding flag: strict boolean, only explicit true completes.
      store.settings.firstRunCompleted = patch.firstRunCompleted === true
    }
    if (patch.onboardingCompleted !== undefined) {
      // Welcome tour flag: strict boolean; skip/finish persists true.
      store.settings.onboardingCompleted = patch.onboardingCompleted === true
    }
    if (patch.reducedTransparency !== undefined) {
      // Manual Reduced Transparency mode: strict boolean.
      store.settings.reducedTransparency = patch.reducedTransparency === true
    }
    if (patch.sleepAfterSeconds !== undefined) {
      // Idle tab sleep timeout: only Off / 15m / 30m / 1h are accepted.
      store.settings.sleepAfterSeconds = normalizeTabSleepSeconds(patch.sleepAfterSeconds)
    }
    if (patch.maxAwakeTabs !== undefined) {
      // Live-view cap: clamp to the supported 1-10 range.
      store.settings.maxAwakeTabs = normalizeMaxAwakeTabs(patch.maxAwakeTabs)
    }
    if (patch.updateChecksEnabled !== undefined) {
      // Automatic update checks: strict boolean, enabled only on explicit true.
      // Download and install remain explicit user actions in Settings > About.
      store.settings.updateChecksEnabled = patch.updateChecksEnabled === true
    }
    if (patch.shortcutPreset !== undefined) {
      store.settings.shortcutPreset = normalizeShortcutPreset(patch.shortcutPreset)
    }
    if (patch.shortcutOverrides !== undefined) {
      store.settings.shortcutOverrides = normalizeShortcutOverrides(patch.shortcutOverrides)
    }
    if (patch.linkPeekModifier !== undefined) {
      const peek = normalizeLinkModifier(
        patch.linkPeekModifier,
        store.settings.linkPeekEnabled === false ? 'Disabled' : DEFAULT_LINK_MODIFIERS.peek
      )
      store.settings.linkPeekModifier = peek
      store.settings.linkPeekEnabled = peek !== 'Disabled'
    } else if (patch.linkPeekEnabled !== undefined) {
      const enabled = patch.linkPeekEnabled !== false
      store.settings.linkPeekEnabled = enabled
      store.settings.linkPeekModifier = enabled
        ? normalizeLinkModifier(store.settings.linkPeekModifier, DEFAULT_LINK_MODIFIERS.peek)
        : 'Disabled'
      if (enabled && store.settings.linkPeekModifier === 'Disabled') {
        store.settings.linkPeekModifier = DEFAULT_LINK_MODIFIERS.peek
      }
    }
    if (patch.linkSplitModifier !== undefined) {
      store.settings.linkSplitModifier = normalizeLinkModifier(
        patch.linkSplitModifier,
        DEFAULT_LINK_MODIFIERS.split
      )
    }
    if (patch.sidebarStyle !== undefined) {
      store.settings.sidebarStyle = normalizeSidebarStyle(patch.sidebarStyle)
      // Switching styles swaps the sidebar component; any rail flyout from the
      // previous style must not keep extra overlay slack alive.
      this.sidebarOverlayFlyoutOpen = false
    }
    if (patch.edgeToEdge !== undefined) {
      // Edge-to-Edge / Compact Mode: unknown or malformed values fall back to
      // 'off' so the shell chrome is never left in an undefined layout.
      store.settings.edgeToEdge = normalizeEdgeToEdge(patch.edgeToEdge)
    }
    if (patch.liquidGlass !== undefined) {
      // Liquid Glass tuning: merge partial patches and clamp every field so a
      // bad value can never produce an invalid SVG filter or radius.
      store.settings.liquidGlass = normalizeLiquidGlassTuning({
        ...store.settings.liquidGlass,
        ...(patch.liquidGlass as Partial<BrowserSettings['liquidGlass']>)
      })
    }
    if (patch.memoryBadgeThresholdMb !== undefined) {
      // Keep the heavy-tab badge threshold inside a usable range.
      store.settings.memoryBadgeThresholdMb = normalizeMemoryBadgeThreshold(
        patch.memoryBadgeThresholdMb
      )
    }
    if (patch.ytDlpPath !== undefined || patch.ffmpegPath !== undefined) {
      // Custom tool overrides changed: resolve again and refresh the status UI.
      invalidateExternalToolsCache()
      void refreshMediaToolsVersions(false).then(() => this.broadcastSnapshot())
    }
    if (patch.websiteTheme !== undefined) {
      this.setWebsiteTheme(patch.websiteTheme)
    }
    if (patch.drmOptInDismissedHosts !== undefined) {
      store.settings.drmOptInDismissedHosts = normalizeDismissedHosts(
        patch.drmOptInDismissedHosts
      )
      this.broadcastSnapshot()
    }
    if (patch.drmPlayback !== undefined) {
      // Widevine / component updater gate: turning it off stops the component
      // updater immediately; turning it on either works now (registered at
      // launch with CDM installed) or persists the choice and asks for a
      // restart, because Electron 45 only starts the updater at launch.
      configureDrm(patch.drmPlayback === true)
      this.broadcastSnapshot()
    }
    const adblockChanged =
      patch.enableNativeBlocker !== undefined || patch.enableUblockOrigin !== undefined
    if (adblockChanged) {
      const settings = store.settings
      const jobs = store.spaces.map((space) => {
        // Ephemeral Spaces that are not being visited right now have no live
        // session to reconfigure; they pick up the new settings on next visit.
        if (space.isolation === 'ephemeral' && !this.ephemeralLive.has(space.id)) {
          return Promise.resolve()
        }
        const partition = this.partitionForSpace(space)
        const ses = session.fromPartition(partition)
        this.cancelUblockReadyHook(partition)
        // Let go of session.webRequest before (re)loading uBlock Origin.
        if (settings.enableUblockOrigin) this.unhookMediaDetection(ses)
        return adblockManager
          .configureSession(ses, partition, {
            enableUblockOrigin: settings.enableUblockOrigin,
            enableNativeBlocker: settings.enableNativeBlocker
          })
          .then(async () => {
            // uBlock was reloaded/unloaded: drop the stale bridge page, then
            // re-sync every awake tab once all sessions finished reconfiguring.
            shieldManager.dropUblockBridge(partition)
            // Reconfiguration starts uBO without awaiting it; wait on the shared
            // gate before deciding whether uBO can own the network hooks.
            const ready = settings.enableUblockOrigin
              ? await adblockManager.whenUblockReady(partition)
              : false
            if (ready && adblockManager.getUblockInfo(partition).loaded) {
              // uBO needs session.webRequest to itself: the passive media
              // sniffer must stay detached while the extension is active.
              this.unhookMediaDetection(ses)
              await this.enableLocalOnlyUblock(partition)
            } else {
              this.ublockStatsCache.delete(partition)
              this.hookMediaDetection(ses)
            }
          })
          .catch((err) => console.warn('[Adblock] Failed to reconfigure session:', err))
      })
      void Promise.all(jobs).then(() => this.resyncShieldTabs())
    }
    if (patch.lenorePrivacyHardening !== undefined && !adblockChanged) {
      // PRIV-02: uBlock Origin stays loaded, so its background header-hygiene
      // rule must be flipped to match. The host hook (uBO off) already reads
      // the setting live. Each push republishes Privacy state when it settles.
      for (const space of store.spaces) {
        if (space.isolation === 'ephemeral' && !this.ephemeralLive.has(space.id)) continue
        const partition = this.partitionForSpace(space)
        if (!adblockManager.getUblockInfo(partition).loaded) continue
        void shieldManager
          .pushHeaderHygieneToUbo(partition)
          .then(() => this.scheduleStatsBroadcast())
          .catch(() => undefined)
      }
    }
    if (
      patch.dnsMode !== undefined ||
      patch.dnsProvider !== undefined ||
      patch.dnsCustomServer !== undefined
    ) {
      // Applied to Chromium's host resolver right away and flushed from caches.
      try {
        this.applyDnsNow()
      } catch (err) {
        console.warn('[DNS] Could not apply DNS settings:', err)
      }
    }
    if (patch.webrtcLeakProtection !== undefined) {
      // App-wide WebRTC policy: apply to every live page-like webContents now.
      const on = store.settings.webrtcLeakProtection !== false
      for (const entry of this.views.values()) {
        if (!entry.view.webContents.isDestroyed()) applyWebRtcPolicy(entry.view.webContents, on)
      }
      if (this.peekView && !this.peekView.webContents.isDestroyed()) {
        applyWebRtcPolicy(this.peekView.webContents, on)
      }
      for (const mini of this.lenoreMiniWindows.values()) {
        if (!mini.win.isDestroyed()) applyWebRtcPolicy(mini.win.webContents, on)
        if (!mini.view.webContents.isDestroyed()) applyWebRtcPolicy(mini.view.webContents, on)
      }
    }
    const shieldGlobalChanged =
      patch.shieldsEnabled !== undefined ||
      patch.shieldsBlockScripts !== undefined ||
      patch.shieldsHttpsUpgrade !== undefined ||
      patch.shieldsBlockFingerprinting !== undefined ||
      patch.shieldsFingerprintMode !== undefined ||
      patch.shieldsBlockThirdPartyCookies !== undefined ||
      patch.shieldsForgetOnClose !== undefined ||
      patch.shieldsStripTrackingParams !== undefined ||
      patch.shieldSiteRules !== undefined
    if (shieldGlobalChanged && !adblockChanged) {
      // Apply changed global defaults to awake tabs (effective state merges
      // global defaults with per-site overrides).
      this.resyncShieldTabs()
    }
    if (
      patch.sidebarAutoHide !== undefined ||
      patch.tabLayout !== undefined ||
      patch.edgeToEdge !== undefined ||
      patch.sidebarMode !== undefined
    ) {
      // Left-edge (sidebar) and top-edge (toolbar) reveals are driven by these.
      this.syncEdgeWatcher()
      if (patch.tabLayout !== undefined) {
        // Entering or leaving Sidebar changes whether the shell's RAM sampler
        // should run; apply that immediately instead of waiting for the renderer.
        this.syncMemorySampler()
        // The notch lives in the shell strip; a layout switch must drop any
        // open hover state (the strip also unmounts, this closes it at once).
        this.dismissNotchShelf()
      }
    }
    if (patch.splitRatio !== undefined) {
      // Clamp so a dragged divider can never collapse a pane, then re-lay out
      // the two page views.
      const ratio = Number(patch.splitRatio)
      store.settings.splitRatio = Number.isFinite(ratio)
        ? Math.max(0.2, Math.min(0.8, ratio))
        : 0.5
      this.syncVisibleViews()
    }
    if (patch.cornerRadius !== undefined) {
      // Global corner radius: clamp, retune the native popup views and push
      // the new value to every renderer view (CSS --lenore-radius + Liquid
      // Glass refraction map) right away so the slider previews live.
      store.settings.cornerRadius = normalizeCornerRadius(patch.cornerRadius)
      this.syncPopupRadii()
      this.broadcastThemeTokens()
    }
    if (patch.grainIntensity !== undefined || patch.transparency !== undefined) {
      // Global Appearance (Grain intensity / Transparency): clamp to 0-100%.
      // These only style the main shell (homepage, frame/borders, docked
      // sidebar); the shell receives them through the snapshot broadcast below
      // and exposes them as --lenore-grain-opacity / --lenore-transparency.
      if (patch.grainIntensity !== undefined) {
        store.settings.grainIntensity = normalizeGrainIntensity(patch.grainIntensity)
      }
      if (patch.transparency !== undefined) {
        store.settings.transparency = normalizeTransparency(patch.transparency)
      }
      // Colored Picker Opacity/Grain are views of these canonical settings.
      // Mirror the 0..1 tuning fields on every stored picker state so
      // store.json never carries conflicting legacy values; the renderer
      // derives its sliders directly from the snapshot settings.
      const mirror = pickerAppearanceFromSettings(
        store.settings.grainIntensity,
        store.settings.transparency
      )
      for (const space of store.spaces) {
        const picker = space.theme?.colorPicker
        if (!picker) continue
        if (picker.opacity === mirror.opacity && picker.grain === mirror.grain) continue
        space.theme = {
          ...space.theme,
          colorPicker: { ...picker, opacity: mirror.opacity, grain: mirror.grain }
        }
      }
    }
    this.syncFloatingSidebar()
    // Style / mode / collapse changed: a docked rail flyout only belongs on the
    // collapsed Futuristic rail, so release its popup view otherwise.
    this.syncDockedSidebarFlyout()
    // Sidebar collapsed/mode/layout may have changed: start or stop the sampler.
    this.syncMemorySampler()
    this.syncSidebarBgSampler()
    storeManager.scheduleSave()
    this.broadcastSnapshot()
  }

  /**
   * Retunes the native corner radius of every open popup view (extension
   * popup, Shields, Extensions menu, Downloads, Find bar) after the global
   * Corner radius setting changed. Their DOM roots have no own radius, so the
   * view's native clip is the outer shape.
   */
  private syncPopupRadii(): void {
    const radius = normalizeCornerRadius(storeManager.get().settings.cornerRadius)
    const views = [
      this.extensionPopupView,
      this.shieldsPopupView,
      this.extensionsMenuView,
      this.downloadsPopupView,
      this.findBarView
    ]
    for (const view of views) {
      if (!view || view.webContents.isDestroyed()) continue
      try {
        view.setBorderRadius(radius)
      } catch {
        // The view may be tearing down; its next creation reads the setting.
      }
    }
  }

  /** Re-applies effective Shields settings to every awake tab. */
  private resyncShieldTabs(): void {
    for (const entry of this.views.values()) {
      const wc = entry.view.webContents
      if (wc.isDestroyed()) continue
      const url = wc.getURL()
      if (url && shieldManager.getMeta(wc.id)) shieldManager.setTopUrl(wc.id, url)
      const wcId = wc.id
      const tabId = entry.tabId
      void shieldManager
        .syncTab(wcId)
        .then(() => shieldManager.refreshTabStats(tabId, wcId, true))
        .catch(() => undefined)
    }
    this.scheduleStatsBroadcast()
  }

  openExternal(url: string): void {
    void shell.openExternal(url)
  }
}

/** Sanitises an untrusted tab / tab-group menu target coming over IPC. */
function normalizeTabGroupMenuTarget(raw: unknown): TabGroupMenuTarget | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const x = Number(r.x)
  const y = Number(r.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  // Anchor coordinates are window-content CSS pixels; clamp to a sane range.
  const ax = Math.max(0, Math.min(20000, x))
  const ay = Math.max(0, Math.min(20000, y))
  if (r.kind === 'group' && typeof r.folderId === 'string' && r.folderId) {
    return { kind: 'group', folderId: r.folderId.slice(0, 120), x: ax, y: ay }
  }
  if (r.kind === 'tab' && typeof r.tabId === 'string' && r.tabId) {
    const nextTabId = typeof r.nextTabId === 'string' && r.nextTabId ? r.nextTabId.slice(0, 120) : null
    return { kind: 'tab', tabId: r.tabId.slice(0, 120), nextTabId, x: ax, y: ay }
  }
  return null
}
