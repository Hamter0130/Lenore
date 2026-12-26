// Fingerprinting guard: plugin/core-count randomization must offer enough
// distinct outcomes that first- and third-party origins rarely collide.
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

function loadGuard() {
  const src = read('../src/preload/webViewPreload.ts')
  const start = src.indexOf('function installPageFingerprintGuard')
  const end = src.indexOf('\ntry {\n  const shieldConfig', start)
  assert.ok(start >= 0 && end > start, 'guard function present in webViewPreload.ts')
  const js = stripTypeScriptTypes(src.slice(start, end))
  const origToString = Function.prototype.toString
  return function run(seed) {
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
    const windowObj = {}
    try {
      const install = new Function(
        'window',
        'Navigator',
        '"use strict"; return (' + js + ')'
      )(windowObj, FakeNavigator)
      install({ seed })
    } finally {
      Function.prototype.toString = origToString
    }
    return new FakeNavigator()
  }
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
