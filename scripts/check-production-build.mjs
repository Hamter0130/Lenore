#!/usr/bin/env node
/**
 * Production-build guard: proves the test-build-only modules (test hooks,
 * test certificate handling and the packaged KDF smoke CLI/result option) are
 * absent from every file under `out/`.
 *
 * Those modules are selected at build time by electron.vite.config.ts only
 * when LENORE_TEST_BUILD=1, so a normal production build must contain none of
 * their markers. Run by `npm run build` and covered by
 * tests/build-exclusion.test.mjs.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Test-only modules and the marker strings that exist only in each. */
export const TEST_BUILD_MODULES = [
  {
    module: 'src/main/testSupport.test.ts',
    markers: [
      '__LENORE_E2E_HOOKS__',
      '__LENORE_E2E_TEST_CERT__',
      'LENORE_TEST_CERT_HOSTS',
      'LENORE_E2E_AUTO_LOCK_MS',
      'LENORE_E2E_CLIPBOARD_CLEAR_MS',
      'LENORE_E2E_IMPORT_PATH',
      'LENORE_E2E_EXPORT_PATH',
      'LENORE_E2E_VAULT_FAULT',
      'LENORE_E2E_POWER_CONTROL'
    ]
  },
  {
    module: 'src/main/vault/kdfSmoke.test.ts',
    markers: ['--vault-kdf-smoke', '--vault-kdf-smoke-result=', 'lenore-vault-kdf-smoke-public-input']
  }
]

/** Every marker the production output must not contain. */
export const TEST_BUILD_MARKERS = TEST_BUILD_MODULES.flatMap((entry) => entry.markers)

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.html',
  '.css',
  '.json',
  '.map',
  '.txt',
  '.node'
])

export function findTestBuildMarkers(text, markers = TEST_BUILD_MARKERS) {
  return markers.filter((marker) => text.includes(marker))
}

/** Walk an output directory and collect files containing any test marker. */
export function scanProductionOutput(outDir, markers = TEST_BUILD_MARKERS) {
  const hits = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const stat = statSync(full)
      if (stat.isDirectory()) {
        walk(full)
      } else if (TEXT_EXTENSIONS.has(entry.slice(entry.lastIndexOf('.')).toLowerCase())) {
        const text = readFileSync(full, 'utf8')
        const found = findTestBuildMarkers(text, markers)
        if (found.length > 0) hits.push({ file: full, markers: found })
      }
    }
  }
  walk(outDir)
  return hits
}

function runCli() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const outDir = join(root, 'out')
  const mainEntry = join(outDir, 'main', 'index.js')
  if (!existsSync(mainEntry)) {
    console.error('[check-production-build] missing out/main/index.js - build first')
    process.exit(1)
  }

  for (const { module, markers } of TEST_BUILD_MODULES) {
    const testModule = join(root, module)
    if (!existsSync(testModule)) {
      console.error(
        `[check-production-build] test-only module missing (${module}); exclusion check would be vacuous`
      )
      process.exit(1)
    }
    const testModuleText = readFileSync(testModule, 'utf8')
    const missingFromTestModule = markers.filter((m) => !testModuleText.includes(m))
    if (missingFromTestModule.length > 0) {
      console.error(
        `[check-production-build] markers not found in ${module}: ` +
          missingFromTestModule.join(', ')
      )
      process.exit(1)
    }
  }

  const hits = scanProductionOutput(outDir)
  if (hits.length > 0) {
    console.error('[check-production-build] FAILED: test-only code found in production output:')
    for (const hit of hits) {
      console.error(`  ${relative(root, hit.file)}: ${hit.markers.join(', ')}`)
    }
    process.exit(1)
  }
  console.log(
    '[check-production-build] OK: production output contains no test hooks, test certificate handling or KDF smoke mode'
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli()
}
