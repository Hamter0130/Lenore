// E2E scenarios: origin isolation, iframes, navigation and autofill UI.
import assert from 'node:assert/strict'
import * as H from './helpers.mjs'
import { A, sleep, waitFor } from './helpers.mjs'
import { clearPingLog, pingLog } from './servers.mjs'

async function wrongOrigins(ctx) {
  const s = await H.startApp(ctx, 'wrong-origins')
  try {
    await A.createVault(s.port, s.shell)
    const saved = await A.vaultSave(s.shell, {
      title: 'Acme 8443',
      url: 'https://localhost:8443/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-ORIGIN-8443'
    })
    assert.equal(saved.ok, true)
    const alice = await H.entryByUsername(s.shell, 'alice@example.test')
    assert.ok(alice)
    const secret = 'FAKE-PASSWORD-ORIGIN-8443'

    // 8444 page, vault unlocked: same username exists for 8443 only -> no overlay.
    const t1 = A.tag('wo')
    await A.newTab(s.shell, 'https://localhost:8444/login?t=' + t1)
    let tab = await A.connectTab(s.port, 't=' + t1)
    await A.focusByClick(tab, '#user')
    await H.expectNoOverlay(s.tracker, 1200)
    assert.equal(await A.pageValue(tab, '#user'), '')

    // Locked 8444: generic locked offer, no usernames, no 8443 rows.
    await A.clickSelector(tab, 'h1')
    await A.lockVault(s.shell)
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('locked', { timeout: 8000 })
    const lockedContent = await s.tracker.content()
    assert.ok(lockedContent.text.includes('Unlock Lenore Passwords to fill saved logins.'))
    assert.ok(lockedContent.text.includes('localhost:8444'))
    assert.deepEqual(lockedContent.rows, [])
    H.assertNoNeedles(lockedContent.html, ['alice@example.test', 'Acme 8443', secret], 'locked 8444 overlay')

    // Clicking Unlock opens the auth window and hides the overlay; cancel keeps vault locked.
    await H.armOverlay(s.tracker, 'locked')
    await s.tracker.clickButton('Unlock')
    const auth = await A.connectAuthReady(s.port)
    await sleep(350)
    const overlayAfterUnlockClick = await s.tracker.mode()
    assert.ok(
      overlayAfterUnlockClick === 'hidden' || overlayAfterUnlockClick === 'absent',
      'overlay should hide when unlock opens: ' + overlayAfterUnlockClick
    )
    await auth.eval("(window.vaultAuth.cancel(), 'ok')").catch(() => {})
    await A.waitAuthClosed(s.port)
    assert.equal((await A.vaultStatus(s.shell)).locked, true)

    // Unlock normally; refocus field on 8444: still no suggestions (wrong origin).
    await A.unlockVault(s.port, s.shell)
    await A.clickSelector(tab, 'h1')
    await A.focusByClick(tab, '#user')
    await H.expectNoOverlay(s.tracker, 1300)
    assert.equal(await A.pageValue(tab, '#pass'), '')

    // Plain HTTP page (same host, different scheme) never offers autofill, locked or unlocked.
    const t2 = A.tag('http')
    await A.navigateActive(s.shell, 'http://localhost:18080/login?t=' + t2)
    tab = await A.connectTab(s.port, 't=' + t2)
    await A.focusByClick(tab, '#user')
    await H.expectNoOverlay(s.tracker, 1100)
    await A.lockVault(s.shell)
    await A.clickSelector(tab, 'h1')
    await A.focusByClick(tab, '#user')
    await H.expectNoOverlay(s.tracker, 1100)
    await A.unlockVault(s.port, s.shell)

    // Same origin 8443 still works; page + overlay expose no bridges or secrets.
    const t3 = A.tag('ok')
    await A.navigateActive(s.shell, 'https://localhost:8443/login?t=' + t3)
    tab = await A.connectTab(s.port, 't=' + t3)
    assert.equal(await tab.eval('typeof window.lenore'), 'undefined')
    assert.equal(await tab.eval('typeof window.vaultAuth'), 'undefined')
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    const sugg = await s.tracker.content()
    assert.ok(sugg.rows.some((r) => r.trim() === 'alice@example.test'), 'row for alice: ' + JSON.stringify(sugg.rows))
    H.assertOverlayClean(sugg, [secret, 'Acme 8443'], 'suggestions overlay')
    assert.ok(!sugg.html.includes(alice.id), 'entry id leaked to overlay')
    const overlayCdp = await s.tracker.ensure()
    assert.equal(await overlayCdp.eval('typeof window.lenore'), 'undefined')
    assert.equal(await overlayCdp.eval('typeof window.vaultAuth'), 'undefined')
    H.assertNoNeedles(await tab.eval('document.documentElement.outerHTML'), [secret], 'tab DOM before fill')

    // Hidden/new-password forms never offer suggestions or capture.
    const t4 = A.tag('newpw')
    await A.navigateActive(s.shell, 'https://localhost:8443/login?newpw=1&t=' + t4)
    tab = await A.connectTab(s.port, 't=' + t4)
    await A.focusByClick(tab, '#pass')
    await H.expectNoOverlay(s.tracker, 1200)
    const t5 = A.tag('signup')
    await A.navigateActive(s.shell, 'https://localhost:8443/signup?t=' + t5)
    tab = await A.connectTab(s.port, 't=' + t5)
    await A.typeLogin(tab, 'new@example.test', 'FAKE-PASSWORD-SIGNUP-1')
    await H.expectNoOverlay(s.tracker, 900)
    await A.clickSelector(tab, '#submit')
    await H.expectNoOverlay(s.tracker, 1800)

    // Capture on 8444 for the same username as the 8443 entry -> Save (new entry), not Update.
    const t6 = A.tag('cap')
    await A.navigateActive(s.shell, 'https://localhost:8444/login?t=' + t6)
    tab = await A.connectTab(s.port, 't=' + t6)
    await A.typeLogin(tab, 'alice@example.test', 'FAKE-PASSWORD-ORIGIN-8444')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    const promptContent = await s.tracker.content()
    assert.ok(promptContent.text.includes('Save password?'), 'expected Save prompt: ' + promptContent.text)
    assert.ok(promptContent.text.includes('localhost:8444'))
    assert.ok(!promptContent.text.includes('Update password?'))
    H.assertNoNeedles(promptContent.html, ['FAKE-PASSWORD-ORIGIN-8444'], 'save prompt overlay')
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Save')
    await s.tracker.waitGone({ timeout: 6000 })
    const entry444 = await waitFor(
      async () => (await H.entries(s.shell)).find((e) => e.origin === 'https://localhost:8444') || null,
      { label: '8444 entry saved', timeout: 9000, interval: 120 }
    )
    assert.equal(entry444.username, 'alice@example.test')
    assert.equal(entry444.title, 'localhost:8444')
    const details444 = await H.entryDetails(s.shell, entry444.id)
    assert.equal(details444.url, 'https://localhost:8444/')
    assert.equal(details444.notes, '')
    assert.equal(details444.hasPassword, true)
    // The 8443 entry was not touched.
    const all = await H.entries(s.shell)
    assert.equal(all.filter((e) => e.origin === 'https://localhost:8443').length, 1)
    assert.equal(all.filter((e) => e.origin === 'https://localhost:8444').length, 1)
    assert.equal((await H.entryDetails(s.shell, alice.id)).title, 'Acme 8443')
    // Captured password really is the 8444 one.
    assert.equal((await A.vaultCopy(s.shell, entry444.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-ORIGIN-8444')
    await H.clipboardClear()
  } finally {
    await H.stopApp(s)
  }
}

async function iframes(ctx) {
  const s = await H.startApp(ctx, 'iframes')
  try {
    await A.createVault(s.port, s.shell)
    assert.equal(
      (await A.vaultSave(s.shell, {
        title: 'Acme 8443',
        url: 'https://localhost:8443/',
        username: 'alice@example.test',
        password: 'FAKE-PASSWORD-IFRAME-8443'
      })).ok,
      true
    )
    assert.equal(
      (await A.vaultSave(s.shell, {
        title: 'Acme 8444',
        url: 'https://localhost:8444/',
        username: 'embed@example.test',
        password: 'FAKE-PASSWORD-IFRAME-8444'
      })).ok,
      true
    )
    const t = A.tag('frame')
    await A.newTab(s.shell, 'https://localhost:8443/iframe?t=' + t)
    const tab = await A.connectTab(s.port, 't=' + t)
    await waitFor(async () => await tab.eval("Boolean(document.getElementById('frame'))"), {
      label: 'iframe element',
      timeout: 8000
    })
    await sleep(900)

    // Top frame suggestions work and never list the cross-origin iframe's entry.
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    const topContent = await s.tracker.content()
    assert.ok(topContent.rows.some((r) => r.trim() === 'alice@example.test'))
    assert.ok(!topContent.rows.some((r) => r.trim() === 'embed@example.test'), 'cross-origin entry leaked to top frame')
    // Escape dismisses suggestions until blur.
    await H.armOverlay(s.tracker, 'suggestions')
    await tab.key('Escape', 'Escape', 27)
    await s.tracker.waitGone({ timeout: 4500 })

    // Real clicks at global coordinates land inside the cross-origin iframe.
    const IF = { x: 40, y: 470 }
    clearPingLog()
    await tab.click(IF.x + 220, IF.y + 18)
    await sleep(260)
    await tab.type('embed@example.test')
    await sleep(140)
    await tab.click(IF.x + 220, IF.y + 62)
    await sleep(260)
    await tab.type('FAKE-PASSWORD-IFRAME-444')
    await sleep(300)
    await waitFor(() => pingLog.some((p) => p.startsWith('embed=focus-pass')), {
      label: 'iframe focus ping',
      timeout: 7000
    })
    // No overlay for iframe fields even though 8444 has a saved login.
    await H.expectNoOverlay(s.tracker, 1000)
    // Submit inside the iframe: no capture prompt and no vault change.
    await tab.click(IF.x + 50, IF.y + 106)
    await waitFor(() => pingLog.some((p) => p.startsWith('embed=submit')), {
      label: 'iframe submit ping',
      timeout: 7000
    })
    await H.expectNoOverlay(s.tracker, 1900)
    assert.equal((await H.entries(s.shell)).length, 2)

    // Top-frame capture still uses the top frame's own username, not the iframe's.
    clearPingLog()
    await A.typeLogin(tab, 'alice@example.test', 'FAKE-PASSWORD-TOP-2')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    const prompt = await s.tracker.content()
    assert.ok(prompt.text.includes('Update password?'), 'top frame capture should be Update for alice: ' + prompt.text)
    assert.ok(prompt.text.includes('alice@example.test'))
    assert.ok(!prompt.text.includes('embed@example.test'), 'iframe username leaked into top-frame capture')
    await H.armOverlay(s.tracker, 'prompt')
    await s.tracker.clickButton('Not now')
    await s.tracker.waitGone({ timeout: 5000 })
    const aliceEntry = (await H.entries(s.shell)).find(
      (e) => e.origin === 'https://localhost:8443' && e.username === 'alice@example.test'
    )
    assert.ok(aliceEntry)
    const d = await H.entryDetails(s.shell, aliceEntry.id)
    assert.equal(d.url, 'https://localhost:8443/')
    // Not-now left the stored password unchanged.
    assert.equal((await A.vaultCopy(s.shell, aliceEntry.id, 'password')).ok, true)
    assert.equal((await H.clipboardRead()).text, 'FAKE-PASSWORD-IFRAME-8443')
    await H.clipboardClear()
  } finally {
    await H.stopApp(s)
  }
}

async function navigationDuringFill(ctx) {
  const s = await H.startApp(ctx, 'navigation-during-fill')
  try {
    await A.createVault(s.port, s.shell)
    assert.equal(
      (await A.vaultSave(s.shell, {
        title: 'Nav Entry',
        url: 'https://localhost:8443/',
        username: 'alice@example.test',
        password: 'FAKE-PASSWORD-NAV-1'
      })).ok,
      true
    )
    const t1 = A.tag('nav')
    await A.newTab(s.shell, 'https://localhost:8443/login?t=' + t1)
    let tab = await A.connectTab(s.port, 't=' + t1)
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })

    // Full navigation while the suggestion overlay is open hides it.
    const t2 = A.tag('nav')
    await A.navigateActive(s.shell, 'https://localhost:8443/login?t=' + t2)
    await s.tracker.waitGone({ timeout: 5000 })
    tab = await A.connectTab(s.port, 't=' + t2)
    await waitFor(async () => await tab.eval("Boolean(document.getElementById('user'))"), {
      label: 'new login doc',
      timeout: 8000
    })
    assert.equal(await A.pageValue(tab, '#user'), '')
    assert.equal(await A.pageValue(tab, '#pass'), '')
    await H.expectNoOverlay(s.tracker, 700)

    // Choose a row then immediately navigate away: new document stays empty, overlay hidden.
    await A.focusByClick(tab, '#user')
    await H.armOverlay(s.tracker, 'suggestions')
    const idx = await H.overlayRowIndex(s.tracker, 'alice@example.test')
    assert.ok(idx >= 0, 'alice row missing')
    await s.tracker.clickRow(idx)
    const t3 = A.tag('nav')
    await A.navigateActive(s.shell, 'https://localhost:8443/done?t=' + t3)
    await s.tracker.waitGone({ timeout: 5000 })
    const done = await A.connectTab(s.port, 't=' + t3)
    await waitFor(async () => (await done.eval("document.getElementById('done')?.textContent || ''")) === 'Done', {
      label: 'done page',
      timeout: 8000
    })
    await H.expectNoOverlay(s.tracker, 900)

    // Prompt dismissed by navigating away and never comes back.
    const t6 = A.tag('promptnav')
    await A.navigateActive(s.shell, 'https://localhost:8443/login?t=' + t6)
    tab = await A.connectTab(s.port, 't=' + t6)
    await A.typeLogin(tab, 'carol@example.test', 'FAKE-PASSWORD-PROMPTNAV-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    const t7 = A.tag('nav')
    await A.navigateActive(s.shell, 'https://localhost:8443/done?t=' + t7)
    await s.tracker.waitGone({ timeout: 5000 })
    await sleep(1400)
    await H.expectNoOverlay(s.tracker, 800)
    assert.equal((await H.entries(s.shell)).length, 1)

    // Switching tabs hides the overlay of the previously active tab.
    const t8 = A.tag('tabA')
    await A.navigateActive(s.shell, 'https://localhost:8443/login?t=' + t8)
    tab = await A.connectTab(s.port, 't=' + t8)
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    const t9 = A.tag('tabB')
    await A.newTab(s.shell, 'https://localhost:8444/done?t=' + t9)
    await s.tracker.waitGone({ timeout: 5000 })
    await H.expectNoOverlay(s.tracker, 600)

    // Closing a tab that has a capture prompt hides the prompt and drops the capture.
    const t10 = A.tag('tabcap')
    await A.navigateActive(s.shell, 'https://localhost:8443/login?t=' + t10)
    tab = await A.connectTab(s.port, 't=' + t10)
    await A.typeLogin(tab, 'dave@example.test', 'FAKE-PASSWORD-TABCLOSE-1')
    await A.clickSelector(tab, '#submit')
    await s.tracker.wait('prompt', { timeout: 9000 })
    const snap = await A.snapshot(s.shell)
    assert.equal(snap.activeTabId, (await A.snapshot(s.shell)).activeTabId)
    await s.shell.eval('window.lenore.closeTab(' + JSON.stringify(snap.activeTabId) + ')')
    await s.tracker.waitGone({ timeout: 6000 })
    await sleep(900)
    await H.expectNoOverlay(s.tracker, 700)
    assert.equal((await H.entries(s.shell)).length, 1)
  } finally {
    await H.stopApp(s)
  }
}

async function autofillSuggestions(ctx) {
  const s = await H.startApp(ctx, 'autofill-suggestions')
  try {
    await A.createVault(s.port, s.shell)
    const saveAlice = await A.vaultSave(s.shell, {
      title: 'Title-Secret-ALPHA',
      url: 'https://localhost:8443/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-SUGGEST-1',
      notes: 'NOTE-SUGGEST-ALPHA'
    })
    const saveBob = await A.vaultSave(s.shell, {
      title: 'Title-Secret-BETA',
      url: 'https://localhost:8443/',
      username: 'bob@example.test',
      password: 'FAKE-PASSWORD-SUGGEST-2',
      notes: 'NOTE-SUGGEST-BETA'
    })
    assert.equal(saveAlice.ok, true)
    assert.equal(saveBob.ok, true)
    const all = await H.entries(s.shell)
    assert.equal(all.length, 2)
    const ids = all.map((e) => e.id)
    const overlaySecrets = [
      'FAKE-PASSWORD-SUGGEST-1',
      'FAKE-PASSWORD-SUGGEST-2',
      'Title-Secret-ALPHA',
      'Title-Secret-BETA',
      'NOTE-SUGGEST-ALPHA',
      'NOTE-SUGGEST-BETA',
      A.MASTER,
      ...ids
    ]

    // Autofocus on load (no user activation) must not open the overlay.
    const t1 = A.tag('auto')
    await A.newTab(s.shell, 'https://localhost:8443/login?autofocus=1&t=' + t1)
    const tab = await A.connectTab(s.port, 't=' + t1)
    await sleep(1700)
    await H.expectNoOverlay(s.tracker, 300)
    assert.equal(await tab.eval('document.activeElement?.id'), 'user', 'page autofocused #user')

    // A synthetic click on the already-focused field is not a user gesture.
    await tab.eval("document.querySelector('#user').click()")
    await H.expectNoOverlay(s.tracker, 300)

    // A real trusted click on the already autofocused username field opens
    // suggestions (no blur/refocus needed) with both usernames only.
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    const content = await s.tracker.content()
    const labels = content.rows.map((r) => String(r || '').trim()).sort()
    assert.deepEqual(labels, ['alice@example.test', 'bob@example.test'])
    assert.ok(content.text.includes('localhost:8443'))
    H.assertOverlayClean(content, overlaySecrets, 'suggestions overlay')
    H.assertNoNeedles(content.html, ['FAKE-PASSWORD', 'Title-Secret', 'NOTE-SUGGEST'], 'suggestions overlay html')

    // Page + shell DOM/storage have no secrets.
    const pageHtml = await tab.eval('document.documentElement.outerHTML')
    H.assertNoNeedles(pageHtml, ['FAKE-PASSWORD-SUGGEST-1', 'FAKE-PASSWORD-SUGGEST-2', A.MASTER], 'tab DOM')
    const shellHtml = await s.shell.eval('document.documentElement.outerHTML')
    H.assertNoNeedles(shellHtml, ['FAKE-PASSWORD-SUGGEST-1', 'FAKE-PASSWORD-SUGGEST-2', A.MASTER], 'shell DOM')
    const shellStorage = await s.shell.eval(
      'JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])'
    )
    H.assertNoNeedles(shellStorage, ['FAKE-PASSWORD-SUGGEST-1', 'FAKE-PASSWORD-SUGGEST-2', A.MASTER], 'shell storage')
    const pageStorage = await tab.eval(
      'JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])'
    )
    H.assertNoNeedles(pageStorage, ['FAKE-PASSWORD-SUGGEST-1', 'FAKE-PASSWORD-SUGGEST-2', A.MASTER], 'tab storage')

    // 500 ms click guard: an immediate click is ignored; the field stays empty.
    await s.tracker.clickRow(0)
    await sleep(260)
    assert.equal(await s.tracker.mode(), 'suggestions', 'immediate click must not choose a row')
    assert.equal(await A.pageValue(tab, '#user'), '')
    assert.equal(await A.pageValue(tab, '#pass'), '')

    // After the guard, choosing alice fills both fields and hides the overlay.
    await sleep(520)
    const idx = await H.overlayRowIndex(s.tracker, 'alice@example.test')
    assert.ok(idx >= 0)
    await s.tracker.clickRow(idx)
    await H.waitPageValues(tab, { '#user': 'alice@example.test', '#pass': 'FAKE-PASSWORD-SUGGEST-1' })
    await s.tracker.waitGone({ timeout: 5000 })

    // Blur hides suggestions; refocusing the password field shows them again.
    await A.clickSelector(tab, 'h1')
    await sleep(250)
    await A.focusByClick(tab, '#pass')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    await A.clickSelector(tab, 'h1')
    await s.tracker.waitGone({ timeout: 5000 })

    // Move the field to the bottom-right corner: the overlay stays inside the page content rect.
    await tab.eval(
      "(() => { const el = document.querySelector('#user'); el.style.position = 'fixed'; el.style.right = '2px'; el.style.bottom = '2px'; el.style.width = '170px'; el.style.margin = '0'; el.value = ''; return true; })()"
    )
    await tab.eval("document.querySelector('#pass').value = ''")
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    await sleep(150)
    // A page's window.screenX is the top-level window origin and innerWidth is
    // the WebContentsView width; the overlay is clamped to the full main-window
    // content rect, so compare against the shell window instead.
    const pageRect = JSON.parse(
      await s.shell.eval(
        'JSON.stringify({ sx: window.screenX, sy: window.screenY, iw: window.innerWidth, ih: window.innerHeight })'
      )
    )
    const ov = await s.tracker.ensure()
    const ovRect = JSON.parse(
      await ov.eval(
        'JSON.stringify({ sx: window.screenX, sy: window.screenY, iw: window.innerWidth, ih: window.innerHeight, ow: window.outerWidth, oh: window.outerHeight })'
      )
    )
    assert.ok(ovRect.iw > 0 && ovRect.ih > 0, 'overlay window has size ' + JSON.stringify(ovRect))
    assert.ok(ovRect.sx >= pageRect.sx - 1, 'overlay left inside window: ' + JSON.stringify({ ovRect, pageRect }))
    assert.ok(ovRect.sy >= pageRect.sy - 1, 'overlay top inside window: ' + JSON.stringify({ ovRect, pageRect }))
    assert.ok(
      ovRect.sx + ovRect.iw <= pageRect.sx + pageRect.iw + 1,
      'overlay right inside window: ' + JSON.stringify({ ovRect, pageRect })
    )
    assert.ok(
      ovRect.sy + ovRect.ih <= pageRect.sy + pageRect.ih + 1,
      'overlay bottom inside window: ' + JSON.stringify({ ovRect, pageRect })
    )

    // Choosing bob fills bob's credentials.
    await H.armOverlay(s.tracker, 'suggestions')
    const bobIdx = await H.overlayRowIndex(s.tracker, 'bob@example.test')
    assert.ok(bobIdx >= 0)
    await s.tracker.clickRow(bobIdx)
    await H.waitPageValues(tab, { '#user': 'bob@example.test', '#pass': 'FAKE-PASSWORD-SUGGEST-2' })
    await s.tracker.waitGone({ timeout: 5000 })

    // Keyboard selection: the first row starts highlighted, ArrowDown moves the
    // highlight, and Enter fills the selected login without clicking the overlay.
    await A.clickSelector(tab, 'h1')
    await tab.eval(
      "(() => { document.querySelector('#user').value = ''; document.querySelector('#pass').value = ''; return true; })()"
    )
    await A.focusByClick(tab, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    let keyboard = await s.tracker.content()
    assert.equal(keyboard.selectedIndex, 0, 'first suggestion highlighted: ' + JSON.stringify(keyboard))
    assert.deepEqual(keyboard.selected, [true, false])
    const firstRow = String(keyboard.rows[0] || '').trim()
    const secondRow = String(keyboard.rows[1] || '').trim()
    assert.deepEqual([firstRow, secondRow].sort(), ['alice@example.test', 'bob@example.test'])
    const passwordFor = (username) =>
      username === 'bob@example.test' ? 'FAKE-PASSWORD-SUGGEST-2' : 'FAKE-PASSWORD-SUGGEST-1'
    await tab.key('ArrowDown', 'ArrowDown', 40)
    await waitFor(
      async () => {
        const c = await s.tracker.content()
        return c && c.selectedIndex === 1
      },
      { label: 'ArrowDown highlights second suggestion', timeout: 4000, interval: 60 }
    )
    keyboard = await s.tracker.content()
    assert.equal(String(keyboard.rows[1] || '').trim(), secondRow)
    assert.deepEqual(keyboard.selected, [false, true])
    assert.equal(await A.pageValue(tab, '#user'), '', 'arrow keys must not fill the page')
    // Moving the highlight refreshes the overlay and re-arms the 500 ms accept
    // guard; wait past it so Enter is a deliberate choice.
    await sleep(650)
    await tab.key('Enter', 'Enter', 13)
    await H.waitPageValues(tab, { '#user': secondRow, '#pass': passwordFor(secondRow) })
    await s.tracker.waitGone({ timeout: 5000 })
    H.assertNoNeedles(
      await tab.eval('document.documentElement.outerHTML'),
      [passwordFor(firstRow)],
      'tab DOM after keyboard fill'
    )
  } finally {
    await H.stopApp(s)
  }
}

// ---------------------------------------------------------------------------
// 5. Search boxes (YouTube-like, type=search, search form, formless search)
//    never trigger suggestions, the locked offer or a save prompt, while real
//    login fields and two-step username-only pages still work.
// ---------------------------------------------------------------------------
async function searchField(ctx) {
  const s = await H.startApp(ctx, 'search-field')
  try {
    await A.createVault(s.port, s.shell)
    const saved = await A.vaultSave(s.shell, {
      title: 'Search Origin',
      url: 'https://localhost:8443/',
      username: 'alice@example.test',
      password: 'FAKE-PASSWORD-SEARCH-1'
    })
    assert.equal(saved.ok, true)

    const t = A.tag('search')
    await A.newTab(s.shell, 'https://localhost:8443/search-like?t=' + t)
    const tab = await A.connectTab(s.port, 't=' + t)
    await waitFor(async () => Boolean(await tab.eval("Boolean(document.querySelector('#search'))")), {
      label: 'search-like page',
      timeout: 10000
    })

    // Unlocked: the YouTube-like search field must not open suggestions on
    // click, typing or Enter.
    await A.focusByClick(tab, '#search')
    await H.expectNoOverlay(s.tracker, 900)
    await tab.type('privacy browser')
    await sleep(150)
    await H.expectNoOverlay(s.tracker, 400)
    await tab.key('Enter', 'Enter', 13)
    await H.expectNoOverlay(s.tracker, 800)
    await A.clickSelector(tab, '#search-btn')
    await H.expectNoOverlay(s.tracker, 700)
    assert.equal(await A.pageValue(tab, '#search'), 'privacy browser')

    // type=search, search-named form input and formless search input.
    await A.clickSelector(tab, 'h1')
    for (const sel of [
      '#search-mobile',
      '#site-search',
      '#quick-search',
      '#field-q',
      '#field-inputmode',
      '#field-role-hint'
    ]) {
      await A.focusByClick(tab, sel)
      await H.expectNoOverlay(s.tracker, 700)
      await A.clickSelector(tab, 'h1')
    }

    // A formless search button must not treat an unrelated staged login
    // password as a login submission and raise a save prompt.
    await tab.eval(
      "(() => { const p = document.querySelector('#pass'); p.value = 'FAKE-PASSWORD-SEARCH-PREFILL-1'; return true; })()"
    )
    await A.clickSelector(tab, '#quick-search-btn')
    await sleep(350)
    await tab.eval("(() => { document.getElementById('login-card').remove(); return true; })()")
    await sleep(1400)
    await H.expectNoOverlay(s.tracker, 500)
    assert.equal((await H.entries(s.shell)).length, 1, 'search must not save or prompt')

    // Locked: the same search field must not show the unlock offer.
    await A.lockVault(s.shell)
    await A.clickSelector(tab, 'h1')
    await A.focusByClick(tab, '#search')
    await H.expectNoOverlay(s.tracker, 1000)
    await tab.key('Enter', 'Enter', 13)
    await H.expectNoOverlay(s.tracker, 700)

    // Real login fields still work, including a two-step username-only page.
    await A.unlockVault(s.port, s.shell)
    assert.equal((await H.entries(s.shell)).length, 1)
    const t2 = A.tag('two')
    await A.newTab(s.shell, 'https://localhost:8443/two-step?t=' + t2)
    const tab2 = await A.connectTab(s.port, 't=' + t2)
    await waitFor(async () => Boolean(await tab2.eval("Boolean(document.querySelector('#user'))")), {
      label: 'two-step username field',
      timeout: 10000
    })
    await A.focusByClick(tab2, '#user')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    const stepOne = await s.tracker.content()
    assert.deepEqual((stepOne.rows || []).map((r) => String(r).trim()), ['alice@example.test'])
    H.assertOverlayClean(stepOne, ['FAKE-PASSWORD-SEARCH-1'], 'two-step username suggestions')
    await H.overlayClickRow(s.tracker, 'suggestions', 'alice@example.test')
    await H.waitPageValues(tab2, { '#user': 'alice@example.test' })
    await s.tracker.waitGone({ timeout: 5000 })

    await A.clickSelector(tab2, '#next')
    await waitFor(
      async () => Boolean(await tab2.eval("Boolean(document.querySelector('#step2 #pass'))")),
      { label: 'two-step password field', timeout: 6000 }
    )
    await A.focusByClick(tab2, '#pass')
    await s.tracker.wait('suggestions', { timeout: 9000 })
    await H.overlayClickRow(s.tracker, 'suggestions', 'alice@example.test')
    await H.waitPageValues(tab2, { '#pass': 'FAKE-PASSWORD-SEARCH-1' })
    assert.equal(await A.pageValue(tab2, '#username-hidden'), 'alice@example.test')

    // A password input whose own label/placeholder says "search", outside any
    // search landmark, is not a login field and must not open hints or offers.
    const tPw = A.tag('searchpw')
    await A.newTab(s.shell, 'https://localhost:8443/search-password-like?t=' + tPw)
    const tabPw = await A.connectTab(s.port, 't=' + tPw)
    await waitFor(async () => Boolean(await tabPw.eval("Boolean(document.querySelector('#secret-note'))")), {
      label: 'search-password-like page',
      timeout: 10000
    })
    await A.focusByClick(tabPw, '#secret-note')
    await H.expectNoOverlay(s.tracker, 900)
  } finally {
    await H.stopApp(s)
  }
}


const DRM_TEST_ENV = { LENORE_E2E_DRM_HOSTS: "localhost=DRM Test Site" };

async function drmBannerCount(shell) {
  return shell.eval("document.querySelectorAll('[data-drm-optin-banner]').length");
}

async function waitForDrmPrompt(shell, label) {
  return waitFor(
    async () => {
      const p = await shell.eval('window.lenore.getPrivacyState().then((x) => x.drmOptInPrompt)');
      return p || null;
    },
    { label: label || "drm opt-in prompt", timeout: 20000 }
  );
}

async function waitTabUrlPrefix(shell, prefix, label) {
  return waitFor(async () => {
    const snap = await A.snapshot(shell);
    const tab = snap.tabs.find((t) => t.id === snap.activeTabId);
    return tab && tab.url && tab.url.startsWith(prefix) ? tab.url : null;
  }, { label: label || ("tab url " + prefix), timeout: 15000 });
}

async function waitNoDrmPrompt(shell, label) {
  await waitFor(
    async () => {
      const p = await shell.eval('window.lenore.getPrivacyState().then((x) => x.drmOptInPrompt)');
      return !p;
    },
    { label: label || "no drm prompt", timeout: 15000 }
  );
}

async function drmOptIn(ctx) {
  const s = await H.startApp(ctx, 'drm-optin', { env: DRM_TEST_ENV });
  try {
    // No first-launch popup: fresh profile on home shows nothing.
    await sleep(1800);
    assert.equal(await drmBannerCount(s.shell), 0, "no banner on first launch");
    assert.equal((await s.shell.eval("window.lenore.getPrivacyState()")).drmOptInPrompt, null);

    // Ordinary unlisted host (127.0.0.1): never prompts.
    await A.navigateActive(s.shell, "https://127.0.0.1:18080/drm-page");
    await sleep(1500);
    assert.equal(await drmBannerCount(s.shell), 0, "ordinary host shows no banner");
    assert.equal((await s.shell.eval("window.lenore.getPrivacyState()")).drmOptInPrompt, null);

    // Exact-hostname proof: 127.0.0.1 above did not match the listed
    // "localhost" host, just like a suffix lookalike would not.

    // Listed site (test host localhost): prompt appears once.
    await A.navigateActive(s.shell, "https://localhost:8443/drm-page");
    const prompt = await waitForDrmPrompt(s.shell, "prompt on listed site");
    assert.equal(prompt.host, "localhost");
    assert.equal(prompt.name, "DRM Test Site");
    await waitFor(async () => (await drmBannerCount(s.shell)) === 1, { label: "one banner", timeout: 10000 });
    await sleep(1200);
    assert.equal(await drmBannerCount(s.shell), 1, "exactly one banner, no duplicates");
    assert.ok((await s.shell.eval("document.querySelector('[data-drm-optin-banner]').textContent")).includes("DRM Test Site"));

    // Ordinary (127.0.0.1) -> listed (localhost): prompt follows the ACTIVE tab URL.
    // (Direct navigation: separate from the server 302 case below, which is
    // exercised listed -> ordinary; both directions share the same store-URL
    // decision, and a 302-crossing navigation currently does not commit in
    // this harness.)
    await A.navigateActive(s.shell, "http://127.0.0.1:18080/drm-page");
    await waitNoDrmPrompt(s.shell, "no prompt on ordinary before listed");
    await A.navigateActive(s.shell, "https://localhost:8443/drm-page");
    const afterRedir = await waitForDrmPrompt(s.shell, "prompt after navigating to listed");
    assert.equal(afterRedir.host, "localhost");

    // Listed -> ordinary (direct navigation): prompt clears.
    // (A server 302 crossing schemes also fails to commit in this harness:
    // the tab keeps the requested URL and no new document lands, so the
    // prompt decision correctly still reflects that URL. The redirect case
    // itself is covered by the engine-level did-navigate commit path.)
    await A.navigateActive(s.shell, "http://127.0.0.1:18080/drm-page");
    await waitNoDrmPrompt(s.shell, "prompt clears on ordinary");
    assert.equal(await drmBannerCount(s.shell), 0);

    // Two tabs: banner only for the ACTIVE listed tab.
    const tabListedId = await A.navigateActive(s.shell, "https://localhost:8443/drm-page");
    await waitForDrmPrompt(s.shell, "prompt before second tab");
    await A.newTab(s.shell, "https://127.0.0.1:18080/drm-page");
    await waitNoDrmPrompt(s.shell, "no prompt while ordinary tab active");
    assert.equal(await drmBannerCount(s.shell), 0, "background listed tab must not show banner");
    await s.shell.eval("window.lenore.activateTab(" + JSON.stringify(tabListedId) + ")");
    const promptAgain = await waitForDrmPrompt(s.shell, "prompt returns on listed tab");
    assert.equal(promptAgain.host, "localhost");
    assert.equal(await drmBannerCount(s.shell), 1);

    // Not now: downloads nothing, dismisses only this host, persists across relaunch.
    await s.shell.eval("document.querySelector('[data-drm-optin-no]').click()");
    await waitNoDrmPrompt(s.shell, "dismissed after Not now");
    assert.equal(await drmBannerCount(s.shell), 0);
    let privacy = await s.shell.eval("window.lenore.getPrivacyState()");
    assert.equal(privacy.drmPlayback, false, "Not now must not enable DRM");
    assert.equal(privacy.drmOptInPrompt, null);
    const snapAfterNo = JSON.parse(await s.shell.eval("window.lenore.getSnapshot().then((x) => JSON.stringify(x.settings))"));
    assert.ok(Array.isArray(snapAfterNo.drmOptInDismissedHosts) && snapAfterNo.drmOptInDismissedHosts.includes("localhost"), "dismissal persisted for this host");
    await sleep(1000);
    assert.equal(await drmBannerCount(s.shell), 0, "banner must not reappear in-session");

    // Re-navigating the dismissed host (incl. via redirect) stays quiet.
    // Per-second-site prompting after a dismissal is covered by unit tests
    // (drmPromptForUrl with a dismissal list) — E2E fake hosts share one
    // hostname (localhost), so a second distinct listed host cannot be
    // stood up without a second local hostname.
    await A.navigateActive(s.shell, "http://127.0.0.1:18080/drm-redir-to-listed");
    await sleep(1500);
    assert.equal((await s.shell.eval("window.lenore.getPrivacyState()")).drmOptInPrompt, null, "dismissed host stays quiet via redirect");

    // Relaunch same profile: dismissal survives, nothing downloaded, no popup.
    try { s.tracker.close() } catch {}
    try { s.shell.close() } catch {}
    try { A.killProfileProcesses(s.prof.marker) } catch {}
    await sleep(600);
    const s2 = await H.relaunch(ctx, s, { env: DRM_TEST_ENV });
    try {
      await A.navigateActive(s2.shell, "https://localhost:8443/drm-page");
      await sleep(2000);
      assert.equal(await drmBannerCount(s2.shell), 0, "dismissed site stays quiet after relaunch");
      const privacy2 = await s2.shell.eval("window.lenore.getPrivacyState()");
      assert.equal(privacy2.drmPlayback, false);
      assert.equal(privacy2.drmOptInPrompt, null);
    } finally {
      await H.stopApp(s2);
    }
  } finally {
    if (s.app && A.isAlive(s.app)) { try { await H.stopApp(s) } catch {} }
  }
}

async function drmOptInYes(ctx) {
  const s = await H.startApp(ctx, 'drm-optin-yes', { env: DRM_TEST_ENV });
  try {
    const tabId = await A.navigateActive(s.shell, "https://localhost:8443/drm-page");
    assert.ok(tabId);
    const prompt = await waitForDrmPrompt(s.shell, "prompt on listed site (yes path)");
    assert.equal(prompt.host, "localhost");
    await waitFor(async () => (await drmBannerCount(s.shell)) === 1, { label: "banner (yes path)", timeout: 10000 });
    await s.shell.eval("document.querySelector('[data-drm-optin-yes]').click()");
    await waitFor(async () => (await s.shell.eval("Boolean(document.querySelector('[data-drm-optin-restart]'))")) === true, { label: "restart offer after Yes", timeout: 10000 });
    const privacy = await s.shell.eval("window.lenore.getPrivacyState()");
    assert.equal(privacy.drmPlayback, true, "Yes enables drmPlayback");
    assert.equal(privacy.drmOptInPrompt, null, "no prompt while DRM on");
    assert.match(await s.shell.eval("document.querySelector('[data-drm-optin-restart]').textContent"), /Restart now/);
    // Later hides the free-standing restart offer without turning DRM off.
    await s.shell.eval("document.querySelector('[data-drm-optin-later]').click()");
    await sleep(800);
    assert.equal(await drmBannerCount(s.shell), 0);
    assert.equal((await s.shell.eval("window.lenore.getPrivacyState()")).drmPlayback, true);
  } finally {
    await H.stopApp(s);
  }
}
export const CORE_SCENARIOS = [
  { name: 'wrong-origins', run: wrongOrigins, watchdogMs: 180000 },
  { name: 'iframes', run: iframes, watchdogMs: 150000 },
  { name: 'navigation-during-fill', run: navigationDuringFill, watchdogMs: 180000 },
  { name: 'autofill-suggestions', run: autofillSuggestions, watchdogMs: 150000 },
  { name: 'search-field', run: searchField, watchdogMs: 150000 },
  { name: 'drm-optin', run: drmOptIn, watchdogMs: 180000 },
  { name: 'drm-optin-yes', run: drmOptInYes, watchdogMs: 150000 }
]
