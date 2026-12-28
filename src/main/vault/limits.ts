// Vault file format, size/payload limits and strict validation.
// Everything here is pure (no I/O, no KDF calls) so it can run before any key
// derivation or decryption is attempted.

import { VaultError } from './errors.ts'

export const MAX_ENVELOPE_BYTES = 2 * 1024 * 1024
export const MAX_CIPHERTEXT_BYTES = 1_572_864 // ~1.5 MiB
export const SALT_BYTES = 16
export const NONCE_BYTES = 12
export const TAG_BYTES = 16
export const KEY_BYTES = 32

export const MAX_PASSWORD_CHARS = 1024
export const MAX_PASSWORD_UTF8_BYTES = 4096
export const MIN_PASSWORD_CHARS = 12

export const MAX_ENTRIES = 10_000
export const MAX_ID_CHARS = 128
export const MAX_TITLE_CHARS = 256
export const MAX_URL_CHARS = 4096
export const MAX_USERNAME_CHARS = 512
export const MAX_PASSWORD_FIELD_CHARS = 4096
export const MAX_NOTES_CHARS = 10_000
export const MAX_TIMESTAMP_CHARS = 64

export const MAX_CSV_CLEANUP_FILE_BYTES = 32 * 1024
export const MAX_CSV_CLEANUP_FILE_NAME_CHARS = 512
export const MAX_CSV_CLEANUP_PATH_CHARS = 8192

export const ARGON2ID_LIMITS = {
  memoryKiB: { min: 16_384, max: 262_144 },
  timeCost: { min: 1, max: 10 },
  parallelism: { min: 1, max: 4 }
} as const

export const SCRYPT_LIMITS = {
  N: { min: 2 ** 14, max: 2 ** 20 },
  r: { min: 1, max: 16 },
  p: { min: 1, max: 4 }
} as const

/** Memory ceiling passed to Node's `crypto.scrypt` (`maxmem`). */
export const SCRYPT_MAXMEM_BYTES = 256 * 1024 * 1024

/**
 * Working memory OpenSSL/Node require for a scrypt parameter set. The extra
 * `p + 2` blocks matter at the boundary: N=2^18,r=8 needs 268,438,528 bytes,
 * which is 3 KiB over the 256 MiB maxmem even though 128*N*r fits exactly.
 */
export function scryptRequiredMemoryBytes(N: number, r: number, p: number): number {
  return 128 * r * (N + p + 2)
}

/**
 * Whether Node's crypto.scrypt accepts this allowlisted parameter set with
 * `maxmem = SCRYPT_MAXMEM_BYTES`. Besides the memory formula, OpenSSL rejects
 * N >= 2^(16*r) (for r=1 that means N >= 2^16, so N=2^16..2^20 are not
 * derivable even though their memory use is small). Rejecting both here keeps
 * every accepted spec derivable instead of failing later as `kdf-failed`.
 */
export function isValidScryptParams(n: unknown, r: unknown, p: unknown): boolean {
  if (
    typeof n !== 'number' ||
    typeof r !== 'number' ||
    typeof p !== 'number' ||
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p)
  ) {
    return false
  }
  if (n <= 0 || (n & (n - 1)) !== 0) return false
  if (
    n < SCRYPT_LIMITS.N.min ||
    n > SCRYPT_LIMITS.N.max ||
    r < SCRYPT_LIMITS.r.min ||
    r > SCRYPT_LIMITS.r.max ||
    p < SCRYPT_LIMITS.p.min ||
    p > SCRYPT_LIMITS.p.max
  ) {
    return false
  }
  if (scryptRequiredMemoryBytes(n, r, p) > SCRYPT_MAXMEM_BYTES) return false
  if (n >= 2 ** (16 * r)) return false
  return true
}

export interface Argon2idSpec {
  name: 'argon2id'
  memoryKiB: number
  timeCost: number
  parallelism: number
  salt: Buffer
}

export interface ScryptSpec {
  name: 'scrypt'
  N: number
  r: number
  p: number
  salt: Buffer
}

export type KdfSpec = Argon2idSpec | ScryptSpec

export interface Argon2idKdfJson {
  name: 'argon2id'
  memoryKiB: number
  timeCost: number
  parallelism: number
  salt: string
}

export interface ScryptKdfJson {
  name: 'scrypt'
  N: number
  r: number
  p: number
  salt: string
}

export type VaultKdfJson = Argon2idKdfJson | ScryptKdfJson

export interface VaultEnvelope {
  format: 'lenore-vault'
  version: 1
  cipher: 'aes-256-gcm'
  header: string
  kdf: VaultKdfJson
  nonce: string
  tag: string
  ciphertext: string
  updatedAt: string
}

export interface ParsedEnvelope {
  envelope: VaultEnvelope
  kdf: KdfSpec
  nonce: Buffer
  tag: Buffer
  ciphertext: Buffer
  aad: Buffer
}

export interface VaultEntry {
  id: string
  title: string
  url: string
  origin: string
  username: string
  password: string
  notes: string
  createdAt: string
  updatedAt: string
}

export interface VaultPayload {
  entries: VaultEntry[]
}

/**
 * Main-only record of the last imported CSV still awaiting cleanup. It is
 * persisted encrypted with the vault key; the shell only ever receives the
 * opaque importId and fileName, never the path.
 */
export interface CsvCleanupRecord {
  importId: string
  path: string
  fileName: string
  /** SHA-256 hex of the CSV bytes read at preview; delete requires an exact match. */
  sha256: string
  /**
   * Pending-only commit proof: SHA-256 digest of the canonical vault entries
   * written by the in-flight CSV import. Present only in the temporary pending
   * sidecar so a crash between the vault commit and the committed sidecar
   * write can be resolved on unlock. Committed sidecars never carry it.
   */
  pendingVaultDigest?: string
}

const ENVELOPE_KEYS = [
  'format',
  'version',
  'cipher',
  'header',
  'kdf',
  'nonce',
  'tag',
  'ciphertext',
  'updatedAt'
]
const ENTRY_KEYS = [
  'id',
  'title',
  'url',
  'origin',
  'username',
  'password',
  'notes',
  'createdAt',
  'updatedAt'
]

const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const utf8 = new TextDecoder('utf-8', { fatal: true })

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function hasExactKeys(obj: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(obj)
  if (keys.length !== expected.length) return false
  for (const key of expected) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) return false
  }
  return true
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function decodeStrictBase64(
  value: unknown,
  expectedBytes: { exact: number } | { min: number; max: number },
  code: 'envelope-invalid' | 'kdf-params-invalid'
): Buffer {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) {
    throw new VaultError(code, 'base64')
  }
  if (!BASE64_RE.test(value)) throw new VaultError(code, 'base64')
  const buf = Buffer.from(value, 'base64')
  // Reject non-canonical encodings (different padding bits / ignored chars).
  if (buf.toString('base64') !== value) throw new VaultError(code, 'base64')
  if ('exact' in expectedBytes) {
    if (buf.length !== expectedBytes.exact) throw new VaultError(code, 'base64-length')
  } else if (buf.length < expectedBytes.min || buf.length > expectedBytes.max) {
    throw new VaultError(code, 'base64-length')
  }
  return buf
}

/** Canonical header string; it is stored in the envelope and used as GCM AAD. */
export function buildVaultHeader(kdf: VaultKdfJson): string {
  const salt = decodeStrictBase64(kdf.salt, { exact: SALT_BYTES }, 'kdf-params-invalid').toString(
    'base64'
  )
  if (kdf.name === 'argon2id') {
    return `lenore-vault:v1:aes-256-gcm:argon2id:m=${kdf.memoryKiB},t=${kdf.timeCost},p=${kdf.parallelism}:salt=${salt}`
  }
  return `lenore-vault:v1:aes-256-gcm:scrypt:n=${kdf.N},r=${kdf.r},p=${kdf.p}:salt=${salt}`
}

export function kdfJsonFromSpec(spec: KdfSpec): VaultKdfJson {
  const salt = spec.salt.toString('base64')
  if (spec.name === 'argon2id') {
    return {
      name: 'argon2id',
      memoryKiB: spec.memoryKiB,
      timeCost: spec.timeCost,
      parallelism: spec.parallelism,
      salt
    }
  }
  return { name: 'scrypt', N: spec.N, r: spec.r, p: spec.p, salt }
}

export function kdfSpecFromJson(
  kdf: VaultKdfJson,
  validateLimits = true
): KdfSpec {
  const salt = decodeStrictBase64(kdf.salt, { exact: SALT_BYTES }, 'kdf-params-invalid')
  if (kdf.name === 'argon2id') {
    if (
      validateLimits &&
      (!isIntInRange(kdf.memoryKiB, ARGON2ID_LIMITS.memoryKiB.min, ARGON2ID_LIMITS.memoryKiB.max) ||
        !isIntInRange(kdf.timeCost, ARGON2ID_LIMITS.timeCost.min, ARGON2ID_LIMITS.timeCost.max) ||
        !isIntInRange(
          kdf.parallelism,
          ARGON2ID_LIMITS.parallelism.min,
          ARGON2ID_LIMITS.parallelism.max
        ))
    ) {
      throw new VaultError('kdf-params-invalid', 'limits')
    }
    return {
      name: 'argon2id',
      memoryKiB: kdf.memoryKiB,
      timeCost: kdf.timeCost,
      parallelism: kdf.parallelism,
      salt
    }
  }
  if (kdf.name === 'scrypt') {
    if (validateLimits && !isValidScryptParams(kdf.N, kdf.r, kdf.p)) {
      throw new VaultError('kdf-params-invalid', 'limits')
    }
    return { name: 'scrypt', N: kdf.N, r: kdf.r, p: kdf.p, salt }
  }
  throw new VaultError('kdf-params-invalid', 'name')
}

/** Validate a KDF spec before calling the KDF (defence in depth). */
export function assertKdfSpecAllowlisted(spec: KdfSpec): void {
  if (spec.name !== 'argon2id' && spec.name !== 'scrypt') {
    throw new VaultError('kdf-params-invalid', 'name')
  }
  if (spec.salt.length !== SALT_BYTES) {
    throw new VaultError('kdf-params-invalid', 'salt')
  }
  if (spec.name === 'argon2id') {
    if (
      !isIntInRange(spec.memoryKiB, ARGON2ID_LIMITS.memoryKiB.min, ARGON2ID_LIMITS.memoryKiB.max) ||
      !isIntInRange(spec.timeCost, ARGON2ID_LIMITS.timeCost.min, ARGON2ID_LIMITS.timeCost.max) ||
      !isIntInRange(
        spec.parallelism,
        ARGON2ID_LIMITS.parallelism.min,
        ARGON2ID_LIMITS.parallelism.max
      )
    ) {
      throw new VaultError('kdf-params-invalid', 'limits')
    }
    return
  }
  if (!isValidScryptParams(spec.N, spec.r, spec.p)) {
    throw new VaultError('kdf-params-invalid', 'limits')
  }
}

function parseKdfJson(value: unknown): VaultKdfJson {
  if (!isPlainObject(value)) throw new VaultError('kdf-params-invalid', 'shape')
  const name = value.name
  if (name === 'argon2id') {
    if (!hasExactKeys(value, ['name', 'memoryKiB', 'timeCost', 'parallelism', 'salt'])) {
      throw new VaultError('kdf-params-invalid', 'shape')
    }
    if (
      !isIntInRange(value.memoryKiB, ARGON2ID_LIMITS.memoryKiB.min, ARGON2ID_LIMITS.memoryKiB.max) ||
      !isIntInRange(value.timeCost, ARGON2ID_LIMITS.timeCost.min, ARGON2ID_LIMITS.timeCost.max) ||
      !isIntInRange(
        value.parallelism,
        ARGON2ID_LIMITS.parallelism.min,
        ARGON2ID_LIMITS.parallelism.max
      )
    ) {
      throw new VaultError('kdf-params-invalid', 'limits')
    }
    decodeStrictBase64(value.salt, { exact: SALT_BYTES }, 'kdf-params-invalid')
    return {
      name: 'argon2id',
      memoryKiB: value.memoryKiB,
      timeCost: value.timeCost,
      parallelism: value.parallelism,
      salt: value.salt as string
    }
  }
  if (name === 'scrypt') {
    if (!hasExactKeys(value, ['name', 'N', 'r', 'p', 'salt'])) {
      throw new VaultError('kdf-params-invalid', 'shape')
    }
    if (!isValidScryptParams(value.N, value.r, value.p)) {
      throw new VaultError('kdf-params-invalid', 'limits')
    }
    decodeStrictBase64(value.salt, { exact: SALT_BYTES }, 'kdf-params-invalid')
    return {
      name: 'scrypt',
      N: value.N as number,
      r: value.r as number,
      p: value.p as number,
      salt: value.salt as string
    }
  }
  throw new VaultError('kdf-params-invalid', 'name')
}

/**
 * Parse and validate an envelope from raw bytes. Size is checked before JSON
 * parsing and all KDF limits are checked before any KDF call.
 */
export function parseEnvelope(raw: Uint8Array): ParsedEnvelope {
  if (!(raw instanceof Uint8Array)) throw new VaultError('envelope-invalid', 'input')
  if (raw.byteLength > MAX_ENVELOPE_BYTES) throw new VaultError('envelope-too-large')
  if (raw.byteLength === 0) throw new VaultError('envelope-invalid', 'empty')

  let text: string
  try {
    text = utf8.decode(raw)
  } catch {
    throw new VaultError('envelope-invalid', 'utf8')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new VaultError('envelope-invalid', 'json')
  }
  if (!isPlainObject(parsed) || !hasExactKeys(parsed, ENVELOPE_KEYS)) {
    throw new VaultError('envelope-invalid', 'shape')
  }
  if (parsed.format !== 'lenore-vault') throw new VaultError('envelope-invalid', 'format')
  if (parsed.version !== 1) throw new VaultError('envelope-invalid', 'version')
  if (parsed.cipher !== 'aes-256-gcm') throw new VaultError('envelope-invalid', 'cipher')

  if (
    typeof parsed.updatedAt !== 'string' ||
    parsed.updatedAt.length > MAX_TIMESTAMP_CHARS ||
    Number.isNaN(Date.parse(parsed.updatedAt))
  ) {
    throw new VaultError('envelope-invalid', 'updatedAt')
  }

  const kdfJson = parseKdfJson(parsed.kdf)
  const kdf = kdfSpecFromJson(kdfJson, true)
  const expectedHeader = buildVaultHeader(kdfJson)
  if (typeof parsed.header !== 'string' || parsed.header !== expectedHeader) {
    throw new VaultError('envelope-invalid', 'header')
  }

  const nonce = decodeStrictBase64(parsed.nonce, { exact: NONCE_BYTES }, 'envelope-invalid')
  const tag = decodeStrictBase64(parsed.tag, { exact: TAG_BYTES }, 'envelope-invalid')
  let ciphertext: Buffer
  try {
    ciphertext = decodeStrictBase64(
      parsed.ciphertext,
      { min: 1, max: MAX_CIPHERTEXT_BYTES },
      'envelope-invalid'
    )
  } catch (error) {
    if (error instanceof VaultError && error.reason === 'base64-length') {
      throw new VaultError('envelope-too-large', 'ciphertext')
    }
    throw error
  }

  const envelope: VaultEnvelope = {
    format: 'lenore-vault',
    version: 1,
    cipher: 'aes-256-gcm',
    header: expectedHeader,
    kdf: kdfJson,
    nonce: parsed.nonce as string,
    tag: parsed.tag as string,
    ciphertext: parsed.ciphertext as string,
    updatedAt: parsed.updatedAt
  }

  return {
    envelope,
    kdf,
    nonce,
    tag,
    ciphertext,
    aad: Buffer.from(expectedHeader, 'utf8')
  }
}

function checkText(
  value: unknown,
  field: string,
  maxChars: number,
  minChars = 0
): string {
  if (typeof value !== 'string') throw new VaultError('payload-invalid', field)
  // Count Unicode code points so the limit matches "characters".
  let count = 0
  for (const _ of value) {
    count++
    if (count > maxChars) throw new VaultError('payload-invalid', field)
  }
  if (count < minChars) throw new VaultError('payload-invalid', field)
  return value
}

function checkTimestamp(value: unknown, field: string): string {
  const text = checkText(value, field, MAX_TIMESTAMP_CHARS, 1)
  if (Number.isNaN(Date.parse(text))) throw new VaultError('payload-invalid', field)
  return text
}

/** Validate decrypted payload shape, field limits and https-only URLs. */
export function validateVaultPayload(value: unknown): VaultPayload {
  if (!isPlainObject(value) || !hasExactKeys(value, ['entries'])) {
    throw new VaultError('payload-invalid', 'shape')
  }
  const rawEntries = value.entries
  if (!Array.isArray(rawEntries)) throw new VaultError('payload-invalid', 'entries')
  if (rawEntries.length > MAX_ENTRIES) throw new VaultError('payload-invalid', 'entries')

  const seenIds = new Set<string>()
  const entries: VaultEntry[] = []
  for (let i = 0; i < rawEntries.length; i++) {
    const raw = rawEntries[i]
    if (!isPlainObject(raw) || !hasExactKeys(raw, ENTRY_KEYS)) {
      throw new VaultError('payload-invalid', 'entry-shape')
    }
    const id = checkText(raw.id, 'id', MAX_ID_CHARS, 1)
    if (seenIds.has(id)) throw new VaultError('payload-invalid', 'id-duplicate')
    seenIds.add(id)

    const title = checkText(raw.title, 'title', MAX_TITLE_CHARS)
    const url = checkText(raw.url, 'url', MAX_URL_CHARS, 1)
    const origin = checkText(raw.origin, 'origin', MAX_URL_CHARS, 1)
    const username = checkText(raw.username, 'username', MAX_USERNAME_CHARS)
    const password = checkText(raw.password, 'password', MAX_PASSWORD_FIELD_CHARS)
    const notes = checkText(raw.notes, 'notes', MAX_NOTES_CHARS)
    const createdAt = checkTimestamp(raw.createdAt, 'createdAt')
    const updatedAt = checkTimestamp(raw.updatedAt, 'updatedAt')

    if (url.trim() !== url) throw new VaultError('payload-invalid', 'url')
    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      throw new VaultError('payload-invalid', 'url')
    }
    if (parsedUrl.protocol !== 'https:') throw new VaultError('payload-invalid', 'url')
    if (parsedUrl.username !== '' || parsedUrl.password !== '') {
      throw new VaultError('payload-invalid', 'url')
    }
    if (origin !== parsedUrl.origin) throw new VaultError('payload-invalid', 'origin')

    entries.push({
      id,
      title,
      url,
      origin,
      username,
      password,
      notes,
      createdAt,
      updatedAt
    })
  }
  return { entries }
}

export function validateCsvCleanupRecord(value: unknown): CsvCleanupRecord {
  if (!isPlainObject(value)) {
    throw new VaultError('payload-invalid', 'csv-cleanup-shape')
  }
  const baseKeys = ['importId', 'path', 'fileName', 'sha256']
  const hasPending = Object.prototype.hasOwnProperty.call(value, 'pendingVaultDigest')
  if (!hasExactKeys(value, hasPending ? [...baseKeys, 'pendingVaultDigest'] : baseKeys)) {
    throw new VaultError('payload-invalid', 'csv-cleanup-shape')
  }
  const importId = checkText(value.importId, 'importId', MAX_ID_CHARS, 1)
  const path = checkText(value.path, 'path', MAX_CSV_CLEANUP_PATH_CHARS, 1)
  const fileName = checkText(value.fileName, 'fileName', MAX_CSV_CLEANUP_FILE_NAME_CHARS, 1)
  const sha256 = checkText(value.sha256, 'sha256', 64, 64)
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new VaultError('payload-invalid', 'sha256')
  }
  if (path.includes('\0') || path.trim().length === 0) {
    throw new VaultError('payload-invalid', 'path')
  }
  if (
    fileName.includes('\0') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName === '.' ||
    fileName === '..'
  ) {
    throw new VaultError('payload-invalid', 'fileName')
  }
  if (hasPending) {
    const pendingVaultDigest = checkText(value.pendingVaultDigest, 'pendingVaultDigest', 64, 64)
    if (!/^[0-9a-f]{64}$/.test(pendingVaultDigest)) {
      throw new VaultError('payload-invalid', 'pendingVaultDigest')
    }
    return { importId, path, fileName, sha256, pendingVaultDigest }
  }
  return { importId, path, fileName, sha256 }
}

function passwordCharCount(value: string): number {
  let count = 0
  for (const _ of value) count++
  return count
}

/** Validate any password before it reaches a KDF (all paths). */
export function validateExistingPassword(password: unknown): string {
  if (typeof password !== 'string' || password.length === 0) {
    throw new VaultError('invalid-password')
  }
  if (
    passwordCharCount(password) > MAX_PASSWORD_CHARS ||
    Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_UTF8_BYTES
  ) {
    throw new VaultError('password-too-long')
  }
  return password
}

/** Validate a newly chosen master password before it reaches a KDF. */
export function validateNewPassword(password: unknown): string {
  if (typeof password !== 'string') throw new VaultError('password-too-short')
  if (passwordCharCount(password) < MIN_PASSWORD_CHARS) {
    throw new VaultError('password-too-short')
  }
  if (
    passwordCharCount(password) > MAX_PASSWORD_CHARS ||
    Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_UTF8_BYTES
  ) {
    throw new VaultError('password-too-long')
  }
  return password
}

/** Convert a validated password string into a bounded Buffer (caller wipes it). */
export function passwordToBuffer(password: string): Buffer {
  return Buffer.from(password, 'utf8')
}
