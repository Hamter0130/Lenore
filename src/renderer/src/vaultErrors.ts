import type { VaultAuthErrorCode } from '../../shared/vaultAuth'
import type { VaultCsvErrorCode, VaultShellErrorCode } from '../../shared/vault'

/**
 * User-facing copy for every vault error code. Pure data (no DOM, no Electron)
 * so the auth window, the shell Passwords sheet and unit tests share one
 * exhaustive source of truth.
 */
export const VAULT_AUTH_ERROR_MESSAGES: Record<VaultAuthErrorCode, string> = {
  'not-implemented': 'Password storage is not available yet in this build.',
  'vault-present':
    'A vault or backup already exists. Restore it or import an encrypted vault instead.',
  invalid: 'That password could not unlock the vault.',
  throttled: 'Too many attempts. Wait a moment and try again.',
  locked: 'The vault is locked.',
  unavailable: 'The vault is not available right now.',
  'io-error': 'The vault files could not be read or written.',
  'invalid-mode':
    'The password window was opened with an unknown mode. Close it and try again.',
  cancelled: 'Cancelled. Nothing was changed.',
  'confirmation-required': 'Confirm that you want to replace the current vault.',
  'current-vault-damaged': 'The current vault is locked or damaged and could not be authenticated.'
}

export const VAULT_SHELL_ERROR_MESSAGES: Record<VaultShellErrorCode, string> = {
  locked: 'The vault is locked. Unlock it to continue.',
  'invalid-input': 'That request was not valid. Check the details and try again.',
  'not-found': 'That entry no longer exists. Refresh the list and try again.',
  'io-error': 'The vault files could not be read or written. Nothing was changed.',
  unavailable: 'The password vault is not available right now.',
  'not-implemented': 'That password feature is not available in this build yet.',
  'confirmation-required': 'Confirm that you want to replace the current vault.',
  'current-vault-damaged': 'The current vault is locked or damaged and could not be authenticated.'
}

export const VAULT_CSV_ERROR_MESSAGES: Record<VaultCsvErrorCode, string> = {
  locked: 'The vault is locked. Unlock it to continue.',
  'invalid-input': 'That CSV file could not be used. Nothing was changed.',
  'io-error': 'The CSV file could not be read. Nothing was changed.',
  unavailable: 'The CSV import is not available right now.',
  'too-large': 'That CSV file is too large to import (limit 2 MB). Nothing was changed.',
  'too-many-rows': 'That CSV file has too many rows to import (limit 5000 entries).',
  'field-too-long': 'A field in that CSV file is too long. Nothing was changed.',
  'too-many-columns': 'That CSV file has too many columns. Nothing was changed.',
  'invalid-encoding': 'That CSV file is not valid UTF-8 text. Nothing was changed.',
  'empty-file': 'That CSV file is empty. Nothing was changed.',
  'malformed-csv': 'That CSV file is not valid CSV. Nothing was changed.',
  'unrecognized-columns':
    'That CSV has columns Lenore does not recognize. Use an unmodified Chrome, Edge, Firefox or Bitwarden export. Nothing was changed.',
  'missing-columns':
    'That CSV is missing columns required for its export format. Nothing was changed.',
  'confirmation-required': 'Confirm that you want to delete the CSV file.',
  'file-changed':
    'That CSV file changed since it was previewed, so it was not deleted. Delete it yourself if you still want it gone.',
  'stale-preview':
    'The vault changed since this CSV was previewed. Preview the CSV again to import it. Nothing was changed.'
}

const AUTH_FALLBACK = 'Something went wrong. Nothing was changed.'
const CSV_FALLBACK = 'Something went wrong. Nothing was changed.'
const SHELL_FALLBACK = 'Something went wrong. Nothing was changed.'

export function messageForVaultAuthError(code: VaultAuthErrorCode): string {
  return VAULT_AUTH_ERROR_MESSAGES[code] ?? AUTH_FALLBACK
}

export function messageForVaultShellError(code: VaultShellErrorCode): string {
  return VAULT_SHELL_ERROR_MESSAGES[code] ?? SHELL_FALLBACK
}

export function messageForVaultCsvError(code: VaultCsvErrorCode): string {
  return VAULT_CSV_ERROR_MESSAGES[code] ?? CSV_FALLBACK
}
