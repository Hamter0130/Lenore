import type { OnboardingBrowserId } from './onboarding.ts'

/**
 * Read-only browser profile import: pure parsers for the profile files Lenore
 * is allowed to read (bookmarks, settings, extension manifests) and the shared
 * shapes exchanged between main and the setup wizard.
 *
 * Privacy/footprint contract:
 *  - Only bookmark files, preference files, extension folders and Arc's
 *    StorableSidebar.json are read. History, passwords, cookies and web-data
 *    databases are never opened, listed or parsed.
 *  - Nothing here writes to another browser's profile. The main process only
 *    copies extension folders into Lenore's own data directory.
 */

export const MAX_BROWSER_IMPORT_BOOKMARKS = 5000
export const MAX_BROWSER_IMPORT_URL_LENGTH = 2048
export const MAX_BROWSER_IMPORT_TITLE_LENGTH = 300
export const MAX_MOZ_LZ4_BYTES = 64 * 1024 * 1024

export type BrowserImportFeatureId = 'bookmarks' | 'settings' | 'extensions'

export const BROWSER_IMPORT_FEATURES: readonly {
  id: BrowserImportFeatureId
  label: string
  description: string
}[] = [
  { id: 'bookmarks', label: 'Bookmarks', description: 'Bookmarked web links' },
  { id: 'settings', label: 'Settings', description: 'Search engine and startup pages' },
  { id: 'extensions', label: 'Extensions', description: 'Installed extension folders' }
]

export interface BrowserImportBookmark {
  url: string
  title: string
}

export interface BrowserImportSettings {
  startupBehavior?: 'continue' | 'newtab' | 'urls'
  startupUrls?: string[]
  searchEngineUrl?: string
}

export interface BrowserProfileFeatures {
  /** Number of importable http(s) bookmarks found in the profile. */
  bookmarks: number
  /** Whether a readable preferences file with settings exists. */
  settings: boolean
  /** Number of installed extension folders found in the profile. */
  extensions: number
}

export type BrowserBookmarksStatus = 'ok' | 'empty' | 'missing' | 'unreadable'

export interface BrowserImportProfile {
  id: string
  name: string
  features: BrowserProfileFeatures
  /**
   * State of the profile's bookmark store, so the setup UI can explain why
   * there is nothing to import instead of showing a bare "None found".
   */
  bookmarksStatus?: BrowserBookmarksStatus
  /** Arc only: Spaces found in this profile's StorableSidebar.json. */
  arcSpaces?: number
}

/** Human-readable bookmark count/reason for the Import panel. */
export function describeBrowserBookmarksStatus(
  profile: Pick<BrowserImportProfile, 'features' | 'bookmarksStatus'>
): string {
  if (profile.features.bookmarks > 0) return `${profile.features.bookmarks} found`
  switch (profile.bookmarksStatus) {
    case 'empty':
      return 'No bookmarks saved yet'
    case 'missing':
      return 'No bookmarks file in this profile'
    case 'unreadable':
      return "Bookmarks file couldn't be read"
    default:
      return 'None found'
  }
}

/** Payload sent from the wizard over the frozen onboarding channel. */
export interface BrowserImportSelection {
  browserId: OnboardingBrowserId
  profileId: string
  bookmarks: boolean
  settings: boolean
  extensions: boolean
  /**
   * Arc only: bring over Spaces, folders and pinned tabs from the profile's
   * StorableSidebar.json. Defaults to true when omitted for compatibility.
   */
  arcSidebar?: boolean
}

export interface BrowserImportResult {
  ok: boolean
  message: string
  bookmarksAdded?: number
  settingsApplied?: number
  extensionsImported?: number
  arcSpaces?: number
  arcFolders?: number
  arcPinnedTabs?: number
  warnings?: string[]
}

const TITLE_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g

/** Only http(s) URLs with a hostname are importable. */
export function normalizeBrowserImportUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_BROWSER_IMPORT_URL_LENGTH) return null
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!parsed.hostname) return null
    return trimmed
  } catch {
    return null
  }
}

function cleanTitle(raw: unknown, fallback: string): string {
  const value =
    typeof raw === 'string'
      ? raw.replace(TITLE_CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim()
      : ''
  const title = value || fallback
  return title.length > MAX_BROWSER_IMPORT_TITLE_LENGTH
    ? title.slice(0, MAX_BROWSER_IMPORT_TITLE_LENGTH).trim()
    : title
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

// ---------------------------------------------------------------------------
// Chromium profile files (Chrome, Brave, Edge, Arc)
// ---------------------------------------------------------------------------

interface ChromiumBookmarkNode {
  type?: unknown
  name?: unknown
  url?: unknown
  children?: unknown
}

function collectChromiumBookmarkNodes(
  rawNodes: unknown,
  out: BrowserImportBookmark[],
  seen: Set<string>,
  depth: number
): void {
  if (!Array.isArray(rawNodes) || depth > 64) return
  for (const rawNode of rawNodes) {
    if (out.length >= MAX_BROWSER_IMPORT_BOOKMARKS) return
    const node = asRecord(rawNode) as ChromiumBookmarkNode | null
    if (!node) continue
    // A URL node is collected even when it also carries a children array
    // (some Chromium forks add metadata folders that way).
    if (node.type === undefined || node.type === 'url') {
      const url = normalizeBrowserImportUrl(node.url)
      if (url && !seen.has(url)) {
        seen.add(url)
        out.push({ url, title: cleanTitle(node.name, url) })
      }
    }
    if (Array.isArray(node.children)) {
      collectChromiumBookmarkNodes(node.children, out, seen, depth + 1)
    }
  }
}

export interface ChromiumBookmarksDocument {
  status: BrowserBookmarksStatus
  bookmarks: BrowserImportBookmark[]
}

/**
 * Parses Chromium's `Bookmarks` JSON tree (Chrome, Brave, Edge, Arc) and
 * reports whether the document was usable, empty, or malformed. Only the
 * url/folder tree is read; nothing else in the profile is touched.
 */
export function parseChromiumBookmarksDocument(raw: unknown): ChromiumBookmarksDocument {
  const bookmarks: BrowserImportBookmark[] = []
  const root = asRecord(raw)
  if (!root) return { status: 'unreadable', bookmarks }
  const roots = asRecord(root.roots)
  const hasTopChildren = Array.isArray(root.children)
  if (!roots && !hasTopChildren) return { status: 'unreadable', bookmarks }
  const seen = new Set<string>()
  if (roots) {
    collectChromiumBookmarkNodes(Object.values(roots), bookmarks, seen, 0)
  }
  // Some exports wrap the tree at the top level instead of under roots.
  if (hasTopChildren) {
    collectChromiumBookmarkNodes(root.children, bookmarks, seen, 0)
  }
  return {
    status: bookmarks.length > 0 ? 'ok' : 'empty',
    bookmarks
  }
}

/**
 * Parses Chromium's `Bookmarks` JSON (Chrome, Brave, Edge, Arc) into the
 * importable bookmark list.
 */
export function parseChromiumBookmarks(raw: unknown): BrowserImportBookmark[] {
  return parseChromiumBookmarksDocument(raw).bookmarks
}

/** Validates a search-engine template URL and converts {searchTerms} to %s. */
export function normalizeSearchTemplate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_BROWSER_IMPORT_URL_LENGTH) return null
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null
  const template = trimmed.replace(/\{searchTerms\}/gi, '%s')
  if (!template.includes('%s')) return null
  // Unknown placeholders ({google:baseURL} etc.) are browser-internal and
  // would break navigation; reject them rather than importing a broken URL.
  if (/[{}]/.test(template)) return null
  try {
    const probe = new URL(template.replace(/%s/g, 'test'))
    if (probe.protocol !== 'http:' && probe.protocol !== 'https:') return null
    if (!probe.hostname) return null
  } catch {
    return null
  }
  return template
}

/**
 * Parses the small safe subset of Chromium's `Preferences` JSON: startup
 * behaviour/URLs and the default search engine template. Never reads history,
 * cookies, passwords or form data.
 */
export function parseChromiumPreferences(raw: unknown): BrowserImportSettings {
  const root = asRecord(raw)
  const result: BrowserImportSettings = {}
  if (!root) return result
  const session = asRecord(root.session)
  if (session) {
    const restore = Number(session.restore_on_startup)
    if (restore === 1) {
      result.startupBehavior = 'newtab'
    } else if (restore === 5) {
      result.startupBehavior = 'continue'
    } else if (restore === 4 && Array.isArray(session.startup_urls)) {
      const urls: string[] = []
      for (const item of session.startup_urls) {
        const url = normalizeBrowserImportUrl(item)
        if (url && !urls.includes(url)) urls.push(url)
        if (urls.length >= 50) break
      }
      if (urls.length > 0) {
        result.startupBehavior = 'urls'
        result.startupUrls = urls
      }
    }
  }
  const provider = asRecord(asRecord(root.default_search_provider_data))
  const templateData = asRecord(provider?.template_url_data)
  const search = normalizeSearchTemplate(templateData?.url)
  if (search) result.searchEngineUrl = search
  return result
}

// ---------------------------------------------------------------------------
// Firefox / Zen profile files
// ---------------------------------------------------------------------------

export interface FirefoxProfileEntry {
  section: string
  path: string
  name: string
  isRelative: boolean
  isDefault: boolean
}

/** Parses `profiles.ini` into the [Profile*] entries (no file system access). */
export function parseProfilesIni(text: unknown): FirefoxProfileEntry[] {
  if (typeof text !== 'string' || !text.trim()) return []
  const entries: FirefoxProfileEntry[] = []
  let section = ''
  let current: Record<string, string> | null = null
  const flush = (): void => {
    if (!current || !/^profile\d*$/i.test(section)) return
    const path = (current.path || '').trim()
    if (!path || path.includes('\0')) return
    entries.push({
      section,
      path,
      name: (current.name || '').trim() || path,
      isRelative: (current.isrelative ?? '1') !== '0',
      isDefault: (current.default ?? '0') === '1'
    })
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue
    if (line.startsWith('[') && line.endsWith(']')) {
      flush()
      section = line.slice(1, -1).trim()
      current = /^profile\d*$/i.test(section) ? {} : null
      continue
    }
    if (!current) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    current[line.slice(0, eq).trim().toLowerCase()] = line.slice(eq + 1).trim()
  }
  flush()
  return entries
}

const MOZ_LZ4_MAGIC = [0x6d, 0x6f, 0x7a, 0x4c, 0x7a, 0x34, 0x30, 0x00]

/** Decompresses Mozilla's `mozLz40\0` + size + raw LZ4 block format. */
export function decompressMozLz4(input: Uint8Array): Uint8Array {
  if (!(input instanceof Uint8Array) || input.length < 12) {
    throw new Error('Not a Mozilla LZ4 file.')
  }
  for (let i = 0; i < MOZ_LZ4_MAGIC.length; i++) {
    if (input[i] !== MOZ_LZ4_MAGIC[i]) throw new Error('Not a Mozilla LZ4 file.')
  }
  const destSize =
    input[8] | (input[9] << 8) | (input[10] << 16) | (input[11] << 24)
  if (destSize < 0 || destSize > MAX_MOZ_LZ4_BYTES) {
    throw new Error('Mozilla LZ4 file is too large.')
  }
  const src = input.subarray(12)
  const dst = new Uint8Array(destSize >>> 0)
  const total = dst.length
  if (total === 0) return dst
  let sp = 0
  let dp = 0
  while (sp < src.length) {
    const token = src[sp++]
    let litLen = token >>> 4
    if (litLen === 15) {
      let b = 0
      do {
        if (sp >= src.length) throw new Error('Truncated LZ4 data.')
        b = src[sp++]
        litLen += b
      } while (b === 255)
    }
    if (sp + litLen > src.length || dp + litLen > total) {
      throw new Error('Invalid LZ4 data.')
    }
    if (litLen > 0) {
      dst.set(src.subarray(sp, sp + litLen), dp)
      sp += litLen
      dp += litLen
    }
    if (sp >= src.length) break
    if (sp + 2 > src.length) throw new Error('Truncated LZ4 data.')
    const offset = src[sp] | (src[sp + 1] << 8)
    sp += 2
    if (offset === 0 || offset > dp) throw new Error('Invalid LZ4 data.')
    let matchLen = (token & 0x0f) + 4
    if ((token & 0x0f) === 15) {
      let b = 0
      do {
        if (sp >= src.length) throw new Error('Truncated LZ4 data.')
        b = src[sp++]
        matchLen += b
      } while (b === 255)
    }
    if (dp + matchLen > total) throw new Error('Invalid LZ4 data.')
    for (let i = 0; i < matchLen; i++) {
      dst[dp] = dst[dp - offset]
      dp++
    }
  }
  if (dp !== total) throw new Error('Invalid LZ4 data.')
  return dst
}

/** Parses a `.jsonlz4` Mozilla file (bookmark backups, search.json). */
export function parseMozLz4Json(input: Uint8Array): unknown {
  const bytes = decompressMozLz4(input)
  const text = new TextDecoder('utf-8').decode(bytes)
  return JSON.parse(text)
}

function collectFirefoxBookmarkNodes(
  rawNodes: unknown,
  out: BrowserImportBookmark[],
  seen: Set<string>,
  depth: number
): void {
  if (!Array.isArray(rawNodes) || depth > 64) return
  for (const rawNode of rawNodes) {
    if (out.length >= MAX_BROWSER_IMPORT_BOOKMARKS) return
    const node = asRecord(rawNode)
    if (!node) continue
    if (Array.isArray(node.children)) {
      collectFirefoxBookmarkNodes(node.children, out, seen, depth + 1)
    }
    const type = typeof node.type === 'string' ? node.type : ''
    if (type && type !== 'text/x-moz-place') continue
    if (typeof node.uri !== 'string') continue
    const url = normalizeBrowserImportUrl(node.uri)
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push({ url, title: cleanTitle(node.title ?? node.name, url) })
  }
}

/** Parses a Firefox/Zen bookmark backup JSON tree into http(s) bookmarks. */
export function parseFirefoxBookmarksBackup(raw: unknown): BrowserImportBookmark[] {
  const bookmarks: BrowserImportBookmark[] = []
  const root = asRecord(raw)
  if (!root) return bookmarks
  const seen = new Set<string>()
  if (Array.isArray(root.children)) {
    collectFirefoxBookmarkNodes(root.children, bookmarks, seen, 0)
  }
  return bookmarks
}

/** Extracts `user_pref(...)` values from Firefox/Zen's prefs.js. */
export function parseFirefoxPrefs(_text: unknown): Record<string, string | number | boolean> {
  const prefs: Record<string, string | number | boolean> = {}
  if (typeof _text !== 'string' || !_text) return prefs
  const re = /user_pref\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*(true|false|-?\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*")\s*\)\s*;/g
  let match: RegExpExecArray | null
  while ((match = re.exec(_text)) !== null) {
    const key = match[1]
    const raw = match[2]
    if (!key) continue
    if (raw === 'true') prefs[key] = true
    else if (raw === 'false') prefs[key] = false
    else if (raw.startsWith('"')) {
      try {
        prefs[key] = JSON.parse(raw) as string
      } catch {
        prefs[key] = raw.slice(1, -1)
      }
    } else {
      const n = Number(raw)
      if (Number.isFinite(n)) prefs[key] = n
    }
  }
  return prefs
}

/** Picks the default search engine's template from Firefox's search.json. */
export function parseFirefoxSearchJson(raw: unknown, preferredName?: string): string | null {
  const root = asRecord(raw)
  if (!root || !Array.isArray(root.engines)) return null
  const names = [
    typeof preferredName === 'string' ? preferredName : '',
    typeof root.default === 'string' ? root.default : '',
    typeof root.defaultEngineId === 'string' ? root.defaultEngineId : ''
  ].filter(Boolean)
  const engines = root.engines.map((item) => asRecord(item)).filter(Boolean) as Array<Record<string, unknown>>
  const chosen =
    (names.length > 0
      ? engines.find((engine) => {
          const name = typeof engine.name === 'string' ? engine.name : ''
          const id = typeof engine.id === 'string' ? engine.id : ''
          const metaName = typeof engine._name === 'string' ? engine._name : ''
          return names.includes(name) || names.includes(id) || names.includes(metaName)
        })
      : undefined) ||
    engines.find((engine) => engine._isAppProvided === true) ||
    engines[0]
  if (!chosen) return null
  const form = asRecord(chosen.searchForm)
  const template =
    normalizeSearchTemplate(form?.template) ||
    normalizeSearchTemplate(chosen.url) ||
    normalizeSearchTemplate(form?.searchUrl)
  return template
}

/** Maps Firefox's startup prefs + optional search engine into Lenore settings. */
export function parseFirefoxSettings(
  prefsText: unknown,
  searchJson?: unknown
): BrowserImportSettings {
  const prefs = parseFirefoxPrefs(prefsText)
  const result: BrowserImportSettings = {}
  const page = prefs['browser.startup.page']
  if (page === 3) {
    result.startupBehavior = 'continue'
  } else if (page === 0) {
    result.startupBehavior = 'newtab'
  } else if (page === 1 && typeof prefs['browser.startup.homepage'] === 'string') {
    const urls: string[] = []
    for (const part of prefs['browser.startup.homepage'].split('|')) {
      const url = normalizeBrowserImportUrl(part)
      if (url && !urls.includes(url)) urls.push(url)
      if (urls.length >= 50) break
    }
    if (urls.length > 0) {
      result.startupBehavior = 'urls'
      result.startupUrls = urls
    }
  }
  const preferredName =
    typeof prefs['browser.search.defaultenginename'] === 'string'
      ? (prefs['browser.search.defaultenginename'] as string)
      : undefined
  const search = searchJson !== undefined ? parseFirefoxSearchJson(searchJson, preferredName) : null
  if (search) result.searchEngineUrl = search
  return result
}

/** Counts non-empty setting keys so import summaries can report changes. */
export function countImportedSettings(settings: BrowserImportSettings): number {
  let count = 0
  if (settings.startupBehavior) count++
  if (settings.searchEngineUrl) count++
  return count
}
