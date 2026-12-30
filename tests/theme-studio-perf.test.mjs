// Theme studio performance guardrails: appearance coalescing, lazy view
// mounting, memoized picker subcomponents, cached drag geometry and cheap
// off-screen cards / GPU-only transitions.
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  appearancePatch,
  opacityToTransparency,
  transparencyToOpacity
} from '../src/shared/appearance.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')
const studio = read('../src/renderer/src/components/ThemeStudioModal.tsx')
const css = read('../src/renderer/src/index.css')
const app = read('../src/renderer/src/App.tsx')

const ruleBlocks = (source, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'g')
  return [...source.matchAll(re)].map((m) => m[2])
}

test('appearance coalescing: patch only contains values that changed', () => {
  const sent = { grainIntensity: 15, transparency: 51 }

  // Nothing changed => empty patch (no IPC echo).
  assert.deepEqual(appearancePatch({ grainIntensity: 15, transparency: 51 }, sent), {})

  // Only the moved slider is included.
  assert.deepEqual(appearancePatch({ grainIntensity: 80, transparency: 51 }, sent), {
    grainIntensity: 80
  })
  assert.deepEqual(appearancePatch({ grainIntensity: 15, transparency: 70 }, sent), {
    transparency: 70
  })
  assert.deepEqual(appearancePatch({ grainIntensity: 80, transparency: 70 }, sent), {
    grainIntensity: 80,
    transparency: 70
  })

  // Zero values are real values and must still be sent.
  assert.deepEqual(appearancePatch({ grainIntensity: 0, transparency: 0 }, sent), {
    grainIntensity: 0,
    transparency: 0
  })

  // A whole drag burst coalesces to the final desired pair, then flushing the
  // same values again is a no-op.
  const desired = { grainIntensity: 15, transparency: 49 }
  const patch = appearancePatch(desired, sent)
  assert.deepEqual(patch, { transparency: 49 })
  const sentAfter = { ...sent, ...patch }
  assert.deepEqual(appearancePatch(desired, sentAfter), {})

  // Opacity <-> Transparency mapping stays canonical through a coalesced drag.
  const opacityMove = appearancePatch(
    { grainIntensity: 15, transparency: opacityToTransparency(80) },
    sent
  )
  assert.deepEqual(opacityMove, { transparency: 20 })
  assert.equal(transparencyToOpacity(opacityMove.transparency), 80)
})

test('theme studio: Appearance pushes use the equality-guarded trailing debounce', () => {
  assert.match(studio, /const APPEARANCE_DEBOUNCE_MS = 100\b/)
  assert.match(studio, /const THEME_COMMIT_DEBOUNCE_MS = 100\b/)
  const flushStart = studio.indexOf('const flushAppearance = useCallback')
  assert.ok(flushStart > 0)
  const flushBody = studio.slice(flushStart, flushStart + 900)
  assert.match(flushBody, /appearancePatch\(desired, sent\)/)
  assert.match(flushBody, /appearanceSentRef\.current = \{ \.\.\.desired \}/)
  // Flush handlers on both picker sliders cover release/cancel/keyboard/blur.
  for (const marker of [
    /ref=\{pickerOpacityRangeRef\}[\s\S]{0,900}?onPointerUp=\{flushAppearance\}[\s\S]{0,300}?onPointerCancel=\{flushAppearance\}[\s\S]{0,300}?onKeyUp=\{flushAppearance\}[\s\S]{0,300}?onBlur=\{flushAppearance\}/,
    /ref=\{pickerGrainRangeRef\}[\s\S]{0,900}?onPointerUp=\{flushAppearance\}[\s\S]{0,300}?onPointerCancel=\{flushAppearance\}[\s\S]{0,300}?onKeyUp=\{flushAppearance\}[\s\S]{0,300}?onBlur=\{flushAppearance\}/
  ]) {
    assert.match(studio, marker)
  }
  // External snapshot changes are ignored while a local update is pending.
  assert.match(
    studio,
    /useEffect\(\(\) => \{\s*if \(appearanceTimerRef\.current !== null\) return[\s\S]{0,2500}?\}, \[grainIntensity, transparency\]\)/
  )
  // Liquid Glass tuning uses the same local-first debounce + flush.
  assert.match(studio, /const flushLiquidTuning = useCallback/)
  assert.match(studio, /onPointerUp=\{flushLiquidTuning\}/)
  assert.match(studio, /onPointerUp=\{flushThemeSave\}/)
})

test('theme studio: opens without blanking the shell or exposing the native page view', () => {
  // Opaque scrim from the first frame; only the sheet itself animates in.
  const studioScrim = ruleBlocks(css, ".lenore-sheet-scrim[data-variant='studio']")
  assert.ok(studioScrim.length > 0)
  for (const body of studioScrim) {
    assert.doesNotMatch(body, /tsScrimIn/, 'studio scrim must not fade in from transparent')
  }
  assert.ok(studioScrim.some((body) => /animation:\s*none/.test(body)))
  assert.doesNotMatch(css, /@keyframes tsScrimIn/)
  // The lazy studio mounts behind its own Suspense boundary with an opaque
  // cover, so a pending chunk never suspends the root shell to the acrylic.
  assert.match(
    app,
    /<Suspense fallback=\{<div className="lenore-sheet-boot"[\s\S]{0,80}?\}>\s*<ThemeStudioModal/
  )
  // Opening locks the native view before committing the modal state.
  const openStart = app.indexOf('const openThemeStudio = useCallback')
  assert.ok(openStart > 0)
  const openBody = app.slice(openStart, openStart + 400)
  const lockAt = openBody.indexOf('setOverlayOpen(true)')
  const openAt = openBody.indexOf('setThemeStudioOpen(true)')
  assert.ok(lockAt > 0 && openAt > lockAt, 'view lock must precede modal state commit')
})

test('theme studio: inactive views skip mounting until visited and are frozen once hidden', () => {
  assert.match(studio, /const FreezeWhenInactive = React\.memo<\{[^>]*active: boolean[^>]*children/)
  assert.match(
    studio,
    /React\.memo<\{[^>]*active: boolean[^>]*children[^>]*>\([\s\S]{0,200}?\(prev, next\) => !prev\.active && !next\.active/,
    'FreezeWhenInactive must bail out while both previous and next are inactive'
  )
  assert.match(studio, /const \[visitedViews, setVisitedViews\] = useState/)
  // Palettes is visited eagerly; Color and Glass content are gated.
  assert.match(studio, /\{visitedViews\.palettes && \(\s*<FreezeWhenInactive active=\{view === 'palettes'\}>/)
  assert.match(studio, /\{visitedViews\.color && \(\s*<FreezeWhenInactive active=\{view === 'color'\}>/)
  assert.match(studio, /\{visitedViews\.glass && \(\s*<FreezeWhenInactive active=\{view === 'glass'\}>/)
  // Selecting a nav view marks it visited.
  assert.match(studio, /setVisitedViews\(\(prev\) => \(prev\[next\] \? prev : \{ \.\.\.prev, \[next\]: true \}\)\)/)
})

test('theme studio: picker subcomponents are memoized and drag geometry is cached', () => {
  assert.match(studio, /const PickerPresetsRow = React\.memo</)
  assert.match(studio, /const PickerSymmetryRow = React\.memo</)
  assert.match(studio, /const ExtractedSwatches = React\.memo</)
  assert.match(studio, /<PickerPresetsRow/)
  assert.match(studio, /<PickerSymmetryRow/)
  assert.match(studio, /<ExtractedSwatches/)
  // Paint path reads the cached rect and only touches data attributes / cached
  // style refs instead of re-querying the DOM each frame.
  const paintStart = studio.indexOf('const paintPickerPreview = useCallback')
  assert.ok(paintStart > 0)
  const paintEnd = studio.indexOf('\n  const ', paintStart + 10)
  const paintBody = studio.slice(paintStart, paintEnd > paintStart ? paintEnd : paintStart + 5000)
  assert.doesNotMatch(paintBody, /getBoundingClientRect/)
  assert.match(paintBody, /pickerRectRef\.current/)
  assert.match(paintBody, /swatchCacheRef\.current/)
  // Preset/extracted swatch DOM is looked up only on cache misses, never each frame.
  assert.match(paintBody, /if \(\s*!cache \|\|[\s\S]{0,500}?querySelectorAll/)
  assert.match(paintBody, /const on = preset\.hex === hex/)
  assert.match(studio, /swatchCacheRef = useRef/)
  // Single rAF scheduling for pointer moves and live previews.
  assert.match(studio, /pickerRafRef/)
  assert.match(studio, /previewRafRef/)
  assert.match(studio, /requestAnimationFrame/)
  // Watermark images are lazy / async decoded.
  const watermark = studio.indexOf('className="ts-card-watermark"')
  assert.ok(watermark > 0)
  const watermarkBlock = studio.slice(watermark - 200, watermark + 500)
  assert.match(watermarkBlock, /loading="lazy"/)
  assert.match(watermarkBlock, /decoding="async"/)
})

test('theme studio css: inactive views and off-screen cards avoid rendering work', () => {
  const viewBlocks = ruleBlocks(css, '.ts-view')
  assert.ok(
    viewBlocks.some((body) => /content-visibility:\s*hidden/.test(body)),
    'inactive .ts-view must use content-visibility: hidden'
  )
  const activeView = ruleBlocks(css, ".ts-view[data-active='true']")
  assert.ok(activeView.some((body) => /content-visibility:\s*visible/.test(body)))

  const cardBlocks = ruleBlocks(css, '.ts-card')
  assert.ok(cardBlocks.some((body) => /content-visibility:\s*auto/.test(body)))
  assert.ok(cardBlocks.some((body) => /contain-intrinsic-size:\s*auto 218px/.test(body)))
})

test('theme studio css: expensive hover/card effects and non-composited transitions are gone', () => {
  const pillBlocks = ruleBlocks(css, '.ts-card-pill')
  assert.ok(pillBlocks.length > 0)
  for (const body of pillBlocks) {
    assert.doesNotMatch(body, /backdrop-filter/, '.ts-card-pill must not blur each card')
  }
  assert.equal(ruleBlocks(css, '.ts-card-badge svg').length, 0, 'drop-shadow filter on badges removed')

  const thumbBlocks = ruleBlocks(css, '.lenore-range::-webkit-slider-thumb')
  assert.ok(thumbBlocks.length > 0)
  assert.ok(thumbBlocks.every((body) => /transition:\s*none/.test(body)))

  const nodeBlocks = ruleBlocks(css, '.ts-picker-node')
  assert.ok(nodeBlocks.length > 0)
  for (const body of nodeBlocks) {
    assert.doesNotMatch(body, /transition:[^;]*\b(width|height|box-shadow)\b/)
  }
  // Remaining transitions in the Theme Studio stylesheet only animate
  // compositor-friendly properties (transform / opacity).
  const studioStart = css.indexOf('.ts-shell {')
  const studioEnd = css.indexOf('.st-shell {', studioStart)
  assert.ok(studioStart > 0 && studioEnd > studioStart)
  const studioCss = css.slice(studioStart, studioEnd)
  for (const match of studioCss.matchAll(/transition:\s*([^;]+);/g)) {
    const value = match[1]
    if (!/\d+m?s/.test(value)) continue
    const props = value
      .replace(/\([^)]*\)/g, '')
      .split(',')
      .map((part) => part.trim().split(/\s+/)[0])
      .filter(Boolean)
    for (const prop of props) {
      assert.ok(
        ['transform', 'opacity'].includes(prop),
        `non-composited transition on ${prop}: ${value}`
      )
    }
  }
})
