// Authenticated encryption for the vault: AES-256-GCM via node:crypto with a
// fresh random 12-byte nonce on every seal. The canonical header string is
// bound as AAD so KDF/cipher parameters cannot be swapped or downgraded.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { VaultError, isVaultError } from './errors.ts'
import {
  KEY_BYTES,
  MAX_CIPHERTEXT_BYTES,
  MAX_CSV_CLEANUP_FILE_BYTES,
  MAX_ENVELOPE_BYTES,
  NONCE_BYTES,
  TAG_BYTES,
  assertKdfSpecAllowlisted,
  buildVaultHeader,
  kdfJsonFromSpec,
  parseEnvelope,
  validateCsvCleanupRecord,
  validateVaultPayload,
  type CsvCleanupRecord,
  type KdfSpec,
  type ParsedEnvelope,
  type VaultEnvelope,
  type VaultPayload
} from './limits.ts'
import { createDefaultArgon2idSpec, deriveKey } from './kdf.ts'

const GCM_IV_BYTES = 12
const GCM_TAG_BYTES = 16
const utf8 = new TextDecoder('utf-8', { fatal: true })

function assertKey(key: Buffer): void {
  if (!(key instanceof Uint8Array) || key.byteLength !== KEY_BYTES) {
    throw new VaultError('kdf-failed', 'key-length')
  }
}

/**
 * Encrypt a validated payload with an existing key and a fresh nonce.
 * Returns the complete envelope JSON bytes.
 */
export function sealPayloadWithKey(
  payload: VaultPayload,
  key: Buffer,
  kdf: KdfSpec,
  options: { now?: Date } = {}
): Buffer {
  assertKey(key)
  assertKdfSpecAllowlisted(kdf)
  const validated = validateVaultPayload(payload)
  const kdfJson = kdfJsonFromSpec(kdf)
  const header = buildVaultHeader(kdfJson)
  const aad = Buffer.from(header, 'utf8')

  let plaintext: Buffer | null = Buffer.from(JSON.stringify(validated), 'utf8')
  try {
    if (plaintext.byteLength > MAX_CIPHERTEXT_BYTES) {
      throw new VaultError('payload-invalid', 'size')
    }
    const nonce = randomBytes(NONCE_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: GCM_TAG_BYTES })
    cipher.setAAD(aad)
    const first = cipher.update(plaintext)
    const last = cipher.final()
    plaintext.fill(0)
    plaintext = null
    const ciphertext = Buffer.concat([first, last])
    if (ciphertext.byteLength > MAX_CIPHERTEXT_BYTES) {
      throw new VaultError('envelope-too-large', 'ciphertext')
    }
    const tag = cipher.getAuthTag()
    if (tag.byteLength !== TAG_BYTES) throw new VaultError('kdf-failed', 'tag')

    const updatedAt = (options.now ?? new Date()).toISOString()
    const envelope: VaultEnvelope = {
      format: 'lenore-vault',
      version: 1,
      cipher: 'aes-256-gcm',
      header,
      kdf: kdfJson,
      nonce: nonce.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      updatedAt
    }
    const bytes = Buffer.from(JSON.stringify(envelope), 'utf8')
    if (bytes.byteLength > MAX_ENVELOPE_BYTES) {
      throw new VaultError('envelope-too-large')
    }
    return bytes
  } finally {
    if (plaintext) plaintext.fill(0)
  }
}

/**
 * Derive a fresh key (default Argon2id with the supplied/new salt) and seal
 * the payload. Returns the key (caller owns and must zero it) and envelope bytes.
 */
export async function sealPayload(
  payload: VaultPayload,
  password: Uint8Array,
  options: { kdf?: KdfSpec; now?: Date; signal?: AbortSignal } = {}
): Promise<{ key: Buffer; envelopeBytes: Buffer; kdf: KdfSpec }> {
  const kdf = options.kdf ?? createDefaultArgon2idSpec()
  assertKdfSpecAllowlisted(kdf)
  const key = await deriveKey(kdf, password, { signal: options.signal })
  try {
    const envelopeBytes = sealPayloadWithKey(payload, key, kdf, { now: options.now })
    return { key, envelopeBytes, kdf }
  } catch (error) {
    key.fill(0)
    throw error
  }
}

function decryptParsed(
  parsed: ParsedEnvelope,
  key: Buffer
): { payload: VaultPayload; envelope: VaultEnvelope; kdf: KdfSpec } {
  assertKey(key)
  let plaintext: Buffer | null = null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, parsed.nonce, {
      authTagLength: GCM_TAG_BYTES
    })
    decipher.setAAD(parsed.aad)
    decipher.setAuthTag(parsed.tag)
    const first = decipher.update(parsed.ciphertext)
    const last = decipher.final()
    plaintext = Buffer.concat([first, last])
  } catch {
    // Wrong key, wrong nonce/tag, tampered ciphertext or altered header/AAD all
    // surface as one generic failure.
    throw new VaultError('invalid-password')
  }

  try {
    if (plaintext.byteLength > MAX_CIPHERTEXT_BYTES) {
      throw new VaultError('payload-invalid', 'size')
    }
    let value: unknown
    try {
      value = JSON.parse(utf8.decode(plaintext))
    } catch {
      throw new VaultError('payload-invalid', 'json')
    }
    const payload = validateVaultPayload(value)
    return { payload, envelope: parsed.envelope, kdf: parsed.kdf }
  } finally {
    plaintext.fill(0)
  }
}

/** Decrypt an already-parsed envelope with an existing key (no KDF call). */
export function openEnvelopeWithKey(
  raw: Uint8Array,
  key: Buffer
): { payload: VaultPayload; envelope: VaultEnvelope; kdf: KdfSpec } {
  const parsed = parseEnvelope(raw)
  return decryptParsed(parsed, key)
}

/**
 * Validate envelope limits, derive the key asynchronously with the envelope's
 * own KDF header, then authenticate/decrypt and validate the payload.
 */
export async function openEnvelope(
  raw: Uint8Array,
  password: Uint8Array,
  options: { signal?: AbortSignal } = {}
): Promise<{
  key: Buffer
  payload: VaultPayload
  envelope: VaultEnvelope
  kdf: KdfSpec
}> {
  const parsed = parseEnvelope(raw)
  const key = await deriveKey(parsed.kdf, password, { signal: options.signal })
  try {
    const opened = decryptParsed(parsed, key)
    return { key, ...opened }
  } catch (error) {
    key.fill(0)
    if (isVaultError(error)) throw error
    throw new VaultError('invalid-password')
  }
}

// --- encrypted CSV cleanup sidecar ---------------------------------------
// The sidecar is a small purpose-separated AES-256-GCM record encrypted with
// the unlocked vault key (the same key material that protects vault.json).
// Its AAD is a fixed domain string, so a vault envelope cannot be swapped in
// and a sidecar cannot be replayed as a vault payload.

const CSV_CLEANUP_AAD = Buffer.from('lenore-vault:csv-cleanup:v1', 'utf8')
const CSV_CLEANUP_FORMAT = 'lenore-csv-cleanup'
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const CSV_CLEANUP_KEYS = ['format', 'version', 'cipher', 'nonce', 'tag', 'ciphertext']

function decodeCleanupBase64(value: unknown, exactBytes?: number): Buffer {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) {
    throw new VaultError('payload-invalid', 'csv-cleanup-base64')
  }
  if (!BASE64_RE.test(value)) {
    throw new VaultError('payload-invalid', 'csv-cleanup-base64')
  }
  const bytes = Buffer.from(value, 'base64')
  if (bytes.toString('base64') !== value) {
    throw new VaultError('payload-invalid', 'csv-cleanup-base64')
  }
  if (exactBytes !== undefined && bytes.length !== exactBytes) {
    throw new VaultError('payload-invalid', 'csv-cleanup-base64-length')
  }
  if (bytes.length === 0 || bytes.length > MAX_CSV_CLEANUP_FILE_BYTES) {
    throw new VaultError('payload-invalid', 'csv-cleanup-base64-length')
  }
  return bytes
}

/** Seal a validated main-only CSV cleanup record with the unlocked vault key. */
export function sealCsvCleanupWithKey(recordInput: CsvCleanupRecord, key: Buffer): Buffer {
  assertKey(key)
  const record = validateCsvCleanupRecord(recordInput)
  let plaintext: Buffer | null = Buffer.from(JSON.stringify(record), 'utf8')
  try {
    if (plaintext.byteLength > MAX_CSV_CLEANUP_FILE_BYTES) {
      throw new VaultError('payload-invalid', 'size')
    }
    const nonce = randomBytes(NONCE_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: GCM_TAG_BYTES })
    cipher.setAAD(CSV_CLEANUP_AAD)
    const first = cipher.update(plaintext)
    const last = cipher.final()
    plaintext.fill(0)
    plaintext = null
    const ciphertext = Buffer.concat([first, last])
    const tag = cipher.getAuthTag()
    if (tag.byteLength !== TAG_BYTES) throw new VaultError('kdf-failed', 'tag')
    const bytes = Buffer.from(
      JSON.stringify({
        format: CSV_CLEANUP_FORMAT,
        version: 1,
        cipher: 'aes-256-gcm',
        nonce: nonce.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: ciphertext.toString('base64')
      }),
      'utf8'
    )
    if (bytes.byteLength > MAX_CSV_CLEANUP_FILE_BYTES) {
      throw new VaultError('envelope-too-large')
    }
    return bytes
  } finally {
    if (plaintext) plaintext.fill(0)
  }
}

/** Authenticate and decrypt a CSV cleanup sidecar. Throws VaultError on any failure. */
export function openCsvCleanupWithKey(raw: Uint8Array, key: Buffer): CsvCleanupRecord {
  assertKey(key)
  if (raw.byteLength > MAX_CSV_CLEANUP_FILE_BYTES) {
    throw new VaultError('envelope-too-large')
  }
  let envelope: unknown
  try {
    envelope = JSON.parse(utf8.decode(raw))
  } catch {
    throw new VaultError('payload-invalid', 'csv-cleanup-json')
  }
  if (envelope === null || typeof envelope !== 'object' || Array.isArray(envelope)) {
    throw new VaultError('payload-invalid', 'csv-cleanup-shape')
  }
  const obj = envelope as Record<string, unknown>
  const keys = Object.keys(obj)
  if (keys.length !== CSV_CLEANUP_KEYS.length || CSV_CLEANUP_KEYS.some((k) => !(k in obj))) {
    throw new VaultError('payload-invalid', 'csv-cleanup-shape')
  }
  if (
    obj.format !== CSV_CLEANUP_FORMAT ||
    obj.version !== 1 ||
    obj.cipher !== 'aes-256-gcm'
  ) {
    throw new VaultError('payload-invalid', 'csv-cleanup-shape')
  }
  const nonce = decodeCleanupBase64(obj.nonce, NONCE_BYTES)
  const tag = decodeCleanupBase64(obj.tag, TAG_BYTES)
  const ciphertext = decodeCleanupBase64(obj.ciphertext)
  let plaintext: Buffer | null = null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
      authTagLength: GCM_TAG_BYTES
    })
    decipher.setAAD(CSV_CLEANUP_AAD)
    decipher.setAuthTag(tag)
    const first = decipher.update(ciphertext)
    const last = decipher.final()
    plaintext = Buffer.concat([first, last])
  } catch {
    throw new VaultError('invalid-password')
  }
  try {
    if (plaintext.byteLength > MAX_CSV_CLEANUP_FILE_BYTES) {
      throw new VaultError('payload-invalid', 'size')
    }
    let value: unknown
    try {
      value = JSON.parse(utf8.decode(plaintext))
    } catch {
      throw new VaultError('payload-invalid', 'csv-cleanup-json')
    }
    return validateCsvCleanupRecord(value)
  } finally {
    plaintext.fill(0)
  }
}
