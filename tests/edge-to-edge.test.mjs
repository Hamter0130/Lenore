// Edge-to-Edge / Compact Mode (Zen-style hover-reveal chrome): pure helpers
// used by the main-process edge watcher and the shell, plus static wiring
// checks so the renderer / engine / stylesheet keep agreeing on the contract.
// Run with: npm run test:unit  (tests/edge-to-edge.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  EDGE_KEEP_OPEN_SLACK_PX,
  EDGE_REVEAL_PX,
  EDGE_TO_EDGE_MODES,
  NOTCH_STRIP_HEIGHT,
  SHELL_HEADER_HEIGHT,
  TOPBAR_STRIP_HEIGHT,
  edgeHidesSidebar,
  edgeHidesToolbar,
  edgeNeedsReactiveShell,
  edgeSidebarAutoHide,
  edgeSidebarFloating,
  edgeToEdgeEnabled,
  edgeToolbarChromeHeight,
  edgeToolbarCollapsed,
  normalizeEdgeToEdge
} from '../src/shared/edgeToEdge.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('normalizeEdgeToEdge accepts the four modes and falls back to off', () => {
  assert.deepEqual([...EDGE_TO_EDGE_MODES], ['off', 'hide-sidebar', 'hide-toolbar', 'hide-both'])
  for (const mode of EDGE_TO_EDGE_MODES) assert.equal(normalizeEdgeToEdge(mode), mode)
  for (const bad of [undefined, null, '', 'edge', 'HIDE-BOTH', 1, {}, []]) {
    assert.equal(normalizeEdgeToEdge(bad), 'off', `bad value ${JSON.stringify(bad)}`)
  }
})

test('mode predicates split sidebar vs toolbar hiding', () => {
  // off: nothing hidden, no zero-gap frame
  assert.equal(edgeToEdgeEnabled('off'), false)
  assert.equal(edgeHidesSidebar('off'), false)
  assert.equal(edgeHidesToolbar('off'), false)
  // hide-sidebar
  assert.equal(edgeToEdgeEnabled('hide-sidebar'), true)
  assert.equal(edgeHidesSidebar('hide-sidebar'), true)
  assert.equal(edgeHidesToolbar('hide-sidebar'), false)
  // hide-toolbar
  assert.equal(edgeToEdgeEnabled('hide-toolbar'), true)
  assert.equal(edgeHidesSidebar('hide-toolbar'), false)
  assert.equal(edgeHidesToolbar('hide-toolbar'), true)
  // hide-both
  assert.equal(edgeToEdgeEnabled('hide-both'), true)
  assert.equal(edgeHidesSidebar('hide-both'), true)
  assert.equal(edgeHidesToolbar('hide-both'), true)
  // unknown behaves like off
  assert.equal(edgeHidesSidebar('nope'), false)
  assert.equal(edgeHidesToolbar(undefined), false)
})

test('toolbar chrome height covers strip + header per tab layout', () => {
  assert.equal(SHELL_HEADER_HEIGHT, 44)
  assert.equal(TOPBAR_STRIP_HEIGHT, 40)
  assert.equal(NOTCH_STRIP_HEIGHT, 36)
  assert.equal(edgeToolbarChromeHeight('sidebar'), 44)
  assert.equal(edgeToolbarChromeHeight('topbar'), 84)
  assert.equal(edgeToolbarChromeHeight('notch'), 80)
  assert.equal(edgeToolbarChromeHeight(undefined), 44)
  // Hot edge + keep-open slack stay usable but modest.
  assert.ok(EDGE_REVEAL_PX >= 4 && EDGE_REVEAL_PX <= 24)
  assert.ok(EDGE_KEEP_OPEN_SLACK_PX >= 16 && EDGE_KEEP_OPEN_SLACK_PX <= 96)
})

test('top chrome collapses only for hide-toolbar modes and only while not hovered', () => {
  assert.equal(edgeToolbarCollapsed('off', false), false)
  assert.equal(edgeToolbarCollapsed('hide-sidebar', false), false)
  assert.equal(edgeToolbarCollapsed('hide-toolbar', false), true)
  assert.equal(edgeToolbarCollapsed('hide-toolbar', true), false)
  assert.equal(edgeToolbarCollapsed('hide-both', false), true)
  assert.equal(edgeToolbarCollapsed('hide-both', true), false)
})

test('edge-aware sidebar auto-hide / floating derivation', () => {
  const base = { sidebarAutoHide: false, sidebarMode: 'docked', tabLayout: 'sidebar', edgeToEdge: 'off' }
  assert.equal(edgeSidebarAutoHide(base), false)
  assert.equal(edgeSidebarFloating(base), false)

  // User's own settings still work with Edge-to-Edge off.
  assert.equal(edgeSidebarAutoHide({ ...base, sidebarAutoHide: true }), true)
  assert.equal(edgeSidebarFloating({ ...base, sidebarMode: 'floating' }), true)

  // hide-sidebar / hide-both switch on the floating overlay + auto-hide.
  for (const mode of ['hide-sidebar', 'hide-both']) {
    const s = { ...base, edgeToEdge: mode }
    assert.equal(edgeSidebarAutoHide(s), true, `${mode} auto-hides the sidebar`)
    assert.equal(edgeSidebarFloating(s), true, `${mode} uses the floating overlay`)
  }
  // hide-toolbar leaves the sidebar alone.
  const hideToolbar = { ...base, edgeToEdge: 'hide-toolbar' }
  assert.equal(edgeSidebarAutoHide(hideToolbar), false)
  assert.equal(edgeSidebarFloating(hideToolbar), false)

  // Horizontal layouts have no sidebar: never floating, never auto-hidden.
  for (const tabLayout of ['topbar', 'notch']) {
    const s = { ...base, tabLayout, edgeToEdge: 'hide-both', sidebarAutoHide: true, sidebarMode: 'floating' }
    assert.equal(edgeSidebarAutoHide(s), false)
    assert.equal(edgeSidebarFloating(s), false)
  }
  // Floating stays independent of auto-hide: floating without auto-hide is shown.
  assert.equal(edgeSidebarAutoHide({ ...base, sidebarMode: 'floating' }), false)
})

test('reactive shell is needed only when hide-toolbar can cover the whole shell', () => {
  assert.equal(typeof edgeNeedsReactiveShell, 'function')
  const base = { sidebarAutoHide: false, sidebarMode: 'docked', tabLayout: 'sidebar', edgeToEdge: 'off' }
  // Modes that leave some shell chrome visible never cover the shell.
  assert.equal(edgeNeedsReactiveShell(null), false)
  assert.equal(edgeNeedsReactiveShell(undefined), false)
  assert.equal(edgeNeedsReactiveShell(base), false)
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'hide-sidebar' }), false)
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'hide-sidebar', sidebarAutoHide: true }), false)
  assert.equal(edgeNeedsReactiveShell({ ...base, sidebarAutoHide: true }), false)
  // Hide toolbar with a docked sidebar that always stays visible: the page
  // view sits beside the sidebar, so the shell is never fully covered.
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'hide-toolbar' }), false)
  // Hide toolbar + auto-hidden docked sidebar: the page view covers the shell.
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'hide-toolbar', sidebarAutoHide: true }), true)
  // Floating sidebar is an overlay: the page view still covers the shell.
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'hide-toolbar', sidebarMode: 'floating' }), true)
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'hide-toolbar', sidebarMode: 'floating', sidebarAutoHide: true }), true)
  // Horizontal layouts have no sidebar at all.
  for (const tabLayout of ['topbar', 'notch']) {
    assert.equal(edgeNeedsReactiveShell({ ...base, tabLayout, edgeToEdge: 'hide-toolbar' }), true, tabLayout)
    assert.equal(edgeNeedsReactiveShell({ ...base, tabLayout, edgeToEdge: 'hide-toolbar', sidebarAutoHide: true }), true, tabLayout)
    assert.equal(edgeNeedsReactiveShell({ ...base, tabLayout, edgeToEdge: 'hide-both' }), true, tabLayout)
  }
  // Hide both always hides the toolbar, and the sidebar is floating/auto-hidden.
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'hide-both' }), true)
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'hide-both', sidebarMode: 'floating' }), true)
  assert.equal(edgeNeedsReactiveShell({ ...base, edgeToEdge: 'nope' }), false)
})

test('shell wiring: top-edge event, zero-gap root, collapsible real header', () => {
  const app = read('../src/renderer/src/App.tsx')
  // Top-edge hover subscription from the main-process edge watcher.
  assert.match(app, /onShellEvent\('lenore:toolbar-edge-hover'/)
  assert.match(app, /unsubToolbarEdge\(\)/)
  // Edge-derived flags drive the existing floating/auto-hide sidebar path.
  assert.match(app, /edgeSidebarFloating\(snapshot\.settings\)/)
  assert.match(app, /edgeSidebarAutoHide\(snapshot\.settings\)/)
  assert.match(app, /edgeToolbarCollapsed\(edgeToEdgeMode, toolbarHovered\)/)
  // Root drops its outer gutter and exposes the mode attribute.
  assert.match(app, /data-edge-to-edge=\{edgeEnabled \? edgeToEdgeMode : undefined\}/)
  assert.match(app, /edgeEnabled \? 'p-0 gap-0' : 'p-1\.5 gap-1\.5'/)
  // The real header (window controls, Shields, extensions, downloads) lives
  // inside the collapsible top-chrome wrapper; no cloned overlay toolbar.
  const chromeIdx = app.indexOf('data-top-chrome')
  const headerIdx = app.indexOf('data-shell-header')
  assert.ok(chromeIdx > 0 && headerIdx > chromeIdx, 'header sits inside the top chrome wrapper')
  assert.match(app, /gridTemplateRows: toolbarCollapsed \? '0fr' : '1fr'/)
  assert.match(app, /inert=\{toolbarCollapsed\}/)
  // Viewport bounds re-measure when the top chrome collapses/expands.
  assert.match(app, /snapshot\?\.settings\.edgeToEdge,\s*sidebarHovered,\s*toolbarHovered/)
})

test('main-process wiring: unified edge watcher, canonical sessions, normalized setting', () => {
  const eng = read('../src/main/browserEngine.ts')
  // Watcher starts for either edge need and always clears both hovers.
  assert.match(eng, /const watchSidebar = edgeSidebarAutoHide\(settings\)/)
  assert.match(eng, /const watchToolbar = edgeHidesToolbar\(settings\.edgeToEdge\)/)
  assert.match(eng, /emitShellEvent\('lenore:toolbar-edge-hover', hovered\)/)
  assert.match(eng, /edgeToolbarChromeHeight\(settings\.tabLayout\) \+ EDGE_TOOLBAR_KEEP_OPEN_SLACK_PX/)
  assert.match(eng, /if \(this\.toolbarEdgeHovered\) \{\s*this\.setToolbarEdgeHovered\(false\)/)
  // Floating sidebar / auto-hide are edge-aware.
  assert.match(eng, /private isFloatingSidebarEnabled\(\): boolean \{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*return edgeSidebarFloating\(storeManager\.get\(\)\.settings\)/)
  assert.match(eng, /const autoHide = edgeSidebarAutoHide\(settings\)/)
  // Setting normalization + watcher restart on every edge-affecting key.
  assert.match(eng, /store\.settings\.edgeToEdge = normalizeEdgeToEdge\(patch\.edgeToEdge\)/)
  assert.match(eng, /patch\.edgeToEdge !== undefined \|\|\s*patch\.sidebarMode !== undefined/)
  // No hard-coded legacy partition literals remain in the engine.
  assert.ok(!eng.includes('persist:${id}'), 'createSpace uses the shared canonical helper')
  assert.ok(!eng.includes('persist:${spaceId}'), 'Arc import uses the shared canonical helper')
  assert.match(eng, /return workspaceSessionPartition\(space\.id\)/)
})

test('main-process keeps the shell reactive only while Edge-to-Edge needs it', () => {
  const eng = read('../src/main/browserEngine.ts')
  // The helper is imported from the shared module.
  assert.match(eng, /edgeNeedsReactiveShell,[\s\S]{0,200}from '\.\.\/shared\/edgeToEdge'/)
  // syncEdgeWatcher recomputes the shell throttling on every edge-affecting
  // settings change, before the early return when no watcher is needed.
  assert.match(
    eng,
    /private syncEdgeWatcher\(\): void \{\s*this\.stopEdgeWatcher\(\)\s*const settings = storeManager\.get\(\)\.settings\s*(?:\/\/[^\n]*\n\s*)*this\.syncShellBackgroundThrottling\(\)\s*(?:\/\/[^\n]*\n\s*)*const watchSidebar = edgeSidebarAutoHide\(settings\)\s*(?:\/\/[^\n]*\n\s*)*const watchToolbar = edgeHidesToolbar\(settings\.edgeToEdge\)\s*if \(!watchSidebar && !watchToolbar\) return/
  )
  // Needs the mode (and not minimized) -> default throttling disabled;
  // otherwise restored to true.
  assert.match(
    eng,
    /private syncShellBackgroundThrottling\(\): void \{[\s\S]*?edgeNeedsReactiveShell\(storeManager\.get\(\)\.settings\)[\s\S]*?!this\.mainWin\.isMinimized\(\)[\s\S]*?this\.restoreShellBackgroundThrottling\(\)[\s\S]*?setBackgroundThrottling\(false\)/
  )
  // Minimizing re-throttles the shell; restoring re-applies the mode decision.
  assert.match(eng, /mainWin\.on\('minimize', this\.handleWindowMinimize\)/)
  assert.match(eng, /private handleWindowMinimize = \(\): void => \{\s*this\.syncShellBackgroundThrottling\(\)\s*\}/)
  assert.match(eng, /private handleWindowRestore = \(\): void => \{\s*this\.syncShellBackgroundThrottling\(\)/)
  assert.match(eng, /removeListener\('minimize', this\.handleWindowMinimize\)/)
  assert.match(
    eng,
    /private restoreShellBackgroundThrottling\(\): void \{[\s\S]*?if \(!this\.shellReactive\) return[\s\S]*?this\.shellReactive = false[\s\S]*?setBackgroundThrottling\(true\)/
  )
  // Shutdown restores the default instead of leaving throttling disabled.
  assert.match(eng, /destroy\(\): void \{[\s\S]*?this\.stopEdgeWatcher\(\)\s*this\.restoreShellBackgroundThrottling\(\)/)
})

test('settings + stylesheet wiring', () => {
  const modal = read('../src/renderer/src/components/SettingsModal.tsx')
  assert.match(modal, /Edge-to-Edge \/ Compact Mode/)
  assert.match(modal, /normalizeEdgeToEdge\(settings\.edgeToEdge\)/)
  assert.match(modal, /window\.lenore\.updateSettings\(\{ edgeToEdge: next \}\)/)
  for (const label of ['Off', 'Hide sidebar', 'Hide toolbar', 'Hide both']) {
    assert.ok(modal.includes(`label: '${label}'`), `option ${label}`)
  }

  const css = read('../src/renderer/src/index.css')
  assert.match(css, /\[data-lenore-shell\]\[data-edge-to-edge\] \{\s*padding: 0 !important;\s*gap: 0 !important;/)
  assert.match(css, /\.lnr-top-chrome \{\s*transition: grid-template-rows/)
  // Journal skin override wins by specificity for the square borderless frame.
  assert.ok(css.includes("[data-ui-skin='journal'] [data-lenore-shell][data-edge-to-edge] [data-shell-frame]"))
})

test('types keep the setting on BrowserSettings', () => {
  const types = read('../src/shared/types.ts')
  assert.match(types, /export type EdgeToEdgeMode = 'off' \| 'hide-sidebar' \| 'hide-toolbar' \| 'hide-both'/)
  assert.match(types, /edgeToEdge: EdgeToEdgeMode/)
})
