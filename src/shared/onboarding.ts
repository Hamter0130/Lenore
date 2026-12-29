import { THEME_PRESETS, buildThemeGradient, normalizeGlassStyle } from './themes.ts'
import {
  DEFAULT_PLATFORM_STYLE,
  normalizePlatformStyle,
  type PlatformStyleId
} from './platformStyle.ts'
import type {
  BrowserSettings,
  FingerprintProtectionMode,
  GlassStyle,
  SpaceTheme
} from './types'

/**
 * First-run onboarding (Prompt 7): pure gating, finish/skip defaults, browser
 * detection candidates and the Netscape bookmarks HTML parser. Kept free of
 * Electron/Node imports so it runs in the renderer, main process and unit tests.
 */

// The welcome hero (animated logo -> LENORE -> "Surf in Style.") plays before
// these steps; the step pills, step numbers and footer count cover the setup
// shell only.
export const ONBOARDING_STEPS = [
  { id: 'import', label: 'Import' },
  { id: 'os', label: 'System' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'look', label: 'Look' }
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

// ---------------------------------------------------------------------------
// Supported browsers (detection is install-path existence only, never profiles)
// ---------------------------------------------------------------------------

export type OnboardingBrowserId = 'chrome' | 'brave' | 'edge' | 'firefox' | 'zen'

export interface OnboardingBrowser {
  id: OnboardingBrowserId
  name: string
}

export const ONBOARDING_BROWSERS: readonly OnboardingBrowser[] = [
  { id: 'chrome', name: 'Google Chrome' },
  { id: 'brave', name: 'Brave' },
  { id: 'edge', name: 'Microsoft Edge' },
  { id: 'firefox', name: 'Firefox' },
  { id: 'zen', name: 'Zen Browser' }
]

export interface OnboardingBrowserInfo extends OnboardingBrowser {
  detected: boolean
}

// Only real, file-picked importers exist here: no profile scraping and no
// placeholder History / Passwords entries.
export type OnboardingImportKind = 'bookmarks' | 'arc'

export const ONBOARDING_IMPORT_KINDS: readonly {
  id: OnboardingImportKind
  label: string
}[] = [
  { id: 'bookmarks', label: 'Bookmarks HTML' },
  { id: 'arc', label: 'Arc sidebar export' }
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
      zen: [...app('Zen Browser', 'zen'), ...app('Zen', 'zen')]
    }
  }
  return {
    chrome: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/local/bin/google-chrome'],
    brave: ['/usr/bin/brave-browser', '/usr/bin/brave-browser-stable', '/usr/local/bin/brave-browser'],
    edge: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/usr/local/bin/microsoft-edge'],
    firefox: ['/usr/bin/firefox', '/usr/local/bin/firefox'],
    zen: ['/usr/bin/zen-browser', '/usr/bin/zen', '/usr/local/bin/zen-browser']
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
    return { ...browser, detected }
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
  glassStyle?: GlassStyle
  platformStyle?: PlatformStyleId
}

export interface OnboardingPlan {
  skipped: boolean
  fingerprintMode: FingerprintProtectionMode
  drmPlayback: boolean
  platformStyle: PlatformStyleId
  /** Settings keys persisted on finish/skip. `firstRunCompleted` is always true. */
  settingsPatch: Partial<BrowserSettings>
  /** Theme to apply to the active Space, or null to leave it untouched. */
  theme: SpaceTheme | null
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
  const platformStyle: PlatformStyleId = skipped
    ? DEFAULT_PLATFORM_STYLE
    : normalizePlatformStyle(input.platformStyle)
  const settingsPatch: Partial<BrowserSettings> = {
    firstRunCompleted: true,
    shieldsFingerprintMode: fingerprintMode,
    drmPlayback
  }
  // Skipping leaves the host-derived OS style already stored on the profile
  // untouched; finishing persists the explicit (validated) choice.
  if (!skipped) settingsPatch.platformStyle = platformStyle
  let theme: SpaceTheme | null = null
  if (!skipped && typeof input.themePresetId === 'string') {
    const preset = THEME_PRESETS.find(
      (item) => item.id === input.themePresetId && isRealThemePreset(item)
    )
    if (preset) {
      theme = {
        ...preset,
        glassStyle: normalizeGlassStyle(input.glassStyle ?? preset.glassStyle)
      }
    }
  }
  return { skipped, fingerprintMode, drmPlayback, platformStyle, settingsPatch, theme }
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
  'lenore-light'
] as const

export const ONBOARDING_DEFAULT_THEME_ID = 'lenore-dark'

export interface OnboardingLookPreset {
  id: string
  name: string
  gradient: string
  accent: string
  toneMode: SpaceTheme['toneMode']
}

export const ONBOARDING_LOOK_PRESETS: readonly OnboardingLookPreset[] = ONBOARDING_LOOK_PRESET_IDS.map(
  (id) => {
    const preset = THEME_PRESETS.find((item) => item.id === id) || THEME_PRESETS[0]
    return {
      id: preset.id,
      name: preset.name,
      gradient: buildThemeGradient({ ...preset, glassStyle: normalizeGlassStyle(preset.glassStyle) }),
      accent: preset.accent || '#c9c9d2',
      toneMode: preset.toneMode
    }
  }
)

export const ONBOARDING_GLASS_STYLES: readonly { value: GlassStyle; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'acrylic', label: 'Acrylic' },
  { value: 'frosted', label: 'Frosted' },
  { value: 'liquid-glass', label: 'Liquid Glass' }
]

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
