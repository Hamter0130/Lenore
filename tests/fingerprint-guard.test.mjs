// Fingerprinting guard: plugin/core-count randomization must offer enough
// distinct outcomes that first- and third-party origins rarely collide, and
// the two tiers (Standard default / Extreme opt-in) must gate the extra
// AudioContext, screen, timezone and measureText spoofing correctly.
// Run with: npm run test:unit  (tests/fingerprint-guard.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')
const PLUGIN_NAMES = [
  'PDF Viewer',
  'Chrome PDF Viewer',
  'Chromium PDF Viewer',
  'Microsoft Edge PDF Viewer',
  'WebKit built-in PDF'
]
const SCREEN_RESOLUTIONS = [
  [1280, 720],
  [1280, 800],
  [1366, 768],
  [1440, 900],
  [1536, 864],
  [1600, 900],
  [1920, 1080],
  [2560, 1440]
]
const ZONE_OFFSETS = {
  'America/Los_Angeles': 480,
  'America/Denver': 420,
  'America/Chicago': 360,
  'America/New_York': 300,
  'Europe/London': 0,
  'Europe/Berlin': -60,
  'Asia/Tokyo': -540,
  'Australia/Sydney': -600
}

const GUARD_SOURCE = (() => {
  const src = read('../src/preload/webViewPreload.ts')
  const start = src.indexOf('function installPageFingerprintGuard')
  const end = src.indexOf('\ntry {\n  const shieldConfig', start)
  assert.ok(start >= 0 && end > start, 'guard function present in webViewPreload.ts')
  return stripTypeScriptTypes(src.slice(start, end))
})()

// Evaluates the guard against isolated fakes so the real Node globals (Date,
// Intl, Function.prototype.toString) are never mutated across tests.
function setupGuard(seed, mode) {
  const plugins = PLUGIN_NAMES.map((name) => ({
    name,
    description: 'Portable Document Format',
    filename: 'internal-pdf-viewer',
    length: 1,
    0: { description: 'Portable Document Format', type: 'application/pdf', suffixes: 'pdf' }
  }))
  class FakeNavigator {
    get hardwareConcurrency() {
      return 8
    }
    get deviceMemory() {
      return 8
    }
    get plugins() {
      return plugins
    }
  }
  class FakeScreen {
    get width() {
      return 999
    }
    get height() {
      return 777
    }
    get availWidth() {
      return 999
    }
    get availHeight() {
      return 777
    }
    get colorDepth() {
      return 16
    }
    get pixelDepth() {
      return 16
    }
  }
  class FakeDate {
    getTimezoneOffset() {
      return -123
    }
  }
  class FakeDateTimeFormat {
    resolvedOptions() {
      return { locale: 'en-US', timeZone: 'Real/Zone', hour12: false }
    }
  }
  const FakeIntl = { DateTimeFormat: FakeDateTimeFormat }
  class FakeCanvasRenderingContext2D {
    getImageData(_sx, _sy, sw, sh) {
      const len = Math.max(16, Math.max(1, sw | 0) * Math.max(1, sh | 0) * 4)
      const data = new Uint8ClampedArray(len)
      data.fill(128)
      return { data }
    }
    measureText(text) {
      return { width: String(text).length * 10 }
    }
  }
  class FakeHTMLCanvasElement {
    toDataURL() {
      return 'data:,'
    }
    toBlob() {}
  }
  const originalAudio = [new Float32Array([0.5, -0.25, 0.75]), new Float32Array([0.1, 0])]
  class FakeAudioBuffer {
    constructor() {
      this.channels = originalAudio.map((ch) => new Float32Array(ch))
    }
    getChannelData(index) {
      return this.channels[index]
    }
  }
  class FakeAnalyserNode {
    getFloatFrequencyData(arr) {
      for (let i = 0; i < arr.length; i++) arr[i] = 0.5
    }
  }
  const windowObj = { AudioBuffer: FakeAudioBuffer, AnalyserNode: FakeAnalyserNode }
  const origToString = Function.prototype.toString
  try {
    const install = new Function(
      'window',
      'Navigator',
      'Screen',
      'Date',
      'Intl',
      'CanvasRenderingContext2D',
      'HTMLCanvasElement',
      '"use strict"; return (' + GUARD_SOURCE + ')'
    )(
      windowObj,
      FakeNavigator,
      FakeScreen,
      FakeDate,
      FakeIntl,
      FakeCanvasRenderingContext2D,
      FakeHTMLCanvasElement
    )
    install(mode === undefined ? { seed } : { seed, mode })
  } finally {
    Function.prototype.toString = origToString
  }
  return {
    nav: new FakeNavigator(),
    screen: new FakeScreen(),
    date: new FakeDate(),
    dtf: new FakeDateTimeFormat(),
    ctx: new FakeCanvasRenderingContext2D(),
    canvas: new FakeHTMLCanvasElement(),
    audio: new FakeAudioBuffer(),
    analyser: new FakeAnalyserNode(),
    originalAudio
  }
}

function loadGuard() {
  return (seed, mode) => setupGuard(seed, mode).nav
}

function serializePlugins(np) {
  const plist = []
  for (let i = 0; i < np.length; i++) {
    let row = np[i].name + '; ' + np[i].description + '; ' + np[i].filename + ';'
    for (let n = 0; n < np[i].length; n++) {
      row += ' (' + np[i][n].description + '; ' + np[i][n].type + '; ' + np[i][n].suffixes + ')'
    }
    plist.push(row + '. ')
  }
  plist.sort()
  return plist.map((row, i) => 'Plugin ' + i + ': ' + row).join('')
}

test('fingerprint guard is deterministic per seed and stable across reads', () => {
  const run = loadGuard()
  const first = run(0x12345678)
  const second = run(0x12345678)
  const a = { hc: first.hardwareConcurrency, plugins: serializePlugins(first.plugins) }
  const b = { hc: second.hardwareConcurrency, plugins: serializePlugins(second.plugins) }
  assert.deepEqual(a, b)
  assert.equal(first.hardwareConcurrency, first.hardwareConcurrency)
  assert.equal(first.plugins.length, first.plugins.length)
  assert.equal(typeof first.plugins.item, 'function')
  assert.equal(typeof first.plugins.namedItem, 'function')
  assert.equal(typeof first.plugins.refresh, 'function')
})

test('fingerprint guard exposes many distinct plugin subsets and core counts', () => {
  const run = loadGuard()
  const pluginSets = new Set()
  const coreCounts = new Set()
  for (let i = 0; i < 240; i++) {
    const nav = run((1000 + i * 7919) >>> 0)
    const names = Array.from({ length: nav.plugins.length }, (_, j) => nav.plugins[j].name)
    assert.ok(names.length >= 1, 'plugin subset is never empty')
    assert.equal(new Set(names).size, names.length, 'plugin subset has no duplicates')
    for (const name of names) assert.ok(PLUGIN_NAMES.includes(name), 'plugin subset only uses real entries')
    pluginSets.add(serializePlugins(nav.plugins))
    const hc = nav.hardwareConcurrency
    assert.ok(hc >= 2 && hc <= 64 && hc % 2 === 0, 'core count is plausible: ' + hc)
    coreCounts.add(hc)
  }
  // 5 real plugins allow 31 non-empty subsets (old prefix scheme had 5) and
  // the core count spans 32 even values (old scheme only 2..real).
  assert.ok(pluginSets.size >= 25, 'plugin subsets cover most of 31 possibilities, got ' + pluginSets.size)
  assert.ok(coreCounts.size >= 24, 'core counts cover most of 32 possibilities, got ' + coreCounts.size)
})

test('extreme-only blocks sit behind the mode gate in the serialized guard', () => {
  assert.ok(GUARD_SOURCE.includes('config.mode === \'extreme\''))
  const gateAt = GUARD_SOURCE.indexOf('if (extreme) {')
  assert.ok(gateAt > 0, 'guard has an extreme gate')
  for (const marker of [
    "replaceMethod(abProto, 'getChannelData'",
    "replaceMethod(anProto, 'getFloatFrequencyData'",
    "replaceGetter(screenProto, 'width'",
    "replaceMethod(Date.prototype, 'getTimezoneOffset'",
    "replaceMethod(dtfProto, 'resolvedOptions'",
    "replaceMethod(ctxProto, 'measureText'"
  ]) {
    const at = GUARD_SOURCE.indexOf(marker)
    assert.ok(at > gateAt, marker + ' is inside the extreme gate')
  }
  // AudioContext/Analyser and the extra surfaces are not gated in Standard.
  const standardMarkers = [
    "replaceGetter(Navigator.prototype, 'hardwareConcurrency'",
    "replaceGetter(Navigator.prototype, 'deviceMemory'",
    "replaceGetter(Navigator.prototype, 'plugins'",
    "replaceMethod(ctxProto, 'getImageData'"
  ]
  for (const marker of standardMarkers) {
    const at = GUARD_SOURCE.indexOf(marker)
    assert.ok(at > 0 && at < gateAt, marker + ' stays in Standard')
  }
})

test('Standard mode (default) leaves AudioContext, screen, timezone and measureText untouched', () => {
  for (const mode of ['standard', undefined]) {
    const env = setupGuard(0x12345678, mode)
    // Existing Standard protections still run.
    const image = env.ctx.getImageData(0, 0, 4, 4)
    assert.ok(
      Array.from(image.data).some((v) => v !== 128),
      'canvas getImageData is still fuzzed in Standard mode'
    )
    assert.ok(env.nav.hardwareConcurrency >= 2 && env.nav.hardwareConcurrency <= 64)
    // Extreme-only surfaces are untouched.
    const ch = env.audio.getChannelData(0)
    assert.deepEqual(Array.from(ch), Array.from(env.originalAudio[0]))
    const arr = new Float32Array([0.5, 0.5])
    env.analyser.getFloatFrequencyData(arr)
    assert.deepEqual(Array.from(arr), [0.5, 0.5])
    assert.equal(env.screen.width, 999)
    assert.equal(env.screen.height, 777)
    assert.equal(env.screen.availWidth, 999)
    assert.equal(env.screen.colorDepth, 16)
    assert.equal(env.date.getTimezoneOffset(), -123)
    assert.equal(env.dtf.resolvedOptions().timeZone, 'Real/Zone')
    assert.equal(env.ctx.measureText('hello').width, 50)
  }
})

test('Extreme mode adds AudioContext, screen, timezone and measureText noise deterministically', () => {
  const env = setupGuard(0x12345678, 'extreme')
  const env2 = setupGuard(0x12345678, 'extreme')

  // AudioBuffer.getChannelData: tiny relative noise, zero stays zero, stable on re-read.
  const ch = env.audio.getChannelData(0)
  const expected = Array.from(env.originalAudio[0])
  let moved = 0
  for (let i = 0; i < expected.length; i++) {
    const diff = Math.abs(ch[i] - expected[i])
    assert.ok(diff <= 1e-4, 'audio noise stays tiny: ' + diff)
    if (diff > 0) moved++
  }
  assert.ok(moved > 0, 'audio samples were noised')
  const snapshot = Array.from(ch)
  env.audio.getChannelData(0)
  assert.deepEqual(Array.from(ch), snapshot, 'repeated reads are stable')
  assert.equal(env.audio.getChannelData(1)[1], 0, 'zero samples stay zero')

  // AnalyserNode.getFloatFrequencyData: +/-0.01 noise.
  const arr = new Float32Array(16).fill(0.5)
  env.analyser.getFloatFrequencyData(arr)
  let analyserMoved = 0
  for (const v of arr) {
    assert.ok(Math.abs(v - 0.5) <= 0.0100001, 'analyser noise within bounds: ' + v)
    if (Math.abs(v - 0.5) > 1e-9) analyserMoved++
  }
  assert.ok(analyserMoved > 0, 'analyser values were noised')

  // Screen metrics: plausible per-origin resolution, deterministic per seed.
  const pair = [env.screen.width, env.screen.height]
  assert.ok(
    SCREEN_RESOLUTIONS.some(([w, h]) => w === pair[0] && h === pair[1]),
    'screen resolution is plausible: ' + pair
  )
  assert.equal(env.screen.availWidth, pair[0])
  assert.equal(env.screen.availHeight, pair[1] - 40)
  assert.equal(env.screen.colorDepth, 24)
  assert.equal(env.screen.pixelDepth, 24)
  assert.deepEqual([env2.screen.width, env2.screen.height], pair, 'screen is deterministic per seed')

  // Timezone: offset and Intl zone agree and stay stable per seed.
  const zone = env.dtf.resolvedOptions().timeZone
  assert.ok(zone in ZONE_OFFSETS, 'timezone is a plausible zone: ' + zone)
  assert.equal(env.date.getTimezoneOffset(), ZONE_OFFSETS[zone])
  assert.equal(env.dtf.resolvedOptions().locale, 'en-US', 'other options survive')
  assert.equal(env2.dtf.resolvedOptions().timeZone, zone)
  assert.equal(env2.date.getTimezoneOffset(), env.date.getTimezoneOffset())

  // measureText: seeded width noise, stable for repeated calls of the same text.
  const m1 = env.ctx.measureText('hello')
  const m1Again = env.ctx.measureText('hello')
  assert.ok(Math.abs(m1.width - 50) >= 0.25 && Math.abs(m1.width - 50) <= 1.0, 'width delta in range: ' + m1.width)
  assert.notEqual(m1.width, 50)
  assert.equal(m1Again.width, m1.width, 'measureText is stable for the same text')
  assert.equal(env.ctx.measureText('world').width >= 49 && env.ctx.measureText('world').width <= 51, true)
})

test('Extreme spoofing values vary across origin seeds', () => {
  const resolutions = new Set()
  const zones = new Set()
  const widths = new Set()
  for (let i = 0; i < 80; i++) {
    const env = setupGuard((5000 + i * 104729) >>> 0, 'extreme')
    resolutions.add(env.screen.width + 'x' + env.screen.height)
    zones.add(env.dtf.resolvedOptions().timeZone)
    widths.add(String(env.ctx.measureText('hello').width))
  }
  assert.ok(resolutions.size >= 3, 'screen resolutions vary: ' + resolutions.size)
  assert.ok(zones.size >= 3, 'timezones vary: ' + zones.size)
  assert.ok(widths.size >= 10, 'measureText offsets vary: ' + widths.size)
})