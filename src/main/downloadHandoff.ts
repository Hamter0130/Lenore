/**
 * Pause-claim-resume handoff for extension download managers.
 *
 * Pure and Electron-free so the state machine can be unit-tested directly.
 * The host pauses each eligible browser download, asks loaded extensions with
 * the "downloads" permission whether one of them claims it, and guarantees
 * exactly one outcome per download:
 *
 *  - claimed (via chrome.downloads.onDeterminingFilename suggest() or a
 *    matching chrome.downloads.download call): onClaim cancels the paused
 *    Lenore item and no Lenore download entry is created;
 *  - unclaimed within the timeout: onResume resumes the paused item and the
 *    normal Lenore pipeline continues, so a download is never lost.
 *
 * Pending claims are keyed by session + URL + filename so two simultaneous
 * downloads of the same URL cannot claim each other's item.
 */
import { randomUUID } from 'node:crypto'
/**
 * Only plain http(s) downloads can be handed to an external download manager.
 * Schemes like blob: and data: stay in Lenore: their bytes only exist inside
 * the page/renderer and cannot be fetched again by another program.
 */
export function isHandoffEligibleUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  return /^https?:\/\//i.test(url.trim())
}

/**
 * Whether a will-download item must pause for the extension handoff window
 * before Lenore chooses a save target or creates a built-in download entry.
 *
 * Deliberately independent of the askWhereToSave setting: when a downloads
 * extension is enabled the Save As dialog may only open after the extension
 * window ends unclaimed. Save-image-as (forceDialog), downloads initiated by
 * an extension itself and Lenore's own re-issued items stay in Lenore.
 */
export function shouldOfferDownloadHandoff(input: {
  url: string
  forceDialog?: boolean
  extensionInitiated?: boolean
  reissued?: boolean
  hasDownloadsExtension: boolean
}): boolean {
  if (input.forceDialog || input.extensionInitiated || input.reissued) return false
  if (!input.hasDownloadsExtension) return false
  return isHandoffEligibleUrl(input.url)
}

/** Key for a pending handoff: session + URL + filename. */
export function handoffKey(sessionId: string, url: string, filename: string): string {
  return `${sessionId}\u0000${url}\u0000${filename}`
}

/**
 * Stable numeric id exposed to extensions as the paused download's
 * chrome.downloads id (same djb2 convention as Lenore's other synthetic ids).
 */
export function handoffDownloadId(claimId: string): number {
  let hash = 5381
  for (let i = 0; i < claimId.length; i++) {
    hash = ((hash << 5) + hash + claimId.charCodeAt(i)) | 0
  }
  return Math.abs(hash) % 2_000_000_000
}

export interface PendingDownloadClaim {
  /** Random token shared with the extension worker that may claim it. */
  claimId: string
  /** Numeric id shown to the extension as the paused download's id. */
  downloadId: number
  /** Display name of the extension that claimed the handoff, when known. */
  claimedBy?: string
  sessionId: string
  url: string
  filename: string
  key: string
  createdAt: number
}

export interface BeginHandoffInput {
  sessionId: string
  url: string
  filename: string
  /** Called once when a claim is accepted: cancel the paused item. */
  onClaim: (claim: PendingDownloadClaim) => void
  /** Called once when the timeout expires unclaimed: resume the item. */
  onResume: (claim: PendingDownloadClaim) => void
}

export interface DownloadHandoffOptions {
  /** How long to wait for an extension to claim a paused download. */
  timeoutMs?: number
  schedule?: (fn: () => void, ms: number) => unknown
  cancelSchedule?: (handle: unknown) => void
  now?: () => number
  createId?: () => string
}

interface PendingEntry {
  claim: PendingDownloadClaim
  onClaim: (claim: PendingDownloadClaim) => void
  onResume: (claim: PendingDownloadClaim) => void
  timer: unknown
}

const DEFAULT_TIMEOUT_MS = 3000

function defaultSchedule(fn: () => void, ms: number): unknown {
  const handle = setTimeout(fn, ms)
  // Never keep the app alive just for a pending handoff timer.
  try {
    ;(handle as unknown as { unref?: () => void }).unref?.()
  } catch {
    // ignore
  }
  return handle
}

function defaultCancelSchedule(handle: unknown): void {
  try {
    clearTimeout(handle as ReturnType<typeof setTimeout>)
  } catch {
    // ignore
  }
}

function safeCall<T>(fn: (arg: T) => void, arg: T, label: string): void {
  try {
    fn(arg)
  } catch (err) {
    console.warn(`[DownloadHandoff] ${label} handler threw:`, err)
  }
}

export class DownloadHandoff {
  private readonly timeoutMs: number
  private readonly schedule: (fn: () => void, ms: number) => unknown
  private readonly cancelSchedule: (handle: unknown) => void
  private readonly now: () => number
  private readonly createId: () => string
  private readonly pendingById = new Map<string, PendingEntry>()
  private readonly pendingByKey = new Map<string, string>()

  constructor(options: DownloadHandoffOptions = {}) {
    const timeout = Number(options.timeoutMs)
    this.timeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS
    this.schedule = options.schedule || defaultSchedule
    this.cancelSchedule = options.cancelSchedule || defaultCancelSchedule
    this.now = options.now || (() => Date.now())
    this.createId = options.createId || (() => randomUUID())
  }

  /**
   * Starts waiting for an extension to claim a paused download. Returns null
   * when the URL is not handoff-eligible (blob:, data:, file:, …) or when an
   * identical session+URL+filename handoff is already pending; the caller
   * then keeps the download on the normal Lenore path.
   */
  begin(input: BeginHandoffInput): PendingDownloadClaim | null {
    if (!isHandoffEligibleUrl(input.url)) return null
    const sessionId = String(input.sessionId || '')
    const url = String(input.url || '')
    const filename = String(input.filename || '')
    const key = handoffKey(sessionId, url, filename)
    if (this.pendingByKey.has(key)) return null

    const claimId = this.createId()
    const claim: PendingDownloadClaim = {
      claimId,
      downloadId: handoffDownloadId(claimId),
      sessionId,
      url,
      filename,
      key,
      createdAt: this.now()
    }
    const entry: PendingEntry = {
      claim,
      onClaim: input.onClaim,
      onResume: input.onResume,
      timer: undefined
    }
    this.pendingById.set(claim.claimId, entry)
    this.pendingByKey.set(key, claim.claimId)
    entry.timer = this.schedule(() => this.timeout(claim.claimId), this.timeoutMs)
    return claim
  }

  /**
   * Claims a pending handoff by its unguessable claimId (sent only to the
   * workers of the session that owns the paused item). When sessionId is
   * provided it must match the claiming worker's session. Returns the claimed
   * entry, or null when the claim is unknown, already settled or wrong session
   * (the pending entry then stays waiting for its real owner/timeout).
   */
  claimById(claimId: unknown, sessionId?: string, claimedBy?: string): PendingDownloadClaim | null {
    if (typeof claimId !== 'string' || !claimId) return null
    const entry = this.pendingById.get(claimId)
    if (!entry) return null
    if (sessionId !== undefined && entry.claim.sessionId !== sessionId) return null
    if (claimedBy) entry.claim.claimedBy = claimedBy
    this.settle(entry, 'claimed')
    return entry.claim
  }

  /**
   * Claims a pending handoff by the numeric chrome.downloads id delivered to
   * the extension (used when an extension calls downloads.cancel/erase on the
   * paused download). Matches the exact id in the owning session and refuses
   * when the id is ambiguous or belongs to another session.
   */
  claimByDownloadId(
    downloadId: unknown,
    sessionId?: string,
    claimedBy?: string
  ): PendingDownloadClaim | null {
    if (typeof downloadId !== 'number' || !Number.isFinite(downloadId)) return null
    const matches: PendingEntry[] = []
    for (const entry of this.pendingById.values()) {
      if (entry.claim.downloadId !== downloadId) continue
      if (sessionId !== undefined && entry.claim.sessionId !== sessionId) continue
      matches.push(entry)
    }
    if (matches.length !== 1) return null
    if (claimedBy) matches[0].claim.claimedBy = claimedBy
    this.settle(matches[0], 'claimed')
    return matches[0].claim
  }

  /**
   * Claims the pending handoff started by a chrome.downloads.download call in
   * the given session. Matches session + URL; when the extension supplied a
   * filename, an exact session+URL+filename match is preferred and a
   * filename-less or differently-named call falls back to the single pending
   * claim for that session + URL so the duplicate Lenore download is dropped.
   */
  claimMatchingDownload(input: {
    sessionId: string
    url: string
    filename?: string
    claimedBy?: string
  }): PendingDownloadClaim | null {
    const sessionId = String(input.sessionId || '')
    const url = String(input.url || '')
    if (!sessionId || !url) return null
    let match: PendingEntry | undefined
    if (input.filename) {
      const exactId = this.pendingByKey.get(handoffKey(sessionId, url, input.filename))
      if (exactId) match = this.pendingById.get(exactId)
    }
    if (!match) {
      for (const entry of this.pendingById.values()) {
        if (entry.claim.sessionId === sessionId && entry.claim.url === url) {
          match = entry
          break
        }
      }
    }
    if (!match) return null
    if (input.claimedBy) match.claim.claimedBy = input.claimedBy
    this.settle(match, 'claimed')
    return match.claim
  }

  /**
   * Drops a pending handoff without invoking either callback (e.g. the paused
   * item already settled or was destroyed). Returns true when it was pending.
   */
  cancel(claimId: unknown): boolean {
    if (typeof claimId !== 'string' || !claimId) return false
    const entry = this.pendingById.get(claimId)
    if (!entry) return false
    this.remove(entry)
    return true
  }

  /** Number of handoffs still waiting for a claim. */
  pendingCount(): number {
    return this.pendingById.size
  }

  hasPendingForSession(sessionId: string): boolean {
    for (const entry of this.pendingById.values()) {
      if (entry.claim.sessionId === sessionId) return true
    }
    return false
  }

  /** Clears every pending handoff without invoking callbacks. */
  dispose(): void {
    for (const entry of [...this.pendingById.values()]) {
      this.remove(entry)
    }
  }

  private timeout(claimId: string): void {
    const entry = this.pendingById.get(claimId)
    if (!entry) return
    this.settle(entry, 'resumed')
  }

  private settle(entry: PendingEntry, outcome: 'claimed' | 'resumed'): void {
    this.remove(entry)
    if (outcome === 'claimed') safeCall(entry.onClaim, entry.claim, 'onClaim')
    else safeCall(entry.onResume, entry.claim, 'onResume')
  }

  private remove(entry: PendingEntry): void {
    this.pendingById.delete(entry.claim.claimId)
    if (this.pendingByKey.get(entry.claim.key) === entry.claim.claimId) {
      this.pendingByKey.delete(entry.claim.key)
    }
    this.cancelSchedule(entry.timer)
  }
}
