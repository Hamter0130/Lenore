// Vault manager: serialized operation queue, unlock/lock lifecycle, rate
// limiting, inactivity auto-lock, shell operations, auth operations and
// clipboard auto-clear policy. Electron-free by design (dependencies are
// injected) so the whole lifecycle can be unit-tested in Node.

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { VaultError, isVaultError } from './errors.ts'
import {
  clearCsvCleanup,
  clearCsvCleanupCommitted,
  clearCsvCleanupPending,
  createDeleteAllBackup,
  createVault,
  changeMasterPassword,
  getVaultState,
  importVault,
  loadCsvCleanup,
  nodeVaultFs,
  openPrimary,
  readPrimaryBytes,
  reconcileBackupAfterUnlock,
  restoreFromBackup,
  saveCsvCleanup,
  saveVault,
  writeCsvCleanupBytes,
  type VaultFs
} from './store.ts'
import { createDefaultArgon2idSpec } from './kdf.ts'
import { openEnvelopeWithKey, sealCsvCleanupWithKey } from './crypto.ts'
import {
  MAX_ENTRIES,
  MAX_ENVELOPE_BYTES,
  MAX_ID_CHARS,
  MAX_NOTES_CHARS,
  MAX_PASSWORD_FIELD_CHARS,
  MAX_TITLE_CHARS,
  MAX_URL_CHARS,
  MAX_USERNAME_CHARS,
  parseEnvelope,
  type CsvCleanupRecord,
  type KdfSpec,
  type VaultEntry,
  type VaultPayload
} from './limits.ts'
import { GeneratorInputError, generatePassword } from './generator.ts'
import {
  classifyCsvRows,
  countCsvDecisions,
  MAX_CSV_BYTES,
  parsePasswordCsv,
  type CsvImportRow
} from './csvImport.ts'
import { writeProtectedClipboard, type VaultClipboardPort } from './clipboard.ts'
import {
  VAULT_DEFAULT_AUTO_LOCK_MS,
  VAULT_DEFAULT_CLIPBOARD_CLEAR_MS,
  type VaultAuthErrorCode,
  type VaultAuthResult,
  type VaultDeleteAllAuthResult,
  type VaultImportPickResult,
  type VaultStatus
} from '../../shared/vaultAuth.ts'
import {
  canonicalHttpsOrigin,
  hostFromOrigin,
  isOriginNeverSaved
} from '../../shared/vaultAutofill.ts'
import type {
  VaultChangedEvent,
  VaultCopyResult,
  VaultDeleteResult,
  VaultExportResult,
  VaultGenerateResult,
  VaultGetForEditResult,
  VaultListResult,
  VaultLockReason,
  VaultCsvApplyResult,
  VaultCsvCancelResult,
  VaultCsvCleanupResult,
  VaultCsvDeleteResult,
  VaultCsvFormat,
  VaultCsvPreviewResult,
  VaultCsvPreviewRow,
  VaultLockedEvent,
  VaultSaveResult
} from '../../shared/vault.ts'

export const RATE_LIMIT_MAX_ATTEMPTS = 5
export const RATE_LIMIT_BASE_THROTTLE_MS = 30_000
export const RATE_LIMIT_MAX_THROTTLE_MS = 5 * 60_000
export const MAX_QUERY_CHARS = 256

type TimerHandle = ReturnType<typeof setTimeout>

export interface VaultPresence {
  hasPrimary: boolean
  hasBackup: boolean
}

export interface VaultManagerOptions {
  dir: string
  clipboard: VaultClipboardPort
  fs?: VaultFs
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => TimerHandle
  clearTimer?: (handle: TimerHandle) => void
  randomUUID?: () => string
  randomBytes?: (size: number) => Uint8Array
  kdfFactory?: () => KdfSpec
  autoLockMs?: number
  clipboardClearMs?: number
  rateLimit?: { maxAttempts?: number; baseThrottleMs?: number; maxThrottleMs?: number }
  emit?: (channel: 'vault:locked' | 'vault:changed', payload: unknown) => void
  closeAuthWindow?: () => void
  pickImportPath?: () => Promise<string | null>
  /** Save dialog for encrypted export; receives the suggested file name. */
  pickExportPath?: (suggestedName: string) => Promise<string | null>
  /** Open dialog for plaintext password CSV import (main reads it once). */
  pickCsvPath?: () => Promise<string | null>
  /** Current never-save origins; checked again at capture commit time. */
  getNeverSaveOrigins?: () => string[]
}

interface UnlockedState {
  key: Buffer
  kdf: KdfSpec
  payload: VaultPayload
}

interface PendingClipboard {
  text: string
}

interface PendingImport {
  fileName: string
  bytes: Buffer
}

interface PendingCsvImport {
  id: string
  path: string
  fileName: string
  format: VaultCsvFormat
  rows: CsvImportRow[]
  skippedCount: number
  sha256: string
  vaultRevision: number
}

interface CsvCleanup {
  id: string
  path: string
  fileName: string
  sha256: string
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function csvCleanupRecord(cleanup: CsvCleanup): CsvCleanupRecord {
  return {
    importId: cleanup.id,
    path: cleanup.path,
    fileName: cleanup.fileName,
    sha256: cleanup.sha256
  }
}

function csvCleanupFromRecord(record: CsvCleanupRecord): CsvCleanup {
  return {
    id: record.importId,
    path: record.path,
    fileName: record.fileName,
    sha256: record.sha256
  }
}

/**
 * Deterministic digest of the vault entries written by a CSV import. Used only
 * as the pending commit proof: a pending sidecar is promoted to the committed
 * cleanup reminder on unlock only when this digest matches the decrypted vault
 * payload, proving the import's vault write actually committed.
 */
function csvEntriesDigest(entries: VaultEntry[]): string {
  return createHash('sha256')
    .update(
      JSON.stringify(
        entries.map((entry) => [
          entry.id,
          entry.title,
          entry.url,
          entry.origin,
          entry.username,
          entry.password,
          entry.notes,
          entry.createdAt,
          entry.updatedAt
        ])
      )
    )
    .digest('hex')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function countChars(value: string): number {
  let count = 0
  for (const _ of value) count++
  return count
}

function readId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  if (countChars(value) > MAX_ID_CHARS) return null
  return value
}

function normalizeQuery(value: unknown): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return null
  if (countChars(value) > MAX_QUERY_CHARS) return null
  return value.trim()
}

export const EXPORT_EXTENSION = '.lenorevault'

// --- Main-only autofill helpers (phase 6) ----------------------------------

export interface VaultOriginMatch {
  entryId: string
  username: string
}

export type VaultOriginMatchesResult =
  | { ok: true; matches: VaultOriginMatch[] }
  | { ok: false; error: 'locked' | 'invalid-input' }

export type VaultFillSecretResult =
  | { ok: true; username: string; password: Buffer }
  | { ok: false; error: 'locked' | 'invalid-input' | 'not-found' }

export type VaultCaptureClassifyResult =
  | { ok: true; decision: 'save' | 'update' | 'identical'; entryId?: string }
  | { ok: false; error: 'locked' | 'invalid-input' }

export type VaultCaptureCommitResult =
  | { ok: true; action: 'saved' | 'updated' }
  | { ok: false; error: 'locked' | 'invalid-input' | 'io-error' | 'never-saved' }

interface ParsedCaptureFields {
  origin: string
  username: string
  password: string
}

/**
 * Validate a capture's origin/username/password against the same field
 * limits as the vault payload. Accepts the password as a Buffer (main-owned)
 * or string; returns null when anything is malformed or oversized.
 */
function parseCaptureFields(
  originInput: unknown,
  usernameInput: unknown,
  passwordInput: unknown
): ParsedCaptureFields | null {
  const origin = canonicalHttpsOrigin(originInput)
  if (!origin || origin !== originInput) return null
  if (
    typeof usernameInput !== 'string' ||
    countChars(usernameInput) > MAX_USERNAME_CHARS ||
    // Reject Unicode format characters (bidi overrides, zero-width chars,
    // soft hyphen, BOM) in captured usernames; they enable display spoofing.
    /\p{Cf}/u.test(usernameInput)
  ) {
    return null
  }
  let password: string
  if (Buffer.isBuffer(passwordInput)) {
    if (passwordInput.length === 0 || passwordInput.length > MAX_PASSWORD_FIELD_CHARS * 4) {
      return null
    }
    try {
      password = passwordInput.toString('utf8')
    } catch {
      return null
    }
  } else if (typeof passwordInput === 'string') {
    password = passwordInput
  } else {
    return null
  }
  if (password.length === 0 || countChars(password) > MAX_PASSWORD_FIELD_CHARS) return null
  return { origin, username: usernameInput, password }
}

/** Suggested encrypted-export file name (date only; no vault data). */
export function exportDefaultName(nowMs: number): string {
  const day = new Date(nowMs).toISOString().slice(0, 10)
  return `lenore-vault-${day}${EXPORT_EXTENSION}`
}

/** True when target is the vault directory itself or anything inside it. */
function pathInsideDir(target: string, dir: string): boolean {
  const normalize = (value: string): string => {
    const resolved = resolve(value)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  const rel = relative(normalize(dir), normalize(target))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * Resolve symlinks/junctions for a path that may not exist yet: resolve the
 * nearest existing ancestor with realpath() and append the missing segments.
 * Returns null if any step cannot be resolved so callers can fail closed.
 */
async function resolveRealPathLoose(value: string): Promise<string | null> {
  try {
    let current = resolve(value)
    const missing: string[] = []
    for (;;) {
      try {
        const real = await realpath(current)
        return missing.length === 0 ? real : join(real, ...missing.reverse())
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code
        if (code !== 'ENOENT' && code !== 'ENOTDIR') return null
        const parent = dirname(current)
        if (parent === current) return null
        missing.push(basename(current))
        current = parent
      }
    }
  } catch {
    return null
  }
}

/**
 * True when target is the vault directory itself or anything inside it, both
 * lexically and after resolving symlinks/junctions on existing ancestors.
 * Unresolvable paths count as inside (fail closed).
 */
async function pathInsideDirResolved(target: string, dir: string): Promise<boolean> {
  if (pathInsideDir(target, dir)) return true
  const [realTarget, realDir] = await Promise.all([
    resolveRealPathLoose(target),
    resolveRealPathLoose(dir)
  ])
  if (realTarget === null || realDir === null) return true
  return pathInsideDir(realTarget, realDir)
}

function prepareSave(
  payload: VaultPayload,
  input: unknown,
  nowIso: string,
  makeId: () => string
):
  | { ok: true; payload: VaultPayload; id: string }
  | { ok: false; error: 'invalid-input' | 'not-found' } {
  if (!isRecord(input)) return { ok: false, error: 'invalid-input' }

  const rawId = input.id
  let editId: string | null = null
  if (rawId !== undefined && rawId !== null && rawId !== '') {
    if (typeof rawId !== 'string' || countChars(rawId) > MAX_ID_CHARS) {
      return { ok: false, error: 'invalid-input' }
    }
    editId = rawId
  }

  if (typeof input.title !== 'string' || countChars(input.title) > MAX_TITLE_CHARS) {
    return { ok: false, error: 'invalid-input' }
  }
  const title = input.title

  if (
    typeof input.url !== 'string' ||
    input.url.length === 0 ||
    countChars(input.url) > MAX_URL_CHARS ||
    input.url.trim() !== input.url
  ) {
    return { ok: false, error: 'invalid-input' }
  }
  let parsedUrl: URL
  try {
    parsedUrl = new URL(input.url)
  } catch {
    return { ok: false, error: 'invalid-input' }
  }
  if (
    parsedUrl.protocol !== 'https:' ||
    parsedUrl.username !== '' ||
    parsedUrl.password !== ''
  ) {
    return { ok: false, error: 'invalid-input' }
  }
  const url = input.url
  const origin = parsedUrl.origin

  if (typeof input.username !== 'string' || countChars(input.username) > MAX_USERNAME_CHARS) {
    return { ok: false, error: 'invalid-input' }
  }
  const username = input.username

  let notes = ''
  if (input.notes !== undefined && input.notes !== null) {
    if (typeof input.notes !== 'string' || countChars(input.notes) > MAX_NOTES_CHARS) {
      return { ok: false, error: 'invalid-input' }
    }
    notes = input.notes
  }

  let password: string | null = null
  if (input.password !== undefined && input.password !== null) {
    if (
      typeof input.password !== 'string' ||
      countChars(input.password) > MAX_PASSWORD_FIELD_CHARS
    ) {
      return { ok: false, error: 'invalid-input' }
    }
    password = input.password
  }

  if (editId !== null) {
    const index = payload.entries.findIndex((entry) => entry.id === editId)
    if (index < 0) return { ok: false, error: 'not-found' }
    const existing = payload.entries[index]
    // Blank/omitted password keeps the stored one (write-only edit form).
    const nextPassword = password !== null && password.length > 0 ? password : existing.password
    const updated: VaultEntry = {
      ...existing,
      title,
      url,
      origin,
      username,
      password: nextPassword,
      notes,
      updatedAt: nowIso
    }
    const entries = payload.entries.slice()
    entries[index] = updated
    return { ok: true, payload: { entries }, id: editId }
  }

  const id = makeId()
  if (countChars(id) > MAX_ID_CHARS || payload.entries.some((entry) => entry.id === id)) {
    return { ok: false, error: 'invalid-input' }
  }
  const created: VaultEntry = {
    id,
    title,
    url,
    origin,
    username,
    password: password ?? '',
    notes,
    createdAt: nowIso,
    updatedAt: nowIso
  }
  return { ok: true, payload: { entries: [...payload.entries, created] }, id }
}

export class VaultManager {
  private readonly dir: string
  private readonly fs: VaultFs
  private readonly clipboard: VaultClipboardPort
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => TimerHandle
  private readonly clearTimer: (handle: TimerHandle) => void
  private readonly makeId: () => string
  private readonly random: (size: number) => Uint8Array
  private readonly kdfFactory: () => KdfSpec
  private readonly autoLockMs: number
  private readonly clipboardClearMs: number
  private readonly rateMaxAttempts: number
  private readonly rateBaseThrottleMs: number
  private readonly rateMaxThrottleMs: number
  private readonly emitEvent: (channel: 'vault:locked' | 'vault:changed', payload: unknown) => void
  private readonly closeAuthWindow?: () => void
  private readonly pickImportPath?: () => Promise<string | null>
  private readonly pickExportPath?: (suggestedName: string) => Promise<string | null>
  private readonly pickCsvPath?: () => Promise<string | null>
  private readonly getNeverSaveOrigins: () => string[]

  private unlocked: UnlockedState | null = null
  private lockGeneration = 0
  private queueTail: Promise<void> = Promise.resolve()
  private autoLockTimer: TimerHandle | null = null
  private clipboardTimer: TimerHandle | null = null
  private pendingClipboard: PendingClipboard | null = null
  /** Last secret copied to the clipboard; used to refuse Case Card reads while it is present. */
  private lastCopiedSecret: string | null = null
  /** Secret currently being written to the clipboard (set BEFORE any write). */
  private copyingSecret: string | null = null
  private clipboardWarning = false
  private activeAuthAbort: AbortController | null = null
  private pendingImport: PendingImport | null = null
  private pendingCsv: PendingCsvImport | null = null
  private csvCleanup: CsvCleanup | null = null
  private failedAuthAttempts = 0
  private throttleUntil = 0
  private entriesRevision = 0

  constructor(options: VaultManagerOptions) {
    this.dir = options.dir
    this.fs = options.fs ?? nodeVaultFs
    this.clipboard = options.clipboard
    this.now = options.now ?? (() => Date.now())
    this.setTimer =
      options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer =
      options.clearTimer ?? ((handle) => clearTimeout(handle))
    this.makeId = options.randomUUID ?? randomUUID
    this.random = options.randomBytes ?? randomBytes
    this.kdfFactory = options.kdfFactory ?? (() => createDefaultArgon2idSpec())
    this.autoLockMs = options.autoLockMs ?? VAULT_DEFAULT_AUTO_LOCK_MS
    this.clipboardClearMs = options.clipboardClearMs ?? VAULT_DEFAULT_CLIPBOARD_CLEAR_MS
    this.rateMaxAttempts = options.rateLimit?.maxAttempts ?? RATE_LIMIT_MAX_ATTEMPTS
    this.rateBaseThrottleMs = options.rateLimit?.baseThrottleMs ?? RATE_LIMIT_BASE_THROTTLE_MS
    this.rateMaxThrottleMs = options.rateLimit?.maxThrottleMs ?? RATE_LIMIT_MAX_THROTTLE_MS
    this.emitEvent = options.emit ?? (() => {})
    this.closeAuthWindow = options.closeAuthWindow
    this.pickImportPath = options.pickImportPath
    this.pickExportPath = options.pickExportPath
    this.pickCsvPath = options.pickCsvPath
    this.getNeverSaveOrigins = options.getNeverSaveOrigins ?? (() => [])
  }

  // --- lifecycle -----------------------------------------------------------

  isLocked(): boolean {
    return this.unlocked === null
  }

  private nowDate(): Date {
    return new Date(this.now())
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString()
  }

  private emit(channel: 'vault:locked' | 'vault:changed', payload: unknown): void {
    try {
      this.emitEvent(channel, payload)
    } catch {
      // A broken event sink must never keep the vault unlocked or block lock.
    }
  }

  private emitChanged(): void {
    const event: VaultChangedEvent = {
      locked: this.unlocked === null,
      entriesRevision: this.entriesRevision
    }
    this.emit('vault:changed', event)
  }

  private emitLocked(reason: VaultLockReason): void {
    const event: VaultLockedEvent = { reason }
    this.emit('vault:locked', event)
  }

  private clearUnlocked(): void {
    if (this.autoLockTimer !== null) {
      this.clearTimer(this.autoLockTimer)
      this.autoLockTimer = null
    }
    const current = this.unlocked
    this.unlocked = null
    if (current) {
      current.key.fill(0)
      current.payload.entries.length = 0
    }
  }

  private cancelActiveAuth(): void {
    const controller = this.activeAuthAbort
    this.activeAuthAbort = null
    controller?.abort()
  }

  private clearPendingCsv(): void {
    if (this.pendingCsv) {
      this.pendingCsv.rows.length = 0
      this.pendingCsv = null
    }
  }

  private clearCsvState(): void {
    this.clearPendingCsv()
    this.csvCleanup = null
  }

  /**
   * Persist the last-import cleanup token in the encrypted vault-key sidecar,
   * or clear any stale sidecar when there is no token. Encryption happens
   * synchronously before the first await, so a concurrent lock cannot zero
   * the key mid-seal. Failures never fail the vault operation; the in-memory
   * token still covers the current session and a stale sidecar is removed.
   */
  private async persistCleanupSidecar(key: Buffer, cleanup: CsvCleanup | null): Promise<void> {
    if (cleanup) {
      try {
        await saveCsvCleanup({
          dir: this.dir,
          key,
          cleanup: csvCleanupRecord(cleanup),
          fs: this.fs
        })
        await clearCsvCleanupPending({ dir: this.dir, fs: this.fs })
        return
      } catch {
        // Fall through and clear any stale sidecar encrypted under an old key.
      }
    }
    await clearCsvCleanup({ dir: this.dir, fs: this.fs })
  }

  /** Cancel the in-flight auth operation and any picked import file. */
  cancelAuth(): void {
    this.cancelActiveAuth()
    this.pendingImport = null
    this.clearPendingCsv()
  }

  /**
   * Lock immediately. This is deliberately NOT queued: it aborts an in-flight
   * key derivation, invalidates in-flight results via the lock generation,
   * zeroes the key, drops decrypted state, closes the auth window and clears
   * the clipboard only if it still holds the secret we copied.
   */
  async lock(reason: VaultLockReason = 'manual'): Promise<void> {
    this.lockGeneration += 1
    this.clearUnlocked()
    this.cancelActiveAuth()
    this.pendingImport = null
    this.clearCsvState()
    this.clipboardWarning = false
    this.emitLocked(reason)
    try {
      this.closeAuthWindow?.()
    } catch {
      // The auth window may already be gone.
    }
    const cleared = await this.clearClipboardIfOurs()
    if (cleared) this.lastCopiedSecret = null
  }

  private touchActivity(): void {
    if (!this.unlocked) return
    if (this.autoLockTimer !== null) {
      this.clearTimer(this.autoLockTimer)
      this.autoLockTimer = null
    }
    this.autoLockTimer = this.setTimer(() => {
      this.autoLockTimer = null
      void this.lock('inactivity')
    }, this.autoLockMs)
  }

  private adoptUnlocked(key: Buffer, kdf: KdfSpec, payload: VaultPayload): void {
    // A fresh unlock/create result supersedes any pending clipboard secret
    // from an earlier session: never let an old timer/user secret linger.
    if (this.pendingClipboard !== null || this.clipboardTimer !== null) {
      void this.clearClipboardIfOurs()
    }
    if (this.unlocked) {
      this.unlocked.key.fill(0)
      this.unlocked.payload.entries.length = 0
    }
    this.unlocked = { key, kdf, payload }
    this.entriesRevision += 1
    this.touchActivity()
  }

  // --- queue ---------------------------------------------------------------

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queueTail.then(task, task)
    this.queueTail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private beginAuthAbort(): AbortController {
    const controller = new AbortController()
    this.activeAuthAbort = controller
    return controller
  }

  private endAuthAbort(controller: AbortController): void {
    if (this.activeAuthAbort === controller) this.activeAuthAbort = null
  }

  // --- clipboard -----------------------------------------------------------

  private async clearClipboardTextIfMatches(text: string): Promise<boolean> {
    try {
      if ((await this.clipboard.readText()) === text) await this.clipboard.clear()
      return true
    } catch {
      // Never clobber the user's clipboard when the contents cannot be read.
      return false
    }
  }

  private matchesCopiedSecretText(raw: string, secret: string): boolean {
    if (raw === secret || raw.includes(secret)) return true
    if (raw.trim() === secret.trim()) return true
    const escaped = JSON.stringify(secret).slice(1, -1)
    return escaped.length > 0 && escaped !== secret && raw.includes(escaped)
  }

  /**
   * String values decoded from a JSON clipboard payload (e.g. \uXXXX escapes
   * in a Case Card). Card paste decodes the payload before use, so the raw
   * text alone is not enough to spot a copied secret.
   */
  private decodedJsonStrings(raw: string): string[] {
    const trimmed = raw.trim()
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[' && trimmed[0] !== '"')) return []
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return []
    }
    const out: string[] = []
    const visit = (value: unknown, depth: number): void => {
      if (depth > 16) return
      if (typeof value === 'string') {
        out.push(value)
      } else if (Array.isArray(value)) {
        for (const item of value) visit(item, depth + 1)
      } else if (value && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) {
          out.push(key)
          visit(item, depth + 1)
        }
      }
    }
    visit(parsed, 0)
    return out
  }

  /**
   * True while the clipboard holds (or is formatted around) a secret copied
   * from the vault. The main-mediated Case Card paste channel refuses to
   * return anything in that state, however the secret is formatted (raw,
   * whitespace-wrapped, or JSON-escaped and decoded by the card parser).
   */
  isCopiedSecret(raw: unknown): boolean {
    if (typeof raw !== 'string' || raw.length === 0) return false
    const candidates: string[] = []
    if (this.copyingSecret) candidates.push(this.copyingSecret)
    if (this.pendingClipboard) candidates.push(this.pendingClipboard.text)
    if (this.lastCopiedSecret) candidates.push(this.lastCopiedSecret)
    if (candidates.length === 0) return false
    const decoded = this.decodedJsonStrings(raw)
    for (const secret of candidates) {
      if (!secret) continue
      if (this.matchesCopiedSecretText(raw, secret)) return true
      for (const value of decoded) {
        if (this.matchesCopiedSecretText(value, secret)) return true
      }
    }
    return false
  }

  private scheduleClipboardClear(text: string): void {
    if (this.clipboardTimer !== null) {
      this.clearTimer(this.clipboardTimer)
      this.clipboardTimer = null
    }
    const pending: PendingClipboard = { text }
    this.pendingClipboard = pending
    this.clipboardTimer = this.setTimer(() => {
      this.clipboardTimer = null
      void this.expireClipboard(pending)
    }, this.clipboardClearMs)
  }

  private async expireClipboard(pending: PendingClipboard): Promise<void> {
    if (this.pendingClipboard !== pending) return
    this.pendingClipboard = null
    await this.clearClipboardTextIfMatches(pending.text)
  }

  private async clearClipboardIfOurs(): Promise<boolean> {
    if (this.clipboardTimer !== null) {
      this.clearTimer(this.clipboardTimer)
      this.clipboardTimer = null
    }
    const pending = this.pendingClipboard
    this.pendingClipboard = null
    if (!pending) return true
    return this.clearClipboardTextIfMatches(pending.text)
  }

  // --- rate limiting -------------------------------------------------------

  private isThrottled(): boolean {
    return this.now() < this.throttleUntil
  }

  private registerAuthFailure(): void {
    this.failedAuthAttempts += 1
    if (this.failedAuthAttempts < this.rateMaxAttempts) return
    const exponent = Math.min(this.failedAuthAttempts - this.rateMaxAttempts, 16)
    const delay = Math.min(this.rateMaxThrottleMs, this.rateBaseThrottleMs * 2 ** exponent)
    this.throttleUntil = this.now() + delay
  }

  private resetAuthRateLimit(): void {
    this.failedAuthAttempts = 0
    this.throttleUntil = 0
  }

  private mapAuthError(error: unknown, generation: number): VaultAuthErrorCode {
    if (generation !== this.lockGeneration) return 'locked'
    if (!isVaultError(error)) return 'io-error'
    switch (error.code) {
      case 'invalid-password':
      case 'password-too-short':
      case 'password-too-long':
        return 'invalid'
      case 'vault-present':
        return 'vault-present'
      case 'vault-missing':
      case 'backup-missing':
      case 'envelope-too-large':
      case 'envelope-invalid':
      case 'kdf-params-invalid':
      case 'kdf-failed':
      case 'payload-invalid':
      case 'current-key-required':
        return 'unavailable'
      case 'confirmation-required':
        return 'confirmation-required'
      case 'current-vault-damaged':
        return 'current-vault-damaged'
      case 'cancelled':
        return generation !== this.lockGeneration ? 'locked' : 'cancelled'
      case 'io-error':
        return 'io-error'
      default:
        return 'io-error'
    }
  }

  private failAuth(error: unknown, generation: number): VaultAuthErrorCode {
    if (
      generation === this.lockGeneration &&
      isVaultError(error) &&
      error.code === 'invalid-password'
    ) {
      this.registerAuthFailure()
    }
    return this.mapAuthError(error, generation)
  }

  private failShell(error: unknown): 'io-error' | 'confirmation-required' | 'current-vault-damaged' {
    if (isVaultError(error)) {
      if (error.code === 'confirmation-required') return 'confirmation-required'
      if (error.code === 'current-vault-damaged') return 'current-vault-damaged'
    }
    return 'io-error'
  }

  // --- status --------------------------------------------------------------

  async getPresence(): Promise<VaultPresence> {
    try {
      const state = await getVaultState(this.dir, { fs: this.fs })
      return { hasPrimary: state.hasPrimary, hasBackup: state.hasBackup }
    } catch {
      return { hasPrimary: false, hasBackup: false }
    }
  }

  async status(): Promise<VaultStatus> {
    const presence = await this.getPresence()
    return {
      exists: presence.hasPrimary,
      hasBackup: presence.hasBackup,
      locked: this.unlocked === null,
      autoLockMs: this.autoLockMs,
      clipboardClearMs: this.clipboardClearMs,
      clipboardWarning: this.clipboardWarning
    }
  }

  // --- shell operations ----------------------------------------------------

  list(queryInput?: unknown): Promise<VaultListResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultListResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const query = normalizeQuery(queryInput)
      if (query === null) return { ok: false, error: 'invalid-input' }
      const needle = query.toLowerCase()
      const entries = state.payload.entries
        .filter((entry) => {
          if (needle.length === 0) return true
          return (
            entry.title.toLowerCase().includes(needle) ||
            entry.username.toLowerCase().includes(needle) ||
            entry.origin.toLowerCase().includes(needle)
          )
        })
        .map((entry) => ({
          id: entry.id,
          title: entry.title,
          username: entry.username,
          origin: entry.origin,
          updatedAt: entry.updatedAt
        }))
        .sort(
          (a, b) =>
            b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title)
        )
      this.touchActivity()
      return { ok: true, entries }
    })
  }

  // --- main-only autofill helpers (phase 6) --------------------------------

  /**
   * Exact canonical-origin lookup for the suggestion overlay. Returns only
   * opaque-in-main entry ids + usernames; never titles, URLs, notes or
   * passwords. Locked vaults return no matches.
   */
  matchesForOrigin(originInput: unknown): Promise<VaultOriginMatchesResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultOriginMatchesResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const origin = canonicalHttpsOrigin(originInput)
      if (!origin || origin !== originInput) return { ok: false, error: 'invalid-input' }
      const matches = state.payload.entries
        .filter((entry) => entry.origin === origin)
        .sort(
          (a, b) =>
            b.updatedAt.localeCompare(a.updatedAt) || a.username.localeCompare(b.username)
        )
        .map((entry) => ({ entryId: entry.id, username: entry.username }))
      this.touchActivity()
      return { ok: true, matches }
    })
  }

  /**
   * Read one entry's username + password for a click-to-fill. The returned
   * Buffer is owned by the caller and zeroized after it has been sent to the
   * tab's main frame.
   */
  readForFill(entryIdInput: unknown): Promise<VaultFillSecretResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultFillSecretResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const entryId = readId(entryIdInput)
      if (entryId === null) return { ok: false, error: 'invalid-input' }
      const entry = state.payload.entries.find((candidate) => candidate.id === entryId)
      if (!entry) return { ok: false, error: 'not-found' }
      this.touchActivity()
      return {
        ok: true,
        username: entry.username,
        password: Buffer.from(entry.password, 'utf8')
      }
    })
  }

  /**
   * Decide Save vs Update vs identical for a captured login:
   *  - same origin + same username + identical password -> identical (no prompt)
   *  - same origin + same username + different password -> update
   *  - no entry with that exact origin + username -> save (another username
   *    for the same origin does not count as a match)
   */
  classifyCapture(
    originInput: unknown,
    usernameInput: unknown,
    passwordInput: unknown
  ): Promise<VaultCaptureClassifyResult> {
    const generation = this.lockGeneration
    // Consume/validate the Buffer synchronously before queueing so a caller
    // zeroizing it after invalidation can never race the queued task.
    const parsed = parseCaptureFields(originInput, usernameInput, passwordInput)
    if (!parsed) return Promise.resolve({ ok: false, error: 'invalid-input' })
    return this.enqueue(async (): Promise<VaultCaptureClassifyResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const sameKey = state.payload.entries.filter(
        (entry) => entry.origin === parsed.origin && entry.username === parsed.username
      )
      this.touchActivity()
      if (sameKey.some((entry) => entry.password === parsed.password)) {
        return { ok: true, decision: 'identical' }
      }
      if (sameKey.length > 0) {
        const newest = sameKey
          .slice()
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
        return { ok: true, decision: 'update', entryId: newest.id }
      }
      return { ok: true, decision: 'save' }
    })
  }

  /**
   * Commit a captured login. Precedence is re-evaluated inside the queue:
   * if an entry already exists for the exact origin + username it is updated
   * (password only, keeping title/URL/notes/timestamps except updatedAt);
   * otherwise a new entry is created (title = host, URL = origin + '/',
   * empty notes). Emits vault:changed after a successful write.
   */
  commitCapture(
    originInput: unknown,
    usernameInput: unknown,
    passwordInput: unknown
  ): Promise<VaultCaptureCommitResult> {
    const generation = this.lockGeneration
    // Read the main-owned Buffer before queueing (same rationale as classify).
    const parsed = parseCaptureFields(originInput, usernameInput, passwordInput)
    if (!parsed) return Promise.resolve({ ok: false, error: 'invalid-input' })
    return this.enqueue(async (): Promise<VaultCaptureCommitResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      // Never-save is also enforced here, at the authoritative write path, so
      // an origin added to the list while the capture prompt was open cannot
      // still be saved.
      if (isOriginNeverSaved(this.getNeverSaveOrigins(), parsed.origin)) {
        return { ok: false, error: 'never-saved' }
      }

      const existing = state.payload.entries
        .filter((entry) => entry.origin === parsed.origin && entry.username === parsed.username)
        .slice()
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]

      const input = existing
        ? {
            id: existing.id,
            title: existing.title,
            url: existing.url,
            username: existing.username,
            password: parsed.password,
            notes: existing.notes
          }
        : {
            title: hostFromOrigin(parsed.origin),
            url: `${parsed.origin}/`,
            username: parsed.username,
            password: parsed.password,
            notes: ''
          }
      const prepared = prepareSave(state.payload, input, this.nowIso(), this.makeId)
      if (!prepared.ok) return { ok: false, error: 'invalid-input' }
      this.touchActivity()
      try {
        await saveVault({
          dir: this.dir,
          key: state.key,
          kdf: state.kdf,
          payload: prepared.payload,
          fs: this.fs,
          now: this.nowDate(),
          // Stop before the atomic replace if the vault locks mid-capture.
          isCancelled: () =>
            generation !== this.lockGeneration || this.unlocked !== state
        })
      } catch (error) {
        if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
        return { ok: false, error: 'io-error' }
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }
      state.payload = prepared.payload
      this.entriesRevision += 1
      this.touchActivity()
      this.emitChanged()
      return { ok: true, action: existing ? 'updated' : 'saved' }
    })
  }

  getForEdit(idInput: unknown): Promise<VaultGetForEditResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultGetForEditResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const id = readId(idInput)
      if (id === null) return { ok: false, error: 'invalid-input' }
      const entry = state.payload.entries.find((candidate) => candidate.id === id)
      if (!entry) return { ok: false, error: 'not-found' }
      this.touchActivity()
      return {
        ok: true,
        entry: {
          id: entry.id,
          title: entry.title,
          url: entry.url,
          username: entry.username,
          notes: entry.notes,
          hasPassword: entry.password.length > 0
        }
      }
    })
  }

  save(input: unknown): Promise<VaultSaveResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultSaveResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const prepared = prepareSave(state.payload, input, this.nowIso(), this.makeId)
      if (!prepared.ok) return prepared
      this.touchActivity()
      try {
        await saveVault({
          dir: this.dir,
          key: state.key,
          kdf: state.kdf,
          payload: prepared.payload,
          fs: this.fs,
          now: this.nowDate(),
          // Stop before the atomic replace if the vault locks mid-save.
          isCancelled: () =>
            generation !== this.lockGeneration || this.unlocked !== state
        })
      } catch (error) {
        if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
        return { ok: false, error: this.failShell(error) }
      }
      // A lock during the write zeroes the key and drops the decrypted state;
      // the write itself already completed atomically, but the caller is told
      // the operation did not succeed in the now-locked session.
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }
      state.payload = prepared.payload
      this.entriesRevision += 1
      this.touchActivity()
      this.emitChanged()
      return { ok: true, id: prepared.id }
    })
  }

  remove(idInput: unknown): Promise<VaultDeleteResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultDeleteResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const id = readId(idInput)
      if (id === null) return { ok: false, error: 'invalid-input' }
      if (!state.payload.entries.some((entry) => entry.id === id)) {
        return { ok: false, error: 'not-found' }
      }
      const nextPayload: VaultPayload = {
        entries: state.payload.entries.filter((entry) => entry.id !== id)
      }
      this.touchActivity()
      try {
        await saveVault({
          dir: this.dir,
          key: state.key,
          kdf: state.kdf,
          payload: nextPayload,
          fs: this.fs,
          now: this.nowDate(),
          // Stop before the atomic replace if the vault locks mid-delete.
          isCancelled: () =>
            generation !== this.lockGeneration || this.unlocked !== state
        })
      } catch (error) {
        if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
        return { ok: false, error: this.failShell(error) }
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }
      state.payload = nextPayload
      this.entriesRevision += 1
      this.touchActivity()
      this.emitChanged()
      return { ok: true }
    })
  }

  /**
   * Delete every saved login. The auth window supplies the master password,
   * and main verifies it against the on-disk primary with the same rate
   * limiting and cancellation semantics as unlock. Before the atomic
   * saveVault({entries: []}) it writes a separate timestamped encrypted copy
   * of the current primary (createDeleteAllBackup); normal saves and backup
   * promotion never overwrite that file, so the deleted logins can be
   * restored with Import encrypted vault. A cancel or lock before the final
   * write aborts without changing the primary and removes the fresh backup.
   */
  removeAll(passwordInput: unknown): Promise<VaultDeleteAllAuthResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultDeleteAllAuthResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      if (this.isThrottled()) return { ok: false, error: 'throttled' }
      const controller = this.beginAuthAbort()
      let openedKey: Buffer | null = null
      try {
        let opened: Awaited<ReturnType<typeof openPrimary>>
        try {
          opened = await openPrimary({
            dir: this.dir,
            password: passwordInput as string,
            fs: this.fs,
            signal: controller.signal
          })
        } catch (error) {
          return { ok: false, error: this.failAuth(error, generation) }
        }
        openedKey = opened.key
        if (generation !== this.lockGeneration || this.unlocked !== state) {
          return { ok: false, error: 'locked' }
        }
        if (controller.signal.aborted) return { ok: false, error: 'cancelled' }
        this.resetAuthRateLimit()

        const deleted = state.payload.entries.length
        if (deleted === 0) {
          this.touchActivity()
          return { ok: true, deleted: 0, backupFileName: null }
        }

        let backup: { path: string; fileName: string }
        try {
          backup = await createDeleteAllBackup({
            dir: this.dir,
            fs: this.fs,
            now: this.nowDate()
          })
        } catch (error) {
          if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
          return { ok: false, error: this.failAuth(error, generation) }
        }
        if (
          generation !== this.lockGeneration ||
          this.unlocked !== state ||
          controller.signal.aborted
        ) {
          try {
            await this.fs.unlink(backup.path)
          } catch {
            // Best effort: the primary was not touched and the copy is still
            // encrypted, so a leftover file can never expose plaintext.
          }
          const error: VaultAuthErrorCode =
            generation !== this.lockGeneration ? 'locked' : 'cancelled'
          return { ok: false, error }
        }

        const nextPayload: VaultPayload = { entries: [] }
        this.touchActivity()
        try {
          await saveVault({
            dir: this.dir,
            key: opened.key,
            kdf: opened.kdf,
            payload: nextPayload,
            fs: this.fs,
            now: this.nowDate(),
            isCancelled: () =>
              generation !== this.lockGeneration ||
              this.unlocked !== state ||
              controller.signal.aborted
          })
        } catch (error) {
          if (isVaultError(error) && error.code === 'cancelled') {
            // The primary was not replaced. Drop the fresh timestamped backup
            // so a cancelled/locked delete-all leaves no stray copy behind.
            try {
              await this.fs.unlink(backup.path)
            } catch {
              // Best effort: the leftover copy is still encrypted.
            }
            return {
              ok: false,
              error: generation !== this.lockGeneration ? 'locked' : 'cancelled'
            }
          }
          if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
          return { ok: false, error: this.failAuth(error, generation) }
        }
        // saveVault returns normally only after the atomic replace completed;
        // a concurrent lock now means the delete committed before the vault
        // locked, never a failed delete with the primary already replaced.
        if (generation !== this.lockGeneration || this.unlocked !== state) {
          return {
            ok: true,
            deleted,
            backupFileName: backup.fileName,
            lockedAfterWrite: true
          }
        }
        state.payload = nextPayload
        this.entriesRevision += 1
        this.touchActivity()
        this.emitChanged()
        return { ok: true, deleted, backupFileName: backup.fileName }
      } finally {
        openedKey?.fill(0)
        this.endAuthAbort(controller)
      }
    })
  }

  generate(input: unknown): Promise<VaultGenerateResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultGenerateResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      let password: string
      try {
        password = generatePassword(input, this.random)
      } catch (error) {
        if (error instanceof GeneratorInputError) return { ok: false, error: 'invalid-input' }
        return { ok: false, error: 'invalid-input' }
      }
      this.touchActivity()
      return { ok: true, password }
    })
  }

  copy(idInput: unknown, fieldInput: unknown): Promise<VaultCopyResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultCopyResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const id = readId(idInput)
      if (id === null) return { ok: false, error: 'invalid-input' }
      if (fieldInput !== 'password' && fieldInput !== 'username') {
        return { ok: false, error: 'invalid-input' }
      }
      const entry = state.payload.entries.find((candidate) => candidate.id === id)
      if (!entry) return { ok: false, error: 'not-found' }
      const secret = fieldInput === 'password' ? entry.password : entry.username
      if (secret.length === 0) return { ok: false, error: 'invalid-input' }
      this.touchActivity()
      // Mark the copy sensitive BEFORE writing any clipboard bytes so the
      // card paste channel is blocked for the entire write (including a card-
      // shaped secret that would otherwise parse while the write is in flight).
      this.copyingSecret = secret
      this.lastCopiedSecret = secret
      let verified: { historyExcluded: boolean; textMatches: boolean }
      try {
        verified = await writeProtectedClipboard(this.clipboard, secret)
      } catch {
        // The write may have landed before the failure. Keep the secret marked
        // sensitive (fail closed) and schedule the normal auto-clear so a
        // partial clipboard copy is still wiped if it matches.
        this.copyingSecret = null
        this.scheduleClipboardClear(secret)
        return { ok: false, error: 'io-error' }
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        // Locked while the clipboard write was in flight: clear it if it is
        // still our secret and keep no timer/pending state. If clearing cannot
        // be confirmed, keep the secret marked sensitive.
        const cleared = await this.clearClipboardTextIfMatches(secret)
        this.copyingSecret = null
        if (cleared) {
          if (this.lastCopiedSecret === secret) this.lastCopiedSecret = null
        } else {
          this.lastCopiedSecret = secret
        }
        return { ok: false, error: 'locked' }
      }
      this.copyingSecret = null
      this.lastCopiedSecret = secret
      this.scheduleClipboardClear(secret)
      this.clipboardWarning = !verified.historyExcluded
      return {
        ok: true,
        clearedInMs: this.clipboardClearMs,
        historyExcluded: verified.historyExcluded
      }
    })
  }

  /**
   * Encrypted export (§4.5): unlocked only. Asks for a save path, then writes
   * a copy of the current encrypted primary envelope (ciphertext only, never
   * decrypted) atomically with the `.lenorevault` extension. Refuses targets
   * inside the vault directory (resolving symlinks/junctions, including under
   * non-existent paths) so an export can never overwrite vault files; fails
   * closed when a path cannot be resolved.
   */
  exportVault(): Promise<VaultExportResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultExportResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      if (!this.pickExportPath) return { ok: false, error: 'unavailable' }
      this.touchActivity()
      let chosen: string | null
      try {
        chosen = await this.pickExportPath(exportDefaultName(this.now()))
      } catch {
        return { ok: false, error: 'unavailable' }
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }
      if (chosen === null) return { ok: true, exported: false }
      if (typeof chosen !== 'string' || chosen.trim().length === 0) {
        return { ok: false, error: 'invalid-input' }
      }
      const target = chosen.toLowerCase().endsWith(EXPORT_EXTENSION)
        ? chosen
        : `${chosen}${EXPORT_EXTENSION}`
      if (await pathInsideDirResolved(target, this.dir)) {
        return { ok: false, error: 'invalid-input' }
      }

      let bytes: Buffer
      try {
        bytes = await readPrimaryBytes(this.dir, { fs: this.fs })
      } catch {
        return { ok: false, error: 'unavailable' }
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }

      let tmpPath: string
      try {
        const suffix = Buffer.from(this.random(6)).toString('hex')
        tmpPath = `${target}.${suffix}.tmp`
      } catch {
        return { ok: false, error: 'io-error' }
      }
      try {
        await this.fs.writeFile(tmpPath, bytes)
        await this.fs.fsyncFile(tmpPath)
        // A lock during the write aborts before the export becomes visible.
        if (generation !== this.lockGeneration || this.unlocked !== state) {
          try {
            await this.fs.unlink(tmpPath)
          } catch {
            // best effort
          }
          return { ok: false, error: 'locked' }
        }
        await this.fs.rename(tmpPath, target)
        await this.fs.fsyncDir(dirname(target))
      } catch {
        try {
          await this.fs.unlink(tmpPath)
        } catch {
          // best effort
        }
        return { ok: false, error: 'io-error' }
      }
      if (generation === this.lockGeneration && this.unlocked === state) this.touchActivity()
      return { ok: true, exported: true, fileName: basename(target) }
    })
  }


  // --- plaintext CSV password import (phase 8) -----------------------------

  /**
   * Pick and parse a password-manager CSV export in main. The chosen file is
   * read once, bounded, and never copied or logged. Parsed rows (including
   * passwords and notes) stay in main memory keyed by an opaque importId; the
   * shell only receives the format label, file name, classification counts
   * and per-row origin/username/status.
   */
  csvPreview(): Promise<VaultCsvPreviewResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultCsvPreviewResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      if (!this.pickCsvPath) return { ok: false, error: 'unavailable' }
      this.touchActivity()
      let chosen: string | null
      try {
        chosen = await this.pickCsvPath()
      } catch {
        return { ok: false, error: 'unavailable' }
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }
      if (chosen === null) return { ok: true, picked: false }
      if (typeof chosen !== 'string' || chosen.trim().length === 0) {
        return { ok: false, error: 'invalid-input' }
      }
      let read: Awaited<ReturnType<VaultFs['readFileBounded']>>
      try {
        read = await this.fs.readFileBounded(chosen, MAX_CSV_BYTES)
      } catch {
        return { ok: false, error: 'io-error' }
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }
      if (read.tooLarge) return { ok: false, error: 'too-large' }
      if (!read.exists || !read.bytes) return { ok: false, error: 'unavailable' }
      const parsed = parsePasswordCsv(read.bytes)
      if (!parsed.ok) return { ok: false, error: parsed.error }
      const decisions = classifyCsvRows(state.payload.entries, parsed.rows, MAX_ENTRIES)
      const counts = countCsvDecisions(decisions, parsed.skippedCount)
      const rows: VaultCsvPreviewRow[] = decisions.map((decision) => ({
        origin: decision.row.origin,
        username: decision.row.username,
        status: decision.kind
      }))
      const importId = this.makeId()
      if (
        typeof importId !== 'string' ||
        importId.length === 0 ||
        countChars(importId) > MAX_ID_CHARS
      ) {
        return { ok: false, error: 'invalid-input' }
      }
      const fileName = basename(chosen)
      this.clearPendingCsv()
      this.pendingCsv = {
        id: importId,
        path: chosen,
        fileName,
        format: parsed.format,
        rows: parsed.rows,
        skippedCount: parsed.skippedCount,
        sha256: sha256Hex(read.bytes),
        vaultRevision: this.entriesRevision
      }
      this.touchActivity()
      return {
        ok: true,
        picked: true,
        importId,
        fileName,
        format: parsed.format,
        counts,
        rows
      }
    })
  }

  /**
   * Apply the pending CSV preview in one atomic saveVault call. Existing
   * entries are kept by default; conflicts are only overwritten when the
   * caller explicitly opts in. saveVault promotes the previous authenticated
   * primary ciphertext to the encrypted backup. A lock invalidates the
   * preview and returns locked without touching the vault.
   */
  csvApply(
    importIdInput: unknown,
    options: { overwriteConflicts?: unknown } = {}
  ): Promise<VaultCsvApplyResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultCsvApplyResult> => {
      const state = this.unlocked
      if (generation !== this.lockGeneration || !state) return { ok: false, error: 'locked' }
      const pending = this.pendingCsv
      if (
        !pending ||
        typeof importIdInput !== 'string' ||
        importIdInput.length === 0 ||
        importIdInput !== pending.id
      ) {
        return { ok: false, error: 'invalid-input' }
      }
      if (pending.vaultRevision !== this.entriesRevision) {
        this.clearPendingCsv()
        return { ok: false, error: 'stale-preview' }
      }
      // The previewed rows are what was shown to the user, so a CSV that was
      // edited, replaced, removed or made unreadable after preview must not
      // silently change the import or fail it: import the previewed rows and
      // report the discrepancy.
      let csvChanged = false
      try {
        const current = await this.fs.readFileBounded(pending.path, MAX_CSV_BYTES)
        csvChanged =
          !current.exists ||
          current.tooLarge ||
          !current.bytes ||
          sha256Hex(current.bytes) !== pending.sha256
      } catch {
        csvChanged = true
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }
      const overwrite = isRecord(options) && options.overwriteConflicts === true
      const decisions = classifyCsvRows(state.payload.entries, pending.rows, MAX_ENTRIES)
      const counts = countCsvDecisions(decisions, pending.skippedCount)
      const nowIso = this.nowIso()
      const nextEntries = state.payload.entries.slice()
      const indexById = new Map<string, number>()
      nextEntries.forEach((entry, index) => indexById.set(entry.id, index))
      const usedIds = new Set(nextEntries.map((entry) => entry.id))
      const batchIndexByKey = new Map<string, number>()
      const updatedExistingIds = new Set<string>()
      let imported = 0

      const allocateId = (): string | null => {
        for (let attempt = 0; attempt < 16; attempt++) {
          const candidate = this.makeId()
          if (
            typeof candidate !== 'string' ||
            candidate.length === 0 ||
            countChars(candidate) > MAX_ID_CHARS
          ) {
            return null
          }
          if (!usedIds.has(candidate)) {
            usedIds.add(candidate)
            return candidate
          }
        }
        return null
      }
      const keyFor = (origin: string, username: string): string =>
        JSON.stringify([origin, username])

      for (const decision of decisions) {
        if (decision.kind === 'new') {
          const id = allocateId()
          if (id === null) return { ok: false, error: 'invalid-input' }
          const created: VaultEntry = {
            id,
            title: decision.row.title,
            url: decision.row.url,
            origin: decision.row.origin,
            username: decision.row.username,
            password: decision.row.password,
            notes: decision.row.notes,
            createdAt: nowIso,
            updatedAt: nowIso
          }
          nextEntries.push(created)
          const index = nextEntries.length - 1
          indexById.set(id, index)
          batchIndexByKey.set(keyFor(created.origin, created.username), index)
          imported++
        } else if (decision.kind === 'conflict' && overwrite) {
          let targetIndex: number | undefined
          if (decision.existingEntryId) {
            targetIndex = indexById.get(decision.existingEntryId)
            if (targetIndex === undefined) continue
          } else {
            targetIndex = batchIndexByKey.get(
              keyFor(decision.row.origin, decision.row.username)
            )
            if (targetIndex === undefined) continue
          }
          const current = nextEntries[targetIndex]
          if (!current || current.password === decision.row.password) continue
          nextEntries[targetIndex] = {
            ...current,
            password: decision.row.password,
            updatedAt: nowIso
          }
          if (decision.existingEntryId) updatedExistingIds.add(decision.existingEntryId)
        }
      }
      const updated = updatedExistingIds.size
      const cleanup: CsvCleanup = {
        id: pending.id,
        path: pending.path,
        fileName: pending.fileName,
        sha256: pending.sha256
      }
      if (imported === 0 && updated === 0) {
        this.clearPendingCsv()
        this.csvCleanup = cleanup
        await this.persistCleanupSidecar(state.key, cleanup)
        if (generation !== this.lockGeneration || this.unlocked !== state) {
          return { ok: false, error: 'locked' }
        }
        this.touchActivity()
        return { ok: true, imported: 0, updated: 0, counts, backupCreated: false, csvChanged }
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return { ok: false, error: 'locked' }
      }
      this.touchActivity()
      // Seal the cleanup sidecar before the write starts. If the vault locks
      // once the final atomic replace is underway the in-memory key is zeroed,
      // but these already-sealed bytes still decrypt under that key on unlock.
      let sealedCleanup: Buffer | null = null
      try {
        sealedCleanup = sealCsvCleanupWithKey(csvCleanupRecord(cleanup), state.key)
      } catch {
        sealedCleanup = null
      }
      // Write a pending commit proof before the vault write. It carries the
      // cleanup token plus the digest of the entries about to be committed, so
      // a crash between the atomic vault replace and the committed sidecar
      // write is resolved on the next unlock: the proof is promoted only when
      // the decrypted vault payload matches the digest, otherwise it is
      // rejected and any prior committed reminder stays untouched.
      let pendingWritten = false
      try {
        const pendingRecord: CsvCleanupRecord = {
          ...csvCleanupRecord(cleanup),
          pendingVaultDigest: csvEntriesDigest(nextEntries)
        }
        const sealedPending = sealCsvCleanupWithKey(pendingRecord, state.key)
        await writeCsvCleanupBytes({
          dir: this.dir,
          bytes: sealedPending,
          fs: this.fs,
          pending: true
        })
        pendingWritten = true
      } catch {
        pendingWritten = false
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        if (pendingWritten) await clearCsvCleanupPending({ dir: this.dir, fs: this.fs })
        return { ok: false, error: 'locked' }
      }
      let saved: { backupPromoted: boolean }
      try {
        saved = await saveVault({
          dir: this.dir,
          key: state.key,
          kdf: state.kdf,
          payload: { entries: nextEntries },
          fs: this.fs,
          now: this.nowDate(),
          // Stop before the final atomic replace if the vault locks mid-import.
          isCancelled: () =>
            generation !== this.lockGeneration || this.unlocked !== state
        })
      } catch (error) {
        if (pendingWritten) await clearCsvCleanupPending({ dir: this.dir, fs: this.fs })
        if (generation !== this.lockGeneration || this.unlocked !== state) {
          return { ok: false, error: 'locked' }
        }
        if (isVaultError(error) && error.code === 'cancelled') {
          return { ok: false, error: 'locked' }
        }
        if (
          isVaultError(error) &&
          (error.code === 'payload-invalid' || error.code === 'envelope-too-large')
        ) {
          return { ok: false, error: 'invalid-input' }
        }
        return { ok: false, error: 'io-error' }
      }
      // saveVault returns normally only after the atomic replace of the primary
      // completed (a lock before it threw `cancelled` above). The import is now
      // committed on disk, so a concurrent lock must be reported as a completed
      // import that also locked the vault, never as a failure.
      const stillUnlocked = generation === this.lockGeneration && this.unlocked === state
      if (stillUnlocked) {
        state.payload = { entries: nextEntries }
        this.entriesRevision += 1
        this.touchActivity()
        this.clearPendingCsv()
        this.csvCleanup = cleanup
      }
      try {
        if (sealedCleanup) {
          await writeCsvCleanupBytes({ dir: this.dir, bytes: sealedCleanup, fs: this.fs })
          await clearCsvCleanupPending({ dir: this.dir, fs: this.fs })
        } else {
          await clearCsvCleanup({ dir: this.dir, fs: this.fs })
        }
      } catch {
        // Keep the pending proof (when one was written) so the next unlock can
        // promote this committed import, but drop the stale committed sidecar
        // so an earlier reminder cannot be mistaken for this import's record.
        await clearCsvCleanupCommitted({ dir: this.dir, fs: this.fs })
      }
      if (generation !== this.lockGeneration || this.unlocked !== state) {
        return {
          ok: true,
          imported,
          updated,
          counts,
          backupCreated: saved.backupPromoted,
          csvChanged,
          lockedAfterWrite: true
        }
      }
      this.emitChanged()
      return {
        ok: true,
        imported,
        updated,
        counts,
        backupCreated: saved.backupPromoted,
        csvChanged
      }
    })
  }

  /**
   * Describe the last imported CSV still awaiting cleanup. Only the opaque
   * import token and base file name leave main; the path never does.
   */
  getCsvCleanup(): Promise<VaultCsvCleanupResult> {
    const cleanup = this.csvCleanup
    if (this.unlocked === null || !cleanup) {
      return Promise.resolve({ ok: true, cleanup: null })
    }
    return Promise.resolve({
      ok: true,
      cleanup: { importId: cleanup.id, fileName: cleanup.fileName }
    })
  }

  /**
   * Discard a pending preview without changing the vault. Lock also clears it.
   * Queued like every other mutation so a cancel during an in-flight apply
   * waits for that apply instead of mutating its pending rows in place.
   */
  csvCancel(importIdInput?: unknown): Promise<VaultCsvCancelResult> {
    return this.enqueue(async (): Promise<VaultCsvCancelResult> => {
      const pending = this.pendingCsv
      if (
        pending &&
        (importIdInput === undefined || importIdInput === null || importIdInput === pending.id)
      ) {
        this.clearPendingCsv()
      }
      return { ok: true }
    })
  }

  /**
   * Delete the exact CSV file picked for the most recent preview/import, and
   * only after explicit confirmation. The shell never supplies a path; the
   * operation is refused when no token matches, when the target is inside
   * the vault directory, or when the file's contents no longer match the
   * SHA-256 captured at preview (so a replaced/edited file is never deleted).
   */
  async csvDelete(importIdInput: unknown, confirmInput: unknown): Promise<VaultCsvDeleteResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultCsvDeleteResult> => {
      const cleanup = this.csvCleanup
      if (
        !cleanup ||
        typeof importIdInput !== 'string' ||
        importIdInput.length === 0 ||
        importIdInput !== cleanup.id
      ) {
        return { ok: false, error: 'invalid-input' }
      }
      if (confirmInput !== true) return { ok: false, error: 'confirmation-required' }

      const stateError = (): 'locked' | 'invalid-input' | null => {
        if (generation !== this.lockGeneration || this.unlocked === null) return 'locked'
        if (this.csvCleanup !== cleanup) return 'invalid-input'
        return null
      }

      // Path, lock state and content hash are checked here; the caller runs
      // this again immediately before unlinking so a swapped file is refused.
      const verifyTarget = async (): Promise<
        | { ok: false; error: 'locked' | 'invalid-input' | 'io-error' | 'file-changed' }
        | { ok: true; gone: boolean }
      > => {
        const blocked = stateError()
        if (blocked) return { ok: false, error: blocked }
        if (await pathInsideDirResolved(cleanup.path, this.dir)) {
          return { ok: false, error: 'invalid-input' }
        }
        const blockedAfterPath = stateError()
        if (blockedAfterPath) return { ok: false, error: blockedAfterPath }
        let current: Awaited<ReturnType<VaultFs['readFileBounded']>>
        try {
          current = await this.fs.readFileBounded(cleanup.path, MAX_CSV_BYTES)
        } catch {
          return { ok: false, error: 'io-error' }
        }
        const blockedAfterRead = stateError()
        if (blockedAfterRead) return { ok: false, error: blockedAfterRead }
        if (!current.exists) return { ok: true, gone: true }
        if (
          current.tooLarge ||
          !current.bytes ||
          sha256Hex(current.bytes) !== cleanup.sha256
        ) {
          return { ok: false, error: 'file-changed' }
        }
        return { ok: true, gone: false }
      }

      const clearGone = async (): Promise<VaultCsvDeleteResult> => {
        this.csvCleanup = null
        await clearCsvCleanup({ dir: this.dir, fs: this.fs })
        return { ok: true, deleted: false }
      }

      const first = await verifyTarget()
      if (!first.ok) return { ok: false, error: first.error }
      if (first.gone) return clearGone()

      // Re-verify immediately before the unlink to close the gap between the
      // hash check and deletion.
      const second = await verifyTarget()
      if (!second.ok) return { ok: false, error: second.error }
      if (second.gone) return clearGone()

      const blocked = stateError()
      if (blocked) return { ok: false, error: blocked }
      try {
        await this.fs.unlink(cleanup.path)
      } catch {
        return { ok: false, error: 'io-error' }
      }
      if (this.csvCleanup === cleanup) this.csvCleanup = null
      await clearCsvCleanup({ dir: this.dir, fs: this.fs })
      return { ok: true, deleted: true, fileName: cleanup.fileName }
    })
  }

  // --- auth operations -----------------------------------------------------

  create(passwordInput: unknown): Promise<VaultAuthResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultAuthResult> => {
      if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
      const controller = this.beginAuthAbort()
      try {
        const kdf = this.kdfFactory()
        const created = await createVault({
          dir: this.dir,
          password: passwordInput as string,
          payload: { entries: [] },
          kdf,
          fs: this.fs,
          now: this.nowDate(),
          signal: controller.signal
        })
        await clearCsvCleanup({ dir: this.dir, fs: this.fs })
        if (generation !== this.lockGeneration) {
          created.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        this.pendingImport = null
        this.csvCleanup = null
        this.adoptUnlocked(created.key, kdf, { entries: [] })
        this.resetAuthRateLimit()
        this.emitChanged()
        return { ok: true }
      } catch (error) {
        return { ok: false, error: this.failAuth(error, generation) }
      } finally {
        this.endAuthAbort(controller)
      }
    })
  }

  unlock(passwordInput: unknown): Promise<VaultAuthResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultAuthResult> => {
      if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
      if (this.isThrottled()) return { ok: false, error: 'throttled' }
      const controller = this.beginAuthAbort()
      try {
        const opened = await openPrimary({
          dir: this.dir,
          password: passwordInput as string,
          fs: this.fs,
          signal: controller.signal
        })
        if (generation !== this.lockGeneration) {
          opened.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        try {
          await reconcileBackupAfterUnlock({
            dir: this.dir,
            key: opened.key,
            kdf: opened.kdf,
            payload: opened.payload,
            fs: this.fs,
            now: this.nowDate()
          })
        } catch (error) {
          opened.key.fill(0)
          return { ok: false, error: this.failAuth(error, generation) }
        }
        if (generation !== this.lockGeneration) {
          opened.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        const loadedCleanup = await loadCsvCleanup({
          dir: this.dir,
          key: opened.key,
          fs: this.fs
        })
        const pendingCleanup = await loadCsvCleanup({
          dir: this.dir,
          key: opened.key,
          fs: this.fs,
          pending: true
        })
        if (generation !== this.lockGeneration) {
          opened.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        let resolvedCleanup = loadedCleanup
        if (pendingCleanup) {
          if (
            pendingCleanup.pendingVaultDigest &&
            pendingCleanup.pendingVaultDigest === csvEntriesDigest(opened.payload.entries)
          ) {
            // The import committed its vault write but crashed or failed before
            // the committed sidecar landed: promote the proof and persist the
            // committed sidecar under the current key.
            resolvedCleanup = pendingCleanup
            try {
              await saveCsvCleanup({
                dir: this.dir,
                key: opened.key,
                cleanup: csvCleanupRecord(csvCleanupFromRecord(pendingCleanup)),
                fs: this.fs
              })
              await clearCsvCleanupPending({ dir: this.dir, fs: this.fs })
            } catch {
              // Keep the pending proof for a later unlock.
            }
          } else {
            // The pending proof never reached a matching vault commit: reject
            // it and keep any committed reminder.
            await clearCsvCleanupPending({ dir: this.dir, fs: this.fs })
          }
        }
        if (generation !== this.lockGeneration) {
          opened.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        this.pendingImport = null
        this.csvCleanup = resolvedCleanup ? csvCleanupFromRecord(resolvedCleanup) : null
        this.adoptUnlocked(opened.key, opened.kdf, opened.payload)
        this.resetAuthRateLimit()
        this.emitChanged()
        return { ok: true }
      } catch (error) {
        return { ok: false, error: this.failAuth(error, generation) }
      } finally {
        this.endAuthAbort(controller)
      }
    })
  }

  changeMaster(currentInput: unknown, nextInput: unknown): Promise<VaultAuthResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultAuthResult> => {
      if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
      if (this.isThrottled()) return { ok: false, error: 'throttled' }
      const controller = this.beginAuthAbort()
      try {
        const kdf = this.kdfFactory()
        const changed = await changeMasterPassword({
          dir: this.dir,
          currentPassword: currentInput as string,
          nextPassword: nextInput as string,
          kdf,
          fs: this.fs,
          now: this.nowDate(),
          signal: controller.signal
        })
        if (generation !== this.lockGeneration) {
          changed.key.fill(0)
          await clearCsvCleanup({ dir: this.dir, fs: this.fs })
          return { ok: false, error: 'locked' }
        }
        let payload: VaultPayload
        let effectiveKdf: KdfSpec
        try {
          const opened = openEnvelopeWithKey(changed.envelopeBytes, changed.key)
          payload = opened.payload
          effectiveKdf = opened.kdf
        } catch (error) {
          changed.key.fill(0)
          return { ok: false, error: this.failAuth(error, generation) }
        }
        const cleanup = this.csvCleanup
        await this.persistCleanupSidecar(changed.key, cleanup)
        if (generation !== this.lockGeneration) {
          changed.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        this.pendingImport = null
        this.adoptUnlocked(changed.key, effectiveKdf, payload)
        this.csvCleanup = cleanup
        this.resetAuthRateLimit()
        this.emitChanged()
        return { ok: true }
      } catch (error) {
        return { ok: false, error: this.failAuth(error, generation) }
      } finally {
        this.endAuthAbort(controller)
      }
    })
  }

  restoreBackup(passwordInput: unknown): Promise<VaultAuthResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultAuthResult> => {
      if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
      if (this.isThrottled()) return { ok: false, error: 'throttled' }
      const controller = this.beginAuthAbort()
      try {
        const restored = await restoreFromBackup({
          dir: this.dir,
          password: passwordInput as string,
          fs: this.fs,
          signal: controller.signal
        })
        if (generation !== this.lockGeneration) {
          restored.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        let kdf: KdfSpec
        try {
          kdf = parseEnvelope(restored.envelopeBytes).kdf
        } catch (error) {
          restored.key.fill(0)
          return { ok: false, error: this.failAuth(error, generation) }
        }
        const cleanup = this.csvCleanup
        let restoredCleanup: CsvCleanup | null
        if (cleanup) {
          await this.persistCleanupSidecar(restored.key, cleanup)
          restoredCleanup = cleanup
        } else {
          const record = await loadCsvCleanup({
            dir: this.dir,
            key: restored.key,
            fs: this.fs
          })
          restoredCleanup = record ? csvCleanupFromRecord(record) : null
          if (!restoredCleanup) {
            await clearCsvCleanup({ dir: this.dir, fs: this.fs })
          } else {
            await clearCsvCleanupPending({ dir: this.dir, fs: this.fs })
          }
        }
        if (generation !== this.lockGeneration) {
          restored.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        this.pendingImport = null
        this.adoptUnlocked(restored.key, kdf, restored.payload)
        this.csvCleanup = restoredCleanup
        this.resetAuthRateLimit()
        this.emitChanged()
        return { ok: true }
      } catch (error) {
        return { ok: false, error: this.failAuth(error, generation) }
      } finally {
        this.endAuthAbort(controller)
      }
    })
  }

  async pickImportFile(): Promise<VaultImportPickResult> {
    this.pendingImport = null
    if (!this.pickImportPath) return { ok: false, error: 'unavailable' }
    let chosen: string | null
    try {
      chosen = await this.pickImportPath()
    } catch {
      return { ok: false, error: 'unavailable' }
    }
    if (!chosen) return { ok: true, picked: false }
    let read: Awaited<ReturnType<VaultFs['readFileBounded']>>
    try {
      read = await this.fs.readFileBounded(chosen, MAX_ENVELOPE_BYTES)
    } catch {
      return { ok: false, error: 'io-error' }
    }
    if (!read.exists || !read.bytes || read.tooLarge || read.bytes.byteLength === 0) {
      return { ok: false, error: 'unavailable' }
    }
    const fileName = basename(chosen)
    this.pendingImport = { fileName, bytes: read.bytes }
    return { ok: true, picked: true, fileName }
  }

  importFile(
    passwordInput: unknown,
    options: { confirmReplace?: unknown; allowDamagedCurrent?: unknown } = {}
  ): Promise<VaultAuthResult> {
    const generation = this.lockGeneration
    return this.enqueue(async (): Promise<VaultAuthResult> => {
      if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }
      const pending = this.pendingImport
      if (!pending) return { ok: false, error: 'unavailable' }
      if (this.isThrottled()) return { ok: false, error: 'throttled' }
      const controller = this.beginAuthAbort()
      try {
        let presence: VaultPresence
        try {
          const state = await getVaultState(this.dir, { fs: this.fs })
          presence = { hasPrimary: state.hasPrimary, hasBackup: state.hasBackup }
        } catch (error) {
          return { ok: false, error: this.mapAuthError(error, generation) }
        }
        if (generation !== this.lockGeneration) return { ok: false, error: 'locked' }

        let replace:
          | { confirmed: boolean; currentKey?: Buffer; allowDamagedCurrent?: boolean }
          | undefined
        if (presence.hasPrimary || presence.hasBackup) {
          // Importing over an existing unlocked vault authenticates it with its
          // own key and requires explicit confirmation. When the vault is
          // locked, main cannot authenticate the primary at all (it may be
          // damaged or the master password may be lost): the imported vault may
          // still replace it, but only after the user explicitly confirms the
          // damaged-current path, and the store keeps timestamped copies of
          // both the existing primary and the backup before replacing anything.
          const current = this.unlocked
          const unlocked = generation === this.lockGeneration && current !== null
          if (!unlocked) {
            if (options.allowDamagedCurrent !== true) {
              return { ok: false, error: 'current-vault-damaged' }
            }
            if (options.confirmReplace !== true) {
              return { ok: false, error: 'confirmation-required' }
            }
            replace = { confirmed: true, allowDamagedCurrent: true }
          } else {
            if (options.confirmReplace !== true) {
              return { ok: false, error: 'confirmation-required' }
            }
            replace = {
              confirmed: true,
              currentKey: current.key,
              allowDamagedCurrent: options.allowDamagedCurrent === true
            }
          }
        }

        const imported = await importVault({
          dir: this.dir,
          importedBytes: pending.bytes,
          password: passwordInput as string,
          replace,
          fs: this.fs,
          now: this.nowDate(),
          signal: controller.signal
        })
        await clearCsvCleanup({ dir: this.dir, fs: this.fs })
        if (generation !== this.lockGeneration) {
          imported.key.fill(0)
          return { ok: false, error: 'locked' }
        }
        let kdf: KdfSpec
        try {
          kdf = parseEnvelope(imported.envelopeBytes).kdf
        } catch (error) {
          imported.key.fill(0)
          return { ok: false, error: this.failAuth(error, generation) }
        }
        this.pendingImport = null
        this.csvCleanup = null
        this.adoptUnlocked(imported.key, kdf, imported.payload)
        this.resetAuthRateLimit()
        this.emitChanged()
        return { ok: true }
      } catch (error) {
        return { ok: false, error: this.failAuth(error, generation) }
      } finally {
        this.endAuthAbort(controller)
      }
    })
  }
}

export function createVaultManager(options: VaultManagerOptions): VaultManager {
  return new VaultManager(options)
}
