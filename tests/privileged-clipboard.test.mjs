// Fix 1: privileged windows must never read the system clipboard. Covers the
// per-session permission handlers installed for privileged views, Space-session
// isolation, and the strict Case Card payload validator used by the
// main-mediated card paste IPC.
import test from 'node:test'
import assert from 'node:assert/strict'
import { IPC_ROLE_POLICIES } from '../src/main/ipcPolicies.ts'
import {
  hardenPrivilegedWebContents,
  hardenVaultAuthWebContents,
  hardenVaultOverlayWebContents
} from '../src/main/navigationGuard.ts'
import {
  isManagedSession,
  markManagedSession,
  installPrivilegedPermissionHandlers
} from '../src/main/privilegedPermissions.ts'
import {
  CASE_LIMITS,
  parseStrictCaseCardClipboard
} from '../src/shared/caseFiles.ts'

function makeSession(initial = {}) {
  const state = {
    check: initial.check ?? null,
    request: initial.request ?? null,
    checkSets: 0,
    requestSets: 0
  }
  const ses = {
    state,
    checkSets: () => state.checkSets,
    requestSets: () => state.requestSets,
    setPermissionCheckHandler(handler) {
      state.check = handler
      state.checkSets++
    },
    setPermissionRequestHandler(handler) {
      state.request = handler
      state.requestSets++
    }
  }
  return ses
}

function requestDecision(session, permission) {
  let decided = null
  session.state.request({}, permission, (allowed) => {
    decided = allowed
  })
  return decided
}

function checkDecision(session, permission) {
  return session.state.check({}, permission, 'file://', {})
}

function makeWebContents(session) {
  const listeners = new Map()
  const wc = {
    id: Math.floor(Math.random() * 1e9) + 1,
    session,
    on(event, fn) {
      listeners.set(event, fn)
    },
    once(event, fn) {
      listeners.set(event, fn)
    },
    isDestroyed: () => false,
    setWindowOpenHandler: () => undefined
  }
  return wc
}

const CLIPBOARD_READ_PERMS = ['clipboard-read', 'deprecated-sync-clipboard-read']

test('privileged views deny clipboard reads in check and request handlers', () => {
  const session = makeSession()
  hardenPrivilegedWebContents(makeWebContents(session), {
    role: 'shell',
    isAllowedUrl: () => true
  })
  assert.equal(typeof session.state.check, 'function')
  assert.equal(typeof session.state.request, 'function')
  for (const permission of CLIPBOARD_READ_PERMS) {
    assert.equal(checkDecision(session, permission), false, permission)
    assert.equal(requestDecision(session, permission), false, permission)
  }
  // Clipboard writes used by the shell (Case Files copy, Theme Studio) still work.
  for (const permission of ['clipboard-sanitized-write', 'notifications', 'media']) {
    assert.equal(checkDecision(session, permission), true, permission)
    assert.equal(requestDecision(session, permission), true, permission)
  }
})

test('auth and overlay windows deny clipboard reads', () => {
  for (const harden of [hardenVaultAuthWebContents, hardenVaultOverlayWebContents]) {
    const session = makeSession()
    harden(makeWebContents(session), { isAllowedUrl: () => true })
    assert.equal(typeof session.state.check, 'function')
    assert.equal(typeof session.state.request, 'function')
    for (const permission of CLIPBOARD_READ_PERMS) {
      assert.equal(checkDecision(session, permission), false, permission)
      assert.equal(requestDecision(session, permission), false, permission)
    }
  }
})

test('hardenPrivilegedWebContents can request deny-all permissions directly', () => {
  const session = makeSession()
  hardenPrivilegedWebContents(makeWebContents(session), {
    role: 'vault-overlay',
    isAllowedUrl: () => true,
    denyAllPermissions: true
  })
  for (const permission of ['clipboard-read', 'clipboard-sanitized-write', 'notifications']) {
    assert.equal(checkDecision(session, permission), false, permission)
    assert.equal(requestDecision(session, permission), false, permission)
  }
})

test('Space sessions managed by permissionManager are never overridden', () => {
  const calls = []
  const session = makeSession({
    check: () => {
      calls.push('check')
      return true
    },
    request: (_wc, _permission, cb) => {
      calls.push('request')
      cb(true)
    }
  })
  markManagedSession(session)
  assert.equal(isManagedSession(session), true)
  installPrivilegedPermissionHandlers(session, 'clipboard')
  installPrivilegedPermissionHandlers(session, 'all')
  assert.equal(session.state.checkSets, 0)
  assert.equal(session.state.requestSets, 0)
  const wc = makeWebContents(session)
  hardenPrivilegedWebContents(wc, { role: 'extension-popup', isAllowedUrl: () => true })
  assert.equal(session.state.checkSets, 0)
  assert.equal(session.state.requestSets, 0)
  assert.equal(checkDecision(session, 'clipboard-read'), true)
  assert.equal(requestDecision(session, 'clipboard-read'), true)
  assert.deepEqual(calls, ['check', 'request'])
})

test('privileged permission handlers upgrade clipboard-only to deny-all', () => {
  const session = makeSession()
  installPrivilegedPermissionHandlers(session, 'clipboard')
  assert.equal(checkDecision(session, 'clipboard-read'), false)
  assert.equal(checkDecision(session, 'notifications'), true)
  installPrivilegedPermissionHandlers(session, 'all')
  assert.equal(checkDecision(session, 'notifications'), false)
  assert.equal(requestDecision(session, 'notifications'), false)
  // Downgrading after deny-all must not weaken the handlers.
  installPrivilegedPermissionHandlers(session, 'clipboard')
  assert.equal(checkDecision(session, 'notifications'), false)
  assert.equal(requestDecision(session, 'notifications'), false)
})

test('missing session is tolerated by the hardening helper', () => {
  installPrivilegedPermissionHandlers(null, 'clipboard')
  const wc = {
    id: 999999,
    on() {},
    once() {},
    isDestroyed: () => false,
    setWindowOpenHandler: () => undefined
  }
  assert.doesNotThrow(() =>
    hardenPrivilegedWebContents(wc, { role: 'shell', isAllowedUrl: () => true })
  )
})

test('the Case Card clipboard channel is shell-only and no clipboard-read IPC exists', () => {
  assert.equal('lenore:read-case-card' in IPC_ROLE_POLICIES, true)
  assert.deepEqual([...IPC_ROLE_POLICIES['lenore:read-case-card']], ['shell'])
  for (const [channel, roles] of Object.entries(IPC_ROLE_POLICIES)) {
    if (channel === 'lenore:read-case-card') continue
    assert.equal(/clipboard/i.test(channel), false, 'unexpected clipboard channel: ' + channel)
    if (/read.*clipboard|clipboard.*read|paste/i.test(channel)) {
      assert.fail('unexpected clipboard-reading channel: ' + channel)
    }
    assert.equal(roles.includes('unknown'), false, channel)
  }
})

function makeCard(overrides = {}) {
  return {
    id: 'c-card-1',
    type: 'link',
    title: 'Example',
    content: 'https://example.com/',
    x: 120,
    y: 90,
    rot: 2,
    priority: 'medium',
    ...overrides
  }
}

function payload(card, extraTop = {}) {
  return JSON.stringify({ lenoreCaseCard: card, ...extraTop })
}

test('strict Case Card validator accepts exact card payloads and returns canonical JSON', () => {
  const card = makeCard()
  const raw = payload(card)
  const canonical = parseStrictCaseCardClipboard(raw)
  assert.equal(typeof canonical, 'string')
  assert.deepEqual(JSON.parse(canonical), { lenoreCaseCard: card })
  assert.equal(canonical, JSON.stringify({ lenoreCaseCard: card }))

  for (const type of ['sticky', 'note', 'link', 'webpage', 'image', 'pdf', 'capture']) {
    const base = makeCard({
      type,
      content: type === 'capture' ? '' : type === 'image' ? 'https://example.com/a.png' : type === 'link' || type === 'webpage' ? 'https://example.com/' : 'body text'
    })
    if (type === 'capture') {
      base.url = 'https://example.com/'
      base.lastCapturedAt = 1700000000000
      base.refreshIntervalSec = 0
    }
    const out = parseStrictCaseCardClipboard(payload(base))
    assert.equal(typeof out, 'string', 'type should be accepted: ' + type)
  }
  const note = makeCard({ type: 'note', content: 'hello', expanded: true })
  assert.equal(typeof parseStrictCaseCardClipboard(payload(note)), 'string')
  const image = makeCard({
    type: 'image',
    content: 'https://example.com/a.png',
    assetId: 'asset_1234',
    assetName: 'photo.png',
    assetMime: 'image/png'
  })
  assert.equal(typeof parseStrictCaseCardClipboard(payload(image)), 'string')
})

test('strict Case Card validator rejects bare URLs, junk, extra fields and malformed shapes', () => {
  const bad = [
    '',
    '   ',
    'https://example.com/',
    'just some text',
    '{broken json',
    '[]',
    'null',
    JSON.stringify({ lenoreCaseCard: makeCard(), extra: true }),
    JSON.stringify({ lenoreCaseCard: makeCard(), lenoreCaseCard2: null }),
    JSON.stringify({ card: makeCard() }),
    JSON.stringify(makeCard()),
    JSON.stringify({ lenoreCaseCard: [] }),
    JSON.stringify({ lenoreCaseCard: 'sticky' }),
    payload({ ...makeCard(), unknownField: 'x' }),
    payload({ ...makeCard(), id: '' }),
    payload({ ...makeCard(), id: 'x'.repeat(81) }),
    payload({ ...makeCard(), id: '  c-card-1  ' }),
    payload({ ...makeCard(), id: 42 }),
    payload({ ...makeCard(), type: 'evil' }),
    payload({ ...makeCard(), priority: 'urgent' }),
    payload({ ...makeCard(), title: 5 }),
    payload({ ...makeCard(), title: 't'.repeat(CASE_LIMITS.cardTitleLength + 1) }),
    payload({ ...makeCard(), content: 5 }),
    payload({ ...makeCard(), content: 'c'.repeat(CASE_LIMITS.cardContentLength + 1) }),
    payload({ ...makeCard(), x: '10' }),
    payload({ ...makeCard(), x: 100001 }),
    payload({ ...makeCard(), y: -100001 }),
    payload({ ...makeCard(), rot: 12.1 }),
    payload({ ...makeCard(), rot: -12.1 }),
    payload({ ...makeCard({ type: 'sticky', content: 'x', expanded: true }) }),
    payload({ ...makeCard({ type: 'link', expanded: true }) }),
    payload({ ...makeCard({ type: 'link', content: 'javascript:alert(1)' }) }),
    payload({ ...makeCard({ type: 'image', content: 'file:///etc/passwd' }) }),
    payload({ ...makeCard({ type: 'capture', content: 'not empty' }) }),
    payload({ ...makeCard({ type: 'sticky', assetId: 'asset_1234' }) }),
    payload({ ...makeCard({ type: 'image', content: 'https://example.com/a.png', assetId: 'bad id' }) }),
    payload({ ...makeCard({ type: 'image', content: 'https://example.com/a.png', assetId: 'asset_1234', assetName: 4 }) }),
    payload({ ...makeCard({ type: 'image', content: 'https://example.com/a.png', assetId: 'asset_1234', assetDataUrl: 'https://example.com/a.png' }) }),
    payload({ ...makeCard({ type: 'capture', content: '', url: 'javascript:alert(1)' }) }),
    payload({ ...makeCard({ type: 'capture', content: '', url: 'https://example.com/', lastCapturedAt: -5 }) }),
    payload({ ...makeCard({ type: 'capture', content: '', url: 'https://example.com/', refreshIntervalSec: 7 }) }),
    payload({ ...makeCard({ type: 'sticky', url: 'https://example.com/' }) }),
    // Oversized payload even with otherwise-valid-looking wrapper
    JSON.stringify({ lenoreCaseCard: makeCard({ type: 'note', content: 'a'.repeat(24000) }) }),
    JSON.stringify({ lenoreCaseCard: makeCard(), pad: 'p'.repeat(30000) })
  ]
  for (const raw of bad) {
    assert.equal(parseStrictCaseCardClipboard(raw), null, 'should reject: ' + String(raw).slice(0, 120))
  }
  for (const value of [null, undefined, 5, {}, []]) {
    assert.equal(parseStrictCaseCardClipboard(value), null)
  }
})
