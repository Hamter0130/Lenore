// Website appearance (Auto / Light / Dark) pure helpers + wiring checks.
// Run with: npm run test:unit  (tests/website-theme.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  normalizeWebsiteTheme,
  websiteThemeCss,
  websiteThemeToSource,
  websiteViewBackground,
  pendingWebsiteViewBackground
} from '../src/main/websiteTheme.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('normalizeWebsiteTheme keeps light/dark and falls back to auto', () => {
  assert.equal(normalizeWebsiteTheme('light'), 'light')
  assert.equal(normalizeWebsiteTheme('dark'), 'dark')
  assert.equal(normalizeWebsiteTheme('auto'), 'auto')
  for (const bad of [undefined, null, '', 'DARK', 'system', 1, {}, []]) {
    assert.equal(normalizeWebsiteTheme(bad), 'auto', 'bad value ' + JSON.stringify(bad))
  }
})

test('Auto follows the OS through prefers-color-scheme (system), never a forced tone', () => {
  assert.equal(websiteThemeToSource('auto'), 'system')
  assert.equal(websiteThemeToSource('light'), 'light')
  assert.equal(websiteThemeToSource('dark'), 'dark')
  // Auto injects no CSS, so pages keep their own color-scheme decision.
  assert.equal(websiteThemeCss('auto'), '')
  assert.equal(websiteThemeCss('light'), ':root { color-scheme: light !important; }')
  assert.equal(websiteThemeCss('dark'), ':root { color-scheme: dark !important; }')
})

test('page view base background is Chromium white for Auto/Light and dark only for forced Dark', () => {
  assert.equal(websiteViewBackground('auto'), '#ffffff')
  assert.equal(websiteViewBackground('light'), '#ffffff')
  assert.equal(websiteViewBackground('dark'), '#121212')
  assert.equal(websiteViewBackground(undefined), '#ffffff')
  assert.equal(websiteViewBackground('bogus'), '#ffffff')
})

test('pending home reveal keeps an opaque UI-matched base (dark UI never flashes white)', () => {
  assert.equal(pendingWebsiteViewBackground(false), '#121212')
  assert.equal(pendingWebsiteViewBackground(true), '#ffffff')
  // Opaque values, so the compositor base cannot let the shell show through.
  for (const value of [pendingWebsiteViewBackground(true), pendingWebsiteViewBackground(false)]) {
    assert.match(value, /^#[0-9a-f]{6}$/i)
  }
})

test('tab page views use the themed base background instead of a hard-coded dark fill', () => {
  const engine = read('../src/main/browserEngine.ts')
  assert.ok(!engine.includes("setBackgroundColor('#0f0f14')"), 'no hard-coded dark page base')
  assert.ok(engine.includes("from './websiteTheme'") && engine.includes('websiteViewBackground'))
  const createStart = engine.indexOf('private async createWebViewForTab')
  assert.ok(createStart > 0)
  const create = engine.slice(createStart, createStart + 2200)
  assert.match(create, /view\.setBackgroundColor\(this\.viewBaseBackgroundFor\(tab\.id\)\)/)
  assert.ok(create.includes('view.setVisible(false)'), 'new page views start hidden until synced/revealed')
  const baseStart = engine.indexOf('private viewBaseBackgroundFor(')
  const base = engine.slice(baseStart, baseStart + 500)
  assert.ok(base.includes('websiteViewBackground('), 'normal views keep the themed base')
  assert.ok(base.includes('pendingHomeBackground()'), 'pending views use the UI-matched base')
  const setTheme = engine.slice(engine.indexOf('setWebsiteTheme(mode: WebsiteTheme)'), engine.indexOf('setWebsiteTheme(mode: WebsiteTheme)') + 2200)
  assert.match(setTheme, /const baseBackground = websiteViewBackground\(next\)/)
  assert.match(setTheme, /entry\.view\.setBackgroundColor\(baseBackground\)/)
  assert.match(setTheme, /entry\.view\.setBackgroundColor\(this\.pendingHomeBackground\(\)\)/)
})

test('Auto remains nativeTheme system at boot and on Space switches', () => {
  const index = read('../src/main/index.ts')
  assert.match(index, /nativeTheme\.themeSource = websiteThemeToSource\(/)
  const engine = read('../src/main/browserEngine.ts')
  assert.match(engine, /nativeTheme\.themeSource = websiteThemeToSource\(next\)/)
})
