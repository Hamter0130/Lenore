// ---------------------------------------------------------------------------
// Shared keyboard-shortcut map
// ---------------------------------------------------------------------------
// Used by the main window's `before-input-event`, the floating sidebar overlay
// and the sandboxed web-page preload (keydown relay), so a shortcut behaves the
// same wherever keyboard focus happens to be.
//
// Actions consumed in the main process (BrowserEngine.runShortcut):
//   'command-bar', 'toggle-sidebar', 'lenore-mini', 'close-tab',
//   'toggle-tab-layout', 'toggle-split', 'next-tab', 'prev-tab', 'last-tab',
//   'jump-tab:<0-7>', 'reload', 'hard-reload', 'devtools', 'print', 'find',
//   'focus-url', 'copy-url', 'toggle-pin', 'toggle-bookmark', 'open-history',
//   'toggle-downloads', 'escape'
//
// Bindings (Arc-style ergonomics):
//   Ctrl+Shift+C  copy-url     - copy the focused tab's URL (never opens
//                               DevTools; 'inspect element' is not bound)
//   Ctrl+D        toggle-pin   - promote a Temporary (Today) tab to a
//                               Persistent (Pinned) tab in this Space, or
//                               move a Pinned tab back to Today
//   Ctrl+Shift+D  toggle-bookmark
//   Ctrl+S        toggle-sidebar
//
// `escape` returns false from runShortcut so its default is never suppressed.
// ---------------------------------------------------------------------------

export interface ShortcutInput {
  key: string
  ctrl: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

/** Actions that are handled synchronously in main and never reach the page. */
export function shortcutActionFor(input: ShortcutInput): string | null {
  const mod = input.ctrl || input.meta
  const key = (input.key || '').toLowerCase()

  if (input.alt) {
    // Ctrl+Alt+N is the only Alt combo Lenore claims; anything else with Alt
    // belongs to the OS, the page, or an input method.
    return mod && key === 'n' ? 'lenore-mini' : null
  }

  if (mod) {
    if (key === 'f5') return 'hard-reload' // Ctrl+F5 (with or without Shift)
    if (input.shift) {
      switch (key) {
        case 's':
          return 'toggle-tab-layout'
        case 'r':
          return 'hard-reload'
        case 'i':
          return 'devtools'
        case 'tab':
          return 'prev-tab'
        case '\\':
        case '|':
          return 'toggle-split'
        case 'c':
          return 'copy-url'
        case 'd':
          return 'toggle-bookmark'
        default:
          return null
      }
    }
    switch (key) {
      case 't':
        return 'command-bar'
      case 's':
        return 'toggle-sidebar'
      case 'w':
        return 'close-tab'
      case 'l':
        return 'focus-url'
      case 'r':
        return 'reload'
      case 'd':
        return 'toggle-pin'
      case 'h':
        return 'open-history'
      case 'j':
        return 'toggle-downloads'
      case 'p':
        return 'print'
      case 'f':
        return 'find'
      case 'tab':
        return 'next-tab'
      case '1':
      case '2':
      case '3':
      case '4':
      case '5':
      case '6':
      case '7':
      case '8':
        return `jump-tab:${Number(key) - 1}`
      case '9':
        return 'last-tab'
      default:
        return null
    }
  }

  // Unmodified keys (Shift+F5 hard-reloads too, as in Chrome).
  if (key === 'f5') return input.shift ? 'hard-reload' : 'reload'
  if (key === 'f12') return 'devtools'
  if (key === 'escape') return 'escape'
  return null
}

/** Maps a DOM/Electron keyboard event-like object onto ShortcutInput. */
export function shortcutInputFromEvent(e: {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}): ShortcutInput {
  return {
    key: e.key,
    ctrl: Boolean(e.ctrlKey),
    meta: Boolean(e.metaKey),
    alt: Boolean(e.altKey),
    shift: Boolean(e.shiftKey)
  }
}
