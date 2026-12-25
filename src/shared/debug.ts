/**
 * Opt-in local debug logging.
 *
 * URL-bearing diagnostics (downloads, media detection, tool installers) can
 * leak what the user is fetching into logs, so they stay silent unless the
 * user explicitly launches with LENORE_DEBUG=1 (also accepts true/yes/on).
 */
const TRUTHY = new Set(['1', 'true', 'yes', 'on'])

export function isDebugLoggingEnabled(): boolean {
  try {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env
    const raw = env?.LENORE_DEBUG
    return typeof raw === 'string' && TRUTHY.has(raw.trim().toLowerCase())
  } catch {
    return false
  }
}

/** console.log gated on LENORE_DEBUG. Use for messages that may contain URLs or paths. */
export function debugLog(...args: unknown[]): void {
  if (isDebugLoggingEnabled()) console.log(...args)
}
