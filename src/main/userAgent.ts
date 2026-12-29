import type { Session } from 'electron'

// ---------------------------------------------------------------------------
// PRIV-01: Chrome-aligned session User-Agent
// ---------------------------------------------------------------------------
// Electron's default session UA advertises the app name and `Electron/<ver>`
// token. Every Space session instead reports the same reduced, Chrome-shaped
// UA a current Chrome build sends on that platform:
//
//   Mozilla/5.0 (<OS token>) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/<major>.0.0.0 Safari/537.36
//
// - `<major>` comes from Chromium's own version (`process.versions.chrome`),
//   so it stays current across Electron upgrades and matches the Chrome major
//   in the native `Sec-CH-UA` client hints.
// - This calls `session.setUserAgent` and `app.userAgentFallback`; it registers
//   NO session.webRequest listener, so uBlock Origin keeps exclusive ownership
//   of the network event pipeline (see adblocker.applyPrivacyHeaders for why
//   that matters).
// - Both surfaces are required: session overrides cover pages, dedicated
//   workers and fetches, while SharedWorker / ServiceWorker contexts read the
//   browser-process fallback. Leaving the fallback as Electron's default sends
//   `Electron/...` from those workers while the page says Chrome, which
//   Cloudflare Turnstile rejects with error 600010.

/** Used only when `process.versions.chrome` is missing or unparseable. */
export const FALLBACK_CHROME_MAJOR = '120'
const CHROME_MAJOR_MIN = 50
const CHROME_MAJOR_MAX = 999

export interface ChromeUserAgentOptions {
  platform?: string
  arch?: string
  chromeVersion?: string
}

/** Extracts a sane Chrome major version (e.g. "143.0.7499.41" -> "143"). */
export function chromeMajorFromVersion(version: string | null | undefined): string {
  const match = /^\s*(\d{1,4})(?:[.\s]|$)/.exec(String(version ?? ''))
  if (!match) return FALLBACK_CHROME_MAJOR
  const major = Number(match[1])
  if (!Number.isInteger(major) || major < CHROME_MAJOR_MIN || major > CHROME_MAJOR_MAX) {
    return FALLBACK_CHROME_MAJOR
  }
  return String(major)
}

/** Reduced-UA platform token, matching the OS part of Chrome's own UA string. */
export function chromePlatformToken(platform: string, arch: string): string {
  switch (platform) {
    case 'win32':
      // Chrome on Windows 11 and Windows on ARM still reports Windows NT 10.0.
      return arch === 'ia32' || arch === 'x86'
        ? 'Windows NT 10.0; Win32'
        : 'Windows NT 10.0; Win64; x64'
    case 'darwin':
      return 'Macintosh; Intel Mac OS X 10_15_7'
    case 'linux':
      return arch === 'arm64' || arch === 'aarch64'
        ? 'X11; Linux aarch64'
        : 'X11; Linux x86_64'
    default:
      // Other POSIX desktops use Chrome's generic Linux X11 token.
      return 'X11; Linux x86_64'
  }
}

/** Builds the clean, reduced Chrome User-Agent for this machine (pure). */
export function buildChromeUserAgent(options: ChromeUserAgentOptions = {}): string {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const major = chromeMajorFromVersion(options.chromeVersion ?? process.versions.chrome)
  const osToken = chromePlatformToken(platform, arch)
  return `Mozilla/5.0 (${osToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}

/**
 * Applies the clean UA to one Space session. Must run before the session's
 * first WebContents is created: Electron's `session.setUserAgent` does not
 * affect WebContents that already exist. Never throws.
 */
export function applySessionUserAgent(ses: Session, userAgent = buildChromeUserAgent()): string {
  try {
    ses.setUserAgent(userAgent)
  } catch (err) {
    console.warn('[Privacy] Could not set the Space session User-Agent:', err)
  }
  return userAgent
}

/** Minimal shape of Electron's `app` needed to set the process-wide UA fallback. */
export interface UserAgentFallbackTarget {
  userAgentFallback: string
}

/**
 * Sets the process-wide fallback UA that Chromium uses for worker contexts
 * (SharedWorker, ServiceWorker) and any session without its own override. Must
 * run before the first window or session exists and must match the per-session
 * UA, otherwise the browser presents two identities to challenge providers.
 * Never throws.
 */
export function applyGlobalUserAgentFallback(
  target: UserAgentFallbackTarget,
  userAgent = buildChromeUserAgent()
): string {
  try {
    target.userAgentFallback = userAgent
  } catch (err) {
    console.warn('[Privacy] Could not set the global User-Agent fallback:', err)
  }
  return userAgent
}
