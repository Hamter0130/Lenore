// Password-manager phase 1 security checks: IPC role allowlists, sender-role
// revocation, auth-window URL/navigation guards, CSP, and preload exposure.
// Run with: npm run test:unit  (tests/vault-auth.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { IPC_ROLE_POLICIES } from '../src/main/ipcPolicies.ts'
import {
  registerSenderRole,
  requireSenderRole,
  resolveSenderRole,
  revokeSenderRole,
  senderRoleAllowed
} from '../src/main/senderGuard.ts'
import {
  createVaultAuthUrlGuard,
  hardenVaultAuthWebContents
} from '../src/main/navigationGuard.ts'
import {
  VAULT_AUTH_MODES,
  VAULT_AUTH_PARTITION,
  isVaultAuthMode
} from '../src/shared/vaultAuth.ts'
import { vaultAuthCsp } from '../src/shared/vaultAuthCsp.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

const SHELL_VAULT_CHANNELS = [
  'vault:open-auth',
  'vault:status',
  'vault:list',
  'vault:get-for-edit',
  'vault:save',
  'vault:delete',
  'vault:generate',
  'vault:copy',
  'vault:export',
  'vault:csv-preview',
  'vault:csv-import',
  'vault:csv-cancel',
  'vault:csv-cleanup',
  'vault:csv-delete',
  'vault:remove-never-origin',
  'vault:lock'
]

const AUTH_VAULT_CHANNELS = [
  'vault-auth:status',
  'vault-auth:create',
  'vault-auth:unlock',
  'vault-auth:change-master',
  'vault-auth:restore-backup',
  'vault-auth:pick-import-file',
  'vault-auth:import-file',
  'vault-auth:delete-all',
  'vault-auth:cancel'
]

test('vault:* channels are shell-only and vault-auth:* channels are auth-window-only', () => {
  for (const channel of SHELL_VAULT_CHANNELS) {
    assert.deepEqual(IPC_ROLE_POLICIES[channel], ['shell'], channel)
  }
  for (const channel of AUTH_VAULT_CHANNELS) {
    assert.deepEqual(IPC_ROLE_POLICIES[channel], ['vault-auth'], channel)
  }
})

test('no vault channel can be called by page/overlay/popup and no vault:reveal exists', () => {
  assert.equal('vault:reveal' in IPC_ROLE_POLICIES, false)
  for (const [channel, roles] of Object.entries(IPC_ROLE_POLICIES)) {
    assert.equal(roles.includes('unknown'), false, channel)
    if (channel.startsWith('vault:') || channel.startsWith('vault-auth:')) {
      for (const forbidden of ['page', 'overlay', 'popup', 'extension-popup']) {
        assert.equal(roles.includes(forbidden), false, `${channel} must not allow ${forbidden}`)
      }
    }
  }
})

test('shell and vault-auth roles are mutually exclusive across the entire policy table', () => {
  for (const [channel, roles] of Object.entries(IPC_ROLE_POLICIES)) {
    assert.equal(
      roles.includes('shell') && roles.includes('vault-auth'),
      false,
      `${channel} allows both shell and vault-auth`
    )
  }
  assert.equal(senderRoleAllowed('vault-auth', ['vault-auth']), true)
  assert.equal(senderRoleAllowed('vault-auth', ['shell']), false)
  assert.equal(senderRoleAllowed('shell', ['vault-auth']), false)
  assert.equal(senderRoleAllowed('page', ['shell']), false)
  assert.equal(senderRoleAllowed('unknown', ['vault-auth']), false)
})

function createFakeWebContents(id) {
  const listeners = new Map()
  return {
    id,
    windowOpenHandler: null,
    setWindowOpenHandler(handler) {
      this.windowOpenHandler = handler
      return this
    },
    isDestroyed: () => false,
    once(event, cb) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(cb)
      return this
    },
    on(event, cb) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(cb)
      return this
    },
    emit(event, ...args) {
      for (const cb of listeners.get(event) || []) cb(...args)
    }
  }
}

function preventEvent() {
  return {
    prevented: false,
    preventDefault() {
      this.prevented = true
    }
  }
}

test('sender role binding/revocation works for vault-auth', () => {
  const wc = createFakeWebContents(9001)
  assert.equal(resolveSenderRole(wc), 'unknown')
  registerSenderRole(wc, 'vault-auth')
  assert.equal(resolveSenderRole(wc), 'vault-auth')
  assert.doesNotThrow(() =>
    requireSenderRole({ sender: wc }, 'vault-auth:status', IPC_ROLE_POLICIES['vault-auth:status'])
  )
  assert.throws(() =>
    requireSenderRole({ sender: wc }, 'vault:list', IPC_ROLE_POLICIES['vault:list'])
  )
  revokeSenderRole(wc)
  assert.equal(resolveSenderRole(wc), 'unknown')
})

test('vault-auth URL guard allows only the exact auth document (prod and dev)', () => {
  const prod = createVaultAuthUrlGuard('C:/app/out/renderer/vault-auth.html')
  assert.equal(prod('file:///C:/app/out/renderer/vault-auth.html'), true)
  assert.equal(prod('file:///C:/app/out/renderer/vault-auth.html?mode=create'), true)
  assert.equal(prod('file:///c:/app/out/renderer/vault-auth.html?mode=unlock'), true)
  assert.equal(prod('file:///C:/app/out/renderer/index.html'), false)
  assert.equal(prod('file:///C:/app/out/renderer/index.html?mode=vault-auth'), false)
  assert.equal(prod('file:///C:/app/out/renderer/vault-auth.html/../index.html'), false)
  assert.equal(prod('file://evil-host/share/vault-auth.html'), false)
  assert.equal(prod('https://example.test/vault-auth.html'), false)
  assert.equal(prod('http://localhost/vault-auth.html'), false)
  assert.equal(prod('not a url'), false)

  const dev = createVaultAuthUrlGuard('C:/app/out/renderer/vault-auth.html', 'http://localhost:5173')
  assert.equal(dev('http://localhost:5173/vault-auth.html?mode=unlock'), true)
  assert.equal(dev('http://localhost:5173/index.html'), false)
  assert.equal(dev('http://localhost:5174/vault-auth.html'), false)
  assert.equal(dev('https://evil.test/vault-auth.html'), false)
  assert.equal(dev('http://user:pass@localhost:5173/vault-auth.html'), false)
})

test('hardenVaultAuthWebContents blocks bad navigation, subframes, webviews and popups', () => {
  const isAllowedUrl = createVaultAuthUrlGuard('C:/app/out/renderer/vault-auth.html')

  // Allowed main-frame navigation keeps the role.
  const wc = createFakeWebContents(9101)
  hardenVaultAuthWebContents(wc, { isAllowedUrl })
  assert.equal(resolveSenderRole(wc), 'vault-auth')
  const okEvent = preventEvent()
  wc.emit('will-navigate', okEvent, 'file:///C:/app/out/renderer/vault-auth.html?mode=create')
  assert.equal(okEvent.prevented, false)
  assert.equal(resolveSenderRole(wc), 'vault-auth')

  // Disallowed top-level navigation is prevented AND revokes the role.
  const badEvent = preventEvent()
  wc.emit('will-navigate', badEvent, 'https://evil.test/phish')
  assert.equal(badEvent.prevented, true)
  assert.equal(resolveSenderRole(wc), 'unknown')

  // Window open is always denied.
  assert.equal(typeof wc.windowOpenHandler, 'function')
  assert.deepEqual(wc.windowOpenHandler({ url: 'https://evil.test/' }), { action: 'deny' })
})

test('hardenVaultAuthWebContents denies popups, redirects, subframes and webviews', () => {
  const isAllowedUrl = createVaultAuthUrlGuard('C:/app/out/renderer/vault-auth.html')

  const wcA = createFakeWebContents(9102)
  hardenVaultAuthWebContents(wcA, { isAllowedUrl })
  assert.equal(typeof wcA.windowOpenHandler, 'function')
  assert.deepEqual(wcA.windowOpenHandler({ url: 'https://evil.test/' }), { action: 'deny' })

  // Bad main-frame redirect.
  const redirectEvent = preventEvent()
  wcA.emit('will-redirect', redirectEvent, 'https://evil.test/redirected')
  assert.equal(redirectEvent.prevented, true)
  assert.equal(resolveSenderRole(wcA), 'unknown')

  // Subframe navigation is blocked and revokes the role.
  const wcB = createFakeWebContents(9103)
  hardenVaultAuthWebContents(wcB, { isAllowedUrl })
  const subframeEvent = {
    url: 'https://evil.test/frame',
    isMainFrame: false,
    ...preventEvent()
  }
  wcB.emit('will-frame-navigate', subframeEvent)
  assert.equal(subframeEvent.prevented, true)
  assert.equal(resolveSenderRole(wcB), 'unknown')

  // Even an allowlisted URL in a subframe is refused.
  const wcC = createFakeWebContents(9104)
  hardenVaultAuthWebContents(wcC, { isAllowedUrl })
  const subframeAllowed = {
    url: 'file:///C:/app/out/renderer/vault-auth.html',
    isMainFrame: false,
    ...preventEvent()
  }
  wcC.emit('will-frame-navigate', subframeAllowed)
  assert.equal(subframeAllowed.prevented, true)
  assert.equal(resolveSenderRole(wcC), 'unknown')

  // Webview attachment is blocked and revokes the role.
  const wcD = createFakeWebContents(9105)
  hardenVaultAuthWebContents(wcD, { isAllowedUrl })
  const attachEvent = preventEvent()
  wcD.emit('will-attach-webview', attachEvent)
  assert.equal(attachEvent.prevented, true)
  assert.equal(resolveSenderRole(wcD), 'unknown')
})

test('vault auth partition is in-memory only and modes are validated', () => {
  assert.equal(VAULT_AUTH_PARTITION.startsWith('persist:'), false)
  assert.deepEqual([...VAULT_AUTH_MODES], ['create', 'unlock', 'change', 'restore', 'import', 'delete-all'])
  for (const mode of VAULT_AUTH_MODES) assert.equal(isVaultAuthMode(mode), true)
  for (const bad of ['', 'reveal', 'unlock ', 'UNLOCK', null, undefined, 42, {}]) {
    assert.equal(isVaultAuthMode(bad), false, String(bad))
  }
})

test('production auth-window CSP is fully locked down', () => {
  const expected =
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'none'; connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
  const strict = vaultAuthCsp(false)
  assert.equal(strict, expected)
  assert.doesNotMatch(strict, /unsafe-inline|unsafe-eval|https?:|wss?:|\*/)
  const dev = vaultAuthCsp(true)
  assert.match(dev, /script-src 'self'/)
  assert.doesNotMatch(dev, /unsafe-eval/)
  assert.match(dev, /style-src 'self' 'unsafe-inline'/)
  assert.match(dev, /connect-src 'self' ws: wss: http: https:/)
})

test('vault-auth.html uses the CSP placeholder, one external module script, no inline code', () => {
  const html = read('../src/renderer/vault-auth.html')
  assert.match(html, /http-equiv="Content-Security-Policy"/)
  assert.match(html, /content="__LENORE_VAULT_AUTH_CSP__"/)
  const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || []
  assert.equal(scripts.length, 1)
  assert.match(scripts[0], /src="\/src\/vaultAuth\.ts"/)
  assert.equal(scripts[0].replace(/<script\b[^>]*>/, '').replace(/<\/script>/, '').trim(), '')
  assert.doesNotMatch(html, /\sstyle=/i)
  assert.doesNotMatch(html, /\son[a-z]+=/i)
  assert.doesNotMatch(html, /<iframe/i)
})

test('auth renderer never uses innerHTML, console, persistence or inline handlers', () => {
  const src = read('../src/renderer/src/vaultAuth.ts')
  assert.doesNotMatch(src, /innerHTML|outerHTML|document\.write/)
  assert.doesNotMatch(src, /console\./)
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/)
  assert.doesNotMatch(src, /eval\(|new Function/)
  assert.match(src, /input\.type = 'password'/)
  assert.match(src, /input\.autocomplete = 'off'/)
  assert.match(src, /input\.value = ''/)
  assert.match(src, /window\.vaultAuth\./)
  // Only the dedicated bridge is referenced.
  assert.doesNotMatch(src, /window\.lenore/)
})

test('vaultAuthPreload exposes only window.vaultAuth and only vault-auth:* channels', () => {
  const src = read('../src/preload/vaultAuthPreload.ts')
  const exposed = [...src.matchAll(/exposeInMainWorld\(\s*'([^']+)'/g)].map((m) => m[1])
  assert.deepEqual(exposed, ['vaultAuth'])
  assert.doesNotMatch(src, /exposeInMainWorld\(\s*'lenore'/)

  const channels = [...src.matchAll(/ipcRenderer\.(?:invoke|send|on)\(\s*'([^']+)'/g)].map((m) => m[1])
  assert.ok(channels.length > 0)
  for (const channel of channels) {
    assert.ok(channel.startsWith('vault-auth:'), channel)
    assert.ok(AUTH_VAULT_CHANNELS.includes(channel), channel)
  }
  assert.equal(new Set(channels).size, AUTH_VAULT_CHANNELS.length)
  assert.doesNotMatch(src, /'vault:/)
  assert.doesNotMatch(src, /vault:reveal|vault:list|vault:copy|vault:autofill/)
  assert.doesNotMatch(src, /localStorage|sessionStorage|console\./)
  for (const method of [
    'status',
    'create',
    'unlock',
    'changeMaster',
    'restoreBackup',
    'pickImportFile',
    'importFile',
    'deleteAll',
    'cancel'
  ]) {
    assert.match(src, new RegExp(`\\b${method}:\\s*\\(`), method)
  }
})

test('shell/overlay/popup/page preloads never reach vault-auth channels', () => {
  for (const rel of [
    '../src/preload/index.ts',
    '../src/preload/overlayPreload.ts',
    '../src/preload/popupPreload.ts',
    '../src/preload/webViewPreload.ts',
    '../src/preload/bridge/common.ts',
    '../src/preload/bridge/overlay.ts',
    '../src/preload/bridge/popup.ts',
    '../src/preload/bridge/shell.ts'
  ]) {
    const src = read(rel)
    assert.doesNotMatch(src, /vault-auth:/, rel)
    assert.doesNotMatch(src, /vault:reveal/, rel)
  }
  const pagePreload = read('../src/preload/webViewPreload.ts')
  // The page preload participates in phase 6 autofill through its own one-way
  // `lenore-page:*` / `lenore:page-fill` channels, but it exposes no globals
  // and can never reach shell, auth or overlay vault channels.
  assert.doesNotMatch(pagePreload, /exposeInMainWorld|contextBridge\.expose/)
  assert.doesNotMatch(pagePreload, /'vault:/)
  assert.doesNotMatch(pagePreload, /'vault-overlay:/)
  assert.doesNotMatch(pagePreload, /vault:reveal/)
  const pagePreloadChannels = [
    ...pagePreload.matchAll(/ipcRenderer\.(?:invoke|send|on)\(\s*'([^']+)'/g)
  ].map((m) => m[1])
  for (const channel of [
    'lenore-page:field',
    'lenore-page:login-capture',
    'lenore-page:login-state',
    'lenore-page:suggest-dismiss',
    'lenore:page-suggest-state',
    'lenore:page-fill'
  ]) {
    assert.ok(pagePreloadChannels.includes(channel), channel)
  }

  const shellBridge = read('../src/preload/bridge/shell.ts')
  const vaultChannels = [...shellBridge.matchAll(/'((?:vault|vault-auth):[^']+)'/g)].map((m) => m[1])
  assert.deepEqual([...new Set(vaultChannels)].sort(), [
    'vault:changed',
    'vault:copy',
    'vault:csv-cancel',
    'vault:csv-cleanup',
    'vault:csv-delete',
    'vault:csv-import',
    'vault:csv-preview',
    'vault:delete',
    'vault:export',
    'vault:generate',
    'vault:get-for-edit',
    'vault:list',
    'vault:lock',
    'vault:locked',
    'vault:open-auth',
    'vault:remove-never-origin',
    'vault:save',
    'vault:status'
  ])
  assert.doesNotMatch(shellBridge, /vaultMatchesTab|vaultAutofill|vault:matches-tab|vault:autofill/)
})

test('main window and vault auth window are explicitly sandboxed', () => {
  const main = read('../src/main/index.ts')
  const start = main.indexOf('function createMainWindow')
  const end = main.indexOf('function warnSettingsScope', start)
  const createMainWindow = main.slice(start, end)
  assert.match(createMainWindow, /preload: join\(__dirname, '\.\.\/preload\/index\.js'\)/)
  assert.match(createMainWindow, /sandbox:\s*true/)
  assert.match(createMainWindow, /contextIsolation:\s*true/)
  assert.match(createMainWindow, /nodeIntegration:\s*false/)

  const authWindow = read('../src/main/vaultAuthWindow.ts')
  assert.match(authWindow, /modal:\s*true/)
  assert.match(authWindow, /parent,/)
  assert.match(authWindow, /partition:\s*VAULT_AUTH_PARTITION/)
  assert.match(authWindow, /sandbox:\s*true/)
  assert.match(authWindow, /contextIsolation:\s*true/)
  assert.match(authWindow, /nodeIntegration:\s*false/)
  assert.match(authWindow, /nodeIntegrationInSubFrames:\s*false/)
  assert.match(authWindow, /devTools:\s*false/)
  assert.match(authWindow, /webviewTag:\s*false/)
  assert.match(authWindow, /preload:\s*deps\.preloadPath/)
  assert.match(authWindow, /vaultAuthPreload\.js/)
  assert.match(authWindow, /hardenVaultAuthWebContents/)
})

test('vault IPC handlers are wired to the manager; phase 6 uses one-way controllers', () => {
  const main = read('../src/main/index.ts')
  const start = main.indexOf('// --- Password manager')
  assert.ok(start > 0)
  const vaultIpc = main.slice(start)
  assert.match(vaultIpc, /handle\('vault:open-auth'/)
  assert.match(vaultIpc, /handle\('vault:status'/)
  // Encrypted export is wired to the manager in phase 5. Phase 6 removed the
  // old shell matches/autofill channels and drives the autofill controller
  // through one-way page/overlay channels instead (never invoke/handle).
  assert.match(vaultIpc, /handle\('vault:export', \(\) => \{[\s\S]*?vaultManager\.exportVault\(\)/)
  assert.doesNotMatch(vaultIpc, /'vault:matches-tab'|'vault:autofill'/)
  assert.match(vaultIpc, /handle\('vault:remove-never-origin'/)
  assert.match(vaultIpc, /handle\('vault-auth:delete-all'/)
  assert.doesNotMatch(vaultIpc, /handle\('vault:delete-all'/)
  assert.doesNotMatch(main, /'vault:delete-all'/)
  assert.doesNotMatch(vaultIpc, /for \(const channel of \[[^\]]*'vault:export'/)
  // No Phase 3 channel returns a blanket not-implemented from main itself;
  // real work is delegated to the manager.
  for (const call of [
    'vaultManager.list(',
    'vaultManager.getForEdit(',
    'vaultManager.save(',
    'vaultManager.remove(',
    'vaultManager.removeAll(',
    'vaultManager.generate(',
    'vaultManager.copy(',
    'vaultManager.status()',
    'vaultManager.create(',
    'vaultManager.unlock(',
    'vaultManager.changeMaster(',
    'vaultManager.restoreBackup(',
    'vaultManager.pickImportFile()',
    'vaultManager.importFile(',
    'vaultManager.exportVault()',
    'vaultManager.csvPreview()',
    'vaultManager.csvApply(',
    'vaultManager.csvCancel(',
    'vaultManager.getCsvCleanup()',
    'vaultManager.csvDelete(',
    "vaultManager.lock('manual')",
    'cancelAuth()'
  ]) {
    assert.ok(vaultIpc.includes(call), `missing manager call ${call}`)
  }
  // Only vault-auth:create/unlock/change-master/restore-backup/import-file
  // close the auth window, and only when the manager reported success.
  assert.equal((vaultIpc.match(/if \(result\.ok\) vaultAuth\?\.close\(\)/g) || []).length, 6)
  assert.match(main, /dir: vaultDirFor\(app\.getPath\('userData'\)\)/)
  assert.match(main, /createElectronVaultClipboard\(\)/)
  assert.match(main, /clipboard: createElectronVaultClipboard\(\)/)
  assert.match(main, /closeAuthWindow: \(\) => vaultAuth\?\.close\(\)/)
  assert.match(main, /pickExportPath: async \(suggestedName\) =>/)
  assert.match(
    main,
    /pickExportPath: async \(suggestedName\) => \{[\s\S]*?extensions: \['lenorevault'\][\s\S]*?dialog\.showSaveDialog/
  )
  assert.match(
    main,
    /onClosed: \(\) => \{\s*vaultManager\?\.cancelAuth\(\)\s*autofillController\?\.onAuthWindowClosed\(\)\s*\}/
  )
  assert.match(main, /powerMonitor\.on\('lock-screen'/)
  assert.match(main, /powerMonitor\.on\('suspend'/)
  assert.match(main, /powerMonitor\.on\('shutdown'/)
  assert.match(main, /vaultManager\?\.lock\('window-closed'\)/)
  assert.match(main, /vaultManager\.lock\('quit'\)/)
  assert.doesNotMatch(vaultIpc, /vault:reveal/)
  for (const channel of [...SHELL_VAULT_CHANNELS, ...AUTH_VAULT_CHANNELS]) {
    assert.ok(vaultIpc.includes(`'${channel}'`), `missing handler for ${channel}`)
  }
})
