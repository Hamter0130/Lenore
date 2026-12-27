// Typed vault errors. Messages carry only the error code (plus an optional
// non-secret structural reason such as a field path) so no secret, password
// or plaintext entry value can ever leak through an error string.

export type VaultErrorCode =
  | 'invalid-password'
  | 'password-too-short'
  | 'password-too-long'
  | 'vault-present'
  | 'vault-missing'
  | 'backup-missing'
  | 'envelope-too-large'
  | 'envelope-invalid'
  | 'kdf-params-invalid'
  | 'kdf-failed'
  | 'payload-invalid'
  | 'confirmation-required'
  | 'current-vault-damaged'
  | 'current-key-required'
  | 'cancelled'
  | 'io-error'

export class VaultError extends Error {
  readonly code: VaultErrorCode
  readonly reason?: string

  constructor(code: VaultErrorCode, reason?: string) {
    super(code)
    this.name = 'VaultError'
    this.code = code
    if (reason !== undefined) this.reason = reason
  }
}

export function isVaultError(value: unknown): value is VaultError {
  return value instanceof VaultError
}

/** Wrap OS errors without copying their message (which may contain paths). */
export function asIoError(error: unknown): VaultError {
  if (isVaultError(error)) return error
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : ''
  return new VaultError('io-error', code || undefined)
}
