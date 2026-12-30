// In-app auto-update status helpers, portable/dev guards, and static wiring
// checks. No Electron runtime is needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  UPDATE_RELEASE_TAG_URL_PREFIX,
  UPDATE_RELEASES_PAGE_URL,
  availableUpdateStatus,
  checkingUpdateStatus,
  compareVersions,
  describeUpdateStatus,
  disabledUpdateStatus,
  downloadingUpdateStatus,
  errorUpdateStatus,
  formatVersion,
  idleUpdateStatus,
  isNewerVersion,
  isPortableBuild,
  normalizeUpdateErrorMessage,
  normalizeUpdateProgress,
  normalizeUpdateReleaseUrl,
  normalizeUpdateVersion,
  parseUpdateCheckRequest,
  parseUpdateEmptyRequest,
  parseUpdateOpenReleaseRequest,
  parseVersion,
  readyUpdateStatus,
  releaseUrlForTag,
  resolveUpdateSupport,
  upToDateUpdateStatus
} from '../src/shared/updates.ts'
import { IPC_ROLE_POLICIES } from '../src/main/ipcPolicies.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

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

test('formatVersion and normalizeUpdateVersion canonicalize versions', () => {
  assert.equal(formatVersion(parseVersion('v1.2.3+meta')), '1.2.3')
  assert.equal(formatVersion(parseVersion('v1.2.3-rc.1+meta')), '1.2.3-rc.1')
  assert.equal(normalizeUpdateVersion('v1.2.0'), '1.2.0')
  assert.equal(normalizeUpdateVersion('1.2.0+build'), '1.2.0')
  assert.equal(normalizeUpdateVersion('not-a-version'), null)
  assert.equal(normalizeUpdateVersion(null), null)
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
// Update states, progress and real error messages
// ---------------------------------------------------------------------------

test('release URLs point at Hamter0130/Lenore GitHub Releases', () => {
  assert.equal(UPDATE_RELEASES_PAGE_URL, 'https://github.com/Hamter0130/Lenore/releases')
  assert.equal(UPDATE_RELEASE_TAG_URL_PREFIX, 'https://github.com/Hamter0130/Lenore/releases/tag/')
})

test('state helpers cover idle, checking, up-to-date, available, downloading, ready and error', () => {
  const idle = idleUpdateStatus('1.0.0')
  assert.equal(idle.state, 'idle')
  assert.equal(describeUpdateStatus(idle), 'Not checked yet.')
  assert.equal(describeUpdateStatus(null), 'Not checked yet.')

  const checking = checkingUpdateStatus('1.0.0')
  assert.equal(checking.state, 'checking')
  assert.equal(describeUpdateStatus(checking), 'Checking...')

  const upToDate = upToDateUpdateStatus('1.2.0', '1.2.0', 12345)
  assert.equal(upToDate.state, 'up-to-date')
  assert.equal(upToDate.latestVersion, '1.2.0')
  assert.equal(upToDate.checkedAt, 12345)
  assert.equal(upToDate.releaseUrl, undefined, 'no release link for up-to-date')
  assert.match(describeUpdateStatus(upToDate), /up to date/)

  const available = availableUpdateStatus('1.1.9', 'v1.2.0', 'Lenore 1.2.0', 54321)
  assert.equal(available.state, 'available')
  assert.equal(available.currentVersion, '1.1.9')
  assert.equal(available.latestVersion, '1.2.0')
  assert.equal(available.releaseTag, 'v1.2.0')
  assert.equal(available.releaseName, 'Lenore 1.2.0')
  assert.equal(available.checkedAt, 54321)
  assert.equal(available.releaseUrl, 'https://github.com/Hamter0130/Lenore/releases/tag/v1.2.0')
  assert.match(describeUpdateStatus(available), /Lenore 1\.2\.0 is available/)

  const downloading = downloadingUpdateStatus('1.1.9', '1.2.0', 42.6, 'Lenore 1.2.0', 54321)
  assert.equal(downloading.state, 'downloading')
  assert.equal(downloading.progress, 43)
  assert.equal(downloading.latestVersion, '1.2.0')
  assert.equal(downloading.releaseUrl, available.releaseUrl)
  assert.equal(downloading.checkedAt, 54321)
  assert.match(describeUpdateStatus(downloading), /Downloading Lenore 1\.2\.0\.\.\. 43%/)

  const ready = readyUpdateStatus('1.1.9', '1.2.0', 'Lenore 1.2.0', 54321)
  assert.equal(ready.state, 'ready')
  assert.equal(ready.latestVersion, '1.2.0')
  assert.equal(ready.releaseUrl, available.releaseUrl)
  assert.match(describeUpdateStatus(ready), /ready/i)
  assert.match(describeUpdateStatus(ready), /Restart to update/)

  const error = errorUpdateStatus('1.1.9', new Error('net::ERR_CONNECTION_REFUSED'), 999)
  assert.equal(error.state, 'error')
  assert.equal(error.message, 'net::ERR_CONNECTION_REFUSED')
  assert.equal(error.checkedAt, 999)
  assert.equal(describeUpdateStatus(error), 'net::ERR_CONNECTION_REFUSED')
})

test('download progress is clamped to a clean 0-100 integer', () => {
  assert.equal(normalizeUpdateProgress(0), 0)
  assert.equal(normalizeUpdateProgress(12.4), 12)
  assert.equal(normalizeUpdateProgress(12.5), 13)
  assert.equal(normalizeUpdateProgress(100), 100)
  assert.equal(normalizeUpdateProgress(-25), 0)
  assert.equal(normalizeUpdateProgress(250), 100)
  assert.equal(normalizeUpdateProgress(Number.NaN), 0)
  assert.equal(normalizeUpdateProgress(Number.POSITIVE_INFINITY), 0)
  assert.equal(normalizeUpdateProgress('50'), 0)
  assert.equal(normalizeUpdateProgress(undefined), 0)

  const status = downloadingUpdateStatus('1.0.0', '1.2.0', 999)
  assert.equal(status.progress, 100)
  assert.match(describeUpdateStatus(status), /100%/)
})

test('real updater errors are normalized and never replaced with a generic connection message', () => {
  assert.equal(normalizeUpdateErrorMessage(new Error('HTTP 503 from latest.yml')), 'HTTP 503 from latest.yml')
  assert.equal(normalizeUpdateErrorMessage('  custom failure  '), 'custom failure')
  assert.equal(normalizeUpdateErrorMessage({ message: 'SHA-512 mismatch' }), 'SHA-512 mismatch')
  assert.equal(normalizeUpdateErrorMessage({ code: 'ERR_UPDATER_INVALID_SIGNATURE' }), 'ERR_UPDATER_INVALID_SIGNATURE')
  assert.equal(normalizeUpdateErrorMessage(new Error('')), 'Unknown update error.')
  assert.equal(normalizeUpdateErrorMessage(null), 'Unknown update error.')
  const longMessage = normalizeUpdateErrorMessage('x'.repeat(1000))
  assert.equal(longMessage.length, 400)
  assert.ok(longMessage.endsWith('...'))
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

test('parseUpdateEmptyRequest accepts only an absent payload for download/install', () => {
  assert.equal(parseUpdateEmptyRequest(undefined), true)
  for (const bad of [null, {}, [], true, false, '', { action: 'download' }, 0]) {
    assert.equal(parseUpdateEmptyRequest(bad), null, JSON.stringify(bad))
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

// ---------------------------------------------------------------------------
// Static wiring and auto-update security checks
// ---------------------------------------------------------------------------

test('electron-builder.yml has GitHub publish target and keeps nsis + portable targets', () => {
  const yml = read('electron-builder.yml')
  assert.match(yml, /^publish:\s*$/m)
  assert.match(yml, /provider:\s*github/)
  assert.match(yml, /owner:\s*Hamter0130/)
  assert.match(yml, /repo:\s*Lenore/)
  assert.match(yml, /- nsis/)
  assert.match(yml, /- portable/)
  // Unsigned builds skip publisher-name signature verification; latest.yml
  // SHA-512 verification remains electron-updater's integrity check.
  assert.match(yml, /verifyUpdateCodeSignature:\s*false/)
  // One-click NSIS so in-app updates (/S + --force-run) install silently and
  // relaunch without any setup wizard UI.
  assert.match(yml, /oneClick:\s*true/)
  assert.match(yml, /latest\.yml/)
  assert.match(yml, /blockmap/)
  // Existing signing/fuse hooks remain wired.
  assert.match(yml, /afterPack:\s*scripts\/apply-electron-fuses\.cjs/)
  assert.match(yml, /afterSign:\s*scripts\/evs-vmp-after-sign\.cjs/)
  assert.ok(!/notify-only/i.test(yml))
})

test('updater service uses electron-updater explicit check/download/install flow', () => {
  const updater = read('src/main/updater.ts')
  // Real updater library, not the old manual GitHub API fetch.
  assert.match(updater, /from 'electron-updater'/)
  assert.match(updater, /autoUpdater/)
  for (const forbidden of [
    'checkForUpdatesAndNotify',
    'net.fetch',
    'UPDATE_RELEASE_API_URL',
    'evaluateLatestRelease',
    'fetchRelease',
    'setFeedURL',
    'downloadURL',
    'Squirrel'
  ]) {
    assert.ok(!updater.includes(forbidden), `must not reference ${forbidden}`)
  }
  // Explicit user action only: checks never download or install on quit.
  assert.match(updater, /\.autoDownload = false/)
  assert.match(updater, /\.autoInstallOnAppQuit = false/)
  assert.match(updater, /await updater\.checkForUpdates\(\)/)
  assert.match(updater, /await updater\.downloadUpdate\(\)/)
  // Silent install (isSilent = true) + automatic relaunch (isForceRunAfter = true).
  assert.match(updater, /updater\.quitAndInstall\(true, true\)/)
  assert.doesNotMatch(updater, /quitAndInstall\(\s*\)/)
  // Event-driven status updates for every phase, including real errors.
  for (const eventName of [
    'checking-for-update',
    'update-available',
    'update-not-available',
    'download-progress',
    'update-downloaded',
    'error'
  ]) {
    assert.ok(updater.includes(`updater.on('${eventName}'`), `missing ${eventName} listener`)
    assert.ok(updater.includes(`updater.removeListener('${eventName}'`), `missing ${eventName} cleanup`)
  }
  // Disabled builds attach no listeners/calls; download/install fail closed.
  assert.match(updater, /resolveUpdateSupport\(/)
  assert.match(updater, /if \(!support\.enabled\)/)
  assert.match(updater, /if \(support\.enabled\) \{/)
  assert.match(updater, /if \(status\.state !== 'available' \|\| !status\.latestVersion\) return Promise\.resolve\(status\)/)
  assert.match(updater, /if \(status\.state !== 'ready'\) return status/)
  assert.match(updater, /downloadInFlight/)
  assert.match(updater, /errorUpdateStatus\(/)
  assert.match(updater, /scheduleStartupCheck/)
  assert.match(updater, /isAutoCheckEnabled\(\)/)
  assert.match(updater, /dispose\(\)/)
  // Notifications and release links stay allowlisted.
  assert.match(updater, /new Notification\(\{ title, body \}\)/)
  assert.match(updater, /normalizeUpdateReleaseUrl\(/)
  assert.match(updater, /shell\.openExternal\(safe\)/)
})

test('update IPC channels are shell-only and payloads are validated in main', () => {
  const channels = [
    'lenore:update-status',
    'lenore:update-check',
    'lenore:update-download',
    'lenore:update-install',
    'lenore:update-open-release'
  ]
  for (const channel of channels) {
    assert.deepEqual(IPC_ROLE_POLICIES[channel], ['shell'], channel)
  }
  const index = read('src/main/index.ts')
  assert.match(index, /handle\('lenore:update-status'/)
  assert.match(index, /handle\('lenore:update-check'/)
  assert.match(index, /handle\('lenore:update-download'/)
  assert.match(index, /handle\('lenore:update-install'/)
  assert.match(index, /handle\('lenore:update-open-release'/)
  assert.match(index, /parseUpdateCheckRequest\(payload\)/)
  assert.match(index, /parseUpdateEmptyRequest\(payload\)/)
  assert.match(index, /parseUpdateOpenReleaseRequest\(payload\)/)
  assert.match(index, /updateService\.downloadUpdate\(\)/)
  assert.match(index, /updateService\.installUpdate\(\)/)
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
  const shellMethods = [
    'getUpdateStatus',
    'checkForUpdates',
    'downloadUpdate',
    'installUpdate',
    'openUpdateRelease',
    'onUpdateStatus'
  ]
  for (const method of shellMethods) {
    assert.match(shell, new RegExp(`${method}:`), method)
  }
  assert.match(shell, /ipcRenderer\.invoke\('lenore:update-status'\)/)
  assert.match(shell, /ipcRenderer\.invoke\('lenore:update-check', \{ manual: true \}\)/)
  assert.match(shell, /ipcRenderer\.invoke\('lenore:update-download'\)/)
  assert.match(shell, /ipcRenderer\.invoke\('lenore:update-install'\)/)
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
    for (const method of shellMethods) {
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
  assert.ok(!/Notify-only/i.test(types))
  assert.ok(!/Notify-only/i.test(store))
  assert.ok(!/Notify-only/i.test(engine))
})

test('Settings About page has auto-update copy, states, progress and Download/Restart actions', () => {
  const modal = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(modal, /data-about-section="updates"/)
  assert.match(modal, /<SectionHeading title="Updates" \/>/)
  assert.match(modal, /updateChecksEnabled: v/)
  assert.match(modal, /download them in-app/)
  assert.match(modal, /restart to install/)
  assert.match(modal, /describeUpdateStatus\(updateStatus\)/)
  assert.match(modal, /data-check-updates/)
  assert.match(modal, /data-update-status/)
  assert.match(modal, /data-download-update/)
  assert.match(modal, /data-install-update/)
  assert.match(modal, /data-open-update-release/)
  assert.match(modal, /Download/)
  assert.match(modal, /Restart & Install/)
  assert.match(modal, /Checking\.\.\./)
  assert.match(modal, /View release/)
  assert.match(modal, /getUpdateStatus\(\)/)
  assert.match(modal, /onUpdateStatus\(/)
  assert.match(modal, /window\.lenore\s*\.downloadUpdate\(\)/)
  assert.match(modal, /window\.lenore\s*\.installUpdate\(\)/)
  assert.match(modal, /checkForUpdates\(\)/)
  assert.match(modal, /openUpdateRelease\(/)
  assert.ok(!/Notify-only/i.test(modal))
  assert.ok(!/Nothing is downloaded or installed automatically/i.test(modal))
})

test('README documents in-app updates and portable skip', () => {
  const readme = read('README.md')
  assert.ok(!/Notify-only/i.test(readme))
  assert.ok(!/never downloads or installs updates/i.test(readme))
  assert.match(readme, /In-app updates/i)
  assert.match(readme, /never install without your action/i)
  assert.match(readme, /SHA-512 hash in latest\.yml/i)
  assert.match(readme, /Portable builds skip update checks/i)
})