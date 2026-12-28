/**
 * Fix 1: clipboard-read lockdown for privileged renderer windows.
 *
 * Privileged views (shell, overlays, popups, vault auth/overlay) share Electron
 * sessions with no site-permission UI. Electron grants clipboard access by
 * default when a session has no permission handlers, so we install fail-closed
 * handlers on each privileged view's session:
 *  - shell / overlay / popup views: deny clipboard-read (both the async and
 *    deprecated sync permission names) and allow the rest of the existing
 *    behaviour (e.g. clipboard-sanitized-write needed by shell copy buttons);
 *  - vault auth and vault overlay windows: deny every permission.
 *
 * Space sessions are owned by permissionManager (src/main/permissions.ts),
 * which already prompts/denies for web pages. markManagedSession protects
 * those sessions so hardening a privileged view that happens to share one
 * (the extension popup uses its Space's session) never overwrites the site
 * permission prompt handlers.
 *
 * This module is pure (no runtime Electron import) so it can be unit tested
 * with plain Node.
 */

export type PrivilegedPermissionMode = 'clipboard' | 'all'

interface PermissionSessionLike {
  setPermissionRequestHandler?: (
    handler: (
      webContents: unknown,
      permission: string,
      callback: (allowed: boolean) => void,
      details?: unknown
    ) => void
  ) => void
  setPermissionCheckHandler?: (
    handler: (
      webContents: unknown,
      permission: string,
      requestingOrigin?: string,
      details?: unknown
    ) => boolean
  ) => void
}

const CLIPBOARD_READ_PERMISSIONS = new Set([
  'clipboard-read',
  'deprecated-sync-clipboard-read'
])

const managedSessions = new WeakSet<object>()
const installedModes = new WeakMap<object, PrivilegedPermissionMode>()

/** Marks a session whose permission handlers are owned by permissionManager. */
export function markManagedSession(session: unknown): void {
  if ((typeof session !== 'object' && typeof session !== 'function') || session === null) return
  managedSessions.add(session as object)
}

export function isManagedSession(session: unknown): boolean {
  if ((typeof session !== 'object' && typeof session !== 'function') || session === null) return false
  return managedSessions.has(session as object)
}

function shouldDenyForMode(mode: PrivilegedPermissionMode): (permission: string) => boolean {
  if (mode === 'all') return () => true
  return (permission: string) => CLIPBOARD_READ_PERMISSIONS.has(permission)
}

/**
 * Installs clipboard-only or deny-all permission handlers on a privileged
 * view's session. Re-hardening the same session can only tighten it: once
 * deny-all is installed a later clipboard-only request leaves it deny-all.
 */
export function installPrivilegedPermissionHandlers(
  session: unknown,
  mode: PrivilegedPermissionMode
): void {
  if ((typeof session !== 'object' && typeof session !== 'function') || session === null) return
  const ses = session as PermissionSessionLike
  if (managedSessions.has(session as object)) return

  const existing = installedModes.get(session as object)
  if (existing === 'all') return
  if (existing === mode) return

  const shouldDeny = shouldDenyForMode(mode)
  let installed = false
  if (typeof ses.setPermissionRequestHandler === 'function') {
    try {
      ses.setPermissionRequestHandler((_wc, permission, callback) => {
        const allowed = !shouldDeny(permission)
        if (typeof callback === 'function') callback(allowed)
      })
      installed = true
    } catch {
      // A torn-down session cannot be hardened further; fail closed elsewhere.
    }
  }
  if (typeof ses.setPermissionCheckHandler === 'function') {
    try {
      ses.setPermissionCheckHandler((_wc, permission) => !shouldDeny(permission))
      installed = true
    } catch {
      // ignore
    }
  }
  if (installed) installedModes.set(session as object, mode)
}
