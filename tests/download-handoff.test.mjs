// Download handler handoff (Neat) state-machine tests.
// Pure module, no Electron needed: fake paused DownloadItems, a controllable
// timer scheduler and fake data only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DownloadHandoff,
  handoffKey,
  isHandoffEligibleUrl,
  normalizeDownloadHandler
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

test('normalizeDownloadHandler accepts only neat and defaults to lenore', () => {
  assert.equal(normalizeDownloadHandler('neat'), 'neat')
  assert.equal(normalizeDownloadHandler('lenore'), 'lenore')
  for (const bad of [undefined, null, '', 'Neat', 'NEAT', 'ndm', 1, true, {}, []]) {
    assert.equal(normalizeDownloadHandler(bad), 'lenore', String(bad))
  }
})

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

test('handoffKey is keyed by session + URL + filename', () => {
  const base = handoffKey('s1', 'https://example.test/a.bin', 'a.bin')
  assert.equal(base, handoffKey('s1', 'https://example.test/a.bin', 'a.bin'))
  assert.notEqual(base, handoffKey('s2', 'https://example.test/a.bin', 'a.bin'))
  assert.notEqual(base, handoffKey('s1', 'https://example.test/b.bin', 'a.bin'))
  assert.notEqual(base, handoffKey('s1', 'https://example.test/a.bin', 'b.bin'))
})

test('NDM-claimed download cancels the paused Lenore item', () => {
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

  // NDM's onDeterminingFilename listener calls suggest() -> downloads.suggest.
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
