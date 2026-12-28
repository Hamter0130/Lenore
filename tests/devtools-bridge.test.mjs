// Fix 3: the shell renderer must not be able to open DevTools on page tabs
// through the IPC bridge. User-facing DevTools stay on main-process-only paths
// (F12 / Ctrl+Shift+I before-input-event and the native page context menu).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function read(rel) {
  return readFileSync(join(import.meta.dirname, '..', rel), 'utf8')
}

test('shell overlay bridge action union cannot open DevTools', () => {
  const overlay = read('src/preload/bridge/overlay.ts')
  const start = overlay.indexOf('tabAction: (')
  assert.ok(start >= 0, 'overlay bridge must declare tabAction')
  const end = overlay.indexOf('updateFolder:', start)
  assert.ok(end > start)
  const block = overlay.slice(start, end)
  assert.ok(
    !block.includes("'devtools'"),
    'overlay bridge must not expose a devtools tab action'
  )
})

test('main tabAction handler cannot open DevTools from the shell bridge', () => {
  const engine = read('src/main/browserEngine.ts')
  const start = engine.indexOf('  tabAction(')
  assert.ok(start >= 0, 'browserEngine must declare tabAction')
  const end = engine.indexOf('private shortcutTabOrder', start)
  assert.ok(end > start)
  const block = engine.slice(start, end)
  assert.ok(!block.includes("'devtools'"), 'tabAction must not accept devtools')
  assert.ok(!block.includes('openDevTools'), 'tabAction must not open DevTools')
  assert.ok(!block.includes('inspectElement'), 'tabAction must not inspect elements')
})

test('main-process-only DevTools paths remain for keyboard shortcuts and context menu', () => {
  const engine = read('src/main/browserEngine.ts')
  const start = engine.indexOf('  runShortcut(action: string)')
  assert.ok(start >= 0, 'runShortcut must exist')
  const caseAt = engine.indexOf("case 'devtools':", start)
  assert.ok(caseAt >= 0, 'runShortcut must keep the devtools shortcut case')
  const snippet = engine.slice(caseAt, caseAt + 260)
  assert.ok(
    !snippet.includes('tabAction'),
    'keyboard DevTools must use a main-process-only toggle, not the bridge-exposed tabAction'
  )
  assert.match(engine, /openDevTools\(\{\s*mode:\s*'detach'\s*\}\)/)
  const menu = read('src/main/contextMenu.ts')
  assert.match(menu, /label: 'Developer tools'/)
  assert.match(menu, /openDevTools/)
  const index = read('src/main/index.ts')
  assert.match(index, /win\.webContents\.on\('before-input-event'/)
})
