// ---------------------------------------------------------------------------
// Shared keyboard-shortcut registry
// ---------------------------------------------------------------------------
// Single source of truth for keyboard shortcuts, presets, user overrides,
// link-click mouse modifiers, conflict detection and AltGr safety warnings.
// Pure TypeScript (no Electron / DOM imports) so main, preload-less renderers
// and unit tests can all share the exact same rules.
//
// The legacy static map in ./shortcuts.ts stays untouched because the frozen
// sandboxed web-page preload bundles it; this registry supersedes it for all
// live shortcut handling and Settings UI.

import type { ShortcutInput } from './shortcuts'

export type ShortcutPresetId = 'arc' | 'zen' | 'classic'

export type ShortcutCategoryId = 'tabs' | 'layout' | 'navigation' | 'tools' | 'mouse'

export type ShortcutOverrides = Record<string, string[]>

export type LinkClickModifier =
  | 'Shift+Click'
  | 'Alt+Click'
  | 'Ctrl+Alt+Click'
  | 'Shift+Alt+Click'
  | 'Disabled'

export interface ShortcutActionDef {
  id: string
  label: string
  description?: string
  category: Exclude<ShortcutCategoryId, 'mouse'>
  /** Existing Lenore actions are supported; unavailable ones are marked false. */
  supported: boolean
  defaults: Record<ShortcutPresetId, string[]>
}

export interface ShortcutPresetDef {
  id: ShortcutPresetId
  label: string
  description: string
}

export interface ShortcutCategoryDef {
  id: ShortcutCategoryId
  label: string
}

export interface LinkModifierActionDef {
  id: 'peek' | 'split'
  label: string
  description: string
  settingKey: 'linkPeekModifier' | 'linkSplitModifier'
  defaultModifier: LinkClickModifier
}

export interface ConflictInfo {
  actionId: string
  label: string
  combo: string
}

export const SHORTCUT_CATEGORIES: readonly ShortcutCategoryDef[] = [
  { id: 'tabs', label: 'Tabs & Spaces' },
  { id: 'layout', label: 'Layout & Split View' },
  { id: 'navigation', label: 'Navigation & URL' },
  { id: 'tools', label: 'Tools' },
  { id: 'mouse', label: 'Link Click Modifiers' }
]

export const SHORTCUT_PRESETS: readonly ShortcutPresetDef[] = [
  {
    id: 'arc',
    label: 'Arc (Default)',
    description: 'Balanced Arc-style ergonomics for tabs, sidebar, split view and spaces.'
  },
  {
    id: 'zen',
    label: 'Zen',
    description: 'Zen-style shortcuts: Ctrl+Alt spaces, V/H/G/U split view.'
  },
  {
    id: 'classic',
    label: 'Classic',
    description: 'Lenore legacy bindings with a few modern additions.'
  }
]

export const DEFAULT_SHORTCUT_PRESET: ShortcutPresetId = 'arc'

export const LINK_MODIFIER_OPTIONS: readonly { value: LinkClickModifier; label: string }[] = [
  { value: 'Shift+Click', label: 'Shift+Click' },
  { value: 'Alt+Click', label: 'Alt+Click' },
  { value: 'Ctrl+Alt+Click', label: 'Ctrl+Alt+Click' },
  { value: 'Shift+Alt+Click', label: 'Shift+Alt+Click' },
  { value: 'Disabled', label: 'Disabled' }
]

export const LINK_MODIFIER_ACTION_DEFS: readonly LinkModifierActionDef[] = [
  {
    id: 'peek',
    label: 'Peek link',
    description: 'Hold the modifier and click a link to preview it in the Peek overlay.',
    settingKey: 'linkPeekModifier',
    defaultModifier: 'Shift+Click'
  },
  {
    id: 'split',
    label: 'Open link in Split View',
    description: 'Hold the modifier and click a link to open it beside the current page.',
    settingKey: 'linkSplitModifier',
    defaultModifier: 'Alt+Click'
  }
]

export const DEFAULT_LINK_MODIFIERS: Readonly<
  Record<'peek' | 'split', LinkClickModifier>
> = {
  peek: 'Shift+Click',
  split: 'Alt+Click'
}

function allPresets(combos: string[]): Record<ShortcutPresetId, string[]> {
  return { arc: [...combos], zen: [...combos], classic: [...combos] }
}

function presetDefaults(
  arc: string[],
  zen: string[],
  classic: string[]
): Record<ShortcutPresetId, string[]> {
  return { arc: [...arc], zen: [...zen], classic: [...classic] }
}

const TAB_ACTIONS: ShortcutActionDef[] = [
  {
    id: 'command-bar',
    label: 'New Tab / Command Bar',
    description: 'Open the Command Bar to search, enter a URL or switch tabs.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+T'])
  },
  {
    id: 'close-tab',
    label: 'Close Tab',
    description: 'Close the focused tab.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+W'])
  },
  {
    id: 'reopen-tab',
    label: 'Reopen Closed Tab',
    description: 'Restore the most recently closed or archived tab.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+T'])
  },
  {
    id: 'toggle-pin',
    label: 'Pin / Unpin Tab',
    description: 'Toggle the focused tab between Temporary and Persistent.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+D'])
  },
  {
    id: 'toggle-bookmark',
    label: 'Bookmark Page',
    description: 'Bookmark or unbookmark the focused page.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+D'])
  },
  {
    id: 'clear-today-tabs',
    label: 'Clear Today Tabs',
    description: 'Archive and clear the Temporary tabs in this Space.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+K'])
  },
  {
    id: 'next-tab',
    label: 'Next Tab',
    description: 'Cycle to the next tab in sidebar order.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+Tab'])
  },
  {
    id: 'prev-tab',
    label: 'Previous Tab',
    description: 'Cycle to the previous tab in sidebar order.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+Tab'])
  },
  {
    id: 'next-recent-tab',
    label: 'Next Recent Tab',
    description: 'Switch to the tab that was active most recently before this one.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+Alt+Down'])
  },
  {
    id: 'prev-recent-tab',
    label: 'Previous Recent Tab',
    description: 'Cycle backward through the most-recently-used tab order.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+Alt+Up'])
  },
  ...Array.from({ length: 9 }, (_, i): ShortcutActionDef => ({
    id: 'jump-tab:' + i,
    label: 'Go to Tab ' + (i + 1),
    description: 'Switch to the tab in position ' + (i + 1) + ' of the sidebar list.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+' + (i + 1)])
  })),
  ...Array.from({ length: 9 }, (_, i): ShortcutActionDef => ({
    id: 'jump-space:' + i,
    label: 'Go to Space ' + (i + 1),
    description: 'Switch to Space ' + (i + 1) + '.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Alt+' + (i + 1)])
  })),
  {
    id: 'prev-space',
    label: 'Previous Space',
    description: 'Switch to the previous Space (wraps around).',
    category: 'tabs',
    supported: true,
    defaults: presetDefaults(['Ctrl+Alt+Left'], ['Ctrl+Alt+Q'], ['Ctrl+Alt+Left'])
  },
  {
    id: 'next-space',
    label: 'Next Space',
    description: 'Switch to the next Space (wraps around).',
    category: 'tabs',
    supported: true,
    defaults: presetDefaults(['Ctrl+Alt+Right'], ['Ctrl+Alt+E'], ['Ctrl+Alt+Right'])
  },
  {
    id: 'lenore-mini',
    label: 'Open Lenore Mini',
    description: 'Open a compact Lenore Mini browser window.',
    category: 'tabs',
    supported: true,
    defaults: allPresets(['Ctrl+Alt+N'])
  }
]

const LAYOUT_ACTIONS: ShortcutActionDef[] = [
  {
    id: 'toggle-sidebar',
    label: 'Toggle Sidebar',
    description: 'Collapse or expand the sidebar.',
    category: 'layout',
    supported: true,
    defaults: allPresets(['Ctrl+S'])
  },
  {
    id: 'toggle-compact-mode',
    label: 'Toggle Compact Mode',
    description: 'Toggle Edge-to-Edge compact mode (hides sidebar and toolbar until hover).',
    category: 'layout',
    supported: true,
    defaults: allPresets(['Ctrl+Alt+C'])
  },
  {
    id: 'toggle-floating-sidebar',
    label: 'Toggle Floating Sidebar',
    description: 'Switch the sidebar between docked and floating glass presentation.',
    category: 'layout',
    supported: true,
    defaults: allPresets(['Ctrl+Alt+S'])
  },
  {
    id: 'toggle-tab-layout',
    label: 'Cycle Tab Layout',
    description: 'Cycle Vertical Sidebar, Horizontal Classic and Horizontal Compact.',
    category: 'layout',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+S'])
  },
  {
    id: 'split-toggle',
    label: 'Toggle Split View',
    description: 'Open Split View with the last-used tab, or close it if open.',
    category: 'layout',
    supported: true,
    defaults: presetDefaults(
      ['Ctrl+Shift+='],
      ['Ctrl+Alt+V'],
      ['Ctrl+Shift+\\']
    )
  },
  {
    id: 'split-horizontal',
    label: 'Split Horizontally (Top / Bottom)',
    description: 'Not available in this build of Lenore.',
    category: 'layout',
    supported: false,
    defaults: presetDefaults([], ['Ctrl+Alt+H'], [])
  },
  {
    id: 'split-grid',
    label: 'Split Grid (2 x 2)',
    description: 'Not available in this build of Lenore.',
    category: 'layout',
    supported: false,
    defaults: presetDefaults([], ['Ctrl+Alt+G'], [])
  },
  {
    id: 'split-close',
    label: 'Close Split View',
    description: 'Close the split pane and return to a single tab.',
    category: 'layout',
    supported: true,
    defaults: allPresets(['Ctrl+Alt+U'])
  }
]

const NAVIGATION_ACTIONS: ShortcutActionDef[] = [
  {
    id: 'focus-url',
    label: 'Focus Address Bar',
    description: 'Focus and select the current tab URL.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+L'])
  },
  {
    id: 'reload',
    label: 'Reload Page',
    description: 'Reload the focused page.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+R'])
  },
  {
    id: 'hard-reload',
    label: 'Hard Reload (Ignore Cache)',
    description: 'Reload the focused page bypassing the HTTP cache.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+R'])
  },
  {
    id: 'back',
    label: 'Back',
    description: 'Go back in the focused tab history.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Alt+Left', 'Ctrl+['])
  },
  {
    id: 'forward',
    label: 'Forward',
    description: 'Go forward in the focused tab history.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Alt+Right', 'Ctrl+]'])
  },
  {
    id: 'copy-url',
    label: 'Copy Page Link',
    description: 'Copy the focused tab URL to the clipboard.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+C'])
  },
  {
    id: 'copy-url-markdown',
    label: 'Copy Link as Markdown',
    description: 'Copy the focused page as [title](url) Markdown.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+Alt+C'])
  },
  {
    id: 'find',
    label: 'Find in Page',
    description: 'Open the Find bar for the focused tab.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+F'])
  },
  {
    id: 'find-next',
    label: 'Find Next Match',
    description: 'Jump to the next Find in Page match.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+G'])
  },
  {
    id: 'find-prev',
    label: 'Find Previous Match',
    description: 'Jump to the previous Find in Page match.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+G'])
  },
  {
    id: 'zoom-in',
    label: 'Zoom In',
    description: 'Increase the page zoom for the focused tab.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+='])
  },
  {
    id: 'zoom-out',
    label: 'Zoom Out',
    description: 'Decrease the page zoom for the focused tab.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+-'])
  },
  {
    id: 'zoom-reset',
    label: 'Reset Zoom',
    description: 'Reset the page zoom for the focused tab.',
    category: 'navigation',
    supported: true,
    defaults: allPresets(['Ctrl+0'])
  }
]

const TOOL_ACTIONS: ShortcutActionDef[] = [
  {
    id: 'toggle-downloads',
    label: 'Open Downloads',
    description: 'Toggle the Downloads popover.',
    category: 'tools',
    supported: true,
    defaults: allPresets(['Ctrl+J'])
  },
  {
    id: 'open-history',
    label: 'Open History',
    description: 'Open History in Settings.',
    category: 'tools',
    supported: true,
    defaults: allPresets(['Ctrl+H'])
  },
  {
    id: 'open-settings',
    label: 'Open Settings',
    description: 'Open the Settings page.',
    category: 'tools',
    supported: true,
    defaults: allPresets(['Ctrl+,'])
  },
  {
    id: 'devtools',
    label: 'Toggle Developer Tools',
    description: 'Open or close detached developer tools for the focused tab.',
    category: 'tools',
    supported: true,
    defaults: allPresets(['Ctrl+Shift+I', 'F12'])
  },
  {
    id: 'print',
    label: 'Print Page',
    description: 'Open the print dialog for the focused tab.',
    category: 'tools',
    supported: true,
    defaults: allPresets(['Ctrl+P'])
  },
  {
    id: 'escape',
    label: 'Close Overlay / Cancel',
    description: 'Close Settings, popovers, Peek and other overlays.',
    category: 'tools',
    supported: true,
    defaults: allPresets(['Escape'])
  }
]

export const SHORTCUT_ACTIONS: readonly ShortcutActionDef[] = [
  ...TAB_ACTIONS,
  ...LAYOUT_ACTIONS,
  ...NAVIGATION_ACTIONS,
  ...TOOL_ACTIONS
]

const ACTION_BY_ID = new Map<string, ShortcutActionDef>(
  SHORTCUT_ACTIONS.map((action) => [action.id, action])
)

export function getShortcutAction(actionId: string): ShortcutActionDef | undefined {
  return ACTION_BY_ID.get(actionId)
}

// ---------------------------------------------------------------------------
// Key / combo normalization
// ---------------------------------------------------------------------------

export interface ParsedCombo {
  ctrl: boolean
  shift: boolean
  alt: boolean
  key: string
}

const SHIFTED_SYMBOL_KEYS: Record<string, string> = {
  '!': '1',
  '@': '2',
  '#': '3',
  $: '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
  _: '-',
  '+': '=',
  '{': '[',
  '}': ']',
  '|': '\\',
  ':': ';',
  '"': "'",
  '<': ',',
  '>': '.',
  '?': '/',
  '~': '`'
}

const KEY_ALIASES: Record<string, string> = {
  esc: 'Escape',
  escape: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  space: 'Space',
  spacebar: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  ins: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  plus: '=',
  equals: '=',
  equal: '=',
  minus: '-',
  comma: ',',
  period: '.',
  dot: '.',
  slash: '/',
  backslash: '\\',
  semicolon: ';',
  quote: "'",
  backquote: '`'
}

const MODIFIER_KEY_NAMES = new Set([
  'control',
  'ctrl',
  'shift',
  'alt',
  'altgraph',
  'meta',
  'os',
  'super',
  'cmd',
  'command',
  'capslock',
  'numlock',
  'scrolllock',
  'fn'
])

/** Normalize a single key name to its canonical display/comparison form. */
export function normalizeKeyName(raw: string): string {
  if (!raw) return ''
  if (raw === ' ') return 'Space'
  const shifted = SHIFTED_SYMBOL_KEYS[raw]
  if (shifted) return shifted
  const lower = raw.toLowerCase()
  if (lower === ' ') return 'Space'
  if (Object.prototype.hasOwnProperty.call(KEY_ALIASES, lower)) return KEY_ALIASES[lower]
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) return lower.toUpperCase()
  if (/^[a-z]$/.test(lower)) return lower.toUpperCase()
  if (/^[0-9]$/.test(raw)) return raw
  return raw
}

/** Parse a combo string ("Ctrl+Shift+T") into its canonical parts. */
export function parseCombo(combo: string): ParsedCombo | null {
  if (typeof combo !== 'string' || !combo.trim()) return null
  const parts = combo
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  if (parts.length === 0) return null
  let ctrl = false
  let shift = false
  let alt = false
  let key = ''
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    const lower = part.toLowerCase()
    if (
      lower === 'ctrl' ||
      lower === 'control' ||
      lower === 'meta' ||
      lower === 'cmd' ||
      lower === 'command' ||
      lower === 'super'
    ) {
      ctrl = true
      continue
    }
    if (lower === 'shift') {
      shift = true
      continue
    }
    if (lower === 'alt' || lower === 'option' || lower === 'opt' || lower === 'altgr') {
      alt = true
      continue
    }
    // Only the final token may be the non-modifier key.
    if (i !== parts.length - 1 || key) return null
    key = normalizeKeyName(part)
  }
  if (!key) return null
  return { ctrl, shift, alt, key }
}

/** Format parsed combo parts in canonical order: Ctrl+Shift+Alt+Key. */
export function formatCombo(parsed: ParsedCombo): string {
  const parts: string[] = []
  if (parsed.ctrl) parts.push('Ctrl')
  if (parsed.shift) parts.push('Shift')
  if (parsed.alt) parts.push('Alt')
  parts.push(parsed.key)
  return parts.join('+')
}

/** Normalize any combo string to its canonical form, or null if invalid. */
export function normalizeCombo(combo: string): string | null {
  const parsed = parseCombo(combo)
  return parsed ? formatCombo(parsed) : null
}

/**
 * Windows-only shortcut hint label ("Ctrl+Shift+T"). Lenore runs on Windows,
 * so hints always use Ctrl-based text; invalid input is returned untouched so
 * hints never disappear.
 */
export function formatShortcutHint(combo: string): string {
  if (typeof combo !== 'string' || !combo) return combo
  const parsed = parseCombo(combo)
  return parsed ? formatCombo(parsed) : combo
}

/** Build a canonical combo from a keyboard event-like input. */
export function comboFromInput(input: ShortcutInput): string | null {
  const rawKey = input.key || ''
  if (!rawKey || MODIFIER_KEY_NAMES.has(rawKey.toLowerCase())) return null
  const key = normalizeKeyName(rawKey)
  if (!key) return null
  return formatCombo({
    ctrl: Boolean(input.ctrl || input.meta),
    shift: Boolean(input.shift),
    alt: Boolean(input.alt),
    key
  })
}

/**
 * True when a combo is reasonable to record as a browser shortcut and should
 * not steal ordinary typing. F-keys, Escape and any Ctrl/Alt combo pass;
 * plain letters and Shift-only letters are rejected.
 */
export function isRecordableCombo(combo: string): boolean {
  const parsed = parseCombo(combo)
  if (!parsed) return false
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(parsed.key)) return true
  if (parsed.key === 'Escape') return true
  if (parsed.ctrl || parsed.alt) return true
  return false
}

/** True for Ctrl+Alt+<letter>, which many layouts (AltGr) reserve for typing. */
export function isAltGrSensitiveCombo(combo: string): boolean {
  const parsed = parseCombo(combo)
  if (!parsed) return false
  return parsed.ctrl && parsed.alt && /^[A-Z]$/.test(parsed.key)
}

// ---------------------------------------------------------------------------
// Presets, overrides and effective bindings
// ---------------------------------------------------------------------------

export function normalizeShortcutPreset(
  value: unknown,
  fallback: ShortcutPresetId = DEFAULT_SHORTCUT_PRESET
): ShortcutPresetId {
  return value === 'arc' || value === 'zen' || value === 'classic' ? value : fallback
}

export function normalizeShortcutOverrides(value: unknown): ShortcutOverrides {
  const normalized: ShortcutOverrides = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return normalized
  for (const [actionId, rawCombos] of Object.entries(value as Record<string, unknown>)) {
    if (!ACTION_BY_ID.has(actionId)) continue
    const list = Array.isArray(rawCombos)
      ? rawCombos
      : typeof rawCombos === 'string'
        ? [rawCombos]
        : []
    const combos: string[] = []
    for (const raw of list) {
      if (typeof raw !== 'string') continue
      const combo = normalizeCombo(raw)
      if (combo && !combos.includes(combo)) combos.push(combo)
    }
    normalized[actionId] = combos
  }
  return normalized
}

function normalizeCombosList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
  const combos: string[] = []
  for (const raw of list) {
    if (typeof raw !== 'string') continue
    const combo = normalizeCombo(raw)
    if (combo && !combos.includes(combo)) combos.push(combo)
  }
  return combos
}

export function getDefaultCombos(actionId: string, preset: ShortcutPresetId): string[] {
  const action = ACTION_BY_ID.get(actionId)
  if (!action) return []
  return normalizeCombosList(action.defaults[normalizeShortcutPreset(preset)])
}

export function hasOverride(overrides: ShortcutOverrides, actionId: string): boolean {
  return Object.prototype.hasOwnProperty.call(overrides, actionId)
}

export function getEffectiveCombos(
  actionId: string,
  preset: ShortcutPresetId,
  overrides: ShortcutOverrides | null | undefined
): string[] {
  const action = ACTION_BY_ID.get(actionId)
  if (!action || !action.supported) return []
  const safeOverrides = overrides && typeof overrides === 'object' ? overrides : {}
  if (Object.prototype.hasOwnProperty.call(safeOverrides, actionId)) {
    return normalizeCombosList(safeOverrides[actionId])
  }
  return getDefaultCombos(actionId, preset)
}

/** Effective combos for every supported action (unsupported actions omitted). */
export function getEffectiveBindings(
  preset: ShortcutPresetId,
  overrides: ShortcutOverrides | null | undefined
): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  for (const action of SHORTCUT_ACTIONS) {
    if (!action.supported) continue
    result[action.id] = getEffectiveCombos(action.id, preset, overrides)
  }
  return result
}

/** Build a combo -> actionId lookup for runtime dispatch. */
export function buildShortcutLookup(
  preset: ShortcutPresetId,
  overrides: ShortcutOverrides | null | undefined
): Map<string, string> {
  const lookup = new Map<string, string>()
  for (const action of SHORTCUT_ACTIONS) {
    if (!action.supported) continue
    for (const combo of getEffectiveCombos(action.id, preset, overrides)) {
      if (!lookup.has(combo)) lookup.set(combo, action.id)
    }
  }
  return lookup
}

/** Resolve a live keyboard input to the action id for the current preset/overrides. */
export function resolveShortcutAction(
  input: ShortcutInput,
  preset: ShortcutPresetId,
  overrides: ShortcutOverrides | null | undefined
): string | null {
  const combo = comboFromInput(input)
  if (!combo) return null
  return buildShortcutLookup(preset, overrides).get(combo) ?? null
}

/** Find another supported action currently using `combo`. */
export function findConflictForCombo(
  combo: string,
  actionId: string,
  preset: ShortcutPresetId,
  overrides: ShortcutOverrides | null | undefined
): ConflictInfo | null {
  const normalized = normalizeCombo(combo)
  if (!normalized) return null
  for (const action of SHORTCUT_ACTIONS) {
    if (!action.supported || action.id === actionId) continue
    if (getEffectiveCombos(action.id, preset, overrides).includes(normalized)) {
      return { actionId: action.id, label: action.label, combo: normalized }
    }
  }
  return null
}

/** Every combo currently claimed by more than one supported action. */
export function findAllConflicts(
  preset: ShortcutPresetId,
  overrides: ShortcutOverrides | null | undefined
): { combo: string; actionIds: string[] }[] {
  const owners = new Map<string, string[]>()
  for (const action of SHORTCUT_ACTIONS) {
    if (!action.supported) continue
    for (const combo of getEffectiveCombos(action.id, preset, overrides)) {
      const list = owners.get(combo)
      if (list) {
        if (!list.includes(action.id)) list.push(action.id)
      } else {
        owners.set(combo, [action.id])
      }
    }
  }
  const conflicts: { combo: string; actionIds: string[] }[] = []
  for (const [combo, actionIds] of owners) {
    if (actionIds.length > 1) conflicts.push({ combo, actionIds })
  }
  return conflicts
}

/**
 * Apply a preset: overrides are cleared so the preset defaults take effect.
 * Returned patch is ready for `updateSettings` / store persistence.
 */
export function presetPatch(preset: ShortcutPresetId): {
  shortcutPreset: ShortcutPresetId
  shortcutOverrides: ShortcutOverrides
} {
  return {
    shortcutPreset: normalizeShortcutPreset(preset),
    shortcutOverrides: {}
  }
}

/** All supported bindings that use Ctrl+Alt+<letter> (AltGr-risky on many layouts). */
export function getAltGrWarnings(
  preset: ShortcutPresetId,
  overrides: ShortcutOverrides | null | undefined
): ConflictInfo[] {
  const warnings: ConflictInfo[] = []
  for (const action of SHORTCUT_ACTIONS) {
    if (!action.supported) continue
    for (const combo of getEffectiveCombos(action.id, preset, overrides)) {
      if (isAltGrSensitiveCombo(combo)) {
        warnings.push({ actionId: action.id, label: action.label, combo })
      }
    }
  }
  return warnings
}

// ---------------------------------------------------------------------------
// Link-click mouse modifiers
// ---------------------------------------------------------------------------

export function normalizeLinkModifier(
  value: unknown,
  fallback: LinkClickModifier = 'Disabled'
): LinkClickModifier {
  return LINK_MODIFIER_OPTIONS.some((opt) => opt.value === value)
    ? (value as LinkClickModifier)
    : fallback
}

/** Map held keyboard modifiers on a left click onto a link-modifier option. */
export function linkModifierFromInput(input: ShortcutInput): LinkClickModifier | null {
  const ctrl = Boolean(input.ctrl || input.meta)
  const alt = Boolean(input.alt)
  const shift = Boolean(input.shift)
  if (ctrl && alt && shift) return null
  if (ctrl && alt) return 'Ctrl+Alt+Click'
  if (shift && alt) return 'Shift+Alt+Click'
  if (shift) return 'Shift+Click'
  if (alt) return 'Alt+Click'
  return null
}

/** Electron mouse input event-like modifier extraction. */
export function linkModifierFromMouseEvent(mouse: {
  control?: boolean
  ctrl?: boolean
  meta?: boolean
  alt?: boolean
  shift?: boolean
}): LinkClickModifier | null {
  return linkModifierFromInput({
    key: '',
    ctrl: Boolean(mouse.control ?? mouse.ctrl),
    meta: Boolean(mouse.meta),
    alt: Boolean(mouse.alt),
    shift: Boolean(mouse.shift)
  })
}

export interface LinkModifierSettingsLike {
  linkPeekModifier?: unknown
  linkSplitModifier?: unknown
  linkPeekEnabled?: boolean
}

export function effectiveLinkModifiers(settings: LinkModifierSettingsLike): {
  peek: LinkClickModifier
  split: LinkClickModifier
} {
  const peekFallback: LinkClickModifier =
    settings.linkPeekEnabled === false ? 'Disabled' : DEFAULT_LINK_MODIFIERS.peek
  const peek = normalizeLinkModifier(settings.linkPeekModifier, peekFallback)
  const split = normalizeLinkModifier(settings.linkSplitModifier, DEFAULT_LINK_MODIFIERS.split)
  return { peek, split }
}

/** Which mouse action (if any) a left-click modifier fires for these settings. */
export function resolveLinkModifierAction(
  modifier: LinkClickModifier | null,
  settings: LinkModifierSettingsLike
): 'peek' | 'split' | null {
  if (!modifier || modifier === 'Disabled') return null
  const { peek, split } = effectiveLinkModifiers(settings)
  if (modifier === peek) return 'peek'
  if (modifier === split) return 'split'
  return null
}

/** True when Peek and Split share the same active modifier. */
export function linkModifierConflict(settings: LinkModifierSettingsLike): LinkClickModifier | null {
  const { peek, split } = effectiveLinkModifiers(settings)
  if (peek !== 'Disabled' && split !== 'Disabled' && peek === split) return peek
  return null
}

// ---------------------------------------------------------------------------
// Frozen web-page preload relay compatibility
// ---------------------------------------------------------------------------
// The sandboxed page preload still emits legacy action names from the static
// map. Live Shortcuts use the registry, so a relayed legacy action is accepted
// only while one of its legacy static combos is still bound to the mapped
// action in the active preset/overrides.

export const LEGACY_RELAY_ACTION_MAP: Readonly<Record<string, string>> = {
  'next-tab': 'next-tab',
  'prev-tab': 'prev-tab',
  'last-tab': 'jump-tab:8',
  'toggle-split': 'split-toggle',
  'toggle-tab-layout': 'toggle-tab-layout',
  'copy-url': 'copy-url',
  'toggle-pin': 'toggle-pin',
  'toggle-bookmark': 'toggle-bookmark',
  'open-history': 'open-history',
  'toggle-downloads': 'toggle-downloads',
  'command-bar': 'command-bar',
  'toggle-sidebar': 'toggle-sidebar',
  'close-tab': 'close-tab',
  reload: 'reload',
  'hard-reload': 'hard-reload',
  print: 'print',
  find: 'find',
  'focus-url': 'focus-url',
  escape: 'escape',
  'lenore-mini': 'lenore-mini'
}

export const LEGACY_RELAY_COMBOS: Readonly<Record<string, string[]>> = {
  'next-tab': ['Ctrl+Tab'],
  'prev-tab': ['Ctrl+Shift+Tab'],
  'last-tab': ['Ctrl+9'],
  'jump-tab:0': ['Ctrl+1'],
  'jump-tab:1': ['Ctrl+2'],
  'jump-tab:2': ['Ctrl+3'],
  'jump-tab:3': ['Ctrl+4'],
  'jump-tab:4': ['Ctrl+5'],
  'jump-tab:5': ['Ctrl+6'],
  'jump-tab:6': ['Ctrl+7'],
  'jump-tab:7': ['Ctrl+8'],
  'toggle-split': ['Ctrl+Shift+\\'],
  'toggle-tab-layout': ['Ctrl+Shift+S'],
  'copy-url': ['Ctrl+Shift+C'],
  'toggle-pin': ['Ctrl+D'],
  'toggle-bookmark': ['Ctrl+Shift+D'],
  'open-history': ['Ctrl+H'],
  'toggle-downloads': ['Ctrl+J'],
  'command-bar': ['Ctrl+T'],
  'toggle-sidebar': ['Ctrl+S'],
  'close-tab': ['Ctrl+W'],
  reload: ['Ctrl+R', 'F5'],
  'hard-reload': ['Ctrl+Shift+R', 'Ctrl+F5', 'Shift+F5'],
  print: ['Ctrl+P'],
  find: ['Ctrl+F'],
  'focus-url': ['Ctrl+L'],
  escape: ['Escape'],
  'lenore-mini': ['Ctrl+Alt+N']
}

/** Map a legacy relay action to its registry action id. */
export function legacyRelayToActionId(legacyAction: string): string | null {
  if (LEGACY_RELAY_ACTION_MAP[legacyAction]) return LEGACY_RELAY_ACTION_MAP[legacyAction]
  const jump = /^jump-tab:([0-7])$/.exec(legacyAction)
  if (jump) return 'jump-tab:' + jump[1]
  return null
}

/**
 * True when a relayed legacy action should still run: its registry action is
 * supported and at least one of its legacy static combos remains bound to it.
 */
export function legacyRelayActionAllowed(
  legacyAction: string,
  preset: ShortcutPresetId,
  overrides: ShortcutOverrides | null | undefined
): boolean {
  const actionId = legacyRelayToActionId(legacyAction)
  if (!actionId) return false
  const action = ACTION_BY_ID.get(actionId)
  if (!action || !action.supported) return false
  let legacyCombos = LEGACY_RELAY_COMBOS[legacyAction]
  if (!legacyCombos && legacyAction.startsWith('jump-tab:')) {
    const index = Number(legacyAction.slice('jump-tab:'.length))
    legacyCombos = ['Ctrl+' + (index + 1)]
  }
  if (!legacyCombos || legacyCombos.length === 0) return false
  const effective = getEffectiveCombos(actionId, preset, overrides)
  return legacyCombos.some((raw) => {
    const combo = normalizeCombo(raw)
    return combo !== null && effective.includes(combo)
  })
}