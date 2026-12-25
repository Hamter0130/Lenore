// Extension toolbar-action labelling checks (NeatDownloadManager-style
// no-popup actions): a loaded action that Lenore can run via
// chrome.action.onClicked must never be labelled "unavailable", while
// extensions that declare no toolbar action at all still say why.
// Run with: npm run test:unit  (tests/extension-action-ui.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { actionKindOf } from '../src/shared/extensionAction.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')
const extMain = read('../src/main/extensions.ts')
const menu = read('../src/renderer/src/components/ExtensionsMenu.tsx')
const types = read('../src/shared/types.ts')
const engine = read('../src/main/browserEngine.ts')

const sliceBetween = (src, startMark, endMark) => {
  const a = src.indexOf(startMark)
  assert.ok(a >= 0, 'missing start marker: ' + startMark)
  const b = src.indexOf(endMark, a)
  assert.ok(b > a, 'missing end marker: ' + endMark)
  return src.slice(a, b)
}

const resolveActionBlock = sliceBetween(
  extMain,
  '  resolveAction(',
  '  /**\n   * The Chrome Web Store page installs'
)

test('actionKindOf prefers MV3 action, then MV2 browser_action, else none', () => {
  // NeatDownloadManager: action with only default_icon.
  assert.equal(actionKindOf({ manifest_version: 3, action: { default_icon: { '16': 'i.png' } } }), 'action')
  assert.equal(actionKindOf({ manifest_version: 2, browser_action: { default_popup: 'p.html' } }), 'browser_action')
  // Both keys: Chromium loads action, so action wins.
  assert.equal(actionKindOf({ action: {}, browser_action: { default_popup: 'p.html' } }), 'action')
  assert.equal(actionKindOf({ manifest_version: 3 }), 'none')
  assert.equal(actionKindOf({ action: 'not-an-object' }), 'none')
  assert.equal(actionKindOf(null), 'none')
  assert.equal(actionKindOf(undefined), 'none')
})

test('resolveAction never claims a no-popup action has nothing to open', () => {
  assert.doesNotMatch(resolveActionBlock, /nothing to open/i)
  assert.doesNotMatch(resolveActionBlock, /Electron cannot/i)
  assert.doesNotMatch(resolveActionBlock, /cannot trigger/i)
  // Uses the shared helper instead of its own copy of the action resolution.
  assert.match(resolveActionBlock, /actionKindOf\(manifestSource\)/)
})

test('resolveAction clears the issue for a loaded action with no popup', () => {
  const actionBranch = sliceBetween(
    resolveActionBlock,
    "} else if (actionKind !== 'none') {",
    "} else if (hasPageAction) {"
  )
  assert.match(actionBranch, /issue = undefined/)
  // A no-popup action is checked before the page_action / options fallbacks,
  // so those never turn into an "unavailable" warning for a runnable action.
  const iAction = resolveActionBlock.indexOf("} else if (actionKind !== 'none') {")
  const iPage = resolveActionBlock.indexOf("} else if (hasPageAction) {")
  const iOptions = resolveActionBlock.indexOf("} else if (optionsUrl) {")
  assert.ok(iAction >= 0 && iPage > iAction && iOptions > iPage)
})

test('resolveAction still explains genuinely non-runnable cases', () => {
  const disabled = sliceBetween(resolveActionBlock, '    if (disabled) {', '    } else if (!live) {')
  assert.match(disabled, /issue = 'This extension is turned off\.'/)
  const notLive = sliceBetween(resolveActionBlock, '    } else if (!live) {', '    } else if (popupUrl) {')
  assert.match(notLive, /issue =\n\s+'This extension is not loaded in this Space/)
  const noneBranch = resolveActionBlock.slice(resolveActionBlock.indexOf("} else if (optionsUrl) {"))
  assert.match(noneBranch, /This extension declares no toolbar action, popup, or options page\./)
})

test('InstalledExtension carries actionKind for the pinned strip', () => {
  const iface = sliceBetween(types, 'export interface InstalledExtension {', '}')
  assert.match(iface, /actionKind\?: 'action' \| 'browser_action' \| 'none'/)
  // list() fills it for store extensions and unpacked extensions.
  assert.equal((extMain.match(/actionKind: actionKindOf\(/g) || []).length, 2)
  assert.match(extMain, /actionKind: unpackedActionKind/)
})

test('Extensions menu no longer uses "unavailable" or the stale Electron claim', () => {
  assert.doesNotMatch(menu, /unavailable/i)
  assert.doesNotMatch(menu, /Electron cannot/i)
  assert.doesNotMatch(menu, /Nothing Lenore can open/i)
})

test('pinned strip marks a no-popup action as click-runnable', () => {
  assert.match(menu, /const runsAction = !hasPopup && \(ext\.actionKind \?\? 'none'\) !== 'none'/)
  assert.match(menu, /const hasTarget = hasPopup \|\| runsAction/)
  assert.match(menu, /const opensKind = hasPopup \? 'popup' : runsAction \? 'action' : 'none'/)
  assert.match(menu, /data-extension-opens=\{opensKind\}/)
  assert.match(menu, /no popup; click to run its toolbar action/)
})

test('row warning only appears when no toolbar action is declared', () => {
  const badgeFn = sliceBetween(menu, 'function rowBadgeFor(', 'const MAX_LIST_HEIGHT')
  assert.match(badgeFn, /if \(!info\.popupUrl && info\.actionKind === 'none'\) \{/)
  assert.match(badgeFn, /text: 'no action'/)
  assert.match(menu, /info && !info\.popupUrl && info\.actionKind === 'none' \? info\.issue : undefined/)
  // The row hint describes the action click, including the options fallback.
  assert.match(menu, /Run \$\{name\}’s toolbar action/)
  assert.match(menu, /options page as fallback/)
  assert.match(menu, /no popup declared/)
})

test('footer note and fallback notice describe the real click behaviour', () => {
  const note = sliceBetween(menu, 'const issueNote =', 'return (')
  assert.match(note, /runs its toolbar action when no popup is declared/)
  assert.match(note, /falling back to its options page/)
  assert.doesNotMatch(note, /cannot/i)
  assert.match(menu, /no popup, toolbar action, or options page ran for it in this Space/)
})

test('host click routing backs the UI promise: no popup => dispatch onClicked', () => {
  const openFn = sliceBetween(
    engine,
    '  async openStoreExtensionPopup(',
    '  private registerExtensionServiceWorkerPreload('
  )
  assert.match(openFn, /if \(action\.actionKind !== 'none'\) \{\n\s+const dispatched = await this\.dispatchExtensionActionClicked\(ses, extensionId, space\.id\)/)
  assert.match(openFn, /if \(dispatched\) return \{ outcome: 'action' \}/)
})
