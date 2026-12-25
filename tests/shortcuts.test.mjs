// Keyboard-shortcut map assertions (Arc-style ergonomics).
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import { shortcutActionFor, shortcutInputFromEvent } from '../src/shared/shortcuts.ts'

const press = (key, mods = {}) => ({
  key,
  ctrl: false,
  meta: false,
  alt: false,
  shift: false,
  ...mods
})

test('Ctrl+Shift+C copies the URL and never opens DevTools', () => {
  assert.equal(shortcutActionFor(press('C', { ctrl: true, shift: true })), 'copy-url')
  assert.equal(shortcutActionFor(press('c', { ctrl: true, shift: true })), 'copy-url')
  assert.equal(shortcutActionFor(press('c', { meta: true, shift: true })), 'copy-url')
  // Plain Ctrl+C and Ctrl+Shift+I are untouched.
  assert.equal(shortcutActionFor(press('c', { ctrl: true })), null)
  assert.equal(shortcutActionFor(press('I', { ctrl: true, shift: true })), 'devtools')
})

test('Ctrl+D toggles Persistent pin; Ctrl+Shift+D bookmarks', () => {
  assert.equal(shortcutActionFor(press('d', { ctrl: true })), 'toggle-pin')
  assert.equal(shortcutActionFor(press('D', { ctrl: true })), 'toggle-pin')
  assert.equal(shortcutActionFor(press('d', { ctrl: true, shift: true })), 'toggle-bookmark')
  assert.equal(shortcutActionFor(press('D', { ctrl: true, shift: true })), 'toggle-bookmark')
  assert.equal(shortcutActionFor(press('d', {})), null)
})

test('Ctrl+S toggles the sidebar; Ctrl+Shift+S cycles tab layout', () => {
  assert.equal(shortcutActionFor(press('s', { ctrl: true })), 'toggle-sidebar')
  assert.equal(shortcutActionFor(press('S', { ctrl: true, shift: true })), 'toggle-tab-layout')
})

test('existing chords stay bound', () => {
  assert.equal(shortcutActionFor(press('t', { ctrl: true })), 'command-bar')
  assert.equal(shortcutActionFor(press('w', { ctrl: true })), 'close-tab')
  assert.equal(shortcutActionFor(press('l', { ctrl: true })), 'focus-url')
  assert.equal(shortcutActionFor(press('r', { ctrl: true })), 'reload')
  assert.equal(shortcutActionFor(press('r', { ctrl: true, shift: true })), 'hard-reload')
  assert.equal(shortcutActionFor(press('n', { ctrl: true, alt: true })), 'lenore-mini')
  assert.equal(shortcutActionFor(press('\\', { ctrl: true, shift: true })), 'toggle-split')
  assert.equal(shortcutActionFor(press('Tab', { ctrl: true })), 'next-tab')
  assert.equal(shortcutActionFor(press('Tab', { ctrl: true, shift: true })), 'prev-tab')
  assert.equal(shortcutActionFor(press('1', { ctrl: true })), 'jump-tab:0')
  assert.equal(shortcutActionFor(press('9', { ctrl: true })), 'last-tab')
  assert.equal(shortcutActionFor(press('Escape', {})), 'escape')
  // Unclaimed Alt combos belong to the OS/page.
  assert.equal(shortcutActionFor(press('d', { ctrl: true, alt: true })), null)
  assert.equal(shortcutActionFor(press('c', { ctrl: true, alt: true, shift: true })), null)
})

test('shortcutInputFromEvent maps DOM/Electron modifier fields', () => {
  const input = shortcutInputFromEvent({
    key: 'C',
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: true
  })
  assert.deepEqual(input, { key: 'C', ctrl: true, meta: false, alt: false, shift: true })
  assert.equal(shortcutActionFor(input), 'copy-url')
  assert.equal(shortcutInputFromEvent({ key: 'D', ctrlKey: true }).ctrl, true)
})
