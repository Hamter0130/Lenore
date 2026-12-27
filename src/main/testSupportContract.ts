/**
 * Contract shared by the production stub (`testSupport.prod.ts`) and the
 * test-build-only module (`testSupport.test.ts`). electron.vite.config.ts
 * selects which module the `@lenore/test-support` specifier resolves to at
 * build time; production builds never contain the test module.
 */
export interface TestSupport {
  /** Install real-app test hooks (no-op in production). */
  installTestHooks(): void
  /** Whether a test-only certificate exemption applies to this URL (always false in production). */
  isTestCertificateTrusted(url: string): boolean
}
