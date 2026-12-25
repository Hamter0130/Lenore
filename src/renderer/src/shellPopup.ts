/**
 * Shell DOM popups (context menus) render in the shell, which sits *below* the
 * native page WebContentsView. Main only knows the page rectangle, so the
 * renderer reports when an open menu actually overlaps it; main then tucks the
 * page view away until the menu closes (`window.lenore.setShellPopupOpen`).
 *
 * Menus that stay clear of the page (e.g. inside the sidebar column) never
 * trigger it, so the page does not flicker for them.
 */
export interface PageRect {
  x: number
  y: number
  width: number
  height: number
}

let pageRect: PageRect | null = null
const holders = new Set<symbol>()
let reported = false

/** App reports the page viewport rectangle (CSS px, shell coordinates). */
export function setPageViewportRect(rect: PageRect | null): void {
  pageRect = rect
}

function report(): void {
  const want = holders.size > 0
  if (want === reported) return
  reported = want
  window.lenore.setShellPopupOpen(want)
}

/** Does a menu rectangle touch the native page viewport? */
export function overlapsPage(rect: {
  left: number
  top: number
  right: number
  bottom: number
}): boolean {
  if (!pageRect || pageRect.width <= 0 || pageRect.height <= 0) return true
  return (
    rect.right > pageRect.x + 0.5 &&
    rect.left < pageRect.x + pageRect.width - 0.5 &&
    rect.bottom > pageRect.y + 0.5 &&
    rect.top < pageRect.y + pageRect.height - 0.5
  )
}

/** Hold (or release) the page for one popup; main hears about it on the first/last holder only. */
export function holdPageForPopup(id: symbol, hold: boolean): void {
  if (hold) holders.add(id)
  else holders.delete(id)
  report()
}
