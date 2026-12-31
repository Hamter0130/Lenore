import { app } from 'electron'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  THEME_PRESETS,
  normalizeGlassBlur,
  normalizeGlassDarken,
  normalizeGlassStyle,
  normalizeGlassTint
} from '../shared/themes'
import { isHomeUrl } from '../shared/internalPages'
import { normalizeFolders } from '../shared/tabGroups'
import { normalizeDnsMode, normalizeDnsProvider, normalizeDohServer } from '../shared/dns'
import { normalizeFingerprintMode } from '../shared/fingerprintMode'
import { normalizeWallpaperPalette, paletteFromTheme, parseCssColor } from '../shared/themeTokens'
import { normalizeThemePickerFields, setPickerTuning } from '../shared/coloredPicker'
import { normalizeWebsiteTheme } from './websiteTheme'
import { normalizeDismissedHosts } from './drmOptIn'
import { capDownloadsKeepingHandedOff } from '../shared/downloads'
import { normalizeMemoryBadgeThreshold } from '../shared/memoryFormat'
import {
  GRAIN_INTENSITY_DEFAULT,
  TRANSPARENCY_DEFAULT,
  pickerAppearanceFromSettings,
  resolveCanonicalAppearance
} from '../shared/appearance'
import type { PickerAppearanceMap } from '../shared/appearance'
import {
  LEGACY_SURFACE_RADIUS,
  LIQUID_GLASS_DEFAULTS,
  SURFACE_RADIUS,
  normalizeCornerRadius,
  normalizeLiquidGlassTuning,
  normalizeSidebarStyle
} from '../shared/sidebarStyle'
import { createStarterCaseHub } from '../shared/caseFiles'
import { normalizeEdgeToEdge } from '../shared/edgeToEdge'
import { DEFAULT_TAB_SLEEP_SECONDS, normalizeMaxAwakeTabs, normalizeTabSleepSeconds, DEFAULT_MAX_AWAKE_TABS } from '../shared/tabSleep'
import {
  VAULT_NEVER_SAVE_MAX,
  addNeverSaveOrigin,
  normalizeNeverSaveOrigins,
  removeNeverSaveOrigin
} from '../shared/vaultAutofill'
import {
  DEFAULT_LINK_MODIFIERS,
  normalizeLinkModifier,
  normalizeShortcutOverrides,
  normalizeShortcutPreset
} from '../shared/shortcutRegistry'
import { normalizeWindowBounds, type WindowBounds } from '../shared/windowState'
import {
  legacyWorkspacePartitions,
  partitionDirName,
  remapShieldSiteRules,
  workspaceSessionPartition,
  type LegacyPartitionRename
} from '../shared/workspaceSession'
import type {
  AirTrafficRule,
  ArchivedTab,
  Bookmark,
  BoostRule,
  BrowserSettings,
  BrowserTab,
  DownloadEntry,
  Easel,
  HistoryEntry,
  HomeWallpaper,
  JournalStickers,
  Space,
  SpaceTheme,
  TabFolder,
  UnpackedExtensionRecord,
  WallpaperPalette
} from '../shared/types'

/** Strict normalization for the journal skin's seasonal sticker picker. */
const JOURNAL_STICKERS: readonly JournalStickers[] = ['auto', 'spring', 'summer', 'autumn', 'winter']
function normalizeJournalStickers(value: unknown): JournalStickers {
  return typeof value === 'string' && (JOURNAL_STICKERS as readonly string[]).includes(value)
    ? (value as JournalStickers)
    : 'auto'
}

export interface PersistedStore {
  spaces: Space[]
  activeSpaceId: string
  tabs: BrowserTab[]
  activeTabId: string | null
  /** Split view pair [left, right], or null when split view is off. */
  splitTabs: [string, string] | null
  /** Last normal (non-maximized) main-window bounds, restored on next launch. */
  windowBounds: WindowBounds | null
  /** Whether the main window was maximized when it was last closed. */
  windowMaximized: boolean
  folders: TabFolder[]
  archivedTabs: ArchivedTab[]
  history: HistoryEntry[]
  bookmarks: Bookmark[]
  downloads: DownloadEntry[]
  unpackedExtensions: UnpackedExtensionRecord[]
  airTrafficRules: AirTrafficRule[]
  boosts: BoostRule[]
  easels: Easel[]
  settings: BrowserSettings
}

const DEFAULT_SETTINGS: BrowserSettings = {
  autoArchiveHours: 12,
  sleepAfterSeconds: DEFAULT_TAB_SLEEP_SECONDS,
  maxAwakeTabs: DEFAULT_MAX_AWAKE_TABS,
  memoryBadgeThresholdMb: 300,
  enableUblockOrigin: true,
  enableNativeBlocker: true,
  drmPlayback: false,
  drmOptInDismissedHosts: [],
  lenorePrivacyHardening: true,
  dnsMode: 'system',
  dnsProvider: 'cloudflare',
  dnsCustomServer: '',
  shieldsEnabled: true,
  shieldsHttpsUpgrade: true,
  shieldsBlockFingerprinting: true,
  shieldsFingerprintMode: 'standard',
  shieldsBlockThirdPartyCookies: true,
  shieldsBlockScripts: false,
  shieldsForgetOnClose: false,
  shieldsStripTrackingParams: true,
  webrtcLeakProtection: true,
  shieldSiteRules: {},
  sidebarCollapsed: false,
  sidebarWidth: 256,
  cornerRadius: SURFACE_RADIUS,
  grainIntensity: GRAIN_INTENSITY_DEFAULT,
  transparency: TRANSPARENCY_DEFAULT,
  experimentalJournalUi: false,
  journalStickers: 'auto',
  sidebarAutoHide: false,
  edgeToEdge: 'off',
  sidebarMode: 'docked',
  sidebarStyle: 'classic',
  liquidGlass: { ...LIQUID_GLASS_DEFAULTS },
  tabLayout: 'sidebar',
  websiteTheme: 'auto',
  splitRatio: 0.5,
  searchEngineUrl: 'https://duckduckgo.com/?q=%s',
  defaultLenoreMiniForExternal: true,
  linkPeekEnabled: true,
  shortcutPreset: 'arc',
  shortcutOverrides: {},
  linkPeekModifier: DEFAULT_LINK_MODIFIERS.peek,
  linkSplitModifier: DEFAULT_LINK_MODIFIERS.split,
  startupBehavior: 'continue',
  startupUrls: [],
  downloadDirectory: '',
  askWhereToSave: false,
  downloadConcurrency: 8,
  ytDlpPath: '',
  ffmpegPath: '',
  developerMode: false,
  updateChecksEnabled: true,
  disabledExtensions: [],
  pinnedExtensions: [],
  homeWallpaper: null,
  savedWallpapers: [],
  firstRunCompleted: false,
  vaultNeverSaveOrigins: [],
  onboardingCompleted: false,
  reducedTransparency: false
}

/**
 * Moves a Space's persisted session folder from the legacy partition name
 * (`persist:space-*` / `persist:<spaceId>`) to the canonical
 * `persist:workspace-<key>` folder, so existing logins and site data carry
 * over. A folder that already exists under the canonical name is never
 * overwritten. Returns the legacy -> canonical partition renames so shield
 * site rules can be re-keyed the same way.
 */
function migrateLegacyPartitionDirs(
  spaceId: string,
  storedPartition: unknown
): LegacyPartitionRename[] {
  const canonical = workspaceSessionPartition(spaceId)
  const toName = partitionDirName(canonical)
  const renames: LegacyPartitionRename[] = []
  for (const legacy of legacyWorkspacePartitions(spaceId, storedPartition)) {
    renames.push({ from: legacy, to: canonical })
    const fromName = partitionDirName(legacy)
    if (!fromName || !toName || fromName === toName) continue
    try {
      const root = join(app.getPath('userData'), 'Partitions')
      const fromDir = join(root, fromName)
      const toDir = join(root, toName)
      if (existsSync(fromDir) && !existsSync(toDir)) {
        mkdirSync(root, { recursive: true })
        renameSync(fromDir, toDir)
      }
    } catch (err) {
      console.warn(`[Store] Could not migrate partition folder ${fromName} -> ${toName}:`, err)
    }
  }
  return renames
}

/** SHA-1 of a stored wallpaper file's bytes (null when unreadable). */
function storedWallpaperHash(file: string): string | null {
  if (!file || /[\\/]/.test(file) || file.includes('..')) return null
  try {
    const p = join(getDataDir(), 'wallpapers', file)
    if (!existsSync(p)) return null
    return createHash('sha1').update(readFileSync(p)).digest('hex')
  } catch {
    return null
  }
}

/** Validates stored active/saved wallpaper records and refreshes their palettes. */
function normalizeStoredWallpaper(
  candidate: unknown,
  requireSavedName = false
): { record: HomeWallpaper; palette: WallpaperPalette | null } | null {
  if (!candidate || typeof candidate !== 'object') return null
  const c = candidate as Partial<HomeWallpaper>
  if (
    typeof c.file !== 'string' ||
    typeof c.url !== 'string' ||
    !c.theme ||
    !Array.isArray(c.theme.colors) ||
    c.theme.colors.length < 2
  ) {
    return null
  }
  if (/[\\/]/.test(c.file) || c.file.includes('..')) return null
  if (requireSavedName && !c.file.startsWith('saved-')) return null
  const imagePath = join(getDataDir(), 'wallpapers', c.file)
  if (!existsSync(imagePath)) return null
  const theme = normalizeStoredTheme(c.theme)
  const palette =
    normalizeWallpaperPalette(theme.wallpaperPalette, c.file) ?? paletteFromTheme(theme, c.file)
  if (palette) theme.wallpaperPalette = palette
  const hash =
    typeof c.hash === 'string' && /^[0-9a-f]{40}$/i.test(c.hash)
      ? c.hash.toLowerCase()
      : storedWallpaperHash(c.file)
  const record: HomeWallpaper = {
    file: c.file,
    url: c.url,
    theme,
    addedAt: typeof c.addedAt === 'number' && Number.isFinite(c.addedAt) ? c.addedAt : Date.now()
  }
  if (hash) record.hash = hash
  return { record, palette }
}

// Earlier builds saved some names that belonged to other browsers (feature
// names, theme presets and settings keys). They are rewritten on load so no
// stored data or UI keeps those names. Only the names change; the colors and
// user choices are kept as they were.
const LEGACY_THEME_PREFIX = /^(?:arc|zen)-/i
const LEGACY_THEME_NAME_PREFIX = /^(?:arc|zen)(?=\s)/i

function normalizeStoredTheme(theme: SpaceTheme, appearance?: PickerAppearanceMap): SpaceTheme {
  if (!theme || typeof theme !== 'object') return theme
  // Preset ids/names saved by older builds carried another browser's name as
  // a prefix; swap the prefix for Lenore's so presets still resolve.
  const id =
    typeof theme.id === 'string' && LEGACY_THEME_PREFIX.test(theme.id)
      ? theme.id.replace(LEGACY_THEME_PREFIX, 'lenore-')
      : theme.id
  const name =
    typeof theme.name === 'string' && LEGACY_THEME_NAME_PREFIX.test(theme.name)
      ? theme.name.replace(LEGACY_THEME_NAME_PREFIX, 'Lenore')
      : theme.name
  const rawSource = theme.presetSource as string | undefined
  const presetSource =
    rawSource === 'arc' ? 'vivid' : rawSource === 'zen' ? 'calm' : theme.presetSource
  // Glass is pure silk by default: older builds stored a dusting of grain on
  // every preset and custom theme, so clear it when loading the profile.
  // Glass Style defaults to Acrylic for themes saved before the selector existed.
  const glassStyle = normalizeGlassStyle(theme.glassStyle)
  // Frosted Blur and Tint sliders (0..1 each) are stored separately. Profiles
  // saved before the split only have glassOpacity: seed both sliders from it so
  // the saved values are materialized without changing how the glass looks.
  const glassBlur = normalizeGlassBlur(theme.glassBlur, theme.glassOpacity ?? 0.25)
  const glassTint = normalizeGlassTint(theme.glassTint, theme.glassOpacity ?? 0.25)
  // Frosted Darken (0..1, default 0 = untouched glass) is kept per Space.
  const glassDarken = normalizeGlassDarken(theme.glassDarken)
  // Homepage wallpaper palette + manual override (validated; stale/invalid
  // values are dropped so they can never poison the Theme Engine).
  const wallpaperPalette = normalizeWallpaperPalette(theme.wallpaperPalette) ?? undefined
  const wallpaperOverride = theme.wallpaperOverride === true
  // Raw wallpaper tint picked from the "From wallpaper" options (validated).
  const rawTint = typeof theme.wallpaperTint === 'string' ? theme.wallpaperTint.trim() : ''
  const wallpaperTint = rawTint && parseCssColor(rawTint) ? rawTint : undefined
  const paletteSame =
    JSON.stringify(theme.wallpaperPalette ?? null) === JSON.stringify(wallpaperPalette ?? null)
  // UI mode: every theme defaults to Dark Mode; only an explicit Tone 'light'
  // selects Light UI. `contrast` is re-derived from `toneMode` so legacy
  // profiles whose pastel/warm presets stored contrast:'dark' (Light UI) open
  // in Dark Mode instead of a pale taupe/beige wash.
  // ('auto' is kept as a stored preference but resolves to Dark UI.)
  const toneMode: NonNullable<SpaceTheme['toneMode']> =
    theme.toneMode === 'light' ? 'light' : theme.toneMode === 'auto' ? 'auto' : 'dark'
  const contrast: SpaceTheme['contrast'] = toneMode === 'light' ? 'dark' : 'light'
  // Multi-node Colored Picker state + its blended tint source. Legacy key
  // aliases are normalized here; Glass slider numbers are never touched.
  const pickerFields = normalizeThemePickerFields(theme)
  // The shared Appearance settings are canonical: mirror them into the picker
  // state's 0..1 tuning fields so stored profiles never carry conflicting
  // Grain/Opacity values. (Migration seeds settings from legacy picker-only
  // values before this runs.)
  if (pickerFields.colorPicker && appearance) {
    pickerFields.colorPicker = setPickerTuning(pickerFields.colorPicker, {
      opacity: appearance.opacity,
      grain: appearance.grain
    })
  }
  const hasLegacyPickerKeys =
    'coloredPicker' in theme || 'colorPickerNodes' in theme || 'colorNodes' in theme
  const pickerSame =
    JSON.stringify(theme.colorPicker ?? null) === JSON.stringify(pickerFields.colorPicker ?? null) &&
    (pickerFields.colorTintSource ?? undefined) === theme.colorTintSource
  if (
    id === theme.id &&
    name === theme.name &&
    presetSource === theme.presetSource &&
    toneMode === theme.toneMode &&
    contrast === theme.contrast &&
    theme.grain === 0 &&
    glassStyle === theme.glassStyle &&
    glassBlur === theme.glassBlur &&
    glassTint === theme.glassTint &&
    glassDarken === theme.glassDarken &&
    pickerSame &&
    !hasLegacyPickerKeys &&
    // Retired Frosted tone keys from older profiles are dropped as well.
    !('frostedTone' in theme) &&
    !('frostedAuto' in theme) &&
    paletteSame &&
    wallpaperOverride === (theme.wallpaperOverride === true) &&
    wallpaperTint === theme.wallpaperTint
  ) {
    return theme
  }
  const next: SpaceTheme = {
    ...theme,
    id,
    name,
    presetSource,
    toneMode,
    contrast,
    grain: 0,
    glassStyle,
    glassBlur,
    glassTint,
    glassDarken
  }
  // Retired Frosted tone keys from older profiles are dropped on the next save.
  const legacyKeys = next as SpaceTheme & {
    frostedTone?: unknown
    frostedAuto?: unknown
    coloredPicker?: unknown
    colorPickerNodes?: unknown
    colorNodes?: unknown
  }
  delete legacyKeys.frostedTone
  delete legacyKeys.frostedAuto
  delete legacyKeys.coloredPicker
  delete legacyKeys.colorPickerNodes
  delete legacyKeys.colorNodes
  if (pickerFields.colorPicker) next.colorPicker = pickerFields.colorPicker
  else delete next.colorPicker
  if (pickerFields.colorTintSource) next.colorTintSource = pickerFields.colorTintSource
  else delete next.colorTintSource
  if (wallpaperPalette) next.wallpaperPalette = wallpaperPalette
  else delete next.wallpaperPalette
  if (wallpaperOverride) next.wallpaperOverride = true
  else delete next.wallpaperOverride
  if (wallpaperTint) next.wallpaperTint = wallpaperTint
  else delete next.wallpaperTint
  return next
}

/**
 * Attaches the active wallpaper's palette to a Space theme (or clears the
 * palette + override when no wallpaper is set) so the Theme Engine can draw
 * the wallpaper color in any Space immediately.
 */
export function withWallpaperPalette(
  theme: SpaceTheme,
  palette: WallpaperPalette | null
): SpaceTheme {
  if (palette) return { ...theme, wallpaperPalette: { ...palette } }
  if (
    theme.wallpaperPalette === undefined &&
    theme.wallpaperOverride === undefined &&
    theme.wallpaperTint === undefined
  ) {
    return theme
  }
  const next: SpaceTheme = { ...theme }
  delete next.wallpaperPalette
  delete next.wallpaperOverride
  delete next.wallpaperTint
  return next
}

function createInitialStore(): PersistedStore {
  const now = Date.now()
  const personalId = 'space-personal'
  const workId = 'space-work'
  const schoolId = 'space-school'

  const spaces: Space[] = [
    {
      id: personalId,
      name: 'Personal',
      emoji: '🌿',
      partition: 'persist:workspace-personal',
      theme: { ...THEME_PRESETS.find((t) => t.id === 'lenore-nebula')! },
      pinnedExtensionIds: [],
      createdAt: now
    },
    {
      id: workId,
      name: 'Work',
      emoji: '💼',
      partition: 'persist:workspace-work',
      theme: { ...THEME_PRESETS.find((t) => t.id === 'lenore-nord')! },
      pinnedExtensionIds: [],
      createdAt: now
    },
    {
      id: schoolId,
      name: 'School',
      emoji: '📚',
      partition: 'persist:workspace-school',
      theme: { ...THEME_PRESETS.find((t) => t.id === 'lenore-mint')! },
      pinnedExtensionIds: [],
      createdAt: now
    }
  ]

  const workFolderId = 'folder-work-core'
  const personalFolderId = 'folder-personal-reading'

  const folders: TabFolder[] = [
    {
      id: personalFolderId,
      spaceId: personalId,
      parentId: null,
      name: 'Reading List',
      emoji: '📖',
      collapsed: false,
      order: 0
    },
    {
      id: workFolderId,
      spaceId: workId,
      parentId: null,
      name: 'Standups & Docs',
      emoji: '📌',
      collapsed: false,
      order: 0
    }
  ]

  const starterEaselId = 'easel-welcome'
  const tabs: BrowserTab[] = [
    {
      id: 'fav-ddg',
      spaceId: personalId,
      tier: 'favorite',
      folderId: null,
      url: 'https://duckduckgo.com/',
      title: 'DuckDuckGo',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isMuted: false,
      isAudioPlaying: false,
      isSleeping: true,
      lastActiveAt: now,
      createdAt: now,
      order: 0
    },
    {
      id: 'fav-github',
      spaceId: personalId,
      tier: 'favorite',
      folderId: null,
      url: 'https://github.com/',
      title: 'GitHub',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isMuted: false,
      isAudioPlaying: false,
      isSleeping: true,
      lastActiveAt: now,
      createdAt: now,
      order: 1
    },
    {
      id: 'fav-youtube',
      spaceId: personalId,
      tier: 'favorite',
      folderId: null,
      url: 'https://www.youtube.com/',
      title: 'YouTube',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isMuted: false,
      isAudioPlaying: false,
      isSleeping: true,
      lastActiveAt: now,
      createdAt: now,
      order: 2
    },
    {
      id: 'pin-easel',
      spaceId: personalId,
      tier: 'pinned',
      folderId: null,
      url: `lenore://easel/${starterEaselId}`,
      title: 'Lenore Welcome Easel',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isMuted: false,
      isAudioPlaying: false,
      isSleeping: false,
      lastActiveAt: now,
      createdAt: now,
      order: 0,
      easelId: starterEaselId
    },
    {
      id: 'pin-wiki',
      spaceId: personalId,
      tier: 'pinned',
      folderId: personalFolderId,
      url: 'https://en.wikipedia.org/wiki/Main_Page',
      title: 'Wikipedia',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isMuted: false,
      isAudioPlaying: false,
      isSleeping: true,
      lastActiveAt: now,
      createdAt: now,
      order: 1
    },
    {
      id: 'work-gh',
      spaceId: workId,
      tier: 'pinned',
      folderId: workFolderId,
      url: 'https://github.com/trending',
      title: 'Trending Repos',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isMuted: false,
      isAudioPlaying: false,
      isSleeping: true,
      lastActiveAt: now,
      createdAt: now,
      order: 0
    }
  ]

  const airTrafficRules: AirTrafficRule[] = [
    {
      id: randomUUID(),
      name: 'GitHub & Linear → Work',
      pattern: '*github.com*|*linear.app*|*figma.com*|*slack.com*',
      isRegex: false,
      sourceApp: 'Slack',
      targetSpaceId: workId,
      enabled: true,
      openInLenoreMini: false
    },
    {
      id: randomUUID(),
      name: 'Docs & Scholar → School',
      pattern: '*scholar.google.com*|*arxiv.org*|*canvas*',
      isRegex: false,
      sourceApp: '*',
      targetSpaceId: schoolId,
      enabled: true,
      openInLenoreMini: false
    }
  ]

  // Case Files — the Easel tab opens a ready-made evidence hub (four stacked
  // dossiers, a wired example board and two quick calendar items).
  const easels: Easel[] = [
    createStarterCaseHub({
      id: starterEaselId,
      spaceId: personalId,
      title: 'Lenore Welcome Easel',
      now
    })
  ]

  return {
    spaces,
    activeSpaceId: personalId,
    tabs,
    activeTabId: 'pin-easel',
    splitTabs: null,
    windowBounds: null,
    windowMaximized: false,
    folders,
    archivedTabs: [],
    history: [],
    bookmarks: [],
    downloads: [],
    unpackedExtensions: [],
    airTrafficRules,
    boosts: [],
    easels,
    settings: { ...DEFAULT_SETTINGS }
  }
}

export function getDataDir(): string {
  const dir = join(app.getPath('userData'), 'lenore-data')
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

/**
 * Single source of truth for store growth caps (newest entries are at the
 * front of both lists). Enforced on load and again on every write so
 * store.json cannot grow without bound regardless of what callers push.
 */
export const MAX_HISTORY_ENTRIES = 600
export const MAX_DOWNLOAD_ENTRIES = 200

/** Debounce for coalescing frequent profile changes into one disk write. */
const SAVE_DEBOUNCE_MS = 1000

class StoreManager {
  private data: PersistedStore | null = null
  private saveTimer: NodeJS.Timeout | null = null

  private getFilePath(): string {
    return join(getDataDir(), 'store.json')
  }

  load(): PersistedStore {
    if (this.data) return this.data
    const filePath = this.getFilePath()
    if (existsSync(filePath)) {
      try {
        let raw: Partial<PersistedStore>
        try {
          raw = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<PersistedStore>
        } catch (primaryErr) {
          // A crash mid-write can leave store.json truncated or unreadable.
          // saveImmediate() keeps the previous good copy in store.json.bak,
          // so recover from it instead of resetting the whole profile.
          const bakPath = `${filePath}.bak`
          if (!existsSync(bakPath)) throw primaryErr
          raw = JSON.parse(readFileSync(bakPath, 'utf-8')) as Partial<PersistedStore>
          console.warn('[Store] store.json unreadable; recovered from store.json.bak:', primaryErr)
        }
        const fallback = createInitialStore()
        // Drop a wallpaper whose image file is gone (or a malformed record) so
        // the homepage never tries to draw a broken background.
        // The wallpaper's normalized theme carries its dual-mode palette; every
        // Space gets that palette attached while the wallpaper is set so the
        // Theme Engine can draw it in any Space (and drop it on removal).
        const activeWallpaper = normalizeStoredWallpaper(raw.settings?.homeWallpaper)
        const normalizedWallpaper = activeWallpaper ? activeWallpaper.record : null
        const wallpaperPalette: WallpaperPalette | null = activeWallpaper?.palette ?? null
        // Saved Wallpapers library: keep only records whose image file still
        // exists, dedupe by image hash, newest first.
        const normalizedSaved: HomeWallpaper[] = []
        const seenHashes = new Set<string>()
        if (Array.isArray(raw.settings?.savedWallpapers)) {
          for (const entry of raw.settings.savedWallpapers) {
            const norm = normalizeStoredWallpaper(entry, true)
            if (!norm) continue
            const key = norm.record.hash || `file:${norm.record.file}`
            if (seenHashes.has(key)) continue
            seenHashes.add(key)
            normalizedSaved.push(norm.record)
          }
        }
        // Spaces saved before per-Space pinning existed inherit the old global
        // sidebar pin list once; from then on each Space keeps its own list.
        const legacyPinned = Array.isArray(raw.settings?.pinnedExtensions)
          ? (raw.settings.pinnedExtensions as unknown[]).filter(
              (x): x is string => typeof x === 'string'
            )
          : []
        // Per-Workspace isolated sessions: every Space is canonicalized to its
        // own `persist:workspace-<key>` partition. Persistent Spaces that stored
        // their session under the older `persist:space-*` / `persist:<spaceId>`
        // names have their on-disk folder moved across once, and the shield
        // site rules keyed by the old partition names are re-keyed to match.
        const partitionRenames: LegacyPartitionRename[] = []
        const rawLoadedSpaces = raw.spaces?.length ? raw.spaces : fallback.spaces
        const candidateActiveSpaceId = raw.activeSpaceId || fallback.activeSpaceId
        // Canonical Grain / Transparency resolve before themes are mirrored:
        // explicit settings win; missing keys migrate from a legacy picker-only
        // opacity/grain on the active Space (then other Spaces).
        const legacyOrderedSpaces = [
          ...rawLoadedSpaces.filter((s) => s.id === candidateActiveSpaceId),
          ...rawLoadedSpaces.filter((s) => s.id !== candidateActiveSpaceId)
        ]
        const canonicalAppearance = resolveCanonicalAppearance(raw.settings, legacyOrderedSpaces)
        const pickerAppearance = pickerAppearanceFromSettings(
          canonicalAppearance.grainIntensity,
          canonicalAppearance.transparency
        )
        const loadedSpaces = rawLoadedSpaces.map((space) => {
          // Spaces saved before ephemeral mode existed stay persistent.
          const isolation =
            space.isolation === 'ephemeral' ? ('ephemeral' as const) : ('persistent' as const)
          if (isolation === 'persistent') {
            partitionRenames.push(...migrateLegacyPartitionDirs(space.id, space.partition))
          }
          return {
            ...space,
            partition: workspaceSessionPartition(space.id),
            isolation,
            theme: withWallpaperPalette(
              normalizeStoredTheme(space.theme, pickerAppearance),
              wallpaperPalette
            ),
            pinnedExtensionIds: Array.isArray(space.pinnedExtensionIds)
              ? space.pinnedExtensionIds.filter((x): x is string => typeof x === 'string')
              : [...legacyPinned]
          }
        })
        const loadedSpaceId = candidateActiveSpaceId
        // Settings keys renamed in the Lenore naming pass. The old keys are
        // read once and then dropped.
        const rawSettings = { ...((raw.settings || {}) as Record<string, unknown>) }
        if (
          rawSettings.lenorePrivacyHardening === undefined &&
          rawSettings.heliumPrivacyHardening !== undefined
        ) {
          rawSettings.lenorePrivacyHardening = rawSettings.heliumPrivacyHardening
        }
        if (
          rawSettings.sidebarAutoHide === undefined &&
          rawSettings.zenCompactAutoHide !== undefined
        ) {
          rawSettings.sidebarAutoHide = rawSettings.zenCompactAutoHide
        }
        if (
          rawSettings.defaultLenoreMiniForExternal === undefined &&
          rawSettings.defaultLittleArcForExternal !== undefined
        ) {
          rawSettings.defaultLenoreMiniForExternal = rawSettings.defaultLittleArcForExternal
        }
        delete rawSettings.heliumPrivacyHardening
        delete rawSettings.zenCompactAutoHide
        delete rawSettings.defaultLittleArcForExternal
        // Global corner radius moved from a 26px to a 17px default: profiles
        // that still carry the old untouched default adopt the new one; any
        // other stored value is kept (and clamped below).
        if (rawSettings.cornerRadius === LEGACY_SURFACE_RADIUS) {
          rawSettings.cornerRadius = SURFACE_RADIUS
        }
        // Folders: keep arbitrary-depth nesting, but repair anything that could
        // strand folders/tabs outside every view (missing/cross-Space parents,
        // cycles, duplicate ids, bad field types) before anything reads them.
        const loadedFolders = normalizeFolders(
          raw.folders ?? fallback.folders,
          loadedSpaces.map((s) => s.id)
        )
        const loadedFolderById = new Map(loadedFolders.map((f) => [f.id, f]))
        const rawTabs = Array.isArray(raw.tabs) ? raw.tabs : fallback.tabs
        // Older profiles were seeded with a "Hacker News" tab on first launch;
        // drop that untouched seed so it no longer appears when the app starts.
        const tabsAfterSeedCleanup = rawTabs.filter(
          (t) =>
            !(t && t.id === 'today-hn' && t.url === 'https://news.ycombinator.com/')
        )
        const loadedTabs = tabsAfterSeedCleanup.map((t) => {
          // A tab may only sit in a folder of its own Space while pinned.
          const folder = t.tier === 'pinned' && t.folderId ? loadedFolderById.get(t.folderId) : undefined
          return {
            ...t,
            folderId: folder && folder.spaceId === t.spaceId ? folder.id : null,
            isLoading: false,
            isAudioPlaying: false,
            isSleeping: t.easelId || isHomeUrl(t.url) ? false : true
          }
        })
        // Split view survives a restart only if both tabs still exist and are
        // visible in the active Space.
        const candidateSplit = raw.splitTabs
        let validSplit: [string, string] | null = null
        if (
          Array.isArray(candidateSplit) &&
          candidateSplit.length === 2 &&
          typeof candidateSplit[0] === 'string' &&
          typeof candidateSplit[1] === 'string' &&
          candidateSplit[0] !== candidateSplit[1]
        ) {
          const left = loadedTabs.find((t) => t.id === candidateSplit[0])
          const right = loadedTabs.find((t) => t.id === candidateSplit[1])
          const visible = (t: BrowserTab): boolean =>
            t.tier === 'favorite' || t.spaceId === loadedSpaceId
          if (left && right && visible(left) && visible(right)) {
            validSplit = [left.id, right.id]
          }
        }
        // Easel records: drop malformed entries and duplicate ids. Legacy
        // pre-Case-Files records stay in their stored shape here so the shell's
        // one-time migration hook can back them up before rewriting them as
        // Case Files hubs; every reader also normalizes defensively.
        const seenEaselIds = new Set<string>()
        const loadedEasels: Easel[] = []
        for (const entry of Array.isArray(raw.easels) ? raw.easels : []) {
          if (!entry || typeof entry !== 'object') continue
          const id = (entry as { id?: unknown }).id
          if (typeof id !== 'string' || !id || seenEaselIds.has(id)) continue
          seenEaselIds.add(id)
          loadedEasels.push(entry as Easel)
        }
        let candidateActiveId = raw.activeTabId ?? fallback.activeTabId
        // If the removed seed tab was active (or the saved active tab is gone),
        // fall back to the default Easel tab instead of a blank active state.
        if (candidateActiveId && !loadedTabs.some((t) => t.id === candidateActiveId)) {
          const fallbackActive = loadedTabs.find((t) => t.id === fallback.activeTabId)
          candidateActiveId = fallbackActive?.id ?? loadedTabs[0]?.id ?? null
        }
        const loadedActiveId =
          validSplit && !validSplit.includes(candidateActiveId ?? '')
            ? validSplit[0]
            : candidateActiveId
        this.data = {
          spaces: loadedSpaces,
          activeSpaceId: loadedSpaceId,
          tabs: loadedTabs,
          activeTabId: loadedActiveId,
          splitTabs: validSplit,
          windowBounds: normalizeWindowBounds(raw.windowBounds),
          windowMaximized: raw.windowMaximized === true,
          folders: loadedFolders,
          archivedTabs: raw.archivedTabs || [],
          history: (raw.history || []).slice(0, MAX_HISTORY_ENTRIES),
          bookmarks: raw.bookmarks || [],
          downloads: capDownloadsKeepingHandedOff(
            (raw.downloads || []).map((d) => ({
              ...d,
              // A download that was in flight when the app closed is no longer running.
              state: d.state === 'progressing' ? 'interrupted' : d.state
            })),
            MAX_DOWNLOAD_ENTRIES
          ),
          unpackedExtensions: raw.unpackedExtensions || [],
          airTrafficRules: (raw.airTrafficRules || fallback.airTrafficRules).map((rule) => {
            // `openInLittleArc` was the legacy name of `openInLenoreMini`.
            const legacy = rule as AirTrafficRule & { openInLittleArc?: boolean }
            if (legacy.openInLenoreMini !== undefined || legacy.openInLittleArc === undefined) {
              return rule
            }
            const migrated: Record<string, unknown> = {
              ...legacy,
              openInLenoreMini: Boolean(legacy.openInLittleArc)
            }
            delete migrated.openInLittleArc
            return migrated as unknown as AirTrafficRule
          }),
          boosts: raw.boosts || [],
          easels: loadedEasels.length ? loadedEasels : fallback.easels,
          settings: {
            ...DEFAULT_SETTINGS,
            ...(rawSettings as Partial<BrowserSettings>),
            disabledExtensions: Array.isArray(rawSettings.disabledExtensions)
              ? (rawSettings.disabledExtensions as string[])
              : [],
            pinnedExtensions: Array.isArray(rawSettings.pinnedExtensions)
              ? (rawSettings.pinnedExtensions as string[])
              : [],
            shieldSiteRules: remapShieldSiteRules(
              rawSettings.shieldSiteRules as Record<string, unknown> | undefined,
              partitionRenames
            ) as BrowserSettings['shieldSiteRules'],
            // Fingerprinting tier: Standard unless the profile explicitly stored 'extreme'.
            shieldsFingerprintMode: normalizeFingerprintMode(rawSettings.shieldsFingerprintMode),
            // DNS: System DNS unless the user explicitly picked Secure DoH.
            dnsMode: normalizeDnsMode(rawSettings.dnsMode),
            dnsProvider: normalizeDnsProvider(rawSettings.dnsProvider),
            dnsCustomServer: normalizeDohServer(rawSettings.dnsCustomServer),
            // Forced website appearance: prefer the saved setting, else the
            // active Space's theme preference (per-Space value wins on switch).
            websiteTheme: normalizeWebsiteTheme(
              (rawSettings as Partial<BrowserSettings>).websiteTheme ??
                loadedSpaces.find((s) => s.id === loadedSpaceId)?.theme.websiteAppearance
            ),
            // Shift+Click Peek is on unless the user explicitly turned it off.
            linkPeekEnabled: rawSettings.linkPeekEnabled !== false,
            // Keyboard shortcuts: preset + per-action overrides, with the
            // link-click modifiers derived from the legacy Peek toggle when
            // an older profile has no explicit modifier yet.
            shortcutPreset: normalizeShortcutPreset(rawSettings.shortcutPreset),
            shortcutOverrides: normalizeShortcutOverrides(rawSettings.shortcutOverrides),
            linkPeekModifier: normalizeLinkModifier(
              rawSettings.linkPeekModifier,
              rawSettings.linkPeekEnabled === false
                ? 'Disabled'
                : DEFAULT_LINK_MODIFIERS.peek
            ),
            linkSplitModifier: normalizeLinkModifier(
              rawSettings.linkSplitModifier,
              DEFAULT_LINK_MODIFIERS.split
            ),
            splitRatio:
              Number.isFinite(Number(raw.settings?.splitRatio)) &&
              Number(raw.settings?.splitRatio) >= 0.2 &&
              Number(raw.settings?.splitRatio) <= 0.8
                ? Number(raw.settings?.splitRatio)
                : 0.5,
            // Heavy-tab RAM badge threshold: clamp so a corrupt value can never
            // pin (or hide) every badge.
            memoryBadgeThresholdMb: normalizeMemoryBadgeThreshold(
              rawSettings.memoryBadgeThresholdMb
            ),
            // Sidebar style: an unknown/missing value falls back to Classic so
            // existing profiles keep the original sidebar untouched.
            sidebarStyle: normalizeSidebarStyle(rawSettings.sidebarStyle),
            // Edge-to-Edge / Compact Mode: unknown or missing values (older
            // profiles) fall back to 'off' so the existing chrome is untouched.
            edgeToEdge: normalizeEdgeToEdge(rawSettings.edgeToEdge),
            // Global corner radius: missing (older profiles) or bad values fall
            // back to the 17px default, everything else is clamped to 0-40px.
            cornerRadius: normalizeCornerRadius(rawSettings.cornerRadius),
            // Grain / Transparency (Settings > Appearance): explicit values
            // are clamped to 0-100%; missing keys migrate from legacy
            // picker-only tuning or adopt the tuned defaults.
            grainIntensity: canonicalAppearance.grainIntensity,
            transparency: canonicalAppearance.transparency,
            // Notebook / Field Journal UI (Settings > Appearance > Experimental):
            // a strict boolean, missing or malformed values fall back to off.
            experimentalJournalUi: rawSettings.experimentalJournalUi === true,
            // Seasonal stickers (experimental journal skin): strict value,
            // missing or malformed values fall back to 'auto' (by month).
            journalStickers: normalizeJournalStickers(rawSettings.journalStickers),
            // Liquid Glass tuning: clamp to valid ranges, fill missing fields
            // with the defaults so older profiles keep the reference look.
            liquidGlass: normalizeLiquidGlassTuning(rawSettings.liquidGlass),
            homeWallpaper: normalizedWallpaper,
            savedWallpapers: normalizedSaved,
            // First-run onboarding: only an explicit false (fresh profile or
            // Settings replay) shows the wizard. Older stores without the key
            // already belong to set-up users, so they normalize to true.
            firstRunCompleted: rawSettings.firstRunCompleted !== false,
            // First-run welcome tour: explicit false shows it once. A legacy
            // profile without the key already belongs to returning users,
            // unless it is still in first-run setup (then the tour follows).
            onboardingCompleted:
              typeof rawSettings.onboardingCompleted === 'boolean'
                ? rawSettings.onboardingCompleted
                : rawSettings.firstRunCompleted !== false,
            // Reduced Transparency: manual opt-in; OS preference is handled live
            // in the renderer independently of this setting.
            reducedTransparency: rawSettings.reducedTransparency === true,
            // Idle tab sleeping: only Off/15m/30m/1h are valid; legacy values
            // (e.g. the old 45 second default) migrate to the 30-minute default.
            sleepAfterSeconds: normalizeTabSleepSeconds(rawSettings.sleepAfterSeconds),
            maxAwakeTabs: normalizeMaxAwakeTabs(rawSettings.maxAwakeTabs),
            // Automatic update checks default on unless stored false.
            updateChecksEnabled: rawSettings.updateChecksEnabled !== false,
            // Widevine opt-in dismissals: exact hostnames only; junk becomes [].
            drmOptInDismissedHosts: normalizeDismissedHosts(rawSettings.drmOptInDismissedHosts),
            // Never-save origins: corrupt/malformed input becomes an empty list.
            vaultNeverSaveOrigins: normalizeNeverSaveOrigins(
              rawSettings.vaultNeverSaveOrigins
            )
          }
        }
        return this.data
      } catch (err) {
        console.warn('[Store] Failed to parse store.json, resetting:', err)
      }
    }
    this.data = createInitialStore()
    this.saveImmediate()
    return this.data
  }

  get(): PersistedStore {
    return this.load()
  }

  scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveImmediate()
    }, SAVE_DEBOUNCE_MS)
  }

  /**
   * Trims the persisted lists to their caps. Keeps the newest entries (both
   * lists are ordered newest-first) and only touches the data when over cap.
   */
  private enforceCaps(): void {
    const data = this.data
    if (!data) return
    if (data.history.length > MAX_HISTORY_ENTRIES) data.history.length = MAX_HISTORY_ENTRIES
    if (data.downloads.length > MAX_DOWNLOAD_ENTRIES) {
      data.downloads = capDownloadsKeepingHandedOff(data.downloads, MAX_DOWNLOAD_ENTRIES)
    }
    const never = data.settings.vaultNeverSaveOrigins
    if (!Array.isArray(never)) {
      data.settings.vaultNeverSaveOrigins = []
    } else {
      const normalized = normalizeNeverSaveOrigins(never)
      if (normalized.length > VAULT_NEVER_SAVE_MAX) normalized.splice(0, normalized.length - VAULT_NEVER_SAVE_MAX)
      if (
        normalized.length !== never.length ||
        normalized.some((value, index) => value !== never[index])
      ) {
        data.settings.vaultNeverSaveOrigins = normalized
      }
    }
  }

  // --- Never-save origins (plaintext local metadata, atomic writes) ---------

  getVaultNeverSaveOrigins(): string[] {
    const list = this.load().settings.vaultNeverSaveOrigins
    return normalizeNeverSaveOrigins(list)
  }

  addVaultNeverSaveOrigin(originInput: unknown): string[] {
    const settings = this.load().settings
    const next = addNeverSaveOrigin(settings.vaultNeverSaveOrigins, originInput)
    settings.vaultNeverSaveOrigins = next
    this.saveImmediate()
    return next.slice()
  }

  removeVaultNeverSaveOrigin(originInput: unknown): string[] {
    const settings = this.load().settings
    const next = removeNeverSaveOrigin(settings.vaultNeverSaveOrigins, originInput)
    if (next.length !== normalizeNeverSaveOrigins(settings.vaultNeverSaveOrigins).length) {
      settings.vaultNeverSaveOrigins = next
      this.saveImmediate()
    }
    return next.slice()
  }

  /**
   * Atomic, compact save: write the full store to store.json.tmp, keep the
   * previous good file as a single store.json.bak, then rename the temp file
   * over store.json. A crash mid-write can therefore never truncate the
   * profile; at worst the previous save is what survives.
   */
  saveImmediate(): void {
    if (!this.data) return
    const filePath = this.getFilePath()
    const tmpPath = `${filePath}.tmp`
    const bakPath = `${filePath}.bak`
    try {
      this.enforceCaps()
      writeFileSync(tmpPath, JSON.stringify(this.data), 'utf-8')
      try {
        if (existsSync(filePath)) copyFileSync(filePath, bakPath)
      } catch (bakErr) {
        // A failed backup must never block saving the live store.
        console.warn('[Store] Backup failed:', bakErr)
      }
      renameSync(tmpPath, filePath)
    } catch (err) {
      console.error('[Store] Save failed:', err)
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath)
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

export const storeManager = new StoreManager()
