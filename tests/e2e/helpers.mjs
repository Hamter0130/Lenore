// Shared helpers for the real-app password-manager E2E scenarios.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import * as A from './app.mjs'
import { sleep, waitFor } from './cdp.mjs'

const CLIP_TOOL = join(A.ROOT, 'tests', 'e2e', 'clipboardTool.cjs')
export const RAW_FORMATS = [
  'ExcludeClipboardContentFromMonitorProcessing',
  'CanIncludeClipboardHistory',
  'CanUploadToCloudClipboard'
]

// --- app lifecycle ----------------------------------------------------------

export async function startApp(ctx, name, { env = {}, prof = null } = {}) {
  const p = prof || A.freshProfile(name)
  const port = ctx.nextPort()
  const opened = await A.openApp(p.profile, port, { env })
  return { app: opened.app, shell: opened.shell, port, prof: p, env, tracker: new A.OverlayTracker(port) }
}

export async function relaunch(ctx, s, { env = {} } = {}) {
  const port = ctx.nextPort()
  const opened = await A.openApp(s.prof.profile, port, { env })
  return { app: opened.app, shell: opened.shell, port, prof: s.prof, env, tracker: new A.OverlayTracker(port) }
}

export async function stopApp(s) {
  if (!s) return
  try { s.tracker.close() } catch {}
  try { s.shell.close() } catch {}
  try { await A.killTree(s.app, { timeout: 5000 }) } catch {}
  if (s.prof && s.prof.marker) A.killProfileProcesses(s.prof.marker)
  await sleep(350)
}

export async function closeViaWindow(s) {
  try { await s.shell.eval("(window.lenore.windowAction('close'), 'ok')") } catch {}
  let exited = false
  try { await A.waitExit(s.app, 15000); exited = true } catch {}
  try { s.tracker.close() } catch {}
  try { s.shell.close() } catch {}
  if (!exited) { try { await A.killTree(s.app, { timeout: 5000 }) } catch {} }
  A.killProfileProcesses(s.prof.marker)
  await sleep(400)
}

/** Wait for a process that is expected to die on its own (crash injection). */
export async function crashAndWait(s) {
  let exit = null
  try { exit = await A.waitExit(s.app, 12000) } catch {}
  try { s.tracker.close() } catch {}
  try { s.shell.close() } catch {}
  A.killProfileProcesses(s.prof.marker)
  await sleep(450)
  return exit
}

// --- clipboard (separate Electron helper process) ---------------------------

export function clipboardRun(cmd, text = '') {
  const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 8)
  const outFile = join(A.PROFILE_ROOT, 'clip-' + stamp + '.json')
  const res = spawnSync(A.ELECTRON, [CLIP_TOOL], {
    env: {
      ...process.env,
      LENORE_CLIP_CMD: cmd,
      LENORE_CLIP_TEXT: text,
      LENORE_CLIP_OUT: outFile
    },
    encoding: 'utf8',
    timeout: 25000,
    windowsHide: true
  })
  if (existsSync(outFile)) {
    const parsed = JSON.parse(readFileSync(outFile, 'utf8'))
    if (parsed && parsed.ok) return parsed
    throw new Error('clipboard tool failed: ' + JSON.stringify(parsed))
  }
  const raw = String(res.stdout || '') + '\n' + String(res.stderr || '')
  const m = raw.match(/@@CLIP@@([\s\S]*?)@@END@@/)
  if (!m) throw new Error('clipboard tool produced no output: ' + raw.slice(0, 500))
  const parsed = JSON.parse(m[1])
  if (!parsed.ok) throw new Error('clipboard tool failed: ' + JSON.stringify(parsed))
  return parsed
}

export const clipboardRead = () => clipboardRun('read')
export const clipboardWriteText = (text) => clipboardRun('write', text)
export const clipboardClear = () => clipboardRun('clear')

/** Check the three Windows exclusion formats are present as DWORD 0. */
export function assertClipboardExcluded(clip) {
  assert.ok(clip && typeof clip === 'object', 'clipboard read result')
  for (const name of RAW_FORMATS) {
    let hex = clip.raw ? clip.raw[name] : null
    if (!hex) {
      const key = (clip.formatNames || []).find((n) => String(n).includes(name))
      if (key && clip.formats) hex = clip.formats[key]
    }
    assert.ok(hex && hex.length >= 8, 'clipboard format missing: ' + name + ' names=' + JSON.stringify(clip.formatNames))
    assert.equal(hex.slice(-8), '00000000', 'clipboard format ' + name + ' not zero DWORD (hex=' + hex + ')')
  }
}

// --- overlay helpers --------------------------------------------------------

export async function armOverlay(tracker, modes = 'suggestions', extra = 760) {
  const mode = await tracker.wait(modes, { timeout: 9000 })
  await sleep(extra)
  return mode
}

export async function overlayRowIndex(tracker, label) {
  const content = await tracker.content()
  if (!content) return -1
  return content.rows.findIndex((r) => String(r || '').trim() === label)
}

export async function overlayClickButton(tracker, mode, text) {
  await armOverlay(tracker, mode)
  await tracker.clickButton(text)
}

export async function overlayClickRow(tracker, mode, label) {
  await armOverlay(tracker, mode)
  const idx = await overlayRowIndex(tracker, label)
  if (idx < 0) {
    const content = await tracker.content()
    throw new Error('overlay row ' + JSON.stringify(label) + ' not found; rows=' + JSON.stringify(content && content.rows))
  }
  await tracker.clickRow(idx)
}

export async function expectNoOverlay(tracker, ms = 1200) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const m = await tracker.mode()
    if (m !== 'hidden' && m !== 'absent') {
      const c = await tracker.content()
      throw new Error('overlay unexpectedly visible in mode ' + m + ' text=' + JSON.stringify(c && c.text))
    }
    await sleep(80)
  }
}

export async function waitPageValues(tab, expected, timeout = 7000) {
  await waitFor(
    async () => {
      for (const [sel, val] of Object.entries(expected)) {
        if ((await A.pageValue(tab, sel)) !== val) return false
      }
      return true
    },
    { label: 'page values ' + JSON.stringify(expected), timeout, interval: 60 }
  )
}

// --- auth window helpers ----------------------------------------------------

export async function clickAuthButton(auth, text) {
  const raw = await auth.eval(
    "(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === " +
      JSON.stringify(text) +
      " && x.offsetParent !== null); if (!b) return 'null'; b.scrollIntoView({ block: 'center', inline: 'center' }); const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()"
  )
  if (!raw || raw === 'null') throw new Error('auth button not visible: ' + text)
  const pt = JSON.parse(raw)
  await auth.click(pt.x, pt.y)
  await sleep(200)
}

export async function authMessage(auth) {
  const raw = await auth.eval(
    "JSON.stringify((() => { const m = document.querySelector('.auth-message'); return m ? { text: m.textContent, isError: m.classList.contains('is-error') } : null; })())"
  )
  return raw && raw !== 'null' ? JSON.parse(raw) : null
}

export async function waitAuthMessage(auth, text, { isError = null, timeout = 20000 } = {}) {
  return waitFor(
    async () => {
      const m = await authMessage(auth)
      if (!m || !m.text.includes(text)) return null
      if (isError !== null && m.isError !== isError) return null
      return m
    },
    { label: 'auth message ' + JSON.stringify(text), timeout, interval: 80 }
  )
}

export async function waitAuthConfirmVisible(auth, timeout = 8000) {
  await waitFor(
    async () =>
      await auth.eval(
        "Boolean(document.querySelector('.auth-confirm') && !document.querySelector('.auth-confirm').hidden)"
      ),
    { label: 'auth confirm box visible', timeout, interval: 80 }
  )
}

export async function authConfirmText(auth) {
  return await auth.eval("document.querySelector('.auth-confirm-text')?.textContent || ''")
}

export async function authTargetPresent(port) {
  const { listTargets } = await import('./cdp.mjs')
  const targets = await listTargets(port)
  return targets.some((t) => String(t.url || '').includes('vault-auth.html'))
}

// --- vault helpers ----------------------------------------------------------

export async function entries(shell) {
  const res = await A.vaultList(shell)
  if (!res.ok) throw new Error('vaultList failed: ' + JSON.stringify(res))
  return res.entries
}

export async function entryByUsername(shell, username) {
  return (await entries(shell)).find((e) => e.username === username) || null
}

export async function waitEntry(shell, username, timeout = 9000) {
  return waitFor(async () => (await entries(shell)).find((e) => e.username === username) || null, {
    label: 'vault entry ' + username,
    timeout,
    interval: 120
  })
}

export async function entryDetails(shell, id) {
  const res = await A.vaultGetForEdit(shell, id)
  if (!res.ok) throw new Error('getForEdit failed: ' + JSON.stringify(res))
  return res.entry
}

export async function waitDetails(shell, id, predicate, label, timeout = 9000) {
  return waitFor(
    async () => {
      const res = await A.vaultGetForEdit(shell, id)
      if (!res.ok) return null
      return predicate(res.entry) ? res.entry : null
    },
    { label: label || 'entry details', timeout, interval: 120 }
  )
}

// --- secret-leak assertions -------------------------------------------------

export function assertNoNeedles(text, needles, label) {
  const haystack = String(text == null ? '' : text)
  for (const needle of needles) {
    if (!needle) continue
    assert.ok(!haystack.includes(needle), label + ': leaked ' + JSON.stringify(needle))
  }
}

export function assertNoNeedlesInDir(dir, needles, label, opts) {
  const hits = A.scanDirForNeedles(dir, needles, opts)
  assert.deepEqual(hits, [], label + ': plaintext secret found in vault files: ' + JSON.stringify(hits))
}

export function assertOverlayClean(content, secrets, label = 'overlay') {
  assert.ok(content, label + ': overlay content missing')
  assertNoNeedles(content.html, secrets, label + ' html')
  assertNoNeedles(content.text, secrets, label + ' text')
  for (const row of content.rows || []) assertNoNeedles(row, secrets, label + ' row')
}

export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function vaultFileNames(profile) {
  return readdirSync(A.vaultDirForProfile(profile))
}

export function preImportFiles(profile) {
  return vaultFileNames(profile).filter((n) => /^vault\.pre-import-.*\.json$/.test(n))
}

export async function readClipboardText() {
  return clipboardRead().text
}

export { A, sleep, waitFor }
