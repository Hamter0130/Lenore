// HTML-fullscreen "Exit full screen" overlay: geometry + hover state machine
// (shared pure helper used by browserEngine.ts for the top-centre overlay).
// Covers: button placement, tiny-window clamping, top-band reveal with
// hysteresis, and hide-on-unfocus / hide-on-leave.
// Run with: npm run test:unit  (tests/fullscreen-exit-overlay.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EXIT_FULLSCREEN_ACTION,
  FULLSCREEN_EXIT_BUTTON_HEIGHT,
  FULLSCREEN_EXIT_BUTTON_WIDTH,
  FULLSCREEN_EXIT_HIDE_ZONE,
  FULLSCREEN_EXIT_POLL_MS,
  FULLSCREEN_EXIT_TOP_GAP,
  FULLSCREEN_EXIT_TRIGGER_ZONE,
  fullscreenExitButtonRect,
  nextFullscreenExitVisible
} from '../src/shared/fullscreenExitOverlay.ts'

// Typical fullscreen content areas.
const HD = { w: 1920, h: 1080 }
const LAPTOP = { w: 1366, h: 768 }

test('constants keep the pill compact and inside the reveal band', () => {
  assert.ok(FULLSCREEN_EXIT_BUTTON_WIDTH >= 120 && FULLSCREEN_EXIT_BUTTON_WIDTH <= 220)
  assert.ok(FULLSCREEN_EXIT_BUTTON_HEIGHT >= 28 && FULLSCREEN_EXIT_BUTTON_HEIGHT <= 48)
  assert.ok(FULLSCREEN_EXIT_TRIGGER_ZONE < FULLSCREEN_EXIT_HIDE_ZONE, 'hysteresis band exists')
  // The whole button sits inside the top reveal band, so the pointer over the
  // button always keeps it revealed.
  assert.ok(FULLSCREEN_EXIT_TOP_GAP + FULLSCREEN_EXIT_BUTTON_HEIGHT <= FULLSCREEN_EXIT_TRIGGER_ZONE)
  assert.ok(FULLSCREEN_EXIT_POLL_MS > 0 && FULLSCREEN_EXIT_POLL_MS <= 100)
  assert.equal(typeof EXIT_FULLSCREEN_ACTION, 'string')
  assert.ok(EXIT_FULLSCREEN_ACTION.length > 0)
})

test('button is anchored top-centre of the content area', () => {
  for (const { w, h } of [HD, LAPTOP]) {
    const r = fullscreenExitButtonRect(w, h)
    assert.equal(r.width, FULLSCREEN_EXIT_BUTTON_WIDTH)
    assert.equal(r.height, FULLSCREEN_EXIT_BUTTON_HEIGHT)
    assert.equal(r.y, FULLSCREEN_EXIT_TOP_GAP)
    // Horizontally centred (within half a pixel of rounding).
    assert.ok(Math.abs(r.x + r.width / 2 - w / 2) <= 0.5, `centred in ${w}px: ${JSON.stringify(r)}`)
    assert.ok(r.x >= 0 && r.x + r.width <= w)
    assert.ok(r.y + r.height <= h)
  }
  assert.equal(fullscreenExitButtonRect(1920, 1080).x, (1920 - FULLSCREEN_EXIT_BUTTON_WIDTH) / 2)
})

test('odd widths still centre cleanly and stay in bounds', () => {
  const r = fullscreenExitButtonRect(1601, 901)
  assert.equal(r.x, Math.round((1601 - FULLSCREEN_EXIT_BUTTON_WIDTH) / 2))
  // Half-pixel rounding may leave one spare pixel on one side, never overlap.
  assert.ok(Math.abs(r.x - (1601 - r.x - r.width)) <= 1)
  assert.ok(r.x >= 0 && r.x + r.width <= 1601)
  assert.ok(Math.abs(r.x + r.width / 2 - 1601 / 2) <= 0.5)
})

test('tiny / degenerate windows clamp the button instead of overflowing', () => {
  assert.deepEqual(fullscreenExitButtonRect(100, 30), { x: 0, y: 0, width: 100, height: 30 })
  assert.deepEqual(fullscreenExitButtonRect(0, 0), { x: 0, y: 0, width: 0, height: 0 })
  assert.deepEqual(fullscreenExitButtonRect(-50, -10), { x: 0, y: 0, width: 0, height: 0 })
  assert.deepEqual(fullscreenExitButtonRect(Number.NaN, Number.NaN), {
    x: 0,
    y: 0,
    width: 0,
    height: 0
  })
  const small = fullscreenExitButtonRect(140, 20)
  assert.equal(small.width, 140)
  assert.equal(small.height, 20)
  assert.equal(small.x, 0)
  assert.equal(small.y, 0)
})

test('pointer in the top band reveals the button (even from hidden)', () => {
  assert.equal(nextFullscreenExitVisible(false, { x: 960, y: 0 }, HD.w, HD.h), true)
  assert.equal(nextFullscreenExitVisible(false, { x: 960, y: 1 }, HD.w, HD.h), true)
  assert.equal(nextFullscreenExitVisible(false, { x: 960, y: FULLSCREEN_EXIT_TRIGGER_ZONE }, HD.w, HD.h), true)
  // Band spans the full width, including both top corners.
  assert.equal(nextFullscreenExitVisible(false, { x: 0, y: 10 }, HD.w, HD.h), true)
  assert.equal(nextFullscreenExitVisible(false, { x: HD.w - 1, y: 10 }, HD.w, HD.h), true)
  // Directly over the pill (top-centre).
  const r = fullscreenExitButtonRect(HD.w, HD.h)
  assert.equal(nextFullscreenExitVisible(false, { x: r.x + r.width / 2, y: r.y + r.height / 2 }, HD.w, HD.h), true)
})

test('pointer below the top band never reveals the button', () => {
  assert.equal(nextFullscreenExitVisible(false, { x: 960, y: FULLSCREEN_EXIT_TRIGGER_ZONE + 1 }, HD.w, HD.h), false)
  assert.equal(nextFullscreenExitVisible(false, { x: 960, y: FULLSCREEN_EXIT_HIDE_ZONE }, HD.w, HD.h), false)
  assert.equal(nextFullscreenExitVisible(false, { x: 960, y: 400 }, HD.w, HD.h), false)
  assert.equal(nextFullscreenExitVisible(false, { x: 960, y: HD.h - 1 }, HD.w, HD.h), false)
})

test('hysteresis: once revealed it stays through the band and hides past HIDE_ZONE', () => {
  // Just below the trigger zone: stays as-is.
  assert.equal(nextFullscreenExitVisible(true, { x: 700, y: FULLSCREEN_EXIT_TRIGGER_ZONE + 1 }, HD.w, HD.h), true)
  assert.equal(nextFullscreenExitVisible(true, { x: 700, y: FULLSCREEN_EXIT_HIDE_ZONE }, HD.w, HD.h), true)
  assert.equal(nextFullscreenExitVisible(true, { x: 700, y: FULLSCREEN_EXIT_HIDE_ZONE + 1 }, HD.w, HD.h), false)

  // Walk the pointer down from the top band: reveal, hold, then hide.
  let visible = false
  const walk = [
    [300, false],
    [40, true],
    [60, true],
    [70, true],
    [90, false],
    [200, false]
  ]
  for (const [y, expected] of walk) {
    visible = nextFullscreenExitVisible(visible, { x: 800, y }, HD.w, HD.h)
    assert.equal(visible, expected, `y=${y}`)
  }
  // Re-entering the top band reveals it again.
  assert.equal(nextFullscreenExitVisible(visible, { x: 800, y: 12 }, HD.w, HD.h), true)
})

test('leaving the window or losing focus hides the button immediately', () => {
  // null = unfocused / no pointer sample.
  assert.equal(nextFullscreenExitVisible(true, null, HD.w, HD.h), false)
  assert.equal(nextFullscreenExitVisible(false, null, HD.w, HD.h), false)
  // Outside the content area, even at a top-band y.
  assert.equal(nextFullscreenExitVisible(true, { x: -1, y: 10 }, HD.w, HD.h), false)
  assert.equal(nextFullscreenExitVisible(true, { x: HD.w, y: 10 }, HD.w, HD.h), false)
  assert.equal(nextFullscreenExitVisible(true, { x: 960, y: -1 }, HD.w, HD.h), false)
  assert.equal(nextFullscreenExitVisible(true, { x: 960, y: HD.h }, HD.w, HD.h), false)
  // Degenerate content area.
  assert.equal(nextFullscreenExitVisible(true, { x: 0, y: 0 }, 0, 0), false)
})

test('a fresh overlay starts hidden for every non-top pointer position', () => {
  // Simulates the poll loop right after entering fullscreen: the cursor is
  // mid-video, so the button stays tucked away until the pointer hits the top.
  let visible = false
  for (const y of [120, 480, 900, 60, 10]) {
    visible = nextFullscreenExitVisible(visible, { x: 500, y }, LAPTOP.w, LAPTOP.h)
  }
  assert.equal(visible, true, 'revealed only when the pointer reaches the top band')
  visible = nextFullscreenExitVisible(visible, null, LAPTOP.w, LAPTOP.h)
  assert.equal(visible, false, 'window blur tucks it away')
})
