// Arc StorableSidebar.json parser assertions: nested pinned folders must stay
// nested, Spaces/Today/Favorites must be separated, and unknown item kinds
// must be skipped without throwing.
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isArcSidebarExport,
  normalizeArcUrl,
  parseArcSidebar
} from '../src/shared/arcImport.ts'

// ---- Fixture shaped like a real Arc StorableSidebar.json -------------------
// Swift dictionaries are flat [key, value, ...] lists; `containers` pairs each
// kind marker ({global:{}} / {littleBrowser:{}}) with its container.
const tab = (id, parentID, url, title) => ({
  id,
  parentID,
  title,
  data: { tab: { savedURL: url, savedTitle: `${title} (page)` } }
})
const folder = (id, parentID, title, childrenIds, extra = {}) => ({
  id,
  parentID,
  title,
  childrenIds,
  data: { list: {} },
  ...extra
})

const items = [
  // Pinned root container for space-1
  {
    id: 'root-pinned',
    parentID: null,
    data: { itemContainer: { pinned: {} } },
    childrenIds: ['f-work', 't-top', 'easel-1']
  },
  folder('f-work', 'root-pinned', 'Work', ['f-clients', 't-plain', 'sv-1'], {
    customInfo: { iconType: { emoji: '💼' } }
  }),
  folder('f-clients', 'f-work', 'Clients', ['f-deep', 't-client']),
  folder('f-deep', 'f-clients', 'Acme', ['t-deep']),
  tab('t-top', 'root-pinned', 'https://top.example/', 'Top'),
  tab('t-plain', 'f-work', 'http://plain.example/a?b=1', 'Plain'),
  tab('t-client', 'f-clients', 'https://client.example/', 'Client'),
  tab('t-deep', 'f-deep', 'https://deep.example/', 'Deep'),
  // Split view inside a folder: both tabs are kept, in order, flattened.
  {
    id: 'sv-1',
    parentID: 'f-work',
    title: 'Split',
    data: { splitView: { isSplit: true } },
    childrenIds: ['sv-a', 'sv-b']
  },
  tab('sv-a', 'sv-1', 'https://split-a.example/', 'Split A'),
  tab('sv-b', 'sv-1', 'https://split-b.example/', 'Split B'),
  // Non-importable kinds / URLs are skipped.
  tab('t-js', 'f-work', 'javascript:alert(1)', 'Bad JS'),
  tab('t-arc', 'f-work', 'arc://space/123', 'Arc internal'),
  { id: 'easel-1', parentID: 'root-pinned', title: 'Easel', data: { easel: { id: 'e' } } },
  // Unpinned (Today) root: plain tabs plus a folder that must be flattened.
  {
    id: 'root-unpinned',
    parentID: null,
    data: { itemContainer: { unpinned: {} } },
    childrenIds: ['u-tab', 'u-folder']
  },
  tab('u-tab', 'root-unpinned', 'https://today.example/', 'Today One'),
  folder('u-folder', 'root-unpinned', 'Today Folder', ['u-nested']),
  tab('u-nested', 'u-folder', 'https://today2.example/', 'Today Two'),
  // Favorites root: a direct favorite and a folder that must be flattened.
  { id: 'root-favs', parentID: null, data: { itemContainer: {} }, childrenIds: ['fav-1', 'fav-folder'] },
  tab('fav-1', 'root-favs', 'https://mail.example/', 'Mail'),
  folder('fav-folder', 'root-favs', 'Reading', ['fav-2', 'fav-dup']),
  tab('fav-2', 'fav-folder', 'https://news.example/', 'News'),
  tab('fav-dup', 'fav-folder', 'https://mail.example/', 'Mail duplicate'),
  // Space 2 pinned root
  { id: 'root-s2', parentID: null, data: { itemContainer: { pinned: {} } }, childrenIds: ['s2-tab'] },
  tab('s2-tab', 'root-s2', 'file:///C:/notes/todo.html', 'Local notes')
]

const container = {
  spaces: [
    'space-1',
    {
      id: 'space-1',
      title: 'Work',
      profile: { default: {} },
      containerIDs: ['pinned', 'root-pinned', 'unpinned', 'root-unpinned'],
      newContainerIDs: ['pinned', 'root-pinned'],
      customInfo: { iconType: { emoji: '🚀' } }
    },
    'space-2',
    {
      id: 'space-2',
      title: '',
      profile: { default: {} },
      containerIDs: ['pinned', 'root-s2']
    }
  ],
  items,
  topAppsContainerIDs: [{ default: {} }, 'root-favs']
}

const littleContainer = {
  spaces: [
    'little-space',
    { id: 'little-space', title: 'Little Arc', containerIDs: ['pinned', 'little-root'] }
  ],
  items: [
    { id: 'little-root', data: { itemContainer: { pinned: {} } }, childrenIds: ['little-tab'] },
    tab('little-tab', 'little-root', 'https://little.example/', 'Little')
  ]
}

const sidebar = {
  sidebar: {
    containers: [
      { global: {} },
      container,
      { littleBrowser: {} },
      littleContainer
    ]
  }
}

test('detects Arc exports and rejects unrelated JSON', () => {
  assert.equal(isArcSidebarExport(sidebar), true)
  assert.equal(isArcSidebarExport({ sidebar: { containers: [] } }), true)
  assert.equal(isArcSidebarExport({ containers: [] }), true)
  assert.equal(isArcSidebarExport({ bookmarks: [] }), false)
  assert.equal(isArcSidebarExport(null), false)
  assert.equal(isArcSidebarExport('text'), false)
  assert.throws(() => parseArcSidebar({ version: 1 }), /not an Arc StorableSidebar\.json export/)
  assert.throws(() => parseArcSidebar(null), /not an Arc StorableSidebar\.json export/)
  assert.throws(() => parseArcSidebar('nope'), /not an Arc StorableSidebar\.json export/)
  assert.throws(
    () => parseArcSidebar({ sidebar: { containers: [{ global: {} }, { spaces: [], items: [], topAppsContainerIDs: [] }] } }),
    /No Arc Spaces/
  )
})

test('parses Spaces, pinned folders, Today tabs and Favorites without flattening pinned folders', () => {
  const plan = parseArcSidebar(sidebar)
  assert.equal(plan.format, 'arc-sidebar')
  // littleBrowser container must be skipped entirely.
  assert.deepEqual(plan.spaces.map((s) => s.title), ['Work', 'Space 2'])
  assert.equal(plan.spaces[0].emoji, '🚀')

  const work = plan.spaces[0]
  // Top level pinned: folder "Work" then tab "Top" (the easel is skipped).
  assert.deepEqual(work.pinned.map((x) => `${x.type}:${x.type === 'folder' ? x.title : x.title}`), [
    'folder:Work',
    'tab:Top'
  ])
  const workFolder = work.pinned[0]
  assert.equal(workFolder.emoji, '💼')
  assert.deepEqual(
    workFolder.items.map((x) => (x.type === 'folder' ? `folder:${x.title}` : `tab:${x.title}`)),
    ['folder:Clients', 'tab:Plain', 'tab:Split A', 'tab:Split B']
  )
  // Split view flattened in order; unsupported URLs skipped.
  assert.equal(workFolder.items[2].url, 'https://split-a.example/')
  assert.equal(workFolder.items[3].url, 'https://split-b.example/')
  const clients = workFolder.items[0]
  assert.equal(clients.type, 'folder')
  assert.deepEqual(clients.items.map((x) => x.type === 'folder' ? `folder:${x.title}` : `tab:${x.title}`), [
    'folder:Acme',
    'tab:Client'
  ])
  const acme = clients.items[0]
  assert.equal(acme.type, 'folder')
  assert.deepEqual(acme.items.map((x) => x.title), ['Deep'])
  // 4 levels of nesting: Work > Clients > Acme > Deep tab.
  assert.equal(acme.items[0].url, 'https://deep.example/')

  // Today tabs: unpinned root flattened (folder removed), order preserved.
  assert.deepEqual(work.today.map((t) => t.title), ['Today One', 'Today Two'])
  assert.deepEqual(work.today.map((t) => t.url), ['https://today.example/', 'https://today2.example/'])

  // Space 2: file:// URL accepted; untitled Space gets a numbered fallback.
  assert.deepEqual(plan.spaces[1].pinned.map((t) => t.title), ['Local notes'])
  assert.deepEqual(plan.spaces[1].today, [])

  // Favorites: flattened, de-duplicated by URL, shared across Spaces.
  assert.deepEqual(plan.favorites.map((t) => t.title), ['Mail', 'News'])
  assert.deepEqual(plan.favorites.map((t) => t.url), ['https://mail.example/', 'https://news.example/'])

  assert.deepEqual(plan.stats, {
    spaces: 2,
    folders: 3, // Work, Clients, Acme (pinned) — pinned only; Today/Favorites folders flattened
    pinnedTabs: 7, // Top, Plain, Split A, Split B, Client, Deep, Local notes
    todayTabs: 2,
    favorites: 2
  })
})

test('supports direct (unpaired) container/item arrays and parentID-only exports', () => {
  const direct = {
    sidebar: {
      containers: [
        {
          spaces: [{ id: 's1', title: 'Direct', containerIDs: ['pinned', 'rp'] }],
          items: [
            { id: 'rp', data: { itemContainer: { pinned: {} } } },
            folder('nf', 'rp', 'Nested', []),
            tab('child', 'nf', 'https://child.example/', 'Child')
          ]
        }
      ]
    }
  }
  const plan = parseArcSidebar(direct)
  assert.equal(plan.spaces.length, 1)
  assert.equal(plan.spaces[0].pinned[0].type, 'folder')
  assert.equal(plan.spaces[0].pinned[0].items[0].title, 'Child')
  assert.equal(plan.stats.pinnedTabs, 1)
  assert.equal(plan.stats.folders, 1)
})

test('recovers from cycles in Arc data without duplicating or hanging', () => {
  const cyclic = {
    sidebar: {
      containers: [
        { global: {} },
        {
          spaces: ['s', { id: 's', title: 'Loop', containerIDs: ['pinned', 'rp'] }],
          items: [
            { id: 'rp', data: { itemContainer: { pinned: {} } }, childrenIds: ['a'] },
            { id: 'a', parentID: 'rp', title: 'A', data: { list: {} }, childrenIds: ['b', 't1'] },
            { id: 'b', parentID: 'a', title: 'B', data: { list: {} }, childrenIds: ['a', 't2'] },
            tab('t1', 'a', 'https://one.example/', 'One'),
            tab('t2', 'b', 'https://two.example/', 'Two')
          ],
          topAppsContainerIDs: []
        }
      ]
    }
  }
  const plan = parseArcSidebar(cyclic)
  assert.equal(plan.stats.folders, 2)
  assert.equal(plan.stats.pinnedTabs, 2)
})

test('normalizeArcUrl only accepts http(s) and file URLs', () => {
  assert.equal(normalizeArcUrl(' https://Example.com/a '), 'https://example.com/a')
  assert.equal(normalizeArcUrl('http://x.test/'), 'http://x.test/')
  assert.equal(normalizeArcUrl('file:///C:/a.html'), 'file:///C:/a.html')
  assert.equal(normalizeArcUrl('file:///C:/a b.html'), 'file:///C:/a%20b.html')
  assert.equal(normalizeArcUrl('javascript:alert(1)'), null)
  assert.equal(normalizeArcUrl('arc://space'), null)
  assert.equal(normalizeArcUrl('chrome-extension://abc/popup.html'), null)
  assert.equal(normalizeArcUrl(''), null)
  assert.equal(normalizeArcUrl('not a url'), null)
  assert.equal(normalizeArcUrl(42), null)
  // Raw control characters and oversized URLs are rejected, not silently cleaned.
  assert.equal(normalizeArcUrl('https://example.com/\u0000x'), null)
  assert.equal(normalizeArcUrl('https://example.com/\nnewline'), null)
  assert.equal(normalizeArcUrl('https://example.com/\tx'), null)
  assert.equal(normalizeArcUrl('https://example.com/' + 'a'.repeat(4100)), null)
})

test('sanitizes imported titles and emoji, and skips tabs with unsafe URLs', () => {
  const dirty = {
    sidebar: {
      containers: [
        { global: {} },
        {
          spaces: [
            's',
            {
              id: 's',
              title: ' \u0000Work\u202e  Space  ',
              containerIDs: ['pinned', 'rp'],
              customInfo: { iconType: { emoji: '\u0000🔒' } }
            }
          ],
          items: [
            {
              id: 'rp',
              data: { itemContainer: { pinned: {} } },
              childrenIds: ['f', 't-bad-url', 't-long', 'f-emoji']
            },
            folder('f', 'rp', 'A\u200bB\t\tC', ['t1']),
            tab(
              't1',
              'f',
              'https://one.example/',
              'Title\u0007 with\nnewline ' + 'x'.repeat(400)
            ),
            tab('t-bad-url', 'rp', 'https://bad.example/\u0000', 'Bad URL'),
            tab('t-long', 'rp', 'https://long.example/' + 'a'.repeat(4100), 'Long URL'),
            {
              id: 'f-emoji',
              parentID: 'rp',
              title: 'Emoji',
              childrenIds: ['t-emoji'],
              data: { list: {} },
              customInfo: { iconType: { emoji: 'icon-name-too-long' } }
            },
            tab('t-emoji', 'f-emoji', 'https://emoji.example/', 'Emoji Tab')
          ],
          topAppsContainerIDs: []
        }
      ]
    }
  }
  const plan = parseArcSidebar(dirty)
  assert.equal(plan.spaces[0].title, 'Work Space')
  assert.equal(plan.spaces[0].emoji, '🔒')

  const folderNode = plan.spaces[0].pinned.find((x) => x.type === 'folder')
  assert.equal(folderNode.title, 'A B C')
  const tabNode = folderNode.items[0]
  assert.equal(tabNode.title, ('Title with newline ' + 'x'.repeat(400)).slice(0, 200))
  assert.equal(tabNode.title.length, 200)
  const forbidden = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/
  assert.doesNotMatch(tabNode.title, forbidden)
  assert.doesNotMatch(plan.spaces[0].title, forbidden)

  // Unsafe / oversized URLs are dropped entirely; only the nested tabs remain.
  assert.equal(plan.spaces[0].pinned.some((x) => x.type === 'tab'), false)
  assert.equal(plan.stats.pinnedTabs, 2)

  const emojiFolder = plan.spaces[0].pinned.find((x) => x.type === 'folder' && x.title === 'Emoji')
  assert.equal(emojiFolder.emoji, 'icon-nam')
  assert.equal(plan.stats.folders, 2)
  assert.equal(plan.stats.spaces, 1)
})
