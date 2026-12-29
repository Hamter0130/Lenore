// Real-app E2E scenarios: locking, crash recovery, clipboard, export/import.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as H from './helpers.mjs'
import { A, sleep, waitFor } from './helpers.mjs'

async function hardKill(s) {
  try { s.tracker.close() } catch {}
  try { s.shell.close() } catch {}
  try { await A.killTree(s.app, { timeout: 6000 }) } catch {}
  try { A.killProfileProcesses(s.prof.marker) } catch {}
  await sleep(500)
}

async function saveExpectCrash(shell, input) {
  let crashed = false
  try {
    await Promise.race([
      A.vaultSave(shell, input),
      sleep(12000).then(() => {
        throw new Error('save returned instead of crashing')
      })
    ])
  } catch {
    crashed = true
  }
  return crashed
}

// ---------------------------------------------------------------------------
// 4. Locking: manual, lock-screen, suspend, shutdown, quit/relaunch.
// ---------------------------------------------------------------------------
async function lockingEvents(ctx) {
  let s = await H.startApp(ctx, 'locking-events', { env: { LENORE_E2E_POWER_CONTROL: '1' } })
  let entry
  try {
    assert.equal(A.isAlive(s.app), true, 'app did not stay alive: ' + s.app.getLog().slice(-800))
    const initial = await A.vaultStatus(s.shell)
    assert.equal(initial.exists, false)
    assert.equal(initial.locked, true)
    assert.equal(initial.autoLockMs, 300000)
    assert.equal(initial.clipboardClearMs, 20000)
    assert.deepEqual(await A.vaultList(s.shell), { ok: false, error: 'locked' })

    await A.createVault(s.port, s.shell)
    const saved = await A.vaultSave(s.shell, {
      title: 'Lock Entry',
      url: 'https://localhost:8443/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-LOCK-1'
    })
    assert.equal(saved.ok, true, 'baseline save: ' + JSON.stringify(saved))
    entry = await H.entryByUsername(s.shell, 'alice@example.test')
    assert.ok(entry, 'baseline entry missing')
    const st = await A.vaultStatus(s.shell)
    assert.equal(st.locked, false)
    assert.equal(st.autoLockMs, 300000)
    assert.equal(st.clipboardClearMs, 20000)
    assert.equal(st.clipboardWarning, false)

    // Copy username: shape and clipboard content.
    H.clipboardClear()
    const copyUser = await A.vaultCopy(s.shell, entry.id, 'username')
    assert.deepEqual(copyUser, { ok: true, clearedInMs: 20000, historyExcluded: true })
    assert.equal((await H.clipboardRead()).text, 'alice@example.test')

    // Copy password, then manual lock clears our clipboard secret and drops state.
    const copyPass = await A.vaultCopy(s.shell, entry.id, 'password')
    assert.deepEqual(copyPass, { ok: true, clearedInMs: 20000, historyExcluded: true })
    const clip = await H.clipboardRead()
    assert.equal(clip.text, 'FAKE-PASSWORD-LOCK-1')
    H.assertClipboardExcluded(clip)
    assert.equal((await A.vaultStatus(s.shell)).clipboardWarning, false)

    const locked = await A.vaultLockCall(s.shell)
    assert.equal(locked.ok, true)
    await A.waitLocked(s.shell)
    assert.equal((await H.clipboardRead()).text, '', 'manual lock must clear our clipboard secret')
    assert.deepEqual(await A.vaultList(s.shell), { ok: false, error: 'locked' })
    assert.deepEqual(await A.vaultCopy(s.shell, entry.id, 'password'), {
      ok: false,
      error: 'locked'
    })
    assert.deepEqual(
      await A.vaultSave(s.shell, {
        title: 'Nope',
        url: 'https://localhost:8443/',
        username: 'nope@example.test',
        password: 'FAKE-PASSWORD-NOPE-1'
      }),
      { ok: false, error: 'locked' }
    )
    assert.deepEqual(
      await A.shellCall(s.shell, 'window.lenore.vaultGetForEdit(' + JSON.stringify(entry.id) + ')'),
      { ok: false, error: 'locked' }
    )
  } catch (e) {
    // Fall through only after cleanup below; rethrow after finally.
    await H.stopApp(s)
    throw e
  }
  // The block above intentionally ends after manual lock checks; finish the
  // remaining lifecycle checks with the same app instance.
  const run = async () => {
    // Auth window closes when the vault locks.
    await A.unlockVault(s.port, s.shell)
    let opened = await A.openAuth(s.shell, 'change')
    assert.equal(opened.ok, true, 'openAuth(change): ' + JSON.stringify(opened))
    let auth = await A.connectAuthReady(s.port)
    assert.equal(await H.authTargetPresent(s.port), true)
    await A.lockVault(s.shell)
    await A.waitAuthClosed(s.port)
    assert.equal(await H.authTargetPresent(s.port), false, 'auth window should be closed by lock')
    assert.equal((await A.vaultStatus(s.shell)).locked, true)
    await A.unlockVault(s.port, s.shell)

    // Simulated lock-screen uses the same handler as powerMonitor: locks + closes auth.
    opened = await A.openAuth(s.shell, 'change')
    assert.equal(opened.ok, true)
    auth = await A.connectAuthReady(s.port)
    s.app.sendControl({ cmd: 'power', event: 'lock-screen' })
    await A.waitLocked(s.shell, 8000)
    await A.waitAuthClosed(s.port)
    assert.equal(await H.authTargetPresent(s.port), false)
    assert.equal((await A.vaultStatus(s.shell)).locked, true)
    await A.unlockVault(s.port, s.shell)

    // Simulated suspend locks and clears a copied password.
    const copy2 = await A.vaultCopy(s.shell, entry.id, 'password')
    assert.equal(copy2.ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-LOCK-1')
    s.app.sendControl({ cmd: 'power', event: 'suspend' })
    await A.waitLocked(s.shell, 8000)
    await waitFor(async () => (await H.clipboardRead()).text === '', {
      label: 'clipboard cleared on suspend',
      timeout: 6000,
      interval: 150
    })
    await A.unlockVault(s.port, s.shell)

    // Simulated shutdown locks, closes auth and clears a copied secret.
    const copy3 = await A.vaultCopy(s.shell, entry.id, 'username')
    assert.equal(copy3.ok, true)
    assert.equal((await H.clipboardRead()).text, 'alice@example.test')
    opened = await A.openAuth(s.shell, 'change')
    assert.equal(opened.ok, true)
    auth = await A.connectAuthReady(s.port)
    s.app.sendControl({ cmd: 'power', event: 'shutdown' })
    await A.waitLocked(s.shell, 8000)
    await A.waitAuthClosed(s.port)
    await waitFor(async () => (await H.clipboardRead()).text === '', {
      label: 'clipboard cleared on shutdown',
      timeout: 6000,
      interval: 150
    })
    await A.unlockVault(s.port, s.shell)

    // Closing the window quits: locks and clears our clipboard secret.
    const copy4 = await A.vaultCopy(s.shell, entry.id, 'password')
    assert.equal(copy4.ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-LOCK-1')
    // DOM and logs never contain the fake secret or master password.
    const shellHtml = await s.shell.eval('document.documentElement.outerHTML')
    H.assertNoNeedles(shellHtml, ['FAKE-PASSWORD-LOCK-1', A.MASTER], 'shell DOM')
    const log = s.app.getLog()
    H.assertNoNeedles(log, ['FAKE-PASSWORD-LOCK-1', A.MASTER], 'app log')
    await s.shell.eval("(window.lenore.windowAction('close'), 'ok')").catch(() => {})
    await A.waitExit(s.app, 15000)
    await waitFor(async () => (await H.clipboardRead()).text === '', {
      label: 'clipboard cleared on quit',
      timeout: 6000,
      interval: 150
    })
    try { s.tracker.close() } catch {}
    try { s.shell.close() } catch {}
    try { A.killProfileProcesses(s.prof.marker) } catch {}
    await sleep(600)

    // Relaunch the same profile: vault starts locked, entry persists, clipboard empty.
    const next = await H.relaunch(ctx, s)
    try {
      const st2 = await A.vaultStatus(next.shell)
      assert.equal(st2.exists, true)
      assert.equal(st2.locked, true)
      assert.equal((await H.clipboardRead()).text, '')
      assert.deepEqual(await A.vaultList(next.shell), { ok: false, error: 'locked' })
      await A.unlockVault(next.port, next.shell)
      const list = await H.entries(next.shell)
      assert.deepEqual(list.map((e) => e.username), ['alice@example.test'])
      const copied = await A.vaultCopy(next.shell, list[0].id, 'password')
      assert.equal(copied.ok, true)
      assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-LOCK-1')
      H.clipboardClear()
      H.assertNoNeedlesInDir(
        A.vaultDirForProfile(next.prof.profile),
        ['FAKE-PASSWORD-LOCK-1', A.MASTER],
        'vault files after relaunch'
      )
    } finally {
      await H.stopApp(next)
    }
  }
  try {
    await run()
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 4. Inactivity auto-lock (shortened via test-only env override).
// ---------------------------------------------------------------------------
async function lockingInactivity(ctx) {
  const s = await H.startApp(ctx, 'locking-inactivity', {
    env: { LENORE_E2E_AUTO_LOCK_MS: '3000', LENORE_E2E_CLIPBOARD_CLEAR_MS: '2000' }
  })
  try {
    await A.createVault(s.port, s.shell)
    const st = await A.vaultStatus(s.shell)
    assert.equal(st.autoLockMs, 3000)
    assert.equal(st.clipboardClearMs, 2000)
    assert.equal(st.locked, false)

    await sleep(1600)
    assert.equal((await A.vaultStatus(s.shell)).locked, false, 'locked before inactivity timeout')

    // Vault activity resets the inactivity timer.
    const listed = await A.vaultList(s.shell)
    assert.equal(listed.ok, true)
    await sleep(1500)
    assert.equal(
      (await A.vaultStatus(s.shell)).locked,
      false,
      'activity did not reset the inactivity timer'
    )

    // No further activity: the vault locks itself shortly after 3 s.
    await A.waitLocked(s.shell, 4500)
    assert.deepEqual(await A.vaultList(s.shell), { ok: false, error: 'locked' })
    // Unlocking resets the timer and the vault stays unlocked for activity again.
    await A.unlockVault(s.port, s.shell)
    assert.equal((await A.vaultStatus(s.shell)).locked, false)
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 5. Crash recovery: hard kill, fault injection, corrupt primary + restore.
// ---------------------------------------------------------------------------
async function crashAfterSave(ctx) {
  const s = await H.startApp(ctx, 'crash-a')
  try {
    await A.createVault(s.port, s.shell)
    const sa = await A.vaultSave(s.shell, {
      title: 'A',
      url: 'https://localhost:8443/',
      username: 'a@example.test',
      password: 'FAKE-PASSWORD-CRASH-A-1'
    })
    const sb = await A.vaultSave(s.shell, {
      title: 'B',
      url: 'https://localhost:8443/',
      username: 'b@example.test',
      password: 'FAKE-PASSWORD-CRASH-B-1'
    })
    assert.equal(sa.ok, true)
    assert.equal(sb.ok, true)
    await hardKill(s)

    const r = await H.relaunch(ctx, s)
    try {
      const st = await A.vaultStatus(r.shell)
      assert.equal(st.exists, true)
      assert.equal(st.locked, true)
      await A.unlockVault(r.port, r.shell)
      const list = await H.entries(r.shell)
      assert.deepEqual(list.map((e) => e.username).sort(), ['a@example.test', 'b@example.test'])
      const b = list.find((e) => e.username === 'b@example.test')
      assert.equal((await A.vaultCopy(r.shell, b.id, 'password')).ok, true)
      assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-CRASH-B-1')
      H.clipboardClear()
      H.assertNoNeedlesInDir(
        A.vaultDirForProfile(r.prof.profile),
        ['FAKE-PASSWORD-CRASH-A-1', 'FAKE-PASSWORD-CRASH-B-1', A.MASTER],
        'vault dir after hard kill'
      )
    } finally {
      await H.stopApp(r)
    }
  } finally {
    await H.stopApp(s)
  }
}

async function crashFaultCase(ctx, name, fault, label) {
  const s = await H.startApp(ctx, name)
  try {
    await A.createVault(s.port, s.shell)
    const sa = await A.vaultSave(s.shell, {
      title: 'A',
      url: 'https://localhost:8443/',
      username: 'a@example.test',
      password: 'FAKE-PASSWORD-CRASH-A-1'
    })
    assert.equal(sa.ok, true)
    await H.closeViaWindow(s)
    assert.ok(H.vaultFileNames(s.prof.profile).includes('vault.json'))

    // Relaunch with the injected crash point; the next save hard-kills main.
    const s2 = await H.relaunch(ctx, s, { env: { LENORE_E2E_VAULT_FAULT: JSON.stringify(fault) } })
    try {
      await A.unlockVault(s2.port, s2.shell)
      await saveExpectCrash(s2.shell, {
        title: 'B',
        url: 'https://localhost:8443/',
        username: 'b@example.test',
        password: 'FAKE-PASSWORD-CRASH-B-1'
      })
      await H.crashAndWait(s2)
      assert.equal(A.isAlive(s2.app), false, label + ': app should have crashed')
      const names = H.vaultFileNames(s.prof.profile)
      assert.ok(names.includes('vault.json.tmp'), label + ': expected vault.json.tmp, files=' + names)
      assert.ok(names.includes('vault.json'), label + ': primary missing')
    } finally {
      await H.stopApp(s2)
    }

    // Relaunch normally: primary or backup decrypts; B was never committed.
    const s3 = await H.relaunch(ctx, s)
    try {
      await A.unlockVault(s3.port, s3.shell)
      const list = await H.entries(s3.shell)
      assert.deepEqual(list.map((e) => e.username), ['a@example.test'], label + ': after crash')
      assert.equal(
        (await A.vaultCopy(s3.shell, list[0].id, 'password')).ok,
        true,
        label + ': copied restored entry'
      )
      assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-CRASH-A-1')
      H.clipboardClear()

      // The next save succeeds and the vault keeps working.
      const sc = await A.vaultSave(s3.shell, {
        title: 'C',
        url: 'https://localhost:8443/',
        username: 'c@example.test',
        password: 'FAKE-PASSWORD-CRASH-C-1'
      })
      assert.equal(sc.ok, true, label + ': save after recovery: ' + JSON.stringify(sc))
      assert.deepEqual(
        (await H.entries(s3.shell)).map((e) => e.username).sort(),
        ['a@example.test', 'c@example.test']
      )
      H.assertNoNeedlesInDir(
        A.vaultDirForProfile(s3.prof.profile),
        ['FAKE-PASSWORD-CRASH-A-1', 'FAKE-PASSWORD-CRASH-B-1', 'FAKE-PASSWORD-CRASH-C-1', A.MASTER],
        label + ': vault files'
      )
    } finally {
      await H.stopApp(s3)
    }
  } finally {
    await H.stopApp(s)
  }
}

async function crashCorruptPrimaryRestore(ctx) {
  const s = await H.startApp(ctx, 'crash-d')
  try {
    await A.createVault(s.port, s.shell)
    for (const [u, p] of [
      ['a@example.test', 'FAKE-PASSWORD-CRASH-A-1'],
      ['b@example.test', 'FAKE-PASSWORD-CRASH-B-1'],
      ['c@example.test', 'FAKE-PASSWORD-CRASH-C-1']
    ]) {
      const saved = await A.vaultSave(s.shell, {
        title: 'Entry ' + u,
        url: 'https://localhost:8443/',
        username: u,
        password: p
      })
      assert.equal(saved.ok, true, 'save ' + u + ': ' + JSON.stringify(saved))
    }
    await H.closeViaWindow(s)
    const primaryPath = join(A.vaultDirForProfile(s.prof.profile), 'vault.json')
    assert.ok(existsSync(primaryPath))
    writeFileSync(primaryPath, 'GARBAGE-NOT-A-VAULT-FILE-0123456789')

    const r = await H.relaunch(ctx, s)
    try {
      const st = await A.vaultStatus(r.shell)
      assert.equal(st.exists, true)
      assert.equal(st.hasBackup, true)
      assert.equal(st.locked, true)

      // Unlock via the auth window: corrupt primary fails cleanly, auth stays open.
      const opened = await A.openAuth(r.shell, 'unlock')
      assert.equal(opened.ok, true)
      const auth = await A.connectAuthReady(r.port)
      await A.fillAuthInputs(auth, [A.MASTER])
      await A.submitAuthForm(auth)
      const msg = await H.waitAuthMessage(auth, 'The vault is not available right now.', {
        isError: true,
        timeout: 20000
      })
      assert.equal(msg.isError, true)
      assert.equal(await H.authTargetPresent(r.port), true, 'auth stays open on corrupt primary')
      assert.equal((await A.vaultStatus(r.shell)).locked, true)
      await H.clickAuthButton(auth, 'Cancel')
      await A.waitAuthClosed(r.port)
      assert.equal((await A.vaultStatus(r.shell)).locked, true)

      // Restore from backup through the auth window: A and B come back, C is gone.
      const restored = await A.authRestoreBackup(r.port, r.shell, A.MASTER)
      assert.equal(restored.ok, true, 'restore result: ' + JSON.stringify(restored))
      await A.waitAuthClosed(r.port, 15000).catch(() => {})
      await A.waitUnlocked(r.shell)
      const list = await H.entries(r.shell)
      assert.deepEqual(list.map((e) => e.username).sort(), ['a@example.test', 'b@example.test'])
      const b = list.find((e) => e.username === 'b@example.test')
      assert.equal((await A.vaultCopy(r.shell, b.id, 'password')).ok, true)
      assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-CRASH-B-1')
      H.clipboardClear()
      H.assertNoNeedlesInDir(
        A.vaultDirForProfile(r.prof.profile),
        [
          'FAKE-PASSWORD-CRASH-A-1',
          'FAKE-PASSWORD-CRASH-B-1',
          'FAKE-PASSWORD-CRASH-C-1',
          A.MASTER
        ],
        'vault files after restore'
      )
    } finally {
      await H.stopApp(r)
    }
  } finally {
    await H.stopApp(s)
  }
}

async function crashRecovery(ctx) {
  // (a) hard kill right after a completed save
  await crashAfterSave(ctx)
  // (b) crash between tmp write and fsync
  await crashFaultCase(
    ctx,
    'crash-b',
    { operation: 'fsyncFile', argIndex: 0, argIncludes: 'vault.json.tmp', when: 'before' },
    'crash-before-fsync'
  )
  // (c) crash after backup promotion, before primary rename
  await crashFaultCase(
    ctx,
    'crash-c',
    { operation: 'rename', argIndex: 0, argIncludes: 'vault.json.tmp', when: 'before' },
    'crash-before-primary-rename'
  )
  // (d) corrupt primary -> restore from backup via auth window
  await crashCorruptPrimaryRestore(ctx)
}

// ---------------------------------------------------------------------------
// 6. Clipboard in the real app: exclusion formats, auto-clear, user copy kept.
// ---------------------------------------------------------------------------
async function clipboard(ctx) {
  const s = await H.startApp(ctx, 'clipboard', {
    env: { LENORE_E2E_CLIPBOARD_CLEAR_MS: '2500' }
  })
  try {
    await A.createVault(s.port, s.shell)
    const saved = await A.vaultSave(s.shell, {
      title: 'Clip Entry',
      url: 'https://localhost:8443/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-CLIP-1'
    })
    assert.equal(saved.ok, true)
    const st = await A.vaultStatus(s.shell)
    assert.equal(st.clipboardClearMs, 2500)
    assert.equal(st.clipboardWarning, false)
    const entry = await H.entryByUsername(s.shell, 'alice@example.test')
    assert.ok(entry)

    H.clipboardWriteText('PRE-EXISTING-USER-CLIP')
    const res = await A.vaultCopy(s.shell, entry.id, 'password')
    assert.deepEqual(res, { ok: true, clearedInMs: 2500, historyExcluded: true })
    assert.equal((await A.vaultStatus(s.shell)).clipboardWarning, false)
    const clip = await H.clipboardRead()
    assert.equal(clip.text, 'FAKE-PASSWORD-CLIP-1')
    H.assertClipboardExcluded(clip)

    // Auto-clear after 2.5 s.
    await sleep(3000)
    assert.equal((await H.clipboardRead()).text, '', 'auto-clear should empty our copied secret')

    // Copy again and then let the user copy something else: never clobber it.
    const res2 = await A.vaultCopy(s.shell, entry.id, 'password')
    assert.equal(res2.ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-CLIP-1')
    H.clipboardWriteText('USER-COPY-KEEP')
    await sleep(3000)
    assert.equal(
      (await H.clipboardRead()).text,
      'USER-COPY-KEEP',
      'auto-clear must not clobber a newer user copy'
    )

    // Username copy uses the same protection.
    H.clipboardClear()
    const resU = await A.vaultCopy(s.shell, entry.id, 'username')
    assert.deepEqual(resU, { ok: true, clearedInMs: 2500, historyExcluded: true })
    const clipU = await H.clipboardRead()
    assert.equal(clipU.text, 'alice@example.test')
    H.assertClipboardExcluded(clipU)
    H.clipboardClear()
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 7. Export/import: encrypted export, wrong/correct password import, create
//    over existing, import over unlocked (confirm + pre-import copy) and
//    import over locked (damaged/locked confirm + backup copy).
// ---------------------------------------------------------------------------
async function exportImport(ctx) {
  const exportDir = join(A.PROFILE_ROOT, 'exports')
  mkdirSync(exportDir, { recursive: true })
  const sA = await H.startApp(ctx, 'export-a', { env: { LENORE_E2E_EXPORT_PATH: exportDir } })
  let fileName = null
  let exportFile = null
  try {
    await A.createVault(sA.port, sA.shell)
    assert.equal(
      (await A.vaultSave(sA.shell, {
        title: 'Export Entry',
        url: 'https://localhost:8443/',
        username: 'alice@example.test',
        password: 'FAKE-PASSWORD-EXPORT-1',
        notes: 'NOTE-EXPORT-SECRET-1'
      })).ok,
      true
    )
    assert.equal(
      (await A.vaultSave(sA.shell, {
        title: 'Export Bob',
        url: 'https://localhost:8443/',
        username: 'bob@example.test',
        password: 'FAKE-PASSWORD-EXPORT-2',
        notes: 'NOTE-EXPORT-SECRET-2'
      })).ok,
      true
    )
    const exp = await A.vaultExport(sA.shell)
    assert.equal(exp.ok, true, 'export result: ' + JSON.stringify(exp))
    assert.equal(exp.exported, true)
    assert.ok(
      typeof exp.fileName === 'string' && exp.fileName.endsWith('.lenorevault'),
      'export file name: ' + exp.fileName
    )
    fileName = exp.fileName
    exportFile = join(exportDir, fileName)
    assert.ok(existsSync(exportFile), 'export file missing: ' + exportFile)
    const bytes = readFileSync(exportFile)
    assert.ok(bytes.length > 100, 'export too small: ' + bytes.length)
    H.assertNoNeedles(
      bytes.toString('utf8'),
      [
        'FAKE-PASSWORD-EXPORT-1',
        'FAKE-PASSWORD-EXPORT-2',
        'alice@example.test',
        'bob@example.test',
        'NOTE-EXPORT-SECRET-1',
        A.MASTER
      ],
      'exported file'
    )
    // Export never writes plaintext vault files; export refuses when locked.
    await A.lockVault(sA.shell)
    assert.deepEqual(await A.vaultExport(sA.shell), { ok: false, error: 'locked' })
  } finally {
    await H.stopApp(sA)
  }

  // --- second profile: import with wrong then correct password ---
  const sB = await H.startApp(ctx, 'import-b', { env: { LENORE_E2E_IMPORT_PATH: exportFile } })
  try {
    const wrong = await A.authImport(sB.port, sB.shell, 'WrongPass#12345')
    assert.equal(wrong.picked.ok, true, 'pick result: ' + JSON.stringify(wrong.picked))
    assert.equal(wrong.picked.picked, true)
    assert.equal(wrong.picked.fileName, fileName)
    assert.deepEqual(wrong.result, { ok: false, error: 'invalid' })
    assert.equal(await H.authTargetPresent(sB.port), true, 'auth stays open after wrong password')
    assert.equal((await A.vaultStatus(sB.shell)).locked, true)

    const good = await A.authResult(
      wrong.auth,
      'window.vaultAuth.importFile(' + JSON.stringify(A.MASTER) + ')'
    )
    assert.equal(good.ok, true, 'correct-password import: ' + JSON.stringify(good))
    await A.waitUnlocked(sB.shell)
    await A.waitAuthClosed(sB.port)
    let list = await H.entries(sB.shell)
    assert.deepEqual(list.map((e) => e.username).sort(), ['alice@example.test', 'bob@example.test'])
    let alice = list.find((e) => e.username === 'alice@example.test')
    const details = await H.entryDetails(sB.shell, alice.id)
    assert.equal(details.title, 'Export Entry')
    assert.equal(details.url, 'https://localhost:8443/')
    assert.equal(details.notes, 'NOTE-EXPORT-SECRET-1')
    assert.equal(details.hasPassword, true)
    assert.equal((await A.vaultCopy(sB.shell, alice.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-EXPORT-1')
    H.clipboardClear()

    // --- create over an existing unlocked vault is refused ---
    const opened = await A.openAuth(sB.shell, 'create')
    assert.equal(opened.ok, true)
    let auth = await A.connectAuthReady(sB.port)
    await A.fillAuthInputs(auth, [A.MASTER, A.MASTER])
    await A.submitAuthForm(auth)
    const present = await H.waitAuthMessage(auth, 'A vault or backup already exists', {
      isError: true
    })
    assert.equal(present.isError, true)
    assert.equal(await H.authTargetPresent(sB.port), true)
    await H.clickAuthButton(auth, 'Cancel')
    await A.waitAuthClosed(sB.port)
    assert.equal((await A.vaultStatus(sB.shell)).locked, false)
    assert.deepEqual(
      (await H.entries(sB.shell)).map((e) => e.username).sort(),
      ['alice@example.test', 'bob@example.test']
    )

    // --- import over an unlocked vault: confirm required, cancel keeps all ---
    const extra = await A.vaultSave(sB.shell, {
      title: 'Extra Entry',
      url: 'https://localhost:8443/',
      username: 'extra@example.test',
      password: 'FAKE-PASSWORD-EXTRA-1'
    })
    assert.equal(extra.ok, true)
    assert.equal((await H.entries(sB.shell)).length, 3)
    const oldPrimary = Buffer.from(A.readVaultFile(sB.prof.profile, 'vault.json'))
    const piBefore = H.preImportFiles(sB.prof.profile).length
    assert.equal(piBefore, 0)

    let imp = await A.openAuth(sB.shell, 'import')
    assert.equal(imp.ok, true)
    auth = await A.connectAuthReady(sB.port)
    await H.clickAuthButton(auth, 'Choose encrypted file…')
    await waitFor(
      async () => (await auth.eval("document.querySelector('.pick-name')?.textContent || ''")) === fileName,
      { label: 'picked file name shown', timeout: 8000, interval: 80 }
    )
    await A.fillAuthInputs(auth, [A.MASTER])
    await A.submitAuthForm(auth)
    await H.waitAuthConfirmVisible(auth, 10000)
    let confirmText = await H.authConfirmText(auth)
    assert.ok(
      confirmText.includes('An existing vault was found.'),
      'unlocked import confirm copy: ' + confirmText
    )
    await H.clickAuthButton(auth, 'Keep current vault')
    const cancelled = await H.waitAuthMessage(auth, 'Import cancelled. Nothing was changed.', {
      isError: false
    })
    assert.equal(cancelled.isError, false)
    assert.equal(
      await auth.eval("document.querySelector('.auth-confirm').hidden"),
      true,
      'confirm box should hide after Keep'
    )
    assert.equal(await H.authTargetPresent(sB.port), true)
    assert.equal(H.preImportFiles(sB.prof.profile).length, 0, 'cancelled import wrote a pre-import copy')
    assert.equal((await H.entries(sB.shell)).length, 3)
    assert.equal((await A.vaultStatus(sB.shell)).locked, false)

    // Confirm replace: auth closes, imported entries replace current, pre-import kept.
    await A.fillAuthInputs(auth, [A.MASTER])
    await A.submitAuthForm(auth)
    await H.waitAuthConfirmVisible(auth, 10000)
    confirmText = await H.authConfirmText(auth)
    assert.ok(confirmText.includes('An existing vault was found.'))
    await H.clickAuthButton(auth, 'Replace vault')
    await A.waitAuthClosed(sB.port, 20000)
    await A.waitUnlocked(sB.shell)
    list = await H.entries(sB.shell)
    assert.deepEqual(list.map((e) => e.username).sort(), ['alice@example.test', 'bob@example.test'])
    const piAfterUnlocked = H.preImportFiles(sB.prof.profile)
    assert.ok(piAfterUnlocked.length >= 1, 'unlocked import should keep a pre-import copy')
    const plain = piAfterUnlocked.filter((n) => !n.endsWith('-backup.json'))
    assert.ok(plain.length >= 1, 'plain pre-import copy missing: ' + JSON.stringify(piAfterUnlocked))
    const copiedPrimary = readFileSync(join(A.vaultDirForProfile(sB.prof.profile), plain[0]))
    assert.ok(copiedPrimary.equals(oldPrimary), 'pre-import copy must preserve the old primary bytes')
    const newPrimary = A.readVaultFile(sB.prof.profile, 'vault.json')
    assert.ok(!newPrimary.equals(oldPrimary), 'import should replace the primary')

    // --- import over a locked vault: damaged/locked confirm + backup copy ---
    await A.lockVault(sB.shell)
    assert.equal((await A.vaultStatus(sB.shell)).locked, true)
    const oldPrimary2 = Buffer.from(A.readVaultFile(sB.prof.profile, 'vault.json'))
    const piBeforeLocked = H.preImportFiles(sB.prof.profile).length

    imp = await A.openAuth(sB.shell, 'import')
    assert.equal(imp.ok, true, 'openAuth(import) while locked: ' + JSON.stringify(imp))
    auth = await A.connectAuthReady(sB.port)
    await H.clickAuthButton(auth, 'Choose encrypted file…')
    await waitFor(
      async () => (await auth.eval("document.querySelector('.pick-name')?.textContent || ''")) === fileName,
      { label: 'picked file name shown (locked)', timeout: 8000, interval: 80 }
    )
    await A.fillAuthInputs(auth, [A.MASTER])
    await A.submitAuthForm(auth)
    await H.waitAuthConfirmVisible(auth, 10000)
    confirmText = await H.authConfirmText(auth)
    assert.ok(
      confirmText.includes('locked or damaged'),
      'locked import confirm copy: ' + confirmText
    )
    await H.clickAuthButton(auth, 'Replace vault')
    await A.waitAuthClosed(sB.port, 20000)
    await A.waitUnlocked(sB.shell)
    list = await H.entries(sB.shell)
    assert.deepEqual(list.map((e) => e.username).sort(), ['alice@example.test', 'bob@example.test'])
    const piAfterLocked = H.preImportFiles(sB.prof.profile)
    assert.ok(
      piAfterLocked.length >= piBeforeLocked + 2,
      'locked import should keep primary and backup copies: ' + JSON.stringify(piAfterLocked)
    )
    const backups = piAfterLocked.filter((n) => n.endsWith('-backup.json'))
    assert.ok(backups.length >= 1, 'locked import should keep a -backup pre-import copy')
    const plainLocked = piAfterLocked
      .filter((n) => !n.endsWith('-backup.json'))
      .map((n) => readFileSync(join(A.vaultDirForProfile(sB.prof.profile), n)))
    assert.ok(
      plainLocked.some((b) => b.equals(oldPrimary2)),
      'locked import plain pre-import copy should equal the previous primary'
    )
    // Imported vault really decrypts after the locked replace.
    const alice2 = list.find((e) => e.username === 'alice@example.test')
    assert.equal((await A.vaultCopy(sB.shell, alice2.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-EXPORT-1')
    H.clipboardClear()
    H.assertNoNeedlesInDir(
      A.vaultDirForProfile(sB.prof.profile),
      [
        'FAKE-PASSWORD-EXPORT-1',
        'FAKE-PASSWORD-EXPORT-2',
        'FAKE-PASSWORD-EXTRA-1',
        'NOTE-EXPORT-SECRET-1',
        'NOTE-EXPORT-SECRET-2',
        A.MASTER
      ],
      'vault dir after imports'
    )
  } finally {
    await H.stopApp(sB)
  }
}

// ---------------------------------------------------------------------------
// 6b. Privileged windows cannot read the system clipboard. The shell, auth and
//     overlay windows are denied clipboard-read through their session permission
//     handlers; execCommand('paste'), synthetic paste events and IPC cannot read
//     it either. The main-mediated Case Card channel accepts only a strict card
//     payload and refuses anything while the clipboard holds a vault secret,
//     however it is formatted. Space web pages keep their own permission flow.
// ---------------------------------------------------------------------------
async function evaluateOn(cdp, expression, userGesture = false) {
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture
  })
  if (r.exceptionDetails) {
    throw new Error(
      'evaluate failed: ' +
        (r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'unknown')
    )
  }
  return r.result?.value
}

const CLIPBOARD_READ_EXPR = `navigator.clipboard.readText().then((v) => ({ ok: true, value: v })).catch((e) => ({ ok: false, name: e && e.name, message: e && e.message }))`
const CLIPBOARD_READ_ITEMS_EXPR = `navigator.clipboard.read().then((items) => ({ ok: true, count: items.length })).catch((e) => ({ ok: false, name: e && e.name }))`
const CLIPBOARD_PERMISSION_EXPR = `navigator.permissions.query({ name: 'clipboard-read' }).then((s) => s.state).catch((e) => 'ERR:' + (e && e.message))`
const EXEC_PASTE_EXPR = `(() => {
  const input = document.createElement('input');
  input.id = '__lenore_paste_probe';
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.focus();
  let ok = false;
  try { ok = document.execCommand('paste'); } catch { ok = false; }
  const value = input.value;
  input.remove();
  return { ok, len: value.length, value };
})()`
const PASTE_EVENT_EXPR = `(() => {
  let seen = 'NO_EVENT';
  const listener = (e) => {
    try {
      seen = e.clipboardData ? e.clipboardData.getData('text/plain') : 'NO_CLIPBOARD_DATA';
    } catch {
      seen = 'CLIPBOARD_DATA_ERROR';
    }
  };
  window.addEventListener('paste', listener, true);
  const input = document.createElement('input');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.focus();
  try {
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }));
  } catch {
    input.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));
  }
  input.remove();
  window.removeEventListener('paste', listener, true);
  return seen;
})()`

async function assertClipboardReadBlocked(cdp, label) {
  for (const gesture of [false, true]) {
    const read = await evaluateOn(cdp, CLIPBOARD_READ_EXPR, gesture)
    assert.equal(read.ok, false, label + ': clipboard.readText must be denied (gesture=' + gesture + '): ' + JSON.stringify(read))
    assert.equal(read.value, undefined)
  }
  const items = await evaluateOn(cdp, CLIPBOARD_READ_ITEMS_EXPR, true)
  assert.equal(items.ok, false, label + ': clipboard.read must be denied: ' + JSON.stringify(items))
  const state = await evaluateOn(cdp, CLIPBOARD_PERMISSION_EXPR, false)
  assert.notEqual(state, 'granted', label + ': clipboard-read permission must not be granted')
  assert.equal(state, 'denied', label + ': clipboard-read permission state: ' + JSON.stringify(state))
  const paste = await evaluateOn(cdp, EXEC_PASTE_EXPR, true)
  assert.equal(paste.ok, false, label + ': execCommand paste must fail: ' + JSON.stringify(paste))
  assert.equal(paste.len, 0, label + ': execCommand paste must not fill input: ' + JSON.stringify(paste))
  const seen = await evaluateOn(cdp, PASTE_EVENT_EXPR, true)
  assert.equal(seen, 'NO_CLIPBOARD_DATA', label + ': paste event must not expose clipboard text: ' + JSON.stringify(seen))
}

const VALID_CASE_CARD = {
  id: 'c-e2e-card-1',
  type: 'link',
  title: 'E2E Card',
  content: 'https://example.com/',
  x: 120,
  y: 90,
  rot: 2,
  priority: 'medium'
}
const SECRET_FORMATTED_CARD = {
  id: 'c-secret-card-9',
  type: 'sticky',
  title: 'Secret shaped',
  content: 'x',
  x: 0,
  y: 0,
  rot: 0,
  priority: 'low'
}

async function privilegedClipboard(ctx) {
  const s = await H.startApp(ctx, 'privileged-clipboard', {
    env: { LENORE_E2E_CLIPBOARD_CLEAR_MS: '30000' }
  })
  try {
    await A.createVault(s.port, s.shell)
    const secretPassword = 'FAKE-PASSWORD-PRIV-1'
    assert.equal(
      (await A.vaultSave(s.shell, {
        title: 'Priv Entry',
        url: 'https://localhost:8443/',
        username: 'priv@example.test',
        password: secretPassword
      })).ok,
      true
    )
    const formattedSecret = JSON.stringify({ lenoreCaseCard: SECRET_FORMATTED_CARD })
    assert.equal(
      (await A.vaultSave(s.shell, {
        title: 'Card Shaped Secret',
        url: 'https://localhost:8443/',
        username: 'cardshape@example.test',
        password: formattedSecret
      })).ok,
      true
    )
    const entry = await H.entryByUsername(s.shell, 'priv@example.test')
    const cardEntry = await H.entryByUsername(s.shell, 'cardshape@example.test')
    assert.ok(entry && cardEntry)

    H.clipboardWriteText('PRE-EXISTING-PRIV-CLIP')
    const copy = await A.vaultCopy(s.shell, entry.id, 'password')
    assert.equal(copy.ok, true)
    assert.equal((await H.clipboardRead()).text, secretPassword)

    // Shell must not be able to read the copied secret by any route.
    await assertClipboardReadBlocked(s.shell, 'shell')
    const shellRead = await evaluateOn(
      s.shell,
      'window.lenore.readCaseCardBuffer().then((v) => v === null ? null : String(v).slice(0, 120))',
      true
    )
    assert.equal(shellRead, null, 'card buffer must not contain the copied vault secret')

    // A vault secret reformatted inside a valid card payload is still refused.
    H.clipboardWriteText(
      JSON.stringify({
        lenoreCaseCard: {
          id: 'c-formatted-secret',
          type: 'note',
          title: 'Reformatted',
          content: 'prefix ' + secretPassword + ' suffix',
          x: 1,
          y: 2,
          rot: 0,
          priority: 'medium'
        }
      })
    )
    const formattedRead = await evaluateOn(
      s.shell,
      'window.lenore.readCaseCardBuffer().then((v) => v === null ? null : String(v).slice(0, 120))',
      true
    )
    assert.equal(formattedRead, null, 'card buffer must stay empty when only the system clipboard changes')

    // Even a vault secret that is itself a syntactically exact card payload is refused.
    H.clipboardClear()
    const cardShapeCopy = await A.vaultCopy(s.shell, cardEntry.id, 'password')
    assert.equal(cardShapeCopy.ok, true)
    assert.equal((await H.clipboardRead()).text, formattedSecret)
    const cardShapeRead = await evaluateOn(
      s.shell,
      'window.lenore.readCaseCardBuffer().then((v) => v === null ? null : String(v).slice(0, 120))',
      true
    )
    assert.equal(cardShapeRead, null, 'card buffer must stay empty even for a card-shaped vault secret')

    // The card buffer ignores the system clipboard entirely: writing a valid
    // payload to the OS clipboard is not readable, and the reverse is true too.
    H.clipboardClear()
    const emptyRead = await evaluateOn(s.shell, 'window.lenore.readCaseCardBuffer()', true)
    assert.equal(emptyRead, null)
    const validPayload = JSON.stringify({ lenoreCaseCard: VALID_CASE_CARD })
    H.clipboardWriteText(validPayload)
    const clipboardOnlyRead = await evaluateOn(
      s.shell,
      'window.lenore.readCaseCardBuffer()',
      true
    )
    assert.equal(clipboardOnlyRead, null, 'system clipboard contents must never reach the shell')

    // Copy through the main-process in-memory card buffer cross-window pastes.
    const wrote = await evaluateOn(
      s.shell,
      'window.lenore.writeCaseCardBuffer(' + JSON.stringify(validPayload) + ')',
      true
    )
    assert.equal(wrote, true, 'valid card payload must be accepted into the card buffer')
    H.clipboardClear()
    const validRead = await evaluateOn(s.shell, 'window.lenore.readCaseCardBuffer()', true)
    assert.equal(validRead, validPayload, 'valid card payload should be returned canonically')
    assert.deepEqual(JSON.parse(validRead), { lenoreCaseCard: VALID_CASE_CARD })

    // Bad payloads (including bare URLs, intentionally no longer supported) are
    // rejected and leave the buffered card unchanged.
    for (const raw of [
      'https://example.com/',
      'just text',
      JSON.stringify({ lenoreCaseCard: { ...VALID_CASE_CARD, extra: true } }),
      JSON.stringify({ lenoreCaseCard: VALID_CASE_CARD, extra: true }),
      JSON.stringify({ lenoreCaseCard: { ...VALID_CASE_CARD, id: '' } }),
      JSON.stringify({ lenoreCaseCard: { ...VALID_CASE_CARD, x: 999999 } })
    ]) {
      const rejected = await evaluateOn(
        s.shell,
        'window.lenore.writeCaseCardBuffer(' + JSON.stringify(raw) + ')',
        true
      )
      assert.equal(rejected, false, 'invalid card payload must be refused: ' + raw.slice(0, 80))
      const kept = await evaluateOn(s.shell, 'window.lenore.readCaseCardBuffer()', true)
      assert.equal(kept, validPayload, 'rejected write must leave the buffered card unchanged')
    }

    // Auth window: deny-all permissions, no clipboard read.
    H.clipboardWriteText(secretPassword)
    const opened = await A.openAuth(s.shell, 'unlock')
    assert.equal(opened.ok, true)
    const auth = await A.connectAuthReady(s.port)
    try {
      await assertClipboardReadBlocked(auth, 'auth')
      const authPermissions = await evaluateOn(
        auth,
        `Promise.all(['clipboard-read', 'notifications', 'geolocation'].map((n) => navigator.permissions.query({ name: n }).then((s) => n + ':' + s.state).catch((e) => n + ':ERR:' + (e && e.message))))`,
        false
      )
      for (const entry of authPermissions) {
        assert.match(entry, /:denied$/, 'auth window must deny every permission: ' + entry)
      }
      // Auth window has no vault bridge and cannot call the shell-only channel.
      const authCall = await evaluateOn(
        auth,
        'typeof window.lenore',
        false
      )
      assert.equal(authCall, 'undefined')
      // Schedule cancel after the CDP reply so closing the auth window cannot
      // close our socket while the evaluate call is still pending.
      await auth.eval('setTimeout(() => { window.vaultAuth.cancel() }, 100); "scheduled"')
    } finally {
      auth.close()
    }
    await A.waitAuthClosed(s.port)

    // Space web pages keep their own permission manager (not deny-all).
    const tabId = await A.newTab(s.shell, 'https://localhost:8443/')
    assert.ok(tabId)
    const tab = await A.connectTab(s.port, 'localhost:8443')
    try {
      await waitFor(
        async () =>
          await tab.eval(
            "location.href.includes('localhost:8443') && document.readyState === 'complete' && Boolean(navigator.clipboard)"
          ),
        { label: 'privileged-clipboard test page ready', timeout: 15000, interval: 100 }
      )
      const pageInfo = await tab.send('Runtime.evaluate', {
        expression: `Promise.all([
          navigator.permissions.query({ name: 'notifications' }).then((s) => 'state:' + s.state).catch((e) => 'ERR:' + (e && e.message)),
          navigator.permissions.query({ name: 'clipboard-read' }).then((s) => 'state:' + s.state).catch((e) => 'ERR:' + (e && e.message)),
          navigator.clipboard.writeText('PAGE-WRITE-OK').then(() => 'write:ok').catch((e) => 'write:ERR:' + (e && e.name))
        ])`,
        awaitPromise: true,
        returnByValue: true,
        userGesture: false
      })
      assert.equal(pageInfo.exceptionDetails, undefined, JSON.stringify(pageInfo.exceptionDetails))
      const [notifications, clipRead, clipWrite] = pageInfo.result.value
      // Web pages are not under the privileged deny-all handlers: their query
      // still resolves through the Space permission manager and clipboard
      // writes remain allowed by default.
      assert.match(notifications, /^state:/)
      assert.match(clipRead, /^state:/)
      assert.equal(clipWrite, 'write:ok')
    } finally {
      tab.close()
    }
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 8. CSV password import: strict format gate, preview counts only, locked
//    rejection, atomic apply with encrypted backup, and confirm-only delete.
// ---------------------------------------------------------------------------
async function csvImport(ctx) {
  const csvDir = join(A.PROFILE_ROOT, 'csv-import')
  mkdirSync(csvDir, { recursive: true })
  const csvPath = join(csvDir, 'fake-passwords.csv')
  const needles = [
    'FAKE-PASSWORD-OLD-1',
    'FAKE-PASSWORD-NEW-2',
    'FAKE-PASSWORD-NEW-CONFLICT-1',
    'FAKE-PASSWORD-SKIP-3',
    'FAKE-PASSWORD-BAD-4'
  ]
  let s = await H.startApp(ctx, 'csv-import', {
    env: { LENORE_E2E_CSV_IMPORT_PATH: csvPath }
  })
  try {
    await A.createVault(s.port, s.shell)
    const saved = await A.vaultSave(s.shell, {
      title: 'Alpha CSV',
      url: 'https://localhost:8443/login',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-OLD-1',
      notes: 'existing csv test entry'
    })
    assert.equal(saved.ok, true, 'save result: ' + JSON.stringify(saved))

    // Locked vault refuses CSV preview before any picker/read.
    await A.lockVault(s.shell)
    assert.deepEqual(await A.vaultCsvPreview(s.shell), { ok: false, error: 'locked' })
    await A.unlockVault(s.port, s.shell)

    // Unrecognized columns stop the whole file and change nothing.
    writeFileSync(
      csvPath,
      [
        'name,url,username,password,mystery',
        'Bad,https://localhost:8443/,bad@example.test,FAKE-PASSWORD-BAD-4,extra'
      ].join('\n')
    )
    assert.deepEqual(await A.vaultCsvPreview(s.shell), {
      ok: false,
      error: 'unrecognized-columns'
    })
    assert.deepEqual(
      (await H.entries(s.shell)).map((e) => e.username),
      ['alice@example.test']
    )

    const csvText = [
      'name,url,username,password,note',
      'Alpha CSV,https://localhost:8443/login,alice@example.test,FAKE-PASSWORD-OLD-1,dupe row',
      'Alpha CSV,https://localhost:8443/login,alice@example.test,FAKE-PASSWORD-NEW-CONFLICT-1,conflict row',
      'Bob CSV,https://localhost:8443/app,bob@example.test,FAKE-PASSWORD-NEW-2,"multi\nline note"',
      'Insecure,http://localhost:8443/,skip@example.test,FAKE-PASSWORD-SKIP-3,skipped row'
    ].join('\n')
    writeFileSync(csvPath, csvText)
    const primaryBefore = A.readVaultFile(s.prof.profile, 'vault.json')

    const preview = await A.vaultCsvPreview(s.shell)
    assert.equal(preview.ok, true, 'preview result: ' + JSON.stringify(preview))
    assert.equal(preview.picked, true)
    assert.equal(preview.fileName, 'fake-passwords.csv')
    assert.equal(preview.format, 'chrome-edge')
    assert.deepEqual(preview.counts, {
      newCount: 1,
      duplicateCount: 1,
      conflictCount: 1,
      skippedCount: 1
    })
    H.assertNoNeedles(JSON.stringify(preview), needles, 'csv preview result')
    assert.deepEqual(
      A.readVaultFile(s.prof.profile, 'vault.json'),
      primaryBefore,
      'preview must not write the vault'
    )
    assert.equal(readFileSync(csvPath, 'utf8'), csvText, 'preview must not touch the CSV')

    // Lock during preview invalidates the import without writing.
    await A.lockVault(s.shell)
    assert.deepEqual(await A.vaultCsvImport(s.shell, preview.importId), {
      ok: false,
      error: 'locked'
    })
    assert.deepEqual(
      A.readVaultFile(s.prof.profile, 'vault.json'),
      primaryBefore,
      'locked apply must not write the vault'
    )
    await A.unlockVault(s.port, s.shell)

    // Keep a login field focused while the CSV is imported: the open suggestion
    // list must refresh from main and include the CSV-imported username without
    // a blur/refocus. Before import only the existing alice entry is offered.
    const suggestTag = A.tag('csvsuggest')
    await A.newTab(s.shell, 'https://localhost:8443/login?t=' + suggestTag)
    const suggestTab = await A.connectTab(s.port, 't=' + suggestTag)
    await A.focusByClick(suggestTab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    let csvSugg = await s.tracker.content()
    assert.deepEqual(
      csvSugg.rows.map((r) => String(r || '').trim()).sort(),
      ['alice@example.test'],
      'only existing entry before CSV import'
    )

    // Apply again: default keeps existing conflicting entry, imports only new.
    const preview2 = await A.vaultCsvPreview(s.shell)
    assert.equal(preview2.picked, true, 'second preview: ' + JSON.stringify(preview2))
    const applied = await A.vaultCsvImport(s.shell, preview2.importId)
    assert.equal(applied.ok, true, 'apply result: ' + JSON.stringify(applied))
    assert.equal(applied.imported, 1)
    assert.equal(applied.updated, 0)
    assert.equal(applied.backupCreated, true)
    assert.deepEqual(applied.counts, preview2.counts)
    H.assertNoNeedles(JSON.stringify(applied), needles, 'csv apply result')

    await waitFor(
      async () => {
        const c = await s.tracker.content()
        return Boolean(
          c &&
            c.mode === 'suggestions' &&
            c.rows.some((r) => String(r || '').trim() === 'bob@example.test')
        )
      },
      { label: 'CSV-imported entry appears in open suggestions', timeout: 9000, interval: 120 }
    )
    csvSugg = await s.tracker.content()
    assert.deepEqual(
      csvSugg.rows.map((r) => String(r || '').trim()).sort(),
      ['alice@example.test', 'bob@example.test']
    )
    assert.equal(csvSugg.selectedIndex, 0, 'refreshed suggestions start at the first row')
    H.assertNoNeedles(JSON.stringify(csvSugg), needles, 'refreshed suggestions overlay')
    H.assertNoNeedles(
      await suggestTab.eval('document.documentElement.outerHTML'),
      needles,
      'tab DOM after CSV suggestion refresh'
    )
    await A.clickSelector(suggestTab, 'h1')
    await s.tracker.waitGone({ timeout: 5000 })

    // Cleanup discovery exposes only the opaque import token and base file name,
    // never the picked path, so the delete control can survive a sheet reopen.
    const cleanup = await A.vaultCsvCleanup(s.shell)
    assert.deepEqual(cleanup, {
      ok: true,
      cleanup: { importId: preview2.importId, fileName: 'fake-passwords.csv' }
    })
    assert.equal(JSON.stringify(cleanup).includes(csvDir), false, 'CSV directory leaked in cleanup info')
    H.assertNoNeedles(JSON.stringify(cleanup), needles, 'csv cleanup discovery')

    // A CSV edited after preview must never be deleted as if it were the export.
    const changedCsvText = csvText + '\n'
    writeFileSync(csvPath, changedCsvText)
    assert.deepEqual(await A.vaultCsvDelete(s.shell, preview2.importId, true), {
      ok: false,
      error: 'file-changed'
    })
    assert.equal(readFileSync(csvPath, 'utf8'), changedCsvText)
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), cleanup)
    writeFileSync(csvPath, csvText)

    // Primary changed; encrypted backup is the previous primary ciphertext.
    assert.notDeepEqual(A.readVaultFile(s.prof.profile, 'vault.json'), primaryBefore)
    assert.deepEqual(
      A.readVaultFile(s.prof.profile, 'vault.bak.json'),
      primaryBefore,
      'backup should hold the previous encrypted vault'
    )
    H.assertNoNeedlesInDir(A.vaultDirForProfile(s.prof.profile), needles, 'csv vault files')
    H.assertNoNeedles(await s.shell.eval('document.documentElement.outerHTML'), needles, 'csv shell DOM')
    H.assertNoNeedles(s.app.getLog(), needles, 'csv app log')
    assert.equal(readFileSync(csvPath, 'utf8'), csvText, 'import must not change the CSV')

    const list = await H.entries(s.shell)
    assert.deepEqual(
      list.map((e) => e.username).sort(),
      ['alice@example.test', 'bob@example.test']
    )
    const alice = list.find((e) => e.username === 'alice@example.test')
    const bob = list.find((e) => e.username === 'bob@example.test')
    H.clipboardClear()
    assert.equal((await A.vaultCopy(s.shell, alice.id, 'password')).ok, true)
    assert.equal(
      (await H.clipboardRead()).text,
      'FAKE-PASSWORD-OLD-1',
      'existing conflicting password should be kept by default'
    )
    H.clipboardClear()
    assert.equal((await A.vaultCopy(s.shell, bob.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-NEW-2')
    H.clipboardClear()

    // Deletion requires both the import token and explicit confirmation.
    assert.deepEqual(await A.vaultCsvDelete(s.shell, preview2.importId, false), {
      ok: false,
      error: 'confirmation-required'
    })
    assert.equal(existsSync(csvPath), true)
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), cleanup)
    assert.deepEqual(await A.vaultCsvDelete(s.shell, 'wrong-import-token', true), {
      ok: false,
      error: 'invalid-input'
    })
    assert.equal(existsSync(csvPath), true)
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), cleanup)
    assert.deepEqual(await A.vaultCsvDelete(s.shell, preview2.importId, true), {
      ok: true,
      deleted: true,
      fileName: 'fake-passwords.csv'
    })
    assert.equal(existsSync(csvPath), false)
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), { ok: true, cleanup: null })

    // Re-import the same CSV (now all duplicates) to leave a fresh cleanup
    // token, then exercise the persistent Passwords-sheet delete control.
    writeFileSync(csvPath, csvText)
    const preview3 = await A.vaultCsvPreview(s.shell)
    assert.equal(preview3.picked, true, 'third preview: ' + JSON.stringify(preview3))
    // Editing the CSV after preview must not change what is imported (the
    // previewed, all-duplicate rows) but must be reported to the caller.
    writeFileSync(csvPath, csvText + '\n')
    const applied3 = await A.vaultCsvImport(s.shell, preview3.importId)
    assert.equal(applied3.ok, true, 'no-op re-apply: ' + JSON.stringify(applied3))
    assert.equal(applied3.imported, 0)
    assert.equal(applied3.updated, 0)
    assert.equal(applied3.backupCreated, false)
    assert.equal(applied3.csvChanged, true, 'changed CSV must be reported')
    assert.equal(readFileSync(csvPath, 'utf8'), csvText + '\n', 'apply must not modify the CSV')
    writeFileSync(csvPath, csvText)
    const cleanupAfterNoop = {
      ok: true,
      cleanup: { importId: preview3.importId, fileName: 'fake-passwords.csv' }
    }
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), cleanupAfterNoop)

    // The cleanup token is persisted encrypted under the vault key; the CSV
    // path and base name never appear in plaintext in vault files.
    const vaultDirPath = A.vaultDirForProfile(s.prof.profile)
    assert.ok(
      H.vaultFileNames(s.prof.profile).includes('vault.csv-cleanup'),
      'cleanup sidecar should be present after no-op re-import'
    )
    H.assertNoNeedlesInDir(
      vaultDirPath,
      [csvPath, csvDir, 'fake-passwords.csv'],
      'csv cleanup sidecar'
    )

    // Locking clears memory only; unlocking restores the token from the sidecar.
    await A.lockVault(s.shell)
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), { ok: true, cleanup: null })
    await A.unlockVault(s.port, s.shell)
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), cleanupAfterNoop)

    // Relaunching the app keeps the reminder available after unlock.
    await H.closeViaWindow(s)
    s = await H.relaunch(ctx, s)
    assert.equal((await A.vaultStatus(s.shell)).locked, true)
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), { ok: true, cleanup: null })
    await A.unlockVault(s.port, s.shell)
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), cleanupAfterNoop)

    const sheetEval = (script) => s.shell.eval(script)
    const clickSheetButton = (text) =>
      sheetEval(
        `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`
      )
    const cleanupPanelText = () =>
      sheetEval(
        "(() => { const el = document.querySelector('[data-pw-csv-cleanup]'); return el ? el.innerText : null; })()"
      )
    const openPasswordsSheet = async () => {
      assert.equal(
        await sheetEval(
          "(() => { const b = document.querySelector('[data-passwords-open]'); if (!b) return false; b.click(); return true; })()"
        ),
        true,
        'passwords sidebar button present'
      )
      await waitFor(
        async () =>
          await sheetEval(
            `Boolean(document.querySelector('[data-passwords-sheet][data-vault-state="unlocked"]'))`
          ),
        { label: 'passwords sheet unlocked', timeout: 9000, interval: 120 }
      )
    }

    await openPasswordsSheet()
    await waitFor(
      async () => {
        const t = await cleanupPanelText()
        return Boolean(t && t.includes('fake-passwords.csv') && t.includes('Delete CSV file'))
      },
      { label: 'persistent CSV cleanup reminder', timeout: 9000, interval: 120 }
    )
    // First click only asks for confirmation; Keep file leaves the CSV untouched.
    assert.equal(await clickSheetButton('Delete CSV file…'), true)
    await waitFor(
      async () =>
        await sheetEval(
          `Boolean(document.querySelector('[role="alertdialog"][aria-label="Delete CSV file"]'))`
        ),
      { label: 'CSV delete confirmation dialog', timeout: 6000, interval: 80 }
    )
    assert.equal(existsSync(csvPath), true, 'confirmation must not delete before the second click')
    assert.equal(await clickSheetButton('Keep file'), true)
    await waitFor(
      async () =>
        !(await sheetEval(
          `Boolean(document.querySelector('[role="alertdialog"][aria-label="Delete CSV file"]'))`
        )),
      { label: 'CSV delete confirmation dismissed', timeout: 6000, interval: 80 }
    )
    assert.equal(existsSync(csvPath), true)
    const panelBeforeClose = await cleanupPanelText()
    assert.ok(panelBeforeClose && panelBeforeClose.includes('Delete CSV file…'))

    // Close and reopen the sheet: the reminder and delete control are rebuilt
    // from main's cleanup token, not lost with transient import state.
    assert.equal(
      await sheetEval(
        "(() => { const b = document.querySelector('.lenore-sheet-close'); if (!b) return false; b.click(); return true; })()"
      ),
      true
    )
    await waitFor(
      async () => !(await sheetEval("Boolean(document.querySelector('[data-passwords-sheet]'))")),
      { label: 'passwords sheet closed', timeout: 6000, interval: 80 }
    )
    await openPasswordsSheet()
    await waitFor(
      async () => {
        const t = await cleanupPanelText()
        return Boolean(t && t.includes('fake-passwords.csv') && t.includes('Delete CSV file'))
      },
      { label: 'CSV cleanup reminder after sheet reopen', timeout: 9000, interval: 120 }
    )

    // Second click + explicit confirmation deletes the file via the sheet.
    assert.equal(await clickSheetButton('Delete CSV file…'), true)
    await waitFor(
      async () =>
        await sheetEval(
          `Boolean(document.querySelector('[role="alertdialog"][aria-label="Delete CSV file"]'))`
        ),
      { label: 'CSV delete confirmation dialog reopened', timeout: 6000, interval: 80 }
    )
    assert.equal(await clickSheetButton('Delete CSV file'), true)
    await waitFor(async () => !existsSync(csvPath), {
      label: 'CSV deleted via Passwords sheet',
      timeout: 9000,
      interval: 150
    })
    await waitFor(
      async () => !(await sheetEval("Boolean(document.querySelector('[data-pw-csv-cleanup]'))")),
      { label: 'CSV cleanup panel cleared after delete', timeout: 6000, interval: 100 }
    )
    assert.deepEqual(await A.vaultCsvCleanup(s.shell), { ok: true, cleanup: null })
    assert.equal(
      H.vaultFileNames(s.prof.profile).includes('vault.csv-cleanup'),
      false,
      'cleanup sidecar should be removed after confirmed delete'
    )
    // Delete all saved logins: the shell bridge has no delete-all call; the
    // master password is verified in the separate auth window, and a separate
    // timestamped encrypted backup is kept before anything is deleted.
    assert.equal(
      await sheetEval("typeof window.lenore.vaultDeleteAll"),
      'undefined',
      'shell bridge must not expose delete-all'
    )
    const deleteAllFiles = () =>
      H.vaultFileNames(s.prof.profile).filter((n) =>
        /^vault\.pre-delete-all-.*\.json$/.test(n)
      )
    assert.equal(await clickSheetButton('Delete all…'), true, 'Delete all button present')
    const deleteAuth = await A.connectAuthReady(s.port)
    const deleteAuthCopy = await deleteAuth.eval(
      "document.querySelector('.auth-body')?.innerText || document.body.innerText"
    )
    assert.ok(
      deleteAuthCopy.includes('Delete all saved logins?'),
      'delete-all auth title: ' + deleteAuthCopy
    )
    assert.ok(
      deleteAuthCopy.includes('timestamped encrypted backup'),
      'delete-all auth explains the timestamped backup: ' + deleteAuthCopy
    )
    assert.ok(
      deleteAuthCopy.includes('Import encrypted vault'),
      'delete-all auth explains how to restore: ' + deleteAuthCopy
    )
    assert.equal((await H.entries(s.shell)).length, 2, 'opening delete-all must not delete anything')

    // Wrong master password: auth stays open, nothing changes, no backup.
    await A.fillAuthInputs(deleteAuth, ['WrongPass#12345'])
    await A.submitAuthForm(deleteAuth)
    const deleteWrong = await H.waitAuthMessage(
      deleteAuth,
      'That password could not unlock the vault.',
      { isError: true }
    )
    assert.equal(deleteWrong.isError, true)
    assert.equal(await H.authTargetPresent(s.port), true, 'auth stays open after wrong password')
    assert.equal((await H.entries(s.shell)).length, 2)
    assert.deepEqual(deleteAllFiles(), [], 'wrong password must not write a delete-all backup')

    // Cancel closes the auth window and leaves the vault untouched.
    await H.clickAuthButton(deleteAuth, 'Cancel')
    await A.waitAuthClosed(s.port)
    assert.equal((await H.entries(s.shell)).length, 2, 'cancelled delete-all must change nothing')
    assert.deepEqual(deleteAllFiles(), [])

    const primaryBeforeDeleteAll = A.readVaultFile(s.prof.profile, 'vault.json')
    assert.equal(await clickSheetButton('Delete all…'), true)
    const deleteAuth2 = await A.connectAuthReady(s.port)
    await A.fillAuthInputs(deleteAuth2, [A.MASTER])
    await A.submitAuthForm(deleteAuth2)
    await A.waitAuthClosed(s.port, 20000)
    await waitFor(
      async () => {
        const list = await H.entries(s.shell)
        const rows = await sheetEval("document.querySelectorAll('[data-vault-entry]').length")
        return list.length === 0 && rows === 0
      },
      { label: 'all saved logins deleted via auth window', timeout: 15000, interval: 150 }
    )
    assert.deepEqual(await H.entries(s.shell), [])
    assert.deepEqual(
      A.readVaultFile(s.prof.profile, 'vault.bak.json'),
      primaryBeforeDeleteAll,
      'delete-all must promote the previous encrypted vault to backup'
    )
    assert.notDeepEqual(A.readVaultFile(s.prof.profile, 'vault.json'), primaryBeforeDeleteAll)
    const deleteAllBackup = deleteAllFiles()
    assert.equal(deleteAllBackup.length, 1, 'delete-all must keep one timestamped encrypted backup')
    assert.deepEqual(
      A.readVaultFile(s.prof.profile, deleteAllBackup[0]),
      primaryBeforeDeleteAll,
      'timestamped delete-all backup must preserve the previous encrypted primary'
    )

    // Normal saves after delete-all never overwrite the timestamped backup.
    const savedAfterDeleteAll = await A.vaultSave(s.shell, {
      title: 'After Delete',
      url: 'https://localhost:8443/',
      username: 'after@example.test',
      password: 'FAKE-PASSWORD-AFTER-1'
    })
    assert.equal(savedAfterDeleteAll.ok, true)
    assert.deepEqual(
      A.readVaultFile(s.prof.profile, deleteAllBackup[0]),
      primaryBeforeDeleteAll,
      'normal saves must never overwrite the delete-all backup'
    )
    assert.equal((await H.entries(s.shell)).length, 1)
    assert.equal(
      await sheetEval(
        "(() => { const b = document.querySelector('.lenore-sheet-close'); if (!b) return false; b.click(); return true; })()"
      ),
      true
    )
    await waitFor(
      async () => !(await sheetEval("Boolean(document.querySelector('[data-passwords-sheet]'))")),
      { label: 'passwords sheet closed after delete-all', timeout: 6000, interval: 80 }
    )

    // Restore the deleted logins from the timestamped backup via the encrypted
    // import path (Import encrypted vault, locked vault: confirm replace).
    await H.closeViaWindow(s)
    const deleteAllBackupPath = join(A.vaultDirForProfile(s.prof.profile), deleteAllBackup[0])
    s = await H.relaunch(ctx, s, { env: { LENORE_E2E_IMPORT_PATH: deleteAllBackupPath } })
    const openedDeleteRestore = await A.openAuth(s.shell, 'import')
    assert.equal(openedDeleteRestore.ok, true, 'openAuth(import) for delete-all restore')
    const restoreAuth = await A.connectAuthReady(s.port)
    await H.clickAuthButton(restoreAuth, 'Choose encrypted file…')
    await waitFor(
      async () =>
        (await restoreAuth.eval("document.querySelector('.pick-name')?.textContent || ''")) ===
        deleteAllBackup[0],
      { label: 'delete-all backup picked for restore', timeout: 8000, interval: 80 }
    )
    await A.fillAuthInputs(restoreAuth, [A.MASTER])
    await A.submitAuthForm(restoreAuth)
    await H.waitAuthConfirmVisible(restoreAuth, 10000)
    const restoreConfirm = await H.authConfirmText(restoreAuth)
    assert.ok(
      restoreConfirm.includes('locked or damaged'),
      'restore confirm copy for locked vault: ' + restoreConfirm
    )
    await H.clickAuthButton(restoreAuth, 'Replace vault')
    await A.waitAuthClosed(s.port, 20000)
    await A.waitUnlocked(s.shell)
    assert.deepEqual(
      (await H.entries(s.shell)).map((e) => e.username).sort(),
      ['alice@example.test', 'bob@example.test'],
      'deleted logins restored from timestamped backup'
    )
    assert.equal(existsSync(deleteAllBackupPath), true, 'restore leaves the delete-all backup in place')
    assert.deepEqual(
      A.readVaultFile(s.prof.profile, deleteAllBackup[0]),
      primaryBeforeDeleteAll,
      'restore must not modify the delete-all backup'
    )

    // Narrow sidebar layout: at the 200px minimum the Space name and all
    // header buttons stay inside the sidebar on separate rows with no overlap.
    const measureHeader = async (width) => {
      await s.shell.eval(
        `window.lenore.updateSettings({ sidebarWidth: ${width} })`
      )
      await waitFor(
        async () =>
          await s.shell.eval(
            `(() => {
              const a = document.querySelector('aside');
              return Boolean(a && Math.abs(a.getBoundingClientRect().width - ${width}) < 1.5);
            })()`
          ),
        { label: 'sidebar width ' + width, timeout: 6000, interval: 100 }
      )
      return JSON.parse(
        await s.shell.eval(
          `(() => {
            const aside = document.querySelector('aside');
            const header = aside.querySelector('[data-space-header]');
            const ar = aside.getBoundingClientRect();
            const rects = [...header.querySelectorAll('button')].map((b) => {
              const r = b.getBoundingClientRect();
              return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, title: b.title || b.textContent.trim() };
            });
            return JSON.stringify({ aside: { left: ar.left, right: ar.right, width: ar.width }, rects });
          })()`
        )
      )
    }
    const assertNoOverlap = (layout, width) => {
      assert.equal(layout.rects.length, 8, 'Space button + 7 header icons')
      for (const r of layout.rects) {
        assert.ok(r.width > 0 && r.height > 0, 'visible button ' + r.title)
        assert.ok(r.left >= layout.aside.left - 0.6, 'button inside left edge ' + r.title)
        assert.ok(r.right <= layout.aside.right + 0.6, 'button inside right edge ' + r.title)
      }
      for (let i = 0; i < layout.rects.length; i++) {
        for (let j = i + 1; j < layout.rects.length; j++) {
          const a = layout.rects[i]
          const b = layout.rects[j]
          const overlapX = a.left < b.right - 0.6 && b.left < a.right - 0.6
          const overlapY = a.top < b.bottom - 0.6 && b.top < a.bottom - 0.6
          assert.equal(overlapX && overlapY, false, width + 'px overlap: ' + a.title + ' / ' + b.title)
        }
      }
    }
    const narrowLayout = await measureHeader(200)
    assertNoOverlap(narrowLayout, 200)
    assert.ok(
      narrowLayout.rects.slice(1).every((r) => r.top >= narrowLayout.rects[0].bottom - 0.6),
      'narrow header buttons wrap below the Space name'
    )
    const wideLayout = await measureHeader(360)
    assertNoOverlap(wideLayout, 360)
    assert.ok(
      wideLayout.rects.slice(1).every((r) => Math.abs(r.top - wideLayout.rects[0].top) < 1),
      'wide header keeps buttons on one row'
    )
    assert.ok(wideLayout.rects[0].width >= 100, 'wide Space name has room')

    // Profile editor bounds: the "Edit profile" dialog is portaled to the
    // document, but native page views cover everything right of the docked
    // sidebar. It must stay inside the sidebar (and the window) at both the
    // 200px minimum and a wide width, with every icon tile and Save/Cancel
    // visible.
    const measureEditor = async (width) => {
      await s.shell.eval(`window.lenore.updateSettings({ sidebarWidth: ${width} })`)
      await waitFor(
        async () =>
          await s.shell.eval(
            `(() => {
              const a = document.querySelector('aside');
              return Boolean(a && Math.abs(a.getBoundingClientRect().width - ${width}) < 1.5);
            })()`
          ),
        { label: 'sidebar width before editor ' + width, timeout: 6000, interval: 100 }
      )
      await s.shell.eval(`(() => {
        const trigger = document.querySelector('aside [data-space-editor-trigger]');
        trigger.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 2
        }));
      })()`)
      await waitFor(
        async () =>
          await s.shell.eval(`Boolean(document.querySelector('[data-space-editor-open="true"]'))`),
        { label: 'profile editor open ' + width, timeout: 6000, interval: 80 }
      )
      // Let the layout effect settle after the card's width is applied.
      await s.shell.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`)
      const data = JSON.parse(
        await s.shell.eval(
          `(() => {
            const aside = document.querySelector('aside');
            const ar = aside.getBoundingClientRect();
            const panel = document.querySelector('[data-space-editor-open="true"]');
            const pr = panel.getBoundingClientRect();
            const rectOf = (el) => {
              const r = el.getBoundingClientRect();
              return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
            };
            const tiles = [...panel.querySelectorAll('[data-space-editor-emoji]')];
            const rows = new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().top))).size;
            return JSON.stringify({
              vw: window.innerWidth,
              vh: window.innerHeight,
              aside: { left: ar.left, right: ar.right, top: ar.top, bottom: ar.bottom },
              panel: {
                left: pr.left, right: pr.right, top: pr.top, bottom: pr.bottom,
                scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight
              },
              save: rectOf(panel.querySelector('[data-space-editor-save]')),
              cancel: rectOf(panel.querySelector('[data-space-editor-cancel]')),
              rows,
              tiles: tiles.length
            });
          })()`
        )
      )
      await s.shell.eval(
        `document.querySelector('[data-space-editor-open="true"] [data-space-editor-cancel]').click()`
      )
      await waitFor(
        async () =>
          await s.shell.eval(`!document.querySelector('[data-space-editor-open="true"]')`),
        { label: 'profile editor closed ' + width, timeout: 4000, interval: 80 }
      )
      return data
    }
    for (const width of [200, 360]) {
      const ed = await measureEditor(width)
      assert.equal(ed.tiles, 18, width + 'px editor keeps all icon choices')
      assert.ok(ed.rows >= 2, width + 'px editor icon grid wraps into rows')
      assert.ok(ed.panel.left >= ed.aside.left - 0.6, width + 'px editor inside sidebar left')
      assert.ok(ed.panel.right <= ed.aside.right + 0.6, width + 'px editor inside sidebar right')
      assert.ok(ed.panel.right <= ed.vw - 7.4, width + 'px editor inside window right')
      assert.ok(ed.panel.top >= 7.4, width + 'px editor inside window top')
      assert.ok(ed.panel.bottom <= ed.vh - 7.4, width + 'px editor inside window bottom')
      for (const [name, r] of [['Save', ed.save], ['Cancel', ed.cancel]]) {
        assert.ok(
          r.left >= ed.panel.left - 0.6 && r.right <= ed.panel.right + 0.6,
          width + 'px ' + name + ' inside editor horizontally'
        )
        assert.ok(
          r.top >= ed.panel.top - 0.6 && r.bottom <= ed.panel.bottom + 0.6,
          width + 'px ' + name + ' visible inside editor'
        )
      }
    }

    H.assertNoNeedles(
      await s.shell.eval('document.documentElement.outerHTML'),
      needles,
      'csv shell DOM after cleanup UI'
    )
    H.assertNoNeedles(s.app.getLog(), needles, 'csv app log after cleanup UI')
  } finally {
    await H.stopApp(s)
  }
}

export const VAULT_SCENARIOS = [
  { name: 'locking-events', run: lockingEvents, watchdogMs: 240000 },
  { name: 'locking-inactivity', run: lockingInactivity, watchdogMs: 120000 },
  { name: 'crash-recovery', run: crashRecovery, watchdogMs: 300000 },
  { name: 'clipboard', run: clipboard, watchdogMs: 150000 },
  { name: 'privileged-clipboard', run: privilegedClipboard, watchdogMs: 240000 },
  { name: 'export-import', run: exportImport, watchdogMs: 300000 },
  { name: 'csv-import', run: csvImport, watchdogMs: 240000 }
]
