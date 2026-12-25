// Quick unit assertions for address-bar URL-vs-search detection.
// Run with: npm run test:unit   (node --test tests/normalize-url.test.mjs)
// Uses Node's built-in type stripping to import the shared TypeScript helper.
import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyAddressInput, normalizeUrlInput } from '../src/shared/urlInput.ts'

const TEMPLATE = 'https://duckduckgo.com/?q=%s'
const norm = (input) => normalizeUrlInput(input, TEMPLATE)
const search = (q) => TEMPLATE.replace('%s', encodeURIComponent(q))

test('dotted version/decimal strings are searches, not domains', () => {
  for (const q of ['speedmeter3.1', 'speedmeter2.1', 'speedmeter3.1', 'batman2.1', 'python3.12', 'node20.11', 'foo.1', '1.2', 'v2.1']) {
    assert.equal(norm(q), search(q), `expected search for ${q}`)
    assert.equal(classifyAddressInput(q), 'search', `expected search kind for ${q}`)
  }
})

test('plausible bare hosts become URLs', () => {
  assert.equal(norm('example.com'), 'https://example.com')
  assert.equal(norm('sub.domain.co.uk/path'), 'https://sub.domain.co.uk/path')
  assert.equal(norm('example.com/search term'), 'https://example.com/search term')
  assert.equal(norm('my-site.co'), 'https://my-site.co')
  assert.equal(norm('example.com?x=1#top'), 'https://example.com?x=1#top')
  assert.equal(norm('example.com:8443/path'), 'https://example.com:8443/path')
  assert.equal(norm('example.com.'), 'https://example.com.')
  assert.equal(norm('xn--bcher-kva.example'), 'https://xn--bcher-kva.example')
  assert.equal(norm('example.xn--p1ai'), 'https://example.xn--p1ai')
  for (const u of ['example.com', 'sub.domain.co.uk/path', 'localhost:3000', '127.0.0.1:9455']) {
    assert.equal(classifyAddressInput(u), 'url', `expected url kind for ${u}`)
  }
})

test('localhost and IP literals get a scheme', () => {
  assert.equal(norm('localhost'), 'http://localhost')
  assert.equal(norm('localhost:3000'), 'http://localhost:3000')
  assert.equal(norm('localhost:3000/api?x=1'), 'http://localhost:3000/api?x=1')
  assert.equal(norm('LOCALHOST:8080'), 'http://LOCALHOST:8080')
  assert.equal(norm('127.0.0.1:9455'), 'https://127.0.0.1:9455')
  assert.equal(norm('192.168.1.20/admin'), 'https://192.168.1.20/admin')
  assert.equal(norm('0.0.0.0'), 'https://0.0.0.0')
  assert.equal(norm('255.255.255.255'), 'https://255.255.255.255')
  assert.equal(norm('[::1]:8080'), 'https://[::1]:8080')
  assert.equal(norm('[2001:db8::1]'), 'https://[2001:db8::1]')
})

test('explicit schemes are kept as-is (even with a numeric TLD)', () => {
  assert.equal(norm('https://batman2.1'), 'https://batman2.1')
  assert.equal(norm('http://speedmeter3.1/x'), 'http://speedmeter3.1/x')
  assert.equal(norm('HTTPS://EXAMPLE.COM/A'), 'HTTPS://EXAMPLE.COM/A')
  assert.equal(norm('lenore://home'), 'lenore://home')
  assert.equal(norm('chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html'), 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html')
  assert.equal(norm('about:blank'), 'about:blank')
  for (const u of ['https://batman2.1', 'lenore://home', 'about:blank']) {
    assert.equal(classifyAddressInput(u), 'url', `expected url kind for ${u}`)
  }
})

test('invalid hosts / free text / bad numbers are searches', () => {
  for (const q of ['foo bar.com', 'python 3.12', 'speedmeter 3.1', '999.1.1.1', '1.2.3', '1.2.3.4.5', '127.0.0.1:99999', 'localhost:0', 'example.com:abc', 'user@example.com', 'a.b', 'foo.c', 'foo_bar.com', '-foo.com', 'foo-.com', '..com', 'foo..com', 'example.com:3000x', '[not-ipv6]', '[::1]:0', 'version1.2.3-beta']) {
    assert.equal(norm(q), search(q), `expected search for ${q}`)
    assert.equal(classifyAddressInput(q), 'search', `expected search kind for ${q}`)
  }
})

test('empty input and search template fallback keep previous behaviour', () => {
  assert.equal(norm(''), 'https://duckduckgo.com/')
  assert.equal(norm('   '), 'https://duckduckgo.com/')
  assert.equal(normalizeUrlInput('batman2.1'), search('batman2.1'))
  assert.equal(normalizeUrlInput('batman2.1', 'https://www.google.com/search?q=%s'), 'https://www.google.com/search?q=batman2.1')
  assert.equal(classifyAddressInput('   '), 'search')
})
