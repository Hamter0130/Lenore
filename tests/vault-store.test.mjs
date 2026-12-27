// Password-manager phase 2: storage core functional tests. Fake data only,
// temporary folders only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  BACKUP_FILE,
  BACKUP_TMP_FILE,
  PRIMARY_FILE,
  changeMasterPassword,
  createVault,
  getVaultState,
  importVault,
  nodeVaultFs,
  openBackup,
  openPrimary,
  openVault,
  reconcileBackupAfterUnlock,
  restoreFromBackup,
  saveVault,
  vaultDirFor,
  vaultPaths
} from '../src/main/vault/store.ts'
import { VaultError, isVaultError } from '../src/main/vault/errors.ts'
import {
  MAX_ENVELOPE_BYTES,
  parseEnvelope,
  validateVaultPayload
} from '../src/main/vault/limits.ts'
import {
  IMPORT_PASSWORD,
  NEW_PASSWORD,
  OLD_PASSWORD,
  assertNoPlaintextInDir,
  copyVaultDir,
  fetchSecrets,
  makeFastKdf,
  makePayload,
  makeTempDir,
  readDirFiles,
  removeDir,
  tryOpenBackupPayload,
  tryOpenPrimaryPayload
} from './vault-test-helpers.mjs'

const T0 = new Date('2026-12-27T10:00:00.000Z')
const T1 = new Date('2026-12-27T10:01:00.000Z')
const T2 = new Date('2026-12-27T10:02:00.000Z')
const T3 = new Date('2026-12-27T10:03:00.000Z')
const T4 = new Date('2026-12-27T10:04:00.000Z')

async function expectReject(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(isVaultError(error), true, String(error))
    assert.equal(error.code, code)
    return true
  })
}

async function makeVault(dir, password = OLD_PASSWORD, payload = makePayload('ONE')) {
  const created = await createVault({
    dir,
    password,
    payload,
    kdf: makeFastKdf(),
    now: T0
  })
  return created
}

async function latestPayload(dir, password) {
  const opened = await openPrimary({ dir, password })
  const payload = opened.payload
  opened.key.fill(0)
  return payload
}

test('vault directory mapping is userData/lenore-data/vault', () => {
  assert.equal(vaultDirFor('C:/fake/userData'), join('C:/fake/userData', 'lenore-data', 'vault'))
  const paths = vaultPaths('C:/fake/vault')
  assert.equal(paths.primary.endsWith('vault.json'), true)
  assert.equal(paths.backup.endsWith('vault.bak.json'), true)
  assert.equal(paths.primaryTmp.endsWith('vault.json.tmp'), true)
  assert.equal(paths.backupTmp.endsWith('vault.bak.json.tmp'), true)
})

test('createVault writes only ciphertext, round-trips, and refuses over primary or backup', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const payload = makePayload('ONE')
  const created = await createVault({
    dir,
    password: OLD_PASSWORD,
    payload,
    kdf: makeFastKdf(),
    now: T0
  })
  assert.equal(created.key.length, 32)
  assert.equal(created.envelopeBytes.byteLength > 0, true)
  created.key.fill(0)

  assert.deepEqual(readdirSync(dir), [PRIMARY_FILE])
  const raw = readFileSync(join(dir, PRIMARY_FILE))
  const parsed = parseEnvelope(raw)
  assert.equal(parsed.envelope.format, 'lenore-vault')
  assert.equal(parsed.envelope.updatedAt, T0.toISOString())
  assertNoPlaintextInDir(dir, fetchSecrets(payload))

  const state = await getVaultState(dir)
  assert.deepEqual(state, { hasPrimary: true, hasBackup: false })
  assert.deepEqual(await latestPayload(dir, OLD_PASSWORD), payload)
  await expectReject(openPrimary({ dir, password: 'definitely the wrong password' }), 'invalid-password')
  await expectReject(openBackup({ dir, password: OLD_PASSWORD }), 'backup-missing')

  // Refuse to create over an existing primary (even with a different payload).
  const again = createVault({
    dir,
    password: NEW_PASSWORD,
    payload: makePayload('TWO'),
    kdf: makeFastKdf(),
    now: T1
  })
  await expectReject(again, 'vault-present')
  assert.deepEqual(readFileSync(join(dir, PRIMARY_FILE)), raw)

  // Refuse to create when only a corrupt backup exists (no primary).
  const backupOnly = makeTempDir()
  t.after(() => removeDir(backupOnly))
  writeFileSync(join(backupOnly, BACKUP_FILE), 'corrupt backup bytes')
  await expectReject(
    createVault({ dir: backupOnly, password: NEW_PASSWORD, payload: makePayload('TWO'), kdf: makeFastKdf() }),
    'vault-present'
  )
  assert.equal(existsSync(join(backupOnly, PRIMARY_FILE)), false)
  assert.equal(readFileSync(join(backupOnly, BACKUP_FILE), 'utf8'), 'corrupt backup bytes')

  // Refuse to create when only a corrupt primary exists.
  const primaryOnly = makeTempDir()
  t.after(() => removeDir(primaryOnly))
  writeFileSync(join(primaryOnly, PRIMARY_FILE), 'corrupt primary bytes')
  await expectReject(
    createVault({ dir: primaryOnly, password: NEW_PASSWORD, payload: makePayload('TWO'), kdf: makeFastKdf() }),
    'vault-present'
  )
  assert.equal(readFileSync(join(primaryOnly, PRIMARY_FILE), 'utf8'), 'corrupt primary bytes')
})

test('createVault validates password and payload before deriving or creating files', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  await expectReject(
    createVault({ dir, password: 'too short', payload: makePayload('ONE'), kdf: makeFastKdf() }),
    'password-too-short'
  )
  await expectReject(
    createVault({
      dir,
      password: 'x'.repeat(1025),
      payload: makePayload('ONE'),
      kdf: makeFastKdf()
    }),
    'password-too-long'
  )
  const badPayload = makePayload('ONE')
  badPayload.entries[0].url = 'http://insecure.fake.test/'
  badPayload.entries[0].origin = 'http://insecure.fake.test'
  await expectReject(
    createVault({ dir, password: OLD_PASSWORD, payload: badPayload, kdf: makeFastKdf() }),
    'payload-invalid'
  )
  assert.deepEqual(readdirSync(dir), [])
})

test('saveVault promotes authenticated current primary to backup, with fresh nonces', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const v1 = makePayload('ONE')
  const v2 = makePayload('TWO')
  const v3 = makePayload('THREE')

  const created = await createVault({ dir, password: OLD_PASSWORD, payload: v1, kdf: makeFastKdf(), now: T0 })
  created.key.fill(0)
  const primaryV1 = readFileSync(join(dir, PRIMARY_FILE))

  const opened = await openPrimary({ dir, password: OLD_PASSWORD })
  const firstSave = await saveVault({
    dir,
    key: opened.key,
    kdf: opened.kdf,
    payload: v2,
    now: T1
  })
  assert.equal(firstSave.backupPromoted, true)
  assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), primaryV1)
  assert.equal(Buffer.compare(readFileSync(join(dir, PRIMARY_FILE)), primaryV1) !== 0, true)

  const primaryV2 = readFileSync(join(dir, PRIMARY_FILE))
  assert.notEqual(parseEnvelope(primaryV1).envelope.nonce, parseEnvelope(primaryV2).envelope.nonce)
  assert.deepEqual(await latestPayload(dir, OLD_PASSWORD), v2)
  assert.deepEqual(await tryOpenBackupPayload(dir, OLD_PASSWORD), v1)

  const secondSave = await saveVault({
    dir,
    key: opened.key,
    kdf: opened.kdf,
    payload: v3,
    now: T2
  })
  assert.equal(secondSave.backupPromoted, true)
  assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), primaryV2)
  const primaryV3 = readFileSync(join(dir, PRIMARY_FILE))
  assert.notEqual(parseEnvelope(primaryV2).envelope.nonce, parseEnvelope(primaryV3).envelope.nonce)
  assert.notEqual(parseEnvelope(primaryV3).envelope.nonce, parseEnvelope(primaryV1).envelope.nonce)
  assert.deepEqual(await latestPayload(dir, OLD_PASSWORD), v3)
  assert.deepEqual(await tryOpenBackupPayload(dir, OLD_PASSWORD), v2)
  assertNoPlaintextInDir(dir, [...fetchSecrets(v1), ...fetchSecrets(v2), ...fetchSecrets(v3)])
  opened.key.fill(0)
})

test('saveVault leaves existing backup untouched when primary is corrupt, missing, oversized or unauthenticated', async (t) => {
  const setup = async () => {
    const dir = makeTempDir()
    const created = await createVault({
      dir,
      password: OLD_PASSWORD,
      payload: makePayload('ONE'),
      kdf: makeFastKdf(),
      now: T0
    })
    created.key.fill(0)
    const opened = await openPrimary({ dir, password: OLD_PASSWORD })
    await saveVault({ dir, key: opened.key, kdf: opened.kdf, payload: makePayload('TWO'), now: T1 })
    return { dir, key: opened.key, kdf: opened.kdf }
  }

  // Corrupt primary: backup (payload ONE) untouched, save still writes new primary.
  {
    const { dir, key, kdf } = await setup()
    t.after(() => removeDir(dir))
    const backupBefore = readFileSync(join(dir, BACKUP_FILE))
    writeFileSync(join(dir, PRIMARY_FILE), 'corrupt primary garbage')
    const saved = await saveVault({ dir, key, kdf, payload: makePayload('THREE'), now: T2 })
    assert.equal(saved.backupPromoted, false)
    assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), backupBefore)
    assert.deepEqual(await latestPayload(dir, OLD_PASSWORD), makePayload('THREE'))
    assert.deepEqual(await tryOpenBackupPayload(dir, OLD_PASSWORD), makePayload('ONE'))
    key.fill(0)
  }

  // Missing primary: backup untouched, save writes new primary.
  {
    const { dir, key, kdf } = await setup()
    t.after(() => removeDir(dir))
    const backupBefore = readFileSync(join(dir, BACKUP_FILE))
    rmSync(join(dir, PRIMARY_FILE))
    const saved = await saveVault({ dir, key, kdf, payload: makePayload('FOUR'), now: T2 })
    assert.equal(saved.backupPromoted, false)
    assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), backupBefore)
    assert.deepEqual(await latestPayload(dir, OLD_PASSWORD), makePayload('FOUR'))
    key.fill(0)
  }

  // Oversized primary: not parsed; backup untouched; new primary written.
  {
    const { dir, key, kdf } = await setup()
    t.after(() => removeDir(dir))
    const backupBefore = readFileSync(join(dir, BACKUP_FILE))
    writeFileSync(join(dir, PRIMARY_FILE), Buffer.alloc(2 * 1024 * 1024 + 10, 0x7b))
    const saved = await saveVault({ dir, key, kdf, payload: makePayload('FIVE'), now: T2 })
    assert.equal(saved.backupPromoted, false)
    assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), backupBefore)
    assert.deepEqual(await latestPayload(dir, OLD_PASSWORD), makePayload('FIVE'))
    key.fill(0)
  }

  // Wrong current key: primary fails GCM authentication, backup untouched.
  {
    const { dir, key, kdf } = await setup()
    t.after(() => removeDir(dir))
    const backupBefore = readFileSync(join(dir, BACKUP_FILE))
    const wrongKey = randomBytes(32)
    const saved = await saveVault({ dir, key: wrongKey, kdf, payload: makePayload('SIX'), now: T2 })
    assert.equal(saved.backupPromoted, false)
    assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), backupBefore)
    await expectReject(openPrimary({ dir, password: OLD_PASSWORD }), 'invalid-password')
    wrongKey.fill(0)
    key.fill(0)
  }
})

test('saveVault validates payload before writing', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const created = await createVault({ dir, password: OLD_PASSWORD, payload: makePayload('ONE'), kdf: makeFastKdf(), now: T0 })
  created.key.fill(0)
  const opened = await openPrimary({ dir, password: OLD_PASSWORD })
  const bad = makePayload('TWO')
  bad.entries[0].url = 'http://beta.fake.test/'
  await expectReject(openVault({ raw: Buffer.from('{}'), password: OLD_PASSWORD }), 'envelope-invalid')
  await expectReject(saveVault({ dir, key: opened.key, kdf: opened.kdf, payload: bad }), 'payload-invalid')
  assert.deepEqual(readdirSync(dir), [PRIMARY_FILE])
  assert.deepEqual(await latestPayload(dir, OLD_PASSWORD), makePayload('ONE'))
  opened.key.fill(0)
})

test('changeMasterPassword re-encrypts primary and backup under the new password with fresh salts/nonces', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const v1 = makePayload('ONE')
  const v2 = makePayload('TWO')
  const created = await createVault({ dir, password: OLD_PASSWORD, payload: v1, kdf: makeFastKdf(), now: T0 })
  created.key.fill(0)
  const oldPrimary = readFileSync(join(dir, PRIMARY_FILE))
  const opened = await openPrimary({ dir, password: OLD_PASSWORD })
  await saveVault({ dir, key: opened.key, kdf: opened.kdf, payload: v2, now: T1 })
  opened.key.fill(0)
  const oldExport = readFileSync(join(dir, PRIMARY_FILE))
  const oldBackup = readFileSync(join(dir, BACKUP_FILE))
  const oldHeader = parseEnvelope(oldExport).envelope.header

  const changed = await changeMasterPassword({
    dir,
    currentPassword: OLD_PASSWORD,
    nextPassword: NEW_PASSWORD,
    kdf: makeFastKdf(),
    now: T2
  })
  assert.equal(changed.key.length, 32)
  assert.equal(changed.previousExportsUseOldPassword, true)
  changed.key.fill(0)

  const newPrimary = readFileSync(join(dir, PRIMARY_FILE))
  const newBackup = readFileSync(join(dir, BACKUP_FILE))
  assert.notEqual(Buffer.compare(newPrimary, oldExport), 0)
  assert.notEqual(Buffer.compare(newBackup, oldBackup), 0)
  const newParsed = parseEnvelope(newPrimary)
  const backupParsed = parseEnvelope(newBackup)
  assert.notEqual(newParsed.envelope.kdf.salt, parseEnvelope(oldExport).envelope.kdf.salt)
  assert.notEqual(newParsed.envelope.nonce, backupParsed.envelope.nonce)
  assert.notEqual(newParsed.envelope.header, oldHeader)

  assert.deepEqual(await latestPayload(dir, NEW_PASSWORD), v2)
  assert.deepEqual(await tryOpenBackupPayload(dir, NEW_PASSWORD), v2)
  await expectReject(openPrimary({ dir, password: OLD_PASSWORD }), 'invalid-password')
  await expectReject(openBackup({ dir, password: OLD_PASSWORD }), 'invalid-password')

  // Older exported envelopes still open with the old password only.
  const oldOpened = await openVault({ raw: oldExport, password: OLD_PASSWORD })
  assert.deepEqual(oldOpened.payload, v2)
  oldOpened.key.fill(0)
  await expectReject(openVault({ raw: oldExport, password: NEW_PASSWORD }), 'invalid-password')
  assertNoPlaintextInDir(dir, [...fetchSecrets(v1), ...fetchSecrets(v2)])
})

test('changeMasterPassword failures leave files untouched and reject bad current/new passwords', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const created = await createVault({ dir, password: OLD_PASSWORD, payload: makePayload('ONE'), kdf: makeFastKdf(), now: T0 })
  created.key.fill(0)
  const opened = await openPrimary({ dir, password: OLD_PASSWORD })
  await saveVault({ dir, key: opened.key, kdf: opened.kdf, payload: makePayload('TWO'), now: T1 })
  opened.key.fill(0)
  const snapshot = readDirFiles(dir)

  await expectReject(
    changeMasterPassword({ dir, currentPassword: 'wrong current password', nextPassword: NEW_PASSWORD }),
    'invalid-password'
  )
  await expectReject(
    changeMasterPassword({ dir, currentPassword: OLD_PASSWORD, nextPassword: 'short' }),
    'password-too-short'
  )
  await expectReject(
    changeMasterPassword({ dir, currentPassword: OLD_PASSWORD, nextPassword: 'x'.repeat(1025) }),
    'password-too-long'
  )
  assert.deepEqual(readDirFiles(dir), snapshot)

  // Corrupt primary: current vault cannot be authenticated, backup untouched.
  writeFileSync(join(dir, PRIMARY_FILE), 'corrupt primary')
  await expectReject(
    changeMasterPassword({ dir, currentPassword: OLD_PASSWORD, nextPassword: NEW_PASSWORD }),
    'envelope-invalid'
  )
  assert.equal(readFileSync(join(dir, BACKUP_FILE)).toString('base64'), snapshot[BACKUP_FILE].toString('base64'))
  assert.deepEqual(readdirSync(dir).sort(), [BACKUP_FILE, PRIMARY_FILE])

  // Missing primary.
  rmSync(join(dir, PRIMARY_FILE))
  await expectReject(
    changeMasterPassword({ dir, currentPassword: OLD_PASSWORD, nextPassword: NEW_PASSWORD }),
    'vault-missing'
  )
  assert.deepEqual(readdirSync(dir), [BACKUP_FILE])
})

test('restoreFromBackup authenticates the backup before touching the primary', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const v1 = makePayload('ONE')
  const v2 = makePayload('TWO')
  const created = await createVault({ dir, password: OLD_PASSWORD, payload: v1, kdf: makeFastKdf(), now: T0 })
  created.key.fill(0)
  const opened = await openPrimary({ dir, password: OLD_PASSWORD })
  await saveVault({ dir, key: opened.key, kdf: opened.kdf, payload: v2, now: T1 })
  opened.key.fill(0)

  const backupBytes = readFileSync(join(dir, BACKUP_FILE))
  const corruptPrimary = Buffer.from('corrupt primary bytes')
  writeFileSync(join(dir, PRIMARY_FILE), corruptPrimary)

  await expectReject(
    restoreFromBackup({ dir, password: 'wrong restore password' }),
    'invalid-password'
  )
  assert.deepEqual(readFileSync(join(dir, PRIMARY_FILE)), corruptPrimary)
  assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), backupBytes)
  assert.deepEqual(readdirSync(dir).sort(), [BACKUP_FILE, PRIMARY_FILE])

  const restored = await restoreFromBackup({ dir, password: OLD_PASSWORD })
  assert.deepEqual(restored.payload, v1)
  restored.key.fill(0)
  assert.deepEqual(readFileSync(join(dir, PRIMARY_FILE)), backupBytes)
  assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), backupBytes)
  assert.deepEqual(await latestPayload(dir, OLD_PASSWORD), v1)
  assertNoPlaintextInDir(dir, [...fetchSecrets(v1), ...fetchSecrets(v2)])

  // Backup missing: no primary is created.
  const empty = makeTempDir()
  t.after(() => removeDir(empty))
  await expectReject(restoreFromBackup({ dir: empty, password: OLD_PASSWORD }), 'backup-missing')
  assert.deepEqual(readdirSync(empty), [])

  // Backup oversized: rejected before JSON parsing, no primary written.
  const oversized = makeTempDir()
  t.after(() => removeDir(oversized))
  writeFileSync(join(oversized, BACKUP_FILE), Buffer.alloc(2 * 1024 * 1024 + 1, 0x7b))
  await expectReject(restoreFromBackup({ dir: oversized, password: OLD_PASSWORD }), 'envelope-too-large')
  assert.equal(existsSync(join(oversized, PRIMARY_FILE)), false)
})

test('importVault into empty directory adopts imported envelope; wrong password changes nothing', async (t) => {
  const source = makeTempDir()
  const target = makeTempDir()
  const wrongTarget = makeTempDir()
  t.after(() => {
    removeDir(source)
    removeDir(target)
    removeDir(wrongTarget)
  })
  const importedPayload = makePayload('THREE')
  const created = await createVault({
    dir: source,
    password: IMPORT_PASSWORD,
    payload: importedPayload,
    kdf: makeFastKdf(),
    now: T0
  })
  created.key.fill(0)
  const importedBytes = readFileSync(join(source, PRIMARY_FILE))

  await expectReject(
    importVault({ dir: wrongTarget, importedBytes, password: 'wrong imported password' }),
    'invalid-password'
  )
  assert.deepEqual(readdirSync(wrongTarget), [])

  await expectReject(
    importVault({ dir: wrongTarget, importedBytes: Buffer.from('not an envelope'), password: IMPORT_PASSWORD }),
    'envelope-invalid'
  )
  assert.deepEqual(readdirSync(wrongTarget), [])

  const imported = await importVault({ dir: target, importedBytes, password: IMPORT_PASSWORD, now: T1 })
  assert.equal(imported.preImportCopyPath, null)
  assert.equal(imported.currentAuthenticated, null)
  assert.deepEqual(imported.payload, importedPayload)
  imported.key.fill(0)
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), importedBytes)
  assert.deepEqual(readdirSync(target), [PRIMARY_FILE])
  assert.deepEqual(await latestPayload(target, IMPORT_PASSWORD), importedPayload)
  assertNoPlaintextInDir(target, fetchSecrets(importedPayload))
})

test('importVault over an existing vault needs confirmation, makes a timestamped copy and leaves backup untouched', async (t) => {
  const source = makeTempDir()
  const target = makeTempDir()
  t.after(() => {
    removeDir(source)
    removeDir(target)
  })
  const importedPayload = makePayload('IMPORTED')
  const created = await createVault({
    dir: source,
    password: IMPORT_PASSWORD,
    payload: importedPayload,
    kdf: makeFastKdf(),
    now: T0
  })
  created.key.fill(0)
  const importedBytes = readFileSync(join(source, PRIMARY_FILE))

  const currentV1 = makePayload('ONE')
  const currentV2 = makePayload('TWO')
  const current = await createVault({ dir: target, password: OLD_PASSWORD, payload: currentV1, kdf: makeFastKdf(), now: T0 })
  current.key.fill(0)
  const opened = await openPrimary({ dir: target, password: OLD_PASSWORD })
  await saveVault({ dir: target, key: opened.key, kdf: opened.kdf, payload: currentV2, now: T1 })
  const snapshot = readDirFiles(target)
  const oldPrimary = snapshot[PRIMARY_FILE]
  const oldBackup = snapshot[BACKUP_FILE]
  opened.key.fill(0)

  const base = { dir: target, importedBytes, password: IMPORT_PASSWORD, now: T2 }
  await expectReject(importVault(base), 'confirmation-required')
  assert.deepEqual(readDirFiles(target), snapshot)

  await expectReject(importVault({ ...base, replace: { confirmed: true } }), 'current-key-required')
  assert.deepEqual(readDirFiles(target), snapshot)

  await expectReject(
    importVault({ ...base, replace: { confirmed: true, currentKey: randomBytes(32) } }),
    'current-vault-damaged'
  )
  assert.deepEqual(readDirFiles(target), snapshot)

  const unlocked = await openPrimary({ dir: target, password: OLD_PASSWORD })
  const first = await importVault({
    ...base,
    replace: { confirmed: true, currentKey: unlocked.key }
  })
  assert.equal(first.currentAuthenticated, true)
  assert.equal(typeof first.preImportCopyPath, 'string')
  assert.equal(existsSync(first.preImportCopyPath), true)
  assert.deepEqual(readFileSync(first.preImportCopyPath), oldPrimary)
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), importedBytes)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), oldBackup)
  assert.deepEqual(first.payload, importedPayload)
  first.key.fill(0)

  const copyOpened = await openVault({ raw: readFileSync(first.preImportCopyPath), password: OLD_PASSWORD })
  assert.deepEqual(copyOpened.payload, currentV2)
  copyOpened.key.fill(0)
  assert.deepEqual(await latestPayload(target, IMPORT_PASSWORD), importedPayload)
  assert.deepEqual(await tryOpenBackupPayload(target, OLD_PASSWORD), currentV1)
  await expectReject(openPrimary({ dir: target, password: OLD_PASSWORD }), 'invalid-password')

  // Importing again with the same timestamp gets a unique pre-import file name,
  // and never touches the backup.
  const unlockedImported = await openPrimary({ dir: target, password: IMPORT_PASSWORD })
  const third = await importVault({
    ...base,
    now: T2,
    replace: { confirmed: true, currentKey: unlockedImported.key }
  })
  assert.notEqual(third.preImportCopyPath, first.preImportCopyPath)
  assert.match(third.preImportCopyPath, /-2\.json$/)
  assert.equal(existsSync(third.preImportCopyPath), true)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), oldBackup)
  third.key.fill(0)
  unlockedImported.key.fill(0)
  unlocked.key.fill(0)
  assertNoPlaintextInDir(target, [...fetchSecrets(importedPayload), ...fetchSecrets(currentV1), ...fetchSecrets(currentV2)])
})

test('importVault over a damaged primary requires explicit confirmation and keeps a copy of the damaged file', async (t) => {
  const source = makeTempDir()
  const target = makeTempDir()
  t.after(() => {
    removeDir(source)
    removeDir(target)
  })
  const importedPayload = makePayload('IMPORTED')
  const created = await createVault({
    dir: source,
    password: IMPORT_PASSWORD,
    payload: importedPayload,
    kdf: makeFastKdf(),
    now: T0
  })
  created.key.fill(0)
  const importedBytes = readFileSync(join(source, PRIMARY_FILE))

  const currentV1 = makePayload('ONE')
  const currentV2 = makePayload('TWO')
  const current = await createVault({ dir: target, password: OLD_PASSWORD, payload: currentV1, kdf: makeFastKdf(), now: T0 })
  current.key.fill(0)
  const opened = await openPrimary({ dir: target, password: OLD_PASSWORD })
  await saveVault({ dir: target, key: opened.key, kdf: opened.kdf, payload: currentV2, now: T1 })
  opened.key.fill(0)
  const backupBytes = readFileSync(join(target, BACKUP_FILE))
  const damagedBytes = Buffer.concat([Buffer.from('DAMAGED PRIMARY BYTES ', 'utf8'), Buffer.from([0, 1])])
  writeFileSync(join(target, PRIMARY_FILE), damagedBytes)

  const base = {
    dir: target,
    importedBytes,
    password: IMPORT_PASSWORD,
    now: T2
  }
  await expectReject(
    importVault({ ...base, replace: { confirmed: true, currentKey: randomBytes(32) } }),
    'current-vault-damaged'
  )
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), damagedBytes)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), backupBytes)
  assert.deepEqual(readdirSync(target).sort(), [BACKUP_FILE, PRIMARY_FILE])

  await expectReject(importVault({ ...base, replace: { confirmed: true } }), 'current-key-required')

  const imported = await importVault({
    ...base,
    replace: { confirmed: true, allowDamagedCurrent: true }
  })
  assert.equal(imported.currentAuthenticated, false)
  assert.equal(typeof imported.preImportCopyPath, 'string')
  assert.deepEqual(readFileSync(imported.preImportCopyPath), damagedBytes)
  // The backup is never modified or deleted, and a timestamped copy of it is
  // preserved alongside the copy of the damaged primary.
  assert.equal(typeof imported.preImportBackupCopyPath, 'string')
  assert.notEqual(imported.preImportBackupCopyPath, imported.preImportCopyPath)
  assert.deepEqual(readFileSync(imported.preImportBackupCopyPath), backupBytes)
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), importedBytes)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), backupBytes)
  assert.deepEqual(
    readdirSync(target).sort(),
    [
      BACKUP_FILE,
      PRIMARY_FILE,
      imported.preImportCopyPath.split(/[\\/]/).pop(),
      imported.preImportBackupCopyPath.split(/[\\/]/).pop()
    ].sort()
  )
  assert.deepEqual(imported.payload, importedPayload)
  assert.deepEqual(await tryOpenBackupPayload(target, OLD_PASSWORD), currentV1)
  imported.key.fill(0)
  assertNoPlaintextInDir(target, [...fetchSecrets(importedPayload), ...fetchSecrets(currentV1), ...fetchSecrets(currentV2)])
})

test('importVault with only a backup exists copies the backup before replacing primary', async (t) => {
  const source = makeTempDir()
  const target = makeTempDir()
  t.after(() => {
    removeDir(source)
    removeDir(target)
  })
  const importedPayload = makePayload('IMPORTED')
  const created = await createVault({
    dir: source,
    password: IMPORT_PASSWORD,
    payload: importedPayload,
    kdf: makeFastKdf(),
    now: T0
  })
  created.key.fill(0)
  const importedBytes = readFileSync(join(source, PRIMARY_FILE))

  const backupDir = makeTempDir()
  t.after(() => removeDir(backupDir))
  const bCreated = await createVault({ dir: backupDir, password: OLD_PASSWORD, payload: makePayload('ONE'), kdf: makeFastKdf(), now: T0 })
  bCreated.key.fill(0)
  const backupBytes = readFileSync(join(backupDir, PRIMARY_FILE))
  writeFileSync(join(target, BACKUP_FILE), backupBytes)

  await expectReject(
    importVault({ dir: target, importedBytes, password: IMPORT_PASSWORD, now: T1 }),
    'confirmation-required'
  )
  assert.deepEqual(readdirSync(target), [BACKUP_FILE])
  const imported = await importVault({
    dir: target,
    importedBytes,
    password: IMPORT_PASSWORD,
    now: T1,
    replace: { confirmed: true }
  })
  assert.equal(imported.currentAuthenticated, false)
  assert.equal(typeof imported.preImportCopyPath, 'string')
  assert.deepEqual(readFileSync(imported.preImportCopyPath), backupBytes)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), backupBytes)
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), importedBytes)
  imported.key.fill(0)
})

test('oversized primary fails open with envelope-too-large before JSON parsing', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  writeFileSync(join(dir, PRIMARY_FILE), Buffer.alloc(2 * 1024 * 1024 + 1, 0x7b))
  await expectReject(openPrimary({ dir, password: OLD_PASSWORD }), 'envelope-too-large')
  const state = await getVaultState(dir)
  assert.equal(state.hasPrimary, true)
  await expectReject(
    createVault({ dir, password: OLD_PASSWORD, payload: makePayload('ONE'), kdf: makeFastKdf() }),
    'vault-present'
  )
})

test('validateVaultPayload is used when opening and no tmp/backup file ever contains plaintext', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const payload = makePayload('ONE')
  const created = await createVault({ dir, password: OLD_PASSWORD, payload, kdf: makeFastKdf(), now: T0 })
  created.key.fill(0)
  const opened = await openPrimary({ dir, password: OLD_PASSWORD })
  assert.deepEqual(validateVaultPayload(opened.payload), payload)
  opened.key.fill(0)
  assert.deepEqual(readdirSync(dir), [PRIMARY_FILE])
  assertNoPlaintextInDir(dir, fetchSecrets(payload))
})
test('importVault over a damaged or oversized primary copies raw bytes first and aborts if the copy fails', async (t) => {
  const source = makeTempDir()
  const target = makeTempDir()
  const damagedTarget = makeTempDir()
  t.after(() => {
    removeDir(source)
    removeDir(target)
    removeDir(damagedTarget)
  })
  const importedPayload = makePayload('IMPORTED')
  const created = await createVault({
    dir: source,
    password: IMPORT_PASSWORD,
    payload: importedPayload,
    kdf: makeFastKdf(),
    now: T0
  })
  created.key.fill(0)
  const importedBytes = readFileSync(join(source, PRIMARY_FILE))

  // --- Oversized primary (> 2 MiB) with an unrelated valid backup.
  const oversizedBytes = Buffer.concat([
    Buffer.from('OVERSIZED DAMAGED PRIMARY START ', 'utf8'),
    Buffer.alloc(MAX_ENVELOPE_BYTES + 1024, 0x5a)
  ])
  writeFileSync(join(target, PRIMARY_FILE), oversizedBytes)
  const backupBytes = Buffer.from('BACKUP BYTES MUST SURVIVE IMPORT', 'utf8')
  writeFileSync(join(target, BACKUP_FILE), backupBytes)

  const base = { dir: target, importedBytes, password: IMPORT_PASSWORD, now: T2 }
  await expectReject(importVault({ ...base, replace: { confirmed: true } }), 'current-key-required')
  await expectReject(
    importVault({ ...base, replace: { confirmed: true, currentKey: randomBytes(32) } }),
    'current-vault-damaged'
  )
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), oversizedBytes)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), backupBytes)
  assert.deepEqual(readdirSync(target).sort(), [BACKUP_FILE, PRIMARY_FILE])

  // Simulate a copy failure at the raw-copy step: the import must abort and
  // leave the oversized primary and backup untouched.
  const failingFs = {
    ...nodeVaultFs,
    async copyFile() {
      throw new VaultError('io-error', 'copy-injected')
    }
  }
  await expectReject(
    importVault({
      ...base,
      replace: { confirmed: true, allowDamagedCurrent: true },
      fs: failingFs
    }),
    'io-error'
  )
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), oversizedBytes)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), backupBytes)
  assert.deepEqual(readdirSync(target).sort(), [BACKUP_FILE, PRIMARY_FILE])

  // A failure while copying the backup (after the primary copy succeeded) must
  // also abort the import, leaving both originals intact and undeleted.
  let copyCalls = 0
  const failingBackupCopyFs = {
    ...nodeVaultFs,
    async copyFile(from, to) {
      copyCalls += 1
      if (copyCalls === 2) throw new VaultError('io-error', 'backup-copy-injected')
      return nodeVaultFs.copyFile(from, to)
    }
  }
  await expectReject(
    importVault({
      ...base,
      replace: { confirmed: true, allowDamagedCurrent: true },
      fs: failingBackupCopyFs
    }),
    'io-error'
  )
  assert.equal(copyCalls, 2)
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), oversizedBytes)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), backupBytes)

  const imported = await importVault({
    ...base,
    replace: { confirmed: true, allowDamagedCurrent: true }
  })
  assert.equal(imported.currentAuthenticated, false)
  assert.equal(typeof imported.preImportCopyPath, 'string')
  // The raw oversized bytes are preserved byte-for-byte in the timestamped file.
  assert.deepEqual(readFileSync(imported.preImportCopyPath), oversizedBytes)
  // And the backup is copied too, while the original backup stays untouched.
  assert.equal(typeof imported.preImportBackupCopyPath, 'string')
  assert.match(imported.preImportBackupCopyPath, /-backup\.json$/)
  assert.deepEqual(readFileSync(imported.preImportBackupCopyPath), backupBytes)
  assert.deepEqual(readFileSync(join(target, PRIMARY_FILE)), importedBytes)
  assert.deepEqual(readFileSync(join(target, BACKUP_FILE)), backupBytes)
  imported.key.fill(0)

  // --- Ordinary damaged (small, non-envelope) primary: same abort-on-copy rule.
  const damagedBytes = Buffer.concat([Buffer.from('DAMAGED PRIMARY ', 'utf8'), Buffer.from([0, 1, 2])])
  writeFileSync(join(damagedTarget, PRIMARY_FILE), damagedBytes)
  await expectReject(
    importVault({
      dir: damagedTarget,
      importedBytes,
      password: IMPORT_PASSWORD,
      now: T2,
      replace: { confirmed: true, allowDamagedCurrent: true },
      fs: failingFs
    }),
    'io-error'
  )
  assert.deepEqual(readFileSync(join(damagedTarget, PRIMARY_FILE)), damagedBytes)
  assert.deepEqual(readdirSync(damagedTarget), [PRIMARY_FILE])
})

test('reconcileBackupAfterUnlock repairs an old-password backup after an interrupted master change', async (t) => {
  const dir = makeTempDir()
  t.after(() => removeDir(dir))
  const v1 = makePayload('ONE')
  const v2 = makePayload('TWO')
  const created = await createVault({ dir, password: OLD_PASSWORD, payload: v1, kdf: makeFastKdf(), now: T0 })
  created.key.fill(0)
  const opened = await openPrimary({ dir, password: OLD_PASSWORD })
  await saveVault({ dir, key: opened.key, kdf: opened.kdf, payload: v2, now: T1 })
  opened.key.fill(0)
  const oldBackupBytes = readFileSync(join(dir, BACKUP_FILE))
  assert.deepEqual(await tryOpenBackupPayload(dir, OLD_PASSWORD), v1)

  // Interrupt changeMasterPassword after the new primary rename but before the
  // backup re-encryption: primary is now NEW_PASSWORD, backup still OLD_PASSWORD.
  const backupTmpPath = join(dir, BACKUP_TMP_FILE)
  const failBeforeBackupWrite = {
    ...nodeVaultFs,
    async writeFile(path, bytes) {
      if (path === backupTmpPath) throw new VaultError('io-error', 'backup-write-injected')
      return nodeVaultFs.writeFile(path, bytes)
    }
  }
  await expectReject(
    changeMasterPassword({
      dir,
      currentPassword: OLD_PASSWORD,
      nextPassword: NEW_PASSWORD,
      kdf: makeFastKdf(),
      now: T2,
      fs: failBeforeBackupWrite
    }),
    'io-error'
  )
  const unlocked = await openPrimary({ dir, password: NEW_PASSWORD })
  assert.deepEqual(unlocked.payload, v2)
  await expectReject(openPrimary({ dir, password: OLD_PASSWORD }), 'invalid-password')
  assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), oldBackupBytes)
  assert.deepEqual(await tryOpenBackupPayload(dir, OLD_PASSWORD), v1)
  assert.equal(await tryOpenBackupPayload(dir, NEW_PASSWORD), null)

  // A successful unlock reconciles the stale backup under the current key.
  const first = await reconcileBackupAfterUnlock({
    dir,
    key: unlocked.key,
    kdf: unlocked.kdf,
    payload: unlocked.payload,
    now: T3
  })
  assert.equal(first.backupReplaced, true)
  assert.deepEqual(await tryOpenBackupPayload(dir, NEW_PASSWORD), v2)
  assert.equal(await tryOpenBackupPayload(dir, OLD_PASSWORD), null)
  const reconciledBytes = readFileSync(join(dir, BACKUP_FILE))
  assert.notDeepEqual(reconciledBytes, oldBackupBytes)
  // Backup is a fresh-nonce seal, not a byte copy of the primary.
  assert.notDeepEqual(reconciledBytes, readFileSync(join(dir, PRIMARY_FILE)))
  assert.deepEqual(await latestPayload(dir, NEW_PASSWORD), v2)

  // A second unlock leaves an already-current backup byte-for-byte untouched.
  const second = await reconcileBackupAfterUnlock({
    dir,
    key: unlocked.key,
    kdf: unlocked.kdf,
    payload: unlocked.payload,
    now: T4
  })
  assert.equal(second.backupReplaced, false)
  assert.deepEqual(readFileSync(join(dir, BACKUP_FILE)), reconciledBytes)

  // Missing backup is left missing (reconcile only repairs an existing one).
  const emptyDir = makeTempDir()
  t.after(() => removeDir(emptyDir))
  const eCreated = await createVault({ dir: emptyDir, password: OLD_PASSWORD, payload: v1, kdf: makeFastKdf(), now: T0 })
  eCreated.key.fill(0)
  const eOpened = await openPrimary({ dir: emptyDir, password: OLD_PASSWORD })
  const missing = await reconcileBackupAfterUnlock({
    dir: emptyDir,
    key: eOpened.key,
    kdf: eOpened.kdf,
    payload: eOpened.payload,
    now: T3
  })
  assert.equal(missing.backupReplaced, false)
  assert.equal(existsSync(join(emptyDir, BACKUP_FILE)), false)
  eOpened.key.fill(0)
  unlocked.key.fill(0)
})
