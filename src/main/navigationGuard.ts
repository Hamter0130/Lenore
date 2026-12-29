import { pathToFileURL } from 'node:url'
import type { WebContents } from 'electron'
import { registerSenderRole, revokeSenderRole } from './senderGuard.ts'
import { installPrivilegedPermissionHandlers } from './privilegedPermissions.ts'

/**
 * SEC-01 Phase 2: navigation & attachment guards for privileged views.
 *
 * Every privileged WebContents (shell, overlay, popup, extension-popup) is
 * created by main to load one specific local document (or one extension's
 * popup page). These guards make that invariant explicit:
 *  - `will-navigate`: only the allowlisted document (or dev-server origin, or
 *    the popup's own chrome-extension origin) may be navigated to. Any other
 *    top-level navigation is prevented AND the view's sender role is revoked,
 *    so a view that somehow follows a remote navigation can no longer reach
 *    privileged IPC channels.
 *  - `will-attach-webview`: the renderer never uses <webview> tags (page views
 *    are WebContentsView instances owned by main), so attaching one from a
 *    privileged document is always denied and revokes the role.
 *
 * Sandboxed page views (`page` role) are intentionally NOT hardened here:
 * they are supposed to navigate anywhere, and their preload exposes no bridge.
 */
export type PrivilegedRole =
  | 'shell'
  | 'overlay'
  | 'popup'
  | 'extension-popup'
  | 'vault-auth'
  | 'vault-overlay'
  | 'drm-optin'

const lastWarnAt = new Map<string, number>()
const WARN_INTERVAL_MS = 5000

function warnRateLimited(key: string, message: string): void {
  const now = Date.now()
  const previous = lastWarnAt.get(key)
  if (previous !== undefined && now - previous < WARN_INTERVAL_MS) return
  if (lastWarnAt.size > 200) lastWarnAt.clear()
  lastWarnAt.set(key, now)
  console.warn(message)
}

/** Log-safe form of a URL: origin + path only, no query/fragment/userinfo. */
export function describeUrlForLog(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return `${u.origin}${u.pathname}`.slice(0, 200)
    }
    if (u.protocol === 'file:') return `file://${u.pathname}`.slice(0, 200)
    return `${u.protocol}${u.host ? `//${u.host}` : ''}${u.pathname}`.slice(0, 200)
  } catch {
    return '<invalid-url>'
  }
}

export interface RendererUrlGuardOptions {
  /** Packaged builds must never trust ELECTRON_RENDERER_URL. */
  isPackaged?: boolean
}

/**
 * Resolve the Vite dev-server URL from ELECTRON_RENDERER_URL. Packaged builds
 * always ignore it (returns undefined), so a stray/attacker-controlled
 * environment variable cannot redirect privileged windows to remote content.
 */
export function resolveDevRendererUrl(raw: unknown, isPackaged: boolean): string | undefined {
  if (isPackaged) return undefined
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Allowlist predicate for the bundled renderer document. Production allows
 * only the exact renderer `index.html` file (query/hash ignored, so
 * `?mode=...` views are covered); development additionally allows same-origin
 * http(s) URLs for the Vite dev server (HMR, reloads).
 */
export function createRendererUrlGuard(
  rendererHtmlPath: string,
  rendererUrl?: string,
  options: RendererUrlGuardOptions = {}
): (rawUrl: string) => boolean {
  const fileUrl = pathToFileURL(rendererHtmlPath)
  const normalizePath = (pathname: string): string => {
    let decoded = pathname
    try {
      decoded = decodeURIComponent(pathname)
    } catch {
      // keep the raw pathname if it is not valid percent-encoding
    }
    return process.platform === 'win32' ? decoded.toLowerCase() : decoded
  }
  const allowedPath = normalizePath(fileUrl.pathname)

  let devOrigin: string | null = null
  const devUrl = resolveDevRendererUrl(rendererUrl, options.isPackaged === true)
  if (devUrl) {
    try {
      const dev = new URL(devUrl)
      if (dev.protocol === 'http:' || dev.protocol === 'https:') devOrigin = dev.origin
    } catch {
      devOrigin = null
    }
  }

  return (rawUrl: string): boolean => {
    let u: URL
    try {
      u = new URL(rawUrl)
    } catch {
      return false
    }
    if (devOrigin && (u.protocol === 'http:' || u.protocol === 'https:') && u.origin === devOrigin) {
      return true
    }
    if (u.protocol !== 'file:') return false
    // Reject UNC / remote-host file URLs; only the local renderer file is valid.
    if (u.host && u.host !== 'localhost') return false
    return normalizePath(u.pathname) === allowedPath
  }
}

/**
 * Allowlist predicate for the password-manager auth window. Production allows
 * only the exact bundled `vault-auth.html` file (query/hash ignored, so
 * `?mode=...` is covered). Development additionally allows the Vite dev
 * server, but only for that same document path — never the shell document or
 * any other route.
 */
export function createVaultAuthUrlGuard(
  authHtmlPath: string,
  rendererUrl?: string,
  options: RendererUrlGuardOptions = {}
): (rawUrl: string) => boolean {
  const fileGuard = createRendererUrlGuard(authHtmlPath, undefined, options)

  let devOrigin: string | null = null
  const devUrl = resolveDevRendererUrl(rendererUrl, options.isPackaged === true)
  if (devUrl) {
    try {
      const dev = new URL(devUrl)
      if (dev.protocol === 'http:' || dev.protocol === 'https:') devOrigin = dev.origin
    } catch {
      devOrigin = null
    }
  }

  return (rawUrl: string): boolean => {
    let u: URL
    try {
      u = new URL(rawUrl)
    } catch {
      return false
    }
    if (u.protocol === 'file:') return fileGuard(rawUrl)
    if (!devOrigin || (u.protocol !== 'http:' && u.protocol !== 'https:')) return false
    if (u.origin !== devOrigin || u.username || u.password) return false
    return u.pathname.toLowerCase() === '/vault-auth.html'
  }
}

/**
 * Allowlist predicate for the password-manager autofill overlay window.
 * Production allows only the exact bundled `vault-overlay.html` file
 * (query/hash ignored). Development additionally allows the Vite dev server,
 * but only for that same document path.
 */
export function createVaultOverlayUrlGuard(
  overlayHtmlPath: string,
  rendererUrl?: string,
  options: RendererUrlGuardOptions = {}
): (rawUrl: string) => boolean {
  const fileGuard = createRendererUrlGuard(overlayHtmlPath, undefined, options)

  let devOrigin: string | null = null
  const devUrl = resolveDevRendererUrl(rendererUrl, options.isPackaged === true)
  if (devUrl) {
    try {
      const dev = new URL(devUrl)
      if (dev.protocol === 'http:' || dev.protocol === 'https:') devOrigin = dev.origin
    } catch {
      devOrigin = null
    }
  }

  return (rawUrl: string): boolean => {
    let u: URL
    try {
      u = new URL(rawUrl)
    } catch {
      return false
    }
    if (u.protocol === 'file:') return fileGuard(rawUrl)
    if (!devOrigin || (u.protocol !== 'http:' && u.protocol !== 'https:')) return false
    if (u.origin !== devOrigin || u.username || u.password) return false
    return u.pathname.toLowerCase() === '/vault-overlay.html'
  }
}

/**
 * Allowlist predicate for an extension popup: only URLs on the same
 * `chrome-extension://<id>` (or `moz-extension://<uuid>`) origin as the popup
 * page the view was created for. Extension popups cannot follow remote
 * navigations; external links go through the window-open handler instead.
 */
export function createExtensionPopupUrlGuard(popupUrl: string): (rawUrl: string) => boolean {
  let protocol: string | null = null
  let host: string | null = null
  try {
    const initial = new URL(popupUrl)
    if (
      (initial.protocol === 'chrome-extension:' || initial.protocol === 'moz-extension:') &&
      initial.host
    ) {
      protocol = initial.protocol
      host = initial.host
    }
  } catch {
    protocol = null
  }
  if (!protocol || !host) return () => false
  return (rawUrl: string): boolean => {
    try {
      const u = new URL(rawUrl)
      return u.protocol === protocol && u.host === host
    } catch {
      return false
    }
  }
}

/**
 * Bind a privileged WebContents to its role and install the navigation and
 * webview-attachment guards. Use this instead of registerSenderRole for every
 * shell / overlay / popup / extension-popup view.
 */
export function hardenPrivilegedWebContents(
  webContents: WebContents,
  options: {
    role: PrivilegedRole
    isAllowedUrl: (url: string) => boolean
    /** Deny every permission (auth/overlay) instead of clipboard reads only. */
    denyAllPermissions?: boolean
  }
): void {
  const { role, isAllowedUrl } = options
  registerSenderRole(webContents, role)

  // Fix 1: privileged renderers have no permission UI, so install fail-closed
  // session handlers. Space sessions owned by permissionManager are skipped.
  const session = (webContents as unknown as { session?: unknown }).session
  if (session) {
    installPrivilegedPermissionHandlers(session, options.denyAllPermissions ? 'all' : 'clipboard')
  }

  webContents.on('will-navigate', (event, url) => {
    if (isAllowedUrl(url)) return
    event.preventDefault()
    revokeSenderRole(webContents)
    warnRateLimited(
      `nav|${role}|${webContents.id}`,
      `[sec] blocked ${role} navigation to ${describeUrlForLog(url)}; sender role revoked`
    )
  })

  webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
    revokeSenderRole(webContents)
    warnRateLimited(
      `attach|${role}|${webContents.id}`,
      `[sec] blocked <webview> attachment in ${role} view; sender role revoked`
    )
  })
}

/**
 * Hardening for the password-manager auth window (role `vault-auth`). On top
 * of the standard privileged-view guards it:
 *  - blocks every subframe navigation (the auth document embeds no frames),
 *  - re-checks main-frame redirects against the same exact-document allowlist,
 *  - always denies window.open / target=_blank.
 * Any violation prevents the navigation and revokes the sender role.
 */
export function hardenVaultAuthWebContents(
  webContents: WebContents,
  options: { isAllowedUrl: (url: string) => boolean }
): void {
  const { isAllowedUrl } = options
  const role: PrivilegedRole = 'vault-auth'
  hardenPrivilegedWebContents(webContents, { role, isAllowedUrl, denyAllPermissions: true })

  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  webContents.on('will-redirect', (event, url) => {
    if (isAllowedUrl(url)) return
    event.preventDefault()
    revokeSenderRole(webContents)
    warnRateLimited(
      `redir|${role}|${webContents.id}`,
      `[sec] blocked ${role} redirect to ${describeUrlForLog(url)}; sender role revoked`
    )
  })

  // Single-argument event object in Electron 45: carries the target URL and
  // whether the navigation is for the main frame.
  webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame && isAllowedUrl(details.url)) return
    details.preventDefault()
    revokeSenderRole(webContents)
    warnRateLimited(
      `frame|${role}|${webContents.id}`,
      `[sec] blocked ${details.isMainFrame ? 'main-frame' : 'subframe'} navigation in ${role} view to ${describeUrlForLog(details.url)}; sender role revoked`
    )
  })
}

/**
 * Hardening for the password-manager autofill overlay window (role
 * `vault-overlay`). Same exact-document allowlist, no popups, no redirects,
 * no subframes, no webviews — plus every permission request/check on its
 * in-memory session is denied. Any violation revokes the sender role.
 */
export function hardenVaultOverlayWebContents(
  webContents: WebContents,
  options: { isAllowedUrl: (url: string) => boolean }
): void {
  const { isAllowedUrl } = options
  const role: PrivilegedRole = 'vault-overlay'
  hardenPrivilegedWebContents(webContents, { role, isAllowedUrl, denyAllPermissions: true })

  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  webContents.on('will-redirect', (event, url) => {
    if (isAllowedUrl(url)) return
    event.preventDefault()
    revokeSenderRole(webContents)
    warnRateLimited(
      `redir|${role}|${webContents.id}`,
      `[sec] blocked ${role} redirect to ${describeUrlForLog(url)}; sender role revoked`
    )
  })

  webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame && isAllowedUrl(details.url)) return
    details.preventDefault()
    revokeSenderRole(webContents)
    warnRateLimited(
      `frame|${role}|${webContents.id}`,
      `[sec] blocked ${details.isMainFrame ? 'main-frame' : 'subframe'} navigation in ${role} view to ${describeUrlForLog(details.url)}; sender role revoked`
    )
  })

}
