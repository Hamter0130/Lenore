import type {
  ColoredPickerNode,
  ColoredPickerPolarity,
  ColoredPickerState,
  ColoredPickerSymmetry,
  GlassStyle
} from './types'

/**
 * Zen-style multi-node "Colored" Picker model.
 *
 * The picker field is a muted, atmospheric 2D chromatic plane:
 *   - x (0..1) maps to hue 0..360deg (with a gentle depth warp)
 *   - y (0..1) maps to lightness 0.70 (top, airy) .. 0.34 (bottom, deep)
 * Saturation is deliberately capped in the low/medium range so every point
 * stays tasteful and never clips into a neon primary. Nodes store only clamped
 * normalized coordinates; their colours are derived deterministically from the
 * position so drags never round-trip through hex.
 */

export const COLORED_PICKER_MAX_NODES = 6
export const COLORED_PICKER_PRIMARY_ID = 'primary'
export const COLORED_PICKER_FIELD_LIGHT_TOP = 0.7
export const COLORED_PICKER_FIELD_LIGHT_SPAN = 0.36
export const COLORED_PICKER_DEFAULT_HEX = '#c49a98'
export const COLORED_PICKER_MAX_SATURATION = 0.46
export const COLORED_PICKER_DEFAULT_OPACITY = 0.72
export const COLORED_PICKER_DEFAULT_GRAIN = 0
export const COLORED_PICKER_DEFAULT_SYMMETRY: ColoredPickerSymmetry = 'single'
export const COLORED_PICKER_HUE_WARP = 18

export const COLORED_PICKER_SYMMETRY_MODES: readonly ColoredPickerSymmetry[] = [
  'single',
  'mirror-x',
  'mirror-y',
  'quad'
]

export interface ColoredPickerPosition {
  x: number
  y: number
}

export interface PickerSampleOptions {
  /** Upper bound for the sampled saturation (0.04..0.6; default 0.46). */
  maxSaturation?: number
}

export interface PickerThemeOptions {
  /** Space polarity: 'dark' (charcoal field/theme) or 'light' (mist field/theme). */
  polarity?: unknown
  /** Optional override for the picker state's stored gradient opacity (0..1). */
  opacity?: unknown
  /** Optional override for the picker state's stored grain/softness (0..1). */
  grain?: unknown
}

export interface PickerThemeDerivation {
  colors: [string, string, string]
  accent: string
  tintSource: string
  /** Legacy SpaceTheme.contrast naming: 'dark' = Light UI, 'light' = Dark UI. */
  contrast: 'light' | 'dark'
  toneMode: ColoredPickerPolarity
  opacity: number
  grain: number
}

export interface GlassTintPlan {
  style: GlassStyle
  /** Source colour hex, or null when the mode's tint control is off. */
  color: string | null
  /** 0..1 strength taken from the mode's own tint control. */
  strength: number
  /** Where the chromatic tint came from. */
  source: 'picker' | 'accent' | 'none'
}

interface Hsl {
  h: number
  s: number
  l: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function clampUnit(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return clamp(n, 0, 1)
}

function normalizeUnit(value: unknown, fallback: number, digits = 2): number {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return fallback
  }
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  const factor = 10 ** digits
  return Math.round(clamp(n, 0, 1) * factor) / factor
}

/** Parses '#rgb' / '#rrggbb' (hash optional) into lowercase '#rrggbb', or null. */
export function normalizePickerHex(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const raw = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw
      .split('')
      .map((c) => c + c)
      .join('')}`.toLowerCase()
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw}`.toLowerCase()
  return null
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const norm = normalizePickerHex(hex)
  if (!norm) return null
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16)
  }
}

function rgbToHex(r: number, g: number, b: number): string {
  const part = (v: number): string =>
    clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`
}

function rgbToHsl(r: number, g: number, b: number): Hsl {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
    else if (max === gn) h = ((bn - rn) / d + 2) * 60
    else h = ((rn - gn) / d + 4) * 60
  }
  return { h: ((h % 360) + 360) % 360, s: clamp(s, 0, 1), l: clamp(l, 0, 1) }
}

function hexToHsl(hex: string): Hsl | null {
  const rgb = hexToRgb(hex)
  return rgb ? rgbToHsl(rgb.r, rgb.g, rgb.b) : null
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360
  const sn = clamp(s, 0, 1)
  const ln = clamp(l, 0, 1)
  const c = (1 - Math.abs(2 * ln - 1)) * sn
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1))
  const m = ln - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (hn < 60) [r, g, b] = [c, x, 0]
  else if (hn < 120) [r, g, b] = [x, c, 0]
  else if (hn < 180) [r, g, b] = [0, c, x]
  else if (hn < 240) [r, g, b] = [0, x, c]
  else if (hn < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255)
}

function mixHex(a: string, b: string, weight: number): string {
  const ra = hexToRgb(a)
  const rb = hexToRgb(b)
  if (!ra || !rb) return a
  const t = clamp(weight, 0, 1)
  return rgbToHex(
    ra.r + (rb.r - ra.r) * t,
    ra.g + (rb.g - ra.g) * t,
    ra.b + (rb.b - ra.b) * t
  )
}

function mixHsl(a: Hsl, b: Hsl, weight: number): Hsl {
  const t = clamp(weight, 0, 1)
  // Shortest hue arc so mixing across 0/360 stays smooth.
  let dh = b.h - a.h
  if (dh > 180) dh -= 360
  if (dh < -180) dh += 360
  return {
    h: (((a.h + dh * t) % 360) + 360) % 360,
    s: a.s + (b.s - a.s) * t,
    l: a.l + (b.l - a.l) * t
  }
}

function sampleFieldHsl(x: unknown, y: unknown, options?: PickerSampleOptions): Hsl {
  const cx = clampUnit(x, 0)
  const cy = clampUnit(y, 0)
  const hue = cx * 360 + (cy - 0.5) * COLORED_PICKER_HUE_WARP
  const light = COLORED_PICKER_FIELD_LIGHT_TOP - cy * COLORED_PICKER_FIELD_LIGHT_SPAN
  // Low-to-medium chroma: soft at the airy/deep ends, a touch richer mid-field.
  const wave = Math.sin(Math.PI * cy)
  const baseSat = 0.26 + 0.16 * wave
  const requestedMax =
    typeof options?.maxSaturation === 'number' && Number.isFinite(options.maxSaturation)
      ? options.maxSaturation
      : COLORED_PICKER_MAX_SATURATION
  const maxSat = clamp(requestedMax, 0.04, 0.6)
  return { h: ((hue % 360) + 360) % 360, s: Math.min(baseSat, maxSat), l: light }
}

/** Deterministic muted colour for a normalized field position. */
export function colorAtFieldPosition(
  x: number,
  y: number,
  options?: PickerSampleOptions
): string {
  const hsl = sampleFieldHsl(x, y, options)
  return hslToHex(hsl.h, hsl.s, hsl.l)
}

/** Nearest field position for a colour hex (used to seed nodes from accents/swatches). */
export function pickerPositionForColor(input: unknown): ColoredPickerPosition {
  const hex = normalizePickerHex(input) ?? COLORED_PICKER_DEFAULT_HEX
  const hsl = hexToHsl(hex) ?? { h: 8, s: 0.3, l: 0.6 }
  const y = clampUnit(
    (COLORED_PICKER_FIELD_LIGHT_TOP - hsl.l) / COLORED_PICKER_FIELD_LIGHT_SPAN,
    0.4
  )
  // Undo the gentle hue warp introduced by the field's depth axis.
  const hueAtX = hsl.h - (y - 0.5) * COLORED_PICKER_HUE_WARP
  const x = clampUnit((((hueAtX % 360) + 360) % 360) / 360, 0.42)
  return { x, y }
}

export function colorForNode(
  node: Pick<ColoredPickerNode, 'x' | 'y'>,
  options?: PickerSampleOptions
): string {
  return colorAtFieldPosition(node.x, node.y, options)
}

export function normalizePickerSymmetry(value: unknown): ColoredPickerSymmetry {
  if (typeof value !== 'string') return COLORED_PICKER_DEFAULT_SYMMETRY
  const raw = value.trim().toLowerCase()
  if (raw === 'mirror-x' || raw === 'mirrorx' || raw === 'mirror_x' || raw === 'horizontal') {
    return 'mirror-x'
  }
  if (raw === 'mirror-y' || raw === 'mirrory' || raw === 'mirror_y' || raw === 'vertical') {
    return 'mirror-y'
  }
  if (raw === 'quad' || raw === 'mesh' || raw === 'mirror-xy' || raw === 'mirrorxy') {
    return 'quad'
  }
  return 'single'
}

export function normalizePickerPolarity(value: unknown): ColoredPickerPolarity {
  return value === 'light' ? 'light' : 'dark'
}

function makeNode(id: string, x: unknown, y: unknown): ColoredPickerNode {
  return { id, x: clampUnit(x, 0), y: clampUnit(y, 0) }
}

function nextNodeId(nodes: ColoredPickerNode[]): string {
  const used = new Set(nodes.map((n) => n.id))
  for (let i = nodes.length + 1; i < nodes.length + 100; i++) {
    const id = `node-${i}`
    if (!used.has(id)) return id
  }
  return `node-${Date.now()}`
}

function baseStateFromNodes(
  nodes: ColoredPickerNode[],
  activeId: string,
  symmetry: ColoredPickerSymmetry,
  opacity: number,
  grain: number
): ColoredPickerState {
  return { nodes, activeId, symmetry, opacity, grain }
}

/**
 * Builds the canonical node layout for a symmetry mode from the primary node:
 *   mirror-x = left/right mirror across the vertical centre (x -> 1 - x)
 *   mirror-y = top/bottom mirror across the horizontal centre (y -> 1 - y)
 *   quad     = both axes (4 nodes)
 * 'single' returns the node list untouched.
 */
export function reconcilePickerSymmetry(
  nodes: readonly ColoredPickerNode[],
  symmetry: unknown
): ColoredPickerNode[] {
  const mode = normalizePickerSymmetry(symmetry)
  const list = nodes.length ? nodes.map((n) => makeNode(n.id, n.x, n.y)) : []
  if (mode === 'single') return list
  const base = list[0] ?? makeNode(COLORED_PICKER_PRIMARY_ID, 0.5, 0.5)
  const primary: ColoredPickerNode = {
    id: COLORED_PICKER_PRIMARY_ID,
    x: clampUnit(base.x, 0.5),
    y: clampUnit(base.y, 0.5)
  }
  if (mode === 'mirror-x') {
    return [primary, { id: 'mirror-x', x: 1 - primary.x, y: primary.y }]
  }
  if (mode === 'mirror-y') {
    return [primary, { id: 'mirror-y', x: primary.x, y: 1 - primary.y }]
  }
  return [
    primary,
    { id: 'mirror-x', x: 1 - primary.x, y: primary.y },
    { id: 'mirror-y', x: primary.x, y: 1 - primary.y },
    { id: 'mirror-quad', x: 1 - primary.x, y: 1 - primary.y }
  ]
}

/** State with a single primary node seeded from a colour (or the muted default). */
export function createPickerStateForColor(input: unknown): ColoredPickerState {
  const hex = normalizePickerHex(input) ?? COLORED_PICKER_DEFAULT_HEX
  const pos = pickerPositionForColor(hex)
  return baseStateFromNodes(
    [makeNode(COLORED_PICKER_PRIMARY_ID, pos.x, pos.y)],
    COLORED_PICKER_PRIMARY_ID,
    COLORED_PICKER_DEFAULT_SYMMETRY,
    COLORED_PICKER_DEFAULT_OPACITY,
    COLORED_PICKER_DEFAULT_GRAIN
  )
}

function legacyPercent(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  // Old pickers stored some channels as 0..1 fractions and others as 0..100.
  const scaled = n > 0 && n <= 1 ? n * 100 : n
  return clamp(scaled, 0, 100)
}

interface LegacyPoint {
  x: unknown
  y: unknown
}

function readPoint(rec: Record<string, unknown>): LegacyPoint | null {
  const candidates = [rec.pos, rec.point, rec.dot, rec.dotGrid, rec.position]
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object') {
      const p = candidate as { x?: unknown; y?: unknown }
      if (p.x !== undefined || p.y !== undefined) return { x: p.x, y: p.y }
    }
  }
  const x = rec.x ?? rec.dotX ?? rec.dot_x
  const y = rec.y ?? rec.dotY ?? rec.dot_y
  if (x !== undefined || y !== undefined) return { x, y }
  return null
}

function legacyColorHint(rec: Record<string, unknown>): string | null {
  for (const key of ['color', 'hex', 'tint', 'value']) {
    const hex = normalizePickerHex(rec[key])
    if (hex) return hex
  }
  const hue = rec.hue ?? rec.h
  if (hue !== undefined && hue !== null && hue !== '') {
    const h = Number(hue)
    if (Number.isFinite(h)) {
      const s = legacyPercent(rec.saturation ?? rec.s, 52)
      const l = legacyPercent(rec.lightness ?? rec.l ?? rec.brightness, 58)
      return hslToHex(h, s / 100, l / 100)
    }
  }
  return null
}

function pickerPayloadPresent(value: unknown): boolean {
  if (typeof value === 'string') return normalizePickerHex(value) !== null
  if (Array.isArray(value)) return value.length > 0
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  if (Array.isArray(rec.nodes) && rec.nodes.length > 0) return true
  if (readPoint(rec)) return true
  return legacyColorHint(rec) !== null
}

/**
 * Normalizes any stored / patched picker state:
 *   - clamps coordinates to [0, 1], guarantees >= 1 node and <= cap
 *   - migrates legacy single-point, dot-grid ({x,y}/pos/dot) and
 *     HSL ({hue,saturation,lightness}) states as well as plain hex strings
 *   - keeps symmetry, opacity and grain (defaults for older profiles)
 *   - reconciles mirrored partner nodes for symmetry modes
 * Glass slider fields are never read or written here.
 */
export function normalizeColoredPickerState(
  value: unknown,
  fallbackHex?: unknown
): ColoredPickerState {
  if (typeof value === 'string') {
    const hex = normalizePickerHex(value)
    if (hex) return createPickerStateForColor(hex)
  }
  const fallbackState = createPickerStateForColor(fallbackHex)
  const rec =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  const symmetry = normalizePickerSymmetry(rec?.symmetry ?? rec?.layout ?? rec?.symmetryMode)
  const opacity = normalizeUnit(rec?.opacity, COLORED_PICKER_DEFAULT_OPACITY)
  const grain = normalizeUnit(rec?.grain, COLORED_PICKER_DEFAULT_GRAIN)

  const rawNodes: unknown[] = Array.isArray(value)
    ? (value as unknown[])
    : Array.isArray(rec?.nodes)
      ? (rec!.nodes as unknown[])
      : []

  if (rawNodes.length === 0 && rec) {
    const hint = legacyColorHint(rec)
    const point = readPoint(rec)
    let seed = fallbackState
    if (hint) seed = createPickerStateForColor(hint)
    else if (point) {
      seed = baseStateFromNodes(
        [makeNode(COLORED_PICKER_PRIMARY_ID, point.x, point.y)],
        COLORED_PICKER_PRIMARY_ID,
        COLORED_PICKER_DEFAULT_SYMMETRY,
        COLORED_PICKER_DEFAULT_OPACITY,
        COLORED_PICKER_DEFAULT_GRAIN
      )
    }
    const nodes = reconcilePickerSymmetry(seed.nodes, symmetry)
    return baseStateFromNodes(nodes, nodes[0].id, symmetry, opacity, grain)
  }

  const nodes: ColoredPickerNode[] = []
  const seen = new Set<string>()
  for (let i = 0; i < rawNodes.length && nodes.length < COLORED_PICKER_MAX_NODES; i++) {
    const item = rawNodes[i]
    if (!item || typeof item !== 'object') continue
    const nodeRec = item as Record<string, unknown>
    const point = readPoint(nodeRec)
    const hint = legacyColorHint(nodeRec)
    const hintPos = hint ? pickerPositionForColor(hint) : null
    const fallbackPos = hintPos ?? fallbackState.nodes[0]
    let id = typeof nodeRec.id === 'string' && nodeRec.id.trim() ? nodeRec.id.trim() : ''
    if (i === 0) id = COLORED_PICKER_PRIMARY_ID
    if (!id || seen.has(id)) id = nextNodeId(nodes)
    seen.add(id)
    nodes.push(
      makeNode(
        id,
        point?.x ?? nodeRec.x ?? fallbackPos.x,
        point?.y ?? nodeRec.y ?? fallbackPos.y
      )
    )
  }
  if (nodes.length === 0) {
    const seed = rec ? legacyColorHint(rec) : null
    const initial = seed ? createPickerStateForColor(seed) : fallbackState
    const reconciled = reconcilePickerSymmetry(initial.nodes, symmetry)
    return baseStateFromNodes(reconciled, reconciled[0].id, symmetry, opacity, grain)
  }
  const symNodes = reconcilePickerSymmetry(nodes, symmetry)
  const requestedActive =
    rec && typeof rec.activeId === 'string'
      ? rec.activeId
      : rec && typeof rec.selectedId === 'string'
        ? rec.selectedId
        : ''
  const activeId = symNodes.some((n) => n.id === requestedActive)
    ? requestedActive
    : symNodes[0].id
  return baseStateFromNodes(symNodes, activeId, symmetry, opacity, grain)
}

export function activePickerNode(state: ColoredPickerState): ColoredPickerNode {
  const norm = normalizeColoredPickerState(state)
  return norm.nodes.find((n) => n.id === norm.activeId) ?? norm.nodes[0]
}

export function activePickerColor(state: ColoredPickerState): string {
  return colorForNode(activePickerNode(state))
}

/** Blends all node colours (equal RGB weights) into one tint-source hex. */
export function blendPickerNodeColors(
  nodes: readonly Pick<ColoredPickerNode, 'x' | 'y'>[]
): string {
  if (!nodes.length) return COLORED_PICKER_DEFAULT_HEX
  let r = 0
  let g = 0
  let b = 0
  for (const node of nodes) {
    const rgb = hexToRgb(colorForNode(node))!
    r += rgb.r
    g += rgb.g
    b += rgb.b
  }
  return rgbToHex(r / nodes.length, g / nodes.length, b / nodes.length)
}

/** Active/blended multi-node colour exposed as the glass colorTintSource. */
export function colorTintSourceForState(state: ColoredPickerState): string {
  const norm = normalizeColoredPickerState(state)
  return blendPickerNodeColors(norm.nodes)
}

export function selectPickerNode(state: ColoredPickerState, id: string): ColoredPickerState {
  const norm = normalizeColoredPickerState(state)
  if (!norm.nodes.some((n) => n.id === id)) return norm
  return { ...norm, activeId: id }
}

/**
 * Switches the picker layout. Mirror/quad modes rebuild a balanced canonical
 * node set from the primary node; returning to 'single' keeps those nodes as
 * independent stops.
 */
export function setPickerSymmetry(
  state: ColoredPickerState,
  symmetry: unknown
): ColoredPickerState {
  const norm = normalizeColoredPickerState(state)
  const mode = normalizePickerSymmetry(symmetry)
  const nodes = reconcilePickerSymmetry(norm.nodes, mode)
  const activeId = nodes.some((n) => n.id === norm.activeId) ? norm.activeId : nodes[0].id
  return { ...norm, symmetry: mode, nodes, activeId }
}

/** Adjusts picker gradient opacity / grain, clamped to [0, 1]. */
export function setPickerTuning(
  state: ColoredPickerState,
  patch: { opacity?: unknown; grain?: unknown }
): ColoredPickerState {
  const norm = normalizeColoredPickerState(state)
  return {
    ...norm,
    opacity:
      patch.opacity === undefined
        ? norm.opacity ?? COLORED_PICKER_DEFAULT_OPACITY
        : normalizeUnit(patch.opacity, COLORED_PICKER_DEFAULT_OPACITY),
    grain:
      patch.grain === undefined
        ? norm.grain ?? COLORED_PICKER_DEFAULT_GRAIN
        : normalizeUnit(patch.grain, COLORED_PICKER_DEFAULT_GRAIN)
  }
}

export function movePickerNode(
  state: ColoredPickerState,
  id: string,
  x: unknown,
  y: unknown
): ColoredPickerState {
  const norm = normalizeColoredPickerState(state)
  const index = norm.nodes.findIndex((n) => n.id === id)
  if (index < 0) return norm
  const symmetry = normalizePickerSymmetry(norm.symmetry)
  const nx = clampUnit(x, 0)
  const ny = clampUnit(y, 0)

  if (symmetry === 'single') {
    return {
      ...norm,
      nodes: norm.nodes.map((n) => (n.id === id ? { ...n, x: nx, y: ny } : n))
    }
  }

  // In a symmetry layout every node drags the whole balanced group: map the
  // dragged slot back to the primary point, then regenerate all mirrors.
  const flipX = symmetry === 'mirror-x' ? index === 1 : symmetry === 'quad' ? index === 1 || index === 3 : false
  const flipY = symmetry === 'mirror-y' ? index === 1 : symmetry === 'quad' ? index === 2 || index === 3 : false
  const base = norm.nodes[0]
  const primary: ColoredPickerNode = {
    ...base,
    id: COLORED_PICKER_PRIMARY_ID,
    x: flipX ? 1 - nx : nx,
    y: flipY ? 1 - ny : ny
  }
  const nodes = reconcilePickerSymmetry([primary], symmetry)
  return {
    ...norm,
    symmetry,
    nodes,
    activeId: nodes.some((n) => n.id === id) ? id : nodes[0].id
  }
}

export function moveActivePickerNode(
  state: ColoredPickerState,
  x: unknown,
  y: unknown
): ColoredPickerState {
  const norm = normalizeColoredPickerState(state)
  return movePickerNode(norm, norm.activeId, x, y)
}

/** Adds a secondary node (clamped, capped) offset from the active node; makes it active. */
export function addPickerNode(
  state: ColoredPickerState,
  position?: Partial<ColoredPickerPosition>
): ColoredPickerState {
  const norm = normalizeColoredPickerState(state)
  // Symmetry layouts own a fixed balanced set; only Single accepts extra nodes.
  if (normalizePickerSymmetry(norm.symmetry) !== 'single') return norm
  if (norm.nodes.length >= COLORED_PICKER_MAX_NODES) return norm
  const active = activePickerNode(norm)
  const offsetX = active.x + 0.12 <= 1 ? 0.12 : -0.16
  const offsetY = active.y + 0.1 <= 1 ? 0.1 : -0.14
  const x = clampUnit(position?.x ?? active.x + offsetX, 0)
  const y = clampUnit(position?.y ?? active.y + offsetY, 0)
  const node = makeNode(nextNodeId(norm.nodes), x, y)
  return { ...norm, nodes: [...norm.nodes, node], activeId: node.id }
}

/**
 * Removes a secondary node. The primary node and the last remaining node are
 * never removed; symmetry layouts are fixed and must switch to Single first;
 * if the removed node was active, the primary becomes active.
 */
export function removePickerNode(state: ColoredPickerState, id: string): ColoredPickerState {
  const norm = normalizeColoredPickerState(state)
  if (norm.nodes.length <= 1) return norm
  if (id === COLORED_PICKER_PRIMARY_ID) return norm
  if (normalizePickerSymmetry(norm.symmetry) !== 'single') return norm
  const nodes = norm.nodes.filter((n) => n.id !== id)
  if (nodes.length === norm.nodes.length) return norm
  const activeId = nodes.some((n) => n.id === norm.activeId) ? norm.activeId : nodes[0].id
  return { ...norm, nodes, activeId }
}

/**
 * Derives the Space theme from the ordered node list, polarity, opacity and
 * grain. Stops follow node order (first node anchors the start, the last
 * anchors the end, the middle blends the interior nodes). Polarity swaps the
 * whole atmosphere between deep charcoal (dark UI) and airy mist (light UI).
 * This function never touches Glass sliders; the picker only contributes its
 * blended tintSource for the Glass tint contract.
 */
export function derivePickerTheme(
  state: ColoredPickerState,
  options: PickerThemeOptions = {}
): PickerThemeDerivation {
  const norm = normalizeColoredPickerState(state)
  const polarity = normalizePickerPolarity(options.polarity)
  const opacity = normalizeUnit(
    options.opacity === undefined ? norm.opacity : options.opacity,
    COLORED_PICKER_DEFAULT_OPACITY
  )
  const grain = normalizeUnit(
    options.grain === undefined ? norm.grain : options.grain,
    COLORED_PICKER_DEFAULT_GRAIN
  )
  const nodeHsl = norm.nodes.map(
    (node) => hexToHsl(colorForNode(node)) ?? { h: 0, s: 0.3, l: 0.52 }
  )
  const tintSource = blendPickerNodeColors(norm.nodes)

  let startHsl: Hsl
  let midHsl: Hsl
  let endHsl: Hsl
  if (nodeHsl.length === 1) {
    const n = nodeHsl[0]
    startHsl = n
    midHsl = { ...n, h: (n.h + 16) % 360, l: clamp(n.l + 0.04, 0, 1) }
    endHsl = { ...n, h: (n.h + 32) % 360, l: clamp(n.l + 0.08, 0, 1) }
  } else if (nodeHsl.length === 2) {
    startHsl = nodeHsl[0]
    midHsl = mixHsl(nodeHsl[0], nodeHsl[1], 0.5)
    endHsl = nodeHsl[1]
  } else {
    startHsl = nodeHsl[0]
    endHsl = nodeHsl[nodeHsl.length - 1]
    midHsl = nodeHsl[1]
    for (let i = 2; i < nodeHsl.length - 1; i++) {
      midHsl = mixHsl(midHsl, nodeHsl[i], 1 / (i + 1))
    }
  }

  const soften = 1 - grain * 0.42
  const stopFor = (hsl: Hsl, level: number): string => {
    const neutral =
      polarity === 'dark'
        ? hslToHex(startHsl.h, 0.05 + opacity * 0.07, 0.085 + level * 0.05)
        : hslToHex(startHsl.h, 0.04 + opacity * 0.05, 0.965 - level * 0.045)
    const chroma =
      polarity === 'dark'
        ? hslToHex(
            hsl.h,
            clamp(hsl.s * (0.45 + opacity * 0.45) * soften, 0.05, 0.38),
            clamp(0.115 + hsl.l * 0.15 + level * 0.075 - grain * 0.015, 0.1, 0.45)
          )
        : hslToHex(
            hsl.h,
            clamp(hsl.s * (0.35 + opacity * 0.35) * soften, 0.04, 0.26),
            clamp(0.925 - level * 0.055 - (1 - hsl.l) * 0.04 + grain * 0.012, 0.78, 0.965)
          )
    return mixHex(neutral, chroma, opacity)
  }

  const colors: [string, string, string] = [
    stopFor(startHsl, 0),
    stopFor(midHsl, 1),
    stopFor(endHsl, 2)
  ]

  // Accent token: readable on the chosen polarity, still carrying the picker
  // hue. Dark UI gets a lighter pastel accent; Light UI a deeper muted ink.
  const tintHsl = hexToHsl(tintSource) ?? startHsl
  const accentSat = clamp(tintHsl.s * (0.62 + opacity * 0.28) * soften, 0.12, 0.5)
  const accent =
    polarity === 'dark'
      ? hslToHex(tintHsl.h, accentSat, clamp(0.64 + tintHsl.l * 0.08, 0.64, 0.72))
      : hslToHex(tintHsl.h, accentSat, clamp(0.36 + tintHsl.l * 0.08, 0.36, 0.44))

  return {
    colors,
    accent,
    tintSource,
    contrast: polarity === 'light' ? 'dark' : 'light',
    toneMode: polarity,
    opacity,
    grain
  }
}

/**
 * Normalizes the picker fields on a stored SpaceTheme. Legacy keys
 * (`coloredPicker`, `colorPickerNodes`, `colorNodes`), bare single-colour
 * tint sources, dot-grid states and HSL single-dot states are accepted and
 * normalized; Glass slider fields are never touched here.
 * Returns only the picker fields that should exist on the theme.
 */
export function normalizeThemePickerFields(theme: {
  colorPicker?: unknown
  colorTintSource?: unknown
  accent?: unknown
  wallpaperTint?: unknown
  coloredPicker?: unknown
  colorPickerNodes?: unknown
  colorNodes?: unknown
}): { colorPicker?: ColoredPickerState; colorTintSource?: string } {
  if (!theme || typeof theme !== 'object') return {}
  const rawState =
    theme.colorPicker ?? theme.coloredPicker ?? theme.colorPickerNodes ?? theme.colorNodes
  const fallbackHex = normalizePickerHex(theme.colorTintSource) ?? theme.accent ?? theme.wallpaperTint
  const storedSource = normalizePickerHex(theme.colorTintSource)
  if (pickerPayloadPresent(rawState)) {
    const state = normalizeColoredPickerState(rawState, fallbackHex)
    return {
      colorPicker: state,
      colorTintSource: storedSource ?? colorTintSourceForState(state)
    }
  }
  // Legacy single-colour profiles: seed a picker state from the stored tint
  // (or accent/wallpaper tint), keeping the exact stored tint as the source.
  const seedHex = storedSource ?? normalizePickerHex(theme.accent) ?? normalizePickerHex(theme.wallpaperTint)
  if (seedHex && storedSource) {
    return {
      colorPicker: createPickerStateForColor(seedHex),
      colorTintSource: storedSource
    }
  }
  return {}
}

function normalizeGlassStyleName(value: unknown): GlassStyle {
  if (value === 'solid' || value === 'frosted' || value === 'liquid-glass' || value === 'acrylic') {
    return value
  }
  if (value === 'liquid') return 'frosted'
  return 'acrylic'
}

/**
 * Explicit Color-Tint Source Rule.
 *
 * Resolves the chromatic glass tint from the mode's OWN control:
 *   - Solid: never tinted.
 *   - Acrylic: strength = Blur & tint slider (glassOpacity).
 *   - Frosted: strength = Tint slider (glassTint).
 *   - Liquid Glass: strength = |Glass tint slider| (bipolar liquidTint).
 * At strength 0 (or disabled) the tint is gated OFF completely: color = null,
 * source = 'none'. Above 0 the picker's colorTintSource is used when present;
 * legacy profiles with no picker fall back to the theme accent so their old
 * look is preserved.
 */
export function resolveGlassTintPlan(input: {
  style?: unknown
  colorTintSource?: unknown
  fallbackAccent?: unknown
  glassOpacity?: unknown
  glassTint?: unknown
  liquidTint?: unknown
}): GlassTintPlan {
  const style = normalizeGlassStyleName(input.style)
  if (style === 'solid') return { style, color: null, strength: 0, source: 'none' }
  const opacity = clampUnit(input.glassOpacity ?? 0, 0)
  const glassTint = clampUnit(input.glassTint ?? 0, 0)
  const liquidRaw = Number(input.liquidTint ?? 0)
  const liquid = Number.isFinite(liquidRaw) ? clamp(liquidRaw, -100, 100) : 0
  let strength = 0
  if (style === 'acrylic') strength = opacity
  else if (style === 'frosted') strength = glassTint
  else if (style === 'liquid-glass') strength = Math.abs(liquid) / 100
  if (!(strength > 0)) return { style, color: null, strength: 0, source: 'none' }
  const picker = normalizePickerHex(input.colorTintSource)
  if (picker) return { style, color: picker, strength, source: 'picker' }
  const accent = normalizePickerHex(input.fallbackAccent)
  if (accent) return { style, color: accent, strength, source: 'accent' }
  return { style, color: null, strength: 0, source: 'none' }
}
