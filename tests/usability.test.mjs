// Usability tranche: idle tab sleeping, manual/automatic Reduced Transparency
// and the skippable first-run 3-card welcome tour. Pure helpers + source
// contracts; fake data only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_MAX_AWAKE_TABS,
  DEFAULT_TAB_SLEEP_SECONDS,
  TAB_SLEEP_OPTIONS,
  canSleepTab,
  isSleepProtected,
  normalizeMaxAwakeTabs,
  normalizeTabSleepSeconds
} from '../src/shared/tabSleep.ts'
import {
  WELCOME_TOUR_CARDS,
  shouldShowWelcomeTour
} from '../src/shared/onboarding.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

// ---------------------------------------------------------------------------
// Idle tab sleeping
// ---------------------------------------------------------------------------

test('tab sleep options: Off / 15m / 30m / 1h with 30-minute default', () => {
  assert.deepEqual(
    TAB_SLEEP_OPTIONS.map((o) => o.value),
    [0, 900, 1800, 3600]
  )
  assert.deepEqual(
    TAB_SLEEP_OPTIONS.map((o) => o.label),
    ['Off', '15m', '30m', '1h']
  )
  assert.equal(DEFAULT_TAB_SLEEP_SECONDS, 1800)
  assert.equal(DEFAULT_MAX_AWAKE_TABS, 6)
  assert.equal(
    TAB_SLEEP_OPTIONS.some((o) => o.value === DEFAULT_TAB_SLEEP_SECONDS),
    true
  )
})

test('normalizeTabSleepSeconds accepts only the four options; Off stays Off, legacy migrates', () => {
  assert.equal(normalizeTabSleepSeconds(0), 0)
  assert.equal(normalizeTabSleepSeconds(900), 900)
  assert.equal(normalizeTabSleepSeconds(1800), 1800)
  assert.equal(normalizeTabSleepSeconds(3600), 3600)
  assert.equal(normalizeTabSleepSeconds('0'), 0)
  assert.equal(normalizeTabSleepSeconds('3600'), 3600)
  // Old 45-second default and arbitrary values migrate to 30 minutes.
  assert.equal(normalizeTabSleepSeconds(45), 1800)
  assert.equal(normalizeTabSleepSeconds(1), 1800)
  assert.equal(normalizeTabSleepSeconds(-5), 1800)
  assert.equal(normalizeTabSleepSeconds(undefined), 1800)
  assert.equal(normalizeTabSleepSeconds(null), 1800)
  assert.equal(normalizeTabSleepSeconds('junk'), 1800)
  assert.equal(normalizeTabSleepSeconds(Number.NaN), 1800)
  assert.equal(normalizeTabSleepSeconds(Number.POSITIVE_INFINITY), 1800)
})

test('normalizeMaxAwakeTabs clamps to 1-10 and rounds junk to the default', () => {
  assert.equal(normalizeMaxAwakeTabs(1), 1)
  assert.equal(normalizeMaxAwakeTabs(10), 10)
  assert.equal(normalizeMaxAwakeTabs(0), 1)
  assert.equal(normalizeMaxAwakeTabs(-4), 1)
  assert.equal(normalizeMaxAwakeTabs(99), 10)
  assert.equal(normalizeMaxAwakeTabs(4.6), 5)
  assert.equal(normalizeMaxAwakeTabs(String(DEFAULT_MAX_AWAKE_TABS)), DEFAULT_MAX_AWAKE_TABS)
  assert.equal(normalizeMaxAwakeTabs(undefined), DEFAULT_MAX_AWAKE_TABS)
  assert.equal(normalizeMaxAwakeTabs('junk'), DEFAULT_MAX_AWAKE_TABS)
  assert.equal(normalizeMaxAwakeTabs(Number.NaN), DEFAULT_MAX_AWAKE_TABS)
})

test('sleep guards protect active, split, pinned, audio and shell-rendered tabs', () => {
  const guard = { activeTabId: 'active', splitTabs: ['split-a', 'split-b'] }
  const base = { id: 'tab-1', tier: 'normal', lastActiveAt: 0 }
  const ctx = { ...guard, sleepAfterSeconds: 1800, now: 2_000_000 }

  // A plain idle background tab can sleep once the timeout has elapsed.
  assert.equal(isSleepProtected(base, guard), false)
  assert.equal(canSleepTab(base, ctx), true)

  // Never sleep the active tab or either Split View pane.
  assert.equal(isSleepProtected({ ...base, id: 'active' }, guard), true)
  assert.equal(canSleepTab({ ...base, id: 'active' }, ctx), false)
  assert.equal(isSleepProtected({ ...base, id: 'split-a' }, guard), true)
  assert.equal(canSleepTab({ ...base, id: 'split-b' }, ctx), false)

  // Never sleep pinned tabs or tabs playing audio.
  assert.equal(isSleepProtected({ ...base, tier: 'pinned' }, guard), true)
  assert.equal(canSleepTab({ ...base, tier: 'pinned' }, ctx), false)
  assert.equal(isSleepProtected({ ...base, isAudioPlaying: true }, guard), true)
  assert.equal(canSleepTab({ ...base, isAudioPlaying: true }, ctx), false)

  // Shell-rendered tabs (homepage and Easels) have no page view to discard.
  assert.equal(isSleepProtected({ ...base, easelId: 'easel-1' }, guard), true)
  assert.equal(canSleepTab({ ...base, easelId: 'easel-1' }, ctx), false)
  assert.equal(isSleepProtected({ ...base, url: 'lenore://home' }, guard), true)
  assert.equal(isSleepProtected({ ...base, url: 'lenore://newtab/' }, guard), true)
  assert.equal(canSleepTab({ ...base, url: 'lenore://home' }, ctx), false)
  assert.equal(isSleepProtected({ ...base, url: 'https://example.com' }, guard), false)
})

test('canSleepTab respects elapsed timeout, boundary and Off (0)', () => {
  const tab = { id: 'bg', tier: 'normal', lastActiveAt: 1_000_000 }
  const guard = { activeTabId: 'active', splitTabs: [] }

  // Off disables automatic sleeping entirely.
  assert.equal(
    canSleepTab(tab, { ...guard, sleepAfterSeconds: 0, now: 99_000_000 }),
    false
  )
  // Not yet idle long enough.
  assert.equal(
    canSleepTab(tab, { ...guard, sleepAfterSeconds: 1800, now: 1_000_000 + 1800 * 1000 - 1 }),
    false
  )
  // Exactly at the timeout boundary.
  assert.equal(
    canSleepTab(tab, { ...guard, sleepAfterSeconds: 1800, now: 1_000_000 + 1800 * 1000 }),
    true
  )
  // Missing/invalid lastActiveAt is treated as epoch 0 (immediately idle).
  assert.equal(
    canSleepTab({ id: 'bg' }, { ...guard, sleepAfterSeconds: 900, now: 900_000 }),
    true
  )
  // Disabled timeout values (negative/NaN) never sleep.
  assert.equal(canSleepTab(tab, { ...guard, sleepAfterSeconds: -1, now: 99_000_000 }), false)
  assert.equal(canSleepTab(tab, { ...guard, sleepAfterSeconds: Number.NaN, now: 99_000_000 }), false)
})

test('store, engine and Settings wire the sleep pipeline to the shared helpers', () => {
  const store = read('src/main/store.ts')
  assert.match(store, /sleepAfterSeconds: DEFAULT_TAB_SLEEP_SECONDS/)
  assert.match(store, /maxAwakeTabs: DEFAULT_MAX_AWAKE_TABS/)
  assert.match(store, /sleepAfterSeconds: normalizeTabSleepSeconds\(rawSettings\.sleepAfterSeconds\)/)
  assert.match(store, /maxAwakeTabs: normalizeMaxAwakeTabs\(rawSettings\.maxAwakeTabs\)/)

  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /store\.settings\.sleepAfterSeconds = normalizeTabSleepSeconds\(patch\.sleepAfterSeconds\)/)
  assert.match(engine, /store\.settings\.maxAwakeTabs = normalizeMaxAwakeTabs\(patch\.maxAwakeTabs\)/)
  assert.match(engine, /!canSleepTab\(tab, \{ \.\.\.sleepGuard, sleepAfterSeconds, now \}\)/)
  assert.match(engine, /!isSleepProtected\(t, guard\)/)
  // Sleeping discards the page view while keeping the tab record.
  assert.match(engine, /hibernateTab\(tabId\)/)

  const settings = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(settings, /data-tab-sleep-row/)
  assert.match(settings, /TAB_SLEEP_OPTIONS\.map/)
  assert.match(settings, /sleepAfterSeconds: Number\(value\)/)
  assert.doesNotMatch(settings, /title="Tab Hibernation Delay"/)
})

// ---------------------------------------------------------------------------
// First-run 3-card welcome tour
// ---------------------------------------------------------------------------

test('welcome tour has exactly 3 cards covering Spaces, Privacy and Personalization', () => {
  assert.equal(WELCOME_TOUR_CARDS.length, 3)
  assert.deepEqual(
    WELCOME_TOUR_CARDS.map((c) => c.id),
    ['spaces', 'privacy', 'personalize']
  )
  assert.deepEqual(
    WELCOME_TOUR_CARDS.map((c) => c.eyebrow),
    ['Spaces & Sidebar', 'Privacy by Default', 'Make It Yours']
  )
  for (const card of WELCOME_TOUR_CARDS) {
    assert.ok(card.title.length > 0, card.id)
    assert.ok(card.body.length > 0, card.id)
    assert.ok(card.points.length >= 2, card.id)
  }
  const text = JSON.stringify(WELCOME_TOUR_CARDS)
  // Card 1: Spaces & Sidebar + Split View & Peek.
  assert.match(text, /Split View/)
  assert.match(text, /Peek/)
  // Card 2: built-in uBlock Origin, Shields, local-only data.
  assert.match(text, /uBlock Origin/)
  assert.match(text, /Shields/)
  assert.match(text, /local/)
  // Card 3: Theme Studio, Liquid Glass, local encrypted Vault.
  assert.match(text, /Theme Studio/)
  assert.match(text, /Liquid Glass/)
  assert.match(text, /Vault/)
})

test('shouldShowWelcomeTour: only after first-run setup and only while not completed/skipped', () => {
  // Still in first-run setup: the wizard owns the screen, not the tour.
  assert.equal(shouldShowWelcomeTour({ firstRunCompleted: false, onboardingCompleted: false }), false)
  // Fresh profile after setup finished: show the tour once.
  assert.equal(shouldShowWelcomeTour({ firstRunCompleted: true, onboardingCompleted: false }), true)
  // Skipped or finished: never show again.
  assert.equal(shouldShowWelcomeTour({ firstRunCompleted: true, onboardingCompleted: true }), false)
  // Legacy/returning profiles omit onboardingCompleted -> treated as done.
  assert.equal(shouldShowWelcomeTour({ firstRunCompleted: true }), false)
  assert.equal(shouldShowWelcomeTour({}), false)
  assert.equal(shouldShowWelcomeTour(null), false)
  assert.equal(shouldShowWelcomeTour(undefined), false)
})

test('onboardingCompleted persists through store defaults, load normalization and strict engine update', () => {
  const store = read('src/main/store.ts')
  assert.match(store, /onboardingCompleted: false,[\s\S]{0,60}reducedTransparency: false/)
  assert.match(
    store,
    /onboardingCompleted:\s*typeof rawSettings\.onboardingCompleted === 'boolean'\s*\? rawSettings\.onboardingCompleted\s*: rawSettings\.firstRunCompleted !== false/
  )
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /patch\.onboardingCompleted !== undefined[\s\S]{0,160}store\.settings\.onboardingCompleted = patch\.onboardingCompleted === true/)
  // Tour writes the persisted flag and offers Skip / Back / Next / Finish.
  const tour = read('src/renderer/src/components/WelcomeTour.tsx')
  assert.match(tour, /WELCOME_TOUR_CARDS/)
  assert.match(tour, /updateSettings\(\{ onboardingCompleted: true \}\)/)
  assert.match(tour, /data-welcome-tour-skip/)
  assert.match(tour, />\s*Skip\s*</)
  assert.match(tour, /'Finish' : 'Next'/)
  assert.match(tour, /event\.key === 'Escape'/)
  // App mounts the tour gated by shouldShowWelcomeTour and counts it as a modal.
  const app = read('src/renderer/src/App.tsx')
  assert.match(app, /shouldShowWelcomeTour\(snapshot\?\.settings\)/)
  assert.match(app, /showWelcomeTour \|\|/)
  assert.match(app, /<WelcomeTour/)
})

// ---------------------------------------------------------------------------
// Reduced Transparency (manual toggle + OS preference)
// ---------------------------------------------------------------------------

test('reduced transparency syncs the root attribute from OS pref and manual setting', () => {
  const rt = read('src/renderer/src/reducedTransparency.ts')
  assert.match(rt, /prefers-reduced-transparency: reduce/)
  assert.match(rt, /document\.documentElement\.dataset\.reducedTransparency = 'true'/)
  assert.match(rt, /export function installReducedTransparencySync/)
  assert.match(rt, /export function setManualReducedTransparency/)
  assert.match(rt, /manual \|\| osReduce \|\| !backdropFilterSupported\(\)/)

  const main = read('src/renderer/src/main.tsx')
  assert.match(main, /installReducedTransparencySync\(\)/)

  // Every view receiving the snapshot mirrors the manual setting.
  const snapshot = read('src/renderer/src/useLenoreSnapshot.ts')
  assert.match(snapshot, /setManualReducedTransparency\(reducedTransparency\)/)
  assert.match(snapshot, /settings\.reducedTransparency === true/)

  // Store default, load normalization, engine strict boolean.
  const store = read('src/main/store.ts')
  assert.match(store, /reducedTransparency: false/)
  assert.match(store, /reducedTransparency: rawSettings\.reducedTransparency === true/)
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /store\.settings\.reducedTransparency = patch\.reducedTransparency === true/)

  // Settings > Appearance exposes the manual toggle.
  const settings = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(settings, /data-reduced-transparency-row/)
  assert.match(settings, /title="Reduced Transparency"/)
  assert.match(settings, /updateSettings\(\{ reducedTransparency: v \}\)/)

  // Inline glass consumers read the shared store.
  const sheet = read('src/renderer/src/components/Sheet.tsx')
  assert.match(sheet, /data-reduced-glass=/)
  assert.match(sheet, /subscribeReducedTransparency/)
  const liquid = read('src/renderer/src/useLiquidGlass.ts')
  assert.match(liquid, /subscribeReducedTransparency|useSyncExternalStore/)
  assert.match(liquid, /reducedTransparency/)
})

test('reduced transparency CSS replaces glass with solid surfaces and keeps focus rings visible', () => {
  const css = read('src/renderer/src/index.css')
  // Root attribute drives all overrides; every blur is removed.
  assert.match(css, /:root\[data-reduced-transparency='true'\] \*,\s*:root\[data-reduced-transparency='true'\] \*::before,\s*:root\[data-reduced-transparency='true'\] \*::after\s*\{[^}]*-webkit-backdrop-filter: none !important;[^}]*backdrop-filter: none !important;/)
  // Solid surfaces for shell/sidebar, sheets, Settings and Theme Studio.
  assert.match(css, /:root\[data-reduced-transparency='true'\] \[data-lenore-shell\]\s*\{[^}]*background: var\(--lenore-reduced-canvas\) !important;/)
  assert.match(css, /:root\[data-reduced-transparency='true'\] \.sidebar-panel,\s*:root\[data-reduced-transparency='true'\] \.floating-sidebar-panel/)
  assert.match(css, /:root\[data-reduced-transparency='true'\] \.lenore-sheet,\s*:root\[data-reduced-transparency='true'\] \.lenore-sheet-scrim\[data-reduced-glass\]/)
  assert.match(css, /:root\[data-reduced-transparency='true'\] \.st-shell\s*\{[^}]*--focus-ring: #9ecbff;/)
  assert.match(css, /:root\[data-reduced-transparency='true'\] \.ts-shell\s*\{[^}]*--focus-ring: #9ecbff;/)
  // Light appearance gets its own solid token set (no glass).
  assert.match(css, /:root\[data-reduced-transparency='true'\]\[data-mode='light'\]\s*\{[^}]*--lenore-reduced-canvas: #f2efea;/)
  // Focus rings are defined for both modes and applied to sidebar/Settings/Theme Studio.
  assert.match(css, /:root\s*\{\s*--focus-ring: #8ec5ff;\s*\}/)
  assert.match(css, /:root\[data-mode='light'\]\s*\{\s*--focus-ring: #0b4f9c;\s*\}/)
  assert.match(css, /\.sidebar-panel :focus-visible,[\s\S]{0,400}\.st-shell :focus-visible,\s*\.ts-shell :focus-visible,\s*\.welcome-tour-card :focus-visible\s*\{[^}]*outline: 2px solid var\(--focus-ring/)
  // Welcome tour styles exist.
  assert.match(css, /\.welcome-tour-card\s*\{[^}]*background: var\(--popup-bg/)
  assert.match(css, /\.welcome-tour-btn--primary\s*\{[^}]*background: var\(--accent/)
})

// ---------------------------------------------------------------------------
// Code Signing Policy copy
// ---------------------------------------------------------------------------

test('README and download page publish a concise SignPath-ready Code Signing Policy', () => {
  const readme = read('README.md')
  assert.match(readme, /## Code Signing Policy/)
  assert.match(readme, /GPL-3\.0/)
  assert.match(readme, /open-source/)
  assert.match(readme, /GitHub Releases/)
  assert.match(readme, /SignPath Foundation/)
  assert.match(readme, /SmartScreen/)
  assert.match(readme, /temporary warning/)
  // No stale "no official signed builds yet" wording.
  assert.doesNotMatch(readme, /There are no official signed builds yet/)

  const page = read('website/download.html')
  assert.match(page, /Code Signing Policy/)
  assert.match(page, /GPL-3\.0/)
  assert.match(page, /SignPath Foundation/)
  assert.match(page, /SmartScreen/)
  assert.match(page, /dl-policy__body/)
  const css = read('website/download.css')
  assert.match(css, /\.dl-policy__body\s*\{/)
})
