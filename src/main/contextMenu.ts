import {
  clipboard,
  Menu,
  type BrowserWindow,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
  type WebContents
} from 'electron'

// ---------------------------------------------------------------------------
// Native page context menu (right-click inside web pages)
// ---------------------------------------------------------------------------
// Electron has no default context menu, so every page view gets this listener.
// The template is rebuilt per click (like Chrome) so Back/Forward/Reload and
// the edit flags always match the current page state.
//
// Callbacks let the engine route actions through Lenore's own tab pipeline
// (so tracking-parameter stripping, HTTPS upgrade, Space isolation and the
// download list still apply).

export interface PageContextMenuActions {
  /** Open a URL in a new foreground tab of the active Space. */
  openInNewTab: (url: string) => void
  /** Search text with the default search engine in a new tab. */
  searchInNewTab: (query: string) => void
  /** Save an image URL through the native "Save as…" dialog. */
  saveAs: (url: string) => void
  /**
   * Pin the current page or a right-clicked link into the active Space's Case
   * Files board. `kind: 'link'` for a link target, `'webpage'` for the page.
   */
  pinToEasel?: (input: { url: string; title?: string; kind: 'webpage' | 'link' }) => void
}

const isWebUrl = (raw: string | undefined): raw is string =>
  typeof raw === 'string' && /^https?:\/\//i.test(raw)

/** Shortens a string for use inside a menu label. */
function shortLabel(text: string, max = 26): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/**
 * Builds the menu template for one right-click. `enabled` flags are computed
 * from the live webContents so items that cannot do anything are greyed out
 * rather than hidden (Chrome-like).
 */
export function buildPageContextMenuTemplate(
  wc: WebContents,
  params: ContextMenuParams,
  actions: PageContextMenuActions
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = []
  const sep = (): void => {
    if (items.length > 0 && items[items.length - 1].type !== 'separator') {
      items.push({ type: 'separator' })
    }
  }
  const push = (item: MenuItemConstructorOptions): void => {
    items.push(item)
  }

  // --- Navigation -----------------------------------------------------------
  const nav = wc.navigationHistory
  const canBack = !wc.isDestroyed() && nav.canGoBack()
  const canForward = !wc.isDestroyed() && nav.canGoForward()
  push({
    label: 'Back',
    enabled: canBack,
    click: () => {
      if (!wc.isDestroyed()) nav.goBack()
    }
  })
  push({
    label: 'Forward',
    enabled: canForward,
    click: () => {
      if (!wc.isDestroyed()) nav.goForward()
    }
  })
  push({
    label: 'Reload',
    enabled: !wc.isDestroyed(),
    click: () => {
      if (!wc.isDestroyed()) wc.reload()
    }
  })

  // --- Case Files ("Pin to Easel") -------------------------------------------
  const pageURL = wc.isDestroyed() ? '' : wc.getURL()
  const linkURL = params.linkURL || ''
  const canPinLink = Boolean(actions.pinToEasel) && isWebUrl(linkURL)
  const canPinPage = Boolean(actions.pinToEasel) && isWebUrl(pageURL)
  if (canPinLink || canPinPage) {
    sep()
    if (canPinLink) {
      const linkText = (params.linkText || '').replace(/\s+/g, ' ').trim()
      push({
        label: 'Pin link to Case Files',
        click: () =>
          actions.pinToEasel?.({
            url: linkURL,
            title: linkText ? linkText.slice(0, 140) : undefined,
            kind: 'link'
          })
      })
    }
    if (canPinPage) {
      push({
        label: 'Add page to Case Files',
        click: () => {
          if (wc.isDestroyed()) return
          actions.pinToEasel?.({
            url: pageURL,
            title: wc.getTitle() || undefined,
            kind: 'webpage'
          })
        }
      })
    }
  }

  // --- Link -----------------------------------------------------------------
  if (linkURL) {
    sep()
    if (isWebUrl(linkURL)) {
      push({
        label: 'Open in new tab',
        click: () => actions.openInNewTab(linkURL)
      })
    }
    push({
      label: 'Copy link address',
      click: () => clipboard.writeText(linkURL)
    })
  }

  // --- Image ----------------------------------------------------------------
  const srcURL = params.srcURL || ''
  if (params.mediaType === 'image' && srcURL) {
    sep()
    if (isWebUrl(srcURL)) {
      push({
        label: 'Open image in new tab',
        click: () => actions.openInNewTab(srcURL)
      })
    }
    push({
      label: 'Copy image',
      enabled: params.hasImageContents !== false && !wc.isDestroyed(),
      click: () => {
        if (!wc.isDestroyed()) wc.copyImageAt(params.x, params.y)
      }
    })
    push({
      label: 'Copy image address',
      click: () => clipboard.writeText(srcURL)
    })
    push({
      label: 'Save image as…',
      enabled: isWebUrl(srcURL) && !wc.isDestroyed(),
      click: () => actions.saveAs(srcURL)
    })
  }

  // --- Editable fields --------------------------------------------------------
  const flags = params.editFlags
  if (params.isEditable) {
    sep()
    push({
      label: 'Cut',
      enabled: Boolean(flags?.canCut) && !wc.isDestroyed(),
      click: () => {
        if (!wc.isDestroyed()) wc.cut()
      }
    })
    push({
      label: 'Copy',
      enabled: Boolean(flags?.canCopy) && !wc.isDestroyed(),
      click: () => {
        if (!wc.isDestroyed()) wc.copy()
      }
    })
    push({
      label: 'Paste',
      enabled: Boolean(flags?.canPaste) && !wc.isDestroyed(),
      click: () => {
        if (!wc.isDestroyed()) wc.paste()
      }
    })
    push({
      label: 'Select All',
      enabled: Boolean(flags?.canSelectAll) && !wc.isDestroyed(),
      click: () => {
        if (!wc.isDestroyed()) wc.selectAll()
      }
    })
  } else if (params.selectionText && params.selectionText.trim()) {
    // --- Selected text (read-only page) --------------------------------------
    const text = params.selectionText
    sep()
    push({
      label: 'Copy',
      click: () => clipboard.writeText(text)
    })
    push({
      label: `Search in new tab: "${shortLabel(text)}"`,
      click: () => actions.searchInNewTab(text.trim())
    })
  }

  // --- Page / Dev -------------------------------------------------------------
  sep()
  push({
    label: 'Developer tools',
    enabled: !wc.isDestroyed(),
    click: () => {
      if (wc.isDestroyed()) return
      // Same main-process toggle as F12 / Ctrl+Shift+I; not reachable via IPC.
      if (wc.isDevToolsOpened()) wc.closeDevTools()
      else wc.openDevTools({ mode: 'detach' })
    }
  })
  push({
    label: 'Inspect Element',
    enabled: !wc.isDestroyed(),
    click: () => {
      if (!wc.isDestroyed()) wc.inspectElement(params.x, params.y)
    }
  })

  // Trim a trailing separator if the last push did not add anything after it.
  if (items.length > 0 && items[items.length - 1].type === 'separator') items.pop()
  return items
}

/**
 * Attaches the native right-click context menu to a page webContents.
 * `getWindow` returns the BrowserWindow hosting the view (WebContentsView
 * contents are not owned by a BrowserWindow, so the popup host is explicit).
 */
export function attachPageContextMenu(
  wc: WebContents,
  actions: PageContextMenuActions,
  getWindow: () => BrowserWindow | null
): void {
  wc.on('context-menu', (_event, params) => {
    if (wc.isDestroyed()) return
    const template = buildPageContextMenuTemplate(wc, params, actions)
    if (template.length === 0) return
    const menu = Menu.buildFromTemplate(template)
    const win = getWindow()
    menu.popup({
      window: win && !win.isDestroyed() ? win : undefined
    })
  })
}
