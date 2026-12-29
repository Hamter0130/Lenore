/**
 * Pure keyboard-navigation helpers for the custom frosted-glass dropdown in
 * the first-run setup. Kept free of DOM/React so the behavior is unit-tested.
 */
export interface DropdownOption {
  value: string
  label: string
  hint?: string
}

/** Index of the currently selected option, or 0 when nothing matches. */
export function selectedDropdownIndex(
  options: readonly Pick<DropdownOption, 'value'>[],
  value: string
): number {
  if (options.length === 0) return -1
  const index = options.findIndex((option) => option.value === value)
  return index >= 0 ? index : 0
}

/**
 * Returns the next active option index for Arrow/Home/End keys, or null when
 * the key is not a navigation key.
 */
export function nextDropdownIndex(
  current: number,
  key: string,
  count: number
): number | null {
  if (count <= 0) return null
  const safeCurrent = current >= 0 && current < count ? current : -1
  if (key === 'ArrowDown') return safeCurrent < 0 ? 0 : (safeCurrent + 1) % count
  if (key === 'ArrowUp') {
    return safeCurrent < 0 ? count - 1 : (safeCurrent - 1 + count) % count
  }
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}
