// Sidebar tab drag-to-split hit-testing assertions (shared pure helper).
// Covers the floating-sidebar regression: dragging over or inside the floating
// sidebar must never resolve to a split drop zone; a split zone may only begin
// once the pointer leaves the sidebar AND clears the outside-drag margin, and
// only inside the page viewport (below the tab strip).
// Run with: npm run test:unit  (tests/tab-drag-split.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  TAB_SPLIT_DWELL_MS,
  TAB_SPLIT_OUTSIDE_MARGIN,
  TAB_SPLIT_ZONE_MAX,
  TAB_SPLIT_ZONE_MIN,
  tabSplitDropZone,
  tabSplitZoneWidth
} from '../src/shared/tabDragSplit.ts'

// A typical page viewport in the sidebar layout: 1000 x 700, origin top-left.
const PAGE = { x: 0, y: 0, width: 1000, height: 700 }
// Floating sidebar overlay: starts at the page origin, full page height,
// panel width + 2 x 8px inset (e.g. 284 + 16 = 300).
const SIDEBAR = { x: 0, y: 0, width: 300, height: 700 }
const at = (x, y, page = PAGE, sidebar = null) => tabSplitDropZone(x, y, page, sidebar)
const SIDEBAR_RIGHT = SIDEBAR.x + SIDEBAR.width
const LEFT_ZONE_START = SIDEBAR_RIGHT + TAB_SPLIT_OUTSIDE_MARGIN
const ZONE = tabSplitZoneWidth(PAGE.width) // 180

test('classic behavior without a floating sidebar: edge zones hug the page edges', () => {
  assert.equal(at(0, 350), 'left')
  assert.equal(at(1, 0), 'left')
  assert.equal(at(ZONE, 350), 'left')
  assert.equal(at(ZONE + 1, 350), null)
  assert.equal(at(PAGE.width / 2, 350), null)
  assert.equal(at(PAGE.width - ZONE - 1, 350), null)
  assert.equal(at(PAGE.width - ZONE, 350), 'right')
  assert.equal(at(PAGE.width - 1, 699), 'right')
  assert.equal(at(PAGE.width, 0), 'right')
})

test('the tab strip / chrome outside the page viewport never resolves to a zone', () => {
  // Above the page (shell header with the tab strip).
  assert.equal(at(20, -1), null)
  assert.equal(at(20, -54), null)
  assert.equal(at(500, -8), null)
  assert.equal(at(PAGE.width - 20, -1), null)
  // Left of / below the page viewport.
  assert.equal(at(-1, 350), null)
  assert.equal(at(20, PAGE.height + 1), null)
  assert.equal(at(PAGE.width + 1, 350), null)
})

test('zone width clamps between the min and max bounds', () => {
  assert.equal(tabSplitZoneWidth(1000), 180)
  assert.equal(tabSplitZoneWidth(500), TAB_SPLIT_ZONE_MIN) // 90 -> clamped up
  assert.equal(tabSplitZoneWidth(2000), TAB_SPLIT_ZONE_MAX) // 360 -> clamped down
  assert.equal(TAB_SPLIT_DWELL_MS, 280)
})

test('dragging over or inside the floating sidebar never arms a split', () => {
  for (const x of [0, 1, 80, 150, 284, SIDEBAR_RIGHT - 1, SIDEBAR_RIGHT]) {
    for (const y of [0, 40, 350, 699, 700]) {
      assert.equal(at(x, y, PAGE, SIDEBAR), null, `x=${x} y=${y} must not split`)
    }
  }
  // The bug scenario: the old left zone covered x <= 180, which is entirely
  // behind this sidebar; every one of those points is now neutral.
  for (let x = 0; x <= ZONE; x += 10) assert.equal(at(x, 350, PAGE, SIDEBAR), null)
})

test('leaving the sidebar is not enough: the outside-drag margin must be cleared', () => {
  // Just past the glass edge, still inside the dedicated outside margin.
  for (let d = 1; d < TAB_SPLIT_OUTSIDE_MARGIN; d++) {
    assert.equal(at(SIDEBAR_RIGHT + d, 350, PAGE, SIDEBAR), null, `+${d}px past sidebar`)
  }
  // Crossing the margin opens the left drop zone (which extends one zone wide).
  assert.equal(at(LEFT_ZONE_START, 350, PAGE, SIDEBAR), 'left')
  assert.equal(at(LEFT_ZONE_START + 1, 0, PAGE, SIDEBAR), 'left')
  assert.equal(at(LEFT_ZONE_START + ZONE, 699, PAGE, SIDEBAR), 'left')
  // Beyond the left drop zone (but still left of the right zone) is neutral.
  assert.equal(at(LEFT_ZONE_START + ZONE + 1, 350, PAGE, SIDEBAR), null)
  assert.equal(at(PAGE.width / 2 + 100, 350, PAGE, SIDEBAR), null)
})

test('the right edge drop zone still works while the floating sidebar is open', () => {
  assert.equal(at(PAGE.width - ZONE - 1, 350, PAGE, SIDEBAR), null)
  assert.equal(at(PAGE.width - ZONE, 350, PAGE, SIDEBAR), 'right')
  assert.equal(at(PAGE.width - 40, 350, PAGE, SIDEBAR), 'right')
  assert.equal(at(PAGE.width - 1, 350, PAGE, SIDEBAR), 'right')
})

test('a narrow floating sidebar (collapsed rail) keeps both drop zones usable', () => {
  const rail = { x: 0, y: 0, width: 80, height: 700 } // 64px rail + 16px inset
  const start = 80 + TAB_SPLIT_OUTSIDE_MARGIN
  assert.equal(at(79, 350, PAGE, rail), null)
  assert.equal(at(80, 350, PAGE, rail), null)
  assert.equal(at(start - 1, 350, PAGE, rail), null)
  assert.equal(at(start, 350, PAGE, rail), 'left')
  assert.equal(at(start + ZONE, 350, PAGE, rail), 'left')
  assert.equal(at(start + ZONE + 1, 350, PAGE, rail), null)
  assert.equal(at(PAGE.width - ZONE, 350, PAGE, rail), 'right')
})

test('the right zone is clipped by the outside margin when the sidebar is wide', () => {
  // A 600px-wide page with a 360px sidebar: outsideStart = 388, zone = 140.
  const page = { x: 0, y: 0, width: 600, height: 500 }
  const wide = { x: 0, y: 0, width: 360, height: 500 }
  assert.equal(at(359, 250, page, wide), null)
  assert.equal(at(387, 250, page, wide), null) // inside margin
  assert.equal(at(388, 250, page, wide), 'left')
  assert.equal(at(388 + 140, 250, page, wide), 'left')
  // 529..600 is in the right zone, but 388..528 already resolved as left,
  // and 529+ is right of the left band.
  assert.equal(at(529, 250, page, wide), 'right')
  assert.equal(at(600, 250, page, wide), 'right')
  // When the sidebar + outside margin reach the page's right edge there is no
  // outside drop zone left at all: the remaining sliver is still inside the
  // margin, so nothing arms (and the left viewport edge is sidebar territory).
  const nearlyFull = { x: 0, y: 0, width: 590, height: 500 }
  assert.equal(at(200, 250, page, nearlyFull), null) // inside sidebar
  assert.equal(at(591, 250, page, nearlyFull), null) // past the glass, inside margin
  assert.equal(at(600, 250, page, nearlyFull), null) // margin runs past the page edge
})

test('the sidebar rect is honored in page-relative coordinates (x/y offsets)', () => {
  // Sidebar inset from the page origin (e.g. a docked-offset overlay).
  const page = { x: 0, y: 0, width: 1000, height: 700 }
  const inset = { x: 20, y: 0, width: 300, height: 700 }
  const start = 20 + 300 + TAB_SPLIT_OUTSIDE_MARGIN
  assert.equal(at(20, 350, page, inset), null)
  assert.equal(at(319, 350, page, inset), null)
  assert.equal(at(start - 1, 350, page, inset), null)
  assert.equal(at(start, 350, page, inset), 'left')
})

test('a hidden/docked sidebar (null rect) falls back to the page edges', () => {
  // Even points that would be "inside" the sidebar when it is open are classic
  // left-zone points once the overlay is not intercepting pointer events.
  assert.equal(at(10, 350, PAGE, null), 'left')
  assert.equal(at(ZONE, 350, PAGE, null), 'left')
  assert.equal(at(SIDEBAR_RIGHT + 5, 350, PAGE, null), null)
  assert.equal(at(PAGE.width - 10, 350, PAGE, null), 'right')
})
