// Fix 3: the vault-auth window must deny every permission (same deny-all
// posture as the autofill overlay), not only clipboard reads.
import test from 'node:test'
import assert from 'node:assert/strict'
import { hardenVaultAuthWebContents } from '../src/main/navigationGuard.ts'

function makeSession() {
  const state = { check: null, request: null }
  return {
    state,
    setPermissionCheckHandler(handler) {
      state.check = handler
    },
    setPermissionRequestHandler(handler) {
      state.request = handler
    }
  }
}

function makeWebContents(session) {
  return {
    id: 4242,
    session,
    on() {},
    once() {},
    isDestroyed: () => false,
    setWindowOpenHandler: () => undefined
  }
}

test('vault-auth window denies every permission in check and request handlers', () => {
  const session = makeSession()
  hardenVaultAuthWebContents(makeWebContents(session), { isAllowedUrl: () => true })
  assert.equal(typeof session.state.check, 'function')
  assert.equal(typeof session.state.request, 'function')
  const permissions = [
    'clipboard-read',
    'deprecated-sync-clipboard-read',
    'clipboard-sanitized-write',
    'notifications',
    'media',
    'geolocation',
    'fullscreen',
    'pointerLock',
    'midi',
    'serial',
    'usb',
    'hid',
    'openExternal',
    'window-management',
    'unknown-future-permission'
  ]
  for (const permission of permissions) {
    assert.equal(session.state.check({}, permission, 'file://', {}), false, 'check ' + permission)
    let decided = null
    session.state.request({}, permission, (allowed) => {
      decided = allowed
    })
    assert.equal(decided, false, 'request ' + permission)
  }
})
