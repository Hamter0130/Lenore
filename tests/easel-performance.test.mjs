// Easel (Case Files board) performance regressions:
//  - pan/zoom is a single composited transform (grid rides inside .cf-world)
//  - cards are positioned/dragged with translate3d, never left/top
//  - sidebar hover emphasis is imperative (no board/card re-render)
//  - card drag only re-paths the threads attached to that card
//  - no live feTurbulence grain, backdrop blurs, or drop-shadow filters on
//    strings/cards in the hot path.
// Run with: npm run test:unit  (tests/easel-performance.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(path.join(root, rel), 'utf8')

const board = read('src/renderer/src/components/CaseFilesBoard.tsx')
const css = read('src/renderer/src/components/caseFiles.css')

/** Returns the declarations of the first CSS rule whose selector matches. */
function rule(source, selector) {
  const start = source.indexOf(selector + ' {')
  assert.ok(start >= 0, `missing CSS rule ${selector}`)
  const open = source.indexOf('{', start)
  const close = source.indexOf('}', open)
  return source.slice(open + 1, close)
}

test('Easel camera is one GPU transform and the dot grid moves with the world', () => {
  assert.ok(board.includes('translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.zoom})'))
  assert.equal(board.includes('canvas.style.backgroundPosition'), false)
  assert.equal(board.includes('canvas.style.backgroundSize'), false)
  assert.equal(/canvas\.style\.background/.test(board), false)
  assert.ok(board.includes('scheduleCameraApply'))
  assert.ok(board.includes('flushCameraApply'))
  assert.ok(board.includes('className="cf-grid"'))

  const canvas = rule(css, '.cf-canvas')
  assert.equal(canvas.includes('background-image'), false, 'canvas must not paint a panning grid')
  assert.match(canvas, /contain:\s*layout paint style/)
  const world = rule(css, '.cf-world')
  assert.match(world, /contain:\s*layout style/)
  assert.ok(css.includes('.cf-grid {'))
})

test('Easel cards are placed and dragged with translate3d, never left/top', () => {
  assert.ok(board.includes('translate3d(${card.x}px, ${card.y}px, 0) rotate(${card.rot || 0}deg)'))
  assert.equal(/\.style\.left\s*=/.test(board), false, 'card drag must not write style.left')
  assert.equal(/\.style\.top\s*=/.test(board), false, 'card drag must not write style.top')

  const card = rule(css, '.cf-card')
  assert.match(card, /top:\s*0/)
  assert.match(card, /left:\s*0/)
  assert.match(card, /contain:\s*layout style/)
  const drag = rule(css, '.cf-card.is-dragging')
  assert.match(drag, /will-change:\s*transform/)
})

test('Priority Hierarchy hover emphasis is imperative and does not re-render cards', () => {
  assert.equal(board.includes('setHoverCardId'), false)
  assert.ok(board.includes('setHoverEmphasis'))
  assert.ok(board.includes('neighborsRef'))
  assert.ok(board.includes('hierarchyRef'))
  // Hover classes toggled on the DOM instead of passed as card props.
  assert.equal(board.includes('hoverDimmed={'), false)
  assert.ok(board.includes("classList.toggle('is-hover-dim'"))
})

test('card drag re-paths only threads attached to the dragged card', () => {
  assert.ok(board.includes('updateDraggedCardThreads'))
  assert.ok(board.includes('linksByCardRef'))
  assert.ok(board.includes('threadElsRef'))
  assert.ok(board.includes('scheduleDragFrame'))
  assert.ok(board.includes('pendingPointerRef'))
  // The pointer-move handler must not rebuild the whole string layer.
  const start = board.indexOf('const onPointerMove = (e: PointerEvent)')
  const end = board.indexOf('const finishPointer', start)
  assert.ok(start > 0 && end > start)
  const onMove = board.slice(start, end)
  assert.equal(onMove.includes('renderStrings()'), false)
  assert.ok(onMove.includes('scheduleCameraApply()'))
  assert.ok(onMove.includes('scheduleDragFrame()'))
})

test('no drop-shadow filters on red strings or hover-dimmed cards', () => {
  for (const selector of [
    '.cf-string-path',
    '.cf-string-path.is-emph',
    '.cf-string-preview',
    '.cf-card.is-hover-dim'
  ]) {
    assert.equal(rule(css, selector).includes('drop-shadow'), false, `${selector} still filters`)
  }
  assert.ok(css.includes('.cf-string-under,'))
  assert.match(rule(css, '.cf-string-preview-under'), /stroke:\s*rgba\(0, 0, 0/)
})

test('no live feTurbulence grain or backdrop blurs on board and Folders chrome', () => {
  const grain = rule(css, '.cf-grain')
  assert.equal(grain.includes('feTurbulence'), false)
  assert.ok(grain.includes('data:image/png;base64'))
  const folderBefore = rule(css, '.cf-folder-body::before')
  assert.equal(folderBefore.includes('feTurbulence'), false)
  assert.ok(folderBefore.includes('data:image/png;base64'))
  const wearLine = css.split('\n').find((line) => line.includes('--cf-wear-noise:'))
  assert.ok(wearLine && !wearLine.includes('feTurbulence') && wearLine.includes('data:image/png;base64'))

  assert.equal(css.includes('backdrop-filter: blur'), false, 'no backdrop blur in Case Files styles')
  for (const selector of ['.cf-header', '.cf-zoom', '.cf-hierarchy', '.cf-cal-card', '.cf-modal-backdrop']) {
    assert.equal(rule(css, selector).includes('backdrop-filter'), false, `${selector} still blurs`)
  }
  assert.ok(css.includes("data-reduced-transparency='true'"))
})
