import { ipcRenderer } from 'electron'

// Sandboxed preload for extension popups (uBlock Origin panel, store
// extension popups). Reports the popup document's real content size and
// background so the host can size the native panel to the content instead of
// showing a large empty box around it. Exposes no globals to the page.

interface PopupFit {
  width: number
  height: number
  background?: string
}

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'HEAD', 'TITLE', 'BASE'])

function measure(): PopupFit | null {
  const body = document.body
  const root = document.documentElement
  if (!body || !root) return null
  const bodyStyle = getComputedStyle(body)
  if (bodyStyle.display === 'none') return null

  const bodyRect = body.getBoundingClientRect()
  const padRight = parseFloat(bodyStyle.paddingRight) || 0
  const padBottom = parseFloat(bodyStyle.paddingBottom) || 0
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight

  let contentRight = 0
  let contentBottom = 0
  let sawChild = false

  const consider = (el: Element): void => {
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    sawChild = true
    // Fixed-position elements are laid out against the viewport, not the body.
    const isFixed = style.position === 'fixed'
    const right = isFixed ? rect.right : rect.right - bodyRect.left
    const bottom = isFixed ? rect.bottom : rect.bottom - bodyRect.top
    contentRight = Math.max(contentRight, right)
    contentBottom = Math.max(contentBottom, bottom)
  }

  for (const child of Array.from(body.children)) {
    if (SKIP_TAGS.has(child.tagName)) continue
    consider(child)
  }

  let width = sawChild ? contentRight + padRight : bodyRect.width
  let height = sawChild ? contentBottom + padBottom : bodyRect.height

  // Content wider or taller than the current viewport needs more room (e.g.
  // uBlock's firewall panel). Only grow in that case: a block-level body that
  // merely fills the viewport must not stop the panel from shrinking to fit.
  if (body.scrollWidth > viewportWidth + 1) {
    width = Math.max(width, body.scrollWidth)
  }
  if (body.scrollHeight > viewportHeight + 1) {
    height = Math.max(height, body.scrollHeight)
  }

  width = Math.ceil(width)
  height = Math.ceil(height)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null

  let background = bodyStyle.backgroundColor
  if (!background || background === 'transparent' || /rgba\([^)]*,\s*0\s*\)$/.test(background)) {
    background = getComputedStyle(root).backgroundColor
  }
  if (!background || background === 'transparent' || /rgba\([^)]*,\s*0\s*\)$/.test(background)) {
    background = undefined
  }

  return { width, height, background }
}

function boot(): void {
  const body = document.body
  if (!body) return

  // Tell the host this popup reports its own size so it can wait for the real
  // measurement instead of falling back to a default box early.
  ipcRenderer.send('lenore:extension-popup-pending')

  let last = ''
  let raf = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const report = (): void => {
    raf = 0
    const fit = measure()
    if (!fit) return
    const key = `${fit.width}x${fit.height}|${fit.background || ''}`
    if (key === last) return
    last = key
    ipcRenderer.send('lenore:extension-popup-fit', fit)
  }

  const schedule = (): void => {
    // rAF is paused while the host keeps the view hidden for its first
    // measurement, so measure synchronously in that state. This lets the
    // panel appear already sized to its content.
    if (document.hidden) {
      report()
      return
    }
    if (raf) return
    raf = requestAnimationFrame(report)
    if (timer) clearTimeout(timer)
    timer = setTimeout(report, 180)
  }

  const resizeObserver = new ResizeObserver(schedule)
  const observeTree = (): void => {
    resizeObserver.disconnect()
    resizeObserver.observe(document.documentElement)
    resizeObserver.observe(body)
    for (const child of Array.from(body.children)) {
      if (SKIP_TAGS.has(child.tagName)) continue
      resizeObserver.observe(child)
      for (const grandchild of Array.from(child.children).slice(0, 12)) {
        resizeObserver.observe(grandchild)
      }
    }
  }

  const mutationObserver = new MutationObserver(() => {
    observeTree()
    schedule()
  })
  mutationObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-more', 'data-ui']
  })
  mutationObserver.observe(body, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-more', 'data-ui'],
    childList: true,
    subtree: true
  })

  observeTree()
  schedule()
  window.addEventListener('load', schedule, { once: true })
  window.addEventListener('resize', schedule)
  document.addEventListener('DOMContentLoaded', schedule)
  // Extension popups often render after async background-page messages.
  setTimeout(schedule, 250)
  setTimeout(schedule, 900)
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true })
} else {
  boot()
}
