/**
 * Geometry + timing rules for the sidebar tab drag-to-edge split gesture.
 *
 * Shared by the main-process cursor tracker (browserEngine) and the unit tests.
 * Every rectangle and point is in page-relative CSS pixels: the origin is the
 * top-left corner of the page viewport (`contentBounds`), which sits below the
 * shell header / tab strip and is the exact area the floating sidebar overlay
 * covers.
 */

export interface TabDragRect {
  x: number
  y: number
  width: number
  height: number
}

export type TabSplitSide = 'left' | 'right'

/** How long the pointer must rest in a drop zone before the split preview arms. */
export const TAB_SPLIT_DWELL_MS = 280

/** Edge drop-zone width, clamped between the two bounds. */
export const TAB_SPLIT_ZONE_MIN = 140
export const TAB_SPLIT_ZONE_MAX = 240
export const TAB_SPLIT_ZONE_RATIO = 0.18

/**
 * Extra gap (px) the dragged tab must clear beyond the floating sidebar's
 * right edge before a split drop zone can begin: leaving the sidebar is not
 * enough on its own, so a sloppy drag just past the glass never arms.
 */
export const TAB_SPLIT_OUTSIDE_MARGIN = 28

export function tabSplitZoneWidth(pageWidth: number): number {
  return Math.max(
    TAB_SPLIT_ZONE_MIN,
    Math.min(TAB_SPLIT_ZONE_MAX, pageWidth * TAB_SPLIT_ZONE_RATIO)
  )
}

/**
 * Resolves which split drop zone (if any) a dragged tab is over.
 *
 * - The pointer must be inside the page viewport, which lies below the tab
 *   strip, so dragging along the shell header/tab strip can never arm a split.
 * - `sidebar` is the floating sidebar overlay's rect while it is on screen and
 *   accepting pointer events, or null when the sidebar is docked or hidden.
 *   While the sidebar is open the pointer must never be inside it (that is tab
 *   reorder / hover territory) and must clear TAB_SPLIT_OUTSIDE_MARGIN past its
 *   right edge before either drop zone can begin.
 * - Without the floating sidebar the classic edge zones apply: the left zone is
 *   the page's own left edge and the right zone hugs the right edge.
 */
export function tabSplitDropZone(
  relX: number,
  relY: number,
  page: TabDragRect,
  sidebar: TabDragRect | null
): TabSplitSide | null {
  if (relX < 0 || relY < 0 || relX > page.width || relY > page.height) return null
  if (sidebar) {
    const insideSidebar =
      relX >= sidebar.x &&
      relX <= sidebar.x + sidebar.width &&
      relY >= sidebar.y &&
      relY <= sidebar.y + sidebar.height
    if (insideSidebar) return null
  }
  const zone = tabSplitZoneWidth(page.width)
  // First x where an outside drop zone may start. Without the floating sidebar
  // the left zone is the page's own left edge (classic behavior); with it, the
  // left zone begins only after the sidebar plus the outside-drag margin.
  const outsideStart = sidebar ? sidebar.x + sidebar.width + TAB_SPLIT_OUTSIDE_MARGIN : 0
  if (relX >= outsideStart && relX <= outsideStart + zone) return 'left'
  if (relX >= Math.max(page.width - zone, outsideStart)) return 'right'
  return null
}
