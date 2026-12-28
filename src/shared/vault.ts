// Shared shell-side contract for the password manager (phase 3). Pure types
// only so main, preload and unit tests can import them without Electron.

export type VaultShellErrorCode =
  | 'locked'
  | 'invalid-input'
  | 'not-found'
  | 'io-error'
  | 'unavailable'
  | 'not-implemented'
  | 'confirmation-required'
  | 'current-vault-damaged'

export type VaultShellResult<T extends object = Record<never, never>> =
  | ({ ok: true } & T)
  | { ok: false; error: VaultShellErrorCode }

/** Metadata returned by `vault:list` (never passwords or notes). */
export interface VaultEntryMetadata {
  id: string
  title: string
  username: string
  origin: string
  updatedAt: string
}

/** Edit-form payload returned by `vault:get-for-edit` (never the password). */
export interface VaultEditData {
  id: string
  title: string
  url: string
  username: string
  notes: string
  hasPassword: boolean
}

export interface VaultSaveInput {
  id?: string
  title: string
  url: string
  username: string
  /** Omitted or empty keeps the existing password when editing. */
  password?: string
  notes?: string
}

export interface VaultGenerateInput {
  length: number
  upper: boolean
  lower: boolean
  digits: boolean
  symbols: boolean
}

export type VaultCopyField = 'password' | 'username'

export type VaultListResult = VaultShellResult<{ entries: VaultEntryMetadata[] }>
export type VaultGetForEditResult = VaultShellResult<{ entry: VaultEditData }>
export type VaultSaveResult = VaultShellResult<{ id: string }>
export type VaultNeverSaveResult = VaultShellResult<{ origins: string[] }>
export type VaultDeleteResult = VaultShellResult
export type VaultGenerateResult = VaultShellResult<{ password: string }>
export type VaultCopyResult = VaultShellResult<{
  clearedInMs: number
  historyExcluded: boolean
}>

/** Encrypted export: main writes a ciphertext-only copy chosen via save dialog. */
export type VaultExportResult =
  | { ok: true; exported: false }
  | { ok: true; exported: true; fileName: string }
  | { ok: false; error: VaultShellErrorCode }

// --- CSV password import (phase 8) ---------------------------------------
// Main picks and parses the file; parsed rows (including passwords and notes)
// stay in main only. The shell receives per-row origins/usernames/status,
// counts and an opaque import id, never a path, passwords or notes.

export type VaultCsvFormat = 'chrome-edge' | 'firefox' | 'bitwarden'

export type VaultCsvErrorCode =
  | 'locked'
  | 'invalid-input'
  | 'io-error'
  | 'unavailable'
  | 'too-large'
  | 'too-many-rows'
  | 'field-too-long'
  | 'too-many-columns'
  | 'invalid-encoding'
  | 'empty-file'
  | 'malformed-csv'
  | 'unrecognized-columns'
  | 'missing-columns'
  | 'confirmation-required'
  | 'file-changed'
  | 'stale-preview'

export interface VaultCsvPreviewCounts {
  newCount: number
  duplicateCount: number
  conflictCount: number
  skippedCount: number
}

export type VaultCsvPreviewRowStatus = 'new' | 'duplicate' | 'conflict' | 'skipped'

/** One parsed CSV row decision; never includes the password or notes. */
export interface VaultCsvPreviewRow {
  origin: string
  username: string
  status: VaultCsvPreviewRowStatus
}

export type VaultCsvPreviewResult =
  | { ok: true; picked: false }
  | {
      ok: true
      picked: true
      importId: string
      fileName: string
      format: VaultCsvFormat
      counts: VaultCsvPreviewCounts
      rows: VaultCsvPreviewRow[]
    }
  | { ok: false; error: VaultCsvErrorCode }

export type VaultCsvApplyResult =
  | {
      ok: true
      imported: number
      updated: number
      counts: VaultCsvPreviewCounts
      backupCreated: boolean
      /** True when the CSV on disk no longer matched the previewed bytes. */
      csvChanged: boolean
      /** True when the atomic vault write completed even though the vault locked. */
      lockedAfterWrite?: boolean
    }
  | { ok: false; error: VaultCsvErrorCode }

export type VaultCsvCancelResult = { ok: true } | { ok: false; error: VaultCsvErrorCode }

export type VaultCsvDeleteResult =
  | { ok: true; deleted: true; fileName: string }
  | { ok: true; deleted: false }
  | { ok: false; error: VaultCsvErrorCode }

export interface VaultCsvCleanupInfo {
  importId: string
  fileName: string
}

export type VaultCsvCleanupResult =
  | { ok: true; cleanup: VaultCsvCleanupInfo | null }
  | { ok: false; error: VaultCsvErrorCode }

export type VaultLockReason =
  | 'manual'
  | 'inactivity'
  | 'lock-screen'
  | 'suspend'
  | 'shutdown'
  | 'quit'
  | 'window-closed'

export interface VaultLockedEvent {
  reason: VaultLockReason
}

export interface VaultChangedEvent {
  locked: boolean
  entriesRevision: number
}
