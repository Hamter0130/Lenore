// Chromium feature-argv helpers (overlay scrollbars + Shield feature merge).
// Run with: npm run test:unit  (tests/chromium-flags.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  OVERLAY_SCROLLBAR_FEATURE,
  OVERLAY_SCROLLBAR_RELAUNCH_ENV,
  chromiumFeatureName,
  featureListIncludes,
  hasExplicitOverlayScrollbarChoice,
  mergeEnableFeature,
  overlayScrollbarRelaunchArgs
} from '../src/shared/chromiumFlags.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('feature names drop :param/value suffixes', () => {
  assert.equal(OVERLAY_SCROLLBAR_FEATURE, 'OverlayScrollbar:mode/device')
  assert.equal(chromiumFeatureName('OverlayScrollbar:mode/device'), 'OverlayScrollbar')
  assert.equal(chromiumFeatureName('OverlayScrollbar:mode/classic'), 'OverlayScrollbar')
  assert.equal(chromiumFeatureName('GlobalPrivacyControlForce'), 'GlobalPrivacyControlForce')
  assert.equal(chromiumFeatureName(' OverlayScrollbar '), 'OverlayScrollbar')
})

test('mergeEnableFeature appends only when the feature name is absent', () => {
  assert.equal(mergeEnableFeature('', 'GlobalPrivacyControlForce'), 'GlobalPrivacyControlForce')
  assert.equal(mergeEnableFeature('A,B', 'C'), 'A,B,C')
  assert.equal(mergeEnableFeature('OverlayScrollbar:mode/device', 'GlobalPrivacyControlForce'), 'OverlayScrollbar:mode/device,GlobalPrivacyControlForce')
  assert.equal(mergeEnableFeature('A,GlobalPrivacyControlForce', 'GlobalPrivacyControlForce'), 'A,GlobalPrivacyControlForce')
  // A user-chosen OverlayScrollbar mode counts as present (never duplicated).
  assert.equal(mergeEnableFeature('OverlayScrollbar:mode/classic', 'OverlayScrollbar:mode/device'), 'OverlayScrollbar:mode/classic')
  assert.equal(featureListIncludes('A, OverlayScrollbar:mode/overlay ,B', 'OverlayScrollbar'), true)
  assert.equal(featureListIncludes('OverlayScrollbars', 'OverlayScrollbar'), false)
})

test('fresh launches get OverlayScrollbar:mode/device (OS-following) on the real command line', () => {
  assert.deepEqual(overlayScrollbarRelaunchArgs([], 'win32'), ['--enable-features=OverlayScrollbar:mode/device'])
  assert.deepEqual(overlayScrollbarRelaunchArgs(['.', '--user-data-dir=C:/p'], 'win32'), [
    '.',
    '--user-data-dir=C:/p',
    '--enable-features=OverlayScrollbar:mode/device'
  ])
  assert.deepEqual(overlayScrollbarRelaunchArgs([], 'linux'), ['--enable-features=OverlayScrollbar:mode/device'])
  assert.equal(overlayScrollbarRelaunchArgs([], 'darwin'), null)
})

test('existing --enable-features values are merged, and the effective (last) one wins', () => {
  assert.deepEqual(overlayScrollbarRelaunchArgs(['--enable-features=Foo'], 'win32'), [
    '--enable-features=Foo,OverlayScrollbar:mode/device'
  ])
  assert.deepEqual(
    overlayScrollbarRelaunchArgs(['--enable-features=Foo', '--enable-features=Bar,Baz'], 'win32'),
    ['--enable-features=Foo', '--enable-features=Bar,Baz,OverlayScrollbar:mode/device']
  )
})

test('explicit OverlayScrollbar choices are respected (no relaunch, no override)', () => {
  for (const args of [
    ['--enable-features=OverlayScrollbar'],
    ['--enable-features=OverlayScrollbar:mode/classic'],
    ['--enable-features=Foo,OverlayScrollbar:mode/overlay'],
    ['--disable-features=OverlayScrollbar'],
    ['--disable-features=Foo,OverlayScrollbar:mode/device']
  ]) {
    assert.equal(hasExplicitOverlayScrollbarChoice(args), true, JSON.stringify(args))
    assert.equal(overlayScrollbarRelaunchArgs(args, 'win32'), null, JSON.stringify(args))
  }
  assert.equal(hasExplicitOverlayScrollbarChoice(['--enable-features=OverlayScrollbars']), false)
  assert.equal(hasExplicitOverlayScrollbarChoice(['--disable-features=ScrollbarAnimations']), false)
})

test('main bootstrap relaunches once with the real switch and shields merge instead of clobbering', () => {
  const index = read('../src/main/index.ts')
  assert.ok(index.includes("from '../shared/chromiumFlags'"))
  assert.ok(index.includes('overlayScrollbarRelaunchArgs(process.argv.slice(1), process.platform)'))
  assert.ok(index.includes('app.relaunch({ args: relaunchArgs })'))
  assert.ok(index.includes('app.exit(0)'))
  assert.ok(index.includes('process.env[OVERLAY_SCROLLBAR_RELAUNCH_ENV]'))
  assert.equal(OVERLAY_SCROLLBAR_RELAUNCH_ENV, 'LENORE_OVERLAY_SCROLLBAR_RELAUNCHED')
  // The relaunch check must run before the first window/view is created.
  assert.ok(index.indexOf('app.relaunch(') < index.indexOf('function createMainWindow'))
  // Shields merges GPC into the existing enable-features value.
  const shields = read('../src/main/shields.ts')
  assert.ok(shields.includes('mergeEnableFeature(enabledFeatures, \'GlobalPrivacyControlForce\')'))
  assert.ok(shields.includes("app.commandLine.getSwitchValue('enable-features')"))
  assert.ok(!shields.includes("appendSwitch('enable-features', 'GlobalPrivacyControlForce')"))
  // No scrollbar-related switches are JS-appended: the feature has to be on argv.
  assert.ok(!/appendSwitch\(\s*['"]enable-features['"],\s*['"]OverlayScrollbar/.test(index))
  assert.ok(!/appendSwitch\(\s*['"]enable-features['"],\s*['"]OverlayScrollbar/.test(shields))
})
