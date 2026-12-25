// Case Files (Noir Evidence Board) shared-logic assertions:
//  - one-time migration of legacy Easel records (mock v1 payload) into hubs
//  - URL / asset sanitizers (javascript:, data:, file: never pass through)
//  - red-string dedupe, last-folder fallback, pin-to-hub, export/import.
// Run with: npm run test:unit  (tests/case-files.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CASE_LIMITS,
  CASE_SCHEMA_VERSION,
  CASE_STICKERS,
  addCaseCard,
  addCaseEvent,
  addCaseFolder,
  addCaseLink,
  addCaseSticker,
  buildCaseCardClipboard,
  buildCaseFilesExport,
  cardMatchesSearch,
  createStarterCaseHub,
  deleteCaseCard,
  deleteCaseFolder,
  ensureCaseFilesHub,
  finalizeCaseUrlInput,
  migrateEaselRecord,
  mergeCaseFilesImport,
  moveCaseFolder,
  normalizeCaseCard,
  normalizeCaseStickers,
  normalizeCaseUrl,
  openCaseFolder,
  parseCaseCardClipboard,
  parseCaseFilesExport,
  pinUrlToEaselHub,
  planEaselMigration,
  removeCaseEvent,
  removeCaseLink,
  removeCaseSticker,
  setCaseHubTitle,
  setGcalClientId,
  updateCaseCard,
  updateCaseFolder,
  updateCaseSticker,
  urlHostname
} from '../src/shared/caseFiles.ts'

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PDF_DATA_URL = 'data:application/pdf;base64,JVBERi0xLjQKJcOkw7zDtsOfCjAKZW5kb2Jq'

// ---- Fixture: legacy Easel payload (pre-Case-Files shape, v1) --------------
const legacyEasel = {
  id: 'easel-legacy-1',
  spaceId: 'space-personal',
  title: 'Research Easel',
  backgroundColor: '#13131a',
  updatedAt: 1700000000000,
  items: [
    {
      id: 'item-note-1',
      type: 'note',
      x: 64,
      y: 64,
      width: 340,
      height: 220,
      title: 'Welcome to Lenore Browser',
      content: 'Ctrl+T: Spotlight Command Bar',
      color: '#2a2442'
    },
    {
      id: 'item-capture-1',
      type: 'capture',
      x: 420,
      y: 120,
      width: 380,
      height: 260,
      url: 'https://news.ycombinator.com/',
      title: 'Hacker News',
      snapshotDataUrl: PNG_DATA_URL,
      lastCapturedAt: 1700000001000,
      refreshIntervalSec: 120
    },
    {
      id: 'item-capture-evil',
      type: 'capture',
      x: 10,
      y: 20,
      url: 'javascript:alert(1)',
      title: 'Bad capture',
      snapshotDataUrl: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='
    },
    { id: 'item-link-legacy', type: 'link', x: 30, y: 40, url: 'https://example.com/docs' }
  ]
}

test('migration: legacy Easel payload becomes a one-folder Case Files hub', () => {
  const hub = migrateEaselRecord(legacyEasel)
  assert.equal(hub.id, 'easel-legacy-1')
  assert.equal(hub.spaceId, 'space-personal')
  assert.equal(hub.title, 'Research Easel')
  assert.equal(hub.schemaVersion, CASE_SCHEMA_VERSION)
  assert.equal(hub.activeFolderId, null)
  assert.deepEqual(hub.events, [])
  assert.equal(hub.gcalClientId, '')
  assert.equal(hub.items, undefined, 'legacy items are not carried on the hub')

  assert.equal(hub.folders.length, 1)
  const folder = hub.folders[0]
  assert.equal(folder.name, 'RESEARCH EASEL')
  assert.equal(folder.links.length, 0)

  const [note, capture, badCapture, legacyLink] = folder.cards
  assert.equal(folder.cards.length, 4)

  // Note card keeps its content and world position.
  assert.equal(note.type, 'note')
  assert.equal(note.title, 'Welcome to Lenore Browser')
  assert.equal(note.content, 'Ctrl+T: Spotlight Command Bar')
  assert.equal(note.x, 64)
  assert.equal(note.y, 64)
  assert.equal(note.priority, 'medium')

  // Live capture card keeps its valid URL + image snapshot + refresh preset.
  assert.equal(capture.type, 'capture')
  assert.equal(capture.url, 'https://news.ycombinator.com/')
  assert.equal(capture.snapshotDataUrl, PNG_DATA_URL)
  assert.equal(capture.refreshIntervalSec, 120)
  assert.equal(capture.lastCapturedAt, 1700000001000)
  assert.equal(capture.content, '')

  // Unsafe legacy data is stripped: javascript: URL and non-image snapshot.
  assert.equal(badCapture.type, 'capture')
  assert.equal(badCapture.url, undefined)
  assert.equal(badCapture.snapshotDataUrl, undefined)

  // Other legacy kinds are folded into notes with their URL as content.
  assert.equal(legacyLink.type, 'note')
  assert.equal(legacyLink.content, 'https://example.com/docs')
})

test('migration: is idempotent and handles empty / corrupted records', () => {
  const once = migrateEaselRecord(legacyEasel)
  const twice = ensureCaseFilesHub(once)
  assert.deepEqual(twice, once)

  const empty = migrateEaselRecord({ id: 'e2', spaceId: 's', title: 'Empty Easel', items: [] })
  assert.equal(empty.folders.length, 1)
  assert.equal(empty.folders[0].name, 'EMPTY EASEL')
  assert.equal(empty.folders[0].cards.length, 0)

  const broken = ensureCaseFilesHub({ id: 'e3', folders: [], items: 'nope', title: '' })
  assert.equal(broken.schemaVersion, CASE_SCHEMA_VERSION)
  assert.equal(broken.folders.length, 1, 'a hub always keeps at least one folder')
  assert.equal(broken.title, 'Case Files')
  assert.ok(broken.folders[0].id)
  assert.equal(ensureCaseFilesHub(null).folders.length, 1)
  assert.equal(ensureCaseFilesHub('garbage').folders.length, 1)
})

test('migration plan: only legacy records are rewritten', () => {
  const migrated = migrateEaselRecord({ id: 'hub-2', title: 'Already Case Files', folders: [] })
  const plan = planEaselMigration([legacyEasel, migrated, { id: 'partially-old', folders: [] }])
  assert.deepEqual(plan.legacyIds, ['easel-legacy-1', 'partially-old'])
  assert.deepEqual(planEaselMigration([migrated]).legacyIds, [])
})

test('URL sanitizer: only http(s) survives', () => {
  assert.equal(normalizeCaseUrl('https://example.com'), 'https://example.com/')
  assert.equal(normalizeCaseUrl('  http://example.com/a?b=1#c  '), 'http://example.com/a?b=1#c')
  assert.equal(normalizeCaseUrl('HTTPS://Example.COM/Path'), 'https://example.com/Path')
  for (const bad of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'data:image/png;base64,AAAA',
    'file:///C:/Windows/win.ini',
    'vbscript:msgbox(1)',
    'mailto:a@b.com',
    'chrome://settings',
    'lenore://home',
    'about:blank',
    '//evil.com',
    '',
    '   ',
    'not a url',
    'https://exa mple.com',
    null,
    undefined,
    42
  ]) {
    assert.equal(normalizeCaseUrl(bad), null, `expected null for ${String(bad)}`)
  }
})

test('URL input finalization and hostname helper', () => {
  assert.equal(finalizeCaseUrlInput('example.com'), 'https://example.com/')
  assert.equal(finalizeCaseUrlInput('  www.example.com/x  '), 'https://www.example.com/x')
  assert.equal(finalizeCaseUrlInput('https://example.com'), 'https://example.com/')
  assert.equal(finalizeCaseUrlInput(''), '')
  assert.equal(finalizeCaseUrlInput('javascript:alert(1)'), null)
  assert.equal(finalizeCaseUrlInput('data:text/html,x'), null)
  assert.equal(urlHostname('https://www.example.com/a'), 'example.com')
  assert.equal(urlHostname('javascript:alert(1)'), '')
  assert.equal(urlHostname('https://sub.example.org/'), 'sub.example.org')
})

test('card sanitizer: blocks unsafe URLs in webpage/link/image content', () => {
  const page = normalizeCaseCard({ type: 'webpage', content: 'javascript:alert(1)', title: 'x' })
  assert.equal(page.content, 'https://example.com/')

  const link = normalizeCaseCard({ type: 'link', content: 'data:text/html,hi', title: 'x' })
  assert.equal(link.content, '')

  const image = normalizeCaseCard({ type: 'image', content: 'javascript:alert(1)' })
  assert.equal(image.content, '')
  const remoteImage = normalizeCaseCard({ type: 'image', content: 'https://cdn.example.com/a.png' })
  assert.equal(remoteImage.content, 'https://cdn.example.com/a.png')

  // Inline assets are only accepted for images and must be raster data:image.
  const withInline = normalizeCaseCard({
    type: 'image',
    content: '',
    assetDataUrl: PNG_DATA_URL,
    assetId: 'asset-abc123'
  })
  assert.equal(withInline.assetId, 'asset-abc123')
  assert.equal(withInline.assetDataUrl, PNG_DATA_URL)
  assert.equal(withInline.assetMime, 'application/octet-stream')

  const htmlInline = normalizeCaseCard({ type: 'image', assetDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' })
  assert.equal(htmlInline.assetDataUrl, undefined)

  const pdfWithInline = normalizeCaseCard({ type: 'pdf', content: 'notes', assetDataUrl: PNG_DATA_URL })
  assert.equal(pdfWithInline.assetDataUrl, undefined)
  assert.equal(pdfWithInline.content, 'notes')

  // Capture card: unsafe URL rejected, safe URL kept, snapshot must be an image.
  const capture = normalizeCaseCard({
    type: 'capture',
    content: 'https://ignored.example',
    url: 'https://ok.example/page',
    snapshotDataUrl: 'data:text/html;base64,PHNjcmlwdD4=',
    refreshIntervalSec: 99999
  })
  assert.equal(capture.content, '')
  assert.equal(capture.url, 'https://ok.example/page')
  assert.equal(capture.snapshotDataUrl, undefined)
  assert.equal(capture.refreshIntervalSec, 300)

  // Typing state: unfinalized URL input is preserved verbatim.
  const typing = normalizeCaseCard({ type: 'webpage', content: 'exa' }, 0, { finalizeUrls: false })
  assert.equal(typing.content, 'exa')
})

test('updateCaseCard: partial URL edits keep raw text; final edits sanitize', () => {
  let hub = ensureCaseFilesHub({
    id: 'hub-1',
    title: 'Board',
    folders: [
      {
        id: 'f-1',
        name: 'MAIN',
        cards: [
          { id: 'c-1', type: 'webpage', title: 'Page', content: 'https://example.com/', x: 10, y: 10 },
          { id: 'c-2', type: 'sticky', title: 'Note', content: 'hello', x: 20, y: 20 }
        ],
        links: [{ id: 'l-1', from: 'c-1', to: 'c-2' }]
      }
    ]
  })

  hub = updateCaseCard(hub, 'f-1', 'c-1', { content: 'docs.exa' }, { finalizeUrls: false })
  assert.equal(hub.folders[0].cards[0].content, 'docs.exa')

  hub = updateCaseCard(hub, 'f-1', 'c-1', { content: 'docs.example.com/guide' })
  assert.equal(hub.folders[0].cards[0].content, 'https://docs.example.com/guide')

  hub = updateCaseCard(hub, 'f-1', 'c-1', { content: 'javascript:alert(1)' })
  assert.equal(hub.folders[0].cards[0].content, 'https://example.com/')

  // Generic patches cannot smuggle capture-only or asset-only fields.
  hub = updateCaseCard(hub, 'f-1', 'c-2', { url: 'https://evil.example', priority: 'critical' })
  assert.equal(hub.folders[0].cards[1].url, undefined)
  assert.equal(hub.folders[0].cards[1].priority, 'critical')
  assert.equal(hub.folders[0].cards[1].id, 'c-2')
})

test('links: pairwise dedupe, self/unknown rejected, card deletion prunes strings', () => {
  const hub0 = ensureCaseFilesHub({
    id: 'hub-1',
    folders: [
      {
        id: 'f-1',
        name: 'MAIN',
        cards: [
          { id: 'a', type: 'sticky', title: 'A', x: 0, y: 0 },
          { id: 'b', type: 'sticky', title: 'B', x: 0, y: 0 },
          { id: 'c', type: 'sticky', title: 'C', x: 0, y: 0 }
        ],
        links: [
          { id: 'l1', from: 'a', to: 'b' },
          { id: 'l2', from: 'b', to: 'a' },
          { id: 'l3', from: 'a', to: 'a' },
          { id: 'l4', from: 'a', to: 'ghost' }
        ]
      }
    ]
  })
  // Malformed / duplicate links are cleaned on load.
  assert.deepEqual(hub0.folders[0].links, [{ id: 'l1', from: 'a', to: 'b' }])

  let hub = addCaseLink(hub0, 'f-1', 'a', 'b')
  assert.equal(hub.folders[0].links.length, 1, 'duplicate pair is ignored')
  hub = addCaseLink(hub, 'f-1', 'b', 'a')
  assert.equal(hub.folders[0].links.length, 1, 'reverse duplicate is ignored')
  hub = addCaseLink(hub, 'f-1', 'a', 'a')
  assert.equal(hub.folders[0].links.length, 1, 'self link is ignored')
  hub = addCaseLink(hub, 'f-1', 'a', 'missing')
  assert.equal(hub.folders[0].links.length, 1, 'unknown endpoint is ignored')

  hub = addCaseLink(hub, 'f-1', 'b', 'c')
  assert.equal(hub.folders[0].links.length, 2)
  const added = hub.folders[0].links[1]
  assert.equal(added.from, 'b')
  assert.equal(added.to, 'c')

  hub = removeCaseLink(hub, 'f-1', added.id)
  assert.equal(hub.folders[0].links.length, 1)
  hub = removeCaseLink(hub, 'f-1', 'does-not-exist')
  assert.equal(hub.folders[0].links.length, 1)

  hub = addCaseLink(hub, 'f-1', 'a', 'c')
  assert.equal(hub.folders[0].links.length, 2)
  hub = deleteCaseCard(hub, 'f-1', 'a')
  assert.deepEqual(hub.folders[0].cards.map((c) => c.id), ['b', 'c'])
  assert.equal(hub.folders[0].links.length, 0, 'strings attached to the deleted card are snipped')
})

test('folders: add / rename / recolor / delete with last-folder fallback', () => {
  let hub = createStarterCaseHub({ id: 'hub-1', spaceId: 's', title: 'Case Files', now: 1 })
  assert.equal(hub.folders.length, 4)

  hub = addCaseFolder(hub, { name: '  new leads  ', colorHex: '#4f2326' })
  const addedFolder = hub.folders[hub.folders.length - 1]
  assert.equal(addedFolder.name, 'NEW LEADS')
  assert.equal(addedFolder.color, '#4f2326')
  assert.equal(addedFolder.textColor, '#f2dede')
  assert.equal(addedFolder.cards.length, 0)

  // Unknown colours fall back to the palette for that index.
  hub = addCaseFolder(hub, { name: 'x'.repeat(40), colorHex: 'url(javascript:1)' })
  const paletteFolder = hub.folders[hub.folders.length - 1]
  assert.equal(paletteFolder.name.length, 22)
  assert.match(paletteFolder.color, /^#[0-9a-f]{6}$/)

  hub = updateCaseFolder(hub, 'f-research', { name: 'field notes', colorHex: '#2e3f4a' })
  const renamed = hub.folders.find((f) => f.id === 'f-research')
  assert.equal(renamed.name, 'FIELD NOTES')
  assert.equal(renamed.color, '#2e3f4a')
  assert.equal(renamed.textColor, '#e8dcc8')

  // Open a folder, then delete that open folder -> returns to the hub.
  hub = openCaseFolder(hub, 'f-welcome')
  assert.equal(hub.activeFolderId, 'f-welcome')
  hub = deleteCaseFolder(hub, 'f-welcome')
  assert.equal(hub.activeFolderId, null)
  assert.equal(hub.folders.some((f) => f.id === 'f-welcome'), false)

  // Deleting some other folder keeps the open folder.
  hub = openCaseFolder(hub, 'f-priority')
  hub = deleteCaseFolder(hub, 'f-research')
  assert.equal(hub.activeFolderId, 'f-priority')

  // Deleting an unknown folder is a no-op.
  const before = hub
  assert.equal(deleteCaseFolder(hub, 'nope'), before)

  // Deleting the last remaining folder never leaves zero folders.
  for (const f of hub.folders.slice(1)) hub = deleteCaseFolder(hub, f.id)
  assert.equal(hub.folders.length, 1)
  hub = openCaseFolder(hub, hub.folders[0].id)
  const lastId = hub.folders[0].id
  hub = deleteCaseFolder(hub, lastId)
  assert.equal(hub.folders.length, 1)
  assert.notEqual(hub.folders[0].id, lastId)
  assert.equal(hub.folders[0].cards.length, 0)
  assert.equal(hub.activeFolderId, null)
})

test('moveCaseFolder: reorders the stack; out-of-range, zero and unknown are no-ops', () => {
  let hub = createStarterCaseHub({ id: 'hub-m', spaceId: 's', title: 'Case Files', now: 1 })
  const ids = () => hub.folders.map((f) => f.id)
  assert.deepEqual(ids(), ['f-welcome', 'f-priority', 'f-research', 'f-batch2'])

  hub = openCaseFolder(hub, 'f-welcome')
  hub = moveCaseFolder(hub, 'f-priority', -1)
  assert.deepEqual(ids(), ['f-priority', 'f-welcome', 'f-research', 'f-batch2'])
  assert.equal(hub.activeFolderId, 'f-welcome', 'moving folders keeps the open folder')

  hub = moveCaseFolder(hub, 'f-priority', 1)
  assert.deepEqual(ids(), ['f-welcome', 'f-priority', 'f-research', 'f-batch2'])

  hub = moveCaseFolder(hub, 'f-batch2', -1)
  assert.deepEqual(ids(), ['f-welcome', 'f-priority', 'f-batch2', 'f-research'])
  const moved = hub.folders.find((f) => f.id === 'f-welcome')
  assert.equal(moved.cards.length, 3, 'folder contents survive reordering')
  assert.equal(moved.links.length, 2)

  // No-ops return the very same hub reference (no redundant IPC push).
  assert.equal(moveCaseFolder(hub, 'f-welcome', -1), hub)
  assert.equal(moveCaseFolder(hub, 'f-research', 1), hub)
  assert.equal(moveCaseFolder(hub, 'f-welcome', 0), hub)
  assert.equal(moveCaseFolder(hub, 'missing-folder', 1), hub)
  assert.equal(moveCaseFolder(hub, 'f-welcome', -5), hub, 'large deltas never leave the stack')

  // Input folder order is untouched (pure function).
  assert.deepEqual(ids(), ['f-welcome', 'f-priority', 'f-batch2', 'f-research'])

  // A large delta moves exactly one step in its direction.
  const stepped = moveCaseFolder(hub, 'f-welcome', 9)
  assert.deepEqual(
    stepped.folders.map((f) => f.id),
    ['f-priority', 'f-welcome', 'f-batch2', 'f-research']
  )
})

test('normalization: duplicate folder/card ids and dangling links are repaired', () => {
  const hub = ensureCaseFilesHub({
    id: 'hub-1',
    title: 'Board',
    folders: [
      {
        id: 'dup',
        name: 'One',
        cards: [
          { id: 'same', type: 'sticky', title: 'A' },
          { id: 'same', type: 'sticky', title: 'B' }
        ],
        links: [{ from: 'same', to: 'ghost' }]
      },
      { id: 'dup', name: 'Two', cards: [], links: [] }
    ],
    activeFolderId: 'ghost-folder',
    events: [{ id: 'e1', text: '  Call  back  ', date: 'Today' }, { id: 'e1', text: 'Second' }, { text: '' }],
    gcalClientId: 'bad id with spaces'
  })
  assert.equal(hub.folders.length, 2)
  assert.notEqual(hub.folders[0].id, hub.folders[1].id)
  assert.notEqual(hub.folders[0].cards[0].id, hub.folders[0].cards[1].id)
  assert.equal(hub.folders[0].links.length, 0)
  assert.equal(hub.activeFolderId, null)
  assert.deepEqual(hub.events.map((e) => e.text), ['Call back', 'Second'])
  assert.notEqual(hub.events[0].id, hub.events[1].id)
  assert.equal(hub.gcalClientId, '')
})

test('pin to hub: adds webpage/link cards to the active or first folder', () => {
  const base = ensureCaseFilesHub({
    id: 'hub-1',
    title: 'Board',
    folders: [
      { id: 'f-1', name: 'ONE', cards: [], links: [] },
      { id: 'f-2', name: 'TWO', cards: [], links: [] }
    ]
  })

  // No active folder -> first folder; title falls back to the hostname.
  let hub = pinUrlToEaselHub(base, { url: 'https://www.example.com/article' })
  assert.equal(hub.folders[0].cards.length, 1)
  assert.equal(hub.folders[0].cards[0].type, 'webpage')
  assert.equal(hub.folders[0].cards[0].title, 'example.com')
  assert.equal(hub.folders[0].cards[0].content, 'https://www.example.com/article')

  // Active folder receives the pin; explicit title + explicit link kind.
  hub = openCaseFolder(hub, 'f-2')
  hub = pinUrlToEaselHub(hub, { url: 'https://docs.example.org/x', title: 'Docs', kind: 'link' })
  assert.equal(hub.folders[1].cards.length, 1)
  assert.equal(hub.folders[1].cards[0].type, 'link')
  assert.equal(hub.folders[1].cards[0].title, 'Docs')

  // Unsafe URLs never create a card.
  const before = hub
  assert.equal(pinUrlToEaselHub(hub, { url: 'javascript:alert(1)' }), before)
  assert.equal(pinUrlToEaselHub(hub, { url: 'file:///etc/passwd' }), before)
})

test('calendar helpers: add/remove events, client id validation', () => {
  let hub = createStarterCaseHub({ id: 'hub-1', spaceId: 's', title: 'Case Files', now: 1 })
  const initial = hub.events.length
  hub = addCaseEvent(hub, '  File motion  ', 'Friday')
  assert.equal(hub.events.length, initial + 1)
  assert.equal(hub.events[0].text, 'File motion')
  assert.equal(hub.events[0].date, 'Friday')
  assert.equal(addCaseEvent(hub, '   '), hub)
  const evId = hub.events[0].id
  hub = removeCaseEvent(hub, evId)
  assert.equal(hub.events.length, initial)
  assert.equal(hub.events.some((e) => e.id === evId), false)

  assert.equal(setGcalClientId(hub, ' 123-abc.apps.googleusercontent.com ').gcalClientId, '123-abc.apps.googleusercontent.com')
  assert.equal(setGcalClientId(hub, 'x<script>').gcalClientId, '')
})

test('search: multi-token, case-insensitive match on card fields', () => {
  const card = normalizeCaseCard({
    id: 'c-1',
    type: 'webpage',
    title: 'Case Law Library',
    content: 'https://law.example.com/statutes',
    priority: 'critical'
  })
  assert.equal(cardMatchesSearch(card, ''), true)
  assert.equal(cardMatchesSearch(card, '   '), true)
  assert.equal(cardMatchesSearch(card, 'LAW'), true)
  assert.equal(cardMatchesSearch(card, 'statutes critical'), true)
  assert.equal(cardMatchesSearch(card, 'webpage law'), true)
  assert.equal(cardMatchesSearch(card, 'statutes high'), false)
  assert.equal(cardMatchesSearch(card, 'missing'), false)
})

test('export / import: bundles assets, regenerates ids, remaps links, merges safely', () => {
  let hub = ensureCaseFilesHub({
    id: 'hub-1',
    title: 'Board',
    folders: [
      {
        id: 'f-1',
        name: 'EVIDENCE',
        color: '#3f4d3b',
        tabOffset: 12,
        cards: [
          { id: 'a', type: 'sticky', title: 'Alpha', content: 'first clue', x: 110, y: 90 },
          { id: 'b', type: 'note', title: 'Beta', content: 'second clue', x: 390, y: 165 },
          {
            id: 'img',
            type: 'image',
            title: 'Photo',
            content: '',
            assetId: 'asset-photo1',
            assetName: 'photo.png',
            assetMime: 'image/png'
          },
          { id: 'doc', type: 'pdf', title: 'Report.pdf', content: 'summary', assetId: 'asset-doc123', assetName: 'report.pdf', assetMime: 'application/pdf' }
        ],
        links: [
          { id: 'l1', from: 'a', to: 'b' },
          { id: 'l2', from: 'b', to: 'img' },
          { id: 'l3', from: 'img', to: 'ghost' }
        ]
      }
    ],
    events: [{ id: 'e1', text: 'Review evidence', date: 'Today' }],
    gcalClientId: '123-abc.apps.googleusercontent.com'
  })
  hub = addCaseLink(hub, 'f-1', 'doc', 'a')

  const json = buildCaseFilesExport(hub, {
    'asset-photo1': PNG_DATA_URL,
    'asset-doc123': PDF_DATA_URL,
    'asset-unused': PNG_DATA_URL
  })
  const doc = JSON.parse(json)
  assert.equal(doc.app, 'lenore.case-files')
  assert.equal(doc.version, 1)
  assert.deepEqual(Object.keys(doc.assets).sort(), ['asset-doc123', 'asset-photo1'])
  assert.deepEqual(
    doc.folders[0].links.map((l) => [l.from, l.to]),
    [
      ['a', 'b'],
      ['b', 'img'],
      ['doc', 'a']
    ]
  )
  assert.equal(new Set(doc.folders[0].links.map((l) => l.id)).size, 3)

  const parsed = parseCaseFilesExport(json)
  assert.ok(parsed)
  assert.equal(parsed.folders.length, 1)
  const folder = parsed.folders[0]
  assert.equal(folder.name, 'EVIDENCE')
  assert.equal(folder.color, '#3f4d3b')
  assert.equal(folder.tabOffset, 12)
  assert.equal(folder.cards.length, 4)

  // Card ids are freshly generated; links point at the new ids.
  const oldIds = new Set(['a', 'b', 'img', 'doc'])
  const newIds = new Set(folder.cards.map((c) => c.id))
  assert.equal([...newIds].some((id) => oldIds.has(id)), false)
  const byTitle = Object.fromEntries(folder.cards.map((c) => [c.title, c.id]))
  assert.deepEqual(
    folder.links.map((l) => [l.from, l.to]),
    [
      [byTitle.Alpha, byTitle.Beta],
      [byTitle.Beta, byTitle.Photo],
      [byTitle['Report.pdf'], byTitle.Alpha]
    ]
  )

  // Image card carries an inline fallback built from the asset table.
  const photo = folder.cards.find((c) => c.title === 'Photo')
  assert.equal(photo.assetId, 'asset-photo1')
  assert.equal(photo.assetDataUrl, PNG_DATA_URL)
  const pdf = folder.cards.find((c) => c.title === 'Report.pdf')
  assert.equal(pdf.assetId, 'asset-doc123')
  assert.equal(pdf.assetDataUrl, undefined)

  // Malformed exports are rejected.
  assert.equal(parseCaseFilesExport('not json'), null)
  assert.equal(parseCaseFilesExport(JSON.stringify({ app: 'other', version: 1, folders: [{}] })), null)
  assert.equal(parseCaseFilesExport(JSON.stringify({ app: 'lenore.case-files', version: 2, folders: [{}] })), null)
  assert.equal(parseCaseFilesExport(JSON.stringify({ app: 'lenore.case-files', version: 1, folders: [] })), null)

  // Imported payloads are sanitized even if the file was hand-edited.
  const hostile = JSON.parse(json)
  hostile.folders[0].cards[0].content = 'javascript:alert(1)'
  hostile.folders[0].name = 'imported'
  const parsedHostile = parseCaseFilesExport(JSON.stringify(hostile))
  assert.ok(parsedHostile)

  // Merge appends a fresh folder, dedupes events, keeps hub identity/title.
  const merged = mergeCaseFilesImport(hub, parsedHostile)
  assert.equal(merged.id, 'hub-1')
  assert.equal(merged.title, 'Board')
  assert.equal(merged.folders.length, 2)
  assert.equal(merged.folders[1].name, 'IMPORTED')
  assert.equal(merged.folders[1].links.length, 3)
  assert.equal(merged.events.length, 1, 'duplicate event text+date is not re-added')
  assert.equal(merged.gcalClientId, hub.gcalClientId)

  // Importing the same folder twice keeps both copies with distinct ids.
  const mergedTwice = mergeCaseFilesImport(merged, parsedHostile)
  assert.equal(mergedTwice.folders.length, 3)
  assert.notEqual(mergedTwice.folders[1].id, mergedTwice.folders[2].id)
  const ids = new Set(mergedTwice.folders[1].cards.map((c) => c.id))
  assert.equal(mergedTwice.folders[2].cards.some((c) => ids.has(c.id)), false)
})

test('clipboard: card payloads and bare URLs parse; junk is ignored', () => {
  const card = normalizeCaseCard({
    id: 'c-9',
    type: 'note',
    title: 'Findings',
    content: 'Line one\nLine two',
    priority: 'high'
  })
  const parsedCard = parseCaseCardClipboard(buildCaseCardClipboard(card))
  assert.ok(parsedCard.card)
  assert.equal(parsedCard.card.title, 'Findings')
  assert.equal(parsedCard.card.type, 'note')

  assert.deepEqual(parseCaseCardClipboard('  https://example.com/x '), { url: 'https://example.com/x' })
  assert.equal(parseCaseCardClipboard('javascript:alert(1)'), null)
  assert.equal(parseCaseCardClipboard('just some text'), null)
  assert.equal(parseCaseCardClipboard(''), null)
  assert.equal(parseCaseCardClipboard('{broken json'), null)

  // A pasted card is re-keyed and normalized before entering a folder.
  let hub = ensureCaseFilesHub({ id: 'h', folders: [{ id: 'f', name: 'F', cards: [], links: [] }] })
  const pasted = normalizeCaseCard({ ...parsedCard.card, id: 'c-new', x: 10, y: 20 })
  hub = addCaseCard(hub, 'f', pasted)
  assert.equal(hub.folders[0].cards.length, 1)
  assert.equal(hub.folders[0].cards[0].id, 'c-new')
  assert.equal(hub.folders[0].cards[0].content, 'Line one\nLine two')

  // Adding a card with a colliding id re-keys it instead of overwriting.
  hub = addCaseCard(hub, 'f', pasted)
  assert.equal(hub.folders[0].cards.length, 2)
  assert.notEqual(hub.folders[0].cards[0].id, hub.folders[0].cards[1].id)
})

test('hub title helper keeps raw typing state, main-side normalize handles blanks', () => {
  const hub = ensureCaseFilesHub({ id: 'h', folders: [] })
  assert.equal(setCaseHubTitle(hub, 'My Board').title, 'My Board')
  assert.equal(setCaseHubTitle(hub, '').title, '')
})

test('stickers: registry ids are unique; normalizer drops unknown art, clamps, dedupes, caps', () => {
  const ids = CASE_STICKERS.map((s) => s.id)
  assert.equal(new Set(ids).size, ids.length, 'sticker registry ids are unique')
  assert.ok(ids.length >= 24, 'bundled sticker set is substantial')
  assert.ok(ids.every((id) => /^[a-z0-9-]+$/.test(id)), 'ids are url/asset safe')
  assert.ok(CASE_STICKERS.every((s) => typeof s.label === 'string' && s.label.length > 0))

  assert.deepEqual(normalizeCaseStickers('nope'), [])
  assert.deepEqual(normalizeCaseStickers([null, 5, 'x', {}, { sticker: 'evil-art', x: 1, y: 1 }]), [])

  const one = normalizeCaseStickers([
    { id: 's1', sticker: ids[0], x: 12.6, y: -4.2, size: 9999, rot: 725 },
    { id: 's1', sticker: ids[1], x: -999999, y: 5, size: 1, rot: -999 }
  ])
  assert.equal(one.length, 2)
  assert.equal(one[0].id, 's1')
  assert.notEqual(one[1].id, 's1', 'duplicate sticker ids are re-keyed')
  assert.equal(one[0].x, 13)
  assert.equal(one[0].y, -4)
  assert.equal(one[0].size, CASE_LIMITS.stickerMaxSize)
  assert.equal(one[0].rot, 180)
  assert.equal(one[1].x, -CASE_LIMITS.stickerCoord)
  assert.equal(one[1].size, CASE_LIMITS.stickerMinSize)
  assert.equal(one[1].rot, -180)

  const defaults = normalizeCaseStickers([{ sticker: ids[2] }])
  assert.equal(defaults.length, 1)
  assert.equal(defaults[0].size, CASE_LIMITS.stickerDefaultSize)
  assert.equal(defaults[0].x, 0)
  assert.equal(defaults[0].rot, 0)
  assert.ok(defaults[0].id)

  const many = Array.from({ length: CASE_LIMITS.stickers + 15 }, (_, i) => ({
    sticker: ids[i % ids.length],
    x: i,
    y: i
  }))
  assert.equal(normalizeCaseStickers(many).length, CASE_LIMITS.stickers)
})

test('stickers: add / update / remove keep table and per-folder board layers isolated', () => {
  let hub = createStarterCaseHub({ id: 'h', spaceId: 's', title: 'Stickers' })
  assert.deepEqual(hub.tableStickers, [])
  assert.ok(hub.folders.every((f) => Array.isArray(f.stickers) && f.stickers.length === 0))

  const [welcome, priority] = hub.folders
  const art = CASE_STICKERS[0].id
  const art2 = CASE_STICKERS[1].id

  // Table sticker
  hub = addCaseSticker(hub, { surface: 'table' }, { sticker: art, x: 40, y: 60, rot: -6 })
  assert.equal(hub.tableStickers.length, 1)
  const tableSticker = hub.tableStickers[0]
  assert.equal(tableSticker.sticker, art)
  assert.equal(tableSticker.size, CASE_LIMITS.stickerDefaultSize)
  assert.equal(tableSticker.rot, -6)
  assert.equal(hub.folders[0].stickers.length, 0, 'table stickers do not leak into folders')

  // Board stickers are per folder
  hub = addCaseSticker(hub, { surface: 'board', folderId: welcome.id }, { sticker: art2, x: 10, y: 20 })
  hub = addCaseSticker(hub, { surface: 'board', folderId: welcome.id }, { sticker: art, x: 30, y: 40 })
  const folderById = (id) => hub.folders.find((f) => f.id === id)
  assert.equal(folderById(welcome.id).stickers.length, 2)
  assert.equal(folderById(priority.id).stickers.length, 0)
  assert.equal(hub.tableStickers.length, 1, 'board stickers do not leak onto the table')

  // Unknown artwork / unknown folder / unknown sticker id are no-ops (same hub ref)
  const before = hub
  assert.equal(addCaseSticker(hub, { surface: 'table' }, { sticker: 'not-real', x: 1, y: 2 }), before)
  assert.equal(
    addCaseSticker(hub, { surface: 'board', folderId: 'missing-folder' }, { sticker: art, x: 1, y: 2 }),
    before
  )
  assert.equal(updateCaseSticker(hub, { surface: 'table' }, 'missing-sticker', { x: 5 }), before)
  assert.equal(removeCaseSticker(hub, { surface: 'table' }, 'missing-sticker'), before)

  // Update: position, size, rotation and artwork swap; id/type stay fixed
  hub = updateCaseSticker(hub, { surface: 'table' }, tableSticker.id, { x: 120, y: 130, size: 150, rot: 12 })
  hub = updateCaseSticker(hub, { surface: 'table' }, tableSticker.id, { sticker: 'ghost-art' })
  const moved = hub.tableStickers[0]
  assert.equal(moved.id, tableSticker.id)
  assert.equal(moved.x, 120)
  assert.equal(moved.y, 130)
  assert.equal(moved.size, 150)
  assert.equal(moved.rot, 12)
  assert.equal(moved.sticker, art, 'unknown artwork swap is ignored')
  hub = updateCaseSticker(hub, { surface: 'table' }, tableSticker.id, { sticker: art2 })
  assert.equal(hub.tableStickers[0].sticker, art2)

  const boardSticker = folderById(welcome.id).stickers[0]
  hub = updateCaseSticker(hub, { surface: 'board', folderId: welcome.id }, boardSticker.id, { size: 5 })
  assert.equal(folderById(welcome.id).stickers[0].size, CASE_LIMITS.stickerMinSize)
  assert.equal(hub.tableStickers[0].size, 150, 'board updates do not touch the table')

  // Remove: only the targeted sticker goes away
  hub = removeCaseSticker(hub, { surface: 'board', folderId: welcome.id }, boardSticker.id)
  assert.equal(folderById(welcome.id).stickers.length, 1)
  assert.equal(folderById(welcome.id).stickers[0].sticker, art)
  assert.equal(hub.tableStickers.length, 1)
  hub = removeCaseSticker(hub, { surface: 'table' }, tableSticker.id)
  assert.equal(hub.tableStickers.length, 0)

  // Per-surface cap
  let full = createStarterCaseHub({ id: 'h2', spaceId: 's', title: 'Full' })
  for (let i = 0; i < CASE_LIMITS.stickers; i++) {
    full = addCaseSticker(full, { surface: 'table' }, { sticker: art, x: i, y: i })
  }
  assert.equal(full.tableStickers.length, CASE_LIMITS.stickers)
  assert.equal(addCaseSticker(full, { surface: 'table' }, { sticker: art, x: 1, y: 1 }), full)
})

test('stickers: hubs normalize to sticker arrays, delete drops folder stickers, export/import roundtrips', () => {
  // Default and freshly added folders carry a stickers array.
  const starter = createStarterCaseHub({ id: 'h', spaceId: 's', title: 'Export' })
  const added = addCaseFolder(starter, { name: 'EXTRA' })
  assert.deepEqual(added.folders[added.folders.length - 1].stickers, [])

  // A completed v2 hub always exposes tableStickers (missing arrays are repaired).
  const repaired = ensureCaseFilesHub({ id: 'h', folderId: 'x', folders: [{ id: 'f', name: 'F', cards: [], links: [] }] })
  assert.deepEqual(repaired.tableStickers, [])
  assert.deepEqual(repaired.folders[0].stickers, [])

  // Stale v2-shaped payloads (no sticker arrays) are upgraded by asHub on first mutation.
  const stale = {
    ...starter,
    tableStickers: undefined,
    folders: starter.folders.map(({ stickers, ...rest }) => rest)
  }
  const upgraded = addCaseSticker(stale, { surface: 'table' }, { sticker: CASE_STICKERS[3].id, x: 5, y: 6 })
  assert.equal(upgraded.tableStickers.length, 1)
  assert.ok(upgraded.folders.every((f) => Array.isArray(f.stickers)))

  // Build a hub with table + board stickers and round-trip it through export.
  const [welcome, priority] = starter.folders
  let hub = addCaseSticker(starter, { surface: 'table' }, { sticker: CASE_STICKERS[0].id, x: 22, y: 44, rot: 8 })
  hub = addCaseSticker(hub, { surface: 'table' }, { sticker: CASE_STICKERS[1].id, x: 66, y: 88, size: 120 })
  hub = addCaseSticker(hub, { surface: 'board', folderId: welcome.id }, { sticker: CASE_STICKERS[2].id, x: 9, y: 10 })
  hub = addCaseSticker(hub, { surface: 'board', folderId: priority.id }, { sticker: CASE_STICKERS[4].id, x: 11, y: 12 })
  const firstTableId = hub.tableStickers[0].id
  const firstBoardId = hub.folders[0].stickers[0].id

  const doc = JSON.parse(buildCaseFilesExport(hub))
  assert.equal(doc.hub.tableStickers.length, 2)
  assert.deepEqual(
    doc.folders.map((f) => f.stickers.length),
    [1, 1, 0, 0]
  )

  const parsed = parseCaseFilesExport(JSON.stringify(doc))
  assert.ok(parsed)
  assert.equal(parsed.hub.tableStickers.length, 2)
  assert.equal(parsed.folders[0].stickers.length, 1)
  assert.equal(parsed.folders[1].stickers.length, 1)
  assert.equal(parsed.folders[2].stickers.length, 0)
  assert.notEqual(parsed.hub.tableStickers[0].id, firstTableId, 'import re-keys table sticker ids')
  assert.notEqual(parsed.folders[0].stickers[0].id, firstBoardId, 'import re-keys board sticker ids')
  assert.equal(parsed.hub.tableStickers[0].sticker, CASE_STICKERS[0].id)
  assert.equal(parsed.hub.tableStickers[0].rot, 8)
  assert.equal(parsed.hub.tableStickers[1].size, 120)
  assert.equal(parsed.folders[0].stickers[0].sticker, CASE_STICKERS[2].id)
  assert.equal(parsed.folders[1].stickers[0].sticker, CASE_STICKERS[4].id)

  // Merge adds the imported folders and table stickers with fresh ids; repeat imports never collide.
  const merged = mergeCaseFilesImport(hub, parsed)
  assert.equal(merged.tableStickers.length, 4)
  assert.equal(new Set(merged.tableStickers.map((s) => s.id)).size, 4)
  assert.equal(merged.folders.length, hub.folders.length + parsed.folders.length)
  const mergedTwice = mergeCaseFilesImport(merged, parsed)
  assert.equal(mergedTwice.tableStickers.length, 6)
  assert.equal(new Set(mergedTwice.tableStickers.map((s) => s.id)).size, 6)

  // Hostile sticker payloads in an export are sanitized or dropped.
  const hostile = JSON.parse(JSON.stringify(doc))
  hostile.hub.tableStickers = [
    { id: 'x', sticker: '<script>', x: 1, y: 1 },
    { id: 'y', sticker: CASE_STICKERS[5].id, x: 1, y: 1, size: 99999 }
  ]
  hostile.folders[0].stickers = 'nope'
  const safe = parseCaseFilesExport(JSON.stringify(hostile))
  assert.ok(safe)
  assert.equal(safe.hub.tableStickers.length, 1)
  assert.equal(safe.hub.tableStickers[0].size, CASE_LIMITS.stickerMaxSize)
  assert.deepEqual(safe.folders[0].stickers, [])

  // Deleting a folder drops its stickers; clearing the last folder yields a clean folder.
  const afterDelete = deleteCaseFolder(hub, welcome.id)
  assert.equal(afterDelete.folders.some((f) => f.id === welcome.id), false)
  assert.equal(afterDelete.tableStickers.length, 2, 'table stickers survive folder deletion')
  let only = ensureCaseFilesHub({ id: 'h', folders: [{ id: 'solo', name: 'SOLO' }] })
  only = addCaseSticker(only, { surface: 'board', folderId: 'solo' }, { sticker: CASE_STICKERS[0].id, x: 1, y: 1 })
  const cleared = deleteCaseFolder(only, 'solo')
  assert.equal(cleared.folders.length, 1)
  assert.notEqual(cleared.folders[0].id, 'solo')
  assert.deepEqual(cleared.folders[0].stickers, [])
})
