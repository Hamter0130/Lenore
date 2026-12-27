// Password-manager phase 2: KDF, envelope/limits validation, AES-256-GCM,
// async derivation and payload schema tests. Fake data only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createCipheriv,
  randomBytes,
  scryptSync
} from 'node:crypto'
import {
  ARGON2ID_LIMITS,
  MAX_CIPHERTEXT_BYTES,
  MAX_ENVELOPE_BYTES,
  MAX_NOTES_CHARS,
  MAX_TITLE_CHARS,
  MAX_URL_CHARS,
  MAX_USERNAME_CHARS,
  MAX_PASSWORD_FIELD_CHARS,
  NONCE_BYTES,
  SALT_BYTES,
  SCRYPT_MAXMEM_BYTES,
  TAG_BYTES,
  assertKdfSpecAllowlisted,
  buildVaultHeader,
  isValidScryptParams,
  kdfJsonFromSpec,
  kdfSpecFromJson,
  parseEnvelope,
  scryptRequiredMemoryBytes,
  validateExistingPassword,
  validateNewPassword,
  validateVaultPayload
} from '../src/main/vault/limits.ts'
import {
  createDefaultArgon2idSpec,
  deriveKey,
  generateSalt
} from '../src/main/vault/kdf.ts'
import { runVaultKdfSmoke } from '../src/main/vault/kdfSmoke.test.ts'
import {
  openEnvelope,
  openEnvelopeWithKey,
  sealPayload,
  sealPayloadWithKey
} from '../src/main/vault/crypto.ts'
import { VaultError, isVaultError } from '../src/main/vault/errors.ts'
import { makeFastKdf, makePayload } from './vault-test-helpers.mjs'

const PASSWORD = 'correct horse battery staple fake'
const OTHER_PASSWORD = 'wrong horse battery staple fake'

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(isVaultError(error), true, String(error))
    assert.equal(error.code, code)
    return true
  })
}

async function expectReject(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(isVaultError(error), true, String(error))
    assert.equal(error.code, code)
    return true
  })
}

function decodeJson(raw) {
  return JSON.parse(Buffer.from(raw).toString('utf8'))
}

function encodeJson(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8')
}

function tamperBase64(value) {
  const buf = Buffer.from(value, 'base64')
  buf[0] ^= 0x01
  return buf.toString('base64')
}

function craftEnvelope(spec, key, payloadValue, updatedAt = '2026-12-27T10:00:00.000Z') {
  const kdfJson = kdfJsonFromSpec(spec)
  const header = buildVaultHeader(kdfJson)
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES })
  cipher.setAAD(Buffer.from(header, 'utf8'))
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(payloadValue), 'utf8')),
    cipher.final()
  ])
  const tag = cipher.getAuthTag()
  return encodeJson({
    format: 'lenore-vault',
    version: 1,
    cipher: 'aes-256-gcm',
    header,
    kdf: kdfJson,
    nonce: nonce.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    updatedAt
  })
}

test('argon2id deriveKey is deterministic per salt, 32 bytes, and changes with password/salt', async () => {
  const salt = generateSalt()
  const password = Buffer.from(PASSWORD, 'utf8')
  const spec = {
    name: 'argon2id',
    memoryKiB: 16_384,
    timeCost: 1,
    parallelism: 1,
    salt
  }
  const a = await deriveKey(spec, password)
  const b = await deriveKey(spec, password)
  const c = await deriveKey({ ...spec, salt: generateSalt() }, password)
  const d = await deriveKey(spec, Buffer.from(OTHER_PASSWORD, 'utf8'))
  assert.equal(a.length, 32)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
  assert.notDeepEqual(a, d)
  assert.equal(await runVaultKdfSmoke(), true)
  for (const key of [a, b, c, d]) key.fill(0)
  password.fill(0)
})

test('scrypt fallback spec matches node:crypto scrypt and can seal/open an envelope', async () => {
  const salt = generateSalt()
  const spec = { name: 'scrypt', N: 16_384, r: 8, p: 1, salt }
  const password = Buffer.from(PASSWORD, 'utf8')
  const key = await deriveKey(spec, password)
  const expected = scryptSync(password, salt, 32, { N: 16_384, r: 8, p: 1 })
  assert.deepEqual(key, expected)

  const payload = makePayload('ONE')
  const raw = sealPayloadWithKey(payload, key, spec, {
    now: new Date('2026-12-27T10:00:00.000Z')
  })
  const parsed = parseEnvelope(raw)
  assert.equal(parsed.envelope.kdf.name, 'scrypt')
  assert.equal(parsed.envelope.kdf.N, 16_384)
  const opened = await openEnvelope(raw, password)
  assert.deepEqual(opened.payload, payload)
  assert.equal(opened.envelope.kdf.name, 'scrypt')
  opened.key.fill(0)
  key.fill(0)
  password.fill(0)
})

test('seal/open round trip with default Argon2id; header, nonce, tag and plaintext isolation', async () => {
  const password = Buffer.from(PASSWORD, 'utf8')
  const payload = makePayload('ONE')
  const sealed = await sealPayload(payload, password, {
    kdf: createDefaultArgon2idSpec(),
    now: new Date('2026-12-27T10:00:00.000Z')
  })
  assert.equal(sealed.key.length, 32)
  const text = sealed.envelopeBytes.toString('utf8')
  for (const secret of [
    'FAKE-PASSWORD-VALUE-ONE',
    'FAKE-USERNAME-ONE',
    'FAKE-TITLE-ONE',
    'FAKE-NOTES-ONE',
    'alpha.fake.test'
  ]) {
    assert.equal(text.includes(secret), false, `leaked ${secret}`)
  }
  const parsed = parseEnvelope(sealed.envelopeBytes)
  assert.equal(parsed.envelope.format, 'lenore-vault')
  assert.equal(parsed.envelope.version, 1)
  assert.equal(parsed.envelope.cipher, 'aes-256-gcm')
  assert.equal(
    parsed.envelope.header,
    `lenore-vault:v1:aes-256-gcm:argon2id:m=65536,t=3,p=1:salt=${parsed.envelope.kdf.salt}`
  )
  assert.equal(parsed.kdf.name, 'argon2id')
  assert.equal(parsed.kdf.memoryKiB, 65_536)
  assert.equal(parsed.kdf.timeCost, 3)
  assert.equal(parsed.kdf.parallelism, 1)
  assert.equal(parsed.nonce.length, NONCE_BYTES)
  assert.equal(parsed.tag.length, TAG_BYTES)
  assert.equal(parsed.kdf.salt.length, SALT_BYTES)
  assert.equal(parsed.envelope.updatedAt, '2026-12-27T10:00:00.000Z')

  const opened = await openEnvelope(sealed.envelopeBytes, password)
  assert.deepEqual(opened.payload, payload)
  assert.deepEqual(opened.key, sealed.key)
  assert.equal(opened.envelope.header, parsed.envelope.header)
  opened.key.fill(0)
  sealed.key.fill(0)
  password.fill(0)
})

test('every write uses a fresh nonce with the same key and header', async () => {
  const kdf = makeFastKdf()
  const key = randomBytes(32)
  const payload = makePayload('ONE')
  const first = sealPayloadWithKey(payload, key, kdf, { now: new Date('2026-12-27T10:00:00.000Z') })
  const second = sealPayloadWithKey(payload, key, kdf, { now: new Date('2026-12-27T10:01:00.000Z') })
  const third = sealPayloadWithKey(payload, key, kdf, { now: new Date('2026-12-27T10:02:00.000Z') })
  const nonces = [first, second, third].map((raw) => parseEnvelope(raw).envelope.nonce)
  assert.equal(new Set(nonces).size, 3)
  assert.notEqual(first.toString('base64'), second.toString('base64'))
  for (const raw of [first, second, third]) {
    const opened = openEnvelopeWithKey(raw, key)
    assert.deepEqual(opened.payload, payload)
  }
  key.fill(0)
})

test('wrong password and tampered ciphertext/tag/nonce/header fail generically', async () => {
  const kdf = makeFastKdf()
  const password = Buffer.from(PASSWORD, 'utf8')
  const payload = makePayload('ONE')
  const sealed = await sealPayload(payload, password, {
    kdf,
    now: new Date('2026-12-27T10:00:00.000Z')
  })
  const raw = sealed.envelopeBytes
  sealed.key.fill(0)

  await expectReject(openEnvelope(raw, Buffer.from(OTHER_PASSWORD, 'utf8')), 'invalid-password')

  // Tampered ciphertext / tag / nonce all produce the same generic failure.
  for (const field of ['ciphertext', 'tag', 'nonce']) {
    const env = decodeJson(raw)
    env[field] = tamperBase64(env[field])
    await expectReject(openEnvelope(encodeJson(env), password), 'invalid-password')
  }

  // Swapped/downgraded KDF parameters with a recomputed header are caught by
  // the AAD binding (header differs from the one used at seal time).
  const downgraded = decodeJson(raw)
  downgraded.kdf.memoryKiB = 32_768
  downgraded.header = buildVaultHeader(downgraded.kdf)
  await expectReject(openEnvelope(encodeJson(downgraded), password), 'invalid-password')

  // Header that does not match the parameters is rejected before KDF/decrypt.
  const badHeader = decodeJson(raw)
  badHeader.header = badHeader.header.replace('m=16384', 'm=32768')
  await expectReject(openEnvelope(encodeJson(badHeader), password), 'envelope-invalid')

  // Salt swap derives a different key and fails generically.
  const saltSwap = decodeJson(raw)
  saltSwap.kdf.salt = randomBytes(16).toString('base64')
  saltSwap.header = buildVaultHeader(saltSwap.kdf)
  await expectReject(openEnvelope(encodeJson(saltSwap), password), 'invalid-password')
  password.fill(0)
})

test('malformed envelope shapes are rejected as envelope-invalid', async () => {
  const kdf = makeFastKdf()
  const password = Buffer.from(PASSWORD, 'utf8')
  const sealed = await sealPayload(makePayload('ONE'), password, { kdf })
  sealed.key.fill(0)
  const base = decodeJson(sealed.envelopeBytes)

  expectCode(() => parseEnvelope(Buffer.alloc(0)), 'envelope-invalid')
  expectCode(() => parseEnvelope(Buffer.from('not json', 'utf8')), 'envelope-invalid')
  expectCode(() => parseEnvelope(Buffer.from('[]', 'utf8')), 'envelope-invalid')
  expectCode(() => parseEnvelope(Buffer.from('null', 'utf8')), 'envelope-invalid')

  const cases = [
    { ...base, format: 'other-vault' },
    { ...base, version: 2 },
    { ...base, cipher: 'aes-256-cbc' },
    { ...base, extra: true },
    { ...base, nonce: 'AAAA' },
    { ...base, tag: Buffer.alloc(15).toString('base64') },
    { ...base, ciphertext: '***not-base64***' },
    { ...base, ciphertext: Buffer.alloc(0).toString('base64') },
    { ...base, updatedAt: 'not-a-date' }
  ]
  for (const env of cases) {
    expectCode(() => parseEnvelope(encodeJson(env)), 'envelope-invalid')
  }
  expectCode(
    () => parseEnvelope(encodeJson({ ...base, kdf: { ...base.kdf, unknown: 1 } })),
    'kdf-params-invalid'
  )

  // Unknown top-level fields on an otherwise valid envelope.
  const { nonce, ...missing } = base
  expectCode(() => parseEnvelope(encodeJson(missing)), 'envelope-invalid')
  void nonce
  password.fill(0)
})

test('oversized KDF settings and bad KDF shapes are rejected before derivation', async () => {
  const kdf = makeFastKdf()
  const password = Buffer.from(PASSWORD, 'utf8')
  const sealed = await sealPayload(makePayload('ONE'), password, { kdf })
  sealed.key.fill(0)
  const base = decodeJson(sealed.envelopeBytes)

  const badKdfs = [
    { ...base.kdf, memoryKiB: ARGON2ID_LIMITS.memoryKiB.max + 1 },
    { ...base.kdf, memoryKiB: ARGON2ID_LIMITS.memoryKiB.min - 1 },
    { ...base.kdf, timeCost: ARGON2ID_LIMITS.timeCost.max + 1 },
    { ...base.kdf, timeCost: 0 },
    { ...base.kdf, parallelism: ARGON2ID_LIMITS.parallelism.max + 1 },
    { ...base.kdf, parallelism: 0 },
    { ...base.kdf, memoryKiB: 65_536.5 },
    { ...base.kdf, salt: randomBytes(15).toString('base64') },
    { ...base.kdf, salt: 'not-base64' },
    { ...base.kdf, name: 'pbkdf2' },
    { name: 'scrypt', N: 16_384.5, r: 8, p: 1, salt: base.kdf.salt },
    { name: 'scrypt', N: 16_383, r: 8, p: 1, salt: base.kdf.salt },
    { name: 'scrypt', N: 2 ** 14, r: 17, p: 1, salt: base.kdf.salt },
    { name: 'scrypt', N: 2 ** 14, r: 8, p: 5, salt: base.kdf.salt },
    { name: 'scrypt', N: 2 ** 22, r: 8, p: 1, salt: base.kdf.salt },
    { name: 'scrypt', N: 2 ** 14, r: 8, p: 1, salt: base.kdf.salt, extra: true }
  ]
  for (const kdfValue of badKdfs) {
    const env = { ...base, kdf: kdfValue }
    expectCode(() => parseEnvelope(encodeJson(env)), 'kdf-params-invalid')
    await expectReject(
      openEnvelope(encodeJson(env), password),
      'kdf-params-invalid'
    )
  }
  password.fill(0)
})

test('scrypt settings over the 256 MiB maxmem are rejected during validation, before any KDF call', async () => {
  const salt = randomBytes(SALT_BYTES)
  const saltB64 = salt.toString('base64')
  // Boundary arithmetic: N=2^18,r=8 uses exactly 128*N*r = 256 MiB but the
  // real scrypt working set (N+p+2 blocks) is 3 KiB over the limit.
  assert.equal(scryptRequiredMemoryBytes(2 ** 18, 8, 1), 268_438_528)
  assert.ok(scryptRequiredMemoryBytes(2 ** 18, 8, 1) > SCRYPT_MAXMEM_BYTES)
  assert.equal(isValidScryptParams(2 ** 18, 8, 1), false)
  assert.equal(isValidScryptParams(2 ** 19, 4, 1), false)
  assert.equal(isValidScryptParams(2 ** 17, 16, 4), false)
  assert.equal(isValidScryptParams(2 ** 20, 2, 1), false)
  // OpenSSL also rejects N >= 2^(16*r) (r=1: N >= 2^16) regardless of memory.
  assert.equal(isValidScryptParams(2 ** 19, 1, 1), false)
  assert.equal(isValidScryptParams(2 ** 16, 1, 1), false)
  // Still-allowed sets near the ceiling stay valid.
  assert.equal(isValidScryptParams(2 ** 19, 3, 1), true)
  assert.equal(isValidScryptParams(2 ** 17, 8, 1), true)
  assert.equal(isValidScryptParams(2 ** 14, 1, 1), true)
  assert.equal(isValidScryptParams(2 ** 14, 16, 4), true)

  const rejected = [
    { name: 'scrypt', N: 2 ** 18, r: 8, p: 1, salt: saltB64 },
    { name: 'scrypt', N: 2 ** 19, r: 4, p: 1, salt: saltB64 },
    { name: 'scrypt', N: 2 ** 17, r: 16, p: 4, salt: saltB64 },
    { name: 'scrypt', N: 2 ** 20, r: 2, p: 1, salt: saltB64 },
    { name: 'scrypt', N: 2 ** 19, r: 1, p: 1, salt: saltB64 }
  ]
  for (const kdfJson of rejected) {
    // Validation-only entry points reject immediately (no derivation).
    expectCode(() => kdfSpecFromJson(kdfJson), 'kdf-params-invalid')
    const spec = { name: 'scrypt', N: kdfJson.N, r: kdfJson.r, p: kdfJson.p, salt }
    expectCode(() => assertKdfSpecAllowlisted(spec), 'kdf-params-invalid')

    // Envelope parsing rejects before any KDF would run.
    const envelope = {
      format: 'lenore-vault',
      version: 1,
      cipher: 'aes-256-gcm',
      header: buildVaultHeader(kdfJson),
      kdf: kdfJson,
      nonce: randomBytes(NONCE_BYTES).toString('base64'),
      tag: randomBytes(TAG_BYTES).toString('base64'),
      ciphertext: Buffer.from('x').toString('base64'),
      updatedAt: '2026-12-27T10:00:00.000Z'
    }
    expectCode(() => parseEnvelope(encodeJson(envelope)), 'kdf-params-invalid')

    // Derivation/sealing reject with kdf-params-invalid, never kdf-failed.
    await expectReject(
      deriveKey(spec, Buffer.from(PASSWORD, 'utf8')),
      'kdf-params-invalid'
    )
    await expectReject(
      sealPayload(makePayload('ONE'), Buffer.from(PASSWORD, 'utf8'), { kdf: spec }),
      'kdf-params-invalid'
    )
  }

  // A boundary-valid set (N=2^19, r=3, p=1) still derives successfully.
  const boundary = { name: 'scrypt', N: 2 ** 19, r: 3, p: 1, salt }
  const key = await deriveKey(boundary, Buffer.from(PASSWORD, 'utf8'))
  assert.equal(key.length, 32)
  key.fill(0)
})

test('file size and ciphertext size caps are enforced before JSON parsing', async () => {
  // A 2 MiB + 1 byte payload of '{' is not valid JSON, but the size cap must
  // fire first (proving the size check happens before decode/parse).
  const huge = Buffer.alloc(MAX_ENVELOPE_BYTES + 1, 0x7b)
  expectCode(() => parseEnvelope(huge), 'envelope-too-large')

  // Ciphertext over the 1.5 MiB limit cannot fit under the 2 MiB envelope cap
  // once base64-encoded; the cap rejects it before parsing.
  const kdf = makeFastKdf()
  const base = decodeJson(sealPayloadWithKey(makePayload('ONE'), randomBytes(32), kdf))
  base.ciphertext = Buffer.alloc(MAX_CIPHERTEXT_BYTES + 1, 1).toString('base64')
  const oversized = encodeJson(base)
  assert.ok(oversized.byteLength > MAX_ENVELOPE_BYTES)
  expectCode(() => parseEnvelope(oversized), 'envelope-too-large')
})

test('payload schema rejects non-https URLs, bad origins, unknown shapes and oversized fields', () => {
  const valid = makePayload('ONE')
  assert.deepEqual(validateVaultPayload(valid), valid)

  const bad = []
  const clone = () => structuredClone(valid)

  let p = clone()
  p.entries[0].url = 'http://alpha.fake.test/login'
  p.entries[0].origin = 'http://alpha.fake.test'
  bad.push(p)

  p = clone()
  p.entries[0].origin = 'https://other.fake.test'
  bad.push(p)

  p = clone()
  p.entries[0].url = 'https://user:pass@alpha.fake.test/login'
  bad.push(p)

  p = clone()
  p.entries[0].url = 'javascript:alert(1)'
  bad.push(p)

  p = clone()
  p.entries[0].title = 'x'.repeat(MAX_TITLE_CHARS + 1)
  bad.push(p)

  p = clone()
  p.entries[0].url = `https://alpha.fake.test/${'a'.repeat(MAX_URL_CHARS)}`
  bad.push(p)

  p = clone()
  p.entries[0].username = 'u'.repeat(MAX_USERNAME_CHARS + 1)
  bad.push(p)

  p = clone()
  p.entries[0].password = 'p'.repeat(MAX_PASSWORD_FIELD_CHARS + 1)
  bad.push(p)

  p = clone()
  p.entries[0].notes = 'n'.repeat(MAX_NOTES_CHARS + 1)
  bad.push(p)

  p = clone()
  p.entries[0].extra = 'nope'
  bad.push(p)

  p = clone()
  p.extra = []
  bad.push(p)

  p = clone()
  p.entries.push({ ...p.entries[0] })
  bad.push(p)

  p = clone()
  p.entries[0].createdAt = 'not-a-timestamp'
  bad.push(p)

  p = clone()
  p.entries[0].id = ''
  bad.push(p)

  p = { entries: Array.from({ length: 10_001 }, (_, i) => ({ ...valid.entries[0], id: `e-${i}` })) }
  bad.push(p)

  for (const candidate of bad) {
    expectCode(() => validateVaultPayload(candidate), 'payload-invalid')
  }

  // Boundary values are accepted (exactly at each limit).
  p = clone()
  p.entries[0].title = 'x'.repeat(MAX_TITLE_CHARS)
  p.entries[0].username = 'u'.repeat(MAX_USERNAME_CHARS)
  p.entries[0].password = 'p'.repeat(MAX_PASSWORD_FIELD_CHARS)
  p.entries[0].notes = 'n'.repeat(MAX_NOTES_CHARS)
  assert.equal(validateVaultPayload(p).entries.length, 2)
  assert.equal(
    validateVaultPayload({ entries: Array.from({ length: 10_000 }, (_, i) => ({ ...valid.entries[0], id: `e-${i}` })) }).entries.length,
    10_000
  )
})

test('authenticated payload that violates schema is rejected after decrypt', async () => {
  const spec = makeFastKdf()
  const password = Buffer.from(PASSWORD, 'utf8')
  const key = await deriveKey(spec, password)
  const now = new Date('2026-12-27T10:00:00.000Z').toISOString()
  const invalidPayload = {
    entries: [
      {
        id: 'bad-1',
        title: 'Bad URL',
        url: 'http://insecure.fake.test/login',
        origin: 'http://insecure.fake.test',
        username: 'u',
        password: 'p',
        notes: '',
        createdAt: now,
        updatedAt: now
      }
    ]
  }
  const raw = craftEnvelope(spec, key, invalidPayload)
  await expectReject(openEnvelope(raw, password), 'payload-invalid')
  key.fill(0)
  password.fill(0)
})

test('password input limits are enforced before any KDF on all paths', () => {
  expectCode(() => validateNewPassword('short'), 'password-too-short')
  expectCode(() => validateNewPassword('a'.repeat(11)), 'password-too-short')
  assert.equal(validateNewPassword('a'.repeat(12)), 'a'.repeat(12))
  assert.equal(validateNewPassword('a'.repeat(1024)), 'a'.repeat(1024))
  expectCode(() => validateNewPassword('a'.repeat(1025)), 'password-too-long')
  // 1024 four-byte code points = 4096 UTF-8 bytes (allowed at both limits).
  assert.equal(validateNewPassword('😀'.repeat(1024)).length, 2048)
  expectCode(() => validateNewPassword('😀'.repeat(1025)), 'password-too-long')

  expectCode(() => validateExistingPassword(''), 'invalid-password')
  expectCode(() => validateExistingPassword(null), 'invalid-password')
  expectCode(() => validateExistingPassword(123), 'invalid-password')
  expectCode(() => validateExistingPassword('a'.repeat(1025)), 'password-too-long')
  assert.equal(validateExistingPassword('a'.repeat(1024)), 'a'.repeat(1024))
})

test('derivation is asynchronous and does not block timers/the event loop', async () => {
  const spec = createDefaultArgon2idSpec()
  const password = Buffer.from(PASSWORD, 'utf8')
  let ticks = 0
  const timer = setInterval(() => {
    ticks++
  }, 2)
  try {
    const key = await deriveKey(spec, password)
    assert.equal(key.length, 32)
    key.fill(0)
  } finally {
    clearInterval(timer)
    password.fill(0)
  }
  // If Argon2id ran synchronously on the main thread no interval tick could
  // occur between starting derivation and its Promise resolving.
  assert.ok(ticks >= 1, `expected event-loop ticks during derivation, got ${ticks}`)
})

test('pre-aborted signal cancels derivation without calling the KDF', async () => {
  const spec = createDefaultArgon2idSpec()
  const password = Buffer.from(PASSWORD, 'utf8')
  const controller = new AbortController()
  controller.abort()
  await expectReject(
    deriveKey(spec, password, { signal: controller.signal }),
    'cancelled'
  )
  await expectReject(
    sealPayload(makePayload('ONE'), password, { kdf: spec, signal: controller.signal }),
    'cancelled'
  )
  password.fill(0)
})
