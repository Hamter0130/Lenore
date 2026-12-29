import type { TestSupport } from './testSupportContract'

/**
 * Production implementation of the test-support contract. This module is what
 * every normal build bundles; the test-only module is never imported and is
 * absent from the output (verified by scripts/check-production-build.mjs).
 */
export const isTestBuild: TestSupport['isTestBuild'] = false

export const installTestHooks: TestSupport['installTestHooks'] = () => {
  // Intentionally empty: production builds have no test hooks.
}

export const isTestCertificateTrusted: TestSupport['isTestCertificateTrusted'] = () => false

export const vaultTimingOverrides: TestSupport['vaultTimingOverrides'] = () => ({})

export const pickImportPathOverride: TestSupport['pickImportPathOverride'] = () => null

export const pickExportPathOverride: TestSupport['pickExportPathOverride'] = () => null

export const pickCsvPathOverride: TestSupport['pickCsvPathOverride'] = () => null

export const registerTestControl: TestSupport['registerTestControl'] = () => {
  // Intentionally empty: production builds have no test control channel.
}

export const drmExtraSiteHosts: TestSupport['drmExtraSiteHosts'] = () => []

export const wrapVaultFs: TestSupport['wrapVaultFs'] = (fs) => fs
