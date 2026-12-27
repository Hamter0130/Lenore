// Production-build exclusion proof for test hooks and test certificate handling.
// Run with: npm run test:unit  (tests/build-exclusion.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  TEST_BUILD_MARKERS,
  TEST_BUILD_MODULES,
  findTestBuildMarkers,
  scanProductionOutput
} from '../scripts/check-production-build.mjs'
import {
  installTestHooks,
  isTestCertificateTrusted
} from '../src/main/testSupport.prod.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf-8')

function listSourceFiles(dir) {
  const files = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) files.push(...listSourceFiles(full))
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) files.push(full)
  }
  return files
}

test('production test-support stub is inert and ignores the test certificate env', () => {
  const previous = process.env.LENORE_TEST_CERT_HOSTS
  process.env.LENORE_TEST_CERT_HOSTS = 'alpha.test,beta.test'
  try {
    assert.equal(isTestCertificateTrusted('https://alpha.test/login'), false)
    assert.equal(isTestCertificateTrusted('https://beta.test/'), false)
    assert.equal(isTestCertificateTrusted('not a url'), false)
    assert.doesNotThrow(() => installTestHooks())
  } finally {
    if (previous === undefined) delete process.env.LENORE_TEST_CERT_HOSTS
    else process.env.LENORE_TEST_CERT_HOSTS = previous
  }

  const stub = read('src/main/testSupport.prod.ts')
  for (const marker of TEST_BUILD_MARKERS) {
    assert.equal(stub.includes(marker), false, `prod stub must not contain ${marker}`)
  }
  assert.doesNotMatch(stub, /process\.env/)
})

test('each test-only module contains every marker the production check scans for', () => {
  for (const { module, markers } of TEST_BUILD_MODULES) {
    const testModule = read(module)
    for (const marker of markers) {
      assert.ok(testModule.includes(marker), `${module} missing marker ${marker}`)
    }
  }
  assert.ok(TEST_BUILD_MODULES.some((entry) => entry.module === 'src/main/vault/kdfSmoke.test.ts'))
})

test('findTestBuildMarkers and scanProductionOutput detect planted markers', () => {
  assert.deepEqual(findTestBuildMarkers('clean output'), [])
  assert.deepEqual(findTestBuildMarkers(`x ${TEST_BUILD_MARKERS[0]} y`), [TEST_BUILD_MARKERS[0]])

  const dir = mkdtempSync(join(tmpdir(), 'lenore-build-check-'))
  try {
    mkdirSync(join(dir, 'main'))
    mkdirSync(join(dir, 'preload'))
    writeFileSync(join(dir, 'main', 'index.js'), 'console.log("clean production bundle")')
    writeFileSync(join(dir, 'preload', 'vaultAuthPreload.js'), 'clean preload')
    assert.deepEqual(scanProductionOutput(dir), [])

    writeFileSync(
      join(dir, 'main', 'index.js'),
      `const leaked = "${TEST_BUILD_MARKERS[1]}"`
    )
    const hits = scanProductionOutput(dir)
    assert.equal(hits.length, 1)
    assert.deepEqual(hits[0].markers, [TEST_BUILD_MARKERS[1]])
    assert.match(hits[0].file, /index\.js$/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('electron.vite.config.ts picks test support by build-time alias, not runtime env', () => {
  const config = read('electron.vite.config.ts')
  assert.match(config, /process\.env\.LENORE_TEST_BUILD === '1'/)
  assert.match(config, /'@lenore\/test-support'/)
  assert.match(config, /src\/main\/testSupport\.test\.ts/)
  assert.match(config, /src\/main\/testSupport\.prod\.ts/)
  // The test module is selected only as the build-time alias target.
  assert.match(config, /testBuild \? 'src\/main\/testSupport\.test\.ts' : 'src\/main\/testSupport\.prod\.ts'/)
  // The KDF smoke CLI follows the same build-time-only selection.
  assert.match(config, /'@lenore\/vault-kdf-smoke'/)
  assert.match(config, /src\/main\/vault\/kdfSmoke\.test\.ts/)
  assert.match(config, /src\/main\/vault\/kdfSmoke\.prod\.ts/)
  assert.match(
    config,
    /'src\/main\/vault\/kdfSmoke\.test\.ts'\s*:\s*'src\/main\/vault\/kdfSmoke\.prod\.ts'/
  )
  // Production build script runs the exclusion check.
  const pkg = JSON.parse(read('package.json'))
  assert.match(pkg.scripts.build, /check-production-build\.mjs/)
})

test('main/browserEngine import only the compile-time alias and never the test module', () => {
  for (const rel of ['src/main/index.ts', 'src/main/browserEngine.ts']) {
    const src = read(rel)
    assert.match(src, /from '@lenore\/test-support'/, rel)
    assert.doesNotMatch(src, /testSupport\.test/, rel)
    assert.doesNotMatch(src, /LENORE_TEST_BUILD|LENORE_TEST_CERT_HOSTS|__LENORE_E2E_/, rel)
  }
  assert.match(read('src/main/index.ts'), /installTestHooks\(\)/)
  assert.match(read('src/main/browserEngine.ts'), /isTestCertificateTrusted\(url\)/)
})

test('test markers exist nowhere under src except the test-only modules', () => {
  const testOnly = new Set(
    TEST_BUILD_MODULES.map((entry) => join(root, entry.module.replaceAll('/', '\\')))
  )
  const offenders = []
  for (const file of listSourceFiles(join(root, 'src'))) {
    if (testOnly.has(file)) continue
    const text = readFileSync(file, 'utf-8')
    for (const marker of TEST_BUILD_MARKERS) {
      if (text.includes(marker)) offenders.push(`${file}: ${marker}`)
    }
  }
  assert.deepEqual(offenders, [])
})

test('production KDF smoke stub and main entry contain no smoke flag or result option', () => {
  const prodStub = read('src/main/vault/kdfSmoke.prod.ts')
  const main = read('src/main/index.ts')
  for (const marker of ['--vault-kdf-smoke', '--vault-kdf-smoke-result=', 'lenore-vault-kdf-smoke-public-input']) {
    assert.equal(prodStub.includes(marker), false, `prod KDF smoke stub must not contain ${marker}`)
    assert.equal(main.includes(marker), false, `main entry must not contain ${marker}`)
  }
  assert.match(main, /from '@lenore\/vault-kdf-smoke'/)
  assert.doesNotMatch(main, /from '\.\/vault\/kdf'/)
  assert.doesNotMatch(main, /writeFileSync|writeSync/)
  // The scanner includes the smoke CLI/result markers, not only E2E hooks.
  assert.ok(TEST_BUILD_MARKERS.includes('--vault-kdf-smoke'))
  assert.ok(TEST_BUILD_MARKERS.includes('--vault-kdf-smoke-result='))
})

test('built production output (when present) contains no test hooks or cert handling', () => {
  const outDir = join(root, 'out')
  if (!existsSync(outDir)) return
  const hits = scanProductionOutput(outDir)
  assert.deepEqual(
    hits.map((h) => h.file),
    []
  )
})
