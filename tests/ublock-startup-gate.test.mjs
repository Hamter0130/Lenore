// uBlock Origin startup readiness gate checks.
// Run with: npm run test:unit  (tests/ublock-startup-gate.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { UblockReadinessGate, isExternalHttpUrl } from '../src/shared/ublockGate.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('only external http(s) URLs are gated; internal/local URLs bypass', () => {
  assert.equal(isExternalHttpUrl('http://example.com/'), true)
  assert.equal(isExternalHttpUrl('https://example.com/path'), true)
  assert.equal(isExternalHttpUrl('HTTPS://EXAMPLE.COM'), true)
  for (const url of [
    'about:blank',
    'chrome-extension://abcdef/popup.html',
    'devtools://devtools/bundled/inspector.html',
    'lenore://newtab',
    'file:///C:/temp/page.html',
    'data:text/html,hi',
    'blob:https://example.com/id',
    ''
  ]) {
    assert.equal(isExternalHttpUrl(url), false, url + ' must bypass the gate')
  }
})

test('pending gate blocks external loads and opens on true readiness', async () => {
  const gate = new UblockReadinessGate()
  // uBlock Origin disabled / never armed: open with zero waiting.
  assert.equal(gate.isOpen('p'), true)
  assert.equal(await gate.wait('p'), true)

  let settle
  gate.arm('p', new Promise((resolve) => { settle = resolve }))
  assert.equal(gate.isOpen('p'), false, 'pending gate must be closed')
  let resolved = false
  const waiting = gate.wait('p').then((value) => {
    resolved = true
    return value
  })
  await Promise.resolve()
  assert.equal(resolved, false, 'wait stays pending until readiness settles')
  settle(true)
  assert.equal(await waiting, true)
  assert.equal(gate.isOpen('p'), true)
  assert.equal(await gate.wait('p'), true, 'resolved fast path stays open')
})

test('rejected or timed-out readiness fails closed and never rejects', async () => {
  const gate = new UblockReadinessGate()
  gate.arm('p', Promise.reject(new Error('timeout')))
  assert.equal(await gate.wait('p'), false)
  assert.equal(gate.isOpen('p'), false, 'failed gate stays closed')
  assert.equal(await gate.wait('p'), false)
  gate.clear('p')
  assert.equal(gate.isOpen('p'), true, 'clearing re-opens when uBO is disabled')
})

test('re-arming ignores stale settlement and keeps the new gate closed', async () => {
  const gate = new UblockReadinessGate()
  let settleFirst
  let settleSecond
  gate.arm('p', new Promise((resolve) => { settleFirst = resolve }))
  gate.arm('p', new Promise((resolve) => { settleSecond = resolve }))
  settleFirst(true)
  await Promise.resolve()
  assert.equal(gate.isOpen('p'), false, 'old readiness must not open the new load')
  settleSecond(false)
  assert.equal(await gate.wait('p'), false)
  assert.equal(gate.isOpen('p'), false)
})

test('session setup starts uBO in the background without awaiting readiness', () => {
  const adblocker = read('../src/main/adblocker.ts')
  assert.ok(adblocker.includes("import { UblockReadinessGate } from '../shared/ublockGate'"))
  const configureStart = adblocker.indexOf('async configureSession(')
  const configure = adblocker.slice(configureStart, adblocker.indexOf('/** True when the native fallback blocker', configureStart))
  assert.ok(configure.includes('void this.loadUblock(ses, partition)'))
  assert.ok(!configure.includes('await this.loadUblock('), 'session setup must not await uBO')
  assert.ok(configure.includes('this.ublockGate.clear(partition)'), 'disabled sessions open the gate')

  const loadStart = adblocker.indexOf('private async loadUblock(')
  const load = adblocker.slice(loadStart, adblocker.indexOf('private async unloadUblock(', loadStart))
  const armAt = load.indexOf('this.ublockGate.arm(partition, readiness)')
  const waitAt = load.indexOf('await this.waitForUblockReady(ext.id)')
  const loadedAt = load.indexOf('loaded: true')
  assert.ok(armAt > 0 && waitAt > armAt && loadedAt > waitAt, 'gate arms before waiting; loaded marks only after ready')
  assert.ok(load.includes('if (!ready)'), 'timeout branch exists')
  assert.ok(load.indexOf('settleGate(false)', waitAt) > waitAt && load.indexOf('settleGate(false)', waitAt) < loadedAt, 'timeout settles the gate closed')
  assert.ok(load.includes('settleGate(true)'))

  const engine = read('../src/main/browserEngine.ts')
  const wrapperStart = engine.indexOf('private ensureSpaceSession(')
  const wrapper = engine.slice(wrapperStart, engine.indexOf('private async setupSpaceSession(', wrapperStart))
  assert.ok(wrapper.includes('this.spaceSessionTasks.get(partition)'), 'concurrent session setup shares one task')
  assert.ok(wrapper.includes('this.spaceSessionTasks.set(partition, task)'))
  const ensureStart = engine.indexOf('private async setupSpaceSession(')
  const ensure = engine.slice(ensureStart, engine.indexOf('private handleSessionCreated =', ensureStart))
  assert.ok(ensure.includes('await adblockManager.configureSession('))
  assert.ok(!ensure.includes('whenUblockReady('), 'Space session setup must not await uBO readiness')
  assert.ok(ensure.includes('this.scheduleUblockReadyHook(ses, partition)'))
  const hookStart = engine.indexOf('private scheduleUblockReadyHook(')
  const hook = engine.slice(hookStart, ensureStart)
  assert.ok(hook.includes('.whenUblockReady(partition)'))
  assert.ok(hook.includes('await this.enableLocalOnlyUblock(partition)'))
})

test('external tab navigations gate before sync/load and fail closed on a blocked page', () => {
  const engine = read('../src/main/browserEngine.ts')

  const guardWaitStart = engine.indexOf('private async waitForExternalUblock(')
  const guardWait = engine.slice(guardWaitStart, engine.indexOf('private showBlockedLocalPage(', guardWaitStart))
  assert.ok(guardWait.includes('if (!isExternalHttpUrl(url)) return true'), 'internal URLs bypass the gate')
  assert.ok(guardWait.indexOf('isUblockReadyForNavigation(partition)') > 0, 'ready fast path is synchronous')
  assert.ok(guardWait.indexOf('isUblockReadyForNavigation(partition)') < guardWait.indexOf('whenUblockReady(partition)'))
  assert.ok(guardWait.includes('if (!partition) return false'), 'missing partition fails closed')

  const loadStart = engine.indexOf('private async loadTabUrl(')
  const load = engine.slice(loadStart, engine.indexOf('private maybeUpgradeNavigation(', loadStart))
  const gateAt = load.indexOf('await this.waitForExternalUblock(meta.partition, prepared.url)')
  const blockAt = load.indexOf('this.showLoadErrorInterstitial(')
  const syncAt = load.indexOf('await shieldManager.syncForNavigation(wc.id, prepared.url)')
  const loadAt = load.indexOf('await wc.loadURL(prepared.url)')
  assert.ok(gateAt > 0 && blockAt > gateAt && blockAt < syncAt && syncAt < loadAt)
  assert.ok(load.includes("'ERR_BLOCKED_BY_CLIENT'"))
  assert.ok(load.includes('-20'))

  const guardStart = engine.indexOf('private guardExternalNavigation(')
  const guard = engine.slice(guardStart, loadStart)
  assert.ok(guard.includes('if (!isExternalHttpUrl(navUrl))'), 'internal navigations bypass the gate')
  const preventAt = guard.indexOf('event.preventDefault()')
  const waitAt = guard.indexOf('adblockManager.whenUblockReady(meta.partition)')
  assert.ok(preventAt > 0 && waitAt > preventAt, 'external navigation/redirect is deferred before waiting')
  assert.ok(guard.includes('this.showLoadErrorInterstitial('))
  assert.ok(guard.includes("'ERR_BLOCKED_BY_CLIENT'"))
  assert.ok(guard.indexOf('this.loadTabUrl(wc, navUrl)') > waitAt, 'ready navigation re-enters the pre-sync load path')

  const handlersStart = engine.indexOf("wc.on('will-navigate'")
  const handlers = engine.slice(handlersStart, engine.indexOf("wc.on('did-fail-load'", handlersStart))
  assert.ok(handlers.includes("this.guardExternalNavigation(wc, navUrl, event, 'navigate')"))
  assert.ok(handlers.includes("this.guardExternalNavigation(wc, navUrl, event, 'redirect')"))
  assert.ok(!handlers.includes('this.maybeUpgradeNavigation('))
})

test('overlay page loads (peek, mini, easel) use the same fail-closed gate', () => {
  const engine = read('../src/main/browserEngine.ts')
  const pageStart = engine.indexOf('private loadPageWhenReady(')
  const page = engine.slice(pageStart, engine.indexOf('private guardExternalNavigation(', pageStart))
  assert.ok(page.includes('this.waitForExternalUblock(partition, url)'))
  assert.ok(page.includes('if (!ready)'))
  assert.ok(page.includes('this.showBlockedLocalPage(wc, url)'))

  assert.ok(engine.includes('this.loadPageWhenReady(wc, partition, next.url)'))
  assert.ok(engine.includes('this.loadPageWhenReady(wc, partition, prepared.url, () => {'))
  assert.ok(engine.includes('this.loadPageWhenReady(wc, entry.partition, prepared.url, () => {'))
  assert.ok(engine.includes('this.loadPageWhenReady(wc, entry.partition, next.url)'))
  assert.ok(!engine.includes('void wc.loadURL(prepared.url)'))
  assert.ok(!engine.includes('void wc.loadURL(next.url)'))

  const easelStart = engine.indexOf('async captureWebForEasel(')
  const easel = engine.slice(easelStart, easelStart + 2500)
  const waitAt = easel.indexOf('await this.waitForExternalUblock(partition, normalized)')
  const loadAt = easel.indexOf('capWin.loadURL(normalized)')
  assert.ok(waitAt > 0 && loadAt > waitAt, 'easel capture waits on the gate before loading')
})

test('settings reconfiguration waits on the shared gate instead of checking loaded early', () => {
  const engine = read('../src/main/browserEngine.ts')
  const updateStart = engine.indexOf('if (adblockChanged) {')
  const update = engine.slice(updateStart, engine.indexOf('if (patch.lenorePrivacyHardening !== undefined', updateStart))
  assert.ok(update.includes('this.cancelUblockReadyHook(partition)'))
  assert.ok(update.includes('await adblockManager.whenUblockReady(partition)'))
  assert.ok(update.indexOf('await adblockManager.whenUblockReady(partition)') < update.indexOf('await this.enableLocalOnlyUblock(partition)'))
})

test('bundled uBO skips redundant managed-storage cache writes during startup', () => {
  const vapi = read('../extensions/ublock-origin/uBlock0.chromium/js/vapi-background.js')
  const start = vapi.indexOf('const cacheManagedStorage = async ( ) => {')
  assert.ok(start > 0, 'cacheManagedStorage exists')
  const end = vapi.indexOf('    return {', start)
  const fn = vapi.slice(start, end)
  // The cached value is read and compared before deciding to write; an
  // unchanged cache and an empty policy both return without calling set().
  const compareAt = fn.indexOf("JSON.stringify(bin.cachedManagedStorage) === JSON.stringify(store)")
  const emptyAt = fn.indexOf('Object.keys(store).length === 0')
  const writeAt = fn.lastIndexOf('vAPI.storage.set({ cachedManagedStorage: store })')
  assert.ok(compareAt > 0 && emptyAt > 0 && writeAt > compareAt && writeAt > emptyAt)
  assert.ok(fn.indexOf('return;', compareAt) > compareAt && fn.indexOf('return;', compareAt) < writeAt)
})

test('active Space session warmup starts right after engine construction and is reused by init', () => {
  const index = read('../src/main/index.ts')
  const constructAt = index.indexOf('engine = new BrowserEngine(')
  const warmAt = index.indexOf('engine.warmActiveSpaceSession()', constructAt)
  const initAt = index.indexOf('await engine.init(mainWindow)', constructAt)
  assert.ok(constructAt > 0 && warmAt > constructAt && initAt > warmAt, 'warmup runs before vault setup and engine.init')

  const engine = read('../src/main/browserEngine.ts')
  const warmStart = engine.indexOf('warmActiveSpaceSession(): void')
  const warm = engine.slice(warmStart, engine.indexOf('private ensureSpaceSession(', warmStart))
  assert.ok(warm.includes('this.ensureSpaceSession(activeSpace)'))
  assert.ok(warm.includes('this.activeSpaceWarmup?.spaceId === activeSpace.id'), 'repeated calls never restart warmup')
  assert.ok(!warm.includes('loadUblock('), 'warmup relies on the deduplicated session/uBO loaders')
  const initStart = engine.indexOf('async init(mainWin: BrowserWindow)')
  const init = engine.slice(initStart, engine.indexOf('destroy(): void', initStart))
  assert.ok(init.includes('await warm.promise'), 'init awaits the early warmup instead of running it twice')
  assert.ok(init.indexOf('await warm.promise') < init.indexOf("if (startup === 'newtab')"))
})
