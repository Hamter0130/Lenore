// Bipolar Liquid Glass tint: legacy profile migration, slider formatting and
// the white/transparent/black rendering layer.
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatLiquidGlassTint,
  liquidGlassTintFill,
  liquidGlassTintLayer,
  normalizeLiquidGlassTuning
} from '../src/shared/sidebarStyle.ts'

const near = (actual, expected) => {
  assert.ok(Math.abs(actual - expected) < 1e-12, `expected ${expected}, got ${actual}`)
}

test('liquid glass tint: numeric values clamp to -100..100 and round', () => {
  assert.equal(normalizeLiquidGlassTuning({ tint: -40 }).tint, -40)
  assert.equal(normalizeLiquidGlassTuning({ tint: 0 }).tint, 0)
  assert.equal(normalizeLiquidGlassTuning({ tint: 42.6 }).tint, 43)
  assert.equal(normalizeLiquidGlassTuning({ tint: 999 }).tint, 100)
  assert.equal(normalizeLiquidGlassTuning({ tint: -999 }).tint, -100)
  assert.equal(normalizeLiquidGlassTuning({ tint: '-25' }).tint, -25)
  assert.equal(normalizeLiquidGlassTuning({ tint: Number.NaN }).tint, 0)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'not-a-number' }).tint, 0)
  assert.equal(normalizeLiquidGlassTuning({}).tint, 0)
  assert.equal(normalizeLiquidGlassTuning(null).tint, 0)
})

test('liquid glass tint: legacy white migrates to the lighter (negative) side', () => {
  // magnitude = min(100, round(60 + opacity * 0.4))
  assert.equal(normalizeLiquidGlassTuning({ tint: 'white', tintOpacity: 0 }).tint, -60)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'white', tintOpacity: 25 }).tint, -70)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'white', tintOpacity: 50 }).tint, -80)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'white', tintOpacity: 100 }).tint, -100)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'white', tintOpacity: 500 }).tint, -100)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'white' }).tint, -60)
})

test('liquid glass tint: legacy black migrates to the darker (positive) side', () => {
  assert.equal(normalizeLiquidGlassTuning({ tint: 'black', tintOpacity: 0 }).tint, 60)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'black', tintOpacity: 10 }).tint, 64)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'black', tintOpacity: 50 }).tint, 80)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'black', tintOpacity: 100 }).tint, 100)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'black', tintOpacity: -20 }).tint, 60)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'black' }).tint, 60)
})

test('liquid glass tint: transparent / unknown legacy profiles become 0', () => {
  assert.equal(normalizeLiquidGlassTuning({ tint: 'transparent', tintOpacity: 80 }).tint, 0)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'transparent' }).tint, 0)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'bogus', tintOpacity: 90 }).tint, 0)
})

test('liquid glass tint: migration also clamps legacy opacity to 0..100', () => {
  // Out-of-range legacy opacity values are clamped before the magnitude math.
  assert.equal(normalizeLiquidGlassTuning({ tint: 'white', tintOpacity: '75' }).tint, -90)
  assert.equal(normalizeLiquidGlassTuning({ tint: 'black', tintOpacity: 'abc' }).tint, 60)
})

test('liquid glass tint: slider readout uses -N% / 0% / +N%', () => {
  assert.equal(formatLiquidGlassTint(-40), '-40%')
  assert.equal(formatLiquidGlassTint(0), '0%')
  assert.equal(formatLiquidGlassTint(40), '+40%')
  assert.equal(formatLiquidGlassTint(100), '+100%')
  assert.equal(formatLiquidGlassTint(-100), '-100%')
  assert.equal(formatLiquidGlassTint(12.6), '+13%')
  assert.equal(formatLiquidGlassTint(-12.6), '-13%')
  assert.equal(formatLiquidGlassTint(-0), '0%')
  assert.equal(formatLiquidGlassTint(250), '+100%')
  assert.equal(formatLiquidGlassTint(-250), '-100%')
  assert.equal(formatLiquidGlassTint(Number.NaN), '0%')
})

test('liquid glass tint mapping: negative values blend white up to #fafafa 0x60 alpha', () => {
  const max = liquidGlassTintLayer(-100)
  assert.deepEqual(max.rgb, { r: 250, g: 250, b: 250 })
  near(max.alpha, 0x60 / 255)

  const partial = liquidGlassTintLayer(-40)
  assert.deepEqual(partial.rgb, { r: 250, g: 250, b: 250 })
  near(partial.alpha, 0.4 * (0x60 / 255))

  // Out-of-range negative values clamp at the white end.
  assert.deepEqual(liquidGlassTintLayer(-500), max)
})

test('liquid glass tint mapping: positive values blend near-black up to 0x80 alpha', () => {
  const max = liquidGlassTintLayer(100)
  assert.deepEqual(max.rgb, { r: 9, g: 9, b: 11 })
  near(max.alpha, 0x80 / 255)

  const partial = liquidGlassTintLayer(40)
  assert.deepEqual(partial.rgb, { r: 9, g: 9, b: 11 })
  near(partial.alpha, 0.4 * (0x80 / 255))

  // Out-of-range positive values clamp at the black end.
  assert.deepEqual(liquidGlassTintLayer(500), max)
})

test('liquid glass tint mapping: 0 / invalid is fully transparent', () => {
  for (const tint of [0, -0, Number.NaN, Number.POSITIVE_INFINITY]) {
    const layer = liquidGlassTintLayer(tint)
    assert.equal(layer.alpha, 0)
    assert.equal(liquidGlassTintFill(tint), '#09090b00')
  }
})

test('liquid glass tint fill: CSS colours follow the bipolar layer', () => {
  assert.equal(liquidGlassTintFill(-40), 'rgba(250, 250, 250, 0.151)')
  assert.equal(liquidGlassTintFill(40), 'rgba(9, 9, 11, 0.201)')
  assert.equal(liquidGlassTintFill(-100), 'rgba(250, 250, 250, 0.376)')
  assert.equal(liquidGlassTintFill(100), 'rgba(9, 9, 11, 0.502)')
  // Extremes clamp to the same colours as +/-100.
  assert.equal(liquidGlassTintFill(-999), 'rgba(250, 250, 250, 0.376)')
  assert.equal(liquidGlassTintFill(999), 'rgba(9, 9, 11, 0.502)')
})
