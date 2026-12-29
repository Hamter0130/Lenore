// First-run onboarding (Prompt 7): gating, finish/skip defaults, browser
// detection candidates and the Netscape bookmarks HTML parser. Fake data only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ONBOARDING_BROWSERS,
  ONBOARDING_GLASS_STYLES,
  ONBOARDING_IMPORT_KINDS,
  ONBOARDING_LOOK_PRESETS,
  ONBOARDING_STEPS,
  browserInstallCandidates,
  decodeHtmlEntities,
  detectBrowsers,
  formatBookmarksImportMessage,
  normalizeBookmarkImportUrl,
  normalizeOnboardingFingerprintMode,
  parseBookmarksHtml,
  resolveOnboardingPlan,
  shouldShowFirstRun
} from '../src/shared/onboarding.ts'
import {
  DEFAULT_PLATFORM_STYLE,
  PLATFORM_STYLES,
  formatShortcutForPlatform,
  normalizePlatformStyle,
  platformStyleFromHost,
  platformStyleLabel
} from '../src/shared/platformStyle.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

// ---------------------------------------------------------------------------
// Gating
// ---------------------------------------------------------------------------

test('firstRunCompleted gating: only an explicit false shows the wizard', () => {
  assert.equal(shouldShowFirstRun({ firstRunCompleted: false }), true)
  assert.equal(shouldShowFirstRun({ firstRunCompleted: true }), false)
  // Legacy stores omit the key; they already belong to set-up users.
  assert.equal(shouldShowFirstRun({}), false)
  assert.equal(shouldShowFirstRun({ firstRunCompleted: undefined }), false)
  assert.equal(shouldShowFirstRun(null), false)
  assert.equal(shouldShowFirstRun(undefined), false)
})

test('store defaults and migration: fresh profiles start false, legacy stores become true', () => {
  const store = read('src/main/store.ts')
  // Fresh store defaults: host-derived OS style and onboarding armed.
  assert.match(
    store,
    /savedWallpapers: \[\],[\s\S]{0,140}platformStyle: platformStyleFromHost\(process\.platform\),[\s\S]{0,80}firstRunCompleted: false,[\s\S]{0,80}vaultNeverSaveOrigins: \[\]/
  )
  // Load normalization: only an explicit stored false keeps the wizard armed.
  assert.match(store, /firstRunCompleted: rawSettings\.firstRunCompleted !== false/)
  // OS style is validated on load and falls back to the host default.
  assert.match(
    store,
    /platformStyle: normalizePlatformStyle\(\s*rawSettings\.platformStyle,\s*platformStyleFromHost\(process\.platform\)/
  )
  // Engine sanitizes the flag to a strict boolean and OS style to a known id.
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /patch\.firstRunCompleted === true/)
  assert.match(engine, /patch\.platformStyle !== undefined/)
  assert.match(
    engine,
    /normalizePlatformStyle\(\s*patch\.platformStyle,\s*platformStyleFromHost\(process\.platform\)/
  )
})

// ---------------------------------------------------------------------------
// Finish / skip defaults
// ---------------------------------------------------------------------------

test('skip forces safe defaults even when a hostile payload supplies other choices', () => {
  const plan = resolveOnboardingPlan({
    skipped: true,
    fingerprintMode: 'extreme',
    drmPlayback: true,
    themePresetId: 'lenore-twilight',
    glassStyle: 'frosted'
  })
  assert.equal(plan.skipped, true)
  assert.equal(plan.fingerprintMode, 'standard')
  assert.equal(plan.drmPlayback, false)
  assert.equal(plan.theme, null)
  assert.equal(plan.platformStyle, DEFAULT_PLATFORM_STYLE)
  // Skipping leaves the host-derived OS style already stored on the profile.
  assert.equal('platformStyle' in plan.settingsPatch, false)
  assert.deepEqual(plan.settingsPatch, {
    firstRunCompleted: true,
    shieldsFingerprintMode: 'standard',
    drmPlayback: false
  })
})

test('finish applies validated privacy choices, OS style and theme preset', () => {
  const plan = resolveOnboardingPlan({
    skipped: false,
    fingerprintMode: 'extreme',
    drmPlayback: true,
    themePresetId: 'lenore-twilight',
    glassStyle: 'frosted',
    platformStyle: 'macos'
  })
  assert.equal(plan.skipped, false)
  assert.equal(plan.fingerprintMode, 'extreme')
  assert.equal(plan.drmPlayback, true)
  assert.equal(plan.platformStyle, 'macos')
  assert.deepEqual(plan.settingsPatch, {
    firstRunCompleted: true,
    shieldsFingerprintMode: 'extreme',
    drmPlayback: true,
    platformStyle: 'macos'
  })
  assert.ok(plan.theme)
  assert.equal(plan.theme.id, 'lenore-twilight')
  assert.equal(plan.theme.name, 'Lenore Twilight')
  assert.equal(plan.theme.glassStyle, 'frosted')
  assert.ok(Array.isArray(plan.theme.colors) && plan.theme.colors.length >= 2)
  // The plan is a copy, never a reference to the shared preset object.
  assert.notEqual(plan.theme, ONBOARDING_LOOK_PRESETS)
})

test('finish without explicit choices falls back to Standard, DRM off and no theme change', () => {
  for (const raw of [undefined, null, 'junk', 42, [], {}]) {
    const plan = resolveOnboardingPlan(raw)
    assert.equal(plan.fingerprintMode, 'standard')
    assert.equal(plan.drmPlayback, false)
    assert.equal(plan.theme, null)
    assert.equal(plan.settingsPatch.firstRunCompleted, true)
    assert.equal(plan.settingsPatch.shieldsFingerprintMode, 'standard')
    assert.equal(plan.settingsPatch.drmPlayback, false)
    assert.equal(plan.platformStyle, 'windows')
    assert.equal(plan.settingsPatch.platformStyle, 'windows')
  }
})

test('OS style choice: valid ids persist, junk falls back to Windows, skip leaves it untouched', () => {
  for (const id of ['windows', 'macos', 'linux']) {
    const plan = resolveOnboardingPlan({ skipped: false, platformStyle: id })
    assert.equal(plan.platformStyle, id)
    assert.equal(plan.settingsPatch.platformStyle, id)
  }
  for (const junk of ['mac', 'darwin', 'MACOS', 'Linux', 42, null, undefined, {}]) {
    const plan = resolveOnboardingPlan({ skipped: false, platformStyle: junk })
    assert.equal(plan.platformStyle, 'windows')
    assert.equal(plan.settingsPatch.platformStyle, 'windows')
  }
  const skipped = resolveOnboardingPlan({ skipped: true, platformStyle: 'macos' })
  assert.equal(skipped.platformStyle, DEFAULT_PLATFORM_STYLE)
  assert.equal('platformStyle' in skipped.settingsPatch, false)
})

test('platform style defaults, normalization and shortcut hint formatting', () => {
  assert.equal(DEFAULT_PLATFORM_STYLE, 'windows')
  assert.deepEqual(
    PLATFORM_STYLES.map((s) => s.id),
    ['windows', 'macos', 'linux']
  )
  for (const option of PLATFORM_STYLES) {
    assert.ok(option.label)
    assert.ok(option.description)
  }
  assert.equal(platformStyleFromHost('darwin'), 'macos')
  assert.equal(platformStyleFromHost('linux'), 'linux')
  assert.equal(platformStyleFromHost('win32'), 'windows')
  assert.equal(platformStyleFromHost('freebsd'), 'windows')
  assert.equal(platformStyleFromHost(undefined), 'windows')
  assert.equal(normalizePlatformStyle('macos'), 'macos')
  assert.equal(normalizePlatformStyle('nope'), 'windows')
  assert.equal(normalizePlatformStyle('nope', 'linux'), 'linux')
  assert.equal(normalizePlatformStyle(undefined, 'macos'), 'macos')
  assert.equal(platformStyleLabel('macos'), 'macOS')
  assert.equal(platformStyleLabel('junk'), 'Windows')

  // macOS hints use Apple symbols in Apple modifier order.
  assert.equal(formatShortcutForPlatform('Ctrl+T', 'macos'), '⌘T')
  assert.equal(formatShortcutForPlatform('Ctrl+Shift+T', 'macos'), '⇧⌘T')
  assert.equal(formatShortcutForPlatform('Alt+Ctrl+N', 'macos'), '⌥⌘N')
  assert.equal(formatShortcutForPlatform('Ctrl+Left', 'macos'), '⌘←')
  assert.equal(formatShortcutForPlatform('Ctrl+Shift+\\', 'macos'), '⇧⌘\\')
  // Windows and Linux keep canonical Ctrl+... labels.
  assert.equal(formatShortcutForPlatform('Ctrl+Shift+T', 'windows'), 'Ctrl+Shift+T')
  assert.equal(formatShortcutForPlatform('Alt+Ctrl+N', 'linux'), 'Ctrl+Alt+N')
  // Invalid combos are returned untouched so labels never vanish.
  assert.equal(formatShortcutForPlatform('', 'macos'), '')
  assert.equal(formatShortcutForPlatform('Ctrl+', 'macos'), 'Ctrl+')
  assert.equal(formatShortcutForPlatform('Hyper+Q', 'macos'), 'Hyper+Q')
})

test('onboarding steps and import kinds exclude History / Passwords stubs', () => {
  assert.deepEqual(
    ONBOARDING_STEPS.map((s) => s.id),
    ['import', 'os', 'privacy', 'look']
  )
  for (const step of ONBOARDING_STEPS) assert.ok(step.label)
  assert.deepEqual(
    ONBOARDING_IMPORT_KINDS.map((k) => k.id),
    ['bookmarks', 'arc']
  )
  for (const kind of ONBOARDING_IMPORT_KINDS) {
    assert.ok(kind.label)
    assert.equal('prototype' in kind, false)
  }
  const onboarding = read('src/shared/onboarding.ts')
  assert.doesNotMatch(onboarding, /prototype: true/)
  assert.doesNotMatch(onboarding, /'history'|'passwords'/)
})

test('finish rejects non-preset, wallpaper and malformed theme/glass values', () => {
  const wallpaper = resolveOnboardingPlan({ skipped: false, themePresetId: 'wallpaper' })
  assert.equal(wallpaper.theme, null)
  const tint = resolveOnboardingPlan({ skipped: false, themePresetId: 'wallpaper-tint' })
  assert.equal(tint.theme, null)
  const unknown = resolveOnboardingPlan({ skipped: false, themePresetId: 'not-a-preset' })
  assert.equal(unknown.theme, null)
  const objectId = resolveOnboardingPlan({ skipped: false, themePresetId: { id: 'lenore-dark' } })
  assert.equal(objectId.theme, null)

  const badGlass = resolveOnboardingPlan({
    skipped: false,
    themePresetId: 'lenore-dark',
    glassStyle: 'not-a-glass'
  })
  assert.equal(badGlass.theme?.glassStyle, 'acrylic')
  // Retired 'liquid' lens migrates to frosted like normalizeGlassStyle.
  const legacyGlass = resolveOnboardingPlan({
    skipped: false,
    themePresetId: 'lenore-dark',
    glassStyle: 'liquid'
  })
  assert.equal(legacyGlass.theme?.glassStyle, 'frosted')

  // Fingerprint/DRM values outside their exact opt-ins stay safe.
  const junk = resolveOnboardingPlan({
    skipped: false,
    fingerprintMode: 'EXTREME',
    drmPlayback: 'yes',
    themePresetId: 'lenore-ocean'
  })
  assert.equal(junk.fingerprintMode, 'standard')
  assert.equal(junk.drmPlayback, false)
  assert.equal(junk.theme?.name, 'Lenore Cobalt')
  assert.equal(normalizeOnboardingFingerprintMode('extreme'), 'extreme')
  assert.equal(normalizeOnboardingFingerprintMode('standard'), 'standard')
  assert.equal(normalizeOnboardingFingerprintMode(undefined), 'standard')
})

test('look presets and glass styles come from the real Settings options', () => {
  assert.ok(ONBOARDING_LOOK_PRESETS.length >= 6)
  const ids = ONBOARDING_LOOK_PRESETS.map((p) => p.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const preset of ONBOARDING_LOOK_PRESETS) {
    assert.ok(preset.name)
    assert.ok(preset.gradient && preset.gradient.length > 0)
    assert.ok(preset.accent.startsWith('#'))
  }
  assert.deepEqual(
    ONBOARDING_GLASS_STYLES.map((g) => g.value),
    ['solid', 'acrylic', 'frosted', 'liquid-glass']
  )
})

// ---------------------------------------------------------------------------
// Browser detection (install paths only, no profile scraping)
// ---------------------------------------------------------------------------

test('browser detection marks installed executables and never throws', () => {
  const winEnv = {
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\Fake\\AppData\\Local'
  }
  const exists = (p) => /Brave-Browser|msedge\.exe|firefox\.exe/.test(p)
  const list = detectBrowsers(exists, 'win32', winEnv, 'C:\\Users\\Fake')
  assert.deepEqual(
    list.map((b) => b.id),
    ONBOARDING_BROWSERS.map((b) => b.id)
  )
  assert.deepEqual(list.map((b) => b.id), ['chrome', 'brave', 'edge', 'firefox', 'zen'])
  assert.deepEqual(
    list.filter((b) => b.detected).map((b) => b.id),
    ['brave', 'edge', 'firefox']
  )

  // A stat failure counts as not detected.
  const throwing = detectBrowsers(
    () => {
      throw new Error('EACCES')
    },
    'win32',
    winEnv,
    'C:\\Users\\Fake'
  )
  assert.equal(throwing.every((b) => b.detected === false), true)

  // No browser executable -> all listed but undetected.
  const none = detectBrowsers(() => false, 'darwin', {}, '/Users/fake')
  assert.equal(none.length, 5)
  assert.equal(none.some((b) => b.detected), false)
})

test('detection candidates are install locations only, never browser profile data', () => {
  const platforms = ['win32', 'darwin', 'linux']
  const env = {
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\Fake\\AppData\\Local'
  }
  for (const platform of platforms) {
    const candidates = browserInstallCandidates(platform, env, platform === 'win32' ? 'C:\\Users\\Fake' : '/home/fake')
    for (const id of ['chrome', 'brave', 'edge', 'firefox', 'zen']) {
      assert.ok(candidates[id].length > 0, platform + ' ' + id)
      for (const candidate of candidates[id]) {
        assert.doesNotMatch(
          candidate,
          /User Data|\\Profiles\\|\/Profiles\/|Application Support|Login Data|Web Data|Cookies|Local State|\.sqlite|key[34]\.db/i,
          'must not touch profile data: ' + candidate
        )
      }
    }
  }
})

// ---------------------------------------------------------------------------
// Bookmarks HTML parser (fake fixture shaped like Chrome/Firefox exports)
// ---------------------------------------------------------------------------

const FIXTURE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. It will be read and overwritten. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000002" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://example.com/a?x=1&amp;y=2" ADD_DATE="1700000001">Example &amp; Co</A>
        <DT><A HREF='https://example.org/docs' icon="data:image/png;base64,AAAA">Docs &lt;Guide&gt; <b>v2</b></A>
        <DT><A HREF=https://unquoted.example/path>Unquoted Link</A>
        <DT><A HREF="javascript:alert(1)">Bad JS</A>
        <DT><A HREF="&#106;avascript:alert(2)">Encoded Bad JS</A>
        <DT><A HREF="data:text/html,hi">Bad Data</A>
        <DT><A HREF="file:///C:/secret.txt">Local file</A>
        <DT><A HREF="chrome://settings">Internal</A>
        <DT><A HREF="https://example.com/a?x=1&amp;y=2">Duplicate</A>
        <DT><A HREF="https://user.example/&#x2603;">Snow &#x2603; &#169;</A>
        <DT><A>No href</A>
        <DT><A HREF="not a url">Malformed</A>
        <DT><A HREF="https://missing-title.example/">   </A>
    </DL><p>
    <DT><H3>Reading</H3>
    <DL><p>
        <DT><A HREF="http://plain.example/">Plain HTTP</A>
        <DT><A HREF="https://example.com/a?x=1&y=2">Bare amp duplicate</A>
    </DL><p>
</DL><p>
`;

test('parseBookmarksHtml imports http(s) links, decodes entities and counts folders', () => {
  const parsed = parseBookmarksHtml(FIXTURE)
  assert.deepEqual(
    parsed.bookmarks.map((b) => b.url),
    [
      'https://example.com/a?x=1&y=2',
      'https://example.org/docs',
      'https://unquoted.example/path',
      'https://user.example/\u2603',
      'https://missing-title.example/',
      'http://plain.example/'
    ]
  )
  assert.deepEqual(
    parsed.bookmarks.map((b) => b.title),
    [
      'Example & Co',
      'Docs <Guide> v2',
      'Unquoted Link',
      'Snow \u2603 \u00A9',
      'https://missing-title.example/',
      'Plain HTTP'
    ]
  )
  assert.equal(parsed.folders, 2)
  // Rejected: js, encoded js, data, file, chrome, duplicate, no-href, malformed,
  // bare-amp duplicate.
  assert.equal(parsed.skipped, 9)
  assert.equal(parsed.truncated, false)
})

test('parseBookmarksHtml never throws on empty, malformed or non-string input', () => {
  assert.deepEqual(parseBookmarksHtml(''), { bookmarks: [], folders: 0, skipped: 0, truncated: false })
  assert.deepEqual(parseBookmarksHtml(null), { bookmarks: [], folders: 0, skipped: 0, truncated: false })
  assert.deepEqual(parseBookmarksHtml(undefined), { bookmarks: [], folders: 0, skipped: 0, truncated: false })
  assert.deepEqual(parseBookmarksHtml({}), { bookmarks: [], folders: 0, skipped: 0, truncated: false })
  // Unclosed anchor / garbage tags / unclosed folder heading are simply ignored.
  const junk = '<DL><p><DT><A HREF="https://ok.example/">Ok</A><DT><A HREF="https://broken.example/>No close<H3>Unclosed'
  const parsed = parseBookmarksHtml(junk)
  assert.deepEqual(parsed.bookmarks, [{ url: 'https://ok.example/', title: 'Ok' }])
  assert.equal(parsed.folders, 0)
  // No anchors at all in an unrelated HTML page.
  assert.equal(parseBookmarksHtml('<html><body><p>Hello</p></body></html>').bookmarks.length, 0)
})

test('parseBookmarksHtml caps imported entries and marks truncation', () => {
  const html = [1, 2, 3, 4].map((n) => `<DT><A HREF="https://example.com/${n}">Link ${n}</A>`).join('\n')
  const parsed = parseBookmarksHtml(html, { maxBookmarks: 2 })
  assert.equal(parsed.bookmarks.length, 2)
  assert.equal(parsed.truncated, true)
  assert.deepEqual(parsed.bookmarks.map((b) => b.title), ['Link 1', 'Link 2'])
  // A max of zero adds nothing and flags truncation on the first valid link.
  const none = parseBookmarksHtml(html, { maxBookmarks: 0 })
  assert.equal(none.bookmarks.length, 0)
  assert.equal(none.truncated, true)
})

test('URL safety: only http/https with a hostname, bounded length, no control characters', () => {
  assert.equal(normalizeBookmarkImportUrl('https://example.com/'), 'https://example.com/')
  assert.equal(normalizeBookmarkImportUrl(' http://example.com/a '), 'http://example.com/a')
  for (const bad of [
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    '&#106;avascript:alert(1)',
    'data:text/html,<h1>x</h1>',
    'file:///etc/passwd',
    'chrome://settings',
    'about:blank',
    'ftp://example.com/file',
    'mailto:someone@example.com',
    'lenore://home',
    'https://exa mple.com/',
    'https://example.com/\u0000x',
    'https://example.com/' + 'a'.repeat(2100),
    '',
    '   ',
    123,
    null
  ]) {
    assert.equal(normalizeBookmarkImportUrl(bad), null, String(bad))
  }
})

test('HTML entity decoding handles named, decimal and hex entities safely', () => {
  assert.equal(decodeHtmlEntities('Tom &amp; Jerry &lt;3 &#39;ok&#39; &#x2603;'), "Tom & Jerry <3 'ok' \u2603")
  assert.equal(decodeHtmlEntities('&unknown; &amp;'), '&unknown; &')
  // Out-of-range / surrogate code points are left untouched rather than throwing.
  assert.equal(decodeHtmlEntities('&#x110000; &#xD800; &#0;'), '&#x110000; &#xD800; &#0;')
  assert.equal(decodeHtmlEntities('plain text'), 'plain text')
  assert.equal(decodeHtmlEntities(''), '')
})

test('import summary message is accurate and bounded', () => {
  assert.equal(
    formatBookmarksImportMessage({ ok: true, added: 3, skipped: 1, folders: 2 }),
    'Imported 3 bookmarks from 2 folders (1 skipped).'
  )
  assert.equal(
    formatBookmarksImportMessage({ ok: true, added: 1, skipped: 0, folders: 0 }),
    'Imported 1 bookmark.'
  )
  assert.match(
    formatBookmarksImportMessage({ ok: true, added: 0, skipped: 2, folders: 1 }),
    /No bookmarks were added\. 2 entries skipped/
  )
  assert.match(
    formatBookmarksImportMessage({ ok: true, added: 0, skipped: 0, folders: 0 }),
    /No bookmarks were found/
  )
})

// ---------------------------------------------------------------------------
// Wiring / scope assertions
// ---------------------------------------------------------------------------

test('new onboarding IPC channels are allowlisted for the shell role only', () => {
  const policies = read('src/main/ipcPolicies.ts')
  const channels = [
    'lenore:onboarding-detect-browsers',
    'lenore:onboarding-import-bookmarks',
    'lenore:onboarding-complete'
  ]
  for (const channel of channels) {
    assert.match(policies, new RegExp(`'${channel}': SHELL,`), channel + ' must be shell-only')
    assert.doesNotMatch(
      policies,
      new RegExp(`'${channel}': (BRIDGE_VIEWS|SHELL_OVERLAY|SHELL_POPUP|OVERLAY_ONLY|POPUP_ONLY|PAGE_ONLY|SHELL_PAGE)`)
    )
  }
  const main = read('src/main/index.ts')
  assert.match(main, /handle\('lenore:onboarding-detect-browsers'/)
  assert.match(main, /handle\('lenore:onboarding-import-bookmarks'/)
  assert.match(main, /handle\('lenore:onboarding-complete', \(_e, payload: unknown\) => eng\.completeOnboarding\(payload\)\)/)
})

test('onboarding bridge methods live only in the shell preload', () => {
  const shell = read('src/preload/bridge/shell.ts')
  assert.match(shell, /detectOnboardingBrowsers:/)
  assert.match(shell, /importBookmarksHtmlFromFile:/)
  assert.match(shell, /completeOnboarding:/)
  assert.match(shell, /ipcRenderer\.invoke\('lenore:onboarding-complete', payload\)/)
  for (const file of [
    'src/preload/bridge/common.ts',
    'src/preload/bridge/overlay.ts',
    'src/preload/bridge/popup.ts',
    'src/preload/overlayPreload.ts',
    'src/preload/popupPreload.ts',
    'src/preload/webViewPreload.ts'
  ]) {
    const source = read(file)
    assert.doesNotMatch(source, /onboarding/, file + ' must not expose onboarding IPC')
  }
})

test('engine validates finish payloads and imports only user-picked HTML files', () => {
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /completeOnboarding\(payload: unknown\): OnboardingFinishResult/)
  assert.match(engine, /resolveOnboardingPlan\(payload\)/)
  assert.match(engine, /async importBookmarksHtmlFromFile\(\)/)
  assert.match(engine, /parseBookmarksHtml\(readFileSync\(filePath, 'utf-8'\)\)/)
  assert.match(engine, /title: 'Import bookmarks'/)
  // Arc import is a user-picked JSON file only (StorableSidebar.json).
  assert.match(engine, /async importArcFromFile\(\): Promise<ArcImportResult>/)
  assert.match(engine, /Arc sidebar export \(StorableSidebar\.json\)/)
  assert.match(engine, /parseArcSidebar\(/)
  assert.match(engine, /applyArcImport\(/)
  // The wizard never touches browser profile directories or databases.
  assert.doesNotMatch(engine, /User Data|Login Data|logins\.json|places\.sqlite/i)
})

test('shell shows the wizard from firstRunCompleted, blocks page views, and reopens from Settings', () => {
  const app = read('src/renderer/src/App.tsx')
  assert.match(app, /shouldShowFirstRun\(snapshot\?\.settings\)/)
  assert.match(app, /const anyModalOpen =\s*showFirstRun \|\|/)
  assert.match(app, /<FirstRunWizard/)
  assert.match(app, /window\.lenore\.updateSettings\(\{ firstRunCompleted: false \}\)/)

  const settings = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(settings, /onReplaySetup\?: \(\) => void/)
  assert.match(settings, /data-replay-onboarding/)
  assert.match(settings, /Replay setup wizard/)
  assert.match(settings, /onReplaySetup\?\.\(\)/)

  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  assert.match(wizard, /role="dialog"/)
  assert.match(wizard, /aria-modal="true"/)
  assert.match(wizard, /Extreme mode can break web apps/)
  assert.match(wizard, /Skip setup/)
  assert.match(wizard, /Get started/)
  assert.match(wizard, /importBookmarksHtmlFromFile/)
  assert.match(wizard, /completeOnboarding/)
  // DRM defaults off in the wizard's initial state.
  assert.match(wizard, /useState\(settings\.drmPlayback === true\)/)
  assert.match(wizard, /data-onboarding-extreme-warning/)
  // No History / Passwords prototype stubs remain.
  assert.doesNotMatch(wizard, /Prototype importer stub|Prototype|ONBOARDING_IMPORT_KINDS/)
  assert.doesNotMatch(wizard, /HistoryIcon|KeyRound|LucideHistory/)
  assert.doesNotMatch(wizard, /\bHistory\b/)
  assert.doesNotMatch(wizard, /\bPasswords\b/)
  // Real file-picked importers: bookmarks HTML + Arc sidebar JSON.
  assert.match(wizard, /importArcFromFile/)
  assert.match(wizard, /data-onboarding-import-arc/)
  assert.match(wizard, /data-onboarding-import-bookmarks/)
  assert.match(wizard, /StorableSidebar\.json/)
  // Opening hero reuses the homepage morph logo and respects reduced motion.
  assert.match(wizard, /LenoreMorphLogo/)
  assert.match(wizard, /controlledGoal=\{heroStage === 'flame' \? 0 : 1\}/)
  assert.match(wizard, /prefers-reduced-motion: reduce/)
  assert.match(wizard, /Surf in Style\./)
  assert.match(wizard, /data-hero-stage=/)
  // OS choice step with honest copy about what it controls.
  assert.match(wizard, /data-onboarding-os=/)
  assert.match(wizard, /PLATFORM_STYLES\.map/)
  assert.match(wizard, /data-onboarding-os-note/)
  assert.match(wizard, /shortcut hints/i)
  assert.match(wizard, /custom buttons on the right/i)
  assert.match(wizard, /platformStyle/)
})

test('first-run takeover hides shell chrome and OS style wires shortcut hints', () => {
  const app = read('src/renderer/src/App.tsx')
  assert.match(app, /data-first-run=\{showFirstRun \? 'true' : undefined\}/)
  assert.match(app, /data-os-style=\{platformStyle\}/)
  assert.match(app, /PlatformStyleContext\.Provider value=\{platformStyle\}/)
  assert.match(app, /formatShortcutForPlatform\('Ctrl\+T', platformStyle\)/)
  assert.match(app, /formatShortcutForPlatform\('Ctrl\+S', platformStyle\)/)

  const css = read('src/renderer/src/index.css')
  assert.match(
    css,
    /\[data-lenore-shell\]\[data-first-run='true'\] > \*:not\(\.fr-overlay\)\s*\{\s*display: none !important;/
  )
  assert.match(css, /\.fr-overlay\s*\{[\s\S]{0,900}isolation: isolate/)
  assert.match(css, /\.fr-shell\s*\{[\s\S]{0,900}backdrop-filter: blur\(22px\)/)
  assert.match(css, /\.fr-grain\s*\{/)
  assert.match(css, /\.fr-hero-mark \.home-morph-logo\s*\{/)
  assert.match(
    css,
    /@media \(prefers-reduced-transparency: reduce\)\s*\{\s*\.fr-grain\s*\{\s*display: none;/
  )

  const settings = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(settings, /formatShortcutForPlatform\(combo, platformStyle\)/)
  assert.match(settings, /usePlatformStyle\(\)/)
  const sidebar = read('src/renderer/src/components/Sidebar.tsx')
  assert.match(sidebar, /formatShortcutForPlatform\('Ctrl\+T', platformStyle\)/)
  assert.match(sidebar, /formatShortcutForPlatform\('Ctrl\+Shift\+S', platformStyle\)/)
  const futuristic = read('src/renderer/src/components/FuturisticSidebar.tsx')
  assert.match(futuristic, /formatShortcutForPlatform\('Ctrl\+T', platformStyle\)/)
  assert.match(futuristic, /formatShortcutForPlatform\('Ctrl\+S', platformStyle\)/)
  const popover = read('src/renderer/src/components/FtSpacePopover.tsx')
  assert.match(popover, /formatShortcutForPlatform\('Ctrl\+T', platformStyle\)/)
  const topTabs = read('src/renderer/src/components/TopBarTabs.tsx')
  assert.match(topTabs, /formatShortcutForPlatform\('Ctrl\+Shift\+S', platformStyle\)/)
  const notch = read('src/renderer/src/components/NotchTabStrip.tsx')
  assert.match(notch, /formatShortcutForPlatform\('Ctrl\+Shift\+S', platformStyle\)/)
})
