// Fix 1: packaged builds must refuse debug launch switches (remote debugging,
// Node inspector, dangerous NODE_OPTIONS) before any window exists. Dev and
// test builds keep debugging. The packaged binary also disables the RunAsNode
// and Node CLI inspect fuses, applied before signing/EVS VMP.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findForbiddenDebugLaunch } from '../src/main/launchGuard.ts'

const packaged = { isPackaged: true, isTestBuild: false }
const dev = { isPackaged: false, isTestBuild: false }
const testBuild = { isPackaged: true, isTestBuild: true }

test('packaged launch guard rejects remote debugging switches', () => {
  for (const argv of [
    ['--remote-debugging-port=9222'],
    ['--remote-debugging-port', '9222'],
    ['--remote-debugging-port=0'],
    ['--user-data-dir=C:/tmp/x', '--remote-debugging-port=9333'],
    ['--remote-debugging-pipe'],
    ['--remote-debugging-pipe=1']
  ]) {
    const reason = findForbiddenDebugLaunch(argv, {}, packaged)
    assert.ok(reason, 'expected rejection for ' + argv.join(' '))
    assert.match(reason, /remote-debugging/)
  }
})

test('packaged launch guard rejects inspect switches', () => {
  for (const argv of [
    ['--inspect'],
    ['--inspect=9229'],
    ['--inspect=0.0.0.0:9229'],
    ['--inspect-brk'],
    ['--inspect-brk=9229'],
    ['--inspect-port=9229'],
    ['--inspect-brk-node'],
    ['--user-data-dir=C:/tmp/x', '--inspect=9229']
  ]) {
    const reason = findForbiddenDebugLaunch(argv, {}, packaged)
    assert.ok(reason, 'expected rejection for ' + argv.join(' '))
    assert.match(reason, /inspect|debug/i)
  }
})

test('packaged launch guard checks NODE_OPTIONS for inspect and code injection', () => {
  for (const nodeOptions of [
    '--inspect',
    '--inspect=9229',
    '--inspect-brk',
    '--inspect-brk=9229 --trace-warnings',
    '--require C:/tmp/evil.js',
    '--require=C:/tmp/evil.js',
    '--import=C:/tmp/evil.mjs',
    '--loader=C:/tmp/evil.mjs'
  ]) {
    const reason = findForbiddenDebugLaunch([], { NODE_OPTIONS: nodeOptions }, packaged)
    assert.ok(reason, 'expected rejection for NODE_OPTIONS=' + nodeOptions)
  }
  assert.equal(findForbiddenDebugLaunch([], { NODE_OPTIONS: '' }, packaged), null)
  assert.equal(findForbiddenDebugLaunch([], {}, packaged), null)
})

test('packaged launch guard allows normal switches; dev and test builds allow debugging', () => {
  const normal = ['--user-data-dir=C:/tmp/profile', '--enable-features=OverlayScrollbar:mode/device']
  assert.equal(findForbiddenDebugLaunch(normal, {}, packaged), null)
  for (const opts of [dev, testBuild]) {
    assert.equal(findForbiddenDebugLaunch(['--remote-debugging-port=9222'], {}, opts), null)
    assert.equal(findForbiddenDebugLaunch(['--inspect=9229'], {}, opts), null)
    assert.equal(
      findForbiddenDebugLaunch([], { NODE_OPTIONS: '--inspect=9229' }, opts),
      null
    )
  }
})

function read(rel) {
  return readFileSync(join(import.meta.dirname, '..', rel), 'utf8')
}

test('main runs the launch guard before single-instance bootstrap and window creation', () => {
  const index = read('src/main/index.ts')
  const guardAt = index.indexOf('findForbiddenDebugLaunch(')
  assert.ok(guardAt >= 0, 'index.ts must call findForbiddenDebugLaunch')
  assert.ok(index.includes('isPackaged: app.isPackaged'), 'index.ts must pass app.isPackaged')
  assert.ok(index.includes('isTestBuild'), 'index.ts must pass the build-time test flag')
  const lockAt = index.indexOf('app.requestSingleInstanceLock()')
  const bootstrapAt = index.indexOf('function bootstrapApp()')
  assert.ok(lockAt > guardAt, 'guard must run before requestSingleInstanceLock')
  assert.ok(bootstrapAt > guardAt, 'guard must run before bootstrapApp')
  assert.ok(index.includes('app.exit(1)'), 'guard must exit the packaged process')
})

test('test-support exposes a build-time test flag and production stub stays false', () => {
  const contract = read('src/main/testSupportContract.ts')
  const prod = read('src/main/testSupport.prod.ts')
  const testModule = read('src/main/testSupport.test.ts')
  assert.match(contract, /isTestBuild/)
  assert.match(prod, /isTestBuild[^]*?=\s*false/)
  assert.match(testModule, /isTestBuild[^]*?=\s*true/)
})

test('packaging flips RunAsNode and inspect fuses in afterPack before signing', () => {
  const config = read('electron-builder.yml')
  assert.match(config, /afterPack:\s*scripts\/apply-electron-fuses\.cjs/)
  assert.match(config, /afterSign:\s*scripts\/evs-vmp-after-sign\.cjs/)
  const hook = read('scripts/apply-electron-fuses.cjs')
  assert.match(hook, /@electron\/fuses/)
  assert.match(hook, /FuseV1Options\.RunAsNode\]\s*:\s*false/)
  assert.match(hook, /FuseV1Options\.EnableNodeCliInspectArguments\]\s*:\s*false/)
  assert.match(hook, /flipFuses\(/)
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.devDependencies['@electron/fuses'], '@electron/fuses must be a devDependency')
})

test('packaging disables the NODE_OPTIONS fuse and docs say it is stripped, not refused', () => {
  const hook = read('scripts/apply-electron-fuses.cjs')
  assert.match(
    hook,
    /FuseV1Options\.EnableNodeOptionsEnvironmentVariable\]\s*:\s*false/,
    'the NODE_OPTIONS fuse must be disabled'
  )
  const doc = read('docs/password-manager-design.md')
  assert.match(doc, /EnableNodeOptionsEnvironmentVariable/)
  assert.match(
    doc,
    /NODE_OPTIONS`? is stripped by the fuse, not refused/i,
    'docs must state the fuse strips NODE_OPTIONS before main runs'
  )
  assert.match(
    doc,
    /stripped[^.]*before[^.]*(main|application|JavaScript)/i,
    'docs must explain the fuse acts before main JS executes'
  )
  assert.match(
    doc,
    /defense-in-depth/i,
    'docs must label the launch guard NODE_OPTIONS check as defense-in-depth'
  )
})
