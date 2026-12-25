/**
 * Built-in homepage URL. New tabs open here and the shell renders it directly
 * (no page view / renderer process), themed by the active Space.
 */
export const HOME_URL = 'lenore://home'

/** True for the built-in homepage URL (also accepts the `lenore://newtab` alias). */
export function isHomeUrl(url: string | null | undefined): boolean {
  if (!url) return false
  const trimmed = url.trim().toLowerCase().replace(/\/+$/, '')
  return trimmed === HOME_URL || trimmed === 'lenore://newtab'
}
