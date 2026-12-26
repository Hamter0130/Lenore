// Homepage search suggestions: primary Search/Go to row, history + bookmark
// matching, ranking, de-duplication and limits.
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_HOME_SUGGESTION_LIMIT,
  canonicalSuggestionUrl,
  getHomeSuggestions
} from '../src/shared/homeSuggestions.ts'

const DUCK = 'https://duckduckgo.com/?q=%s'
const GOOGLE = 'https://www.google.com/search?q=%s'
const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000

const hist = (overrides = {}) => ({
  id: overrides.id || 'h-' + Math.random().toString(36).slice(2),
  spaceId: 'space',
  url: 'https://example.com/',
  title: 'Example',
  visitedAt: NOW,
  visitCount: 1,
  ...overrides
})
const mark = (overrides = {}) => ({
  id: overrides.id || 'b-' + Math.random().toString(36).slice(2),
  spaceId: 'space',
  url: 'https://example.com/',
  title: 'Example',
  createdAt: NOW,
  ...overrides
})

test('home suggestions: empty or whitespace input yields no dropdown rows', () => {
  assert.deepEqual(getHomeSuggestions(''), [])
  assert.deepEqual(getHomeSuggestions('   '), [])
  assert.deepEqual(
    getHomeSuggestions('', { history: [hist({ title: 'Example' })], bookmarks: [mark({ title: 'Example' })] }),
    []
  )
})

test('home suggestions: free text gets a Search primary row via the engine template', () => {
  const rows = getHomeSuggestions('best coffee', { searchEngineUrl: GOOGLE })
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0], {
    id: 'action:search',
    kind: 'search',
    label: 'Search for "best coffee"',
    detail: 'Search with Google',
    url: 'https://www.google.com/search?q=best%20coffee',
    title: 'Search for best coffee with Google'
  })

  const duck = getHomeSuggestions('weather', { searchEngineUrl: DUCK })
  assert.equal(duck[0].url, 'https://duckduckgo.com/?q=weather')
  assert.equal(duck[0].detail, 'Search with DuckDuckGo')
})

test('home suggestions: URL-like input gets a Go to primary row', () => {
  const rows = getHomeSuggestions('example.com')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'url')
  assert.equal(rows[0].label, 'Go to example.com')
  assert.equal(rows[0].url, 'https://example.com')
  assert.equal(rows[0].id, 'action:go')

  const explicit = getHomeSuggestions('https://docs.example.com/guide?x=1')
  assert.equal(explicit[0].kind, 'url')
  assert.equal(explicit[0].url, 'https://docs.example.com/guide?x=1')

  // Dotted version strings are searches, not hosts.
  const version = getHomeSuggestions('node20.11')
  assert.equal(version[0].kind, 'search')
  assert.match(version[0].url, /q=node20\.11$/)
})

test('home suggestions: history and bookmarks match by title, host or path', () => {
  const rows = getHomeSuggestions('spot', {
    history: [hist({ url: 'https://open.spotify.com/', title: 'Spotify - Web Player' })]
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[1].kind, 'history')
  assert.equal(rows[1].label, 'Spotify - Web Player')
  assert.equal(rows[1].url, 'https://open.spotify.com/')
  assert.equal(rows[1].detail, 'open.spotify.com')

  const byHost = getHomeSuggestions('news.ycombinator', {
    bookmarks: [mark({ url: 'https://news.ycombinator.com/', title: 'Hacker News' })]
  })
  assert.equal(byHost.length, 2)
  assert.equal(byHost[1].kind, 'bookmark')
  assert.equal(byHost[1].label, 'Hacker News')

  const byPath = getHomeSuggestions('changelog', {
    history: [hist({ url: 'https://example.com/changelog/v2', title: 'Updates' })]
  })
  assert.equal(byPath.length, 2)
  assert.equal(byPath[1].kind, 'history')
})

test('home suggestions: matching is case-insensitive and requires every token', () => {
  const rows = getHomeSuggestions('REACT docs', {
    history: [
      hist({ id: 'a', url: 'https://react.dev/learn', title: 'React Guide' }),
      hist({ id: 'b', url: 'https://react.dev/docs', title: 'React Docs' })
    ]
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[1].label, 'React Docs')

  const none = getHomeSuggestions('react database', {
    history: [hist({ id: 'b', url: 'https://react.dev/docs', title: 'React Docs' })]
  })
  assert.equal(none.length, 1)
})

test('home suggestions: bookmarks get a boost over old/low-visit history', () => {
  const rows = getHomeSuggestions('github', {
    bookmarks: [mark({ url: 'https://github.com/', title: 'GitHub' })],
    history: [
      hist({
        url: 'https://github.com/explore',
        title: 'GitHub Explore',
        visitedAt: NOW - 90 * DAY,
        visitCount: 1
      })
    ]
  })
  assert.equal(rows.length, 3)
  assert.equal(rows[1].kind, 'bookmark')
  assert.equal(rows[1].label, 'GitHub')
  assert.equal(rows[2].kind, 'history')
})

test('home suggestions: higher visit count and recent visits rank first', () => {
  const recent = getHomeSuggestions('docs', {
    history: [
      hist({ id: 'remote', url: 'https://docs.other.com/', title: 'Docs', visitedAt: NOW - 90 * DAY, visitCount: 20 }),
      hist({ id: 'recent', url: 'https://docs.example.com/', title: 'Docs', visitedAt: NOW - 60 * 1000, visitCount: 20 })
    ]
  })
  assert.equal(recent[1].url, 'https://docs.example.com/')
  assert.equal(recent[2].url, 'https://docs.other.com/')

  const counts = getHomeSuggestions('react docs', {
    history: [
      hist({ id: 'few', url: 'https://react.dev/docs-old', title: 'React Docs', visitedAt: NOW - 10 * DAY, visitCount: 1 }),
      hist({ id: 'many', url: 'https://react.dev/docs-new', title: 'React Docs', visitedAt: NOW - 10 * DAY, visitCount: 40 })
    ]
  })
  assert.equal(counts[1].url, 'https://react.dev/docs-new')
  assert.equal(counts[2].url, 'https://react.dev/docs-old')
})

test('home suggestions: bookmark + history for the same URL collapse into one row', () => {
  const rows = getHomeSuggestions('docs', {
    bookmarks: [mark({ url: 'https://example.com/docs', title: 'Curated Docs', favicon: 'b.ico' })],
    history: [
      hist({ url: 'https://www.example.com/docs/#intro', title: 'Old Docs', favicon: 'h.ico', visitCount: 12 })
    ]
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[1].kind, 'bookmark')
  assert.equal(rows[1].label, 'Curated Docs')
  assert.equal(rows[1].favicon, 'b.ico')
  assert.equal(rows[1].url, 'https://example.com/docs')
})

test('home suggestions: only the best duplicate history entry survives', () => {
  const rows = getHomeSuggestions('example', {
    history: [
      hist({ id: 'one', url: 'https://example.com/', title: 'Example', visitedAt: NOW, visitCount: 1 }),
      hist({ id: 'two', url: 'https://www.example.com/#top', title: 'Example', visitedAt: NOW, visitCount: 30 })
    ]
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[1].url, 'https://example.com/')
})

test('home suggestions: non-http(s) URLs are never suggested', () => {
  const rows = getHomeSuggestions('example', {
    history: [
      hist({ url: 'lenore://home', title: 'Example Home' }),
      hist({ url: 'about:blank', title: 'Example Blank' }),
      hist({ url: 'file:///C:/example.html', title: 'Example File' }),
      hist({ url: 'javascript:alert(1)', title: 'Example Script' }),
      hist({ url: 'ftp://example.com/file', title: 'Example FTP' }),
      hist({ url: 'https://example.com/ok', title: 'Example Web' })
    ],
    bookmarks: [mark({ url: 'chrome://settings', title: 'Example Settings' })]
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[1].url, 'https://example.com/ok')
  assert.ok(rows.every((row) => row.kind === 'search' || /^https?:\/\//.test(row.url)))
})

test('home suggestions: an exact URL primary is not duplicated by a candidate', () => {
  const rows = getHomeSuggestions('example.com', {
    bookmarks: [mark({ url: 'https://www.example.com/', title: 'Example' })],
    history: [hist({ url: 'https://example.com/#section', title: 'Example' })]
  })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'url')

  const withSubpage = getHomeSuggestions('example.com', {
    history: [hist({ url: 'https://example.com/docs', title: 'Example Docs' })]
  })
  assert.equal(withSubpage.length, 2)
  assert.equal(withSubpage[0].kind, 'url')
  assert.equal(withSubpage[1].kind, 'history')
})

test('home suggestions: limit includes the primary row and is bounded', () => {
  const history = []
  for (let i = 1; i <= 20; i++) {
    history.push(hist({ id: 'p' + i, url: 'https://page' + i + '.example.com/', title: 'Page ' + i }))
  }
  assert.equal(getHomeSuggestions('page', { history }).length, DEFAULT_HOME_SUGGESTION_LIMIT)
  assert.equal(getHomeSuggestions('page', { history, limit: 1 }).length, 1)
  assert.equal(getHomeSuggestions('page', { history, limit: 0 }).length, 0)
  assert.equal(getHomeSuggestions('page', { history, limit: 3 }).length, 3)
  assert.equal(getHomeSuggestions('page', { history, limit: 99 }).length, 12)
  assert.equal(getHomeSuggestions('page', { history, limit: Number.NaN }).length, DEFAULT_HOME_SUGGESTION_LIMIT)
})

test('home suggestions: candidate rows omit missing favicons and keep present ones', () => {
  const rows = getHomeSuggestions('example', {
    history: [
      hist({ id: 'with', url: 'https://example.com/with', title: 'Example With', favicon: 'https://example.com/favicon.ico' }),
      hist({ id: 'without', url: 'https://example.com/without', title: 'Example Without' })
    ]
  })
  const withFavicon = rows.find((row) => row.label === 'Example With')
  const withoutFavicon = rows.find((row) => row.label === 'Example Without')
  assert.equal(withFavicon.favicon, 'https://example.com/favicon.ico')
  assert.equal('favicon' in withoutFavicon, false)
})

test('home suggestions: canonicalSuggestionUrl normalizes and filters URLs', () => {
  assert.equal(canonicalSuggestionUrl('https://WWW.Example.com:443/docs/#intro'), 'https://example.com/docs')
  assert.equal(canonicalSuggestionUrl('http://example.com:80/'), 'http://example.com/')
  assert.equal(canonicalSuggestionUrl('http://www.example.com/a/'), 'http://example.com/a')
  assert.equal(canonicalSuggestionUrl('lenore://home'), null)
  assert.equal(canonicalSuggestionUrl('about:blank'), null)
  assert.equal(canonicalSuggestionUrl('javascript:alert(1)'), null)
  assert.equal(canonicalSuggestionUrl('not a url'), null)
  assert.equal(canonicalSuggestionUrl(''), null)
})
