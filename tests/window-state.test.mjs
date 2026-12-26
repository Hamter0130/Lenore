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
  defaultWindowBounds,
  normalizeWindowBounds,
  resolveWindowBounds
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
