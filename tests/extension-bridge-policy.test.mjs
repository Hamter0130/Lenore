// Extension service-worker bridge security policy checks:
// identity binding, permission/host gating, activeTab, Space binding,
// downloads URL/filename/erase validation, and allowFileAccess hardening.
// Run with: npm run test:unit  (tests/extension-bridge-policy.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  authorizeExtensionOp,
  authorizeNavigationUrl,
  canReadTabDetails,
  extractExtensionIdFromScope,
  hasHostPermission,
  permissionPolicyFromManifest,
  sanitizeDownloadFilename,
  urlMatchesHostPattern,
  validateDownloadUrl,
  validateEraseQuery
} from '../src/shared/extensionBridgePolicy.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

const EXT_A = 'a'.repeat(32)
const EXT_B = 'b'.repeat(32)

const policyOf = (manifest) => permissionPolicyFromManifest(manifest)

const scriptPolicy = policyOf({
  permissions: ['scripting', 'storage'],
  host_permissions: ['https://example.com/*']
})

test('extractExtensionIdFromScope only accepts a chrome-extension scope for a valid id', () => {
  assert.equal(extractExtensionIdFromScope(`chrome-extension://${EXT_A}/`), EXT_A)
  assert.equal(extractExtensionIdFromScope('chrome-extension://short/'), null)
  assert.equal(extractExtensionIdFromScope('https://example.com/'), null)
  assert.equal(extractExtensionIdFromScope('chrome-extension://' + 'z'.repeat(32) + '/'), null)
  assert.equal(extractExtensionIdFromScope(undefined), null)
  assert.equal(extractExtensionIdFromScope({}), null)
})

test('permission policy separates API permissions from host patterns (incl. MV2)', () => {
  const mv3 = policyOf({ permissions: ['scripting'], host_permissions: ['<all_urls>'] })
  assert.deepEqual(mv3.permissions, ['scripting'])
  assert.deepEqual(mv3.hostPatterns, ['<all_urls>'])
  const mv2 = policyOf({ permissions: ['tabs', 'https://example.com/*', 'http://*.example.org/*'] })
  assert.deepEqual(mv2.permissions, ['tabs'])
  assert.deepEqual(mv2.hostPatterns, ['https://example.com/*', 'http://*.example.org/*'])
  // optional_permissions are never granted (no runtime permission flow).
  const optional = policyOf({ permissions: [], optional_permissions: ['<all_urls>'] })
  assert.deepEqual(optional.hostPatterns, [])
  assert.equal(hasHostPermission(optional, 'https://example.com/'), false)
})

test('host patterns match http/https URLs only, never file:// or extension pages', () => {
  assert.equal(urlMatchesHostPattern('<all_urls>', 'https://any.test/x'), true)
  assert.equal(urlMatchesHostPattern('<all_urls>', 'http://any.test/x'), true)
  assert.equal(urlMatchesHostPattern('<all_urls>', 'file:///C:/secret.txt'), false)
  assert.equal(urlMatchesHostPattern('<all_urls>', 'chrome-extension://' + EXT_A + '/x.html'), false)
  assert.equal(urlMatchesHostPattern('*://*/*', 'https://any.test/'), true)
  assert.equal(urlMatchesHostPattern('*://*/*', 'ftp://any.test/'), false)
  assert.equal(urlMatchesHostPattern('*://*.example.com/*', 'https://a.example.com/x'), true)
  assert.equal(urlMatchesHostPattern('*://*.example.com/*', 'https://example.com/x'), true)
  assert.equal(urlMatchesHostPattern('*://*.example.com/*', 'https://notexample.com/x'), false)
  assert.equal(urlMatchesHostPattern('https://example.com/private/*', 'https://example.com/private/a.js'), true)
  assert.equal(urlMatchesHostPattern('https://example.com/private/*', 'https://example.com/public/a.js'), false)
  assert.equal(urlMatchesHostPattern('https://example.com/*', 'http://example.com/x'), false)
  assert.equal(urlMatchesHostPattern('not a pattern', 'https://example.com/'), false)
})

test('scripting ops require the "scripting" permission AND host access', () => {
  const withPermNoHost = policyOf({ permissions: ['scripting'] })
  const deniedNoHost = authorizeExtensionOp({
    op: 'scripting.executeScript',
    extId: EXT_A,
    policy: withPermNoHost,
    targetUrl: 'https://example.com/page'
  })
  assert.equal(deniedNoHost.allowed, false)
  const deniedNoScripting = authorizeExtensionOp({
    op: 'scripting.executeScript',
    extId: EXT_A,
    policy: policyOf({ permissions: ['storage'], host_permissions: ['<all_urls>'] }),
    targetUrl: 'https://example.com/page'
  })
  assert.equal(deniedNoScripting.allowed, false)
  assert.equal(deniedNoScripting.requiredPermission, 'scripting')
  for (const op of ['scripting.executeScript', 'scripting.insertCSS', 'scripting.removeCSS']) {
    assert.equal(
      authorizeExtensionOp({ op, extId: EXT_A, policy: scriptPolicy, targetUrl: 'https://example.com/page' }).allowed,
      true
    )
    const other = authorizeExtensionOp({ op, extId: EXT_A, policy: scriptPolicy, targetUrl: 'https://other.test/page' })
    assert.equal(other.allowed, false)
    assert.match(other.reason, /host permission|activeTab/)
  }
})

test('activeTab grant unlocks scripting only for web URLs and only with the scripting permission', () => {
  const policy = policyOf({ permissions: ['scripting'] })
  const granted = authorizeExtensionOp({
    op: 'scripting.executeScript',
    extId: EXT_A,
    policy,
    targetUrl: 'https://other.test/page',
    activeTabGranted: true
  })
  assert.equal(granted.allowed, true)
  const noPerm = authorizeExtensionOp({
    op: 'scripting.executeScript',
    extId: EXT_A,
    policy: policyOf({ permissions: [] }),
    targetUrl: 'https://other.test/page',
    activeTabGranted: true
  })
  assert.equal(noPerm.allowed, false)
  const nonWeb = authorizeExtensionOp({
    op: 'scripting.executeScript',
    extId: EXT_A,
    policy,
    targetUrl: 'lenore://newtab',
    activeTabGranted: true
  })
  assert.equal(nonWeb.allowed, false)
})

test('downloads ops are denied without the "downloads" permission', () => {
  const noDownloads = policyOf({ permissions: ['storage'], host_permissions: ['<all_urls>'] })
  const withDownloads = policyOf({ permissions: ['downloads'] })
  for (const op of [
    'downloads.download',
    'downloads.cancel',
    'downloads.erase',
    'downloads.search',
    'downloads.pause',
    'downloads.resume',
    'downloads.show',
    'downloads.suggest'
  ]) {
    const denied = authorizeExtensionOp({ op, extId: EXT_A, policy: noDownloads })
    assert.equal(denied.allowed, false, op)
    assert.equal(denied.requiredPermission, 'downloads', op)
    assert.equal(authorizeExtensionOp({ op, extId: EXT_A, policy: withDownloads }).allowed, true, op)
  }
})

test('tabs.remove needs the "tabs" permission or host access to the tab URL', () => {
  const denied = authorizeExtensionOp({
    op: 'tabs.remove',
    extId: EXT_A,
    policy: scriptPolicy,
    targetUrl: 'https://other.test/page'
  })
  assert.equal(denied.allowed, false)
  assert.equal(
    authorizeExtensionOp({
      op: 'tabs.remove',
      extId: EXT_A,
      policy: scriptPolicy,
      targetUrl: 'https://example.com/page'
    }).allowed,
    true
  )
  assert.equal(
    authorizeExtensionOp({ op: 'tabs.remove', extId: EXT_A, policy: policyOf({ permissions: ['tabs'] }) }).allowed,
    true
  )
  // An extension may close its own package page without the "tabs" permission,
  // but never another extension's page.
  assert.equal(
    authorizeExtensionOp({ op: 'tabs.remove', extId: EXT_A, policy: scriptPolicy, targetUrl: `chrome-extension://${EXT_A}/options.html` }).allowed,
    true
  )
  assert.equal(
    authorizeExtensionOp({ op: 'tabs.remove', extId: EXT_A, policy: scriptPolicy, targetUrl: `chrome-extension://${EXT_B}/options.html` }).allowed,
    false
  )
  assert.equal(
    authorizeExtensionOp({ op: 'tabs.remove', extId: EXT_A, policy: scriptPolicy, targetUrl: 'about:blank' }).allowed,
    false
  )
})

test('tabs.create / windows.create only open safe, permitted URLs', () => {
  const policy = scriptPolicy
  assert.equal(authorizeExtensionOp({ op: 'tabs.create', extId: EXT_A, policy, targetUrl: `chrome-extension://${EXT_A}/popup.html` }).allowed, true)
  assert.equal(authorizeExtensionOp({ op: 'windows.create', extId: EXT_A, policy, targetUrl: 'about:blank' }).allowed, true)
  assert.equal(authorizeExtensionOp({ op: 'tabs.create', extId: EXT_A, policy, targetUrl: 'https://example.com/a' }).allowed, true)
  assert.equal(authorizeExtensionOp({ op: 'tabs.create', extId: EXT_A, policy, targetUrl: null }).allowed, true)
  for (const bad of [
    'https://other.test/a',
    'file:///C:/Windows/System32/drivers/etc/hosts',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    `chrome-extension://${EXT_B}/page.html`,
    'lenore://settings',
    'chrome://settings'
  ]) {
    const decision = authorizeExtensionOp({ op: 'tabs.create', extId: EXT_A, policy, targetUrl: bad })
    assert.equal(decision.allowed, false, bad)
  }
  // A URL the extension has no host permission for is rejected by name.
  const denied = authorizeNavigationUrl(EXT_A, policy, 'https://other.test/a')
  assert.equal(denied.ok, false)
  assert.match(denied.reason, /host permission/)
})

test('tab url/title details are only readable with "tabs" or host permission', () => {
  assert.equal(canReadTabDetails(scriptPolicy, 'https://example.com/x'), true)
  assert.equal(canReadTabDetails(scriptPolicy, 'https://other.test/x'), false)
  assert.equal(canReadTabDetails(policyOf({ permissions: ['tabs'] }), 'https://other.test/x'), true)
})

test('download URLs: only http, https and blob are accepted', () => {
  assert.equal(validateDownloadUrl('https://example.com/file.zip').ok, true)
  assert.equal(validateDownloadUrl('http://example.com/file.zip').ok, true)
  assert.equal(validateDownloadUrl('blob:https://example.com/1234').ok, true)
  for (const bad of [
    'file:///C:/secret.txt',
    'javascript:alert(1)',
    'data:text/html,hi',
    `chrome-extension://${EXT_A}/x`,
    'lenore://settings',
    'about:blank',
    '',
    undefined,
    42
  ]) {
    assert.equal(validateDownloadUrl(bad).ok, false, String(bad))
  }
})

test('download filename: sanitized basename is applied, traversal/absolute paths rejected', () => {
  assert.deepEqual(sanitizeDownloadFilename('report.pdf'), { ok: true, filename: 'report.pdf' })
  assert.deepEqual(sanitizeDownloadFilename('folder/sub/report.pdf'), { ok: true, filename: 'report.pdf' })
  assert.deepEqual(sanitizeDownloadFilename('folder\\report.pdf'), { ok: true, filename: 'report.pdf' })
  for (const bad of [
    '../evil.exe',
    'a/../../evil.exe',
    '..\\evil.exe',
    '/etc/passwd',
    '\\server\share\file.txt',
    'C:\\Windows\\evil.dll',
    'c:evil.txt',
    'bad\0name.txt',
    '..',
    '.'
  ]) {
    assert.equal(sanitizeDownloadFilename(bad).ok, false, JSON.stringify(bad))
  }
  assert.equal(sanitizeDownloadFilename('a<b>c:d"e|f?g*h.txt').filename, 'a_b_c_d_e_f_g_h.txt')
  assert.equal(sanitizeDownloadFilename('name...  ').filename, 'name')
  assert.equal(sanitizeDownloadFilename('CON.txt').filename, '_CON.txt')
  assert.equal(sanitizeDownloadFilename('nul').filename, '_nul')
  assert.equal(sanitizeDownloadFilename(undefined).filename, null)
  assert.equal(sanitizeDownloadFilename('').filename, null)
  const long = sanitizeDownloadFilename('x'.repeat(300) + '.zip')
  assert.equal(long.ok, true)
  assert.ok(long.filename.length <= 180)
  assert.ok(long.filename.endsWith('.zip'))
})

test('downloads.erase rejects an empty query and honours id/filename/url filters', () => {
  assert.equal(validateEraseQuery({}).ok, false)
  assert.equal(validateEraseQuery(null).ok, false)
  assert.equal(validateEraseQuery('nope').ok, false)
  assert.deepEqual(validateEraseQuery({ id: 7 }), { ok: true, query: { id: 7 } })
  assert.deepEqual(validateEraseQuery({ filename: '/a/b.txt' }), { ok: true, query: { filename: '/a/b.txt' } })
  assert.deepEqual(validateEraseQuery({ url: 'https://example.com/a' }), {
    ok: true,
    query: { url: 'https://example.com/a' }
  })
  assert.equal(validateEraseQuery({ state: 'complete' }).ok, false)
})

test('bridge binds identity to the worker scope and never to payload.extId', () => {
  const src = read('../src/main/browserEngine.ts')
  const start = src.indexOf('private registerExtensionServiceWorkerBridge(): void {')
  const end = src.indexOf('/** Stable numeric chrome.downloads id', start)
  assert.ok(start > 0 && end > start)
  const bridge = src.slice(start, end)
  // No self-asserted identity anywhere in the bridge.
  assert.equal(/payload\.extId|data\.extId/.test(bridge), false)
  // Identity comes from the verified scope, manifest from the loaded extension.
  assert.match(bridge, /extractExtensionIdFromScope\(worker\.scope\)/)
  assert.match(bridge, /ses\.getExtension\(extId\)/)
  assert.match(bridge, /permissionPolicyFromManifest\(extension\.manifest\)/)
  // executeScript files read only the caller's own package.
  assert.match(bridge, /extensionManager\.readExtensionFile\(extId, file\)/)
  // Every gated op goes through the shared policy.
  assert.match(bridge, /authorizeExtensionOp\(\{/)
  for (const op of ['tabs.create', 'tabs.remove', 'windows.create', 'scripting.executeScript', 'scripting.insertCSS', 'scripting.removeCSS', 'downloads.download', 'downloads.cancel', 'downloads.erase']) {
    assert.ok(bridge.includes(`case '${op}': {`), op)
  }
  // The old silent-catch that resolved failures with undefined is gone.
  assert.equal(bridge.includes('bridge op "' + '${op}' + '" failed'), false)
})

test('bridge binds worker events strictly to the owning Space (fail closed)', () => {
  const src = read('../src/main/browserEngine.ts')
  const start = src.indexOf('private registerExtensionServiceWorkerBridge(): void {')
  const end = src.indexOf('/** Stable numeric chrome.downloads id', start)
  const bridge = src.slice(start, end)
  // The old active-Space fallback and its dead scope branch are gone.
  assert.equal(bridge.includes('spaceForEvent'), false)
  assert.equal(bridge.includes('activeSpaceId'), false)
  assert.match(bridge, /this\.spaceUsesSession\(s, ses\)/)
  assert.match(bridge, /if \(!caller\)/)
  // Tab lookups are confined to the caller's Space.
  assert.match(bridge, /t\.id === id && t\.spaceId === space\.id/)
  assert.match(bridge, /if \(!tab \|\| tab\.spaceId !== space\.id\) continue/)
  // Cross-check: spaceForEvent no longer exists anywhere in browserEngine.
  assert.equal(src.includes('spaceForEvent'), false)
})

test('downloads filename hint is actually applied by the download pipeline', () => {
  const src = read('../src/main/browserEngine.ts')
  assert.match(src, /this\.setExtDownloadFilenameHint\(ses, url, filename\)/)
  assert.match(src, /filenameHint = this\.consumeExtDownloadFilenameHint\(ses, url\)/)
  assert.match(src, /const target = this\.assignDownloadTarget\(item, forceDialog, filenameHint\)/)
  assert.match(src, /const filename = \(filenameOverride \|\| item\.getFilename\(\) \|\| ''\)\.trim\(\) \|\| 'download'/)
})

test('extensions load without allowFileAccess everywhere (including uBlock Origin)', () => {
  const extensionsSrc = read('../src/main/extensions.ts')
  const adblockerSrc = read('../src/main/adblocker.ts')
  assert.equal(extensionsSrc.includes('allowFileAccess: true'), false)
  assert.equal(adblockerSrc.includes('allowFileAccess: true'), false)
  assert.ok((extensionsSrc.match(/allowFileAccess: false/g) || []).length >= 5)
  assert.ok((adblockerSrc.match(/allowFileAccess: false/g) || []).length >= 2)
  // The bundled uBO load documents why file access stays off.
  assert.match(adblockerSrc, /uBlock Origin reads only its own chrome-extension:\/\/ package files/)
})

test('startup registers the SW shim on sessions created before session-created is hooked', () => {
  const src = read('../src/main/browserEngine.ts')
  const initAt = src.indexOf('async init(mainWin: BrowserWindow): Promise<void> {')
  assert.ok(initAt > 0)
  const region = src.slice(initAt, src.indexOf("app.on('session-created', this.handleSessionCreated)", initAt))
  // Existing default + Space sessions (created by the SW bridge constructor)
  // are wired through the same idempotent handler before new sessions are hooked.
  assert.match(region, /this\.handleSessionCreated\(session\.defaultSession\)/)
  assert.match(region, /this\.handleSessionCreated\(session\.fromPartition\(this\.partitionForSpace\(space\)\)\)/)
  // The handler is what registers the service-worker preload.
  const handler = src.slice(src.indexOf('private handleSessionCreated = (ses: Session): void => {'), src.indexOf('private spaceUsesSession('))
  assert.match(handler, /this\.registerExtensionServiceWorkerPreload\(ses\)/)
})

test('activeTab grants are issued on the action click and revoked on navigate/close', () => {
  const src = read('../src/main/browserEngine.ts')
  const dispatch = src.indexOf('private async dispatchExtensionActionClicked(')
  const dispatchEnd = src.indexOf('private registerExtensionServiceWorkerBridge', dispatch)
  assert.ok(dispatch > 0 && dispatchEnd > dispatch)
  assert.match(src.slice(dispatch, dispatchEnd), /this\.grantExtActiveTab\(extensionId, spaceId\)/)
  assert.match(src, /this\.revokeExtActiveTabGrantsForTab\(tab\.id\)/)
  assert.match(src, /this\.revokeExtActiveTabGrantsForTab\(tabId\)/)
  assert.match(src, /this\.hasExtActiveTabGrant\(extId, space\.id, tab\.id\)/)
})
