// Launcher defaults:
//  - fresh profiles must not be seeded with a "Hacker News" tab
//  - older profiles that already stored the untouched seed tab drop it on load
//  - an activeTabId pointing at the removed tab falls back to a real tab
// Run with: npm run test:unit  (tests/launcher-defaults.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const store = readFileSync(path.join(root, 'src/main/store.ts'), 'utf8')

test('fresh profile seed has no Hacker News tab', () => {
  assert.equal(store.includes("id: 'today-hn'"), false, 'seed must not declare today-hn')
  assert.equal(store.includes("title: 'Hacker News'"), false, 'seed must not declare Hacker News')
  assert.equal(store.includes("url: 'https://news.ycombinator.com/'"), false)
})

test('fresh profile seed still includes the welcome Easel tab', () => {
  assert.ok(store.includes("id: 'pin-easel'"))
  assert.ok(store.includes("url: `lenore://easel/${starterEaselId}`"))
})

test('load path strips the legacy untouched Hacker News seed tab', () => {
  assert.match(store, /t\.id === 'today-hn' && t\.url === 'https:\/\/news\.ycombinator\.com\/'/)
  assert.ok(store.includes('tabsAfterSeedCleanup'))
})

test('activeTabId pointing at the removed seed falls back to a real tab', () => {
  assert.ok(store.includes('!loadedTabs.some((t) => t.id === candidateActiveId)'))
  assert.ok(store.includes('fallbackActive?.id ?? loadedTabs[0]?.id ?? null'))
})
