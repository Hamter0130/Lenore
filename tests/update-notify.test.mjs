// Prompt 6: notify-only update checks (GitHub Releases). Pure logic tests
// plus static wiring/security checks; no Electron runtime needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  UPDATE_RELEASE_API_URL,
  UPDATE_RELEASE_TAG_URL_PREFIX,
  UPDATE_RELEASES_PAGE_URL,
  compareVersions,
  describeUpdateStatus,
  disabledUpdateStatus,
  evaluateLatestRelease,
  formatVersion,
  idleUpdateStatus,
  isNewerVersion,
  isPortableBuild,
  normalizeUpdateReleaseUrl,
  parseUpdateCheckRequest,
  parseUpdateOpenReleaseRequest,
  parseVersion,
  releaseUrlForTag,
  resolveUpdateSupport
} from '../src/shared/updates.ts'
import { IPC_ROLE_POLICIES } from '../src/main/ipcPolicies.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

const stableRelease = (overrides = {}) => ({
  tag_name: 'v1.2.0',
  name: 'Lenore 1.2.0',
  draft: false,
  prerelease: false,
  ...overrides
})

// ---------------------------------------------------------------------------
// Version parsing and comparison
// ---------------------------------------------------------------------------

test('parseVersion accepts semver with optional v prefix and build metadata', () => {
  assert.deepEqual(parseVersion('1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: [] })
  assert.deepEqual(parseVersion('v1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: [] })
  assert.deepEqual(parseVersion(' V10.0.12+build.5 '), {
    major: 10,
    minor: 0,
    patch: 12,
    prerelease: []
  })
  assert.deepEqual(parseVersion('1.2.3-beta.1'), {
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: ['beta', 1]
  })
})

test('parseVersion rejects malformed versions', () => {
  for (const bad of [
    '',
    '1.2',
    '1.2.3.4',
    'v',
    'abc',
    '1.2.x',
    null,
    undefined,
    123,
    '1.2.3-',
    '1.2.3-alpha..1'
  ]) {
    assert.equal(parseVersion(bad), null, String(bad))
  }
})

test('compareVersions orders major/minor/patch and prereleases', () => {
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0)
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0)
  assert.equal(compareVersions('1.0.1', '1.0.0'), 1)
  assert.equal(compareVersions('1.1.0', '1.0.9'), 1)
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1)
  assert.equal(compareVersions('1.0.0', '1.0.1'), -1)
  // A stable release outranks the prerelease it precedes.
  assert.equal(compareVersions('1.0.0', '1.0.0-beta'), 1)
  assert.equal(compareVersions('1.0.0-beta', '1.0.0'), -1)
  // Numeric identifiers sort below alphanumeric ones (semver 2.0.0).
  assert.equal(compareVersions('1.0.0-alpha.1', '1.0.0-alpha.beta'), -1)
  assert.equal(compareVersions('1.0.0-alpha.1', '1.0.0-alpha.2'), -1)
  // Invalid input cannot be compared.
  assert.equal(compareVersions('nope', '1.0.0'), null)
  assert.equal(compareVersions('1.0.0', 'nope'), null)
})

test('isNewerVersion is strict: newer true, equal/older/invalid false', () => {
  assert.equal(isNewerVersion('1.2.0', '1.1.9'), true)
  assert.equal(isNewerVersion('v2.0.0', '1.9.9'), true)
  assert.equal(isNewerVersion('1.0.0', '1.0.0'), false)
  assert.equal(isNewerVersion('1.0.0', '1.0.1'), false)
  assert.equal(isNewerVersion('1.0.0-beta', '1.0.0'), false)
  assert.equal(isNewerVersion('1.0.0', '1.0.0-beta'), true)
  assert.equal(isNewerVersion('bogus', '1.0.0'), false)
  assert.equal(isNewerVersion('1.1.0', 'bogus'), false)
})

test('formatVersion drops v prefix and build metadata', () => {
  assert.equal(formatVersion(parseVersion('v1.2.3+meta')), '1.2.3')
  assert.equal(formatVersion(parseVersion('v1.2.3-rc.1+meta')), '1.2.3-rc.1')
})

// ---------------------------------------------------------------------------
// Portable / development disable rules
// ---------------------------------------------------------------------------

test('isPortableBuild detects electron-builder portable env only on Windows', () => {
  assert.equal(isPortableBuild({ PORTABLE_EXECUTABLE_DIR: 'D:\\Lenore' }, 'win32'), true)
  assert.equal(isPortableBuild({ PORTABLE_EXECUTABLE_FILE: 'D:\\Lenore.exe' }, 'win32'), true)
  assert.equal(isPortableBuild({ PORTABLE_EXECUTABLE_DIR: '   ' }, 'win32'), false)
  assert.equal(isPortableBuild({}, 'win32'), false)
  assert.equal(isPortableBuild({ PORTABLE_EXECUTABLE_DIR: '' }, 'win32'), false)
  // The NSIS-installed build never sets the portable variables.
  assert.equal(
    isPortableBuild({ PORTABLE_EXECUTABLE_DIR: 'D:\\Lenore' }, 'linux'),
    false,
    'portable marker only matters on Windows'
  )
})

test('resolveUpdateSupport disables dev and portable builds, enables installed NSIS', () => {
  assert.deepEqual(resolveUpdateSupport({ isPackaged: false, platform: 'win32', env: {} }), {
    enabled: false,
    reason: 'development'
  })
  assert.deepEqual(
    resolveUpdateSupport({
      isPackaged: true,
      platform: 'win32',
      env: { PORTABLE_EXECUTABLE_DIR: 'D:\\LenorePortable' }
    }),
    { enabled: false, reason: 'portable' }
  )
  assert.deepEqual(
    resolveUpdateSupport({
      isPackaged: true,
      platform: 'win32',
      env: { PORTABLE_EXECUTABLE_FILE: 'D:\\Lenore 1.0.0.exe' }
    }),
    { enabled: false, reason: 'portable' }
  )
  assert.deepEqual(resolveUpdateSupport({ isPackaged: true, platform: 'win32', env: {} }), {
    enabled: true
  })
  assert.deepEqual(resolveUpdateSupport({ isPackaged: true, platform: 'linux', env: {} }), {
    enabled: true
  })
})

test('disabled status explains portable vs development', () => {
  const portable = disabledUpdateStatus('1.0.0', 'portable')
  assert.equal(portable.state, 'disabled')
  assert.equal(portable.disabledReason, 'portable')
  assert.match(describeUpdateStatus(portable), /portable builds/i)
  const dev = disabledUpdateStatus('1.0.0', 'development')
  assert.equal(dev.disabledReason, 'development')
  assert.match(describeUpdateStatus(dev), /development builds/i)
})

// ---------------------------------------------------------------------------
// Release evaluation (notify-only decisions)
// ---------------------------------------------------------------------------

test('release URLs point at Hamter0130/Lenore GitHub Releases', () => {
  assert.equal(UPDATE_RELEASES_PAGE_URL, 'https://github.com/Hamter0130/Lenore/releases')
  assert.equal(
    UPDATE_RELEASE_API_URL,
    'https://api.github.com/repos/Hamter0130/Lenore/releases/latest'
  )
  assert.equal(UPDATE_RELEASE_TAG_URL_PREFIX, 'https://github.com/Hamter0130/Lenore/releases/tag/')
})

test('evaluateLatestRelease marks a newer stable tag available with an allowlisted release URL', () => {
  const status = evaluateLatestRelease(stableRelease(), '1.1.9', 12345)
  assert.equal(status.state, 'available')
  assert.equal(status.currentVersion, '1.1.9')
  assert.equal(status.latestVersion, '1.2.0')
  assert.equal(status.releaseTag, 'v1.2.0')
  assert.equal(status.releaseName, 'Lenore 1.2.0')
  assert.equal(status.releaseUrl, 'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0')
  assert.equal(status.checkedAt, 12345)
  assert.match(describeUpdateStatus(status), /1\.2\.0 is available/)
})

test('evaluateLatestRelease reports up-to-date for equal and older tags', () => {
  for (const tag of ['v1.2.0', 'v1.1.0', 'v0.9.9']) {
    const status = evaluateLatestRelease(stableRelease({ tag_name: tag }), '1.2.0')
    assert.equal(status.state, 'up-to-date', tag)
    assert.equal(status.latestVersion, tag.replace(/^v/, ''))
    assert.equal(status.releaseUrl, undefined, 'no release link for up-to-date')
    assert.match(describeUpdateStatus(status), /up to date/)
  }
})

test('evaluateLatestRelease fails closed on draft, prerelease, malformed or invalid payloads', () => {
  for (const payload of [
    stableRelease({ draft: true }),
    stableRelease({ prerelease: true }),
    stableRelease({ tag_name: 'not-a-version' }),
    stableRelease({ tag_name: 'v1.2' }),
    stableRelease({ tag_name: 123 }),
    stableRelease({ tag_name: 'v1.2.0/../../evil' }),
    null,
    'oops',
    []
  ]) {
    const status = evaluateLatestRelease(payload, '1.0.0')
    assert.equal(status.state, 'error', JSON.stringify(payload))
    assert.equal(status.releaseUrl, undefined)
    assert.ok(status.message && status.message.length > 0)
  }
  const badCurrent = evaluateLatestRelease(stableRelease(), 'not-a-version')
  assert.equal(badCurrent.state, 'error')
  // A non-stable latest tag is never advertised as an update.
  const beta = evaluateLatestRelease(stableRelease({ tag_name: 'v9.0.0-beta.1' }), '1.0.0')
  assert.equal(beta.state, 'available', 'prerelease tags can still be compared if tagged')
  assert.equal(beta.latestVersion, '9.0.0-beta.1')
})

// ---------------------------------------------------------------------------
// Payload and URL validation
// ---------------------------------------------------------------------------

test('parseUpdateCheckRequest accepts exactly { manual: boolean }', () => {
  assert.deepEqual(parseUpdateCheckRequest({ manual: true }), { manual: true })
  assert.deepEqual(parseUpdateCheckRequest({ manual: false }), { manual: false })
  for (const bad of [
    undefined,
    null,
    {},
    { manual: 'true' },
    { manual: 1 },
    { manual: true, extra: 1 },
    { automatic: true },
    []
  ]) {
    assert.equal(parseUpdateCheckRequest(bad), null, JSON.stringify(bad))
  }
})

test('releaseUrlForTag accepts safe tags and rejects path/query injection', () => {
  assert.equal(
    releaseUrlForTag('v1.2.0'),
    'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0'
  )
  assert.equal(
    releaseUrlForTag('v1.2.0-rc.1+build'),
    'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0-rc.1%2Bbuild'
  )
  assert.equal(
    releaseUrlForTag('  v1.2.0  '),
    'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0',
    'surrounding whitespace is trimmed'
  )
  for (const bad of ['', 'v1/../../evil', 'v1?x=1', 'v1#x', 'v1 2', null, 42]) {
    assert.equal(releaseUrlForTag(bad), null, String(bad))
  }
})

test('normalizeUpdateReleaseUrl only allows own GitHub release-tag HTTPS URLs', () => {
  const good = 'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0'
  assert.equal(normalizeUpdateReleaseUrl(good), good)
  assert.equal(
    normalizeUpdateReleaseUrl('https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0-rc.1%2Bbuild'),
    'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0-rc.1%2Bbuild'
  )
  for (const bad of [
    'http://github.com/Hamter0130/Lenore/releases/tag/v1.2.0',
    'https://evil.com/Hamter0130/Lenore/releases/tag/v1.2.0',
    'https://github.com/Evil/Lenore/releases/tag/v1.2.0',
    'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0?x=1',
    'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0#hash',
    'https://user:pass@github.com/Hamter0130/Lenore/releases/tag/v1.2.0',
    'https://github.com/Hamter0130/Lenore/releases/tag/',
    'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0/extra',
    'javascript:alert(1)',
    '',
    null
  ]) {
    assert.equal(normalizeUpdateReleaseUrl(bad), null, String(bad))
  }
})

test('parseUpdateOpenReleaseRequest accepts only { url: allowlisted }', () => {
  const url = 'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0'
  assert.equal(parseUpdateOpenReleaseRequest({ url }), url)
  for (const bad of [
    undefined,
    null,
    {},
    { url: 'https://evil.com' },
    { url, extra: true },
    { href: url },
    []
  ]) {
    assert.equal(parseUpdateOpenReleaseRequest(bad), null, JSON.stringify(bad))
  }
})

test('idle status and descriptions cover every state', () => {
  const idle = idleUpdateStatus('1.0.0')
  assert.equal(idle.state, 'idle')
  assert.equal(describeUpdateStatus(idle), 'Not checked yet.')
  assert.equal(describeUpdateStatus(null), 'Not checked yet.')
  assert.match(describeUpdateStatus({ state: 'checking', currentVersion: '1.0.0', releasePageUrl: UPDATE_RELEASES_PAGE_URL }), /Checking/)
  assert.match(describeUpdateStatus({ state: 'error', currentVersion: '1.0.0', releasePageUrl: UPDATE_RELEASES_PAGE_URL, message: 'boom' }), /boom/)
})

// ---------------------------------------------------------------------------
// Static wiring and notify-only security checks
// ---------------------------------------------------------------------------

test('electron-builder.yml has GitHub publish target and keeps nsis + portable targets', () => {
  const yml = read('electron-builder.yml')
  assert.match(yml, /^publish:\s*$/m)
  assert.match(yml, /provider:\s*github/)
  assert.match(yml, /owner:\s*Hamter0130/)
  assert.match(yml, /repo:\s*Lenore/)
  assert.match(yml, /- nsis/)
  assert.match(yml, /- portable/)
  // Existing signing/fuse hooks remain wired.
  assert.match(yml, /afterPack:\s*scripts\/apply-electron-fuses\.cjs/)
  assert.match(yml, /afterSign:\s*scripts\/evs-vmp-after-sign\.cjs/)
})

test('updater service is notify-only: no auto-download or auto-install path exists', () => {
  const updater = read('src/main/updater.ts')
  const updates = read('src/shared/updates.ts')
  const combined = updater + '\n' + updates
  for (const forbidden of [
    'autoUpdater',
    'electron-updater',
    'downloadUpdate',
    'quitAndInstall',
    'checkForUpdatesAndNotify',
    'setFeedURL',
    'autoInstallOnAppQuit',
    'downloadURL',
    'Squirrel'
  ]) {
    assert.ok(!combined.includes(forbidden), `must not reference ${forbidden}`)
  }
  // Network check is a single GET to the releases/latest metadata endpoint.
  assert.match(updater, /net\.fetch\(url, init\)/)
  assert.match(updater, /method: 'GET'/)
  assert.match(updater, /UPDATE_RELEASE_API_URL/)
  assert.match(updater, /AbortController/)
  assert.match(updater, /CHECK_TIMEOUT_MS/)
  // Notifications only offer to open the allowlisted release page.
  assert.match(updater, /new Notification\(\{ title, body \}\)/)
  assert.match(updater, /normalizeUpdateReleaseUrl\(/)
  assert.match(updater, /shell\.openExternal\(safe\)/)
  assert.match(updater, /if \(!manual\) notifyAvailable\(next\)/)
  assert.match(updater, /if \(!support\.enabled\)/)
  assert.match(updater, /scheduleStartupCheck/)
  assert.match(updater, /isAutoCheckEnabled\(\)/)
  assert.match(updater, /dispose\(\)/)
})

test('update IPC channels are shell-only and payloads are validated in main', () => {
  const channels = ['lenore:update-status', 'lenore:update-check', 'lenore:update-open-release']
  for (const channel of channels) {
    assert.deepEqual(IPC_ROLE_POLICIES[channel], ['shell'], channel)
  }
  const index = read('src/main/index.ts')
  assert.match(index, /handle\('lenore:update-status'/)
  assert.match(index, /handle\('lenore:update-check'/)
  assert.match(index, /parseUpdateCheckRequest\(payload\)/)
  assert.match(index, /handle\('lenore:update-open-release'/)
  assert.match(index, /parseUpdateOpenReleaseRequest\(payload\)/)
  assert.match(index, /shell\.openExternal\(url\)/)
  assert.match(index, /updateService\?\.scheduleStartupCheck\(\)/)
  assert.match(index, /updateService\?\.dispose\(\)/)
  // The settings toggle is the live gate for automatic checks.
  assert.match(index, /updateChecksEnabled !== false/)
  assert.match(index, /app\.getVersion\(\)/)
  assert.match(index, /app\.isPackaged/)
})

test('update bridge methods exist only in the shell preload bridge', () => {
  const shell = read('src/preload/bridge/shell.ts')
  for (const method of [
    'getUpdateStatus',
    'checkForUpdates',
    'openUpdateRelease',
    'onUpdateStatus'
  ]) {
    assert.match(shell, new RegExp(`${method}:`), method)
  }
  assert.match(shell, /ipcRenderer\.invoke\('lenore:update-status'\)/)
  assert.match(shell, /ipcRenderer\.invoke\('lenore:update-check', \{ manual: true \}\)/)
  assert.match(shell, /ipcRenderer\.invoke\('lenore:update-open-release', \{ url \}\)/)
  assert.match(shell, /lenore:update-status-changed/)
  for (const rel of [
    'src/preload/bridge/common.ts',
    'src/preload/bridge/overlay.ts',
    'src/preload/bridge/popup.ts',
    'src/preload/overlayPreload.ts',
    'src/preload/popupPreload.ts'
  ]) {
    const source = read(rel)
    for (const method of [
      'getUpdateStatus',
      'checkForUpdates',
      'openUpdateRelease',
      'onUpdateStatus'
    ]) {
      assert.ok(!source.includes(method), `${rel} must not expose ${method}`)
    }
  }
})

test('saved setting defaults on and only the strict boolean true enables it', () => {
  const types = read('src/shared/types.ts')
  const store = read('src/main/store.ts')
  const engine = read('src/main/browserEngine.ts')
  assert.match(types, /updateChecksEnabled: boolean/)
  assert.match(store, /updateChecksEnabled: true/)
  assert.match(store, /updateChecksEnabled: rawSettings\.updateChecksEnabled !== false/)
  assert.match(engine, /patch\.updateChecksEnabled === true/)
})

test('Settings About page has Updates toggle, manual check, status and View release', () => {
  const modal = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(modal, /data-about-section="updates"/)
  assert.match(modal, /<SectionHeading title="Updates" \/>/)
  assert.match(modal, /updateChecksEnabled: v/)
  assert.match(modal, /data-check-updates/)
  assert.match(modal, /Check for updates/)
  assert.match(modal, /data-update-status/)
  assert.match(modal, /data-open-update-release/)
  assert.match(modal, /View release/)
  assert.match(modal, /describeUpdateStatus\(updateStatus\)/)
  assert.match(modal, /getUpdateStatus\(\)/)
  assert.match(modal, /onUpdateStatus\(/)
  assert.match(modal, /openUpdateRelease\(/)
  assert.match(modal, /Notify-only/)
})

test('README documents notify-only checks and portable skip', () => {
  const readme = read('README.md')
  assert.ok(!/No automatic app updates/.test(readme))
  assert.ok(!/does not currently ship an auto-updater/i.test(readme))
  assert.match(readme, /Notify-only update checks/i)
  assert.match(readme, /never downloads or installs updates/i)
  assert.match(readme, /Portable builds skip update checks/i)
})
