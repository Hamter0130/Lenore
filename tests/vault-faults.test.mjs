// Password-manager phase 2: interrupt every filesystem step (before, after
// and with a torn/partial write) for create, save, change master password,
// restore and import. At every point at least one decryptable vault generation
// must remain and no temporary/pre-import file may contain plaintext secrets.
// Fake data only; temporary folders only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  BACKUP_FILE,
  PRIMARY_FILE,
  changeMasterPassword,
  createVault,
  importVault,
  restoreFromBackup,
  saveVault
} from '../src/main/vault/store.ts'
import { VaultError, isVaultError } from '../src/main/vault/errors.ts'
import { openEnvelopeWithKey } from '../src/main/vault/crypto.ts'
import { MAX_ENVELOPE_BYTES } from '../src/main/vault/limits.ts'
import { deriveKey } from '../src/main/vault/kdf.ts'
import {
  IMPORT_PASSWORD,
  NEW_PASSWORD,
  OLD_PASSWORD,
  assertNoPlaintextInDir,
  fetchSecrets,
  makeFastKdf,
  makePayload,
  makeFaultFs,
  makeTempDir,
  readDirFiles,
  removeDir
} from './vault-test-helpers.mjs'

const T0 = new Date('2026-12-27T10:00:00.000Z')
const T1 = new Date('2026-12-27T10:01:00.000Z')
const T2 = new Date('2026-12-27T10:02:00.000Z')
const T3 = new Date('2026-12-27T10:03:00.000Z')

function tagOf(payload) {
  return payload.entries[0].title.replace('FAKE-TITLE-', '')
}

function openWithKey(raw, key) {
  if (!raw) return null
  try {
    return openEnvelopeWithKey(raw, key).payload
  } catch (error) {
    if (isVaultError(error)) return null
    throw error
  }
}

function classify(raw, candidates) {
  // candidates: [{ label, key, expectTag }]
  for (const candidate of candidates) {
    const payload = openWithKey(raw, candidate.key)
    if (payload && tagOf(payload) === candidate.expectTag) return candidate.label
  }
  return null
}

function materialize(files) {
  const dir = makeTempDir('lenore-vault-fault-')
  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(join(dir, name), bytes)
  }
  return dir
}

function fileOrNull(dir, name) {
  const path = join(dir, name)
  return existsSync(path) ? readFileSync(path) : null
}

function preImportFiles(dir) {
  return readdirSync(dir)
    .filter((name) => /^vault\.pre-import-.*\.json$/.test(name))
    .sort()
}

function assertFaultError(error) {
  assert.equal(isVaultError(error), true, String(error))
  assert.equal(error.code, 'io-error', String(error))
}

/**
 * Run the operation once per failure point and verify invariants after every
 * interruption. `verify(dir, context)` must contain all scenario assertions.
 */
async function runFaultMatrix(t, baseFiles, operation, verify, secrets) {
  const namesDir = materialize(baseFiles)
  const probe = makeFaultFs()
  let probeResult
  try {
    probeResult = await operation(namesDir, probe.fs)
  } finally {
    removeDir(namesDir)
  }
  const names = probe.log()
  assert.ok(names.length > 0, 'operation performed no filesystem calls')

  const modes = [
    { label: 'before', after: false, partialWrite: false },
    { label: 'after', after: true, partialWrite: false }
  ]
  for (let i = 0; i < names.length; i++) {
    if (names[i] === 'writeFile') {
      modes.push({ label: `partial-write-${i + 1}`, after: false, partialWrite: true, only: i + 1 })
    }
  }

  for (const mode of modes) {
    const failIndices = mode.only ? [mode.only] : names.map((_, i) => i + 1)
    for (const failAt of failIndices) {
      const dir = materialize(baseFiles)
      const { fs } = makeFaultFs({
        failAt,
        after: mode.after,
        partialWrite: mode.partialWrite
      })
      let error = null
      try {
        await operation(dir, fs)
      } catch (caught) {
        error = caught
      }
      try {
        assert.notEqual(error, null, `expected failure at ${failAt} (${names[failAt - 1]}, ${mode.label})`)
        assertFaultError(error)
        assertNoPlaintextInDir(dir, secrets)
        await verify(dir, {
          failAt,
          call: names[failAt - 1],
          mode: mode.label
        })
      } finally {
        removeDir(dir)
      }
    }
  }
  return probeResult
}

async function makeOldBase(dir) {
  const kdf = makeFastKdf()
  const v1 = makePayload('ONE', T0)
  const v2 = makePayload('TWO', T1)
  const created = await createVault({
    dir,
    password: OLD_PASSWORD,
    payload: v1,
    kdf,
    now: T0
  })
  const oldKey = Buffer.from(created.key)
  created.key.fill(0)
  const saved = await saveVault({
    dir,
    key: oldKey,
    kdf,
    payload: v2,
    now: T1
  })
  assert.equal(saved.backupPromoted, true)
  return {
    kdf,
    oldKey,
    v1,
    v2,
    oldPrimaryBytes: readFileSync(join(dir, PRIMARY_FILE)),
    oldBackupBytes: readFileSync(join(dir, BACKUP_FILE))
  }
}

test('createVault: interruption at every step leaves no corrupt primary and no backup', async (t) => {
  const kdf = makeFastKdf()
  const payload = makePayload('ONE', T0)
  const secrets = fetchSecrets(payload)
  // Reference run for the derived key and total call count.
  let createdKey = null
  await runFaultMatrix(
    t,
    {},
    async (dir, fs) => {
      const result = await createVault({
        dir,
        password: OLD_PASSWORD,
        payload,
        kdf,
        now: T0,
        fs
      })
      createdKey = Buffer.from(result.key)
      result.key.fill(0)
    },
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      assert.equal(existsSync(join(dir, BACKUP_FILE)), false, JSON.stringify(context))
      assert.equal(existsSync(join(dir, 'vault.bak.json.tmp')), false, JSON.stringify(context))
      if (primary) {
        assert.equal(
          classify(primary, [{ label: 'v1', key: createdKey, expectTag: 'ONE' }]),
          'v1',
          `primary exists but is not decryptable at ${JSON.stringify(context)}`
        )
      }
    },
    secrets
  )
  // createdKey is captured from the successful reference run.
  assert.equal(createdKey.length, 32)
  createdKey.fill(0)
})

test('saveVault: interruption at every step keeps valid primary and backup generations', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const base = await makeOldBase(dir)
  t.after(() => base.oldKey.fill(0))
  const v3 = makePayload('THREE', T2)
  const secrets = [...fetchSecrets(base.v1), ...fetchSecrets(base.v2), ...fetchSecrets(v3)]
  const baseFiles = {
    [PRIMARY_FILE]: base.oldPrimaryBytes,
    [BACKUP_FILE]: base.oldBackupBytes
  }

  await runFaultMatrix(
    t,
    baseFiles,
    async (trialDir, fs) =>
      saveVault({ dir: trialDir, key: base.oldKey, kdf: base.kdf, payload: v3, now: T2, fs }),
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      const backup = fileOrNull(dir, BACKUP_FILE)
      assert.ok(primary, `primary missing at ${JSON.stringify(context)}`)
      assert.ok(backup, `backup missing at ${JSON.stringify(context)}`)
      const primaryState = classify(primary, [
        { label: 'v2', key: base.oldKey, expectTag: 'TWO' },
        { label: 'v3', key: base.oldKey, expectTag: 'THREE' }
      ])
      const backupState = classify(backup, [
        { label: 'v1', key: base.oldKey, expectTag: 'ONE' },
        { label: 'v2', key: base.oldKey, expectTag: 'TWO' }
      ])
      assert.ok(primaryState, `primary invalid at ${JSON.stringify(context)}`)
      assert.ok(backupState, `backup invalid at ${JSON.stringify(context)}`)
      // The new primary generation is never promoted to backup; the backup is
      // either the previous generation or the authenticated current primary.
      // (When primary is still v2 the backup may already have been promoted to
      // v2 right before the primary rename; both generations remain valid.)
      assert.ok(backupState === 'v1' || backupState === 'v2')
      if (primaryState === 'v2') {
        assert.ok(backupState === 'v1' || backupState === 'v2')
      }
    },
    secrets
  )
})

test('changeMasterPassword: interruption at every step keeps primary or backup decryptable under old or new password', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const base = await makeOldBase(dir)
  t.after(() => base.oldKey.fill(0))
  const newKdf = makeFastKdf()
  const newPasswordBytes = Buffer.from(NEW_PASSWORD, 'utf8')
  const newKey = await deriveKey(newKdf, newPasswordBytes)
  newPasswordBytes.fill(0)
  t.after(() => newKey.fill(0))
  assert.notEqual(Buffer.compare(base.oldKey, newKey), 0)

  const baseFiles = {
    [PRIMARY_FILE]: base.oldPrimaryBytes,
    [BACKUP_FILE]: base.oldBackupBytes
  }
  const secrets = fetchSecrets(base.v2)

  await runFaultMatrix(
    t,
    baseFiles,
    async (trialDir, fs) =>
      changeMasterPassword({
        dir: trialDir,
        currentPassword: OLD_PASSWORD,
        nextPassword: NEW_PASSWORD,
        kdf: newKdf,
        now: T2,
        fs
      }),
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      const backup = fileOrNull(dir, BACKUP_FILE)
      assert.ok(primary, `primary missing at ${JSON.stringify(context)}`)
      assert.ok(backup, `backup missing at ${JSON.stringify(context)}`)
      const primaryState = classify(primary, [
        { label: 'old', key: base.oldKey, expectTag: 'TWO' },
        { label: 'new', key: newKey, expectTag: 'TWO' }
      ])
      const backupState = classify(backup, [
        { label: 'v1-old', key: base.oldKey, expectTag: 'ONE' },
        { label: 'v2-old', key: base.oldKey, expectTag: 'TWO' },
        { label: 'v2-new', key: newKey, expectTag: 'TWO' }
      ])
      assert.ok(primaryState, `primary invalid at ${JSON.stringify(context)}`)
      assert.ok(backupState, `backup invalid at ${JSON.stringify(context)}`)
      // Primary is always valid (old before its atomic rename, new after).
      // Backup is never re-encrypted before the new primary is on disk.
      if (primaryState === 'old') {
        assert.notEqual(backupState, 'v2-new')
      }
      if (primaryState === 'new') {
        assert.ok(backupState === 'v1-old' || backupState === 'v2-old' || backupState === 'v2-new')
      }
    },
    secrets
  )
})

test('restoreFromBackup: interruption at every step never touches backup and primary is corrupt or restored', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const base = await makeOldBase(dir)
  t.after(() => base.oldKey.fill(0))
  const corruptBytes = Buffer.concat([
    Buffer.from('CORRUPT PRIMARY BYTES ', 'utf8'),
    Buffer.from([0, 1, 2])
  ])
  const baseFiles = {
    [PRIMARY_FILE]: corruptBytes,
    [BACKUP_FILE]: base.oldBackupBytes
  }
  const secrets = [...fetchSecrets(base.v1), ...fetchSecrets(base.v2)]

  await runFaultMatrix(
    t,
    baseFiles,
    async (trialDir, fs) => {
      const result = await restoreFromBackup({ dir: trialDir, password: OLD_PASSWORD, fs })
      result.key.fill(0)
    },
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      const backup = fileOrNull(dir, BACKUP_FILE)
      assert.ok(backup, `backup missing at ${JSON.stringify(context)}`)
      assert.deepEqual(backup, baseFiles[BACKUP_FILE])
      assert.equal(
        classify(backup, [{ label: 'v1', key: base.oldKey, expectTag: 'ONE' }]),
        'v1'
      )
      assert.ok(primary, `primary missing at ${JSON.stringify(context)}`)
      const primaryState = classify(primary, [
        { label: 'restored', key: base.oldKey, expectTag: 'ONE' }
      ])
      assert.ok(
        primaryState === 'restored' || Buffer.compare(primary, corruptBytes) === 0,
        `primary neither corrupt nor restored at ${JSON.stringify(context)}`
      )
    },
    secrets
  )
})

async function makeImportedSource() {
  const dir = makeTempDir()
  try {
    const kdf = makeFastKdf()
    const payload = makePayload('IMPORTED', T0)
    const created = await createVault({
      dir,
      password: IMPORT_PASSWORD,
      payload,
      kdf,
      now: T0
    })
    const key = Buffer.from(created.key)
    created.key.fill(0)
    return {
      bytes: readFileSync(join(dir, PRIMARY_FILE)),
      key,
      payload
    }
  } finally {
    removeDir(dir)
  }
}

test('importVault into empty directory: interruption at every step leaves primary absent or the imported vault', async (t) => {
  const source = await makeImportedSource()
  t.after(() => source.key.fill(0))
  const secrets = fetchSecrets(source.payload)

  await runFaultMatrix(
    t,
    {},
    async (trialDir, fs) => {
      const result = await importVault({
        dir: trialDir,
        importedBytes: source.bytes,
        password: IMPORT_PASSWORD,
        now: T2,
        fs
      })
      result.key.fill(0)
    },
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      assert.equal(existsSync(join(dir, BACKUP_FILE)), false)
      assert.deepEqual(preImportFiles(dir), [])
      if (primary) {
        assert.deepEqual(primary, source.bytes)
        assert.equal(
          classify(primary, [
            { label: 'imported', key: source.key, expectTag: 'IMPORTED' }
          ]),
          'imported',
          JSON.stringify(context)
        )
      }
    },
    secrets
  )
})

test('importVault over an authenticated vault: interruption never damages backup or loses a valid generation', async (t) => {
  const source = await makeImportedSource()
  const scratch = makeTempDir()
  t.after(() => {
    source.key.fill(0)
    removeDir(scratch)
  })
  const base = await makeOldBase(scratch)
  t.after(() => base.oldKey.fill(0))
  const baseFiles = {
    [PRIMARY_FILE]: base.oldPrimaryBytes,
    [BACKUP_FILE]: base.oldBackupBytes
  }
  const secrets = [
    ...fetchSecrets(source.payload),
    ...fetchSecrets(base.v1),
    ...fetchSecrets(base.v2)
  ]

  await runFaultMatrix(
    t,
    baseFiles,
    async (trialDir, fs) => {
      const result = await importVault({
        dir: trialDir,
        importedBytes: source.bytes,
        password: IMPORT_PASSWORD,
        now: T2,
        replace: { confirmed: true, currentKey: base.oldKey },
        fs
      })
      result.key.fill(0)
    },
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      const backup = fileOrNull(dir, BACKUP_FILE)
      assert.ok(primary, `primary missing at ${JSON.stringify(context)}`)
      assert.ok(backup, `backup missing at ${JSON.stringify(context)}`)
      // Import never modifies or promotes over the backup.
      assert.deepEqual(backup, base.oldBackupBytes)
      assert.equal(
        classify(backup, [{ label: 'v1', key: base.oldKey, expectTag: 'ONE' }]),
        'v1'
      )
      const primaryState = classify(primary, [
        { label: 'old', key: base.oldKey, expectTag: 'TWO' },
        { label: 'imported', key: source.key, expectTag: 'IMPORTED' }
      ])
      assert.ok(primaryState, `primary invalid at ${JSON.stringify(context)}`)

      const copies = preImportFiles(dir)
      for (const name of copies) {
        const copy = readFileSync(join(dir, name))
        assert.deepEqual(copy, base.oldPrimaryBytes)
        assert.equal(
          classify(copy, [{ label: 'v2', key: base.oldKey, expectTag: 'TWO' }]),
          'v2'
        )
      }
      // Before replacing an authenticated primary, its authenticated copy must
      // already be durably in place.
      if (primaryState === 'imported') {
        assert.ok(copies.length >= 1, `no pre-import copy at ${JSON.stringify(context)}`)
      }
      // No backup-generation change is allowed during import.
      if (primaryState === 'old') {
        assert.equal(copies.length <= 1, true)
      }
    },
    secrets
  )
})

test('importVault over a damaged primary: interruption keeps damaged bytes copyable and backup untouched', async (t) => {
  const source = await makeImportedSource()
  const scratch = makeTempDir()
  t.after(() => {
    source.key.fill(0)
    removeDir(scratch)
  })
  const base = await makeOldBase(scratch)
  t.after(() => base.oldKey.fill(0))
  const damagedBytes = Buffer.concat([
    Buffer.from('DAMAGED PRIMARY BYTES ', 'utf8'),
    Buffer.from([0, 1, 2])
  ])
  const baseFiles = {
    [PRIMARY_FILE]: damagedBytes,
    [BACKUP_FILE]: base.oldBackupBytes
  }
  const secrets = [
    ...fetchSecrets(source.payload),
    ...fetchSecrets(base.v1),
    ...fetchSecrets(base.v2)
  ]

  await runFaultMatrix(
    t,
    baseFiles,
    async (trialDir, fs) => {
      const result = await importVault({
        dir: trialDir,
        importedBytes: source.bytes,
        password: IMPORT_PASSWORD,
        now: T2,
        replace: { confirmed: true, allowDamagedCurrent: true },
        fs
      })
      result.key.fill(0)
    },
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      const backup = fileOrNull(dir, BACKUP_FILE)
      assert.ok(primary, `primary missing at ${JSON.stringify(context)}`)
      assert.ok(backup, `backup missing at ${JSON.stringify(context)}`)
      assert.deepEqual(backup, base.oldBackupBytes)
      assert.equal(
        classify(backup, [{ label: 'v1', key: base.oldKey, expectTag: 'ONE' }]),
        'v1'
      )
      const primaryState = classify(primary, [
        { label: 'imported', key: source.key, expectTag: 'IMPORTED' }
      ])
      const isDamaged = Buffer.compare(primary, damagedBytes) === 0
      assert.ok(
        primaryState === 'imported' || isDamaged,
        `primary neither damaged nor imported at ${JSON.stringify(context)}`
      )

      const copies = preImportFiles(dir)
      for (const name of copies) {
        const copy = readFileSync(join(dir, name))
        if (name.endsWith('-backup.json')) {
          // The backup copy is preserved alongside the damaged-primary copy.
          assert.deepEqual(copy, base.oldBackupBytes)
        } else {
          assert.deepEqual(copy, damagedBytes)
        }
      }
      if (primaryState === 'imported') {
        assert.ok(copies.length >= 2, `missing copies at ${JSON.stringify(context)}`)
        assert.ok(copies.some((name) => name.endsWith('-backup.json')))
      }
    },
    secrets
  )
})

test('importVault over an oversized primary: interruption keeps oversized bytes copyable and backup untouched', async (t) => {
  const source = await makeImportedSource()
  const scratch = makeTempDir()
  t.after(() => {
    source.key.fill(0)
    removeDir(scratch)
  })
  const base = await makeOldBase(scratch)
  t.after(() => base.oldKey.fill(0))
  const oversizedBytes = Buffer.concat([
    Buffer.from('OVERSIZED DAMAGED PRIMARY START ', 'utf8'),
    Buffer.alloc(MAX_ENVELOPE_BYTES + 4096, 0x5a)
  ])
  const baseFiles = {
    [PRIMARY_FILE]: oversizedBytes,
    [BACKUP_FILE]: base.oldBackupBytes
  }
  const secrets = [
    ...fetchSecrets(source.payload),
    ...fetchSecrets(base.v1),
    ...fetchSecrets(base.v2)
  ]

  await runFaultMatrix(
    t,
    baseFiles,
    async (trialDir, fs) => {
      const result = await importVault({
        dir: trialDir,
        importedBytes: source.bytes,
        password: IMPORT_PASSWORD,
        now: T2,
        replace: { confirmed: true, allowDamagedCurrent: true },
        fs
      })
      result.key.fill(0)
    },
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      const backup = fileOrNull(dir, BACKUP_FILE)
      assert.ok(primary, `primary missing at ${JSON.stringify(context)}`)
      assert.ok(backup, `backup missing at ${JSON.stringify(context)}`)
      assert.deepEqual(backup, base.oldBackupBytes)
      assert.equal(
        classify(backup, [{ label: 'v1', key: base.oldKey, expectTag: 'ONE' }]),
        'v1'
      )
      const primaryState = classify(primary, [
        { label: 'imported', key: source.key, expectTag: 'IMPORTED' }
      ])
      const isOversized = Buffer.compare(primary, oversizedBytes) === 0
      assert.ok(
        primaryState === 'imported' || isOversized,
        `primary neither oversized-original nor imported at ${JSON.stringify(context)}`
      )

      const copies = preImportFiles(dir)
      for (const name of copies) {
        const copy = readFileSync(join(dir, name))
        if (name.endsWith('-backup.json')) {
          // The backup copy is preserved alongside the oversized-primary copy.
          assert.deepEqual(copy, base.oldBackupBytes)
        } else {
          assert.deepEqual(copy, oversizedBytes)
        }
      }
      if (primaryState === 'imported') {
        assert.ok(copies.length >= 2, `missing copies at ${JSON.stringify(context)}`)
        assert.ok(copies.some((name) => name.endsWith('-backup.json')))
      }
    },
    secrets
  )
})

test('importVault with only a backup: interruption never touches the backup and copies it before replacing primary', async (t) => {
  const source = await makeImportedSource()
  const scratch = makeTempDir()
  t.after(() => {
    source.key.fill(0)
    removeDir(scratch)
  })
  const base = await makeOldBase(scratch)
  t.after(() => base.oldKey.fill(0))
  const baseFiles = {
    [BACKUP_FILE]: base.oldBackupBytes
  }
  const secrets = [
    ...fetchSecrets(source.payload),
    ...fetchSecrets(base.v1),
    ...fetchSecrets(base.v2)
  ]

  await runFaultMatrix(
    t,
    baseFiles,
    async (trialDir, fs) => {
      const result = await importVault({
        dir: trialDir,
        importedBytes: source.bytes,
        password: IMPORT_PASSWORD,
        now: T2,
        replace: { confirmed: true },
        fs
      })
      result.key.fill(0)
    },
    async (dir, context) => {
      const primary = fileOrNull(dir, PRIMARY_FILE)
      const backup = fileOrNull(dir, BACKUP_FILE)
      assert.ok(backup, `backup missing at ${JSON.stringify(context)}`)
      assert.deepEqual(backup, base.oldBackupBytes)
      assert.equal(
        classify(backup, [{ label: 'v1', key: base.oldKey, expectTag: 'ONE' }]),
        'v1'
      )
      const primaryState = primary
        ? classify(primary, [
            { label: 'imported', key: source.key, expectTag: 'IMPORTED' }
          ])
        : null
      if (primary) {
        assert.equal(primaryState, 'imported', JSON.stringify(context))
      } else {
        assert.equal(primaryState, null)
      }
      const copies = preImportFiles(dir)
      for (const name of copies) {
        assert.deepEqual(readFileSync(join(dir, name)), base.oldBackupBytes)
      }
      if (primaryState === 'imported') {
        assert.ok(copies.length >= 1, `no backup copy at ${JSON.stringify(context)}`)
      }
    },
    secrets
  )
})
