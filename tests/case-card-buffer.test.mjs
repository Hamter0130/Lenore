// Fix 1: Case Files cross-window paste uses a main-process in-memory card
// buffer. Validated card copies are stored in main; paste reads only from that
// buffer. No path may return system clipboard contents to the shell.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function read(rel) {
  return readFileSync(join(import.meta.dirname, '..', rel), 'utf8')
}

const VALID_CARD = {
  id: 'c-buffer-1',
  type: 'note',
  title: 'Buffer card',
  content: 'fake note content',
  x: 12,
  y: 34,
  rot: 0,
  priority: 'medium'
}

test('main card buffer stores only strictly validated cards and returns the canonical payload', async () => {
  const { createCaseCardBuffer } = await import('../src/main/caseCardBuffer.ts')
  const buffer = createCaseCardBuffer()
  assert.equal(buffer.read(), null)

  const payload = JSON.stringify({ lenoreCaseCard: VALID_CARD })
  assert.equal(buffer.write(payload), true)
  assert.equal(buffer.read(), payload)
  assert.deepEqual(JSON.parse(buffer.read()), { lenoreCaseCard: VALID_CARD })

  // Rejected writes never replace or expose the buffer.
  for (const bad of [
    '',
    'https://example.com/',
    'just some text',
    '{"lenoreCaseCard":{"id":"x"}}',
    JSON.stringify({ lenoreCaseCard: VALID_CARD, extra: true }),
    JSON.stringify({ lenoreCaseCard: { ...VALID_CARD, unknownField: 'x' } }),
    JSON.stringify({ lenoreCaseCard: { ...VALID_CARD, id: '' } }),
    null,
    42
  ]) {
    assert.equal(buffer.write(bad), false, 'must reject: ' + String(bad).slice(0, 60))
    assert.equal(buffer.read(), payload, 'rejected write must leave the buffer unchanged')
  }

  buffer.clear()
  assert.equal(buffer.read(), null)
})

test('main read-case-card handler reads only the in-memory buffer, never the system clipboard', () => {
  const index = read('src/main/index.ts')
  assert.equal(index.includes('clipboard.readText'), false, 'main must not read the system clipboard')
  const start = index.indexOf("handle('lenore:read-case-card'")
  assert.ok(start >= 0, 'read-case-card handler must exist')
  const end = index.indexOf('\n  })', start)
  assert.ok(end > start)
  const block = index.slice(start, end)
  assert.ok(block.includes('caseCardBuffer.read()'), 'read-case-card must read the card buffer')
  assert.equal(/clipboard/i.test(block), false, 'read-case-card must not touch the clipboard')
  assert.equal(block.includes('isCopiedSecret'), false, 'buffer paste no longer depends on clipboard contents')

  const writeStart = index.indexOf("handle('lenore:write-case-card'")
  assert.ok(writeStart >= 0, 'write-case-card handler must exist')
  const writeEnd = index.indexOf('\n  })', writeStart)
  const writeBlock = index.slice(writeStart, writeEnd)
  assert.ok(writeBlock.includes('caseCardBuffer.write('), 'write-case-card must validate into the card buffer')
  assert.equal(/clipboard/i.test(writeBlock), false, 'write-case-card must not touch the clipboard')
})

test('IPC policies restrict both card buffer channels to the shell and the bridge exposes buffer methods', () => {
  const policies = read('src/main/ipcPolicies.ts')
  assert.match(policies, /'lenore:read-case-card':\s*SHELL/)
  assert.match(policies, /'lenore:write-case-card':\s*SHELL/)
  const bridge = read('src/preload/bridge/shell.ts')
  assert.ok(bridge.includes('writeCaseCardBuffer'))
  assert.ok(bridge.includes("ipcRenderer.invoke('lenore:write-case-card'"))
  assert.ok(bridge.includes('readCaseCardBuffer'))
  assert.ok(bridge.includes("ipcRenderer.invoke('lenore:read-case-card'"))
  assert.equal(bridge.includes('readCaseCardClipboard'), false)
})

test('Case Files board copies and pastes through the main buffer only', () => {
  const board = read('src/renderer/src/components/CaseFilesBoard.tsx')
  assert.equal(board.includes('navigator.clipboard'), false, 'card copy/paste must not use the system clipboard')
  assert.equal(board.includes('readCaseCardClipboard'), false)
  assert.equal(board.includes('memoryClipboardRef'), false, 'paste must not fall back to a local clipboard ref')
  assert.ok(board.includes('window.lenore.writeCaseCardBuffer('), 'copy must store the validated card in main')
  assert.ok(board.includes('window.lenore.readCaseCardBuffer('), 'paste must read the main card buffer')
})
