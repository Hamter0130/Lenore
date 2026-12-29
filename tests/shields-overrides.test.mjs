// Shields popup override notes + pre-load script-policy wiring checks.
// Run with: npm run test:unit  (tests/shields-overrides.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  shieldOverrideCount,
  shieldOverrideNote,
  shieldOverrideSummary,
  withShieldOverrideNote
} from '../src/shared/shieldControls.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('shieldOverrideNote is empty when the effective value equals the global default', () => {
  assert.equal(shieldOverrideNote(true, true), '')
  assert.equal(shieldOverrideNote(false, false), '')
  assert.equal(withShieldOverrideNote('Base.', true, true), 'Base.')
})

test('shieldOverrideNote says when a shield is off for this site only while on globally', () => {
  const note = shieldOverrideNote(false, true)
  assert.match(note, /^Off for this site only/)
  assert.match(note, /on by default for other sites/)
  assert.match(note, /Settings > Privacy/)
  // The real-world case: global Block scripts ON, eff.org override OFF.
  const hint = withShieldOverrideNote('Blocks page and third-party JavaScript.', false, true)
  assert.ok(hint.startsWith('Blocks page and third-party JavaScript. Off for this site only'))
})

test('shieldOverrideNote says when a shield is on for this site only while off globally', () => {
  const note = shieldOverrideNote(true, false)
  assert.match(note, /^On for this site only/)
  assert.match(note, /off by default for other sites/)
})

test('shieldOverrideNote stays silent when Shields are down for this site', () => {
  // Master switch off explains the effective "off"; do not claim a per-site override.
  assert.equal(shieldOverrideNote(false, true, false), '')
  assert.equal(shieldOverrideNote(true, false, false), '')
  assert.equal(withShieldOverrideNote('Base.', false, true, false), 'Base.')
})

test('shieldOverrideCount counts settings that differ from the global defaults in either direction', () => {
  const base = {
    enabled: true,
    httpsUpgrade: true,
    blockFingerprinting: true,
    stripTrackingParams: true,
    blockScripts: false,
    forgetOnClose: false,
    globalHttpsUpgrade: true,
    globalBlockFingerprinting: true,
    globalStripTrackingParams: true,
    globalBlockScripts: false,
    globalForgetOnClose: false
  }
  assert.equal(shieldOverrideCount(base), 0)
  // eff.org in the real profile: global scripts/forget ON, site override OFF.
  assert.equal(
    shieldOverrideCount({ ...base, blockScripts: false, forgetOnClose: false, globalBlockScripts: true, globalForgetOnClose: true }),
    2
  )
  // Site turns ON protections that are globally OFF (Brave allows both directions).
  assert.equal(
    shieldOverrideCount({ ...base, blockFingerprinting: true, globalBlockFingerprinting: false }),
    1
  )
  // Shields down for the site: the master switch explains it, no overrides counted.
  assert.equal(
    shieldOverrideCount({ ...base, enabled: false, blockScripts: false, globalBlockScripts: true }),
    0
  )
  assert.equal(shieldOverrideSummary(0), '')
  assert.equal(shieldOverrideSummary(1), '1 setting is overridden for this site.')
  assert.equal(shieldOverrideSummary(3), '3 settings are overridden for this site.')
})

test('Shields popup surfaces global-vs-override for scripts, forget and the other global controls', () => {
  const popup = read('../src/renderer/src/components/ShieldsPopup.tsx')
  assert.ok(popup.includes("from '../../../shared/shieldControls'"))
  for (const [key, global] of [
    ['blockScripts', 's.globalBlockScripts'],
    ['forgetOnClose', 's.globalForgetOnClose'],
    ['blockFingerprinting', 's.globalBlockFingerprinting'],
    ['httpsUpgrade', 's.globalHttpsUpgrade'],
    ['stripTrackingParams', 's.globalStripTrackingParams']
  ]) {
    // Compare the call arguments with flexible indentation: the scripts row is
    // nested inside the uBO-availability ternary.
    const noteCall = new RegExp(
      `valueOf\\('${key}'\\),\\s+${global.replace('.', '\\.')},\\s+shieldsUp`
    )
    assert.ok(
      popup.includes(`withShieldOverrideNote(`) && noteCall.test(popup),
      `tooltip note wired for ${key} vs ${global}`
    )
    assert.ok(popup.includes(`overrideBadge(valueOf('${key}'), ${global})`), `badge wired for ${key}`)
  }
  assert.ok(popup.includes('data-shield-override'), 'override badge is rendered in the popup')
  assert.ok(popup.includes("shieldOverrideNote(effective, global, Boolean(s?.enabled))"))
})

test('Brave-style popup: controls stay interactive while Shields are up and carry an optimistic value', () => {
  const popup = read('../src/renderer/src/components/ShieldsPopup.tsx')
  // No row is gated on the shared busy lock or on uBlock Origin being loaded:
  // the only reason an individual control is disabled is Shields being down.
  assert.ok(!popup.includes('adsDisabled'), 'rows no longer depend on adblockerPerSite')
  const rowBlocks = popup.split('<ControlRow').slice(1)
  const rowsById = new Map()
  for (const block of rowBlocks) {
    const id = /testId="([a-z]+)"/.exec(block)
    // Stop at the row's own closing tag, not the icon's self-closing SVG.
    const close = block.indexOf('\n          />')
    if (id) rowsById.set(id[1], close > 0 ? block.slice(0, close) : block)
  }
  for (const id of ['ads', 'https', 'fingerprint', 'strip', 'scripts', 'forget']) {
    const row = rowsById.get(id)
    assert.ok(row, 'row ' + id + ' exists')
    // Block scripts is enforced by uBlock Origin, so that row is also disabled
    // (with a "Requires uBlock Origin" note) while uBO is off in Settings.
    const expectedDisabled =
      id === 'scripts' ? 'disabled={!shieldsUp || !uboOn}' : 'disabled={!shieldsUp}'
    assert.ok(row.includes(expectedDisabled), id + ' disabled state matches')
    assert.ok(!row.includes('busy !== null'), id + ' is not dimmed by an in-flight action')
    assert.ok(row.includes(`onChange={() => toggle('${id === 'ads' ? 'blockAdsTrackers' : id === 'fingerprint' ? 'blockFingerprinting' : id === 'strip' ? 'stripTrackingParams' : id === 'scripts' ? 'blockScripts' : id === 'forget' ? 'forgetOnClose' : 'httpsUpgrade'}')}`), id + ' toggles its own rule field')
  }
  // Optimistic click handling: flip at once, persist, clear when confirmed.
  assert.ok(popup.includes('rememberPending(tabId, key, next)'))
  assert.ok(popup.includes(`window.lenore\n      .setShieldRule(tabId, { [key]: next })`))
  assert.ok(popup.includes('forgetPending(tabId, key)'))
  assert.ok(popup.includes("onChange={() => toggle('enabled')}"), 'master switch uses the optimistic toggle')
  assert.ok(!popup.match(/setShieldRule\(s\.tabId, \{ enabled/), 'master switch no longer waits on a busy lock')
})

test('Brave-style popup: override bar offers a one-click reset to global defaults', () => {
  const popup = read('../src/renderer/src/components/ShieldsPopup.tsx')
  assert.ok(popup.includes('data-shield-override-bar'), 'override bar exists')
  assert.ok(popup.includes('data-shield-override-count'))
  assert.ok(popup.includes('{shieldOverrideSummary(overrideCount)}'))
  assert.ok(popup.includes('data-shield-reset-overrides'), 'reset button in the override bar')
  assert.ok(popup.includes('onClick={resetSite}'))
  assert.ok(popup.includes('Reset to defaults'))
  assert.ok(popup.includes('const overrideCount = shieldOverrideCount({'))
  // Footer reset icon also uses the shared reset path and no longer waits on busy.
  const footer = popup.slice(popup.indexOf('data-shield-reset\n'))
  assert.ok(footer.includes('onClick={resetSite}'))
  assert.ok(footer.includes('disabled={!s.hasSiteRule}'))
  const resetSite = popup.slice(popup.indexOf('const resetSite = '), popup.indexOf('const resetSite = ') + 400)
  assert.ok(resetSite.includes('resetShieldRule(tabId)'))
  assert.ok(resetSite.includes('setPending({ tabId, values: {} })'))
})

test('ShieldManager pushes the destination policy before load and verifies it at commit', () => {
  const shields = read('../src/main/shields.ts')
  // Explicit destination URL support: the live document must not override the destination.
  assert.match(shields, /private tabTarget\(\s*wcId: number,\s*explicitUrl\?: string\s*\)/)
  assert.match(shields, /if \(explicitUrl !== undefined\) \{/)
  // Per-tab readiness marker + helpers.
  assert.match(shields, /private blockScriptsReady = new Map<number, \{ hostname: string; blocked: boolean \}>\(\)/)
  assert.match(shields, /isBlockScriptsReady\(wcId: number, hostname: string, blocked: boolean\): boolean/)
  assert.match(shields, /async syncForNavigation\(wcId: number, url: string\): Promise<boolean>/)
  assert.match(shields, /async prepareForNavigation\(wcId: number, url: string\): Promise<void>/)
  assert.match(shields, /needsBlockScriptsPolicy\(wcId: number, url: string\): boolean/)
  // syncForNavigation marks ready only through a remembered push for the explicit URL.
  const syncNav = shields.slice(
    shields.indexOf('async syncForNavigation('),
    shields.indexOf('async prepareForNavigation(')
  )
  assert.ok(syncNav.includes('this.pushRulesToUbo(wcId, true, true, url, true)'))
  assert.ok(syncNav.includes('this.isBlockScriptsReady(wcId, hostname, eff.blockScripts)'))
  // Best-effort push never remembers readiness.
  const prepare = shields.slice(
    shields.indexOf('async prepareForNavigation('),
    shields.indexOf('async prepareForNavigation(') + 1400
  )
  assert.ok(prepare.includes('this.pushRulesToUbo(wcId, true, true, url, false)'))
  // Readiness is dropped when the webContents is registered or retired.
  const register = shields.slice(shields.indexOf('registerWebContents(wcId: number'), shields.indexOf('forgetPartition(partition: string)'))
  assert.ok(register.includes('this.blockScriptsReady.delete(wcId)'))
  const unregister = shields.slice(shields.indexOf('unregisterWebContents(wcId: number)'), shields.indexOf('getMeta(wcId: number)'))
  assert.ok(unregister.includes('this.blockScriptsReady.delete(wcId)'))
  // Only a handled uBO switch request counts as synced.
  assert.ok(shields.includes('scriptsSynced = (await scriptsJob) != null'))
})

test('browserEngine applies the script policy before loads and once at commit', () => {
  const engine = read('../src/main/browserEngine.ts')
  const load = engine.slice(engine.indexOf('private async loadTabUrl('), engine.indexOf('private maybeUpgradeNavigation('))
  const syncAt = load.indexOf('await shieldManager.syncForNavigation(wc.id, prepared.url)')
  const loadAt = load.indexOf('await wc.loadURL(prepared.url)')
  assert.ok(syncAt > 0 && loadAt > syncAt, 'loadTabUrl awaits syncForNavigation before loadURL')
  const upgrade = engine.slice(engine.indexOf('private maybeUpgradeNavigation('), engine.indexOf('private ensureDocumentScriptPolicy('))
  assert.ok(upgrade.includes('await shieldManager.syncForNavigation(wc.id, prepared.url)'))
  assert.ok(upgrade.indexOf('await shieldManager.syncForNavigation') < upgrade.indexOf('await wc.loadURL(prepared.url)'))
  // The tab view's own handlers (peek/mini windows register their own
  // did-navigate listeners earlier in the file).
  const handlerStart = engine.indexOf("wc.on('did-start-navigation', (details) =>")
  assert.ok(handlerStart > 0)
  const start = engine.slice(handlerStart, engine.indexOf("wc.once('destroyed'", handlerStart))
  assert.ok(start.includes('void shieldManager.prepareForNavigation(wc.id, details.url)'))
  const commitStart = engine.indexOf("wc.on('did-navigate', (_e, navUrl)", handlerStart)
  assert.ok(commitStart > handlerStart)
  const commit = engine.slice(commitStart, engine.indexOf("wc.on('did-navigate-in-page'", commitStart))
  assert.ok(commit.includes("shieldManager.noteTabNavigation(wc.id, navUrl, 'commit', t?.title || '')"))
  assert.ok(commit.includes('this.ensureDocumentScriptPolicy(wc, tab.id, navUrl)'))
  const ensure = engine.slice(engine.indexOf('private ensureDocumentScriptPolicy('), engine.indexOf('private refreshShieldsForWebContents('))
  assert.ok(ensure.includes('if (!shieldManager.needsBlockScriptsPolicy(wc.id, navUrl)) return'))
  assert.ok(ensure.includes('.syncForNavigation(wc.id, navUrl)'))
  assert.ok(ensure.includes('if (live && !this.sameUrl(live, navUrl)) return'))
  assert.ok(ensure.includes('wc.reloadIgnoringCache()'))
  assert.equal((ensure.match(/reloadIgnoringCache\(\)/g) || []).length, 1, 'at most one reload path')
})

test('Brave-style overrides in the main process: per-site ON wins when the global default is OFF', () => {
  const shields = read('../src/main/shields.ts')
  // effectiveFrom: an explicit per-site value wins in either direction; only
  // an omitted key (undefined) inherits the global default.
  const effectiveStart = shields.indexOf('private effectiveFrom(')
  const effective = shields.slice(effectiveStart, shields.indexOf('registerWebContents(', effectiveStart))
  assert.ok(effective.includes('httpsUpgrade: enabled && (rule.httpsUpgrade ?? settings.shieldsHttpsUpgrade !== false)'))
  assert.ok(
    effective.includes(
      'blockFingerprinting:\n        enabled && (rule.blockFingerprinting ?? settings.shieldsBlockFingerprinting !== false)'
    )
  )
  assert.ok(
    effective.includes('stripTrackingParams:\n        enabled && (rule.stripTrackingParams ?? settings.shieldsStripTrackingParams !== false)')
  )
  // Block scripts is enforced by uBlock Origin, so the effective value is
  // gated on uBO being enabled in Settings.
  assert.ok(effective.includes('const ublockOriginOn = settings.enableUblockOrigin !== false'))
  assert.ok(
    effective.includes(
      'blockScripts:\n        enabled && ublockOriginOn && (rule.blockScripts ?? settings.shieldsBlockScripts === true)'
    )
  )
  assert.ok(effective.includes('forgetOnClose: enabled && (rule.forgetOnClose ?? settings.shieldsForgetOnClose === true)'))
  // No legacy AND-gating left that would make ON-overrides impossible.
  assert.ok(!effective.includes('enabled && settings.shieldsHttpsUpgrade !== false'))
  assert.ok(!effective.includes('enabled && settings.shieldsBlockFingerprinting !== false'))
  assert.ok(!effective.includes('settings.shieldsStripTrackingParams !== false &&'))

  // setRule: keys are dropped only when equal to the current global default,
  // so true is stored when the global default is OFF and false when it is ON.
  const setStart = shields.indexOf('setRule(partition: string')
  const setRule = shields.slice(setStart, shields.indexOf('resetRule(partition: string', setStart))
  assert.ok(!/if \(next\.httpsUpgrade === true\) delete next\.httpsUpgrade/.test(setRule))
  assert.ok(!/if \(next\.blockFingerprinting === true\) delete next\.blockFingerprinting/.test(setRule))
  assert.ok(setRule.includes('next.httpsUpgrade === (settings.shieldsHttpsUpgrade !== false)'))
  assert.ok(setRule.includes('next.blockFingerprinting === (settings.shieldsBlockFingerprinting !== false)'))
  assert.ok(setRule.includes('next.blockScripts === (settings.shieldsBlockScripts === true)'))
  assert.ok(setRule.includes('next.forgetOnClose === (settings.shieldsForgetOnClose === true)'))
  assert.ok(setRule.includes('next.stripTrackingParams === (settings.shieldsStripTrackingParams !== false)'))
  // The rule is dropped entirely when nothing overrides the global defaults.
  assert.ok(setRule.includes('if (Object.keys(next).length === 0) {'))
  assert.ok(setRule.includes('delete settings.shieldSiteRules[key]'))
})

test('Brave-style overrides reach the popup immediately, before uBlock Origin catches up', () => {
  const engine = read('../src/main/browserEngine.ts')
  const setStart = engine.indexOf('async setShieldRule(')
  const setBlock = engine.slice(setStart, engine.indexOf('async resetShieldRule(', setStart))
  const persistAt = setBlock.indexOf('shieldManager.setRule(partition, domain, clean)')
  const applyAt = setBlock.indexOf('await shieldManager.applyRuleToTab(wc.id, clean)')
  const firstBroadcast = setBlock.indexOf('this.broadcastSnapshot()')
  assert.ok(persistAt > 0 && applyAt > persistAt, 'rule is persisted before apply')
  assert.ok(firstBroadcast > persistAt && firstBroadcast < applyAt, 'snapshot is broadcast right after setRule, before applyRuleToTab')
  // Per-site boolean fields are all forwarded (so ON-overrides can be saved).
  for (const field of ['enabled', 'blockAdsTrackers', 'httpsUpgrade', 'blockFingerprinting', 'blockScripts', 'forgetOnClose', 'stripTrackingParams']) {
    assert.ok(setBlock.includes(`clean.${field} = patch.${field}`), 'setShieldRule forwards ' + field)
  }

  const resetStart = engine.indexOf('async resetShieldRule(')
  const resetBlock = engine.slice(resetStart, resetStart + 2500)
  const resetAt = resetBlock.indexOf('shieldManager.resetRule(partition, domain)')
  const syncAt = resetBlock.indexOf('await shieldManager.syncTab(wc.id)')
  const resetBroadcast = resetBlock.indexOf('this.broadcastSnapshot()')
  assert.ok(resetAt > 0 && syncAt > resetAt)
  assert.ok(resetBroadcast > resetAt && resetBroadcast < syncAt, 'reset broadcasts the inherited defaults before syncing uBO')
})

test('uBlock Origin is reported loaded only once its background can actually filter', () => {
  const adblocker = read('../src/main/adblocker.ts')
  const loadStart = adblocker.indexOf('private async loadUblock(')
  const loadEnd = adblocker.indexOf('private async unloadUblock(', loadStart)
  assert.ok(loadStart > 0 && loadEnd > loadStart)
  const load = adblocker.slice(loadStart, loadEnd)
  const waitCall = load.indexOf('await this.waitForUblockReady(ext.id)')
  const loadedAt = load.indexOf('loaded: true')
  assert.ok(waitCall > 0 && loadedAt > waitCall, 'waits for readyToFilter before marking uBO loaded')
  const waitStart = adblocker.indexOf('private async waitForUblockReady(')
  assert.ok(waitStart > 0 && waitStart < loadStart)
  const wait = adblocker.slice(waitStart, loadStart)
  assert.ok(wait.includes('readyToFilter === true'), 'checks uBO readyToFilter')
  assert.ok(wait.includes("w.getType() === 'backgroundPage'"), 'looks at the extension background page')
  assert.ok(wait.includes('Date.now() < deadline'), 'bounded wait')
  // Every Space session is awaited before its first tab can load. The public
  // wrapper dedupes setupSpaceSession per partition; the setup awaits configure.
  const engine = read('../src/main/browserEngine.ts')
  const wrapperStart = engine.indexOf('private ensureSpaceSession(')
  const wrapper = engine.slice(wrapperStart, engine.indexOf('private async setupSpaceSession(', wrapperStart))
  assert.ok(wrapperStart > 0 && wrapper.includes('this.spaceSessionTasks.get(partition)'))
  assert.ok(wrapper.includes('this.spaceSessionTasks.set(partition, task)'))
  const setupStart = engine.indexOf('private async setupSpaceSession(')
  const setup = engine.slice(setupStart, engine.indexOf('private handleSessionCreated =', setupStart))
  assert.ok(setupStart > 0 && setup.indexOf('await adblockManager.configureSession(') > 0)
})
