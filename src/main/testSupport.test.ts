import type { TestSupport } from './testSupportContract'

/**
 * TEST-BUILD-ONLY module. Selected by electron.vite.config.ts only when the
 * build is started with LENORE_TEST_BUILD=1; never bundled into production
 * builds. scripts/check-production-build.mjs scans production output for the
 * markers below and fails the build if any of them appear.
 */
export const TEST_BUILD_MARKERS = ['__LENORE_E2E_HOOKS__', '__LENORE_E2E_TEST_CERT__'] as const

const TEST_CERT_HOSTS_ENV = 'LENORE_TEST_CERT_HOSTS'

export const installTestHooks: TestSupport['installTestHooks'] = () => {
  // Phase 7 will grow the real hook surface (shortened timeouts, simulated
  // lock-screen/suspend, write-failure fault injection). For now expose a
  // marker so the test launcher can confirm it is running a test build.
  const host = globalThis as unknown as Record<string, unknown>
  host[TEST_BUILD_MARKERS[0]] = { enabled: true, cert: TEST_BUILD_MARKERS[1] }
}

export const isTestCertificateTrusted: TestSupport['isTestCertificateTrusted'] = (
  rawUrl: string
): boolean => {
  // Test builds may trust fake HTTPS origins listed in the launch environment.
  // Production never evaluates this code path (stub always returns false).
  const allowlist = (process.env[TEST_CERT_HOSTS_ENV] || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
  if (allowlist.length === 0) return false
  try {
    return allowlist.includes(new URL(rawUrl).host.toLowerCase())
  } catch {
    return false
  }
}
