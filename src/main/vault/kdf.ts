// Asynchronous key derivation for the vault. Argon2id via @node-rs/argon2
// (prebuilt N-API binding, async worker); Node's callback crypto.scrypt is the
// scrypt implementation. No synchronous KDF is exposed on this path.

import { randomBytes, scrypt as scryptCallback } from 'node:crypto'
import { VaultError, isVaultError } from './errors.ts'
import {
  KEY_BYTES,
  MAX_PASSWORD_UTF8_BYTES,
  SALT_BYTES,
  SCRYPT_MAXMEM_BYTES,
  assertKdfSpecAllowlisted,
  type Argon2idSpec,
  type KdfSpec
} from './limits.ts'

export const DEFAULT_ARGON2ID_PARAMS = {
  memoryKiB: 65_536,
  timeCost: 3,
  parallelism: 1
} as const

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
      // Lazy: the native Argon2 binding is only needed when a vault actually
      // derives a key, so unlock/auth latency pays for it instead of browser startup.
      const { Algorithm, Version, hashRaw } = await import('@node-rs/argon2')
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
