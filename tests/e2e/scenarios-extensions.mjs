// Real-app E2E: generic extension download handoff using a fake MV3
// extension that requests the "downloads" permission.
//
//   A. enabled + cookie on the download origin + claims via
//      onDeterminingFilename suggest(): placeholder "Handed to Example
//      Download Catcher", no Lenore file, no late resume.
//   A2. the same claim with Save As enabled: handoff still happens and no
//      Save As dialog or built-in download starts.
//   A3. enabled + cookie + claims NDM-style via onCreated ->
//      downloads.cancel/erase: still exactly one handed-off placeholder.
//   B. enabled but does not claim ("unclaimed" URL): timeout resumes in Lenore
//      (with the cookie still present).
//   C. blob:/data: downloads stay in Lenore (extension never sees them).
//   D. turning the extension off in the Extensions menu immediately restores
//      Lenore's own download handling.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as H from './helpers.mjs'
import { A, sleep, waitFor } from './helpers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const FIXTURE_DIR = join(here, 'fixtures', 'fake-download-extension')
const BASE = 'https://localhost:8443'
const EXTENSION_NAME = 'Example Download Catcher'

const shellCall = (shell, expr) => A.shellCall(shell, expr)
const getDownloads = (shell) => shellCall(shell, 'window.lenore.getDownloads()')
const getSnapshot = (shell) => shellCall(shell, 'window.lenore.getSnapshot()')

function entriesFor(collection, name) {
  return (collection.entries || []).filter(
    (e) => e.filename === name || String(e.url || '').includes(name)
  )
}

async function waitEntry(shell, name, predicate, label, timeout = 15000) {
  return waitFor(
    async () => {
      const col = await getDownloads(shell)
      return entriesFor(col, name).find((e) => predicate(e)) || null
    },
    { label, timeout, interval: 120 }
  )
}

async function waitSavedFile(dir, name, expected) {
  return waitFor(
    () => {
      const target = join(dir, name)
      if (!existsSync(target)) return null
      const text = readFileSync(target, 'utf8')
      return text === expected ? text : null
    },
    { label: 'saved file ' + name, timeout: 20000, interval: 150 }
  )
}

async function triggerDownload(tab, kind, name) {
  const script = `(() => {
    const name = ${JSON.stringify(name)};
    const payload = ${JSON.stringify(kind === 'http' ? '' : 'LENORE-E2E-' + kind.toUpperCase() + ':' + name + '\n')};
    let href = '/download/' + encodeURIComponent(name);
    let revoke = false;
    if (${JSON.stringify(kind)} === 'blob') {
      href = URL.createObjectURL(new Blob([payload], { type: 'application/octet-stream' }));
      revoke = true;
    } else if (${JSON.stringify(kind)} === 'data') {
      href = 'data:application/octet-stream;base64,' + btoa(payload);
    }
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (revoke) setTimeout(() => URL.revokeObjectURL(href), 5000);
    return a.download;
  })()`
  const result = await tab.eval(script)
  assert.equal(result, name, 'triggered download anchor for ' + name)
}

async function openTab(s) {
  const pageTag = A.tag('dlpage')
  await A.newTab(s.shell, BASE + '/?t=' + pageTag)
  const tab = await A.connectTab(s.port, 't=' + pageTag)
  await waitFor(async () => await tab.eval("Boolean(document.querySelector('h1'))"), {
    label: 'download test page ready',
    timeout: 12000
  })
  return tab
}

async function run(ctx) {
  const s = await H.startApp(ctx, 'download-handoff')
  try {
    const dlDir = join(s.prof.profile, 'downloads')
    mkdirSync(dlDir, { recursive: true })

    // Save silently to the scenario's temp folder and allow unpacked loading.
    await shellCall(
      s.shell,
      'window.lenore.updateSettings(' +
        JSON.stringify({
          developerMode: true,
          downloadDirectory: dlDir,
          askWhereToSave: false
        }) +
        ')'
    )
    await waitFor(
      async () => {
        const snap = await getSnapshot(s.shell)
        const st = snap.settings || {}
        return (
          st.developerMode === true &&
          st.downloadDirectory === dlDir &&
          st.askWhereToSave === false
        )
      },
      { label: 'download test settings applied', timeout: 8000 }
    )

    const ext = await shellCall(
      s.shell,
      'window.lenore.loadUnpackedExtension(' + JSON.stringify(FIXTURE_DIR) + ')'
    )
    assert.ok(ext && typeof ext.id === 'string' && ext.id, 'fake extension loaded: ' + JSON.stringify(ext))
    assert.equal(ext.enabled, true, 'fake extension enabled after load')
    assert.equal(ext.downloadsPermission, true, 'fake extension declares downloads permission')
    const extId = ext.id

    await waitFor(
      async () => {
        const snap = await getSnapshot(s.shell)
        const found = (snap.extensions || []).find((e) => e.id === extId)
        return (
          found &&
          found.enabled !== false &&
          found.loadedInSession === true &&
          found.downloadsPermission === true
        )
      },
      { label: 'fake extension loaded in active Space session', timeout: 10000 }
    )

    const tab = await openTab(s)
    // Signed-in style download: a cookie on the download origin must not let
    // Lenore skip the handoff window while the extension also triggers.
    const cookie = await tab.eval(
      "document.cookie = 'session_hint=1; path=/; Secure; SameSite=Lax'; document.cookie"
    )
    assert.ok(String(cookie).includes('session_hint=1'), 'download origin cookie set: ' + cookie)
    const marker = A.tag('h')

    // --- A. enabled extension claims the paused download via suggest() ------
    const caughtName = 'caught-' + marker + '.bin'
    await triggerDownload(tab, 'http', caughtName)
    const handed = await waitEntry(
      s.shell,
      caughtName,
      (e) => e.state === 'handed-off',
      'handed-off placeholder for ' + caughtName,
      12000
    )
    assert.equal(handed.filename, caughtName)
    assert.equal(handed.handedOffTo, EXTENSION_NAME)
    // Wait past the 3000 ms unclaimed timeout: a claim must never later resume
    // in Lenore or create a second entry.
    await sleep(3600)
    const caughtCol = await getDownloads(s.shell)
    const caughtEntries = entriesFor(caughtCol, caughtName)
    assert.equal(caughtEntries.length, 1, 'exactly one handed-off entry, got ' + JSON.stringify(caughtEntries))
    assert.equal(caughtEntries[0].state, 'handed-off')
    assert.equal(caughtEntries[0].handedOffTo, EXTENSION_NAME)
    const caughtFiles = readdirSync(dlDir).filter((n) => n.includes(caughtName))
    assert.deepEqual(caughtFiles, [], 'claimed download must not be saved by Lenore')

    // --- A2. Save As enabled: extension still claims the paused item --------
    await shellCall(s.shell, 'window.lenore.updateSettings(' + JSON.stringify({ askWhereToSave: true }) + ')')
    await waitFor(
      async () => {
        const snap = await getSnapshot(s.shell)
        return Boolean(snap.settings && snap.settings.askWhereToSave === true)
      },
      { label: 'askWhereToSave enabled', timeout: 8000 }
    )
    const saveAsName = 'caught-saveas-' + marker + '.bin'
    await triggerDownload(tab, 'http', saveAsName)
    const saveAsHanded = await waitEntry(
      s.shell,
      saveAsName,
      (e) => e.state === 'handed-off',
      'handed-off placeholder with Save As enabled for ' + saveAsName,
      12000
    )
    assert.equal(saveAsHanded.handedOffTo, EXTENSION_NAME)
    await sleep(600)
    const saveAsCol = await getDownloads(s.shell)
    const saveAsEntries = entriesFor(saveAsCol, saveAsName)
    assert.equal(
      saveAsEntries.length,
      1,
      'Save As enabled must not create a second built-in download: ' + JSON.stringify(saveAsEntries)
    )
    assert.equal(saveAsEntries[0].state, 'handed-off')
    const saveAsFiles = readdirSync(dlDir).filter((n) => n.includes(saveAsName))
    assert.deepEqual(saveAsFiles, [], 'claimed Save As download must not be saved by Lenore')
    await shellCall(s.shell, 'window.lenore.updateSettings(' + JSON.stringify({ askWhereToSave: false }) + ')')
    await waitFor(
      async () => {
        const snap = await getSnapshot(s.shell)
        return Boolean(snap.settings && snap.settings.askWhereToSave === false)
      },
      { label: 'askWhereToSave disabled again', timeout: 8000 }
    )

    // --- A3. NDM-style claim via onCreated -> downloads.cancel/erase --------
    const cancelClaimName = 'cancel-claim-' + marker + '.bin'
    await triggerDownload(tab, 'http', cancelClaimName)
    const cancelHanded = await waitEntry(
      s.shell,
      cancelClaimName,
      (e) => e.state === 'handed-off',
      'handed-off placeholder for cancel/erase claim ' + cancelClaimName,
      12000
    )
    assert.equal(cancelHanded.handedOffTo, EXTENSION_NAME)
    await sleep(3600)
    const cancelCol = await getDownloads(s.shell)
    const cancelEntries = entriesFor(cancelCol, cancelClaimName)
    assert.equal(
      cancelEntries.length,
      1,
      'cancel/erase claim must leave exactly one handed-off entry: ' + JSON.stringify(cancelEntries)
    )
    assert.equal(cancelEntries[0].state, 'handed-off')
    const cancelFiles = readdirSync(dlDir).filter((n) => n.includes(cancelClaimName))
    assert.deepEqual(cancelFiles, [], 'cancel/erase claimed download must not be saved by Lenore')

    // --- B. enabled but unclaimed: timeout resumes in Lenore ----------------
    const unclaimedName = 'unclaimed-' + marker + '.bin'
    const unclaimedStarted = Date.now()
    await triggerDownload(tab, 'http', unclaimedName)
    const unclaimedEntry = await waitEntry(
      s.shell,
      unclaimedName,
      (e) => e.state === 'completed',
      'unclaimed download resumed and completed in Lenore',
      20000
    )
    const unclaimedElapsed = Date.now() - unclaimedStarted
    assert.ok(
      unclaimedElapsed >= 2500,
      'unclaimed download should wait for the handoff timeout before resuming (elapsed ' +
        unclaimedElapsed +
        'ms)'
    )
    assert.equal(unclaimedEntry.handedOffTo, undefined)
    assert.equal(unclaimedEntry.engine || 'browser', 'browser')
    await waitSavedFile(dlDir, unclaimedName, 'LENORE-E2E-DOWNLOAD:' + unclaimedName + '\n')
    const unclaimedCol = await getDownloads(s.shell)
    const unclaimedEntries = entriesFor(unclaimedCol, unclaimedName)
    assert.equal(unclaimedEntries.length, 1, 'unclaimed download should have one Lenore entry')
    assert.equal(unclaimedEntries[0].state, 'completed')

    // --- C. blob:/data: stay in Lenore even while an extension would claim ---
    // The fixture claims every download not marked "unclaimed", so a completed
    // Lenore file proves the event handoff never fires for these schemes.
    for (const [kind, prefix] of [
      ['blob', 'LENORE-E2E-BLOB:'],
      ['data', 'LENORE-E2E-DATA:']
    ]) {
      const name = kind + 'kept-' + marker + '.bin'
      await triggerDownload(tab, kind, name)
      const entry = await waitEntry(
        s.shell,
        name,
        (e) => e.state === 'completed',
        kind + ' download completed in Lenore',
        15000
      )
      assert.equal(entry.state, 'completed', kind + ' download must complete in Lenore')
      assert.equal(entry.handedOffTo, undefined, kind + ' download must not be handed off')
      await waitSavedFile(dlDir, name, prefix + name + '\n')
      const col = await getDownloads(s.shell)
      const found = entriesFor(col, name)
      assert.equal(found.length, 1, 'exactly one Lenore entry for ' + kind + ' download')
      assert.equal(found[0].state, 'completed')
    }

    // --- D. turn the extension off in the Extensions menu -------------------
    const menuButtonClicked = await s.shell.eval(
      "(() => { const b = document.querySelector('[data-extensions-menu-button]'); if (!b) return false; b.click(); return true; })()"
    )
    assert.equal(menuButtonClicked, true, 'Extensions menu button exists in the shell')
    await waitFor(
      async () => {
        const snap = await getSnapshot(s.shell)
        return Boolean(snap.extensionsMenu && snap.extensionsMenu.isOpen === true)
      },
      { label: 'extensions menu opened', timeout: 10000 }
    )
    const menu = await A.connectTarget(s.port, (u) => u.includes('mode=extensions-menu'), {
      label: 'extensions menu popup',
      timeout: 15000
    })
    try {
      await waitFor(
        async () =>
          await menu.eval(
            '(() => [...document.querySelectorAll("[data-extension-row]")].some((r) => r.getAttribute("data-extension-row") === ' +
              JSON.stringify(extId) +
              '))()'
          ),
        { label: 'fake extension row in Extensions menu', timeout: 10000 }
      )
      const before = await waitFor(
        async () => {
          const row = await menu.eval(
            '(() => { const row = [...document.querySelectorAll("[data-extension-row]")].find((r) => r.getAttribute("data-extension-row") === ' +
              JSON.stringify(extId) +
              '); return row ? { enabled: row.getAttribute("data-extension-enabled"), loaded: row.getAttribute("data-extension-loaded") } : null; })()'
          )
          return row && row.enabled === 'true' && row.loaded === 'true' ? row : null
        },
        { label: 'extension row enabled and loaded before toggle', timeout: 10000, interval: 150 }
      )
      assert.equal(before.enabled, 'true', 'row shows extension enabled before toggle: ' + JSON.stringify(before))
      assert.equal(before.loaded, 'true', 'row shows extension loaded before toggle: ' + JSON.stringify(before))
      const clicked = await menu.eval(
        '(() => { const row = [...document.querySelectorAll("[data-extension-row]")].find((r) => r.getAttribute("data-extension-row") === ' +
          JSON.stringify(extId) +
          '); if (!row) return "no-row"; const sw = row.querySelector(\'button[role="switch"]\'); if (!sw) return "no-switch"; if (sw.disabled) return "disabled"; sw.click(); return "clicked"; })()'
      )
      assert.equal(clicked, 'clicked', 'clicked the extension switch in the Extensions menu')
      await waitFor(
        async () =>
          await menu.eval(
            '(() => { const row = [...document.querySelectorAll("[data-extension-row]")].find((r) => r.getAttribute("data-extension-row") === ' +
              JSON.stringify(extId) +
              '); return Boolean(row) && row.getAttribute("data-extension-enabled") === "false"; })()'
          ),
        { label: 'extension row shows disabled', timeout: 10000 }
      )
    } finally {
      menu.close()
    }
    await shellCall(s.shell, 'window.lenore.closeExtensionsMenu()')
    await waitFor(
      async () => {
        const snap = await getSnapshot(s.shell)
        const found = (snap.extensions || []).find((e) => e.id === extId)
        const menuState = snap.extensionsMenu || {}
        return (
          found &&
          found.enabled === false &&
          found.loadedInSession === false &&
          menuState.isOpen === false
        )
      },
      { label: 'extension disabled and unloaded from active session', timeout: 10000 }
    )

    // With the extension off, the very next http(s) download is handled by Lenore.
    const offName = 'caught-off-' + marker + '.bin'
    await triggerDownload(tab, 'http', offName)
    const offEntry = await waitEntry(
      s.shell,
      offName,
      (e) => e.state === 'completed',
      'download completed in Lenore after disabling extension',
      15000
    )
    assert.equal(offEntry.state, 'completed')
    assert.equal(offEntry.handedOffTo, undefined)
    await waitSavedFile(dlDir, offName, 'LENORE-E2E-DOWNLOAD:' + offName + '\n')
    const offCol = await getDownloads(s.shell)
    const offEntries = entriesFor(offCol, offName)
    assert.equal(offEntries.length, 1, 'disabled extension leaves one Lenore entry')
    assert.equal(offEntries[0].state, 'completed')
  } finally {
    try {
      await shellCall(s.shell, 'window.lenore.closeExtensionsMenu()')
    } catch {}
    await H.stopApp(s)
  }
}

export const EXTENSION_SCENARIOS = [
  {
    name: 'extension-download-handoff',
    run,
    watchdogMs: 180000
  }
]
