import { THEME_PRESETS, buildThemeGradient, contrastForUiMode, normalizeGlassStyle } from './themes.ts'
import { clampAccentForContrast } from './themeTokens.ts'
import { normalizeDohServer } from './dns.ts'
import { normalizeSearchTemplate } from './browserImport.ts'
import type { BrowserImportFeatureId, BrowserImportProfile } from './browserImport.ts'
import type {
  BrowserSettings,
  DnsMode,
  DnsProviderId,
  EdgeToEdgeMode,
  FingerprintProtectionMode,
  SpaceIsolation,
  SpaceTheme
} from './types'

/**
 * First-run onboarding (Prompt 7): pure gating, finish/skip defaults, browser
 * detection candidates and the Netscape bookmarks HTML parser. Kept free of
 * Electron/Node imports so it runs in the renderer, main process and unit tests.
 */

// Six setup steps. Welcome (index 0) is the animated hero without the setup
// shell; the step pills, step numbers and footer cover the shell steps that
// follow it. `label` is the short pill text, `title` the step description.
export const ONBOARDING_STEPS = [
  { id: 'welcome', label: 'Welcome', title: 'Welcome' },
  { id: 'import', label: 'Import', title: 'Import data' },
  { id: 'layout', label: 'Layout', title: 'Layout and navigation' },
  { id: 'privacy', label: 'Privacy', title: 'Privacy and Spaces' },
  { id: 'polish', label: 'Polish', title: 'Polish your look' },
  { id: 'done', label: 'Done', title: 'Done' }
] as const

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number]['id']

/**
 * The wizard is shown only for a fresh profile, whose store defaults
 * `firstRunCompleted` to false. Profiles migrated from older builds omit the
 * key and are normalized to `true` on load, so they never see the wizard.
 * Replay from Settings sets it back to false explicitly.
 */
export function shouldShowFirstRun(
  settings: Pick<BrowserSettings, 'firstRunCompleted'> | null | undefined
): boolean {
  return settings?.firstRunCompleted === false
}

/**
 * Lightweight 3-card welcome tour shown once after first-run setup finishes
 * (firstRunCompleted === true) until the user skips or finishes it
 * (onboardingCompleted === true). Legacy profiles without the key are
 * normalized to true on load, so returning users never see it.
 */
export interface WelcomeTourCard {
  id: 'spaces' | 'privacy' | 'personalize'
  eyebrow: string
  title: string
  body: string
  points: readonly string[]
}

export const WELCOME_TOUR_CARDS: readonly WelcomeTourCard[] = [
  {
    id: 'spaces',
    eyebrow: 'Spaces & Sidebar',
    title: 'Your workspaces, one sidebar',
    body: 'Keep separate Spaces for work, study and downtime, each with its own tabs and look.',
    points: [
      'Workspace tabs with Favorites, Pinned folders and Today tabs',
      'Split View puts two pages side by side',
      'Peek previews links without leaving the current page'
    ]
  },
  {
    id: 'privacy',
    eyebrow: 'Privacy by Default',
    title: 'Nothing leaves your machine',
    body: 'Lenore blocks trackers out of the box and keeps your browsing data local.',
    points: [
      'Built-in uBlock Origin and native Shields blocker',
      'Fingerprinting, third-party cookie and WebRTC leak protection',
      'History, tabs and settings stay local-only'
    ]
  },
  {
    id: 'personalize',
    eyebrow: 'Make It Yours',
    title: 'Tune the look and lock it down',
    body: 'Shape every surface to taste, then keep secrets in an encrypted vault.',
    points: [
      'Theme Studio with per-Space colors and wallpapers',
      'Liquid Glass and grain controls for the chrome',
      'Local encrypted Vault for passwords and notes'
    ]
  }
]

export function shouldShowWelcomeTour(
  settings:
    | Pick<BrowserSettings, 'firstRunCompleted' | 'onboardingCompleted'>
    | null
    | undefined
): boolean {
  return (
    settings?.firstRunCompleted === true &&
    settings?.onboardingCompleted === false
  )
}

// ---------------------------------------------------------------------------
// Supported browsers (install detection probes standard executable paths;
// profile discovery happens read-only in main for the Import step)
// ---------------------------------------------------------------------------

export type OnboardingBrowserId = 'chrome' | 'brave' | 'edge' | 'firefox' | 'zen' | 'arc'

export interface OnboardingBrowser {
  id: OnboardingBrowserId
  name: string
}

export const ONBOARDING_BROWSERS: readonly OnboardingBrowser[] = [
  { id: 'chrome', name: 'Google Chrome' },
  { id: 'brave', name: 'Brave' },
  { id: 'edge', name: 'Microsoft Edge' },
  { id: 'firefox', name: 'Firefox' },
  { id: 'zen', name: 'Zen Browser' },
  { id: 'arc', name: 'Arc' }
]

export interface OnboardingBrowserInfo extends OnboardingBrowser {
  detected: boolean
  /** Read-only profile discovery result. Empty when no profile was found. */
  profiles: BrowserImportProfile[]
}

// Browser-profile import offers real read-only data only: bookmarks, settings
// (search engine + startup pages) and extensions. History, passwords and
// cookies are never offered or read.
export type OnboardingImportKind = BrowserImportFeatureId

export const ONBOARDING_IMPORT_KINDS: readonly {
  id: OnboardingImportKind
  label: string
}[] = [
  { id: 'bookmarks', label: 'Bookmarks' },
  { id: 'settings', label: 'Settings' },
  { id: 'extensions', label: 'Extensions' }
]

/** Standard install locations for the browser executable (never profile dirs). */
export function browserInstallCandidates(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
  home: string
): Record<OnboardingBrowserId, string[]> {
  const win = platform === 'win32'
  const mac = platform === 'darwin'
  const joinWin = (...parts: string[]): string => parts.filter(Boolean).join('\\')
  const joinPosix = (...parts: string[]): string => parts.filter(Boolean).join('/')
  if (win) {
    const pf = env.ProgramFiles || 'C:\\Program Files'
    const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const local = env.LOCALAPPDATA || joinWin(home, 'AppData', 'Local')
    return {
      chrome: [
        joinWin(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        joinWin(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        joinWin(local, 'Google', 'Chrome', 'Application', 'chrome.exe')
      ],
      brave: [
        joinWin(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        joinWin(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        joinWin(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
      ],
      edge: [
        joinWin(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        joinWin(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        joinWin(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
      ],
      firefox: [
        joinWin(pf, 'Mozilla Firefox', 'firefox.exe'),
        joinWin(pf86, 'Mozilla Firefox', 'firefox.exe'),
        joinWin(local, 'Mozilla Firefox', 'firefox.exe')
      ],
      zen: [
        joinWin(pf, 'Zen Browser', 'zen.exe'),
        joinWin(pf, 'Zen', 'zen.exe'),
        joinWin(local, 'Zen', 'zen.exe'),
        joinWin(local, 'Zen Browser', 'zen.exe')
      ],
      arc: [
        joinWin(local, 'Programs', 'Arc', 'Arc.exe'),
        joinWin(local, 'Arc', 'Arc.exe'),
        joinWin(pf, 'Arc', 'Arc.exe')
      ]
    }
  }
  if (mac) {
    const apps = '/Applications'
    const userApps = joinPosix(home, 'Applications')
    const app = (name: string, exe: string): string[] => [
      apps + '/' + name + '.app/Contents/MacOS/' + exe,
      userApps + '/' + name + '.app/Contents/MacOS/' + exe
    ]
    return {
      chrome: app('Google Chrome', 'Google Chrome'),
      brave: app('Brave Browser', 'Brave Browser'),
      edge: app('Microsoft Edge', 'Microsoft Edge'),
      firefox: app('Firefox', 'firefox'),
      zen: [...app('Zen Browser', 'zen'), ...app('Zen', 'zen')],
      arc: app('Arc', 'Arc')
    }
  }
  return {
    chrome: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/local/bin/google-chrome'],
    brave: ['/usr/bin/brave-browser', '/usr/bin/brave-browser-stable', '/usr/local/bin/brave-browser'],
    edge: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/usr/local/bin/microsoft-edge'],
    firefox: ['/usr/bin/firefox', '/usr/local/bin/firefox'],
    zen: ['/usr/bin/zen-browser', '/usr/bin/zen', '/usr/local/bin/zen-browser'],
    arc: []
  }
}

/**
 * Lists every supported browser, marking which ones have an installed
 * executable. The injectable `exists` keeps tests hermetic; main passes a
 * stat-only check against the executable paths above.
 */
export function detectBrowsers(
  exists: (path: string) => boolean,
  platform: NodeJS.Platform = 'win32',
  env: Record<string, string | undefined> = {},
  home = ''
): OnboardingBrowserInfo[] {
  const candidates = browserInstallCandidates(platform, env, home)
  return ONBOARDING_BROWSERS.map((browser) => {
    let detected = false
    for (const candidate of candidates[browser.id]) {
      try {
        if (candidate && exists(candidate)) {
          detected = true
          break
        }
      } catch {
        // A stat failure is simply "not detected"; never crash the wizard.
      }
    }
    return { ...browser, detected, profiles: [] }
  })
}

// ---------------------------------------------------------------------------
// Finish / skip plan
// ---------------------------------------------------------------------------

export interface OnboardingFinishPayload {
  skipped?: boolean
  fingerprintMode?: FingerprintProtectionMode
  drmPlayback?: boolean
  themePresetId?: string
  themeToneMode?: 'light' | 'dark'
  themeAccent?: string
  tabLayout?: BrowserSettings['tabLayout']
  edgeToEdge?: EdgeToEdgeMode
  searchEngineUrl?: string
  spaceIsolation?: SpaceIsolation
  shieldsEnabled?: boolean
  shieldsHttpsUpgrade?: boolean
  shieldsBlockFingerprinting?: boolean
  enableUblockOrigin?: boolean
  enableNativeBlocker?: boolean
  dnsMode?: DnsMode
  dnsProvider?: DnsProviderId
  dnsCustomServer?: string
}

export interface OnboardingPlan {
  skipped: boolean
  fingerprintMode: FingerprintProtectionMode
  drmPlayback: boolean
  /** Settings keys persisted on finish/skip. `firstRunCompleted` is always true. */
  settingsPatch: Partial<BrowserSettings>
  /** Theme to apply to the active Space, or null to leave it untouched. */
  theme: SpaceTheme | null
  /** Storage lifetime to apply to the active Space, or null to leave it untouched. */
  spaceIsolation: SpaceIsolation | null
}

export function normalizeOnboardingFingerprintMode(value: unknown): FingerprintProtectionMode {
  return value === 'extreme' ? 'extreme' : 'standard'
}

function isRealThemePreset(theme: SpaceTheme): boolean {
  return theme.id !== 'wallpaper' && theme.id !== 'wallpaper-tint'
}

/**
 * Turns an untrusted finish/skip payload into validated settings and theme.
 * Anything malformed falls back to the safe defaults (Standard fingerprinting,
 * DRM off); `skipped: true` always forces those defaults regardless of the
 * other fields and leaves the current theme alone.
 */
const HEX_ACCENT_RE = /^#[0-9a-fA-F]{6}$/
const ONBOARDING_BOOLEAN_SETTING_KEYS = [
  'shieldsEnabled',
  'shieldsHttpsUpgrade',
  'shieldsBlockFingerprinting',
  'enableUblockOrigin',
  'enableNativeBlocker'
] as const
const ONBOARDING_DNS_PROVIDERS: readonly DnsProviderId[] = [
  'cloudflare',
  'quad9',
  'adguard',
  'custom'
]

export function resolveOnboardingPlan(raw: unknown): OnboardingPlan {
  const input =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  const skipped = input.skipped === true
  const fingerprintMode: FingerprintProtectionMode = skipped
    ? 'standard'
    : normalizeOnboardingFingerprintMode(input.fingerprintMode)
  const drmPlayback = skipped ? false : input.drmPlayback === true
  const settingsPatch: Partial<BrowserSettings> = {
    firstRunCompleted: true,
    shieldsFingerprintMode: fingerprintMode,
    drmPlayback
  }
  let theme: SpaceTheme | null = null
  let spaceIsolation: SpaceIsolation | null = null

  if (!skipped) {
    // Layout: only exact supported values are persisted.
    if (
      input.tabLayout === 'sidebar' ||
      input.tabLayout === 'topbar' ||
      input.tabLayout === 'notch'
    ) {
      settingsPatch.tabLayout = input.tabLayout
    }
    if (
      input.edgeToEdge === 'off' ||
      input.edgeToEdge === 'hide-sidebar' ||
      input.edgeToEdge === 'hide-toolbar' ||
      input.edgeToEdge === 'hide-both'
    ) {
      settingsPatch.edgeToEdge = input.edgeToEdge
    }
    const searchEngineUrl = normalizeSearchTemplate(input.searchEngineUrl)
    if (searchEngineUrl) settingsPatch.searchEngineUrl = searchEngineUrl

    // Privacy: boolean switches are honoured only when they are real booleans.
    for (const key of ONBOARDING_BOOLEAN_SETTING_KEYS) {
      if (typeof input[key] === 'boolean') settingsPatch[key] = input[key]
    }
    if (input.spaceIsolation === 'persistent' || input.spaceIsolation === 'ephemeral') {
      spaceIsolation = input.spaceIsolation
    }

    // Secure DNS: custom servers must be valid https:// DoH URLs. A custom
    // provider without a valid server is dropped rather than saved broken.
    if (input.dnsMode === 'system' || input.dnsMode === 'secure') {
      settingsPatch.dnsMode = input.dnsMode
    }
    const customServer = normalizeDohServer(input.dnsCustomServer)
    const requestedProvider = ONBOARDING_DNS_PROVIDERS.includes(input.dnsProvider as DnsProviderId)
      ? (input.dnsProvider as DnsProviderId)
      : null
    if (requestedProvider === 'custom') {
      if (customServer) settingsPatch.dnsProvider = 'custom'
    } else if (requestedProvider) {
      settingsPatch.dnsProvider = requestedProvider
    }
    if (customServer) settingsPatch.dnsCustomServer = customServer

    if (typeof input.themePresetId === 'string') {
      const preset = THEME_PRESETS.find(
        (item) => item.id === input.themePresetId && isRealThemePreset(item)
      )
      if (preset) {
        // Setup picks a preset palette plus Light/Dark tone and an accent. Any
        // glassStyle sent in the payload is ignored: the engine keeps the
        // Space's existing glass finish when applying the theme.
        const presetTone: 'light' | 'dark' =
          preset.toneMode === 'light' ? 'light' : 'dark'
        const toneMode: 'light' | 'dark' =
          input.themeToneMode === 'light' || input.themeToneMode === 'dark'
            ? input.themeToneMode
            : presetTone
        const contrast = contrastForUiMode(toneMode)
        const rawAccent =
          typeof input.themeAccent === 'string' && HEX_ACCENT_RE.test(input.themeAccent)
            ? input.themeAccent
            : preset.accent
        theme = {
          ...preset,
          toneMode,
          contrast,
          accent: clampAccentForContrast(rawAccent, contrast)
        }
      }
    }
  }
  return { skipped, fingerprintMode, drmPlayback, settingsPatch, theme, spaceIsolation }
}

export interface OnboardingFinishResult {
  ok: boolean
  skipped: boolean
  themeApplied: boolean
}

// ---------------------------------------------------------------------------
// Theme quick-pick metadata
// ---------------------------------------------------------------------------

export const ONBOARDING_LOOK_PRESET_IDS = [
  'lenore-dark',
  'lenore-pure-black',
  'lenore-nebula',
  'lenore-twilight',
  'lenore-ocean',
  'lenore-mint',
  'lenore-sunset',
  'lenore-light',
  // Light UI presets: dark ink on pale glass, matching Theme Studio's Tone > Light.
  'lenore-arabica-crema',
  'lenore-eucalyptus-plaster',
  'lenore-dusty-rose-taupe'
] as const

export const ONBOARDING_DEFAULT_THEME_ID = 'lenore-dark'

// Curated accent swatches offered on the Polish step. Kept as raw hex values
// and clamped for contrast against the chosen Light/Dark tone when shown or
// applied, matching Theme Studio.
export const ONBOARDING_ACCENT_SWATCHES: readonly { name: string; hex: string }[] = [
  { name: 'Coral', hex: '#e08a80' },
  { name: 'Amber', hex: '#dfbb82' },
  { name: 'Sage', hex: '#93c4a0' },
  { name: 'Sky', hex: '#7dd3fc' },
  { name: 'Violet', hex: '#a78bfa' },
  { name: 'Rose', hex: '#f9a8d4' },
  { name: 'Teal', hex: '#4fb3a5' },
  { name: 'Sand', hex: '#d9c7a3' }
]

export interface OnboardingLookPreset {
  id: string
  name: string
  gradient: string
  accent: string
  toneMode: SpaceTheme['toneMode']
  /**
   * Three ambient wash colours derived from the preset's palette, used by the
   * setup backdrop so previewing a palette subtly shifts the nebula tint.
   */
  ambient: [string, string, string]
}

const AMBIENT_BASE: readonly [string, string, string] = ['#8b5cf6', '#4f6df5', '#3f8f9e']

function parseHexColor(raw: unknown): [number, number, number] | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return null
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16)
  ]
}

/** Mixes two hex colours (fraction 0..1 toward `to`) and returns #rrggbb. */
export function mixHexColors(from: string, to: string, fraction: number): string {
  const a = parseHexColor(from)
  const b = parseHexColor(to)
  if (!a || !b) return to
  const t = Math.max(0, Math.min(1, fraction))
  const channel = (i: number): string =>
    Math.round(a[i] + (b[i] - a[i]) * t)
      .toString(16)
      .padStart(2, '0')
  return '#' + channel(0) + channel(1) + channel(2)
}

function presetAmbient(colors: readonly string[] | undefined): [string, string, string] {
  const source = colors && colors.length > 0 ? colors : ['#181725']
  const pick = (index: number): string => source[Math.min(index, source.length - 1)] || '#181725'
  const strengths: [number, number, number] = [0.55, 0.5, 0.45]
  return [0, 1, 2].map((i) =>
    mixHexColors(pick(i), AMBIENT_BASE[i], strengths[i])
  ) as [string, string, string]
}

export const ONBOARDING_LOOK_PRESETS: readonly OnboardingLookPreset[] = ONBOARDING_LOOK_PRESET_IDS.map(
  (id) => {
    const preset = THEME_PRESETS.find((item) => item.id === id) || THEME_PRESETS[0]
    return {
      id: preset.id,
      name: preset.name,
      gradient: buildThemeGradient({ ...preset, glassStyle: normalizeGlassStyle(preset.glassStyle) }),
      accent: preset.accent || '#c9c9d2',
      toneMode: preset.toneMode,
      ambient: presetAmbient(preset.colors)
    }
  }
)

// ---------------------------------------------------------------------------
// Netscape bookmarks HTML import (Chrome / Brave / Edge / Firefox exports)
// ---------------------------------------------------------------------------

export const MAX_BOOKMARKS_HTML_BYTES = 16 * 1024 * 1024
export const MAX_BOOKMARKS_HTML_CHARS = 20_000_000
export const MAX_IMPORTED_BOOKMARKS = 5000
export const MAX_BOOKMARK_URL_LENGTH = 2048
export const MAX_BOOKMARK_TITLE_LENGTH = 300

export interface ImportedBookmark {
  url: string
  title: string
}

export interface ParsedBookmarksHtml {
  bookmarks: ImportedBookmark[]
  folders: number
  skipped: number
  truncated: boolean
}

export interface BookmarksHtmlImportResult {
  ok: boolean
  added: number
  skipped: number
  folders: number
  message: string
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201C',
  rdquo: '\u201D',
  copy: '\u00A9',
  reg: '\u00AE',
  trade: '\u2122'
}

/** Decodes named + numeric HTML entities without trusting the input. */
export function decodeHtmlEntities(input: string): string {
  if (!input || input.indexOf('&') < 0) return input || ''
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, body: string) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X'
      const code = Number(hex ? '0x' + body.slice(2) : body.slice(1))
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match
      // Avoid lone surrogates producing invalid strings.
      if (code >= 0xd800 && code <= 0xdfff) return match
      try {
        return String.fromCodePoint(code)
      } catch {
        return match
      }
    }
    const named = NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()]
    return named === undefined ? match : named
  })
}

function cleanAnchorTitle(raw: string, fallback: string): string {
  const stripped = String(raw || '')
    .replace(/<[^>]*>/g, ' ')
  const decoded = decodeHtmlEntities(stripped)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const title = decoded || fallback
  return title.length > MAX_BOOKMARK_TITLE_LENGTH
    ? title.slice(0, MAX_BOOKMARK_TITLE_LENGTH).trim()
    : title
}

/** Returns a safe http(s) URL string, or null for anything else. */
export function normalizeBookmarkImportUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const decoded = decodeHtmlEntities(raw).trim()
  if (!decoded || decoded.length > MAX_BOOKMARK_URL_LENGTH) return null
  if (/[\u0000-\u001f\u007f]/.test(decoded)) return null
  let parsed: URL
  try {
    parsed = new URL(decoded)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (!parsed.hostname) return null
  return decoded
}

/**
 * Parses a Netscape Bookmark File (`<!DOCTYPE NETSCAPE-Bookmark-file-1>`):
 * Chrome, Brave, Edge and Firefox all export this HTML shape. Only http(s)
 * anchors are kept; folder headings are counted; malformed, duplicate and
 * unsafe entries are skipped without throwing.
 */
export function parseBookmarksHtml(
  html: unknown,
  options: { maxBookmarks?: number } = {}
): ParsedBookmarksHtml {
  const empty: ParsedBookmarksHtml = { bookmarks: [], folders: 0, skipped: 0, truncated: false }
  if (typeof html !== 'string' || html.length === 0) return empty
  const maxBookmarks =
    typeof options.maxBookmarks === 'number' && Number.isFinite(options.maxBookmarks)
      ? Math.max(0, Math.min(MAX_IMPORTED_BOOKMARKS, Math.floor(options.maxBookmarks)))
      : MAX_IMPORTED_BOOKMARKS
  let source = html
  let truncated = false
  if (source.length > MAX_BOOKMARKS_HTML_CHARS) {
    source = source.slice(0, MAX_BOOKMARKS_HTML_CHARS)
    truncated = true
  }

  const folders = (source.match(/<h3\b[^>]*>[\s\S]*?<\/h3\s*>/gi) || []).length
  const bookmarks: ImportedBookmark[] = []
  const seen = new Set<string>()
  let skipped = 0
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi
  let match: RegExpExecArray | null
  while ((match = anchorRe.exec(source)) !== null) {
    const attrs = match[1] || ''
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs)
    const rawHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '') : ''
    const url = normalizeBookmarkImportUrl(rawHref)
    if (!url) {
      skipped += 1
      continue
    }
    if (seen.has(url)) {
      skipped += 1
      continue
    }
    if (bookmarks.length >= maxBookmarks) {
      truncated = true
      break
    }
    seen.add(url)
    bookmarks.push({ url, title: cleanAnchorTitle(match[2] || '', url) })
  }
  return { bookmarks, folders, skipped, truncated }
}

/** Formats the user-facing import summary shown in the wizard. */
export function formatBookmarksImportMessage(result: Omit<BookmarksHtmlImportResult, 'message'>): string {
  const plural = (n: number, one: string, many = one + 's'): string => n + ' ' + (n === 1 ? one : many)
  if (result.added === 0) {
    return result.skipped > 0
      ? 'No bookmarks were added. ' + plural(result.skipped, 'entry', 'entries') + ' skipped (already saved or not a web link).'
      : 'No bookmarks were found in that HTML file.'
  }
  const parts = ['Imported ' + plural(result.added, 'bookmark')]
  if (result.folders > 0) parts.push('from ' + plural(result.folders, 'folder'))
  if (result.skipped > 0) parts.push('(' + result.skipped + ' skipped)')
  return parts.join(' ') + '.'
}
