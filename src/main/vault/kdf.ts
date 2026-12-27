// Asynchronous key derivation for the vault. Argon2id via @node-rs/argon2
// (prebuilt N-API binding, async worker); Node's callback crypto.scrypt is the
// scrypt implementation. No synchronous KDF is exposed on this path.

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { Algorithm, Version, hashRaw } from '@node-rs/argon2'
import { VaultError, isVaultError } from './errors.ts'
import {
  KEY_BYTES,
  MAX_PASSWORD_UTF8_BYTES,
  SALT_BYTES,
  assertKdfSpecAllowlisted,
  type Argon2idSpec,
  type KdfSpec
} from './limits.ts'

export const DEFAULT_ARGON2ID_PARAMS = {
  memoryKiB: 65_536,
  timeCost: 3,
  parallelism: 1
} as const

export const SCRYPT_MAXMEM_BYTES = 256 * 1024 * 1024

export function generateSalt(): Buffer {
  return randomBytes(SALT_BYTES)
}

export function createDefaultArgon2idSpec(salt: Buffer = generateSalt()): Argon2idSpec {
  return {
    name: 'argon2id',
    memoryKiB: DEFAULT_ARGON2ID_PARAMS.memoryKiB,
    timeCost: DEFAULT_ARGON2ID_PARAMS.timeCost,
    parallelism: DEFAULT_ARGON2ID_PARAMS.parallelism,
    salt
  }
}

function assertPasswordBytes(password: Uint8Array): void {
  if (!(password instanceof Uint8Array) || password.byteLength === 0) {
    throw new VaultError('invalid-password')
  }
  if (password.byteLength > MAX_PASSWORD_UTF8_BYTES) {
    throw new VaultError('password-too-long')
  }
}

/** Validate the KDF spec and derive a 32-byte key asynchronously. */
export async function deriveKey(
  spec: KdfSpec,
  password: Uint8Array,
  options: { signal?: AbortSignal } = {}
): Promise<Buffer> {
  assertKdfSpecAllowlisted(spec)
  assertPasswordBytes(password)
  const signal = options.signal
  if (signal?.aborted) throw new VaultError('cancelled')

  let key: Buffer
  if (spec.name === 'argon2id') {
    try {
      const raw = await hashRaw(
        password,
        {
          algorithm: Algorithm.Argon2id,
          version: Version.V0x13,
          memoryCost: spec.memoryKiB,
          timeCost: spec.timeCost,
          parallelism: spec.parallelism,
          outputLen: KEY_BYTES,
          salt: spec.salt
        },
        signal
      )
      key = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
    } catch (error) {
      if (isVaultError(error)) throw error
      if (signal?.aborted) throw new VaultError('cancelled')
      throw new VaultError('kdf-failed', 'argon2id')
    }
  } else {
    key = await deriveScrypt(spec, password)
  }

  if (signal?.aborted) {
    key.fill(0)
    throw new VaultError('cancelled')
  }
  if (key.length !== KEY_BYTES) {
    key.fill(0)
    throw new VaultError('kdf-failed', 'length')
  }
  return key
}

function deriveScrypt(
  spec: Extract<KdfSpec, { name: 'scrypt' }>,
  password: Uint8Array
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scryptCallback(
      password,
      spec.salt,
      KEY_BYTES,
      { N: spec.N, r: spec.r, p: spec.p, maxmem: SCRYPT_MAXMEM_BYTES },
      (error, derived) => {
        if (error) {
          reject(new VaultError('kdf-failed', 'scrypt'))
          return
        }
        resolve(Buffer.from(derived))
      }
    )
  })
}

/**
 * Public smoke check used by the packaged-build Argon2id proof. It derives
 * with public constants only and never touches real vault data or secrets.
 */
export async function runVaultKdfSmoke(): Promise<boolean> {
  const password = Buffer.from('lenore-vault-kdf-smoke-public-input', 'utf8')
  const salt = Buffer.from('00112233445566778899aabbccddeeff', 'hex')
  try {
    const spec: Argon2idSpec = {
      name: 'argon2id',
      memoryKiB: DEFAULT_ARGON2ID_PARAMS.memoryKiB,
      timeCost: DEFAULT_ARGON2ID_PARAMS.timeCost,
      parallelism: DEFAULT_ARGON2ID_PARAMS.parallelism,
      salt
    }
    const first = await deriveKey(spec, password)
    const second = await deriveKey(spec, password)
    const ok =
      first.length === KEY_BYTES &&
      second.length === KEY_BYTES &&
      timingSafeEqual(first, second)
    first.fill(0)
    second.fill(0)
    return ok
  } catch {
    return false
  } finally {
    password.fill(0)
    salt.fill(0)
  }
}
