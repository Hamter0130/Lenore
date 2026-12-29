// Browser-profile import: pure Chromium/Firefox/Arc parsers plus read-only
// profile discovery against fake temporary browser trees. No real browser
// profile is ever touched by these tests.
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  countImportedSettings,
  decompressMozLz4,
  describeBrowserBookmarksStatus,
  normalizeBrowserImportUrl,
  normalizeSearchTemplate,
  parseChromiumBookmarks,
  parseChromiumBookmarksDocument,
  parseChromiumPreferences,
  parseFirefoxBookmarksBackup,
  parseFirefoxPrefs,
  parseFirefoxSearchJson,
  parseFirefoxSettings,
  parseMozLz4Json,
  parseProfilesIni
} from '../src/shared/browserImport.ts'
import {
  bookmarksFromProfile,
  discoverBrowserProfiles,
  parseFirefoxSettings as mainParseFirefoxSettings,
  publicBrowserProfiles,
  settingsFromProfile
} from '../src/main/browserProfiles.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

// ---------------------------------------------------------------------------
// Pure parsers
// ---------------------------------------------------------------------------

test('normalizeBrowserImportUrl allows only http(s) with a hostname', () => {
  assert.equal(normalizeBrowserImportUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1')
  assert.equal(normalizeBrowserImportUrl('http://plain.example/'), 'http://plain.example/')
  for (const bad of [
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///C:/secret.txt',
    'chrome://settings',
    'edge://favorites',
    'not a url',
    '',
    '   ',
    null,
    42,
    'https://example.com/\nnewline'
  ]) {
    assert.equal(normalizeBrowserImportUrl(bad), null, String(bad))
  }
})

test('parseChromiumBookmarks flattens folders, keeps only http(s) and dedupes', () => {
  const parsed = parseChromiumBookmarks({
    roots: {
      bookmark_bar: {
        type: 'folder',
        name: 'Bookmarks bar',
        children: [
          { type: 'url', name: 'Example', url: 'https://example.com/?utm_source=x' },
          {
            type: 'folder',
            name: 'Nested',
            children: [
              { type: 'url', name: 'Docs', url: 'https://docs.example/' },
              { type: 'url', name: 'Bad', url: 'javascript:alert(1)' },
              { type: 'url', name: 'Dup', url: 'https://example.com/?utm_source=x' }
            ]
          }
        ]
      },
      other: {
        type: 'folder',
        children: [{ type: 'url', name: '  Spaced\u200b  Title  ', url: 'http://plain.example/' }]
      },
      sync_transaction_version: '1'
    }
  })
  assert.deepEqual(parsed, [
    { url: 'https://example.com/?utm_source=x', title: 'Example' },
    { url: 'https://docs.example/', title: 'Docs' },
    { url: 'http://plain.example/', title: 'Spaced Title' }
  ])
  assert.deepEqual(parseChromiumBookmarks(null), [])
  assert.deepEqual(parseChromiumBookmarks({ roots: 'nope' }), [])
})

test('parseChromiumBookmarksDocument reports ok/empty/unreadable and tolerant shapes', () => {
  // Malformed documents are "unreadable" rather than pretending to be empty.
  assert.deepEqual(parseChromiumBookmarksDocument(null), { status: 'unreadable', bookmarks: [] })
  assert.deepEqual(parseChromiumBookmarksDocument('nope'), { status: 'unreadable', bookmarks: [] })
  assert.deepEqual(parseChromiumBookmarksDocument({}), { status: 'unreadable', bookmarks: [] })
  assert.deepEqual(parseChromiumBookmarksDocument({ roots: 'nope' }), {
    status: 'unreadable',
    bookmarks: []
  })
  // A valid tree with no importable URLs is "empty".
  assert.deepEqual(
    parseChromiumBookmarksDocument({
      roots: {
        bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [] },
        other: { type: 'folder', children: [{ type: 'url', name: 'Bad', url: 'javascript:x' }] }
      }
    }),
    { status: 'empty', bookmarks: [] }
  )
  // Top-level children fallback (some exports omit roots).
  assert.deepEqual(
    parseChromiumBookmarksDocument({
      children: [{ type: 'url', name: 'Top', url: 'https://top.example/' }]
    }),
    {
      status: 'ok',
      bookmarks: [{ url: 'https://top.example/', title: 'Top' }]
    }
  )
  // A URL node that also carries children contributes both itself and nested
  // URLs instead of being misclassified as a folder.
  assert.deepEqual(
    parseChromiumBookmarksDocument({
      roots: {
        bookmark_bar: {
          type: 'url',
          name: 'Parent',
          url: 'https://parent.example/',
          children: [
            {
              type: 'folder',
              name: 'Sub',
              children: [{ type: 'url', name: 'Child', url: 'https://child.example/' }]
            }
          ]
        }
      }
    }),
    {
      status: 'ok',
      bookmarks: [
        { url: 'https://parent.example/', title: 'Parent' },
        { url: 'https://child.example/', title: 'Child' }
      ]
    }
  )
  // Missing type on a URL-shaped node (some forks omit it) still imports.
  assert.deepEqual(
    parseChromiumBookmarksDocument({
      roots: { bookmark_bar: { children: [{ name: 'Loose', url: 'https://loose.example/' }] } }
    }),
    { status: 'ok', bookmarks: [{ url: 'https://loose.example/', title: 'Loose' }] }
  )
})

test('describeBrowserBookmarksStatus explains count, empty, missing and unreadable', () => {
  const base = { bookmarks: 0, settings: false, extensions: 0 }
  const describe = (bookmarks, bookmarksStatus) =>
    describeBrowserBookmarksStatus({
      features: { ...base, bookmarks },
      bookmarksStatus
    })
  assert.equal(describe(4, 'ok'), '4 found')
  assert.equal(describe(1, undefined), '1 found')
  assert.equal(describe(0, 'empty'), 'No bookmarks saved yet')
  assert.equal(describe(0, 'missing'), 'No bookmarks file in this profile')
  assert.equal(describe(0, 'unreadable'), "Bookmarks file couldn't be read")
  assert.equal(describe(0, undefined), 'None found')
})

test('parseChromiumPreferences maps startup pages and search engine template', () => {
  assert.deepEqual(
    parseChromiumPreferences({ session: { restore_on_startup: 1 } }),
    { startupBehavior: 'newtab' }
  )
  assert.deepEqual(
    parseChromiumPreferences({ session: { restore_on_startup: 5 } }),
    { startupBehavior: 'continue' }
  )
  assert.deepEqual(
    parseChromiumPreferences({
      session: {
        restore_on_startup: 4,
        startup_urls: ['https://a.example/', 'javascript:alert(1)', 'https://b.example/path', 'https://a.example/']
      }
    }),
    { startupBehavior: 'urls', startupUrls: ['https://a.example/', 'https://b.example/path'] }
  )
  assert.deepEqual(
    parseChromiumPreferences({
      default_search_provider_data: {
        template_url_data: { url: 'https://search.example/?q={searchTerms}&src=chrome' }
      }
    }),
    { searchEngineUrl: 'https://search.example/?q=%s&src=chrome' }
  )
  // Unknown browser-internal placeholders are rejected rather than imported broken.
  assert.deepEqual(
    parseChromiumPreferences({
      default_search_provider_data: {
        templateUrl: undefined,
        template_url_data: { url: 'https://www.google.com/search?q={searchTerms}&{google:baseURL}' }
      }
    }),
    {}
  )
  assert.equal(normalizeSearchTemplate('https://x.example/?q={searchTerms}'), 'https://x.example/?q=%s')
  assert.equal(normalizeSearchTemplate('https://x.example/no-placeholder'), null)
  assert.equal(normalizeSearchTemplate('javascript:alert({searchTerms})'), null)
  assert.equal(countImportedSettings({ startupBehavior: 'continue', searchEngineUrl: 'https://x/?q=%s' }), 2)
  assert.equal(countImportedSettings({ startupBehavior: 'urls', startupUrls: ['https://a/'] }), 1)
})

test('parseProfilesIni reads relative/default profile entries', () => {
  const entries = parseProfilesIni(
    `; comment
[General]
StartWithLastProfile=1

[Profile0]
Name=Work
IsRelative=1
Path=Profiles/abcd.default
Default=1

[Profile1]
Name=Other
IsRelative=0
Path=C:\\Data\\Firefox Profile
`
  )
  assert.deepEqual(entries, [
    {
      section: 'Profile0',
      path: 'Profiles/abcd.default',
      name: 'Work',
      isRelative: true,
      isDefault: true
    },
    {
      section: 'Profile1',
      path: 'C:\\Data\\Firefox Profile',
      name: 'Other',
      isRelative: false,
      isDefault: false
    }
  ])
  assert.deepEqual(parseProfilesIni(''), [])
  assert.deepEqual(parseProfilesIni(123), [])
})

// Minimal Mozilla LZ4 writer: one literal-only block (valid for the decoder).
function mozLz4Literal(text) {
  const data = Buffer.from(text, 'utf8')
  const header = Buffer.alloc(12)
  header.write('mozLz40\0', 0, 'latin1')
  header.writeUInt32LE(data.length, 8)
  const parts = []
  if (data.length >= 15) {
    parts.push(0xf0)
    let rem = data.length - 15
    while (rem >= 255) {
      parts.push(255)
      rem -= 255
    }
    parts.push(rem)
  } else {
    parts.push(data.length << 4)
  }
  return Buffer.concat([header, Buffer.from(parts), data])
}

test('decompressMozLz4 / parseMozLz4Json round-trips Mozilla bookmark backups', () => {
  const json = JSON.stringify({
    guid: 'root________',
    title: '',
    type: 'text/x-moz-place-container',
    children: [
      {
        guid: 'menu________',
        title: 'Bookmarks Menu',
        type: 'text/x-moz-place-container',
        children: [
          { guid: 'aaaaaaaaaaaa', title: 'Mozilla', type: 'text/x-moz-place', uri: 'https://mozilla.org/' },
          { guid: 'bbbbbbbbbbbb', title: 'Bad', type: 'text/x-moz-place', uri: 'place:sort=8' },
          {
            guid: 'cccccccccccc',
            title: 'Folder',
            type: 'text/x-moz-place-container',
            children: [
              { guid: 'dddddddddddd', title: 'Dup', type: 'text/x-moz-place', uri: 'https://mozilla.org/' },
              { guid: 'eeeeeeeeeeee', title: '   ', type: 'text/x-moz-place', uri: 'https://docs.example/path' }
            ]
          }
        ]
      }
    ]
  })
  const bytes = mozLz4Literal(json)
  assert.equal(new TextDecoder('utf-8').decode(decompressMozLz4(bytes)), json)
  assert.deepEqual(parseMozLz4Json(bytes), JSON.parse(json))
  assert.deepEqual(parseFirefoxBookmarksBackup(parseMozLz4Json(bytes)), [
    { url: 'https://mozilla.org/', title: 'Mozilla' },
    { url: 'https://docs.example/path', title: 'https://docs.example/path' }
  ])
  assert.throws(() => decompressMozLz4(new Uint8Array([1, 2, 3])), /Mozilla LZ4/)
  assert.throws(() => decompressMozLz4(mozLz4Literal('hi').subarray(0, 10)))
  // Truncated literal payload.
  const chopped = mozLz4Literal('hello world').subarray(0, 15)
  assert.throws(() => decompressMozLz4(chopped))
})

test('Firefox prefs and search.json map to Lenore settings', () => {
  const prefs = parseFirefoxPrefs(`
user_pref("browser.startup.page", 1);
user_pref("browser.startup.homepage", "https://home.example/|javascript:alert(1)|https://two.example/");
user_pref("browser.search.defaultenginename", "DuckDuckGo");
user_pref("browser.startup.page", 1);
`)
  assert.equal(prefs['browser.startup.page'], 1)
  assert.equal(prefs['browser.search.defaultenginename'], 'DuckDuckGo')

  const search = {
    default: 'DuckDuckGo',
    engines: [
      { name: 'Bing', searchForm: { template: 'https://bing.example/?q={searchTerms}' } },
      { name: 'DuckDuckGo', searchForm: { template: 'https://duck.example/?q={searchTerms}' } }
    ]
  }
  assert.equal(parseFirefoxSearchJson(search), 'https://duck.example/?q=%s')
  assert.equal(parseFirefoxSearchJson(search, 'Bing'), 'https://bing.example/?q=%s')
  assert.equal(parseFirefoxSearchJson({ engines: [] }), null)

  const settings = parseFirefoxSettings(
    'user_pref("browser.startup.page", 1);\nuser_pref("browser.startup.homepage", "https://home.example/|https://two.example/");',
    search
  )
  assert.deepEqual(settings, {
    startupBehavior: 'urls',
    startupUrls: ['https://home.example/', 'https://two.example/'],
    searchEngineUrl: 'https://duck.example/?q=%s'
  })
  assert.deepEqual(parseFirefoxSettings('user_pref("browser.startup.page", 3);'), {
    startupBehavior: 'continue'
  })
  assert.deepEqual(parseFirefoxSettings('user_pref("browser.startup.page", 0);'), {
    startupBehavior: 'newtab'
  })
  assert.equal(mainParseFirefoxSettings, parseFirefoxSettings)
})

// ---------------------------------------------------------------------------
// Read-only profile discovery against fake temporary trees
// ---------------------------------------------------------------------------

function writeFile(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

function writeJson(path, value) {
  writeFile(path, JSON.stringify(value))
}

function makeFakeBrowsers() {
  const home = mkdtempSync(join(tmpdir(), 'lenore-browsers-'))
  const local = join(home, 'AppData', 'Local')
  const roaming = join(home, 'AppData', 'Roaming')
  const env = {
    LOCALAPPDATA: local,
    APPDATA: roaming,
    ProgramFiles: join(home, 'Program Files'),
    'ProgramFiles(x86)': join(home, 'Program Files (x86)')
  }
  return { home, local, roaming, env }
}

test('Chromium discovery reads bookmarks/preferences/extension manifests only', () => {
  const fake = makeFakeBrowsers()
  try {
    const userData = join(fake.local, 'Google', 'Chrome', 'User Data')
    writeJson(join(userData, 'Local State'), {
      profile: {
        info_cache: {
          Default: { name: 'Work' },
          'Profile 1': { name: 'Play' }
        }
      }
    })
    const def = join(userData, 'Default')
    writeJson(join(def, 'Bookmarks'), {
      roots: {
        bookmark_bar: {
          type: 'folder',
          children: [
            { type: 'url', name: 'Example', url: 'https://example.com/?utm_source=x' },
            { type: 'url', name: 'Docs', url: 'https://docs.example/' }
          ]
        }
      }
    })
    writeJson(join(def, 'Preferences'), {
      session: { restore_on_startup: 4, startup_urls: ['https://start.example/'] },
      default_search_provider_data: {
        template_url_data: { url: 'https://search.example/?q={searchTerms}' }
      }
    })
    const extRoot = join(def, 'Extensions', 'abcdefghijklmnop')
    const older = join(extRoot, '1.0.0')
    const newer = join(extRoot, '2.0.0')
    writeJson(join(older, 'manifest.json'), { manifest_version: 3, name: 'Test Ext', version: '1.0.0' })
    writeJson(join(newer, 'manifest.json'), { manifest_version: 3, name: 'Test Ext', version: '2.0.0' })
    const past = new Date(2020, 0, 1)
    utimesSync(join(older, 'manifest.json'), past, past)
    writeJson(join(def, 'Extensions', 'not-an-ext', '1.0', 'manifest.json'), { name: 'Missing version' })

    // Sensitive files a browser keeps next to bookmarks: present on disk to
    // prove discovery does not surface them (never referenced in results).
    for (const name of ['History', 'Login Data', 'Cookies', 'Web Data']) {
      writeFile(join(def, name), 'sensitive')
    }

    // Profile 1 was listed in Local State but has no folder on disk: skipped.
    const profiles = discoverBrowserProfiles('chrome', 'win32', fake.env, fake.home)
    assert.equal(profiles.length, 1)
    const entry = profiles[0]
    assert.deepEqual(entry.profile, {
      id: 'Default',
      name: 'Work',
      features: { bookmarks: 2, settings: true, extensions: 1 },
      bookmarksStatus: 'ok'
    })
    assert.equal(entry.extensionDirs.length, 1)
    assert.equal(entry.extensionDirs[0].id, 'abcdefghijklmnop')
    assert.equal(entry.extensionDirs[0].dir, newer)
    assert.ok(entry.bookmarksFile.endsWith(join('Default', 'Bookmarks')))
    assert.ok(entry.preferencesFile.endsWith(join('Default', 'Preferences')))

    for (const path of [
      entry.profileDir,
      entry.bookmarksFile,
      entry.preferencesFile,
      ...entry.extensionDirs.map((e) => e.dir)
    ]) {
      assert.doesNotMatch(
        path,
        /History|Login Data|Cookies|Web Data|places\.sqlite|logins\.json|key4\.db/i
      )
    }

    const pub = publicBrowserProfiles(profiles)
    assert.deepEqual(pub, [entry.profile])
    assert.equal('profileDir' in pub[0], false)
    assert.equal('extensionDirs' in pub[0], false)

    assert.deepEqual(bookmarksFromProfile(entry), [
      { url: 'https://example.com/?utm_source=x', title: 'Example' },
      { url: 'https://docs.example/', title: 'Docs' }
    ])
    assert.deepEqual(settingsFromProfile(entry), {
      startupBehavior: 'urls',
      startupUrls: ['https://start.example/'],
      searchEngineUrl: 'https://search.example/?q=%s'
    })
    // Other Chromium browsers see none of Chrome's fake data.
    assert.deepEqual(discoverBrowserProfiles('brave', 'win32', fake.env, fake.home), [])
    assert.deepEqual(discoverBrowserProfiles('edge', 'win32', fake.env, fake.home), [])
    // Missing Local State falls back to scanning Default / Profile N dirs.
    const braveUserData = join(fake.local, 'BraveSoftware', 'Brave-Browser', 'User Data')
    writeJson(join(braveUserData, 'Profile 2', 'Bookmarks'), {
      roots: { bookmark_bar: { children: [{ type: 'url', name: 'B', url: 'https://b.example/' }] } }
    })
    const brave = discoverBrowserProfiles('brave', 'win32', fake.env, fake.home)
    assert.deepEqual(brave.map((p) => p.profile.id), ['Profile 2'])
    assert.equal(brave[0].profile.features.bookmarks, 1)
  } finally {
    rmSync(fake.home, { recursive: true, force: true })
  }
})

test('Firefox discovery uses profiles.ini, prefs, search and newest backup only', () => {
  const fake = makeFakeBrowsers()
  try {
    const ffRoot = join(fake.roaming, 'Mozilla', 'Firefox')
    const profileDir = join(ffRoot, 'Profiles', 'abcd.default-release')
    writeFile(
      join(ffRoot, 'profiles.ini'),
      `[Profile0]
Name=Main
IsRelative=1
Path=Profiles/abcd.default-release
Default=1
`
    )
    writeFile(
      join(profileDir, 'prefs.js'),
      `user_pref("browser.startup.page", 1);
user_pref("browser.startup.homepage", "https://home.example/");
user_pref("browser.search.defaultenginename", "DuckDuckGo");
`
    )
    const search = JSON.stringify({
      default: 'DuckDuckGo',
      engines: [
        { name: 'DuckDuckGo', searchForm: { template: 'https://duck.example/?q={searchTerms}' } }
      ]
    })
    writeFile(join(profileDir, 'search.json.mozlz4'), mozLz4Literal(search))
    const backupDir = join(profileDir, 'bookmarkbackups')
    const oldBackup = join(backupDir, 'bookmarks-2025-01-01.jsonlz4')
    const newBackup = join(backupDir, 'bookmarks-2026-06-01.jsonlz4')
    writeFile(
      oldBackup,
      mozLz4Literal(
        JSON.stringify({
          children: [{ title: 'Old', type: 'text/x-moz-place', uri: 'https://old.example/' }]
        })
      )
    )
    writeFile(
      newBackup,
      mozLz4Literal(
        JSON.stringify({
          children: [
            { title: 'New', type: 'text/x-moz-place', uri: 'https://new.example/' },
            {
              title: 'Folder',
              type: 'text/x-moz-place-container',
              children: [{ title: 'Nested', type: 'text/x-moz-place', uri: 'https://nested.example/' }]
            }
          ]
        })
      )
    )
    const tOld = new Date(2025, 0, 1)
    const tNew = new Date(2026, 5, 1)
    utimesSync(oldBackup, tOld, tOld)
    utimesSync(newBackup, tNew, tNew)
    // Sensitive databases exist on disk but are never referenced.
    for (const name of ['places.sqlite', 'logins.json', 'key4.db', 'cookies.sqlite']) {
      writeFile(join(profileDir, name), 'sensitive')
    }

    const profiles = discoverBrowserProfiles('firefox', 'win32', fake.env, fake.home)
    assert.equal(profiles.length, 1)
    const entry = profiles[0]
    assert.deepEqual(entry.profile, {
      id: 'Profile0',
      name: 'Main',
      features: { bookmarks: 2, settings: true, extensions: 0 },
      bookmarksStatus: 'ok'
    })
    assert.equal(entry.firefoxBackupFile, newBackup)
    assert.equal(entry.bookmarksFile, null)
    assert.equal(entry.preferencesFile, null)
    assert.deepEqual(bookmarksFromProfile(entry), [
      { url: 'https://new.example/', title: 'New' },
      { url: 'https://nested.example/', title: 'Nested' }
    ])
    assert.deepEqual(settingsFromProfile(entry), {
      startupBehavior: 'urls',
      startupUrls: ['https://home.example/'],
      searchEngineUrl: 'https://duck.example/?q=%s'
    })
    for (const path of [entry.profileDir, entry.firefoxBackupFile, entry.firefoxPrefsFile, entry.firefoxSearchFile]) {
      assert.doesNotMatch(path, /places\.sqlite|logins\.json|key4\.db|cookies\.sqlite/i)
    }
    assert.deepEqual(discoverBrowserProfiles('zen', 'win32', fake.env, fake.home), [])

    // Zen has its own roaming profiles.ini location.
    const zenRoot = join(fake.roaming, 'zen')
    const zenProfile = join(zenRoot, 'Profiles', 'zen.default')
    writeFile(join(zenRoot, 'profiles.ini'), '[Profile0]\nName=Zen\nIsRelative=1\nPath=Profiles/zen.default\n')
    writeFile(join(zenProfile, 'prefs.js'), 'user_pref("browser.startup.page", 0);')
    const zen = discoverBrowserProfiles('zen', 'win32', fake.env, fake.home)
    assert.equal(zen.length, 1)
    assert.equal(zen[0].profile.name, 'Zen')
    assert.equal(zen[0].profile.features.settings, true)
    assert.equal(zen[0].profile.features.bookmarks, 0)
  } finally {
    rmSync(fake.home, { recursive: true, force: true })
  }
})

test('Arc discovery finds packaged and local profiles plus sidebar-only installs', () => {
  const fake = makeFakeBrowsers()
  try {
    const packageArc = join(
      fake.local,
      'Packages',
      'TheBrowserCompany.Arc_abc123',
      'LocalCache',
      'Local',
      'Arc'
    )
    const userData = join(packageArc, 'User Data')
    writeJson(join(userData, 'Local State'), {
      profile: { info_cache: { Default: { name: 'Personal' } } }
    })
    writeJson(join(userData, 'Default', 'Bookmarks'), {
      roots: { bookmark_bar: { children: [{ type: 'url', name: 'Arc link', url: 'https://arc.example/' }] } }
    })
    const validSidebar = {
      sidebar: {
        containers: [
          {
            spaces: [
              {
                id: 'space-1',
                title: 'Personal',
                newContainerIDs: [{ pinned: {} }, 'pinned-root', { unpinned: {} }, 'unpinned-root']
              }
            ],
            items: [
              { id: 'pinned-root' },
              { id: 'unpinned-root' },
              {
                id: 'tab-1',
                parentID: 'pinned-root',
                title: 'Arc tab',
                data: { tab: { savedURL: 'https://arc.example/tab', savedTitle: 'Arc tab' } }
              }
            ]
          }
        ]
      }
    }
    writeJson(join(packageArc, 'StorableSidebar.json'), validSidebar)
    // Sidebar-only local install produces a fallback profile.
    writeJson(join(fake.local, 'Arc', 'StorableSidebar.json'), validSidebar)

    const profiles = discoverBrowserProfiles('arc', 'win32', fake.env, fake.home)
    assert.equal(profiles.length, 2)
    const packaged = profiles.find((p) => p.profile.id === 'Default')
    assert.ok(packaged)
    assert.equal(packaged.profile.name, 'Personal')
    assert.equal(packaged.profile.features.bookmarks, 1)
    assert.equal(packaged.profile.arcSpaces, 1)
    assert.ok(packaged.arcSidebarPath.endsWith('StorableSidebar.json'))
    const sidebarOnly = profiles.find((p) => p.profile.id === 'arc')
    assert.ok(sidebarOnly)
    assert.equal(sidebarOnly.profileDir, null)
    assert.ok(sidebarOnly.arcSidebarPath.endsWith(join('Arc', 'StorableSidebar.json')))
    assert.equal(sidebarOnly.arcSidebarPath.includes('Packages'), false)
  } finally {
    rmSync(fake.home, { recursive: true, force: true })
  }
})

test('Chrome bookmarks detection: BOM, .bak fallback and clear status reasons', () => {
  const fake = makeFakeBrowsers()
  try {
    const userData = join(fake.local, 'Google', 'Chrome', 'User Data')
    writeJson(join(userData, 'Local State'), {
      profile: {
        info_cache: {
          Default: { name: 'Chamuditha' },
          'Profile 1': { name: 'EmptyBookmarks' },
          'Profile 2': { name: 'BrokenBookmarks' },
          'Profile 3': { name: 'BackupFallback' },
          'Profile 4': { name: 'LeftoverEmpty' },
          'Profile 5': { name: 'TopLevelChildren' },
          'Profile 6': { name: 'BackupOnly' },
          'Profile 8': { name: 'AccountBookmarksOnly' }
        }
      }
    })

    // A real Chrome Bookmarks file, UTF-8 BOM and all, as Chrome on Windows
    // writes it: profile name from Local State, bookmarks under roots.
    const defaultDir = join(userData, 'Default')
    mkdirSync(defaultDir, { recursive: true })
    writeFile(
      join(defaultDir, 'Bookmarks'),
      '\uFEFF' +
        JSON.stringify({
          checksum: 'fake',
          version: 1,
          roots: {
            bookmark_bar: {
              type: 'folder',
              name: 'Bookmarks bar',
              children: [
                { type: 'url', name: 'Chrome Bookmark', url: 'https://chrome.example/' },
                {
                  type: 'folder',
                  name: 'Reading',
                  children: [{ type: 'url', name: 'Nested', url: 'https://nested.example/' }]
                }
              ]
            },
            other: { type: 'folder', name: 'Other bookmarks', children: [] },
            synced: { type: 'folder', name: 'Mobile bookmarks', children: [] }
          }
        })
    )
    writeJson(join(defaultDir, 'Preferences'), { session: { restore_on_startup: 1 } })

    // Valid document, no saved links.
    writeJson(join(userData, 'Profile 1', 'Bookmarks'), {
      roots: { bookmark_bar: { type: 'folder', children: [] } }
    })
    // Present but not valid JSON.
    writeFile(join(userData, 'Profile 2', 'Bookmarks'), '{ definitely not json')
    // Primary corrupted, backup valid: fall back to Bookmarks.bak.
    writeFile(join(userData, 'Profile 2', 'Bookmarks.bak'), 'also broken')
    writeFile(join(userData, 'Profile 3', 'Bookmarks'), '{ broken')
    writeJson(join(userData, 'Profile 3', 'Bookmarks.bak'), {
      roots: {
        bookmark_bar: {
          type: 'folder',
          children: [{ type: 'url', name: 'From backup', url: 'https://backup.example/' }]
        }
      }
    })
    // Leftover empty profile folder listed in Local State: not a real profile.
    mkdirSync(join(userData, 'Profile 4'), { recursive: true })
    // Top-level children fallback.
    writeJson(join(userData, 'Profile 5', 'Bookmarks'), {
      children: [{ type: 'url', name: 'Top level', url: 'https://toplevel.example/' }]
    })
    // Only Bookmarks.bak exists (primary missing).
    writeJson(join(userData, 'Profile 6', 'Bookmarks.bak'), {
      roots: {
        bookmark_bar: {
          type: 'folder',
          children: [{ type: 'url', name: 'Bak only', url: 'https://bakonly.example/' }]
        }
      }
    })
    // Signed-in Chrome profile with no local Bookmarks file: account bookmarks
    // live in AccountBookmarks. This is the real-world case where the panel
    // used to say "No bookmarks file in this profile".
    writeJson(join(userData, 'Profile 8', 'AccountBookmarks'), {
      checksum: 'fake',
      roots: {
        bookmark_bar: {
          type: 'folder',
          children: [{ type: 'url', name: 'Account link', url: 'https://account.example/' }]
        }
      }
    })

    const profiles = discoverBrowserProfiles('chrome', 'win32', fake.env, fake.home)
    const byId = Object.fromEntries(profiles.map((entry) => [entry.profile.id, entry]))
    assert.deepEqual(
      profiles.map((entry) => entry.profile.id),
      ['Default', 'Profile 1', 'Profile 2', 'Profile 3', 'Profile 5', 'Profile 6', 'Profile 8']
    )

    // The reported Chrome bug: detected profile with a real Bookmarks store
    // must report and import links instead of "None found".
    const chamuditha = byId.Default
    assert.equal(chamuditha.profile.name, 'Chamuditha')
    assert.equal(chamuditha.profile.features.bookmarks, 2)
    assert.equal(chamuditha.profile.bookmarksStatus, 'ok')
    assert.equal(describeBrowserBookmarksStatus(chamuditha.profile), '2 found')
    assert.deepEqual(bookmarksFromProfile(chamuditha), [
      { url: 'https://chrome.example/', title: 'Chrome Bookmark' },
      { url: 'https://nested.example/', title: 'Nested' }
    ])
    assert.ok(chamuditha.bookmarksFile.endsWith(join('Default', 'Bookmarks')))

    assert.equal(byId['Profile 1'].profile.bookmarksStatus, 'empty')
    assert.equal(describeBrowserBookmarksStatus(byId['Profile 1'].profile), 'No bookmarks saved yet')
    assert.equal(byId['Profile 2'].profile.bookmarksStatus, 'unreadable')
    assert.equal(
      describeBrowserBookmarksStatus(byId['Profile 2'].profile),
      "Bookmarks file couldn't be read"
    )
    assert.equal(byId['Profile 2'].profile.features.bookmarks, 0)
    assert.ok(byId['Profile 2'].bookmarksFile.endsWith(join('Profile 2', 'Bookmarks')))

    assert.equal(byId['Profile 3'].profile.bookmarksStatus, 'ok')
    assert.ok(byId['Profile 3'].bookmarksFile.endsWith('Bookmarks.bak'))
    assert.deepEqual(bookmarksFromProfile(byId['Profile 3']), [
      { url: 'https://backup.example/', title: 'From backup' }
    ])
    assert.equal(byId['Profile 5'].profile.bookmarksStatus, 'ok')
    assert.equal(byId['Profile 5'].profile.features.bookmarks, 1)
    assert.equal(byId['Profile 6'].profile.bookmarksStatus, 'ok')
    assert.ok(byId['Profile 6'].bookmarksFile.endsWith('Bookmarks.bak'))
    assert.equal(byId['Profile 8'].profile.bookmarksStatus, 'ok')
    assert.equal(byId['Profile 8'].profile.features.bookmarks, 1)
    assert.equal(describeBrowserBookmarksStatus(byId['Profile 8'].profile), '1 found')
    assert.ok(byId['Profile 8'].bookmarksFile.endsWith('AccountBookmarks'))
    assert.deepEqual(bookmarksFromProfile(byId['Profile 8']), [
      { url: 'https://account.example/', title: 'Account link' }
    ])

    // A profile with only a Preferences file still counts (settings import)
    // but its missing bookmark store is explained clearly.
    writeJson(join(userData, 'Profile 7', 'Preferences'), {
      session: { restore_on_startup: 5 }
    })
    const withPrefsOnly = discoverBrowserProfiles('chrome', 'win32', fake.env, fake.home).find(
      (entry) => entry.profile.id === 'Profile 7'
    )
    assert.ok(withPrefsOnly)
    assert.equal(withPrefsOnly.profile.bookmarksStatus, 'missing')
    assert.equal(withPrefsOnly.profile.features.bookmarks, 0)
    assert.equal(withPrefsOnly.profile.features.settings, true)
    assert.equal(
      describeBrowserBookmarksStatus(withPrefsOnly.profile),
      'No bookmarks file in this profile'
    )
  } finally {
    rmSync(fake.home, { recursive: true, force: true })
  }
})

test('stricter detection: leftover empty Zen/Firefox/Chromium folders are not detected', () => {
  const fake = makeFakeBrowsers()
  try {
    // Zen profiles.ini lists a leftover empty folder and a missing folder.
    const zenRoot = join(fake.roaming, 'zen')
    mkdirSync(join(zenRoot, 'Profiles', 'zen.empty-leftover'), { recursive: true })
    writeFile(
      join(zenRoot, 'profiles.ini'),
      `[Profile0]
Name=Leftover
IsRelative=1
Path=Profiles/zen.empty-leftover

[Profile1]
Name=Ghost
IsRelative=1
Path=Profiles/does-not-exist
`
    )
    assert.deepEqual(discoverBrowserProfiles('zen', 'win32', fake.env, fake.home), [])

    // Same leftover entry for Firefox is skipped too.
    const ffRoot = join(fake.roaming, 'Mozilla', 'Firefox')
    mkdirSync(join(ffRoot, 'Profiles', 'ff.empty-leftover'), { recursive: true })
    writeFile(
      join(ffRoot, 'profiles.ini'),
      '[Profile0]\nName=Leftover\nIsRelative=1\nPath=Profiles/ff.empty-leftover\n'
    )
    assert.deepEqual(discoverBrowserProfiles('firefox', 'win32', fake.env, fake.home), [])

    // Once a real store exists (prefs.js), the same profile is detected.
    writeFile(
      join(zenRoot, 'Profiles', 'zen.empty-leftover', 'prefs.js'),
      'user_pref("browser.startup.page", 0);'
    )
    const zen = discoverBrowserProfiles('zen', 'win32', fake.env, fake.home)
    assert.equal(zen.length, 1)
    assert.equal(zen[0].profile.id, 'Profile0')
    assert.equal(zen[0].profile.features.settings, true)
    assert.equal(zen[0].profile.bookmarksStatus, 'missing')
    assert.equal(
      describeBrowserBookmarksStatus(zen[0].profile),
      'No bookmarks file in this profile'
    )

    // Detection needs both: an installed executable AND a real usable profile.
    // Leftover profile data from an uninstalled browser (old Zen folder) stays
    // Not found, and an executable with no profile store is not offered.
    const engine = read('src/main/browserEngine.ts')
    assert.match(engine, /const detected = info\.detected && profiles\.length > 0/)
    assert.match(engine, /profiles: detected \? publicBrowserProfiles\(profiles\) : \[\]/)
    assert.doesNotMatch(engine, /detected: profiles\.length > 0/)
    assert.doesNotMatch(engine, /info\.detected \|\| profiles\.length/)
  } finally {
    rmSync(fake.home, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// Static privacy/footprint guardrails
// ---------------------------------------------------------------------------

test('profile discovery only opens allow-listed files and never sensitive databases', () => {
  const discovery = read('src/main/browserProfiles.ts')
  const engine = read('src/main/browserEngine.ts')
  // Only bookmark/preference/extension/sidebar files are referenced.
  for (const allowed of [
    "'Local State'",
    "'Bookmarks'",
    "'AccountBookmarks'",
    "'Preferences'",
    "'manifest.json'",
    "'profiles.ini'",
    "'prefs.js'",
    "'bookmarkbackups'",
    "'search.json.mozlz4'",
    "'StorableSidebar.json'",
    "'Extensions'"
  ]) {
    assert.ok(discovery.includes(allowed), 'missing allow-listed read: ' + allowed)
  }
  for (const source of [discovery, engine]) {
    assert.doesNotMatch(
      source,
      /'History'|'Login Data'|'Cookies'|'Web Data'|'places\.sqlite'|'logins\.json'|'key4\.db'|'formhistory\.sqlite'/
    )
  }
  // Discovery never writes; only the engine copies extension folders, and
  // only into Lenore's own data directory.
  assert.doesNotMatch(discovery, /writeFileSync|mkdirSync|cpSync|rmSync|renameSync|unlinkSync/)
  assert.match(
    engine,
    /cpSync\(ext\.dir, dest, \{ recursive: true \}\)[\s\S]{0,120}loadUnpacked\(dest\)/
  )
  assert.match(engine, /getDataDir\(\),[\s\S]{0,60}'ImportedExtensions'/)
  // No new IPC channel: profile import rides the frozen bookmarks channel.
  const policies = read('src/main/ipcPolicies.ts')
  assert.doesNotMatch(policies, /browser-profile|import-from-browser|profile-import/i)
  const main = read('src/main/index.ts')
  assert.match(main, /handle\('lenore:onboarding-import-bookmarks', \(_e, payload\?: unknown\) =>/)
})
