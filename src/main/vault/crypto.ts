// Authenticated encryption for the vault: AES-256-GCM via node:crypto with a
// fresh random 12-byte nonce on every seal. The canonical header string is
// bound as AAD so KDF/cipher parameters cannot be swapped or downgraded.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { VaultError, isVaultError } from './errors.ts'
import {
  KEY_BYTES,
  MAX_CIPHERTEXT_BYTES,
  MAX_ENVELOPE_BYTES,
  NONCE_BYTES,
  TAG_BYTES,
  assertKdfSpecAllowlisted,
  buildVaultHeader,
  kdfJsonFromSpec,
  parseEnvelope,
  validateVaultPayload,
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
