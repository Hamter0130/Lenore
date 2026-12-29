import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { TestControlHandlers, TestSupport } from './testSupportContract'
import type { VaultFs } from './vault/store'

/**
 * TEST-BUILD-ONLY module. Selected by electron.vite.config.ts only when the
 * build is started with LENORE_TEST_BUILD=1; never bundled into production
 * builds. scripts/check-production-build.mjs scans production output for the
 * markers below and fails the build if any of them appear.
 */
export const TEST_BUILD_MARKERS = [
  '__LENORE_E2E_HOOKS__',
  '__LENORE_E2E_TEST_CERT__',
  'LENORE_E2E_AUTO_LOCK_MS',
  'LENORE_E2E_CLIPBOARD_CLEAR_MS',
  'LENORE_E2E_IMPORT_PATH',
  'LENORE_E2E_EXPORT_PATH',
  'LENORE_E2E_VAULT_FAULT',
  'LENORE_E2E_POWER_CONTROL',
  'LENORE_E2E_CSV_IMPORT_PATH',
  'LENORE_E2E_DRM_HOSTS'
] as const

export const isTestBuild: TestSupport['isTestBuild'] = true

const TEST_CERT_HOSTS_ENV = 'LENORE_TEST_CERT_HOSTS'

export const installTestHooks: TestSupport['installTestHooks'] = () => {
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

function positiveIntFromEnv(name: string): number | undefined {
  const raw = process.env[name]
  if (!raw) return undefined
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return undefined
  return Math.floor(value)
}

export const vaultTimingOverrides: TestSupport['vaultTimingOverrides'] = () => {
  // Real-app tests need inactivity auto-lock and clipboard clear to happen
  // within seconds; production ignores these variables entirely.
  return {
    autoLockMs: positiveIntFromEnv(TEST_BUILD_MARKERS[2]),
    clipboardClearMs: positiveIntFromEnv(TEST_BUILD_MARKERS[3])
  }
}

export const pickImportPathOverride: TestSupport['pickImportPathOverride'] = () => {
  const value = process.env[TEST_BUILD_MARKERS[4]]
  return value && value.trim().length > 0 ? value : null
}

export const pickExportPathOverride: TestSupport['pickExportPathOverride'] = (
  suggestedName: string
): string | null => {
  const value = process.env[TEST_BUILD_MARKERS[5]]
  if (!value || value.trim().length === 0) return null
  try {
    if (statSync(value).isDirectory() || value.endsWith('/') || value.endsWith('\\')) {
      return join(value, suggestedName)
    }
  } catch {
    // Not an existing directory: treat the value as the target file path.
  }
  return value
}

export const drmExtraSiteHosts: TestSupport['drmExtraSiteHosts'] = () => {
  // Test-only: lets E2E scenarios stand in fake HTTPS hosts for real DRM
  // sites. Entries are "host" or "host=Name"; production always returns [].
  const raw = process.env[TEST_BUILD_MARKERS[9]]
  if (!raw) return []
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [host, name] = entry.split('=')
      const h = (host || '').trim().toLowerCase()
      const n = (name || '').trim() || h
      return h ? { host: h, name: n } : null
    })
    .filter((x): x is { host: string; name: string } => x !== null)
}

export const pickCsvPathOverride: TestSupport['pickCsvPathOverride'] = () => {
  const value = process.env[TEST_BUILD_MARKERS[8]]
  return value && value.trim().length > 0 ? value : null
}

// --- Power-event control channel (appended JSON lines in a control file) ----
//
// Electron's Windows main process does not keep a piped stdin open, so the
// launcher appends JSON control lines to a temp file named by the env var and
// this test-only channel polls it. Production never evaluates this module.

let controlHandlers: TestControlHandlers | null = null
let controlAttached = false

function dispatchControlLine(line: string): void {
  try {
    const msg = JSON.parse(line) as { cmd?: unknown; event?: unknown }
    if (msg.cmd !== 'power') return
    if (msg.event === 'lock-screen') controlHandlers?.lockScreen()
    else if (msg.event === 'suspend') controlHandlers?.suspend()
    else if (msg.event === 'shutdown') controlHandlers?.shutdown()
  } catch {
    // Ignore malformed test control lines.
  }
}

function attachControlChannel(): void {
  if (controlAttached) return
  controlAttached = true
  const controlPath = process.env[TEST_BUILD_MARKERS[7]]
  if (!controlPath || controlPath === '1') return
  let offset = 0
  const timer = setInterval(() => {
    let content: string
    try {
      content = readFileSync(controlPath, 'utf8')
    } catch {
      return
    }
    if (content.length < offset) offset = 0
    if (content.length === offset) return
    const chunk = content.slice(offset)
    const lastNewline = chunk.lastIndexOf('\n')
    if (lastNewline < 0) return
    offset += lastNewline + 1
    for (const line of chunk.slice(0, lastNewline).split('\n')) {
      if (line.trim()) dispatchControlLine(line.trim())
    }
  }, 35)
  timer.unref?.()
  // Marker used by the production-build scanner; never present in production.
  ;(globalThis as unknown as Record<string, unknown>)[TEST_BUILD_MARKERS[7]] = true
}

export const registerTestControl: TestSupport['registerTestControl'] = (handlers) => {
  controlHandlers = handlers
  attachControlChannel()
}

// --- Vault filesystem fault / crash injection --------------------------------

interface FaultConfig {
  operation: string
  argIndex?: number
  argIncludes?: string
  when?: 'before' | 'after'
}

function readFaultConfigs(): FaultConfig[] {
  const raw = process.env[TEST_BUILD_MARKERS[6]]
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as FaultConfig | FaultConfig[]
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return list.filter(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        typeof entry.operation === 'string' &&
        (entry.when === undefined || entry.when === 'before' || entry.when === 'after')
    )
  } catch {
    return []
  }
}

function argMatches(args: unknown[], config: FaultConfig): boolean {
  if (!config.argIncludes) return true
  const needle = config.argIncludes
  if (typeof config.argIndex === 'number') {
    const value = args[config.argIndex]
    return typeof value === 'string' && value.includes(needle)
  }
  return args.some((value) => typeof value === 'string' && value.includes(needle))
}

function crashProcess(): never {
  // Hard-kill the main process exactly at the configured filesystem step so
  // no further cleanup, flush or handler can run.
  try {
    process.kill(process.pid, 'SIGKILL')
  } catch {
    // Fall through to the blocking exit below.
  }
  try {
    const sab = new SharedArrayBuffer(4)
    Atomics.wait(new Int32Array(sab), 0, 0, 2000)
  } catch {
    // ignore
  }
  process.exit(137)
  throw new Error('unreachable')
}

const VAULT_FS_METHODS = [
  'ensureDir',
  'pathExists',
  'readFileBounded',
  'copyFile',
  'writeFile',
  'fsyncFile',
  'rename',
  'fsyncDir',
  'unlink'
] as const

export const wrapVaultFs: TestSupport['wrapVaultFs'] = (fs: VaultFs): VaultFs => {
  const configs = readFaultConfigs()
  if (configs.length === 0) return fs
  const wrapped = {} as Record<string, (...args: unknown[]) => Promise<unknown>>
  for (const name of VAULT_FS_METHODS) {
    const original = fs[name] as (...args: unknown[]) => Promise<unknown>
    wrapped[name] = async (...args: unknown[]) => {
      const before = configs.find(
        (config) =>
          config.operation === name &&
          (config.when ?? 'before') === 'before' &&
          argMatches(args, config)
      )
      if (before) crashProcess()
      const result = await original.apply(fs, args)
      const after = configs.find(
        (config) =>
          config.operation === name && config.when === 'after' && argMatches(args, config)
      )
      if (after) crashProcess()
      return result
    }
  }
  return wrapped as unknown as VaultFs
}
