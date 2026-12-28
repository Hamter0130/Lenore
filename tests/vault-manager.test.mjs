// Password-manager phase 3 unit tests: operation queue, unlock/lock lifecycle,
// rate limiting, inactivity auto-lock, shell/auth operations, clipboard
// policy wiring and the bounded password generator. Uses fake data, temp
// folders and an injected fast/fake KDF where possible; no Electron needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  createVaultManager,
  EXPORT_EXTENSION,
  exportDefaultName,
  RATE_LIMIT_BASE_THROTTLE_MS,
  RATE_LIMIT_MAX_ATTEMPTS,
  RATE_LIMIT_MAX_THROTTLE_MS,
  MAX_QUERY_CHARS
} from '../src/main/vault/manager.ts'
import { nodeVaultFs, openVault, vaultPaths } from '../src/main/vault/store.ts'
import {
  GeneratorInputError,
  MAX_GENERATED_LENGTH,
  MIN_GENERATED_LENGTH,
  generatePassword,
  validateGeneratorInput
} from '../src/main/vault/generator.ts'
import {
  CLIPBOARD_RAW_MIMES,
  CLIPBOARD_DWORD_ZERO,
  isZeroDword,
  protectedClipboardWrite,
  writeProtectedClipboard
} from '../src/main/vault/clipboard.ts'
import {
  IMPORT_PASSWORD,
  NEW_PASSWORD,
  OLD_PASSWORD,
  assertNoPlaintextInDir,
  makeFastKdf,
  makeTempDir,
  readDirFiles,
  removeDir,
  tryOpenBackupPayload,
  tryOpenPrimaryPayload
} from './vault-test-helpers.mjs'

const PASSWORD_A = 'FAKE-PASSWORD-A'
const PASSWORD_B = 'FAKE-PASSWORD-B'
const PASSWORD_C = 'FAKE-PASSWORD-C'

function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

async function waitFor(predicate, timeoutMs = 3000) {
  const start = Date.now()
  for (;;) {
    if (predicate()) return
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout')
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function makeFakeTimers() {
  let nextId = 1
  let now = 0
  const timers = new Map()
  return {
    now: () => now,
    setTimer(fn, ms) {
      const id = nextId++
      timers.set(id, { at: now + ms, fn })
      return id
    },
    clearTimer(id) {
      timers.delete(id)
    },
    pendingCount: () => timers.size,
    async advance(ms) {
      const target = now + ms
      for (;;) {
        let chosenId = null
        let chosen = null
        for (const [id, timer] of timers) {
          if (timer.at > target) continue
          if (!chosen || timer.at < chosen.at || (timer.at === chosen.at && id < chosenId)) {
            chosen = timer
            chosenId = id
          }
        }
        if (!chosen) break
        timers.delete(chosenId)
        now = chosen.at
        chosen.fn()
        await Promise.resolve()
        await Promise.resolve()
        await new Promise((resolve) => setImmediate(resolve))
      }
      now = target
    }
  }
}

function makeFakeClipboard(options = {}) {
  const state = {
    text: '',
    raw: new Map(),
    clears: 0,
    writes: [],
    rawMode: options.rawMode ?? 'ok',
    writeGate: null,
    onWriteEntered: null
  }
  const port = {
    async write(payload) {
      state.writes.push({
        text: payload.text,
        raw: payload.raw.map((entry) => ({
          mime: entry.mime,
          bytes: Uint8Array.from(entry.bytes)
        }))
      })
      if (state.onWriteEntered) {
        const cb = state.onWriteEntered
        state.onWriteEntered = null
        cb()
      }
      if (state.writeGate) await state.writeGate
      state.text = payload.text
      state.raw = new Map(payload.raw.map((entry) => [entry.mime, Uint8Array.from(entry.bytes)]))
    },
    async readText() {
      return state.text
    },
    async readRaw(mime) {
      if (state.rawMode === 'missing') return null
      const bytes = state.raw.get(mime)
      if (!bytes) return null
      if (state.rawMode === 'nonzero') return Uint8Array.from([1, 0, 0, 0])
      return Uint8Array.from(bytes)
    },
    async clear() {
      state.clears++
      state.text = ''
      state.raw = new Map()
    }
  }
  return { port, state }
}

function makeHookedFs(hooks = {}) {
  const log = []
  let activeWrites = 0
  let maxActiveWrites = 0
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
      log.push(name)
      if (hooks.before) await hooks.before(name, args)
      if (name === 'writeFile') {
        activeWrites++
        if (activeWrites > maxActiveWrites) maxActiveWrites = activeWrites
      }
      try {
        const result = await nodeVaultFs[name](...args)
        if (hooks.after) await hooks.after(name, args, result)
        return result
      } finally {
        if (name === 'writeFile') activeWrites--
      }
    }
  }
  return {
    fs,
    log: () => [...log],
    maxConcurrentWrites: () => maxActiveWrites,
    resetConcurrency: () => {
      maxActiveWrites = 0
    }
  }
}

function makeSetup(dir, options = {}) {
  const clipboardPair = options.clipboardPair ?? makeFakeClipboard()
  const timers = options.timers ?? makeFakeTimers()
  const events = []
  let closeCalls = 0
  const manager = createVaultManager({
    dir,
    clipboard: clipboardPair.port,
    fs: options.fs,
    kdfFactory: options.kdfFactory ?? (() => makeFastKdf()),
    now: options.now,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    emit: (channel, payload) => events.push({ channel, payload }),
    closeAuthWindow: () => {
      closeCalls++
    },
    pickImportPath: options.pickImportPath,
    pickExportPath: options.pickExportPath,
    autoLockMs: options.autoLockMs,
    clipboardClearMs: options.clipboardClearMs,
    rateLimit: options.rateLimit
  })
  return {
    manager,
    clipboard: clipboardPair.state,
    timers,
    events,
    closeCalls: () => closeCalls,
    lockedEvents: () => events.filter((e) => e.channel === 'vault:locked').map((e) => e.payload)
  }
}

function withTempDir(fn) {
  return async () => {
    const dir = makeTempDir()
    try {
      await fn(dir)
    } finally {
      removeDir(dir)
    }
  }
}

function slowScryptKdfFactory() {
  return () => ({ name: 'scrypt', N: 131072, r: 8, p: 1, salt: randomBytes(16) })
}

async function createUnlocked(setup, password = OLD_PASSWORD) {
  const res = await setup.manager.create(password)
  assert.deepEqual(res, { ok: true })
}

async function addEntry(manager, password = PASSWORD_A, extra = {}) {
  const res = await manager.save({
    title: 'Alpha',
    url: 'https://alpha.example.test/login',
    username: 'alice',
    password,
    notes: 'note A',
    ...extra
  })
  assert.equal(res.ok, true, JSON.stringify(res))
  return res.id
}

async function writeImportedEnvelope(password, payload, tag) {
  const dir = makeTempDir('lenore-import-src-')
  try {
    const manager = createVaultManager({
      dir,
      clipboard: makeFakeClipboard().port,
      kdfFactory: () => makeFastKdf()
    })
    const created = await manager.create(password)
    assert.deepEqual(created, { ok: true })
    for (const entry of payload.entries) {
      const saved = await manager.save({
        title: entry.title,
        url: entry.url,
        username: entry.username,
        password: entry.password,
        notes: entry.notes
      })
      assert.equal(saved.ok, true, JSON.stringify(saved))
    }
    await manager.lock('manual')
    const bytes = readFileSync(vaultPaths(dir).primary)
    const file = join(makeTempDir('lenore-import-file-'), tag + '.lenorevault')
    writeFileSync(file, bytes)
    return { file, bytes }
  } finally {
    removeDir(dir)
  }
}

// --- generator ---------------------------------------------------------------

test('generator validates bounds and classes strictly', () => {
  assert.equal(MIN_GENERATED_LENGTH, 8)
  assert.equal(MAX_GENERATED_LENGTH, 128)
  assert.throws(() => validateGeneratorInput(null), GeneratorInputError)
  assert.throws(() => validateGeneratorInput([]), GeneratorInputError)
  assert.throws(
    () => validateGeneratorInput({ length: 7, upper: true, lower: true, digits: true, symbols: true }),
    GeneratorInputError
  )
  assert.throws(
    () => validateGeneratorInput({ length: 129, upper: true, lower: true, digits: true, symbols: true }),
    GeneratorInputError
  )
  assert.throws(
    () => validateGeneratorInput({ length: 12.5, upper: true, lower: true, digits: true, symbols: true }),
    GeneratorInputError
  )
  assert.throws(
    () => validateGeneratorInput({ length: 16, upper: false, lower: false, digits: false, symbols: false }),
    GeneratorInputError
  )
  assert.throws(
    () => validateGeneratorInput({ length: 16, upper: 1, lower: true, digits: true, symbols: true }),
    GeneratorInputError
  )
  // Bounds are inclusive.
  const min = validateGeneratorInput({ length: 8, upper: true, lower: true, digits: true, symbols: true })
  assert.equal(min.length, 8)
  const max = validateGeneratorInput({ length: 128, upper: false, lower: true, digits: false, symbols: true })
  assert.deepEqual(max.classes, ['lower', 'symbols'])
})

test('generator produces requested length and at least one char per enabled class', () => {
  const sets = {
    upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    lower: 'abcdefghijklmnopqrstuvwxyz',
    digits: '0123456789',
    symbols: '!@#$%^&*()-_=+[]{};:,.?/'
  }
  for (let run = 0; run < 40; run++) {
    const input = { length: 8 + (run % 40), upper: true, lower: true, digits: true, symbols: true }
    const password = generatePassword(input)
    assert.equal(password.length, input.length)
    for (const [name, chars] of Object.entries(sets)) {
      assert.ok(
        [...password].some((ch) => chars.includes(ch)),
        'missing class ' + name + ' in ' + password
      )
    }
  }
  const digitsOnly = generatePassword({ length: 32, upper: false, lower: false, digits: true, symbols: false })
  assert.match(digitsOnly, /^[0-9]{32}$/)
  const lowerOnly = generatePassword({ length: 32, upper: false, lower: true, digits: false, symbols: false })
  assert.match(lowerOnly, /^[a-z]{32}$/)
})

test('generator uses unbiased rejection sampling with injected randomness', () => {
  // digits pool length 10 -> rejection limit is 250, so byte 250 is rejected
  // and the next byte (5) selects index 5 ('5').
  const scripted = [250, 5]
  let cursor = 0
  const random = () => {
    const value = scripted[cursor % scripted.length]
    cursor++
    return Uint8Array.from([value])
  }
  const password = generatePassword(
    { length: 8, upper: false, lower: false, digits: true, symbols: false },
    random
  )
  assert.equal(password, '55555555')
  // Fisher-Yates on a same-class password makes no observable difference,
  // and every draw went through the rejection path for byte 250.
  assert.ok(cursor >= 8 * 2)

  // A byte source that never leaves the rejection range fails closed.
  let calls = 0
  const alwaysReject = () => {
    calls++
    return Uint8Array.from([255])
  }
  assert.throws(
    () =>
      generatePassword(
        { length: 8, upper: false, lower: false, digits: true, symbols: false },
        alwaysReject
      ),
    GeneratorInputError
  )
  assert.ok(calls >= 100_000)
})

// --- clipboard policy --------------------------------------------------------

test('clipboard policy builds exclusion markers and verifies read-back', async () => {
  const payload = protectedClipboardWrite('fake-secret-value')
  assert.equal(payload.text, 'fake-secret-value')
  assert.deepEqual(
    payload.raw.map((entry) => entry.mime),
    [...CLIPBOARD_RAW_MIMES]
  )
  assert.equal(CLIPBOARD_RAW_MIMES.length, 3)
  for (const mime of CLIPBOARD_RAW_MIMES) {
    assert.match(mime, /^electron application\/osclipboard;format="[A-Za-z]+"$/)
  }
  for (const entry of payload.raw) {
    assert.equal(CLIPBOARD_DWORD_ZERO.byteLength, 4)
    assert.deepEqual([...entry.bytes], [0, 0, 0, 0])
  }
  assert.equal(isZeroDword(Uint8Array.from([0, 0, 0, 0])), true)
  assert.equal(isZeroDword(Uint8Array.from([0, 0, 0])), false)
  assert.equal(isZeroDword(Uint8Array.from([0, 0, 1, 0])), false)
  assert.equal(isZeroDword(null), false)

  const makePort = (rawMode) => {
    let text = ''
    let raw = new Map()
    return {
      async write(write) {
        text = write.text
        raw = new Map(write.raw.map((e) => [e.mime, Uint8Array.from(e.bytes)]))
      },
      async readText() {
        return text
      },
      async readRaw(mime) {
        if (rawMode === 'missing') return null
        const value = raw.get(mime)
        if (!value) return null
        if (rawMode === 'nonzero') return Uint8Array.from([1, 0, 0, 0])
        return value
      },
      async clear() {
        text = ''
      }
    }
  }

  assert.deepEqual(await writeProtectedClipboard(makePort('ok'), 'secret'), {
    historyExcluded: true,
    textMatches: true
  })
  assert.deepEqual(await writeProtectedClipboard(makePort('missing'), 'secret'), {
    historyExcluded: false,
    textMatches: true
  })
  assert.deepEqual(await writeProtectedClipboard(makePort('nonzero'), 'secret'), {
    historyExcluded: false,
    textMatches: true
  })
})

// --- lifecycle and shell operations -----------------------------------------

test('create/unlock/save/list/edit/delete/search work through the manager', withTempDir(async (dir) => {
  const setup = makeSetup(dir)
  const { manager } = setup

  assert.deepEqual(await manager.create('too-short'), { ok: false, error: 'invalid' })
  assert.deepEqual(await manager.create(123), { ok: false, error: 'invalid' })
  await createUnlocked(setup)
  assert.deepEqual(await manager.create(NEW_PASSWORD), { ok: false, error: 'vault-present' })

  const status = await manager.status()
  assert.deepEqual(Object.keys(status).sort(), [
    'autoLockMs',
    'clipboardClearMs',
    'clipboardWarning',
    'exists',
    'hasBackup',
    'locked'
  ])
  assert.equal(status.exists, true)
  assert.equal(status.locked, false)
  assert.equal(status.clipboardWarning, false)

  const emptyList = await manager.list()
  assert.deepEqual(emptyList, { ok: true, entries: [] })

  const idA = await addEntry(manager)
  const savedB = await manager.save({
    title: 'Beta Mail',
    url: 'https://beta.example.test:8443/inbox',
    username: 'bob',
    password: PASSWORD_B
  })
  assert.equal(savedB.ok, true)
  const idB = savedB.id
  assert.notEqual(idA, idB)

  const all = await manager.list()
  assert.equal(all.ok, true)
  assert.equal(all.entries.length, 2)
  assert.deepEqual(Object.keys(all.entries[0]).sort(), [
    'id',
    'origin',
    'title',
    'updatedAt',
    'username'
  ])
  assert.deepEqual(
    all.entries.map((e) => e.id).sort(),
    [idA, idB].sort()
  )
  for (const entry of all.entries) {
    const text = JSON.stringify(entry)
    assert.equal(text.includes(PASSWORD_A), false)
    assert.equal(text.includes(PASSWORD_B), false)
    assert.equal(text.includes('note A'), false)
  }

  assert.equal((await manager.list('alpha')).entries.length, 1)
  assert.equal((await manager.list('ALICE')).entries[0].id, idA)
  assert.equal((await manager.list('alpha.example.test')).entries[0].id, idA)
  assert.equal((await manager.list('beta')).entries[0].origin, 'https://beta.example.test:8443')
  assert.deepEqual(await manager.list('no-such-entry'), { ok: true, entries: [] })
  assert.deepEqual(await manager.list('   '), { ok: true, entries: all.entries })
  assert.deepEqual(await manager.list('x'.repeat(MAX_QUERY_CHARS + 1)), {
    ok: false,
    error: 'invalid-input'
  })
  assert.deepEqual(await manager.list(42), { ok: false, error: 'invalid-input' })

  const edit = await manager.getForEdit(idA)
  assert.equal(edit.ok, true)
  assert.deepEqual(Object.keys(edit.entry).sort(), [
    'hasPassword',
    'id',
    'notes',
    'title',
    'url',
    'username'
  ])
  assert.equal('password' in edit.entry, false)
  assert.equal(edit.entry.hasPassword, true)
  assert.equal(edit.entry.url, 'https://alpha.example.test/login')
  assert.equal(edit.entry.notes, 'note A')
  assert.deepEqual(await manager.getForEdit('missing-id'), { ok: false, error: 'not-found' })
  assert.deepEqual(await manager.getForEdit(12), { ok: false, error: 'invalid-input' })
  assert.deepEqual(await manager.getForEdit('x'.repeat(129)), { ok: false, error: 'invalid-input' })

  // Blank or omitted password keeps the existing one on edit.
  const edited = await manager.save({
    id: idA,
    title: 'Alpha Updated',
    url: 'https://alpha.example.test/login',
    username: 'alice',
    password: '',
    notes: 'note updated'
  })
  assert.deepEqual(edited, { ok: true, id: idA })
  const copyAfterEdit = await manager.copy(idA, 'password')
  assert.equal(copyAfterEdit.ok, true)
  assert.equal(setup.clipboard.text, PASSWORD_A)
  const copyUser = await manager.copy(idA, 'username')
  assert.equal(copyUser.ok, true)
  assert.equal(setup.clipboard.text, 'alice')
  const omitPassword = await manager.save({
    id: idA,
    title: 'Alpha Updated',
    url: 'https://alpha.example.test/login',
    username: 'alice',
    notes: 'note updated 2'
  })
  assert.deepEqual(omitPassword, { ok: true, id: idA })
  await manager.copy(idA, 'password')
  assert.equal(setup.clipboard.text, PASSWORD_A)

  // A non-empty password replaces the stored one.
  await manager.save({
    id: idA,
    title: 'Alpha Updated',
    url: 'https://alpha.example.test/login',
    username: 'alice',
    password: PASSWORD_C
  })
  await manager.copy(idA, 'password')
  assert.equal(setup.clipboard.text, PASSWORD_C)

  // URL and field validation.
  for (const bad of [
    { title: 'X', url: 'http://insecure.example.test/', username: 'u' },
    { title: 'X', url: 'javascript:alert(1)', username: 'u' },
    { title: 'X', url: 'https://user:pass@example.test/', username: 'u' },
    { title: 'X', url: ' https://example.test/', username: 'u' },
    { title: 'X', url: '', username: 'u' },
    { title: 'X', url: 'https://example.test/' + 'a'.repeat(4097), username: 'u' },
    { title: 't'.repeat(257), url: 'https://example.test/', username: 'u' },
    { title: 'X', url: 'https://example.test/', username: 'u'.repeat(513) },
    { title: 'X', url: 'https://example.test/', username: 'u', notes: 'n'.repeat(10001) },
    { title: 'X', url: 'https://example.test/', username: 'u', password: 'p'.repeat(4097) },
    { title: 'X', url: 'https://example.test/' }
  ]) {
    assert.deepEqual(await manager.save(bad), { ok: false, error: 'invalid-input' }, JSON.stringify(bad).slice(0, 80))
  }
  assert.deepEqual(await manager.save(null), { ok: false, error: 'invalid-input' })
  assert.deepEqual(
    await manager.save({ id: 'missing-id', title: 'X', url: 'https://example.test/', username: 'u' }),
    { ok: false, error: 'not-found' }
  )
  assert.deepEqual(
    await manager.save({ id: 5, title: 'X', url: 'https://example.test/', username: 'u' }),
    { ok: false, error: 'invalid-input' }
  )

  // Delete + persistence across lock/unlock.
  assert.deepEqual(await manager.remove(idB), { ok: true })
  assert.deepEqual(await manager.remove(idB), { ok: false, error: 'not-found' })
  assert.deepEqual(await manager.remove(123), { ok: false, error: 'invalid-input' })
  await manager.lock('manual')
  assert.deepEqual(await manager.unlock('wrong-password-123456'), { ok: false, error: 'invalid' })
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  const afterReload = await manager.list()
  assert.equal(afterReload.ok, true)
  assert.equal(afterReload.entries.length, 1)
  assert.equal(afterReload.entries[0].title, 'Alpha Updated')
  assert.equal(afterReload.entries[0].origin, 'https://alpha.example.test')

  const files = readDirFiles(dir)
  assert.ok(Object.keys(files).includes('vault.json'))
  assertNoPlaintextInDir(dir, ['FAKE-PASSWORD', 'Alpha Updated', 'alice', 'note updated'])
}))

test('removeAll requires the master password, keeps a separate timestamped encrypted backup, and normal saves never overwrite it', withTempDir(async (dir) => {
  let failRename = false
  let importPath = ''
  const hooks = makeHookedFs({
    before: async (name) => {
      if (name === 'rename' && failRename) throw new Error('simulated disk failure')
    }
  })
  const setup = makeSetup(dir, {
    fs: hooks.fs,
    pickImportPath: async () => importPath
  })
  const { manager } = setup
  const deleteAllFiles = () =>
    readdirSync(dir).filter((name) => /^vault\.pre-delete-all-.*\.json$/.test(name))

  // Locked even with the right master password.
  assert.deepEqual(await manager.removeAll(OLD_PASSWORD), { ok: false, error: 'locked' })
  await createUnlocked(setup)

  // Empty vault: password is still verified, nothing is written.
  assert.deepEqual(await manager.removeAll(OLD_PASSWORD), {
    ok: true,
    deleted: 0,
    backupFileName: null
  })
  assert.equal(existsSync(vaultPaths(dir).backup), false, 'empty no-op must not write')
  assert.deepEqual(deleteAllFiles(), [])

  const idA = await addEntry(manager)
  const savedB = await manager.save({
    title: 'Beta Mail',
    url: 'https://beta.example.test/login',
    username: 'bob',
    password: PASSWORD_B
  })
  assert.equal(savedB.ok, true)
  const idB = savedB.id
  const primaryBefore = readFileSync(vaultPaths(dir).primary)
  const backupBefore = readFileSync(vaultPaths(dir).backup)

  // Wrong master password changes nothing and creates no delete-all backup.
  assert.deepEqual(await manager.removeAll('wrong-password-123456'), {
    ok: false,
    error: 'invalid'
  })
  assert.deepEqual(readFileSync(vaultPaths(dir).primary), primaryBefore)
  assert.deepEqual(readFileSync(vaultPaths(dir).backup), backupBefore)
  assert.deepEqual(deleteAllFiles(), [])
  assert.equal((await manager.list()).entries.length, 2)

  // A failed backup/write leaves primary, backup and in-memory entries intact.
  failRename = true
  assert.deepEqual(await manager.removeAll(OLD_PASSWORD), { ok: false, error: 'io-error' })
  failRename = false
  assert.deepEqual(readFileSync(vaultPaths(dir).primary), primaryBefore)
  assert.deepEqual(readFileSync(vaultPaths(dir).backup), backupBefore)
  assert.equal((await manager.list()).entries.length, 2)
  assert.deepEqual(deleteAllFiles(), [], 'failed backup leaves no timestamped copy')

  const deleted = await manager.removeAll(OLD_PASSWORD)
  assert.equal(deleted.ok, true)
  assert.equal(deleted.deleted, 2)
  assert.match(deleted.backupFileName, /^vault\.pre-delete-all-.*\.json$/)
  const deleteAllPath = join(dir, deleted.backupFileName)
  assert.equal(existsSync(deleteAllPath), true)
  assert.deepEqual(
    readFileSync(deleteAllPath),
    primaryBefore,
    'separate backup must preserve the encrypted primary bytes'
  )
  const openedBackup = await openVault({ raw: readFileSync(deleteAllPath), password: OLD_PASSWORD })
  openedBackup.key.fill(0)
  assert.deepEqual(
    openedBackup.payload.entries.map((entry) => entry.id).sort(),
    [idA, idB].sort()
  )
  assert.deepEqual(await manager.list(), { ok: true, entries: [] })

  // The regular backup promotion also still happens on delete-all.
  assert.deepEqual(readFileSync(vaultPaths(dir).backup), primaryBefore)
  const promotedBackup = await tryOpenBackupPayload(dir, OLD_PASSWORD)
  assert.ok(promotedBackup, 'backup must open with the master password')
  assert.deepEqual(
    promotedBackup.entries.map((entry) => entry.id).sort(),
    [idA, idB].sort()
  )
  assert.equal(JSON.stringify(await manager.list()).includes(PASSWORD_A), false)
  assert.equal(JSON.stringify(await manager.list()).includes(PASSWORD_B), false)
  assert.equal(
    setup.events.filter((event) => event.channel === 'vault:changed').at(-1).payload.locked,
    false
  )

  // A second delete on the now-empty vault is a no-op that adds no backup.
  const emptyPrimary = readFileSync(vaultPaths(dir).primary)
  assert.deepEqual(await manager.removeAll(OLD_PASSWORD), {
    ok: true,
    deleted: 0,
    backupFileName: null
  })
  assert.deepEqual(readFileSync(vaultPaths(dir).primary), emptyPrimary)
  assert.deepEqual(deleteAllFiles(), [deleted.backupFileName])

  // Normal saves after delete-all never overwrite the timestamped backup.
  const savedC = await manager.save({
    title: 'Gamma',
    url: 'https://gamma.example.test/',
    username: 'carol',
    password: PASSWORD_C
  })
  assert.equal(savedC.ok, true)
  const savedD = await manager.save({
    title: 'Delta',
    url: 'https://delta.example.test/',
    username: 'dave',
    password: 'FAKE-PASSWORD-D'
  })
  assert.equal(savedD.ok, true)
  assert.deepEqual(readFileSync(deleteAllPath), primaryBefore)
  const stillOpen = await openVault({ raw: readFileSync(deleteAllPath), password: OLD_PASSWORD })
  stillOpen.key.fill(0)
  assert.deepEqual(
    stillOpen.payload.entries.map((entry) => entry.id).sort(),
    [idA, idB].sort()
  )
  assert.notDeepEqual(
    readFileSync(vaultPaths(dir).backup),
    primaryBefore,
    'normal backup promotion moved on to newer saves'
  )

  // Restore the deleted logins from the timestamped backup through the
  // encrypted import path (locked vault: confirm replace + damaged current).
  await manager.lock('manual')
  importPath = deleteAllPath
  assert.deepEqual(await manager.pickImportFile(), {
    ok: true,
    picked: true,
    fileName: deleted.backupFileName
  })
  assert.deepEqual(
    await manager.importFile(OLD_PASSWORD, { confirmReplace: true, allowDamagedCurrent: true }),
    { ok: true }
  )
  const restored = await manager.list()
  assert.equal(restored.ok, true)
  assert.deepEqual(
    restored.entries.map((entry) => entry.id).sort(),
    [idA, idB].sort()
  )
  assert.deepEqual(
    readFileSync(deleteAllPath),
    primaryBefore,
    'restore leaves the delete-all backup untouched'
  )
  assertNoPlaintextInDir(dir, [PASSWORD_A, PASSWORD_B, 'Alpha', 'Beta Mail', 'alice', 'bob'])

  await manager.lock('manual')
  assert.deepEqual(await manager.removeAll(OLD_PASSWORD), { ok: false, error: 'locked' })
}))

test('removeAll cancel and lock during deletion abort before the final write', withTempDir(async (dir) => {
  let gate = null
  let entered = null
  let hold = false
  const hooks = makeHookedFs({
    before: async (name, args) => {
      if (name === 'rename' && hold && String(args[1]).includes('vault.pre-delete-all-')) {
        hold = false
        entered.resolve()
        await gate.promise
      }
    }
  })
  const setup = makeSetup(dir, { fs: hooks.fs, autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  await addEntry(manager, PASSWORD_A, { title: 'Entry A' })
  const savedB = await manager.save({
    title: 'Beta Mail',
    url: 'https://beta.example.test/',
    username: 'bob',
    password: PASSWORD_B
  })
  assert.equal(savedB.ok, true)
  const primaryBefore = readFileSync(vaultPaths(dir).primary)
  const deleteAllFiles = () =>
    readdirSync(dir).filter((name) => /^vault\.pre-delete-all-.*\.json$/.test(name))

  // Cancel (auth window closed) while the encrypted backup is being created
  // aborts before saveVault, leaving the vault and entries intact.
  gate = deferred()
  entered = deferred()
  hold = true
  const pendingCancel = manager.removeAll(OLD_PASSWORD)
  await entered.promise
  manager.cancelAuth()
  gate.resolve()
  assert.deepEqual(await pendingCancel, { ok: false, error: 'cancelled' })
  assert.deepEqual(readFileSync(vaultPaths(dir).primary), primaryBefore)
  assert.equal((await manager.list()).entries.length, 2)
  assert.deepEqual(deleteAllFiles(), [], 'cancelled delete-all must not leave a backup')

  // Lock while delete-all is in flight: no deletion, result locked.
  gate = deferred()
  entered = deferred()
  hold = true
  const pendingLock = manager.removeAll(OLD_PASSWORD)
  await entered.promise
  await manager.lock('manual')
  gate.resolve()
  assert.deepEqual(await pendingLock, { ok: false, error: 'locked' })
  assert.equal(manager.isLocked(), true)
  assert.deepEqual(readFileSync(vaultPaths(dir).primary), primaryBefore)
  assert.deepEqual(deleteAllFiles(), [], 'locked delete-all must not leave a backup')
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  const list = await manager.list()
  assert.equal(list.ok, true)
  assert.deepEqual(list.entries.map((entry) => entry.title).sort(), ['Beta Mail', 'Entry A'])
}))

test('removeAll cancel and lock during the final save abort before replacing the primary', withTempDir(async (dir) => {
  let gate = null
  let entered = null
  let hold = false
  const hooks = makeHookedFs({
    before: async (name, args) => {
      if (
        name === 'readFileBounded' &&
        hold &&
        String(args[0]).endsWith('vault.json') &&
        existsSync(vaultPaths(dir).primaryTmp)
      ) {
        hold = false
        entered.resolve()
        await gate.promise
      }
    }
  })
  const setup = makeSetup(dir, { fs: hooks.fs, autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  await addEntry(manager, PASSWORD_A, { title: 'Entry A' })
  assert.equal(
    (
      await manager.save({
        title: 'Beta Mail',
        url: 'https://beta.example.test/',
        username: 'bob',
        password: PASSWORD_B
      })
    ).ok,
    true
  )
  const primaryBefore = readFileSync(vaultPaths(dir).primary)
  const deleteAllFiles = () =>
    readdirSync(dir).filter((name) => /^vault\.pre-delete-all-.*\.json$/.test(name))

  // Cancel after saveVault wrote the empty vault to its temp file, while it
  // is verifying the current primary: the primary must not be replaced and
  // the fresh delete-all backup must be removed.
  gate = deferred()
  entered = deferred()
  hold = true
  const pendingCancel = manager.removeAll(OLD_PASSWORD)
  await entered.promise
  manager.cancelAuth()
  gate.resolve()
  assert.deepEqual(await pendingCancel, { ok: false, error: 'cancelled' })
  assert.deepEqual(readFileSync(vaultPaths(dir).primary), primaryBefore)
  assert.equal((await manager.list()).entries.length, 2)
  assert.deepEqual(deleteAllFiles(), [], 'cancelled delete-all must not leave a backup')

  // Lock at the same point: no rename, result locked, entries intact.
  gate = deferred()
  entered = deferred()
  hold = true
  const pendingLock = manager.removeAll(OLD_PASSWORD)
  await entered.promise
  await manager.lock('manual')
  gate.resolve()
  assert.deepEqual(await pendingLock, { ok: false, error: 'locked' })
  assert.equal(manager.isLocked(), true)
  assert.deepEqual(readFileSync(vaultPaths(dir).primary), primaryBefore)
  assert.deepEqual(deleteAllFiles(), [], 'locked delete-all must not leave a backup')
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  const list = await manager.list()
  assert.equal(list.ok, true)
  assert.deepEqual(list.entries.map((entry) => entry.title).sort(), ['Beta Mail', 'Entry A'])
}))

test('removeAll reports a committed delete when the vault locks during the final rename', withTempDir(async (dir) => {
  let gate = null
  let entered = null
  let hold = false
  const hooks = makeHookedFs({
    before: async (name, args) => {
      if (
        name === 'rename' &&
        hold &&
        String(args[0]).endsWith('vault.json.tmp') &&
        String(args[1]).endsWith('vault.json')
      ) {
        hold = false
        entered.resolve()
        await gate.promise
      }
    }
  })
  const setup = makeSetup(dir, { fs: hooks.fs, autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  await addEntry(manager, PASSWORD_A, { title: 'Entry A' })
  assert.equal(
    (
      await manager.save({
        title: 'Beta Mail',
        url: 'https://beta.example.test/',
        username: 'bob',
        password: PASSWORD_B
      })
    ).ok,
    true
  )
  const deleteAllFiles = () =>
    readdirSync(dir).filter((name) => /^vault\.pre-delete-all-.*\.json$/.test(name))

  gate = deferred()
  entered = deferred()
  hold = true
  const pending = manager.removeAll(OLD_PASSWORD)
  await entered.promise
  await manager.lock('manual')
  gate.resolve()
  const result = await pending
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.deleted, 2)
  assert.match(result.backupFileName, /^vault\.pre-delete-all-.*\.json$/)
  assert.equal(result.lockedAfterWrite, true)
  assert.equal(deleteAllFiles().length, 1, 'committed delete keeps the timestamped backup')
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  const list = await manager.list()
  assert.equal(list.ok, true)
  assert.deepEqual(list.entries, [])
}))

test('removeAll shares auth throttling for wrong master passwords and resets on success', withTempDir(async (dir) => {
  let clock = 1_000_000
  const setup = makeSetup(dir, {
    now: () => clock,
    rateLimit: { maxAttempts: 2, baseThrottleMs: 1000, maxThrottleMs: 5000 }
  })
  const { manager } = setup
  await createUnlocked(setup)
  await addEntry(manager)
  assert.deepEqual(await manager.removeAll('wrong-password-123456'), {
    ok: false,
    error: 'invalid'
  })
  assert.deepEqual(await manager.removeAll('wrong-password-123456'), {
    ok: false,
    error: 'invalid'
  })
  // Throttled before any KDF work, even with the correct password.
  assert.deepEqual(await manager.removeAll(OLD_PASSWORD), { ok: false, error: 'throttled' })
  assert.equal((await manager.list()).entries.length, 1)
  clock += 1000
  const ok = await manager.removeAll(OLD_PASSWORD)
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.equal(ok.deleted, 1)

  // A successful delete-all reset the failure counter.
  const added = await manager.save({
    title: 'Again',
    url: 'https://again.example.test/',
    username: 'again',
    password: PASSWORD_A
  })
  assert.equal(added.ok, true)
  assert.deepEqual(await manager.removeAll('wrong-password-123456'), {
    ok: false,
    error: 'invalid'
  })
  const resetOk = await manager.removeAll(OLD_PASSWORD)
  assert.equal(resetOk.ok, true, JSON.stringify(resetOk))
  assert.equal(resetOk.deleted, 1)
}))

test('locked manager refuses shell operations and lock wipes key and decrypted state', withTempDir(async (dir) => {
  const setup = makeSetup(dir)
  const { manager } = setup

  assert.deepEqual(await manager.list(), { ok: false, error: 'locked' })
  assert.deepEqual(await manager.getForEdit('x'), { ok: false, error: 'locked' })
  assert.deepEqual(
    await manager.save({ title: 'X', url: 'https://example.test/', username: 'u' }),
    { ok: false, error: 'locked' }
  )
  assert.deepEqual(await manager.remove('x'), { ok: false, error: 'locked' })
  assert.deepEqual(
    await manager.generate({ length: 12, upper: true, lower: true, digits: true, symbols: true }),
    { ok: false, error: 'locked' }
  )
  assert.deepEqual(await manager.copy('x', 'password'), { ok: false, error: 'locked' })
  assert.equal((await manager.status()).locked, true)

  await createUnlocked(setup)
  const id = await addEntry(manager)
  // Internal state is inspected only to prove zeroization on lock.
  const key = manager.unlocked.key
  const entries = manager.unlocked.payload.entries
  assert.equal(key.length, 32)
  assert.ok([...key].some((b) => b !== 0))
  assert.ok(entries.length > 0)

  await manager.lock('manual')
  assert.equal(manager.isLocked(), true)
  assert.equal(manager.unlocked, null)
  assert.ok([...key].every((b) => b === 0), 'key bytes must be zeroed')
  assert.equal(entries.length, 0, 'decrypted entries must be dropped')
  assert.deepEqual(setup.lockedEvents(), [{ reason: 'manual' }])
  assert.equal((await manager.status()).locked, true)
  assert.deepEqual(await manager.list(), { ok: false, error: 'locked' })
  assert.deepEqual(await manager.copy(id, 'password'), { ok: false, error: 'locked' })

  // Lock reasons are carried through verbatim.
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  for (const reason of ['lock-screen', 'suspend', 'shutdown', 'quit', 'window-closed', 'inactivity']) {
    await manager.lock(reason)
    assert.deepEqual(setup.lockedEvents().at(-1), { reason })
    assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  }
}))

test('generator via manager validates input and fails closed when locked', withTempDir(async (dir) => {
  const setup = makeSetup(dir)
  await createUnlocked(setup)
  const ok = await setup.manager.generate({ length: 24, upper: true, lower: true, digits: true, symbols: false })
  assert.equal(ok.ok, true)
  assert.equal(ok.password.length, 24)
  assert.match(ok.password, /^[A-Za-z0-9]{24}$/)
  assert.deepEqual(await setup.manager.generate({ length: 4, upper: true, lower: false, digits: false, symbols: false }), {
    ok: false,
    error: 'invalid-input'
  })
  assert.deepEqual(await setup.manager.generate({ length: 24, upper: false, lower: false, digits: false, symbols: false }), {
    ok: false,
    error: 'invalid-input'
  })
}))

// --- clipboard through manager ----------------------------------------------

test('copy writes protected clipboard, reports only status and auto-clears on timer', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { clipboardClearMs: 5000, autoLockMs: 60000 })
  const { manager, clipboard, timers } = setup
  await createUnlocked(setup)
  const id = await addEntry(manager)

  const res = await manager.copy(id, 'password')
  assert.deepEqual(res, { ok: true, clearedInMs: 5000, historyExcluded: true })
  assert.deepEqual(Object.keys(res).sort(), ['clearedInMs', 'historyExcluded', 'ok'])
  assert.equal(JSON.stringify(res).includes(PASSWORD_A), false)
  assert.equal(clipboard.text, PASSWORD_A)
  for (const mime of CLIPBOARD_RAW_MIMES) {
    assert.equal(isZeroDword(clipboard.raw.get(mime)), true, mime)
  }
  assert.equal((await manager.status()).clipboardWarning, false)

  await timers.advance(4999)
  assert.equal(clipboard.clears, 0)
  assert.equal(clipboard.text, PASSWORD_A)
  await timers.advance(1)
  assert.equal(clipboard.clears, 1)
  assert.equal(clipboard.text, '')

  // Never clobber clipboard content the user replaced after our copy.
  const second = await manager.copy(id, 'password')
  assert.equal(second.ok, true)
  clipboard.text = 'user clipboard data'
  await timers.advance(5000)
  assert.equal(clipboard.clears, 1)
  assert.equal(clipboard.text, 'user clipboard data')

  // A new copy replaces the old timer: the old deadline cannot clear it early.
  const third = await manager.copy(id, 'password')
  assert.equal(third.ok, true)
  await timers.advance(4000)
  await manager.copy(id, 'username')
  assert.equal(clipboard.text, 'alice')
  await timers.advance(4999)
  assert.equal(clipboard.clears, 1)
  assert.equal(clipboard.text, 'alice')
  await timers.advance(1)
  assert.equal(clipboard.clears, 2)
  assert.equal(clipboard.text, '')

  // Lock clears the clipboard only if it still holds our secret.
  await manager.copy(id, 'password')
  await manager.lock('manual')
  assert.equal(clipboard.clears, 3)
  assert.equal(clipboard.text, '')
  await manager.unlock(OLD_PASSWORD)
  await manager.copy(id, 'password')
  clipboard.text = 'user clipboard data'
  const clearsBeforeLock = clipboard.clears
  await manager.lock('manual')
  assert.equal(clipboard.clears, clearsBeforeLock)
  assert.equal(clipboard.text, 'user clipboard data')

  // Bad copy inputs.
  await manager.unlock(OLD_PASSWORD)
  assert.deepEqual(await manager.copy('missing-id', 'password'), { ok: false, error: 'not-found' })
  assert.deepEqual(await manager.copy(id, 'notes'), { ok: false, error: 'invalid-input' })
  assert.deepEqual(await manager.copy(id, 12), { ok: false, error: 'invalid-input' })
  assert.deepEqual(await manager.copy(null, 'password'), { ok: false, error: 'invalid-input' })
  const emptyId = await addEntry(manager, '', { title: 'No Password' })
  assert.deepEqual(await manager.copy(emptyId, 'password'), { ok: false, error: 'invalid-input' })
  await timers.advance(5000)
}))

test('isCopiedSecret flags raw and reformatted copies of the copied vault secret', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { clipboardClearMs: 5000, autoLockMs: 60000 })
  const { manager, clipboard, timers } = setup
  await createUnlocked(setup)
  const id = await addEntry(manager)

  // Nothing copied yet: even the future secret is not flagged.
  assert.equal(manager.isCopiedSecret(PASSWORD_A), false)
  assert.equal(manager.isCopiedSecret(''), false)
  assert.equal(manager.isCopiedSecret(null), false)

  assert.equal((await manager.copy(id, 'password')).ok, true)
  assert.equal(clipboard.text, PASSWORD_A)
  assert.equal(manager.isCopiedSecret(PASSWORD_A), true)
  assert.equal(manager.isCopiedSecret(' ' + PASSWORD_A + '\n'), true)
  assert.equal(manager.isCopiedSecret(JSON.stringify({ lenoreCaseCard: { content: PASSWORD_A } })), true)
  assert.equal(manager.isCopiedSecret(JSON.stringify({ around: 'prefix ' + PASSWORD_A })), true)
  assert.equal(manager.isCopiedSecret(JSON.stringify(PASSWORD_A)), true)
  assert.equal(manager.isCopiedSecret('FAKE-PASSWORD-B'), false)
  assert.equal(manager.isCopiedSecret('unrelated clipboard text'), false)

  // Still refused after the pending timer expires (secret was overwritten with
  // a card that embeds it; the clipboard itself holds the secret formatted).
  clipboard.text = JSON.stringify({ lenoreCaseCard: { content: PASSWORD_A } })
  await timers.advance(5000)
  assert.equal(manager.isCopiedSecret(JSON.stringify({ lenoreCaseCard: { content: PASSWORD_A } })), true)
  assert.equal(manager.isCopiedSecret(JSON.stringify({ lenoreCaseCard: { content: 'safe' } })), false)
  assert.equal(manager.isCopiedSecret(''), false)
}))

test('copy marks the secret sensitive before writing and stays blocked after a partial failure', withTempDir(async (dir) => {
  const pair = makeFakeClipboard()
  const setup = makeSetup(dir, { clipboardPair: pair, clipboardClearMs: 5000, autoLockMs: 60000 })
  const { manager, timers } = setup
  await createUnlocked(setup)
  const cardSecret = JSON.stringify({
    lenoreCaseCard: {
      id: 'card-race',
      type: 'note',
      title: 'Race',
      content: PASSWORD_A,
      x: 0,
      y: 0,
      rot: 0,
      priority: 'low'
    }
  })
  const id = await addEntry(manager, cardSecret)

  // During the clipboard write, before it resolves, the copied secret must
  // already be flagged sensitive so the card channel cannot return it.
  const entered = deferred()
  const gate = deferred()
  pair.state.onWriteEntered = () => entered.resolve()
  pair.state.writeGate = gate.promise
  const copyPromise = manager.copy(id, 'password')
  await entered.promise
  assert.equal(pair.state.text, '', 'fake clipboard has not stored the secret yet')
  assert.equal(manager.isCopiedSecret(cardSecret), true, 'card-shaped secret must be blocked mid-copy')
  gate.resolve()
  assert.equal((await copyPromise).ok, true)
  assert.equal(pair.state.text, cardSecret)

  // A partial write failure (text landed, then verification threw) must leave
  // the card channel blocked rather than silently unmarked.
  await manager.lock('manual')
  await manager.unlock(OLD_PASSWORD)
  const id2 = await addEntry(manager, cardSecret)
  const originalWrite = pair.port.write
  pair.port.write = async (payload) => {
    await originalWrite(payload)
    throw new Error('partial clipboard failure after write')
  }
  const failed = await manager.copy(id2, 'password')
  assert.deepEqual(failed, { ok: false, error: 'io-error' })
  assert.equal(pair.state.text, cardSecret, 'secret did land before the failure')
  assert.equal(manager.isCopiedSecret(cardSecret), true, 'partial failure must stay blocked')
  await timers.advance(5000)
  assert.equal(manager.isCopiedSecret(cardSecret), true, 'still blocked after failure timer')
}))

test('isCopiedSecret checks decoded JSON values so escaped forms of the secret are refused', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { clipboardClearMs: 5000, autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  const id = await addEntry(manager)
  assert.equal((await manager.copy(id, 'password')).ok, true)

  const unicodeEscape = (s) =>
    [...s].map((ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')).join('')
  const escapedCard = (contentJson) =>
    '{"lenoreCaseCard":{"id":"c1","type":"note","title":"t","content":' +
    contentJson +
    ',"x":0,"y":0,"rot":0,"priority":"low"}}'

  // Fully \uXXXX-escaped secret inside an otherwise valid strict card payload.
  const fullyEscaped = escapedCard('"' + unicodeEscape(PASSWORD_A) + '"')
  assert.notEqual(fullyEscaped, JSON.stringify({ lenoreCaseCard: { content: PASSWORD_A } }))
  assert.equal(fullyEscaped.includes(PASSWORD_A), false)
  assert.equal(manager.isCopiedSecret(fullyEscaped), true, 'unicode-escaped secret must be refused')

  // Mixed escaping (only some characters escaped) plus JSON string line breaks.
  const mixed = escapedCard('"FAKE-PASS\\u0057ORD-A"')
  assert.equal(manager.isCopiedSecret(mixed), true, 'partially escaped secret must be refused')

  // A JSON card whose decoded content is unrelated stays allowed.
  const safeCard = escapedCard('"nothing secret here"')
  assert.equal(manager.isCopiedSecret(safeCard), false)
  // Non-JSON escaped text is harmless and not falsely flagged.
  assert.equal(manager.isCopiedSecret(unicodeEscape(PASSWORD_A)), false)
}))

test('unverified clipboard exclusion sets and clears the clipboard warning', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { clipboardPair: makeFakeClipboard({ rawMode: 'missing' }) })
  const { manager, clipboard } = setup
  await createUnlocked(setup)
  const id = await addEntry(manager)
  const res = await manager.copy(id, 'password')
  assert.deepEqual(res, { ok: true, clearedInMs: 20000, historyExcluded: false })
  assert.equal(clipboard.text, PASSWORD_A)
  assert.equal((await manager.status()).clipboardWarning, true)
  await manager.lock('manual')
  assert.equal((await manager.status()).clipboardWarning, false)
  assert.equal(clipboard.text, '')

  const setup2 = makeSetup(dir, { clipboardPair: makeFakeClipboard({ rawMode: 'nonzero' }) })
  await setup2.manager.unlock(OLD_PASSWORD)
  const id2 = (await setup2.manager.list()).entries[0].id
  const res2 = await setup2.manager.copy(id2, 'password')
  assert.equal(res2.ok, true)
  assert.equal(res2.historyExcluded, false)
  assert.equal((await setup2.manager.status()).clipboardWarning, true)
}))

test('lock during an in-flight clipboard copy clears the secret and returns locked', withTempDir(async (dir) => {
  const pair = makeFakeClipboard()
  const setup = makeSetup(dir, { clipboardPair: pair })
  const { manager, timers } = setup
  await createUnlocked(setup)
  const id = await addEntry(manager)

  const entered = deferred()
  const gate = deferred()
  pair.state.onWriteEntered = () => entered.resolve()
  pair.state.writeGate = gate.promise

  const copyPromise = manager.copy(id, 'password')
  await entered.promise
  const lockPromise = manager.lock('manual')
  gate.resolve()
  await lockPromise
  const res = await copyPromise
  assert.deepEqual(res, { ok: false, error: 'locked' })
  assert.equal(pair.state.text, '')
  assert.ok(pair.state.clears >= 1)
  assert.equal(timers.pendingCount(), 0)
  assert.equal((await manager.status()).clipboardWarning, false)
}))

// --- auto-lock and rate limiting --------------------------------------------

test('inactivity auto-lock fires, resets on activity and re-arms only after unlock', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { autoLockMs: 1000, clipboardClearMs: 5000 })
  const { manager, timers, events } = setup
  await createUnlocked(setup)
  const id = await addEntry(manager)
  assert.equal(timers.pendingCount(), 1)

  await timers.advance(600)
  const listed = await manager.list()
  assert.equal(listed.ok, true)
  assert.equal(listed.entries.length, 1)
  // Activity restarted the auto-lock countdown.
  await timers.advance(999)
  assert.equal(manager.isLocked(), false)
  await timers.advance(1)
  assert.equal(manager.isLocked(), true)
  assert.deepEqual(setup.lockedEvents().at(-1), { reason: 'inactivity' })
  assert.equal(timers.pendingCount(), 0)
  assert.deepEqual(await manager.list(), { ok: false, error: 'locked' })

  const eventCount = events.length
  await timers.advance(5000)
  assert.equal(events.length, eventCount, 'no repeated lock events')

  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  assert.equal(timers.pendingCount(), 1)
  const copied = await manager.copy(id, 'password')
  assert.equal(copied.ok, true)
  // copy activity reset auto-lock and added a clipboard timer; lock clears both.
  assert.equal(timers.pendingCount(), 2)
  await manager.lock('manual')
  assert.equal(timers.pendingCount(), 0)
  assert.equal(setup.clipboard.text, '')
}))

test('failed auth attempts are throttled with exponential backoff and reset on success', withTempDir(async (dir) => {
  let clock = 1_000_000
  const setup = makeSetup(dir, { now: () => clock, autoLockMs: 60_000 })
  const { manager } = setup
  await createUnlocked(setup)
  await manager.lock('manual')

  assert.equal(RATE_LIMIT_MAX_ATTEMPTS, 5)
  for (let i = 0; i < RATE_LIMIT_MAX_ATTEMPTS; i++) {
    const res = await manager.unlock('wrong-password-123456')
    assert.deepEqual(res, { ok: false, error: 'invalid' }, 'attempt ' + i)
  }
  // Throttled before any KDF work, even with the right password.
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'throttled' })
  assert.deepEqual(await manager.create(NEW_PASSWORD), { ok: false, error: 'vault-present' })

  clock += RATE_LIMIT_BASE_THROTTLE_MS - 1
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'throttled' })
  clock += 1
  // Throttle expired; the right password succeeds and resets the counter.
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  // Successful auth must reset: five fresh failures are needed to throttle again.
  await manager.lock('manual')
  for (let i = 0; i < RATE_LIMIT_MAX_ATTEMPTS; i++) {
    assert.deepEqual(await manager.unlock('wrong-password-123456'), { ok: false, error: 'invalid' })
  }
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'throttled' })

  // The 6th failure only happens after the 30s throttle expires; it then
  // throttles for 60s, and each further failure doubles up to the 5 minute cap.
  let delay = RATE_LIMIT_BASE_THROTTLE_MS
  clock += delay - 1
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'throttled' })
  clock += 1
  assert.deepEqual(await manager.unlock('wrong-password-123456'), {
    ok: false,
    error: 'invalid'
  })
  delay = RATE_LIMIT_BASE_THROTTLE_MS * 2
  for (const nextDelay of [120_000, 240_000, RATE_LIMIT_MAX_THROTTLE_MS, RATE_LIMIT_MAX_THROTTLE_MS]) {
    assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'throttled' })
    clock += delay - 1
    assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'throttled' })
    clock += 1
    assert.deepEqual(await manager.unlock('wrong-password-123456'), {
      ok: false,
      error: 'invalid'
    })
    delay = nextDelay
  }
  // Final capped throttle window, then success resets and unlocks.
  clock += delay - 1
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'throttled' })
  clock += 1
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  assert.equal(manager.isLocked(), false)
  assert.equal(RATE_LIMIT_MAX_THROTTLE_MS, 5 * 60_000)
}))

// --- queue, concurrency, locking during work --------------------------------

test('queue serializes concurrent requests with no lost updates or overlapping writes', withTempDir(async (dir) => {
  const hooks = makeHookedFs({
    before: async (name) => {
      if (name === 'writeFile') await sleep(5)
    }
  })
  const setup = makeSetup(dir, { fs: hooks.fs, autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  hooks.resetConcurrency()

  const saves = []
  for (let i = 0; i < 6; i++) {
    saves.push(
      manager.save({
        title: 'Concurrent ' + i,
        url: 'https://concurrent' + i + '.example.test/',
        username: 'user' + i,
        password: 'FAKE-PASSWORD-' + i
      })
    )
  }
  const listPromise = manager.list()
  const results = await Promise.all(saves)
  for (const result of results) assert.equal(result.ok, true, JSON.stringify(result))
  const ids = results.map((r) => r.id)
  assert.equal(new Set(ids).size, 6)
  assert.equal(hooks.maxConcurrentWrites(), 1, 'vault writes must never overlap')

  const listed = await listPromise
  assert.equal(listed.ok, true)
  assert.equal(listed.entries.length, 6)

  // Queue continues after a failed operation.
  const failed = await manager.save({ title: 'Bad', url: 'http://insecure.example.test/', username: 'u' })
  assert.deepEqual(failed, { ok: false, error: 'invalid-input' })
  const afterFailure = await manager.remove(ids[0])
  assert.deepEqual(afterFailure, { ok: true })
  const finalList = await manager.list()
  assert.equal(finalList.entries.length, 5)

  // Persisted state matches after a fresh unlock.
  await manager.lock('manual')
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  const reloaded = await manager.list()
  assert.equal(reloaded.entries.length, 5)
  assert.equal(reloaded.entries.some((e) => e.id === ids[0]), false)
  assert.equal(hooks.maxConcurrentWrites(), 1)
}))

test('concurrent unlock requests are serialized and both settle', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { autoLockMs: 60000 })
  await createUnlocked(setup)
  await addEntry(setup.manager)
  await setup.manager.lock('manual')

  const [a, b, c] = await Promise.all([
    setup.manager.unlock(OLD_PASSWORD),
    setup.manager.unlock('wrong-password-123456'),
    setup.manager.unlock(OLD_PASSWORD)
  ])
  assert.deepEqual(a, { ok: true })
  assert.deepEqual(b, { ok: false, error: 'invalid' })
  assert.deepEqual(c, { ok: true })
  assert.equal(setup.manager.isLocked(), false)
  const listed = await setup.manager.list()
  assert.equal(listed.ok, true)
  assert.equal(listed.entries.length, 1)
}))

test('lock during a save wipes state, discards queued work and reports locked', withTempDir(async (dir) => {
  let holdFinalRename = false
  let renameGate = null
  let renameEntered = null
  const hooks = makeHookedFs({
    before: async (name, args) => {
      if (name === 'rename' && String(args[1]).endsWith('vault.json') && holdFinalRename) {
        holdFinalRename = false
        renameEntered.resolve()
        await renameGate.promise
      }
    }
  })
  const setup = makeSetup(dir, { fs: hooks.fs, autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  const idA = await addEntry(manager, PASSWORD_A, { title: 'Entry A' })

  renameGate = deferred()
  renameEntered = deferred()
  holdFinalRename = true

  // Start a save that is paused right before the final atomic rename.
  const saveB = manager.save({
    title: 'Entry B',
    url: 'https://bravo.example.test/',
    username: 'bob',
    password: PASSWORD_B
  })
  await renameEntered.promise
  // More work queues behind the in-flight save.
  const saveC = manager.save({
    title: 'Entry C',
    url: 'https://charlie.example.test/',
    username: 'carol',
    password: PASSWORD_C
  })
  const queuedList = manager.list()

  const key = manager.unlocked.key
  const entries = manager.unlocked.payload.entries
  assert.ok([...key].some((b) => b !== 0))
  assert.ok(entries.length > 0)

  const lockStart = Date.now()
  await manager.lock('manual')
  assert.ok(Date.now() - lockStart < 2000, 'lock must not wait for the queue')
  assert.equal(manager.isLocked(), true)
  assert.equal(manager.unlocked, null)
  assert.ok([...key].every((b) => b === 0))
  assert.equal(entries.length, 0)

  // Let the in-flight atomic write finish.
  renameGate.resolve()
  const [resB, resC, resList] = await Promise.all([saveB, saveC, queuedList])
  assert.deepEqual(resB, { ok: false, error: 'locked' })
  assert.deepEqual(resC, { ok: false, error: 'locked' })
  assert.deepEqual(resList, { ok: false, error: 'locked' })
  assert.equal(manager.isLocked(), true)
  assert.deepEqual(await manager.copy(idA, 'password'), { ok: false, error: 'locked' })

  // The in-flight write already completed atomically on disk; queued C never ran.
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  const listed = await manager.list()
  assert.equal(listed.ok, true)
  assert.deepEqual(
    listed.entries.map((e) => e.title).sort(),
    ['Entry A', 'Entry B']
  )
}))

test('lock during key derivation discards the result for unlock and create', withTempDir(async (dir) => {
  const setup = makeSetup(dir, {
    kdfFactory: slowScryptKdfFactory(),
    autoLockMs: 60000
  })
  const { manager } = setup
  await createUnlocked(setup)
  await addEntry(manager)
  await manager.lock('manual')

  // Slow KDF (~250ms) so the lock lands in the middle of derivation.
  const unlockPromise = manager.unlock(OLD_PASSWORD)
  await sleep(80)
  assert.equal(manager.isLocked(), true, 'unlock must not adopt state before derivation ends')
  const lockStart = Date.now()
  await manager.lock('lock-screen')
  assert.ok(Date.now() - lockStart < 100, 'lock is urgent and not queued behind KDF')
  const unlockRes = await unlockPromise
  assert.deepEqual(unlockRes, { ok: false, error: 'locked' })
  assert.equal(manager.isLocked(), true)
  assert.equal(manager.unlocked, null)
  assert.deepEqual(setup.lockedEvents().at(-1), { reason: 'lock-screen' })
  assert.deepEqual(await manager.list(), { ok: false, error: 'locked' })

  // Cancel (auth window closed) aborts an in-flight derivation as cancelled.
  const cancelPromise = manager.unlock(OLD_PASSWORD)
  await sleep(40)
  manager.cancelAuth()
  const cancelRes = await cancelPromise
  assert.deepEqual(cancelRes, { ok: false, error: 'cancelled' })
  assert.equal(manager.isLocked(), true)

  // The manager is still usable after locking/cancelling during derivation.
  const okPromise = manager.unlock(OLD_PASSWORD)
  await sleep(40)
  // A lock while a queued unlock is waiting also discards it.
  const queued = manager.unlock(OLD_PASSWORD)
  await manager.lock('manual')
  assert.deepEqual(await okPromise, { ok: false, error: 'locked' })
  assert.deepEqual(await queued, { ok: false, error: 'locked' })
  assert.equal(manager.isLocked(), true)

  // Lock during create's key derivation: nothing is written or adopted.
  const dir2 = join(dir, 'created-during-lock')
  const createSetup = makeSetup(dir2, {
    kdfFactory: slowScryptKdfFactory(),
    autoLockMs: 60000
  })
  const createPromise = createSetup.manager.create(OLD_PASSWORD)
  await sleep(80)
  await createSetup.manager.lock('manual')
  assert.deepEqual(await createPromise, { ok: false, error: 'locked' })
  assert.equal(createSetup.manager.isLocked(), true)
  assert.equal(existsSync(vaultPaths(dir2).primary), false)
  assert.equal(existsSync(vaultPaths(dir2).backup), false)

  // And a create that is not interrupted still works with the slow KDF.
  const createOk = createSetup.manager.create(OLD_PASSWORD)
  assert.deepEqual(await createOk, { ok: true })
  assert.equal(createSetup.manager.isLocked(), false)
}))

// --- auth flows --------------------------------------------------------------

test('change master password rotates credentials and re-creates the backup under the new password', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  await addEntry(manager)
  // A second save promotes the first authenticated primary to the backup.
  await manager.save({
    title: 'Second',
    url: 'https://second.example.test/',
    username: 'second',
    password: PASSWORD_B
  })
  const hadBackup = (await manager.status()).hasBackup
  assert.equal(hadBackup, true)

  assert.deepEqual(await manager.changeMaster('wrong-current-123456', NEW_PASSWORD), {
    ok: false,
    error: 'invalid'
  })
  assert.deepEqual(await manager.changeMaster(OLD_PASSWORD, 'short'), { ok: false, error: 'invalid' })
  assert.deepEqual(await manager.changeMaster(OLD_PASSWORD, NEW_PASSWORD), { ok: true })
  assert.equal(manager.isLocked(), false)
  const listed = await manager.list()
  assert.equal(listed.ok, true)
  assert.equal(listed.entries.length, 2)
  await manager.lock('manual')

  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'invalid' })
  assert.deepEqual(await manager.unlock(NEW_PASSWORD), { ok: true })
  const after = await manager.list()
  assert.equal(after.entries.length, 2)
  assert.equal(after.entries.some((e) => e.title === 'Alpha'), true)
  const fromDisk = await tryOpenPrimaryPayload(dir, NEW_PASSWORD)
  assert.ok(fromDisk && fromDisk.entries.length === 2)
  assert.equal(await tryOpenPrimaryPayload(dir, OLD_PASSWORD), null)
  const backupNew = await tryOpenBackupPayload(dir, NEW_PASSWORD)
  assert.ok(backupNew && backupNew.entries.length >= 1, 'backup must open with new password')
  assert.equal(await tryOpenBackupPayload(dir, OLD_PASSWORD), null, 'backup must not open with old password')
  assertNoPlaintextInDir(dir, ['FAKE-PASSWORD', 'Alpha', 'Second', 'second@'])
}))

test('restore backup recovers a missing or corrupt primary and rejects bad passwords', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  await addEntry(manager)
  await manager.save({
    title: 'Second',
    url: 'https://second.example.test/',
    username: 'second',
    password: PASSWORD_B
  })
  assert.equal((await manager.status()).hasBackup, true)
  await manager.lock('manual')

  // Wrong password and missing primary.
  rmSync(vaultPaths(dir).primary)
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'unavailable' })
  assert.deepEqual(await manager.restoreBackup('wrong-password-123456'), {
    ok: false,
    error: 'invalid'
  })
  assert.deepEqual(await manager.restoreBackup(OLD_PASSWORD), { ok: true })
  assert.equal(manager.isLocked(), false)
  const restored = await manager.list()
  assert.equal(restored.ok, true)
  assert.equal(restored.entries.length, 1)
  assert.equal(restored.entries[0].title, 'Alpha')
  assert.equal(existsSync(vaultPaths(dir).primary), true)
  await manager.lock('manual')

  // Corrupt primary.
  writeFileSync(vaultPaths(dir).primary, 'not a valid vault envelope')
  assert.deepEqual(await manager.restoreBackup(OLD_PASSWORD), { ok: true })
  assert.equal(manager.isLocked(), false)
  const afterCorrupt = await manager.list()
  assert.equal(afterCorrupt.entries.length, 1)
  await manager.lock('manual')

  // Missing backup cannot be restored.
  rmSync(vaultPaths(dir).backup)
  assert.deepEqual(await manager.restoreBackup(OLD_PASSWORD), { ok: false, error: 'unavailable' })
  assert.equal(manager.isLocked(), true)
}))

test('pickImportFile and importFile adopt an imported vault with confirmation and safe copies', withTempDir(async (dir) => {
  const payload = {
    entries: [
      {
        id: 'imp-1',
        title: 'Imported Entry',
        url: 'https://imported.example.test/login',
        origin: 'https://imported.example.test',
        username: 'imported-user',
        password: 'FAKE-IMPORTED-PASSWORD',
        notes: 'imported note'
      }
    ]
  }
  const { file: importFile, bytes: importBytes } = await writeImportedEnvelope(
    IMPORT_PASSWORD,
    payload,
    'imported'
  )
  const importFileDir = join(importFile, '..')
  assert.deepEqual(readFileSync(importFile), importBytes)

  const emptyDir = join(dir, 'empty')
  const emptySetup = makeSetup(emptyDir, {
    pickImportPath: async () => importFile,
    autoLockMs: 60000
  })
  assert.deepEqual(await emptySetup.manager.importFile(IMPORT_PASSWORD), {
    ok: false,
    error: 'unavailable'
  })

  // Picker cancel clears any pending file.
  const cancelled = makeSetup(emptyDir, {
    pickImportPath: async () => null,
    autoLockMs: 60000
  })
  assert.deepEqual(await cancelled.manager.pickImportFile(), { ok: true, picked: false })
  assert.deepEqual(await cancelled.manager.importFile(IMPORT_PASSWORD), {
    ok: false,
    error: 'unavailable'
  })

  // Non-existent and oversized files fail at pick time.
  const missingPick = makeSetup(emptyDir, {
    pickImportPath: async () => join(emptyDir, 'does-not-exist.lenorevault')
  })
  assert.deepEqual(await missingPick.manager.pickImportFile(), { ok: false, error: 'unavailable' })
  const bigFile = join(dir, 'big.lenorevault')
  writeFileSync(bigFile, Buffer.alloc(2 * 1024 * 1024 + 10, 1))
  const bigPick = makeSetup(emptyDir, { pickImportPath: async () => bigFile })
  assert.deepEqual(await bigPick.manager.pickImportFile(), { ok: false, error: 'unavailable' })

  // Import into an empty profile: adopts the imported envelope as primary.
  const picked = await emptySetup.manager.pickImportFile()
  assert.deepEqual(picked, { ok: true, picked: true, fileName: 'imported.lenorevault' })
  assert.deepEqual(await emptySetup.manager.importFile('wrong-password-123456'), {
    ok: false,
    error: 'invalid'
  })
  assert.equal(emptySetup.manager.isLocked(), true)
  // A failed import keeps the picked file so the user can retry.
  assert.deepEqual(await emptySetup.manager.importFile(IMPORT_PASSWORD), { ok: true })
  assert.equal(emptySetup.manager.isLocked(), false)
  const importedList = await emptySetup.manager.list()
  assert.equal(importedList.entries.length, 1)
  assert.equal(importedList.entries[0].title, 'Imported Entry')
  assert.equal(importedList.entries[0].origin, 'https://imported.example.test')
  assert.deepEqual(readFileSync(vaultPaths(emptyDir).primary), importBytes)
  assert.equal(existsSync(vaultPaths(emptyDir).backup), false)
  assertNoPlaintextInDir(emptyDir, ['FAKE-IMPORTED-PASSWORD', 'Imported Entry'])
  await emptySetup.manager.lock('manual')

  // Import over an existing vault: locked and unconfirmed attempts are refused.
  const currentDir = join(dir, 'current')
  const currentSetup = makeSetup(currentDir, {
    pickImportPath: async () => importFile,
    autoLockMs: 60000
  })
  const current = currentSetup.manager
  await createUnlocked(currentSetup)
  await addEntry(current, PASSWORD_A, { title: 'Current Entry' })
  await current.save({
    title: 'Current Second',
    url: 'https://current2.example.test/',
    username: 'current2',
    password: PASSWORD_B
  })
  await current.lock('manual')
  await current.pickImportFile()
  // A locked vault cannot be authenticated without its master password: the
  // damaged-current path requires BOTH explicit confirmation flags.
  assert.deepEqual(await current.importFile(IMPORT_PASSWORD), {
    ok: false,
    error: 'current-vault-damaged'
  })
  assert.deepEqual(await current.importFile(IMPORT_PASSWORD, { confirmReplace: true }), {
    ok: false,
    error: 'current-vault-damaged'
  })
  assert.deepEqual(await current.importFile(IMPORT_PASSWORD, { allowDamagedCurrent: true }), {
    ok: false,
    error: 'confirmation-required'
  })
  assert.deepEqual(await current.unlock(OLD_PASSWORD), { ok: true })

  // Re-pick then import without confirmation changes nothing.
  await current.pickImportFile()
  const primaryBefore = readFileSync(vaultPaths(currentDir).primary)
  const backupBefore = readFileSync(vaultPaths(currentDir).backup)
  assert.deepEqual(await current.importFile(IMPORT_PASSWORD), {
    ok: false,
    error: 'confirmation-required'
  })
  assert.deepEqual(readFileSync(vaultPaths(currentDir).primary), primaryBefore)
  assert.deepEqual(readFileSync(vaultPaths(currentDir).backup), backupBefore)
  assert.equal(current.isLocked(), false)

  // Wrong imported password changes nothing either.
  assert.deepEqual(await current.importFile('wrong-password-123456', { confirmReplace: true }), {
    ok: false,
    error: 'invalid'
  })
  assert.deepEqual(readFileSync(vaultPaths(currentDir).primary), primaryBefore)
  assert.deepEqual(readFileSync(vaultPaths(currentDir).backup), backupBefore)

  // Confirmed import: timestamped copy of authenticated current primary, backup untouched.
  assert.deepEqual(await current.importFile(IMPORT_PASSWORD, { confirmReplace: true }), {
    ok: true
  })
  assert.equal(current.isLocked(), false)
  const importedOver = await current.list()
  assert.equal(importedOver.entries.length, 1)
  assert.equal(importedOver.entries[0].title, 'Imported Entry')
  assert.deepEqual(readFileSync(vaultPaths(currentDir).primary), importBytes)
  assert.deepEqual(readFileSync(vaultPaths(currentDir).backup), backupBefore, 'backup must stay untouched')
  const filesAfterImport = readDirFiles(currentDir)
  const preImportNames = Object.keys(filesAfterImport).filter((n) => n.startsWith('vault.pre-import-'))
  assert.equal(preImportNames.length, 1)
  assert.deepEqual(filesAfterImport[preImportNames[0]], primaryBefore)
  assertNoPlaintextInDir(currentDir, ['FAKE-IMPORTED-PASSWORD', 'FAKE-PASSWORD-A', 'Current Entry'])
  await current.lock('manual')
  assert.deepEqual(await current.unlock(OLD_PASSWORD), { ok: false, error: 'invalid' })
  assert.deepEqual(await current.unlock(IMPORT_PASSWORD), { ok: true })
  await current.lock('manual')

  // Damaged current vault while unlocked: require explicit second confirmation.
  const damagedDir = join(dir, 'damaged')
  const damagedSetup = makeSetup(damagedDir, {
    pickImportPath: async () => importFile,
    autoLockMs: 60000
  })
  const damaged = damagedSetup.manager
  await createUnlocked(damagedSetup)
  await addEntry(damaged, PASSWORD_A, { title: 'Damaged Entry' })
  await damaged.save({
    title: 'Damaged Second',
    url: 'https://damaged2.example.test/',
    username: 'damaged2',
    password: PASSWORD_B
  })
  const damagedBackupBefore = readFileSync(vaultPaths(damagedDir).backup)
  writeFileSync(vaultPaths(damagedDir).primary, 'corrupt primary bytes')
  await damaged.pickImportFile()
  assert.deepEqual(await damaged.importFile(IMPORT_PASSWORD, { confirmReplace: true }), {
    ok: false,
    error: 'current-vault-damaged'
  })
  assert.equal(readFileSync(vaultPaths(damagedDir).primary, 'utf8'), 'corrupt primary bytes')
  assert.deepEqual(await damaged.importFile(IMPORT_PASSWORD, { confirmReplace: true, allowDamagedCurrent: true }), {
    ok: true
  })
  assert.deepEqual(readFileSync(vaultPaths(damagedDir).primary), importBytes)
  assert.deepEqual(readFileSync(vaultPaths(damagedDir).backup), damagedBackupBefore)
  const damagedFiles = readDirFiles(damagedDir)
  const damagedPreImport = Object.keys(damagedFiles).filter(
    (n) => n.startsWith('vault.pre-import-') && !n.endsWith('-backup.json')
  )
  const damagedBackupCopies = Object.keys(damagedFiles).filter((n) => n.endsWith('-backup.json'))
  assert.equal(damagedPreImport.length, 1)
  assert.equal(damagedPreImport.length + damagedBackupCopies.length, 2)
  assert.equal(damagedFiles[damagedPreImport[0]].toString('utf8'), 'corrupt primary bytes')
  assert.deepEqual(damagedFiles[damagedBackupCopies[0]], damagedBackupBefore)
  assert.equal((await damaged.list()).entries[0].title, 'Imported Entry')

  rmSync(importFileDir, { recursive: true, force: true })
}))

test('damaged primary that cannot be unlocked can be replaced by import after confirmation with copies of primary and backup', withTempDir(async (dir) => {
  const payload = {
    entries: [
      {
        id: 'imp-1',
        title: 'Imported Entry',
        url: 'https://imported.example.test/login',
        origin: 'https://imported.example.test',
        username: 'imported-user',
        password: 'FAKE-IMPORTED-PASSWORD',
        notes: 'imported note'
      }
    ]
  }
  const { file: importFile, bytes: importBytes } = await writeImportedEnvelope(
    IMPORT_PASSWORD,
    payload,
    'locked-damaged'
  )
  const importFileDir = join(importFile, '..')

  // Build a vault with two generations so a backup exists, then lock and
  // corrupt the primary. A fresh manager models a restart where the vault can
  // never be unlocked again.
  const vaultDir = join(dir, 'vault')
  const setup = makeSetup(vaultDir, { autoLockMs: 60000 })
  await createUnlocked(setup)
  await addEntry(setup.manager, PASSWORD_A, { title: 'Damaged Entry' })
  await setup.manager.save({
    title: 'Damaged Second',
    url: 'https://damaged2.example.test/',
    username: 'damaged2',
    password: PASSWORD_B
  })
  await setup.manager.lock('manual')
  const backupBefore = readFileSync(vaultPaths(vaultDir).backup)
  const damagedBytes = Buffer.from('DAMAGED PRIMARY THAT CANNOT BE UNLOCKED', 'utf8')
  writeFileSync(vaultPaths(vaultDir).primary, damagedBytes)

  const restarted = makeSetup(vaultDir, {
    pickImportPath: async () => importFile,
    autoLockMs: 60000
  })
  const manager = restarted.manager
  assert.equal(manager.isLocked(), true)
  // Unlocking the damaged vault fails and makes no changes.
  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: false, error: 'unavailable' })
  assert.deepEqual(readFileSync(vaultPaths(vaultDir).primary), damagedBytes)
  assert.deepEqual(readFileSync(vaultPaths(vaultDir).backup), backupBefore)

  assert.deepEqual(await manager.pickImportFile(), {
    ok: true,
    picked: true,
    fileName: 'locked-damaged.lenorevault'
  })
  // Without explicit damaged-current confirmation nothing changes.
  assert.deepEqual(await manager.importFile(IMPORT_PASSWORD), {
    ok: false,
    error: 'current-vault-damaged'
  })
  assert.deepEqual(await manager.importFile(IMPORT_PASSWORD, { confirmReplace: true }), {
    ok: false,
    error: 'current-vault-damaged'
  })
  assert.deepEqual(await manager.importFile(IMPORT_PASSWORD, { allowDamagedCurrent: true }), {
    ok: false,
    error: 'confirmation-required'
  })
  assert.deepEqual(
    await manager.importFile('wrong-imported-password', {
      confirmReplace: true,
      allowDamagedCurrent: true
    }),
    { ok: false, error: 'invalid' }
  )
  assert.deepEqual(readFileSync(vaultPaths(vaultDir).primary), damagedBytes)
  assert.deepEqual(readFileSync(vaultPaths(vaultDir).backup), backupBefore)
  assert.deepEqual(
    Object.keys(readDirFiles(vaultDir)).sort(),
    ['vault.bak.json', 'vault.json']
  )
  assert.equal(manager.isLocked(), true)

  // Both flags set after the user confirms: replace the primary, keep copies of
  // the damaged primary AND the backup, and never delete either original.
  assert.deepEqual(
    await manager.importFile(IMPORT_PASSWORD, {
      confirmReplace: true,
      allowDamagedCurrent: true
    }),
    { ok: true }
  )
  assert.equal(manager.isLocked(), false)
  assert.deepEqual((await manager.list()).entries[0].title, 'Imported Entry')
  assert.deepEqual(readFileSync(vaultPaths(vaultDir).primary), importBytes)
  assert.deepEqual(readFileSync(vaultPaths(vaultDir).backup), backupBefore)
  const files = readDirFiles(vaultDir)
  const primaryCopies = Object.keys(files).filter(
    (name) => name.startsWith('vault.pre-import-') && !name.endsWith('-backup.json')
  )
  const backupCopies = Object.keys(files).filter((name) => name.endsWith('-backup.json'))
  assert.equal(primaryCopies.length, 1)
  assert.equal(backupCopies.length, 1)
  assert.deepEqual(files[primaryCopies[0]], damagedBytes)
  assert.deepEqual(files[backupCopies[0]], backupBefore)
  assert.equal(files['vault.bak.json'] !== undefined, true)
  assertNoPlaintextInDir(vaultDir, [
    'FAKE-IMPORTED-PASSWORD',
    PASSWORD_A,
    PASSWORD_B,
    'Damaged Entry',
    'Damaged Second'
  ])
  await manager.lock('manual')
  rmSync(importFileDir, { recursive: true, force: true })
}))

// --- no secret leakage and static guardrails --------------------------------

test('manager results and events never contain stored secrets', withTempDir(async (dir) => {
  const setup = makeSetup(dir, { autoLockMs: 60000, clipboardClearMs: 5000 })
  const { manager, events } = setup
  const results = []
  const record = (label, value) =>
    results.push({ label, text: JSON.stringify(value) ?? 'undefined' })

  record('status', await manager.status())
  record('create', await manager.create(OLD_PASSWORD))
  const id = await addEntry(manager, PASSWORD_A, { notes: 'FAKE-NOTES-PRIVATE' })
  record('list', await manager.list())
  record('list-search', await manager.list('alpha'))
  record('getForEdit', await manager.getForEdit(id))
  record(
    'save-edit',
    await manager.save({
      id,
      title: 'Alpha',
      url: 'https://alpha.example.test/login',
      username: 'alice',
      notes: 'note updated'
    })
  )
  record('copy-password', await manager.copy(id, 'password'))
  record('copy-username', await manager.copy(id, 'username'))
  record(
    'generate',
    await manager.generate({ length: 16, upper: true, lower: true, digits: true, symbols: true })
  )
  record('changeMaster', await manager.changeMaster(OLD_PASSWORD, NEW_PASSWORD))
  record('lock', await manager.lock('manual'))
  record('status-locked', await manager.status())
  record('unlock', await manager.unlock(NEW_PASSWORD))
  record('delete', await manager.remove(id))
  record('lock-final', await manager.lock('manual'))

  for (const { label, text } of results) {
    // Master passwords and stored entry passwords never appear in any result.
    for (const secret of [OLD_PASSWORD, NEW_PASSWORD, PASSWORD_A, PASSWORD_B]) {
      assert.equal(text.includes(secret), false, label + ' leaked ' + secret)
    }
    if (label === 'getForEdit') {
      // The edit form legitimately returns title/url/username/notes, never password.
      assert.equal(text.includes('FAKE-NOTES-PRIVATE'), true)
      assert.equal(text.includes('"hasPassword":true'), true)
      assert.equal(text.includes('"password"'), false)
      continue
    }
    if (label === 'generate') continue
    if (label === 'list' || label === 'list-search') {
      // Metadata includes title/username/origin; notes never appear.
      assert.equal(text.includes('FAKE-NOTES-PRIVATE'), false, label + ' leaked notes')
      assert.equal(text.includes('note updated'), false, label + ' leaked notes')
      assert.equal(text.includes('"notes"'), false, label + ' exposed notes field')
      assert.equal(text.includes('"url"'), false, label + ' exposed url field')
      continue
    }
    for (const item of ['FAKE-NOTES-PRIVATE', 'note updated', 'alice', 'Alpha']) {
      assert.equal(text.includes(item), false, label + ' leaked ' + item)
    }
  }

  // Events carry only lock reason / revision flags.
  const eventsText = JSON.stringify(events)
  for (const secret of [OLD_PASSWORD, NEW_PASSWORD, PASSWORD_A, PASSWORD_B, 'FAKE-NOTES-PRIVATE', 'alice']) {
    assert.equal(eventsText.includes(secret), false, 'events leaked ' + secret)
  }
  for (const event of events) {
    assert.ok(event.channel === 'vault:locked' || event.channel === 'vault:changed')
    assert.deepEqual(Object.keys(event.payload).sort(), event.channel === 'vault:locked' ? ['reason'] : ['entriesRevision', 'locked'])
  }

  // Clipboard results only contain status fields.
  const copyResults = results.filter((r) => r.label.startsWith('copy-'))
  assert.equal(copyResults.length, 2)
  for (const { text } of copyResults) {
    assert.equal(text.includes('clearedInMs'), true)
    assert.equal(text.includes('historyExcluded'), true)
    assert.equal(text.includes(PASSWORD_A), false)
    assert.equal(text.includes('alice'), false)
  }
  // Timers must be cleaned up (no dangling auto-lock timer after final lock).
  assert.equal(setup.timers.pendingCount(), 0)
}))

// --- phase 5: encrypted export ---------------------------------------------

test('exportVault requires unlocked state and a save picker; cancel and bad targets write nothing', withTempDir(async (dir) => {
  assert.equal(EXPORT_EXTENSION, '.lenorevault')
  assert.equal(
    exportDefaultName(Date.UTC(2026, 11, 27, 12, 34, 56)),
    'lenore-vault-2026-12-27.lenorevault'
  )

  // Locked vault: never opens the picker.
  let pickerCalls = 0
  const locked = makeSetup(join(dir, 'locked'), {
    pickExportPath: async () => {
      pickerCalls++
      return join(dir, 'never')
    }
  })
  assert.deepEqual(await locked.manager.exportVault(), { ok: false, error: 'locked' })
  assert.equal(pickerCalls, 0)

  // Unlocked without a picker: unavailable.
  const noPicker = makeSetup(join(dir, 'no-picker'))
  await createUnlocked(noPicker)
  await addEntry(noPicker.manager)
  assert.deepEqual(await noPicker.manager.exportVault(), { ok: false, error: 'unavailable' })
  await noPicker.manager.lock('manual')

  // Picker failure maps to unavailable and writes nothing.
  const throwing = makeSetup(join(dir, 'throwing'), {
    pickExportPath: async () => {
      throw new Error('dialog failed')
    }
  })
  await createUnlocked(throwing)
  await addEntry(throwing.manager)
  assert.deepEqual(await throwing.manager.exportVault(), { ok: false, error: 'unavailable' })
  assert.equal(existsSync(join(dir, 'throwing.lenorevault')), false)
  assert.deepEqual(Object.keys(readDirFiles(join(dir, 'throwing'))).sort(), [
    'vault.bak.json',
    'vault.json'
  ])
}))

test('exportVault writes an atomic ciphertext-only copy that imports into a second profile', withTempDir(async (dir) => {
  const sourceDir = join(dir, 'source')
  const exportDir = join(dir, 'exports')
  mkdirSync(exportDir, { recursive: true })
  let nextTarget = null
  let suggested = null
  const setup = makeSetup(sourceDir, {
    now: () => Date.UTC(2026, 11, 27, 12, 0, 0),
    autoLockMs: 60_000,
    pickExportPath: async (name) => {
      suggested = name
      return nextTarget
    }
  })
  const source = setup.manager
  await createUnlocked(setup)
  const entryId = await addEntry(source, PASSWORD_A, {
    title: 'FAKE-EXPORT-TITLE',
    username: 'FAKE-EXPORT-USER',
    notes: 'FAKE-EXPORT-NOTE'
  })
  assert.ok(entryId)
  const primaryBefore = readFileSync(vaultPaths(sourceDir).primary)
  const backupBefore = readFileSync(vaultPaths(sourceDir).backup)
  const vaultFilesBefore = readDirFiles(sourceDir)

  // Save dialog cancel: no file, vault stays unlocked.
  nextTarget = null
  assert.deepEqual(await source.exportVault(), { ok: true, exported: false })
  assert.equal(suggested, 'lenore-vault-2026-12-27.lenorevault')
  assert.deepEqual(Object.keys(readDirFiles(exportDir)), [])
  assert.equal(source.isLocked(), false)

  // Empty target is rejected.
  nextTarget = '   '
  assert.deepEqual(await source.exportVault(), { ok: false, error: 'invalid-input' })

  // Missing extension is appended; the export is the exact encrypted primary bytes.
  const target = join(exportDir, 'my-vault')
  nextTarget = target
  assert.deepEqual(await source.exportVault(), {
    ok: true,
    exported: true,
    fileName: 'my-vault.lenorevault'
  })
  assert.equal(suggested, 'lenore-vault-2026-12-27.lenorevault')
  const exportedPath = target + EXPORT_EXTENSION
  const exportedBytes = readFileSync(exportedPath)
  assert.deepEqual(exportedBytes, primaryBefore)
  assert.deepEqual(Object.keys(readDirFiles(exportDir)), ['my-vault.lenorevault'])
  const exportedText = exportedBytes.toString('utf8')
  for (const secret of ['FAKE-EXPORT-TITLE', 'FAKE-EXPORT-USER', 'FAKE-EXPORT-NOTE', PASSWORD_A]) {
    assert.equal(exportedText.includes(secret), false, secret)
  }
  // Vault files are untouched and no temp files remain in the vault directory.
  assert.deepEqual(readDirFiles(sourceDir), vaultFilesBefore)
  assert.deepEqual(readFileSync(vaultPaths(sourceDir).primary), primaryBefore)
  assert.deepEqual(readFileSync(vaultPaths(sourceDir).backup), backupBefore)
  assert.equal(source.isLocked(), false)
  assert.equal((await source.list()).entries.length, 1)

  // An existing extension is kept as-is (not doubled).
  nextTarget = join(exportDir, 'with-ext.lenorevault')
  assert.deepEqual(await source.exportVault(), {
    ok: true,
    exported: true,
    fileName: 'with-ext.lenorevault'
  })
  assert.deepEqual(readFileSync(nextTarget), primaryBefore)

  // Targets inside the vault directory are refused before any write.
  for (const inside of [
    join(sourceDir, 'vault.json'),
    join(sourceDir, 'nested', 'copy'),
    join(sourceDir, '..', 'source', 'copy')
  ]) {
    nextTarget = inside
    assert.deepEqual(await source.exportVault(), { ok: false, error: 'invalid-input' })
  }
  assert.deepEqual(readDirFiles(sourceDir), vaultFilesBefore)

  // A sibling path outside the vault directory is allowed (proves the guard
  // does not simply reject anything sharing a prefix).
  nextTarget = join(dir, 'source-sibling')
  assert.deepEqual(await source.exportVault(), {
    ok: true,
    exported: true,
    fileName: 'source-sibling.lenorevault'
  })
  assert.deepEqual(readFileSync(nextTarget + EXPORT_EXTENSION), primaryBefore)
  await source.lock('manual')

  // Import that exported file into a second temp profile with its master password.
  const secondDir = join(dir, 'second')
  const second = makeSetup(secondDir, {
    pickImportPath: async () => exportedPath,
    autoLockMs: 60_000
  })
  assert.deepEqual(await second.manager.pickImportFile(), {
    ok: true,
    picked: true,
    fileName: 'my-vault.lenorevault'
  })
  assert.deepEqual(await second.manager.importFile('wrong-password-123456'), {
    ok: false,
    error: 'invalid'
  })
  assert.equal(second.manager.isLocked(), true)
  assert.equal(existsSync(secondDir), false)
  assert.deepEqual(await second.manager.importFile(OLD_PASSWORD), { ok: true })
  assert.equal(second.manager.isLocked(), false)
  const importedList = await second.manager.list()
  assert.equal(importedList.entries.length, 1)
  assert.equal(importedList.entries[0].title, 'FAKE-EXPORT-TITLE')
  assert.equal(importedList.entries[0].username, 'FAKE-EXPORT-USER')
  assert.equal(importedList.entries[0].origin, 'https://alpha.example.test')
  assert.deepEqual(readFileSync(vaultPaths(secondDir).primary), exportedBytes)
  assert.equal(existsSync(vaultPaths(secondDir).backup), false)
  assertNoPlaintextInDir(secondDir, [
    'FAKE-EXPORT-TITLE',
    'FAKE-EXPORT-USER',
    'FAKE-EXPORT-NOTE',
    PASSWORD_A
  ])
  await second.manager.lock('manual')
}))

test('exportVault cleans up temp files on write failures and aborts on lock during picker or write', withTempDir(async (dir) => {
  const exportDir = join(dir, 'exports')
  mkdirSync(exportDir, { recursive: true })
  let failOn = null
  const hooks = makeHookedFs({
    before: async (name) => {
      if (failOn !== null && name === failOn) throw new Error('injected export failure')
    }
  })
  const failingDir = join(dir, 'failing')
  const setup = makeSetup(failingDir, {
    fs: hooks.fs,
    autoLockMs: 60_000,
    pickExportPath: async () => join(exportDir, 'broken')
  })
  await createUnlocked(setup)
  await addEntry(setup.manager)
  const vaultFiles = readDirFiles(failingDir)
  for (const stage of ['writeFile', 'fsyncFile', 'rename']) {
    failOn = stage
    assert.deepEqual(await setup.manager.exportVault(), { ok: false, error: 'io-error' }, stage)
    assert.deepEqual(Object.keys(readDirFiles(exportDir)), [], stage + ' left files behind')
    assert.deepEqual(readDirFiles(failingDir), vaultFiles, stage + ' changed vault files')
    assert.equal(setup.manager.isLocked(), false)
  }
  failOn = null

  // Lock while the save dialog is open: the chosen path is never written.
  const pickerGate = deferred()
  let pickerEntered = false
  const pickerDir = join(dir, 'picker-lock')
  const pickerSetup = makeSetup(pickerDir, {
    autoLockMs: 60_000,
    pickExportPath: async () => {
      pickerEntered = true
      return pickerGate.promise
    }
  })
  await createUnlocked(pickerSetup)
  await addEntry(pickerSetup.manager)
  const pickerExport = pickerSetup.manager.exportVault()
  await waitFor(() => pickerEntered)
  await pickerSetup.manager.lock('manual')
  pickerGate.resolve(join(exportDir, 'locked-during-picker'))
  assert.deepEqual(await pickerExport, { ok: false, error: 'locked' })
  assert.equal(existsSync(join(exportDir, 'locked-during-picker.lenorevault')), false)
  assert.deepEqual(Object.keys(readDirFiles(exportDir)), [])

  // Lock during the write: the temp file is removed and the target never appears.
  let lockDuringWrite = false
  let writeDir = null
  let writeManager = null
  const writeHooks = makeHookedFs({
    before: async (name) => {
      if (lockDuringWrite && name === 'fsyncFile' && writeManager) {
        lockDuringWrite = false
        await writeManager.lock('manual')
      }
    }
  })
  writeDir = join(dir, 'write-lock')
  const writeSetup = makeSetup(writeDir, {
    fs: writeHooks.fs,
    autoLockMs: 60_000,
    pickExportPath: async () => join(exportDir, 'locked-during-write')
  })
  writeManager = writeSetup.manager
  await createUnlocked(writeSetup)
  await addEntry(writeManager)
  lockDuringWrite = true
  assert.deepEqual(await writeManager.exportVault(), { ok: false, error: 'locked' })
  assert.equal(writeManager.isLocked(), true)
  assert.equal(existsSync(join(exportDir, 'locked-during-write.lenorevault')), false)
  assert.deepEqual(Object.keys(readDirFiles(exportDir)), [])
  assert.deepEqual(Object.keys(readDirFiles(writeDir)).sort(), ['vault.bak.json', 'vault.json'])
}))

test('exportVault resolves symlinks and junctions before rejecting targets inside the vault', withTempDir(async (dir) => {
  const vaultDir = join(dir, 'vault-profile')
  const exportDir = join(dir, 'exports')
  const outsideDir = join(dir, 'outside')
  mkdirSync(exportDir, { recursive: true })
  mkdirSync(outsideDir, { recursive: true })
  let nextTarget = null
  const setup = makeSetup(vaultDir, {
    autoLockMs: 60_000,
    pickExportPath: async () => nextTarget
  })
  const manager = setup.manager
  await createUnlocked(setup)
  await addEntry(manager)
  const vaultFilesBefore = readDirFiles(vaultDir)
  const primaryBefore = readFileSync(vaultPaths(vaultDir).primary)
  const backupBefore = readFileSync(vaultPaths(vaultDir).backup)

  // Directory junction/symlink from the export folder into the vault folder.
  const linkDir = join(exportDir, 'into-vault')
  symlinkSync(vaultDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')
  // Leaf link whose name already has the export extension.
  const leafLink = join(exportDir, 'leaf-link' + EXPORT_EXTENSION)
  symlinkSync(vaultDir, leafLink, process.platform === 'win32' ? 'junction' : 'dir')

  const refused = [
    join(linkDir, 'escaped'),
    join(linkDir, 'nested', 'escaped'),
    join(linkDir, 'vault.json'),
    join(linkDir, 'vault.bak.json'),
    leafLink,
    // Unresolvable path fails closed instead of being written.
    join(exportDir, 'bad\u0000name')
  ]
  for (const target of refused) {
    nextTarget = target
    assert.deepEqual(
      await manager.exportVault(),
      { ok: false, error: 'invalid-input' },
      JSON.stringify(target)
    )
  }
  // Nothing was written through the links and the vault files are untouched.
  assert.deepEqual(readDirFiles(vaultDir), vaultFilesBefore)
  assert.deepEqual(readFileSync(vaultPaths(vaultDir).primary), primaryBefore)
  assert.deepEqual(readFileSync(vaultPaths(vaultDir).backup), backupBefore)
  assert.deepEqual(readdirSync(exportDir).sort(), ['into-vault', 'leaf-link.lenorevault'])
  assert.equal(manager.isLocked(), false)

  // A real path outside the vault still exports the encrypted primary bytes.
  nextTarget = join(outsideDir, 'export')
  assert.deepEqual(await manager.exportVault(), {
    ok: true,
    exported: true,
    fileName: 'export.lenorevault'
  })
  assert.deepEqual(readFileSync(nextTarget + EXPORT_EXTENSION), primaryBefore)
  assert.deepEqual(readDirFiles(vaultDir), vaultFilesBefore)
  await manager.lock('manual')
}))

test('vault modules stay Electron-free, network-free and silent (except the adapter)', () => {
  const electronFree = [
    'manager.ts',
    'store.ts',
    'crypto.ts',
    'kdf.ts',
    'limits.ts',
    'errors.ts',
    'clipboard.ts',
    'generator.ts'
  ]
  for (const name of electronFree) {
    const src = readFileSync(new URL('../src/main/vault/' + name, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /from ['"]electron['"]/, name)
    assert.doesNotMatch(src, /from ['"]node:(http|https|net|tls|dgram|child_process)['"]/, name)
    assert.doesNotMatch(src, /\bfetch\s*\(/, name)
    assert.doesNotMatch(src, /\bconsole\./, name)
    assert.doesNotMatch(src, /\bWebSocket\b/, name)
    assert.doesNotMatch(src, /XMLHttpRequest/, name)
  }
  const adapter = readFileSync(new URL('../src/main/vault/electronClipboard.ts', import.meta.url), 'utf8')
  // The adapter is the only vault module allowed Electron imports; still no
  // network, logging or persistence APIs.
  assert.match(adapter, /from 'electron'/)
  assert.doesNotMatch(adapter, /node:(http|https|net|tls|dgram|child_process)/)
  assert.doesNotMatch(adapter, /\bconsole\./)
  assert.doesNotMatch(adapter, /\bfetch\s*\(/)
  // Main process never exposes a reveal channel.
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(main, /vault:reveal/)
  const shellBridge = readFileSync(new URL('../src/preload/bridge/shell.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(shellBridge, /vault:reveal/)
})

test('capture classify and commit reject usernames with Unicode format characters', withTempDir(async (dir) => {
  const setup = makeSetup(dir)
  const { manager } = setup
  await createUnlocked(setup)
  for (const username of ['ali\u200Bce', 'alice\u202E', '\u2066bob', 'ca\u00ADrol']) {
    assert.deepEqual(
      await manager.classifyCapture('https://alpha.example.test', username, Buffer.from('FAKE-PW')),
      { ok: false, error: 'invalid-input' },
      JSON.stringify(username)
    )
    assert.deepEqual(
      await manager.commitCapture('https://alpha.example.test', username, Buffer.from('FAKE-PW')),
      { ok: false, error: 'invalid-input' },
      JSON.stringify(username)
    )
  }
  assert.deepEqual(await manager.list(), { ok: true, entries: [] })
  // Passwords are opaque; only usernames reject Cf characters.
  assert.deepEqual(
    await manager.commitCapture(
      'https://alpha.example.test',
      'alice',
      Buffer.from('FAKE\u200B-PW')
    ),
    { ok: true, action: 'saved' }
  )
  assert.deepEqual(
    (await manager.list()).entries.map((entry) => entry.username),
    ['alice']
  )
}))

test('commitCapture refuses an origin on the never-save list at write time', withTempDir(async (dir) => {
  let origins = []
  const clipboardPair = makeFakeClipboard()
  const timers = makeFakeTimers()
  const manager = createVaultManager({
    dir,
    clipboard: clipboardPair.port,
    kdfFactory: () => makeFastKdf(),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    autoLockMs: 60000,
    getNeverSaveOrigins: () => origins
  })
  assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
  // The origin is added to the never-save list after classification/prompt
  // time; the authoritative write path must still refuse it.
  origins = ['https://alpha.example.test']
  assert.deepEqual(
    await manager.commitCapture('https://alpha.example.test', 'alice', Buffer.from('FAKE-NEVER-PW')),
    { ok: false, error: 'never-saved' }
  )
  assert.deepEqual((await manager.list()).entries, [])
  assert.equal(
    (await manager.classifyCapture('https://alpha.example.test', 'alice', Buffer.from('FAKE-NEVER-PW'))).ok,
    true
  )
  // Other origins still save normally.
  assert.deepEqual(
    await manager.commitCapture('https://beta.example.test', 'bob', Buffer.from('FAKE-OTHER-PW')),
    { ok: true, action: 'saved' }
  )
  assert.deepEqual(
    (await manager.list()).entries.map((entry) => entry.username),
    ['bob']
  )
}))

test('save, remove and commitCapture abort before the atomic write when the vault locks mid-flight', withTempDir(async (dir) => {
  let gate = null
  let entered = null
  let hold = false
  const hooks = makeHookedFs({
    before: async (name, args) => {
      if (
        name === 'readFileBounded' &&
        hold &&
        String(args[0]).endsWith('vault.json') &&
        existsSync(vaultPaths(dir).primaryTmp)
      ) {
        hold = false
        entered.resolve()
        await gate.promise
      }
    }
  })
  const setup = makeSetup(dir, { fs: hooks.fs, autoLockMs: 60000 })
  const { manager } = setup
  await createUnlocked(setup)
  await addEntry(manager)
  const primaryBefore = readFileSync(vaultPaths(dir).primary)

  // save()
  gate = deferred()
  entered = deferred()
  hold = true
  const saving = manager.save({
    title: 'Beta Mail',
    url: 'https://beta.example.test/',
    username: 'bob',
    password: PASSWORD_B
  })
  await entered.promise
  await manager.lock('manual')
  gate.resolve()
  assert.deepEqual(await saving, { ok: false, error: 'locked' })
  assert.deepEqual(
    readFileSync(vaultPaths(dir).primary),
    primaryBefore,
    'a save that locks mid-write must not replace the primary'
  )
  assert.equal(existsSync(vaultPaths(dir).primaryTmp), false, 'locked save must remove its temp file')

  await manager.unlock(OLD_PASSWORD)

  // remove()
  const list = await manager.list()
  assert.equal(list.ok, true)
  const id = list.entries[0].id
  gate = deferred()
  entered = deferred()
  hold = true
  const removing = manager.remove(id)
  await entered.promise
  await manager.lock('manual')
  gate.resolve()
  assert.deepEqual(await removing, { ok: false, error: 'locked' })
  assert.deepEqual(
    readFileSync(vaultPaths(dir).primary),
    primaryBefore,
    'a delete that locks mid-write must not replace the primary'
  )
  assert.equal(existsSync(vaultPaths(dir).primaryTmp), false, 'locked remove must remove its temp file')

  await manager.unlock(OLD_PASSWORD)

  // commitCapture()
  gate = deferred()
  entered = deferred()
  hold = true
  const committing = manager.commitCapture(
    'https://gamma.example.test',
    'carol',
    Buffer.from('FAKE-CAPTURE-PW')
  )
  await entered.promise
  await manager.lock('manual')
  gate.resolve()
  assert.deepEqual(await committing, { ok: false, error: 'locked' })
  assert.deepEqual(
    readFileSync(vaultPaths(dir).primary),
    primaryBefore,
    'a capture commit that locks mid-write must not replace the primary'
  )
  assert.equal(existsSync(vaultPaths(dir).primaryTmp), false, 'locked capture must remove its temp file')

  assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
  const finalList = await manager.list()
  assert.equal(finalList.ok, true)
  assert.deepEqual(finalList.entries.map((entry) => entry.username), ['alice'])
}))

