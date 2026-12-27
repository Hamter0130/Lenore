// Real-app E2E scenarios: locked unlock offer, save/update prompts, Not now /
// Never for this site, SPA and two-step logins, capture expiry and navigation.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import * as H from './helpers.mjs'
import { A, sleep, waitFor } from './helpers.mjs'

const ORIGIN_8443 = 'https://localhost:8443'
const HOST_8443 = 'localhost:8443'

async function saveEntry(shell, input) {
  const res = await A.vaultSave(shell, input)
  assert.equal(res.ok, true, 'vaultSave: ' + JSON.stringify(res))
  return res.id
}

async function gotoLogin(s, path, state) {
  const t = A.tag('page')
  const url = 'https://localhost:8443' + path + '?t=' + t
  // The app starts on a pinned/easel placeholder tab that is not a web
  // contents target; open a real web tab first, then reuse it.
  if (!state.started) {
    state.started = true
    await A.newTab(s.shell, url)
  } else {
    await A.navigateActive(s.shell, url)
  }
  const tab = await A.connectTab(s.port, 't=' + t)
  state.tab = tab
  state.tag = t
  return tab
}

// ---------------------------------------------------------------------------
// 8. Locked unlock offer: identical generic offer for saved and never-saved
//    sites, unlock via the offer, cancel, wrong then right password,
//    suggestions after unlock, fill, and the no-saved-login notice.
// ---------------------------------------------------------------------------
async function lockedOffer(ctx) {
  const s = await H.startApp(ctx, 'locked-offer')
  try {
    await A.createVault(s.port, s.shell)
    const aliceId = await saveEntry(s.shell, {
      title: 'Locked Offer',
      url: ORIGIN_8443 + '/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-LOCKED-1'
    })
    assert.ok(aliceId)
    await A.lockVault(s.shell)
    assert.equal((await A.vaultStatus(s.shell)).locked, true)

    // --- tab A: saved origin (8443) -> generic locked offer ---
    const tA = A.tag('loA')
    await A.newTab(s.shell, ORIGIN_8443 + '/login?t=' + tA)
    const tabA = await A.connectTab(s.port, 't=' + tA)
    await A.focusByClick(tabA, '#user')
    await s.tracker.wait('locked', { timeout: 9000 })
    await sleep(150)
    const saved = await s.tracker.content()
    assert.equal(saved.mode, 'locked')
    assert.ok(
      saved.text.includes('Unlock Lenore Passwords to fill saved logins.'),
      'locked offer copy: ' + JSON.stringify(saved.text)
    )
    assert.ok(saved.text.includes(HOST_8443), 'locked offer host: ' + JSON.stringify(saved.text))
    assert.deepEqual(saved.rows, [])
    assert.deepEqual(saved.buttons, ['Unlock'])
    H.assertOverlayClean(saved, ['alice@example.test', 'FAKE-PASSWORD-LOCKED-1'], 'locked offer saved origin')

    // --- tab B: never-saved origin (8445) -> identical generic offer ---
    const tB = A.tag('loB')
    await A.newTab(s.shell, 'https://localhost:8445/login?t=' + tB)
    const tabB = await A.connectTab(s.port, 't=' + tB)
    await s.tracker.waitGone({ timeout: 5000 })
    await A.focusByClick(tabB, '#user')
    await s.tracker.wait('locked', { timeout: 9000 })
    await sleep(150)
    const never = await s.tracker.content()
    const normalize = (c, host) => ({
      text: String(c.text || '').split(host).join('<HOST>'),
      html: String(c.html || '').split(host).join('<HOST>'),
      rows: c.rows,
      buttons: c.buttons
    })
    assert.equal(never.mode, 'locked')
    assert.ok(never.text.includes('localhost:8445'))
    assert.deepEqual(
      normalize(never, 'localhost:8445'),
      normalize(saved, HOST_8443),
      'saved and never-saved sites must look identical while locked'
    )
    H.assertOverlayClean(never, ['alice@example.test', 'FAKE-PASSWORD-LOCKED-1'], 'locked offer never-saved origin')

    // Close tab B, return to tab A.
    await A.focusByClick(tabB, 'h1')
    await s.tracker.waitGone({ timeout: 4000 })
    const snap1 = await A.snapshot(s.shell)
    const idB = snap1.tabs.find((t) => String(t.url).includes('t=' + tB))?.id
    assert.ok(idB, 'tab B not found in snapshot')
    await s.shell.eval('window.lenore.closeTab(' + JSON.stringify(idB) + ')')
    await waitFor(
      async () => {
        const snap = await A.snapshot(s.shell)
        const active = snap.tabs.find((t) => t.id === snap.activeTabId)
        return (
          Boolean(active) &&
          String(active.url).includes('t=' + tA) &&
          !snap.tabs.some((t) => t.id === idB)
        )
      },
      { label: 'tab A active after closing B', timeout: 6000 }
    )

    // --- Unlock from the offer: auth window opens, overlay hides ---
    await A.focusByClick(tabA, 'h1')
    await A.focusByClick(tabA, '#user')
    await s.tracker.wait('locked', { timeout: 9000 })
    await H.armOverlay(s.tracker, 'locked')
    await s.tracker.clickButton('Unlock')
    const auth = await A.connectAuthReady(s.port)
    await s.tracker.waitGone({ timeout: 5000 })
    assert.equal(await H.authTargetPresent(s.port), true)

    // Wrong password: error shown, auth stays open, vault stays locked.
    await A.fillAuthInputs(auth, ['WrongPass#12345'])
    await A.submitAuthForm(auth)
    const wrong = await H.waitAuthMessage(auth, 'That password could not unlock the vault.', {
      isError: true
    })
    assert.equal(wrong.isError, true)
    assert.equal(await H.authTargetPresent(s.port), true)
    assert.equal((await A.vaultStatus(s.shell)).locked, true)
    await sleep(300)
    await H.expectNoOverlay(s.tracker, 700)

    // Correct password: auth closes, suggestions appear on the still-focused
    // field without filling anything.
    await A.fillAuthInputs(auth, [A.MASTER])
    await A.submitAuthForm(auth)
    await A.waitUnlocked(s.shell)
    await A.waitAuthClosed(s.port)
    await s.tracker.wait('suggestions', { timeout: 9000 })
    await sleep(120)
    const sugg = await s.tracker.content()
    assert.deepEqual(sugg.rows, ['alice@example.test'])
    assert.ok(sugg.text.includes(HOST_8443))
    H.assertOverlayClean(sugg, ['FAKE-PASSWORD-LOCKED-1'], 'suggestions after unlock')
    assert.equal(await A.pageValue(tabA, '#user'), '', 'unlock must not fill the page')
    assert.equal(await A.pageValue(tabA, '#pass'), '', 'unlock must not fill the page')

    // Click the row after the guard: fills username + password, no submit.
    await H.overlayClickRow(s.tracker, 'suggestions', 'alice@example.test')
    await H.waitPageValues(tabA, {
      '#user': 'alice@example.test',
      '#pass': 'FAKE-PASSWORD-LOCKED-1'
    })
    await sleep(250)
    assert.equal(await tabA.eval("location.pathname"), '/login')

    // --- locked offer on a site with no saved login -> notice after unlock ---
    await A.lockVault(s.shell)
    const tC = A.tag('loC')
    await A.navigateActive(s.shell, 'https://localhost:8445/login?t=' + tC)
    const tabC = await A.connectTab(s.port, 't=' + tC)
    await A.focusByClick(tabC, '#user')
    await s.tracker.wait('locked', { timeout: 9000 })
    await sleep(120)
    const lockedC = await s.tracker.content()
    assert.ok(lockedC.text.includes('localhost:8445'))
    await H.armOverlay(s.tracker, 'locked')
    await s.tracker.clickButton('Unlock')
    const auth2 = await A.connectAuthReady(s.port)
    await s.tracker.waitGone({ timeout: 5000 })
    await A.fillAuthInputs(auth2, [A.MASTER])
    await A.submitAuthForm(auth2)
    await A.waitUnlocked(s.shell)
    await A.waitAuthClosed(s.port)
    await s.tracker.wait('notice', { timeout: 9000 })
    await sleep(100)
    const notice = await s.tracker.content()
    assert.ok(
      notice.text.includes('No saved login for this site'),
      'notice text: ' + JSON.stringify(notice.text)
    )
    H.assertOverlayClean(notice, ['alice@example.test', 'FAKE-PASSWORD-LOCKED-1'], 'no-login notice')
    await s.tracker.waitGone({ timeout: 7000 })
    assert.equal(await A.pageValue(tabC, '#user'), '')
    assert.equal(await A.pageValue(tabC, '#pass'), '')
    assert.equal((await H.entries(s.shell)).length, 1)
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 8. Capture: Save / Update prompts, identical login ignored, never any
//    password in overlay DOM or logs; Save creates an entry; Update keeps
//    title/URL/notes/id.
// ---------------------------------------------------------------------------
async function captureSaveUpdate(ctx) {
  const s = await H.startApp(ctx, 'capture-save-update')
  try {
    await A.createVault(s.port, s.shell)
    const aliceId = await saveEntry(s.shell, {
      title: 'Acme 8443',
      url: ORIGIN_8443 + '/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-OLD-1',
      notes: 'my notes'
    })
    const st = { tab: null, tag: '' }

    // (a) Identical login (same origin + username + password): no prompt.
    let tab = await gotoLogin(s, '/login', st)
    await A.typeLogin(tab, 'alice@example.test', 'FAKE-PASSWORD-OLD-1')
    await A.clickSelector(tab, '#submit')
    await H.expectNoOverlay(s.tracker, 2500)
    assert.equal((await H.entries(s.shell)).length, 1, 'identical login must not add an entry')

    // (b) Same origin + username, new password: Update prompt.
    tab = await gotoLogin(s, '/login', st)
    await A.typeLogin(tab, 'alice@example.test', 'FAKE-PASSWORD-NEW-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    await sleep(120)
    const up = await s.tracker.content()
    assert.ok(up.text.includes('Update password?'), 'update prompt text: ' + JSON.stringify(up.text))
    assert.ok(up.text.includes(HOST_8443))
    assert.ok(up.text.includes('alice@example.test'))
    assert.deepEqual(up.buttons, ['Update', 'Not now', 'Never for this site'])
    H.assertOverlayClean(
      up,
      ['FAKE-PASSWORD-NEW-1', 'FAKE-PASSWORD-OLD-1', 'my notes'],
      'update prompt'
    )
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Update')
    await s.tracker.waitGone({ timeout: 6000 })
    await H.waitDetails(
      s.shell,
      aliceId,
      (e) =>
        e.title === 'Acme 8443' &&
        e.url === ORIGIN_8443 + '/' &&
        e.username === 'alice@example.test' &&
        e.notes === 'my notes',
      'update keeps id/title/url/username/notes'
    )
    assert.equal((await H.entries(s.shell)).length, 1, 'update must not add an entry')
    H.clipboardClear()
    assert.equal((await A.vaultCopy(s.shell, aliceId, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-NEW-1')
    H.clipboardClear()

    // (c) New username on the same origin: Save prompt, new entry created.
    tab = await gotoLogin(s, '/login', st)
    await A.typeLogin(tab, 'bob@example.test', 'FAKE-PASSWORD-BOB-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    await sleep(120)
    const sp = await s.tracker.content()
    assert.ok(sp.text.includes('Save password?'), 'save prompt text: ' + JSON.stringify(sp.text))
    assert.ok(sp.text.includes(HOST_8443))
    assert.ok(sp.text.includes('bob@example.test'))
    assert.deepEqual(sp.buttons, ['Save', 'Not now', 'Never for this site'])
    H.assertOverlayClean(sp, ['FAKE-PASSWORD-BOB-1'], 'save prompt')
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Save')
    await s.tracker.waitGone({ timeout: 6000 })
    const bob = await H.waitEntry(s.shell, 'bob@example.test')
    assert.notEqual(bob.id, aliceId, 'captured save must create a new entry')
    assert.equal(bob.origin, ORIGIN_8443)
    assert.equal(bob.title, HOST_8443)
    const bobDetails = await H.entryDetails(s.shell, bob.id)
    assert.equal(bobDetails.url, ORIGIN_8443 + '/')
    assert.equal(bobDetails.notes, '')
    assert.equal(bobDetails.hasPassword, true)
    assert.equal((await H.entries(s.shell)).length, 2)
    assert.equal((await A.vaultCopy(s.shell, bob.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-BOB-1')
    H.clipboardClear()

    // Overlay DOM and app log never contain the fake passwords.
    H.assertNoNeedles(
      await s.shell.eval('document.documentElement.outerHTML'),
      ['FAKE-PASSWORD-NEW-1', 'FAKE-PASSWORD-BOB-1', 'FAKE-PASSWORD-OLD-1', A.MASTER],
      'shell DOM'
    )
    H.assertNoNeedles(
      s.app.getLog(),
      ['FAKE-PASSWORD-NEW-1', 'FAKE-PASSWORD-BOB-1', 'FAKE-PASSWORD-OLD-1', A.MASTER],
      'app log'
    )
    H.assertNoNeedlesInDir(
      A.vaultDirForProfile(s.prof.profile),
      ['FAKE-PASSWORD-NEW-1', 'FAKE-PASSWORD-BOB-1', 'FAKE-PASSWORD-OLD-1', 'my notes', A.MASTER],
      'vault dir after captures'
    )
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 8. Prompt choices: Not now (nothing stored, prompt can reappear), Never for
//    this site (origin persisted in store.json, future captures dropped),
//    manual save clears the never-save origin.
// ---------------------------------------------------------------------------
async function captureNotNowNever(ctx) {
  const s = await H.startApp(ctx, 'capture-not-now-never')
  try {
    await A.createVault(s.port, s.shell)
    await saveEntry(s.shell, {
      title: 'Acme 8443',
      url: ORIGIN_8443 + '/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-OLD-1'
    })
    const storeFile = join(s.prof.profile, 'lenore-data', 'store.json')
    const st = { tab: null, tag: '' }

    // --- Not now ---
    let tab = await gotoLogin(s, '/login', st)
    await A.typeLogin(tab, 'bob@example.test', 'FAKE-PASSWORD-NEVER-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Not now')
    await s.tracker.waitGone({ timeout: 6000 })
    await sleep(200)
    assert.equal((await H.entries(s.shell)).length, 1, 'Not now must not save')
    await sleep(900)
    await H.expectNoOverlay(s.tracker, 600)

    // Prompt can appear again for the same login.
    tab = await gotoLogin(s, '/login', st)
    await A.typeLogin(tab, 'bob@example.test', 'FAKE-PASSWORD-NEVER-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    await sleep(100)
    const promptAgain = await s.tracker.content()
    assert.ok(promptAgain.text.includes('Save password?'))
    assert.deepEqual(promptAgain.buttons, ['Save', 'Not now', 'Never for this site'])

    // --- Never for this site ---
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Never for this site')
    await s.tracker.waitGone({ timeout: 6000 })
    await sleep(200)
    assert.equal((await H.entries(s.shell)).length, 1, 'Never must not save')
    assert.deepEqual((await A.vaultStatus(s.shell)).neverSaveOrigins, [ORIGIN_8443])
    assert.deepEqual(H.readJson(storeFile).settings.vaultNeverSaveOrigins, [ORIGIN_8443])

    // Future captures on this origin are dropped (no prompt, nothing saved).
    tab = await gotoLogin(s, '/login', st)
    await A.typeLogin(tab, 'carol@example.test', 'FAKE-PASSWORD-CAROL-1')
    await A.clickSelector(tab, '#submit')
    await sleep(1800)
    await H.expectNoOverlay(s.tracker, 900)
    assert.equal((await H.entries(s.shell)).length, 1, 'never-saved origin must not prompt or save')

    // Existing saved logins still suggest on the origin.
    tab = await gotoLogin(s, '/login', st)
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    await sleep(120)
    const sugg = await s.tracker.content()
    assert.deepEqual(sugg.rows, ['alice@example.test'])
    H.assertOverlayClean(sugg, ['FAKE-PASSWORD-OLD-1', 'FAKE-PASSWORD-CAROL-1'], 'suggestions with never list')

    // Manual save for that origin clears the never-save metadata.
    const manual = await A.vaultSave(s.shell, {
      title: 'Carol Manual',
      url: ORIGIN_8443 + '/',
      username: 'carol@example.test',
      password: 'FAKE-PASSWORD-MANUAL-1'
    })
    assert.equal(manual.ok, true, 'manual save: ' + JSON.stringify(manual))
    assert.deepEqual((await A.vaultStatus(s.shell)).neverSaveOrigins, [])
    assert.deepEqual(H.readJson(storeFile).settings.vaultNeverSaveOrigins, [])
    assert.equal((await H.entries(s.shell)).length, 2)
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 8. SPA login (pushState + form replaced) and two-step login (username-only
//    step 1, hidden username in step 2).
// ---------------------------------------------------------------------------
async function captureSpaTwoStep(ctx) {
  const s = await H.startApp(ctx, 'capture-spa-two-step')
  try {
    await A.createVault(s.port, s.shell)
    const st = { tab: null, tag: '' }

    // --- SPA login ---
    let tab = await gotoLogin(s, '/login-spa', st)
    await A.typeLogin(tab, 'alice@example.test', 'FAKE-PASSWORD-SPA-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    await sleep(100)
    const spaPrompt = await s.tracker.content()
    assert.ok(spaPrompt.text.includes('Save password?'), 'spa prompt: ' + JSON.stringify(spaPrompt.text))
    assert.ok(spaPrompt.text.includes(HOST_8443))
    assert.ok(spaPrompt.text.includes('alice@example.test'))
    H.assertOverlayClean(spaPrompt, ['FAKE-PASSWORD-SPA-1'], 'spa prompt')
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Save')
    await s.tracker.waitGone({ timeout: 6000 })
    const alice = await H.waitEntry(s.shell, 'alice@example.test')
    assert.equal(alice.origin, ORIGIN_8443)
    assert.equal(alice.title, HOST_8443)
    H.clipboardClear()
    assert.equal((await A.vaultCopy(s.shell, alice.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-SPA-1')
    H.clipboardClear()

    // --- Two-step login ---
    tab = await gotoLogin(s, '/two-step', st)
    await A.focusByClick(tab, '#user')
    await tab.type('two@example.test')
    await sleep(80)
    await A.clickSelector(tab, '#next')
    await waitFor(
      async () => Boolean(await tab.eval("Boolean(document.querySelector('#step2 #pass'))")),
      { label: 'two-step password field', timeout: 6000 }
    )
    // Step 1 had no password field: no capture, no prompt.
    await H.expectNoOverlay(s.tracker, 900)
    await A.focusByClick(tab, '#pass')
    await tab.type('FAKE-PASSWORD-TWO-1')
    await sleep(100)
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    await sleep(100)
    const twoPrompt = await s.tracker.content()
    assert.ok(twoPrompt.text.includes('Save password?'), 'two-step prompt: ' + JSON.stringify(twoPrompt.text))
    assert.ok(twoPrompt.text.includes(HOST_8443))
    assert.ok(twoPrompt.text.includes('two@example.test'), 'two-step username: ' + JSON.stringify(twoPrompt.text))
    H.assertOverlayClean(twoPrompt, ['FAKE-PASSWORD-TWO-1'], 'two-step prompt')
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Save')
    await s.tracker.waitGone({ timeout: 6000 })
    const two = await H.waitEntry(s.shell, 'two@example.test')
    assert.equal(two.origin, ORIGIN_8443)
    H.clipboardClear()
    assert.equal((await A.vaultCopy(s.shell, two.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-TWO-1')
    H.clipboardClear()
    assert.equal((await H.entries(s.shell)).length, 2)
    H.assertNoNeedlesInDir(
      A.vaultDirForProfile(s.prof.profile),
      ['FAKE-PASSWORD-SPA-1', 'FAKE-PASSWORD-TWO-1', 'two@example.test', A.MASTER],
      'vault dir after spa/two-step'
    )
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 8. Capture expiry, lock zeroization, capture-while-locked is dropped,
//    completion by cross-origin top-level navigation (prompt keeps the login
//    origin), and pending/prompt lifecycle on navigation and tab close.
// ---------------------------------------------------------------------------
async function captureExpiryNavigation(ctx) {
  const s = await H.startApp(ctx, 'capture-expiry-navigation')
  try {
    await A.createVault(s.port, s.shell)
    await saveEntry(s.shell, {
      title: 'Baseline',
      url: ORIGIN_8443 + '/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-OLD-1'
    })
    const st = { tab: null, tag: '' }
    const removeLoginForm = (tab) =>
      tab.eval("(() => { const f = document.getElementById('login-form') || document.getElementById('step1'); if (f) f.remove(); return Boolean(f); })()")

    // (a) Pending capture expires after 10 s without a completion signal.
    let tab = await gotoLogin(s, '/login-stay', st)
    await A.typeLogin(tab, 'bob@example.test', 'FAKE-PASSWORD-EXPIRE-1')
    await A.clickSelector(tab, '#submit')
    await sleep(10800)
    await removeLoginForm(tab)
    await sleep(1400)
    await H.expectNoOverlay(s.tracker, 1000)
    assert.equal((await H.entries(s.shell)).length, 1, 'expired capture must not prompt or save')

    // (b) Pending capture is zeroized by a vault lock and cannot complete later.
    tab = await gotoLogin(s, '/login-stay', st)
    await A.typeLogin(tab, 'carol@example.test', 'FAKE-PASSWORD-LOCKPENDING-1')
    await A.clickSelector(tab, '#submit')
    await sleep(400)
    await A.lockVault(s.shell)
    await sleep(800)
    await A.unlockVault(s.port, s.shell)
    await removeLoginForm(tab)
    await sleep(1500)
    await H.expectNoOverlay(s.tracker, 1000)
    assert.equal((await H.entries(s.shell)).length, 1, 'locked pending capture must not survive')

    // (c) A login submitted while locked is dropped.
    tab = await gotoLogin(s, '/login-stay', st)
    await A.lockVault(s.shell)
    await A.typeLogin(tab, 'dave@example.test', 'FAKE-PASSWORD-WHILELOCKED-1')
    await A.clickSelector(tab, '#submit')
    await sleep(700)
    await A.unlockVault(s.port, s.shell)
    await removeLoginForm(tab)
    await sleep(1600)
    await H.expectNoOverlay(s.tracker, 900)
    assert.equal((await H.entries(s.shell)).length, 1, 'capture while locked must be dropped')

    // (d) Cross-origin redirect completes the pending capture; the prompt
    //     keeps the login origin (8443) even though the tab landed on 8444.
    tab = await gotoLogin(s, '/login-redirect', st)
    await A.typeLogin(tab, 'redirect@example.test', 'FAKE-PASSWORD-REDIRECT-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    await sleep(120)
    const redir = await s.tracker.content()
    assert.ok(redir.text.includes('Save password?'), 'redirect prompt: ' + JSON.stringify(redir.text))
    assert.ok(redir.text.includes(HOST_8443), 'redirect prompt must keep login origin host: ' + JSON.stringify(redir.text))
    assert.ok(redir.text.includes('redirect@example.test'))
    assert.deepEqual(redir.buttons, ['Save', 'Not now', 'Never for this site'])
    H.assertOverlayClean(redir, ['FAKE-PASSWORD-REDIRECT-1'], 'redirect prompt')
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Save')
    await s.tracker.waitGone({ timeout: 6000 })
    const redirectEntry = await H.waitEntry(s.shell, 'redirect@example.test')
    assert.equal(redirectEntry.origin, ORIGIN_8443)
    assert.equal(redirectEntry.title, HOST_8443)
    const redirectDetails = await H.entryDetails(s.shell, redirectEntry.id)
    assert.equal(redirectDetails.url, ORIGIN_8443 + '/')
    H.clipboardClear()
    assert.equal((await A.vaultCopy(s.shell, redirectEntry.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-REDIRECT-1')
    H.clipboardClear()

    // (e) Navigating away while the prompt is visible hides it and drops it.
    tab = await gotoLogin(s, '/login', st)
    await A.typeLogin(tab, 'promptnav@example.test', 'FAKE-PASSWORD-PROMPTNAV-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    const tNav = A.tag('nav')
    await A.navigateActive(s.shell, ORIGIN_8443 + '/done?t=' + tNav)
    await s.tracker.waitGone({ timeout: 6000 })
    await sleep(1200)
    await H.expectNoOverlay(s.tracker, 800)
    assert.equal((await H.entries(s.shell)).length, 2, 'prompt abandoned by navigation must not save')

    // (f) Closing the tab while the prompt is visible drops it.
    tab = await gotoLogin(s, '/login', st)
    await A.typeLogin(tab, 'tabclose@example.test', 'FAKE-PASSWORD-TABCLOSE-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    const snap = await A.snapshot(s.shell)
    assert.ok(snap.activeTabId)
    await s.shell.eval('window.lenore.closeTab(' + JSON.stringify(snap.activeTabId) + ')')
    await s.tracker.waitGone({ timeout: 6000 })
    await sleep(1000)
    await H.expectNoOverlay(s.tracker, 700)
    assert.equal((await H.entries(s.shell)).length, 2, 'prompt abandoned by tab close must not save')

    H.assertNoNeedlesInDir(
      A.vaultDirForProfile(s.prof.profile),
      [
        'FAKE-PASSWORD-EXPIRE-1',
        'FAKE-PASSWORD-LOCKPENDING-1',
        'FAKE-PASSWORD-WHILELOCKED-1',
        'FAKE-PASSWORD-REDIRECT-1',
        'FAKE-PASSWORD-PROMPTNAV-1',
        'FAKE-PASSWORD-TABCLOSE-1',
        A.MASTER
      ],
      'vault dir after capture lifecycle'
    )
  } finally {
    await H.stopApp(s)
  }
}

export const CAPTURE_SCENARIOS = [
  { name: 'locked-offer', run: lockedOffer, watchdogMs: 240000 },
  { name: 'capture-save-update', run: captureSaveUpdate, watchdogMs: 240000 },
  { name: 'capture-not-now-never', run: captureNotNowNever, watchdogMs: 240000 },
  { name: 'capture-spa-two-step', run: captureSpaTwoStep, watchdogMs: 180000 },
  { name: 'capture-expiry-navigation', run: captureExpiryNavigation, watchdogMs: 300000 }
]
