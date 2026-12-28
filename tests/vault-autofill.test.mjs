// Password-manager phase 6 checks: shared contract, overlay/policy security,
// preload-source invariants and the Electron-free autofill controller state
// machine (fake engine/vault/overlay ports + deterministic clock).
// Run with: npm run test:unit  (tests/vault-autofill.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { IPC_ROLE_POLICIES } from '../src/main/ipcPolicies.ts'
import {
  registerSenderRole,
  requireSenderRole,
  resolveSenderRole,
  revokeSenderRole
} from '../src/main/senderGuard.ts'
import {
  createVaultOverlayUrlGuard,
  hardenVaultOverlayWebContents
} from '../src/main/navigationGuard.ts'
import { createAutofillController } from '../src/main/autofillController.ts'
import {
  VAULT_CAPTURE_COALESCE_MS,
  VAULT_CAPTURE_HARD_MS,
  VAULT_CAPTURE_PENDING_MS,
  VAULT_FORM_GONE_MS,
  VAULT_NEVER_SAVE_MAX,
  VAULT_NOTICE_MS,
  VAULT_OVERLAY_CHOOSE_CHANNEL,
  VAULT_OVERLAY_CLICK_GUARD_MS,
  VAULT_OVERLAY_DISMISS_CHANNEL,
  VAULT_OVERLAY_INBOUND_CHANNELS,
  VAULT_OVERLAY_PARTITION,
  VAULT_OVERLAY_PROMPT_RESPONSE_CHANNEL,
  VAULT_OVERLAY_STATE_CHANNEL,
  VAULT_OVERLAY_UNLOCK_CHANNEL,
  VAULT_PAGE_FIELD_CHANNEL,
  VAULT_PAGE_FILL_CHANNEL,
  VAULT_PAGE_INBOUND_CHANNELS,
  VAULT_PAGE_LOGIN_CAPTURE_CHANNEL,
  VAULT_PAGE_LOGIN_STATE_CHANNEL,
  VAULT_PAGE_SUGGEST_DISMISS_CHANNEL,
  VAULT_PAGE_SUGGEST_STATE_CHANNEL,
  VAULT_PENDING_FILL_MS,
  VAULT_UNLOCK_PENDING_MS,
  addNeverSaveOrigin,
  canonicalHttpsOrigin,
  computeContentOverlayBounds,
  computeSuggestionOverlayBounds,
  fieldToScreenRect,
  hostFromOrigin,
  isOriginNeverSaved,
  normalizeNeverSaveOrigins,
  overlaySizeForState,
  parseOverlayChoose,
  parseOverlayDismiss,
  parseOverlayPromptResponse,
  parseOverlayUnlock,
  parsePageFieldMessage,
  parsePageLoginState,
  parsePageSuggestDismiss,
  pathAndQueryOf,
  removeNeverSaveOrigin
} from '../src/shared/vaultAutofill.ts'
import { vaultOverlayCsp } from '../src/shared/vaultOverlayCsp.ts'
import { scopeSettingsPatch } from '../src/shared/settingsScope.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

// ---------------------------------------------------------------------------
// Shared contract
// ---------------------------------------------------------------------------

test('phase 6 channels and timings match the approved design', () => {
  assert.equal(VAULT_OVERLAY_PARTITION, 'lenore-vault-overlay')
  assert.equal(VAULT_OVERLAY_PARTITION.startsWith('persist:'), false)
  assert.equal(VAULT_OVERLAY_CLICK_GUARD_MS, 500)
  assert.equal(VAULT_CAPTURE_PENDING_MS, 10_000)
  assert.equal(VAULT_CAPTURE_HARD_MS, 60_000)
  assert.equal(VAULT_PENDING_FILL_MS, 2_000)
  assert.equal(VAULT_CAPTURE_COALESCE_MS, 150)
  assert.equal(VAULT_FORM_GONE_MS, 500)
  assert.equal(VAULT_UNLOCK_PENDING_MS, 300_000)
  assert.equal(VAULT_NEVER_SAVE_MAX, 200)
  assert.deepEqual([...VAULT_PAGE_INBOUND_CHANNELS], [
    'lenore-page:field',
    'lenore-page:login-capture',
    'lenore-page:login-state',
    'lenore-page:suggest-dismiss'
  ])
  assert.deepEqual([...VAULT_OVERLAY_INBOUND_CHANNELS], [
    'vault-overlay:choose',
    'vault-overlay:unlock',
    'vault-overlay:prompt-response',
    'vault-overlay:dismiss'
  ])
  assert.equal(VAULT_PAGE_FIELD_CHANNEL, 'lenore-page:field')
  assert.equal(VAULT_PAGE_LOGIN_CAPTURE_CHANNEL, 'lenore-page:login-capture')
  assert.equal(VAULT_PAGE_LOGIN_STATE_CHANNEL, 'lenore-page:login-state')
  assert.equal(VAULT_PAGE_SUGGEST_DISMISS_CHANNEL, 'lenore-page:suggest-dismiss')
  assert.equal(VAULT_PAGE_SUGGEST_STATE_CHANNEL, 'lenore:page-suggest-state')
  assert.equal(VAULT_OVERLAY_CHOOSE_CHANNEL, 'vault-overlay:choose')
  assert.equal(VAULT_OVERLAY_UNLOCK_CHANNEL, 'vault-overlay:unlock')
  assert.equal(VAULT_OVERLAY_PROMPT_RESPONSE_CHANNEL, 'vault-overlay:prompt-response')
  assert.equal(VAULT_OVERLAY_DISMISS_CHANNEL, 'vault-overlay:dismiss')
  assert.equal(VAULT_OVERLAY_STATE_CHANNEL, 'vault-overlay:state')
  assert.equal(VAULT_PAGE_FILL_CHANNEL, 'lenore:page-fill')
})

test('canonical HTTPS origins reject HTTP, credentials and malformed input', () => {
  assert.equal(canonicalHttpsOrigin('https://example.com/login?x=1#y'), 'https://example.com')
  assert.equal(canonicalHttpsOrigin('https://EXAMPLE.com:8443/a'), 'https://example.com:8443')
  assert.equal(canonicalHttpsOrigin('https://bücher.example/x'), 'https://xn--bcher-kva.example')
  assert.equal(canonicalHttpsOrigin('http://example.com/'), null)
  assert.equal(canonicalHttpsOrigin('https://user:pw@example.com/'), null)
  assert.equal(canonicalHttpsOrigin('https://user@example.com/'), null)
  assert.equal(canonicalHttpsOrigin('javascript:alert(1)'), null)
  assert.equal(canonicalHttpsOrigin('file:///C:/x.html'), null)
  assert.equal(canonicalHttpsOrigin('not a url'), null)
  assert.equal(canonicalHttpsOrigin(''), null)
  assert.equal(canonicalHttpsOrigin(null), null)
  assert.equal(canonicalHttpsOrigin('https://' + 'a'.repeat(5000) + '.example'), null)
  assert.equal(hostFromOrigin('https://example.com:8443'), 'example.com:8443')
  assert.equal(hostFromOrigin('https://example.com'), 'example.com')
  assert.equal(pathAndQueryOf('https://example.com/a/b?x=1#h'), '/a/b?x=1')
  assert.equal(pathAndQueryOf('https://example.com/a/b#h'), '/a/b')
  assert.equal(pathAndQueryOf('https://example.com/a/b#h') === pathAndQueryOf('https://example.com/a/b#other'), true)
  assert.equal(pathAndQueryOf('https://example.com/a?x=1') !== pathAndQueryOf('https://example.com/a?x=2'), true)
  assert.equal(pathAndQueryOf('nope'), null)
})

test('never-save list normalizes, dedupes, caps at 200 (dropping oldest) and removes', () => {
  assert.deepEqual(normalizeNeverSaveOrigins(undefined), [])
  assert.deepEqual(normalizeNeverSaveOrigins('corrupt'), [])
  assert.deepEqual(
    normalizeNeverSaveOrigins([
      'https://b.example/x',
      'http://insecure.example',
      'https://b.example/other',
      'https://user:pw@bad.example',
      'https://a.example',
      null,
      42
    ]),
    ['https://b.example', 'https://a.example']
  )
  assert.deepEqual(addNeverSaveOrigin([], 'https://a.example/path'), ['https://a.example'])
  assert.deepEqual(addNeverSaveOrigin(['https://a.example'], 'https://a.example/'), ['https://a.example'])
  assert.deepEqual(addNeverSaveOrigin(['https://a.example'], 'http://b.example'), ['https://a.example'])
  const many = []
  for (let i = 0; i < 205; i++) many.push('https://s' + i + '.example')
  const capped = normalizeNeverSaveOrigins(many)
  assert.equal(capped.length, 200)
  assert.equal(capped[0], 'https://s5.example')
  assert.equal(capped[199], 'https://s204.example')
  const added = addNeverSaveOrigin(capped, 'https://new.example')
  assert.equal(added.length, 200)
  assert.equal(added[0], 'https://s6.example')
  assert.equal(added[199], 'https://new.example')
  assert.deepEqual(removeNeverSaveOrigin(['https://a.example', 'https://b.example'], 'https://a.example/x'), [
    'https://b.example'
  ])
  assert.deepEqual(removeNeverSaveOrigin(['https://a.example'], 'http://a.example'), ['https://a.example'])
  assert.deepEqual(removeNeverSaveOrigin('corrupt', 'https://a.example'), [])
  assert.equal(isOriginNeverSaved(['https://a.example'], 'https://a.example'), true)
  assert.equal(isOriginNeverSaved(['https://a.example'], 'https://b.example'), false)
})

test('overlay bounds stay clamped inside the active tab page content', () => {
  const content = { x: 100, y: 80, width: 800, height: 600 }
  const below = computeSuggestionOverlayBounds({
    anchor: { x: 140, y: 120, width: 200, height: 24 },
    content,
    width: 300,
    height: 134
  })
  assert.deepEqual(below, { x: 140, y: 148, width: 300, height: 134 })
  // Near the bottom: flips above the field.
  const above = computeSuggestionOverlayBounds({
    anchor: { x: 760, y: 640, width: 200, height: 24 },
    content,
    width: 300,
    height: 134
  })
  assert.equal(above.x, 600) // 100 + 800 - 300
  assert.equal(above.y, 640 - 134 - 4)
  // No anchor / huge overlay: clamped to content.
  const clamped = computeSuggestionOverlayBounds({
    anchor: null,
    content,
    width: 2000,
    height: 2000
  })
  assert.deepEqual(clamped, { x: 100, y: 80, width: 800, height: 600 })
  const contentBounds = computeContentOverlayBounds({ content, width: 348, height: 190 })
  assert.equal(contentBounds.x, 100 + 800 - 12 - 348)
  assert.equal(contentBounds.y, 80 + 12)
  assert.equal(
    fieldToScreenRect({ x: 10, y: 20, width: 100, height: 20 }, content, 2).y,
    80 + 40
  )
  const overflow = computeSuggestionOverlayBounds({
    anchor: { x: -500, y: -500, width: 10, height: 10 },
    content,
    width: 300,
    height: 100,
    margin: 8
  })
  assert.equal(overflow.x, 108)
  assert.equal(overflow.y, 88)
  assert.deepEqual(overlaySizeForState({ mode: 'hidden' }), { width: 0, height: 0 })
  assert.deepEqual(overlaySizeForState({ mode: 'locked', sessionId: 's', origin: 'https://a.example', host: 'a.example' }), {
    width: 320,
    height: 132
  })
  const manyItems = Array.from({ length: 20 }, (_, i) => ({ key: 'k' + i, username: 'u' + i }))
  assert.deepEqual(
    overlaySizeForState({
      mode: 'suggestions',
      sessionId: 's',
      origin: 'https://a.example',
      host: 'a.example',
      items: manyItems
    }),
    { width: 300, height: 374 }
  )
})

test('shared parsers reject malformed and oversized payloads', () => {
  const tok = 'a'.repeat(128)
  assert.equal(parsePageFieldMessage({ action: 'focus', kind: 'username', fieldToken: 't' }).ok, true)
  assert.equal(parsePageFieldMessage({ action: 'focus', kind: 'email', fieldToken: 't' }).ok, false)
  assert.equal(parsePageFieldMessage({ action: 'focus', kind: 'username', fieldToken: '' }).ok, false)
  assert.equal(parsePageFieldMessage({ action: 'focus', kind: 'username', fieldToken: tok }).ok, true)
  assert.equal(parsePageFieldMessage({ action: 'focus', kind: 'username', fieldToken: tok + 'a' }).ok, false)
  assert.equal(parsePageFieldMessage({ action: 'click', kind: 'username', fieldToken: 't' }).ok, false)
  assert.equal(
    parsePageFieldMessage({ action: 'rect', kind: 'password', fieldToken: 't', rect: { x: 1, y: 2, width: 3, height: 4 } }).ok,
    true
  )
  assert.equal(
    parsePageFieldMessage({ action: 'rect', kind: 'password', fieldToken: 't', rect: { x: 0, y: 0, width: -1, height: 4 } }).ok,
    false
  )
  assert.equal(
    parsePageFieldMessage({ action: 'rect', kind: 'password', fieldToken: 't', rect: { x: '0', y: 0, width: 1, height: 1 } }).ok,
    false
  )
  assert.deepEqual(parsePageFieldMessage({ action: 'move', kind: 'username', fieldToken: 't', delta: 1 }), {
    ok: true,
    message: { action: 'move', kind: 'username', fieldToken: 't', delta: 1 }
  })
  assert.deepEqual(parsePageFieldMessage({ action: 'move', kind: 'password', fieldToken: 't', delta: -1 }), {
    ok: true,
    message: { action: 'move', kind: 'password', fieldToken: 't', delta: -1 }
  })
  assert.equal(parsePageFieldMessage({ action: 'move', kind: 'username', fieldToken: 't', delta: 0 }).ok, false)
  assert.equal(parsePageFieldMessage({ action: 'move', kind: 'username', fieldToken: 't', delta: 2 }).ok, false)
  assert.equal(parsePageFieldMessage({ action: 'move', kind: 'username', fieldToken: 't', delta: '1' }).ok, false)
  assert.deepEqual(parsePageFieldMessage({ action: 'accept', kind: 'username', fieldToken: 't' }), {
    ok: true,
    message: { action: 'accept', kind: 'username', fieldToken: 't' }
  })
  assert.equal(parsePageFieldMessage({ action: 'accept', kind: 'email', fieldToken: 't' }).ok, false)
  assert.equal(parsePageFieldMessage({ action: 'accept', kind: 'username', fieldToken: '' }).ok, false)
  assert.deepEqual(parsePageSuggestDismiss({ reason: 'scroll' }), { reason: 'scroll' })
  assert.equal(parsePageSuggestDismiss({ reason: 'escape' }), null)
  assert.deepEqual(parsePageLoginState({ formToken: 'f', state: 'form-gone' }), {
    formToken: 'f',
    state: 'form-gone'
  })
  assert.equal(parsePageLoginState({ formToken: 'f', state: 'gone' }), null)
  assert.deepEqual(parseOverlayChoose({ sessionId: 's', key: 'k' }), { sessionId: 's', key: 'k' })
  assert.deepEqual(parseOverlayChoose({ sessionId: 's', key: 'k', extra: 1 }), { sessionId: 's', key: 'k' })
  assert.equal(parseOverlayChoose({ sessionId: '', key: 'k' }), null)
  assert.equal(parseOverlayUnlock({ sessionId: 's', origin: 'https://evil.example' }).sessionId, 's')
  assert.equal(parseOverlayUnlock({}), null)
  assert.deepEqual(parseOverlayPromptResponse({ promptId: 'p', choice: 'never' }), {
    promptId: 'p',
    choice: 'never'
  })
  for (const choice of ['save', 'update', 'not-now', 'never', 'dismiss']) {
    assert.equal(parseOverlayPromptResponse({ promptId: 'p', choice }).choice, choice)
  }
  assert.equal(parseOverlayPromptResponse({ promptId: 'p', choice: 'delete' }), null)
  assert.equal(parseOverlayPromptResponse({ promptId: '', choice: 'save' }), null)
  assert.deepEqual(parseOverlayDismiss(undefined), {})
  assert.deepEqual(parseOverlayDismiss(null), {})
  assert.deepEqual(parseOverlayDismiss({}), {})
  assert.deepEqual(parseOverlayDismiss({ sessionId: 's' }), { sessionId: 's' })
  assert.equal(parseOverlayDismiss({ sessionId: '' }), null)
  assert.equal(parseOverlayDismiss('x'), null)
})

// ---------------------------------------------------------------------------
// Static security: IPC policies, overlay guard/CSP/window/preload/renderer
// ---------------------------------------------------------------------------

test('phase 6 IPC policies bind page and overlay channels to their own roles', () => {
  for (const channel of VAULT_PAGE_INBOUND_CHANNELS) {
    assert.deepEqual(IPC_ROLE_POLICIES[channel], ['page'], channel)
  }
  for (const channel of VAULT_OVERLAY_INBOUND_CHANNELS) {
    assert.deepEqual(IPC_ROLE_POLICIES[channel], ['vault-overlay'], channel)
  }
  assert.equal('vault:matches-tab' in IPC_ROLE_POLICIES, false)
  assert.equal('vault:autofill' in IPC_ROLE_POLICIES, false)
  assert.equal('lenore:page-fill' in IPC_ROLE_POLICIES, false)
  assert.equal('vault-overlay:state' in IPC_ROLE_POLICIES, false)
  assert.deepEqual(IPC_ROLE_POLICIES['vault:remove-never-origin'], ['shell'])
  assert.deepEqual(IPC_ROLE_POLICIES['vault-overlay:choose'], ['vault-overlay'])
  // The overlay role can never reach shell/auth/page channels.
  for (const [channel, roles] of Object.entries(IPC_ROLE_POLICIES)) {
    if (!roles.includes('vault-overlay')) continue
    assert.ok(
      channel.startsWith('vault-overlay:'),
      channel + ' must not be reachable by the vault overlay'
    )
  }
  // The page role only ever gets its four one-way autofill channels.
  const pageChannels = Object.entries(IPC_ROLE_POLICIES)
    .filter(([, roles]) => roles.includes('page'))
    .map(([channel]) => channel)
  for (const channel of pageChannels) {
    assert.equal(
      VAULT_PAGE_INBOUND_CHANNELS.includes(channel) ||
        channel.startsWith('lenore:webview-') ||
        channel === 'lenore:cert-action' ||
        channel === 'lenore:media-report' ||
        channel === 'lenore:split-drag-end' ||
        channel === 'lenore:shield-frame-config',
      true,
      channel
    )
  }
  assert.doesNotMatch(read('../src/shared/settingsScope.ts'), /vaultNeverSaveOrigins/)
})

test('overlay sender role is registerable, guarded and revocable', () => {
  function fakeWc(id) {
    const listeners = new Map()
    return {
      id,
      windowOpenHandler: null,
      session: {
        checkHandler: null,
        requestHandler: null,
        setPermissionCheckHandler(fn) {
          this.checkHandler = fn
        },
        setPermissionRequestHandler(fn) {
          this.requestHandler = fn
        }
      },
      setWindowOpenHandler(handler) {
        this.windowOpenHandler = handler
        return this
      },
      isDestroyed: () => false,
      on(event, cb) {
        if (!listeners.has(event)) listeners.set(event, [])
        listeners.get(event).push(cb)
        return this
      },
      once(event, cb) {
        return this.on(event, cb)
      },
      emit(event, ...args) {
        for (const cb of listeners.get(event) || []) cb(...args)
      }
    }
  }
  const wc = fakeWc(7001)
  const guard = createVaultOverlayUrlGuard('C:/app/out/renderer/vault-overlay.html')
  assert.equal(guard('file:///C:/app/out/renderer/vault-overlay.html'), true)
  assert.equal(guard('file:///C:/app/out/renderer/vault-overlay.html?x=1'), true)
  assert.equal(guard('file:///C:/app/out/renderer/index.html'), false)
  assert.equal(guard('https://evil.test/vault-overlay.html'), false)
  const devGuard = createVaultOverlayUrlGuard(
    'C:/app/out/renderer/vault-overlay.html',
    'http://localhost:5173'
  )
  assert.equal(devGuard('http://localhost:5173/vault-overlay.html'), true)
  assert.equal(devGuard('http://localhost:5173/src/vaultOverlay.ts'), false)
  assert.equal(devGuard('http://localhost:5174/vault-overlay.html'), false)
  assert.equal(devGuard('http://user:pw@localhost:5173/vault-overlay.html'), false)

  hardenVaultOverlayWebContents(wc, { isAllowedUrl: guard })
  assert.equal(resolveSenderRole(wc), 'vault-overlay')
  assert.equal(senderAllowedSafe(wc, 'vault-overlay:choose'), true)
  for (const channel of ['vault:list', 'vault:save', 'vault-auth:unlock', 'lenore-page:field']) {
    assert.throws(() => requireSenderRole({ sender: wc }, channel, IPC_ROLE_POLICIES[channel] || []))
  }
  // Popups denied; permission checks and requests denied.
  assert.deepEqual(wc.windowOpenHandler({ url: 'https://evil.test/' }), { action: 'deny' })
  assert.equal(wc.session.checkHandler({}, 'notifications'), false)
  let granted = null
  wc.session.requestHandler({}, 'clipboard-read', (ok) => {
    granted = ok
  })
  assert.equal(granted, false)
  // Navigation to a non-allowlisted URL is prevented and revokes the role.
  const event = {
    prevented: false,
    preventDefault() {
      this.prevented = true
    }
  }
  wc.emit('will-navigate', event, 'https://evil.test/')
  assert.equal(event.prevented, true)
  assert.equal(resolveSenderRole(wc), 'unknown')
  // Subframe and redirect guards.
  const wc2 = fakeWc(7002)
  hardenVaultOverlayWebContents(wc2, { isAllowedUrl: guard })
  const redirect = {
    prevented: false,
    preventDefault() {
      this.prevented = true
    }
  }
  wc2.emit('will-redirect', redirect, 'https://evil.test/x')
  assert.equal(redirect.prevented, true)
  assert.equal(resolveSenderRole(wc2), 'unknown')
  const wc3 = fakeWc(7003)
  hardenVaultOverlayWebContents(wc3, { isAllowedUrl: guard })
  const frame = {
    url: 'file:///C:/app/out/renderer/vault-overlay.html',
    isMainFrame: false,
    prevented: false,
    preventDefault() {
      this.prevented = true
    }
  }
  wc3.emit('will-frame-navigate', frame)
  assert.equal(frame.prevented, true)
  assert.equal(resolveSenderRole(wc3), 'unknown')
})

function senderAllowedSafe(wc, channel) {
  try {
    requireSenderRole({ sender: wc }, channel, IPC_ROLE_POLICIES[channel])
    return true
  } catch {
    return false
  }
}

test('production overlay CSP is locked down and never allows frames, forms or network', () => {
  const strict = vaultOverlayCsp(false)
  assert.equal(
    strict,
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'none'; connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
  )
  assert.doesNotMatch(strict, /unsafe-inline|unsafe-eval|https?:|wss?:|data:|\*/)
  const dev = vaultOverlayCsp(true)
  assert.doesNotMatch(dev, /unsafe-eval/)
  const html = read('../src/renderer/vault-overlay.html')
  assert.match(html, /Content-Security-Policy/)
  assert.match(html, /__LENORE_VAULT_OVERLAY_CSP__/)
  const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || []
  assert.equal(scripts.length, 1)
  assert.match(scripts[0], /src="\/src\/vaultOverlay\.ts"/)
  assert.doesNotMatch(html, /\son[a-z]+=/i)
  assert.doesNotMatch(html, /<iframe/i)
})

test('overlay window is lazy, non-activating, sandboxed and owned by vault-overlay role', () => {
  const src = read('../src/main/vaultOverlayWindow.ts')
  assert.match(src, /focusable:\s*false/)
  assert.match(src, /showInactive\(\)/)
  assert.match(src, /acceptFirstMouse:\s*false/)
  assert.match(src, /skipTaskbar:\s*true/)
  assert.match(src, /show:\s*false/)
  assert.match(src, /partition:\s*VAULT_OVERLAY_PARTITION/)
  assert.match(src, /sandbox:\s*true/)
  assert.match(src, /contextIsolation:\s*true/)
  assert.match(src, /nodeIntegration:\s*false/)
  assert.match(src, /nodeIntegrationInSubFrames:\s*false/)
  assert.match(src, /webviewTag:\s*false/)
  assert.match(src, /devTools:\s*false/)
  assert.match(src, /preload:\s*deps\.preloadPath/)
  assert.match(src, /hardenVaultOverlayWebContents/)
  assert.match(src, /createVaultOverlayUrlGuard/)
  assert.match(src, /vault-overlay\.html/)
  assert.doesNotMatch(src, /vault:open-auth|vault-auth:|vault:list|vault:save/)
  // Lazy creation: no BrowserWindow until show() needs it.
  assert.match(src, /const ensureWindow = \(\).*?BrowserWindow\(/s)
  assert.match(src, /show\(bounds, state\) \{\s*const current = ensureWindow\(\)/s)
  // Stale visible state can never apply after a hide before first load.
  assert.match(src, /hide\(state\) \{[\s\S]*?pendingState = state \?\? null/s)
})

test('overlay preload exposes no globals and maps only the four overlay channels', () => {
  const src = read('../src/preload/vaultOverlayPreload.ts')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.doesNotMatch(code, /contextBridge|exposeInMainWorld/)
  assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie|console\./)
  assert.doesNotMatch(code, /vault:reveal|vault:list|vault:save|vault-auth:/)
  assert.doesNotMatch(code, /password/i)
  const channels = [...src.matchAll(/ipcRenderer\.(?:invoke|send|on)\(\s*'([^']+)'/g)].map((m) => m[1])
  assert.deepEqual([...new Set(channels)].sort(), [
    'vault-overlay:choose',
    'vault-overlay:dismiss',
    'vault-overlay:prompt-response',
    'vault-overlay:state',
    'vault-overlay:unlock'
  ])
  for (const field of ['sessionId', 'key', 'promptId', 'choice']) {
    assert.ok(src.includes(field), field)
  }
})

test('overlay renderer uses textContent only, no HTML/storage/logs and guards clicks', () => {
  const src = read('../src/renderer/src/vaultOverlay.ts')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML/)
  assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie|console\.|fetch\(|XMLHttpRequest/)
  assert.doesNotMatch(code, /type\s*=\s*['"]password['"]|\.password\b|\bpassword\s*:/)
  assert.doesNotMatch(code, /window\.lenore|window\.vaultAuth/)
  assert.match(src, /textContent\s*=/)
  assert.match(src, /VAULT_OVERLAY_CLICK_GUARD_MS/)
  assert.match(src, /guardUntil = nowMs\(\) \+ guardMs/)
  assert.match(src, /function inGuard\(\): boolean \{\s*return nowMs\(\) < guardUntil/s)
  assert.match(src, /function sendIntent[\s\S]*?if \(inGuard\(\)\) return/s)
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick']) {
    assert.ok(src.includes("'" + type + "'"), type)
  }
  assert.match(src, /if \(revision < lastRevision\) return/)
  // Prompt offers all four explicit actions; nothing auto-submits.
  for (const choice of ['not-now', 'never', 'save', 'update']) {
    assert.ok(src.includes("'" + choice + "'") || src.includes('state.kind'), choice)
  }
  assert.ok(src.includes('Not now'))
  assert.ok(src.includes('Never for this site'))
  assert.ok(src.includes('Unlock Lenore Passwords'))
  // Keyboard selection renders the upstream selectedIndex as a highlighted row
  // using textContent only (no secrets or extra attributes are added).
  assert.match(src, /state\.selectedIndex/)
  assert.match(src, /setAttribute\('aria-selected', 'true'\)/)
  assert.match(src, /setAttribute\('aria-selected', 'false'\)/)
  assert.match(src, /classList\.add\('selected'\)/)
  assert.match(src, /setAttribute\('role', 'option'\)/)
  const css = read('../src/renderer/src/vaultOverlay.css')
  assert.match(css, /#vault-overlay-root/)
  assert.match(css, /\.row\.selected/)
  assert.doesNotMatch(css, /@import|url\(\s*['"]?https?:/)
})

test('page preload autofill block is top-frame only, trusted-event gated and exposes no globals', () => {
  const src = read('../src/preload/webViewPreload.ts')
  assert.doesNotMatch(src, /exposeInMainWorld/)
  assert.doesNotMatch(src, /vault:reveal|'vault-overlay:|'vault-auth:/)
  // Vault block sits inside the main-frame-only branch.
  const mainFrameAt = src.indexOf('if (process.isMainFrame) {')
  const vaultAt = src.indexOf('Password-manager autofill (phase 6)')
  assert.ok(mainFrameAt > 0 && vaultAt > mainFrameAt)
  const vaultBlock = src.slice(vaultAt, src.indexOf('Lenore Shields: fingerprinting protection', vaultAt))
  assert.ok(vaultBlock.length > 5000)
  // Every page-side listener rejects synthetic events.
  const listenerCount = (vaultBlock.match(/addEventListener\(/g) || []).length
  const trustedCount = (vaultBlock.match(/isTrusted/g) || []).length
  // Only scroll/resize/blur dismissal hints are synthetic-safe (they can only hide).
  assert.match(vaultBlock, /addEventListener\('scroll', \(\) => vaultDismissSuggestion\('scroll'\), true\)/)
  assert.match(vaultBlock, /addEventListener\('resize', \(\) => vaultDismissSuggestion\('resize'\)\)/)
  assert.match(vaultBlock, /addEventListener\('blur', \(\) => vaultDismissSuggestion\('blur'\)\)/)
  assert.ok(trustedCount >= listenerCount - 3, trustedCount + ' vs ' + listenerCount)
  // Only trusted submit/Enter/click capture; never synthetic form submission APIs.
  assert.doesNotMatch(vaultBlock, /\.submit\(|\.requestSubmit\(/)
  assert.doesNotMatch(vaultBlock, /dispatchEvent\(new (?:MouseEvent|KeyboardEvent|SubmitEvent)/)
  // Chromium fires submit as trusted for requestSubmit()/scripted click(), so a
  // trusted submit only captures after a trusted click/Enter gesture in the same
  // scope (and focus hints require a trusted pointer/key event in this document,
  // because fresh documents start with transient user activation).
  assert.match(vaultBlock, /vaultNoteSubmitGesture\(scope\)/)
  assert.match(vaultBlock, /vaultConsumeSubmitGesture\(target\)/)
  assert.match(vaultBlock, /if \(!vaultConsumeSubmitGesture\(target\)\) return/)
  assert.match(vaultBlock, /Date\.now\(\) - vaultLastTrustedInput <= VAULT_ACTIVATION_FALLBACK_MS/)
  assert.doesNotMatch(vaultBlock, /userActivation/)
  // A trusted click on an already autofocused field re-reports the focus hint
  // through the same helper (same origin/activation checks); synthetic clicks
  // and non-primary buttons are rejected and the helper stays authoritative.
  assert.match(vaultBlock, /function vaultReportFieldFocus\(target: HTMLInputElement\): void \{[\s\S]*?if \(!vaultTopHttps\(\)\) return[\s\S]*?if \(!vaultHasRecentActivation\(\)\) return/)
  assert.match(vaultBlock, /addEventListener\(\s*'focusin',[\s\S]*?if \(!event\.isTrusted\) return[\s\S]*?vaultReportFieldFocus\(target\)/)
  assert.match(vaultBlock, /addEventListener\(\s*'click',[\s\S]*?if \(!event\.isTrusted\) return[\s\S]*?if \(event\.button !== 0\) return[\s\S]*?if \(!vaultTopHttps\(\)\) return[\s\S]*?if \(document\.activeElement !== target\) return[\s\S]*?vaultFocused\.el === target\) return[\s\S]*?vaultReportFieldFocus\(target\)/)
  const clickListenerAt = vaultBlock.indexOf("addEventListener(\n  'click'")
  assert.ok(clickListenerAt > 0, 'trusted click fallback present')
  const clickListener = vaultBlock.slice(clickListenerAt, vaultBlock.indexOf('\n)', clickListenerAt) + 2)
  assert.doesNotMatch(clickListener, /ipcRenderer\.send|vaultHintEligible|vaultHasRecentActivation/)
  assert.match(vaultBlock, /vaultTopHttps/)
  assert.match(vaultBlock, /window\.top === window/)
  assert.match(vaultBlock, /location\.protocol === 'https:'/)
  assert.match(vaultBlock, /vaultRandomToken/)
  assert.match(vaultBlock, /crypto\.getRandomValues/)
  assert.match(vaultBlock, /autocomplete.*new-password|vaultAutocompleteHas/)
  // Fill receiver: origin check, field token check, native value setter, input+change events.
  // Suggestion-open hints are trusted keydown-gated, never synthetic or modified
  // shortcuts, and only ArrowUp/ArrowDown/Enter are forwarded as move/accept.
  assert.match(vaultBlock, /ipcRenderer\.on\('lenore:page-suggest-state', \(_event, payload: unknown\) => \{[\s\S]*?typeof data\.open !== 'boolean'[\s\S]*?vaultSuggestionsOpen = data\.open/)
  assert.match(vaultBlock, /if \(!vaultSuggestionsOpen \|\| vaultSuggestionDismissed\) return/)
  assert.match(vaultBlock, /event\.key === 'ArrowDown' \|\| event\.key === 'ArrowUp'[\s\S]*?event\.preventDefault\(\)[\s\S]*?event\.stopImmediatePropagation\(\)[\s\S]*?action: 'move'[\s\S]*?delta: event\.key === 'ArrowDown' \? 1 : -1/)
  assert.match(vaultBlock, /event\.key === 'Enter' &&[\s\S]*?!event\.shiftKey[\s\S]*?!event\.altKey[\s\S]*?!event\.ctrlKey[\s\S]*?!event\.metaKey[\s\S]*?!event\.isComposing[\s\S]*?event\.preventDefault\(\)[\s\S]*?event\.stopImmediatePropagation\(\)[\s\S]*?action: 'accept'/)
  assert.match(vaultBlock, /ipcRenderer\.on\('lenore:page-fill'/)
  assert.match(vaultBlock, /new URL\(location\.href\)\.origin === origin/)
  assert.match(vaultBlock, /focused\.token !== fieldToken/)
  assert.match(vaultBlock, /document\.activeElement !== field/)
  assert.match(vaultBlock, /vaultHandledFillIds/)
  assert.match(vaultBlock, /Object\.getOwnPropertyDescriptor\(HTMLInputElement\.prototype, 'value'\)/)
  assert.match(vaultBlock, /new Event\('input'/)
  assert.match(vaultBlock, /new Event\('change'/)
  assert.doesNotMatch(vaultBlock, /console\.|localStorage|sessionStorage|indexedDB|document\.cookie/)
})

test('page preload field/form tokens fail closed without a Math.random fallback', () => {
  const src = read('../src/preload/webViewPreload.ts')
  const vaultAt = src.indexOf('Password-manager autofill (phase 6)')
  const vaultBlock = src.slice(
    vaultAt,
    src.indexOf('Lenore Shields: fingerprinting protection', vaultAt)
  )
  // Tokens gate hints, capture and fill; a non-CSPRNG or predictable token
  // would let page script guess them, so failure must abort instead.
  assert.doesNotMatch(vaultBlock, /Math\.random/)
  assert.match(vaultBlock, /function vaultRandomToken\(\): string \| null \{/)
  assert.match(
    vaultBlock,
    /function vaultRandomToken\(\): string \| null \{[\s\S]*?try \{\s*crypto\.getRandomValues\(bytes\)\s*\} catch \{\s*return null\s*\}[\s\S]*?return out/
  )
  assert.match(vaultBlock, /function vaultScopeTokenFor\(scope: Element\): string \| null \{/)
  assert.match(
    vaultBlock,
    /function vaultMetaFor\(el: HTMLInputElement\): \{ fieldToken: string; scopeToken: string \} \| null \{/
  )
  assert.match(vaultBlock, /const meta = vaultMetaFor\(target\)\s*if \(!meta\) return/)
  assert.match(vaultBlock, /const meta = vaultMetaFor\(passwordEl\)\s*if \(!meta\) return null/)
})

test('main wires autofill lifecycle, one-way handlers and never-save metadata safely', () => {
  const main = read('../src/main/index.ts')
  assert.match(main, /createVaultOverlayWindow\(\{/)
  assert.match(main, /createAutofillController\(\{/)
  assert.match(main, /engine\.setAutofillObserver\(\{/)
  assert.match(main, /onActiveTabChanged: \(tabId\) => autofillController\?\.notifyActiveTabChanged/)
  assert.match(main, /onTabClosed: \(tabId\) => autofillController\?\.notifyTabClosed/)
  assert.match(main, /onNavigationStart: \(tabId, wcId, url\) =>/)
  assert.match(main, /onNavigationCommit: \(tabId, wcId, url, isInPage, pathOrQueryChanged\) =>/)
  assert.match(main, /onLayoutChanged: \(\) => autofillController\?\.notifyLayoutChanged/)
  assert.match(main, /if \(channel === 'vault:locked'\) autofillController\?\.notifyVaultLocked\(\)/)
  assert.match(main, /else if \(channel === 'vault:changed'\) autofillController\?\.notifyVaultChanged\(\)/)
  for (const hook of [
    "mainWindow.on('focus', () => autofillController?.notifyMainWindowFocus())",
    "mainWindow.on('blur', () => autofillController?.notifyMainWindowBlur())",
    "mainWindow.on('minimize', () => autofillController?.notifyMainWindowMinimized())",
    "mainWindow.on('restore', () => autofillController?.notifyMainWindowRestore())",
    "mainWindow.on('move', layoutChanged)",
    "mainWindow.on('resize', layoutChanged)"
  ]) {
    assert.ok(main.includes(hook), hook)
  }
  assert.match(main, /autofillController\?\.notifyMainWindowClosed\(\)/)
  assert.match(main, /function disposeAutofill\(\): void \{/)
  assert.match(main, /autofillController\?\.destroy\(\)/)
  assert.match(main, /vaultOverlay\?\.destroy\(\)/)
  assert.match(main, /engine\?\.setAutofillObserver\(null\)/)
  // Never list: settings patch cannot inject it; status returns it; save clears it; removal handler exists.
  assert.match(main, /'vaultNeverSaveOrigins' in scoped/)
  assert.match(main, /delete \(scoped as Partial<BrowserSettings>\)\.vaultNeverSaveOrigins/)
  assert.match(main, /const neverSaveOrigins = storeManager\.getVaultNeverSaveOrigins\(\)/)
  assert.match(main, /clipboardWarning: false,\s*neverSaveOrigins\s*\}/s)
  assert.match(main, /const status = await vaultManager\.status\(\)\s*return \{ \.\.\.status, neverSaveOrigins \}/)
  assert.match(main, /storeManager\.removeVaultNeverSaveOrigin\(origin\)/)
  assert.match(main, /handle\('vault:remove-never-origin'/)
  assert.match(main, /canonicalHttpsOrigin\(asObject\(payload\)\.origin\)/)
  assert.doesNotMatch(main, /for \(const channel of \['vault:matches-tab', 'vault:autofill'\]\)/)
  // One-way page handlers re-bind the sender to a live tab main frame.
  assert.match(main, /const isSenderMainFrame = \(event: Electron\.IpcMainEvent\): boolean =>/)
  assert.match(main, /frame\.processId === main\.processId && frame\.routingId === main\.routingId/)
  assert.match(main, /eng\.resolveAutofillTabByWebContents\(event\.sender\)/)
  for (const [channel, call] of [
    ['lenore-page:field', 'handlePageField'],
    ['lenore-page:suggest-dismiss', 'handlePageSuggestDismiss'],
    ['lenore-page:login-capture', 'handlePageLoginCapture'],
    ['lenore-page:login-state', 'handlePageLoginState'],
    ['vault-overlay:choose', 'handleOverlayChoose'],
    ['vault-overlay:unlock', 'handleOverlayUnlock'],
    ['vault-overlay:prompt-response', 'handleOverlayPromptResponse'],
    ['vault-overlay:dismiss', 'handleOverlayDismiss']
  ]) {
    assert.match(main, new RegExp("on\\('" + channel + "'"))
    assert.ok(main.includes(call + '('), call)
  }
  assert.match(main, /vaultOverlay\?\.isOverlayWebContents\(event\.sender\)/)
  // Overlay handlers never pass reply channels or reach vault secret APIs.
  assert.doesNotMatch(main, /event\.reply\(/)
  const overlayStart = main.indexOf("on('vault-overlay:choose'")
  const overlayEnd = main.indexOf("handle('vault:lock'", overlayStart)
  assert.ok(overlayStart > 0 && overlayEnd > overlayStart)
  const overlayHandlers = main.slice(overlayStart, overlayEnd)
  assert.doesNotMatch(overlayHandlers, /vault:list|vault:reveal|vault:save|vault-auth:|\.reply\(/)
})

// ---------------------------------------------------------------------------
// AutofillController state machine with deterministic fakes
// ---------------------------------------------------------------------------

function makeClock() {
  let now = 1_000_000
  let nextId = 1
  const timers = new Map()
  return {
    now: () => now,
    setTimer(fn, ms) {
      const id = nextId++
      timers.set(id, { fn, at: now + Math.max(0, ms) })
      return id
    },
    clearTimer(id) {
      timers.delete(id)
    },
    pending() {
      return timers.size
    },
    advance(ms) {
      const target = now + Math.max(0, ms)
      for (;;) {
        let best = null
        for (const [id, timer] of timers) {
          if (timer.at > target) continue
          if (!best || timer.at < best.timer.at || (timer.at === best.timer.at && id < best.id)) {
            best = { id, timer }
          }
        }
        if (!best) break
        timers.delete(best.id)
        now = best.timer.at
        best.timer.fn()
      }
      now = target
    }
  }
}

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
}

function isZeroized(buf) {
  assert.ok(Buffer.isBuffer(buf), 'expected a Buffer')
  for (const byte of buf) if (byte !== 0) return false
  return true
}

function makeHarness() {
  const clock = makeClock()
  let seq = 0
  const tabs = new Map()
  const makeTab = (overrides = {}) => ({
    tabId: 'tab1',
    webContentsId: 11,
    isActive: true,
    topUrl: 'https://example.com/login',
    hasInterstitial: false,
    windowFocused: true,
    windowMinimized: false,
    windowVisible: true,
    visible: true,
    contentRect: { x: 100, y: 100, width: 800, height: 600 },
    zoomFactor: 1,
    ...overrides
  })
  tabs.set('tab1', makeTab())

  const engine = {
    sendFillResult: true,
    fills: [],
    suggestionStates: [],
    getTabState(tabId) {
      const tab = tabs.get(tabId)
      if (!tab) return null
      return { ...tab, contentRect: { ...tab.contentRect } }
    },
    sendFill(tabId, message) {
      engine.fills.push({ tabId, ...message })
      return engine.sendFillResult
    },
    sendSuggestionState(tabId, state) {
      engine.suggestionStates.push({ tabId, ...state })
      return true
    }
  }

  const overlay = {
    visible: false,
    current: null,
    calls: [],
    show(bounds, state) {
      const copy = { bounds: { ...bounds }, state: structuredCloneSafe(state) }
      overlay.calls.push({ kind: 'show', ...copy })
      overlay.visible = true
      overlay.current = copy
    },
    update(bounds, state) {
      const copy = { bounds: { ...bounds }, state: structuredCloneSafe(state) }
      overlay.calls.push({ kind: 'update', ...copy })
      overlay.visible = true
      overlay.current = copy
    },
    hide(state) {
      overlay.calls.push({ kind: 'hide', state: state ? structuredCloneSafe(state) : undefined })
      overlay.visible = false
      overlay.current = null
    },
    isVisible() {
      return overlay.visible
    }
  }

  const vault = {
    locked: false,
    presence: { hasPrimary: true, hasBackup: false },
    matches: [{ entryId: 'entry-1', username: 'alice' }],
    secret: { username: 'alice', password: 's3cret-pw' },
    lastSecretBuf: null,
    readGate: null,
    classifyDecision: 'save',
    classifyGate: null,
    classifyCalls: [],
    commitGate: null,
    commitResult: null,
    commitCalls: [],
    never: [],
    addNeverCalls: [],
    unlockRequests: 0,
    neverFail: false,
    matchesCalls: [],
    matchesGate: null
  }
  const port = {
    isLocked: () => vault.locked,
    getPresence: async () => ({ ...vault.presence }),
    matchesForOrigin: async (origin) => {
      vault.matchesCalls.push(origin)
      if (vault.matchesGate) await vault.matchesGate
      if (vault.locked) return { ok: false, error: 'locked' }
      if (!canonicalHttpsOrigin(origin) || canonicalHttpsOrigin(origin) !== origin) {
        return { ok: false, error: 'invalid-input' }
      }
      return { ok: true, matches: vault.matches.map((m) => ({ ...m })) }
    },
    readForFill: async (entryId) => {
      if (vault.locked) return { ok: false, error: 'locked' }
      if (entryId !== 'entry-1' && entryId !== 'entry-2') return { ok: false, error: 'not-found' }
      const source =
        entryId === 'entry-2'
          ? { username: 'bob@example.com', password: 's3cret-pw-2' }
          : vault.secret
      const buf = Buffer.from(source.password, 'utf8')
      vault.lastSecretBuf = buf
      if (vault.readGate) await vault.readGate
      return { ok: true, username: source.username, password: buf }
    },
    classifyCapture: async (origin, username, passwordBuf) => {
      const call = {
        origin,
        username,
        buf: passwordBuf,
        snapshot: Buffer.from(passwordBuf).toString('utf8')
      }
      vault.classifyCalls.push(call)
      if (vault.classifyGate) await vault.classifyGate
      if (vault.locked) return { ok: false, error: 'locked' }
      const decision = vault.classifyDecision
      if (decision === 'identical') return { ok: true, decision: 'identical' }
      if (decision === 'update') return { ok: true, decision: 'update', entryId: 'entry-1' }
      return { ok: true, decision: 'save' }
    },
    commitCapture: async (origin, username, passwordBuf) => {
      vault.commitCalls.push({
        origin,
        username,
        buf: passwordBuf,
        snapshot: Buffer.from(passwordBuf).toString('utf8')
      })
      if (vault.commitGate) await vault.commitGate
      if (vault.commitResult) return vault.commitResult
      if (vault.locked) return { ok: false, error: 'locked' }
      if (vault.classifyDecision === 'update') return { ok: true, action: 'updated' }
      return { ok: true, action: 'saved' }
    },
    requestUnlock: () => {
      vault.unlockRequests += 1
    },
    getNeverSaveOrigins: () => [...vault.never],
    addNeverSaveOrigin: (origin) => {
      if (vault.neverFail) throw new Error('write failed')
      vault.addNeverCalls.push(origin)
      if (!vault.never.includes(origin)) vault.never.push(origin)
    }
  }

  const controller = createAutofillController({
    engine,
    vault: port,
    overlay,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    randomUUID: () => 'uuid-' + ++seq,
    randomToken: () => 'tok-' + ++seq
  })

  const h = {
    clock,
    tabs,
    makeTab,
    engine,
    overlay,
    vault,
    controller,
    async focus(fieldToken = 'ft-1', kind = 'username', tabId = 'tab1', wcId = 11) {
      controller.handlePageField(tabId, wcId, { action: 'focus', kind, fieldToken })
      await flush()
    },
    async rect(rect, fieldToken = 'ft-1', kind = 'username', tabId = 'tab1', wcId = 11) {
      controller.handlePageField(tabId, wcId, {
        action: 'rect',
        kind,
        fieldToken,
        rect
      })
      await flush()
    },
    async blur(fieldToken = 'ft-1', kind = 'username', tabId = 'tab1', wcId = 11) {
      controller.handlePageField(tabId, wcId, { action: 'blur', kind, fieldToken })
      await flush()
    },
    async dismissField(fieldToken = 'ft-1', kind = 'username', tabId = 'tab1', wcId = 11) {
      controller.handlePageField(tabId, wcId, { action: 'dismiss', kind, fieldToken })
      await flush()
    },
    async move(delta, fieldToken = 'ft-1', kind = 'username', tabId = 'tab1', wcId = 11) {
      controller.handlePageField(tabId, wcId, { action: 'move', kind, fieldToken, delta })
      await flush()
    },
    async accept(fieldToken = 'ft-1', kind = 'username', tabId = 'tab1', wcId = 11) {
      controller.handlePageField(tabId, wcId, { action: 'accept', kind, fieldToken })
      await flush()
    },
    state() {
      return overlay.current ? overlay.current.state : null
    },
    passGuard() {
      clock.advance(VAULT_OVERLAY_CLICK_GUARD_MS + 1)
    },
    async capture(username = 'alice', password = 'pw-captured', formToken = 'form-1', tabId = 'tab1', wcId = 11) {
      controller.handlePageLoginCapture(tabId, wcId, {
        username,
        password,
        fieldToken: 'ft-1',
        formToken
      })
      await flush()
    },
    async completeByNavigate(tabId = 'tab1', wcId = 11, url = 'https://example.com/home') {
      const tab = tabs.get(tabId)
      if (tab) tab.topUrl = url
      controller.notifyNavigationCommit(tabId, wcId, url, false, true)
      await flush()
    },
    async prompt(decision = 'save') {
      vault.classifyDecision = decision
      await h.capture()
      await h.completeByNavigate()
      assert.equal(h.state()?.mode, 'prompt')
      h.passGuard()
    }
  }
  return h
}

function structuredCloneSafe(value) {
  return JSON.parse(JSON.stringify(value))
}

test('controller shows exact-origin suggestions with usernames and opaque keys only', async () => {
  const h = makeHarness()
  h.vault.matches = [
    { entryId: 'entry-secret-id', username: 'alice' },
    { entryId: 'entry-2', username: 'bob@example.com' }
  ]
  await h.focus('ft-1', 'username')
  const state = h.state()
  assert.equal(state.mode, 'suggestions')
  assert.equal(state.origin, 'https://example.com')
  assert.equal(state.host, 'example.com')
  assert.equal(state.guardMs, VAULT_OVERLAY_CLICK_GUARD_MS)
  assert.equal(state.revision, 1)
  assert.equal(state.items.length, 2)
  assert.deepEqual(
    state.items.map((item) => item.username),
    ['alice', 'bob@example.com']
  )
  for (const item of state.items) {
    assert.equal(typeof item.key, 'string')
    assert.ok(item.key.length > 0)
    assert.deepEqual(Object.keys(item).sort(), ['key', 'username'])
  }
  assert.equal(JSON.stringify(state).includes('entry-secret-id'), false)
  assert.equal(JSON.stringify(state).includes('s3cret-pw'), false)
  assert.equal(h.overlay.current.bounds.width, 300)
  assert.equal(h.overlay.calls[0].kind, 'show')
  assert.equal(h.vault.matchesCalls[0], 'https://example.com')
})

test('controller stays silent on HTTP, interstitial, inactive/hidden tabs, wrong senders and no matches', async () => {
  const h = makeHarness()
  // HTTP origin.
  h.tabs.get('tab1').topUrl = 'http://example.com/login'
  await h.focus()
  assert.equal(h.overlay.visible, false)
  // Certificate interstitial.
  h.tabs.get('tab1').topUrl = 'https://example.com/login'
  h.tabs.get('tab1').hasInterstitial = true
  await h.focus()
  assert.equal(h.overlay.visible, false)
  // Inactive tab.
  h.tabs.get('tab1').hasInterstitial = false
  h.tabs.get('tab1').isActive = false
  await h.focus()
  assert.equal(h.overlay.visible, false)
  // Hidden/zero content rect or unfocused window.
  h.tabs.get('tab1').isActive = true
  h.tabs.get('tab1').contentRect = { x: 0, y: 0, width: 0, height: 0 }
  await h.focus()
  assert.equal(h.overlay.visible, false)
  h.tabs.get('tab1').contentRect = { x: 100, y: 100, width: 800, height: 600 }
  h.tabs.get('tab1').windowFocused = false
  await h.focus()
  assert.equal(h.overlay.visible, false)
  h.tabs.get('tab1').windowFocused = true
  // Wrong WebContents id / unknown tab / iframe sender.
  await h.focus('ft-1', 'username', 'tab1', 999)
  await h.focus('ft-1', 'username', 'missing-tab', 11)
  assert.equal(h.overlay.visible, false)
  // Unknown origin (auth-like page, file, data) or no matches.
  h.tabs.get('tab1').topUrl = 'lenore://settings'
  await h.focus()
  assert.equal(h.overlay.visible, false)
  h.tabs.get('tab1').topUrl = 'https://example.com/login'
  h.vault.matches = []
  await h.focus()
  assert.equal(h.overlay.visible, false)
  assert.equal(h.overlay.calls.length, 0)
})

test('controller rejects malformed / foreign page messages', async () => {
  const h = makeHarness()
  h.controller.handlePageField('tab1', 11, { action: 'focus', kind: 'text', fieldToken: 't' })
  h.controller.handlePageField('tab1', 11, { action: 'focus', kind: 'username', fieldToken: '' })
  h.controller.handlePageField('tab1', 11, { action: 'focus', kind: 'username', fieldToken: 'x'.repeat(129) })
  h.controller.handlePageField('tab1', 11, { action: 'click', kind: 'username', fieldToken: 't' })
  h.controller.handlePageField('tab1', 11, null)
  await flush()
  assert.equal(h.overlay.visible, false)
  // Suggestion dismiss / login capture / login state need valid shapes.
  h.controller.handlePageLoginCapture('tab1', 11, { username: 'a', password: '', fieldToken: 'f', formToken: 'g' })
  h.controller.handlePageLoginCapture('tab1', 11, { username: 'a', password: 'p', fieldToken: '', formToken: 'g' })
  h.controller.handlePageLoginCapture('tab1', 11, null)
  h.controller.handlePageLoginState('tab1', 11, { formToken: '', state: 'form-gone' })
  await h.completeByNavigate()
  assert.equal(h.vault.classifyCalls.length, 0)
})

test('controller enforces the 500 ms click guard on suggestions, unlock and prompts with its own clock', async () => {
  const h = makeHarness()
  await h.focus()
  const sessionId = h.state().sessionId
  const key = h.state().items[0].key
  // Clicking immediately after the overlay appears is ignored (both renderer and main).
  h.controller.handleOverlayChoose({ sessionId, key })
  await flush()
  assert.equal(h.engine.fills.length, 0)
  assert.equal(h.overlay.visible, true)
  h.clock.advance(499)
  h.controller.handleOverlayChoose({ sessionId, key })
  await flush()
  assert.equal(h.engine.fills.length, 0)
  assert.equal(h.state().mode, 'suggestions')
  h.clock.advance(1)
  h.controller.handleOverlayChoose({ sessionId, key })
  await flush()
  assert.equal(h.engine.fills.length, 1)

  // Locked unlock offer has its own guard.
  const h2 = makeHarness()
  h2.vault.locked = true
  await h2.focus()
  assert.equal(h2.state().mode, 'locked')
  const lockedSession = h2.state().sessionId
  h2.controller.handleOverlayUnlock({ sessionId: lockedSession })
  assert.equal(h2.vault.unlockRequests, 0)
  h2.clock.advance(VAULT_OVERLAY_CLICK_GUARD_MS)
  h2.controller.handleOverlayUnlock({ sessionId: lockedSession })
  assert.equal(h2.vault.unlockRequests, 1)

  // Prompt has its own guard.
  const h3 = makeHarness()
  h3.vault.classifyDecision = 'save'
  await h3.capture()
  await h3.completeByNavigate()
  assert.equal(h3.state().mode, 'prompt')
  h3.controller.handleOverlayPromptResponse({ promptId: h3.state().promptId, choice: 'save' })
  await flush()
  assert.equal(h3.vault.commitCalls.length, 0)
  assert.equal(h3.state().mode, 'prompt')
  h3.passGuard()
  h3.controller.handleOverlayPromptResponse({ promptId: h3.state().promptId, choice: 'save' })
  await flush()
  assert.equal(h3.vault.commitCalls.length, 1)
})

test('controller fills on explicit click, zeroizes the main-owned buffer and never auto-submits', async () => {
  const h = makeHarness()
  await h.focus()
  h.passGuard()
  const state = h.state()
  h.controller.handleOverlayChoose({ sessionId: state.sessionId, key: state.items[0].key })
  // Overlay hides immediately; fill is async.
  assert.equal(h.overlay.visible, false)
  await flush()
  assert.equal(h.engine.fills.length, 1)
  const fill = h.engine.fills[0]
  assert.equal(fill.tabId, 'tab1')
  assert.equal(fill.origin, 'https://example.com')
  assert.equal(fill.username, 'alice')
  assert.equal(fill.password, 's3cret-pw')
  assert.equal(fill.fieldToken, 'ft-1')
  assert.equal(typeof fill.fillId, 'string')
  assert.ok(fill.fillId.length > 0)
  assert.deepEqual(Object.keys(fill).sort(), ['fieldToken', 'fillId', 'origin', 'password', 'tabId', 'username'])
  // The secret Buffer the vault handed to main was zeroized after sending.
  assert.equal(isZeroized(h.vault.lastSecretBuf), true)
  // Fill ends the session; a duplicate old session click does nothing.
  h.controller.handleOverlayChoose({ sessionId: state.sessionId, key: state.items[0].key })
  await flush()
  assert.equal(h.engine.fills.length, 1)
  // While the field remains focused the overlay stays hidden; after blur and a
  // fresh focus it offers suggestions again (still no automatic fill).
  await h.rect({ x: 120, y: 130, width: 200, height: 24 })
  assert.equal(h.overlay.visible, false)
  await h.blur('ft-1', 'username')
  await h.focus('ft-1', 'username')
  assert.equal(h.state().mode, 'suggestions')
  assert.equal(h.engine.fills.length, 1)
  // Message contains no extra fields and no synthetic submit/click APIs exist in preload.
  assert.equal(JSON.stringify(fill).includes('submit'), false)
})

test('controller keyboard selection moves/wraps with arrows and Enter respects the 500 ms guard before filling the selected entry', async () => {
  const h = makeHarness()
  h.vault.matches = [
    { entryId: 'entry-1', username: 'alice' },
    { entryId: 'entry-2', username: 'bob@example.com' }
  ]
  await h.focus()
  let state = h.state()
  assert.equal(state.mode, 'suggestions')
  assert.equal(state.selectedIndex, 0)
  assert.deepEqual(state.items.map((item) => item.username), ['alice', 'bob@example.com'])

  // Foreign/stale keyboard intents never move selection.
  await h.move(1, 'wrong-token')
  await h.move(1, 'ft-1', 'password')
  await h.move(1, 'ft-1', 'username', 'tab1', 999)
  await h.move(1, 'ft-1', 'username', 'missing-tab')
  assert.equal(h.state().selectedIndex, 0)
  assert.equal(h.engine.fills.length, 0)

  // ArrowDown highlights the next entry immediately (no click guard delay).
  await h.move(1)
  state = h.state()
  assert.equal(state.selectedIndex, 1)
  assert.equal(h.overlay.calls.at(-1).kind, 'update')
  assert.equal(h.engine.fills.length, 0)
  // Down wraps to the first row, Up wraps back to the last.
  await h.move(1)
  assert.equal(h.state().selectedIndex, 0)
  await h.move(-1)
  state = h.state()
  assert.equal(state.selectedIndex, 1)

  // Enter is also ignored during the 500 ms guard, so a page cannot script a
  // quick focus+Enter and get an accepted fill without deliberate user choice.
  const staleSessionId = state.sessionId
  const staleKey = state.items[0].key
  h.clock.advance(10)
  h.controller.handlePageField('tab1', 11, {
    action: 'accept',
    kind: 'username',
    fieldToken: 'ft-1'
  })
  await flush()
  assert.equal(h.overlay.visible, true, 'guarded accept must leave suggestions open')
  assert.equal(h.engine.fills.length, 0, 'guarded accept must not fill')
  assert.equal(h.state().selectedIndex, 1)

  // Once the guard expires, Enter fills the selected entry and the fill
  // carries only the selected credentials, never an auto-submit.
  h.passGuard()
  h.controller.handlePageField('tab1', 11, {
    action: 'accept',
    kind: 'username',
    fieldToken: 'ft-1'
  })
  assert.equal(h.overlay.visible, false)
  await flush()
  assert.equal(h.engine.fills.length, 1)
  const fill = h.engine.fills[0]
  assert.equal(fill.tabId, 'tab1')
  assert.equal(fill.origin, 'https://example.com')
  assert.equal(fill.username, 'bob@example.com')
  assert.equal(fill.password, 's3cret-pw-2')
  assert.equal(fill.fieldToken, 'ft-1')
  assert.equal(typeof fill.fillId, 'string')
  assert.ok(fill.fillId.length > 0)
  assert.equal(isZeroized(h.vault.lastSecretBuf), true)
  assert.equal(JSON.stringify(fill).includes('password:'), false)

  // Duplicate accept and stale session clicks do nothing.
  await h.accept()
  h.controller.handleOverlayChoose({ sessionId: staleSessionId, key: staleKey })
  await flush()
  assert.equal(h.engine.fills.length, 1)

  // After keyboard fill the field stays suppressed until blur, so a later
  // vault change/rect does not pop suggestions back over the filled form.
  await h.rect({ x: 120, y: 130, width: 200, height: 24 })
  h.controller.notifyVaultChanged()
  await flush()
  assert.equal(h.overlay.visible, false)
  assert.equal(h.vault.matchesCalls.length, 1)

  // Blurring and refocusing starts fresh at the first suggestion.
  await h.blur('ft-1', 'username')
  await h.focus('ft-1', 'username')
  state = h.state()
  assert.equal(state.mode, 'suggestions')
  assert.equal(state.selectedIndex, 0)
  assert.notEqual(state.sessionId, staleSessionId)
  assert.ok(h.vault.matchesCalls.length > 1)
})

test('controller does not fill from Enter until the user has navigated the suggestion list', async () => {
  const h = makeHarness()
  h.vault.matches = [
    { entryId: 'entry-1', username: 'alice' },
    { entryId: 'entry-2', username: 'bob@example.com' }
  ]
  await h.focus()
  h.passGuard()
  assert.equal(h.state().mode, 'suggestions')
  assert.equal(h.state().selectedIndex, 0)

  // After the 500 ms guard, a plain Enter with no ArrowUp/ArrowDown must not
  // accept the auto-highlighted first row.
  await h.accept()
  assert.equal(h.engine.fills.length, 0, 'unselected Enter must not fill')
  assert.equal(h.overlay.visible, true, 'suggestions stay open after unarmed Enter')
  assert.equal(h.state().selectedIndex, 0)

  // Keyboard navigation is an explicit choice; moving the highlight re-arms
  // the guard, and only a later Enter fills the chosen row.
  await h.move(1)
  assert.equal(h.state().selectedIndex, 1)
  await h.accept()
  assert.equal(h.engine.fills.length, 0, 'accept during the re-armed guard must not fill')
  h.passGuard()
  await h.accept()
  await flush()
  assert.equal(h.engine.fills.length, 1)
  assert.equal(h.engine.fills[0].username, 'bob@example.com')
})

test('controller rejects keyboard intents for wrong origin, wrong tab, locked vault or dismissed/unfocused fields', async () => {
  const h = makeHarness()
  h.vault.matches = [
    { entryId: 'entry-1', username: 'alice' },
    { entryId: 'entry-2', username: 'bob@example.com' }
  ]
  await h.focus()
  // Origin change after suggestion resolution invalidates keyboard fill/move.
  h.tabs.get('tab1').topUrl = 'https://other.example/login'
  await h.move(1)
  await h.accept()
  await flush()
  assert.equal(h.state().selectedIndex, 0)
  assert.equal(h.engine.fills.length, 0)
  // Inactive tab is rejected too.
  h.tabs.get('tab1').topUrl = 'https://example.com/login'
  h.tabs.get('tab1').isActive = false
  await h.move(1)
  await h.accept()
  await flush()
  assert.equal(h.state().selectedIndex, 0)
  assert.equal(h.engine.fills.length, 0)
  h.tabs.get('tab1').isActive = true
  // Locked vault ends the session and never fills.
  h.vault.locked = true
  await h.accept()
  await flush()
  assert.equal(h.engine.fills.length, 0)
  assert.equal(h.overlay.visible, false)
  h.vault.locked = false

  // Dismissed suggestions suppress arrows/Enter until blur.
  const h2 = makeHarness()
  h2.vault.matches = [
    { entryId: 'entry-1', username: 'alice' },
    { entryId: 'entry-2', username: 'bob@example.com' }
  ]
  await h2.focus()
  await h2.dismissField()
  await h2.move(1)
  await h2.accept()
  await flush()
  assert.equal(h2.overlay.visible, false)
  assert.equal(h2.engine.fills.length, 0)

  // After blur there is no focused field, so keyboard intents are ignored.
  const h3 = makeHarness()
  await h3.focus()
  await h3.blur()
  await h3.move(1)
  await h3.accept()
  await flush()
  assert.equal(h3.engine.fills.length, 0)
})

test('controller sends only a non-secret open/closed suggestion hint to the focused field tab', async () => {
  const h = makeHarness()
  h.vault.matches = [
    { entryId: 'entry-1', username: 'alice' },
    { entryId: 'entry-2', username: 'bob@example.com' }
  ]
  await h.focus()
  assert.deepEqual(h.engine.suggestionStates, [{ tabId: 'tab1', open: true }])
  // Selection movement keeps the list open without resending duplicate hints.
  await h.move(1)
  assert.deepEqual(h.engine.suggestionStates, [{ tabId: 'tab1', open: true }])
  // Escape dismiss closes the hint.
  await h.dismissField()
  assert.deepEqual(h.engine.suggestionStates.at(-1), { tabId: 'tab1', open: false })
  // Refocus opens again, blur closes.
  await h.focus()
  assert.deepEqual(h.engine.suggestionStates.at(-1), { tabId: 'tab1', open: true })
  await h.blur()
  assert.deepEqual(h.engine.suggestionStates.at(-1), { tabId: 'tab1', open: false })
  // Click fill closes the hint as the overlay hides.
  await h.focus()
  h.passGuard()
  const state = h.state()
  h.controller.handleOverlayChoose({ sessionId: state.sessionId, key: state.items[0].key })
  await flush()
  assert.equal(h.overlay.visible, false)
  assert.deepEqual(h.engine.suggestionStates.at(-1), { tabId: 'tab1', open: false })
  for (const hint of h.engine.suggestionStates) {
    assert.deepEqual(Object.keys(hint).sort(), ['open', 'tabId'])
  }
  const hintsJson = JSON.stringify(h.engine.suggestionStates)
  assert.equal(hintsJson.includes('alice'), false)
  assert.equal(hintsJson.includes('bob'), false)
  assert.equal(hintsJson.includes('s3cret'), false)
  assert.deepEqual(h.engine.suggestionStates.at(-2), { tabId: 'tab1', open: true })
})

test('controller re-resolves focused non-suppressed suggestions after vault changes and hides when matches disappear', async () => {
  const h = makeHarness()
  await h.focus()
  const first = h.state()
  assert.equal(first.items.length, 1)
  h.passGuard()

  // A CSV import/vault save adds a matching entry: the open, focused field
  // refreshes in place rather than waiting for a new focus event.
  h.vault.matches = [
    { entryId: 'entry-1', username: 'alice' },
    { entryId: 'entry-2', username: 'bob@example.com' }
  ]
  h.controller.notifyVaultChanged()
  await flush()
  const refreshed = h.state()
  assert.equal(refreshed.mode, 'suggestions')
  assert.equal(refreshed.selectedIndex, 0)
  assert.deepEqual(refreshed.items.map((item) => item.username), ['alice', 'bob@example.com'])
  assert.notEqual(refreshed.sessionId, first.sessionId)
  assert.notEqual(refreshed.items[0].key, first.items[0].key)
  // The refreshed list re-arms the mouse guard.
  h.controller.handleOverlayChoose({
    sessionId: refreshed.sessionId,
    key: refreshed.items[0].key
  })
  await flush()
  assert.equal(h.engine.fills.length, 0)
  h.passGuard()
  await h.move(1)
  assert.equal(h.state().selectedIndex, 1)

  // If the last match is deleted the overlay hides and the open hint clears.
  h.vault.matches = []
  h.controller.notifyVaultChanged()
  await flush()
  assert.equal(h.overlay.visible, false)
  assert.deepEqual(h.engine.suggestionStates.at(-1), { tabId: 'tab1', open: false })

  // A subsequent change that restores matches refreshes again while focused.
  h.vault.matches = [{ entryId: 'entry-2', username: 'bob@example.com' }]
  h.controller.notifyVaultChanged()
  await flush()
  assert.equal(h.state()?.mode, 'suggestions')
  assert.equal(h.state().items.length, 1)
  assert.equal(h.state().items[0].username, 'bob@example.com')

  // Dismissed (Escape) fields stay suppressed across vault changes.
  const h2 = makeHarness()
  await h2.focus()
  await h2.dismissField()
  const callsBefore = h2.vault.matchesCalls.length
  h2.vault.matches = [
    { entryId: 'entry-1', username: 'alice' },
    { entryId: 'entry-2', username: 'bob@example.com' }
  ]
  h2.controller.notifyVaultChanged()
  await flush()
  assert.equal(h2.overlay.visible, false)
  assert.equal(h2.vault.matchesCalls.length, callsBefore)

  // Blurred fields are not re-resolved either.
  const h3 = makeHarness()
  await h3.focus()
  await h3.blur()
  const blurredCalls = h3.vault.matchesCalls.length
  h3.controller.notifyVaultChanged()
  await flush()
  assert.equal(h3.overlay.visible, false)
  assert.equal(h3.vault.matchesCalls.length, blurredCalls)
})

test('controller drops a fill when the field/tab/origin changes while the secret is being read', async () => {
  const h = makeHarness()
  await h.focus()
  h.passGuard()
  let release
  h.vault.readGate = new Promise((resolve) => {
    release = resolve
  })
  const state = h.state()
  h.controller.handleOverlayChoose({ sessionId: state.sessionId, key: state.items[0].key })
  await flush()
  // Navigation during fill: same WebContents becomes inactive/other origin.
  h.tabs.get('tab1').isActive = false
  release()
  await flush()
  assert.equal(h.engine.fills.length, 0)
  assert.equal(isZeroized(h.vault.lastSecretBuf), true)

  // Different origin after read: dropped too.
  const h2 = makeHarness()
  await h2.focus()
  h2.passGuard()
  let release2
  h2.vault.readGate = new Promise((resolve) => {
    release2 = resolve
  })
  const s2 = h2.state()
  h2.controller.handleOverlayChoose({ sessionId: s2.sessionId, key: s2.items[0].key })
  await flush()
  h2.tabs.get('tab1').topUrl = 'https://other.example/login'
  release2()
  await flush()
  assert.equal(h2.engine.fills.length, 0)
  assert.equal(isZeroized(h2.vault.lastSecretBuf), true)

  // Locked while reading: dropped and zeroized.
  const h3 = makeHarness()
  await h3.focus()
  h3.passGuard()
  let release3
  h3.vault.readGate = new Promise((resolve) => {
    release3 = resolve
  })
  const s3 = h3.state()
  h3.controller.handleOverlayChoose({ sessionId: s3.sessionId, key: s3.items[0].key })
  await flush()
  h3.vault.locked = true
  release3()
  await flush()
  assert.equal(h3.engine.fills.length, 0)
  assert.equal(isZeroized(h3.vault.lastSecretBuf), true)

  // Blur while reading: dropped and zeroized.
  const h4 = makeHarness()
  await h4.focus()
  h4.passGuard()
  let release4
  h4.vault.readGate = new Promise((resolve) => {
    release4 = resolve
  })
  const s4 = h4.state()
  h4.controller.handleOverlayChoose({ sessionId: s4.sessionId, key: s4.items[0].key })
  await flush()
  await h4.blur('ft-1', 'username')
  release4()
  await flush()
  assert.equal(h4.engine.fills.length, 0)
  assert.equal(isZeroized(h4.vault.lastSecretBuf), true)

  // sendFill returning false clears the pending fill (no retry).
  const h5 = makeHarness()
  h5.engine.sendFillResult = false
  await h5.focus()
  h5.passGuard()
  const s5 = h5.state()
  h5.controller.handleOverlayChoose({ sessionId: s5.sessionId, key: s5.items[0].key })
  await flush()
  assert.equal(h5.engine.fills.length, 1)
  assert.equal(isZeroized(h5.vault.lastSecretBuf), true)
})

test('controller shows the locked unlock offer only when a primary vault exists', async () => {
  const h = makeHarness()
  h.vault.locked = true
  h.vault.matches = [{ entryId: 'entry-1', username: 'alice' }]
  // No vault at all -> frozen page, no overlay offer.
  h.vault.presence = { hasPrimary: false, hasBackup: false }
  await h.focus()
  assert.equal(h.overlay.visible, false)
  // Vault exists -> generic unlock offer, never usernames or entries.
  h.vault.presence = { hasPrimary: true, hasBackup: false }
  await h.focus()
  const state = h.state()
  assert.equal(state.mode, 'locked')
  assert.equal(state.host, 'example.com')
  assert.equal('items' in state, false)
  assert.equal(JSON.stringify(state).includes('alice'), false)
  assert.equal(JSON.stringify(state).includes('entry-1'), false)
  assert.equal(h.vault.matchesCalls.length, 0)
  // Matching after lock became stale is never shown until unlock.
  assert.equal(h.vault.classifyCalls.length, 0)
})

test('controller unlock offer opens auth, then recomputes matches or shows a brief no-login notice', async () => {
  const h = makeHarness()
  h.vault.locked = true
  await h.focus()
  const sessionId = h.state().sessionId
  h.passGuard()
  // Clicking unlock stores the pending offer, hides overlay and asks auth.
  h.controller.handleOverlayUnlock({ sessionId })
  assert.equal(h.vault.unlockRequests, 1)
  assert.equal(h.overlay.visible, false)
  // Auth closes without unlocking -> nothing happens.
  h.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h.overlay.visible, false)
  // Re-open and unlock with a matching entry -> suggestions appear.
  await h.focus()
  const sid2 = h.state().sessionId
  h.passGuard()
  h.controller.handleOverlayUnlock({ sessionId: sid2 })
  assert.equal(h.vault.unlockRequests, 2)
  h.vault.locked = false
  h.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h.state()?.mode, 'suggestions')
  assert.equal(h.state().items[0].username, 'alice')
  assert.equal(h.state().guardMs, VAULT_OVERLAY_CLICK_GUARD_MS)

  // No matching entry: brief "No saved login for this site" notice, auto-hides.
  const h2 = makeHarness()
  h2.vault.locked = true
  await h2.focus()
  h2.passGuard()
  h2.controller.handleOverlayUnlock({ sessionId: h2.state().sessionId })
  h2.vault.locked = false
  h2.vault.matches = []
  h2.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h2.state()?.mode, 'notice')
  assert.equal(h2.state().text, 'No saved login for this site')
  assert.equal(h2.state().host, 'example.com')
  h2.clock.advance(VAULT_NOTICE_MS)
  await flush()
  assert.equal(h2.overlay.visible, false)
})

test('controller forgets an unlock offer on expiry, field change, blur or lock and defers when hidden', async () => {
  // Expired pending offer (> 5 min).
  const h = makeHarness()
  h.vault.locked = true
  await h.focus()
  h.passGuard()
  h.controller.handleOverlayUnlock({ sessionId: h.state().sessionId })
  h.clock.advance(VAULT_UNLOCK_PENDING_MS + 1)
  h.vault.locked = false
  h.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h.overlay.visible, false)

  // Field mismatch (blur) -> forgets.
  const h2 = makeHarness()
  h2.vault.locked = true
  await h2.focus()
  h2.passGuard()
  h2.controller.handleOverlayUnlock({ sessionId: h2.state().sessionId })
  await h2.blur()
  h2.vault.locked = false
  h2.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h2.overlay.visible, false)

  // Lock while auth open -> forgets and never re-shows.
  const h3 = makeHarness()
  h3.vault.locked = true
  await h3.focus()
  h3.passGuard()
  h3.controller.handleOverlayUnlock({ sessionId: h3.state().sessionId })
  h3.controller.notifyVaultLocked()
  h3.vault.locked = false
  h3.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h3.overlay.visible, false)

  // Blurred/minimized main window when auth closes -> deferred until focus/restore.
  const h4 = makeHarness()
  h4.vault.locked = true
  await h4.focus()
  h4.passGuard()
  h4.controller.handleOverlayUnlock({ sessionId: h4.state().sessionId })
  h4.vault.locked = false
  h4.controller.notifyMainWindowBlur()
  h4.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h4.overlay.visible, false)
  h4.controller.notifyMainWindowFocus()
  await flush()
  assert.equal(h4.state()?.mode, 'suggestions')

  // Deferred unlock that misses its deadline is forgotten.
  const h5 = makeHarness()
  h5.vault.locked = true
  await h5.focus()
  h5.passGuard()
  h5.controller.handleOverlayUnlock({ sessionId: h5.state().sessionId })
  h5.vault.locked = false
  h5.controller.notifyMainWindowMinimized()
  h5.controller.onAuthWindowClosed()
  h5.clock.advance(VAULT_UNLOCK_PENDING_MS + 1)
  h5.controller.notifyMainWindowRestore()
  await flush()
  assert.equal(h5.overlay.visible, false)
})

test('controller keeps a pending unlock offer across the auth-window blur/focusout ordering', async () => {
  // Real Electron ordering: opening the modal auth window takes OS focus, so
  // the page fires focusout while the main window is blurred/unfocused. That
  // blur must not forget the pending unlock offer.
  const h = makeHarness()
  h.vault.locked = true
  await h.focus()
  h.passGuard()
  h.controller.handleOverlayUnlock({ sessionId: h.state().sessionId })
  h.vault.locked = false
  h.vault.matches = []
  h.controller.notifyMainWindowBlur()
  h.tabs.get('tab1').windowFocused = false
  await h.blur()
  h.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h.overlay.visible, false)
  h.tabs.get('tab1').windowFocused = true
  h.controller.notifyMainWindowFocus()
  await flush()
  assert.equal(h.state()?.mode, 'notice')
  assert.equal(h.state().text, 'No saved login for this site')

  // Same ordering with a matching entry -> suggestions appear after focus.
  const h2 = makeHarness()
  h2.vault.locked = true
  await h2.focus()
  h2.passGuard()
  h2.controller.handleOverlayUnlock({ sessionId: h2.state().sessionId })
  h2.vault.locked = false
  h2.controller.notifyMainWindowBlur()
  h2.tabs.get('tab1').windowFocused = false
  await h2.blur()
  h2.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h2.overlay.visible, false)
  h2.tabs.get('tab1').windowFocused = true
  h2.controller.notifyMainWindowFocus()
  await flush()
  assert.equal(h2.state()?.mode, 'suggestions')
  assert.equal(h2.state().items[0].username, 'alice')

  // A genuine in-window blur after the auth window closes still forgets.
  const h3 = makeHarness()
  h3.vault.locked = true
  await h3.focus()
  h3.passGuard()
  h3.controller.handleOverlayUnlock({ sessionId: h3.state().sessionId })
  h3.vault.locked = false
  h3.controller.notifyMainWindowBlur()
  h3.tabs.get('tab1').windowFocused = false
  await h3.blur()
  h3.tabs.get('tab1').windowFocused = true
  h3.controller.notifyMainWindowFocus()
  await h3.blur()
  h3.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h3.overlay.visible, false)
  assert.equal(h3.state(), null)

  // A queued page blur arriving while the post-unlock resolution is in
  // flight must not cancel the unlock notice/suggestions.
  const h4 = makeHarness()
  h4.vault.locked = true
  await h4.focus()
  h4.passGuard()
  h4.controller.handleOverlayUnlock({ sessionId: h4.state().sessionId })
  h4.vault.locked = false
  h4.vault.matches = []
  h4.controller.notifyMainWindowBlur()
  h4.tabs.get('tab1').windowFocused = false
  await h4.blur()
  h4.controller.onAuthWindowClosed()
  await flush()
  let release
  h4.vault.matchesGate = new Promise((resolve) => {
    release = resolve
  })
  h4.tabs.get('tab1').windowFocused = true
  h4.controller.notifyMainWindowFocus()
  await h4.blur()
  assert.equal(h4.overlay.visible, false)
  release()
  h4.vault.matchesGate = null
  await flush()
  assert.equal(h4.state()?.mode, 'notice')
  assert.equal(h4.state().text, 'No saved login for this site')
  h4.clock.advance(VAULT_NOTICE_MS)
  await flush()
  assert.equal(h4.overlay.visible, false)
})


test('controller keeps the no-login notice when the page field refocuses after the auth window closes', async () => {
  // Real ordering: closing the modal auth window returns focus to the main
  // window and Chromium fires focusin again on the still-focused page field.
  // That refocus must not clear the unlock no-login notice just shown.
  const h = makeHarness()
  h.vault.locked = true
  await h.focus()
  h.passGuard()
  h.controller.handleOverlayUnlock({ sessionId: h.state().sessionId })
  h.vault.locked = false
  h.vault.matches = []
  h.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h.state()?.mode, 'notice')
  const before = h.state()
  await h.focus()
  assert.equal(h.overlay.visible, true)
  assert.equal(h.state()?.mode, 'notice')
  assert.equal(h.state().text, 'No saved login for this site')
  assert.equal(h.state().host, 'example.com')
  assert.equal(h.state().durationMs, before.durationMs)
  // Same for the deferred path (notice appears on window focus, then the
  // queued page focusin arrives).
  const h2 = makeHarness()
  h2.vault.locked = true
  await h2.focus()
  h2.passGuard()
  h2.controller.handleOverlayUnlock({ sessionId: h2.state().sessionId })
  h2.vault.locked = false
  h2.vault.matches = []
  h2.controller.notifyMainWindowBlur()
  h2.tabs.get('tab1').windowFocused = false
  await h2.blur()
  h2.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h2.overlay.visible, false)
  h2.tabs.get('tab1').windowFocused = true
  h2.controller.notifyMainWindowFocus()
  await flush()
  assert.equal(h2.state()?.mode, 'notice')
  await h2.focus()
  assert.equal(h2.state()?.mode, 'notice')
  assert.equal(h2.state().text, 'No saved login for this site')
  // And when the refocus arrives while the post-unlock match lookup is in
  // flight: completion must still show and keep the notice.
  const h3 = makeHarness()
  h3.vault.locked = true
  await h3.focus()
  h3.passGuard()
  h3.controller.handleOverlayUnlock({ sessionId: h3.state().sessionId })
  h3.vault.locked = false
  h3.vault.matches = []
  let release
  h3.vault.matchesGate = new Promise((resolve) => {
    release = resolve
  })
  h3.controller.onAuthWindowClosed()
  await h3.focus()
  release()
  h3.vault.matchesGate = null
  await flush()
  assert.equal(h3.state()?.mode, 'notice')
  assert.equal(h3.state().text, 'No saved login for this site')
  h3.clock.advance(VAULT_NOTICE_MS)
  await flush()
  assert.equal(h3.overlay.visible, false)

  // A refocus on a different field still clears the notice.
  const h4 = makeHarness()
  h4.vault.locked = true
  await h4.focus()
  h4.passGuard()
  h4.controller.handleOverlayUnlock({ sessionId: h4.state().sessionId })
  h4.vault.locked = false
  h4.vault.matches = []
  h4.controller.onAuthWindowClosed()
  await flush()
  assert.equal(h4.state()?.mode, 'notice')
  await h4.focus('ft-2', 'password')
  assert.equal(h4.overlay.visible, false)

  // The notice still auto-hides after its full duration once kept.
  const h5 = makeHarness()
  h5.vault.locked = true
  await h5.focus()
  h5.passGuard()
  h5.controller.handleOverlayUnlock({ sessionId: h5.state().sessionId })
  h5.vault.locked = false
  h5.vault.matches = []
  h5.controller.onAuthWindowClosed()
  await flush()
  await h5.focus()
  assert.equal(h5.state()?.mode, 'notice')
  h5.clock.advance(VAULT_NOTICE_MS)
  await flush()
  assert.equal(h5.overlay.visible, false)
})

test('controller hides suggestions on blur, Escape, scroll dismiss, tab switch and layout updates', async () => {
  const h = makeHarness()
  await h.focus()
  assert.equal(h.state().mode, 'suggestions')
  // Rect change repositions via update() and re-arms the guard/revision.
  h.passGuard()
  const beforeRevision = h.state().revision
  await h.rect({ x: 700, y: 560, width: 120, height: 24 })
  assert.equal(h.overlay.calls.at(-1).kind, 'update')
  const rectState = h.state()
  assert.ok(rectState.revision > beforeRevision)
  const bounds = h.overlay.current.bounds
  assert.ok(bounds.x + bounds.width <= 900)
  assert.ok(bounds.y + bounds.height <= 700)
  assert.ok(bounds.x >= 100 && bounds.y >= 100)
  // Guard re-armed by the move: immediate click ignored.
  h.controller.handleOverlayChoose({ sessionId: rectState.sessionId, key: rectState.items[0].key })
  await flush()
  assert.equal(h.engine.fills.length, 0)
  h.passGuard()
  // Escape dismiss suppresses until blur and hides.
  await h.dismissField()
  assert.equal(h.overlay.visible, false)
  // Refocusing the same field creates a fresh session (the page only reports a
  // new focus after a real blur).
  await h.focus()
  assert.equal(h.state().mode, 'suggestions')
  // Page suggest-dismiss (scroll/resize/blur) hides suggestions.
  h.controller.handlePageSuggestDismiss('tab1', 11, { reason: 'scroll' })
  await flush()
  assert.equal(h.overlay.visible, false)
  // Blur hides.
  await h.focus()
  await h.blur()
  assert.equal(h.overlay.visible, false)
  // Overlay dismiss intent (dismiss button / Escape in overlay) hides.
  await h.focus()
  h.passGuard()
  h.controller.handleOverlayDismiss({ sessionId: h.state().sessionId })
  await flush()
  assert.equal(h.overlay.visible, false)
  // Overlay dismiss with wrong session id does nothing.
  await h.focus()
  h.passGuard()
  h.controller.handleOverlayDismiss({ sessionId: 'wrong' })
  assert.equal(h.overlay.visible, true)
  // Tab switch hides and forgets.
  h.controller.notifyActiveTabChanged('tab2')
  assert.equal(h.overlay.visible, false)
  // Layout change while visible re-sends/updates position (layout callback).
  await h.focus()
  h.tabs.get('tab1').contentRect = { x: 150, y: 120, width: 700, height: 500 }
  h.controller.notifyLayoutChanged()
  assert.equal(h.overlay.calls.at(-1).kind, 'update')
  const moved = h.overlay.current.bounds
  assert.ok(moved.x >= 150 && moved.x + moved.width <= 850)
  // Main-window blur / minimize end the session.
  h.controller.notifyMainWindowBlur()
  assert.equal(h.overlay.visible, false)
  h.controller.notifyMainWindowFocus()
  assert.equal(h.overlay.visible, false)
  h.vault.locked = true
  await h.focus()
  assert.equal(h.state().mode, 'locked')
  assert.equal(h.overlay.visible, true)
  h.vault.locked = false
  h.controller.notifyMainWindowMinimized()
  assert.equal(h.overlay.visible, false)
  h.controller.notifyMainWindowRestore()
  assert.equal(h.overlay.visible, false)
})

test('controller captures logins only when unlocked, allowed and complete; identical saves stay silent', async () => {
  // Locked vault captures nothing.
  const h = makeHarness()
  h.vault.locked = true
  await h.capture()
  h.vault.locked = false
  await h.completeByNavigate()
  assert.equal(h.vault.classifyCalls.length, 0)
  // Never-saved origin captures nothing.
  const h2 = makeHarness()
  h2.vault.never = ['https://example.com']
  await h2.capture()
  await h2.completeByNavigate()
  assert.equal(h2.vault.classifyCalls.length, 0)
  // Pending capture is dropped after the 10 s pending timeout.
  const h3 = makeHarness()
  await h3.capture()
  h3.clock.advance(VAULT_CAPTURE_PENDING_MS + 1)
  await h3.completeByNavigate()
  assert.equal(h3.vault.classifyCalls.length, 0)
  // Pending capture survives navigation START; full commit classifies and clears form-gone watcher (preload).
  const h4 = makeHarness()
  await h4.capture()
  h4.controller.notifyNavigationStart('tab1', 11, 'https://example.com/home')
  await h4.completeByNavigate()
  assert.equal(h4.vault.classifyCalls.length, 1)
  assert.equal(h4.vault.classifyCalls[0].origin, 'https://example.com')
  assert.equal(h4.vault.classifyCalls[0].username, 'alice')
  assert.equal(h4.vault.classifyCalls[0].snapshot, 'pw-captured')
  const buf = h4.vault.classifyCalls[0].buf
  assert.equal(h4.state().mode, 'prompt')
  // Identical login: no prompt, buffer zeroized.
  const h5 = makeHarness()
  h5.vault.classifyDecision = 'identical'
  await h5.capture()
  await h5.completeByNavigate()
  assert.equal(h5.vault.classifyCalls.length, 1)
  assert.equal(isZeroized(h5.vault.classifyCalls[0].buf), true)
  await h5.passGuard()
  assert.equal(h5.overlay.visible, false)
  // Non-HTTPS full navigation drops the pending capture.
  const h6 = makeHarness()
  await h6.capture()
  await h6.completeByNavigate('tab1', 11, 'http://example.com/home')
  assert.equal(h6.vault.classifyCalls.length, 0)
  // Interstitial commit drops the pending capture.
  const h7 = makeHarness()
  await h7.capture()
  h7.tabs.get('tab1').hasInterstitial = true
  await h7.completeByNavigate()
  assert.equal(h7.vault.classifyCalls.length, 0)
  h7.tabs.get('tab1').hasInterstitial = false
  // Hard 60 s cap drops even a visible prompt (unless already answered).
  const h8 = makeHarness()
  await h8.prompt('save')
  const promptBuf = h8.vault.classifyCalls[0].buf
  h8.clock.advance(VAULT_CAPTURE_HARD_MS)
  await flush()
  assert.equal(h8.overlay.visible, false)
  assert.equal(isZeroized(promptBuf), true)
  h8.controller.handleOverlayPromptResponse({ promptId: 'stale', choice: 'save' })
  await flush()
  assert.equal(h8.vault.commitCalls.length, 0)
})

test('controller completes two-step logins via form-gone and in-page path changes only with matching tokens', async () => {
  // form-gone completes a pending capture for the same form token.
  const h = makeHarness()
  await h.capture('alice', 'pw-two-step', 'form-1')
  h.controller.handlePageLoginState('tab1', 11, { formToken: 'other', state: 'form-gone' })
  await flush()
  assert.equal(h.vault.classifyCalls.length, 0)
  h.controller.handlePageLoginState('tab1', 999, { formToken: 'form-1', state: 'form-gone' })
  await flush()
  assert.equal(h.vault.classifyCalls.length, 0)
  h.controller.handlePageLoginState('tab1', 11, { formToken: 'form-1', state: 'form-gone' })
  await flush()
  assert.equal(h.vault.classifyCalls.length, 1)
  assert.equal(h.state().mode, 'prompt')
  // form-gone with a changed origin drops the capture.
  const h2 = makeHarness()
  await h2.capture()
  h2.tabs.get('tab1').topUrl = 'https://other.example/login'
  h2.controller.handlePageLoginState('tab1', 11, { formToken: 'form-1', state: 'form-gone' })
  await flush()
  assert.equal(h2.vault.classifyCalls.length, 0)
  // In-page path/query change completes a pending capture; hash-only does not.
  const h3 = makeHarness()
  await h3.capture()
  h3.controller.notifyNavigationCommit('tab1', 11, 'https://example.com/login#x', true, false)
  await flush()
  assert.equal(h3.vault.classifyCalls.length, 0)
  h3.controller.notifyNavigationCommit('tab1', 11, 'https://example.com/login?step=2', true, true)
  await flush()
  assert.equal(h3.vault.classifyCalls.length, 1)
  // In-page navigation hides suggestions and clears notice.
  const h4 = makeHarness()
  await h4.focus()
  assert.equal(h4.state().mode, 'suggestions')
  h4.tabs.get('tab1').topUrl = 'https://example.com/account'
  h4.controller.notifyNavigationCommit('tab1', 11, 'https://example.com/account', true, true)
  await flush()
  assert.equal(h4.overlay.visible, false)
})

test('controller prompt Save/Update commit through main, zeroize, and errors show a notice', async () => {
  // Save flow.
  const h = makeHarness()
  await h.prompt('save')
  const prompt = h.state()
  assert.equal(prompt.kind, 'save')
  assert.equal(prompt.host, 'example.com')
  assert.equal(prompt.username, 'alice')
  assert.equal(JSON.stringify(prompt).includes('pw-captured'), false)
  const classifyBuf = h.vault.classifyCalls[0].buf
  h.controller.handleOverlayPromptResponse({ promptId: prompt.promptId, choice: 'save' })
  await flush()
  assert.equal(h.vault.commitCalls.length, 1)
  assert.equal(h.vault.commitCalls[0].origin, 'https://example.com')
  assert.equal(h.vault.commitCalls[0].username, 'alice')
  assert.equal(h.vault.commitCalls[0].snapshot, 'pw-captured')
  assert.equal(isZeroized(classifyBuf), true)
  assert.equal(h.overlay.visible, false)

  // Update flow.
  const h2 = makeHarness()
  await h2.prompt('update')
  assert.equal(h2.state().kind, 'update')
  h2.controller.handleOverlayPromptResponse({ promptId: h2.state().promptId, choice: 'update' })
  await flush()
  assert.equal(h2.vault.commitCalls.length, 1)
  assert.equal(h2.vault.commitCalls[0].origin, 'https://example.com')
  assert.equal(isZeroized(h2.vault.classifyCalls[0].buf), true)
  assert.equal(h2.overlay.visible, false)

  // Commit failure -> "Couldn't save password" notice, buffer zeroized.
  const h3 = makeHarness()
  await h3.prompt('save')
  h3.vault.commitResult = { ok: false, error: 'io-error' }
  h3.controller.handleOverlayPromptResponse({ promptId: h3.state().promptId, choice: 'save' })
  await flush()
  assert.equal(h3.state()?.mode, 'notice')
  assert.equal(h3.state().text, "Couldn't save password")
  assert.equal(isZeroized(h3.vault.classifyCalls[0].buf), true)
  h3.clock.advance(VAULT_NOTICE_MS)
  await flush()
  assert.equal(h3.overlay.visible, false)

  // Classification failure drops silently.
  const h4 = makeHarness()
  h4.vault.classifyDecision = 'save'
  const originalClassify = h4.vault.classifyCalls
  h4.vault.commitResult = null
  h4.vault.locked = false
  // locked before promise settle -> drop without prompt
  await h4.capture()
  h4.tabs.get('tab1').topUrl = 'https://example.com/home'
  h4.vault.classifyGate = new Promise(() => {})
  h4.controller.notifyNavigationCommit('tab1', 11, 'https://example.com/home', false, true)
  await flush()
  h4.vault.locked = true
  await flush()
  assert.equal(h4.overlay.visible, false)
})

test('controller prompt choices Not now / Never / Dismiss zeroize; Never records the origin', async () => {
  for (const choice of ['not-now', 'dismiss']) {
    const h = makeHarness()
    await h.prompt('save')
    const buf = h.vault.classifyCalls[0].buf
    const prompt = h.state()
    h.controller.handleOverlayPromptResponse({ promptId: prompt.promptId, choice })
    await flush()
    assert.equal(h.vault.commitCalls.length, 0)
    assert.equal(h.vault.addNeverCalls.length, 0)
    assert.equal(h.overlay.visible, false)
    assert.equal(isZeroized(buf), true)
    h.controller.handleOverlayPromptResponse({ promptId: prompt.promptId, choice: 'save' })
    await flush()
    assert.equal(h.vault.commitCalls.length, 0)
  }
  const h = makeHarness()
  await h.prompt('save')
  const buf = h.vault.classifyCalls[0].buf
  h.controller.handleOverlayPromptResponse({ promptId: h.state().promptId, choice: 'never' })
  await flush()
  assert.deepEqual(h.vault.addNeverCalls, ['https://example.com'])
  assert.equal(h.vault.commitCalls.length, 0)
  assert.equal(h.overlay.visible, false)
  assert.equal(isZeroized(buf), true)
  // Add-never failures still zeroize and stop prompting.
  const h2 = makeHarness()
  await h2.prompt('save')
  h2.vault.neverFail = true
  h2.controller.handleOverlayPromptResponse({ promptId: h2.state().promptId, choice: 'never' })
  await flush()
  assert.equal(h2.overlay.visible, false)
  assert.equal(isZeroized(h2.vault.classifyCalls[0].buf), true)
  // A locked vault drops an in-flight prompt response without committing.
  const h3 = makeHarness()
  await h3.prompt('save')
  h3.vault.locked = true
  h3.controller.handleOverlayPromptResponse({ promptId: h3.state().promptId, choice: 'save' })
  await flush()
  assert.equal(h3.vault.commitCalls.length, 0)
  assert.equal(isZeroized(h3.vault.classifyCalls[0].buf), true)
})

test('controller prompt survives blur/restore and vault changes, but is dropped on lock/navigation/close', async () => {
  // Blur hides prompt but keeps capture; focus re-shows it with a new revision.
  const h = makeHarness()
  await h.prompt('save')
  const promptId = h.state().promptId
  const revision = h.state().revision
  h.controller.notifyMainWindowBlur()
  assert.equal(h.overlay.visible, false)
  h.vault.locked = false
  h.controller.notifyMainWindowFocus()
  await flush()
  assert.equal(h.state()?.mode, 'prompt')
  assert.equal(h.state().promptId, promptId)
  assert.ok(h.state().revision > revision)
  // Vault change keeps the prompt visible.
  h.passGuard()
  h.controller.notifyVaultChanged()
  await flush()
  assert.equal(h.state()?.mode, 'prompt')
  // Navigation start drops the prompting capture and zeroizes.
  const buf = h.vault.classifyCalls[0].buf
  h.controller.notifyNavigationStart('tab1', 11, 'https://example.com/elsewhere')
  await flush()
  assert.equal(h.overlay.visible, false)
  assert.equal(isZeroized(buf), true)
  h.controller.handleOverlayPromptResponse({ promptId, choice: 'save' })
  await flush()
  assert.equal(h.vault.commitCalls.length, 0)

  // Lock drops prompt and zeroizes.
  const h2 = makeHarness()
  await h2.prompt('save')
  const buf2 = h2.vault.classifyCalls[0].buf
  h2.vault.locked = true
  h2.controller.notifyVaultLocked()
  await flush()
  assert.equal(h2.overlay.visible, false)
  assert.equal(isZeroized(buf2), true)

  // Tab close drops that tab's prompt and zeroizes.
  const h3 = makeHarness()
  await h3.prompt('save')
  const buf3 = h3.vault.classifyCalls[0].buf
  h3.controller.notifyTabClosed('tab1')
  await flush()
  assert.equal(h3.overlay.visible, false)
  assert.equal(isZeroized(buf3), true)

  // Main-window close drops prompt and zeroizes.
  const h4 = makeHarness()
  await h4.prompt('save')
  const buf4 = h4.vault.classifyCalls[0].buf
  h4.controller.notifyMainWindowClosed()
  await flush()
  assert.equal(h4.overlay.visible, false)
  assert.equal(isZeroized(buf4), true)

  // A newer capture replaces an older active prompt (older capture zeroized).
  const h5 = makeHarness()
  await h5.prompt('save')
  const oldBuf = h5.vault.classifyCalls[0].buf
  h5.vault.classifyDecision = 'update'
  await h5.capture('bob', 'pw-second', 'form-2')
  assert.equal(isZeroized(oldBuf), true)
  h5.controller.notifyNavigationCommit('tab1', 11, 'https://example.com/home', false, true)
  await flush()
  assert.equal(h5.state()?.mode, 'prompt')
  assert.equal(h5.state().kind, 'update')
  assert.equal(h5.state().username, 'bob')
})

test('controller destroy zeroizes every capture, hides the overlay and ignores later messages', async () => {
  const h = makeHarness()
  await h.prompt('save')
  const buf = h.vault.classifyCalls[0].buf
  const promptId = h.state().promptId
  h.controller.destroy()
  assert.equal(h.overlay.visible, false)
  assert.equal(isZeroized(buf), true)
  h.clock.advance(1000)
  h.controller.handleOverlayPromptResponse({ promptId, choice: 'save' })
  await flush()
  assert.equal(h.vault.commitCalls.length, 0)
  await h.focus()
  assert.equal(h.overlay.visible, false)
  // Pending capture zeroizes on destroy even before classification.
  const h2 = makeHarness()
  let classifyGateRelease
  h2.vault.classifyGate = new Promise((resolve) => {
    classifyGateRelease = resolve
  })
  h2.vault.classifyGate = null
  await h2.capture()
  h2.tabs.get('tab1').topUrl = 'https://example.com/home'
  // Keep classify pending with a deferred gate so destroy happens mid-classify.
  let releaseClassify
  h2.vault.classifyGate = new Promise((resolve) => {
    releaseClassify = resolve
  })
  h2.controller.notifyNavigationCommit('tab1', 11, 'https://example.com/home', false, true)
  await flush()
  assert.equal(h2.vault.classifyCalls.length, 1)
  const pendingBuf = h2.vault.classifyCalls[0].buf
  h2.controller.destroy()
  assert.equal(isZeroized(pendingBuf), true)
  releaseClassify()
  await flush()
  assert.equal(h2.overlay.visible, false)
})

test('controller clamps the overlay anchor and reuses unchanged state without re-showing', async () => {
  const h = makeHarness()
  await h.focus()
  assert.equal(h.overlay.calls.length, 1)
  const sid = h.state().sessionId
  // First rect anchors the overlay with an update; repeating it is absorbed.
  await h.rect({ x: 0, y: 0, width: 200, height: 24 })
  assert.equal(h.overlay.calls.length, 2)
  assert.equal(h.overlay.calls[1].kind, 'update')
  await h.rect({ x: 0, y: 0, width: 200, height: 24 })
  assert.equal(h.overlay.calls.length, 2)
  assert.equal(h.overlay.calls[0].state.mode, 'suggestions')
  assert.equal(h.overlay.calls[0].state.sessionId, sid)
  // Overflowing field rect is clamped inside content bounds (never over chrome).
  await h.rect({ x: 2000, y: 2000, width: 300, height: 40 })
  const bounds = h.overlay.current.bounds
  assert.ok(bounds.x >= 100 && bounds.y >= 100)
  assert.ok(bounds.x + bounds.width <= 900)
  assert.ok(bounds.y + bounds.height <= 700)
  // Overlay errors thrown by the window port never break controller state.
  const h2 = makeHarness()
  h2.overlay.show = () => {
    throw new Error('boom')
  }
  h2.controller.handlePageField('tab1', 11, { action: 'focus', kind: 'username', fieldToken: 'ft' })
  await flush()
  assert.equal(h2.state(), null)
})
