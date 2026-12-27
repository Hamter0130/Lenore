/**
 * Contract shared by the production stub (`kdfSmoke.prod.ts`) and the
 * test-build-only module (`kdfSmoke.test.ts`). electron.vite.config.ts selects
 * which module the `@lenore/vault-kdf-smoke` specifier resolves to at build
 * time; the packaged-build KDF smoke CLI exists only in a test build.
 */
export interface KdfSmokeRuntime {
  exit(code: number): void
}

export interface KdfSmokeSupport {
  /** Pure public-input KDF check (always false in production). */
  runVaultKdfSmoke(): Promise<boolean>
  /** Run the smoke CLI when requested; returns true when it took over. */
  runVaultKdfSmokeCli(argv: readonly string[], runtime: KdfSmokeRuntime): boolean
}
