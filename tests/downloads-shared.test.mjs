// Shared download-list helpers and handoff UI wiring (no Electron needed).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  capDownloadsKeepingHandedOff,
  handedOffEngineLabel,
  handedOffLabel
} from '../src/shared/downloads.ts'
import { IPC_ROLE_POLICIES } from '../src/main/ipcPolicies.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

test('capDownloadsKeepingHandedOff never drops handed-off placeholders', () => {
  const entries = [
    { id: 'regular-1', state: 'completed' },
    { id: 'handed-1', state: 'handed-off' },
    { id: 'regular-2', state: 'progressing' },
    { id: 'handed-2', state: 'handed-off' },
    { id: 'regular-3', state: 'cancelled' },
    { id: 'regular-4', state: 'interrupted' }
  ]
  const kept = capDownloadsKeepingHandedOff(entries, 2)
  assert.deepEqual(
    kept.map((e) => e.id),
    ['regular-1', 'handed-1', 'regular-2', 'handed-2']
  )
  // Under the cap everything stays, and the input array is not mutated.
  const all = capDownloadsKeepingHandedOff(entries, 100)
  assert.equal(all.length, entries.length)
  assert.equal(entries.length, 6)
  // Only handed-off entries: the regular cap does not remove them.
  const onlyHanded = capDownloadsKeepingHandedOff(
    [
      { id: 'h1', state: 'handed-off' },
      { id: 'h2', state: 'handed-off' }
    ],
    0
  )
  assert.deepEqual(
    onlyHanded.map((e) => e.id),
    ['h1', 'h2']
  )
  assert.deepEqual(capDownloadsKeepingHandedOff(entries, 0).map((e) => e.id), [
    'handed-1',
    'handed-2'
  ])
})

test('handed-off labels use the claiming extension name, never a hardcoded manager', () => {
  assert.equal(
    handedOffLabel({ state: 'handed-off', handedOffTo: 'Example Download Manager' }),
    'Handed to Example Download Manager'
  )
  assert.equal(handedOffLabel({ state: 'handed-off' }), 'Handed off')
  assert.equal(handedOffLabel({ state: 'handed-off', handedOffTo: 'external' }), 'Handed off')
  for (const state of ['progressing', 'paused', 'completed', 'cancelled', 'interrupted']) {
    assert.equal(handedOffLabel({ state, handedOffTo: 'Example Download Manager' }), undefined, state)
  }
  assert.equal(
    handedOffEngineLabel({ state: 'handed-off', handedOffTo: 'Example Download Manager' }),
    'Example Download Manager (external download manager)'
  )
  assert.equal(handedOffEngineLabel({ state: 'handed-off' }), 'External download manager')
  assert.equal(
    handedOffEngineLabel({ state: 'completed', handedOffTo: 'Example Download Manager' }),
    undefined
  )
})

test('extensions popover can toggle extensions through the popup bridge and IPC allowlist', () => {
  const roles = IPC_ROLE_POLICIES['lenore:extensions-set-enabled'] || []
  assert.ok(roles.includes('shell'), 'shell Settings can still toggle extensions')
  assert.ok(roles.includes('popup'), 'Extensions popover can toggle extensions')
  const bridge = read('src/preload/bridge/popup.ts')
  assert.match(
    bridge,
    /setExtensionEnabled: \(id: string, enabled: boolean\): Promise<InstalledExtension\[\]> =>/
  )
  assert.match(
    bridge,
    /ipcRenderer\.invoke\('lenore:extensions-set-enabled', \{ id, enabled \}\)/
  )
  const menu = read('src/renderer/src/components/ExtensionsMenu.tsx')
  assert.match(menu, /window\.lenore\s*\n?\s*\.setExtensionEnabled\(ext\.id, next\)/)
})

test('download-in-lenore IPC is registered for the shell/popup and exposed in the popup bridge', () => {
  assert.ok(IPC_ROLE_POLICIES['lenore:download-in-lenore'], 'policy entry exists')
  const main = read('src/main/index.ts')
  const bridge = read('src/preload/bridge/popup.ts')
  assert.match(
    main,
    /handle\('lenore:download-in-lenore', \(_e, id: string\) => eng\.downloadInLenoreInstead\(id\)\)/
  )
  assert.match(bridge, /downloadInLenoreInstead: \(id: string\): Promise<void> =>/)
  assert.match(bridge, /ipcRenderer\.invoke\('lenore:download-in-lenore', id\)/)
})

test('handoff acceptance is generic, gated on the downloads permission and exact id', () => {
  const engine = read('src/main/browserEngine.ts')
  // No hardcoded download-handler setting or per-manager branching remains.
  assert.doesNotMatch(engine, /downloadHandler/)
  assert.doesNotMatch(engine, /normalizeDownloadHandler/)
  // Claim through cancel/erase after the permission check, with session + name.
  assert.match(
    engine,
    /case 'downloads\.cancel': \{\s+authorize\(null\)[\s\S]{0,1400}claimByDownloadId\(\s+payload\.downloadId,\s+this\.downloadSessionKey\(caller\.session\),\s+this\.extensionNameForId\(extId\)\s+\)/
  )
  assert.match(
    engine,
    /query\.id !== undefined &&\s+this\.downloadHandoff\.claimByDownloadId\(\s+query\.id,\s+this\.downloadSessionKey\(caller\.session\),\s+this\.extensionNameForId\(extId\)\s+\)/
  )
  // Handoff is offered to any loaded extension with the downloads permission
  // (the generic checks below run before handing off).
  assert.match(engine, /this\.extensionsWithDownloadsPermission\(ses\)/)
  assert.match(engine, /this\.sessionHasCookies\(ses, url\)/)
  // No manager-specific ports or names in the handoff path.
  assert.doesNotMatch(engine, /probeDownloadManagerReachable/)
  assert.doesNotMatch(engine, /127\.0\.0\.1.*10007/)
})
