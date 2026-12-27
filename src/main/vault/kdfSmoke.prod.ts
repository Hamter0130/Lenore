import type { KdfSmokeSupport } from './kdfSmokeContract'

/**
 * Production implementation of the KDF smoke contract. Normal builds resolve
 * this module; the smoke CLI and result-file option are not present in the
 * bundle (verified by scripts/check-production-build.mjs).
 */
export const runVaultKdfSmoke: KdfSmokeSupport['runVaultKdfSmoke'] = async () => false

export const runVaultKdfSmokeCli: KdfSmokeSupport['runVaultKdfSmokeCli'] = () => false
