// Main-window geometry helpers: persistence validation and restoring bounds
// onto the current display layout (including monitor changes / off-screen).
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  SETUP_WINDOW_HEIGHT,
  SETUP_WINDOW_MIN_HEIGHT,
  SETUP_WINDOW_MIN_WIDTH,
  SETUP_WINDOW_WIDTH,
  defaultWindowBounds,
  normalizeWindowBounds,
  resolveWindowBounds,
  setupWindowBounds,
  setupWindowMinSize
} from '../src/shared/windowState.ts'

test('window state: defaults stay in a sane desktop range', () => {
  assert.ok(DEFAULT_WINDOW_WIDTH > MIN_WINDOW_WIDTH)
  assert.ok(DEFAULT_WINDOW_HEIGHT > MIN_WINDOW_HEIGHT)
})

test('window state: normalizeWindowBounds validates and rounds stored bounds', () => {
  assert.equal(normalizeWindowBounds(null), null)
  assert.equal(normalizeWindowBounds(undefined), null)
  assert.equal(normalizeWindowBounds('bad'), null)
  assert.equal(normalizeWindowBounds({ x: 0, y: 0, width: '1200', height: 800 }), null)
  assert.equal(normalizeWindowBounds({ x: 0, y: 0, width: NaN, height: 800 }), null)
  assert.equal(
    normalizeWindowBounds({ x: 0, y: 0, width: MIN_WINDOW_WIDTH - 1, height: 800 }),
    null
  )
  assert.equal(
    normalizeWindowBounds({ x: 0, y: 0, width: 1200, height: MIN_WINDOW_HEIGHT - 1 }),
    null
  )
  assert.equal(normalizeWindowBounds({ x: 0, y: 0, width: 200000, height: 800 }), null)
  assert.deepEqual(
    normalizeWindowBounds({ x: 10.4, y: 20.6, width: 1200.2, height: 800.8, extra: true }),
    { x: 10, y: 21, width: 1200, height: 801 }
  )
  assert.deepEqual(
    normalizeWindowBounds({ x: 0, y: 0, width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT }),
    { x: 0, y: 0, width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT }
  )
})

test('window state: resolveWindowBounds keeps an on-screen window exactly where it was', () => {
  const areas = [{ x: 0, y: 0, width: 1920, height: 1040 }]
  assert.deepEqual(resolveWindowBounds({ x: 120, y: 80, width: 1200, height: 800 }, areas), {
    x: 120,
    y: 80,
    width: 1200,
    height: 800
  })
})

test('window state: resolveWindowBounds clamps oversized or off-edge windows into the work area', () => {
  const areas = [{ x: 0, y: 0, width: 1600, height: 860 }]
  assert.deepEqual(resolveWindowBounds({ x: 900, y: 500, width: 1800, height: 1000 }, areas), {
    x: 0,
    y: 0,
    width: 1600,
    height: 860
  })
  assert.deepEqual(resolveWindowBounds({ x: 500, y: 300, width: 1200, height: 800 }, areas), {
    x: 400,
    y: 60,
    width: 1200,
    height: 800
  })
  assert.deepEqual(resolveWindowBounds({ x: 0, y: 0, width: 400, height: 300 }, areas), {
    x: 0,
    y: 0,
    width: MIN_WINDOW_WIDTH,
    height: MIN_WINDOW_HEIGHT
  })
})

test('window state: resolveWindowBounds rejects fully off-screen or sliver-visible windows', () => {
  const areas = [{ x: 0, y: 0, width: 1920, height: 1040 }]
  assert.equal(resolveWindowBounds({ x: 3000, y: 2000, width: 1200, height: 800 }, areas), null)
  assert.equal(resolveWindowBounds({ x: 1900, y: 0, width: 1200, height: 800 }, areas), null)
  assert.equal(resolveWindowBounds({ x: -1100, y: 0, width: 1200, height: 800 }, areas), null)
  assert.equal(resolveWindowBounds({ x: 0, y: 0, width: 1200, height: 800 }, []), null)
  assert.equal(resolveWindowBounds(null, areas), null)
})

test('window state: resolveWindowBounds handles negative-coordinate secondary displays', () => {
  const areas = [
    { x: 0, y: 0, width: 1920, height: 1040 },
    { x: -1920, y: 0, width: 1920, height: 1040 }
  ]
  assert.deepEqual(
    resolveWindowBounds({ x: -1500, y: 100, width: 1000, height: 700 }, areas),
    { x: -1500, y: 100, width: 1000, height: 700 }
  )
  // Saved on a display that no longer exists on the left: falls back to null
  // when no listed display matches that area, otherwise clamps into primary.
  assert.deepEqual(
    resolveWindowBounds({ x: -5000, y: 100, width: 1000, height: 700 }, areas),
    null
  )
})
test('window state: defaultWindowBounds keeps 1420x900 centered when it fits', () => {
  assert.deepEqual(defaultWindowBounds({ x: 0, y: 0, width: 1920, height: 1040 }), {
    x: 250,
    y: 70,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT
  })
})

test('window state: defaultWindowBounds shrinks into smaller work areas with a margin', () => {
  // 1536x864 display: 1420x900 default is too tall, so height shrinks to
  // 864 - 32 = 832 and the window is centered.
  assert.deepEqual(defaultWindowBounds({ x: 0, y: 0, width: 1536, height: 864 }), {
    x: 58,
    y: 16,
    width: DEFAULT_WINDOW_WIDTH,
    height: 832
  })
  // Secondary display with an offset work area keeps the default size centered
  // within that display.
  assert.deepEqual(defaultWindowBounds({ x: -1920, y: 40, width: 1920, height: 1040 }), {
    x: -1670,
    y: 110,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT
  })
  assert.deepEqual(defaultWindowBounds(null), {
    x: 0,
    y: 0,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT
  })
})

test('window state: setupWindowBounds is compact and centered on large work areas', () => {
  assert.ok(SETUP_WINDOW_WIDTH < DEFAULT_WINDOW_WIDTH)
  assert.ok(SETUP_WINDOW_HEIGHT < DEFAULT_WINDOW_HEIGHT)
  assert.ok(SETUP_WINDOW_MIN_WIDTH < SETUP_WINDOW_WIDTH)
  assert.ok(SETUP_WINDOW_MIN_HEIGHT < SETUP_WINDOW_HEIGHT)
  // 1920x1040 DIP (e.g. 1920x1080 at 100%): 1000x700 centered with a 28px margin.
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 1920, height: 1040 }), {
    x: 460,
    y: 170,
    width: SETUP_WINDOW_WIDTH,
    height: SETUP_WINDOW_HEIGHT
  })
  // 2560x1400 DIP: same compact size, still centered.
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 2560, height: 1400 }), {
    x: 780,
    y: 350,
    width: SETUP_WINDOW_WIDTH,
    height: SETUP_WINDOW_HEIGHT
  })
  // Offset / negative-coordinate secondary displays keep the setup window on
  // that same display.
  assert.deepEqual(setupWindowBounds({ x: -1920, y: 40, width: 1920, height: 1040 }), {
    x: -1460,
    y: 210,
    width: SETUP_WINDOW_WIDTH,
    height: SETUP_WINDOW_HEIGHT
  })
  assert.deepEqual(setupWindowBounds(null), {
    x: 0,
    y: 0,
    width: SETUP_WINDOW_WIDTH,
    height: SETUP_WINDOW_HEIGHT
  })
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 0, height: 0 }), {
    x: 0,
    y: 0,
    width: SETUP_WINDOW_WIDTH,
    height: SETUP_WINDOW_HEIGHT
  })
})

test('window state: setupWindowBounds shrinks and centers on small or scaled work areas', () => {
  // 1920x1080 at 125% -> about 1536x824 DIP with taskbar: roomy enough for
  // the full 1000x700 with the normal 28px margin.
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 1536, height: 824 }), {
    x: 268,
    y: 62,
    width: SETUP_WINDOW_WIDTH,
    height: SETUP_WINDOW_HEIGHT
  })
  // 1920x1080 at 150% -> about 1280x680 DIP with taskbar: too short for the
  // full setup window plus margin, so it tightens to 12px and shrinks height.
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 1280, height: 680 }), {
    x: 140,
    y: 12,
    width: SETUP_WINDOW_WIDTH,
    height: 656
  })
  // 1366x768 at 100% (work area ~1366x728): still fits the full height with
  // the tighter margin; the width stays compact and centered.
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 1366, height: 728 }), {
    x: 183,
    y: 14,
    width: SETUP_WINDOW_WIDTH,
    height: SETUP_WINDOW_HEIGHT
  })
  // 1366x768 at 100% with browser/taskbar chrome taking 120px: height shrinks.
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 1366, height: 648 }), {
    x: 183,
    y: 12,
    width: SETUP_WINDOW_WIDTH,
    height: 624
  })
  // 1366x768 at 125% -> about 1093x574 DIP: both dimensions shrink, centered.
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 1093, height: 574 }), {
    x: 47,
    y: 12,
    width: 1000,
    height: 550
  })
  // 800x480 work area: compact window fits with a 12px margin on each side.
  assert.deepEqual(setupWindowBounds({ x: 0, y: 0, width: 800, height: 480 }), {
    x: 12,
    y: 12,
    width: 776,
    height: 456
  })
  // Degenerate tiny work area never produces negative sizes.
  const tiny = setupWindowBounds({ x: 10, y: 20, width: 20, height: 10 })
  assert.ok(tiny.width >= 1 && tiny.height >= 1)
})

test('window state: setupWindowMinSize never exceeds the compact setup bounds', () => {
  assert.deepEqual(setupWindowMinSize({ width: 1000, height: 700 }), {
    width: SETUP_WINDOW_MIN_WIDTH,
    height: SETUP_WINDOW_MIN_HEIGHT
  })
  assert.deepEqual(setupWindowMinSize({ width: 800, height: 456 }), {
    width: SETUP_WINDOW_MIN_WIDTH,
    height: SETUP_WINDOW_MIN_HEIGHT
  })
  // A very short work area lowers the minimum height so resizing still fits.
  assert.deepEqual(setupWindowMinSize({ width: 800, height: 350 }), {
    width: SETUP_WINDOW_MIN_WIDTH,
    height: 350
  })
  // A narrow work area lowers the minimum width too.
  assert.deepEqual(setupWindowMinSize({ width: 500, height: 400 }), {
    width: 500,
    height: 400
  })
})

