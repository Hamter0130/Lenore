import { timingSafeEqual } from 'node:crypto'
import { writeFileSync, writeSync } from 'node:fs'
import type { Argon2idSpec } from './limits.ts'
import { KEY_BYTES } from './limits.ts'
import { DEFAULT_ARGON2ID_PARAMS, deriveKey } from './kdf.ts'
import type { KdfSmokeRuntime, KdfSmokeSupport } from './kdfSmokeContract'

/**
 * TEST-BUILD-ONLY module. Selected by electron.vite.config.ts only when the
 * build is started with LENORE_TEST_BUILD=1; never bundled into production
 * builds. scripts/check-production-build.mjs scans production output for the
 * markers below and fails the build if any of them appear.
 */
const SMOKE_FLAG = '--vault-kdf-smoke'
const SMOKE_RESULT_PREFIX = '--vault-kdf-smoke-result='
const PUBLIC_SMOKE_INPUT = 'lenore-vault-kdf-smoke-public-input'

/**
 * Packaged-build Argon2id proof: derives a key with public constants only and
 * never touches real vault data or secrets.
 */
export const runVaultKdfSmoke: KdfSmokeSupport['runVaultKdfSmoke'] = async () => {
  const password = Buffer.from(PUBLIC_SMOKE_INPUT, 'utf8')
  const salt = Buffer.from('00112233445566778899aabbccddeeff', 'hex')
  try {
    const spec: Argon2idSpec = {
      name: 'argon2id',
      memoryKiB: DEFAULT_ARGON2ID_PARAMS.memoryKiB,
      timeCost: DEFAULT_ARGON2ID_PARAMS.timeCost,
      parallelism: DEFAULT_ARGON2ID_PARAMS.parallelism,
      salt
    }
    const first = await deriveKey(spec, password)
    const second = await deriveKey(spec, password)
    const ok =
      first.length === KEY_BYTES &&
      second.length === KEY_BYTES &&
      timingSafeEqual(first, second)
    first.fill(0)
    second.fill(0)
    return ok
  } catch {
    return false
  } finally {
    password.fill(0)
    salt.fill(0)
  }
}

/**
 * `Lenore.exe --vault-kdf-smoke` derives a key with public constants only and
 * prints/writes PASS or FAIL, then exits without taking the single-instance
 * lock, loading settings or creating any window.
 */
export const runVaultKdfSmokeCli: KdfSmokeSupport['runVaultKdfSmokeCli'] = (
  argv: readonly string[],
  runtime: KdfSmokeRuntime
): boolean => {
  if (!argv.includes(SMOKE_FLAG)) return false
  const resultArg = argv.find((arg) => arg.startsWith(SMOKE_RESULT_PREFIX))
  const resultPath = resultArg ? resultArg.slice(SMOKE_RESULT_PREFIX.length) : ''
  void runVaultKdfSmoke().then((ok) => {
    const line = ok ? 'PASS\n' : 'FAIL\n'
    // Electron's GUI subsystem has no console on Windows, so process.stdout
    // may be a broken stream; write straight to fd 1 and best-effort to an
    // optional result file for automated packaging checks.
    try {
      writeSync(1, line)
    } catch {
      try {
        process.stdout.write(line)
      } catch {
        // No usable stdout; the exit code still carries the result.
      }
    }
    if (resultPath) {
      try {
        writeFileSync(resultPath, line, { encoding: 'utf8', mode: 0o600 })
      } catch {
        // ignored: exit code still carries the result
      }
    }
    runtime.exit(ok ? 0 : 1)
  })
  return true
}
