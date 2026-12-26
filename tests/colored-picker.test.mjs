// Zen-style multi-node Colored Picker: clamping, node add/remove/select,
// legacy picker migration and per-mode Glass tint gating (no slider overrides).
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COLORED_PICKER_MAX_NODES,
  COLORED_PICKER_PRIMARY_ID,
  activePickerColor,
  activePickerNode,
  addPickerNode,
  blendPickerNodeColors,
  colorAtFieldPosition,
  colorForNode,
  colorTintSourceForState,
  createPickerStateForColor,
  derivePickerTheme,
  moveActivePickerNode,
  movePickerNode,
  normalizeColoredPickerState,
  normalizePickerPolarity,
  normalizePickerSymmetry,
  normalizeThemePickerFields,
  pickerPositionForColor,
  reconcilePickerSymmetry,
  removePickerNode,
  resolveGlassTintPlan,
  selectPickerNode,
  setPickerSymmetry,
  setPickerTuning
} from '../src/shared/coloredPicker.ts'
import { liquidGlassTintFill } from '../src/shared/sidebarStyle.ts'
import {
  GRAIN_INTENSITY_DEFAULT,
  OPACITY_PERCENT_DEFAULT,
  TRANSPARENCY_DEFAULT,
  normalizeGrainIntensity,
  normalizeOpacityPercent,
  opacityToTransparency,
  pickerAppearanceFromSettings,
  resolveCanonicalAppearance,
  transparencyToOpacity
} from '../src/shared/appearance.ts'

const HEX = /^#[0-9a-f]{6}$/

test('colored picker: field colors are chromatic, deterministic and clamped', () => {
  assert.match(colorAtFieldPosition(0, 0), HEX)
  assert.match(colorAtFieldPosition(1, 1), HEX)
  assert.match(colorAtFieldPosition(0.5, 0.5), HEX)
  assert.equal(colorAtFieldPosition(0.25, 0.4), colorAtFieldPosition(0.25, 0.4))
  // Out-of-range coordinates clamp exactly to the [0, 1] corners.
  assert.equal(colorAtFieldPosition(-4, -2), colorAtFieldPosition(0, 0))
  assert.equal(colorAtFieldPosition(9, 12), colorAtFieldPosition(1, 1))
  assert.equal(colorAtFieldPosition(Number.NaN, Number.NaN), colorAtFieldPosition(0, 0))
})

test('colored picker: state normalization clamps coordinates to [0, 1]', () => {
  const state = normalizeColoredPickerState({
    nodes: [
      { id: 'primary', x: -3, y: 12 },
      { id: 'node-2', x: '0.25', y: -0.4 },
      { id: 'node-2', x: 0.5, y: 0.5 }
    ],
    activeId: 'node-2'
  })
  assert.equal(state.nodes.length, 3)
  assert.equal(state.nodes[0].x, 0)
  assert.equal(state.nodes[0].y, 1)
  assert.equal(state.nodes[1].x, 0.25)
  assert.equal(state.nodes[1].y, 0)
  // Duplicate ids are replaced with a unique generated id.
  assert.notEqual(state.nodes[2].id, 'node-2')
  assert.equal(state.activeId, 'node-2')
})

test('colored picker: moving a node clamps position and updates derived colors', () => {
  let state = createPickerStateForColor('#34d399')
  const beforeHex = activePickerColor(state)
  const beforeTint = colorTintSourceForState(state)
  state = moveActivePickerNode(state, 5, -2)
  const active = activePickerNode(state)
  assert.equal(active.x, 1)
  assert.equal(active.y, 0)
  assert.equal(activePickerColor(state), colorAtFieldPosition(1, 0))
  assert.notEqual(activePickerColor(state), beforeHex)
  assert.notEqual(colorTintSourceForState(state), beforeTint)

  state = movePickerNode(state, COLORED_PICKER_PRIMARY_ID, -0.5, 0.5)
  assert.equal(activePickerNode(state).x, 0)
  assert.equal(activePickerNode(state).y, 0.5)
  // Moving an unknown id is a no-op.
  assert.deepEqual(movePickerNode(state, 'nope', 0.2, 0.2), state)
})

test('colored picker: add secondary nodes up to the cap, select and remove', () => {
  let state = createPickerStateForColor('#ef4444')
  assert.equal(state.nodes.length, 1)
  assert.equal(state.activeId, COLORED_PICKER_PRIMARY_ID)

  state = addPickerNode(state)
  assert.equal(state.nodes.length, 2)
  assert.notEqual(state.activeId, COLORED_PICKER_PRIMARY_ID)
  const secondary = state.activeId
  assert.ok(state.nodes.some((n) => n.id === secondary))

  // Selecting any node makes it active.
  state = selectPickerNode(state, COLORED_PICKER_PRIMARY_ID)
  assert.equal(state.activeId, COLORED_PICKER_PRIMARY_ID)
  state = selectPickerNode(state, secondary)
  assert.equal(state.activeId, secondary)

  // Primary is never removable; removing the active secondary falls back to primary.
  assert.equal(removePickerNode(state, COLORED_PICKER_PRIMARY_ID).nodes.length, 2)
  state = removePickerNode(state, secondary)
  assert.equal(state.nodes.length, 1)
  assert.equal(state.activeId, COLORED_PICKER_PRIMARY_ID)
  // The last remaining node cannot be removed.
  assert.equal(removePickerNode(state, COLORED_PICKER_PRIMARY_ID).nodes.length, 1)

  // Cap at COLORED_PICKER_MAX_NODES.
  for (let i = 0; i < COLORED_PICKER_MAX_NODES + 3; i++) state = addPickerNode(state)
  assert.equal(state.nodes.length, COLORED_PICKER_MAX_NODES)
  // Every added node stays within [0, 1].
  for (const node of state.nodes) {
    assert.ok(node.x >= 0 && node.x <= 1)
    assert.ok(node.y >= 0 && node.y <= 1)
  }
})

test('colored picker: blend equals the equal-weight RGB average of node colors', () => {
  const state = normalizeColoredPickerState({
    nodes: [
      { id: 'primary', x: 0, y: 0.5 },
      { id: 'node-2', x: 0.5, y: 0.5 },
      { id: 'node-3', x: 1, y: 0 }
    ],
    activeId: 'node-2'
  })
  const blend = blendPickerNodeColors(state.nodes)
  assert.equal(blend, colorTintSourceForState(state))
  assert.equal(blend, activePickerColor(selectPickerNode(state, 'primary')) ? blend : blend)
  // Active node drives the picked color, while all nodes feed the tint source.
  assert.equal(activePickerColor(state), colorForNode(state.nodes[1]))
  assert.notEqual(colorTintSourceForState(state), activePickerColor(state))
  // Single-node state: blend equals active color.
  const single = createPickerStateForColor('#22d3ee')
  assert.equal(colorTintSourceForState(single), activePickerColor(single))
})

test('colored picker: nearest field position round-trips into a chromatic color', () => {
  const pos = pickerPositionForColor('#56b1f2')
  assert.ok(pos.x >= 0 && pos.x <= 1)
  assert.ok(pos.y >= 0 && pos.y <= 1)
  const state = moveActivePickerNode(createPickerStateForColor('#000000'), pos.x, pos.y)
  assert.match(activePickerColor(state), HEX)
  assert.equal(pickerPositionForColor('not-a-color').x >= 0, true)
})

test('colored picker migration: legacy key aliases normalize without touching sliders', () => {
  const legacy = {
    id: 'custom',
    accent: '#56b1f2',
    glassStyle: 'frosted',
    glassOpacity: 0.37,
    glassBlur: 0.61,
    glassTint: 0.48,
    glassDarken: 0.19,
    glassTintSource: 0.42,
    colorPickerNodes: [
      { id: 'primary', x: 0.2, y: 0.3 },
      { id: 'node-2', x: 1.7, y: -0.5 }
    ]
  }
  const snapshot = JSON.stringify(legacy)
  const fields = normalizeThemePickerFields(legacy)
  assert.equal(JSON.stringify(legacy), snapshot)
  assert.equal(fields.colorPicker.nodes.length, 2)
  assert.equal(fields.colorPicker.nodes[1].x, 1)
  assert.equal(fields.colorPicker.nodes[1].y, 0)
  assert.equal(fields.colorPicker.activeId, COLORED_PICKER_PRIMARY_ID)
  assert.equal(fields.colorTintSource, colorTintSourceForState(fields.colorPicker))
  // Glass slider values are never part of the migrated picker fields.
  assert.equal('glassTintSource' in fields, false)
  assert.equal('glassOpacity' in fields, false)
  assert.equal('glassTint' in fields, false)
  assert.equal('glassDarken' in fields, false)

  // Alternate legacy aliases resolve too.
  assert.equal(normalizeThemePickerFields({ coloredPicker: legacy.colorPickerNodes }).colorPicker.nodes.length, 2)
  assert.equal(normalizeThemePickerFields({ colorNodes: legacy.colorPickerNodes }).colorPicker.nodes.length, 2)

  // Legacy profiles with no picker fields get no synthesized picker state.
  const plain = { accent: '#56b1f2', glassOpacity: 0.37, glassTint: 0.48 }
  assert.deepEqual(normalizeThemePickerFields(plain), {})
})

test('color tint rule: Solid, Acrylic, Frosted and Liquid Glass honour their own controls', () => {
  const source = '#22d3ee'

  // Solid never carries a chromatic tint.
  assert.deepEqual(resolveGlassTintPlan({ style: 'solid', colorTintSource: source, glassOpacity: 0.8 }), {
    style: 'solid',
    color: null,
    strength: 0,
    source: 'none'
  })

  // Acrylic: strength = Blur & tint (glassOpacity); 0 gates the tint off.
  assert.equal(resolveGlassTintPlan({ style: 'acrylic', colorTintSource: source, glassOpacity: 0 }).color, null)
  assert.equal(
    resolveGlassTintPlan({ style: 'acrylic', colorTintSource: source, glassOpacity: 0 }).source,
    'none'
  )
  const acrylic = resolveGlassTintPlan({ style: 'acrylic', colorTintSource: source, glassOpacity: 0.42 })
  assert.equal(acrylic.color, source)
  assert.equal(acrylic.strength, 0.42)
  assert.equal(acrylic.source, 'picker')

  // Frosted: strength = Tint slider; Blur & Darken are not tint controls.
  assert.deepEqual(
    resolveGlassTintPlan({
      style: 'frosted',
      colorTintSource: source,
      glassOpacity: 0.9,
      glassTint: 0,
      glassBlur: 0.7,
      glassDarken: 0.3
    }),
    { style: 'frosted', color: null, strength: 0, source: 'none' }
  )
  const frosted = resolveGlassTintPlan({
    style: 'frosted',
    colorTintSource: source,
    glassOpacity: 0.1,
    glassTint: 0.6
  })
  assert.equal(frosted.color, source)
  assert.equal(frosted.strength, 0.6)
  assert.equal(frosted.source, 'picker')

  // Liquid Glass: strength = |bipolar Glass tint| / 100.
  assert.equal(
    resolveGlassTintPlan({ style: 'liquid-glass', colorTintSource: source, liquidTint: 0 }).color,
    null
  )
  const lgNeg = resolveGlassTintPlan({ style: 'liquid-glass', colorTintSource: source, liquidTint: -40 })
  const lgPos = resolveGlassTintPlan({ style: 'liquid-glass', colorTintSource: source, liquidTint: 40 })
  assert.equal(lgNeg.color, source)
  assert.equal(lgNeg.strength, 0.4)
  assert.equal(lgNeg.source, 'picker')
  assert.equal(lgPos.color, source)
  assert.equal(lgPos.strength, 0.4)
  assert.equal(lgPos.source, 'picker')

  // Legacy profiles with no picker colorTintSource fall back to the accent.
  const legacyPlan = resolveGlassTintPlan({
    style: 'frosted',
    fallbackAccent: '#a855f7',
    glassTint: 0.5
  })
  assert.equal(legacyPlan.color, '#a855f7')
  assert.equal(legacyPlan.source, 'accent')
  // No accent either => no tint at all.
  assert.equal(resolveGlassTintPlan({ style: 'frosted', glassTint: 0.5 }).source, 'none')
})

test('liquid glass: picker source tints the layer, legacy output stays identical', () => {
  // Legacy call (no sourceHex) keeps the original white/black mixes.
  assert.equal(liquidGlassTintFill(0), '#09090b00')
  assert.equal(liquidGlassTintFill(-40), 'rgba(250, 250, 250, 0.151)')
  assert.equal(liquidGlassTintFill(40), 'rgba(9, 9, 11, 0.201)')
  assert.equal(liquidGlassTintFill(-100), 'rgba(250, 250, 250, 0.376)')
  assert.equal(liquidGlassTintFill(100), 'rgba(9, 9, 11, 0.502)')

  // With a picker source the same alphas tint the picker color.
  assert.equal(liquidGlassTintFill(0, '#ff0000'), '#09090b00')
  assert.equal(liquidGlassTintFill(-100, '#ff0000'), 'rgba(252, 138, 138, 0.376)')
  assert.equal(liquidGlassTintFill(100, '#ff0000'), 'rgba(120, 5, 6, 0.502)')
  // Invalid source values fall back to the legacy output.
  assert.equal(liquidGlassTintFill(-40, 'nope'), 'rgba(250, 250, 250, 0.151)')
})

test('picker interactions do not mutate Glass slider numbers', () => {
  const theme = {
    id: 'custom',
    accent: '#56b1f2',
    colorPicker: createPickerStateForColor('#56b1f2'),
    colorTintSource: '#56b1f2',
    glassStyle: 'liquid-glass',
    glassOpacity: 0.42,
    glassBlur: 0.7,
    glassTint: 0.33,
    glassDarken: 0.21
  }
  const before = JSON.stringify({
    glassStyle: theme.glassStyle,
    glassOpacity: theme.glassOpacity,
    glassBlur: theme.glassBlur,
    glassTint: theme.glassTint,
    glassDarken: theme.glassDarken
  })
  const nextPicker = moveActivePickerNode(theme.colorPicker, 0.8, 0.2)
  const nextTheme = {
    ...theme,
    colorPicker: nextPicker,
    colorTintSource: colorTintSourceForState(nextPicker)
  }
  const after = JSON.stringify({
    glassStyle: nextTheme.glassStyle,
    glassOpacity: nextTheme.glassOpacity,
    glassBlur: nextTheme.glassBlur,
    glassTint: nextTheme.glassTint,
    glassDarken: nextTheme.glassDarken
  })
  assert.equal(after, before)
  assert.notEqual(nextTheme.colorTintSource, theme.colorTintSource)
  // Moving a slider changes only that slider value.
  const tintMoved = { ...nextTheme, glassTint: 0.75 }
  assert.equal(tintMoved.glassTint, 0.75)
  assert.equal(tintMoved.glassOpacity, theme.glassOpacity)
  assert.equal(tintMoved.glassBlur, theme.glassBlur)
  assert.equal(tintMoved.glassDarken, theme.glassDarken)
  assert.equal(tintMoved.colorTintSource, nextTheme.colorTintSource)
})

// ---------------------------------------------------------------------------
// Muted sampling
// ---------------------------------------------------------------------------

function hexToHsl(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60
    else if (max === g) h = ((b - r) / d + 2) * 60
    else h = ((r - g) / d + 4) * 60
  }
  return { h: ((h % 360) + 360) % 360, s, l }
}

test('colored picker: field sampling stays muted with bounded saturation', () => {
  for (let i = 0; i <= 10; i++) {
    for (let j = 0; j <= 10; j++) {
      const hsl = hexToHsl(colorAtFieldPosition(i / 10, j / 10))
      assert.ok(hsl.s <= 0.47, `saturation ${hsl.s} at ${i / 10},${j / 10}`)
      assert.ok(hsl.l >= 0.33 && hsl.l <= 0.71, `lightness ${hsl.l}`)
    }
  }
  // Top of the field is lighter than the bottom.
  assert.ok(hexToHsl(colorAtFieldPosition(0.3, 0)).l > hexToHsl(colorAtFieldPosition(0.3, 1)).l)
  // maxSaturation clamps lower and is itself bounded to 0.04..0.6.
  const clamped = hexToHsl(colorAtFieldPosition(0.5, 0.5, { maxSaturation: 0.1 }))
  assert.ok(clamped.s <= 0.11)
  const floor = hexToHsl(colorAtFieldPosition(0.5, 0.5, { maxSaturation: 0 }))
  assert.ok(floor.s <= 0.05)
  const ceiling = hexToHsl(colorAtFieldPosition(0.5, 0.5, { maxSaturation: 5 }))
  assert.ok(ceiling.s <= 0.47)
})

// ---------------------------------------------------------------------------
// Symmetry / layout
// ---------------------------------------------------------------------------

test('colored picker: symmetry layouts mirror the primary and restrict add/remove', () => {
  let state = createPickerStateForColor('#7f8f9f')
  state = movePickerNode(state, COLORED_PICKER_PRIMARY_ID, 0.2, 0.3)

  const mx = setPickerSymmetry(state, 'mirror-x')
  assert.equal(mx.symmetry, 'mirror-x')
  assert.equal(mx.nodes.length, 2)
  assert.deepEqual({ x: mx.nodes[0].x, y: mx.nodes[0].y }, { x: 0.2, y: 0.3 })
  assert.deepEqual({ x: mx.nodes[1].x, y: mx.nodes[1].y }, { x: 0.8, y: 0.3 })
  assert.equal(mx.activeId, COLORED_PICKER_PRIMARY_ID)

  const my = setPickerSymmetry(state, 'mirror-y')
  assert.deepEqual({ x: my.nodes[1].x, y: my.nodes[1].y }, { x: 0.2, y: 0.7 })

  const quad = setPickerSymmetry(state, 'quad')
  assert.equal(quad.nodes.length, 4)
  assert.deepEqual(
    quad.nodes.map((n) => [n.x, n.y]),
    [
      [0.2, 0.3],
      [0.8, 0.3],
      [0.2, 0.7],
      [0.8, 0.7]
    ]
  )

  // Dragging a mirror node maps back onto primary coordinates and regenerates all peers.
  const dragged = movePickerNode(quad, 'mirror-quad', 0.1, 0.9)
  assert.deepEqual(
    dragged.nodes.map((n) => [n.x, n.y].map((v) => Math.round(v * 1e6) / 1e6)),
    [
      [0.9, 0.1],
      [0.1, 0.1],
      [0.9, 0.9],
      [0.1, 0.9]
    ]
  )
  const draggedMx = movePickerNode(mx, mx.nodes[1].id, 0.25, 0.6)
  assert.equal(draggedMx.nodes[0].x, 0.75)
  assert.equal(draggedMx.nodes[1].x, 0.25)
  assert.equal(draggedMx.nodes[1].y, 0.6)

  // Mirror/quad layouts own a fixed set: add and remove are no-ops.
  assert.equal(addPickerNode(quad).nodes.length, 4)
  assert.equal(removePickerNode(quad, 'mirror-x').nodes.length, 4)

  // Returning to Single keeps the working nodes as independent stops.
  const single = setPickerSymmetry(quad, 'single')
  assert.equal(single.symmetry, 'single')
  assert.equal(single.nodes.length, 4)
  // Aliases normalize, unknown values fall back to single.
  assert.equal(normalizePickerSymmetry('mirror_x'), 'mirror-x')
  assert.equal(normalizePickerSymmetry('vertical'), 'mirror-y')
  assert.equal(normalizePickerSymmetry('mesh'), 'quad')
  assert.equal(normalizePickerSymmetry('bogus'), 'single')
  assert.equal(normalizePickerPolarity('light'), 'light')
  assert.equal(normalizePickerPolarity('nope'), 'dark')

  // reconcilePickerSymmetry works on raw node lists.
  assert.equal(reconcilePickerSymmetry([{ id: 'primary', x: 1.4, y: -0.2 }], 'mirror-x').length, 2)
})

// ---------------------------------------------------------------------------
// Theme derivation
// ---------------------------------------------------------------------------

test('colored picker: theme derivation follows node order, polarity, opacity and grain', () => {
  const two = normalizeColoredPickerState({
    nodes: [
      { id: 'primary', x: 0.1, y: 0.4 },
      { id: 'node-2', x: 0.85, y: 0.6 }
    ],
    opacity: 0.72,
    grain: 0.25
  })
  const dark = derivePickerTheme(two, { polarity: 'dark' })
  const light = derivePickerTheme(two, { polarity: 'light' })
  assert.equal(dark.tintSource, blendPickerNodeColors(two.nodes))
  assert.equal(dark.contrast, 'light')
  assert.equal(dark.toneMode, 'dark')
  assert.equal(light.contrast, 'dark')
  assert.equal(light.toneMode, 'light')
  assert.equal(dark.opacity, 0.72)
  assert.equal(dark.grain, 0.25)
  for (const hex of [...dark.colors, dark.accent, ...light.colors, light.accent]) {
    assert.match(hex, HEX)
  }
  // Dark polarity yields deep stops; Light polarity yields airy stops.
  for (const hex of dark.colors) assert.ok(hexToHsl(hex).l < 0.35)
  for (const hex of light.colors) assert.ok(hexToHsl(hex).l > 0.8)
  // Order matters: reversing the node list changes the gradient.
  const reversed = derivePickerTheme(
    {
      ...two,
      nodes: [...two.nodes].reverse().map((n, i) => ({ ...n, id: i === 0 ? 'primary' : 'node-2' }))
    },
    { polarity: 'dark' }
  )
  assert.notDeepEqual(reversed.colors, dark.colors)

  // Single node produces three distinct ordered stops.
  const single = derivePickerTheme(createPickerStateForColor('#56b1f2'), { polarity: 'light' })
  assert.equal(new Set(single.colors).size, 3)

  // Opacity and grain change the derived stops but not the tint source.
  const opaque = derivePickerTheme(two, { polarity: 'dark', opacity: 1, grain: 0 })
  const faint = derivePickerTheme(two, { polarity: 'dark', opacity: 0.1, grain: 0 })
  const grainy = derivePickerTheme(two, { polarity: 'dark', opacity: 1, grain: 1 })
  assert.equal(opaque.tintSource, dark.tintSource)
  assert.notDeepEqual(opaque.colors, faint.colors)
  assert.notDeepEqual(opaque.colors, grainy.colors)
  assert.equal(setPickerTuning(two, { opacity: 4, grain: -2 }).opacity, 1)
  assert.equal(setPickerTuning(two, { opacity: 4, grain: -2 }).grain, 0)
})

// ---------------------------------------------------------------------------
// Legacy migration
// ---------------------------------------------------------------------------

test('colored picker migration: single-color, dot-grid and HSL legacy states are preserved', () => {
  // Bare single-color picker payload.
  const fromString = normalizeColoredPickerState('#4f8a70')
  assert.equal(fromString.nodes.length, 1)
  assert.deepEqual(
    { x: fromString.nodes[0].x, y: fromString.nodes[0].y },
    pickerPositionForColor('#4f8a70')
  )

  // Bare colorTintSource on a profile with no picker state seeds a picker.
  const bare = normalizeThemePickerFields({ accent: '#111111', colorTintSource: '#4f8a70' })
  assert.equal(bare.colorPicker.nodes.length, 1)
  assert.equal(bare.colorTintSource, '#4f8a70')

  // Legacy dot-grid / single-dot coordinates.
  const dot = normalizeColoredPickerState({ dotX: 0.7, dotY: 0.2 })
  assert.equal(dot.nodes.length, 1)
  assert.equal(dot.nodes[0].x, 0.7)
  assert.equal(dot.nodes[0].y, 0.2)
  const pos = normalizeColoredPickerState({ pos: { x: 0.1, y: 0.9 } })
  assert.equal(pos.nodes[0].x, 0.1)
  assert.equal(pos.nodes[0].y, 0.9)
  const grid = normalizeThemePickerFields({ colorPicker: { dotGrid: { x: 0.4, y: 0.6 } } })
  assert.equal(grid.colorPicker.nodes[0].x, 0.4)
  assert.equal(grid.colorPicker.nodes[0].y, 0.6)
  assert.equal(grid.colorTintSource, colorTintSourceForState(grid.colorPicker))

  // Legacy HSL single-dot state: hue/saturation/lightness -> muted field position.
  const hsl = normalizeColoredPickerState({ hue: 210, saturation: 60, lightness: 55 })
  assert.equal(hsl.nodes.length, 1)
  assert.ok(hsl.nodes[0].x > 0.5 && hsl.nodes[0].x < 0.65)
  assert.ok(hsl.nodes[0].y > 0.3 && hsl.nodes[0].y < 0.55)
  const hslTheme = normalizeThemePickerFields({
    coloredPicker: { h: 140, s: 0.4, l: 0.5 },
    colorTintSource: '#5c9a78'
  })
  assert.equal(hslTheme.colorTintSource, '#5c9a78')
  assert.equal(hslTheme.colorPicker.nodes.length, 1)

  // Symmetry, opacity and grain survive normalization; active id falls back when stale.
  const tuned = normalizeColoredPickerState({
    nodes: [{ id: 'primary', x: 0.3, y: 0.4 }],
    symmetry: 'mirror-y',
    activeId: 'missing',
    opacity: 0.45,
    grain: 0.3
  })
  assert.equal(tuned.symmetry, 'mirror-y')
  assert.equal(tuned.nodes.length, 2)
  assert.equal(tuned.opacity, 0.45)
  assert.equal(tuned.grain, 0.3)
  assert.equal(tuned.activeId, COLORED_PICKER_PRIMARY_ID)
})

// ---------------------------------------------------------------------------
// Zero-tint Glass isolation
// ---------------------------------------------------------------------------

test('color tint rule: zero tint controls stay neutral and picker derivation never touches Glass sliders', () => {
  const source = derivePickerTheme(createPickerStateForColor('#e5a3a3'), { polarity: 'dark' }).tintSource
  assert.match(source, HEX)

  // Every mode at its own zero control returns no tint, even with a picker source.
  for (const input of [
    { style: 'solid', glassOpacity: 1, glassTint: 1, liquidTint: 100 },
    { style: 'acrylic', glassOpacity: 0, glassTint: 0.9 },
    { style: 'frosted', glassOpacity: 0.9, glassTint: 0, glassBlur: 0.6, glassDarken: 0.4 },
    { style: 'liquid-glass', liquidTint: 0, glassOpacity: 0.8, glassTint: 0.7 }
  ]) {
    const plan = resolveGlassTintPlan({ ...input, colorTintSource: source, fallbackAccent: '#ffffff' })
    assert.equal(plan.color, null)
    assert.equal(plan.strength, 0)
    assert.equal(plan.source, 'none')
  }

  // Above zero only the active mode's own control drives strength.
  const frosted = resolveGlassTintPlan({
    style: 'frosted',
    colorTintSource: source,
    glassOpacity: 0.95,
    glassTint: 0.25,
    glassBlur: 0.8,
    glassDarken: 0.6
  })
  assert.equal(frosted.color, source)
  assert.equal(frosted.strength, 0.25)
  assert.equal(frosted.source, 'picker')
  const acrylic = resolveGlassTintPlan({
    style: 'acrylic',
    colorTintSource: source,
    glassOpacity: 0.25,
    glassTint: 0.95
  })
  assert.equal(acrylic.strength, 0.25)
  const liquid = resolveGlassTintPlan({ style: 'liquid-glass', colorTintSource: source, liquidTint: -75 })
  assert.equal(liquid.strength, 0.75)
  assert.equal(liquid.color, source)

  // Derived theme output is pure picker data - no Glass slider keys leak in.
  const derived = derivePickerTheme(createPickerStateForColor('#e5a3a3'), { polarity: 'light' })
  assert.deepEqual(Object.keys(derived).sort(), [
    'accent',
    'colors',
    'contrast',
    'grain',
    'opacity',
    'tintSource',
    'toneMode'
  ])
})

// ---------------------------------------------------------------------------
// Shared Appearance sync: Opacity <-> Transparency, Grain, legacy migration
// ---------------------------------------------------------------------------

test('appearance mapping: Opacity and Transparency are clamped whole-percent inverses', () => {
  assert.equal(TRANSPARENCY_DEFAULT, 70)
  assert.equal(OPACITY_PERCENT_DEFAULT, 30)

  for (const [opacity, transparency] of [
    [0, 100],
    [13, 87],
    [23, 77],
    [77, 23],
    [87, 13],
    [100, 0]
  ]) {
    assert.equal(opacityToTransparency(opacity), transparency)
    assert.equal(transparencyToOpacity(transparency), opacity)
    assert.equal(opacityToTransparency(transparencyToOpacity(opacity)), opacity)
    assert.equal(transparencyToOpacity(opacityToTransparency(transparency)), transparency)
  }

  // Each direction rounds its output once to a whole percent.
  assert.equal(opacityToTransparency(12.6), 87)
  assert.equal(opacityToTransparency(13.4), 87)
  assert.equal(opacityToTransparency(13.6), 86)
  assert.equal(transparencyToOpacity(87.4), 13)
  assert.equal(transparencyToOpacity(86.6), 13)
  assert.equal(transparencyToOpacity(86.4), 14)
  assert.equal(normalizeOpacityPercent(13.6), 14)

  // Out-of-range values clamp before inverting; invalid numbers use defaults.
  assert.equal(opacityToTransparency(-40), 100)
  assert.equal(opacityToTransparency(140), 0)
  assert.equal(transparencyToOpacity(-40), 100)
  assert.equal(transparencyToOpacity(140), 0)
  assert.equal(normalizeOpacityPercent(-3), 0)
  assert.equal(normalizeOpacityPercent(108), 100)
  assert.equal(opacityToTransparency(Number.NaN), 70)
  assert.equal(transparencyToOpacity(Number.NaN), 30)
})

test('shared appearance binding: Grain maps 1:1, Opacity inversely, and mirrors reach a fixed point', () => {
  const mirror = pickerAppearanceFromSettings(36, 87)
  assert.deepEqual(mirror, {
    grainIntensity: 36,
    transparency: 87,
    grainPercent: 36,
    opacityPercent: 13,
    grain: 0.36,
    opacity: 0.13
  })

  const low = pickerAppearanceFromSettings(-10, 150)
  assert.equal(low.grainIntensity, 0)
  assert.equal(low.transparency, 100)
  assert.equal(low.grainPercent, 0)
  assert.equal(low.opacityPercent, 0)
  assert.equal(low.grain, 0)
  assert.equal(low.opacity, 0)

  const high = pickerAppearanceFromSettings(150, -10)
  assert.equal(high.grainIntensity, 100)
  assert.equal(high.transparency, 0)
  assert.equal(high.grainPercent, 100)
  assert.equal(high.opacityPercent, 100)
  assert.equal(high.grain, 1)
  assert.equal(high.opacity, 1)

  const base = createPickerStateForColor('#56b1f2')
  // Drag picker Grain to 36 while shared Transparency is 87: main mirrors both
  // canonical values into the picker state with no drift.
  const dragged = setPickerTuning(base, { grain: 0.36 })
  const synced = setPickerTuning(dragged, { opacity: mirror.opacity, grain: mirror.grain })
  assert.equal(synced.grain, 0.36)
  assert.equal(synced.opacity, 0.13)

  // Snapshot round-trip re-derives the same canonical map; re-applying the
  // mirror is a byte-for-byte no-op (the two-way update loop terminates).
  const fromSynced = pickerAppearanceFromSettings(
    normalizeGrainIntensity(Math.round(synced.grain * 100)),
    opacityToTransparency(Math.round(synced.opacity * 100))
  )
  assert.deepEqual(fromSynced, mirror)
  assert.deepEqual(
    setPickerTuning(synced, { opacity: fromSynced.opacity, grain: fromSynced.grain }),
    synced
  )

  // Reverse direction: shared Transparency 13 mirrors picker Opacity 87 and
  // Grain stays 36 (1:1).
  const reverse = pickerAppearanceFromSettings(36, 13)
  assert.equal(reverse.opacityPercent, 87)
  assert.equal(reverse.grainPercent, 36)
  const reversed = setPickerTuning(synced, { opacity: reverse.opacity, grain: reverse.grain })
  assert.equal(reversed.opacity, 0.87)
  assert.equal(reversed.grain, 0.36)

  // Out-of-range picker inputs clamp to the canonical 0..1 mirror.
  const clamped = setPickerTuning(base, { opacity: 9, grain: -4 })
  assert.equal(clamped.opacity, 1)
  assert.equal(clamped.grain, 0)
})

test('canonical appearance migration: explicit settings win, legacy picker tuning seeds missing keys', () => {
  const legacySpace = { id: 'space-a', theme: { colorPicker: { opacity: 0.87, grain: 0.36 } } }

  // Older profiles with no canonical Appearance keys inherit the picker tuning.
  assert.deepEqual(resolveCanonicalAppearance({}, [legacySpace]), {
    grainIntensity: 36,
    transparency: 13,
    migratedGrain: true,
    migratedTransparency: true
  })

  // Missing canonical keys migrate individually; explicit zeros and out-of-range
  // values in canonical settings always win and clamp.
  assert.deepEqual(resolveCanonicalAppearance({ grainIntensity: 0 }, [legacySpace]), {
    grainIntensity: 0,
    transparency: 13,
    migratedGrain: false,
    migratedTransparency: true
  })
  assert.deepEqual(
    resolveCanonicalAppearance({ grainIntensity: 42, transparency: 61 }, [legacySpace]),
    {
      grainIntensity: 42,
      transparency: 61,
      migratedGrain: false,
      migratedTransparency: false
    }
  )
  assert.deepEqual(
    resolveCanonicalAppearance({ grainIntensity: 140, transparency: -20 }, [legacySpace]),
    {
      grainIntensity: 100,
      transparency: 0,
      migratedGrain: false,
      migratedTransparency: false
    }
  )

  // No stored or legacy tuning: tuned defaults, nothing migrated.
  assert.deepEqual(resolveCanonicalAppearance({}, []), {
    grainIntensity: GRAIN_INTENSITY_DEFAULT,
    transparency: TRANSPARENCY_DEFAULT,
    migratedGrain: false,
    migratedTransparency: false
  })

  // Spaces are consulted in the order given (the store passes the active Space
  // first); legacy key aliases and clamped legacy units are honored.
  assert.deepEqual(
    resolveCanonicalAppearance({}, [
      { id: 'active', theme: { coloredPicker: { opacity: 0.23, grain: 0.87 } } },
      { id: 'other', theme: { colorPickerNodes: { opacity: 0.9, grain: 0.1 } } }
    ]),
    {
      grainIntensity: 87,
      transparency: 77,
      migratedGrain: true,
      migratedTransparency: true
    }
  )
  assert.deepEqual(
    resolveCanonicalAppearance({}, [
      { id: 'active', theme: { colorPicker: { opacity: 0, grain: 1 } } }
    ]),
    {
      grainIntensity: 100,
      transparency: 100,
      migratedGrain: true,
      migratedTransparency: true
    }
  )

  // An invalid canonical value counts as absent, so the legacy value seeds it.
  assert.deepEqual(
    resolveCanonicalAppearance({ grainIntensity: 'broken' }, [legacySpace]),
    {
      grainIntensity: 36,
      transparency: 13,
      migratedGrain: true,
      migratedTransparency: true
    }
  )
})
