/**
 * Chromium command-line feature helpers shared by the main process bootstrap
 * and unit tests. Pure string logic only (no Electron imports).
 */

/**
 * Overlay scrollbars (auto-hiding, zero layout gutter) that follow the OS
 * preference: Windows 11 "Automatically hide scrollbars", or the desktop's
 * overlay-scrolling setting. Chromium exposes this through the
 * `OverlayScrollbar` feature; `mode/device` keeps classic scrollbars when the
 * OS prefers classic, which is what Chrome/Helium do.
 */
export const OVERLAY_SCROLLBAR_FEATURE = 'OverlayScrollbar:mode/device'

/** Base feature name (without the `:param/value` suffix) for argv tokens. */
export function chromiumFeatureName(token: string): string {
  const trimmed = token.trim()
  const colon = trimmed.indexOf(':')
  return (colon === -1 ? trimmed : trimmed.slice(0, colon)).trim()
}

function featureTokens(value: string): string[] {
  return value
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean)
}

/** True when a comma-separated feature list already mentions `name`. */
export function featureListIncludes(value: string, name: string): boolean {
  return featureTokens(value).some((token) => chromiumFeatureName(token) === name)
}

/**
 * Adds `feature` to a Chromium `enable-features` value unless its base name is
 * already present (so user-chosen modes such as `OverlayScrollbar:mode/classic`
 * are never duplicated or replaced).
 */
export function mergeEnableFeature(currentValue: string, feature: string): string {
  const name = chromiumFeatureName(feature)
  if (featureListIncludes(currentValue, name)) return currentValue
  const base = currentValue.trim()
  return base ? `${base},${feature}` : feature
}

const ENABLE_FEATURES_PREFIX = '--enable-features='
const DISABLE_FEATURES_PREFIX = '--disable-features='
const OVERLAY_SCROLLBAR_NAME = chromiumFeatureName(OVERLAY_SCROLLBAR_FEATURE)

/** Environment marker that stops a second relaunch if the flag ever goes missing. */
export const OVERLAY_SCROLLBAR_RELAUNCH_ENV = 'LENORE_OVERLAY_SCROLLBAR_RELAUNCHED'

/** True when the user (or a previous relaunch) already chose OverlayScrollbar explicitly. */
export function hasExplicitOverlayScrollbarChoice(args: readonly string[]): boolean {
  for (const arg of args) {
    if (arg.startsWith(ENABLE_FEATURES_PREFIX)) {
      if (featureListIncludes(arg.slice(ENABLE_FEATURES_PREFIX.length), OVERLAY_SCROLLBAR_NAME)) {
        return true
      }
    } else if (arg.startsWith(DISABLE_FEATURES_PREFIX)) {
      if (featureListIncludes(arg.slice(DISABLE_FEATURES_PREFIX.length), OVERLAY_SCROLLBAR_NAME)) {
        return true
      }
    }
  }
  return false
}

/**
 * Returns a copy of `args` with `OverlayScrollbar:mode/device` merged into the
 * effective `--enable-features` switch (Chromium uses the last occurrence), or
 * `null` when no relaunch is needed: macOS already has native overlay
 * scrollbars, the feature is already present, or the user explicitly chose a
 * mode / disabled it (`--enable-features=OverlayScrollbar:mode/classic|overlay`
 * or `--disable-features=OverlayScrollbar`).
 */
export function overlayScrollbarRelaunchArgs(
  args: readonly string[],
  platform: string = process.platform
): string[] | null {
  if (platform === 'darwin') return null
  if (hasExplicitOverlayScrollbarChoice(args)) return null
  const out = [...args]
  let lastEnable = -1
  for (let i = 0; i < out.length; i++) {
    if (out[i].startsWith(ENABLE_FEATURES_PREFIX)) lastEnable = i
  }
  if (lastEnable === -1) {
    out.push(ENABLE_FEATURES_PREFIX + OVERLAY_SCROLLBAR_FEATURE)
  } else {
    const current = out[lastEnable].slice(ENABLE_FEATURES_PREFIX.length)
    out[lastEnable] =
      ENABLE_FEATURES_PREFIX + mergeEnableFeature(current, OVERLAY_SCROLLBAR_FEATURE)
  }
  return out
}
