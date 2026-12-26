// Shared shortcut/modifier registry assertions (presets, overrides, conflicts,
// mouse link modifiers, AltGr safety and frozen-preload relay compatibility).
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_LINK_MODIFIERS,
  DEFAULT_SHORTCUT_PRESET,
  LEGACY_RELAY_ACTION_MAP,
  LEGACY_RELAY_COMBOS,
  LINK_MODIFIER_ACTION_DEFS,
  LINK_MODIFIER_OPTIONS,
  SHORTCUT_ACTIONS,
  SHORTCUT_CATEGORIES,
  SHORTCUT_PRESETS,
  buildShortcutLookup,
  comboFromInput,
  effectiveLinkModifiers,
  findAllConflicts,
  findConflictForCombo,
  formatCombo,
  getAltGrWarnings,
  getDefaultCombos,
  getEffectiveBindings,
  getEffectiveCombos,
  getShortcutAction,
  hasOverride,
  isAltGrSensitiveCombo,
  isRecordableCombo,
  legacyRelayActionAllowed,
  legacyRelayToActionId,
  linkModifierConflict,
  linkModifierFromInput,
  linkModifierFromMouseEvent,
  normalizeCombo,
  normalizeKeyName,
  normalizeLinkModifier,
  normalizeShortcutOverrides,
  normalizeShortcutPreset,
  parseCombo,
  presetPatch,
  resolveLinkModifierAction,
  resolveShortcutAction
} from '../src/shared/shortcutRegistry.ts'

const press = (key, mods = {}) => ({
  key,
  ctrl: false,
  meta: false,
  alt: false,
  shift: false,
  ...mods
})

const BACKSLASH = String.fromCharCode(92)

test('registry exposes the required categories, presets and unique action ids', () => {
  assert.deepEqual(
    SHORTCUT_CATEGORIES.map((category) => category.label),
    ['Tabs & Spaces', 'Layout & Split View', 'Navigation & URL', 'Tools', 'Link Click Modifiers']
  )
  assert.deepEqual(
    SHORTCUT_PRESETS.map((preset) => [preset.id, preset.label]),
    [
      ['arc', 'Arc (Default)'],
      ['zen', 'Zen'],
      ['classic', 'Classic']
    ]
  )
  const ids = SHORTCUT_ACTIONS.map((action) => action.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(SHORTCUT_ACTIONS.every((action) => action.label && action.category))
  assert.equal(DEFAULT_SHORTCUT_PRESET, 'arc')
  for (const preset of SHORTCUT_PRESETS) {
    assert.deepEqual(Object.keys(getEffectiveBindings(preset.id, {})).sort(), [
      ...SHORTCUT_ACTIONS.filter((action) => action.supported).map((action) => action.id).sort()
    ])
  }
})

test('default Arc bindings cover tabs, Spaces, layout, navigation and tools', () => {
  const resolve = (key, mods) => resolveShortcutAction(press(key, mods), 'arc', {})
  assert.equal(resolve('T', { ctrl: true }), 'command-bar')
  assert.equal(resolve('W', { ctrl: true }), 'close-tab')
  assert.equal(resolve('T', { ctrl: true, shift: true }), 'reopen-tab')
  assert.equal(resolve('D', { ctrl: true }), 'toggle-pin')
  assert.equal(resolve('D', { ctrl: true, shift: true }), 'toggle-bookmark')
  assert.equal(resolve('K', { ctrl: true, shift: true }), 'clear-today-tabs')
  assert.equal(resolve('Tab', { ctrl: true }), 'next-tab')
  assert.equal(resolve('Tab', { ctrl: true, shift: true }), 'prev-tab')
  assert.equal(resolve('Down', { ctrl: true, alt: true }), 'next-recent-tab')
  assert.equal(resolve('Up', { ctrl: true, alt: true }), 'prev-recent-tab')
  for (let i = 1; i <= 9; i++) {
    assert.equal(resolve(String(i), { ctrl: true }), 'jump-tab:' + (i - 1))
    assert.equal(resolve(String(i), { alt: true }), 'jump-space:' + (i - 1))
  }
  assert.equal(resolve('Left', { ctrl: true, alt: true }), 'prev-space')
  assert.equal(resolve('Right', { ctrl: true, alt: true }), 'next-space')
  assert.equal(resolve('N', { ctrl: true, alt: true }), 'lenore-mini')

  assert.equal(resolve('S', { ctrl: true }), 'toggle-sidebar')
  assert.equal(resolve('C', { ctrl: true, alt: true }), 'toggle-compact-mode')
  assert.equal(resolve('S', { ctrl: true, alt: true }), 'toggle-floating-sidebar')
  assert.equal(resolve('S', { ctrl: true, shift: true }), 'toggle-tab-layout')
  assert.equal(resolve('=', { ctrl: true, shift: true }), 'split-toggle')
  // Shifted '+' on US/Electron layouts normalizes to '='.
  assert.equal(resolve('+', { ctrl: true, shift: true }), 'split-toggle')
  assert.equal(resolve('U', { ctrl: true, alt: true }), 'split-close')

  assert.equal(resolve('L', { ctrl: true }), 'focus-url')
  assert.equal(resolve('R', { ctrl: true }), 'reload')
  assert.equal(resolve('R', { ctrl: true, shift: true }), 'hard-reload')
  assert.equal(resolve('Left', { alt: true }), 'back')
  assert.equal(resolve('[', { ctrl: true }), 'back')
  assert.equal(resolve('Right', { alt: true }), 'forward')
  assert.equal(resolve(']', { ctrl: true }), 'forward')
  assert.equal(resolve('C', { ctrl: true, shift: true }), 'copy-url')
  assert.equal(resolve('C', { ctrl: true, shift: true, alt: true }), 'copy-url-markdown')
  assert.equal(resolve('F', { ctrl: true }), 'find')
  assert.equal(resolve('G', { ctrl: true }), 'find-next')
  assert.equal(resolve('G', { ctrl: true, shift: true }), 'find-prev')
  assert.equal(resolve('=', { ctrl: true }), 'zoom-in')
  assert.equal(resolve('-', { ctrl: true }), 'zoom-out')
  assert.equal(resolve('0', { ctrl: true }), 'zoom-reset')
  assert.equal(resolve('J', { ctrl: true }), 'toggle-downloads')
  assert.equal(resolve('H', { ctrl: true }), 'open-history')
  assert.equal(resolve(',', { ctrl: true }), 'open-settings')
  assert.equal(resolve('I', { ctrl: true, shift: true }), 'devtools')
  assert.equal(resolve('P', { ctrl: true }), 'print')
  assert.equal(resolve('Escape', {}), 'escape')

  // Meta/Cmd is treated like Ctrl; ordinary typing stays untouched.
  assert.equal(resolve('s', { meta: true }), 'toggle-sidebar')
  assert.equal(resolve('s', {}), null)
  assert.equal(resolve('a', {}), null)
  assert.equal(resolve('c', { ctrl: true }), null)
  assert.equal(resolve('d', { ctrl: true, alt: true }), null)
})

test('Zen and Classic presets remap Space and Split View shortcuts', () => {
  const zen = (key, mods) => resolveShortcutAction(press(key, mods), 'zen', {})
  assert.equal(zen('Q', { ctrl: true, alt: true }), 'prev-space')
  assert.equal(zen('E', { ctrl: true, alt: true }), 'next-space')
  assert.equal(zen('V', { ctrl: true, alt: true }), 'split-toggle')
  assert.equal(zen('Left', { ctrl: true, alt: true }), null)
  assert.equal(zen('Right', { ctrl: true, alt: true }), null)
  assert.equal(zen('=', { ctrl: true, shift: true }), null)
  assert.equal(zen('H', { ctrl: true, alt: true }), null)
  assert.equal(zen('G', { ctrl: true, alt: true }), null)
  assert.equal(zen('T', { ctrl: true }), 'command-bar')

  const classic = (key, mods) => resolveShortcutAction(press(key, mods), 'classic', {})
  assert.equal(classic(BACKSLASH, { ctrl: true, shift: true }), 'split-toggle')
  assert.equal(classic('Left', { ctrl: true, alt: true }), 'prev-space')
  assert.equal(classic('=', { ctrl: true, shift: true }), null)
})

test('unsupported split actions are marked and never resolve or expose bindings', () => {
  for (const id of ['split-horizontal', 'split-grid']) {
    const action = getShortcutAction(id)
    assert.ok(action)
    assert.equal(action.supported, false)
    for (const preset of ['arc', 'zen', 'classic']) {
      assert.deepEqual(getEffectiveCombos(id, preset, {}), [])
      assert.equal(Object.prototype.hasOwnProperty.call(getEffectiveBindings(preset, {}), id), false)
    }
  }
  assert.equal(
    resolveShortcutAction(press('H', { ctrl: true, alt: true }), 'zen', {}),
    null
  )
  assert.equal(
    resolveShortcutAction(press('G', { ctrl: true, alt: true }), 'zen', {}),
    null
  )
  // Overrides for unsupported actions are ignored at runtime.
  assert.deepEqual(
    getEffectiveCombos('split-grid', 'arc', { 'split-grid': ['Ctrl+Alt+G'] }),
    []
  )
  assert.equal(
    resolveShortcutAction(press('G', { ctrl: true, alt: true }), 'arc', {
      'split-grid': ['Ctrl+Alt+G']
    }),
    null
  )
})

test('override normalization filters unknown actions, canonicalizes combos and dedupes', () => {
  const normalized = normalizeShortcutOverrides({
    'close-tab': ['ctrl+shift+w', 'Ctrl+Shift+W', '  control+Shift+W  '],
    'toggle-sidebar': [],
    'focus-url': 'Control+L',
    'split-horizontal': ['Ctrl+Alt+H'],
    'not-a-real-action': ['Ctrl+Q'],
    'reload': [42, null, 'F5']
  })
  assert.deepEqual(normalized, {
    'close-tab': ['Ctrl+Shift+W'],
    'toggle-sidebar': [],
    'focus-url': ['Ctrl+L'],
    'split-horizontal': ['Ctrl+Alt+H'],
    'reload': ['F5']
  })
  // Invalid inputs normalize to an empty override map.
  for (const bad of [null, undefined, 'nope', 7, ['Ctrl+A'], []]) {
    assert.deepEqual(normalizeShortcutOverrides(bad), {})
  }
  assert.equal(normalizeShortcutPreset('zen'), 'zen')
  assert.equal(normalizeShortcutPreset('nope'), 'arc')
  assert.equal(normalizeShortcutPreset(undefined, 'classic'), 'classic')
})

test('overrides merge over the preset; empty arrays disable an action', () => {
  const overrides = {
    'close-tab': ['Ctrl+Shift+W'],
    'toggle-sidebar': [],
    'focus-url': ['Control+Shift+L']
  }
  // Simulate a JSON store round-trip.
  const roundTripped = normalizeShortcutOverrides(JSON.parse(JSON.stringify(overrides)))
  assert.deepEqual(roundTripped, {
    'close-tab': ['Ctrl+Shift+W'],
    'toggle-sidebar': [],
    'focus-url': ['Ctrl+Shift+L']
  })
  assert.equal(hasOverride(roundTripped, 'close-tab'), true)
  assert.equal(hasOverride(roundTripped, 'command-bar'), false)
  assert.deepEqual(getEffectiveCombos('close-tab', 'arc', roundTripped), ['Ctrl+Shift+W'])
  assert.deepEqual(getEffectiveCombos('command-bar', 'arc', roundTripped), ['Ctrl+T'])
  assert.deepEqual(getEffectiveCombos('toggle-sidebar', 'arc', roundTripped), [])
  assert.deepEqual(getEffectiveCombos('focus-url', 'arc', roundTripped), ['Ctrl+Shift+L'])

  const lookup = buildShortcutLookup('arc', roundTripped)
  assert.equal(lookup.has('Ctrl+W'), false)
  assert.equal(lookup.get('Ctrl+Shift+W'), 'close-tab')
  assert.equal(lookup.has('Ctrl+S'), false)
  assert.equal(resolveShortcutAction(press('S', { ctrl: true }), 'arc', roundTripped), null)
  assert.equal(
    resolveShortcutAction(press('W', { ctrl: true, shift: true }), 'arc', roundTripped),
    'close-tab'
  )
  assert.equal(
    resolveShortcutAction(press('L', { ctrl: true, shift: true }), 'arc', roundTripped),
    'focus-url'
  )
})

test('preset switching returns a clean patch and falls back to preset defaults', () => {
  const patch = presetPatch('zen')
  assert.deepEqual(patch, { shortcutPreset: 'zen', shortcutOverrides: {} })
  assert.deepEqual(presetPatch('bogus'), {
    shortcutPreset: 'arc',
    shortcutOverrides: {}
  })
  // After switching, previous custom overrides are gone and Zen defaults apply.
  assert.deepEqual(getEffectiveCombos('split-toggle', patch.shortcutPreset, patch.shortcutOverrides), [
    'Ctrl+Alt+V'
  ])
  assert.deepEqual(getEffectiveCombos('prev-space', patch.shortcutPreset, patch.shortcutOverrides), [
    'Ctrl+Alt+Q'
  ])
  assert.deepEqual(getDefaultCombos('next-space', patch.shortcutPreset), ['Ctrl+Alt+E'])
})

test('conflict detection names the other action and reports persisted clashes', () => {
  for (const preset of SHORTCUT_PRESETS) {
    assert.deepEqual(findAllConflicts(preset.id, {}), [], `${preset.id} defaults must be conflict-free`)
  }
  assert.equal(findConflictForCombo('Ctrl+S', 'close-tab', 'arc', {})?.actionId, 'toggle-sidebar')
  assert.equal(findConflictForCombo('Ctrl+S', 'close-tab', 'arc', {})?.label, 'Toggle Sidebar')
  assert.equal(findConflictForCombo('Ctrl+S', 'toggle-sidebar', 'arc', {}), null)
  assert.equal(findConflictForCombo('Ctrl+Q', 'close-tab', 'arc', {}), null)

  const custom = { 'close-tab': ['Ctrl+W'], 'toggle-sidebar': ['Ctrl+W'] }
  assert.equal(findConflictForCombo('ctrl+w', 'close-tab', 'arc', custom)?.actionId, 'toggle-sidebar')
  const conflicts = findAllConflicts('arc', custom)
  assert.deepEqual(conflicts, [
    { combo: 'Ctrl+W', actionIds: ['close-tab', 'toggle-sidebar'] }
  ])
  // Rebinding removes the old combo from the lookup, so no conflict remains.
  assert.deepEqual(findAllConflicts('arc', { 'close-tab': ['Ctrl+Shift+W'] }), [])
})

test('AltGr detection flags Ctrl+Alt+letter bindings and reports active warnings', () => {
  assert.equal(isAltGrSensitiveCombo('Ctrl+Alt+C'), true)
  assert.equal(isAltGrSensitiveCombo('Ctrl+Alt+q'), true)
  assert.equal(isAltGrSensitiveCombo('Ctrl+Alt+Left'), false)
  assert.equal(isAltGrSensitiveCombo('Ctrl+Alt+1'), false)
  assert.equal(isAltGrSensitiveCombo('Ctrl+C'), false)
  assert.equal(isAltGrSensitiveCombo('Alt+C'), false)
  assert.equal(isAltGrSensitiveCombo('not a combo'), false)

  const warnings = getAltGrWarnings('arc', {})
  assert.ok(warnings.some((warning) => warning.actionId === 'toggle-compact-mode'))
  assert.ok(warnings.some((warning) => warning.actionId === 'lenore-mini'))
  assert.ok(warnings.some((warning) => warning.actionId === 'split-close'))
  assert.ok(warnings.every((warning) => isAltGrSensitiveCombo(warning.combo)))
  const zen = getAltGrWarnings('zen', {})
  assert.ok(zen.some((warning) => warning.actionId === 'split-toggle' && warning.combo === 'Ctrl+Alt+V'))

  const remapped = getAltGrWarnings('arc', {
    'toggle-compact-mode': ['Ctrl+Alt+['],
    'lenore-mini': []
  })
  assert.equal(remapped.some((warning) => warning.actionId === 'toggle-compact-mode'), false)
  assert.equal(remapped.some((warning) => warning.actionId === 'lenore-mini'), false)
})

test('combo parsing, formatting, input mapping and recordability', () => {
  assert.equal(normalizeKeyName('esc'), 'Escape')
  assert.equal(normalizeKeyName(' '), 'Space')
  assert.equal(normalizeKeyName('?'), '/')
  assert.equal(normalizeKeyName('f5'), 'F5')
  assert.equal(normalizeKeyName('a'), 'A')
  assert.equal(normalizeCombo('shift+ctrl+t'), 'Ctrl+Shift+T')
  assert.equal(normalizeCombo('control+alt+left'), 'Ctrl+Alt+Left')
  assert.equal(normalizeCombo('meta+shift+='), 'Ctrl+Shift+=')
  assert.equal(normalizeCombo('Ctrl+'), null)
  assert.equal(normalizeCombo('Ctrl+Shift'), null)
  assert.equal(normalizeCombo('Ctrl+A+B'), null)
  assert.equal(normalizeCombo(''), null)
  const parsed = parseCombo('Alt+Shift+Ctrl+P')
  assert.deepEqual(parsed, { ctrl: true, shift: true, alt: true, key: 'P' })
  assert.equal(formatCombo(parsed), 'Ctrl+Shift+Alt+P')

  assert.equal(comboFromInput(press('c', { ctrl: true })), 'Ctrl+C')
  assert.equal(comboFromInput(press('c', { meta: true, shift: true })), 'Ctrl+Shift+C')
  assert.equal(comboFromInput(press('+', { ctrl: true, shift: true })), 'Ctrl+Shift+=')
  assert.equal(comboFromInput(press('Control', { ctrl: true })), null)
  assert.equal(comboFromInput(press('Shift', { shift: true })), null)
  assert.equal(comboFromInput(press('', {})), null)

  assert.equal(isRecordableCombo('A'), false)
  assert.equal(isRecordableCombo('Shift+A'), false)
  assert.equal(isRecordableCombo('Ctrl+C'), true)
  assert.equal(isRecordableCombo('Alt+Left'), true)
  assert.equal(isRecordableCombo('F5'), true)
  assert.equal(isRecordableCombo('Escape'), true)
  assert.equal(isRecordableCombo('nope'), false)
})

test('link-click mouse modifier defaults, options, remapping and conflicts', () => {
  assert.deepEqual(
    LINK_MODIFIER_OPTIONS.map((option) => option.value),
    ['Shift+Click', 'Alt+Click', 'Ctrl+Alt+Click', 'Shift+Alt+Click', 'Disabled']
  )
  assert.deepEqual(
    LINK_MODIFIER_ACTION_DEFS.map((def) => [def.id, def.settingKey, def.defaultModifier]),
    [
      ['peek', 'linkPeekModifier', 'Shift+Click'],
      ['split', 'linkSplitModifier', 'Alt+Click']
    ]
  )
  assert.equal(DEFAULT_LINK_MODIFIERS.peek, 'Shift+Click')
  assert.equal(DEFAULT_LINK_MODIFIERS.split, 'Alt+Click')
  assert.deepEqual(effectiveLinkModifiers({}), { peek: 'Shift+Click', split: 'Alt+Click' })
  assert.deepEqual(effectiveLinkModifiers({ linkPeekEnabled: false }), {
    peek: 'Disabled',
    split: 'Alt+Click'
  })
  // Explicit remaps win; invalid persisted values fall back safely.
  assert.deepEqual(
    effectiveLinkModifiers({
      linkPeekModifier: 'Ctrl+Alt+Click',
      linkSplitModifier: 'Shift+Alt+Click'
    }),
    { peek: 'Ctrl+Alt+Click', split: 'Shift+Alt+Click' }
  )
  assert.deepEqual(effectiveLinkModifiers({ linkPeekModifier: 'Bogus', linkSplitModifier: 3 }), {
    peek: 'Shift+Click',
    split: 'Alt+Click'
  })
  assert.equal(normalizeLinkModifier('Alt+Click', 'Disabled'), 'Alt+Click')
  assert.equal(normalizeLinkModifier('Nope', 'Disabled'), 'Disabled')

  const remapped = {
    linkPeekModifier: 'Ctrl+Alt+Click',
    linkSplitModifier: 'Shift+Click'
  }
  assert.equal(resolveLinkModifierAction('Ctrl+Alt+Click', remapped), 'peek')
  assert.equal(resolveLinkModifierAction('Shift+Click', remapped), 'split')
  assert.equal(resolveLinkModifierAction('Alt+Click', remapped), null)
  assert.equal(resolveLinkModifierAction('Disabled', remapped), null)
  assert.equal(resolveLinkModifierAction(null, remapped), null)
  assert.equal(resolveLinkModifierAction('Shift+Click', { linkPeekEnabled: false }), null)
  assert.equal(resolveLinkModifierAction('Alt+Click', { linkPeekEnabled: false }), 'split')

  // Shared modifier: conflict is reported and Peek wins priority.
  const shared = { linkPeekModifier: 'Alt+Click', linkSplitModifier: 'Alt+Click' }
  assert.equal(linkModifierConflict(shared), 'Alt+Click')
  assert.equal(resolveLinkModifierAction('Alt+Click', shared), 'peek')
  assert.equal(linkModifierConflict({}), null)
  assert.equal(
    linkModifierConflict({ linkPeekModifier: 'Disabled', linkSplitModifier: 'Disabled' }),
    null
  )
  assert.equal(
    linkModifierConflict({ linkPeekModifier: 'Disabled', linkSplitModifier: 'Shift+Click' }),
    null
  )

  assert.equal(linkModifierFromInput(press('', { shift: true })), 'Shift+Click')
  assert.equal(linkModifierFromInput(press('', { alt: true })), 'Alt+Click')
  assert.equal(linkModifierFromInput(press('', { ctrl: true, alt: true })), 'Ctrl+Alt+Click')
  assert.equal(linkModifierFromInput(press('', { meta: true, alt: true })), 'Ctrl+Alt+Click')
  assert.equal(linkModifierFromInput(press('', { shift: true, alt: true })), 'Shift+Alt+Click')
  // Extra Ctrl/Meta on a Shift click still resolves to the Shift option; an
  // ambiguous four-modifier press maps to nothing so the click navigates normally.
  assert.equal(linkModifierFromInput(press('', { ctrl: true, shift: true })), 'Shift+Click')
  assert.equal(linkModifierFromInput(press('', { ctrl: true })), null)
  assert.equal(
    linkModifierFromInput(press('', { ctrl: true, alt: true, shift: true })),
    null
  )
  assert.equal(linkModifierFromInput(press('', {})), null)
  assert.equal(linkModifierFromMouseEvent({ shift: true }), 'Shift+Click')
  assert.equal(linkModifierFromMouseEvent({ alt: true }), 'Alt+Click')
  assert.equal(linkModifierFromMouseEvent({ control: true, alt: true }), 'Ctrl+Alt+Click')
  assert.equal(linkModifierFromMouseEvent({ meta: true, shift: true, alt: true }), null)
})

test('frozen preload legacy relays only run while their static combo is still bound', () => {
  assert.equal(legacyRelayToActionId('close-tab'), 'close-tab')
  assert.equal(legacyRelayToActionId('last-tab'), 'jump-tab:8')
  assert.equal(legacyRelayToActionId('jump-tab:3'), 'jump-tab:3')
  assert.equal(legacyRelayToActionId('unknown'), null)
  assert.ok(LEGACY_RELAY_ACTION_MAP['toggle-split'])
  assert.ok(LEGACY_RELAY_COMBOS['close-tab'])

  assert.equal(legacyRelayActionAllowed('close-tab', 'arc', {}), true)
  assert.equal(legacyRelayActionAllowed('command-bar', 'zen', {}), true)
  assert.equal(legacyRelayActionAllowed('jump-tab:0', 'arc', {}), true)
  assert.equal(legacyRelayActionAllowed('unknown', 'arc', {}), false)

  // Remapping or disabling the action stops stale relays from firing.
  assert.equal(legacyRelayActionAllowed('close-tab', 'arc', { 'close-tab': [] }), false)
  assert.equal(
    legacyRelayActionAllowed('close-tab', 'arc', { 'close-tab': ['Ctrl+Shift+W'] }),
    false
  )
  assert.equal(
    legacyRelayActionAllowed('jump-tab:0', 'arc', { 'jump-tab:0': ['Alt+Q'] }),
    false
  )

  // Split View moved from Ctrl+Shift+\ to Ctrl+Shift+= in Arc, so only the
  // Classic preset still honors the frozen relay for that legacy chord.
  assert.equal(legacyRelayActionAllowed('toggle-split', 'arc', {}), false)
  assert.equal(legacyRelayActionAllowed('toggle-split', 'zen', {}), false)
  assert.equal(legacyRelayActionAllowed('toggle-split', 'classic', {}), true)
  assert.equal(
    legacyRelayActionAllowed('toggle-split', 'arc', {
      'split-toggle': ['Ctrl+Shift+' + BACKSLASH]
    }),
    true
  )
  // Unsupported split variants have no legacy relay acceptance.
  assert.equal(legacyRelayActionAllowed('split-horizontal', 'zen', {}), false)
  assert.equal(legacyRelayActionAllowed('split-grid', 'zen', {}), false)
})
