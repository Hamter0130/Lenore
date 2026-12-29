// ---------------------------------------------------------------------------
// Operating-system style (setup wizard "System" step, shortcut hint labels)
// ---------------------------------------------------------------------------
// Pure TypeScript with no Electron / DOM imports so main, renderer and unit
// tests share the same normalization and display formatting.
//
// What it controls today: the labels of keyboard-shortcut hints across the
// shell (Settings, sidebar tooltips, title hints) and a `data-os-style`
// attribute on the shell root. Shortcut keys themselves stay canonical
// Ctrl-based bindings (the runtime maps Cmd/Meta input to Ctrl too), and
// Lenore's window controls stay its own right-side buttons in every style.

import { formatCombo, parseCombo } from './shortcutRegistry.ts'

export type PlatformStyleId = 'windows' | 'macos' | 'linux'

export interface PlatformStyleOption {
  id: PlatformStyleId
  label: string
  description: string
}

export const PLATFORM_STYLES: readonly PlatformStyleOption[] = [
  {
    id: 'windows',
    label: 'Windows',
    description: 'Ctrl-based shortcut hints for Windows keyboards.'
  },
  {
    id: 'macos',
    label: 'macOS',
    description: '⌘, ⌥ and ⇧ symbols in shortcut hints for Mac keyboards.'
  },
  {
    id: 'linux',
    label: 'Linux',
    description: 'Ctrl-based shortcut hints for Linux desktops.'
  }
]

export const DEFAULT_PLATFORM_STYLE: PlatformStyleId = 'windows'

/** Host-platform default used for fresh profiles and legacy stores. */
export function platformStyleFromHost(host: string | undefined): PlatformStyleId {
  if (host === 'darwin') return 'macos'
  if (host === 'linux') return 'linux'
  return DEFAULT_PLATFORM_STYLE
}

/** Accepts only the three known os-style ids; anything else returns fallback. */
export function normalizePlatformStyle(
  value: unknown,
  fallback: PlatformStyleId = DEFAULT_PLATFORM_STYLE
): PlatformStyleId {
  return value === 'windows' || value === 'macos' || value === 'linux' ? value : fallback
}

export function platformStyleLabel(id: PlatformStyleId | string | null | undefined): string {
  const normalized = normalizePlatformStyle(id)
  return PLATFORM_STYLES.find((item) => item.id === normalized)?.label || 'Windows'
}

const MAC_KEY_SYMBOLS: Record<string, string> = {
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  Backspace: '⌫',
  Delete: '⌦',
  Escape: '⎋',
  Enter: '↩',
  Tab: '⇥'
}

/**
 * Formats a canonical shortcut combo ("Ctrl+Shift+T") for display in the
 * chosen OS style. macOS turns Ctrl/Alt/Shift into ⌘/⌥/⇧ in Apple's modifier
 * order; Windows and Linux keep the canonical "Ctrl+..." text. Invalid input
 * is returned untouched so hints never disappear.
 */
export function formatShortcutForPlatform(
  combo: string,
  style: PlatformStyleId | string | null | undefined
): string {
  if (typeof combo !== 'string' || !combo) return combo
  const parsed = parseCombo(combo)
  if (!parsed) return combo
  if (normalizePlatformStyle(style) !== 'macos') return formatCombo(parsed)
  let out = ''
  if (parsed.alt) out += '⌥'
  if (parsed.shift) out += '⇧'
  if (parsed.ctrl) out += '⌘'
  const key = MAC_KEY_SYMBOLS[parsed.key] ?? parsed.key
  return out + key
}
