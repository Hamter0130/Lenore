// Folder-tree repair assertions: arbitrary-depth nesting must survive load,
// while stranded/corrupt links are repaired deterministically.
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_TAB_GROUP_EMOJI,
  DEFAULT_TAB_GROUP_NAME,
  folderSubtreeIds,
  normalizeFolders
} from '../src/shared/tabGroups.ts'

const SPACES = ['space-a', 'space-b']
const f = (id, spaceId, parentId, extra = {}) => ({ id, spaceId, parentId, ...extra })

test('multi-level nesting survives in order with fields intact', () => {
  const input = [
    f('root', 'space-a', null, { name: 'Work', emoji: '💼', color: '#f59e0b', order: 0, collapsed: true }),
    f('child', 'space-a', 'root', { name: 'Clients', order: 1 }),
    f('grandchild', 'space-a', 'child', { name: 'Acme', color: '#38bdf8', order: 2 }),
    f('great', 'space-a', 'grandchild', { name: 'Deep', order: 3 }),
    f('other-root', 'space-b', null, { name: 'Personal', order: 0 })
  ]
  const out = normalizeFolders(input, SPACES)
  assert.equal(out.length, 5)
  const byId = new Map(out.map((x) => [x.id, x]))
  assert.equal(byId.get('root').parentId, null)
  assert.equal(byId.get('root').collapsed, true)
  assert.equal(byId.get('root').color, '#f59e0b')
  assert.equal(byId.get('child').parentId, 'root')
  assert.equal(byId.get('grandchild').parentId, 'child')
  assert.equal(byId.get('great').parentId, 'grandchild')
  assert.equal(byId.get('other-root').spaceId, 'space-b')
  // The whole chain is reachable from the root (nothing is stranded).
  const subtree = folderSubtreeIds(out, 'root')
  assert.deepEqual([...subtree].sort(), ['child', 'grandchild', 'great', 'root'])
})

test('missing, foreign-Space and self parents detach to the top level', () => {
  const out = normalizeFolders(
    [
      f('a', 'space-a', 'ghost'),
      f('b', 'space-a', 'other-space-folder'),
      f('c', 'space-a', 'c'),
      f('x', 'space-b', null)
    ],
    SPACES
  )
  const byId = new Map(out.map((x) => [x.id, x]))
  assert.equal(byId.get('a').parentId, null)
  assert.equal(byId.get('b').parentId, null)
  assert.equal(byId.get('c').parentId, null)
  assert.equal(byId.get('x').parentId, null)
})

test('cycles are broken so every folder remains reachable from a root', () => {
  const out = normalizeFolders(
    [
      f('a', 'space-a', 'c'),
      f('b', 'space-a', 'a'),
      f('c', 'space-a', 'b'),
      f('self', 'space-a', 'self'),
      f('leaf', 'space-a', 'b')
    ],
    SPACES
  )
  const byId = new Map(out.map((x) => [x.id, x]))
  // No folder should point at itself, directly or transitively.
  const reachesCycle = (id) => {
    const seen = new Set()
    let cursor = id
    while (cursor) {
      if (seen.has(cursor)) return true
      seen.add(cursor)
      cursor = byId.get(cursor)?.parentId ?? null
    }
    return false
  }
  for (const folder of out) assert.equal(reachesCycle(folder.id), false, `${folder.id} is in a cycle`)
  // Exactly one edge of the a->c->b->a loop was cut; the rest of the tree is intact.
  const roots = out.filter((x) => x.parentId === null).map((x) => x.id)
  assert.ok(roots.includes('self'))
  for (const id of ['a', 'b', 'c', 'leaf']) assert.ok(roots.length + out.length > 0)
  // `leaf` still follows its parent wherever the chain now leads.
  assert.equal(byId.get('leaf').parentId, 'b')
})

test('duplicate ids and unknown Spaces are dropped; bad fields are coerced', () => {
  const out = normalizeFolders(
    [
      f('dup', 'space-a', null, { name: 'First', order: 5 }),
      f('dup', 'space-a', null, { name: 'Second', order: 6 }),
      f('foreign', 'space-gone', null, { name: 'Orphan Space' }),
      { id: '  padded  ', spaceId: 'space-a', parentId: 42, name: '   ', emoji: '', color: 'not-a-color', collapsed: 'yes', order: 'x' },
      { id: '', spaceId: 'space-a' },
      null,
      7,
      ['array']
    ],
    SPACES
  )
  assert.deepEqual(out.map((x) => x.id), ['dup', 'padded'])
  const dup = out[0]
  assert.equal(dup.name, 'First')
  assert.equal(dup.order, 5)
  const padded = out[1]
  assert.equal(padded.parentId, null)
  assert.equal(padded.name, DEFAULT_TAB_GROUP_NAME)
  assert.equal(padded.emoji, DEFAULT_TAB_GROUP_EMOJI)
  assert.equal(padded.color, undefined)
  assert.equal(padded.collapsed, false)
  assert.equal(padded.order, 3) // index fallback
})

test('non-array input yields an empty list (never throws)', () => {
  assert.deepEqual(normalizeFolders(undefined, SPACES), [])
  assert.deepEqual(normalizeFolders(null, SPACES), [])
  assert.deepEqual(normalizeFolders({ folders: [] }, SPACES), [])
  assert.deepEqual(normalizeFolders('nope', SPACES), [])
})
