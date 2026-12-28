/**
 * Shared contract for the password-manager auth window (phase 1 plumbing,
 * extended in phase 3 with the remaining typed auth error codes).
 * Pure types/constants only so both Electron main, preload and the sandboxed
 * auth renderer can import it (and unit tests can exercise it in Node).
 */

export const VAULT_AUTH_MODES = ['create', 'unlock', 'change', 'restore', 'import', 'delete-all'] as const
export type VaultAuthMode = (typeof VAULT_AUTH_MODES)[number]

export function isVaultAuthMode(value: unknown): value is VaultAuthMode {
  return typeof value === 'string' && (VAULT_AUTH_MODES as readonly string[]).includes(value)
}

/**
 * Session partition for the auth window. Intentionally NOT prefixed with
 * `persist:`: Electron keeps it in memory only, so nothing the auth document
 * could ever touch is written to disk.
 */
export const VAULT_AUTH_PARTITION = 'lenore-vault-auth'

/** Defaults until the phase 4 settings UI can change them. */
export const VAULT_DEFAULT_AUTO_LOCK_MS = 5 * 60 * 1000
export const VAULT_DEFAULT_CLIPBOARD_CLEAR_MS = 20 * 1000
export const VAULT_CLIPBOARD_CLEAR_OPTIONS_MS = [10_000, 20_000, 30_000, 60_000] as const

export type VaultAuthErrorCode =
  | 'not-implemented'
  | 'locked'
  | 'vault-present'
  | 'invalid'
  | 'invalid-mode'
  | 'unavailable'
  | 'throttled'
  | 'io-error'
  | 'cancelled'
  | 'confirmation-required'
  | 'current-vault-damaged'

export type VaultAuthResult = { ok: true } | { ok: false; error: VaultAuthErrorCode }

/** Delete-all result returned only to the auth window after master-password verification. */
export type VaultDeleteAllAuthResult =
  | {
      ok: true
      deleted: number
      backupFileName: string | null
      /** True when the atomic delete committed even though the vault locked. */
      lockedAfterWrite?: boolean
    }
  | { ok: false; error: VaultAuthErrorCode }

export type VaultImportPickResult =
  | { ok: true; picked: boolean; fileName?: string }
  | { ok: false; error: VaultAuthErrorCode }

export type VaultOpenAuthResult =
  | { ok: true }
  | { ok: false; error: 'invalid-mode' | 'unavailable' }

export interface VaultAuthStatus {
  mode: VaultAuthMode
  hasPrimary: boolean
  hasBackup: boolean
  backupRestorableHint: boolean
}

export interface VaultStatus {
  exists: boolean
  hasBackup: boolean
  locked: boolean
  autoLockMs: number
  clipboardClearMs: number
  clipboardWarning: boolean
  /** Canonical origins where the user declined to save (plaintext local metadata). */
  neverSaveOrigins?: string[]
}
