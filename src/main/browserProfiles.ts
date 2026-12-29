import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArcSidebar } from '../shared/arcImport.ts'
import type { OnboardingBrowserId } from '../shared/onboarding.ts'
import {
  countImportedSettings,
  parseChromiumBookmarks,
  parseChromiumPreferences,
  parseFirefoxBookmarksBackup,
  parseFirefoxPrefs,
  parseFirefoxSearchJson,
  parseFirefoxSettings,
  parseMozLz4Json,
  parseProfilesIni,
  type BrowserImportProfile,
  type BrowserImportSettings,
  type BrowserImportBookmark
} from '../shared/browserImport.ts'

/**
 * Read-only discovery of installed browser profiles for the Import step.
 * This module only ever reads allow-listed files:
 *   Chromium/Arc: Local State (profile names), Bookmarks, Preferences, and
 *                 Extensions/<id>/<version>/manifest.json
 *   Firefox/Zen:  profiles.ini, prefs.js, bookmarkbackups/*.jsonlz4,
 *                 search.json.mozlz4
 *   Arc:          StorableSidebar.json
 * History, password, cookie and web-data databases are never opened or listed,
 * and nothing is ever written to another browser's profile.
 */

export interface DiscoveredBrowserProfile {
  /** Safe public shape sent to the renderer. */
  profile: BrowserImportProfile
  /** Chromium/Firefox profile directory, or null when only Arc sidebar exists. */
  profileDir: string | null
  bookmarksFile: string | null
  preferencesFile: string | null
  firefoxBackupFile: string | null
  firefoxPrefsFile: string | null
  firefoxSearchFile: string | null
  arcSidebarPath: string | null
  /** Extension version folders containing a valid manifest.json. */
  extensionDirs: Array<{ id: string; dir: string }>
}

type Env = Record<string, string | undefined>

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function listDirNames(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

function readTextFile(path: string, maxBytes: number): string | null {
  try {
    const info = statSync(path)
    if (!info.isFile() || info.size > maxBytes) return null
    return readFileSync(path, 'utf-8')
  } catch {
    return null
  }
}

function readBytesFile(path: string, maxBytes: number): Uint8Array | null {
  try {
    const info = statSync(path)
    if (!info.isFile() || info.size > maxBytes) return null
    return new Uint8Array(readFileSync(path))
  } catch {
    return null
  }
}

function readJsonFile(path: string, maxBytes: number): unknown | null {
  const text = readTextFile(path, maxBytes)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function packageDirCandidates(platform: NodeJS.Platform, env: Env, home: string): string[] {
  const local =
    platform === 'win32'
      ? env.LOCALAPPDATA || join(home, 'AppData', 'Local')
      : platform === 'darwin'
        ? join(home, 'Library', 'Application Support')
        : env.XDG_CONFIG_HOME || join(home, '.config')
  if (platform === 'darwin') return [join(local, 'Arc')]
  if (platform === 'linux') return [join(local, 'Arc')]
  const roots: string[] = []
  try {
    const packages = join(local, 'Packages')
    for (const entry of readdirSync(packages, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^TheBrowserCompany\.Arc/i.test(entry.name)) continue
      roots.push(join(packages, entry.name, 'LocalCache', 'Local', 'Arc'))
    }
  } catch {
    // Packages is absent on non-packaged Windows installs.
  }
  roots.push(join(local, 'Arc'))
  return roots
}

function chromiumUserDataDirs(
  browserId: OnboardingBrowserId,
  platform: NodeJS.Platform,
  env: Env,
  home: string
): string[] {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    if (browserId === 'chrome') return [join(local, 'Google', 'Chrome', 'User Data')]
    if (browserId === 'brave') return [join(local, 'BraveSoftware', 'Brave-Browser', 'User Data')]
    if (browserId === 'edge') return [join(local, 'Microsoft', 'Edge', 'User Data')]
    if (browserId === 'arc') {
      return packageDirCandidates(platform, env, home).map((arcRoot) =>
        isDir(join(arcRoot, 'User Data')) ? join(arcRoot, 'User Data') : arcRoot
      )
    }
    return []
  }
  if (platform === 'darwin') {
    const support = join(home, 'Library', 'Application Support')
    if (browserId === 'chrome') return [join(support, 'Google', 'Chrome')]
    if (browserId === 'brave') return [join(support, 'BraveSoftware', 'Brave-Browser')]
    if (browserId === 'edge') return [join(support, 'Microsoft Edge')]
    if (browserId === 'arc') {
      return packageDirCandidates(platform, env, home).map((arcRoot) =>
        isDir(join(arcRoot, 'User Data')) ? join(arcRoot, 'User Data') : arcRoot
      )
    }
    return []
  }
  const config = env.XDG_CONFIG_HOME || join(home, '.config')
  if (browserId === 'chrome') return [join(config, 'google-chrome')]
  if (browserId === 'brave') return [join(config, 'BraveSoftware', 'Brave-Browser')]
  if (browserId === 'edge') return [join(config, 'microsoft-edge')]
  if (browserId === 'arc') return packageDirCandidates(platform, env, home)
  return []
}

function firefoxProfilesIniPaths(
  browserId: OnboardingBrowserId,
  platform: NodeJS.Platform,
  env: Env,
  home: string
): string[] {
  if (browserId === 'firefox') {
    if (platform === 'win32') {
      const appdata = env.APPDATA || join(home, 'AppData', 'Roaming')
      return [join(appdata, 'Mozilla', 'Firefox', 'profiles.ini')]
    }
    if (platform === 'darwin') return [join(home, 'Library', 'Application Support', 'Firefox', 'profiles.ini')]
    return [join(home, '.mozilla', 'firefox', 'profiles.ini')]
  }
  if (browserId === 'zen') {
    if (platform === 'win32') {
      const appdata = env.APPDATA || join(home, 'AppData', 'Roaming')
      return [
        join(appdata, 'zen', 'profiles.ini'),
        join(appdata, 'Zen', 'profiles.ini'),
        join(appdata, 'Mozilla', 'Zen', 'profiles.ini')
      ]
    }
    if (platform === 'darwin') {
      const support = join(home, 'Library', 'Application Support')
      return [join(support, 'zen', 'profiles.ini'), join(support, 'Zen', 'profiles.ini')]
    }
    return [
      join(home, '.zen', 'profiles.ini'),
      join(home, '.config', 'zen', 'profiles.ini')
    ]
  }
  return []
}

function discoverChromiumProfileDirs(userDataDir: string): Array<{ id: string; name: string; dir: string }> {
  if (!isDir(userDataDir)) return []
  const names = new Map<string, string>()
  const state = asRecord(readJsonFile(join(userDataDir, 'Local State'), 8 * 1024 * 1024))
  const infoCache = asRecord(asRecord(state?.profile)?.info_cache)
  if (infoCache) {
    for (const [key, value] of Object.entries(infoCache)) {
      if (!/^[A-Za-z0-9 _.-]{1,80}$/.test(key) || key === '.' || key === '..') continue
      const info = asRecord(value)
      const display =
        (typeof info?.name === 'string' && info.name.trim()) ||
        (typeof info?.gaia_name === 'string' && info.gaia_name.trim()) ||
        (typeof info?.user_name === 'string' && info.user_name.trim()) ||
        ''
      names.set(key, display || (key === 'Default' ? 'Default' : key))
    }
  }
  // Fall back to scanning profile directories when Local State is missing.
  for (const entry of listDirNames(userDataDir)) {
    if (!/^[A-Za-z0-9 _.-]{1,80}$/.test(entry) || entry === '.' || entry === '..') continue
    if (names.has(entry)) continue
    const dir = join(userDataDir, entry)
    if (entry === 'Default' || /^Profile \d+$/.test(entry)) {
      if (isDir(dir)) names.set(entry, entry)
      continue
    }
    // A custom-named profile dir still carries these allow-listed files.
    if (isFile(join(dir, 'Bookmarks')) || isFile(join(dir, 'Preferences'))) {
      names.set(entry, entry)
    }
  }
  const entries = [...names.entries()]
    .map(([id, name]) => ({ id, name, dir: join(userDataDir, id) }))
    .filter((entry) => isDir(entry.dir))
  const rank = (id: string): number => (id === 'Default' ? 0 : /^Profile \d+$/.test(id) ? 1 : 2)
  entries.sort((a, b) => {
    const r = rank(a.id) - rank(b.id)
    if (r !== 0) return r
    const an = Number(a.id.match(/^Profile (\d+)$/)?.[1] ?? 0)
    const bn = Number(b.id.match(/^Profile (\d+)$/)?.[1] ?? 0)
    return an - bn || a.id.localeCompare(b.id)
  })
  return entries
}

function inspectChromiumExtensions(profileDir: string): Array<{ id: string; dir: string }> {
  const root = join(profileDir, 'Extensions')
  const result: Array<{ id: string; dir: string }> = []
  for (const id of listDirNames(root)) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) continue
    let best: { dir: string; mtime: number } | null = null
    for (const version of listDirNames(join(root, id))) {
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(version)) continue
      const dir = join(root, id, version)
      const manifestPath = join(dir, 'manifest.json')
      if (!isFile(manifestPath)) continue
      const manifest = asRecord(readJsonFile(manifestPath, 512 * 1024))
      if (!manifest || typeof manifest.name !== 'string' || !manifest.name.trim()) continue
      if (manifest.manifest_version !== 2 && manifest.manifest_version !== 3) continue
      let mtime = 0
      try {
        mtime = statSync(manifestPath).mtimeMs
      } catch {
        mtime = 0
      }
      if (!best || mtime > best.mtime) best = { dir, mtime }
    }
    if (best) result.push({ id, dir: best.dir })
  }
  return result
}

function buildChromiumProfile(
  entry: { id: string; name: string; dir: string }
): DiscoveredBrowserProfile {
  const bookmarksFile = join(entry.dir, 'Bookmarks')
  const preferencesFile = join(entry.dir, 'Preferences')
  const bookmarksRaw = readJsonFile(bookmarksFile, 64 * 1024 * 1024)
  const bookmarks = bookmarksRaw !== null ? parseChromiumBookmarks(bookmarksRaw) : []
  const prefsRaw = readJsonFile(preferencesFile, 32 * 1024 * 1024)
  const settings = prefsRaw !== null ? parseChromiumPreferences(prefsRaw) : {}
  const extensions = inspectChromiumExtensions(entry.dir)
  return {
    profile: {
      id: entry.id,
      name: entry.name,
      features: {
        bookmarks: bookmarks.length,
        settings: countImportedSettings(settings) > 0,
        extensions: extensions.length
      }
    },
    profileDir: entry.dir,
    bookmarksFile: isFile(bookmarksFile) ? bookmarksFile : null,
    preferencesFile: isFile(preferencesFile) ? preferencesFile : null,
    firefoxBackupFile: null,
    firefoxPrefsFile: null,
    firefoxSearchFile: null,
    arcSidebarPath: null,
    extensionDirs: extensions
  }
}

function discoverChromiumFamily(
  browserId: OnboardingBrowserId,
  platform: NodeJS.Platform,
  env: Env,
  home: string
): DiscoveredBrowserProfile[] {
  const profiles: DiscoveredBrowserProfile[] = []
  const seenDirs = new Set<string>()
  const dirKey = (path: string): string =>
    platform === 'win32' || platform === 'darwin' ? path.toLowerCase() : path
  for (const userDataDir of chromiumUserDataDirs(browserId, platform, env, home)) {
    const userDataKey = dirKey(userDataDir)
    if (seenDirs.has(userDataKey) || !isDir(userDataDir)) continue
    seenDirs.add(userDataKey)
    for (const entry of discoverChromiumProfileDirs(userDataDir)) {
      profiles.push(buildChromiumProfile(entry))
    }
  }
  return profiles
}

function discoverFirefoxFamily(
  browserId: OnboardingBrowserId,
  platform: NodeJS.Platform,
  env: Env,
  home: string
): DiscoveredBrowserProfile[] {
  const profiles: DiscoveredBrowserProfile[] = []
  const seenDirs = new Set<string>()
  const dirKey = (path: string): string =>
    platform === 'win32' || platform === 'darwin' ? path.toLowerCase() : path
  for (const iniPath of firefoxProfilesIniPaths(browserId, platform, env, home)) {
    const iniText = readTextFile(iniPath, 256 * 1024)
    if (iniText === null) continue
    for (const entry of parseProfilesIni(iniText)) {
      const profileDir = entry.isRelative
        ? resolve(dirname(iniPath), entry.path)
        : resolve(entry.path)
      const profileKey = dirKey(profileDir)
      if (seenDirs.has(profileKey) || !isDir(profileDir)) continue
      seenDirs.add(profileKey)

      // Bookmark backups only (never places.sqlite, which also holds history).
      let firefoxBackupFile: string | null = null
      let bookmarks: BrowserImportBookmark[] = []
      const backupDir = join(profileDir, 'bookmarkbackups')
      let bestName = ''
      let bestMtime = -1
      try {
        for (const file of readdirSync(backupDir, { withFileTypes: true })) {
          if (!file.isFile() || !/\.jsonlz4$/i.test(file.name)) continue
          if (!/^bookmarks-/i.test(file.name)) continue
          const path = join(backupDir, file.name)
          let mtime = 0
          try {
            mtime = statSync(path).mtimeMs
          } catch {
            mtime = 0
          }
          if (mtime > bestMtime || (mtime === bestMtime && file.name > bestName)) {
            bestMtime = mtime
            bestName = file.name
            firefoxBackupFile = path
          }
        }
      } catch {
        firefoxBackupFile = null
      }
      if (firefoxBackupFile) {
        try {
          const bytes = readBytesFile(firefoxBackupFile, 32 * 1024 * 1024)
          if (bytes) bookmarks = parseFirefoxBookmarksBackup(parseMozLz4Json(bytes))
        } catch {
          bookmarks = []
        }
      }

      const prefsPath = join(profileDir, 'prefs.js')
      const prefsText = readTextFile(prefsPath, 8 * 1024 * 1024)
      const searchPath = join(profileDir, 'search.json.mozlz4')
      let searchJson: unknown = undefined
      try {
        const bytes = readBytesFile(searchPath, 16 * 1024 * 1024)
        if (bytes) searchJson = parseMozLz4Json(bytes)
      } catch {
        searchJson = undefined
      }
      let settings: BrowserImportSettings = {}
      if (prefsText !== null) {
        try {
          settings = parseFirefoxSettings(prefsText, searchJson)
        } catch {
          settings = {}
        }
      }
      profiles.push({
        profile: {
          id: entry.section,
          name: entry.name || entry.section,
          features: {
            bookmarks: bookmarks.length,
            settings: prefsText !== null && countImportedSettings(settings) > 0,
            // Firefox/Zen extensions are packed .xpi archives, not unpacked
            // folders Lenore can load; they are not offered.
            extensions: 0
          }
        },
        profileDir,
        bookmarksFile: null,
        preferencesFile: null,
        firefoxBackupFile,
        firefoxPrefsFile: prefsText !== null ? prefsPath : null,
        firefoxSearchFile: isFile(searchPath) ? searchPath : null,
        arcSidebarPath: null,
        extensionDirs: []
      })
    }
  }
  return profiles
}

function discoverArcProfiles(
  platform: NodeJS.Platform,
  env: Env,
  home: string
): DiscoveredBrowserProfile[] {
  const profiles: DiscoveredBrowserProfile[] = []
  const seenRoots = new Set<string>()
  const dirKey = (path: string): string =>
    platform === 'win32' || platform === 'darwin' ? path.toLowerCase() : path
  for (const arcRoot of packageDirCandidates(platform, env, home)) {
    const arcKey = dirKey(arcRoot)
    if (seenRoots.has(arcKey) || !isDir(arcRoot)) continue
    seenRoots.add(arcKey)
    const sidebarPath = join(arcRoot, 'StorableSidebar.json')
    let arcSpaces = 0
    let hasSidebar = false
    if (isFile(sidebarPath)) {
      hasSidebar = true
      try {
        const info = statSync(sidebarPath)
        if (info.size <= 64 * 1024 * 1024) {
          const parsed = JSON.parse(readFileSync(sidebarPath, 'utf-8'))
          arcSpaces = parseArcSidebar(parsed).stats.spaces
        }
      } catch {
        arcSpaces = 0
      }
    }
    const userDataDir = isDir(join(arcRoot, 'User Data')) ? join(arcRoot, 'User Data') : arcRoot
    const chromiumEntries = discoverChromiumProfileDirs(userDataDir)
    if (chromiumEntries.length === 0) {
      if (!hasSidebar) continue
      profiles.push({
        profile: {
          id: 'arc',
          name: 'Arc',
          features: { bookmarks: 0, settings: false, extensions: 0 },
          arcSpaces
        },
        profileDir: null,
        bookmarksFile: null,
        preferencesFile: null,
        firefoxBackupFile: null,
        firefoxPrefsFile: null,
        firefoxSearchFile: null,
        arcSidebarPath: hasSidebar ? sidebarPath : null,
        extensionDirs: []
      })
      continue
    }
    chromiumEntries.forEach((entry, index) => {
      const base = buildChromiumProfile(entry)
      if (index === 0 && hasSidebar) {
        base.profile.arcSpaces = arcSpaces
        base.arcSidebarPath = sidebarPath
      }
      profiles.push(base)
    })
  }
  return profiles
}

/**
 * Read-only profile discovery for one supported browser. Returns safe public
 * profile summaries plus internal file paths used later by the importer.
 */
export function discoverBrowserProfiles(
  browserId: OnboardingBrowserId,
  platform: NodeJS.Platform,
  env: Env,
  home: string
): DiscoveredBrowserProfile[] {
  if (browserId === 'firefox' || browserId === 'zen') {
    return discoverFirefoxFamily(browserId, platform, env, home)
  }
  if (browserId === 'arc') return discoverArcProfiles(platform, env, home)
  return discoverChromiumFamily(browserId, platform, env, home)
}

/** Public profile summaries (no file-system paths) for the renderer. */
export function publicBrowserProfiles(
  profiles: readonly DiscoveredBrowserProfile[]
): BrowserImportProfile[] {
  return profiles.map((entry) => ({
    ...entry.profile,
    features: { ...entry.profile.features }
  }))
}

export { parseChromiumPreferences, parseFirefoxSettings }
export function settingsFromProfile(entry: DiscoveredBrowserProfile): BrowserImportSettings {
  if (entry.preferencesFile) {
    const raw = readJsonFile(entry.preferencesFile, 32 * 1024 * 1024)
    return raw !== null ? parseChromiumPreferences(raw) : {}
  }
  if (entry.firefoxPrefsFile) {
    const prefsText = readTextFile(entry.firefoxPrefsFile, 8 * 1024 * 1024)
    if (prefsText === null) return {}
    let searchJson: unknown = undefined
    if (entry.firefoxSearchFile) {
      try {
        const bytes = readBytesFile(entry.firefoxSearchFile, 16 * 1024 * 1024)
        if (bytes) searchJson = parseMozLz4Json(bytes)
      } catch {
        searchJson = undefined
      }
    }
    return parseFirefoxSettings(prefsText, searchJson)
  }
  return {}
}

export function bookmarksFromProfile(entry: DiscoveredBrowserProfile): BrowserImportBookmark[] {
  try {
    if (entry.bookmarksFile) {
      const raw = readJsonFile(entry.bookmarksFile, 64 * 1024 * 1024)
      return raw !== null ? parseChromiumBookmarks(raw) : []
    }
    if (entry.firefoxBackupFile) {
      const bytes = readBytesFile(entry.firefoxBackupFile, 32 * 1024 * 1024)
      if (!bytes) return []
      return parseFirefoxBookmarksBackup(parseMozLz4Json(bytes))
    }
  } catch {
    return []
  }
  return []
}
