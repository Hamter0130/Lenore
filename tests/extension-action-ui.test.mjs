// Extension toolbar-action labelling checks (NeatDownloadManager-style
// no-popup actions): a loaded action that Lenore can run via
// chrome.action.onClicked must never be labelled "unavailable", while
// extensions that declare no toolbar action at all still say why.
// Run with: npm run test:unit  (tests/extension-action-ui.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  actionBadgeForState,
  actionBadgeTextColor,
  actionKindOf,
  actionTitleForState,
  describeLimitedApiDetails,
  describeLimitedApis,
  extensionCountLabel,
  extensionCounts,
  LIMITED_API_DESCRIPTIONS,
  LIMITED_EXTENSION_APIS,
  limitedApiDescription,
  limitedApisNote,
  limitedApisOf,
  limitedApisProp,
  normalizeActionBadgeText,
  normalizeActionColor,
  normalizeActionTitle
} from '../src/shared/extensionAction.ts'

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
// ---------------------------------------------------------------------------
// Phase 2: "limited" status for extensions whose declared chrome.* APIs Lenore
// only stubs or does not wire.
// ---------------------------------------------------------------------------

test('limitedApisOf lists only declared stubbed/unwired APIs, in canonical order', () => {
  // Permissions order in the manifest does not matter.
  assert.deepEqual(
    limitedApisOf({ permissions: ['tabs', 'cookies', 'storage', 'contextMenus'] }),
    ['cookies', 'contextMenus']
  )
  assert.deepEqual(
    limitedApisOf({ permissions: ['contextMenus', 'cookies', 'notifications'] }),
    ['cookies', 'contextMenus', 'notifications']
  )
  // webRequest is native in Electron and its listeners fire (verified live),
  // so it must NOT be flagged as limited.
  assert.ok(!LIMITED_EXTENSION_APIS.includes('webRequest'))
  assert.deepEqual(
    limitedApisOf({ permissions: ['webRequest', 'webRequestBlocking', 'declarativeNetRequest'] }),
    ['declarativeNetRequest']
  )
  // Full list, with manifest "commands" counted once at the end.
  assert.deepEqual(
    limitedApisOf({
      permissions: ['topSites', 'sidePanel', 'offscreen', 'identity', 'idle', 'power', 'session', 'alarms', 'webNavigation'],
      commands: { _execute_action: { suggested_key: { default: 'Alt+Shift+N' } } }
    }),
    ['alarms', 'webNavigation', 'identity', 'idle', 'power', 'session', 'topSites', 'sidePanel', 'offscreen', 'commands']
  )
  assert.deepEqual(limitedApisOf({ permissions: ['storage', 'tabs', 'scripting'] }), [])
  assert.deepEqual(limitedApisOf({ permissions: ['cookies'] }), ['cookies'])
  assert.deepEqual(limitedApisOf({}), [])
  assert.deepEqual(limitedApisOf({ permissions: 'cookies' }), [])
  assert.deepEqual(limitedApisOf({ commands: {} }), [])
  assert.deepEqual(limitedApisOf(null), [])
  assert.deepEqual(limitedApisOf(undefined), [])
})

test('describeLimitedApis / limitedApisNote / limitedApisProp produce concise honest text', () => {
  assert.equal(describeLimitedApis(['cookies', 'contextMenus']), 'cookies, contextMenus')
  assert.equal(describeLimitedApis([]), '')
  const cookieNote = limitedApisNote(['cookies'])
  assert.ok(cookieNote)
  assert.match(cookieNote, /^Limited in Lenore: cookies — /)
  assert.ok(cookieNote.includes(LIMITED_API_DESCRIPTIONS.cookies))
  assert.ok(cookieNote.endsWith('Everything else runs normally.'))
  assert.doesNotMatch(cookieNote, /stubbed|not wired/i)
  const multi = limitedApisNote(['cookies', 'contextMenus'])
  assert.ok(multi)
  assert.ok(multi.indexOf('cookies — ') < multi.indexOf('contextMenus — '))
  assert.ok(multi.includes(LIMITED_API_DESCRIPTIONS.contextMenus))
  // Unknown API names still produce a coherent note instead of "undefined".
  const unknown = limitedApisNote(['someFutureApi'])
  assert.match(unknown, /^Limited in Lenore: someFutureApi is not available/)
  assert.doesNotMatch(unknown, /undefined/)
  assert.equal(limitedApisNote([]), undefined)
  // Optional-field form omits the field when nothing is limited.
  assert.equal(limitedApisProp({ permissions: ['storage'] }), undefined)
  assert.deepEqual(limitedApisProp({ permissions: ['cookies'] }), ['cookies'])
})

test('every limited API has its own plain-language description', () => {
  assert.deepEqual(
    Object.keys(LIMITED_API_DESCRIPTIONS).sort(),
    [...LIMITED_EXTENSION_APIS].sort()
  )
  for (const api of LIMITED_EXTENSION_APIS) {
    const text = limitedApiDescription(api)
    assert.equal(typeof text, 'string', api)
    assert.ok(text.length > 20, api)
    assert.doesNotMatch(text, /stubbed|not wired/i, api)
    assert.equal(describeLimitedApiDetails([api])[0].api, api)
    assert.equal(describeLimitedApiDetails([api])[0].text, text)
  }
  assert.equal(limitedApiDescription('webRequest'), undefined)
  assert.equal(limitedApiDescription('__proto__'), undefined)
  assert.deepEqual(
    describeLimitedApiDetails(['cookies', 'nope', 'alarms']).map((d) => d.api),
    ['cookies', 'alarms']
  )
})

test('limited notes are wrapped in the DOM with a keyboard/touch accessible Details toggle', () => {
  // Menu row: summary is wrapped (no truncate) and the full note lives in the
  // DOM (hidden until expanded) instead of only in a title attribute.
  const limitsBlock = sliceBetween(
    menu,
    '{showLimits && (\n                <div className="px-3.5 pb-2',
    '</div>\n              )}'
  )
  assert.match(limitsBlock, /data-extension-limits-text=\{ext\.id\}/)
  assert.doesNotMatch(limitsBlock, /\btruncate\b/)
  assert.match(limitsBlock, /whitespace-normal break-words/)
  assert.match(limitsBlock, /data-extension-limits-toggle=\{ext\.id\}/)
  assert.match(limitsBlock, /aria-expanded=\{limitsExpanded\}/)
  assert.match(limitsBlock, /aria-controls=\{`extension-limits-details-\$\{ext\.id\}`\}/)
  assert.match(limitsBlock, /onClick=\{\(\) => toggleLimits\(ext\.id\)\}/)
  assert.match(limitsBlock, /focus-visible:ring-2/)
  assert.match(limitsBlock, /data-extension-limits-full=\{ext\.id\}/)
  assert.match(limitsBlock, /hidden=\{!limitsExpanded\}/)
  assert.match(limitsBlock, /\{limitedNote\}/)
  // Panel: wrapped summary plus per-API plain-language details in the
  // expanded card details.
  const panel = read('../src/renderer/src/components/ExtensionsPanel.tsx')
  const panelSummary = sliceBetween(panel, 'data-extension-limits-text={ext.id}', '</div>')
  assert.match(panelSummary, /whitespace-normal break-words/)
  assert.doesNotMatch(panelSummary, /\btruncate\b/)
  assert.match(panel, /data-extension-limits-details=\{ext\.id\}/)
  assert.match(panel, /describeLimitedApiDetails\(ext\.limitedApis\)/)
  assert.match(panel, /Everything else runs normally\./)
})

test('InstalledExtension and ExtensionActionInfo carry limitedApis; host fills all paths', () => {
  const installed = sliceBetween(types, 'export interface InstalledExtension {', '}')
  assert.match(installed, /limitedApis\?: LimitedExtensionApi\[\]/)
  const actionInfo = sliceBetween(types, 'export interface ExtensionActionInfo {', '}')
  assert.match(actionInfo, /limitedApis\?: LimitedExtensionApi\[\]/)
  assert.match(types, /import type \{ LimitedExtensionApi \} from '\.\/extensionAction'/)
  // list() store loop, resolveAction(), loadUnpacked() fallback; the unpacked
  // list loop passes its disk-manifest value through unpackedLimitedApis.
  assert.equal((extMain.match(/limitedApis: limitedApisProp\(/g) || []).length, 3)
  assert.match(extMain, /unpackedLimitedApis = limitedApisProp\(diskManifest\)/)
  assert.match(extMain, /actionKind: unpackedActionKind,\n\s+limitedApis: unpackedLimitedApis/)
  const ret = resolveActionBlock.slice(resolveActionBlock.lastIndexOf('    return {'))
  assert.match(ret, /limitedApis: limitedApisProp\(manifestSource\)/)
  // Limited APIs never set the run-blocking issue: a limited extension whose
  // toolbar action can run stays runnable, it only carries an extra note.
  const issueChain = sliceBetween(resolveActionBlock, 'let issue: string | undefined', 'return {')
  assert.doesNotMatch(issueChain, /limitedApis/i)
})

test('menu shows an amber limited badge and inline note instead of hiding the extension', () => {
  const badgeFn = sliceBetween(menu, 'function rowBadgeFor(', 'const MAX_LIST_HEIGHT')
  assert.match(badgeFn, /const limitedApis = info\.limitedApis \|\| \[\]/)
  assert.match(badgeFn, /text: 'limited'/)
  assert.match(badgeFn, /title: limitedApisNote\(limitedApis\)/)
  const iOff = badgeFn.indexOf("text: 'off'")
  const iNotLoaded = badgeFn.indexOf("text: 'not loaded'")
  const iNoAction = badgeFn.indexOf("text: 'no action'")
  const iLimited = badgeFn.indexOf("text: 'limited'")
  // Precedence: off -> not loaded -> no action -> limited.
  assert.ok(iOff >= 0 && iNotLoaded > iOff && iNoAction > iNotLoaded && iLimited > iNoAction)
  // Row: flag, gated inline amber note after the icon, list text + full tooltip.
  assert.match(menu, /data-extension-limited=\{limitedApis\.length \? 'true' : undefined\}/)
  assert.match(menu, /data-extension-limits-text=\{ext\.id\}/)
  assert.match(menu, /title=\{limitedNote\}/)
  assert.match(menu, /Limited in Lenore: \{describeLimitedApis\(limitedApis\)\}/)
  assert.match(menu, /const showLimits = Boolean\(limitedNote && !actionIssue\)/)
  assert.match(menu, /\{showLimits && \(/)
  // Pinned icon: flag + title suffix, so the limited state is visible without
  // opening the popover. It does not dim the icon (hasTarget is untouched).
  assert.match(menu, /const limitedSuffix = limitedApis\.length/)
  assert.match(menu, /limited: \$\{describeLimitedApis\(limitedApis\)\}/)
  assert.match(menu, /\$\{limitedSuffix\}`\}/)
  // Limited extensions are not "unavailable": no such word returns.
  assert.doesNotMatch(menu, /unavailable/i)
})

// ---------------------------------------------------------------------------
// Extensions menu toggle / disabled count / load-error surfacing.
// ---------------------------------------------------------------------------

test('extensionCounts and extensionCountLabel keep disabled extensions visible as "off"', () => {
  const rows = [
    { enabled: true, loaded: true },
    { enabled: true, loaded: true },
    { enabled: true, loaded: true },
    // A stale action-info snapshot must not count a disabled extension as loaded.
    { enabled: false, loaded: true }
  ]
  const counts = extensionCounts(rows)
  assert.deepEqual(counts, { total: 4, enabled: 3, disabled: 1, loaded: 3, notLoaded: 0 })
  assert.equal(extensionCountLabel(counts), '3 loaded · 1 off')

  // No disabled extensions: no "off" suffix.
  assert.equal(
    extensionCountLabel(extensionCounts([
      { enabled: true, loaded: true },
      { enabled: true, loaded: false }
    ])),
    '1 loaded · 1 not loaded'
  )
  // Multiple disabled extensions and enabled-but-not-loaded are both shown.
  const mixed = extensionCounts([
    { enabled: true, loaded: true },
    { enabled: true, loaded: false },
    { enabled: false, loaded: false },
    { enabled: false, loaded: true }
  ])
  assert.deepEqual(mixed, { total: 4, enabled: 2, disabled: 2, loaded: 1, notLoaded: 1 })
  assert.equal(extensionCountLabel(mixed), '1 loaded · 2 off · 1 not loaded')
  assert.equal(extensionCountLabel(extensionCounts([])), '0 loaded')
})

test('Extensions menu header uses the count helper and each row gets an accessible shared toggle', () => {
  assert.match(menu, /extensionCounts\(/)
  assert.match(menu, /extensionCountLabel\(counts\)/)
  assert.match(menu, /data-extension-count-label/)
  assert.doesNotMatch(menu, /\{loadedCount\}<\/span>/)
  // Rows toggle through the host, keep per-id busy/error state, and refresh
  // action info after the call settles.
  assert.match(menu, /from '\.\/ExtToggle'/)
  assert.match(menu, /<ExtToggle/)
  assert.match(menu, /setExtensionEnabled\(ext\.id, next\)/)
  assert.match(menu, /toggleErrors\[ext\.id\]/)
  assert.match(menu, /data-extension-enabled=\{rowEnabled \? 'true' : 'false'\}/)
  assert.match(menu, /const enabledKey = extList\.map\(/)
  assert.match(menu, /\[spaceId, extKey, enabledKey, infoNonce\]/)
  // The panel reuses the same switch instead of keeping its own copy.
  const panel = read('../src/renderer/src/components/ExtensionsPanel.tsx')
  assert.match(panel, /from '\.\/ExtToggle'/)
  assert.doesNotMatch(panel, /const ExtToggle\s*:/)
  assert.match(panel, /<ExtToggle/)
  const toggle = read('../src/renderer/src/components/ExtToggle.tsx')
  assert.match(toggle, /role="switch"/)
  assert.match(toggle, /aria-checked=\{checked\}/)
  assert.match(toggle, /aria-busy=\{loading \? true : undefined\}/)
  assert.match(toggle, /focus-visible:ring-/)
  assert.match(toggle, /Loader2/)
  assert.match(toggle, /role="alert"/)
  assert.match(toggle, /data-ext-toggle-error/)
})

test('per-extension load errors are captured in the host and surfaced in both UIs', () => {
  const installed = sliceBetween(types, 'export interface InstalledExtension {', '}')
  assert.match(installed, /loadError\?: string/)
  const actionInfo = sliceBetween(types, 'export interface ExtensionActionInfo {', '}')
  assert.match(actionInfo, /loadError\?: string/)
  // Host records failures per partition+id and clears them on success.
  assert.match(extMain, /private loadErrors = new Map<string, string>\(\)/)
  assert.match(extMain, /private async probeStoreLoadFailures\(/)
  assert.equal((extMain.match(/await this\.probeStoreLoadFailures\(/g) || []).length, 2)
  assert.match(extMain, /this\.recordLoadError\(partition, rec\.id, err\)/)
  assert.match(extMain, /this\.recordLoadError\(partition, ext\.id, err\)/)
  assert.match(extMain, /loadError: this\.getLoadError\(partition, id\)/)
  assert.match(extMain, /loadError: this\.loadErrorForInstalled\(idEntry\.name\)/)
  // Both the menu row and the settings card show the error inline (not title-only).
  assert.match(menu, /data-extension-load-error-text=\{ext\.id\}/)
  assert.match(menu, /role="alert"/)
  assert.match(menu, /Could not load: \{loadError\}/)
  const panel = read('../src/renderer/src/components/ExtensionsPanel.tsx')
  assert.match(panel, /data-extension-load-error=\{ext\.id\}/)
  assert.match(panel, /Could not load: \{ext\.loadError\}/)
})

// --- extension-reported toolbar action state -------------------------------

test('action state helpers normalize badge text, title and colors', () => {
  assert.equal(normalizeActionBadgeText('  Off\n'), 'Off')
  assert.equal(normalizeActionBadgeText(undefined), '')
  assert.equal(normalizeActionTitle('Download catcher is Off\r\nClick to toggle catching'), 'Download catcher is Off · Click to toggle catching')
  assert.equal(normalizeActionTitle('  a\n\nb  '), 'a · b')
  assert.equal(normalizeActionColor('#FF3333'), '#FF3333')
  assert.equal(normalizeActionColor('rgb(255, 51, 51)'), 'rgb(255, 51, 51)')
  assert.equal(normalizeActionColor('red'), 'red')
  assert.equal(normalizeActionColor('url(https://evil.test/x)'), undefined)
  assert.equal(normalizeActionColor('expression(alert(1))'), undefined)
  assert.equal(normalizeActionColor([255, 0, 0]), undefined)
})

test('badge presentation only appears for non-empty reported state', () => {
  assert.equal(actionBadgeForState(undefined), null)
  assert.equal(actionBadgeForState({ reportedAt: 1, badgeText: '' }), null)
  const off = actionBadgeForState({ reportedAt: 1, badgeText: 'Off', badgeBackgroundColor: '#FF3333' })
  assert.deepEqual(off, { text: 'Off', backgroundColor: '#FF3333', color: '#ffffff' })
  const light = actionBadgeForState({ reportedAt: 1, badgeText: 'ON', badgeBackgroundColor: '#fef08a' })
  assert.equal(light.text, 'ON')
  assert.equal(light.color, '#0c0c11')
  assert.equal(actionBadgeTextColor(undefined), '#ffffff')
  assert.equal(actionTitleForState({ reportedAt: 1, badgeText: '' }), undefined)
  assert.equal(actionTitleForState({ reportedAt: 1, title: 'Off\r\nClick' }), 'Off · Click')
})

test('host bridge stores and lists action state per partition, not globally', () => {
  assert.match(extMain, /updateActionState\(/)
  assert.match(extMain, /listForPartition\(partition: string \| null \| undefined\)/)
  assert.match(extMain, /actionState: this\.getActionState\(partition, id\)/)
  assert.match(engine, /case 'action\.setState':/)
  assert.match(engine, /extensions: extensionManager\.listForPartition\(activePartition\)/)
  const shim = read('../src/preload/extensionServiceWorkerPreload.ts')
  assert.match(shim, /setBadgeText/)
  assert.match(shim, /setTitle/)
  assert.match(shim, /setBadgeBackgroundColor/)
  assert.match(shim, /invokeHost\('action\.setState'/)
})
