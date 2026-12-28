import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  VAULT_AUTH_ERROR_MESSAGES,
  VAULT_CSV_ERROR_MESSAGES,
  VAULT_SHELL_ERROR_MESSAGES,
  messageForVaultAuthError,
  messageForVaultCsvError,
  messageForVaultShellError
} from '../src/renderer/src/vaultErrors.ts'

const here = dirname(fileURLToPath(import.meta.url))
const read = (rel) => readFileSync(join(here, rel), 'utf8')

const AUTH_CODES = [
  'not-implemented',
  'locked',
  'vault-present',
  'invalid',
  'invalid-mode',
  'unavailable',
  'throttled',
  'io-error',
  'cancelled',
  'confirmation-required',
  'current-vault-damaged'
]

const SHELL_CODES = [
  'locked',
  'invalid-input',
  'not-found',
  'io-error',
  'unavailable',
  'not-implemented',
  'confirmation-required',
  'current-vault-damaged'
]

test('every auth and shell vault error code has a non-empty user-facing message', () => {
  assert.deepEqual(Object.keys(VAULT_AUTH_ERROR_MESSAGES).sort(), [...AUTH_CODES].sort())
  assert.deepEqual(Object.keys(VAULT_SHELL_ERROR_MESSAGES).sort(), [...SHELL_CODES].sort())
  for (const code of AUTH_CODES) {
    const message = messageForVaultAuthError(code)
    assert.equal(typeof message, 'string')
    assert.ok(message.length > 8, code)
    assert.notEqual(message, messageForVaultAuthError('__unknown__'))
  }
  for (const code of SHELL_CODES) {
    const message = messageForVaultShellError(code)
    assert.equal(typeof message, 'string')
    assert.ok(message.length > 8, code)
    assert.notEqual(message, messageForVaultShellError('__unknown__'))
  }
  assert.equal(messageForVaultAuthError('__unknown__'), 'Something went wrong. Nothing was changed.')
  assert.equal(messageForVaultShellError('__unknown__'), 'Something went wrong. Nothing was changed.')
})

const CSV_CODES = [
  'locked',
  'invalid-input',
  'io-error',
  'unavailable',
  'too-large',
  'too-many-rows',
  'field-too-long',
  'too-many-columns',
  'invalid-encoding',
  'empty-file',
  'malformed-csv',
  'unrecognized-columns',
  'missing-columns',
  'confirmation-required',
  'file-changed',
  'stale-preview'
]

test('every CSV import error code has a non-empty user-facing explanation', () => {
  assert.deepEqual(Object.keys(VAULT_CSV_ERROR_MESSAGES).sort(), [...CSV_CODES].sort())
  for (const code of CSV_CODES) {
    const message = messageForVaultCsvError(code)
    assert.equal(typeof message, 'string')
    assert.ok(message.length > 8, code)
    assert.notEqual(message, messageForVaultCsvError('__unknown__'))
  }
  assert.match(messageForVaultCsvError('file-changed'), /changed since it was previewed/i)
  assert.match(messageForVaultCsvError('file-changed'), /not deleted/i)
  assert.match(messageForVaultCsvError('stale-preview'), /vault changed since this CSV was previewed/i)
  assert.match(messageForVaultCsvError('stale-preview'), /preview the CSV again/i)
})

test('auth renderer uses the shared exhaustive error copy', () => {
  const src = read('../src/renderer/src/vaultAuth.ts')
  assert.ok(src.includes("from './vaultErrors'"))
  assert.ok(src.includes('messageForVaultAuthError('))
  assert.doesNotMatch(src, /function messageForError/)
  // Change-master notice about older exports keeping the old password.
  assert.ok(
    src.includes('Older exported vault files still use the password they were exported with.')
  )
  // All six modes remain present in the auth window (including master-password delete-all).
  for (const mode of ['create', 'unlock', 'change', 'restore', 'import', 'delete-all']) {
    assert.ok(
      src.includes('  ' + mode + ': {') || src.includes("  '" + mode + "': {"),
      mode
    )
  }
  assert.ok(src.includes('window.vaultAuth.deleteAll('))
  assert.ok(src.includes('Delete all saved logins?'))
  assert.ok(src.includes('timestamped encrypted backup'))
  assert.ok(src.includes('Import encrypted vault'))
})

test('Passwords sheet stays write-only, silent and free of persistence/reveal calls', () => {
  const src = read('../src/renderer/src/components/PasswordsSheet.tsx')
  assert.doesNotMatch(src, /innerHTML|outerHTML|dangerouslySetInnerHTML|document\.write/)
  assert.doesNotMatch(src, /console\./)
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/)
  assert.doesNotMatch(src, /eval\(|new Function/)
  assert.doesNotMatch(src, /vault:reveal|vaultReveal|revealPassword/i)
  // Phase 5 encrypted export and phase 6 never-save list management are
  // allowed; the shell never gets a matches/autofill/reveal API.
  assert.doesNotMatch(src, /vaultAutofill|vaultMatchesTab|vault:reveal|vaultReveal|revealPassword/i)
  assert.ok(src.includes('window.lenore.vaultExport()'))
  assert.ok(src.includes('window.lenore.vaultRemoveNeverOrigin('))
  assert.ok(src.includes('Sites never offered for password saving'))
  assert.ok(src.includes('data-pw-never-list'))
  assert.ok(src.includes('Export encrypted vault'))
  assert.ok(src.includes('Export cancelled.'))
  // CSV import preview lists each parsed row's origin, username and
  // new/duplicate/conflict/skipped status (never passwords), keeps existing
  // entries by default and asks for explicit confirmation before deleting the
  // original CSV.
  assert.ok(src.includes('Import CSV'))
  assert.ok(src.includes('data-pw-csv-rows'))
  assert.ok(src.includes('data-pw-csv-row'))
  assert.ok(src.includes('csvPreview.rows.map'))
  assert.ok(src.includes('row.origin'))
  assert.ok(src.includes('row.username'))
  assert.ok(src.includes('csvPreviewRowStatusLabel'))
  assert.ok(src.includes('Replace conflicting passwords with CSV values (off keeps existing entries)'))
  assert.ok(src.includes('Delete CSV file'))
  assert.ok(src.includes('still contains plaintext'))
  // Cleanup discovery comes from main so the delete control survives a sheet
  // reopen/status refresh, while still requiring the opaque token + confirmation.
  assert.ok(src.includes('window.lenore.vaultCsvCleanup()'))
  assert.ok(src.includes('setCsvCleanup('))
  assert.ok(src.includes('csvCleanupTarget'))
  // Stale previews are discarded and re-previewed; CSV changes are reported
  // while still importing the previewed rows.
  assert.ok(src.includes('res.csvChanged'))
  assert.ok(src.includes('CSV file changed since it was previewed'))
  assert.ok(src.includes("res.error === 'stale-preview'"))
  // A lock after the vault write is reported as a successful import that was
  // already saved, not as a failed import.
  assert.ok(src.includes('res.lockedAfterWrite'))
  assert.ok(src.includes('entries were saved'))
  assert.ok(src.includes('Delete &quot;') || src.includes('from disk? This cannot be undone.'))
  assert.ok(src.includes('still needs this vault'))
  // Delete-all opens the password-confirmed auth window; the shell never
  // receives a delete-all call and never handles the master password.
  assert.ok(src.includes('Delete all…'))
  assert.ok(src.includes("openAuth('delete-all')"))
  assert.equal(src.includes('vaultDeleteAll'), false)
  assert.equal(src.includes('Delete all saved logins?'), false)
  assert.doesNotMatch(src, /window\.vaultAuth/)
  // Password field is masked and never autofilled by the browser.
  assert.ok(src.includes('type="password"'))
  assert.ok(src.includes('autoComplete="off"'))
  // Every bridge call the sheet makes is a write-only shell method.
  const bridgeCalls = [...src.matchAll(/window\.lenore\.([A-Za-z0-9_]+)/g)].map((m) => m[1])
  const allowed = new Set([
    'openVaultAuth',
    'vaultStatus',
    'vaultList',
    'vaultGetForEdit',
    'vaultSave',
    'vaultDelete',
    'vaultGenerate',
    'vaultCopy',
    'vaultExport',
    'vaultCsvPreview',
    'vaultCsvImport',
    'vaultCsvCancel',
    'vaultCsvCleanup',
    'vaultCsvDelete',
    'vaultRemoveNeverOrigin',
    'vaultLock',
    'onVaultChanged',
    'onVaultLocked'
  ])
  assert.ok(bridgeCalls.length > 0)
  for (const call of bridgeCalls) assert.ok(allowed.has(call), call)
  // Error copy comes from the exhaustive shared map.
  assert.ok(src.includes('messageForVaultShellError'))
  assert.ok(src.includes('messageForVaultAuthError'))
  // Clipboard warning wording (exact design copy) + verified toast wording.
  assert.ok(
    src.includes(
      'Copied. Lenore could not exclude this from Windows clipboard history or cloud sync - clear it from Win+V after pasting.'
    )
  )
  assert.ok(src.includes('Copied - excluded from Windows clipboard history/cloud sync; clears in'))
})

test('Passwords sheet covers locked/unlocked/add/edit/delete/search/generator/copy/lock/timeouts', () => {
  const src = read('../src/renderer/src/components/PasswordsSheet.tsx')
  for (const text of [
    'Unlock vault',
    'Create vault',
    'Restore from backup',
    'Import encrypted vault',
    'Change master password',
    'Export encrypted vault',
    'Lock now',
    'Add entry',
    'Edit entry',
    'New entry',
    'Delete entry',
    'Delete all…',
    'Search vault',
    'Generate',
    'Copy password',
    'Copy username',
    'Auto-locks after',
    'Clipboard clears after',
    'write-only' // write-only hint for edits
  ]) {
    assert.ok(src.includes(text), text)
  }
  // Stored password is dropped when the form closes or the vault locks.
  assert.ok(src.includes('setForm(null)'))
  assert.ok(src.includes('onVaultLocked'))
  assert.ok(src.includes('onVaultChanged'))
  assert.ok(src.includes('data-passwords-sheet'))
})

test('Passwords entry points are wired in both skins and every sidebar surface', () => {
  const app = read('../src/renderer/src/App.tsx')
  assert.ok(app.includes("import { PasswordsSheet } from './components/PasswordsSheet'"))
  assert.ok(app.includes('const [passwordsOpen, setPasswordsOpen] = useState(false)'))
  assert.match(app, /passwordsOpen \|\|/)
  assert.ok(
    app.includes(
      '<PasswordsSheet onClose={() => setPasswordsOpen(false)} onToast={showToast} />'
    )
  )
  assert.ok(
    (app.match(/onOpenPasswords=\{\(\) => setPasswordsOpen\(true\)\}/g) || []).length >= 3
  )
  assert.ok(app.includes("data.action === 'passwords'"))

  const sidebar = read('../src/renderer/src/components/Sidebar.tsx')
  assert.match(sidebar, /onOpenPasswords: \(\) => void/)
  assert.ok(sidebar.includes('data-passwords-open'))
  assert.ok(sidebar.includes('onClick={onOpenPasswords}'))
  // Narrow headers wrap the utility icons below the Space name and tighten
  // their padding at the 200px minimum so nothing overlaps.
  assert.ok(sidebar.includes('data-space-header'))
  assert.ok(sidebar.includes('compactHeader'))
  assert.ok(sidebar.includes('sidebarWidth < 320'))
  assert.ok(sidebar.includes("sidebarWidth < 236 ? 'p-1' : 'p-1.5'"))
  assert.ok(sidebar.includes('w-full justify-between'))

  const futuristic = read('../src/renderer/src/components/FuturisticSidebar.tsx')
  assert.match(futuristic, /onOpenPasswords: \(\) => void/)
  assert.match(futuristic, /onOpenPasswords\s*\n\s*\}/)

  const popover = read('../src/renderer/src/components/FtSpacePopover.tsx')
  assert.match(popover, /onOpenPasswords: \(\) => void/)
  assert.ok(popover.includes('data-ft-pop-passwords'))
  assert.ok(popover.includes('onOpenPasswords()'))

  const flyout = read('../src/renderer/src/components/SidebarFlyoutView.tsx')
  assert.ok(flyout.includes('onOpenPasswords={() => {'))
  assert.ok(flyout.includes("send('passwords')"))

  const floating = read('../src/renderer/src/components/FloatingSidebarView.tsx')
  assert.equal(
    (floating.match(/onOpenPasswords=\{\(\) => send\('passwords'\)\}/g) || []).length,
    2
  )

  const commandBar = read('../src/renderer/src/components/CommandBar.tsx')
  assert.match(commandBar, /onOpenPasswords: \(\) => void/)
  assert.ok(commandBar.includes("id: 'act-passwords'"))
  assert.ok(commandBar.includes('onOpenPasswords()'))
  assert.match(commandBar, /onOpenPasswords,/)
})

test('Passwords & autofill is available from the Settings menu', () => {
  const types = read('../src/shared/types.ts')
  assert.match(types, /\|\s*'passwords'/)
  const settings = read('../src/renderer/src/components/SettingsModal.tsx')
  assert.ok(settings.includes("import { PasswordsSheet } from './PasswordsSheet'"))
  assert.ok(settings.includes("id: 'passwords'"))
  assert.ok(settings.includes("label: 'Passwords & autofill'"))
  assert.match(settings, /passwords:\s*\{\s*title: 'Passwords & autofill'/)
  assert.ok(settings.includes("tab === 'passwords'"))
  assert.ok(settings.includes('data-settings-passwords'))
  assert.ok(settings.includes('<PasswordsSheet embedded onClose={onClose} onToast={onToast} />'))
  const app = read('../src/renderer/src/App.tsx')
  assert.match(app, /<SettingsModal[\s\S]*?onToast=\{showToast\}/)
  const sheet = read('../src/renderer/src/components/PasswordsSheet.tsx')
  assert.ok(sheet.includes('embedded?: boolean'))
  assert.ok(sheet.includes('if (embedded) return body'))
  assert.ok(sheet.includes('data-embedded={embedded'))
})

test('Passwords sheet has default and Journal skin styles', () => {
  const css = read('../src/renderer/src/index.css')
  for (const cls of [
    '.pw-body',
    '.pw-message',
    '.pw-banner',
    '.pw-row',
    '.pw-confirm',
    '.pw-generator',
    '.pw-danger'
  ]) {
    assert.ok(css.includes(cls), cls)
  }
  for (const cls of ['.pw-body', '.pw-banner', '.pw-confirm', '.pw-row', '.pw-generator']) {
    assert.ok(css.includes("[data-ui-skin='journal'] " + cls), cls)
  }
  // Journal overrides appear after the base sheet rules.
  assert.ok(
    css.lastIndexOf("[data-ui-skin='journal'] .pw-body") > css.indexOf('.pw-body')
  )
  const authCss = read('../src/renderer/src/vaultAuth.css')
  assert.match(authCss, /\.auth-confirm\b/)
})
