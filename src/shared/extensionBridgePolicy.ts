/**
 * Security policy for the MV3 service-worker host bridge
 * (src/main/browserEngine.ts -> registerExtensionServiceWorkerBridge).
 *
 * Everything here is pure and Electron-free so the permission rules can be
 * unit-tested directly (tests/extension-bridge-policy.test.mjs). The host
 * bridge is the only caller: it resolves the calling extension from the
 * worker's verified scope + session (never from a payload field), reads the
 * loaded manifest's permissions, and asks this module whether the requested
 * operation is allowed.
 *
 * Chrome-equivalent intent:
 *  - identity comes from the browser (worker scope), never self-asserted;
 *  - scripting.* needs the "scripting" permission plus host access to the
 *    target tab (host_permissions or a live activeTab grant);
 *  - downloads.* needs the "downloads" permission;
 *  - tabs/windows operations stay open to extensions that can actually reach
 *    the target (the "tabs" permission or host permission for that tab URL),
 *    and tab URL/title are only disclosed under the same rule;
 *  - URLs an extension may open or download are scheme-restricted.
 */

export const EXTENSION_ID_RE = /^[a-p]{32}$/

export interface ExtensionPermissionPolicy {
  /** API permissions from manifest.permissions (host patterns removed). */
  permissions: string[]
  /** manifest.host_permissions. */
  hostPermissions: string[]
  /** Effective host match patterns: host_permissions + MV2 host patterns in permissions. */
  hostPatterns: string[]
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
}

/** True for manifest host patterns (the all-urls token or "scheme://host/path"). */
export function looksLikeHostPattern(value: string): boolean {
  return value === '<all_urls>' || /^(?:\*|[a-z][a-z0-9+.-]*):\/\//i.test(value)
}

/** Derives the calling extension ID from a service-worker scope URL (Electron-provided). */
export function extractExtensionIdFromScope(scope: unknown): string | null {
  if (typeof scope !== 'string') return null
  const match = scope.match(/^chrome-extension:\/\/([a-p]{32})\//)
  return match ? match[1] : null
}

/** Builds the permission policy from a loaded manifest object. */
export function permissionPolicyFromManifest(manifest: unknown): ExtensionPermissionPolicy {
  const raw = asRecord(manifest)
  const permissions: string[] = []
  const hostPatterns: string[] = []
  for (const entry of stringList(raw.permissions)) {
    if (looksLikeHostPattern(entry)) hostPatterns.push(entry)
    else permissions.push(entry)
  }
  for (const entry of stringList(raw.host_permissions)) {
    if (looksLikeHostPattern(entry)) hostPatterns.push(entry)
  }
  // optional_permissions are deliberately NOT granted: Lenore has no runtime
  // permission-request flow, so an extension only ever holds what its manifest
  // declares as required.
  return {
    permissions,
    hostPermissions: stringList(raw.host_permissions),
    hostPatterns: [...new Set(hostPatterns)]
  }
}

export function hasExtensionPermission(
  policy: ExtensionPermissionPolicy,
  permission: string
): boolean {
  const wanted = permission.toLowerCase()
  return policy.permissions.some((entry) => entry.toLowerCase() === wanted)
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^$(){}|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp('^' + escaped + '$')
}

/**
 * Chrome-style host match pattern test ("<all_urls>", "*://*.example.com/*",
 * "https://example.com/path/*"). Only http/https URLs can match: <all_urls>
 * never grants file:// here because extensions are loaded without file access
 * (allowFileAccess: false). Ports are ignored, as in Chrome match patterns.
 * The path glob is matched against pathname + search.
 */
export function urlMatchesHostPattern(pattern: string, url: string): boolean {
  if (typeof pattern !== 'string' || typeof url !== 'string') return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const cleaned = pattern.trim()
  if (!cleaned) return false
  if (cleaned === '<all_urls>') return true
  const match = /^(\*|https?):\/\/([^/]*)(\/.*)?$/.exec(cleaned)
  if (!match) return false
  const scheme = match[1].toLowerCase()
  if (scheme !== '*' && parsed.protocol !== scheme + ':') return false
  const hostPattern = match[2].toLowerCase()
  const hostname = parsed.hostname.toLowerCase()
  if (!hostPattern) return false
  if (hostPattern !== '*') {
    if (hostPattern.startsWith('*.')) {
      const suffix = hostPattern.slice(2)
      if (!suffix) return false
      if (hostname !== suffix && !hostname.endsWith('.' + suffix)) return false
    } else if (hostname !== hostPattern) {
      return false
    }
  }
  const pathPattern = match[3] || '/*'
  try {
    return globToRegExp(pathPattern).test(parsed.pathname + parsed.search)
  } catch {
    return false
  }
}

/** True when the URL is an http(s) URL covered by the extension's host permissions. */
export function hasHostPermission(policy: ExtensionPermissionPolicy, url: unknown): boolean {
  if (typeof url !== 'string' || !url) return false
  return policy.hostPatterns.some((pattern) => urlMatchesHostPattern(pattern, url))
}

export function isWebUrl(url: unknown): boolean {
  if (typeof url !== 'string' || !url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** True when the URL is a page inside the given extension's own package. */
export function isOwnExtensionUrl(extId: string, url: unknown): boolean {
  if (typeof url !== 'string' || !EXTENSION_ID_RE.test(extId)) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'chrome-extension:' && parsed.host === extId
  } catch {
    return false
  }
}

/** Whether an extension may read a tab's url/title (Chrome's "tabs" or host rule). */
export function canReadTabDetails(policy: ExtensionPermissionPolicy, tabUrl: unknown): boolean {
  return hasExtensionPermission(policy, 'tabs') || hasHostPermission(policy, tabUrl)
}

export type NavigationUrlDecision =
  | { ok: true; url: string | undefined }
  | { ok: false; reason: string }

/**
 * Validates a URL an extension wants to open in a tab/window. Allowed:
 * nothing (new tab), about:blank, the extension's own chrome-extension://
 * origin, and http(s) URLs the extension holds host permission for. file://,
 * javascript:, data:, lenore:// and other extensions' pages are rejected.
 */
export function authorizeNavigationUrl(
  extId: string,
  policy: ExtensionPermissionPolicy,
  rawUrl: unknown
): NavigationUrlDecision {
  if (rawUrl === undefined || rawUrl === null || rawUrl === '') return { ok: true, url: undefined }
  if (typeof rawUrl !== 'string') return { ok: false, reason: 'URL must be a string' }
  const url = rawUrl.trim()
  if (!url) return { ok: true, url: undefined }
  if (url === 'about:blank') return { ok: true, url }
  if (isOwnExtensionUrl(extId, url)) return { ok: true, url }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'Invalid URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Extension may not open ' + parsed.protocol + ' URLs' }
  }
  if (!hasHostPermission(policy, url)) {
    return { ok: false, reason: 'Extension lacks host permission for ' + parsed.origin }
  }
  return { ok: true, url }
}

export type DownloadUrlDecision = { ok: true; url: string } | { ok: false; reason: string }

/** Downloads may only start from http(s) or blob: URLs. */
export function validateDownloadUrl(rawUrl: unknown): DownloadUrlDecision {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, reason: 'chrome.downloads.download requires a url' }
  }
  const url = rawUrl.trim()
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'Invalid download URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'blob:') {
    return { ok: false, reason: 'Unsupported download URL scheme: ' + parsed.protocol }
  }
  return { ok: true, url }
}

export type DownloadFilenameDecision =
  | { ok: true; filename: string | null }
  | { ok: false; reason: string }

const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

/**
 * Sanitizes a chrome.downloads.download filename. Path traversal, absolute
 * paths, drive prefixes and null bytes are rejected outright; otherwise only
 * the sanitized basename is used (control characters and Windows-reserved
 * characters become "_", trailing dots/spaces are trimmed, reserved device
 * names are prefixed, and the name is capped in length keeping its extension).
 */
export function sanitizeDownloadFilename(raw: unknown): DownloadFilenameDecision {
  if (raw === undefined || raw === null || raw === '') return { ok: true, filename: null }
  if (typeof raw !== 'string') return { ok: false, reason: 'filename must be a string' }
  const value = raw.trim()
  if (!value) return { ok: true, filename: null }
  if (value.includes('\0')) return { ok: false, reason: 'filename contains a null byte' }
  if (value.startsWith('/') || value.startsWith('\\')) {
    return { ok: false, reason: 'filename must be a relative path' }
  }
  if (/^[a-zA-Z]:/.test(value)) return { ok: false, reason: 'filename must not contain a drive prefix' }
  const parts = value.split(/[\\/]+/).filter((part) => part.length > 0)
  if (parts.length === 0) return { ok: false, reason: 'filename is empty' }
  if (parts.some((part) => part === '.' || part === '..')) {
    return { ok: false, reason: 'filename must not contain path traversal segments' }
  }
  const base = parts[parts.length - 1]
  let safe = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  if (!safe || safe === '.' || safe === '..') {
    return { ok: false, reason: 'filename is not usable' }
  }
  if (WINDOWS_RESERVED_NAME.test(safe)) safe = '_' + safe
  const MAX_NAME = 180
  if (safe.length > MAX_NAME) {
    const dot = safe.lastIndexOf('.')
    const ext = dot > 0 && safe.length - dot <= 16 ? safe.slice(dot) : ''
    safe = safe.slice(0, Math.max(1, MAX_NAME - ext.length)) + ext
  }
  return { ok: true, filename: safe }
}

export interface NormalizedEraseQuery {
  id?: number
  filename?: string
  url?: string
}

export type EraseQueryDecision =
  | { ok: true; query: NormalizedEraseQuery }
  | { ok: false; reason: string }

/**
 * chrome.downloads.erase must name what to erase. The bridge only filters by
 * id, filename and url, so an empty query (which used to wipe every tracked
 * download) is rejected instead of matching everything.
 */
export function validateEraseQuery(raw: unknown): EraseQueryDecision {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'chrome.downloads.erase requires a query object' }
  }
  const record = raw as Record<string, unknown>
  const query: NormalizedEraseQuery = {}
  if (typeof record.id === 'number' && Number.isFinite(record.id)) query.id = record.id
  if (typeof record.filename === 'string' && record.filename) query.filename = record.filename
  if (typeof record.url === 'string' && record.url) query.url = record.url
  if (query.id === undefined && query.filename === undefined && query.url === undefined) {
    return {
      ok: false,
      reason: 'chrome.downloads.erase requires at least one of id, filename, or url'
    }
  }
  return { ok: true, query }
}

export interface ExtensionOpRequest {
  op: string
  extId: string
  policy: ExtensionPermissionPolicy
  /** Tab URL for scripting/tabs.remove; URL to open for tabs.create/windows.create. */
  targetUrl?: string | null
  /** True when the caller holds a live activeTab grant for the target tab. */
  activeTabGranted?: boolean
}

export interface ExtensionOpAuthorization {
  allowed: boolean
  reason?: string
  requiredPermission?: string
}

const ALLOW: ExtensionOpAuthorization = { allowed: true }

function deny(reason: string, requiredPermission?: string): ExtensionOpAuthorization {
  return requiredPermission
    ? { allowed: false, reason, requiredPermission }
    : { allowed: false, reason }
}

/**
 * The single authorization entry point for the service-worker host bridge.
 * Unknown ops pass through here as allowed; the bridge only implements the
 * ops listed below and logs everything else as unimplemented.
 */
export function authorizeExtensionOp(request: ExtensionOpRequest): ExtensionOpAuthorization {
  const { op, extId, policy } = request
  const targetUrl = typeof request.targetUrl === 'string' ? request.targetUrl : ''
  switch (op) {
    case 'tabs.create':
    case 'windows.create': {
      const decision = authorizeNavigationUrl(extId, policy, request.targetUrl ?? undefined)
      return decision.ok ? ALLOW : deny(decision.reason)
    }
    case 'tabs.remove': {
      if (hasExtensionPermission(policy, 'tabs')) return ALLOW
      // An extension can always close a tab showing its own package page
      // (e.g. an onboarding/options tab it opened), which no host pattern covers.
      if (isOwnExtensionUrl(extId, targetUrl)) return ALLOW
      if (targetUrl && hasHostPermission(policy, targetUrl)) return ALLOW
      return deny('chrome.tabs.remove requires the "tabs" permission or host permission for the tab', 'tabs')
    }
    case 'scripting.executeScript':
    case 'scripting.insertCSS':
    case 'scripting.removeCSS': {
      if (!hasExtensionPermission(policy, 'scripting')) {
        return deny(op + ' requires the "scripting" permission', 'scripting')
      }
      if (request.activeTabGranted === true && isWebUrl(targetUrl)) return ALLOW
      if (targetUrl && hasHostPermission(policy, targetUrl)) return ALLOW
      const origin = (() => {
        try {
          return new URL(targetUrl).origin
        } catch {
          return 'the target tab'
        }
      })()
      return deny(op + ' requires host permission for ' + origin + ' or an activeTab grant')
    }
    case 'downloads.download':
    case 'downloads.search':
    case 'downloads.cancel':
    case 'downloads.pause':
    case 'downloads.resume':
    case 'downloads.erase':
    case 'downloads.show':
    case 'downloads.suggest': {
      if (!hasExtensionPermission(policy, 'downloads')) {
        return deny(op + ' requires the "downloads" permission', 'downloads')
      }
      return ALLOW
    }
    default:
      return ALLOW
  }
}
