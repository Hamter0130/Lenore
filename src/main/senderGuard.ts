import type { WebContents } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'

/**
 * SEC-01: centralised IPC sender-role verification.
 *
 * Roles are bound to the exact WebContents that main created for a view, not
 * to a BrowserWindow. That matters because one BrowserWindow can host several
 * trust levels: the Lenore Mini window runs the shell preload (role `popup`)
 * while its embedded page view runs the sandboxed webview preload (role
 * `page`). Resolving through BrowserWindow.fromWebContents() would collapse
 * those two into a single role, so every view registers its own WebContents at
 * creation and anything unregistered resolves to `unknown` (always denied).
 *
 * - `shell`           main browser window (full `window.lenore` bridge)
 * - `overlay`         floating sidebar, docked sidebar flyout, tab-group menu
 * - `popup`           Shields / extensions / downloads / find bar, Lenore Mini window
 * - `extension-popup` extension popup view (uses per-WebContents `wc.ipc`, never ipcMain)
 * - `page`            sandboxed web pages (webViewPreload: tabs, peek, mini page, capture)
 * - `vault-auth`      password-manager auth window (dedicated preload, vault-auth:* only)
 * - `vault-overlay`   password-manager autofill overlay window (no exposed bridge)
 * - `drm-optin`       Widevine opt-in card view (dedicated minimal preload only)
 * - `unknown`         anything not registered; never allowed through a policy check
 */
export type SenderRole =
  | 'shell'
  | 'overlay'
  | 'popup'
  | 'page'
  | 'extension-popup'
  | 'vault-auth'
  | 'vault-overlay'
  | 'drm-optin'
  | 'unknown'

const roleByWebContentsId = new Map<number, SenderRole>()

/**
 * Bind a WebContents to a role for its entire lifetime. Call once, at view
 * creation, before the view loads any content. The entry is dropped when the
 * WebContents is destroyed so a recycled id can never inherit an old role.
 */
export function registerSenderRole(webContents: WebContents, role: SenderRole): void {
  if (!webContents || webContents.isDestroyed()) return
  const id = webContents.id
  roleByWebContentsId.set(id, role)
  webContents.once('destroyed', () => {
    if (roleByWebContentsId.get(id) === role) roleByWebContentsId.delete(id)
  })
}

/** Resolve the role of an IPC sender. Unregistered senders are `unknown`. */
export function resolveSenderRole(sender: WebContents | null | undefined): SenderRole {
  if (!sender) return 'unknown'
  return roleByWebContentsId.get(sender.id) ?? 'unknown'
}

/**
 * Drop a WebContents' role binding immediately (SEC-01 Phase 2). Called when a
 * privileged view attempts an unexpected navigation or webview attachment: the
 * view keeps rendering but every IPC channel resolves to `unknown` and is
 * denied from that point on. The binding is never restored for that WebContents.
 */
export function revokeSenderRole(webContents: WebContents | null | undefined): void {
  if (!webContents) return
  roleByWebContentsId.delete(webContents.id)
}

export function senderRoleAllowed(role: SenderRole, allowedRoles: readonly SenderRole[]): boolean {
  return role !== 'unknown' && allowedRoles.includes(role)
}

/**
 * Rate-limited rejection log: a misbehaving view that retries every frame
 * should not be able to flood the terminal or spin the disk.
 */
const lastRejectWarnAt = new Map<string, number>()
const REJECT_WARN_INTERVAL_MS = 5000

function warnRejectedSender(
  channel: string,
  role: SenderRole,
  allowedRoles: readonly SenderRole[]
): void {
  const key = `${channel}|${role}`
  const now = Date.now()
  const previous = lastRejectWarnAt.get(key)
  if (previous !== undefined && now - previous < REJECT_WARN_INTERVAL_MS) return
  if (lastRejectWarnAt.size > 200) lastRejectWarnAt.clear()
  lastRejectWarnAt.set(key, now)
  console.warn(
    `[ipc-guard] blocked "${channel}" from role=${role} (allowed: ${
      allowedRoles.length ? allowedRoles.join(', ') : 'none'
    })`
  )
}

/**
 * Check an incoming IPC event against the roles allowed to use its channel.
 * Returns true when the sender may proceed, otherwise logs (rate-limited) and
 * returns false. Delegates registered as `ipcMain.on` simply drop the event;
 * `ipcMain.handle` delegates must reject explicitly (see requireSenderRole).
 */
export function assertSenderRole(
  event: IpcMainEvent | IpcMainInvokeEvent,
  channel: string,
  allowedRoles: readonly SenderRole[]
): boolean {
  const role = resolveSenderRole(event?.sender)
  if (senderRoleAllowed(role, allowedRoles)) return true
  warnRejectedSender(channel, role, allowedRoles)
  return false
}

/** Throwing variant for `ipcMain.handle` channels so the invoke rejects. */
export function requireSenderRole(
  event: IpcMainInvokeEvent,
  channel: string,
  allowedRoles: readonly SenderRole[]
): void {
  if (assertSenderRole(event, channel, allowedRoles)) return
  throw new Error(`IPC channel "${channel}" is not allowed for this sender`)
}
