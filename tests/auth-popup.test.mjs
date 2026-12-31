// Page window.open policy: OAuth/Google sign-in/GIS popups must become native
// child windows (window.opener intact) instead of detached Lenore tabs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  isPopupWindowFeatures,
  parsePopupWindowBounds,
  planPageWindowOpen
} from '../src/main/windowOpenPolicy.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('isPopupWindowFeatures detects popup window features only', () => {
  for (const features of [
    'popup',
    'width=500,height=600',
    'left=10,top=20,width=500,height=600',
    'menubar=no,toolbar=no,location=yes,resizable=yes,scrollbars=yes,status=no',
    'POPUP=1',
    'screenX=100,screenY=100',
    ' titlebar=no '
  ]) {
    assert.equal(isPopupWindowFeatures(features), true, features)
  }
  for (const features of ['', '   ', undefined, null, 'noopener', 'noreferrer', 'noopener,noreferrer']) {
    assert.equal(isPopupWindowFeatures(features), false, String(features))
  }
})

test('parsePopupWindowBounds reads, defaults and clamps window features', () => {
  assert.deepEqual(parsePopupWindowBounds('width=520,height=680'), { width: 520, height: 680 })
  assert.deepEqual(parsePopupWindowBounds(''), { width: 500, height: 640 })
  assert.deepEqual(parsePopupWindowBounds(undefined), { width: 500, height: 640 })
  assert.deepEqual(parsePopupWindowBounds('width=10,height=99999'), { width: 320, height: 1100 })
  assert.deepEqual(parsePopupWindowBounds('width=5000,height=1'), { width: 1400, height: 320 })
  assert.deepEqual(parsePopupWindowBounds('left=120,top=80,width=500,height=600'), {
    width: 500,
    height: 600,
    x: 120,
    y: 80
  })
  assert.deepEqual(parsePopupWindowBounds('width=abc,left=nope'), { width: 500, height: 640 })
  assert.deepEqual(parsePopupWindowBounds('outerWidth=640,outerHeight=720,left=-50,top=20'), {
    width: 640,
    height: 720,
    x: -50,
    y: 20
  })
})

test('Google sign-in/OAuth/GIS window.open targets open as native popups even without features', () => {
  for (const url of [
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=x',
    'https://accounts.google.com/signin/oauth',
    'https://accounts.google.com/gsi/transform',
    'https://accounts.google.com/v3/signin/identifier',
    'https://myaccount.google.com/',
    'https://www.google.com/o/oauth2/v2/auth'
  ]) {
    const plan = planPageWindowOpen({ url, disposition: 'foreground-tab', features: '' })
    assert.equal(plan.kind, 'native-popup', url)
    assert.equal(plan.auth, true, url)
    assert.deepEqual(plan.bounds, { width: 500, height: 640 }, url)
  }
  const sized = planPageWindowOpen({
    url: 'https://accounts.google.com/gsi/transform',
    disposition: 'foreground-tab',
    features: 'width=420,height=560'
  })
  assert.equal(sized.kind, 'native-popup')
  assert.deepEqual(sized.bounds, { width: 420, height: 560 })
})

test('popup-window features / new-window disposition open as native popups for other URLs', () => {
  for (const details of [
    { url: 'https://claude.ai/oauth/authorize', disposition: 'foreground-tab', features: 'width=500,height=650' },
    { url: 'https://example.com/auth', disposition: 'new-window', features: '' },
    { url: 'about:blank', disposition: 'new-window', features: 'width=500,height=600' },
    { url: 'https://example.com/post', disposition: 'new-window', features: 'popup', postBody: { data: 'x' } }
  ]) {
    const plan = planPageWindowOpen(details)
    assert.equal(plan.kind, 'native-popup', details.url)
    assert.equal(plan.auth, false, details.url)
  }
})

test('ordinary tabs and hidden probes keep their existing routes', () => {
  const tabCases = [
    { url: 'https://example.com/page', disposition: 'foreground-tab', features: '' },
    { url: 'https://example.com/page', disposition: 'foreground-tab', features: 'noopener' },
    { url: 'https://claude.ai/oauth/authorize', disposition: 'foreground-tab', features: '' },
    { url: 'https://example.com/', disposition: undefined, features: undefined }
  ]
  for (const details of tabCases) {
    assert.equal(planPageWindowOpen(details).kind, 'tab', JSON.stringify(details))
  }
  const probeCases = [
    { url: 'https://example.com/post', disposition: 'foreground-tab', features: '', postBody: { data: 'x' } },
    { url: 'about:blank', disposition: 'foreground-tab', features: '' },
    { url: 'blob:https://example.com/123', disposition: 'foreground-tab', features: '' },
    { url: 'data:text/html,hi', disposition: 'foreground-tab', features: '' }
  ]
  for (const details of probeCases) {
    assert.equal(planPageWindowOpen(details).kind, 'hidden-probe', JSON.stringify(details))
  }
})

test('wiring: page views allow native popups in the Space session with sandboxed prefs', () => {
  const engine = read('../src/main/browserEngine.ts')
  // Both the tab view and the Peek view use the shared popup policy.
  assert.ok(engine.split('planPageWindowOpen(details)').length - 1 >= 3)
  assert.ok(engine.includes("this.pushPendingWindowOpen(wc.id, 'popup')"))
  assert.ok(engine.includes("if (kind === 'popup') this.setupPagePopupWindow(child, ses, partition)"))
  assert.ok(engine.includes("this.setupPagePopupWindow(nested, ses, partition)"))
  // Popup preload / sender role / session / sandbox hardening.
  const popupSetupAt = engine.indexOf('private setupPagePopupWindow(')
  const optionsAt = engine.indexOf('private pagePopupWindowOptions(')
  const probeOptionsAt = engine.indexOf('private hiddenWindowOpenProbeOptions(')
  assert.ok(popupSetupAt > 0 && optionsAt > 0 && probeOptionsAt > optionsAt)
  const setup = engine.slice(popupSetupAt, engine.indexOf('Native right-click menu for a page view', popupSetupAt))
  assert.ok(setup.includes("registerSenderRole(wc, 'page')"))
  assert.ok(setup.includes("this.pagePopupWindows.add(child)"))
  assert.ok(setup.includes("child.once('closed', forget)"))
  assert.ok(setup.includes('this.pagePopupWindowOptions(ses, plan.bounds)'))
  const options = engine.slice(optionsAt, probeOptionsAt)
  assert.ok(options.includes('session: ses'))
  assert.ok(options.includes('preload: this.googleSignInPreloadPath'))
  assert.ok(options.includes('contextIsolation: true'))
  assert.ok(options.includes('nodeIntegration: false'))
  assert.ok(options.includes('sandbox: true'))
  assert.ok(options.includes('show: true'))
  assert.ok(engine.includes('planPageWindowOpen,'))

  // No header modifier sets a restrictive Cross-Origin-Opener-Policy.
  const adblocker = read('../src/main/adblocker.ts')
  const hygiene = read('../src/main/headerHygiene.ts')
  const vapi = read('../extensions/ublock-origin/uBlock0.chromium/js/vapi.js')
  for (const src of [adblocker, hygiene, vapi, engine]) {
    assert.equal(/cross-origin-opener-policy/i.test(src), false)
  }
})
