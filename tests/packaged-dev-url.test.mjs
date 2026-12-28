// Fix 2: packaged builds must ignore ELECTRON_RENDERER_URL everywhere —
// renderer loading, URL guards for every privileged window, and the CORS /
// engine wiring in main.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  createRendererUrlGuard,
  createVaultAuthUrlGuard,
  createVaultOverlayUrlGuard,
  resolveDevRendererUrl
} from '../src/main/navigationGuard.ts'

const RENDERER_HTML = 'C:/app/out/renderer/index.html'
const AUTH_HTML = 'C:/app/out/renderer/vault-auth.html'
const OVERLAY_HTML = 'C:/app/out/renderer/vault-overlay.html'
const DEV_URL = 'http://localhost:5173'

test('resolveDevRendererUrl ignores the dev URL in packaged builds', () => {
  assert.equal(resolveDevRendererUrl(DEV_URL, true), undefined)
  assert.equal(resolveDevRendererUrl(DEV_URL + '/index.html', true), undefined)
  assert.equal(resolveDevRendererUrl(DEV_URL, false), DEV_URL)
  assert.equal(resolveDevRendererUrl('  ' + DEV_URL + '  ', false), DEV_URL)
  assert.equal(resolveDevRendererUrl('', false), undefined)
  assert.equal(resolveDevRendererUrl(undefined, false), undefined)
  assert.equal(resolveDevRendererUrl(null, false), undefined)
  assert.equal(resolveDevRendererUrl(123, false), undefined)
})

test('createRendererUrlGuard ignores ELECTRON_RENDERER_URL when packaged', () => {
  const packaged = createRendererUrlGuard(RENDERER_HTML, DEV_URL, { isPackaged: true })
  assert.equal(packaged(DEV_URL + '/'), false)
  assert.equal(packaged(DEV_URL + '/index.html'), false)
  assert.equal(packaged(DEV_URL + '/index.html?mode=sidebar-flyout'), false)
  assert.equal(packaged(pathToFileURL(RENDERER_HTML).toString()), true)

  const dev = createRendererUrlGuard(RENDERER_HTML, DEV_URL, { isPackaged: false })
  assert.equal(dev(DEV_URL + '/index.html?mode=popup'), true)
  assert.equal(dev('http://localhost:9999/index.html'), false)
  assert.equal(dev(pathToFileURL(RENDERER_HTML).toString()), true)

  // Default (no options) keeps development behaviour for existing callers.
  const defaulted = createRendererUrlGuard(RENDERER_HTML, DEV_URL)
  assert.equal(defaulted(DEV_URL + '/index.html'), true)
})

test('vault auth URL guard ignores the dev URL when packaged', () => {
  const packaged = createVaultAuthUrlGuard(AUTH_HTML, DEV_URL, { isPackaged: true })
  assert.equal(packaged(DEV_URL + '/vault-auth.html?mode=unlock'), false)
  assert.equal(packaged(DEV_URL + '/vault-auth.html'), false)
  assert.equal(packaged(pathToFileURL(AUTH_HTML).toString()), true)

  const dev = createVaultAuthUrlGuard(AUTH_HTML, DEV_URL, { isPackaged: false })
  assert.equal(dev(DEV_URL + '/vault-auth.html?mode=unlock'), true)
  assert.equal(dev(DEV_URL + '/index.html'), false)
  assert.equal(dev(pathToFileURL(AUTH_HTML).toString()), true)
})

test('vault overlay URL guard ignores the dev URL when packaged', () => {
  const packaged = createVaultOverlayUrlGuard(OVERLAY_HTML, DEV_URL, { isPackaged: true })
  assert.equal(packaged(DEV_URL + '/vault-overlay.html?skin=journal'), false)
  assert.equal(packaged(DEV_URL + '/vault-overlay.html'), false)
  assert.equal(packaged(pathToFileURL(OVERLAY_HTML).toString()), true)

  const dev = createVaultOverlayUrlGuard(OVERLAY_HTML, DEV_URL, { isPackaged: false })
  assert.equal(dev(DEV_URL + '/vault-overlay.html?skin=default'), true)
  assert.equal(dev(DEV_URL + '/index.html'), false)
  assert.equal(dev(pathToFileURL(OVERLAY_HTML).toString()), true)
})

function readMain(rel) {
  return readFileSync(join(import.meta.dirname, '..', rel), 'utf8')
}

test('main gates every dev renderer URL through resolveDevRendererUrl and app.isPackaged', () => {
  const index = readMain('src/main/index.ts')
  const occurrences = index.match(/resolveDevRendererUrl\(\s*process\.env\['ELECTRON_RENDERER_URL'\],\s*app\.isPackaged\s*\)/g) || []
  assert.ok(occurrences.length >= 5, 'expected all main dev-URL sites gated, found ' + occurrences.length)
  const rawUses = index.match(/process\.env\['ELECTRON_RENDERER_URL'\]/g) || []
  assert.equal(
    rawUses.length,
    occurrences.length,
    'every process.env.ELECTRON_RENDERER_URL read must go through resolveDevRendererUrl(raw, app.isPackaged)'
  )
  assert.match(index, /createRendererUrlGuard\([^\n]*app\.isPackaged/)
})

test('BrowserEngine and auth/overlay windows gate dev URLs and guards when packaged', () => {
  const engine = readMain('src/main/browserEngine.ts')
  assert.match(engine, /resolveDevRendererUrl\(rendererUrl,\s*app\.isPackaged\)/)
  assert.match(engine, /createRendererUrlGuard\(rendererHtmlPath,[^\n]*isPackaged:\s*app\.isPackaged/)

  const auth = readMain('src/main/vaultAuthWindow.ts')
  assert.match(auth, /resolveDevRendererUrl\(deps\.devRendererUrl,\s*app\.isPackaged\)/)
  assert.match(auth, /createVaultAuthUrlGuard\([^\n]*isPackaged:\s*app\.isPackaged/)

  const overlay = readMain('src/main/vaultOverlayWindow.ts')
  assert.match(overlay, /resolveDevRendererUrl\(deps\.devRendererUrl,\s*app\.isPackaged\)/)
  assert.match(overlay, /createVaultOverlayUrlGuard\([^\n]*isPackaged:\s*app\.isPackaged/)
})
