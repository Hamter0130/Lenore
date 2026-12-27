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

test('test module contains every marker the production check scans for', () => {
  const testModule = read('src/main/testSupport.test.ts')
  for (const marker of TEST_BUILD_MARKERS) {
    assert.ok(testModule.includes(marker), `test module missing marker ${marker}`)
  }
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

test('test markers exist nowhere under src except the test-only module', () => {
  const offenders = []
  for (const file of listSourceFiles(join(root, 'src'))) {
    if (file.endsWith('testSupport.test.ts')) continue
    const text = readFileSync(file, 'utf-8')
    for (const marker of TEST_BUILD_MARKERS) {
      if (text.includes(marker)) offenders.push(`${file}: ${marker}`)
    }
  }
  assert.deepEqual(offenders, [])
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
