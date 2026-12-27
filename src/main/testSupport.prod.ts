import type { TestSupport } from './testSupportContract'

/**
 * Production implementation of the test-support contract. This module is what
 * every normal build bundles; the test-only module is never imported and is
 * absent from the output (verified by scripts/check-production-build.mjs).
 */
export const installTestHooks: TestSupport['installTestHooks'] = () => {
  // Intentionally empty: production builds have no test hooks.
}

export const isTestCertificateTrusted: TestSupport['isTestCertificateTrusted'] = () => false
