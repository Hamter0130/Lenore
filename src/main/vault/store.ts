// Atomic vault storage core. Files live in one directory:
//   vault.json         primary encrypted envelope
//   vault.bak.json     previous authenticated encrypted generation
//   vault.csv-cleanup  encrypted main-only last-import cleanup record
//   vault.csv-cleanup.pending  encrypted commit proof for an in-flight CSV import
//   *.tmp              only during an atomic replace (ciphertext only)
//
// Every multi-step write is ordered so an interruption at ANY step leaves a
// decryptable primary or backup. The filesystem is injectable so tests can
// interrupt each step without touching real user data.

import { promises as nodeFs } from 'node:fs'
import { basename, join } from 'node:path'
import { VaultError, asIoError, isVaultError } from './errors.ts'
import {
  MAX_CSV_CLEANUP_FILE_BYTES,
  MAX_ENVELOPE_BYTES,
  validateExistingPassword,
  validateNewPassword,
  validateVaultPayload,
  passwordToBuffer,
  type CsvCleanupRecord,
  type KdfSpec,
  type VaultEnvelope,
  type VaultPayload
} from './limits.ts'
import {
  openCsvCleanupWithKey,
  openEnvelope,
  openEnvelopeWithKey,
  sealCsvCleanupWithKey,
  sealPayload,
  sealPayloadWithKey
} from './crypto.ts'
import { createDefaultArgon2idSpec } from './kdf.ts'

export const PRIMARY_FILE = 'vault.json'
export const BACKUP_FILE = 'vault.bak.json'
export const PRIMARY_TMP_FILE = 'vault.json.tmp'
export const BACKUP_TMP_FILE = 'vault.bak.json.tmp'
export const CSV_CLEANUP_FILE = 'vault.csv-cleanup'
export const CSV_CLEANUP_TMP_FILE = 'vault.csv-cleanup.tmp'
export const CSV_CLEANUP_PENDING_FILE = 'vault.csv-cleanup.pending'
export const CSV_CLEANUP_PENDING_TMP_FILE = 'vault.csv-cleanup.pending.tmp'

export interface VaultState {
  hasPrimary: boolean
  hasBackup: boolean
}

export interface BoundedRead {
  exists: boolean
  tooLarge: boolean
  bytes: Buffer | null
}

/**
 * Minimal filesystem surface used by the store. Tests wrap the real
 * implementation to inject failures after/before any operation.
 */
export interface VaultFs {
  ensureDir(dir: string): Promise<void>
  pathExists(path: string): Promise<boolean>
  readFileBounded(path: string, maxBytes: number): Promise<BoundedRead>
  /** Raw byte copy without loading the file into memory (for oversized damaged primaries). */
  copyFile(from: string, to: string): Promise<void>
  writeFile(path: string, bytes: Uint8Array): Promise<void>
  fsyncFile(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  fsyncDir(dir: string): Promise<void>
  unlink(path: string): Promise<void>
}

function errnoOf(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code ?? '')
    : ''
}

export const nodeVaultFs: VaultFs = {
  async ensureDir(dir) {
    await nodeFs.mkdir(dir, { recursive: true })
  },
  async pathExists(path) {
    try {
      await nodeFs.stat(path)
      return true
    } catch (error) {
      if (errnoOf(error) === 'ENOENT') return false
      throw asIoError(error)
    }
  },
  async readFileBounded(path, maxBytes) {
    let handle: Awaited<ReturnType<typeof nodeFs.open>> | null = null
    try {
      handle = await nodeFs.open(path, 'r')
      const info = await handle.stat()
      if (info.size > maxBytes) return { exists: true, tooLarge: true, bytes: null }
      const data = await handle.readFile()
      if (data.byteLength > maxBytes) return { exists: true, tooLarge: true, bytes: null }
      return { exists: true, tooLarge: false, bytes: data }
    } catch (error) {
      if (errnoOf(error) === 'ENOENT') return { exists: false, tooLarge: false, bytes: null }
      throw asIoError(error)
    } finally {
      try {
        await handle?.close()
      } catch {
        // ignore close failure
      }
    }
  },
  async copyFile(from, to) {
    try {
      await nodeFs.copyFile(from, to)
    } catch (error) {
      throw asIoError(error)
    }
  },
  async writeFile(path, bytes) {
    let handle: Awaited<ReturnType<typeof nodeFs.open>> | null = null
    try {
      // POSIX hygiene only; Windows ignores file modes and relies on
      // per-user profile ACLs plus encryption (design §4.7).
      handle = await nodeFs.open(path, 'w', 0o600)
      await handle.writeFile(bytes)
    } catch (error) {
      throw asIoError(error)
    } finally {
      try {
        await handle?.close()
      } catch {
        // ignore close failure
      }
    }
  },
  async fsyncFile(path) {
    let handle: Awaited<ReturnType<typeof nodeFs.open>> | null = null
    try {
      handle = await nodeFs.open(path, 'r+')
      await handle.sync()
    } catch (error) {
      throw asIoError(error)
    } finally {
      try {
        await handle?.close()
      } catch {
        // ignore close failure
      }
    }
  },
  async rename(from, to) {
    try {
      await nodeFs.rename(from, to)
    } catch (error) {
      throw asIoError(error)
    }
  },
  async fsyncDir(dir) {
    // Best effort: directory fsync is not available on Windows. Never fail a
    // committed write because the platform cannot fsync a directory handle.
    if (process.platform === 'win32') return
    let handle: Awaited<ReturnType<typeof nodeFs.open>> | null = null
    try {
      handle = await nodeFs.open(dir, 'r')
      await handle.sync()
    } catch {
      // best effort
    } finally {
      try {
        await handle?.close()
      } catch {
        // best effort
      }
    }
  },
  async unlink(path) {
    try {
      await nodeFs.unlink(path)
    } catch (error) {
      if (errnoOf(error) === 'ENOENT') return
      throw asIoError(error)
    }
  }
}

export interface StoreOptions {
  fs?: VaultFs
}

function resolveFs(options?: StoreOptions): VaultFs {
  return options?.fs ?? nodeVaultFs
}

export function vaultDirFor(userDataPath: string): string {
  return join(userDataPath, 'lenore-data', 'vault')
}

export function vaultPaths(dir: string): {
  primary: string
  backup: string
  primaryTmp: string
  backupTmp: string
  csvCleanup: string
  csvCleanupTmp: string
  csvCleanupPending: string
  csvCleanupPendingTmp: string
} {
  return {
    primary: join(dir, PRIMARY_FILE),
    backup: join(dir, BACKUP_FILE),
    primaryTmp: join(dir, PRIMARY_TMP_FILE),
    backupTmp: join(dir, BACKUP_TMP_FILE),
    csvCleanup: join(dir, CSV_CLEANUP_FILE),
    csvCleanupTmp: join(dir, CSV_CLEANUP_TMP_FILE),
    csvCleanupPending: join(dir, CSV_CLEANUP_PENDING_FILE),
    csvCleanupPendingTmp: join(dir, CSV_CLEANUP_PENDING_TMP_FILE)
  }
}

async function readBounded(
  fs: VaultFs,
  path: string,
  missingCode: 'vault-missing' | 'backup-missing'
): Promise<Buffer> {
  let result: BoundedRead
  try {
    result = await fs.readFileBounded(path, MAX_ENVELOPE_BYTES)
  } catch (error) {
    if (isVaultError(error)) throw error
    throw asIoError(error)
  }
  if (!result.exists || !result.bytes) {
    if (result.tooLarge) throw new VaultError('envelope-too-large')
    throw new VaultError(missingCode)
  }
  if (result.tooLarge) throw new VaultError('envelope-too-large')
  if (result.bytes.byteLength > MAX_ENVELOPE_BYTES) {
    throw new VaultError('envelope-too-large')
  }
  return result.bytes
}

export async function getVaultState(dir: string, options: StoreOptions = {}): Promise<VaultState> {
  const fs = resolveFs(options)
  const paths = vaultPaths(dir)
  let hasPrimary: boolean
  let hasBackup: boolean
  try {
    hasPrimary = await fs.pathExists(paths.primary)
    hasBackup = await fs.pathExists(paths.backup)
  } catch (error) {
    if (isVaultError(error)) throw error
    throw asIoError(error)
  }
  return { hasPrimary, hasBackup }
}

async function writeTmpAndSync(fs: VaultFs, path: string, bytes: Uint8Array): Promise<void> {
  await fs.writeFile(path, bytes)
  await fs.fsyncFile(path)
}

async function atomicReplace(
  fs: VaultFs,
  dir: string,
  tmpPath: string,
  targetPath: string,
  bytes: Uint8Array
): Promise<void> {
  await writeTmpAndSync(fs, tmpPath, bytes)
  await fs.rename(tmpPath, targetPath)
  await fs.fsyncDir(dir)
}

/**
 * Replace the backup with bytes that already passed full authentication.
 * Old backup stays intact until the rename; a crash before it leaves one valid
 * backup, a crash after it leaves the new authenticated backup.
 */
async function replaceBackupWithAuthenticated(
  fs: VaultFs,
  dir: string,
  authenticatedBytes: Uint8Array
): Promise<void> {
  const paths = vaultPaths(dir)
  await writeTmpAndSync(fs, paths.backupTmp, authenticatedBytes)
  await fs.rename(paths.backupTmp, paths.backup)
  await fs.fsyncDir(dir)
}

/**
 * Copy raw bytes (of any size) to a new timestamped file via tmp -> fsync ->
 * rename -> fsync dir. A failure aborts the caller before the source or
 * primary is replaced; the best-effort unlink only removes our temp file.
 */
async function atomicCopyRaw(
  fs: VaultFs,
  dir: string,
  sourcePath: string,
  targetPath: string
): Promise<void> {
  const tmpPath = `${targetPath}.tmp`
  try {
    await fs.copyFile(sourcePath, tmpPath)
    await fs.fsyncFile(tmpPath)
    await fs.rename(tmpPath, targetPath)
    await fs.fsyncDir(dir)
  } catch (error) {
    try {
      await fs.unlink(tmpPath)
    } catch {
      // best effort; the import is aborted regardless
    }
    throw isVaultError(error) ? error : asIoError(error)
  }
}

/** Read a bounded envelope file from the vault directory. */
export async function readPrimaryBytes(
  dir: string,
  options: StoreOptions = {}
): Promise<Buffer> {
  return readBounded(resolveFs(options), vaultPaths(dir).primary, 'vault-missing')
}

export async function readBackupBytes(
  dir: string,
  options: StoreOptions = {}
): Promise<Buffer> {
  return readBounded(resolveFs(options), vaultPaths(dir).backup, 'backup-missing')
}

export interface SaveCsvCleanupOptions extends StoreOptions {
  dir: string
  /** Unlocked vault key; the sidecar is encrypted with it and never plaintext. */
  key: Buffer
  cleanup: CsvCleanupRecord
}

/**
 * Atomically persist the main-only cleanup record (opaque import id, CSV
 * path, base file name) encrypted under the unlocked vault key. A failure
 * leaves the previous sidecar intact and removes only our temp file.
 */
export async function saveCsvCleanup(options: SaveCsvCleanupOptions): Promise<void> {
  const bytes = sealCsvCleanupWithKey(options.cleanup, options.key)
  await writeCsvCleanupBytes({ dir: options.dir, bytes, fs: resolveFs(options) })
}

/**
 * Atomically persist cleanup sidecar bytes that were already sealed with the
 * vault key. Used when the key may be zeroed by a concurrent lock before the
 * write reaches disk (the sealed bytes stay decryptable under that key).
 */
export async function writeCsvCleanupBytes(options: {
  dir: string
  bytes: Uint8Array
  fs?: VaultFs
  /** Write the temporary pending commit-proof sidecar instead of the committed one. */
  pending?: boolean
}): Promise<void> {
  const fs = resolveFs(options)
  const paths = vaultPaths(options.dir)
  const tmpPath = options.pending === true ? paths.csvCleanupPendingTmp : paths.csvCleanupTmp
  const targetPath = options.pending === true ? paths.csvCleanupPending : paths.csvCleanup
  try {
    await fs.ensureDir(options.dir)
  } catch (error) {
    throw asIoError(error)
  }
  try {
    await writeTmpAndSync(fs, tmpPath, options.bytes)
    await fs.rename(tmpPath, targetPath)
    await fs.fsyncDir(options.dir)
  } catch (error) {
    try {
      await fs.unlink(tmpPath)
    } catch {
      // best effort; the failed write did not replace any prior sidecar
    }
    throw isVaultError(error) ? error : asIoError(error)
  }
}

/**
 * Read and authenticate the cleanup sidecar. Missing, oversized, tampered or
 * wrong-key records return null so a damaged sidecar can never block unlock.
 */
export async function loadCsvCleanup(options: {
  dir: string
  key: Buffer
  fs?: VaultFs
  /** Read the pending commit-proof sidecar instead of the committed one. */
  pending?: boolean
}): Promise<CsvCleanupRecord | null> {
  const fs = options.fs ?? nodeVaultFs
  const paths = vaultPaths(options.dir)
  const path = options.pending === true ? paths.csvCleanupPending : paths.csvCleanup
  let read: BoundedRead
  try {
    read = await fs.readFileBounded(path, MAX_CSV_CLEANUP_FILE_BYTES)
  } catch {
    return null
  }
  if (!read.exists || read.tooLarge || !read.bytes) return null
  if (read.bytes.byteLength > MAX_CSV_CLEANUP_FILE_BYTES) return null
  try {
    return openCsvCleanupWithKey(read.bytes, options.key)
  } catch {
    return null
  }
}

async function unlinkBestEffort(fs: VaultFs, path: string): Promise<void> {
  try {
    await fs.unlink(path)
  } catch {
    // best effort
  }
}

/** Best-effort removal of the committed cleanup sidecar and its temp file. */
export async function clearCsvCleanupCommitted(options: {
  dir: string
  fs?: VaultFs
}): Promise<void> {
  const fs = options.fs ?? nodeVaultFs
  const paths = vaultPaths(options.dir)
  await unlinkBestEffort(fs, paths.csvCleanup)
  await unlinkBestEffort(fs, paths.csvCleanupTmp)
}

/** Best-effort removal of the pending commit proof and its temp file. */
export async function clearCsvCleanupPending(options: {
  dir: string
  fs?: VaultFs
}): Promise<void> {
  const fs = options.fs ?? nodeVaultFs
  const paths = vaultPaths(options.dir)
  await unlinkBestEffort(fs, paths.csvCleanupPending)
  await unlinkBestEffort(fs, paths.csvCleanupPendingTmp)
}

/** Best-effort removal of both cleanup sidecars and any interrupted temp files. */
export async function clearCsvCleanup(options: { dir: string; fs?: VaultFs }): Promise<void> {
  const fs = options.fs ?? nodeVaultFs
  const paths = vaultPaths(options.dir)
  await unlinkBestEffort(fs, paths.csvCleanup)
  await unlinkBestEffort(fs, paths.csvCleanupTmp)
  await unlinkBestEffort(fs, paths.csvCleanupPending)
  await unlinkBestEffort(fs, paths.csvCleanupPendingTmp)
}

export interface CreateVaultOptions extends StoreOptions {
  dir: string
  password: string
  payload: VaultPayload
  kdf?: KdfSpec
  now?: Date
  signal?: AbortSignal
}

/**
 * Create a brand-new vault. Refuses with `vault-present` if either primary or
 * backup exists, even if the primary is missing or corrupt (no silent
 * overwrite of a backup).
 */
export async function createVault(
  options: CreateVaultOptions
): Promise<{ key: Buffer; envelopeBytes: Buffer }> {
  const fs = resolveFs(options)
  validateNewPassword(options.password)
  validateVaultPayload(options.payload)
  const state = await getVaultState(options.dir, { fs })
  if (state.hasPrimary || state.hasBackup) throw new VaultError('vault-present')

  try {
    await fs.ensureDir(options.dir)
  } catch (error) {
    throw asIoError(error)
  }

  const passwordBytes = passwordToBuffer(options.password)
  let derived: { key: Buffer; envelopeBytes: Buffer } | null = null
  try {
    const sealed = await sealPayload(options.payload, passwordBytes, {
      kdf: options.kdf,
      now: options.now,
      signal: options.signal
    })
    derived = { key: sealed.key, envelopeBytes: sealed.envelopeBytes }
  } catch (error) {
    if (isVaultError(error)) throw error
    throw asIoError(error)
  } finally {
    passwordBytes.fill(0)
  }

  const paths = vaultPaths(options.dir)
  try {
    // Re-check right before committing so a concurrently appearing backup is
    // never overwritten by a fresh create.
    const recheck = await getVaultState(options.dir, { fs })
    if (recheck.hasPrimary || recheck.hasBackup) throw new VaultError('vault-present')
    await atomicReplace(fs, options.dir, paths.primaryTmp, paths.primary, derived.envelopeBytes)
    return derived
  } catch (error) {
    derived.key.fill(0)
    if (isVaultError(error)) throw error
    throw asIoError(error)
  }
}

export interface OpenVaultOptions {
  raw: Uint8Array
  password: string
  signal?: AbortSignal
}

/** Validate limits, derive asynchronously and authenticate a raw envelope. */
export async function openVault(options: OpenVaultOptions): Promise<{
  key: Buffer
  payload: VaultPayload
  envelope: VaultEnvelope
  kdf: KdfSpec
}> {
  const password = validateExistingPassword(options.password)
  const passwordBytes = passwordToBuffer(password)
  try {
    const opened = await openEnvelope(options.raw, passwordBytes, { signal: options.signal })
    return opened
  } catch (error) {
    if (isVaultError(error)) throw error
    throw asIoError(error)
  } finally {
    passwordBytes.fill(0)
  }
}

export async function openPrimary(
  options: Omit<OpenVaultOptions, 'raw'> & { dir: string; fs?: VaultFs }
): Promise<{
  key: Buffer
  payload: VaultPayload
  envelope: VaultEnvelope
  kdf: KdfSpec
  raw: Buffer
}> {
  const fs = resolveFs(options)
  const raw = await readPrimaryBytes(options.dir, { fs })
  const opened = await openVault({ raw, password: options.password, signal: options.signal })
  return { ...opened, raw }
}

export async function openBackup(
  options: Omit<OpenVaultOptions, 'raw'> & { dir: string; fs?: VaultFs }
): Promise<{
  key: Buffer
  payload: VaultPayload
  envelope: VaultEnvelope
  kdf: KdfSpec
  raw: Buffer
}> {
  const fs = resolveFs(options)
  const raw = await readBackupBytes(options.dir, { fs })
  const opened = await openVault({ raw, password: options.password, signal: options.signal })
  return { ...opened, raw }
}

export interface SaveVaultOptions extends StoreOptions {
  dir: string
  /** Current unlocked vault key; used only to authenticate the current primary. */
  key: Buffer
  payload: VaultPayload
  /** KDF header to keep in the envelope (salt/params). Usually from openVault. */
  kdf: KdfSpec
  now?: Date
  /**
   * Optional cancellation predicate checked before the final atomic rename (and
   * at earlier write checkpoints). When true, the temp file is removed and a
   * `cancelled` VaultError is thrown without replacing the primary or backup.
   */
  isCancelled?: () => boolean
}

/**
 * Save/edit/delete write path (§4.1):
 *  1. encrypt new payload in memory with a fresh nonce
 *  2. write vault.json.tmp + fsync
 *  3. authenticate current on-disk primary; if it authenticates, atomically
 *     promote those exact bytes to vault.bak.json (else leave backup untouched)
 *  4. rename vault.json.tmp over vault.json + best-effort fsync dir
 */
export async function saveVault(
  options: SaveVaultOptions
): Promise<{ envelopeBytes: Buffer; backupPromoted: boolean }> {
  const fs = resolveFs(options)
  const validated = validateVaultPayload(options.payload)
  const envelopeBytes = sealPayloadWithKey(validated, options.key, options.kdf, {
    now: options.now
  })
  const paths = vaultPaths(options.dir)
  const cancelIfRequested = async (): Promise<void> => {
    if (options.isCancelled?.() !== true) return
    try {
      await fs.unlink(paths.primaryTmp)
    } catch {
      // best effort; the primary was not replaced
    }
    throw new VaultError('cancelled', 'lock')
  }
  await cancelIfRequested()
  try {
    await fs.ensureDir(options.dir)
  } catch (error) {
    throw asIoError(error)
  }

  try {
    await writeTmpAndSync(fs, paths.primaryTmp, envelopeBytes)
    await cancelIfRequested()
  } catch (error) {
    throw isVaultError(error) ? error : asIoError(error)
  }

  await cancelIfRequested()
  let backupPromoted = false
  let backupEligible = false
  let currentBytes: Buffer | null = null
  try {
    const read = await fs.readFileBounded(paths.primary, MAX_ENVELOPE_BYTES)
    if (read.exists && !read.tooLarge && read.bytes) {
      currentBytes = read.bytes
      if (currentBytes.byteLength <= MAX_ENVELOPE_BYTES) backupEligible = true
    }
  } catch (error) {
    // Missing primary is expected; any other I/O error aborts before backup
    // promotion or primary replacement so we never guess about disk state.
    throw asIoError(error)
  }

  await cancelIfRequested()
  if (backupEligible && currentBytes) {
    let authenticated = false
    try {
      const opened = openEnvelopeWithKey(currentBytes, options.key)
      // Payload was validated inside openEnvelopeWithKey; wipe nothing key-related.
      void opened
      authenticated = true
    } catch (error) {
      // Corrupt/unreadable-by-current-key primary: leave existing backup as-is.
      if (isVaultError(error)) authenticated = false
      else throw asIoError(error)
    }
    if (authenticated) {
      await replaceBackupWithAuthenticated(fs, options.dir, currentBytes)
      backupPromoted = true
    }
  }

  try {
    await cancelIfRequested()
    await fs.rename(paths.primaryTmp, paths.primary)
    await fs.fsyncDir(options.dir)
  } catch (error) {
    throw asIoError(error)
  }
  return { envelopeBytes, backupPromoted }
}

/**
 * Change master password (§4.4). The new primary is written and fsynced first;
 * only then is the backup re-created under the new password (fresh nonce,
 * re-authenticated from disk) via atomic rename. At every intermediate point
 * either the old primary/backup or the new primary/backup is valid.
 */
export async function changeMasterPassword(options: {
  dir: string
  currentPassword: string
  nextPassword: string
  fs?: VaultFs
  now?: Date
  kdf?: KdfSpec
  signal?: AbortSignal
}): Promise<{
  key: Buffer
  envelopeBytes: Buffer
  previousExportsUseOldPassword: true
}> {
  const fs = resolveFs(options)
  const current = validateExistingPassword(options.currentPassword)
  validateNewPassword(options.nextPassword)

  const paths = vaultPaths(options.dir)
  const raw = await readPrimaryBytes(options.dir, { fs })

  // Authenticate the current password with the current envelope's own header.
  const currentBytes = passwordToBuffer(current)
  let opened: Awaited<ReturnType<typeof openVault>>
  try {
    opened = await openEnvelope(raw, currentBytes, { signal: options.signal })
  } catch (error) {
    if (isVaultError(error)) throw error
    throw asIoError(error)
  } finally {
    currentBytes.fill(0)
  }
  const currentKey = opened.key
  const payload = opened.payload

  // Derive the new key with a fresh salt (new header) and seal a new primary.
  const nextBytes = passwordToBuffer(options.nextPassword)
  let nextKey: Buffer | null = null
  try {
    const newKdf = options.kdf ?? createDefaultArgon2idSpec()
    const sealed = await sealPayload(payload, nextBytes, {
      kdf: newKdf,
      now: options.now,
      signal: options.signal
    })
    nextKey = sealed.key
    const newEnvelopeBytes = sealed.envelopeBytes

    // Step 1: write and fsync the new primary, then atomically replace primary.
    await atomicReplace(fs, options.dir, paths.primaryTmp, paths.primary, newEnvelopeBytes)

    // Step 2: read back the new primary, authenticate it with the new key,
    // then re-encrypt with a fresh nonce for the backup.
    const onDisk = await readPrimaryBytes(options.dir, { fs })
    const verified = openEnvelopeWithKey(onDisk, nextKey)
    const backupKdf = verified.kdf
    const backupBytes = sealPayloadWithKey(verified.payload, nextKey, backupKdf, {
      now: options.now
    })
    await replaceBackupWithAuthenticated(fs, options.dir, backupBytes)

    return {
      key: nextKey,
      envelopeBytes: newEnvelopeBytes,
      previousExportsUseOldPassword: true
    }
  } catch (error) {
    nextKey?.fill(0)
    if (isVaultError(error)) throw error
    throw asIoError(error)
  } finally {
    currentKey.fill(0)
    nextBytes.fill(0)
  }
}

/**
 * Restore from vault.bak.json (§4.3): authenticate the backup with its own
 * header, and only then write the recovered envelope atomically to vault.json.
 * The unreadable primary is NOT promoted to backup and the backup is untouched.
 */
export async function restoreFromBackup(options: {
  dir: string
  password: string
  fs?: VaultFs
  signal?: AbortSignal
}): Promise<{
  key: Buffer
  envelopeBytes: Buffer
  payload: VaultPayload
}> {
  const fs = resolveFs(options)
  const password = validateExistingPassword(options.password)
  const paths = vaultPaths(options.dir)
  const backupRaw = await readBackupBytes(options.dir, { fs })
  const passwordBytes = passwordToBuffer(password)
  let opened: Awaited<ReturnType<typeof openVault>>
  try {
    opened = await openEnvelope(backupRaw, passwordBytes, { signal: options.signal })
  } catch (error) {
    if (isVaultError(error)) throw error
    throw asIoError(error)
  } finally {
    passwordBytes.fill(0)
  }
  try {
    await atomicReplace(fs, options.dir, paths.primaryTmp, paths.primary, backupRaw)
    return { key: opened.key, envelopeBytes: backupRaw, payload: opened.payload }
  } catch (error) {
    opened.key.fill(0)
    if (isVaultError(error)) throw error
    throw asIoError(error)
  }
}

/**
 * After a successful unlock, make sure an existing backup is a current
 * generation under the unlocked key. This repairs an interrupted master-
 * password change where the new primary was written but the old-password
 * backup was never re-encrypted. The backup is left byte-for-byte untouched
 * when it already opens with the current key; otherwise it is replaced by a
 * fresh-nonce seal of the authenticated payload (never by unauthenticated
 * bytes). A missing backup is not created here.
 */
export async function reconcileBackupAfterUnlock(options: {
  dir: string
  key: Buffer
  kdf: KdfSpec
  payload: VaultPayload
  fs?: VaultFs
  now?: Date
}): Promise<{ backupReplaced: boolean }> {
  const fs = resolveFs(options)
  const paths = vaultPaths(options.dir)
  const validated = validateVaultPayload(options.payload)
  let read: BoundedRead
  try {
    read = await fs.readFileBounded(paths.backup, MAX_ENVELOPE_BYTES)
  } catch (error) {
    throw isVaultError(error) ? error : asIoError(error)
  }
  if (!read.exists) return { backupReplaced: false }

  if (!read.tooLarge && read.bytes && read.bytes.byteLength <= MAX_ENVELOPE_BYTES) {
    try {
      openEnvelopeWithKey(read.bytes, options.key)
      return { backupReplaced: false }
    } catch (error) {
      // Old-password, corrupt, tampered or oversized backups are all stale;
      // fall through and replace them with authenticated bytes under the
      // current unlocked key.
      if (!isVaultError(error)) throw asIoError(error)
    }
  }

  try {
    const backupBytes = sealPayloadWithKey(validated, options.key, options.kdf, {
      now: options.now
    })
    await replaceBackupWithAuthenticated(fs, options.dir, backupBytes)
    return { backupReplaced: true }
  } catch (error) {
    throw isVaultError(error) ? error : asIoError(error)
  }
}

function timestampSlug(date: Date): string {
  return date.toISOString().replace(/[-:.]/g, '')
}

async function uniqueStampedPath(
  fs: VaultFs,
  dir: string,
  clock: Date,
  prefix: string,
  suffix = ''
): Promise<string> {
  const stamp = timestampSlug(clock)
  for (let i = 1; i <= 1000; i++) {
    const name =
      i === 1
        ? `${prefix}-${stamp}${suffix}.json`
        : `${prefix}-${stamp}-${i}${suffix}.json`
    const candidate = join(dir, name)
    let exists: boolean
    try {
      exists = await fs.pathExists(candidate)
    } catch (error) {
      throw asIoError(error)
    }
    if (!exists) return candidate
  }
  throw new VaultError('io-error', 'stamped-name')
}

/**
 * Save a separate timestamped copy of the current encrypted primary before
 * delete-all. Normal saves, backup promotion and unlock reconciliation never
 * touch this file, so deleted logins stay recoverable through the encrypted
 * import path ("Import encrypted vault…", choosing All files) with the same
 * master password. The raw envelope bytes are copied atomically so even a
 * crash mid-copy never leaves a partial backup at the final name.
 */
export async function createDeleteAllBackup(options: {
  dir: string
  fs?: VaultFs
  now?: Date
}): Promise<{ path: string; fileName: string }> {
  const fs = resolveFs(options)
  const paths = vaultPaths(options.dir)
  try {
    await fs.ensureDir(options.dir)
  } catch (error) {
    throw asIoError(error)
  }
  const clock = options.now ?? new Date()
  const target = await uniqueStampedPath(fs, options.dir, clock, 'vault.pre-delete-all')
  await atomicCopyRaw(fs, options.dir, paths.primary, target)
  return { path: target, fileName: basename(target) }
}

export interface ImportVaultOptions {
  dir: string
  importedBytes: Uint8Array
  password: string
  /**
   * Required when any primary or backup already exists. `currentKey` lets main
   * authenticate the current primary with its own key; if omitted or if the
   * primary fails authentication, `allowDamagedCurrent` must be set after the
   * user explicitly confirmed replacing a damaged current vault.
   */
  replace?: {
    confirmed: boolean
    currentKey?: Buffer
    allowDamagedCurrent?: boolean
  }
  fs?: VaultFs
  now?: Date
  signal?: AbortSignal
}

/**
 * Import an encrypted vault envelope (§4.5 + amendment 1).
 *  - Authenticates/validates the imported envelope first; a wrong password or
 *    bad file changes nothing.
 *  - If any vault file exists, requires confirmation and saves a timestamped
 *    copy of the current primary (authenticated with currentKey when it
 *    authenticates; otherwise a copy of the damaged bytes) BEFORE replacing the
 *    primary. When the current vault cannot be authenticated and a backup
 *    exists, a timestamped copy of the backup is kept as well. The backup
 *    itself is never touched, overwritten or deleted by import.
 *  - Writes the imported envelope atomically as the active vault.
 */
export async function importVault(options: ImportVaultOptions): Promise<{
  key: Buffer
  envelopeBytes: Buffer
  payload: VaultPayload
  preImportCopyPath: string | null
  preImportBackupCopyPath: string | null
  currentAuthenticated: boolean | null
}> {
  const fs = resolveFs(options)
  const password = validateExistingPassword(options.password)
  const importedBytes = Buffer.from(options.importedBytes)

  // Validate + authenticate the imported file before touching any vault file.
  const passwordBytes = passwordToBuffer(password)
  let opened: Awaited<ReturnType<typeof openVault>>
  try {
    opened = await openEnvelope(importedBytes, passwordBytes, { signal: options.signal })
  } catch (error) {
    if (isVaultError(error)) throw error
    throw asIoError(error)
  } finally {
    passwordBytes.fill(0)
  }

  try {
    const state = await getVaultState(options.dir, { fs })
    const existing = state.hasPrimary || state.hasBackup

    // If only the backup exists (primary missing/damaged), copying the backup
    // protects the only existing copy even though the backup file itself stays.
    if (existing) {
      if (!options.replace || options.replace.confirmed !== true) {
        throw new VaultError('confirmation-required')
      }
    }

    try {
      await fs.ensureDir(options.dir)
    } catch (error) {
      throw asIoError(error)
    }

    const paths = vaultPaths(options.dir)
    let preImportCopyPath: string | null = null
    let preImportBackupCopyPath: string | null = null
    let currentAuthenticated: boolean | null = null

    if (existing) {
      const clock = options.now ?? new Date()
      // Snapshot whatever represents the current vault BEFORE touching the
      // primary. This is a raw byte copy (not a bounded read), so a damaged or
      // oversized primary is preserved exactly and cannot be replaced without
      // its timestamped copy already in place.
      if (state.hasPrimary) {
        let authenticated = false
        let readable = false
        let read: BoundedRead
        try {
          read = await fs.readFileBounded(paths.primary, MAX_ENVELOPE_BYTES)
        } catch (error) {
          throw isVaultError(error) ? error : asIoError(error)
        }
        if (read.exists && !read.tooLarge && read.bytes && read.bytes.byteLength <= MAX_ENVELOPE_BYTES) {
          readable = true
          if (options.replace?.currentKey) {
            try {
              openEnvelopeWithKey(read.bytes, options.replace.currentKey)
              authenticated = true
            } catch (error) {
              if (isVaultError(error)) authenticated = false
              else throw asIoError(error)
            }
          }
        }
        if (!authenticated) {
          // Distinguish "caller did not supply the unlocked key" from "the
          // primary is damaged/oversized or failed authentication"; either way
          // the caller must explicitly confirm replacing a vault it could not
          // authenticate. `readable` is kept for clarity: an oversized or
          // unreadable primary can never be authenticated here.
          void readable
          if (options.replace?.currentKey) {
            if (options.replace.allowDamagedCurrent !== true) {
              throw new VaultError('current-vault-damaged')
            }
          } else if (options.replace?.allowDamagedCurrent !== true) {
            throw new VaultError('current-key-required')
          }
        }
        currentAuthenticated = authenticated
        preImportCopyPath = await uniqueStampedPath(fs, options.dir, clock, 'vault.pre-import')
        await atomicCopyRaw(fs, options.dir, paths.primary, preImportCopyPath)
        if (state.hasBackup && !authenticated) {
          // An unauthenticated/damaged current vault: preserve a timestamped
          // copy of the only backup as well. The backup file itself stays
          // untouched and is never deleted.
          preImportBackupCopyPath = await uniqueStampedPath(
            fs,
            options.dir,
            clock,
            'vault.pre-import',
            '-backup'
          )
          await atomicCopyRaw(fs, options.dir, paths.backup, preImportBackupCopyPath)
        }
      } else if (state.hasBackup) {
        // Missing primary with an existing backup: copy the backup (the only
        // existing vault copy) before writing the new primary.
        currentAuthenticated = false
        preImportCopyPath = await uniqueStampedPath(fs, options.dir, clock, 'vault.pre-import')
        await atomicCopyRaw(fs, options.dir, paths.backup, preImportCopyPath)
      } else {
        // getVaultState said something exists but both are now gone: abort
        // rather than replacing without a snapshot.
        throw new VaultError('io-error', 'vault-vanished')
      }

      // Replace only the primary. The existing backup is intentionally left
      // untouched by import.
      await atomicReplace(fs, options.dir, paths.primaryTmp, paths.primary, importedBytes)
      return {
        key: opened.key,
        envelopeBytes: importedBytes,
        payload: opened.payload,
        preImportCopyPath,
        preImportBackupCopyPath,
        currentAuthenticated
      }
    }

    // No existing vault (neither primary nor backup).
    await atomicReplace(fs, options.dir, paths.primaryTmp, paths.primary, importedBytes)
    return {
      key: opened.key,
      envelopeBytes: importedBytes,
      payload: opened.payload,
      preImportCopyPath: null,
      preImportBackupCopyPath: null,
      currentAuthenticated: null
    }
  } catch (error) {
    // Any failure means the caller does not receive the key.
    opened.key.fill(0)
    if (isVaultError(error)) throw error
    throw asIoError(error)
  }
}
