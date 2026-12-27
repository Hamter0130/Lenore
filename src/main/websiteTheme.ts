import type { WebsiteTheme } from '../shared/types'

/** Normalizes any stored/raw value into a valid website appearance preference. */
export function normalizeWebsiteTheme(value: unknown): WebsiteTheme {
  return value === 'light' || value === 'dark' ? value : 'auto'
}

/**
 * The `nativeTheme.themeSource` value for a Space's website appearance.
 * Chromium reports this to every site through `prefers-color-scheme`.
 */
export function websiteThemeToSource(mode: WebsiteTheme): 'system' | 'light' | 'dark' {
  return mode === 'auto' ? 'system' : mode
}

/**
 * Non-destructive forced color-scheme stylesheet. It only declares
 * `color-scheme` so Chromium renders UA controls, scrollbars and the default
 * canvas in the forced tone; the page's own colours and images are untouched
 * (no filter inversion). Empty for 'auto' (nothing is injected).
 */
export function websiteThemeCss(mode: WebsiteTheme): string {
  if (mode === 'auto') return ''
  return `:root { color-scheme: ${mode} !important; }`
}

/**
 * Base background for a page view (the compositor layer behind the page's own
 * canvas). Chromium paints pages whose `color-scheme` is `normal` over this
 * layer, and its default is white; forcing `auto` to follow a dark OS is done
 * through `prefers-color-scheme`, never through a dark base, or pages that only
 * rely on the UA canvas (e.g. JetStream 3.0, whose body only has a transparent
 * cloud image) would render dark/black. Only a forced Dark appearance gets a
 * dark base, matching the `#121212` canvas Chromium paints for
 * `color-scheme: dark`.
 */
export function websiteViewBackground(mode: WebsiteTheme): string {
  return normalizeWebsiteTheme(mode) === 'dark' ? '#121212' : '#ffffff'
}

/**
 * Opaque compositor base for a page view that is still held behind the
 * homepage loading overlay. It follows the app's own UI tone rather than the
 * website appearance: in a dark UI an Auto/Light website must not flash a
 * white rectangle before its first frame, while a light UI keeps a white base.
 * The view switches back to `websiteViewBackground` only after its first
 * paint (or a short reveal grace), so the normal website color behaviour is
 * unchanged once content is on screen.
 */
export function pendingWebsiteViewBackground(isLightUi: boolean): string {
  return isLightUi ? '#ffffff' : '#121212'
}
