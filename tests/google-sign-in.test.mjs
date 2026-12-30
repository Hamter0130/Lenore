// Google sign-in compatibility: narrow Chrome-branded UA-CH identity for the
// sign-in/OAuth hosts only, matching header + navigator.userAgentData values,
// and the fingerprint-guard carve-out. Run with: npm run test:unit.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import {
  applyGoogleSignInHeaders,
  buildGoogleSignInHints,
  googleSignInUboConfig,
  isGoogleSignInUrl
} from '../src/main/googleSignIn.ts'
import { buildChromeUserAgent } from '../src/main/userAgent.ts'
import { applyPrivacyHardeningHeaders } from '../src/main/headerHygiene.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')
const VERSION = '156.0.8078.109'

const COMPAT_SOURCE = (() => {
  const src = read('../src/preload/googleSignInCompat.ts')
  const start = src.indexOf('function installGoogleSignInCompat')
  const end = src.indexOf('\nexport function applyGoogleSignInCompatFromShieldConfig', start)
  assert.ok(start >= 0 && end > start, 'installGoogleSignInCompat present in googleSignInCompat.ts')
  return stripTypeScriptTypes(src.slice(start, end))
})()

function setupFakePage() {
  class NavigatorUAData {
    get brands() {
      return Object.freeze([
        Object.freeze({ brand: 'Not:A-Brand', version: '8' }),
        Object.freeze({ brand: 'Chromium', version: '156' })
      ])
    }
    get mobile() {
      return false
    }
    get platform() {
      return 'Windows'
    }
    getHighEntropyValues() {
      return Promise.resolve({
        brands: this.brands,
        fullVersionList: [
          { brand: 'Not:A-Brand', version: '8.0.0.0' },
          { brand: 'Chromium', version: VERSION }
        ],
        uaFullVersion: VERSION,
        platform: 'Windows',
        mobile: false
      })
    }
    toJSON() {
      return { brands: this.brands, mobile: false, platform: 'Windows' }
    }
  }
  const uad = new NavigatorUAData()
  const nav = { userAgentData: uad }
  const win = {}
  return { win, nav, NavigatorUAData }
}

test('isGoogleSignInUrl matches only Google sign-in and OAuth hosts', () => {
  for (const url of [
    'https://accounts.google.com/',
    'https://accounts.google.com/v3/signin/identifier?continue=https://myaccount.google.com',
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=x',
    'https://accounts.google.com/ServiceLogin?service=mail',
    'https://myaccount.google.com/',
    'https://myaccount.google.com/security',
    'https://google.com/o/oauth2/auth',
    'https://www.google.com/o/oauth2/v2/auth'
  ]) {
    assert.equal(isGoogleSignInUrl(url), true, url)
  }
  for (const url of [
    '',
    'not a url',
    'https://www.google.com/search?q=accounts.google.com',
    'https://google.com/search?q=oauth2',
    'https://google.com/o/oauth2evil',
    'https://accounts.google.com.evil.example/',
    'https://evil.example/?next=https://accounts.google.com/',
    'https://mail.google.com/',
    'https://chromewebstore.google.com/',
    'ftp://accounts.google.com/',
    'about:blank'
  ]) {
    assert.equal(isGoogleSignInUrl(url), false, url)
  }
})

test('Google hints carry a clean Google Chrome brand matching the reduced UA major', () => {
  const hints = buildGoogleSignInHints({ platform: 'win32', chromeVersion: VERSION })
  assert.equal(hints.major, '156')
  assert.equal(hints.fullVersion, VERSION)
  assert.equal(hints.platform, 'Windows')
  assert.equal(hints.mobile, false)
  assert.equal(hints.brands, '"Not:A-Brand";v="8", "Chromium";v="156", "Google Chrome";v="156"')
  assert.equal(
    hints.fullVersionList,
    '"Not:A-Brand";v="8.0.0.0", "Chromium";v="156.0.8078.109", "Google Chrome";v="156.0.8078.109"'
  )
  assert.ok(hints.brandList.some((b) => b.brand === 'Google Chrome' && b.version === '156'))
  assert.doesNotMatch(hints.brands, /Electron|Lenore/i)
  const mac = buildGoogleSignInHints({ platform: 'darwin', chromeVersion: VERSION })
  assert.equal(mac.platform, 'macOS')
  const linux = buildGoogleSignInHints({ platform: 'linux', chromeVersion: VERSION })
  assert.equal(linux.platform, 'Linux')
  const fallback = buildGoogleSignInHints({ platform: 'win32', chromeVersion: 'bogus' })
  assert.equal(fallback.major, '120')
  assert.equal(fallback.fullVersion, '120.0.0.0')
})

test('applyGoogleSignInHeaders rewrites Google sign-in requests and leaves other sites untouched', () => {
  const ua = buildChromeUserAgent({ platform: 'win32', chromeVersion: VERSION })
  const input = {
    'user-agent': 'Old-UA',
    'sec-ch-ua': '"Not:A-Brand";v="8", "Chromium";v="156"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-ch-ua-full-version-list': '"Chromium";v="156.0.8078.109"',
    'Sec-GPC': '1',
    DNT: '1',
    Accept: 'text/html'
  }
  const options = { platform: 'win32', chromeVersion: VERSION }
  const out = applyGoogleSignInHeaders(input, 'https://accounts.google.com/v3/signin', options)
  assert.notEqual(out, input)
  assert.equal(out['User-Agent'], ua)
  assert.equal(out['Sec-CH-UA'], '"Not:A-Brand";v="8", "Chromium";v="156", "Google Chrome";v="156"')
  assert.equal(out['Sec-CH-UA-Mobile'], '?0')
  assert.equal(out['Sec-CH-UA-Platform'], '"Windows"')
  assert.equal(
    out['Sec-CH-UA-Full-Version-List'],
    '"Not:A-Brand";v="8.0.0.0", "Chromium";v="156.0.8078.109", "Google Chrome";v="156.0.8078.109"'
  )
  assert.equal(out['Sec-GPC'], '1')
  assert.equal(out.DNT, '1')
  assert.equal(out.Accept, 'text/html')
  assert.equal(Object.keys(out).some((k) => /^user-agent$/i.test(k) && k !== 'User-Agent'), false)
  assert.doesNotMatch(JSON.stringify(out), /Electron|Lenore/i)
  // Original is never mutated.
  assert.equal(input['user-agent'], 'Old-UA')

  // High-entropy full version list is only rewritten when Chromium sent it.
  const minimal = applyGoogleSignInHeaders({ 'user-agent': 'x' }, 'https://myaccount.google.com/', options)
  assert.equal(minimal['Sec-CH-UA-Full-Version-List'], undefined)
  assert.equal(minimal['User-Agent'], ua)

  // Uppercase header names are matched case-insensitively and replaced once.
  const upper = applyGoogleSignInHeaders(
    { 'USER-AGENT': 'x', 'Sec-Ch-Ua': 'y', 'Sec-Ch-Ua-Platform': '"Windows"' },
    'https://www.google.com/o/oauth2/v2/auth?client_id=x',
    options
  )
  assert.equal(upper['User-Agent'], ua)
  assert.equal(Object.keys(upper).filter((k) => k.toLowerCase() === 'user-agent').length, 1)
  assert.equal(Object.keys(upper).filter((k) => k.toLowerCase() === 'sec-ch-ua').length, 1)

  // Another site is returned untouched, even if it links to accounts.google.com.
  const other = applyGoogleSignInHeaders(input, 'https://example.com/?u=accounts.google.com', options)
  assert.equal(other, input)

  // Works after Privacy Hardening and still strips X-Client-Data.
  const hardened = applyGoogleSignInHeaders(
    applyPrivacyHardeningHeaders({ ...input, 'X-Client-Data': 'abc' }),
    'https://accounts.google.com/',
    options
  )
  assert.equal(hardened['X-Client-Data'], undefined)
  assert.equal(hardened['Sec-CH-UA'], '"Not:A-Brand";v="8", "Chromium";v="156", "Google Chrome";v="156"')
  assert.equal(hardened.DNT, '1')
  assert.equal(hardened['Sec-GPC'], '1')
})

test('googleSignInUboConfig carries the same identity for the uBO header listener', () => {
  const config = googleSignInUboConfig({ platform: 'win32', chromeVersion: VERSION })
  assert.equal(
    config.userAgent,
    buildChromeUserAgent({ platform: 'win32', chromeVersion: VERSION })
  )
  assert.match(config.brands, /"Google Chrome";v="156"/)
  assert.match(config.fullVersionList, /"Google Chrome";v="156\.0\.8078\.109"/)
  assert.equal(config.platform, 'Windows')
  assert.equal(config.mobile, '?0')
  assert.doesNotMatch(JSON.stringify(config), /Electron|Lenore/i)
})

test('MAIN-world compat exposes Google Chrome in navigator.userAgentData and high-entropy values', async () => {
  const { win, nav, NavigatorUAData } = setupFakePage()
  const install = new Function(
    'window',
    'navigator',
    '"use strict"; return (' + COMPAT_SOURCE + ')'
  )(win, nav)
  install({ major: '156', fullVersion: VERSION })

  const brands = nav.userAgentData.brands
  assert.equal(brands.filter((b) => b.brand === 'Chromium').length, 1)
  assert.deepEqual(
    brands.find((b) => b.brand === 'Google Chrome'),
    { brand: 'Google Chrome', version: '156' }
  )
  assert.equal(Object.isFrozen(brands), true)

  const high = await nav.userAgentData.getHighEntropyValues(['fullVersionList'])
  assert.deepEqual(high.brands.find((b) => b.brand === 'Google Chrome'), {
    brand: 'Google Chrome',
    version: '156'
  })
  assert.equal(high.fullVersionList.filter((b) => b.brand === 'Google Chrome').length, 1)
  assert.deepEqual(high.fullVersionList.find((b) => b.brand === 'Google Chrome'), {
    brand: 'Google Chrome',
    version: VERSION
  })
  assert.equal(high.fullVersionList.filter((b) => b.brand === 'Chromium').length, 1)
  assert.equal(high.uaFullVersion, VERSION)

  const json = nav.userAgentData.toJSON()
  assert.ok(json.brands.some((b) => b.brand === 'Google Chrome'))

  // Patched surface still masquerades as native code.
  const getter = Object.getOwnPropertyDescriptor(NavigatorUAData.prototype, 'brands').get
  assert.match(Function.prototype.toString.call(getter), /\[native code\]/)
  assert.match(
    Function.prototype.toString.call(NavigatorUAData.prototype.getHighEntropyValues),
    /\[native code\]/
  )

  // Second install is a no-op: the patched getter is not wrapped again and
  // the brand list stays duplicate-free.
  const getterBefore = Object.getOwnPropertyDescriptor(NavigatorUAData.prototype, 'brands').get
  install({ major: '156', fullVersion: VERSION })
  assert.equal(
    Object.getOwnPropertyDescriptor(NavigatorUAData.prototype, 'brands').get,
    getterBefore
  )
  assert.equal(
    nav.userAgentData.brands.filter((b) => b.brand === 'Google Chrome').length,
    1
  )
})

test('MAIN-world compat fills the real-Chrome window.chrome surface like native bindings', () => {
  const { win, nav } = setupFakePage()
  const install = new Function(
    'window',
    'navigator',
    '"use strict"; return (' + COMPAT_SOURCE + ')'
  )(win, nav)
  install({ major: '156', fullVersion: VERSION })

  const chrome = win.chrome
  assert.equal(typeof chrome, 'object')
  assert.deepEqual(Object.keys(chrome), ['loadTimes', 'csi', 'app'])
  for (const key of ['loadTimes', 'csi']) {
    assert.equal(typeof chrome[key], 'function')
    assert.equal(chrome[key].name, '')
    assert.equal(Function.prototype.toString.call(chrome[key]), 'function () { [native code] }')
  }
  const times = chrome.loadTimes()
  assert.equal(typeof times.requestTime, 'number')
  assert.equal(typeof times.finishDocumentLoadTime, 'number')
  assert.equal(typeof times.navigationType, 'string')
  assert.equal(times.wasFetchedViaSpdy, false)
  assert.equal(times.connectionInfo, 'unknown')
  const csi = chrome.csi()
  assert.equal(typeof csi.startE, 'number')
  assert.equal(typeof csi.pageT, 'number')
  assert.equal(csi.tran, 15)

  assert.equal(chrome.app.isInstalled, false)
  assert.equal(chrome.app.getDetails(), null)
  assert.equal(chrome.app.getIsInstalled(), false)
  assert.equal(chrome.app.installState(), undefined)
  assert.equal(chrome.app.runningState(), 'cannot_run')
  assert.deepEqual(chrome.app.InstallState, {
    DISABLED: 'disabled',
    INSTALLED: 'installed',
    NOT_INSTALLED: 'not_installed'
  })
  assert.deepEqual(chrome.app.RunningState, {
    CANNOT_RUN: 'cannot_run',
    READY_TO_RUN: 'ready_to_run',
    RUNNING: 'running'
  })
  for (const key of ['getDetails', 'getIsInstalled', 'installState', 'runningState']) {
    assert.equal(chrome.app[key].name, key)
    assert.equal(Function.prototype.toString.call(chrome.app[key]), 'function () { [native code] }')
  }
})

test('MAIN-world compat keeps an existing non-empty window.chrome member untouched', () => {
  const { win, nav } = setupFakePage()
  const sentinelApp = { isInstalled: true }
  win.chrome = { app: sentinelApp }
  const install = new Function(
    'window',
    'navigator',
    '"use strict"; return (' + COMPAT_SOURCE + ')'
  )(win, nav)
  install({ major: '156', fullVersion: VERSION })

  assert.equal(win.chrome.app, sentinelApp)
  assert.equal(typeof win.chrome.loadTimes, 'function')
  assert.equal(typeof win.chrome.csi, 'function')
  assert.ok(Object.keys(win.chrome).includes('app'))
})

test('wiring: sign-in carve-out is host-scoped in both header paths, preload and Shields', () => {
  const adblocker = read('../src/main/adblocker.ts')
  assert.ok(adblocker.includes("from './googleSignIn'"))
  assert.ok(adblocker.includes('applyGoogleSignInHeaders(headers, details.url)'))
  // Google rewrite runs outside the Privacy Hardening conditional.
  const listenerAt = adblocker.indexOf('ses.webRequest.onBeforeSendHeaders((details, callback) => {')
  const hardeningAt = adblocker.indexOf('lenorePrivacyHardening', listenerAt)
  const googleAt = adblocker.indexOf('applyGoogleSignInHeaders(headers, details.url)', listenerAt)
  assert.ok(listenerAt > 0 && hardeningAt > listenerAt && googleAt > hardeningAt)
  assert.ok(adblocker.includes('applyGoogleSignInHeaders(headers, details.url)\n      callback'))

  const shields = read('../src/main/shields.ts')
  assert.ok(shields.includes('googleSignInUboConfig()'))
  assert.ok(shields.includes('google: ${google}'))
  assert.ok(shields.includes('fingerprint: eff.blockFingerprinting && !googleSignIn'))
  assert.ok(shields.includes('isGoogleSignInUrl(frameUrl) ? googleCompat() : null'))

  const vapi = read('../extensions/ublock-origin/uBlock0.chromium/js/vapi.js')
  assert.ok(vapi.includes('isGoogleSignInUrl'))
  assert.ok(vapi.includes('applyGoogleSignInHeaders'))
  assert.ok(vapi.includes('sec-ch-ua-full-version-list'))
  assert.ok(vapi.includes("out.push({ name: 'Sec-CH-UA', value: cfg.brands })"))
  assert.ok(vapi.includes('googleSignInCompat !== null && isGoogleSignInUrl(details && details.url)'))

  const preload = read('../src/preload/webViewPreload.ts')
  assert.ok(preload.includes('applyGoogleSignInCompatFromShieldConfig(shieldConfig)'))
  const popupEntry = read('../src/preload/googleSignInPreload.ts')
  assert.ok(popupEntry.includes('requestGoogleSignInCompatFromHost'))
  const engine = read('../src/main/browserEngine.ts')
  assert.ok(engine.includes('googleSignInPreloadPath'))
  assert.ok(engine.includes("preload: this.googleSignInPreloadPath"))
})
