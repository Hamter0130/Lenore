/**
 * Opt-in local debug logging.
 *
 * URL-bearing diagnostics (downloads, media detection, tool installers) can
 * leak what the user is fetching into logs, so they stay silent unless the
 * user explicitly launches with LENORE_DEBUG=1 (also accepts true/yes/on).
 */
const TRUTHY = new Set(['1', 'true', 'yes', 'on'])

function envFlagEnabled(name: string): boolean {
  try {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env
    const raw = env?.[name]
    return typeof raw === 'string' && TRUTHY.has(raw.trim().toLowerCase())
  } catch {
    return false
  }
}

export function isDebugLoggingEnabled(): boolean {
  return envFlagEnabled('LENORE_DEBUG')
}

/** console.log gated on LENORE_DEBUG. Use for messages that may contain URLs or paths. */
export function debugLog(...args: unknown[]): void {
  if (isDebugLoggingEnabled()) console.log(...args)
}

/**
 * Opt-in download-accelerator diagnostics, gated separately on
 * LENORE_DEBUG_DOWNLOADS=1 (also accepts true/yes/on). Kept independent of
 * LENORE_DEBUG so diagnosing download speed does not turn on unrelated
 * URL-bearing logs.
 */
export function isDownloadDebugEnabled(): boolean {
  return envFlagEnabled('LENORE_DEBUG_DOWNLOADS')
}

/** console.log gated on LENORE_DEBUG_DOWNLOADS. Never logs cookies or full URLs. */
export function downloadDebugLog(...args: unknown[]): void {
  if (isDownloadDebugEnabled()) console.log(...args)
}
