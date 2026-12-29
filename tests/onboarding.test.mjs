// First-run onboarding (Prompt 7): gating, finish/skip defaults, browser
// detection candidates and the Netscape bookmarks HTML parser. Fake data only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ONBOARDING_BROWSERS,
  ONBOARDING_IMPORT_KINDS,
  ONBOARDING_LOOK_PRESETS,
  ONBOARDING_STEPS,
  browserInstallCandidates,
  decodeHtmlEntities,
  detectBrowsers,
  formatBookmarksImportMessage,
  mixHexColors,
  normalizeBookmarkImportUrl,
  normalizeOnboardingFingerprintMode,
  parseBookmarksHtml,
  resolveOnboardingPlan,
  shouldShowFirstRun
} from '../src/shared/onboarding.ts'
import { formatShortcutHint } from '../src/shared/shortcutRegistry.ts'
import { contrastForUiMode } from '../src/shared/themes.ts'
import { clampAccentForContrast } from '../src/shared/themeTokens.ts'
import { nextDropdownIndex, selectedDropdownIndex } from '../src/shared/dropdown.ts'
import {
  SETUP_EXIT_ANIMATION_MS,
  SETUP_EXIT_FADE_MS,
  SETUP_EXIT_RESIZE_MS,
  interpolateSetupExitBounds
} from '../src/shared/windowState.ts'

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
  // Fresh store defaults: onboarding armed, no OS-style setting.
  assert.match(
    store,
    /savedWallpapers: \[\],[\s\S]{0,80}firstRunCompleted: false,[\s\S]{0,80}vaultNeverSaveOrigins: \[\]/
  )
  // Load normalization: only an explicit stored false keeps the wizard armed.
  assert.match(store, /firstRunCompleted: rawSettings\.firstRunCompleted !== false/)
  assert.doesNotMatch(store, /platformStyle|PlatformStyle/)
  // Engine sanitizes the flag to a strict boolean and has no OS style handler.
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /patch\.firstRunCompleted === true/)
  assert.doesNotMatch(engine, /platformStyle|PlatformStyle/)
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
  assert.equal('platformStyle' in plan.settingsPatch, false)
  assert.deepEqual(plan.settingsPatch, {
    firstRunCompleted: true,
    shieldsFingerprintMode: 'standard',
    drmPlayback: false
  })
})

test('finish applies validated privacy choices and theme preset', () => {
  const plan = resolveOnboardingPlan({
    skipped: false,
    fingerprintMode: 'extreme',
    drmPlayback: true,
    themePresetId: 'lenore-twilight',
    glassStyle: 'frosted'
  })
  assert.equal(plan.skipped, false)
  assert.equal(plan.fingerprintMode, 'extreme')
  assert.equal(plan.drmPlayback, true)
  assert.deepEqual(plan.settingsPatch, {
    firstRunCompleted: true,
    shieldsFingerprintMode: 'extreme',
    drmPlayback: true
  })
  assert.ok(plan.theme)
  assert.equal(plan.theme.id, 'lenore-twilight')
  assert.equal(plan.theme.name, 'Lenore Twilight')
  // Setup no longer picks a glass finish: a glassStyle in the payload is
  // ignored and the preset's current default travels with the theme (the
  // engine then preserves the Space's existing finish when applying it).
  assert.equal(plan.theme.glassStyle, 'acrylic')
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
    assert.equal('platformStyle' in plan.settingsPatch, false)
  }
})

test('OS style is retired: Windows-only shortcut hints, no platform-style module anywhere', () => {
  // Lenore is Windows-only: hints always use canonical Ctrl-based labels.
  assert.equal(formatShortcutHint('Ctrl+T'), 'Ctrl+T')
  assert.equal(formatShortcutHint('Ctrl+Shift+T'), 'Ctrl+Shift+T')
  assert.equal(formatShortcutHint('Alt+Ctrl+N'), 'Ctrl+Alt+N')
  assert.equal(formatShortcutHint('Ctrl+Shift+\\'), 'Ctrl+Shift+\\')
  assert.equal(formatShortcutHint('Ctrl+Left'), 'Ctrl+Left')
  assert.doesNotMatch(formatShortcutHint('Ctrl+T'), /[⌘⌥⇧]/)
  // Invalid combos are returned untouched so labels never vanish.
  assert.equal(formatShortcutHint(''), '')
  assert.equal(formatShortcutHint('Ctrl+'), 'Ctrl+')
  assert.equal(formatShortcutHint('Hyper+Q'), 'Hyper+Q')

  // The old OS-style modules are gone and nothing references them.
  assert.equal(existsSync(join(root, 'src/shared/platformStyle.ts')), false)
  assert.equal(existsSync(join(root, 'src/renderer/src/platformStyleContext.ts')), false)
  for (const file of [
    'src/renderer/src/App.tsx',
    'src/renderer/src/components/FirstRunWizard.tsx',
    'src/renderer/src/components/SettingsModal.tsx',
    'src/renderer/src/components/Sidebar.tsx',
    'src/renderer/src/components/FuturisticSidebar.tsx',
    'src/renderer/src/components/FtSpacePopover.tsx',
    'src/renderer/src/components/TopBarTabs.tsx',
    'src/renderer/src/components/NotchTabStrip.tsx',
    'src/shared/onboarding.ts',
    'src/shared/types.ts',
    'src/main/store.ts'
  ]) {
    const source = read(file)
    assert.doesNotMatch(source, /platformStyle|PlatformStyle|formatShortcutForPlatform|data-os-style/, file)
  }
})

test('six onboarding steps, with import kinds excluding History / Passwords imports', () => {
  assert.deepEqual(
    ONBOARDING_STEPS.map((s) => s.id),
    ['welcome', 'import', 'layout', 'privacy', 'polish', 'done']
  )
  assert.deepEqual(
    ONBOARDING_STEPS.map((s) => s.label),
    ['Welcome', 'Import', 'Layout', 'Privacy', 'Polish', 'Done']
  )
  for (const step of ONBOARDING_STEPS) {
    assert.ok(step.label)
    assert.ok(step.title)
  }
  assert.deepEqual(
    ONBOARDING_IMPORT_KINDS.map((k) => k.id),
    ['bookmarks', 'settings', 'extensions']
  )
  for (const kind of ONBOARDING_IMPORT_KINDS) {
    assert.ok(kind.label)
    assert.equal('prototype' in kind, false)
  }
  const onboarding = read('src/shared/onboarding.ts')
  assert.doesNotMatch(onboarding, /prototype: true/)
  assert.doesNotMatch(onboarding, /'history'|'passwords'/)
})

test('finish rejects non-preset, wallpaper and malformed theme values and ignores glassStyle', () => {
  const wallpaper = resolveOnboardingPlan({ skipped: false, themePresetId: 'wallpaper' })
  assert.equal(wallpaper.theme, null)
  const tint = resolveOnboardingPlan({ skipped: false, themePresetId: 'wallpaper-tint' })
  assert.equal(tint.theme, null)
  const unknown = resolveOnboardingPlan({ skipped: false, themePresetId: 'not-a-preset' })
  assert.equal(unknown.theme, null)
  const objectId = resolveOnboardingPlan({ skipped: false, themePresetId: { id: 'lenore-dark' } })
  assert.equal(objectId.theme, null)

  // Glass is not a setup choice anymore: every glassStyle value (valid, retired
  // or malformed) is ignored and the preset keeps its default finish.
  for (const glassStyle of ['not-a-glass', 'liquid', 'frosted', 'liquid-glass', undefined]) {
    const plan = resolveOnboardingPlan({
      skipped: false,
      themePresetId: 'lenore-dark',
      glassStyle
    })
    assert.equal(plan.theme?.glassStyle, 'acrylic')
  }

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
    assert.ok(preset.toneMode === 'light' || preset.toneMode === 'dark')
  }
  // The Look step must not repeat the current mode/accent/palette as floating
  // notes beside the block headings; the controls already show the selection.
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  assert.doesNotMatch(wizard, /tone === 'light' \? 'Light UI' : 'Dark UI'/)
  assert.doesNotMatch(wizard, /<span className="fr-note">\{accent\}<\/span>/)
  assert.doesNotMatch(wizard, /<span className="fr-note">\{previewPreset\.name\}<\/span>/)
  // Detection requires an installed executable plus a usable profile store.
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /const detected = info\.detected && profiles\.length > 0/)
  // Chrome signed-in profiles keep bookmarks in AccountBookmarks.
  const profiles = read('src/main/browserProfiles.ts')
  assert.match(profiles, /const candidates = \['Bookmarks', 'Bookmarks\.bak', 'AccountBookmarks'\]/)
  // The Look step offers both Dark UI and Light UI starting themes.
  assert.ok(ONBOARDING_LOOK_PRESETS.some((p) => p.toneMode === 'dark'))
  assert.ok(ONBOARDING_LOOK_PRESETS.some((p) => p.toneMode === 'light'))
  // The setup-only glass picker metadata is gone (Theme Studio keeps glass).
  const onboarding = read('src/shared/onboarding.ts')
  assert.doesNotMatch(onboarding, /ONBOARDING_GLASS_STYLES/)
  assert.doesNotMatch(onboarding, /glassStyle\?:/)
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
  assert.deepEqual(list.map((b) => b.id), ['chrome', 'brave', 'edge', 'firefox', 'zen', 'arc'])
  assert.deepEqual(
    list.filter((b) => b.detected).map((b) => b.id),
    ['brave', 'edge', 'firefox']
  )
  // Install-path detection returns no profile summaries of its own.
  assert.equal(list.every((b) => Array.isArray(b.profiles) && b.profiles.length === 0), true)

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
  assert.equal(none.length, 6)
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
    for (const id of ['chrome', 'brave', 'edge', 'firefox', 'zen', 'arc']) {
      if (id !== 'arc') assert.ok(candidates[id].length > 0, platform + ' ' + id)
      if (id === 'arc' && platform === 'win32') assert.ok(candidates[id].length > 0)
      assert.ok(Array.isArray(candidates[id]), platform + ' ' + id)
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
  assert.match(
    main,
    /handle\('lenore:onboarding-complete', \(_e, payload: unknown\) => \{\s*const result = eng\.completeOnboarding\(payload\)/
  )
})

test('onboarding bridge methods live only in the shell preload', () => {
  const shell = read('src/preload/bridge/shell.ts')
  assert.match(shell, /detectOnboardingBrowsers:/)
  assert.match(shell, /importFromBrowserProfile:/)
  assert.match(shell, /ipcRenderer\.invoke\('lenore:onboarding-import-bookmarks', selection\)/)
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

test('engine validates finish payloads and imports only from allow-listed profile data or user-picked HTML', () => {
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /completeOnboarding\(payload: unknown\): OnboardingFinishResult/)
  assert.match(engine, /resolveOnboardingPlan\(payload\)/)
  // Setup no longer picks a glass finish: applying a preset keeps the Space's
  // existing glassStyle (default for fresh profiles, saved choice for users).
  assert.match(
    engine,
    /const existingGlass = space\.theme\?\.glassStyle[\s\S]{0,220}glassStyle: normalizeGlassStyle\(existingGlass\)/
  )
  assert.match(
    engine,
    /const theme = existingGlass\s*\?\s*\{ \.\.\.plan\.theme, glassStyle: normalizeGlassStyle\(existingGlass\) \}\s*:\s*plan\.theme/
  )
  assert.match(engine, /async importBookmarksHtmlFromFile\(\)/)
  assert.match(engine, /parseBookmarksHtml\(readFileSync\(filePath, 'utf-8'\)\)/)
  assert.match(engine, /title: 'Import bookmarks'/)
  // Arc import is a user-picked JSON file only (StorableSidebar.json).
  assert.match(engine, /async importArcFromFile\(\): Promise<ArcImportResult>/)
  assert.match(engine, /Arc sidebar export \(StorableSidebar\.json\)/)
  assert.match(engine, /parseArcSidebar\(/)
  assert.match(engine, /applyArcImport\(/)
  // Browser-profile import: selected data is validated against a fresh
  // read-only discovery pass, extensions are copied only into Lenore's own
  // data directory, and Arc Spaces/folders/pinned tabs come over from
  // StorableSidebar.json when the Arc sidebar option is kept on.
  assert.match(engine, /async importFromBrowserProfile\(payload: unknown\): Promise<BrowserImportResult>/)
  assert.match(engine, /discoverBrowserProfiles\(browserId, process\.platform, env, home\)/)
  assert.match(engine, /publicBrowserProfiles\(profiles\)/)
  assert.match(engine, /bookmarksFromProfile\(entry\)/)
  assert.match(engine, /settingsFromProfile\(entry\)/)
  assert.match(engine, /stripTrackingParams\(item\.url, true\)/)
  assert.match(engine, /cpSync\(ext\.dir, dest, \{ recursive: true \}\)/)
  assert.match(engine, /join\(\s*getDataDir\(\),\s*'ImportedExtensions',/)
  assert.match(engine, /await extensionManager\.loadUnpacked\(dest\)/)
  assert.match(engine, /arcSidebar: raw\.arcSidebar !== false/)
  assert.match(engine, /const wantsArcSidebar = browserId === 'arc' && selection\.arcSidebar !== false/)
  assert.match(engine, /browserId === 'arc' && selection\.arcSidebar !== false && entry\.arcSidebarPath/)
  // Never touches history, password, cookie or web-data databases.
  assert.doesNotMatch(
    engine,
    /'History'|'Login Data'|'Cookies'|'Web Data'|'places\.sqlite'|'logins\.json'|'key4\.db'/
  )
})

test('shell shows the wizard from firstRunCompleted, blocks page views, and reopens from Settings', () => {
  const app = read('src/renderer/src/App.tsx')
  assert.match(app, /shouldShowFirstRun\(snapshot\?\.settings\)/)
  // The wizard stays mounted under a latch while it animates out over the
  // already-visible workspace, and the overlay gates modals until then.
  assert.match(app, /const \[keepSetupMounted, setKeepSetupMounted\] = useState\(false\)/)
  assert.match(app, /if \(showFirstRun\) setKeepSetupMounted\(true\)/)
  assert.match(app, /const setupVisible = showFirstRun \|\| keepSetupMounted/)
  assert.match(app, /const anyModalOpen =\s*setupVisible \|\|/)
  assert.match(app, /\{snapshot && setupVisible && \(/)
  assert.match(app, /<FirstRunWizard/)
  assert.match(app, /setKeepSetupMounted\(false\)/)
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
  assert.match(wizard, /data-onboarding-start/)
  assert.match(wizard, /importBookmarksHtmlFromFile/)
  assert.match(wizard, /completeOnboarding/)
  // DRM defaults off in the wizard's initial state.
  assert.match(wizard, /useState\(settings\.drmPlayback === true\)/)
  assert.match(wizard, /data-onboarding-extreme-warning/)
  // No History / Passwords prototype stubs remain; the password manager is
  // only a one-line note with no enable/disable switch in setup.
  assert.doesNotMatch(wizard, /Prototype importer stub|Prototype|ONBOARDING_IMPORT_KINDS/)
  assert.doesNotMatch(wizard, /HistoryIcon|KeyRound|LucideHistory/)
  assert.doesNotMatch(wizard, /\bHistory\b/)
  assert.match(wizard, /Password manager: Lenore Vault stays off until you create one in Settings/)
  assert.doesNotMatch(wizard, /enableVault|setEnableVault|vaultEnabled|passwordManagerEnabled/)
  // Escape never finishes or skips setup: only the Skip setup button does.
  assert.doesNotMatch(wizard, /['"]Escape['"]/)
  assert.doesNotMatch(wizard, /onKeyDown=\{\(event\) => \{[^}]*goNext|onKeyDown=\{\(event\) => \{[^}]*goBack/)
  // Installed-browser cards with profile picker + per-feature toggles import
  // read-only data through the profile importer; the small "Other browser"
  // link keeps the HTML export importer reachable.
  assert.match(wizard, /importFromBrowserProfile/)
  assert.match(wizard, /data-onboarding-browser=/)
  assert.match(wizard, /data-onboarding-profile=/)
  assert.match(wizard, /data-onboarding-feature=/)
  assert.match(wizard, /data-onboarding-browser-import=/)
  assert.match(wizard, /data-onboarding-browser-panel=/)
  assert.match(wizard, /data-onboarding-import-bookmarks/)
  assert.match(wizard, /data-onboarding-import-arc/)
  assert.match(wizard, /importArcFromFile/)
  assert.match(wizard, /StorableSidebar/)
  assert.match(wizard, /Import bookmarks HTML file/)
  assert.match(wizard, /Import Arc StorableSidebar\.json/)
  assert.match(wizard, /Arc sidebar/)
  assert.match(wizard, /Detected/)
  assert.match(wizard, /Not found/)
  assert.match(wizard, /browsing history, saved passwords and cookies are\s+never opened or\s+imported/i)
  // Welcome morph: canvas animation, ink follows the Light/Dark UI mode, and
  // Start stays locked until the one-shot animation finishes.
  assert.match(wizard, /<WelcomeAnimation/)
  assert.match(wizard, /ink=\{isLight \? '#000' : '#fff'\}/)
  assert.match(wizard, /onDone=\{\(\) => setHeroReady\(true\)\}/)
  assert.match(wizard, /disabled=\{!heroReady \|\| busy\}/)
  assert.match(wizard, /prefersReducedMotion\(\)/)
  assert.match(wizard, /data-hero-ready=/)
  // The setup IS the window: welcome and step headers carry their own
  // minimize/close controls wired to the existing window-action channel.
  assert.match(wizard, /className="fr-winbar"/)
  assert.match(wizard, /className="fr-wins"/)
  assert.equal((wizard.match(/data-fr-win="minimize"/g) || []).length, 2)
  assert.equal((wizard.match(/data-fr-win="close"/g) || []).length, 2)
  assert.match(wizard, /window\.lenore\.windowAction\('minimize'\)/)
  assert.match(wizard, /window\.lenore\.windowAction\('close'\)/)
  assert.match(wizard, /resolveUiMode\(activeSpace\?\.theme\) === 'light'/)
  assert.match(wizard, /data-mode=\{isLight \? 'light' : 'dark'\}/)
  assert.match(wizard, /Surf in Style\./)
  assert.match(wizard, /Six quick steps/)
  // Welcome shows only the centered Poe quote in place of the old subtitle:
  // italic muted line with a smaller, dimmer attribution.
  assert.doesNotMatch(wizard, /A calm, private/)
  assert.match(wizard, /<figure className="fr-hero-sub fr-hero-quote">/)
  assert.match(
    wizard,
    /<blockquote className="fr-hero-quote-text">[\s\S]{0,140}rare and radiant maiden whom the angels name Lenore\./
  )
  assert.match(wizard, /<figcaption className="fr-hero-quote-by">[\s\S]{0,40}Edgar Allan Poe/)
  // Setup no longer offers a Glass finish picker; the existing Space glass
  // stays as-is (sent nowhere in the finish payload) and Theme Studio keeps it.
  assert.doesNotMatch(wizard, /Glass finish/)
  assert.doesNotMatch(wizard, /data-onboarding-glass/)
  assert.doesNotMatch(wizard, /setGlassStyle/)
  assert.doesNotMatch(wizard, /ONBOARDING_GLASS_STYLES/)
  assert.doesNotMatch(wizard, /completeOnboarding\([\s\S]{0,400}glassStyle/)
  assert.match(wizard, /themePresetId: presetId/)
  assert.match(wizard, /data-glass=\{currentGlassStyle\}/)
  assert.match(wizard, /normalizeGlassStyle\(activeSpace\?\.theme\?\.glassStyle\)/)
  assert.match(wizard, /Polish your look/)
  assert.doesNotMatch(wizard, /Theme &amp; glass look/)
  // No System/OS step, no old morph logo, and exactly six step panels.
  assert.doesNotMatch(wizard, /LenoreMorphLogo|controlledGoal|data-hero-stage|data-os-style/)
  assert.doesNotMatch(wizard, /PLATFORM_STYLES|platformStyle|data-onboarding-os/)
  assert.doesNotMatch(wizard, /\{step === 6 &&/)
  assert.match(wizard, /\{!showShell && \(/)
  for (const index of [1, 2, 3, 4, 5]) {
    assert.match(wizard, new RegExp('\\{step === ' + index + ' &&'))
  }
  // Arc cards note that spaces, folders and pinned tabs come over with the
  // Arc sidebar; the wizard offers Bookmarks plus Arc sidebar, not Settings or
  // Extensions (the engine still supports those for other callers).
  assert.match(wizard, /spaces, folders and pinned tabs — come over with the Arc sidebar/i)
  assert.match(wizard, /Bookmarks/)
  assert.match(wizard, /data-onboarding-feature=\{`\$\{selectedBrowser\.id\}-bookmarks`\}/)
  assert.match(wizard, /data-onboarding-feature=\{`\$\{selectedBrowser\.id\}-arc-sidebar`\}/)
  assert.doesNotMatch(wizard, /data-onboarding-feature=[^\n]*extensions/)
  assert.doesNotMatch(wizard, /'arc'\s*\|\s*'bookmarks'/)
})

test('welcome animation matches the reference timing and stops after one pass', () => {
  const anim = read('src/renderer/src/components/WelcomeAnimation.tsx')
  // Real morph (flame -> LENORE -> tagline), traced from the bundled face.
  assert.match(anim, /WELCOME_GLYPHS\.map/)
  assert.match(anim, /Space Grotesk Welcome/)
  assert.match(anim, /prepareLetters\(glyphs\)/)
  assert.match(anim, /prepareTag\(glyphs\)/)
  assert.match(anim, /if \(!m\)/)
  assert.match(anim, /if \(m\) drawTag\(m\)/)
  assert.match(anim, /const lift = -26 \* Math\.sin\(Math\.PI \* k\)/)
  assert.match(anim, /const k = ease\(\(m - 0\.018 \* i\) \/ \(1 - 0\.018 \* \(T\.length - 1\)\)\)/)
  // Reference spring/timing constants.
  assert.match(anim, /const t = still \? 9 : \(now - start\) \/ 1000/)
  assert.match(anim, /goal = t > 0\.55 \? 1 : 0/)
  assert.match(anim, /const m = still \? 1 : Math\.max\(0, Math\.min\(1, \(t - 1\.6\) \/ 0\.85\)\)/)
  assert.match(anim, /v \+= \(64 \* \(goal - p\) - 16 \* v\) \* \(dt \/ 4\)/)
  assert.match(anim, /t < 2\.6/)
  assert.match(anim, /prefers-reduced-motion: reduce/)
  // The loop stops (no replay on click/keys) and there is no brown demo backdrop.
  assert.doesNotMatch(anim, /addEventListener\('click'|addEventListener\('keydown'|Press Enter to replay/)
  assert.doesNotMatch(anim, /#7d6a68|#5c4433|#2e2018/)
  // The reference font is bundled locally, not fetched from a CDN.
  const css = read('src/renderer/src/index.css')
  assert.match(css, /@font-face\s*\{[^}]*font-family: "Space Grotesk Welcome";[^}]*space-grotesk-bold\.woff2/)
  assert.equal(existsSync(join(root, 'src/renderer/src/assets/fonts/space-grotesk-bold.woff2')), true)
})

test('first-run takeover hides shell chrome and uses Windows-only shortcut hints', () => {
  const app = read('src/renderer/src/App.tsx')
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  assert.match(app, /data-first-run=\{showFirstRun \? 'true' : undefined\}/)
  assert.match(app, /formatShortcutHint\('Ctrl\+T'\)/)
  assert.match(app, /formatShortcutHint\('Ctrl\+S'\)/)
  assert.doesNotMatch(app, /data-os-style|PlatformStyleContext|formatShortcutForPlatform/)
  const appShell = app.slice(app.indexOf('return ('))
  assert.doesNotMatch(appShell, /platformStyle/)

  const settings = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(settings, /formatShortcutHint\(combo\)/)
  const sidebar = read('src/renderer/src/components/Sidebar.tsx')
  assert.match(sidebar, /formatShortcutHint\('Ctrl\+T'\)/)
  assert.match(sidebar, /formatShortcutHint\('Ctrl\+Shift\+S'\)/)
  const futuristic = read('src/renderer/src/components/FuturisticSidebar.tsx')
  assert.match(futuristic, /formatShortcutHint\('Ctrl\+T'\)/)
  assert.match(futuristic, /formatShortcutHint\('Ctrl\+S'\)/)
  const popover = read('src/renderer/src/components/FtSpacePopover.tsx')
  assert.match(popover, /formatShortcutHint\('Ctrl\+T'\)/)
  const topTabs = read('src/renderer/src/components/TopBarTabs.tsx')
  assert.match(topTabs, /formatShortcutHint\('Ctrl\+Shift\+S'\)/)
  const notch = read('src/renderer/src/components/NotchTabStrip.tsx')
  assert.match(notch, /formatShortcutHint\('Ctrl\+Shift\+S'\)/)
  for (const source of [settings, sidebar, futuristic, popover, topTabs, notch]) {
    assert.doesNotMatch(source, /usePlatformStyle|formatShortcutForPlatform/)
  }

  const css = read('src/renderer/src/index.css')
  const frStart = css.indexOf('   First-run onboarding wizard')
  const frAbout = css.indexOf('/* ---------- Settings > About: replay setup row ---------- */')
  assert.ok(frStart > 0 && frAbout > frStart)
  const frCss = css.slice(frStart, frAbout)
  assert.match(
    frCss,
    /\[data-lenore-shell\]\[data-first-run='true'\] > \*:not\(\.fr-overlay\)\s*\{\s*display: none !important;/
  )
  // Frosted-glass backdrop: translucent layered radial/linear washes over the
  // desktop (through the window's acrylic), an in-page backdrop blur, blurred
  // nebula washes (--fr-ambient-a/b/c) and fine film grain. No outer card shell.
  assert.match(
    frCss,
    /\.fr-overlay\s*\{[\s\S]{0,4200}-webkit-backdrop-filter: blur\(28px\)[\s\S]{0,180}backdrop-filter: blur\(28px\)/
  )
  assert.match(
    frCss,
    /\.fr-overlay\[data-mode='light'\]\s*\{[\s\S]{0,2600}-webkit-backdrop-filter: blur\(28px\)[\s\S]{0,180}backdrop-filter: blur\(28px\)/
  )
  assert.doesNotMatch(frCss, /--fr-shell-/)
  assert.doesNotMatch(frCss, /--fr-wash|--fr-glow|#9c1e2c|#5b4a80/)
  assert.doesNotMatch(frCss, /\.fr-logo\s*\{[^}]*linear-gradient/)
  assert.match(
    frCss,
    /\.fr-overlay\s*\{[\s\S]{0,3600}background:[\s\S]{0,500}radial-gradient\([\s\S]{0,1200}linear-gradient\(155deg, rgba\(26, 22, 42, 0\.5\) 0%, rgba\(16, 16, 30, 0\.56\) 50%, rgba\(12, 14, 26, 0\.62\) 100%\)/
  )
  assert.doesNotMatch(frCss, /#0d0b18 0%/)
  assert.match(frCss, /--fr-ambient-a: #8b5cf6;/)
  assert.match(frCss, /--fr-ambient-b: #4f6df5;/)
  assert.match(frCss, /--fr-ambient-c: #3f8f9e;/)
  assert.match(frCss, /\.fr-ambient\s*\{[\s\S]{0,500}filter: blur\(44px\)/)
  assert.match(
    frCss,
    /\.fr-ambient\s*\{[\s\S]{0,900}color-mix\(in srgb, var\(--fr-ambient-a\)/
  )
  assert.match(
    frCss,
    /\.fr-overlay\[data-mode='light'\]\s*\{[\s\S]{0,2200}background:[\s\S]{0,400}radial-gradient\([\s\S]{0,1000}linear-gradient\(155deg, rgba\(253, 251, 248, 0\.72\)/
  )
  // Grain: neutral canvas tile + SVG turbulence film layer.
  assert.match(frCss, /\.fr-grain\s*\{[\s\S]{0,260}opacity: var\(--lenore-grain-opacity, 0\.034\);/)
  assert.match(frCss, /\.fr-grain--film\s*\{[\s\S]{0,600}feTurbulence/)
  assert.match(
    frCss,
    /\.fr-overlay\[data-mode='light'\] \.fr-grain\s*\{[\s\S]{0,120}opacity: calc\(var\(--lenore-grain-opacity, 0\.034\) \* 0\.8\);/
  )
  // Header and footer are transparent over the backdrop.
  assert.match(frCss, /\.fr-head\s*\{[\s\S]{0,400}background: transparent;/)
  assert.match(frCss, /\.fr-foot\s*\{[\s\S]{0,400}background: transparent;/)
  // The Polish step drives the ambient tint from the previewed palette; only
  // step 4 sets the ambient vars inline.
  assert.match(wizard, /data-ambient=\{step === 4 \? previewPreset\.id : undefined\}/)
  assert.match(wizard, /step === 4[\s\S]{0,220}'--fr-ambient-a': previewPreset\.ambient\[0\]/)
  assert.match(wizard, /'--fr-ambient-b': previewPreset\.ambient\[1\]/)
  assert.match(wizard, /'--fr-ambient-c': previewPreset\.ambient\[2\]/)
  assert.doesNotMatch(wizard, /ambientAccent/)
  // The shell root drops its own gradient while the wizard overlays it.
  assert.match(app, /background: showFirstRun \? 'transparent' : themeBackground/)
  assert.match(frCss, /\.fr-overlay\s*\{[\s\S]{0,2800}isolation: isolate/)
  assert.doesNotMatch(frCss, /\.fr-overlay\s*\{[^}]*padding:/)
  assert.match(frCss, /\.fr-grain\s*\{[\s\S]{0,400}background-repeat: repeat;[\s\S]{0,120}background-size: 128px 128px;/)
  assert.match(frCss, /\.fr-overlay\[data-mode='light'\]\s*\{/)
  assert.match(frCss, /\.fr-hero-canvas\s*\{/)
  assert.match(
    frCss,
    /\.fr-shell\s*\{[\s\S]{0,500}width: 100%;[\s\S]{0,200}height: 100%;[\s\S]{0,500}border: 0;[\s\S]{0,200}border-radius: 0;[\s\S]{0,200}background: transparent;[\s\S]{0,120}box-shadow: none;/
  )
  assert.doesNotMatch(frCss, /\.fr-shell\s*\{[^}]*width: min\(/)
  // Compact window dragging + minimize/close controls stay clickable.
  assert.match(frCss, /\.fr-overlay\[data-hero='true'\]\s*\{\s*-webkit-app-region: drag;\s*\}/)
  assert.match(frCss, /\.fr-head\s*\{[\s\S]{0,500}-webkit-app-region: drag;/)
  assert.match(frCss, /\.fr-winbar\s*\{[\s\S]{0,400}pointer-events: none;/)
  assert.match(frCss, /\.fr-winbtn\s*\{[\s\S]{0,500}-webkit-app-region: no-drag;/)
  assert.match(frCss, /\.fr-winbar-controls,\s*\.fr-wins\s*\{[\s\S]{0,200}-webkit-app-region: no-drag;/)
  assert.match(frCss, /\.fr-preview\[data-tone='light'\]\s*\{/)
  // Welcome quote styling: italic muted quote text, smaller/dimmer attribution.
  assert.match(frCss, /\.fr-hero-quote\s*\{[\s\S]{0,200}text-align: center;/)
  assert.match(frCss, /\.fr-hero-quote-text\s*\{[\s\S]{0,80}font-style: italic;/)
  assert.match(
    frCss,
    /\.fr-hero-quote-by\s*\{[\s\S]{0,140}font-size: 11\.5px;[\s\S]{0,120}color: var\(--fr-subtle\);/
  )
  // The Look step has no glass picker left; its two columns are centered.
  assert.doesNotMatch(frCss, /\.fr-glass-chip/)
  assert.doesNotMatch(frCss, /\.fr-glass-row/)
  assert.match(frCss, /\.fr-look-layout\s*\{[\s\S]{0,200}align-items: center;/)
  // The shorter Look panel is vertically centered to close up the removed
  // glass picker's empty space.
  assert.match(frCss, /\.fr-body--look\s*\{[\s\S]{0,120}flex-direction: column;/)
  assert.match(frCss, /\.fr-body--look > \.fr-panel\s*\{[\s\S]{0,100}margin-top: auto;[\s\S]{0,60}margin-bottom: auto;/)
  assert.match(wizard, /fr-body--look/)

  // Responsive rules + reduced transparency live after the Settings row block.
  const frTail = css.slice(frAbout)
  assert.doesNotMatch(frTail, /\.fr-glass-chip/)
  assert.doesNotMatch(frTail, /\.fr-glass-row/)
  assert.match(frTail, /@media \(max-width: 920px\)\s*\{[\s\S]{0,300}\.fr-look-layout\s*\{[\s\S]{0,120}grid-template-columns: minmax\(0, 1fr\);/)
  assert.match(frTail, /@media \(max-width: 820px\)\s*\{[\s\S]{0,1400}\.fr-privacy-focus-head\s*\{\s*align-items: flex-start;/)
  assert.match(
    frTail,
    /\.fr-browser-grid\s*\{[\s\S]{0,120}grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/
  )
  assert.match(frTail, /@media \(max-width: 600px\)\s*\{/)
  assert.match(frTail, /@media \(max-height: 660px\)\s*\{/)
  assert.match(frTail, /@media \(max-height: 540px\)\s*\{/)
  assert.doesNotMatch(frTail, /\.fr-overlay\s*\{[^}]*padding:/)
  assert.match(
    frTail,
    /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.fr-shell,[\s\S]{0,200}animation: none;/
  )
  const reducedTransparency = frTail.slice(
    frTail.indexOf('@media (prefers-reduced-transparency: reduce)')
  )
  assert.match(
    reducedTransparency,
    /^@media \(prefers-reduced-transparency: reduce\)\s*\{\s*\.fr-grain,\s*\.fr-grain--film,\s*\.fr-ambient\s*\{\s*display: none;\s*\}\s*\.fr-overlay\s*\{[^}]*background: #0a090d;[^}]*-webkit-backdrop-filter: none;[^}]*backdrop-filter: none;\s*\}\s*\.fr-overlay\[data-mode='light'\]\s*\{[^}]*background: #f6f1e9;[^}]*-webkit-backdrop-filter: none;[^}]*backdrop-filter: none;/
  )
  // Reduced-transparency also drops the dropdown blur background.
  assert.match(reducedTransparency, /\.fr-dropdown-menu\s*\{[^}]*background: #1c1926;[^}]*-webkit-backdrop-filter: none;[^}]*backdrop-filter: none;/)
  // Finish exit animation: phase 1 resizes the window behind the static Done
  // surface, then phase 2 fades the surface out (420 ms delay + 200 ms fade).
  // The full-window backdrop blur is dropped so the per-frame native resize
  // stays smooth; only the small Done panel carries the scale/blur.
  assert.match(
    frCss,
    /\.fr-overlay\[data-leaving='true'\]\s*\{[\s\S]{0,260}pointer-events: none;[\s\S]{0,240}animation: fr-exit 200ms cubic-bezier\(0\.4, 0, 0\.2, 1\) 420ms both;[\s\S]{0,160}-webkit-backdrop-filter: none;[\s\S]{0,80}backdrop-filter: none;/
  )
  const exitKeyframes = frCss.slice(
    frCss.indexOf('@keyframes fr-exit'),
    frCss.indexOf('@keyframes fr-exit') + 240
  )
  assert.match(exitKeyframes, /opacity: 0;/)
  assert.doesNotMatch(exitKeyframes, /filter:|blur\(/)
  assert.match(
    frCss,
    /\.fr-overlay\[data-leaving='true'\] \.fr-done-panel\s*\{[\s\S]{0,160}animation: fr-done-out 200ms cubic-bezier\(0\.4, 0, 0\.2, 1\) 420ms both;/
  )
  assert.match(
    frCss,
    /@keyframes fr-done-out[\s\S]{0,280}opacity: 0;[\s\S]{0,120}transform: scale\(0\.96\);[\s\S]{0,100}filter: blur\(10px\);/
  )
  assert.match(frTail, /\.fr-overlay\[data-leaving='true'\]\s*\{\s*animation: none;\s*opacity: 0;\s*\}/)
  // The reduced-transparency fallback is an opaque full window, never a card.
  assert.doesNotMatch(reducedTransparency, /\.fr-shell\s*\{/)
  assert.doesNotMatch(frTail, /#100e15|#fbf7f2/)
})

test('first-run setup is a compact centered window that restores the browser afterwards', () => {
  const main = read('src/main/index.ts')
  const shared = read('src/shared/windowState.ts')
  const preloadShell = read('src/preload/bridge/shell.ts')
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')

  // Shared geometry helpers: compact fixed size, clamped/centered in DIP so
  // 125% / 150% scaling and small work areas shrink the setup window.
  assert.match(shared, /SETUP_WINDOW_WIDTH = 1000/)
  assert.match(shared, /SETUP_WINDOW_HEIGHT = 700/)
  assert.match(shared, /SETUP_WINDOW_MIN_WIDTH = 560/)
  assert.match(shared, /SETUP_WINDOW_MIN_HEIGHT = 420/)
  assert.match(shared, /export function setupWindowBounds\(/)
  assert.match(shared, /export function setupWindowMinSize\(/)

  // Fresh profiles open the existing main window at the compact setup bounds
  // with a compact minimum size and no maximize/fullscreen.
  assert.match(main, /const setupMode = shouldShowFirstRun\(persisted\.settings\)/)
  assert.match(main, /const compactBounds = setupMode \? setupWindowBounds\(primaryWorkArea\) : null/)
  assert.match(main, /const compactMin = compactBounds \? setupWindowMinSize\(compactBounds\) : null/)
  assert.match(main, /const initialBounds = compactBounds \?\? browserBounds/)
  assert.match(main, /minWidth: compactMin \? compactMin\.width : MIN_WINDOW_WIDTH/)
  assert.match(main, /minHeight: compactMin \? compactMin\.height : MIN_WINDOW_HEIGHT/)
  assert.match(main, /maximizable: !setupMode/)
  assert.match(main, /fullscreenable: !setupMode/)
  assert.match(main, /setupWindowActive = setupMode/)
  // Existing users (firstRunCompleted true) keep saved/default browser bounds
  // and their saved maximize state.
  assert.match(main, /const restoreMaximized = !setupMode && persisted\.windowMaximized === true/)

  // Setup geometry is temporary and never persisted as browser window state.
  assert.match(main, /function persistWindowGeometry[\s\S]{0,500}if \(setupWindowActive\) return/)
  assert.match(main, /if \(!geometryReady \|\| setupWindowActive\) return/)

  // Leaving setup restores the normal minimum size plus saved bounds/state.
  assert.match(
    main,
    /function finishLeaveSetupWindow\([\s\S]{0,900}win\.setMinimumSize\(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT\)[\s\S]{0,300}applyWindowBounds\(win, target\)[\s\S]{0,160}if \(restoreMaximized\) win\.maximize\(\)/
  )
  // Finish and Skip both complete onboarding (result.ok). The compact window
  // eases to the browser bounds in phase 1 (SETUP_EXIT_RESIZE_MS), one bounds
  // update per display frame, while the workspace stays hidden behind the
  // overlay so only the lightweight setup surface repaints. Phase 2 then
  // fades the overlay away. OS reduced motion restores bounds immediately.
  assert.match(
    main,
    /handle\('lenore:onboarding-complete',[\s\S]{0,650}if \(result && result\.ok && mainWindow\) animateLeaveSetupWindow\(mainWindow\)/
  )
  assert.match(
    main,
    /function animateLeaveSetupWindow\(win: BrowserWindow\): void \{[\s\S]{0,1800}const reducedMotion = systemPreferences\.getAnimationSettings\(\)\.prefersReducedMotion\s*if \(reducedMotion \|\| alreadyThere\) \{\s*finishLeaveSetupWindow\(win, target, restoreMaximized\)\s*return\s*\}[\s\S]{0,900}win\.setBounds\(interpolateSetupExitBounds\(from, target, progress\)\)[\s\S]{0,200}setupExitTimer = setInterval\(step, 8\)/
  )
  assert.match(
    main,
    /function cancelSetupExitAnimation\(\): void \{[\s\S]{0,180}clearInterval\(setupExitTimer\)/
  )
  assert.match(main, /function leaveSetupWindow\(win: BrowserWindow\): void \{[\s\S]{0,320}finishLeaveSetupWindow\(/)
  assert.doesNotMatch(main, /handle\('lenore:onboarding-complete',[\s\S]{0,650}leaveSetupWindow\(mainWindow\)/)
  assert.doesNotMatch(main, /deferLeaveSetupWindow|setTimeout\(\(\) => \{[^}]*leaveSetupWindow/)
  // Finish and Skip both go through the wizard's completeOnboarding call.
  assert.match(wizard, /window\.lenore\.completeOnboarding\(/)
  assert.match(wizard, /onFinished\?\.\(skipped\)/)

  // Replaying setup from Settings re-enters the compact window; setting
  // firstRunCompleted true exits it again.
  assert.match(
    main,
    /scoped\.firstRunCompleted === false && mainWindow && !setupWindowActive[\s\S]{0,140}enterSetupWindow\(mainWindow\)/
  )
  assert.match(
    main,
    /scoped\.firstRunCompleted === true &&[\s\S]{0,100}setupWindowActive[\s\S]{0,100}leaveSetupWindow\(mainWindow\)/
  )
  assert.match(main, /function enterSetupWindow\(win: BrowserWindow\): void \{[\s\S]{0,600}win\.setMaximizable\(false\)[\s\S]{0,200}applyWindowBounds\(win, bounds\)/)

  // The setup window stays compact, while minimize/close use the existing
  // window-action channel: no new IPC surface was added.
  assert.match(main, /on\('lenore:window-action',[\s\S]{0,700}if \(setupWindowActive\) return/)
  assert.match(main, /if \(action === 'minimize'\) win\.minimize\(\)/)
  assert.match(main, /else if \(action === 'close'\) win\.close\(\)/)
  assert.doesNotMatch(main, /ipcMain\.(handle|on)\([^)]*setup/i)
  assert.doesNotMatch(preloadShell, /setupWindow|setup-window|setupWindowMode/i)
  assert.match(preloadShell, /windowAction: \(action: 'minimize' \| 'maximize' \| 'close'\): void =>\s*ipcRenderer\.send\('lenore:window-action', action\)/)
})
// ---------------------------------------------------------------------------
// Six-step setup: skip safety, validated plan fields, keyboard + CSS rules
// ---------------------------------------------------------------------------

test('skip ignores layout, privacy, DNS, isolation and theme fields entirely', () => {
  const plan = resolveOnboardingPlan({
    skipped: true,
    tabLayout: 'topbar',
    edgeToEdge: 'hide-both',
    searchEngineUrl: 'https://search.example/?q=%s',
    spaceIsolation: 'ephemeral',
    shieldsEnabled: false,
    shieldsHttpsUpgrade: false,
    shieldsBlockFingerprinting: false,
    enableUblockOrigin: false,
    enableNativeBlocker: false,
    dnsMode: 'secure',
    dnsProvider: 'custom',
    dnsCustomServer: 'https://dns.example/dns-query',
    themePresetId: 'lenore-light',
    themeToneMode: 'light',
    themeAccent: '#123456',
    fingerprintMode: 'extreme',
    drmPlayback: true
  })
  assert.equal(plan.skipped, true)
  assert.equal(plan.theme, null)
  assert.equal(plan.spaceIsolation, null)
  assert.deepEqual(plan.settingsPatch, {
    firstRunCompleted: true,
    shieldsFingerprintMode: 'standard',
    drmPlayback: false
  })
})

test('finish validates layout, blocker booleans, isolation, DNS and search fields', () => {
  const plan = resolveOnboardingPlan({
    skipped: false,
    tabLayout: 'notch',
    edgeToEdge: 'hide-sidebar',
    searchEngineUrl: 'https://search.example/find?q=%s&src=lenore',
    spaceIsolation: 'ephemeral',
    shieldsEnabled: false,
    shieldsHttpsUpgrade: true,
    shieldsBlockFingerprinting: false,
    enableUblockOrigin: true,
    enableNativeBlocker: false,
    dnsMode: 'secure',
    dnsProvider: 'quad9',
    dnsCustomServer: 'https://dns.example/dns-query',
    fingerprintMode: 'extreme'
  })
  assert.equal(plan.spaceIsolation, 'ephemeral')
  assert.deepEqual(plan.settingsPatch, {
    firstRunCompleted: true,
    shieldsFingerprintMode: 'extreme',
    drmPlayback: false,
    tabLayout: 'notch',
    edgeToEdge: 'hide-sidebar',
    searchEngineUrl: 'https://search.example/find?q=%s&src=lenore',
    shieldsEnabled: false,
    shieldsHttpsUpgrade: true,
    shieldsBlockFingerprinting: false,
    enableUblockOrigin: true,
    enableNativeBlocker: false,
    dnsMode: 'secure',
    dnsProvider: 'quad9',
    dnsCustomServer: 'https://dns.example/dns-query'
  })
})

test('finish drops malformed layout, privacy, isolation, DNS and search values', () => {
  const plan = resolveOnboardingPlan({
    skipped: false,
    tabLayout: 'bottom',
    edgeToEdge: 'hide-everything',
    searchEngineUrl: 'not a url',
    spaceIsolation: 'forever',
    shieldsEnabled: 'false',
    shieldsHttpsUpgrade: 0,
    shieldsBlockFingerprinting: null,
    enableUblockOrigin: 'yes',
    enableNativeBlocker: [],
    dnsMode: 'off',
    dnsProvider: 'evil-dns',
    dnsCustomServer: 'http://insecure.example/dns-query'
  })
  assert.equal(plan.spaceIsolation, null)
  assert.deepEqual(plan.settingsPatch, {
    firstRunCompleted: true,
    shieldsFingerprintMode: 'standard',
    drmPlayback: false
  })
})

test('custom DNS provider requires a valid https DoH server; system/secure modes validate', () => {
  const customOk = resolveOnboardingPlan({
    skipped: false,
    dnsMode: 'secure',
    dnsProvider: 'custom',
    dnsCustomServer: 'https://dns.example/dns-query'
  })
  assert.equal(customOk.settingsPatch.dnsMode, 'secure')
  assert.equal(customOk.settingsPatch.dnsProvider, 'custom')
  assert.equal(customOk.settingsPatch.dnsCustomServer, 'https://dns.example/dns-query')

  const customMissing = resolveOnboardingPlan({
    skipped: false,
    dnsMode: 'secure',
    dnsProvider: 'custom',
    dnsCustomServer: 'http://insecure.example/dns-query'
  })
  assert.equal(customMissing.settingsPatch.dnsMode, 'secure')
  assert.equal('dnsProvider' in customMissing.settingsPatch, false)
  assert.equal('dnsCustomServer' in customMissing.settingsPatch, false)

  const system = resolveOnboardingPlan({
    skipped: false,
    dnsMode: 'system',
    dnsProvider: 'cloudflare'
  })
  assert.equal(system.settingsPatch.dnsMode, 'system')
  assert.equal(system.settingsPatch.dnsProvider, 'cloudflare')
})

test('theme tone and accent are validated, clamped and copied from the preset', () => {
  const light = resolveOnboardingPlan({
    skipped: false,
    themePresetId: 'lenore-dark',
    themeToneMode: 'light',
    themeAccent: '#7dd3fc'
  })
  assert.ok(light.theme)
  assert.equal(light.theme.id, 'lenore-dark')
  assert.equal(light.theme.toneMode, 'light')
  assert.equal(light.theme.contrast, contrastForUiMode('light'))
  assert.equal(light.theme.accent, clampAccentForContrast('#7dd3fc', contrastForUiMode('light')))
  assert.notEqual(light.theme, ONBOARDING_LOOK_PRESETS[0])

  // Invalid tone falls back to the preset tone; invalid accent falls back to
  // the preset accent (still contrast-clamped).
  const fallback = resolveOnboardingPlan({
    skipped: false,
    themePresetId: 'lenore-light',
    themeToneMode: 'sepia',
    themeAccent: 'red'
  })
  const preset = ONBOARDING_LOOK_PRESETS.find((item) => item.id === 'lenore-light')
  assert.equal(fallback.theme.toneMode, preset.toneMode)
  assert.equal(fallback.theme.contrast, contrastForUiMode(preset.toneMode))
  assert.equal(
    fallback.theme.accent,
    clampAccentForContrast(preset.accent, contrastForUiMode(preset.toneMode))
  )

  // Shorthand hex is rejected too.
  const shortHex = resolveOnboardingPlan({
    skipped: false,
    themePresetId: 'lenore-dark',
    themeAccent: '#fff'
  })
  assert.equal(
    shortHex.theme.accent,
    clampAccentForContrast(
      ONBOARDING_LOOK_PRESETS.find((item) => item.id === 'lenore-dark').accent,
      contrastForUiMode('dark')
    )
  )
})

test('look presets expose ambient wash colours derived from their palette', () => {
  assert.equal(mixHexColors('#000000', '#ffffff', 0.5), '#808080')
  assert.equal(mixHexColors('#123456', '#ffffff', 0), '#123456')
  assert.equal(mixHexColors('#123456', '#ffffff', 1), '#ffffff')
  assert.equal(mixHexColors('nope', '#ffffff', 0.5), '#ffffff')
  const seen = new Set()
  for (const preset of ONBOARDING_LOOK_PRESETS) {
    assert.equal(preset.ambient.length, 3)
    for (const color of preset.ambient) assert.match(color, /^#[0-9a-f]{6}$/)
    seen.add(preset.ambient.join(','))
  }
  assert.ok(seen.size > 1, 'different palettes should tint the backdrop differently')
  const browserImport = read('src/shared/browserImport.ts')
  assert.match(browserImport, /arcSidebar\?: boolean/)
})

test('six-step wizard: no Escape/global arrow stepping, changes local until Finish, live preview only', () => {
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  // Only the final Finish/Skip call persists; preview and Back never write.
  const lenoreCalls = wizard.match(/window\.lenore\.[a-zA-Z]+/g) || []
  assert.equal(
    lenoreCalls.every((call) =>
      /completeOnboarding|importFromBrowserProfile|importBookmarksHtmlFromFile|importArcFromFile|windowAction/.test(call)
    ),
    true
  )
  // No global key listeners; arrow keys only on radio groups.
  assert.doesNotMatch(wizard, /window\.addEventListener\(['"]keydown/)
  assert.doesNotMatch(wizard, /document\.addEventListener\(['"]keydown/)
  assert.doesNotMatch(wizard, /onKeyDown=\{(?!onRadioGroupKeyDown)/)
  assert.equal((wizard.match(/onKeyDown=\{onRadioGroupKeyDown\}/g) || []).length, 6)
  assert.match(wizard, /function onRadioGroupKeyDown\(/)
  assert.match(wizard, /closest\?\.\('\[role="radio"\]'\)/)
  // Back preserves state: no remount key and step only changes via setStep.
  assert.doesNotMatch(wizard, /key=\{step\}/)
  // Password manager note is text only (no switch) and no search keywords or
  // address-bar options are added to setup.
  assert.doesNotMatch(wizard, /searchKeywords|addressBarSettings|addressBarBehaviour|address bar behaviour/i)
  // Privacy defaults come from the saved settings with safe fresh-profile
  // fallbacks, and Extreme carries the may-break-sites label + warning.
  for (const key of [
    'shieldsEnabled',
    'enableUblockOrigin',
    'enableNativeBlocker',
    'shieldsHttpsUpgrade',
    'shieldsBlockFingerprinting'
  ]) {
    assert.match(wizard, new RegExp('settings\\.' + key + ' !== false'))
  }
  assert.match(wizard, /May break sites/)
  assert.match(wizard, /data-onboarding-extreme-warning/)
  // Live preview is driven by local tone/accent inline style.
  assert.match(wizard, /--fr-accent/)
  assert.match(wizard, /data-preview-tone=\{tone\}/)
})

test('setup labels stay visible: steps wrap instead of scrolling or hiding', () => {
  const css = read('src/renderer/src/index.css')
  const frStart = css.indexOf('   First-run onboarding wizard')
  const frAbout = css.indexOf('/* ---------- Settings > About: replay setup row ---------- */')
  const frCss = css.slice(frStart, frAbout)
  const frTail = css.slice(frAbout)
  assert.match(frCss, /\.fr-steps\s*\{[\s\S]{0,260}flex-wrap: wrap;/)
  assert.doesNotMatch(frTail, /\.fr-steps\s*\{[^}]*overflow-x:\s*auto/)
  assert.doesNotMatch(frTail, /\.fr-step-label\s*\{[^}]*display:\s*none/)
  assert.match(frTail, /\.fr-dropdown\s*\{[\s\S]{0,80}width: 100%;[\s\S]{0,60}max-width: 280px;/)
  assert.match(frTail, /\.fr-tour-grid\s*\{[\s\S]{0,80}grid-template-columns: minmax\(0, 1fr\);/)
  // Removed Privacy/summary markup leaves no stale responsive rules behind.
  for (const stale of [
    'fr-privacy-top',
    'fr-summary-row',
    'fr-toggle-grid',
    'fr-choice-grid',
    'fr-privacy-card'
  ]) {
    assert.equal(css.includes(stale), false, stale)
  }
})

test('Layout search engine uses a custom dark frosted dropdown, not a native select', () => {
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  const dropdown = read('src/renderer/src/components/FrDropdown.tsx')
  const css = read('src/renderer/src/index.css')
  const frStart = css.indexOf('   First-run onboarding wizard')
  const frAbout = css.indexOf('/* ---------- Settings > About: replay setup row ---------- */')
  const frCss = css.slice(frStart, frAbout)

  // Only the Import profile picker stays a small native control; the search
  // engine control is the custom listbox.
  assert.equal((wizard.match(/<select/g) || []).length, 1)
  assert.match(
    wizard,
    /<FrDropdown[\s\S]{0,900}id="fr-search-engine"[\s\S]{0,900}onboardingDataAttr="data-onboarding-search-engine"/
  )
  assert.match(wizard, /value: 'custom', label: 'Custom…'/)
  assert.match(wizard, /hint: 'Your own search URL'/)

  // Component: ARIA listbox/option pattern with active descendant, full
  // keyboard navigation, focus kept on the trigger and exit on outside press.
  assert.match(dropdown, /role="listbox"/)
  assert.match(dropdown, /role="option"/)
  assert.match(dropdown, /aria-activedescendant=/)
  assert.match(dropdown, /aria-expanded=\{open\}/)
  assert.match(dropdown, /aria-haspopup="listbox"/)
  assert.match(dropdown, /nextDropdownIndex\(activeIndex, key, options\.length\)/)
  assert.match(dropdown, /key === 'Escape'/)
  assert.match(dropdown, /key === 'Enter' \|\| key === ' '/)
  assert.match(dropdown, /document\.addEventListener\('pointerdown', onPointerDown, true\)/)
  assert.match(dropdown, /!root\.contains\(event\.target\)/)
  assert.match(dropdown, /triggerRef\.current\?\.focus/)
  assert.match(dropdown, /data-active=\{active \? 'true' : undefined\}/)
  assert.match(dropdown, /data-selected=\{selected \? 'true' : undefined\}/)
  assert.doesNotMatch(dropdown, /<select/)

  // Styling: dark frosted menu with high-contrast active option, a light-mode
  // variant, and no reliance on the light OS popup.
  assert.match(
    frCss,
    /\.fr-dropdown-menu\s*\{[\s\S]{0,600}background: linear-gradient\(180deg, rgba\(34, 30, 50, 0\.94\), rgba\(18, 16, 28, 0\.96\)\)/
  )
  assert.match(
    frCss,
    /\.fr-dropdown-menu\s*\{[\s\S]{0,900}-webkit-backdrop-filter: blur\(22px\)[\s\S]{0,160}backdrop-filter: blur\(22px\)/
  )
  assert.match(frCss, /\.fr-overlay\[data-mode='light'\] \.fr-dropdown-menu\s*\{/)
  assert.match(frCss, /\.fr-dropdown-option\[data-active='true'\]\s*\{[\s\S]{0,160}color: var\(--fr-heading\);/)
  assert.match(frCss, /\.fr-dropdown-chevron\s*\{[\s\S]{0,160}transition: transform 0\.18s ease;/)
  assert.match(frCss, /\.fr-dropdown-trigger\s*\{[\s\S]{0,500}font: inherit;/)

  // Keyboard helpers (pure): wrap-around arrows, Home/End, clamps, empty.
  const options = [{ value: 'a' }, { value: 'b' }, { value: 'c' }]
  assert.equal(selectedDropdownIndex(options, 'b'), 1)
  assert.equal(selectedDropdownIndex(options, 'missing'), 0)
  assert.equal(selectedDropdownIndex([], 'b'), -1)
  assert.equal(nextDropdownIndex(0, 'ArrowDown', 3), 1)
  assert.equal(nextDropdownIndex(2, 'ArrowDown', 3), 0)
  assert.equal(nextDropdownIndex(0, 'ArrowUp', 3), 2)
  assert.equal(nextDropdownIndex(-1, 'ArrowDown', 3), 0)
  assert.equal(nextDropdownIndex(-1, 'ArrowUp', 3), 2)
  assert.equal(nextDropdownIndex(1, 'Home', 3), 0)
  assert.equal(nextDropdownIndex(1, 'End', 3), 2)
  assert.equal(nextDropdownIndex(1, 'Enter', 3), null)
  assert.equal(nextDropdownIndex(1, 'a', 3), null)
  assert.equal(nextDropdownIndex(0, 'ArrowDown', 0), null)
  assert.equal(nextDropdownIndex(0, 'Home', 0), null)
})

test('Privacy step is calm: fingerprinting choice plus an on-by-default note', () => {
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  const css = read('src/renderer/src/index.css')
  const frStart = css.indexOf('   First-run onboarding wizard')
  const frAbout = css.indexOf('/* ---------- Settings > About: replay setup row ---------- */')
  const frCss = css.slice(frStart, frAbout)

  // Heavy controls, duplicate blockers, isolation and DNS UI are gone.
  for (const attr of [
    'data-onboarding-shields',
    'data-onboarding-ublock',
    'data-onboarding-native-blocker',
    'data-onboarding-https-upgrade',
    'data-onboarding-block-fingerprinting',
    'data-onboarding-isolation',
    'data-onboarding-dns-mode',
    'data-onboarding-dns-provider',
    'data-onboarding-dns-custom'
  ]) {
    assert.equal(wizard.includes(attr), false, attr)
  }
  assert.doesNotMatch(wizard, /DOH_PROVIDERS/)
  assert.doesNotMatch(wizard, /privacyError|dnsInvalid/)

  // The only choice asked is fingerprinting Standard vs Extreme.
  assert.equal((wizard.match(/data-onboarding-fingerprint=/g) || []).length, 2)
  assert.match(wizard, /data-onboarding-fingerprint="standard"/)
  assert.match(wizard, /data-onboarding-fingerprint="extreme"/)
  assert.match(wizard, /data-onboarding-extreme-warning/)

  // Defaults are explained in one quiet block, with advanced controls in
  // Settings rather than in the wizard.
  assert.match(wizard, /className="fr-privacy-defaults" data-onboarding-privacy-defaults/)
  assert.match(wizard, /On by default/)
  for (const item of ['Lenore Shields', 'uBlock Origin', 'HTTPS upgrades']) {
    assert.match(wizard, new RegExp('<li>' + item + '</li>'))
  }
  assert.match(
    wizard,
    /Fine-tune blocking,\s+fingerprinting and DNS in Settings › Privacy &amp; security\./
  )

  // State still feeds the safe default fields into the finish payload.
  for (const field of [
    'shieldsEnabled',
    'shieldsHttpsUpgrade',
    'shieldsBlockFingerprinting',
    'enableUblockOrigin',
    'enableNativeBlocker',
    'dnsMode',
    'dnsProvider'
  ]) {
    assert.match(wizard, new RegExp('\\b' + field + '\\s*[:,]'))
  }
  assert.match(wizard, /const \[shieldsEnabled\] = useState\(settings\.shieldsEnabled !== false\)/)
  assert.match(
    wizard,
    /const \[fingerprintMode, setFingerprintMode\] = useState<FingerprintProtectionMode>/
  )

  // The focus card and default chips are quiet, rounded and roomy.
  assert.match(frCss, /\.fr-privacy-focus\s*\{[\s\S]{0,120}padding: 16px 18px;/)
  assert.match(frCss, /\.fr-privacy-focus-head\s*\{[\s\S]{0,260}justify-content: space-between;/)
  assert.match(frCss, /\.fr-privacy-defaults-list li\s*\{[\s\S]{0,200}border-radius: 999px;/)
  // No leftover dense privacy grid/toggle styles.
  for (const stale of ['fr-toggle-grid', 'fr-toggle-row', 'fr-privacy-top', 'fr-dns-extra']) {
    assert.equal(frCss.includes(stale), false, stale)
  }
})

test('Import step uses real brand icons and explains bookmark status', () => {
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  const icons = read('src/renderer/src/components/BrowserBrandIcons.tsx')
  const css = read('src/renderer/src/index.css')
  const frStart = css.indexOf('   First-run onboarding wizard')
  const frAbout = css.indexOf('/* ---------- Settings > About: replay setup row ---------- */')
  const frCss = css.slice(frStart, frAbout)

  // Six recognizable full-colour brand marks instead of generic line icons.
  for (const name of [
    'ChromeBrandIcon',
    'BraveBrandIcon',
    'EdgeBrandIcon',
    'FirefoxBrandIcon',
    'ZenBrandIcon',
    'ArcBrandIcon',
    'BROWSER_BRAND_ICONS'
  ]) {
    assert.ok(icons.includes(name), name)
  }
  assert.match(icons, /#4285F4/)
  assert.match(icons, /#FB542B/)
  assert.match(icons, /#EA4335/)
  assert.match(icons, /linearGradient/)
  assert.match(
    icons,
    /chrome: ChromeBrandIcon,[\s\S]{0,160}brave: BraveBrandIcon,[\s\S]{0,160}edge: EdgeBrandIcon,[\s\S]{0,160}firefox: FirefoxBrandIcon,[\s\S]{0,160}zen: ZenBrandIcon,[\s\S]{0,160}arc: ArcBrandIcon/
  )
  assert.equal((wizard.match(/<BrandIcon className="fr-ico fr-brand-ico" \/>/g) || []).length, 2)
  assert.match(wizard, /BROWSER_BRAND_ICONS\[browser\.id\]/)
  assert.match(wizard, /BROWSER_BRAND_ICONS\[selectedBrowser\.id\]/)
  assert.match(wizard, /import \{ BROWSER_BRAND_ICONS \} from '\.\/BrowserBrandIcons'/)
  assert.doesNotMatch(
    wizard,
    /import\s*\{[^}]*\b(Globe|Flame|Layers|Leaf|Shield|Waves)\b[^}]*\}\s*from 'lucide-react'/
  )
  assert.match(frCss, /\.fr-brand-ico\s*\{[\s\S]{0,140}width: 18px;[\s\S]{0,60}height: 18px;/)
  assert.match(frCss, /\.fr-browser-icon \.fr-ico\.fr-brand-ico\s*\{[\s\S]{0,80}width: 18px;[\s\S]{0,60}height: 18px;/)

  // Bookmark status explains why a profile has nothing to import, instead of a
  // bare "None found" that hides a read error or empty store.
  assert.match(wizard, /import \{[\s\S]{0,120}describeBrowserBookmarksStatus,[\s\S]{0,200}\} from '\.\.\/\.\.\/\.\.\/shared\/browserImport'/)
  assert.match(wizard, /data-bookmark-status=\{profile\.bookmarksStatus \|\| undefined\}/)
  assert.match(wizard, /\{describeBrowserBookmarksStatus\(profile\)\}/)
  assert.doesNotMatch(wizard, /'None found'/)
})

test('Done step is just a centered title + arrow, with animated exit over the workspace', () => {
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  const app = read('src/renderer/src/App.tsx')
  const css = read('src/renderer/src/index.css')
  const frStart = css.indexOf('   First-run onboarding wizard')
  const frAbout = css.indexOf('/* ---------- Settings > About: replay setup row ---------- */')
  const frCss = css.slice(frStart, frAbout)

  // Summary table and footer Finish button are gone: the Done panel has only
  // the centered title and the rounded arrow button underneath.
  assert.doesNotMatch(wizard, /fr-summary|<dl/)
  assert.match(wizard, /<section className="fr-panel fr-done-panel"/)
  assert.match(wizard, /className="fr-done-title"[^>]*>\s*You're all set/)
  assert.match(
    wizard,
    /className="fr-done-go"[\s\S]{0,320}aria-label="Finish setup and open Lenore"[\s\S]{0,220}data-onboarding-finish/
  )
  assert.match(wizard, /<span aria-hidden="true">→<\/span>/)
  assert.doesNotMatch(wizard, />\s*Finish setup\s*</)
  assert.equal((wizard.match(/data-onboarding-finish/g) || []).length, 1)
  assert.match(wizard, /const EXIT_ANIMATION_MS = SETUP_EXIT_ANIMATION_MS/)
  assert.match(read('src/shared/windowState.ts'), /export const SETUP_EXIT_ANIMATION_MS = SETUP_EXIT_RESIZE_MS \+ SETUP_EXIT_FADE_MS/)

  // Exit: reduced motion finishes immediately; otherwise the overlay stays
  // mounted briefly under data-leaving and fades out over the workspace.
  assert.match(
    wizard,
    /if \(prefersReducedMotion\(\)\) \{\s*onFinished\?\.\(skipped\)\s*return\s*\}/
  )
  assert.match(wizard, /setLeaving\(true\)/)
  assert.match(
    wizard,
    /window\.setTimeout\(\(\) => \{[\s\S]{0,160}onFinished\?\.\(skipped\)[\s\S]{0,80}\}, EXIT_ANIMATION_MS\)/
  )
  assert.match(wizard, /data-leaving=\{leaving \? 'true' : undefined\}/)
  assert.match(app, /const \[keepSetupMounted, setKeepSetupMounted\] = useState\(false\)/)
  assert.match(app, /const setupVisible = showFirstRun \|\| keepSetupMounted/)
  assert.match(app, /onFinished=\{\(skipped\) => \{\s*setKeepSetupMounted\(false\)/)

  // Centered display title matches the Welcome canvas face and weight.
  assert.match(frCss, /\.fr-body--done\s*\{[\s\S]{0,140}flex-direction: column;/)
  assert.match(
    frCss,
    /\.fr-done-panel\s*\{[\s\S]{0,260}align-items: center;[\s\S]{0,100}justify-content: center;[\s\S]{0,320}text-align: center;/
  )
  assert.match(
    frCss,
    /\.fr-done-title\s*\{[\s\S]{0,180}font-family: 'Space Grotesk Welcome', 'Space Grotesk', system-ui, sans-serif;[\s\S]{0,140}font-weight: 700;/
  )
  assert.match(
    frCss,
    /\.fr-done-go\s*\{[\s\S]{0,300}border-radius: 50%;[\s\S]{0,320}background: linear-gradient\(135deg, var\(--fr-accent-strong\) 0%, var\(--fr-accent\) 100%\);/
  )
  assert.match(
    frCss,
    /@keyframes fr-done-out[\s\S]{0,280}opacity: 0;[\s\S]{0,120}transform: scale\(0\.96\);[\s\S]{0,100}filter: blur\(10px\);/
  )
})

test('setup exit bounds follow the shared CSS curve and clamp progress', () => {
  const from = { x: 460, y: 166, width: 1000, height: 700 }
  const to = { x: 250, y: 100, width: 1420, height: 900 }
  assert.deepEqual(interpolateSetupExitBounds(from, to, 0), from)
  assert.deepEqual(interpolateSetupExitBounds(from, to, 1), to)
  const mid = interpolateSetupExitBounds(from, to, 0.5)
  // cubic-bezier(0.4, 0, 0.2, 1) is front-loaded (~78% at halfway), so the
  // window does most of its growth early while the frost is still opaque.
  assert.ok(mid.width > 1300 && mid.width < to.width, 'mid width ' + mid.width)
  assert.ok(mid.x > to.x && mid.x < from.x, 'mid x ' + mid.x)
  // Progress is clamped on both ends.
  assert.deepEqual(interpolateSetupExitBounds(from, to, -1), from)
  assert.deepEqual(interpolateSetupExitBounds(from, to, 2), to)
})

test('setup exit timing is shared across main, wizard and CSS', () => {
  assert.equal(SETUP_EXIT_RESIZE_MS, 420)
  assert.equal(SETUP_EXIT_FADE_MS, 200)
  assert.equal(SETUP_EXIT_ANIMATION_MS, 620)
  const shared = read('src/shared/windowState.ts')
  assert.match(shared, /export const SETUP_EXIT_RESIZE_MS = 420/)
  assert.match(shared, /export const SETUP_EXIT_FADE_MS = 200/)
  assert.match(shared, /export const SETUP_EXIT_ANIMATION_MS = SETUP_EXIT_RESIZE_MS \+ SETUP_EXIT_FADE_MS/)
  const main = read('src/main/index.ts')
  // Phase 1 bounds easing uses the shared resize duration, updated once per
  // display frame with a time-based 8 ms interval (a 16 ms interval is
  // coalesced to ~31 ms on Windows).
  assert.match(main, /const progress = \(now - startedAt\) \/ SETUP_EXIT_RESIZE_MS/)
  assert.match(main, /if \(now - lastAppliedAt < 14\) return/)
  assert.match(main, /setupExitTimer = setInterval\(step, 8\)/)
  assert.match(
    main,
    /function cancelSetupExitAnimation\(\): void \{[\s\S]{0,180}clearInterval\(setupExitTimer\)/
  )
  assert.match(main, /function enterSetupWindow[\s\S]{0,160}cancelSetupExitAnimation\(\)/)
  assert.match(main, /vaultAuth\?\.close\(\)\s*cancelSetupExitAnimation\(\)\s*mainWindow = null/)
  assert.doesNotMatch(main, /interpolateSetupExitBounds[\s\S]{0,200}setTimeout/)
  const frCss = read('src/renderer/src/index.css')
  assert.match(frCss, /animation: fr-exit 200ms cubic-bezier\(0\.4, 0, 0\.2, 1\) 420ms both;/)
  assert.match(frCss, /animation: fr-done-out 200ms cubic-bezier\(0\.4, 0, 0\.2, 1\) 420ms both;/)
  // The full-window exit must never animate filter/backdrop blur: that is
  // what stalled the resize.
  assert.doesNotMatch(
    frCss,
    /\.fr-overlay\[data-leaving='true'\]\s*\{[^}]*filter:\s*blur/
  )
  // The wizard unmount timer waits for both phases (420 + 200 = 620 ms).
  const wizard = read('src/renderer/src/components/FirstRunWizard.tsx')
  assert.match(wizard, /const EXIT_ANIMATION_MS = SETUP_EXIT_ANIMATION_MS/)
  assert.match(
    wizard,
    /window\.setTimeout\(\(\) => \{[\s\S]{0,160}onFinished\?\.\(skipped\)[\s\S]{0,80}\}, EXIT_ANIMATION_MS\)/
  )
})

test('finishing first-run setup reveals the homepage, not the starter Easel', () => {
  const engine = read('src/main/browserEngine.ts')
  assert.match(
    engine,
    /const active = store\.tabs\.find\(\(t\) => t\.id === store\.activeTabId\)[\s\S]{0,140}if \(active\?\.easelId === 'easel-welcome'\) store\.activeTabId = null/
  )
  // With no active tab the shell renders the built-in homepage (and its
  // search creates the first tab), so Finish lands there immediately.
  const app = read('src/renderer/src/App.tsx')
  assert.match(app, /const activeIsHome = !activeTab \|\| isHomeUrl\(activeTab\.url\)/)
  assert.match(
    app,
    /activeIsHome \? \(\s*<HomePage[\s\S]{0,220}tabId=\{activeTab\?\.id \?\? null\}/
  )
  const home = read('src/renderer/src/components/HomePage.tsx')
  assert.match(home, /void window\.lenore\.createTab\(\{ url: target, tier: 'today', activate: true \}\)/)
  // The URL pill clears when there is no active tab, so the last page's URL
  // cannot linger next to the homepage.
  assert.match(
    app,
    /if \(!urlFocused\) \{\s*setUrlInput\(activeTab && !isHomeUrl\(activeTab\.url\) \? activeTab\.url : ''\)/
  )
  // Two-phase exit: the workspace stays hidden while the window eases to
  // browser bounds, then is revealed for the fade so only the setup overlay
  // repaints during the resize.
  assert.match(
    app,
    /const setupHoldWorkspace = !showFirstRun && keepSetupMounted && !setupWorkspaceRevealed/
  )
  assert.match(app, /data-setup-hold=\{setupHoldWorkspace \? 'true' : undefined\}/)
  assert.match(
    app,
    /window\.setTimeout\(\(\) => setSetupWorkspaceRevealed\(true\), SETUP_EXIT_RESIZE_MS\)/
  )
  const css = read('src/renderer/src/index.css')
  assert.match(
    css,
    /\[data-lenore-shell\]\[data-setup-hold='true'\] > \*:not\(\.fr-overlay\)\s*\{\s*display: none !important;/
  )
})
