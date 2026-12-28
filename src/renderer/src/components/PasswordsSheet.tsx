import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Copy,
  Download,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  User,
  Wand2
} from 'lucide-react'
import type { VaultAuthMode, VaultStatus } from '../../../shared/vaultAuth'
import type {
  VaultCopyField,
  VaultCsvFormat,
  VaultCsvPreviewCounts,
  VaultCsvPreviewRow,
  VaultEntryMetadata,
  VaultGenerateInput,
  VaultLockReason,
  VaultSaveInput
} from '../../../shared/vault'
import {
  messageForVaultAuthError,
  messageForVaultCsvError,
  messageForVaultShellError
} from '../vaultErrors'
import { Sheet, SheetHeader } from './Sheet'

interface PasswordsSheetProps {
  onClose: () => void
  onToast?: (text: string, kind?: 'ok' | 'error') => void
  /** Render the manager inline (Settings > Passwords & autofill) without the floating sheet chrome. */
  embedded?: boolean
}

interface EntryForm {
  id: string | null
  title: string
  url: string
  username: string
  /** Write-only: only holds what the user is typing or a freshly generated value. */
  password: string
  notes: string
  hasPassword: boolean
}

type GeneratorOptions = VaultGenerateInput

const DEFAULT_GENERATOR: GeneratorOptions = {
  length: 20,
  upper: true,
  lower: true,
  digits: true,
  symbols: true
}

const CLIPBOARD_UNVERIFIED_WARNING =
  'Copied. Lenore could not exclude this from Windows clipboard history or cloud sync - clear it from Win+V after pasting.'

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 s'
  if (ms >= 60_000) {
    const minutes = ms / 60_000
    return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`
  }
  return `${Math.round(ms / 1000)} s`
}

function lockReasonText(reason: VaultLockReason): string {
  switch (reason) {
    case 'inactivity':
      return 'Vault locked automatically after inactivity.'
    case 'lock-screen':
      return 'Vault locked because Windows was locked.'
    case 'suspend':
      return 'Vault locked because this device went to sleep.'
    case 'window-closed':
      return 'Vault locked because the browser window was closed.'
    case 'manual':
    case 'shutdown':
    case 'quit':
    default:
      return 'Vault locked.'
  }
}

function csvFormatLabel(format: VaultCsvFormat): string {
  if (format === 'chrome-edge') return 'Chrome / Edge'
  if (format === 'firefox') return 'Firefox'
  return 'Bitwarden'
}

function csvPreviewRowStatusLabel(status: VaultCsvPreviewRow['status']): string {
  switch (status) {
    case 'new':
      return 'New'
    case 'duplicate':
      return 'Duplicate'
    case 'conflict':
      return 'Conflict'
    case 'skipped':
      return 'Skipped'
  }
}

function messageForImportUrl(url: string): string | null {
  if (url.length === 0) return 'Enter a full https:// address, like https://example.com/login.'
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'Enter a full https:// address, like https://example.com/login.'
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
    return 'Only full https:// addresses without a username or password in front are accepted.'
  }
  return null
}

/**
 * Shell Passwords sheet (phase 4). Write-only: the shell renderer can list
 * metadata, save/edit/delete entries, generate a password for a new entry and
 * ask main to copy to the clipboard, but it can never read a stored password.
 * Nothing in this component is persisted to web storage; a typed/generated
 * password lives only in the open form state and is dropped on save, cancel,
 * close or lock.
 */
export const PasswordsSheet: React.FC<PasswordsSheetProps> = ({
  onClose,
  onToast,
  embedded = false
}) => {
  const [status, setStatus] = useState<VaultStatus | null>(null)
  const [statusError, setStatusError] = useState(false)
  const [entries, setEntries] = useState<VaultEntryMetadata[]>([])
  const [query, setQuery] = useState('')
  const [listBusy, setListBusy] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null)
  const [clipboardWarning, setClipboardWarning] = useState(false)
  const [form, setForm] = useState<EntryForm | null>(null)
  const [genOpen, setGenOpen] = useState(false)
  const [generator, setGenerator] = useState<GeneratorOptions>(DEFAULT_GENERATOR)
  const [confirmDelete, setConfirmDelete] = useState<VaultEntryMetadata | null>(null)
  const [csvPreview, setCsvPreview] = useState<{
    importId: string
    fileName: string
    format: VaultCsvFormat
    counts: VaultCsvPreviewCounts
    rows: VaultCsvPreviewRow[]
  } | null>(null)
  const [csvOverwrite, setCsvOverwrite] = useState(false)
  const [csvResult, setCsvResult] = useState<{
    importId: string
    fileName: string
    imported: number
    updated: number
    counts: VaultCsvPreviewCounts
  } | null>(null)
  const [csvCleanup, setCsvCleanup] = useState<{
    importId: string
    fileName: string
  } | null>(null)
  const [csvConfirmDelete, setCsvConfirmDelete] = useState(false)

  const bump = useCallback(() => setTick((t) => t + 1), [])

  const clearSensitive = useCallback(() => {
    setEntries([])
    setForm(null)
    setGenOpen(false)
    setConfirmDelete(null)
    setListError(null)
    setCsvPreview(null)
    setCsvOverwrite(false)
    setCsvResult(null)
    setCsvCleanup(null)
    setCsvConfirmDelete(false)
  }, [])

  const note = useCallback(
    (text: string, kind: 'ok' | 'error' = 'ok', toast = false): void => {
      setMessage({ text, kind })
      if (toast) onToast?.(text, kind)
    },
    [onToast]
  )

  const handleShellError = useCallback(
    (code: Parameters<typeof messageForVaultShellError>[0]): void => {
      if (code === 'locked') clearSensitive()
      note(messageForVaultShellError(code), 'error')
      if (code === 'locked') bump()
    },
    [bump, clearSensitive, note]
  )

  const handleCsvError = useCallback(
    (code: Parameters<typeof messageForVaultCsvError>[0]): void => {
      if (code === 'locked') clearSensitive()
      note(messageForVaultCsvError(code), 'error')
      if (code === 'locked') bump()
    },
    [bump, clearSensitive, note]
  )

  // Lock lifecycle events from main (manual, inactivity, lock-screen, sleep,
  // quit): drop every decrypted/typed value held by the sheet immediately.
  useEffect(() => {
    const unsubChanged = window.lenore.onVaultChanged(() => bump())
    const unsubLocked = window.lenore.onVaultLocked((event) => {
      clearSensitive()
      setClipboardWarning(false)
      note(lockReasonText(event.reason))
      bump()
    })
    return () => {
      unsubChanged()
      unsubLocked()
    }
  }, [bump, clearSensitive, note])

  // Status + (when unlocked) metadata list. Re-runs on vault events and while
  // the search query changes (short debounce).
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(
      () => {
        void (async () => {
          try {
            const next = await window.lenore.vaultStatus()
            if (cancelled) return
            setStatus(next)
            setStatusError(false)
            setClipboardWarning(next.clipboardWarning)
            if (next.locked) {
              setEntries([])
              setListError(null)
              setListBusy(false)
              setForm(null)
              setGenOpen(false)
              setConfirmDelete(null)
              setCsvPreview(null)
              setCsvOverwrite(false)
              setCsvResult(null)
              setCsvCleanup(null)
              setCsvConfirmDelete(false)
              return
            }
            setListBusy(true)
            const res = await window.lenore.vaultList(query)
            if (cancelled) return
            setListBusy(false)
            if (res.ok) {
              setEntries(res.entries)
              setListError(null)
            } else if (res.error === 'locked') {
              setEntries([])
              setListError(null)
            } else {
              setListError(messageForVaultShellError(res.error))
            }
            try {
              const cleanupRes = await window.lenore.vaultCsvCleanup()
              if (cancelled) return
              if (cleanupRes.ok) {
                setCsvCleanup(cleanupRes.cleanup)
                if (!cleanupRes.cleanup) {
                  setCsvResult(null)
                  setCsvConfirmDelete(false)
                }
              }
            } catch {
              // Cleanup discovery is best-effort; deletion still requires the token.
            }
          } catch {
            if (!cancelled) {
              setStatusError(true)
              setListBusy(false)
            }
          }
        })()
      },
      query ? 120 : 0
    )
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [tick, query])

  const unlocked = status !== null && !status.locked
  const csvCleanupTarget = csvCleanup ?? (csvResult
    ? { importId: csvResult.importId, fileName: csvResult.fileName }
    : null)
  const timeoutsLine = useMemo(() => {
    if (!status) return ''
    return `Auto-locks after ${formatDuration(status.autoLockMs)} of inactivity · Clipboard clears after ${formatDuration(status.clipboardClearMs)}.`
  }, [status])

  const openAuth = async (mode: VaultAuthMode): Promise<void> => {
    setMessage(null)
    try {
      const res = await window.lenore.openVaultAuth(mode)
      if (!res.ok) note(messageForVaultAuthError(res.error), 'error')
    } catch {
      note(messageForVaultAuthError('unavailable'), 'error')
    }
  }

  const openCreateForm = (): void => {
    setMessage(null)
    setConfirmDelete(null)
    setGenOpen(false)
    setForm({
      id: null,
      title: '',
      url: '',
      username: '',
      password: '',
      notes: '',
      hasPassword: false
    })
  }

  const closeForm = (): void => {
    setForm(null)
    setGenOpen(false)
  }

  const openEdit = async (entry: VaultEntryMetadata): Promise<void> => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await window.lenore.vaultGetForEdit(entry.id)
      if (res.ok) {
        setConfirmDelete(null)
        setGenOpen(false)
        setForm({
          id: res.entry.id,
          title: res.entry.title,
          url: res.entry.url,
          username: res.entry.username,
          password: '',
          notes: res.entry.notes,
          hasPassword: res.entry.hasPassword
        })
      } else {
        handleShellError(res.error)
      }
    } catch {
      note('Something went wrong. Nothing was changed.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!form || busy) return
    const title = form.title.trim()
    const url = form.url.trim()
    if (!title) {
      note('Give this entry a title.', 'error')
      return
    }
    const urlError = messageForImportUrl(url)
    if (urlError) {
      note(urlError, 'error')
      return
    }
    if (!form.id && form.password.length === 0) {
      note('Enter a password for this new entry, or generate one.', 'error')
      return
    }
    const input: VaultSaveInput = {
      ...(form.id ? { id: form.id } : {}),
      title,
      url,
      username: form.username.trim(),
      notes: form.notes,
      ...(form.password.length > 0 ? { password: form.password } : {})
    }
    const editing = form.id !== null
    setBusy(true)
    try {
      const res = await window.lenore.vaultSave(input)
      if (res.ok) {
        // Drop the typed/generated password and close the form on success.
        setForm(null)
        setGenOpen(false)
        note(editing ? 'Changes saved.' : 'Entry saved.')
        bump()
      } else {
        handleShellError(res.error)
      }
    } catch {
      note('Something went wrong. Nothing was saved.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    const target = confirmDelete
    if (!target || busy) return
    setBusy(true)
    try {
      const res = await window.lenore.vaultDelete(target.id)
      setConfirmDelete(null)
      if (res.ok) {
        note('Entry deleted.')
        bump()
      } else {
        handleShellError(res.error)
      }
    } catch {
      note('Something went wrong. Nothing was deleted.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleCopy = async (id: string, field: VaultCopyField): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const res = await window.lenore.vaultCopy(id, field)
      if (res.ok) {
        const seconds = Math.max(1, Math.round(res.clearedInMs / 1000))
        const text = res.historyExcluded
          ? `Copied - excluded from Windows clipboard history/cloud sync; clears in ${seconds}s.`
          : CLIPBOARD_UNVERIFIED_WARNING
        setClipboardWarning(!res.historyExcluded)
        note(text, res.historyExcluded ? 'ok' : 'error', true)
        bump()
      } else if (res.error === 'invalid-input') {
        note(`This entry has no ${field} to copy.`, 'error')
      } else {
        handleShellError(res.error)
      }
    } catch {
      note('The clipboard could not be updated.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleGenerate = async (): Promise<void> => {
    if (!form || busy) return
    const length = Number(generator.length)
    if (!Number.isInteger(length) || length < 8 || length > 128) {
      note('Generator length must be between 8 and 128 characters.', 'error')
      return
    }
    if (!generator.upper && !generator.lower && !generator.digits && !generator.symbols) {
      note('Choose at least one character type for the generator.', 'error')
      return
    }
    setBusy(true)
    try {
      const res = await window.lenore.vaultGenerate({ ...generator, length })
      if (res.ok) {
        // The generated value goes straight into the open new-entry password
        // field (masked) and is never shown, logged or stored elsewhere.
        setForm((prev) => (prev ? { ...prev, password: res.password } : prev))
        note(`Generated a ${length}-character password. Save the entry to keep it.`)
      } else {
        handleShellError(res.error)
      }
    } catch {
      note('The password could not be generated.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveNeverOrigin = async (origin: string): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const res = await window.lenore.vaultRemoveNeverOrigin(origin)
      if (res.ok) {
        setStatus((prev) => (prev ? { ...prev, neverSaveOrigins: res.origins } : prev))
        note('Site removed from the never-save list.')
        bump()
      } else {
        handleShellError(res.error)
      }
    } catch {
      note("Couldn't update the never-save list. Nothing was changed.", 'error')
    } finally {
      setBusy(false)
    }
  }

  const renderNeverOrigins = (): React.ReactNode => {
    const origins = status?.neverSaveOrigins ?? []
    if (origins.length === 0) return null
    return (
      <div className="pw-never" data-pw-never-list>
        <span className="lenore-label">Sites never offered for password saving</span>
        <ul className="pw-never-list" aria-label="Sites never offered for password saving">
          {origins.map((origin) => (
            <li key={origin} className="pw-never-row" data-pw-never-origin={origin}>
              <span className="pw-never-origin">{origin}</span>
              <button
                type="button"
                className="lenore-icon-btn"
                title="Remove from never-save list"
                aria-label={`Remove ${origin} from never-save list`}
                onClick={() => void handleRemoveNeverOrigin(origin)}
                disabled={busy}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const handleExport = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await window.lenore.vaultExport()
      if (res.ok) {
        if (res.exported) {
          note(
            `Encrypted copy saved as ${res.fileName}. It contains no readable passwords and still needs this vault's master password.`,
            'ok',
            true
          )
        } else {
          note('Export cancelled.')
        }
      } else {
        handleShellError(res.error)
      }
    } catch {
      note('The vault could not be exported. Nothing was written.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleCsvPreview = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    setCsvConfirmDelete(false)
    try {
      const res = await window.lenore.vaultCsvPreview()
      if (res.ok) {
        if (!res.picked) {
          note('CSV import cancelled.')
        } else {
          setCsvPreview({
            importId: res.importId,
            fileName: res.fileName,
            format: res.format,
            counts: res.counts,
            rows: res.rows
          })
          setCsvOverwrite(false)
          setCsvResult(null)
          note('CSV preview ready. Existing entries are kept unless you choose to replace conflicts.')
        }
      } else {
        handleCsvError(res.error)
      }
    } catch {
      note('The CSV file could not be read. Nothing was changed.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleCsvImport = async (): Promise<void> => {
    if (!csvPreview || busy) return
    const preview = csvPreview
    setBusy(true)
    try {
      const res = await window.lenore.vaultCsvImport(preview.importId, {
        overwriteConflicts: csvOverwrite
      })
      if (res.ok) {
        const lockedAfterWrite = res.lockedAfterWrite === true
        setCsvPreview(null)
        setCsvOverwrite(false)
        setCsvConfirmDelete(false)
        if (lockedAfterWrite) {
          setCsvResult(null)
          setCsvCleanup(null)
        } else {
          setCsvResult({
            importId: preview.importId,
            fileName: preview.fileName,
            imported: res.imported,
            updated: res.updated,
            counts: res.counts
          })
          setCsvCleanup({ importId: preview.importId, fileName: preview.fileName })
        }
        const parts = [
          `Imported ${res.imported} new ${res.imported === 1 ? 'entry' : 'entries'}.`
        ]
        if (res.updated > 0) {
          parts.push(`Updated ${res.updated} conflicting ${res.updated === 1 ? 'entry' : 'entries'}.`)
        }
        if (res.counts.conflictCount > 0 && res.updated === 0) {
          parts.push('Existing conflicting entries were kept.')
        }
        if (res.csvChanged) {
          parts.push(
            'The CSV file changed since it was previewed, so only the previewed rows were imported.'
          )
        }
        if (lockedAfterWrite) {
          parts.push('The vault locked before the import finished, but the entries were saved.')
        }
        note(parts.join(' '), 'ok', true)
        bump()
      } else {
        if (
          res.error === 'locked' ||
          res.error === 'invalid-input' ||
          res.error === 'stale-preview'
        ) {
          setCsvPreview(null)
          setCsvOverwrite(false)
        }
        handleCsvError(res.error)
      }
    } catch {
      note('The CSV import failed. Nothing was changed.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleCsvCancel = async (): Promise<void> => {
    if (!csvPreview || busy) return
    const preview = csvPreview
    setBusy(true)
    try {
      await window.lenore.vaultCsvCancel(preview.importId)
    } catch {
      // The manager also drops the preview when the vault locks.
    } finally {
      setCsvPreview(null)
      setCsvOverwrite(false)
      setBusy(false)
      note('CSV import cancelled. Nothing was changed.')
    }
  }

  const handleCsvDelete = async (): Promise<void> => {
    const target = csvCleanupTarget
    if (!target || busy) return
    setBusy(true)
    try {
      const res = await window.lenore.vaultCsvDelete(target.importId, true)
      if (res.ok) {
        setCsvCleanup(null)
        setCsvResult(null)
        setCsvConfirmDelete(false)
        note(res.deleted ? 'CSV file deleted.' : 'The CSV file was already gone.')
      } else {
        if (res.error === 'invalid-input') {
          setCsvCleanup(null)
          setCsvResult(null)
          setCsvConfirmDelete(false)
          bump()
        }
        handleCsvError(res.error)
      }
    } catch {
      note('The CSV file could not be deleted. Nothing was changed.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleLock = async (): Promise<void> => {
    clearSensitive()
    setClipboardWarning(false)
    setMessage(null)
    try {
      await window.lenore.vaultLock()
      note('Vault locked.')
      bump()
    } catch {
      note(messageForVaultShellError('unavailable'), 'error')
    }
  }

  const toggleClass = (key: 'upper' | 'lower' | 'digits' | 'symbols'): void =>
    setGenerator((prev) => ({ ...prev, [key]: !prev[key] }))

  const renderLocked = (): React.ReactNode => {
    const exists = status?.exists === true
    const hasBackup = status?.hasBackup === true
    const canCreate = !exists && !hasBackup
    return (
      <div className="pw-locked">
        <div className="pw-locked-icon" aria-hidden>
          <KeyRound className="h-5 w-5" />
        </div>
        <p className="pw-lead">
          {canCreate
            ? 'No vault exists on this device yet. Create a master password to start saving logins locally.'
            : !exists && hasBackup
              ? 'No active vault was found, but an encrypted backup exists on this device. Restore it with its master password, or import an encrypted vault file.'
              : 'Your vault is locked. Unlock it with your master password to view and edit saved logins.'}
        </p>
        <div className="pw-locked-actions">
          {exists && (
            <button
              type="button"
              className="lenore-btn lenore-btn--primary"
              onClick={() => void openAuth('unlock')}
            >
              <Lock className="h-3.5 w-3.5" /> Unlock vault
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              className="lenore-btn lenore-btn--primary"
              onClick={() => void openAuth('create')}
            >
              <Plus className="h-3.5 w-3.5" /> Create vault
            </button>
          )}
          {hasBackup && (
            <button
              type="button"
              className={`lenore-btn${!exists ? ' lenore-btn--primary' : ''}`}
              onClick={() => void openAuth('restore')}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Restore from backup
            </button>
          )}
          <button type="button" className="lenore-btn" onClick={() => void openAuth('import')}>
            Import encrypted vault…
          </button>
        </div>
        <p className="pw-hint">
          Your master password is entered only in Lenore&apos;s separate password window. This window
          never sees it and never shows saved passwords.
        </p>
        {timeoutsLine && <p className="pw-hint pw-timeouts">{timeoutsLine}</p>}
      </div>
    )
  }

  const renderForm = (): React.ReactNode => {
    if (!form) return null
    const editing = form.id !== null
    const passwordPlaceholder = editing
      ? form.hasPassword
        ? 'Leave blank to keep the current password'
        : 'Set a password'
      : 'Enter or generate a password'
    return (
      <form className="pw-form" noValidate onSubmit={(event) => void handleSave(event)}>
        <div className="pw-form-head">
          <button
            type="button"
            className="lenore-btn lenore-btn--sm"
            onClick={closeForm}
            disabled={busy}
          >
            ← Back
          </button>
          <span className="pw-form-title">{editing ? 'Edit entry' : 'New entry'}</span>
        </div>

        <label className="pw-field">
          <span className="lenore-label">Title</span>
          <input
            className="lenore-field"
            type="text"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="e.g. Example Mail"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            autoFocus={!editing}
            disabled={busy}
            required
          />
        </label>

        <label className="pw-field">
          <span className="lenore-label">Website (https://…)</span>
          <input
            className="lenore-field lenore-field--mono"
            type="url"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            placeholder="https://example.com/login"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            required
          />
        </label>

        <div className="pw-grid-2">
          <label className="pw-field">
            <span className="lenore-label">Username</span>
            <input
              className="lenore-field"
              type="text"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              placeholder="name@example.com"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
            />
          </label>
          <label className="pw-field">
            <span className="lenore-label">Password</span>
            <span className="pw-pass-row">
              <input
                className="lenore-field lenore-field--mono"
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder={passwordPlaceholder}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                disabled={busy}
              />
              <button
                type="button"
                className="lenore-btn lenore-btn--sm"
                onClick={() => setGenOpen((open) => !open)}
                aria-expanded={genOpen}
                disabled={busy}
              >
                <Wand2 className="h-3 w-3" /> Generate
              </button>
            </span>
          </label>
        </div>

        {editing && form.hasPassword && (
          <p className="pw-hint">
            The saved password is write-only and is never displayed. Leave password blank to keep
            it unchanged.
          </p>
        )}

        {genOpen && (
          <div className="pw-generator" aria-label="Password generator">
            <div className="pw-generator-row">
              <label className="pw-length">
                <span className="lenore-label">Length</span>
                <input
                  className="lenore-field pw-length-input"
                  type="number"
                  min={8}
                  max={128}
                  step={1}
                  value={generator.length}
                  onChange={(e) =>
                    setGenerator({ ...generator, length: Number(e.target.value) })
                  }
                  disabled={busy}
                />
              </label>
              <div className="pw-chips" role="group" aria-label="Character types">
                <button
                  type="button"
                  className="lenore-chip"
                  aria-pressed={generator.upper}
                  onClick={() => toggleClass('upper')}
                  disabled={busy}
                >
                  A–Z
                </button>
                <button
                  type="button"
                  className="lenore-chip"
                  aria-pressed={generator.lower}
                  onClick={() => toggleClass('lower')}
                  disabled={busy}
                >
                  a–z
                </button>
                <button
                  type="button"
                  className="lenore-chip"
                  aria-pressed={generator.digits}
                  onClick={() => toggleClass('digits')}
                  disabled={busy}
                >
                  0–9
                </button>
                <button
                  type="button"
                  className="lenore-chip"
                  aria-pressed={generator.symbols}
                  onClick={() => toggleClass('symbols')}
                  disabled={busy}
                >
                  !@#
                </button>
              </div>
              <button
                type="button"
                className="lenore-btn lenore-btn--sm"
                onClick={() => void handleGenerate()}
                disabled={busy}
              >
                <Wand2 className="h-3 w-3" /> Generate
              </button>
            </div>
            <p className="pw-hint">
              Generated passwords are masked; save the entry to keep one.
            </p>
          </div>
        )}

        <label className="pw-field">
          <span className="lenore-label">Notes</span>
          <textarea
            className="lenore-textarea pw-notes"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="Optional notes (stored encrypted with the entry)"
            spellCheck={false}
            disabled={busy}
          />
        </label>

        <div className="pw-form-actions">
          <button type="submit" className="lenore-btn lenore-btn--primary" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Save entry'}
          </button>
          <button type="button" className="lenore-btn" onClick={closeForm} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    )
  }

  const renderUnlocked = (): React.ReactNode => (
    <div className="pw-unlocked">
      {clipboardWarning && (
        <div className="pw-banner" role="alert">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>{CLIPBOARD_UNVERIFIED_WARNING}</span>
        </div>
      )}

      {form ? (
        renderForm()
      ) : (
        <>
          <div className="pw-toolbar">
            <div className="pw-search-wrap">
              <Search className="pw-search-icon h-3.5 w-3.5" aria-hidden />
              <input
                className="lenore-field pw-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, username or site"
                aria-label="Search vault"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <button
              type="button"
              className="lenore-btn lenore-btn--primary lenore-btn--sm"
              onClick={openCreateForm}
              disabled={busy}
            >
              <Plus className="h-3.5 w-3.5" /> Add entry
            </button>
          </div>

          <div className="pw-tools-row">
            <button
              type="button"
              className="lenore-btn lenore-btn--sm"
              onClick={() => void openAuth('change')}
              disabled={busy}
            >
              Change master password
            </button>
            <button
              type="button"
              className="lenore-btn lenore-btn--sm"
              onClick={() => void handleCsvPreview()}
              disabled={busy}
            >
              <Upload className="h-3 w-3" /> Import CSV…
            </button>
            <button
              type="button"
              className="lenore-btn lenore-btn--sm"
              onClick={() => void handleExport()}
              disabled={busy}
            >
              <Download className="h-3 w-3" /> Export encrypted vault…
            </button>
            <button
              type="button"
              className="lenore-btn lenore-btn--sm"
              onClick={() => void openAuth('import')}
              disabled={busy}
            >
              Import encrypted vault…
            </button>
            <button
              type="button"
              className="lenore-btn lenore-btn--sm pw-danger"
              onClick={() => void openAuth('delete-all')}
              disabled={busy}
            >
              <Trash2 className="h-3 w-3" /> Delete all…
            </button>
            <button
              type="button"
              className="lenore-btn lenore-btn--sm pw-lock-btn"
              onClick={() => void handleLock()}
              disabled={busy}
            >
              <Lock className="h-3 w-3" /> Lock now
            </button>
          </div>

          {csvPreview && (
            <div className="pw-confirm pw-csv" data-pw-csv-preview>
              <p className="pw-confirm-text">
                CSV preview: {csvPreview.fileName} ({csvFormatLabel(csvPreview.format)})
              </p>
              <ul className="pw-csv-counts" aria-label="CSV import preview counts">
                <li data-pw-csv-new>New: {csvPreview.counts.newCount}</li>
                <li data-pw-csv-duplicate>Duplicate: {csvPreview.counts.duplicateCount}</li>
                <li data-pw-csv-conflict>Conflicting: {csvPreview.counts.conflictCount}</li>
                <li data-pw-csv-skipped>Skipped: {csvPreview.counts.skippedCount}</li>
              </ul>
              {csvPreview.rows.length > 0 && (
                <ul
                  className="pw-csv-rows"
                  data-pw-csv-rows
                  aria-label="CSV preview rows (status, origin, username)"
                >
                  {csvPreview.rows.map((row, index) => (
                    <li
                      key={index}
                      className="pw-csv-row"
                      data-pw-csv-row
                      data-status={row.status}
                    >
                      <span className="pw-csv-row-status">
                        {csvPreviewRowStatusLabel(row.status)}
                      </span>
                      <span className="pw-csv-row-origin">{row.origin}</span>
                      <span className="pw-csv-row-username">
                        {row.username || '(empty username)'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <label className="pw-csv-option">
                <input
                  type="checkbox"
                  checked={csvOverwrite}
                  onChange={(e) => setCsvOverwrite(e.target.checked)}
                  disabled={busy}
                />
                Replace conflicting passwords with CSV values (off keeps existing entries)
              </label>
              <p className="pw-hint">
                Passwords are never shown or copied here. Lenore reads the CSV once in the main
                process and never copies it. Delete the original export file after importing.
              </p>
              <div className="pw-confirm-actions">
                <button
                  type="button"
                  className="lenore-btn lenore-btn--sm pw-danger"
                  onClick={() => void handleCsvImport()}
                  disabled={busy}
                >
                  Import entries
                </button>
                <button
                  type="button"
                  className="lenore-btn lenore-btn--sm"
                  onClick={() => void handleCsvCancel()}
                  disabled={busy}
                >
                  Cancel CSV import
                </button>
              </div>
            </div>
          )}

          {(csvResult || csvCleanupTarget) && (
            <div className="pw-confirm pw-csv" data-pw-csv-cleanup>
              {csvResult && (
                <p className="pw-confirm-text">
                  Imported {csvResult.imported} new {csvResult.imported === 1 ? 'entry' : 'entries'}
                  {csvResult.updated > 0
                    ? ` and updated ${csvResult.updated} conflicting ${csvResult.updated === 1 ? 'entry' : 'entries'}`
                    : ''}
                  .
                </p>
              )}
              {csvCleanupTarget && (
                <>
                  <p className="pw-hint">
                    The original CSV file "{csvCleanupTarget.fileName}" still contains plaintext
                    passwords. Lenore did not copy or change it. Delete it from disk when you are
                    done.
                  </p>
                  {!csvConfirmDelete ? (
                    <div className="pw-confirm-actions">
                      <button
                        type="button"
                        className="lenore-btn lenore-btn--sm"
                        onClick={() => setCsvConfirmDelete(true)}
                        disabled={busy}
                      >
                        Delete CSV file…
                      </button>
                    </div>
                  ) : (
                    <div role="alertdialog" aria-label="Delete CSV file">
                      <p className="pw-confirm-text">
                        Delete "{csvCleanupTarget.fileName}" from disk? This cannot be undone.
                      </p>
                      <div className="pw-confirm-actions">
                        <button
                          type="button"
                          className="lenore-btn lenore-btn--sm pw-danger"
                          onClick={() => void handleCsvDelete()}
                          disabled={busy}
                        >
                          Delete CSV file
                        </button>
                        <button
                          type="button"
                          className="lenore-btn lenore-btn--sm"
                          onClick={() => setCsvConfirmDelete(false)}
                          disabled={busy}
                        >
                          Keep file
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {confirmDelete && (
            <div className="pw-confirm" role="alertdialog" aria-label="Delete entry">
              <p className="pw-confirm-text">
                Delete “{confirmDelete.title}”? This cannot be undone.
              </p>
              <div className="pw-confirm-actions">
                <button
                  type="button"
                  className="lenore-btn lenore-btn--sm pw-danger"
                  onClick={() => void handleConfirmDelete()}
                  disabled={busy}
                >
                  Delete entry
                </button>
                <button
                  type="button"
                  className="lenore-btn lenore-btn--sm"
                  onClick={() => setConfirmDelete(null)}
                  disabled={busy}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {listError ? (
            <p className="pw-empty is-error" role="alert">
              {listError}
            </p>
          ) : entries.length === 0 ? (
            <p className="pw-empty">
              {listBusy
                ? 'Loading saved logins…'
                : query.trim()
                  ? `No entries match “${query.trim()}”.`
                  : 'No saved logins yet. Add your first entry.'}
            </p>
          ) : (
            <ul className="pw-list" aria-label="Saved logins">
              {entries.map((entry) => (
                <li key={entry.id} className="pw-row" data-vault-entry={entry.id}>
                  <div className="pw-row-main">
                    <span className="pw-row-title">{entry.title}</span>
                    <span className="pw-row-meta">
                      {[entry.username, entry.origin].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  <div className="pw-row-actions">
                    <button
                      type="button"
                      className="lenore-icon-btn"
                      title="Copy password"
                      aria-label={`Copy password for ${entry.title}`}
                      onClick={() => void handleCopy(entry.id, 'password')}
                      disabled={busy}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="lenore-icon-btn"
                      title="Copy username"
                      aria-label={`Copy username for ${entry.title}`}
                      onClick={() => void handleCopy(entry.id, 'username')}
                      disabled={busy}
                    >
                      <User className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="lenore-icon-btn"
                      title="Edit entry"
                      aria-label={`Edit ${entry.title}`}
                      onClick={() => void openEdit(entry)}
                      disabled={busy}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="lenore-icon-btn lenore-icon-btn--danger"
                      title="Delete entry"
                      aria-label={`Delete ${entry.title}`}
                      onClick={() => {
                        setMessage(null)
                        setConfirmDelete(entry)
                      }}
                      disabled={busy}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <p className="pw-hint pw-timeouts">{timeoutsLine}</p>
        </>
      )}
    </div>
  )

  const body = (
      <div
        className="lenore-sheet-body pw-body"
        data-passwords-sheet
        data-embedded={embedded ? 'true' : undefined}
        data-vault-state={status === null ? 'loading' : unlocked ? 'unlocked' : 'locked'}
      >
        {message && (
          <p
            className={`pw-message${message.kind === 'error' ? ' is-error' : ''}`}
            role={message.kind === 'error' ? 'alert' : 'status'}
            aria-live="polite"
          >
            {message.text}
          </p>
        )}
        {status !== null && renderNeverOrigins()}
        {status === null ? (
          statusError ? (
            <div className="pw-locked">
              <p className="pw-empty is-error" role="alert">
                The vault status could not be read.
              </p>
              <button
                type="button"
                className="lenore-btn"
                onClick={() => {
                  setStatusError(false)
                  bump()
                }}
              >
                <RefreshCw className="h-3 w-3" /> Try again
              </button>
            </div>
          ) : (
            <p className="pw-empty">Checking vault status…</p>
          )
        ) : unlocked ? (
          renderUnlocked()
        ) : (
          renderLocked()
        )}
      </div>
  )

  if (embedded) return body

  return (
    <Sheet variant="sheet" label="Passwords" onClose={onClose}>
      <SheetHeader
        icon={<KeyRound className="h-3.5 w-3.5 shrink-0 text-violet-300" />}
        title="Passwords"
        subtitle={status === null ? 'Local vault' : unlocked ? 'Unlocked' : 'Locked'}
        onClose={onClose}
      />
      {body}
    </Sheet>
  )
}
