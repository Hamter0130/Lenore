// Resource-management audit follow-ups: sleep guards (active downloads +
// unsaved forms), hidden-view detaching, Space-switch hibernation, and aux-view
// background throttling. Pure helpers + source contracts only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canSleepTab, isSleepProtected } from '../src/shared/tabSleep.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

test('active downloads protect every tab in their Space from sleeping', () => {
  const guard = {
    activeTabId: 'active',
    splitTabs: null,
    activeDownloadSpaceIds: new Set(['space-work'])
  }
  const base = { id: 'bg', tier: 'today', spaceId: 'space-work', lastActiveAt: 0 }
  const ctx = { ...guard, sleepAfterSeconds: 900, now: 9_000_000 }

  assert.equal(isSleepProtected(base, guard), true)
  assert.equal(canSleepTab(base, ctx), false)
  // Another Space without an active download can still sleep normally.
  assert.equal(isSleepProtected({ ...base, spaceId: 'space-personal' }, guard), false)
  assert.equal(canSleepTab({ ...base, spaceId: 'space-personal' }, ctx), true)
  // No download set at all keeps the previous behaviour.
  assert.equal(
    isSleepProtected(base, { activeTabId: 'active', splitTabs: null }),
    false
  )
})

test('unsaved-form guard: probe version never prompts and keeps blocking pages awake', () => {
  const engine = read('src/main/browserEngine.ts')
  assert.match(
    engine,
    /private confirmPageUnload\(\s*wc: WebContents,\s*mode: 'prompt' \| 'probe' = 'prompt'\s*\): Promise<boolean>/
  )
  const fnStart = engine.indexOf('private confirmPageUnload(')
  const fn = engine.slice(fnStart, engine.indexOf('async closeTab(', fnStart))
  assert.match(fn, /if \(mode === 'probe'\) \{[\s\S]{0,220}resolve\(false\)/)
  assert.match(fn, /resolve\(mode === 'probe' \? false : true\)/)
  // The manual close path still shows the Leave / Stay prompt.
  assert.match(fn, /title: 'Leave site\? - Lenore'/)
  assert.match(fn, /buttons: \['Stay', 'Leave'\]/)

  // Automatic discard paths go through the silent probe.
  const probeStart = engine.indexOf('private async probeHibernateGuard(')
  const probe = engine.slice(probeStart, engine.indexOf('private async tryHibernateTab(', probeStart))
  assert.match(probe, /this\.hasActiveDownloadForTab\(tab\)/)
  assert.match(probe, /this\.confirmPageUnload\(wc, 'probe'\)/)
})

test('auto-sleep, cap eviction, hibernate-inactive and manual sleep use the guarded discard', () => {
  const engine = read('src/main/browserEngine.ts')

  // Shared guard includes progress downloads per Space.
  const guardStart = engine.indexOf('private buildSleepGuard(')
  const guardFn = engine.slice(guardStart, engine.indexOf('private hasActiveDownloadForTab(', guardStart))
  assert.match(guardFn, /download\.state === 'progressing'/)
  assert.match(guardFn, /activeDownloadSpaceIds/)

  // tryHibernate probes first, re-checks the view identity, then hibernates.
  const tryStart = engine.indexOf('private async tryHibernateTab(')
  const tryFn = engine.slice(tryStart, engine.indexOf('private async hibernateSpaceTabs(', tryStart))
  assert.match(tryFn, /await this\.probeHibernateGuard\(tabId\)/)
  assert.match(tryFn, /if \(this\.views\.get\(tabId\) !== entry\) return false/)
  assert.match(tryFn, /this\.hibernateTab\(tabId\)/)

  // Idle auto-sleep + auto-archive both await the guarded discard; overlapping
  // 15-second maintenance passes are suppressed while a probe is pending.
  assert.match(engine, /if \(this\.maintenanceInFlight\) return/)
  assert.match(engine, /if \(await this\.tryHibernateTab\(tabId\)\) changed = true/)
  assert.match(engine, /this\.views\.has\(tab\.id\) && !\(await this\.tryHibernateTab\(tab\.id\)\)/)

  // Cap eviction is async and checks the fresh guard before discarding.
  assert.match(engine, /private async enforceMaxAwakeTabs\(/)
  const enforceStart = engine.indexOf('private async enforceMaxAwakeTabs(')
  const enforceFn = engine.slice(enforceStart, engine.indexOf('hibernateTab(tabId: string)', enforceStart))
  assert.match(enforceFn, /const guard = this\.buildSleepGuard\(protectedTabId, store\.splitTabs\)/)
  assert.match(enforceFn, /!isSleepProtected\(t, guard\)/)
  assert.match(enforceFn, /await this\.tryHibernateTab\(tab\.id\)/)

  // Hibernate Inactive + manual per-tab Sleep run the same guards.
  assert.match(engine, /async hibernateInactiveTabs\(\): Promise<number>/)
  const inactiveStart = engine.indexOf('async hibernateInactiveTabs(')
  const inactiveFn = engine.slice(inactiveStart, engine.indexOf('async sleepTab(', inactiveStart))
  assert.match(inactiveFn, /isSleepProtected\(tab, guard\)/)
  assert.match(inactiveFn, /await this\.tryHibernateTab\(tabId\)/)
  assert.match(engine, /async sleepTab\(tabId: string\): Promise<boolean>/)
  const sleepStart = engine.indexOf('async sleepTab(')
  const sleepFn = engine.slice(sleepStart, engine.indexOf('async wakeTabById(', sleepStart))
  assert.match(sleepFn, /const allowed = await this\.probeHibernateGuard\(tabId\)/)
  // Guard runs before split/focus mutation so a blocked tab stays untouched.
  assert.ok(sleepFn.indexOf('probeHibernateGuard') < sleepFn.indexOf('store.splitTabs?.includes(tabId)'))
})

test('syncVisibleViews removes hidden page views and attaches visible panes in one step', () => {
  const engine = read('src/main/browserEngine.ts')
  const start = engine.indexOf('private syncVisibleViews(')
  const fn = engine.slice(start, engine.indexOf('private handleWindowResize', start))

  assert.match(fn, /const visiblePaneIds = new Set<string>\(\)/)
  // Visible panes get their final bounds/visibility before attaching so
  // closing Settings / Theme Studio paints in one step.
  assert.match(
    fn,
    /entry\.view\.setBounds\(pane\.bounds\)\s*entry\.view\.setVisible\(true\)\s*if \(!this\.mainWin\.contentView\.children\.includes\(entry\.view\)\) \{\s*this\.mainWin\.contentView\.addChildView\(entry\.view\)\s*\}/
  )
  // Hidden tabs and other Spaces are detached from contentView, not just hidden.
  assert.match(
    fn,
    /if \(visiblePaneIds\.has\(tabId\)\) continue\s*if \(this\.mainWin\.contentView\.children\.includes\(entry\.view\)\) \{\s*this\.mainWin\.contentView\.removeChildView\(entry\.view\)\s*\}\s*entry\.view\.setVisible\(false\)/
  )
  // HTML fullscreen also detaches non-fullscreen views.
  assert.match(
    fn,
    /this\.mainWin\.contentView\.removeChildView\(entry\.view\)[\s\S]{0,80}entry\.view\.setVisible\(false\)/
  )
})

test('switchSpace hibernates the previous Space tabs behind the shared guards', () => {
  const engine = read('src/main/browserEngine.ts')
  const start = engine.indexOf('async switchSpace(')
  const fn = engine.slice(start, engine.indexOf('async createSpace(', start))
  assert.match(fn, /if \(previousSpace && previousSpace\.id !== spaceId\) \{\s*await this\.hibernateSpaceTabs\(previousSpace\.id\)\s*\}/)

  const helperStart = engine.indexOf('private async hibernateSpaceTabs(')
  const helper = engine.slice(helperStart, engine.indexOf('private async enforceMaxAwakeTabs(', helperStart))
  assert.match(helper, /tab\.spaceId !== spaceId \|\| tab\.tier === 'favorite'/)
  assert.match(helper, /isSleepProtected\(tab, guard\)/)
  assert.match(helper, /await this\.tryHibernateTab\(tabId\)/)
})

test('background throttling: no aux opt-outs remain and no renderer-backgrounding disable flag exists', () => {
  const engine = read('src/main/browserEngine.ts')
  const vault = read('src/main/vaultOverlayWindow.ts')
  const index = read('src/main/index.ts')

  // Every WebContentsView/BrowserWindow pref in engine + vault overlay throttles
  // backgrounded renderers; page views still keep explicit true.
  assert.doesNotMatch(engine, /backgroundThrottling:\s*false/)
  assert.doesNotMatch(vault, /backgroundThrottling:\s*false/)
  assert.match(engine, /backgroundThrottling:\s*true/)
  assert.match(vault, /backgroundThrottling:\s*true/)

  // The shell still opts out only while Edge-to-Edge needs the hidden shell
  // to react, and always restores throttling afterwards.
  assert.match(engine, /private syncShellBackgroundThrottling\(\): void/)
  assert.match(engine, /setBackgroundThrottling\(false\)/)
  assert.match(engine, /setBackgroundThrottling\(true\)/)

  assert.doesNotMatch(index, /disable-renderer-backgrounding/)
  assert.doesNotMatch(engine, /disable-renderer-backgrounding/)
})
