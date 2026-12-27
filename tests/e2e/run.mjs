// Real-app E2E runner for the password manager (design §10).
//
// Builds a TEST-ONLY bundle into .e2e-out (test hooks + fake-cert trust; the
// production out/ dir is never touched), starts the fake HTTPS/HTTP servers
// and runs each scenario sequentially in its own temp profile.
//
// Usage: node tests/e2e/run.mjs [--skip-build] [--only=name1,name2] [--list]
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import * as A from './app.mjs'
import { startServers } from './servers.mjs'
import { SCENARIOS } from './scenarios.mjs'

const args = process.argv.slice(2)
const skipBuild = args.includes('--skip-build')
const listOnly = args.includes('--list')
const onlyArg = args.find((a) => a.startsWith('--only='))
const only = onlyArg
  ? onlyArg.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean)
  : null

function log(...parts) {
  const t = new Date().toISOString().slice(11, 23)
  console.log('[' + t + ']', ...parts)
}

function buildTestBundle() {
  const bin = join(A.ROOT, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
  const env = { ...process.env, LENORE_TEST_BUILD: '1', LENORE_E2E_OUT: '1' }
  log('building test bundle into .e2e-out ...')
  const cmd = existsSync(bin) ? process.execPath : process.platform === 'win32' ? 'npx.cmd' : 'npx'
  const cmdArgs = existsSync(bin) ? [bin, 'build'] : ['electron-vite', 'build']
  const res = spawnSync(cmd, cmdArgs, { cwd: A.ROOT, env, stdio: 'inherit' })
  if (res.status !== 0) throw new Error('electron-vite test build failed with status ' + res.status)
  if (!existsSync(A.E2E_MAIN)) throw new Error('missing test main bundle: ' + A.E2E_MAIN)
  // Guard against accidentally pointing the harness at a production build.
  const mainText = readFileSync(A.E2E_MAIN, 'utf8')
  for (const marker of ['__LENORE_E2E_HOOKS__', 'LENORE_E2E_VAULT_FAULT']) {
    if (!mainText.includes(marker)) {
      throw new Error('test bundle is missing test-only marker ' + marker + ' (production build?)')
    }
  }
}

async function main() {
  if (listOnly) {
    for (const s of SCENARIOS) console.log(s.name)
    return 0
  }
  if (only) {
    const known = new Set(SCENARIOS.map((s) => s.name))
    for (const name of only) {
      if (!known.has(name)) throw new Error('unknown scenario: ' + name + ' (known: ' + [...known].join(', ') + ')')
    }
  }
  if (!skipBuild) buildTestBundle()
  else {
    if (!existsSync(A.E2E_MAIN)) throw new Error('--skip-build requires an existing .e2e-out test bundle')
    log('skipping build (using existing .e2e-out)')
  }
  const selected = only ? SCENARIOS.filter((s) => only.includes(s.name)) : SCENARIOS
  const servers = await startServers()
  let portSeq = 9410
  const results = []
  const startedAll = Date.now()
  try {
    for (const scenario of selected) {
      const ctx = { nextPort: () => portSeq++ }
      const started = Date.now()
      log('scenario start:', scenario.name)
      let error = null
      let timer = null
      try {
        await Promise.race([
          scenario.run(ctx),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('scenario watchdog fired after ' + scenario.watchdogMs + ' ms')), scenario.watchdogMs || 240000)
          })
        ])
      } catch (e) {
        error = e || new Error('unknown scenario failure')
      } finally {
        if (timer) clearTimeout(timer)
      }
      const elapsed = ((Date.now() - started) / 1000).toFixed(1)
      if (error) {
        log('scenario FAILED:', scenario.name, '(' + elapsed + 's)')
        console.log(error.stack || String(error))
        results.push({ name: scenario.name, ok: false, elapsed })
      } else {
        log('scenario PASSED:', scenario.name, '(' + elapsed + 's)')
        results.push({ name: scenario.name, ok: true, elapsed })
      }
    }
  } finally {
    try { await servers.close() } catch {}
    A.cleanupProfileRoot()
    try { rmSync(join(tmpdir(), 'lenore-e2e-cliptool'), { recursive: true, force: true }) } catch {}
  }
  const failed = results.filter((r) => !r.ok)
  log('summary:', results.filter((r) => r.ok).length + '/' + results.length, 'passed in', ((Date.now() - startedAll) / 1000).toFixed(1) + 's')
  for (const r of results) log(' ', r.ok ? 'PASS' : 'FAIL', r.name, '(' + r.elapsed + 's)')
  return failed.length === 0 ? 0 : 1
}

process.on('unhandledRejection', (e) => {
  console.log('[warn] unhandled rejection:', e && e.stack ? e.stack : String(e))
})

main()
  .then((code) => {
    process.exitCode = code
    setTimeout(() => process.exit(code), 150)
  })
  .catch((e) => {
    console.error(e && e.stack ? e.stack : String(e))
    process.exit(1)
  })
