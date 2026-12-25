// Per-Workspace isolated sessions: canonical `persist:workspace-<key>`
// partition naming, legacy partition/folder migration helpers, shield rule
// re-keying, and the workspace button click contract (left = switch,
// right = edit) across the sidebar, top bar, notch strip and Futuristic menu.
// Run with: npm run test:unit  (tests/workspace-session.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  WORKSPACE_PARTITION_PREFIX,
  canonicalSpacePartition,
  isPersistedPartition,
  legacyWorkspacePartitions,
  partitionDirName,
  remapShieldSiteRules,
  workspacePartitionKey,
  workspaceSessionPartition
} from '../src/shared/workspaceSession.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('canonical partition is persist:workspace-<key> derived from the Space id', () => {
  assert.equal(WORKSPACE_PARTITION_PREFIX, 'persist:workspace-')
  assert.equal(workspacePartitionKey('space-personal'), 'personal')
  assert.equal(workspaceSessionPartition('space-personal'), 'persist:workspace-personal')
  assert.equal(workspaceSessionPartition('space-work'), 'persist:workspace-work')
  assert.equal(workspaceSessionPartition('space-school'), 'persist:workspace-school')
  assert.equal(workspaceSessionPartition('space-1a2b3c4d'), 'persist:workspace-1a2b3c4d')
  assert.equal(canonicalSpacePartition({ id: 'space-1a2b3c4d', partition: 'persist:space-1a2b3c4d' }), 'persist:workspace-1a2b3c4d')
})

test('keys are folder-safe: sanitized and never empty', () => {
  assert.equal(workspacePartitionKey('space-a b/c:d'), 'a-b-c-d')
  assert.equal(workspacePartitionKey('space-'), 'default')
  assert.equal(workspacePartitionKey(''), 'default')
  assert.equal(workspacePartitionKey('space-__x__'), '__x__')
  for (const id of ['space-a b', 'space-/../evil', 'space-..', 'space-é']) {
    const key = workspacePartitionKey(id)
    assert.match(key, /^[A-Za-z0-9_-]+$/, `safe key for ${id}: ${key}`)
    assert.match(workspaceSessionPartition(id), /^persist:workspace-[A-Za-z0-9_-]+$/)
  }
})

test('every Space gets its own isolated partition (no shared session)', () => {
  const ids = ['space-personal', 'space-work', 'space-school', 'space-1a2b3c4d', 'space-9f8e7d6c']
  const partitions = ids.map(workspaceSessionPartition)
  assert.equal(new Set(partitions).size, ids.length)
  for (const p of partitions) {
    assert.ok(p.startsWith('persist:workspace-'))
    assert.ok(!p.startsWith('persist:space-'), 'never the legacy shared prefix')
  }
})

test('legacy partition candidates cover the old naming schemes', () => {
  // Built-in Spaces stored `persist:space-<name>`.
  assert.deepEqual(legacyWorkspacePartitions('space-personal', 'persist:space-personal'), [
    'persist:space-personal'
  ])
  // Arc-imported / created Spaces stored `persist:space-<8hex>`.
  assert.deepEqual(legacyWorkspacePartitions('space-1a2b3c4d', 'persist:space-1a2b3c4d'), [
    'persist:space-1a2b3c4d',
    'persist:space-1a2b3c4d'
  ].filter((v, i, a) => a.indexOf(v) === i))
  // Stored partition variant `persist:<spaceId>` is picked up as well.
  const candidates = legacyWorkspacePartitions('space-1a2b3c4d', 'persist:space-1a2b3c4d')
  assert.ok(candidates.includes('persist:space-1a2b3c4d'))
  assert.ok(!candidates.includes('persist:workspace-1a2b3c4d'), 'canonical is never a legacy source')
  // Already-canonical spaces have nothing left to migrate.
  assert.deepEqual(legacyWorkspacePartitions('space-personal', 'persist:workspace-personal'), ['persist:space-personal'])
  // Non-persistent / empty partitions are ignored.
  assert.deepEqual(legacyWorkspacePartitions('space-x', 'ephemeral:space-x-1'), ['persist:space-x'])
  assert.deepEqual(legacyWorkspacePartitions('space-x', undefined), ['persist:space-x'])
  assert.deepEqual(legacyWorkspacePartitions('space-x', 'bogus'), ['persist:space-x'])
})

test('partitionDirName maps persist partitions to Electron Partitions folder names', () => {
  assert.equal(isPersistedPartition('persist:workspace-work'), true)
  assert.equal(isPersistedPartition('ephemeral:space-work-1'), false)
  assert.equal(partitionDirName('persist:workspace-work'), 'workspace-work')
  assert.equal(partitionDirName('persist:space-personal'), 'space-personal')
  assert.equal(partitionDirName('persist:bad/name'), null)
  assert.equal(partitionDirName('persist:'), null)
  assert.equal(partitionDirName('ephemeral:space-work-1'), null)
  // Legacy and canonical folder names differ, so the load-time folder rename
  // actually moves the Chromium session across.
  assert.notEqual(partitionDirName('persist:space-personal'), partitionDirName('persist:workspace-personal'))
})

test('shield site rules are re-keyed from legacy to canonical partitions', () => {
  const renames = [{ from: 'persist:space-personal', to: 'persist:workspace-personal' }]
  const rules = {
    'persist:space-personal|example.com': { shields: false },
    'persist:workspace-work|news.test': { scripts: false },
    'malformed-key': { x: 1 }
  }
  const out = remapShieldSiteRules(rules, renames)
  assert.deepEqual(Object.keys(out).sort(), [
    'malformed-key',
    'persist:workspace-personal|example.com',
    'persist:workspace-work|news.test'
  ])
  assert.deepEqual(out['persist:workspace-personal|example.com'], { shields: false })
  // Existing canonical rule wins over a colliding legacy rule.
  const collision = {
    'persist:space-personal|example.com': { shields: false },
    'persist:workspace-personal|example.com': { scripts: true }
  }
  assert.deepEqual(remapShieldSiteRules(collision, renames), {
    'persist:workspace-personal|example.com': { scripts: true }
  })
  // Bad/empty input never throws.
  assert.deepEqual(remapShieldSiteRules(null, renames), {})
  assert.deepEqual(remapShieldSiteRules(undefined, renames), {})
  assert.deepEqual(remapShieldSiteRules([], renames), {})
  assert.deepEqual(remapShieldSiteRules({ a: 1 }, []), { a: 1 })
})

test('store: canonical defaults, load-time folder migration and setting default', () => {
  const store = read('../src/main/store.ts')
  for (const name of ['personal', 'work', 'school']) {
    assert.ok(store.includes(`partition: 'persist:workspace-${name}'`), `initial ${name} partition`)
    assert.ok(!store.includes(`partition: 'persist:space-${name}'`), `no legacy ${name} literal`)
  }
  assert.match(store, /edgeToEdge: 'off',/)
  assert.match(store, /edgeToEdge: normalizeEdgeToEdge\(rawSettings\.edgeToEdge\)/)
  // Load-time canonicalization + one-time partition folder move + rule re-key.
  assert.match(store, /partition: workspaceSessionPartition\(space\.id\),/)
  assert.match(store, /migrateLegacyPartitionDirs\(space\.id, space\.partition\)/)
  assert.match(store, /if \(existsSync\(fromDir\) && !existsSync\(toDir\)\) \{\s*mkdirSync\(root, \{ recursive: true \}\)\s*renameSync\(fromDir, toDir\)/)
  assert.match(store, /join\(app\.getPath\('userData'\), 'Partitions'\)/)
  assert.match(store, /remapShieldSiteRules\(\s*rawSettings\.shieldSiteRules/)
  // Ephemeral Spaces are not folder-migrated (their old data was wiped).
  assert.match(store, /if \(isolation === 'persistent'\) \{\s*partitionRenames\.push\(\.\.\.migrateLegacyPartitionDirs/)
})

test('workspace buttons: left-click switches, right-click opens the editor without OS menu', () => {
  const surfaces = [
    ['../src/renderer/src/components/Sidebar.tsx', 'sidebar'],
    ['../src/renderer/src/components/TopBarTabs.tsx', 'top bar'],
    ['../src/renderer/src/components/NotchTabStrip.tsx', 'notch strip']
  ]
  for (const [rel, label] of surfaces) {
    const src = read(rel)
    // Right-click handler suppresses the native menu before toggling the editor.
    const editorFn = src.slice(src.indexOf('const openSpaceEditor ='), src.indexOf('const editedSpace'))
    assert.ok(editorFn.length > 0, `${label}: openSpaceEditor found`)
    assert.match(editorFn, /e\.preventDefault\(\)/, `${label}: prevents OS context menu`)
    assert.match(editorFn, /e\.stopPropagation\(\)/, `${label}: stops bubbling`)
    assert.match(editorFn, /anchorFromRect\(e\.currentTarget\.getBoundingClientRect\(\)\)/)
    // Left-click helper switches Space immediately and closes any open editor.
    const switchFn = src.slice(src.indexOf('const switchToSpace ='), src.indexOf('const editedSpace'))
    assert.match(switchFn, /setSpaceEditor\(null\)/)
    assert.match(switchFn, /if \(spaceId === activeSpace\.id\) return/)
    assert.match(switchFn, /void window\.lenore\.switchSpace\(spaceId\)/)
    // Every Space chip uses the new contract; none still opens the editor on left-click.
    assert.ok(!/onClick=\{\(e\) => openSpaceEditor/.test(src), `${label}: no left-click editor`)
    assert.ok(src.includes('onContextMenu={(e) => openSpaceEditor(e, '), `${label}: contextmenu editor`)
    assert.ok(src.includes('onClick={() => switchToSpace('), `${label}: click switch`)
    // Accessibility labels describe the new click/right-click behaviour.
    assert.ok(!src.includes('— click to edit'), `${label}: stale click-to-edit titles`)
  }
  // Sidebar covers all four chip sites: collapsed avatar, rail chips, expanded
  // header trigger and the bottom switcher.
  const sidebar = read('../src/renderer/src/components/Sidebar.tsx')
  assert.equal((sidebar.match(/onContextMenu=\{\(e\) => openSpaceEditor\(e, /g) || []).length, 4)
  assert.ok(sidebar.includes('onClick={() => switchToSpace(activeSpace.id)}'))
  assert.ok(sidebar.includes('onClick={() => switchToSpace(sp.id)}'))
})

test('Futuristic Space popover: left-click switches, right-click edits in place', () => {
  const src = read('../src/renderer/src/components/FtSpacePopover.tsx')
  const row = src.slice(src.indexOf('data-ft-space={sp.id}'), src.indexOf('data-ft-space-edit={sp.id}'))
  assert.match(row, /onClick=\{\(\) => \{\s*onClose\(\)\s*if \(!isCurrent\) void window\.lenore\.switchSpace\(sp\.id\)/)
  assert.match(row, /onContextMenu=\{\(e\) => \{\s*e\.preventDefault\(\)\s*e\.stopPropagation\(\)\s*setEditingId\(sp\.id\)/)
  // The pencil button remains a direct editor entry point.
  assert.match(src, /data-ft-space-edit=\{sp\.id\}[\s\S]{0,160}onClick=\{\(\) => setEditingId\(sp\.id\)\}/)
  assert.ok(!src.includes('if (isCurrent) {'), 'current row no longer opens the editor on left-click')
})
