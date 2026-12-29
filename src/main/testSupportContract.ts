/**
 * Contract shared by the production stub (`testSupport.prod.ts`) and the
 * test-build-only module (`testSupport.test.ts`). electron.vite.config.ts
 * selects which module the `@lenore/test-support` specifier resolves to at
 * build time; production builds never contain the test module.
 */
import type { VaultFs } from './vault/store'

export interface VaultTimingOverrides {
  autoLockMs?: number
  clipboardClearMs?: number
}

/** Callbacks driven by the test launcher; wired to the same handlers as powerMonitor. */
export interface TestControlHandlers {
  lockScreen(): void
  suspend(): void
  shutdown(): void
}

export interface TestSupport {
  /** Build-time flag: true only in LENORE_TEST_BUILD=1 bundles (always false in production). */
  readonly isTestBuild: boolean
  /** Install real-app test hooks (no-op in production). */
  installTestHooks(): void
  /** Whether a test-only certificate exemption applies to this URL (always false in production). */
  isTestCertificateTrusted(url: string): boolean
  /** Shortened vault timers for real-app tests (empty in production). */
  vaultTimingOverrides(): VaultTimingOverrides
  /** Import dialog path override for real-app tests (null in production). */
  pickImportPathOverride(): string | null
  /** Export dialog path override for real-app tests (null in production). */
  pickExportPathOverride(suggestedName: string): string | null
  /** CSV import dialog path override for real-app tests (null in production). */
  pickCsvPathOverride(): string | null
  /** Register callbacks driven by the test launcher control channel (no-op in production). */
  registerTestControl(handlers: TestControlHandlers): void
  /** Extra exact hostnames treated as DRM sites (test builds only; [] in production). */
  drmExtraSiteHosts(): Array<{ host: string; name: string }>
  /** Wrap the real vault filesystem with fault/crash injection (identity in production). */
  wrapVaultFs(fs: VaultFs): VaultFs
}
