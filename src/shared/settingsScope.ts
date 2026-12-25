import type { BrowserSettings } from './types'

/**
 * SEC-01 Phase 2: key-level scope for the shared `lenore:update-settings`
 * channel. The main process enforces this on every incoming patch; overlay and
 * popup preloads apply the same filter before sending (defence in depth).
 *
 * `shell` keeps full settings writes. Overlay and popup views are limited to
 * the exact keys their UI legitimately mutates:
 *  - overlay: the floating sidebar collapses/expands itself, toggles auto-hide
 *    and switches the tab layout from its own context menu
 *  - popup:   the Shields popup toggles third-party cookie blocking
 */
export type SettingsWriterRole = 'shell' | 'overlay' | 'popup'

type SettingsKey = keyof BrowserSettings

export const SETTINGS_WRITE_KEYS: Readonly<
  Record<SettingsWriterRole, readonly SettingsKey[] | 'all'>
> = {
  shell: 'all',
  overlay: ['sidebarCollapsed', 'sidebarAutoHide', 'tabLayout'],
  popup: ['shieldsBlockThirdPartyCookies']
}

export interface ScopedSettingsPatch<T extends object> {
  patch: Partial<T>
  rejected: string[]
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * Keep only the settings keys `role` is allowed to write. Unknown/forbidden
 * keys are reported in `rejected` so callers can log the attempt; they are
 * never part of the returned patch. Non-object input yields an empty patch.
 */
export function scopeSettingsPatch<T extends object>(
  role: SettingsWriterRole,
  raw: unknown
): ScopedSettingsPatch<T> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { patch: {}, rejected: [] }
  const allowedKeys = SETTINGS_WRITE_KEYS[role]
  const patch: Record<string, unknown> = {}
  const rejected: string[] = []
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) {
      rejected.push(key)
      continue
    }
    if (allowedKeys !== 'all' && !allowedKeys.includes(key as SettingsKey)) {
      rejected.push(key)
      continue
    }
    patch[key] = value
  }
  return { patch: patch as Partial<T>, rejected }
}
