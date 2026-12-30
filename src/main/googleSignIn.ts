import type { HeaderMap } from './headerHygiene'
import { buildChromeUserAgent, chromeMajorFromVersion } from './userAgent.ts'

// ---------------------------------------------------------------------------
// Google sign-in compatibility (narrow host carve-out)
// ---------------------------------------------------------------------------
// Electron's reduced User-Agent (PRIV-01) strips `Electron/` and `Lenore/` from
// the UA string, but Chromium's UA-CH metadata still reports only the
// "Chromium" brand (plus the GREASE brand). Google's sign-in/OAuth pages
// compare the UA (Chrome/<major>) against `Sec-CH-UA*` headers and
// `navigator.userAgentData`, and treat the mismatch as an unsupported embedded
// browser ("This browser or app may not be secure").
//
// This module makes Google sign-in hosts internally consistent - a clean
// reduced Chrome UA plus a matching `Google Chrome` client-hint brand - while
// leaving every other site on Lenore's normal Chromium-only profile. Callers
// gate on `isGoogleSignInUrl` so the rewrite only applies to the sign-in and
// OAuth hosts below.

export const CHROME_GREASE_BRAND = 'Not:A-Brand'
export const CHROME_GREASE_VERSION = '8'

export interface GoogleSignInHints {
  major: string
  fullVersion: string
  platform: string
  mobile: boolean
  /** Sec-CH-UA header value, e.g. `"Not:A-Brand";v="8", "Chromium";v="156", "Google Chrome";v="156"`. */
  brands: string
  /** Sec-CH-UA-Full-Version-List header value (only sent when Chromium already sent it). */
  fullVersionList: string
  /** Legacy Sec-CH-UA-Full-Version header value. */
  legacyFullVersion: string
  brandList: Array<{ brand: string; version: string }>
  fullVersionBrandList: Array<{ brand: string; version: string }>
}

export interface GoogleSignInOptions {
  /** Node platform token (win32/darwin/linux), defaults to process.platform. */
  platform?: string
  /** Chromium version string, defaults to process.versions.chrome. */
  chromeVersion?: string
}

export interface GoogleSignInUboConfig {
  userAgent: string
  brands: string
  fullVersionList: string
  legacyFullVersion: string
  platform: string
  mobile: string
}

/** Exact hosts/paths that receive the Chrome-branded sign-in identity. */
export function isGoogleSignInUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (host === 'accounts.google.com' || host === 'myaccount.google.com') return true
  if (host === 'google.com' || host === 'www.google.com') {
    const path = url.pathname.toLowerCase()
    return path === '/o/oauth2' || path.startsWith('/o/oauth2/')
  }
  return false
}

function chromePlatformLabel(platform: string): string {
  switch (platform) {
    case 'win32':
      return 'Windows'
    case 'darwin':
      return 'macOS'
    case 'linux':
      return 'Linux'
    default:
      return 'Linux'
  }
}

function fullChromeVersion(version: string | null | undefined, major: string): string {
  const value = String(version ?? '').trim().split(/\s+/)[0]
  if (/^\d{1,4}(?:\.\d+){1,3}$/.test(value)) return value
  return `${major}.0.0.0`
}

function serializeBrands(list: Array<{ brand: string; version: string }>): string {
  return list.map((item) => `"${item.brand}";v="${item.version}"`).join(', ')
}

/** Builds the Google Chrome client-hint brand data matching `buildChromeUserAgent`. */
export function buildGoogleSignInHints(options: GoogleSignInOptions = {}): GoogleSignInHints {
  const platformToken = options.platform ?? process.platform
  const chromeVersion = options.chromeVersion ?? process.versions.chrome
  const major = chromeMajorFromVersion(chromeVersion)
  const fullVersion = fullChromeVersion(chromeVersion, major)
  const platform = chromePlatformLabel(platformToken)
  const brandList = [
    { brand: CHROME_GREASE_BRAND, version: CHROME_GREASE_VERSION },
    { brand: 'Chromium', version: major },
    { brand: 'Google Chrome', version: major }
  ]
  const fullVersionBrandList = [
    { brand: CHROME_GREASE_BRAND, version: `${CHROME_GREASE_VERSION}.0.0.0` },
    { brand: 'Chromium', version: fullVersion },
    { brand: 'Google Chrome', version: fullVersion }
  ]
  return {
    major,
    fullVersion,
    platform,
    mobile: false,
    brands: serializeBrands(brandList),
    fullVersionList: serializeBrands(fullVersionBrandList),
    legacyFullVersion: fullVersion,
    brandList,
    fullVersionBrandList
  }
}

/**
 * Rewrites the identity headers on Google sign-in/OAuth requests. Returns the
 * input untouched for every other URL. `User-Agent`, `Sec-CH-UA`,
 * `Sec-CH-UA-Mobile` and `Sec-CH-UA-Platform` are always set to the clean
 * Chrome identity; high-entropy hints are rewritten only when Chromium already
 * negotiated them (so the request stays shaped like a stock Chrome request).
 * Never mutates the input.
 */
export function applyGoogleSignInHeaders(
  input: HeaderMap,
  rawUrl: string,
  options: GoogleSignInOptions = {}
): HeaderMap {
  if (!isGoogleSignInUrl(rawUrl)) return input
  const hints = buildGoogleSignInHints(options)
  const userAgent = buildChromeUserAgent({
    platform: options.platform,
    chromeVersion: options.chromeVersion
  })
  const out: HeaderMap = {}
  let hadFullVersionList = false
  let hadLegacyFullVersion = false
  for (const [name, value] of Object.entries(input)) {
    const lower = name.toLowerCase()
    if (
      lower === 'user-agent' ||
      lower === 'sec-ch-ua' ||
      lower === 'sec-ch-ua-mobile' ||
      lower === 'sec-ch-ua-platform'
    ) {
      continue
    }
    if (lower === 'sec-ch-ua-full-version-list') {
      hadFullVersionList = true
      continue
    }
    if (lower === 'sec-ch-ua-full-version') {
      hadLegacyFullVersion = true
      continue
    }
    out[name] = value
  }
  out['User-Agent'] = userAgent
  out['Sec-CH-UA'] = hints.brands
  out['Sec-CH-UA-Mobile'] = hints.mobile ? '?1' : '?0'
  out['Sec-CH-UA-Platform'] = `"${hints.platform}"`
  if (hadFullVersionList) out['Sec-CH-UA-Full-Version-List'] = hints.fullVersionList
  if (hadLegacyFullVersion) out['Sec-CH-UA-Full-Version'] = hints.legacyFullVersion
  return out
}

/** Values handed to the uBlock Origin background header listener (js/vapi.js). */
export function googleSignInUboConfig(options: GoogleSignInOptions = {}): GoogleSignInUboConfig {
  const hints = buildGoogleSignInHints(options)
  return {
    userAgent: buildChromeUserAgent({
      platform: options.platform,
      chromeVersion: options.chromeVersion
    }),
    brands: hints.brands,
    fullVersionList: hints.fullVersionList,
    legacyFullVersion: hints.legacyFullVersion,
    platform: hints.platform,
    mobile: hints.mobile ? '?1' : '?0'
  }
}
