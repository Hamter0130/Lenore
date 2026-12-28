// Fix 2: scripted page events must never trigger browser shortcuts. The
// sandboxed page preload relays only trusted keydown events, DevTools is no
// longer relayed (main's before-input-event owns F12 / Ctrl+Shift+I), iframes
// stay excluded, popups never relay, and real key presses still work in tabs,
// Peek and Lenore Mini.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  LEGACY_RELAY_ACTION_MAP,
  LEGACY_RELAY_COMBOS,
  legacyRelayActionAllowed,
  legacyRelayToActionId,
  resolveShortcutAction
} from '../src/shared/shortcutRegistry.ts'

function read(rel) {
  return readFileSync(join(import.meta.dirname, '..', rel), 'utf8')
}

function press(key, mods = {}) {
  return {
    key,
    ctrl: Boolean(mods.ctrl),
    meta: Boolean(mods.meta),
    alt: Boolean(mods.alt),
    shift: Boolean(mods.shift)
  }
}

test('page shortcut relay is gated on event.isTrusted in the main frame only', () => {
  const preload = read('src/preload/webViewPreload.ts')
  const mainFrameAt = preload.indexOf('if (process.isMainFrame) {')
  assert.ok(mainFrameAt >= 0, 'main-frame guard must exist')
  const relayStart = preload.indexOf("addEventListener(\n  'keydown'")
  assert.ok(relayStart > mainFrameAt, 'relay must be inside the main-frame-only block')
  const relayEnd = preload.indexOf("ipcRenderer.send('lenore:webview-shortcut'", relayStart)
  assert.ok(relayEnd > relayStart, 'shortcut relay must exist')
  const block = preload.slice(relayStart, relayEnd)
  assert.match(
    block,
    /if \(!event\.isTrusted\) return[\s\S]*?shortcutActionFor\(/,
    'keydown relay must reject scripted events before resolving a shortcut'
  )
  assert.equal(/keydown[\s\S]*?isTrusted/.test(block), true)

  // Iframes never run the relay: process.isMainFrame wraps it, and the
  // subframe preload only carries the fingerprinting guard.
  assert.equal(
    preload.slice(0, mainFrameAt).includes("lenore:webview-shortcut"),
    false
  )

  // Popups use popupPreload and must not relay shortcuts either.
  const popupPreload = read('src/preload/popupPreload.ts')
  assert.equal(popupPreload.includes('webview-shortcut'), false)
  assert.equal(popupPreload.includes('shortcutActionFor'), false)
})

test('DevTools is not relayed from pages; main before-input-event still owns F12 and Ctrl+Shift+I', () => {
  assert.equal('devtools' in LEGACY_RELAY_ACTION_MAP, false, 'devtools must leave the relay map')
  assert.equal('devtools' in LEGACY_RELAY_COMBOS, false, 'devtools must leave the relay combos')
  assert.equal(legacyRelayToActionId('devtools'), null)
  assert.equal(legacyRelayActionAllowed('devtools', 'arc', {}), false)
  assert.equal(legacyRelayActionAllowed('devtools', 'classic', {}), false)
  // Other relayed shortcuts still resolve.
  assert.equal(legacyRelayToActionId('close-tab'), 'close-tab')
  assert.equal(legacyRelayActionAllowed('close-tab', 'arc', {}), true)

  const preload = read('src/preload/webViewPreload.ts')
  const relayStart = preload.indexOf("addEventListener(\n  'keydown'")
  const relayEnd = preload.indexOf("ipcRenderer.send('lenore:webview-shortcut'", relayStart)
  const block = preload.slice(relayStart, relayEnd)
  assert.match(block, /action === 'devtools'/, 'page relay must skip the DevTools action')

  // Main's own before-input-event resolver still maps both combos to devtools.
  assert.equal(resolveShortcutAction(press('F12'), 'arc', {}), 'devtools')
  assert.equal(
    resolveShortcutAction(press('I', { ctrl: true, shift: true }), 'arc', {}),
    'devtools'
  )
})

test('tab, Peek and Lenore Mini page views all handle real key presses in main', () => {
  const engine = read('src/main/browserEngine.ts')
  const tabAt = engine.indexOf("wc.on('before-input-event'")
  assert.ok(tabAt >= 0 && engine.slice(tabAt, tabAt + 600).includes('runShortcutFromInput'))

  const peekStart = engine.indexOf('async openPeek(')
  const peekEnd = engine.indexOf("wc.on('did-finish-load'", peekStart)
  assert.ok(peekStart >= 0 && peekEnd > peekStart)
  const peekBlock = engine.slice(peekStart, peekEnd)
  assert.match(peekBlock, /wc\.on\('before-input-event'/)
  assert.ok(peekBlock.includes('runShortcutFromInput'))

  const miniStart = engine.indexOf('async openLenoreMini(')
  const miniEnd = engine.indexOf('const layoutView =', miniStart)
  assert.ok(miniStart >= 0 && miniEnd > miniStart)
  const miniBlock = engine.slice(miniStart, miniEnd)
  assert.match(miniBlock, /wc\.on\('before-input-event'/)
  assert.ok(miniBlock.includes('runShortcutFromInput'))
})
