// Generic extension download-manager handoff state-machine tests.
// Pure module, no Electron needed: fake paused DownloadItems, a controllable
// timer scheduler and fake data only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DownloadHandoff,
  handoffDownloadId,
  handoffKey,
  isHandoffEligibleUrl,
  shouldOfferDownloadHandoff
} from '../src/main/downloadHandoff.ts'

function fakeScheduler() {
  let seq = 0
  const timers = new Map()
  return {
    timers,
    schedule(fn, ms) {
      const id = ++seq
      timers.set(id, { fn, ms })
      return id
    },
    cancelSchedule(id) {
      timers.delete(id)
    },
    fireAll() {
      for (const [id, timer] of [...timers]) {
        timers.delete(id)
        timer.fn()
      }
    }
  }
}

/** Mirrors the host's pause/claim/resume wiring on a fake DownloadItem. */
function fakePausedItem() {
  const item = {
    paused: false,
    cancelled: false,
    resumed: false,
    pause() {
      if (item.cancelled) throw new Error('item already cancelled')
      item.paused = true
    },
    cancel() {
      if (!item.paused) throw new Error('cancel before pause')
      item.cancelled = true
      item.paused = false
    },
    resume() {
      if (!item.paused) throw new Error('resume without pause')
      item.resumed = true
      item.paused = false
    }
  }
  return item
}

test('isHandoffEligibleUrl allows only plain http(s) URLs (blob:/data: bypass)', () => {
  assert.equal(isHandoffEligibleUrl('http://example.test/file.zip'), true)
  assert.equal(isHandoffEligibleUrl('https://example.test/a.bin?x=1'), true)
  assert.equal(isHandoffEligibleUrl('blob:https://example.test/1234-abcd'), false)
  assert.equal(isHandoffEligibleUrl('data:application/octet-stream;base64,AAAA'), false)
  assert.equal(isHandoffEligibleUrl('data:text/plain,hello'), false)
  assert.equal(isHandoffEligibleUrl('file:///C:/temp/a.bin'), false)
  assert.equal(isHandoffEligibleUrl('about:blank'), false)
  assert.equal(isHandoffEligibleUrl('javascript:alert(1)'), false)
  assert.equal(isHandoffEligibleUrl('ftp://example.test/a.bin'), false)
  for (const bad of [undefined, null, 42, {}, '']) {
    assert.equal(isHandoffEligibleUrl(bad), false, String(bad))
  }
})

test('a downloads extension opens the handoff window even when Save As is enabled', () => {
  const base = {
    url: 'https://example.test/file.zip',
    forceDialog: false,
    extensionInitiated: false,
    reissued: false,
    hasDownloadsExtension: true
  }
  assert.equal(shouldOfferDownloadHandoff(base), true)
  // The Save As preference is deliberately not an input: with a downloads
  // extension the item pauses for the claim window first, in both modes.
  assert.equal(shouldOfferDownloadHandoff({ ...base, askWhereToSave: true }), true)
  assert.equal(shouldOfferDownloadHandoff({ ...base, askWhereToSave: false }), true)
  // No downloads extension (or extension disabled) means Lenore handles it.
  assert.equal(shouldOfferDownloadHandoff({ ...base, hasDownloadsExtension: false }), false)
  // Ineligible schemes and Lenore-only download paths never enter handoff.
  assert.equal(shouldOfferDownloadHandoff({ ...base, forceDialog: true }), false)
  assert.equal(shouldOfferDownloadHandoff({ ...base, extensionInitiated: true }), false)
  assert.equal(shouldOfferDownloadHandoff({ ...base, reissued: true }), false)
  assert.equal(
    shouldOfferDownloadHandoff({ ...base, url: 'blob:https://example.test/1234-abcd' }),
    false
  )
  assert.equal(
    shouldOfferDownloadHandoff({ ...base, url: 'data:application/octet-stream;base64,AAAA' }),
    false
  )
})

test('handoffKey is keyed by session + URL + filename', () => {
  const base = handoffKey('s1', 'https://example.test/a.bin', 'a.bin')
  assert.equal(base, handoffKey('s1', 'https://example.test/a.bin', 'a.bin'))
  assert.notEqual(base, handoffKey('s2', 'https://example.test/a.bin', 'a.bin'))
  assert.notEqual(base, handoffKey('s1', 'https://example.test/b.bin', 'a.bin'))
  assert.notEqual(base, handoffKey('s1', 'https://example.test/a.bin', 'b.bin'))
})

test('extension-claimed download cancels the paused Lenore item', () => {
  const scheduler = fakeScheduler()
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    createId: () => 'claim-ndm'
  })
  const item = fakePausedItem()
  const claim = handoff.begin({
    sessionId: 'space-session',
    url: 'https://example.test/movie.mp4',
    filename: 'movie.mp4',
    onClaim: () => item.cancel(),
    onResume: () => item.resume()
  })
  assert.ok(claim)
  assert.equal(claim.claimId, 'claim-ndm')
  item.pause()
  assert.equal(handoff.pendingCount(), 1)

  // The extension's onDeterminingFilename listener calls suggest() -> downloads.suggest.
  const claimed = handoff.claimById('claim-ndm', 'space-session')
  assert.ok(claimed)
  assert.equal(claimed.claimId, 'claim-ndm')
  assert.equal(item.paused, false)
  assert.equal(item.cancelled, true)
  assert.equal(item.resumed, false)
  assert.equal(handoff.pendingCount(), 0)
  assert.equal(scheduler.timers.size, 0, 'timeout timer cleared on claim')

  // A stale timeout never resumes a claimed item; a duplicate claim is ignored.
  scheduler.fireAll()
  assert.equal(item.resumed, false)
  assert.equal(handoff.claimById('claim-ndm'), null)
})

test('claim is scoped to the owning session and rejects wrong-session claims', () => {
  const scheduler = fakeScheduler()
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    createId: () => 'claim-scoped'
  })
  const item = fakePausedItem()
  handoff.begin({
    sessionId: 'session-a',
    url: 'https://example.test/a.zip',
    filename: 'a.zip',
    onClaim: () => item.cancel(),
    onResume: () => item.resume()
  })
  item.pause()
  assert.equal(handoff.claimById('claim-scoped', 'session-b'), null)
  assert.equal(handoff.pendingCount(), 1)
  assert.equal(item.cancelled, false)
  assert.equal(item.paused, true)
  assert.equal(handoff.claimById('unknown-claim', 'session-a'), null)
  assert.equal(handoff.pendingCount(), 1)

  assert.ok(handoff.claimById('claim-scoped', 'session-a'))
  assert.equal(item.cancelled, true)
  assert.equal(item.resumed, false)
})

test('unclaimed download resumes the paused Lenore item after the timeout', () => {
  const scheduler = fakeScheduler()
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    createId: () => 'claim-timeout'
  })
  const item = fakePausedItem()
  handoff.begin({
    sessionId: 'space-session',
    url: 'https://example.test/file.iso',
    filename: 'file.iso',
    onClaim: () => item.cancel(),
    onResume: () => item.resume()
  })
  item.pause()
  assert.equal(handoff.pendingCount(), 1)
  assert.equal(item.paused, true)
  assert.equal(item.resumed, false)

  // No extension claimed it: the timeout fires.
  assert.equal(scheduler.timers.size, 1)
  scheduler.fireAll()
  assert.equal(item.resumed, true)
  assert.equal(item.cancelled, false)
  assert.equal(item.paused, false)
  assert.equal(handoff.pendingCount(), 0)
  // A claim arriving after the timeout is a no-op (never double-settles).
  assert.equal(handoff.claimById('claim-timeout', 'space-session'), null)
  assert.equal(item.cancelled, false)
})

test('blob: and data: URLs bypass the handoff entirely', () => {
  const scheduler = fakeScheduler()
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule
  })
  const item = fakePausedItem()
  const callbacks = []
  for (const url of [
    'blob:https://example.test/2b8f6f7e-1111-2222-3333-444455556666',
    'data:application/octet-stream;base64,QUJDRA=='
  ]) {
    const claim = handoff.begin({
      sessionId: 'space-session',
      url,
      filename: 'blob.bin',
      onClaim: () => callbacks.push('claim'),
      onResume: () => callbacks.push('resume')
    })
    assert.equal(claim, null, url)
  }
  assert.equal(handoff.pendingCount(), 0)
  assert.equal(scheduler.timers.size, 0)
  scheduler.fireAll()
  assert.deepEqual(callbacks, [])
  assert.equal(item.paused, false)
  assert.equal(item.cancelled, false)
  assert.equal(item.resumed, false)
})

test('pending handoffs are isolated by session, URL and filename', () => {
  const scheduler = fakeScheduler()
  let next = 0
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    createId: () => `claim-${++next}`
  })
  const items = [fakePausedItem(), fakePausedItem(), fakePausedItem()]
  const inputs = [
    { sessionId: 's1', url: 'https://example.test/a.bin', filename: 'a.bin' },
    { sessionId: 's1', url: 'https://example.test/a.bin', filename: 'renamed.bin' },
    { sessionId: 's2', url: 'https://example.test/a.bin', filename: 'a.bin' }
  ]
  inputs.forEach((input, i) => {
    const claim = handoff.begin({
      ...input,
      onClaim: () => items[i].cancel(),
      onResume: () => items[i].resume()
    })
    assert.ok(claim)
    assert.equal(claim.claimId, `claim-${i + 1}`)
    items[i].pause()
  })
  assert.equal(handoff.pendingCount(), 3)

  // Duplicate session+URL+filename is not handed off twice.
  assert.equal(
    handoff.begin({
      ...inputs[0],
      onClaim: () => assert.fail('duplicate must not claim'),
      onResume: () => assert.fail('duplicate must not resume')
    }),
    null
  )
  assert.equal(handoff.pendingCount(), 3)

  // Claiming the first leaves the other two paused and waiting.
  assert.ok(handoff.claimById('claim-1'))
  assert.equal(items[0].cancelled, true)
  assert.equal(items[1].cancelled, false)
  assert.equal(items[1].resumed, false)
  assert.equal(items[2].cancelled, false)
  assert.equal(items[2].resumed, false)
  assert.equal(handoff.pendingCount(), 2)

  // Their timeouts resume each remaining item independently.
  scheduler.fireAll()
  assert.equal(items[1].resumed, true)
  assert.equal(items[1].cancelled, false)
  assert.equal(items[2].resumed, true)
  assert.equal(items[2].cancelled, false)
  assert.equal(handoff.pendingCount(), 0)
})

test('claimMatchingDownload claims only the matching session+URL pending item', () => {
  const scheduler = fakeScheduler()
  let next = 0
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    createId: () => `m-${++next}`
  })
  const itemA = fakePausedItem()
  const itemB = fakePausedItem()
  handoff.begin({
    sessionId: 'session-a',
    url: 'https://example.test/same.zip',
    filename: 'same.zip',
    onClaim: () => itemA.cancel(),
    onResume: () => itemA.resume()
  })
  handoff.begin({
    sessionId: 'session-b',
    url: 'https://example.test/same.zip',
    filename: 'same.zip',
    onClaim: () => itemB.cancel(),
    onResume: () => itemB.resume()
  })
  itemA.pause()
  itemB.pause()

  // Different session, same URL: must not claim session-a's download.
  assert.equal(
    handoff.claimMatchingDownload({ sessionId: 'session-c', url: 'https://example.test/same.zip' }),
    null
  )
  // Different URL, same session: no match.
  assert.equal(
    handoff.claimMatchingDownload({ sessionId: 'session-a', url: 'https://example.test/other.zip' }),
    null
  )
  assert.equal(itemA.cancelled, false)
  assert.equal(itemB.cancelled, false)

  // Exact filename match claims session-a only.
  const claimed = handoff.claimMatchingDownload({
    sessionId: 'session-a',
    url: 'https://example.test/same.zip',
    filename: 'same.zip'
  })
  assert.ok(claimed)
  assert.equal(claimed.claimId, 'm-1')
  assert.equal(itemA.cancelled, true)
  assert.equal(itemA.resumed, false)
  assert.equal(itemB.cancelled, false)
  assert.equal(itemB.paused, true)

  // A filename-different download call for the remaining session still
  // matches by session+URL (extension renamed the file while claiming).
  const claimedB = handoff.claimMatchingDownload({
    sessionId: 'session-b',
    url: 'https://example.test/same.zip',
    filename: 'renamed-by-extension.zip'
  })
  assert.ok(claimedB)
  assert.equal(claimedB.claimId, 'm-2')
  assert.equal(itemB.cancelled, true)
  assert.equal(handoff.pendingCount(), 0)
})

test('cancel and dispose drop pending handoffs without claim/resume callbacks', () => {
  const scheduler = fakeScheduler()
  let next = 0
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    createId: () => `c-${++next}`
  })
  const calls = []
  const first = handoff.begin({
    sessionId: 's',
    url: 'https://example.test/1.bin',
    filename: '1.bin',
    onClaim: () => calls.push('claim-1'),
    onResume: () => calls.push('resume-1')
  })
  handoff.begin({
    sessionId: 's',
    url: 'https://example.test/2.bin',
    filename: '2.bin',
    onClaim: () => calls.push('claim-2'),
    onResume: () => calls.push('resume-2')
  })
  assert.equal(handoff.cancel(first.claimId), true)
  assert.equal(handoff.cancel(first.claimId), false)
  assert.equal(handoff.pendingCount(), 1)
  assert.equal(scheduler.timers.size, 1)
  handoff.dispose()
  assert.equal(handoff.pendingCount(), 0)
  assert.equal(scheduler.timers.size, 0)
  scheduler.fireAll()
  assert.deepEqual(calls, [])
})

test('handoffDownloadId is a stable non-negative numeric id per claimId', () => {
  const a = handoffDownloadId('claim-a')
  const b = handoffDownloadId('claim-b')
  assert.equal(typeof a, 'number')
  assert.ok(Number.isInteger(a) && a >= 0 && a < 2_000_000_000)
  assert.equal(a, handoffDownloadId('claim-a'))
  assert.notEqual(a, b)
  for (const bad of ['', 'x', 'claim-a-2', '\u0000']) {
    const id = handoffDownloadId(bad)
    assert.ok(Number.isInteger(id) && id >= 0, JSON.stringify(bad))
  }
})

test('claimByDownloadId claims only the exact id in the owning session', () => {
  const scheduler = fakeScheduler()
  let next = 0
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    createId: () => `id-${++next}`
  })
  const itemA = fakePausedItem()
  const itemB = fakePausedItem()
  const claimA = handoff.begin({
    sessionId: 's1',
    url: 'https://example.test/a.bin',
    filename: 'a.bin',
    onClaim: () => itemA.cancel(),
    onResume: () => itemA.resume()
  })
  const claimB = handoff.begin({
    sessionId: 's2',
    url: 'https://example.test/b.bin',
    filename: 'b.bin',
    onClaim: () => itemB.cancel(),
    onResume: () => itemB.resume()
  })
  assert.ok(claimA && claimB)
  itemA.pause()
  itemB.pause()
  assert.equal(typeof claimA.downloadId, 'number')
  assert.equal(claimA.downloadId, handoffDownloadId(claimA.claimId))
  // Wrong id, wrong session, and non-numeric ids never claim.
  assert.equal(handoff.claimByDownloadId(claimA.downloadId + 1, 's1'), null)
  assert.equal(handoff.claimByDownloadId(String(claimA.downloadId), 's1'), null)
  assert.equal(handoff.claimByDownloadId(claimA.downloadId, 's2'), null)
  assert.equal(handoff.claimByDownloadId(claimA.downloadId, 'other'), null)
  assert.equal(itemA.cancelled, false)
  assert.equal(handoff.pendingCount(), 2)
  // Exact id + owning session claims once; the claiming extension's display
  // name is attached for the generic "Handed to <extension>" entry.
  const claimed = handoff.claimByDownloadId(claimA.downloadId, 's1', 'Example Download Manager')
  assert.ok(claimed)
  assert.equal(claimed.claimId, claimA.claimId)
  assert.equal(claimed.claimedBy, 'Example Download Manager')
  assert.equal(itemA.cancelled, true)
  assert.equal(itemA.resumed, false)
  // Second cancel/erase call for the same id is a harmless no-op.
  assert.equal(handoff.claimByDownloadId(claimA.downloadId, 's1'), null)
  assert.equal(itemB.cancelled, false)
  assert.equal(itemB.resumed, false)
  assert.equal(handoff.pendingCount(), 1)
  // Without a session filter it still works only when the id is unique.
  const claimedB = handoff.claimByDownloadId(claimB.downloadId)
  assert.ok(claimedB)
  assert.equal(claimedB.claimId, claimB.claimId)
  assert.equal(itemB.cancelled, true)
  assert.equal(handoff.pendingCount(), 0)
})

test('claimByDownloadId refuses ambiguous ids shared by two pending handoffs', () => {
  const scheduler = fakeScheduler()
  let next = 0
  // Every other generated claimId hashes to the same synthetic download id.
  const colliding = handoffDownloadId('x')
  const handoff = new DownloadHandoff({
    timeoutMs: 3000,
    schedule: scheduler.schedule,
    cancelSchedule: scheduler.cancelSchedule,
    createId: () => `collide-${++next}`
  })
  const itemA = fakePausedItem()
  const itemB = fakePausedItem()
  const claimA = handoff.begin({
    sessionId: 's1',
    url: 'https://example.test/a.bin',
    filename: 'a.bin',
    onClaim: () => itemA.cancel(),
    onResume: () => itemA.resume()
  })
  const claimB = handoff.begin({
    sessionId: 's1',
    url: 'https://example.test/b.bin',
    filename: 'b.bin',
    onClaim: () => itemB.cancel(),
    onResume: () => itemB.resume()
  })
  assert.ok(claimA && claimB)
  // Force both pending entries to expose the same synthetic download id.
  // (Different claimIds normally hash to different ids; this guards the
  // duplicate-id branch explicitly with fake data.)
  claimA.downloadId = colliding
  claimB.downloadId = colliding
  assert.equal(handoff.claimByDownloadId(colliding, 's1'), null)
  assert.equal(itemA.cancelled, false)
  assert.equal(itemB.cancelled, false)
  assert.equal(handoff.pendingCount(), 2)
})

test('default timeout resumes a paused item with real timers', async () => {
  const handoff = new DownloadHandoff({ timeoutMs: 15 })
  const item = fakePausedItem()
  const claim = handoff.begin({
    sessionId: 's',
    url: 'https://example.test/real-timer.bin',
    filename: 'real-timer.bin',
    onClaim: () => item.cancel(),
    onResume: () => item.resume()
  })
  assert.ok(claim)
  item.pause()
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(item.resumed, true)
  assert.equal(item.cancelled, false)
  assert.equal(handoff.pendingCount(), 0)
})
