import { BrowserWindow, dialog, type Session, type WebContents } from 'electron'
import { markManagedSession } from './privilegedPermissions'

// ---------------------------------------------------------------------------
// Site permission policy
// ---------------------------------------------------------------------------
// Fail-closed by design:
//  - Sensitive permissions (camera, microphone, location, notifications,
//    screen capture, clipboard read) are NEVER auto-allowed. They require an
//    explicit user decision from a native prompt, regardless of whether
//    "Lenore Privacy Hardening" is on or off. Decisions are remembered only
//    for the current Space visit (in memory) and can be reviewed/reset in the
//    Shields panel and Privacy panel.
//  - A small allow-list of harmless browser permissions keeps working.
//  - Everything else (MIDI, USB, serial, HID, Bluetooth, sensors, idle
//    detection, background sync, local fonts, window management, ...) is
//    denied.
// ---------------------------------------------------------------------------

export type SitePermissionId =
  | 'camera'
  | 'microphone'
  | 'geolocation'
  | 'notifications'
  | 'screen-capture'
  | 'clipboard-read'

export interface SitePermissionDef {
  id: SitePermissionId
  label: string
  /** Short explanation shown in prompts and in the Shields/Privacy UI. */
  hint: string
  /** Only the first five are listed in the UI; clipboard-read is prompted too. */
  listed: boolean
}

export const SITE_PERMISSIONS: SitePermissionDef[] = [
  { id: 'camera', label: 'Camera', hint: 'Use your camera', listed: true },
  { id: 'microphone', label: 'Microphone', hint: 'Use your microphone', listed: true },
  { id: 'geolocation', label: 'Location', hint: 'Know your location', listed: true },
  { id: 'notifications', label: 'Notifications', hint: 'Show desktop notifications', listed: true },
  {
    id: 'screen-capture',
    label: 'Screen capture',
    hint: 'Share your screen, window or tab',
    listed: true
  },
  { id: 'clipboard-read', label: 'Read clipboard', hint: 'Read the text on your clipboard', listed: false }
]

export type SitePermissionStateValue = 'ask' | 'allowed' | 'blocked'

export interface SitePermissionState {
  id: SitePermissionId
  label: string
  state: SitePermissionStateValue
}

export type SitePermissionAction = 'allow' | 'block' | 'reset'

/** Harmless browser permissions that always work without a prompt. */
const ALLOWED_BY_DEFAULT = new Set<string>([
  'fullscreen',
  'automatic-fullscreen',
  'pointerLock',
  'keyboardLock',
  'clipboard-sanitized-write',
  'speaker-selection',
  'screen-wake-lock',
  'system-wake-lock',
  'persistent-storage',
  'keyboard-lock'
])

/** Electron permission names that map onto a sensitive permission id. */
function sensitiveIdsFor(
  permission: string,
  details: { mediaTypes?: string[]; mediaType?: string } | undefined
): SitePermissionId[] {
  switch (permission) {
    case 'geolocation':
    case 'geolocation-approximate':
      return ['geolocation']
    case 'notifications':
      return ['notifications']
    case 'display-capture':
      return ['screen-capture']
    case 'clipboard-read':
    case 'deprecated-sync-clipboard-read':
      return ['clipboard-read']
    case 'media': {
      const types = details?.mediaTypes
      const single = details?.mediaType
      const ids: SitePermissionId[] = []
      const wantsVideo = types ? types.includes('video') : single === 'video' || single === 'unknown' || !single
      const wantsAudio = types ? types.includes('audio') : single === 'audio' || single === 'unknown' || !single
      if (wantsVideo) ids.push('camera')
      if (wantsAudio) ids.push('microphone')
      if (ids.length === 0) ids.push('camera', 'microphone')
      return ids
    }
    default:
      return []
  }
}

function originOf(rawUrl: string | undefined): string {
  if (!rawUrl) return ''
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.origin
  } catch {
    return ''
  }
}

function labelFor(id: SitePermissionId): string {
  return SITE_PERMISSIONS.find((p) => p.id === id)?.label || id
}

class PermissionManager {
  /** `${partition}\n${origin}` -> permission id -> decision (memory only, per Space visit). */
  private decisions = new Map<string, Map<SitePermissionId, 'allow' | 'deny'>>()
  /** In-flight prompts keyed by `${key}\n${ids.join(',')}` so rapid retries don't stack dialogs. */
  private pending = new Map<string, Promise<boolean>>()
  private installed = new Set<string>()

  private key(partition: string, origin: string): string {
    return `${partition}\n${origin}`
  }

  private getDecision(key: string, id: SitePermissionId): 'allow' | 'deny' | undefined {
    return this.decisions.get(key)?.get(id)
  }

  private setDecision(key: string, ids: SitePermissionId[], value: 'allow' | 'deny'): void {
    let map = this.decisions.get(key)
    if (!map) {
      map = new Map()
      this.decisions.set(key, map)
    }
    for (const id of ids) map.set(id, value)
  }

  /** Attaches the permission + permission-check handlers to a Space session. */
  install(ses: Session, partition: string): void {
    if (this.installed.has(partition)) return
    this.installed.add(partition)
    // This session's permission handlers belong to the Space permission
    // manager; privileged-view hardening must never overwrite them.
    markManagedSession(ses)

    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      const detailObj = details as { mediaTypes?: string[]; requestingUrl?: string; securityOrigin?: string }
      const origin =
        originOf(detailObj?.securityOrigin) || originOf(detailObj?.requestingUrl) || originOf(wc?.getURL())
      const ids = sensitiveIdsFor(permission, detailObj)
      if (ids.length > 0) {
        if (!origin) {
          callback(false)
          return
        }
        void this.resolveRequest(wc, partition, origin, ids).then(
          (allowed) => callback(allowed),
          () => callback(false)
        )
        return
      }
      // Non-sensitive: only the explicit harmless allow-list passes. Unknown
      // or risky permissions (MIDI, USB, serial, sensors, idle detection, ...)
      // stay denied regardless of the hardening toggle.
      callback(ALLOWED_BY_DEFAULT.has(permission))
    })

    // Permission *checks* must agree with the request handler. They are
    // synchronous: only an explicit "allow" decision returns true; a pending
    // or undecided request reports false (and the request handler will prompt).
    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const detailObj = details as { mediaType?: string; requestingUrl?: string; securityOrigin?: string }
      const ids = sensitiveIdsFor(permission, detailObj)
      if (ids.length > 0) {
        const origin =
          originOf(detailObj?.securityOrigin) ||
          originOf(detailObj?.requestingUrl) ||
          originOf(requestingOrigin) ||
          originOf(wc?.getURL())
        if (!origin || !wc || wc.isDestroyed()) return false
        // Only the frame's own site may use a grant; requests from a
        // sub-frame on another origin resolve against that frame's URL.
        const key = this.key(partition, origin)
        return ids.every((id) => this.getDecision(key, id) === 'allow')
      }
      return ALLOWED_BY_DEFAULT.has(permission)
    })
  }

  /** Asks the user (once per Space visit) unless a decision already exists. */
  private async resolveRequest(
    wc: WebContents | null,
    partition: string,
    origin: string,
    ids: SitePermissionId[]
  ): Promise<boolean> {
    const key = this.key(partition, origin)
    const existing = ids.map((id) => this.getDecision(key, id))
    if (existing.every((d) => d === 'allow')) return true
    if (existing.some((d) => d === 'deny')) return false

    const pendingKey = `${key}\n${ids.join(',')}`
    const inflight = this.pending.get(pendingKey)
    if (inflight) return inflight

    const task = (async (): Promise<boolean> => {
      const win = wc && !wc.isDestroyed() ? BrowserWindow.fromWebContents(wc) : null
      let host = origin
      try {
        host = new URL(origin).host
      } catch {
        host = origin
      }
      const names = ids.map((id) => labelFor(id).toLowerCase())
      const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
      const options: Electron.MessageBoxOptions = {
        type: 'question',
        title: 'Permission request — Lenore',
        message: `${host} wants to use: ${list}`,
        detail:
          'Lenore never allows sensitive permissions automatically. "Allow for this visit" is remembered only for this Space until Lenore closes. You can review or reset grants in the Shields panel.',
        // Safe default: Block is first, is the focused button for Enter and is
        // what Esc / closing the prompt maps to. Granting always needs an
        // explicit click on "Allow for this visit".
        buttons: ['Block', 'Allow for this visit'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      }
      let response = 0
      try {
        const result = win && !win.isDestroyed()
          ? await dialog.showMessageBox(win, options)
          : await dialog.showMessageBox(options)
        response = result.response
      } catch {
        response = 0
      }
      const allowed = response === 1
      this.setDecision(key, ids, allowed ? 'allow' : 'deny')
      return allowed
    })()

    this.pending.set(pendingKey, task)
    try {
      return await task
    } finally {
      this.pending.delete(pendingKey)
    }
  }

  /** Current state of each listed sensitive permission for a site in a Space. */
  getSitePermissions(partition: string, rawUrl: string | undefined): SitePermissionState[] {
    const origin = originOf(rawUrl)
    const key = origin ? this.key(partition, origin) : ''
    return SITE_PERMISSIONS.filter((p) => p.listed).map((p) => {
      const d = key ? this.getDecision(key, p.id) : undefined
      return {
        id: p.id,
        label: p.label,
        state: d === 'allow' ? 'allowed' : d === 'deny' ? 'blocked' : 'ask'
      }
    })
  }

  /** Explicit allow/block from the Shields panel; reset returns to "ask". */
  setSitePermission(
    partition: string,
    rawUrl: string | undefined,
    id: SitePermissionId,
    action: SitePermissionAction
  ): boolean {
    const origin = originOf(rawUrl)
    if (!origin || !SITE_PERMISSIONS.some((p) => p.id === id)) return false
    const key = this.key(partition, origin)
    if (action === 'reset') {
      const map = this.decisions.get(key)
      if (map) {
        map.delete(id)
        if (map.size === 0) this.decisions.delete(key)
      }
      return true
    }
    this.setDecision(key, [id], action === 'allow' ? 'allow' : 'deny')
    return true
  }

  /** Clears every decision for a site (returns it to "ask" for everything). */
  resetSitePermissions(partition: string, rawUrl: string | undefined): boolean {
    const origin = originOf(rawUrl)
    if (!origin) return false
    return this.decisions.delete(this.key(partition, origin))
  }

  /** Drops all decisions for a retired partition (ephemeral Space left / Space deleted). */
  forgetPartition(partition: string): void {
    const prefix = `${partition}\n`
    for (const key of [...this.decisions.keys()]) {
      if (key.startsWith(prefix)) this.decisions.delete(key)
    }
    this.installed.delete(partition)
  }

  /** Number of remembered grants across all Spaces (for the Privacy panel). */
  countGrants(): number {
    let n = 0
    for (const map of this.decisions.values()) {
      for (const v of map.values()) if (v === 'allow') n += 1
    }
    return n
  }
}

export const permissionManager = new PermissionManager()
