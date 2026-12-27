// Home-tab search loading overlay: pending reveal wiring + fallbacks.
// Run with: npm run test:unit  (tests/home-reveal.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { IPC_ROLE_POLICIES } from '../src/main/ipcPolicies.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('page-painted acknowledgement is a page-only IPC channel from the main frame', () => {
  assert.deepEqual(IPC_ROLE_POLICIES['lenore:webview-page-painted'], ['page'])
  const index = read('../src/main/index.ts')
  const handlerStart = index.indexOf("on('lenore:webview-page-painted'")
  assert.ok(handlerStart > 0, 'main registers the page-painted channel')
  const handler = index.slice(handlerStart, handlerStart + 900)
  assert.ok(handler.includes('event.senderFrame'), 'checks the sending frame')
  assert.ok(handler.includes('event.sender.mainFrame'), 'compares against the main frame')
  assert.ok(handler.includes('eng.handlePagePainted(event.sender, payload)'))

  const preload = read('../src/preload/webViewPreload.ts')
  const mainFrameAt = preload.indexOf('if (process.isMainFrame) {')
  const sendAt = preload.indexOf("ipcRenderer.send('lenore:webview-page-painted'")
  assert.ok(mainFrameAt > 0 && sendAt > mainFrameAt, 'relay lives inside the main-frame guard')
  const relay = preload.slice(sendAt - 700, sendAt + 500)
  assert.ok(relay.includes('requestAnimationFrame'), 'uses a rendered-frame acknowledgement')
  assert.ok(relay.includes('href: location.href'), 'reports the document URL for commit matching')
  assert.ok(relay.includes("addEventListener('load'"), 'waits for load before the frame callback')
})

test('pending home reveal keeps the home canvas hidden-view state until ready', () => {
  const engine = read('../src/main/browserEngine.ts')
  assert.match(engine, /const HOME_REVEAL_TIMEOUT_MS = 12_000/)
  assert.match(engine, /const HOME_REVEAL_DOM_READY_GRACE_MS = 45/)
  assert.match(engine, /const HOME_REVEAL_BACKGROUND_GRACE_MS = 1_200/)

  const beginStart = engine.indexOf('private beginPendingHomeReveal(')
  const begin = engine.slice(beginStart, engine.indexOf('private notePendingHomeNavigationStart(', beginStart))
  assert.ok(begin.includes('this.cancelPendingHomeReveal(tabId, true)'), 'a newer search replaces the old overlay')
  assert.ok(begin.includes('HOME_REVEAL_TIMEOUT_MS'), 'slow loads reveal on a timeout')
  assert.ok(begin.includes('this.pendingHomeReveals.set(tabId, entry)'))
  assert.ok(begin.includes('this.pendingHomeBackground()'), 'hidden view starts with UI-matched opaque base')

  const revealStart = engine.indexOf('private revealPendingHomeTab(')
  const reveal = engine.slice(revealStart, engine.indexOf('private finalizePendingHomeBackground(', revealStart))
  assert.ok(reveal.includes('entry.revealed = true'))
  assert.ok(reveal.includes("reason === 'paint'"), 'paint ack finalizes immediately')
  assert.ok(reveal.includes('HOME_REVEAL_BACKGROUND_GRACE_MS'), 'background grace prevents a white flash')
  assert.ok(reveal.includes('this.syncVisibleViews()'), 'reveal shows the native view')
  assert.ok(reveal.includes('this.broadcastSnapshot()'), 'reveal drops the homePending flag')
  assert.ok(reveal.includes('!viewEntry || viewEntry.view.webContents.isDestroyed()'), 'missing view cannot strand overlay')

  const domReady = engine.slice(engine.indexOf('private onPendingHomeDomReady('), engine.indexOf('private onPendingHomeLoadFinished('))
  assert.ok(domReady.includes('HOME_REVEAL_DOM_READY_GRACE_MS'))
  const loadDone = engine.slice(engine.indexOf('private onPendingHomeLoadFinished('), revealStart)
  assert.ok(loadDone.includes('this.schedulePendingHomeReveal(tabId, pending, 0,'))

  // Event wiring: dom-ready, stop/load completion, non-http failure, renderer crash.
  const createStart = engine.indexOf('private async createWebViewForTab(')
  const create = engine.slice(createStart, engine.indexOf('private sameUrl(', createStart))
  assert.ok(create.includes("wc.on('dom-ready'"))
  assert.ok(create.includes('this.onPendingHomeDomReady(tab.id, wc)'))
  assert.ok(create.includes('this.onPendingHomeLoadFinished(tab.id, wc)'))
  assert.ok(create.includes("this.revealPendingHomeTab(tab.id, pending.token, 'load-failed')"))
  assert.ok(create.includes("this.revealPendingHomeTab(tab.id, pending.token, 'renderer-gone')"))
  assert.ok(create.includes('this.notePendingHomeNavigationStart(tab.id)'))
  assert.ok(create.includes('this.notePendingHomeNavigationCommit(tab.id, navUrl)'))
  assert.ok(create.includes('this.cancelPendingHomeReveal(tab.id, false)'))
})

test('snapshot, visibility sync and navigation keep pending tabs on the home overlay', () => {
  const engine = read('../src/main/browserEngine.ts')
  const snapshotStart = engine.indexOf('getSnapshot(): AppSnapshot')
  const snapshot = engine.slice(snapshotStart, snapshotStart + 1200)
  assert.ok(snapshot.includes('const homePending = this.isHomeRevealPending(t.id)'))
  assert.ok(snapshot.includes('...(homePending ? { homePending: true } : {})'))

  const syncStart = engine.indexOf('private syncVisibleViews(): void')
  const sync = engine.slice(syncStart, engine.indexOf('if (this.peekView) {', syncStart))
  assert.ok(sync.includes('!this.isHomeRevealPending(activeTab.id)'), 'single view stays hidden while pending')
  assert.ok(sync.includes('!this.isHomeRevealPending(splitPair[0].id)'), 'split left pane stays hidden while pending')
  assert.ok(sync.includes('!this.isHomeRevealPending(splitPair[1].id)'), 'split right pane stays hidden while pending')

  const navStart = engine.indexOf('navigateTab(tabId: string, rawInput: string): void')
  const nav = engine.slice(navStart, engine.indexOf('tabAction(', navStart))
  assert.ok(nav.includes('const keepHomeOverlay = wasHome || Boolean(pendingBefore && !pendingBefore.revealed)'))
  assert.ok(nav.includes('this.beginPendingHomeReveal(tabId, url)'))
  assert.ok(nav.includes('this.cancelPendingHomeReveal(tabId, false)'), 'navigating home clears overlay state')

  const stopStart = engine.indexOf("case 'stop':")
  const stop = engine.slice(stopStart, engine.indexOf("case 'mute':", stopStart))
  assert.ok(stop.includes('this.revealPendingHomeTab(tabId, pending.token, \'stopped\')'), 'stop reveals instead of stranding the overlay')

  // Stale gate waiters from an earlier search must not load over a newer one.
  const loadStart = engine.indexOf('private async loadTabUrl(')
  const load = engine.slice(loadStart, engine.indexOf('private maybeUpgradeNavigation(', loadStart))
  assert.ok(load.includes('this.navigationEpochs.set(wc.id, epoch)'))
  const gateAt = load.indexOf('await this.waitForExternalUblock(')
  const staleAfterGate = load.indexOf('if (stale()) return', gateAt)
  const syncAt = load.indexOf('await shieldManager.syncForNavigation(')
  const staleAfterSync = load.indexOf('if (stale()) return', syncAt)
  assert.ok(gateAt > 0 && staleAfterGate > gateAt && staleAfterGate < syncAt)
  assert.ok(syncAt > 0 && staleAfterSync > syncAt, 'epoch checked again after the shield sync await')
  assert.ok(load.includes('if (!stale()) {'), 'blocked page only shows for the current load')

  // Snapshot flag is transient: never written on the stored tab record.
  const createTabStart = engine.indexOf('const tab: BrowserTab = {')
  const storedTab = engine.slice(createTabStart, engine.indexOf('store.tabs.push(tab)', createTabStart))
  assert.ok(!storedTab.includes('homePending'), 'homePending must not be persisted on BrowserTab')
})

test('theme changes and teardown respect pending reveal state and timers', () => {
  const engine = read('../src/main/browserEngine.ts')
  const themeStart = engine.indexOf('setWebsiteTheme(mode: WebsiteTheme): void')
  const theme = engine.slice(themeStart, engine.indexOf('private applyWebsiteThemeToWebContents(', themeStart))
  assert.ok(theme.includes('this.pendingHomeBackground()'), 'unrevealed views follow the UI tone')
  assert.ok(theme.includes('this.finalizePendingHomeBackground(entry.tabId)'), 'revealed grace entries finalize on theme change')

  const destroyStart = engine.indexOf('destroy(): void')
  const destroy = engine.slice(destroyStart, engine.indexOf('destroySidebarOverlayView()', destroyStart))
  assert.ok(destroy.includes('this.clearPendingRevealTimers(entry)'))
  assert.ok(destroy.includes('this.pendingHomeReveals.clear()'))
  assert.ok(destroy.includes('this.navigationEpochs.clear()'))

  const hibernateStart = engine.indexOf('hibernateTab(tabId: string): void')
  const hibernate = engine.slice(hibernateStart, hibernateStart + 500)
  assert.ok(hibernate.includes('this.cancelPendingHomeReveal(tabId, false)'))
})

test('renderer keeps HomePage mounted with a non-shifting loading indicator', () => {
  const app = read('../src/renderer/src/App.tsx')
  assert.ok(app.includes("!activeTab || isHomeUrl(activeTab.url) || activeTab.homePending === true"))
  assert.ok(app.includes("const home = !easel && (!tab.url || isHomeUrl(tab.url) || tab.homePending === true)"))
  assert.ok(app.includes('loading={activeTab?.homePending === true}'))
  assert.ok(app.includes('loading={tab.homePending === true}'))

  const home = read('../src/renderer/src/components/HomePage.tsx')
  assert.ok(home.includes('loading?: boolean'))
  assert.ok(home.includes('loading = false'))
  const loadingAt = home.indexOf('data-home-loading')
  assert.ok(loadingAt > 0)
  const loadingBlock = home.slice(loadingAt - 400, loadingAt + 900)
  assert.ok(loadingBlock.includes('pointer-events-none'), 'indicator must not block a second search')
  assert.ok(loadingBlock.includes('absolute left-1/2'), 'indicator must not shift the home layout')
  assert.ok(loadingBlock.includes('animate-spin'), 'small loading spinner')
  const formAt = home.indexOf('<form data-home-search-form')
  const formEnd = home.indexOf('</form>', formAt)
  assert.ok(loadingAt > formAt && loadingAt < formEnd, 'indicator lives inside the relative search form without layout flow')

  const types = read('../src/shared/types.ts')
  const tabStart = types.indexOf('export interface BrowserTab {')
  const tab = types.slice(tabStart, types.indexOf('export interface ArchivedTab', tabStart))
  assert.ok(tab.includes('homePending?: boolean'))
})
