// CSV password-import tests: strict parser/classifier, limits and the manager
// preview/apply/cancel/delete flow. Fake data and temp folders only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import {
  classifyCsvRows,
  countCsvDecisions,
  MAX_CSV_BYTES,
  MAX_CSV_COLUMNS,
  MAX_CSV_FIELD_CHARS,
  MAX_CSV_ROWS,
  parsePasswordCsv
} from '../src/main/vault/csvImport.ts'
import { MAX_ENTRIES } from '../src/main/vault/limits.ts'
import { openCsvCleanupWithKey, sealCsvCleanupWithKey } from '../src/main/vault/crypto.ts'
import { createVaultManager } from '../src/main/vault/manager.ts'
import { nodeVaultFs, openPrimary } from '../src/main/vault/store.ts'
import {
  assertNoPlaintextInDir,
  makeFastKdf,
  makeTempDir,
  NEW_PASSWORD,
  OLD_PASSWORD,
  readDirFiles,
  removeDir,
  tryOpenBackupPayload,
  tryOpenPrimaryPayload
} from './vault-test-helpers.mjs'

const enc = (text) => new TextEncoder().encode(text)
const parse = (text) => parsePasswordCsv(enc(text))
const sha256 = (data) => createHash('sha256').update(data).digest('hex')

function withTempDir(fn) {
  return async () => {
    const dir = makeTempDir('lenore-csv-test-')
    try {
      await fn(dir)
    } finally {
      removeDir(dir)
    }
  }
}

test('parser accepts Chrome/Edge, Firefox and Bitwarden exports with quotes, BOM and unicode', () => {
  const chrome = '\uFEFF' + [
    'name,url,username,password,note',
    '"Bänk, Login",https://bank.example.test/login,älice,"p,a""ss",note one',
    'Line Break,https://lines.example.test/sign-in,bob,secret-two,"line one\nline two\r\nline\tthree"',
    'Insecure,http://plain.example.test/,carol,secret-three,',
    'NoPass,https://nopass.example.test/,dave,,',
    'Short,https://short.example.test/,eve'
  ].join('\r\n')
  const res = parse(chrome)
  assert.equal(res.ok, true)
  assert.equal(res.format, 'chrome-edge')
  assert.equal(res.rows.length, 2)
  assert.equal(res.skippedCount, 3)
  assert.deepEqual(res.rows[0], {
    title: 'Bänk, Login',
    url: 'https://bank.example.test/login',
    origin: 'https://bank.example.test',
    username: 'älice',
    password: 'p,a"ss',
    notes: 'note one'
  })
  assert.equal(res.rows[1].title, 'Line Break')
  assert.equal(res.rows[1].origin, 'https://lines.example.test')
  assert.equal(res.rows[1].notes, 'line one\nline two\r\nline\tthree')

  const firefox = [
    'url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged',
    'https://ff.example.test/login,user1,pw1,,,guid-1,1,2,3'
  ].join('\n')
  const ff = parse(firefox)
  assert.equal(ff.ok, true)
  assert.equal(ff.format, 'firefox')
  assert.equal(ff.rows.length, 1)
  assert.equal(ff.rows[0].title, 'ff.example.test')
  assert.equal(ff.rows[0].notes, '')

  const bitwarden = [
    'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
    ',0,login,Work,"multi\nline",,0,"http://bad.example.test\nhttps://good.example.test/login",worker,bw-pw,',
    ',0,note,NotALogin,,,0,https://note.example.test/,u,p,',
    ',0,login,OnlyHttp,"",,0,http://only.example.test/,u,p,'
  ].join('\n')
  const bw = parse(bitwarden)
  assert.equal(bw.ok, true)
  assert.equal(bw.format, 'bitwarden')
  assert.equal(bw.rows.length, 1)
  assert.equal(bw.skippedCount, 2)
  assert.equal(bw.rows[0].title, 'Work')
  assert.equal(bw.rows[0].url, 'https://good.example.test/login')
  assert.equal(bw.rows[0].notes, 'multi\nline')
  assert.equal(bw.rows[0].password, 'bw-pw')
})

test('parser rejects NUL and control characters in rows while allowing line breaks and tabs in notes', () => {
  const header = 'name,url,username,password,note\n'
  const rows = [
    'Good,https://good.example.test/login,user,pass,"line one\nline two\r\nline\tthree"',
    'NulTitle\u0000,https://nul-title.example.test/,u,p,',
    'NulUrl,https://nul-url.example.test/\u0000,u,p,',
    'NulUser,https://nul-user.example.test/,u\u0000x,p,',
    'NulPass,https://nul-pass.example.test/,u,p\u0000,',
    'NulNote,https://nul-note.example.test/,u,p,"note\u0000"',
    'EscTitle,https://esc-title.example.test/,u,p,"note \u001b[31m"',
    'BelTitle,https://bel-title.example.test/,u,p,"note \u0007"',
    'DelNote,https://del-note.example.test/,u,p,"note\u007f"',
    'C1Note,https://c1-note.example.test/,u,p,"note\u0085"',
    'TabTitle\t,https://tab-title.example.test/,u,p,',
    '"Line\nTitle",https://line-title.example.test/,u,p,',
    'TabUser,https://tab-user.example.test/,u\tx,p,',
    'LinePass,https://line-pass.example.test/,u,"p\nq",'
  ].join('\n')
  const res = parse(header + rows)
  assert.equal(res.ok, true)
  assert.equal(res.rows.length, 1)
  assert.equal(res.skippedCount, 13)
  assert.equal(res.rows[0].title, 'Good')
  assert.equal(res.rows[0].notes, 'line one\nline two\r\nline\tthree')
})

test('parser skips rows containing Unicode format (Cf) characters in any field', () => {
  const header = 'name,url,username,password,note\n'
  const samples = [
    ['BidiOverride', '\u202E'],
    ['ZeroWidthSpace', '\u200B'],
    ['ZeroWidthJoiners', '\u200C\u200D'],
    ['Lrm', '\u200E'],
    ['Rlm', '\u200F'],
    ['Lre', '\u202A'],
    ['Rle', '\u202B'],
    ['Pdf', '\u202C'],
    ['Lro', '\u202D'],
    ['Rlo', '\u202E'],
    ['WordJoiner', '\u2060'],
    ['SoftHyphen', '\u00AD'],
    ['InvisibleTimes', '\u2062'],
    ['Bom', '\uFEFF']
  ]
  const rows = []
  // Every hostile format character is placed in each importable field.
  for (const [name, ch] of samples) {
    const slug = name.toLowerCase()
    rows.push(name + ch + ',https://t-' + slug + '.example.test/,u,p,')
    rows.push(name + '-url,https://u-' + slug + '.example.test/' + ch + ',u,p,')
    rows.push(name + '-user,https://n-' + slug + '.example.test/,u' + ch + 'x,p,')
    rows.push(name + '-pass,https://p-' + slug + '.example.test/,u,p' + ch + ',')
    rows.push(name + '-note,https://o-' + slug + '.example.test/,u,p,n' + ch)
  }
  rows.push('Good,https://good-cf.example.test/,user,pass,clean')
  const res = parse(header + rows.join('\n'))
  assert.equal(res.ok, true)
  assert.equal(res.rows.length, 1)
  assert.equal(res.skippedCount, samples.length * 5)
  assert.equal(res.rows[0].title, 'Good')
})

test('parser stops on unrecognized/duplicate/missing columns and malformed CSV', () => {
  assert.deepEqual(parse('name,url,username,password,extra\nA,https://a.test,u,p,x'), {
    ok: false,
    error: 'unrecognized-columns'
  })
  assert.deepEqual(parse('name,url,username,password\nA,https://a.test,u,p'), {
    ok: true,
    format: 'chrome-edge',
    rows: [
      {
        title: 'A',
        url: 'https://a.test',
        origin: 'https://a.test',
        username: 'u',
        password: 'p',
        notes: ''
      }
    ],
    skippedCount: 0
  })
  assert.deepEqual(parse('name,url,username\nA,https://a.test,u'), {
    ok: false,
    error: 'missing-columns'
  })
  assert.deepEqual(parse('name,url,username,password,password\nA,https://a.test,u,p,q'), {
    ok: false,
    error: 'unrecognized-columns'
  })
  assert.deepEqual(parse(''), { ok: false, error: 'empty-file' })
  assert.deepEqual(parse(' \n \n'), { ok: false, error: 'empty-file' })
  assert.deepEqual(parse('name,url,username,password\n"A,https://a.test,u,p'), {
    ok: false,
    error: 'malformed-csv'
  })
  assert.deepEqual(parse('name,url,username,password\n"A"x,https://a.test,u,p'), {
    ok: false,
    error: 'malformed-csv'
  })
  assert.deepEqual(parse('"na"me,url,username,password\nA,https://a.test,u,p'), {
    ok: false,
    error: 'malformed-csv'
  })
  assert.deepEqual(parsePasswordCsv(new Uint8Array([0xff, 0xfe, 0x00])), {
    ok: false,
    error: 'invalid-encoding'
  })
})

test('parser enforces byte, row, column and field limits', () => {
  assert.deepEqual(parsePasswordCsv(new Uint8Array(MAX_CSV_BYTES + 1)), {
    ok: false,
    error: 'too-large'
  })
  const header = 'name,url,username,password\n'
  const row = 'A,https://a.test,u,p\n'
  assert.deepEqual(parse(header + row.repeat(MAX_CSV_ROWS + 1)), {
    ok: false,
    error: 'too-many-rows'
  })
  const manyColumns = Array.from({ length: MAX_CSV_COLUMNS + 1 }, (_, i) => 'c' + i).join(',')
  assert.deepEqual(parse(manyColumns + '\nx'), { ok: false, error: 'too-many-columns' })
  const longValue = 'x'.repeat(MAX_CSV_FIELD_CHARS + 1)
  assert.deepEqual(parse(header + 'A,https://a.test,u,' + longValue), {
    ok: false,
    error: 'field-too-long'
  })
})

test('classification marks new, duplicate, conflicting and capacity-skipped rows', () => {
  const existing = [
    {
      id: 'e1',
      origin: 'https://a.test',
      username: 'alice',
      password: 'old',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ]
  const row = (origin, username, password) => ({
    title: 'T',
    url: origin + '/',
    origin,
    username,
    password,
    notes: ''
  })
  const decisions = classifyCsvRows(
    existing,
    [
      row('https://a.test', 'alice', 'old'),
      row('https://a.test', 'alice', 'new'),
      row('https://a.test', 'alice', 'new'),
      row('https://b.test', 'bob', 'pw'),
      row('https://b.test', 'bob', 'pw2')
    ],
    MAX_ENTRIES
  )
  assert.deepEqual(
    decisions.map((d) => d.kind),
    ['duplicate', 'conflict', 'duplicate', 'new', 'conflict']
  )
  assert.equal(decisions[1].existingEntryId, 'e1')
  assert.equal(decisions[4].existingEntryId, undefined)
  assert.deepEqual(countCsvDecisions(decisions, 2), {
    newCount: 1,
    duplicateCount: 2,
    conflictCount: 2,
    skippedCount: 2
  })
  const capped = classifyCsvRows([], [row('https://c.test', 'u', 'p')], 0)
  assert.deepEqual(capped.map((d) => d.kind), ['skipped'])
})

function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function makeCsvHookedFs(hooks = {}) {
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
      if (hooks.before) await hooks.before(name, args)
      const result = await nodeVaultFs[name](...args)
      if (hooks.after) await hooks.after(name, args, result)
      return result
    }
  }
  return fs
}

function makeCsvSetup(dir, csvPath, overrides = {}) {
  const events = []
  const manager = createVaultManager({
    dir,
    setTimer: (fn, ms) => {
      const timer = setTimeout(fn, ms)
      timer.unref?.()
      return timer
    },
    clearTimer: (timer) => clearTimeout(timer),
    clipboard: {
      async write() {},
      async readText() {
        return ''
      },
      async readRaw() {
        return null
      },
      async clear() {}
    },
    kdfFactory: () => makeFastKdf(),
    emit: (channel, payload) => events.push({ channel, payload }),
    pickCsvPath: async () => (typeof csvPath === 'function' ? csvPath() : csvPath),
    ...overrides
  })
  return { manager, events }
}

async function addExisting(manager) {
  const res = await manager.save({
    title: 'Alpha',
    url: 'https://alpha.example.test/login',
    username: 'alice',
    password: 'FAKE-OLD-PW',
    notes: 'existing'
  })
  assert.equal(res.ok, true, JSON.stringify(res))
  return res.id
}

test('manager preview/apply keeps existing entries by default, saves once with encrypted backup, and deletes only after confirmation', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-files-')
  try {
    const vaultDir = join(dir, 'vault')
    const sidecarPath = join(vaultDir, 'vault.csv-cleanup')
    const csvDir = join(work, 'export')
    const csvPath = join(csvDir, 'passwords-fake.csv')
    await import('node:fs').then(({ mkdirSync }) => mkdirSync(csvDir, { recursive: true }))
    const csvText = [
      'name,url,username,password,note',
      'Alpha,https://alpha.example.test/login,alice,FAKE-OLD-PW,dupe',
      'Alpha,https://alpha.example.test/login,alice,FAKE-NEW-CONFLICT,conflict',
      'Beta,https://beta.example.test/login,bob,FAKE-BETA-PW,new one',
      'Bad,http://insecure.example.test/,carol,FAKE-INSECURE-PW,skip'
    ].join('\n')
    writeFileSync(csvPath, csvText)

    const locked = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await locked.manager.csvPreview(), { ok: false, error: 'locked' })

    const { manager, events } = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    await addExisting(manager)
    assert.deepEqual(await manager.getCsvCleanup(), { ok: true, cleanup: null })

    const beforeFiles = readDirFiles(vaultDir)
    const preview = await manager.csvPreview()
    assert.equal(preview.ok, true)
    assert.equal(preview.picked, true)
    assert.equal(preview.fileName, 'passwords-fake.csv')
    assert.equal(preview.format, 'chrome-edge')
    assert.deepEqual(preview.counts, {
      newCount: 1,
      duplicateCount: 1,
      conflictCount: 1,
      skippedCount: 1
    })
    // The preview lists every parsed row's origin, username and decision so
    // the user can see exactly what will be added, kept or overwritten before
    // applying; passwords are never included.
    assert.deepEqual(preview.rows, [
      { origin: 'https://alpha.example.test', username: 'alice', status: 'duplicate' },
      { origin: 'https://alpha.example.test', username: 'alice', status: 'conflict' },
      { origin: 'https://beta.example.test', username: 'bob', status: 'new' }
    ])
    assert.equal('password' in preview.rows[0], false)
    const previewJson = JSON.stringify(preview)
    for (const secret of ['FAKE-OLD-PW', 'FAKE-NEW-CONFLICT', 'FAKE-BETA-PW']) {
      assert.equal(previewJson.includes(secret), false)
    }
    // Previewing never writes the vault or copies/touches the CSV.
    assert.deepEqual(readDirFiles(vaultDir), beforeFiles)
    assert.equal(readFileSync(csvPath, 'utf8'), csvText)
    assert.deepEqual(await manager.getCsvCleanup(), { ok: true, cleanup: null })

    const eventsBefore = events.length
    const applied = await manager.csvApply(preview.importId)
    assert.deepEqual(applied, {
      ok: true,
      imported: 1,
      updated: 0,
      counts: {
        newCount: 1,
        duplicateCount: 1,
        conflictCount: 1,
        skippedCount: 1
      },
      backupCreated: true,
      csvChanged: false
    })
    const appliedJson = JSON.stringify(applied)
    for (const secret of ['FAKE-OLD-PW', 'FAKE-NEW-CONFLICT', 'FAKE-BETA-PW']) {
      assert.equal(appliedJson.includes(secret), false)
    }
    assert.equal(events.slice(eventsBefore).some((e) => e.channel === 'vault:locked'), false)

    // Cleanup discovery exposes only the opaque import token and base name,
    // never the picked path, and survives without any shell-held state.
    const cleanup = await manager.getCsvCleanup()
    assert.deepEqual(cleanup, {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'passwords-fake.csv' }
    })
    assert.deepEqual(Object.keys(cleanup.cleanup).sort(), ['fileName', 'importId'])
    const cleanupJson = JSON.stringify(cleanup)
    assert.equal(cleanupJson.includes(work), false)
    assert.equal(cleanupJson.includes(csvPath), false)
    assert.equal(cleanupJson.includes('passwords-fake.csv\"'), true)
    assert.deepEqual(await manager.getCsvCleanup(), cleanup)

    const primary = await tryOpenPrimaryPayload(vaultDir, OLD_PASSWORD)
    const backup = await tryOpenBackupPayload(vaultDir, OLD_PASSWORD)
    assert.ok(primary && backup)
    assert.equal(primary.entries.length, 2)
    assert.equal(backup.entries.length, 1)
    const alpha = primary.entries.find((e) => e.origin === 'https://alpha.example.test')
    assert.equal(alpha.password, 'FAKE-OLD-PW')
    const beta = primary.entries.find((e) => e.origin === 'https://beta.example.test')
    assert.equal(beta.password, 'FAKE-BETA-PW')
    assert.equal(beta.title, 'Beta')
    assert.equal(backup.entries[0].password, 'FAKE-OLD-PW')
    assert.equal(existsSync(sidecarPath), true, 'cleanup sidecar should exist after apply')
    assertNoPlaintextInDir(vaultDir, [
      'FAKE-OLD-PW',
      'FAKE-NEW-CONFLICT',
      'FAKE-BETA-PW',
      csvPath,
      work,
      'passwords-fake.csv'
    ])
    assert.equal(readFileSync(csvPath, 'utf8'), csvText)

    // The pending preview is consumed; applying twice fails safely.
    assert.deepEqual(await manager.csvApply(preview.importId), {
      ok: false,
      error: 'invalid-input'
    })

    // Deletion requires the token and explicit confirmation.
    assert.deepEqual(await manager.csvDelete(preview.importId, false), {
      ok: false,
      error: 'confirmation-required'
    })
    assert.equal(existsSync(csvPath), true)
    assert.deepEqual(await manager.getCsvCleanup(), cleanup)
    assert.deepEqual(await manager.csvDelete('wrong-token', true), {
      ok: false,
      error: 'invalid-input'
    })
    assert.equal(existsSync(csvPath), true)
    assert.deepEqual(await manager.getCsvCleanup(), cleanup)
    assert.deepEqual(await manager.csvDelete(preview.importId, true), {
      ok: true,
      deleted: true,
      fileName: 'passwords-fake.csv'
    })
    assert.equal(existsSync(csvPath), false)
    assert.equal(existsSync(sidecarPath), false, 'sidecar cleared after confirmed delete')
    assert.deepEqual(await manager.getCsvCleanup(), { ok: true, cleanup: null })
    assert.deepEqual(await manager.csvDelete(preview.importId, true), {
      ok: false,
      error: 'invalid-input'
    })
  } finally {
    removeDir(work)
  }
}))

test('manager refuses CSV delete when the file changed since preview and succeeds on identical content', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-delete-')
  try {
    const vaultDir = join(dir, 'vault')
    const sidecarPath = join(vaultDir, 'vault.csv-cleanup')
    const csvPath = join(work, 'cleanup.csv')
    const original = 'name,url,username,password\nCleanup,https://cleanup.example.test/login,u,FAKE-CLEANUP-PW\n'
    writeFileSync(csvPath, original)
    const { manager } = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    const preview = await manager.csvPreview()
    assert.equal(preview.picked, true)
    const applied = await manager.csvApply(preview.importId)
    assert.equal(applied.ok, true, JSON.stringify(applied))
    const cleanup = await manager.getCsvCleanup()
    assert.deepEqual(cleanup, {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'cleanup.csv' }
    })

    // Changed contents: refuse, keep the token and sidecar, delete nothing.
    const changed = original + 'Extra,https://extra.example.test/,x,FAKE-EXTRA-PW\n'
    writeFileSync(csvPath, changed)
    assert.deepEqual(await manager.csvDelete(preview.importId, true), {
      ok: false,
      error: 'file-changed'
    })
    assert.equal(readFileSync(csvPath, 'utf8'), changed)
    assert.deepEqual(await manager.getCsvCleanup(), cleanup)
    assert.equal(existsSync(sidecarPath), true)

    // Restoring identical previewed contents allows deletion.
    writeFileSync(csvPath, original)
    assert.deepEqual(await manager.csvDelete(preview.importId, true), {
      ok: true,
      deleted: true,
      fileName: 'cleanup.csv'
    })
    assert.equal(existsSync(csvPath), false)
    assert.equal(existsSync(sidecarPath), false)
    assert.deepEqual(await manager.getCsvCleanup(), { ok: true, cleanup: null })

    // A file that was already removed is reported as already gone and the
    // stale cleanup token/sidecar are cleared without touching anything.
    writeFileSync(csvPath, original)
    const preview2 = await manager.csvPreview()
    assert.equal(preview2.picked, true)
    const applied2 = await manager.csvApply(preview2.importId)
    assert.equal(applied2.ok, true, JSON.stringify(applied2))
    assert.equal(existsSync(sidecarPath), true)
    unlinkSync(csvPath)
    assert.deepEqual(await manager.csvDelete(preview2.importId, true), {
      ok: true,
      deleted: false
    })
    assert.deepEqual(await manager.getCsvCleanup(), { ok: true, cleanup: null })
    assert.equal(existsSync(sidecarPath), false)
  } finally {
    removeDir(work)
  }
}))

test('manager refuses CSV delete when the file changes between hash verification and unlink', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-delete-race-')
  try {
    const vaultDir = join(dir, 'vault')
    const sidecarPath = join(vaultDir, 'vault.csv-cleanup')
    const csvPath = join(work, 'cleanup-race.csv')
    const original = 'name,url,username,password\nRace,https://race.example.test/login,u,FAKE-RACE-PW\n'
    const changed = original + 'Extra,https://extra.example.test/,x,FAKE-EXTRA-PW\n'
    writeFileSync(csvPath, original)

    let swapArmed = false
    const fs = makeCsvHookedFs({
      after: async (name, args, result) => {
        if (
          swapArmed &&
          name === 'readFileBounded' &&
          String(args[0]) === csvPath &&
          result &&
          result.exists
        ) {
          swapArmed = false
          writeFileSync(csvPath, changed)
        }
      }
    })
    const { manager } = makeCsvSetup(vaultDir, csvPath, { fs })
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    const preview = await manager.csvPreview()
    assert.equal(preview.picked, true)
    const applied = await manager.csvApply(preview.importId)
    assert.equal(applied.ok, true, JSON.stringify(applied))
    const cleanup = await manager.getCsvCleanup()
    assert.deepEqual(cleanup, {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'cleanup-race.csv' }
    })

    // Replace the file immediately after the verification read: deletion must
    // re-verify right before unlinking and refuse to remove the changed file.
    swapArmed = true
    assert.deepEqual(await manager.csvDelete(preview.importId, true), {
      ok: false,
      error: 'file-changed'
    })
    assert.equal(readFileSync(csvPath, 'utf8'), changed, 'changed file must not be deleted')
    assert.deepEqual(await manager.getCsvCleanup(), cleanup)
    assert.equal(existsSync(sidecarPath), true)
  } finally {
    removeDir(work)
  }
}))

test('manager requires a new preview when the vault changes after preview', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-stale-')
  try {
    const vaultDir = join(dir, 'vault')
    const csvPath = join(work, 'fresh.csv')
    writeFileSync(
      csvPath,
      'name,url,username,password\nBeta,https://beta.example.test/login,bob,FAKE-BETA-PW\n'
    )
    const { manager } = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    await addExisting(manager)

    const preview = await manager.csvPreview()
    assert.equal(preview.picked, true)
    assert.equal(preview.counts.newCount, 1)

    // Any vault mutation after preview makes the preview stale.
    const mid = await manager.save({
      title: 'Mid',
      url: 'https://mid.example.test/login',
      username: 'mid',
      password: 'FAKE-MID-PW'
    })
    assert.equal(mid.ok, true, JSON.stringify(mid))
    assert.deepEqual(await manager.csvApply(preview.importId), {
      ok: false,
      error: 'stale-preview'
    })
    // The rejected preview is consumed and nothing from it was imported.
    assert.deepEqual(await manager.csvApply(preview.importId), {
      ok: false,
      error: 'invalid-input'
    })
    let list = await manager.list()
    assert.deepEqual(
      list.entries.map((e) => e.username).sort(),
      ['alice', 'mid']
    )

    // A fresh preview reflects the current vault and can be applied.
    const next = await manager.csvPreview()
    assert.equal(next.picked, true)
    const applied = await manager.csvApply(next.importId)
    assert.equal(applied.ok, true, JSON.stringify(applied))
    assert.equal(applied.imported, 1)
    assert.equal(applied.csvChanged, false)
    list = await manager.list()
    assert.deepEqual(
      list.entries.map((e) => e.username).sort(),
      ['alice', 'bob', 'mid']
    )
  } finally {
    removeDir(work)
  }
}))

test('manager keeps importing previewed rows when the CSV changes and reports it', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-changed-')
  try {
    const vaultDir = join(dir, 'vault')
    const csvPath = join(work, 'changing.csv')
    const previewedText =
      'name,url,username,password\nPreviewed,https://previewed.example.test/login,preview-user,FAKE-PREVIEW-PW\n'
    writeFileSync(csvPath, previewedText)
    const { manager } = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })

    const preview = await manager.csvPreview()
    assert.equal(preview.picked, true)
    // Replace the file after preview with different rows (including one that
    // would parse if the apply re-read the file). The previewed rows must win.
    writeFileSync(
      csvPath,
      'name,url,username,password\nOther,https://other.example.test/login,other-user,FAKE-OTHER-PW\n'
    )
    const applied = await manager.csvApply(preview.importId)
    assert.equal(applied.ok, true, JSON.stringify(applied))
    assert.equal(applied.imported, 1)
    assert.equal(applied.csvChanged, true)
    const list = await manager.list()
    assert.deepEqual(
      list.entries.map((e) => e.username),
      ['preview-user']
    )
    assertNoPlaintextInDir(vaultDir, ['FAKE-PREVIEW-PW', 'FAKE-OTHER-PW', 'preview-user'])

    // A CSV that vanished after preview is also reported, while the previewed
    // rows still import.
    writeFileSync(csvPath, previewedText)
    const preview2 = await manager.csvPreview()
    assert.equal(preview2.picked, true)
    unlinkSync(csvPath)
    const applied2 = await manager.csvApply(preview2.importId, { overwriteConflicts: true })
    assert.equal(applied2.ok, true, JSON.stringify(applied2))
    assert.equal(applied2.imported, 0)
    assert.equal(applied2.csvChanged, true)
    const after = await manager.list()
    assert.equal(after.entries.length, 1)
  } finally {
    removeDir(work)
  }
}))

test('manager cancels a CSV import before the final write when the vault locks', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-lock-cancel-')
  try {
    const vaultDir = join(dir, 'vault')
    const csvPath = join(work, 'lock-cancel.csv')
    writeFileSync(
      csvPath,
      'name,url,username,password\nBeta,https://beta.example.test/login,bob,FAKE-BETA-PW\n'
    )
    let hold = false
    let gate = null
    let entered = null
    const fs = makeCsvHookedFs({
      before: async (name, args) => {
        // Pause while saveVault authenticates the current primary, after the
        // temp file exists but before backup promotion or the final rename.
        if (hold && name === 'readFileBounded' && String(args[0]).endsWith('vault.json')) {
          hold = false
          entered.resolve()
          await gate.promise
        }
      }
    })
    const { manager } = makeCsvSetup(vaultDir, csvPath, { fs })
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    await addExisting(manager)
    const preview = await manager.csvPreview()
    assert.equal(preview.picked, true)
    const primaryBefore = readFileSync(join(vaultDir, 'vault.json'))

    gate = deferred()
    entered = deferred()
    hold = true
    const applying = manager.csvApply(preview.importId)
    await entered.promise
    await manager.lock('manual')
    gate.resolve()
    assert.deepEqual(await applying, { ok: false, error: 'locked' })
    assert.deepEqual(
      readFileSync(join(vaultDir, 'vault.json')),
      primaryBefore,
      'lock before the final write must leave the primary untouched'
    )
    assert.equal(existsSync(join(vaultDir, 'vault.json.tmp')), false)
    assert.equal(existsSync(join(vaultDir, 'vault.csv-cleanup')), false)
    assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
    const list = await manager.list()
    assert.deepEqual(
      list.entries.map((e) => e.username),
      ['alice']
    )
  } finally {
    removeDir(work)
  }
}))

test('manager cancel during an in-flight CSV apply waits and never turns the apply into an empty import', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-cancel-race-')
  try {
    const vaultDir = join(dir, 'vault')
    const sidecarPath = join(vaultDir, 'vault.csv-cleanup')
    const csvPath = join(work, 'cancel-race.csv')
    writeFileSync(
      csvPath,
      'name,url,username,password\nBeta,https://beta.example.test/login,bob,FAKE-BETA-PW\n'
    )
    let hold = false
    let gate = null
    let entered = null
    const fs = makeCsvHookedFs({
      before: async (name, args) => {
        // Pause during csvApply's post-preview file-change check.
        if (hold && name === 'readFileBounded' && String(args[0]) === csvPath) {
          hold = false
          entered.resolve()
          await gate.promise
        }
      }
    })
    const { manager } = makeCsvSetup(vaultDir, csvPath, { fs })
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    const preview = await manager.csvPreview()
    assert.equal(preview.picked, true)

    gate = deferred()
    entered = deferred()
    hold = true
    const applying = manager.csvApply(preview.importId)
    await entered.promise
    const cancelling = manager.csvCancel(preview.importId)
    gate.resolve()
    assert.deepEqual(await cancelling, { ok: true })
    const applied = await applying
    assert.equal(applied.ok, true, JSON.stringify(applied))
    assert.equal(applied.imported, 1, 'an in-flight apply must import its previewed rows')
    assert.equal(applied.updated, 0)
    assert.deepEqual(applied.counts, {
      newCount: 1,
      duplicateCount: 0,
      conflictCount: 0,
      skippedCount: 0
    })
    const list = await manager.list()
    assert.deepEqual(
      list.entries.map((entry) => entry.username),
      ['bob']
    )
    assert.equal(existsSync(sidecarPath), true)
  } finally {
    removeDir(work)
  }
}))

test('manager reports success when the vault locks after the CSV import write', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-lock-after-')
  try {
    const vaultDir = join(dir, 'vault')
    const csvPath = join(work, 'lock-after-write.csv')
    writeFileSync(
      csvPath,
      'name,url,username,password\nBeta,https://beta.example.test/login,bob,FAKE-BETA-PW\n'
    )
    let hold = false
    let gate = null
    let entered = null
    const fs = makeCsvHookedFs({
      before: async (name, args) => {
        if (hold && name === 'rename' && String(args[1]).endsWith('vault.json')) {
          hold = false
          entered.resolve()
          await gate.promise
        }
      }
    })
    const { manager } = makeCsvSetup(vaultDir, csvPath, { fs })
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    await addExisting(manager)
    const preview = await manager.csvPreview()
    assert.equal(preview.picked, true)

    gate = deferred()
    entered = deferred()
    hold = true
    const applying = manager.csvApply(preview.importId)
    await entered.promise
    await manager.lock('manual')
    gate.resolve()
    assert.deepEqual(await applying, {
      ok: true,
      imported: 1,
      updated: 0,
      counts: { newCount: 1, duplicateCount: 0, conflictCount: 0, skippedCount: 0 },
      backupCreated: true,
      csvChanged: false,
      lockedAfterWrite: true
    })
    assert.equal(manager.isLocked(), true)

    // The atomic replace completed, so the imported row is on disk; the
    // pre-sealed cleanup sidecar also survives the lock.
    assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
    const list = await manager.list()
    assert.deepEqual(
      list.entries.map((e) => e.username).sort(),
      ['alice', 'bob']
    )
    assert.deepEqual(await manager.getCsvCleanup(), {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'lock-after-write.csv' }
    })
    assert.equal(existsSync(join(vaultDir, 'vault.csv-cleanup')), true)
  } finally {
    removeDir(work)
  }
}))

test('manager overwriteConflicts updates only with explicit opt-in and keeps an encrypted backup', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-files-')
  try {
    const vaultDir = join(dir, 'vault')
    const csvPath = join(work, 'conflict.csv')
    writeFileSync(
      csvPath,
      [
        'url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged',
        'https://alpha.example.test/login,alice,FAKE-NEW-PW,,,,,,',
        'https://alpha.example.test/login,alice,FAKE-OLD-PW,,,,,,',
        'https://alpha.example.test/login,alice,FAKE-SECOND-PW,,,,,,'
      ].join('\n')
    )
    const { manager } = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    await addExisting(manager)

    const preview = await manager.csvPreview()
    assert.equal(preview.ok, true)
    assert.deepEqual(preview.counts, {
      newCount: 0,
      duplicateCount: 1,
      conflictCount: 2,
      skippedCount: 0
    })
    const applied = await manager.csvApply(preview.importId, { overwriteConflicts: true })
    assert.equal(applied.ok, true)
    assert.equal(applied.imported, 0)
    assert.equal(applied.updated, 1)
    assert.equal(applied.backupCreated, true)
    const primary = await tryOpenPrimaryPayload(vaultDir, OLD_PASSWORD)
    const backup = await tryOpenBackupPayload(vaultDir, OLD_PASSWORD)
    assert.equal(primary.entries.length, 1)
    assert.equal(primary.entries[0].password, 'FAKE-SECOND-PW')
    assert.equal(backup.entries[0].password, 'FAKE-OLD-PW')
    assertNoPlaintextInDir(vaultDir, ['FAKE-NEW-PW', 'FAKE-SECOND-PW'])
  } finally {
    removeDir(work)
  }
}))

test('manager handles no-op duplicates, cancel, lock and invalid files safely', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-files-')
  try {
    const vaultDir = join(dir, 'vault')
    const csvPath = join(work, 'dupes.csv')
    writeFileSync(
      csvPath,
      'name,url,username,password,note\nAlpha,https://alpha.example.test/login,alice,FAKE-OLD-PW,\n'
    )
    let pick = csvPath
    const manager = createVaultManager({
      dir: vaultDir,
      setTimer: (fn, ms) => {
        const timer = setTimeout(fn, ms)
        timer.unref?.()
        return timer
      },
      clearTimer: (timer) => clearTimeout(timer),
      clipboard: {
        async write() {},
        async readText() {
          return ''
        },
        async readRaw() {
          return null
        },
        async clear() {}
      },
      kdfFactory: () => makeFastKdf(),
      pickCsvPath: async () => pick
    })
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    await addExisting(manager)

    // Only duplicates: no vault write, no backup change, file kept.
    const before = readDirFiles(vaultDir)
    const preview = await manager.csvPreview()
    assert.equal(preview.ok, true)
    assert.deepEqual(preview.counts, {
      newCount: 0,
      duplicateCount: 1,
      conflictCount: 0,
      skippedCount: 0
    })
    const noop = await manager.csvApply(preview.importId)
    assert.deepEqual(noop, {
      ok: true,
      imported: 0,
      updated: 0,
      counts: { newCount: 0, duplicateCount: 1, conflictCount: 0, skippedCount: 0 },
      backupCreated: false,
      csvChanged: false
    })
    const afterNoop = readDirFiles(vaultDir)
    for (const [name, bytes] of Object.entries(before)) {
      assert.deepEqual(afterNoop[name], bytes, name + ' must not change on a no-op import')
    }
    assert.deepEqual(
      Object.keys(afterNoop).filter((name) => !(name in before)),
      ['vault.csv-cleanup']
    )
    assert.equal(existsSync(csvPath), true)
    assertNoPlaintextInDir(vaultDir, [csvPath, work, 'dupes.csv', 'FAKE-OLD-PW'])
    assert.deepEqual(await manager.getCsvCleanup(), {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'dupes.csv' }
    })

    // Picker cancel.
    pick = null
    assert.deepEqual(await manager.csvPreview(), { ok: true, picked: false })

    // Preview then cancel discards the pending import.
    pick = csvPath
    const cancelledPreview = await manager.csvPreview()
    assert.equal(cancelledPreview.picked, true)
    assert.deepEqual(await manager.csvCancel(cancelledPreview.importId), { ok: true })
    assert.deepEqual(await manager.csvApply(cancelledPreview.importId), {
      ok: false,
      error: 'invalid-input'
    })

    // Lock during/after preview invalidates the pending import.
    const lockedPreview = await manager.csvPreview()
    assert.equal(lockedPreview.picked, true)
    await manager.lock('manual')
    assert.deepEqual(await manager.getCsvCleanup(), { ok: true, cleanup: null })
    assert.deepEqual(await manager.csvApply(lockedPreview.importId), {
      ok: false,
      error: 'locked'
    })
    assert.deepEqual(await manager.csvPreview(), { ok: false, error: 'locked' })
    assert.deepEqual(await manager.getCsvCleanup(), { ok: true, cleanup: null })

    // Unlock restores the persisted cleanup token; failed previews leave it untouched.
    assert.deepEqual(await manager.unlock(OLD_PASSWORD), { ok: true })
    assert.deepEqual(await manager.getCsvCleanup(), {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'dupes.csv' }
    })
    const badColumns = join(work, 'bad-columns.csv')
    writeFileSync(badColumns, 'name,url,username,password,unknown\nA,https://a.test,u,p,x')
    pick = badColumns
    assert.deepEqual(await manager.csvPreview(), {
      ok: false,
      error: 'unrecognized-columns'
    })
    const missing = join(work, 'missing.csv')
    pick = missing
    assert.deepEqual(await manager.csvPreview(), { ok: false, error: 'unavailable' })
    const tooBig = join(work, 'big.csv')
    writeFileSync(tooBig, Buffer.alloc(MAX_CSV_BYTES + 10, 0x61))
    pick = tooBig
    assert.deepEqual(await manager.csvPreview(), { ok: false, error: 'too-large' })
    pick = ''
    assert.deepEqual(await manager.csvPreview(), { ok: false, error: 'invalid-input' })

    // A CSV inside the vault directory can be imported but never deleted.
    const inside = join(vaultDir, 'inside.csv')
    writeFileSync(inside, 'name,url,username,password\nGamma,https://gamma.example.test,u,p\n')
    pick = inside
    const insidePreview = await manager.csvPreview()
    assert.equal(insidePreview.picked, true)
    assert.equal((await manager.csvApply(insidePreview.importId)).ok, true)
    // The latest applied import replaces any earlier cleanup token.
    assert.deepEqual(await manager.getCsvCleanup(), {
      ok: true,
      cleanup: { importId: insidePreview.importId, fileName: 'inside.csv' }
    })
    assert.deepEqual(await manager.csvDelete(insidePreview.importId, true), {
      ok: false,
      error: 'invalid-input'
    })
    assert.equal(existsSync(inside), true)
    // A refused delete keeps the cleanup token so the user can retry/skip.
    assert.deepEqual(await manager.getCsvCleanup(), {
      ok: true,
      cleanup: { importId: insidePreview.importId, fileName: 'inside.csv' }
    })
  } finally {
    removeDir(work)
  }
}))

test('cleanup pending proof promotes a committed import whose sidecar write failed and is removed afterwards', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-pending-promote-')
  try {
    const vaultDir = join(dir, 'vault')
    const sidecarPath = join(vaultDir, 'vault.csv-cleanup')
    const pendingPath = join(vaultDir, 'vault.csv-cleanup.pending')
    const csvPath = join(work, 'pending-fake.csv')
    const csvText =
      'name,url,username,password\nPending,https://pending.example.test/login,pending-user,FAKE-PENDING-PW\n'
    writeFileSync(csvPath, csvText)
    const csvHash = sha256(csvText)
    let failCommitted = false
    const fs = makeCsvHookedFs({
      before: async (name, args) => {
        if (
          failCommitted &&
          name === 'rename' &&
          String(args[1]).endsWith('vault.csv-cleanup')
        ) {
          failCommitted = false
          throw Object.assign(new Error('fake committed sidecar write failure'), { code: 'EIO' })
        }
      }
    })
    const { manager } = makeCsvSetup(vaultDir, csvPath, { fs })
    assert.deepEqual(await manager.create(OLD_PASSWORD), { ok: true })
    const preview = await manager.csvPreview()
    assert.equal(preview.picked, true)
    failCommitted = true
    assert.deepEqual(await manager.csvApply(preview.importId), {
      ok: true,
      imported: 1,
      updated: 0,
      counts: { newCount: 1, duplicateCount: 0, conflictCount: 0, skippedCount: 0 },
      backupCreated: true,
      csvChanged: false
    })
    // The vault commit succeeded while the committed sidecar write failed: the
    // pending proof remains and no stale committed sidecar is left behind.
    assert.equal(existsSync(pendingPath), true)
    assert.equal(existsSync(sidecarPath), false)
    await manager.lock('manual')
    assert.equal(manager.isLocked(), true)

    // A fresh manager promotes the proof on unlock once the decrypted vault
    // payload matches the pending digest, then removes the pending file.
    const restarted = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await restarted.manager.unlock(OLD_PASSWORD), { ok: true })
    const expected = {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'pending-fake.csv' }
    }
    assert.deepEqual(await restarted.manager.getCsvCleanup(), expected)
    assert.equal(existsSync(pendingPath), false)
    assert.equal(existsSync(sidecarPath), true)
    const opened = await openPrimary({ dir: vaultDir, password: OLD_PASSWORD })
    try {
      const record = openCsvCleanupWithKey(readFileSync(sidecarPath), opened.key)
      assert.deepEqual(record, {
        importId: preview.importId,
        path: csvPath,
        fileName: 'pending-fake.csv',
        sha256: csvHash
      })
      assert.equal('pendingVaultDigest' in record, false)
    } finally {
      opened.key.fill(0)
    }
    assertNoPlaintextInDir(vaultDir, [csvPath, work, 'pending-fake.csv', 'FAKE-PENDING-PW'])

    // The promoted reminder still supports the confirmed delete flow.
    assert.deepEqual(await restarted.manager.csvDelete(preview.importId, true), {
      ok: true,
      deleted: true,
      fileName: 'pending-fake.csv'
    })
    assert.equal(existsSync(csvPath), false)
    assert.equal(existsSync(sidecarPath), false)
  } finally {
    removeDir(work)
  }
}))

test('pending cleanup proof from an uncommitted import is rejected on unlock and keeps the previous reminder', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-pending-reject-')
  try {
    const vaultDir = join(dir, 'vault')
    const sidecarPath = join(vaultDir, 'vault.csv-cleanup')
    const pendingPath = join(vaultDir, 'vault.csv-cleanup.pending')
    const csvA = join(work, 'first-fake.csv')
    const csvAText =
      'name,url,username,password\nFirst,https://first.example.test/login,u1,FAKE-FIRST-PW\n'
    writeFileSync(csvA, csvAText)
    const setup = makeCsvSetup(vaultDir, csvA)
    assert.deepEqual(await setup.manager.create(OLD_PASSWORD), { ok: true })
    const preview = await setup.manager.csvPreview()
    assert.equal(preview.picked, true)
    assert.equal((await setup.manager.csvApply(preview.importId)).ok, true)
    const prior = {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'first-fake.csv' }
    }
    assert.deepEqual(await setup.manager.getCsvCleanup(), prior)
    await setup.manager.lock('manual')

    // Simulate a crash after a later import wrote its pending proof but before
    // its vault write committed: the digest cannot match the decrypted vault.
    const csvB = join(work, 'second-fake.csv')
    const csvBText =
      'name,url,username,password\nSecond,https://second.example.test/login,u2,FAKE-SECOND-PW\n'
    writeFileSync(csvB, csvBText)
    const opened = await openPrimary({ dir: vaultDir, password: OLD_PASSWORD })
    try {
      writeFileSync(
        pendingPath,
        sealCsvCleanupWithKey(
          {
            importId: 'pending-uncommitted-import',
            path: csvB,
            fileName: 'second-fake.csv',
            sha256: sha256(csvBText),
            pendingVaultDigest: sha256('[]')
          },
          opened.key
        )
      )
    } finally {
      opened.key.fill(0)
    }

    const restarted = makeCsvSetup(vaultDir, csvB)
    assert.deepEqual(await restarted.manager.unlock(OLD_PASSWORD), { ok: true })
    assert.deepEqual(await restarted.manager.getCsvCleanup(), prior)
    assert.equal(existsSync(pendingPath), false)
    assert.equal(existsSync(sidecarPath), true)
    assert.equal(existsSync(csvB), true, 'the rejected import CSV must stay untouched')
    const reopened = await openPrimary({ dir: vaultDir, password: OLD_PASSWORD })
    try {
      assert.deepEqual(openCsvCleanupWithKey(readFileSync(sidecarPath), reopened.key), {
        importId: preview.importId,
        path: csvA,
        fileName: 'first-fake.csv',
        sha256: sha256(csvAText)
      })
    } finally {
      reopened.key.fill(0)
    }
  } finally {
    removeDir(work)
  }
}))

test('cleanup sidecar is encrypted, survives lock/restart and master change, and ignores tampering', withTempDir(async (dir) => {
  const work = makeTempDir('lenore-csv-persist-')
  try {
    const vaultDir = join(dir, 'vault')
    const sidecarPath = join(vaultDir, 'vault.csv-cleanup')
    const csvPath = join(work, 'persist-fake.csv')
    const csvText =
      'name,url,username,password\nPersist,https://persist.example.test/login,persist-user,FAKE-PERSIST-PW\n'
    writeFileSync(csvPath, csvText)
    const csvHash = sha256(csvText)

    const first = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await first.manager.create(OLD_PASSWORD), { ok: true })
    const preview = await first.manager.csvPreview()
    assert.equal(preview.picked, true)
    assert.deepEqual(await first.manager.csvApply(preview.importId), {
      ok: true,
      imported: 1,
      updated: 0,
      counts: { newCount: 1, duplicateCount: 0, conflictCount: 0, skippedCount: 0 },
      backupCreated: true,
      csvChanged: false
    })
    assert.equal(existsSync(sidecarPath), true)
    assert.equal(
      existsSync(join(vaultDir, 'vault.csv-cleanup.pending')),
      false,
      'a normal import must not leave a pending proof behind'
    )

    // The sidecar is authenticated encryption under the vault key; the CSV
    // path, base name and vault secrets never appear in plaintext on disk.
    const opened = await openPrimary({ dir: vaultDir, password: OLD_PASSWORD })
    try {
      assert.deepEqual(openCsvCleanupWithKey(readFileSync(sidecarPath), opened.key), {
        importId: preview.importId,
        path: csvPath,
        fileName: 'persist-fake.csv',
        sha256: csvHash
      })
    } finally {
      opened.key.fill(0)
    }
    assertNoPlaintextInDir(vaultDir, [csvPath, work, 'persist-fake.csv', 'FAKE-PERSIST-PW'])

    // Lock clears memory only; unlock reloads the encrypted sidecar.
    const expected = {
      ok: true,
      cleanup: { importId: preview.importId, fileName: 'persist-fake.csv' }
    }
    await first.manager.lock('manual')
    assert.deepEqual(await first.manager.getCsvCleanup(), { ok: true, cleanup: null })
    assert.equal(existsSync(sidecarPath), true)
    assert.deepEqual(await first.manager.unlock(OLD_PASSWORD), { ok: true })
    assert.deepEqual(await first.manager.getCsvCleanup(), expected)

    // Changing the master password re-encrypts the sidecar under the new key.
    assert.deepEqual(await first.manager.changeMaster(OLD_PASSWORD, NEW_PASSWORD), { ok: true })
    const newOpened = await openPrimary({ dir: vaultDir, password: NEW_PASSWORD })
    try {
      assert.deepEqual(openCsvCleanupWithKey(readFileSync(sidecarPath), newOpened.key), {
        importId: preview.importId,
        path: csvPath,
        fileName: 'persist-fake.csv',
        sha256: csvHash
      })
    } finally {
      newOpened.key.fill(0)
    }
    assertNoPlaintextInDir(vaultDir, [csvPath, work, 'persist-fake.csv', 'FAKE-PERSIST-PW'])
    await first.manager.lock('manual')

    // A fresh manager (app restart) reloads the token after unlock, then
    // confirmed deletion removes both the CSV and the encrypted sidecar.
    const restarted = makeCsvSetup(vaultDir, csvPath)
    assert.deepEqual(await restarted.manager.getCsvCleanup(), { ok: true, cleanup: null })
    assert.deepEqual(await restarted.manager.unlock(NEW_PASSWORD), { ok: true })
    assert.deepEqual(await restarted.manager.getCsvCleanup(), expected)
    assert.deepEqual(await restarted.manager.csvDelete(preview.importId, true), {
      ok: true,
      deleted: true,
      fileName: 'persist-fake.csv'
    })
    assert.equal(existsSync(csvPath), false)
    assert.equal(existsSync(sidecarPath), false)
    assert.deepEqual(await restarted.manager.getCsvCleanup(), { ok: true, cleanup: null })

    // Tampered or malformed sidecar bytes are ignored and never block unlock.
    writeFileSync(
      sidecarPath,
      '{"format":"lenore-csv-cleanup","version":1,"cipher":"aes-256-gcm","nonce":"AAAA","tag":"AAAA","ciphertext":"AAAA"}'
    )
    await restarted.manager.lock('manual')
    assert.deepEqual(await restarted.manager.unlock(NEW_PASSWORD), { ok: true })
    assert.deepEqual(await restarted.manager.getCsvCleanup(), { ok: true, cleanup: null })
    writeFileSync(sidecarPath, 'not json')
    await restarted.manager.lock('manual')
    assert.deepEqual(await restarted.manager.unlock(NEW_PASSWORD), { ok: true })
    assert.deepEqual(await restarted.manager.getCsvCleanup(), { ok: true, cleanup: null })
  } finally {
    removeDir(work)
  }
}))
