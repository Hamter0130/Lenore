import type {
  LinkClickModifier,
  ShortcutOverrides,
  ShortcutPresetId
} from './shortcutRegistry'

/**
 * Tab lifetime inside the Space model (Arc parity):
 * - `favorite`: app-wide Favorites, visible in every Space.
 * - `pinned`: **Persistent** tabs (Arc "Pinned" / Essentials). Owned by one
 *   Space (`BrowserTab.spaceId`), survive restarts, can be nested in folders
 *   (`TabFolder`) of that same Space, and are never auto-archived or cleared
 *   by "Clear Today". Pin/unpin with Ctrl+D or the tab's Pin action.
 * - `today`: **Temporary** tabs (Arc "Today" / unpinned). Owned by one Space,
 *   auto-archived after `BrowserTab.autoArchiveHours` (Settings > General) and
 *   removed by "Clear Today". Pinning promotes a Today tab to Persistent;
 *   unpinning moves a Persistent tab back to Today (and out of any folder).
 * Every Space keeps its own pinned and today tabs and folders; only
 * `favorite` tabs are shared across Spaces.
 */
export type TabTier = 'favorite' | 'pinned' | 'today'

/** Categories of the full-window Settings page (left-hand nav). */
export type SettingsTab =
  | 'appearance'
  | 'general'
  | 'privacy'
  | 'passwords'
  | 'processes'
  | 'downloads'
  | 'extensions'
  | 'history'
  | 'bookmarks'
  | 'archive'
  | 'shortcuts'
  | 'about'

export type ThemeMode = 'dark' | 'light' | 'auto'

export type ThemeHarmony = 'analogous' | 'complementary' | 'triadic' | 'monochrome'

/** Forced appearance for websites: auto follows the system, light/dark set prefers-color-scheme. */
export type WebsiteTheme = 'auto' | 'light' | 'dark'

/**
 * Glass surface mode (per-Space theme.glassStyle), used by the floating
 * sidebar:
 * - solid: opaque theme-matched fill, no blur
 * - acrylic: translucent accent-tinted glass over a live backdrop blur
 * - frosted: heavy soft-focus "fog card" with a crisp rim and drop shadow
 * - liquid-glass: real SVG displacement refraction (lens rim + chromatic fringe)
 */
export type GlassStyle = 'solid' | 'acrylic' | 'frosted' | 'liquid-glass'

/**
 * Sidebar layout style (global setting, all keep the same Spaces/tabs):
 * - classic: the original three-tier sidebar (default)
 * - futuristic: floating icon rail that expands into a ~260px HUD panel
 */
export type SidebarStyle = 'classic' | 'futuristic'

/**
 * Seasonal sticker pack for the experimental Notebook / Field Journal UI:
 * 'auto' follows the current month (Mar-May spring, Jun-Aug summer, Sep-Nov
 * autumn, Dec-Feb winter). Purely decorative; ignored by every other skin.
 */
export type JournalStickers = 'auto' | 'spring' | 'summer' | 'autumn' | 'winter'

/**
 * Edge-to-Edge / Compact Mode (Zen-style): whether the browser chrome is
 * allowed to hide behind hover-reveal edges so the page fills the window.
 * - off (default): current chrome — sidebar/toolbar as configured
 * - hide-sidebar: page reaches the window edges; sidebar floats in on left-edge hover
 * - hide-toolbar: page reaches the window edges; top chrome drops in on top-edge hover
 * - hide-both: full edge-to-edge canvas with both edge reveals
 */
export type EdgeToEdgeMode = 'off' | 'hide-sidebar' | 'hide-toolbar' | 'hide-both'

/** Tuning for the Liquid Glass glass mode (floating sidebar only). */
export interface LiquidGlassTuning {
  /** Refraction depth in px (0-40, default 10). */
  depth: number
  /** Displacement strength (0-200, default 100). */
  strength: number
  /** Chromatic aberration spread (0-40, default 12). */
  chromaticAberration: number
  /** Blur in px (0-20, default 2). */
  blur: number
  /**
   * Bipolar surface tint -100..100 (default 0): negative lightens/whitens the
   * refracted glass, 0 leaves it transparent, positive darkens/blackens it.
   */
  tint: number
}

/**
 * Docked Futuristic rail flyout (hover tooltip or footer popover). In docked
 * mode the native page view sits above the shell DOM, so the shell reports the
 * flyout to main, which paints it in a small transparent WebContentsView above
 * the page. Coordinates are CSS pixels relative to the window's content area.
 */
export type DockedSidebarFlyoutState =
  | {
      kind: 'tooltip'
      label: string
      badge?: string
      shortcut?: string
      /** Left edge of the pill (just right of the rail). */
      x: number
      /** Vertical centre of the hovered icon. */
      y: number
    }
  | {
      kind: 'popover'
      left: number
      /** Distance from the bottom edge of the window. */
      bottom: number
      width: number
      /** Ink appearance of the panel surface (light glass → dark ink). */
      light: boolean
    }

/**
 * Right-click menu for tabs and tab groups (Classic top bar, Compact notch
 * strip and both sidebars). The shell DOM always paints below the native page
 * view, so the menu is painted by its own transparent full-window
 * WebContentsView above the page views: opening it never hides, detaches or
 * re-creates the active tab's surface. `x`/`y` are the anchor in window
 * content CSS pixels (for a group: the trigger pill's left edge and bottom
 * edge plus a small gap); the overlay clamps the menu inside the window.
 */
export type TabGroupMenuTarget =
  | { kind: 'tab'; tabId: string; nextTabId?: string | null; x: number; y: number }
  | { kind: 'group'; folderId: string; x: number; y: number }

/** Menu state pushed by main to the overlay view (`null` = closed). */
export interface TabGroupMenuState {
  /** Monotonic open id; close requests carrying an older id are ignored. */
  seq: number
  target: TabGroupMenuTarget
}

/**
 * Live glass tokens for the sidebar panels. Pushed over IPC on every Blur & tint
 * slider input event so both the docked sidebar (shell renderer) and the floating
 * sidebar (own overlay renderer) update their blur and tint without waiting for
 * the debounced theme save / snapshot broadcast.
 */
export interface GlassPreviewVars {
  '--glass-blur': string
  '--glass-alpha': string
  '--glass-saturate': string
  /** Chromatic tint source from the Colored Picker (gated by the mode's own tint slider). */
  '--glass-tint-source'?: string
  /** Frostpane theme-color tint strength (Frosted only): 0%..100% from the Tint slider. */
  '--fp-glass-tint'?: string
  /** Frostpane backdrop blur radius (Frosted only): 0px..24px from the Blur slider. */
  '--fp-glass-blur'?: string
  /** Frostpane darkening layer opacity (Frosted only): 0%..100% from the Darken slider. */
  '--fp-glass-darken'?: string
}

/**
 * Mean colour (0..255 sRGB channels) of the page area behind the floating
 * sidebar, sampled by main while a page-sampling glass material (Frosted or
 * Liquid Glass) is active. The overlay uses it to pick readable ink
 * automatically: a bright page yields a light pane with dark text, a dark page
 * yields a dark pane with light text. `null` means no sample is available
 * right now (home tab, loading error, overlay closed).
 */
export interface SidebarBgSample {
  r: number
  g: number
  b: number
}

/**
 * Palette extracted from the homepage wallpaper. Both accents are pre-clamped
 * for legibility so the Theme Engine can switch between Dark and Light chrome
 * without re-reading the image: `accentOnDark` reads on dark chrome (light
 * text), `accentOnLight` reads on light chrome (dark text).
 */
export interface WallpaperPalette {
  /** Gradient stops derived from the image's dominant colors (2 or 3 hex colors) */
  colors: [string, string] | [string, string, string]
  /** Accent clamped for dark chrome */
  accentOnDark: string
  /** Accent clamped for light chrome */
  accentOnLight: string
  /** Natural chrome contrast of the wallpaper ('light' = dark UI, 'dark' = light UI) */
  contrast: 'light' | 'dark'
  /** Stored wallpaper file the palette was extracted from */
  sourceFile?: string
  /**
   * Dominant colors extracted from the wallpaper (dark → light, hex). These
   * drive both the "From wallpaper" swatches and the Advanced Dial stops.
   */
  swatches?: string[]
}

/**
 * Resolved theme tokens pushed to the shell and every overlay/popover renderer
 * so menus, flyouts, popovers and the toolbar follow the active Space (and its
 * wallpaper) in real time.
 */
export interface ThemeTokenPayload {
  /** Root-level CSS custom properties (accent, surfaces, emerald scale). */
  vars: Record<string, string>
  /** Resolved chrome appearance: 'light' = light UI, 'dark' = dark UI. */
  appearance: 'light' | 'dark'
  /** Active Space the tokens were resolved for. */
  spaceId?: string
  /** Palette source: 'wallpaper' or the theme id that is being drawn. */
  source?: string
  /** Global corner radius in px (settings.cornerRadius), applied as --lenore-radius. */
  radius?: number
}

export interface SpaceTheme {
  id: string
  name: string
  /** Primary gradient stops (2 or 3 hex colors) */
  colors: [string, string] | [string, string, string]
  /** Gradient angle in degrees (gradient dial) */
  angle: number
  /** Grain / film noise opacity 0..0.35 (pure silk at 0) */
  grain: number
  /** Glass slider 0..1: scales the sidebar blur radius (0–32px) and tint density. */
  glassOpacity: number
  /** Sidebar surface style, used by the floating sidebar (default 'acrylic'). */
  glassStyle?: GlassStyle
  /**
   * Frosted Blur slider 0..1: maps to a 0px..24px backdrop blur on the floating
   * Frosted sidebar. Optional: profiles saved before the Blur/Tint split fall
   * back to glassOpacity.
   */
  glassBlur?: number
  /**
   * Frosted Tint slider 0..1: opacity of the active theme color layered onto the
   * floating Frosted sidebar (0 = clear glass, 1 = full theme color). Optional:
   * older profiles fall back to glassOpacity.
   */
  glassTint?: number
  /**
   * Frosted Darken slider 0..1: opacity of a black layer over the floating
   * Frosted sidebar (0 = no darkening, 1 = fully black glass). Independent of
   * Blur and Tint; default 0.
   */
  glassDarken?: number
  /** Accent highlight color */
  accent: string
  /** Dark or light foreground contrast */
  contrast: 'light' | 'dark'
  /** How the Space's own light/dark tone was chosen ('auto' derives it from colors). */
  toneMode?: 'auto' | 'light' | 'dark'
  /** Preferred appearance for websites: auto follows the system, light/dark forces sites. */
  websiteAppearance?: WebsiteTheme
  /** Color vibrancy/saturation multiplier (0.2..1.4) */
  vibrancy?: number
  /** Harmony mode used by the 2D color canvas */
  harmony?: ThemeHarmony
  /** Preset family tag (used by the theme picker filters) */
  presetSource?: 'vivid' | 'calm' | 'custom'
  /**
   * Homepage wallpaper palette attached to every Space while a wallpaper is set.
   * The Theme Engine draws it as the active accent/colors unless the user has
   * manually overridden the theme while the wallpaper is active.
   */
  wallpaperPalette?: WallpaperPalette
  /**
   * True when the user manually picked/edited the palette while a wallpaper is
   * set: the manual theme is drawn instead of the wallpaper palette until the
   * user switches back to the Wallpaper palette.
   */
  wallpaperOverride?: boolean
  /**
   * Raw color picked from the wallpaper's "From wallpaper" options while the
   * Space is locked to a manual theme. Resolved (clamped for contrast) as the
   * drawn accent on top of the wallpaper's dominant colors without touching
   * the Space's own base preset, so removing the wallpaper still falls back to
   * that preset cleanly.
   */
  wallpaperTint?: string
  /**
   * Zen-style multi-node Colored Picker state for this Space. Nodes store
   * clamped normalized coordinates on the 2D chromatic field; the active
   * node drives the picked accent, while all nodes blend into colorTintSource.
   */
  colorPicker?: ColoredPickerState
  /**
   * Active/blended picker color exposed as the floating sidebar Glass tint
   * source. Never overrides the per-mode Glass sliders: each mode applies it
   * only through its own tint control (and at zero applies no chromatic tint).
   */
  colorTintSource?: string
}

export type ColoredPickerSymmetry = 'single' | 'mirror-x' | 'mirror-y' | 'quad'
export type ColoredPickerPolarity = 'dark' | 'light'

export interface ColoredPickerNode {
  id: string
  /** Normalized field coordinates, strictly clamped to [0, 1]. */
  x: number
  y: number
}

export interface ColoredPickerState {
  /** At least one node (the primary is always first); up to the picker cap. */
  nodes: ColoredPickerNode[]
  /** Id of the node the hex readout / swatch edits target. */
  activeId: string
  /** Layout symmetry: independent nodes or mirrored pairs/quad. */
  symmetry?: ColoredPickerSymmetry
  /** Gradient opacity / droplet strength (0..1); defaults to 0.72. */
  opacity?: number
  /** Grain / texture softness (0..1); defaults to 0. */
  grain?: number
}

export type SpaceIsolation = 'persistent' | 'ephemeral'

export interface Space {
  id: string
  name: string
  emoji: string
  /** Isolated Chromium session partition, e.g. 'persist:workspace-work' */
  partition: string
  theme: SpaceTheme
  /**
   * Storage lifetime for this Space's session:
   * - persistent (default): logins and site data survive restarts.
   * - ephemeral: a fresh in-memory session per visit; storage, cookies and
   *   cache are discarded when leaving the Space or quitting.
   */
  isolation?: SpaceIsolation
  /**
   * Extension IDs pinned to the top bar (and sidebar) for this Space only.
   * Pinning is a per-Space layout choice; the extensions themselves are
   * loaded into every Space session.
   */
  pinnedExtensionIds?: string[]
  /** Default homepage / new tab behavior */
  createdAt: number
}

/**
 * A nestable group of Persistent (`pinned`) tabs. Folders belong to exactly one
 * Space; `parentId` always points at another folder of the same Space (or null
 * for a top-level folder). Any depth is allowed and survives persistence.
 */
export interface TabFolder {
  id: string
  spaceId: string
  parentId: string | null
  name: string
  emoji: string
  color?: string
  collapsed: boolean
  order: number
}

export interface BrowserTab {
  id: string
  /** Owning Space. Favorites are visible in every Space but still record the Space whose session loads them. */
  spaceId: string
  tier: TabTier
  /** Nested folder inside this tab's Space; only set while `tier === 'pinned'`. */
  folderId: string | null
  url: string
  title: string
  customTitle?: string
  favicon?: string
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
  isMuted: boolean
  isAudioPlaying: boolean
  /** True when tab's WebContentsView is hibernated (0 renderer processes) */
  isSleeping: boolean
  /** Timestamp when tab was created or last visited */
  lastActiveAt: number
  createdAt: number
  order: number
  /** Special built-in view like an Easel whiteboard */
  easelId?: string
}

export interface ArchivedTab {
  id: string
  spaceId: string
  url: string
  title: string
  favicon?: string
  archivedAt: number
}

export interface HistoryEntry {
  id: string
  spaceId: string
  url: string
  title: string
  favicon?: string
  visitedAt: number
  visitCount: number
}

export interface Bookmark {
  id: string
  title: string
  url: string
  favicon?: string
  spaceId: string
  createdAt: number
}

export type DownloadState =
  | 'progressing'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'interrupted'
  | 'handed-off'

/**
 * Which path handled a download:
 * - 'browser': Chromium's DownloadItem (`will-download`) — the fallback.
 * - 'segmented': Lenore's parallel HTTP Range accelerator.
 * - 'yt-dlp' / 'ffmpeg': optional external tools the user triggered explicitly.
 */
export type DownloadEngineKind = 'browser' | 'segmented' | 'yt-dlp' | 'ffmpeg'

export interface DownloadEntry {
  id: string
  filename: string
  url: string
  path: string
  mimeType: string
  totalBytes: number
  receivedBytes: number
  state: DownloadState
  startedAt: number
  endedAt?: number
  spaceId: string
  /** Transfer path; undefined or 'browser' means the will-download DownloadItem. */
  engine?: DownloadEngineKind
  /** Byte-range segments the accelerator split the file into (segmented engine). */
  segments?: number
  /** Segments currently receiving data (0 while paused or not started). */
  activeSegments?: number
  /** Smoothed transfer speed in bytes per second while progressing. */
  speedBps?: number
  /** Last failure reason for interrupted downloads. */
  error?: string
  /** Exact `yt-dlp --version` output captured when an external yt-dlp job failed. */
  ytDlpVersion?: string
  /** Format selector of the last yt-dlp attempt that failed (e.g. `-f b`). */
  failedFormat?: string
  /**
   * Extension download manager that claimed this download (display name).
   * Present only when state is 'handed-off'; the entry is a persistent
   * placeholder and is never removed automatically.
   */
  handedOffTo?: string
}

/** A media stream the sniffer saw a Space's session request (no DRM handling). */
export type DetectedStreamKind = 'hls' | 'dash' | 'video' | 'audio'

export interface DetectedStream {
  id: string
  url: string
  kind: DetectedStreamKind
  mimeType: string
  /** Total size when the response advertised one (0 when unknown). */
  totalBytes: number
  /** Page that requested the stream, when known. */
  pageUrl?: string
  pageTitle?: string
  spaceId: string
  detectedAt: number
}

/** External media tools resolved for a job (user-triggered hooks only). */
export interface ExternalMediaTools {
  ytDlp: string | null
  ffmpeg: string | null
  /** Where each executable came from: custom override > managed copy > PATH. */
  ytDlpSource?: MediaToolSource | null
  ffmpegSource?: MediaToolSource | null
}

export type MediaToolName = 'yt-dlp' | 'ffmpeg'

/**
 * Where the executable a media job actually runs comes from:
 * - `custom`: the path chosen in Settings > Downloads,
 * - `managed`: Lenore's own copy in `<userData>/bin` (installed in-app),
 * - `path`: the system PATH fallback.
 */
export type MediaToolSource = 'custom' | 'managed' | 'path'

/** Install state of one media tool, as shown in the popover and Settings. */
export interface MediaToolStatus {
  name: MediaToolName
  /** Executable a job will run (resolution order: custom > managed > PATH). */
  path: string | null
  source: MediaToolSource | null
  /** Version of the executable in use, when it could be read. */
  version: string | null
  /** Lenore-managed copy inside `<userData>/bin`. */
  managed: {
    installed: boolean
    path: string
    version: string | null
    sizeBytes: number
  }
  /** User-configured override from Settings > Downloads. */
  custom: {
    path: string
    valid: boolean
    version: string | null
  }
  /** System PATH fallback. */
  system: {
    path: string | null
    version: string | null
  }
}

/** Install state of yt-dlp and ffmpeg (managed copies, overrides, PATH). */
export interface MediaToolsState {
  /** Folder the managed binaries live in (`<userData>/bin`). */
  binDir: string
  ytDlp: MediaToolStatus
  ffmpeg: MediaToolStatus
}

/** Live progress of an in-app yt-dlp / ffmpeg install or update. */
export interface MediaToolProgress {
  tool: MediaToolName
  phase: 'preparing' | 'downloading' | 'extracting' | 'verifying' | 'done' | 'error'
  /** 0-100 when the total size is known, -1 when indeterminate. */
  percent: number
  receivedBytes: number
  totalBytes: number
  /** Short human-readable status ("Downloading…", "Extracting ffmpeg.exe…"). */
  message: string
  error?: string
  updatedAt: number
}

/** A folder loaded through "Load unpacked" (developer mode); re-loaded on launch. */
export interface UnpackedExtensionRecord {
  id: string
  path: string
  name: string
  version: string
  description: string
  manifestVersion: number
  popupPath?: string
  optionsPath?: string
}

export interface AirTrafficRule {
  id: string
  name: string
  /** Substring, wildcard (*), or regex pattern matched against incoming URL */
  pattern: string
  isRegex: boolean
  /** Optional source app hint (e.g. 'Slack', 'Discord', 'Mail', '*') */
  sourceApp: string
  targetSpaceId: string
  enabled: boolean
  openInLenoreMini?: boolean
}

export interface BoostRule {
  id: string
  /** Hostname e.g. 'github.com' or '*' */
  domain: string
  enabled: boolean
  name: string
  /** Custom CSS variables & typography */
  customCss: string
  fontFamily?: string
  bgOverride?: string
  textOverride?: string
  accentOverride?: string
  zoom?: number
  invertMode?: boolean
  /** CSS selectors hidden via the Zap tool */
  zappedSelectors: string[]
}

export type EaselItemType = 'capture' | 'note' | 'text' | 'link' | 'shape'

export interface EaselItem {
  id: string
  type: EaselItemType
  x: number
  y: number
  width: number
  height: number
  /** For 'capture' & 'link' */
  url?: string
  /** Data URL screenshot of live capture */
  snapshotDataUrl?: string
  lastCapturedAt?: number
  /** Scroll offset or crop info */
  scrollY?: number
  /** For 'note' / 'text' */
  title?: string
  content?: string
  color?: string
  /** Optional live auto-refresh interval in seconds (0 = manual) */
  refreshIntervalSec?: number
}

/** Evidence card kinds on a Case Files corkboard. */
export type CaseCardType = 'sticky' | 'note' | 'link' | 'webpage' | 'image' | 'pdf' | 'capture'

export type CasePriority = 'critical' | 'high' | 'medium' | 'low'

/**
 * One pinned item on a Case Files evidence board. Coordinates (x, y) are in
 * infinite-world space and shared by cards and their red-string links.
 */
export interface CaseCard {
  id: string
  type: CaseCardType
  title: string
  /**
   * sticky/note/capture: note body; link/webpage: URL; image: remote image
   * URL (http/https only); pdf: summary notes.
   */
  content: string
  x: number
  y: number
  /** Slight hand-pinned tilt in degrees. */
  rot: number
  priority: CasePriority
  /** Notepad cards only: expanded editor height. */
  expanded?: boolean
  /** Uploaded assets live in IndexedDB under this id; only metadata is in state. */
  assetId?: string
  assetName?: string
  assetMime?: string
  /** Small inline data:image/... fallback when IndexedDB is unavailable. */
  assetDataUrl?: string
  // Legacy live web-capture cards (type === 'capture')
  url?: string
  snapshotDataUrl?: string
  lastCapturedAt?: number
  refreshIntervalSec?: number
}

/** Red string between two pinned cards (deduplicated per card pair). */
export interface CaseLink {
  id: string
  from: string
  to: string
}

/**
 * Decorative sticker from the bundled Case Files sticker set. Stickers always
 * sit underneath the evidence: on the hub the table layer is below the folder
 * stack and calendar; on a board the layer is below strings and cards and
 * pans/zooms with the world. `x`/`y` are surface pixels (hub scroll content
 * for the table, world coordinates for the board) of the top-left corner.
 */
export interface CaseSticker {
  id: string
  /** Artwork id from the shared CASE_STICKERS registry (e.g. "detective-a"). */
  sticker: string
  x: number
  y: number
  /** Rendered edge length in px. */
  size: number
  /** Rotation in degrees around the sticker centre. */
  rot: number
}

/** A stacked dossier folder on the hub; holds its own cards, strings and stickers. */
export interface CaseFolder {
  id: string
  name: string
  color: string
  textColor: string
  /** Horizontal tab position as a percentage of the folder width. */
  tabOffset: number
  cards: CaseCard[]
  links: CaseLink[]
  /** Stickers on the corkboard surface (under strings and cards). */
  stickers: CaseSticker[]
}

/** Local quick schedule item shown in the hand-drawn calendar. */
export interface CaseEvent {
  id: string
  text: string
  date?: string
}

/**
 * Lenore "Easel" record. Since Case Files (schemaVersion 2) each record is an
 * evidence hub made of stacked folders. Legacy fields stay optional so old
 * profiles can be migrated once by the renderer (see shared/caseFiles.ts).
 */
export interface Easel {
  id: string
  spaceId: string
  title: string
  backgroundColor: string
  updatedAt: number
  /** Legacy pre-Case-Files cards; only read during migration. */
  items?: EaselItem[]
  schemaVersion?: number
  folders?: CaseFolder[]
  events?: CaseEvent[]
  gcalClientId?: string
  /** Last opened folder on the board (null/undefined = hub view). */
  activeFolderId?: string | null
  /** Stickers on the hub "table" surface (under folders and calendar). */
  tableStickers?: CaseSticker[]
}

/** Per-site overrides for Lenore Shields (Brave-style per-site controls). */
export interface ShieldSiteRule {
  /** Master shields switch for this site (false = Shields down) */
  enabled?: boolean
  /** Block ads & trackers (uBlock Origin whitelist toggle) */
  blockAdsTrackers?: boolean
  /** Upgrade http:// navigations to https:// */
  httpsUpgrade?: boolean
  /** Canvas / WebGL / hardware fingerprinting protection */
  blockFingerprinting?: boolean
  /** Block page scripts */
  blockScripts?: boolean
  /** Clear this site's cookies & storage when its last tab closes */
  forgetOnClose?: boolean
  /** Strip known tracking parameters (utm_*, fbclid, gclid, ...) from URLs on this site */
  stripTrackingParams?: boolean
}

/** Fingerprinting protection tier (Settings > Privacy). */
export type FingerprintProtectionMode = 'standard' | 'extreme'

/**
 * Whether DNT: 1 / X-Client-Data stripping is confirmed active for the active
 * Space, mirroring the Privacy panel: 'off' when Privacy Hardening is off,
 * 'pending' while uBlock Origin's background header rule is still starting,
 * 'on' once confirmed (or when the host header hook applies it with uBO off).
 */
export type DntHeaderStatus = 'on' | 'pending' | 'off'

/** Live Shields state for one tab, consumed by the header button and popover. */
export interface ShieldTabState {
  tabId: string
  url: string
  domain: string
  /** False for non-http(s) pages (new tab, easel, ...) */
  supported: boolean
  /** Effective per-site switch states */
  enabled: boolean
  blockAdsTrackers: boolean
  httpsUpgrade: boolean
  blockFingerprinting: boolean
  blockThirdPartyCookies: boolean
  blockScripts: boolean
  forgetOnClose: boolean
  stripTrackingParams: boolean
  /** Global defaults from Settings */
  globalEnabled: boolean
  globalHttpsUpgrade: boolean
  globalBlockFingerprinting: boolean
  globalBlockThirdPartyCookies: boolean
  globalBlockScripts: boolean
  globalForgetOnClose: boolean
  globalStripTrackingParams: boolean
  /** Requests blocked on this page (uBlock Origin page store or native fallback) */
  blockedCount: number
  blockedDomains: string[]
  /** HTTPS navigations upgraded for this page */
  httpsUpgrades: number
  /** Tracking parameters stripped from navigations in this page (names only) */
  strippedParamCount: number
  strippedParamNames: string[]
  /** True when this page was loaded with fingerprinting protection active */
  fingerprintProtected: boolean
  /** True when at least one per-site override is stored */
  hasSiteRule: boolean
  /** Site is in Compatibility mode (Shields fully off for this site only) */
  compatMode: boolean
  /** Sensitive permissions for this site (never auto-allowed; remembered per visit) */
  permissions: SitePermissionView[]
  /** uBlock Origin is currently the network blocker in this Space */
  ublockActive: boolean
  /** uBlock Origin is enabled in Settings (required for Block scripts) */
  ublockOriginEnabled: boolean
  /** Selected fingerprinting protection tier (Settings > Privacy) */
  fingerprintMode: FingerprintProtectionMode
  /** DNT: 1 / X-Client-Data stripping confirmation, mirroring the Privacy panel */
  dntStatus: DntHeaderStatus
  /** True when the third-party cookie setting needs a restart to take effect */
  thirdPartyCookiesRestartRequired: boolean
  /** Whether the active network blocker can be turned off for a single site */
  adblockerPerSite: boolean
}

export interface ShieldsPopupState {
  isOpen: boolean
  tabId: string | null
  x: number
  y: number
  width: number
  height: number
}

/** Anchored puzzle-piece Extensions popover (its own WebContentsView). */
export interface ExtensionsMenuState {
  isOpen: boolean
  x: number
  y: number
  width: number
  height: number
}

/** Anchored Chrome-style Downloads popover (its own WebContentsView). */
export interface DownloadsPopupState {
  isOpen: boolean
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserSettings {
  /** Auto-archive Today Tabs after N hours (default 12) */
  autoArchiveHours: number
  /** Sleep idle background tabs after N seconds (default 1800 = 30m, 0 = Off) */
  sleepAfterSeconds: number
  /** Maximum live WebContentsViews kept in memory (pinned/audio/active/split exempt) */
  maxAwakeTabs: number
  /**
   * Tabs using at least this many MB of RAM keep their per-tab badge visible
   * in the sidebar; lighter tabs only show it on hover. (default 300)
   */
  memoryBadgeThresholdMb: number
  /** Enable full uBlock Origin extension */
  enableUblockOrigin: boolean
  /** Enable native network/telemetry/tracker blocker */
  enableNativeBlocker: boolean
  /**
   * Play DRM-protected content (Widevine CDM). Off by default: when off, the
   * Chromium component updater is disabled (no CDM download, no background
   * update connection). Turning it on fetches/refreshes the CDM on demand.
   */
  drmPlayback?: boolean
  /**
   * Widevine opt-in prompt (see src/main/drmOptIn.ts). The prompt is shown
   * only on known protected-playback sites; "Not now" records that exact
   * hostname here so that site never prompts again. Other listed sites still
   * can, and the Privacy panel switch always works.
   */
  drmOptInDismissedHosts?: string[]
  /** Block WebRTC IP leaks & telemetry pings */
  lenorePrivacyHardening: boolean
  /** DNS mode: 'system' (OS resolver, default) or 'secure' (DNS-over-HTTPS only) */
  dnsMode?: DnsMode
  /** DoH provider preset when dnsMode is 'secure' */
  dnsProvider?: DnsProviderId
  /** Custom https:// DoH template when dnsProvider is 'custom' */
  dnsCustomServer?: string
  /** Lenore Shields master switch (Brave-style site shields) */
  shieldsEnabled: boolean
  /** Shields: upgrade http:// navigations to https:// */
  shieldsHttpsUpgrade: boolean
  /** Shields: canvas / WebGL / hardware fingerprinting protection */
  shieldsBlockFingerprinting: boolean
  /** Shields: fingerprinting protection tier ('standard' default or opt-in 'extreme') */
  shieldsFingerprintMode?: FingerprintProtectionMode
  /** Shields: block third-party cookies (applies after restarting Lenore) */
  shieldsBlockThirdPartyCookies: boolean
  /** Shields: block scripts by default (per-site override in the Shields panel) */
  shieldsBlockScripts: boolean
  /** Shields: forget site data when its last tab closes */
  shieldsForgetOnClose: boolean
  /** Shields: strip known tracking parameters from URLs by default */
  shieldsStripTrackingParams: boolean
  /** Shields: app-wide WebRTC IP handling policy (public interfaces only) */
  webrtcLeakProtection: boolean
  /** Shields: per-site overrides keyed by "<partition>|<domain>" */
  shieldSiteRules: Record<string, ShieldSiteRule>
  /** Sidebar collapsed (compact rail mode) */
  sidebarCollapsed: boolean
  /** Sidebar width in px */
  sidebarWidth: number
  /**
   * Global corner radius in px for every browser surface (0-40, default 17):
   * sidebars, glass panes, the main frame, address bar, tab pills, pop-up
   * menus, the command bar, overlays and the native popup views.
   */
  cornerRadius: number
  /**
   * Micro-grain intensity 0-100% (default 15). Drives the noise overlay on the
   * homepage, outer window frame/borders and a docked sidebar. Pure Black
   * (OLED) stays grain-free. The floating sidebar is never affected.
   */
  grainIntensity: number
  /**
   * Surface transparency 0-100% (default 70): 0 = opaque, 70 = the Zen
   * Mica/Acrylic look, 100 = fully clear. Applies to the homepage, outer
   * window frame/borders and a docked sidebar only; the floating sidebar keeps
   * its own Blur / Tint / Darken controls.
   */
  transparency: number
  /**
   * Experimental visual skin: Notebook / Field Journal UI (default false).
   * Purely presentational: the renderer applies a root `data-ui-skin="journal"`
   * attribute and the `[data-ui-skin='journal']` CSS layer reskins the browser
   * chrome as a warm hand-drawn field journal. It never changes navigation,
   * tab, Space, download or extension behaviour.
   */
  experimentalJournalUi?: boolean
  /**
   * Seasonal stickers for the experimental Notebook / Field Journal UI
   * (default 'auto'): 'auto' resolves by month, or pick spring / summer /
   * autumn / winter explicitly. Purely decorative, no behaviour changes.
   */
  journalStickers?: JournalStickers
  /** Auto-hide the sidebar while browsing (slides in from the left edge) */
  sidebarAutoHide: boolean
  /**
   * Edge-to-Edge / Compact Mode (default 'off'): hides the sidebar and/or the
   * top toolbar behind edge hover reveals and removes the outer chrome gap so
   * the page fills the window.
   */
  edgeToEdge: EdgeToEdgeMode
  /**
   * Sidebar presentation in Sidebar tab layout:
   * - docked: sidebar sits beside the page and the page reflows around it
   * - floating: frosted-glass sidebar overlays the page without moving content
   */
  sidebarMode: 'docked' | 'floating'
  /**
   * Sidebar style: the original Classic sidebar, the Futuristic icon rail /
   * HUD panel, or the optional Liquid Glass floating sidebar. Global; the
   * Classic sidebar is untouched when another style is used.
   */
  sidebarStyle: SidebarStyle
  /** Tuning for the Liquid Glass sidebar style (ignored by other styles). */
  liquidGlass: LiquidGlassTuning
  /**
   * Tab layout (all three share the same Space and tab state):
   * - sidebar: "Vertical Sidebar" — vertical rail with folders and tab rows (default)
   * - topbar: "Horizontal Classic" — full-width horizontal tabs with title and close button
   * - notch: "Horizontal Compact" — favicon-only strip with the attached hover notch
   */
  tabLayout: 'sidebar' | 'topbar' | 'notch'
  /**
   * Forced appearance for websites in the active Space ('auto' follows the
   * system). Drives nativeTheme.themeSource so sites see prefers-color-scheme.
   */
  websiteTheme: WebsiteTheme
  /** Width share of the left pane in split view (0.2 - 0.8) */
  splitRatio: number
  /** Search engine URL template (%s) */
  searchEngineUrl: string
  /** Open external protocol links in a Lemini window unless matched by Air Traffic Control */
  defaultLenoreMiniForExternal: boolean
  /**
   * Arc-style Peek for links inside pages: Shift+Click opens the link in the
   * Peek overlay (default true). When false, Shift+Click opens the link in a
   * background Today tab instead. The explicit Peek API is unaffected.
   */
  linkPeekEnabled: boolean
  /**
   * Keyboard shortcut configuration (Settings > Keyboard Shortcuts).
   * `shortcutPreset` selects the base binding set; `shortcutOverrides` maps
   * action id -> combos (empty array = disabled) and wins over the preset.
   */
  shortcutPreset: ShortcutPresetId
  shortcutOverrides: ShortcutOverrides
  /** Left-click modifier that opens Peek on links ('Disabled' turns it off). */
  linkPeekModifier: LinkClickModifier
  /** Left-click modifier that opens a link in Split View. */
  linkSplitModifier: LinkClickModifier
  /** What Lenore opens on launch: restore tabs, New Tab page, or specific pages */
  startupBehavior: 'continue' | 'newtab' | 'urls'
  /** Pages opened on launch when startupBehavior is 'urls' */
  startupUrls: string[]
  /** Download folder; empty string means the system Downloads folder */
  downloadDirectory: string
  /** Ask where to save each file before downloading */
  askWhereToSave: boolean
  /**
   * Parallel connections used by the segmented download accelerator when the
   * server supports HTTP Range requests (clamped to 1-8; default 6).
   */
  downloadConcurrency?: number
  /**
   * Optional custom executable for yt-dlp / ffmpeg (Settings > Downloads).
   * Empty or unset means automatic: Lenore's managed copy in `<userData>/bin`
   * first, then the system PATH.
   */
  ytDlpPath?: string
  ffmpegPath?: string
  /** Chrome-style extensions developer mode (IDs, Load unpacked) */
  developerMode: boolean
  /**
   * Automatic update checks via GitHub Releases (default true). Installed
   * builds use electron-updater to check for newer versions, then let the user
   * download and restart to install from Settings > About. Portable/dev builds
   * ignore it.
   */
  updateChecksEnabled: boolean
  /** Store extension IDs that are installed but switched off */
  disabledExtensions: string[]
  /** Extension IDs pinned to the sidebar */
  pinnedExtensions: string[]
  /**
   * Optional homepage wallpaper. When set, the homepage shows this image and
   * the browser chrome theme follows the colors derived from it; when null,
   * each Space's chosen theme colors are used.
   */
  homeWallpaper: HomeWallpaper | null
  /** Persistent library of wallpapers the user saved for one-click reuse. */
  savedWallpapers: HomeWallpaper[]
  /**
   * First-run onboarding flag. Fresh profiles start false so the setup wizard
   * opens once; finishing or skipping setup stores true. Profiles migrated
   * from older builds (key absent) are normalized to true on load, and the
   * Settings About page can explicitly reset it to false to replay setup.
   */
  firstRunCompleted?: boolean
  /**
   * First-run 3-card welcome tour flag. Fresh profiles start false so the tour
   * opens once after setup; skip/finish stores true. Profiles migrated from
   * older builds (key absent) are normalized to true on load so returning users
   * never see it.
   */
  onboardingCompleted?: boolean
  /**
   * Manual Reduced Transparency mode (Settings > Appearance). Replaces glass
   * blur with crisp solid high-contrast surfaces; the OS
   * prefers-reduced-transparency setting is always honored automatically too.
   */
  reducedTransparency?: boolean
  /**
   * Canonical HTTPS origins where the user chose "Never for this site" in the
   * save-password prompt. Plaintext local metadata (store.json), capped at
   * 200 entries, oldest dropped. Never returned to page preloads.
   */
  vaultNeverSaveOrigins?: string[]
}

/**
 * Colours for the Horizontal Compact hover notch, derived from the active
 * Space's theme by the shell. The notch and the strip are both painted from
 * the same `--surface-tabstrip` token (defined in `index.css`): a dark tint of
 * the Space accent for dark Spaces (light text) and a light tint for light
 * Spaces (dark text), so the notch merges into the bar in every theme. The
 * ambient glow is tinted from the Space accent (`--accent`) and clamped low in
 * CSS.
 */
export interface NotchShelfTheme {
  mode: 'light' | 'dark'
  /** Title and hovered icons → `--text-primary`. */
  textPrimary: string
  /** Host/status suffix and idle ghost icons → `--text-muted`. */
  textMuted: string
  /** Ghost button hover wash → `--surface-hover`. */
  surfaceHover: string
}

/** A homepage wallpaper plus the theme derived from its colors. */
export interface HomeWallpaper {
  /** File name inside the app's wallpapers folder */
  file: string
  /** Custom-protocol URL the renderer can load (cache-busted per update) */
  url: string
  /** Theme matched to the wallpaper's palette (drives homepage glass + chrome) */
  theme: SpaceTheme
  /** When the wallpaper was applied (ms epoch) */
  addedAt: number
  /** SHA-1 of the image bytes (identifies the same image across active/saved copies) */
  hash?: string
}

/** Live RAM sample (MB) for one awake tab, taken from its renderer process. */
export interface TabMemorySample {
  tabId: string
  /** OS process id of the renderer; tabs sharing one process split its RAM evenly. */
  pid: number
  memoryMb: number
}

/**
 * Lightweight memory sample for the sidebar monitor. The main process only
 * produces these while the expanded sidebar is on screen (plus on-demand
 * reads), so a hidden sidebar never polls.
 */
export interface MemorySnapshot {
  /** When the sample was taken (ms epoch). */
  timestamp: number
  /** Working set of every Lenore process combined (MB). */
  totalMemoryMb: number
  /** Number of OS processes in the sample. */
  processCount: number
  /** Tabs with a live page view (a renderer process). */
  awakeTabs: number
  /** Web tabs kept asleep with no renderer process. */
  sleepingTabs: number
  /** Per-tab RAM for awake web tabs, heaviest first. */
  tabs: TabMemorySample[]
}

export interface ProcessStats {
  totalProcesses: number
  rendererProcesses: number
  awakeTabs: number
  sleepingTabs: number
  totalMemoryMb: number
  blockedRequests: number
  ublockLoaded: boolean
  ublockId?: string
  ublockPopupUrl?: string
  ublockDashboardUrl?: string
  /** True when Chromium third-party cookie blocking was enabled at launch */
  thirdPartyCookiesBlocked: boolean
}

export interface PeekState {
  isOpen: boolean
  /** Identifies the floating Peek window whose header is asking for state. */
  id: string
  url: string
  title: string
  isLoading: boolean
  sourceTabId: string | null
  /** Space whose session the preview runs in. */
  spaceId: string
}

export interface LenoreMiniState {
  id: string
  url: string
  title: string
  spaceId: string
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
}

export interface ExtensionPopupState {
  isOpen: boolean
  x: number
  y: number
  width: number
  height: number
}

/**
 * Now-playing information reported by a page's media session / media element.
 * Drives the mini player at the bottom of the sidebar.
 */
export interface MediaState {
  /** Tab that owns the playing media */
  tabId: string
  title: string
  artist: string
  album: string
  /** Album art URL (http/https or data URL); empty when the page has none */
  artworkUrl: string
  /** Track length in seconds; 0 for live / unknown streams */
  duration: number
  /** Playback position in seconds at `reportedAt` */
  position: number
  paused: boolean
  rate: number
  canNext: boolean
  canPrev: boolean
  /** True when the media belongs to the tab the user is currently looking at */
  isActiveTab: boolean
  /** Epoch ms when main received this position report (used to extrapolate progress) */
  reportedAt: number
}

/** Outcome of importing an Arc StorableSidebar.json export (Settings > General). */
export interface ArcImportResult {
  ok: boolean
  /** Human-readable summary (or the reason nothing was imported). */
  message: string
  spaces?: number
  folders?: number
  pinnedTabs?: number
  todayTabs?: number
  favorites?: number
}

export interface InstalledExtension {
  id: string
  name: string
  version: string
  description: string
  manifestVersion: number
  popupUrl?: string
  optionsUrl?: string
  /** False when switched off in Lenore's extensions page */
  enabled?: boolean
  /** Loaded from a local folder via developer mode */
  unpacked?: boolean
  /** Manifest icon as a data URL so the shell and sidebar can draw it */
  iconUrl?: string
  /** Which manifest action key exists ('none' = no toolbar action at all) */
  actionKind?: 'action' | 'browser_action' | 'none'
  /** True when the manifest grants the "downloads" permission (can catch downloads). */
  downloadsPermission?: boolean
  /** True when this extension is loaded in the active Space's session. */
  loadedInSession?: boolean
  /**
   * Declared permissions whose chrome.* API Lenore only stubs or does not
   * wire (see LIMITED_EXTENSION_APIS). Omitted when there are none.
   */
  limitedApis?: LimitedExtensionApi[]
  /**
   * Last Chromium error when this extension failed to load into a Space
   * session. Omitted when the last load succeeded (or was never attempted).
   */
  loadError?: string
  /**
   * Last toolbar-action state this extension reported in the active Space's
   * session (badge text/color, title). Omitted when it never set any.
   */
  actionState?: ExtensionActionState
}

/** Result of activating an extension's toolbar action in the active Space. */
export interface ExtensionOpenResult {
  /**
   * popup: anchored WebContentsView opened.
   * action: no default_popup; chrome.action.onClicked was dispatched into
   *   the extension's worker and the extension handled it.
   * options: no popup and no click handler acked, so the extension's
   *   options page was opened in a new tab as a fallback.
   * none: nothing opened (see note).
   */
  outcome: 'popup' | 'action' | 'options' | 'none'
  /** Short explanation shown as a notice when nothing could be opened */
  note?: string
}

/**
 * What an extension's toolbar/sidebar action should open in the active Space's
 * session. Resolved from the live Chrome extension object when it is loaded
 * there, falling back to the manifest on disk otherwise.
 */
export interface ExtensionActionInfo {
  id: string
  name: string
  version: string
  description: string
  manifestVersion: number
  iconUrl?: string
  enabled: boolean
  unpacked: boolean
  /** True when Chromium has the extension loaded in the active Space's session */
  loadedInSession: boolean
  /** chrome-extension://<id>/<default_popup> when the manifest declares one */
  popupUrl?: string
  /** chrome-extension://<id>/<options_ui.page | options_page> when declared */
  optionsUrl?: string
  /** Which manifest action key exists ('none' = no toolbar action at all) */
  actionKind: 'action' | 'browser_action' | 'none'
  /** Localized action.default_title, if any */
  actionTitle?: string
  /** True when the manifest grants the "downloads" permission (can catch downloads). */
  downloadsPermission?: boolean
  /**
   * Declared permissions whose chrome.* API Lenore only stubs or does not
   * wire, e.g. ['cookies', 'contextMenus']. Omitted when there are none.
   */
  limitedApis?: LimitedExtensionApi[]
  /**
   * Plain-language explanation when the action cannot run in this Space
   * (turned off, not loaded, or declares no action at all). Undefined for an
   * ordinary loaded action, including a no-popup action whose toolbar click
   * handler Lenore dispatches via chrome.action.onClicked.
   */
  issue?: string
  /** True when the active Space is ephemeral, so extension state is wiped when the Space closes */
  ephemeral?: boolean
  /**
   * Chromium's error when this extension is enabled but failed to load in the
   * active Space's session, so "not loaded" can say why instead of guessing.
   */
  loadError?: string
  /**
   * Last toolbar-action state the extension reported in this Space's session
   * (badge text/color, title). Omitted when it never set any.
   */
  actionState?: ExtensionActionState
}

export interface AppInfo {
  version: string
  electron: string
  chrome: string
  node: string
  isPackaged: boolean
  isDefaultBrowser: boolean
  platform: string
}

/** Status vocabulary used by the Privacy panel's Background Services list. */
import type { DnsMode, DnsProviderId } from './dns'
import type { ExtensionActionState } from './extensionAction'
import type { LimitedExtensionApi } from './extensionAction'
export type { DnsMode, DnsProviderId } from './dns'
export type { ExtensionActionState, LimitedExtensionApi } from './extensionAction'

export type PrivacyServiceStatusLabel = 'Disabled' | 'Local-Only' | 'On-demand' | 'Active'

/** Per-site sensitive permission state shown in the Shields panel. */
export type SitePermissionId =
  | 'camera'
  | 'microphone'
  | 'geolocation'
  | 'notifications'
  | 'screen-capture'
  | 'clipboard-read'

export interface SitePermissionView {
  id: SitePermissionId
  label: string
  state: 'ask' | 'allowed' | 'blocked'
}

export interface PrivacyDnsState {
  /** DNS mode actually applied to Chromium's host resolver. */
  mode: DnsMode
  /** Mode saved in settings (may differ if the custom server is invalid → fallback). */
  requestedMode: DnsMode
  provider: DnsProviderId
  /** DoH endpoint in use when mode is 'secure', otherwise null. */
  server: string | null
  /** Saved custom https:// DoH endpoint (empty when none is saved). */
  customServer: string
  /** True when 'secure' was requested but no valid https:// endpoint exists; System DNS is active instead. */
  fallback: boolean
  appliedAt: number
}

export interface PrivacyServiceRow {
  id: string
  name: string
  status: PrivacyServiceStatusLabel
  /** Why the service is in this state, in plain language. */
  reason: string
  /** Where the user can change it (or why it cannot be changed). */
  controlledBy: string
}

export interface PrivacyTrackingName {
  name: string
  count: number
}

export interface PrivacyBlockedDomain {
  domain: string
  count: number
}

/** Everything the Privacy Transparency panel shows. Names and counts only. */
/** Widevine opt-in prompt target for the active tab (see src/main/drmOptIn.ts DRM_SITES). */
export interface DrmOptInPrompt {
  /** Exact hostname of the active tab's site (e.g. open.spotify.com). */
  host: string
  /** Friendly service name (e.g. Spotify). */
  name: string
}

export interface PrivacyPanelState {
  /** Network requests blocked in live views this session (uBO page stores + native fallback) */
  blockedRequests: number
  blockedDomains: PrivacyBlockedDomain[]
  /** Main-frame HTTPS upgrades this session */
  httpsUpgrades: number
  /** Live views currently loaded with the fingerprinting guard active */
  fingerprintProtectedViews: number
  /** Whether fingerprinting protection is enabled by default */
  fingerprintDefault: boolean
  /** Selected fingerprinting protection tier in Settings > Privacy */
  fingerprintMode: FingerprintProtectionMode
  /** App-wide WebRTC IP handling policy */
  webrtcLeakProtection: boolean
  webrtcPolicy: 'default_public_interface_only' | 'default'
  /** DRM playback (Widevine CDM via component updater); off by default */
  drmPlayback: boolean
  /** Widevine CDM is installed and usable */
  drmReady: boolean
  /** CDM download/verification is running in the background this session */
  drmInstalling: boolean
  /** Enabling DRM needs a restart before the component updater can run */
  drmRestartRequired: boolean
  /** Last CDM install error, so the Privacy panel can show a failed state */
  drmError: string | null
  /**
   * Widevine opt-in prompt for the ACTIVE tab, decided in the main process
   * from the tab's real URL: non-null only while DRM is off, the active tab's
   * exact hostname is a known protected-playback site, and that host was not
   * dismissed with "Not now". Null otherwise (no duplicates, no other tabs).
   */
  drmOptInPrompt: DrmOptInPrompt | null
  /** Whether tracking-parameter stripping is enabled by default */
  stripTrackingParams: boolean
  /** Tracking parameters stripped this session (names only, never full URLs) */
  strippedParams: { total: number; names: PrivacyTrackingName[] }
  /** uBlock Origin filter-list state for the active Space */
  ublock: {
    active: boolean
    /** Always false: filter-list updates are Local-Only (manual). */
    autoUpdate: false
    lastUpdatedAt: number | null
    listCount: number
    updating: boolean
  }
  /** Active Space storage isolation */
  space: {
    id: string
    name: string
    isolation: SpaceIsolation
    partition: string
  }
  /** DNS mode currently applied (System DNS vs Secure DoH) */
  dns: PrivacyDnsState
  /** Sensitive-permission grants currently remembered for this Space visit. */
  permissions: {
    grants: number
    /** Always false: sensitive permissions never auto-allow. */
    autoAllow: false
  }
  services: PrivacyServiceRow[]
  generatedAt: number
}

export interface UblockUpdateResult {
  ok: boolean
  message?: string
}

/**
 * Structural browser state (PERF-01). High-frequency data lives elsewhere:
 *  - process / shield counters → `lenore:stats-updated` (ProcessStats)
 *  - per-tab shield counters + Privacy panel → `lenore:shields-updated` (ShieldsSnapshot)
 *  - history → `getHistory()` + `lenore:history-delta` (HistoryCollection / HistoryDelta)
 *  - downloads → `getDownloads()` + `lenore:downloads-delta` (DownloadsCollection / DownloadsDelta)
 * History and downloads are identified here only by a revision + published count
 * so a slow collection fetch can tell whether it is still current.
 */
export interface AppSnapshot {
  spaces: Space[]
  activeSpaceId: string
  tabs: BrowserTab[]
  activeTabId: string | null
  /**
   * Split view: the two tabs shown side by side, [left, right]. `activeTabId`
   * is whichever pane has focus. Null when split view is off.
   */
  splitTabs: [string, string] | null
  folders: TabFolder[]
  archivedTabs: ArchivedTab[]
  bookmarks: Bookmark[]
  /** Revision of the History collection; bumped whenever a history delta is published. */
  historyRevision: number
  /** Number of history entries published to views (newest first, capped). */
  historyCount: number
  /** Revision of the Downloads collection; bumped whenever a downloads delta is published. */
  downloadsRevision: number
  /** Number of download entries published to views (newest first, capped). */
  downloadsCount: number
  /** Media streams sniffed in the active Space's session (HLS/DASH/direct media). */
  mediaStreams: DetectedStream[]
  /** Managed yt-dlp / ffmpeg install state (userData/bin, custom overrides, PATH). */
  mediaTools: MediaToolsState
  /** In-app install/update progress for yt-dlp / ffmpeg (empty when idle). */
  mediaToolProgress: MediaToolProgress[]
  airTrafficRules: AirTrafficRule[]
  boosts: BoostRule[]
  easels: Easel[]
  extensions: InstalledExtension[]
  settings: BrowserSettings
  peek: PeekState
  extensionPopup: ExtensionPopupState
  shieldsPopup: ShieldsPopupState
  extensionsMenu: ExtensionsMenuState
  downloadsPopup: DownloadsPopupState
}

/**
 * What the main-window shell and the floating sidebar render from: the
 * structural snapshot plus the collections / counters that arrive on their own
 * channels. Assembled in the renderer by `useLenoreSnapshot()`.
 */
export interface AppViewSnapshot extends AppSnapshot {
  /** Coalesced process / shield counters (also pushed via `lenore:stats-updated`). */
  stats: ProcessStats
  /** Recent browsing history, newest first (replaces the old snapshot.history). */
  history: HistoryEntry[]
  /** Recent downloads, newest first (replaces the old snapshot.downloads). */
  downloads: DownloadEntry[]
}

/** Full history collection as returned by `lenore:get-history`. */
export interface HistoryCollection {
  revision: number
  /** Newest first, capped to the published view size. */
  entries: HistoryEntry[]
}

/** Full downloads collection as returned by `lenore:get-downloads`. */
export interface DownloadsCollection {
  revision: number
  /** Newest first, capped to the published view size. */
  entries: DownloadEntry[]
}

/**
 * Bounded incremental update for a published collection. Apply order:
 *  1. `removedIds` — entries dropped from the collection.
 *  2. `updated` — existing entries whose fields changed (replaced in place by id).
 *  3. `movedToFront` — existing ids pulled out of their old position and put back
 *     at the front, in the given order (history revisits).
 *  4. `added` — brand-new entries inserted at the front as a block (newest first).
 *  5. Trim to `count` (the published collection size after this delta).
 * `reset: true` means the change was too large to describe incrementally and
 * the renderer should refetch with getHistory() / getDownloads().
 */
export interface CollectionDelta<T> {
  revision: number
  count: number
  removedIds?: string[]
  updated?: T[]
  movedToFront?: string[]
  added?: T[]
  reset?: boolean
}

export type HistoryDelta = CollectionDelta<HistoryEntry>
export type DownloadsDelta = CollectionDelta<DownloadEntry>

/**
 * Live shield / privacy counters, pushed on the coalesced `lenore:shields-updated`
 * channel. They change on nearly every blocked request, so they are kept out of
 * the structural snapshot.
 */
export interface ShieldsSnapshot {
  /** Shields summary + counters for the active tab (null when no tab is active). */
  activeTabShields: ShieldTabState | null
  /** Privacy Transparency panel state (blocked counts, DNS, services). */
  privacy: PrivacyPanelState
}
