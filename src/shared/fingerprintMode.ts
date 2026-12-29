import type { FingerprintProtectionMode } from './types'

/** Default fingerprinting tier: current canvas/WebGL/hardware/plugin guard. */
export const DEFAULT_FINGERPRINT_MODE: FingerprintProtectionMode = 'standard'

/**
 * Only the exact string 'extreme' opts into the heavier guard; anything else
 * (older profiles, missing keys, malformed input) stays on Standard.
 */
export function normalizeFingerprintMode(value: unknown): FingerprintProtectionMode {
  return value === 'extreme' ? 'extreme' : DEFAULT_FINGERPRINT_MODE
}
