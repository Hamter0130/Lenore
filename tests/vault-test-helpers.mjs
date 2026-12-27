// Shared helpers for vault crypto/storage unit tests. Fake data only;
// every test creates its own temp folder and removes it afterwards.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { VaultError, isVaultError } from '../src/main/vault/errors.ts'
import { nodeVaultFs, openPrimary, openBackup } from '../src/main/vault/store.ts'

export const OLD_PASSWORD = 'fake-old-master-password-01'
export const NEW_PASSWORD = 'fake-new-master-password-02'
export const IMPORT_PASSWORD = 'fake-import-master-pass-03'

export const FAKE_SECRETS = [
  'FAKE-PASSWORD-VALUE-ONE',
  'FAKE-PASSWORD-VALUE-TWO',
  'FAKE-USERNAME-ALICE',
  'FAKE-TITLE-ALPHA',
  'FAKE-NOTES-PRIVATE',
  'alpha.fake.test'
]

export function makeFastKdf(salt = randomBytes(16)) {
  return { name: 'argon2id', memoryKiB: 16_384, timeCost: 1, parallelism: 1, salt }
}

export function makePayload(tag = 'ONE', now = new Date('2026-12-27T10:00:00.000Z')) {
  const ts = now.toISOString()
  return {
    entries: [
      {
        id: 'entry-alpha-1',
        title: `FAKE-TITLE-${tag}`,
        url: 'https://alpha.fake.test/login',
        origin: 'https://alpha.fake.test',
        username: `FAKE-USERNAME-${tag}`,
        password: `FAKE-PASSWORD-VALUE-${tag}`,
        notes: `FAKE-NOTES-${tag}`,
        createdAt: ts,
        updatedAt: ts
      },
      {
        id: 'entry-beta-2',
        title: 'Beta Mail',
        url: 'https://beta.fake.test:8443/inbox',
        origin: 'https://beta.fake.test:8443',
        username: 'FAKE-USERNAME-BETA',
        password: 'FAKE-PASSWORD-BETA',
        notes: 'second fake entry',
        createdAt: ts,
        updatedAt: ts
      }
    ]
  }
}

export function fetchSecrets(payload) {
  const secrets = []
  for (const entry of payload.entries) {
    for (const value of [
      entry.title,
      entry.username,
      entry.password,
      entry.notes,
      new URL(entry.url).hostname
    ]) {
      if (value) secrets.push(value)
    }
  }
  return secrets
}

export function makeTempDir(prefix = 'lenore-vault-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true })
}

export function copyVaultDir(from, to) {
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    const src = join(from, name)
    const dest = join(to, name)
    try {
      copyFileSync(src, dest)
    } catch {
      // skip subdirectories if any
    }
  }
}

export function readDirFiles(dir) {
  const files = {}
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    try {
      files[name] = readFileSync(full)
    } catch {
      // skip directories
    }
  }
  return files
}

export function assertNoPlaintextInDir(dir, secrets) {
  const files = readDirFiles(dir)
  for (const [name, bytes] of Object.entries(files)) {
    const text = bytes.toString('utf8')
    for (const secret of secrets) {
      if (secret && text.includes(secret)) {
        throw new Error(`plaintext secret ${secret} found in ${name}`)
      }
    }
  }
}

/**
 * Wrap the real VaultFs and throw VaultError('io-error') before (or after)
 * the Nth filesystem call. For writeFile failures the wrapper can also leave
 * a torn/partial temp file behind, like an interrupted write.
 */
export function makeFaultFs(options = {}) {
  const { failAt = Infinity, after = false, partialWrite = false } = options
  let calls = 0
  const log = []
  const fs = {}
  for (const name of [
    'ensureDir',
    'pathExists',
    'readFileBounded',
    'copyFile',
    'writeFile',
    'fsyncFile',
    'rename',
    'fsyncDir',
    'unlink'
  ]) {
    fs[name] = async (...args) => {
      calls++
      log.push(name)
      const hit = calls === failAt
      if (hit && !after) {
        if (partialWrite && name === 'writeFile' && args[1]) {
          const full = Buffer.from(args[1])
          const cut = Math.max(1, Math.floor(full.length / 2))
          await nodeVaultFs.writeFile(args[0], full.subarray(0, cut))
        }
        throw new VaultError('io-error', 'injected')
      }
      const result = await nodeVaultFs[name](...args)
      if (hit && after) throw new VaultError('io-error', 'injected-after')
      return result
    }
  }
  return { fs, calls: () => calls, log: () => [...log] }
}

export async function tryOpenPrimaryPayload(dir, password) {
  try {
    const opened = await openPrimary({ dir, password })
    const payload = opened.payload
    opened.key.fill(0)
    return payload
  } catch (error) {
    if (isVaultError(error)) return null
    throw error
  }
}

export async function tryOpenBackupPayload(dir, password) {
  try {
    const opened = await openBackup({ dir, password })
    const payload = opened.payload
    opened.key.fill(0)
    return payload
  } catch (error) {
    if (isVaultError(error)) return null
    throw error
  }
}

export function fileExists(path) {
  return existsSync(path)
}
