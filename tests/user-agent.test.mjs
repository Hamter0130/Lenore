// PRIV-01: clean Chrome UA for pages, sessions and process-wide worker fallback.
// Run with: npm run test:unit  (tests/user-agent.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  FALLBACK_CHROME_MAJOR,
  applyGlobalUserAgentFallback,
  applySessionUserAgent,
  buildChromeUserAgent,
  chromeMajorFromVersion,
  chromePlatformToken
} from '../src/main/userAgent.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('chromeMajorFromVersion extracts a plausible major and falls back safely', () => {
  assert.equal(chromeMajorFromVersion('156.0.0.0'), '156')
  assert.equal(chromeMajorFromVersion(' 143.0.7499.41 '), '143')
  assert.equal(chromeMajorFromVersion(''), FALLBACK_CHROME_MAJOR)
  assert.equal(chromeMajorFromVersion('not-a-version'), FALLBACK_CHROME_MAJOR)
  assert.equal(chromeMajorFromVersion('49.0'), FALLBACK_CHROME_MAJOR)
  assert.equal(chromeMajorFromVersion('1000.0'), FALLBACK_CHROME_MAJOR)
})

test('chromePlatformToken matches Chrome reduced UA tokens', () => {
  assert.equal(chromePlatformToken('win32', 'x64'), 'Windows NT 10.0; Win64; x64')
  assert.equal(chromePlatformToken('win32', 'ia32'), 'Windows NT 10.0; Win32')
  assert.equal(chromePlatformToken('darwin', 'arm64'), 'Macintosh; Intel Mac OS X 10_15_7')
  assert.equal(chromePlatformToken('linux', 'x64'), 'X11; Linux x86_64')
  assert.equal(chromePlatformToken('linux', 'arm64'), 'X11; Linux aarch64')
  assert.equal(chromePlatformToken('freebsd', 'x64'), 'X11; Linux x86_64')
})

test('buildChromeUserAgent emits a reduced Chrome UA with no Electron or app token', () => {
  const ua = buildChromeUserAgent({ platform: 'win32', arch: 'x64', chromeVersion: '156.0.0.0' })
  assert.equal(
    ua,
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'
  )
  assert.doesNotMatch(ua, /Electron|Lenore/i)
})

test('applyGlobalUserAgentFallback sets the process-wide fallback to the same clean UA', () => {
  let fallback = 'Mozilla/5.0 Electron/45.5.0 Lenore/1.0.0'
  const target = {
    get userAgentFallback() {
      return fallback
    },
    set userAgentFallback(value) {
      fallback = value
    }
  }
  const ua = buildChromeUserAgent({ platform: 'win32', arch: 'x64', chromeVersion: '156.0.0.0' })
  assert.equal(applyGlobalUserAgentFallback(target, ua), ua)
  assert.equal(target.userAgentFallback, ua)
  assert.doesNotMatch(target.userAgentFallback, /Electron|Lenore/i)
})

test('applySessionUserAgent sets the session UA', () => {
  const calls = []
  const ses = { setUserAgent: (value) => calls.push(value) }
  const ua = buildChromeUserAgent({ platform: 'linux', arch: 'x64', chromeVersion: '150.0.0.0' })
  assert.equal(applySessionUserAgent(ses, ua), ua)
  assert.deepEqual(calls, [ua])
})

test('UA helpers never throw when Electron rejects a write', () => {
  const warn = console.warn
  console.warn = () => {}
  try {
    const badTarget = {
      get userAgentFallback() {
        return ''
      },
      set userAgentFallback(_value) {
        throw new Error('readonly')
      }
    }
    assert.match(applyGlobalUserAgentFallback(badTarget, 'Chrome/1'), /Chrome\/1/)
    const badSession = {
      setUserAgent() {
        throw new Error('locked')
      }
    }
    assert.match(applySessionUserAgent(badSession, 'Chrome/2'), /Chrome\/2/)
  } finally {
    console.warn = warn
  }
})

test('main bootstrap sets the global UA fallback before any window, engine or session setup', () => {
  const src = read('../src/main/index.ts')
  const call = src.indexOf('applyGlobalUserAgentFallback(app, buildChromeUserAgent())')
  assert.ok(call > 0, 'bootstrapApp must set app.userAgentFallback')
  assert.ok(call < src.indexOf('app.whenReady()'), 'fallback must be set before app ready')
  assert.ok(call < src.indexOf('createMainWindow()'), 'fallback must be set before the first window')
  assert.ok(call < src.indexOf('new BrowserEngine('), 'fallback must be set before engine/session creation')
  assert.ok(call < src.indexOf('applyShieldLaunchSwitches(bootStore.settings)'), 'fallback is applied at the top of bootstrapApp')
})