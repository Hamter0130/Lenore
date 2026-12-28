import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, existsSync, readdirSync, statSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { listTargets, Cdp, waitFor, sleep } from './cdp.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(here, '..', '..')
export const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
export const E2E_MAIN = join(ROOT, '.e2e-out', 'main', 'index.js')
export const CERT_HOSTS = 'localhost:8443,localhost:8444,localhost:8445'
export const MASTER = 'Master#1234567'
export const RUN_ID = process.pid + '-' + Date.now().toString(36)
export const PROFILE_ROOT = join(tmpdir(), 'lenore-e2e-profiles-' + RUN_ID)

let profileSeq = 0

export function freshProfile(name) {
  const dirName = 'e2e-' + RUN_ID + '-' + name + '-' + (++profileSeq)
  const profile = join(PROFILE_ROOT, dirName)
  mkdirSync(profile, { recursive: true })
  return { profile, marker: dirName }
}

export function cleanupProfileRoot() {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      rmSync(PROFILE_ROOT, { recursive: true, force: true })
      if (!existsSync(PROFILE_ROOT)) return
    } catch {
      // Chromium helper processes may still hold files briefly.
    }
    try { execFileSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 400'], { stdio: 'ignore' }) } catch {}
  }
}

export function vaultDirForProfile(profile) {
  return join(profile, 'lenore-data', 'vault')
}

export function killProfileProcesses(marker) {
  try {
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | Where-Object { $_.CommandLine -like '*" + marker + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
      ],
      { stdio: 'ignore' }
    )
  } catch {
    // best effort
  }
}

export function launchApp(profile, port, { env = {}, args = [] } = {}) {
  const baseEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith('LENORE_')) baseEnv[k] = v
  }
  const childEnv = { ...baseEnv, LENORE_TEST_CERT_HOSTS: CERT_HOSTS, ...env }
  let controlPath = null
  if (childEnv.LENORE_E2E_POWER_CONTROL === '1') {
    controlPath = join(profile, 'e2e-control.jsonl')
    try { writeFileSync(controlPath, '') } catch {}
    childEnv.LENORE_E2E_POWER_CONTROL = controlPath
  }
  const child = spawn(
    ELECTRON,
    [
      E2E_MAIN,
      '--user-data-dir=' + profile,
      '--remote-debugging-port=' + port,
      // Explicit OverlayScrollbar choice so the app never relaunches itself
      // (a relaunched process would detach from our stdio pipes).
      '--enable-features=OverlayScrollbar:mode/device',
      ...args
    ],
    {
      cwd: ROOT,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe']
    }
  )
  let log = ''
  child.stdout.on('data', (d) => { log += String(d) })
  child.stderr.on('data', (d) => { log += String(d) })
  child.stdin.on('error', () => {})
  let exitInfo = null
  const exited = new Promise((resolveExit) => {
    child.on('exit', (code, signal) => {
      exitInfo = { code, signal }
      resolveExit(exitInfo)
    })
  })
  return {
    child,
    pid: child.pid,
    getLog: () => log,
    getExit: () => exitInfo,
    exited,
    sendControl: (msg) => {
      if (!controlPath) return
      try { appendFileSync(controlPath, JSON.stringify(msg) + '\n') } catch {}
    }
  }
}

export async function killTree(app, { timeout = 8000 } = {}) {
  if (!app || !app.child || app.child.exitCode !== null || app.getExit()) return
  try {
    execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' })
  } catch {
    // already gone
  }
  try {
    await Promise.race([app.exited, sleep(timeout)])
  } catch {}
}

export async function waitExit(app, timeout = 15000) {
  if (app.getExit()) return app.getExit()
  const res = await Promise.race([app.exited, sleep(timeout).then(() => null)])
  if (!res) throw new Error('timed out waiting for app exit')
  return res
}

export function isAlive(app) {
  return Boolean(app && app.child && app.child.exitCode === null && app.getExit() === null)
}

export async function connectTarget(port, match, { timeout = 20000, label } = {}) {
  const t = await waitFor(
    async () => (await listTargets(port)).find((x) => match(x.url || '', x)),
    { label: label || 'target', timeout }
  )
  const cdp = await Cdp.connect(t.webSocketDebuggerUrl)
  cdp.target = t
  return cdp
}

export async function connectShell(port, opts = {}) {
  return connectTarget(port, (u, x) => x.type === 'page' && /index\.html/.test(u), {
    label: 'shell target',
    timeout: 30000,
    ...opts
  })
}

export const connectOverlay = (port, opts = {}) =>
  connectTarget(port, (u) => u.includes('vault-overlay.html'), { label: 'overlay target', ...opts })

export const connectAuth = (port, opts = {}) =>
  connectTarget(port, (u) => u.includes('vault-auth.html'), { label: 'auth target', ...opts })

export async function connectTab(port, urlPart, opts = {}) {
  return connectTarget(
    port,
    (u, x) => x.type === 'page' && u.includes(urlPart) && !u.includes('vault-overlay.html') && !u.includes('vault-auth.html') && !/index\.html/.test(u),
    { label: 'tab ' + urlPart, timeout: 20000, ...opts }
  )
}

export async function connectIframe(port, urlPart, opts = {}) {
  return connectTarget(port, (u, x) => x.type === 'iframe' && u.includes(urlPart), {
    label: 'iframe ' + urlPart,
    timeout: 8000,
    ...opts
  })
}

export async function waitShellReady(shell) {
  await waitFor(async () => await shell.eval('Boolean(window.lenore && window.lenore.getSnapshot)'), {
    label: 'lenore bridge',
    timeout: 25000
  })
  await sleep(350)
}

export async function openApp(profile, port, { env = {}, args = [] } = {}) {
  const app = launchApp(profile, port, { env, args })
  const shell = await connectShell(port)
  await waitShellReady(shell)
  return { app, shell }
}

// --- shell bridge helpers ---------------------------------------------------

export async function shellCall(shell, expr) {
  const raw = await shell.eval(
    'Promise.resolve().then(() => (' + expr + ')).then((r) => JSON.stringify(r === undefined ? null : r))'
  )
  return JSON.parse(raw)
}

export const vaultStatus = (shell) => shellCall(shell, 'window.lenore.vaultStatus()')
export const vaultList = (shell, query) =>
  shellCall(shell, 'window.lenore.vaultList(' + (query === undefined ? '' : JSON.stringify(query)) + ')')
export const vaultSave = (shell, input) =>
  shellCall(shell, 'window.lenore.vaultSave(' + JSON.stringify(input) + ')')
export const vaultCopy = (shell, id, field) =>
  shellCall(shell, 'window.lenore.vaultCopy(' + JSON.stringify(id) + ',' + JSON.stringify(field) + ')')
export const vaultDelete = (shell, id) =>
  shellCall(shell, 'window.lenore.vaultDelete(' + JSON.stringify(id) + ')')
export const vaultExport = (shell) => shellCall(shell, 'window.lenore.vaultExport()')
export const vaultCsvPreview = (shell) => shellCall(shell, 'window.lenore.vaultCsvPreview()')
export const vaultCsvImport = (shell, importId, options) =>
  shellCall(
    shell,
    'window.lenore.vaultCsvImport(' +
      JSON.stringify(importId) +
      ',' +
      JSON.stringify(options || {}) +
      ')'
  )
export const vaultCsvCancel = (shell, importId) =>
  shellCall(shell, 'window.lenore.vaultCsvCancel(' + JSON.stringify(importId) + ')')
export const vaultCsvCleanup = (shell) => shellCall(shell, 'window.lenore.vaultCsvCleanup()')
export const vaultCsvDelete = (shell, importId, confirm) =>
  shellCall(
    shell,
    'window.lenore.vaultCsvDelete(' + JSON.stringify(importId) + ',' + JSON.stringify(confirm) + ')'
  )
export const vaultLockCall = (shell) => shellCall(shell, 'window.lenore.vaultLock()')
export const vaultGetForEdit = (shell, id) =>
  shellCall(shell, 'window.lenore.vaultGetForEdit(' + JSON.stringify(id) + ')')

export async function snapshot(shell) {
  return JSON.parse(
    await shell.eval(
      'window.lenore.getSnapshot().then((s) => JSON.stringify({ activeTabId: s.activeTabId, tabs: s.tabs.map((t) => ({ id: t.id, url: t.url })) }))'
    )
  )
}

export async function navigateActive(shell, url) {
  const snap = await snapshot(shell)
  if (!snap.activeTabId) throw new Error('no active tab')
  await shell.eval('window.lenore.navigateTab(' + JSON.stringify(snap.activeTabId) + ',' + JSON.stringify(url) + ')')
  return snap.activeTabId
}

export async function newTab(shell, url) {
  await shell.eval(
    "(() => { const bs = [...document.querySelectorAll('[data-new-tab]')].filter((b) => b.offsetParent !== null); const b = bs[0] || document.querySelector('[data-new-tab]'); if (b) b.click(); return Boolean(b); })()"
  )
  await sleep(350)
  return navigateActive(shell, url)
}

let tabTagSeq = 0
export function tag(prefix) {
  tabTagSeq += 1
  return prefix + tabTagSeq + 'x' + Math.random().toString(36).slice(2, 6)
}

export async function waitVaultStatus(shell, predicate, label, timeout = 20000) {
  return waitFor(async () => {
    const st = await vaultStatus(shell)
    return predicate(st) ? st : null
  }, { label, timeout })
}

export async function waitLocked(shell, timeout = 8000) {
  return waitVaultStatus(shell, (s) => s.locked === true, 'vault locked', timeout)
}

export async function waitUnlocked(shell, timeout = 20000) {
  return waitVaultStatus(shell, (s) => s.locked === false, 'vault unlocked', timeout)
}

export async function lockVault(shell) {
  const res = await vaultLockCall(shell)
  await waitLocked(shell)
  return res
}

// --- auth window helpers ----------------------------------------------------

export async function openAuth(shell, mode) {
  return shellCall(shell, 'window.lenore.openVaultAuth(' + JSON.stringify(mode) + ')')
}

export async function connectAuthReady(port, { timeout = 15000 } = {}) {
  const auth = await connectAuth(port, { timeout })
  await waitFor(
    async () => await auth.eval("Boolean(window.vaultAuth && document.querySelector('.auth-form input'))"),
    { label: 'auth form', timeout: 12000 }
  )
  await sleep(200)
  return auth
}

export async function waitAuthClosed(port, timeout = 8000) {
  await waitFor(
    async () => !(await listTargets(port)).some((t) => (t.url || '').includes('vault-auth.html')),
    { label: 'auth window closed', timeout, interval: 80 }
  )
  await sleep(250)
}

export async function fillAuthInputs(auth, values) {
  const script = `(() => {
    const vals = ${JSON.stringify(values)};
    const inputs = [...document.querySelectorAll('.auth-form input')];
    if (inputs.length < vals.length) return JSON.stringify({ error: 'not-enough-inputs', count: inputs.length });
    inputs.slice(0, vals.length).forEach((el, i) => {
      const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      d.set.call(el, vals[i]);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return JSON.stringify({ ok: true, count: inputs.length });
  })()`
  const r = JSON.parse(await auth.eval(script))
  if (r.error) throw new Error('fillAuthInputs: ' + JSON.stringify(r))
  await sleep(60)
}

export async function submitAuthForm(auth) {
  await auth.eval("(document.querySelector('.auth-form').requestSubmit(), 'submitted')").catch(() => {})
}

export async function authEval(auth, expr, { timeout = 30000 } = {}) {
  let raw
  try {
    raw = await Promise.race([
      auth.eval(
        'Promise.resolve().then(() => (' + expr + ')).then((r) => JSON.stringify({ value: r === undefined ? null : r })).catch((e) => JSON.stringify({ error: String((e && e.message) || e) }))'
      ),
      sleep(timeout).then(() => null)
    ])
  } catch {
    return { closed: true }
  }
  if (raw === null) return { timeout: true }
  try {
    return JSON.parse(raw)
  } catch {
    return { closed: true }
  }
}

export async function authResult(auth, expr, { timeout = 30000 } = {}) {
  const r = await authEval(auth, expr, { timeout })
  if (r.closed) return { ok: true, closed: true }
  if (r.timeout) throw new Error('auth call timed out: ' + expr)
  if (r.error) throw new Error('auth call failed: ' + r.error)
  return r.value
}

export async function createVault(port, shell, master = MASTER) {
  const opened = await openAuth(shell, 'create')
  if (!opened || !opened.ok) throw new Error('openAuth(create) failed: ' + JSON.stringify(opened))
  const auth = await connectAuthReady(port)
  await fillAuthInputs(auth, [master, master])
  await submitAuthForm(auth)
  await waitVaultStatus(shell, (s) => s.exists === true && s.locked === false, 'vault created and unlocked', 25000)
  await waitAuthClosed(port)
  return auth
}

export async function unlockVault(port, shell, master = MASTER) {
  const opened = await openAuth(shell, 'unlock')
  if (!opened || !opened.ok) throw new Error('openAuth(unlock) failed: ' + JSON.stringify(opened))
  const auth = await connectAuthReady(port)
  await fillAuthInputs(auth, [master])
  await submitAuthForm(auth)
  await waitVaultStatus(shell, (s) => s.locked === false, 'vault unlocked', 25000)
  await waitAuthClosed(port)
  return auth
}

/** Open the restore-from-backup auth window and call restoreBackup directly. */
export async function authRestoreBackup(port, shell, master) {
  const opened = await openAuth(shell, 'restore')
  if (!opened || !opened.ok) throw new Error('openAuth(restore) failed: ' + JSON.stringify(opened))
  const auth = await connectAuthReady(port)
  const result = await authResult(auth, 'window.vaultAuth.restoreBackup(' + JSON.stringify(master) + ')')
  auth.close()
  await sleep(400)
  return result
}

/** Drive the import auth window: pick the overridden path, then import with password. */
export async function authImport(port, shell, master, options) {
  const opened = await openAuth(shell, 'import')
  if (!opened || !opened.ok) throw new Error('openAuth(import) failed: ' + JSON.stringify(opened))
  const auth = await connectAuthReady(port)
  const picked = await authResult(auth, 'window.vaultAuth.pickImportFile()')
  const opts = options ? ', ' + JSON.stringify(options) : ''
  const result = await authResult(auth, 'window.vaultAuth.importFile(' + JSON.stringify(master) + opts + ')')
  return { auth, picked, result }
}

// --- overlay helpers ---------------------------------------------------------

export class OverlayTracker {
  constructor(port) {
    this.port = port
    this.cdp = null
  }
  reset() {
    try { if (this.cdp) this.cdp.close() } catch {}
    this.cdp = null
  }
  async ensure() {
    if (this.cdp) return this.cdp
    const ts = await listTargets(this.port)
    const t = ts.find((x) => typeof x.url === 'string' && x.url.includes('vault-overlay.html'))
    if (!t) return null
    this.cdp = await Cdp.connect(t.webSocketDebuggerUrl)
    return this.cdp
  }
  async mode() {
    try {
      const cdp = await this.ensure()
      if (!cdp) return 'absent'
      const m = await cdp.eval("document.getElementById('vault-overlay-root')?.getAttribute('data-mode') || 'unknown'")
      return m || 'unknown'
    } catch {
      this.reset()
      return 'err'
    }
  }
  async wait(modes, { timeout = 7000, interval = 35, label } = {}) {
    const arr = Array.isArray(modes) ? modes : [modes]
    const t0 = Date.now()
    let last = 'absent'
    while (Date.now() - t0 < timeout) {
      last = await this.mode()
      if (arr.includes(last)) return last
      await sleep(interval)
    }
    throw new Error('overlay mode ' + arr.join('/') + ' not reached; last=' + last + (label ? ' (' + label + ')' : ''))
  }
  async waitGone({ timeout = 5000, interval = 35 } = {}) {
    return this.wait(['hidden', 'absent'], { timeout, interval })
  }
  async content() {
    const cdp = await this.ensure()
    if (!cdp) return null
    const raw = await cdp.eval(`(() => {
      const root = document.getElementById('vault-overlay-root');
      if (!root) return 'null';
      return JSON.stringify({
        mode: root.getAttribute('data-mode'),
        text: root.innerText,
        rows: [...root.querySelectorAll('.row')].map((x) => x.textContent),
        selected: [...root.querySelectorAll('.row')].map((x) => x.getAttribute('aria-selected') === 'true'),
        selectedIndex: [...root.querySelectorAll('.row')].findIndex((x) => x.classList.contains('selected')),
        buttons: [...root.querySelectorAll('button')].map((x) => x.textContent.trim()),
        html: root.innerHTML,
        width: innerWidth,
        height: innerHeight
      });
    })()`)
    return raw && raw !== 'null' ? JSON.parse(raw) : null
  }
  async locationOf(selectorExpr) {
    const cdp = await this.ensure()
    const raw = await cdp.eval(`(() => {
      const target = ${selectorExpr};
      if (!target) return 'null';
      const r = target.getBoundingClientRect();
      return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height });
    })()`)
    return raw && raw !== 'null' ? JSON.parse(raw) : null
  }
  async clickButton(text) {
    const pt = await this.locationOf(
      "[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === " + JSON.stringify(text) + ')'
    )
    if (!pt) throw new Error('overlay button not found: ' + text)
    const cdp = await this.ensure()
    await cdp.click(pt.x, pt.y)
    return pt
  }
  async clickRow(index = 0) {
    const pt = await this.locationOf("document.querySelectorAll('.row')[" + index + ']')
    if (!pt) throw new Error('overlay row not found: ' + index)
    const cdp = await this.ensure()
    await cdp.click(pt.x, pt.y)
    return pt
  }
  close() {
    this.reset()
  }
}

// --- page helpers ------------------------------------------------------------

export async function focusByClick(tab, selector, { settle = 100 } = {}) {
  await waitFor(async () => await tab.eval('Boolean(document.querySelector(' + JSON.stringify(selector) + '))'), {
    label: 'selector ' + selector,
    timeout: 10000
  })
  const rect = JSON.parse(
    await tab.eval(
      '(() => { const el = document.querySelector(' + JSON.stringify(selector) + "); el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width/2, y: r.y + r.height/2 }); })()"
    )
  )
  await tab.click(rect.x, rect.y)
  if (settle) await sleep(settle)
  return rect
}

export async function clickSelector(tab, selector) {
  return focusByClick(tab, selector, { settle: 80 })
}

export async function typeText(tab, text) {
  await tab.type(text)
  await sleep(50)
}

export async function pageValue(tab, selector) {
  return tab.eval('document.querySelector(' + JSON.stringify(selector) + ')?.value ?? null')
}

export async function typeLogin(tab, username, password) {
  await focusByClick(tab, '#user')
  await tab.type(username)
  await sleep(80)
  await focusByClick(tab, '#pass')
  await tab.type(password)
  await sleep(120)
}

export async function rectOf(tab, selector) {
  return JSON.parse(
    await tab.eval(
      '(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return "null"; const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height }); })()'
    )
  )
}

// --- profile file scanning ----------------------------------------------------

export function listProfileFiles(dir) {
  const out = []
  const walk = (d, depth) => {
    if (depth > 7) return
    let entries
    try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const p = join(d, entry.name)
      if (entry.isDirectory()) walk(p, depth + 1)
      else if (entry.isFile()) out.push(p)
    }
  }
  walk(dir, 0)
  return out
}

/**
 * Scan files under a directory for UTF-8 byte needles (fake secrets).
 * Returns [{ file, needle }] for every hit.
 */
export function scanDirForNeedles(dir, needles, { skip = () => false } = {}) {
  const hits = []
  const encoded = needles.filter(Boolean).map((needle) => ({ needle, bytes: Buffer.from(needle, 'utf8') }))
  for (const file of listProfileFiles(dir)) {
    if (skip(file)) continue
    let size = 0
    try { size = statSync(file).size } catch { continue }
    if (size > 80 * 1024 * 1024) continue
    let data
    try { data = readFileSync(file) } catch { continue }
    for (const { needle, bytes } of encoded) {
      if (data.indexOf(bytes) !== -1) hits.push({ file, needle })
    }
  }
  return hits
}

export function readVaultFile(profile, name) {
  return readFileSync(join(vaultDirForProfile(profile), name))
}
