// Phase-7 static guardrails for the password manager.
// Run with: npm run test:unit  (tests/vault-guardrails.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function listFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...listFiles(full))
    else if (/\.(ts|tsx|js|mjs|cjs|html|css)$/.test(entry)) out.push(full)
  }
  return out
}

// Security-sensitive vault modules, windows, preloads and renderer code.
const vaultFiles = [
  ...listFiles(join(root, 'src/main/vault')),
  join(root, 'src/main/autofillController.ts'),
  join(root, 'src/main/vaultAuthWindow.ts'),
  join(root, 'src/main/vaultOverlayWindow.ts'),
  join(root, 'src/main/ipcPolicies.ts'),
  join(root, 'src/shared/vault.ts'),
  join(root, 'src/shared/vaultAuth.ts'),
  join(root, 'src/shared/vaultAuthCsp.ts'),
  join(root, 'src/shared/vaultAutofill.ts'),
  join(root, 'src/shared/vaultOverlayCsp.ts'),
  join(root, 'src/preload/vaultAuthPreload.ts'),
  join(root, 'src/preload/vaultOverlayPreload.ts'),
  join(root, 'src/renderer/src/vaultAuth.ts'),
  join(root, 'src/renderer/src/vaultOverlay.ts'),
  join(root, 'src/renderer/src/vaultErrors.ts'),
  join(root, 'src/renderer/src/components/PasswordsSheet.tsx'),
  join(root, 'src/renderer/vault-auth.html'),
  join(root, 'src/renderer/vault-overlay.html')
]

const read = (file) => readFileSync(file, 'utf-8')
const rel = (file) => relative(root, file).replaceAll('\\', '/')

test('vault modules import no network stack and make no network requests', () => {
  const networkImport =
    /(?:from|import)\s*\(?\s*['"](?:node:)?(?:http|https|http2|net|tls|dns|dgram)['"]|require\(\s*['"](?:node:)?(?:http|https|http2|net|tls|dns|dgram)['"]\s*\)|from\s+['"]undici['"]/
  const networkCall = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/
  const offenders = []
  for (const file of vaultFiles) {
    const text = read(file)
    if (networkImport.test(text)) offenders.push(rel(file) + ': network import')
    if (networkCall.test(text)) offenders.push(rel(file) + ': network request API')
  }
  assert.deepEqual(offenders, [])
})

test('vault modules and windows do not log to the console', () => {
  const offenders = []
  for (const file of vaultFiles) {
    const text = read(file)
    if (/console\s*\./.test(text)) offenders.push(rel(file) + ': console call')
  }
  assert.deepEqual(offenders, [])
})

test('source never logs password/secret/master values', () => {
  const logging = /(?:console\s*\.\w+|debugLog)\s*\(([^\n]*)/gi
  const sensitive = /(?:password|passphrase|secret|plaintext|master)/i
  const offenders = []
  for (const file of listFiles(join(root, 'src'))) {
    const text = read(file)
    for (const match of text.matchAll(logging)) {
      if (sensitive.test(match[1])) offenders.push(rel(file) + ': ' + match[0].slice(0, 120))
    }
  }
  assert.deepEqual(offenders, [])
})

test('vault overlay/auth documents use their strict CSP placeholders and expose no remote frame allowance', () => {
  for (const doc of ['src/renderer/vault-auth.html', 'src/renderer/vault-overlay.html']) {
    const html = read(join(root, doc))
    assert.match(html, /__LENORE_VAULT_(?:AUTH|OVERLAY)_CSP__/, doc)
    assert.doesNotMatch(html, /<iframe|<webview|<object|<embed/i, doc)
  }
  // The shell intentionally embeds Case Files webpage/PDF previews, so
  // frame-src remains self/https/http/blob rather than 'none'.
  const index = read(join(root, 'src/renderer/index.html'))
  assert.match(index, /frame-src 'self' https: http: blob:/)
  assert.doesNotMatch(index, /frame-src[^;]*\*/)
  const board = read(join(root, 'src/renderer/src/components/CaseFilesBoard.tsx'))
  assert.match(board, /<iframe/)
})

test('password-manager source files contain no eval or dynamic code loading', () => {
  const offenders = []
  for (const file of vaultFiles) {
    const text = read(file)
    if (/\beval\s*\(|new\s+Function\s*\(|\bFunction\s*\(\s*['"]/.test(text)) {
      offenders.push(rel(file))
    }
  }
  assert.deepEqual(offenders, [])
})
