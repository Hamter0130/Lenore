// Website appearance (Auto / Light / Dark) pure helpers + wiring checks.
// Run with: npm run test:unit  (tests/website-theme.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  normalizeWebsiteTheme,
  prepaintWebsiteViewBackground,
  websiteThemeCss,
  websiteThemeToSource,
  websiteViewBackground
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

test('pre-paint base is dark only for a dark UI and keeps the normal base for light UI', () => {
  assert.equal(prepaintWebsiteViewBackground(false, 'auto'), '#121212')
  assert.equal(prepaintWebsiteViewBackground(false, 'light'), '#121212')
  assert.equal(prepaintWebsiteViewBackground(false, 'dark'), '#121212')
  assert.equal(prepaintWebsiteViewBackground(true, 'auto'), '#ffffff')
  assert.equal(prepaintWebsiteViewBackground(true, 'light'), '#ffffff')
  assert.equal(prepaintWebsiteViewBackground(true, 'dark'), '#121212')
})

test('tab page views use the dark pre-paint base then restore the themed website background', () => {
  const engine = read('../src/main/browserEngine.ts')
  assert.ok(!engine.includes("setBackgroundColor('#0f0f14')"), 'no unrelated hard-coded dark page base')
  assert.ok(engine.includes("from './websiteTheme'") && engine.includes('websiteViewBackground'))
  const createStart = engine.indexOf('private async createWebViewForTab')
  assert.ok(createStart >= 0)
  const createBg = engine.slice(createStart, createStart + 2200)
  assert.match(createBg, /prepaintWebsiteViewBackground\(this\.isLightUiMode\(\), websiteTheme\)/)
  assert.match(createBg, /view\.setBackgroundColor\(initialBackground\)/)
  assert.match(createBg, /pendingViewBackgrounds\.add\(wc\.id\)/)
  const paintStart = engine.indexOf('handleWebviewPagePainted(sender: WebContents')
  assert.ok(paintStart >= 0)
  const paintHandler = engine.slice(paintStart, paintStart + 1200)
  assert.match(paintHandler, /pendingViewBackgrounds\.delete\(sender\.id\)/)
  assert.match(paintHandler, /websiteViewBackground\(/)
  assert.match(paintHandler, /entry\.view\.setBackgroundColor\(baseBackground\)/)
  const setTheme = engine.slice(engine.indexOf('setWebsiteTheme(mode: WebsiteTheme)'), engine.indexOf('setWebsiteTheme(mode: WebsiteTheme)') + 1900)
  assert.match(setTheme, /const baseBackground = websiteViewBackground\(next\)/)
  assert.match(setTheme, /!this\.pendingViewBackgrounds\.has\(viewWc\.id\)/)
  assert.match(setTheme, /entry\.view\.setBackgroundColor\(baseBackground\)/)
})

test('Auto remains nativeTheme system at boot and on Space switches', () => {
  const index = read('../src/main/index.ts')
  assert.match(index, /nativeTheme\.themeSource = websiteThemeToSource\(/)
  const engine = read('../src/main/browserEngine.ts')
  assert.match(engine, /nativeTheme\.themeSource = websiteThemeToSource\(next\)/)
})
