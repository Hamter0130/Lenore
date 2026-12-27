import type { VaultAuthErrorCode } from '../../shared/vaultAuth'
import type { VaultShellErrorCode } from '../../shared/vault'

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

const AUTH_FALLBACK = 'Something went wrong. Nothing was changed.'
const SHELL_FALLBACK = 'Something went wrong. Nothing was changed.'

export function messageForVaultAuthError(code: VaultAuthErrorCode): string {
  return VAULT_AUTH_ERROR_MESSAGES[code] ?? AUTH_FALLBACK
}

export function messageForVaultShellError(code: VaultShellErrorCode): string {
  return VAULT_SHELL_ERROR_MESSAGES[code] ?? SHELL_FALLBACK
}
