/**
 * Optional, explicitly user-triggered external media tools for Lenore.
 *
 * Nothing here runs automatically — Lenore never hooks YouTube through
 * `will-download` and never bypasses DRM. When the user clicks "Download with
 * yt-dlp" (or downloads an HLS/DASH stream without a direct file), Lenore
 * looks for `yt-dlp` / `ffmpeg` on PATH and, only if found, spawns them:
 *
 * - `yt-dlp` handles YouTube and other complex sites (and merges formats).
 * - `ffmpeg` is the fallback for plain HLS (.m3u8) / DASH (.mpd) streams.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { app } from 'electron'
import { existsSync, statSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import type {
  ExternalMediaTools,
  MediaToolName,
  MediaToolSource,
  MediaToolsState,
  MediaToolStatus
} from '../shared/types'
import { debugLog } from '../shared/debug'
import { storeManager } from './store'
import {
  describeYtDlpFormat,
  formatUnavailableHint,
  formatYtDlpCommandForLog,
  isFormatUnavailableError,
  ytDlpFormatPlan
} from './ytdlpArgs'

const IS_WIN = process.platform === 'win32'

/** Cache of the last tool resolution so snapshots/UI do not re-stat constantly. */
let cachedTools: { value: ExternalMediaTools; at: number } | null = null
const TOOLS_CACHE_MS = 30_000

function executableName(base: string): string[] {
  if (IS_WIN) {
    const exts = (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
      .split(';')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
    return exts.map((ext) => `${base}${ext}`)
  }
  return [base]
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function cleanPath(raw: string): string {
  return raw.trim().replace(/^"|"$/g, '')
}

// ---------------------------------------------------------------------------
// Managed binaries (<userData>/bin), custom overrides and PATH fallback
// ---------------------------------------------------------------------------
//
// Resolution order for every yt-dlp / ffmpeg job:
//   1. the custom path chosen in Settings > Downloads (when it is valid),
//   2. Lenore's managed copy in `app.getPath('userData')/bin`,
//   3. the system PATH (fallback).
// Managed copies are installed in-app (see mediaToolInstaller.ts), so users
// never have to install anything by hand or edit PATH.

/** Folder that holds Lenore's managed yt-dlp / ffmpeg binaries. */
export function managedBinDir(): string {
  return join(app.getPath('userData'), 'bin')
}

/** File name of a managed binary (`yt-dlp.exe` on Windows, `yt-dlp` elsewhere). */
export function managedBinaryName(name: MediaToolName): string {
  return IS_WIN ? `${name}.exe` : name
}

/** Absolute path of the managed copy of `name` (it may not exist yet). */
export function managedToolFile(name: MediaToolName): string {
  return join(managedBinDir(), managedBinaryName(name))
}

/** Finds an executable by name on PATH; returns its absolute path or null. */
function findOnPath(base: string): string | null {
  const dirs = (process.env.PATH || process.env.Path || '').split(delimiter).filter(Boolean)
  const names = executableName(base)
  for (const dir of dirs) {
    for (const name of names) {
      // Only .exe/.com are spawned directly (no shell); .cmd/.bat shims would
      // need a shell, so skip them rather than risk argument injection.
      if (IS_WIN && !/\.(exe|com)$/i.test(name)) continue
      const candidate = join(dir, name)
      if (existsSync(candidate) && isFile(candidate)) return candidate
    }
  }
  return null
}

function systemToolPath(name: MediaToolName): string | null {
  return name === 'yt-dlp' ? findOnPath('yt-dlp') || findOnPath('yt-dlp_x86') : findOnPath('ffmpeg')
}

/**
 * Validates a user-configured custom path. A file path is used as-is; a
 * folder is searched for the tool's executable name. Returns the usable
 * executable path, or null when the override is unset/missing.
 */
export function validCustomToolPath(raw: string | undefined | null, name: MediaToolName): string | null {
  const cleaned = cleanPath(raw || '')
  if (!cleaned) return null
  try {
    const st = statSync(cleaned)
    if (st.isFile()) return cleaned
    if (st.isDirectory()) {
      const names = executableName(name)
      for (const candidate of names) {
        if (IS_WIN && !/\.(exe|com)$/i.test(candidate)) continue
        const full = join(cleaned, candidate)
        if (isFile(full)) return full
      }
    }
  } catch {
    // missing or unreadable: treat the override as invalid and fall through
  }
  return null
}

function customToolSetting(name: MediaToolName): string {
  const settings = storeManager.get().settings
  return cleanPath((name === 'yt-dlp' ? settings.ytDlpPath : settings.ffmpegPath) || '')
}

/** Resolves the executable a job should run, honouring custom > managed > PATH. */
export function resolveToolExecutable(
  name: MediaToolName
): { path: string | null; source: MediaToolSource | null } {
  const custom = validCustomToolPath(customToolSetting(name), name)
  if (custom) return { path: custom, source: 'custom' }
  const managed = managedToolFile(name)
  if (isFile(managed)) return { path: managed, source: 'managed' }
  const onPath = systemToolPath(name)
  if (onPath) return { path: onPath, source: 'path' }
  return { path: null, source: null }
}

/** Detects yt-dlp and ffmpeg (custom override > managed copy > PATH). Cached for 30 s unless `force`. */
export function detectExternalTools(force = false): ExternalMediaTools {
  const now = Date.now()
  if (!force && cachedTools && now - cachedTools.at < TOOLS_CACHE_MS) return { ...cachedTools.value }
  const yt = resolveToolExecutable('yt-dlp')
  const ff = resolveToolExecutable('ffmpeg')
  const value: ExternalMediaTools = {
    ytDlp: yt.path,
    ffmpeg: ff.path,
    ytDlpSource: yt.source,
    ffmpegSource: ff.source
  }
  cachedTools = { value, at: now }
  return { ...value }
}

/** Drops the cached resolution (after installs, removals or settings changes). */
export function invalidateExternalToolsCache(): void {
  cachedTools = null
  statusMemo = null
}

// ---------------------------------------------------------------------------
// Version probing (used by the status UI; results are cached per file stamp)
// ---------------------------------------------------------------------------

const versionCache = new Map<string, { key: string; version: string | null }>()

function fileStamp(path: string): string | null {
  try {
    const st = statSync(path)
    if (!st.isFile()) return null
    return `${path}|${st.size}|${Math.round(st.mtimeMs)}`
  } catch {
    return null
  }
}

/** Records a version that was just obtained elsewhere (e.g. installer verification). */
export function rememberToolVersion(exePath: string, version: string | null): void {
  if (!version) return
  const key = fileStamp(exePath)
  if (key) versionCache.set(key, { key, version })
}

/** Version already known for this exact file (path + size + mtime), else null. */
export function cachedToolVersion(path: string | null | undefined): string | null {
  if (!path) return null
  const key = fileStamp(path)
  if (!key) return null
  return versionCache.get(key)?.version ?? null
}

/** Extracts a short version token from `yt-dlp --version` / `ffmpeg -version` output. */
export function parseToolVersion(name: MediaToolName, output: string): string | null {
  const text = output || ''
  if (name === 'yt-dlp') {
    const m = text.match(/\b(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?(?:[-.][\w.]+)?)/)
    return m ? m[1] : text.trim().split(/\r?\n/)[0]?.trim().slice(0, 40) || null
  }
  // `ffmpeg version N-117714-g…` (nightly) or `ffmpeg version 8.1 …` (release).
  const m = text.match(/ffmpeg version\s+(N-\d+|[\w.]+)/i)
  return m ? m[1].slice(0, 28) : null
}

/**
 * Reads the version of an executable by running `<tool> --version` (or
 * `-version`). Cached per file stamp; `force` re-runs the probe. Never throws:
 * a tool that cannot be started reports null.
 */
export function probeToolVersion(
  name: MediaToolName,
  exePath: string,
  force = false
): Promise<string | null> {
  const key = fileStamp(exePath)
  if (!key) return Promise.resolve(null)
  const hit = versionCache.get(key)
  if (hit && !force) return Promise.resolve(hit.version)
  return new Promise<string | null>((resolve) => {
    let output = ''
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (version: string | null): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      // Only cache successful probes: a first run of a freshly written binary
      // can be slow (antivirus scan, PyInstaller unpack), and a cached null
      // would keep the version blank until the file changes.
      if (version) versionCache.set(key, { key, version })
      resolve(version)
    }
    let child: ChildProcess
    try {
      child = spawn(exePath, name === 'yt-dlp' ? ['--version'] : ['-hide_banner', '-version'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      })
    } catch {
      finish(null)
      return
    }
    timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      finish(null)
    }, 20_000)
    child.stdout?.on('data', (chunk: Buffer) => {
      if (output.length < 4096) output += chunk.toString('utf8')
    })
    child.on('error', () => finish(null))
    child.on('close', (code) => {
      finish(code === 0 ? parseToolVersion(name, output) : null)
    })
  })
}

function toolStatusSync(name: MediaToolName): MediaToolStatus {
  const customPath = customToolSetting(name)
  const customValid = validCustomToolPath(customPath, name)
  const managedPath = managedToolFile(name)
  let managedSize = 0
  try {
    const st = statSync(managedPath)
    if (st.isFile()) managedSize = st.size
  } catch {
    managedSize = 0
  }
  const managedInstalled = managedSize > 0
  const systemPath = systemToolPath(name)
  const active = resolveToolExecutable(name)
  return {
    name,
    path: active.path,
    source: active.source,
    version: cachedToolVersion(active.path),
    managed: {
      installed: managedInstalled,
      path: managedPath,
      version: managedInstalled ? cachedToolVersion(managedPath) : null,
      sizeBytes: managedSize
    },
    custom: {
      path: customPath,
      valid: Boolean(customValid),
      version: cachedToolVersion(customValid)
    },
    system: {
      path: systemPath,
      version: cachedToolVersion(systemPath)
    }
  }
}

/** Short-lived memo so frequent snapshots do not re-stat PATH every time. */
let statusMemo: { value: MediaToolsState; at: number } | null = null
const STATUS_MEMO_MS = 1_500

/**
 * Synchronous status snapshot using cached versions only (stats + version
 * cache, memoised for 1.5 s). Pass `fresh` after installs/removals/settings
 * changes to bypass the memo.
 */
export function getMediaToolsStateSync(fresh = false): MediaToolsState {
  const now = Date.now()
  if (!fresh && statusMemo && now - statusMemo.at < STATUS_MEMO_MS) return statusMemo.value
  const value: MediaToolsState = {
    binDir: managedBinDir(),
    ytDlp: toolStatusSync('yt-dlp'),
    ffmpeg: toolStatusSync('ffmpeg')
  }
  statusMemo = { value, at: now }
  return value
}

/**
 * Probes versions for every relevant executable (cached files are skipped
 * unless `force`) so `getMediaToolsStateSync()` reports them afterwards.
 */
export async function refreshMediaToolsVersions(force = false): Promise<void> {
  // Re-stat everything first so the candidate list is never from a stale memo.
  const state = getMediaToolsStateSync(true)
  const jobs: Promise<unknown>[] = []
  const seen = new Set<string>()
  for (const status of [state.ytDlp, state.ffmpeg]) {
    const paths = [
      status.managed.installed ? status.managed.path : null,
      status.custom.valid ? status.custom.path : null,
      status.system.path,
      status.path
    ].filter((p): p is string => Boolean(p))
    for (const p of new Set(paths)) {
      if (seen.has(p)) continue
      seen.add(p)
      jobs.push(probeToolVersion(status.name, p, force).catch(() => null))
    }
  }
  await Promise.all(jobs)
}

/** Refreshes cached versions (when `refresh`) and returns the current state. */
export async function getMediaToolsState(refresh = false): Promise<MediaToolsState> {
  await refreshMediaToolsVersions(refresh)
  return getMediaToolsStateSync(true)
}

function parseSize(value: string, unit: string): number {
  const n = parseFloat(value)
  if (!Number.isFinite(n)) return 0
  const u = unit.toLowerCase()
  const mult =
    u === 'kib' ? 1024
      : u === 'mib' ? 1024 ** 2
        : u === 'gib' ? 1024 ** 3
          : u === 'tib' ? 1024 ** 4
            : 1
  return Math.round(n * mult)
}

export interface ExternalHandle {
  /** Stops the external process (and its children on Windows). */
  cancel: () => void
  /** The child process, once spawned. */
  pid: () => number | null
}

function killTree(child: ChildProcess): void {
  if (!child || child.exitCode !== null) return
  try {
    if (IS_WIN && child.pid) {
      // Kill the whole tree (yt-dlp may have spawned ffmpeg).
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {
        try {
          child.kill()
        } catch {
          // ignore
        }
      })
    } else {
      child.kill('SIGTERM')
    }
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// yt-dlp
// ---------------------------------------------------------------------------

export interface YtDlpProgress {
  /** Path yt-dlp reported as the current destination, when it changes. */
  destination?: string
  /** 0-100, when known. */
  percent?: number
  /** Total bytes of the current download step, when known. */
  totalBytes?: number
  /** Bytes downloaded so far (derived from percent × totalBytes), when known. */
  receivedBytes?: number
  /** Speed in bytes/s, when reported. */
  speedBps?: number
}

export interface YtDlpResult {
  ok: boolean
  path?: string
  error?: string
  /** Exact `yt-dlp --version` output probed when the job failed. */
  version?: string | null
  /** Selector of the final attempt (e.g. `-f b`, `default selector (no -f)`). */
  failedFormat?: string | null
  /** Complete stderr of the failed attempt (also written to the main log). */
  stderr?: string
}

export interface YtDlpOptions {
  url: string
  /** Folder the final file(s) are written to. */
  outputDir: string
  ytDlpPath: string
  ffmpegPath?: string | null
  /** Extra request headers (cookie/user-agent snapshot) for the first hop only. */
  headers?: Record<string, string>
  /**
   * Node-compatible runtime offered to yt-dlp via `--js-runtimes node:<path>`
   * (defaults to Lenore's own Electron executable, run with
   * ELECTRON_RUN_AS_NODE=1). Pass null to disable.
   */
  jsRuntimePath?: string | null
  onProgress?: (progress: YtDlpProgress) => void
  onDone: (result: YtDlpResult) => void
}

const STDERR_CAPTURE_LIMIT = 256 * 1024

/**
 * Spawns yt-dlp for a single URL (no playlists) and reports progress parsed
 * from its normal stdout. Calls onDone exactly once on exit or spawn error.
 *
 * Format selection follows `ytDlpFormatPlan`:
 *  - with ffmpeg: `-f bv*+ba/b --merge-output-format mp4`
 *  - without ffmpeg: `-f b[ext=mp4]/b` (single file, nothing to merge)
 *  - on "Requested format is not available": retry with `-f b`, then once more
 *    with no `-f` at all (yt-dlp's own default selector).
 *
 * A Node runtime (Lenore's Electron binary, ELECTRON_RUN_AS_NODE=1) is passed
 * through `--js-runtimes node:<path>` so YouTube's JS challenges can be solved
 * for logged-in sessions too. Builds without `--js-runtimes` are retried once
 * without it so older custom binaries keep working.
 *
 * On failure the exact executable, its `--version`, the full CLI args (cookies
 * redacted), the failed selector and the complete stderr are written to the
 * main-process log, and version/failedFormat are returned in the result.
 */
export function startYtDlp(options: YtDlpOptions): ExternalHandle {
  const hasFfmpeg = Boolean(options.ffmpegPath)
  const plan = ytDlpFormatPlan(hasFfmpeg)
  const ffmpegDir = options.ffmpegPath ? dirname(options.ffmpegPath) : null
  const runtimePath = options.jsRuntimePath === undefined ? process.execPath : options.jsRuntimePath

  let useJsRuntime = Boolean(runtimePath)
  let current: ChildProcess | null = null
  let attemptIndex = 0
  let cancelled = false
  let settled = false
  let sawFormatUnavailable = false
  let currentArgs: string[] = []
  let currentFormat = describeYtDlpFormat(plan[0].format)

  const finish = (result: YtDlpResult): void => {
    if (settled) return
    settled = true
    options.onDone(result)
  }

  /** Logs full failure diagnostics (after probing `--version`) and finishes. */
  const failJob = (params: { error: string; stderr?: string; exitCode?: number | null }): void => {
    if (settled) return
    const args = currentArgs.slice()
    const failedFormat = currentFormat
    const stderr = (params.stderr || '').replace(/\r\n/g, '\n').trim()
    const exitLabel =
      params.exitCode === null || params.exitCode === undefined ? 'n/a' : String(params.exitCode)
    void probeToolVersion('yt-dlp', options.ytDlpPath, true)
      .catch(() => null)
      .then((version) => {
        if (cancelled) {
          finish({ ok: false, error: 'yt-dlp was stopped' })
          return
        }
        console.error(
          `[yt-dlp] job failed\n` +
            `  executable: ${options.ytDlpPath}\n` +
            `  version: ${version || 'unknown'}\n` +
            `  exit code: ${exitLabel}\n` +
            `  failed format: ${failedFormat}\n` +
            `  args: ${formatYtDlpCommandForLog(options.ytDlpPath, args)}\n` +
            `  stderr:\n${stderr || '(empty)'}`
        )
        finish({ ok: false, error: params.error, version, failedFormat, stderr })
      })
  }

  const buildArgs = (format: string | null, merge: boolean, withJsRuntime: boolean): string[] => {
    const args: string[] = [
      '--newline',
      '--no-colors',
      // A watch URL with `&list=` / `&start_radio=` must stay a single video.
      '--no-playlist',
      '--progress',
      '--no-mtime',
      '--output',
      join(options.outputDir, '%(title)s [%(id)s].%(ext)s')
    ]
    if (IS_WIN) args.push('--windows-filenames')
    // A null format omits -f entirely so yt-dlp uses its default selector.
    if (format) args.push('-f', format)
    if (merge) args.push('--merge-output-format', 'mp4')
    if (ffmpegDir) args.push('--ffmpeg-location', ffmpegDir)
    if (withJsRuntime && runtimePath) args.push('--js-runtimes', `node:${runtimePath}`)
    const headers = options.headers || {}
    const cookie = headers['Cookie'] || headers['cookie']
    if (cookie) args.push('--add-header', `Cookie: ${cookie}`)
    const ua = headers['User-Agent'] || headers['user-agent']
    if (ua) args.push('--user-agent', ua)
    const referer = headers['Referer'] || headers['referer']
    if (referer) args.push('--referer', referer)
    args.push('--', options.url)
    return args
  }

  const runAttempt = (): void => {
    const attempt = plan[attemptIndex]
    const withRuntime = useJsRuntime && Boolean(runtimePath)
    const args = buildArgs(attempt.format, attempt.merge, withRuntime)
    const label = describeYtDlpFormat(attempt.format)
    currentArgs = args
    currentFormat = label
    debugLog(
      `[yt-dlp] attempt ${attemptIndex + 1}/${plan.length}: ${label}` +
        `${attempt.merge ? ' --merge-output-format mp4' : ''}` +
        `${ffmpegDir ? ` --ffmpeg-location ${ffmpegDir}` : ' (no ffmpeg)'}` +
        `${withRuntime ? ` --js-runtimes node:${runtimePath}` : ' (no JS runtime)'}`
    )

    let child: ChildProcess
    try {
      child = spawn(options.ytDlpPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        // yt-dlp spawns `node:<runtimePath>`; this makes Lenore's Electron
        // binary behave as Node for that child (and only for it).
        env: withRuntime ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env
      })
    } catch (err) {
      const error = `yt-dlp could not start: ${err instanceof Error ? err.message : String(err)}`
      console.error(`[yt-dlp] job failed\n  executable: ${options.ytDlpPath}\n  error: ${error}`)
      finish({ ok: false, error, failedFormat: label })
      return
    }
    current = child

    let destination: string | null = null
    let finalPath: string | null = null
    let lastTotal = 0
    let stderrFull = ''
    let stderrTruncated = false
    const stdoutErrors: string[] = []

    let outBuffer = ''
    const handleLine = (raw: string): void => {
      const line = raw.trim()
      if (!line) return
      if (line.startsWith('[download] Destination:')) {
        destination = cleanPath(line.slice('[download] Destination:'.length))
        options.onProgress?.({ destination })
        return
      }
      const already = line.match(/^\[download\]\s+(.+?)\s+has already been downloaded/i)
      if (already) {
        destination = cleanPath(already[1])
        finalPath = destination
        options.onProgress?.({ destination })
        return
      }
      const merger = line.match(/^\[(?:Merger|ExtractAudio|VideoConvertor|FixupM4a|FixupStretched|FixupTimestamp)\]\s+(?:Merging formats into|Destination:)\s+(.+)$/i)
      if (merger) {
        finalPath = cleanPath(merger[1])
        return
      }
      if (line.startsWith('ERROR:')) {
        stdoutErrors.push(line)
        return
      }
      // [download]  12.3% of ~ 10.00MiB at 1.20MiB/s ETA 00:10
      const prog = line.match(
        /^\[download\]\s+([\d.]+)%\s+of\s+~?\s*([\d.]+)\s*(B|KiB|MiB|GiB|TiB|bytes?)\b(?:.*?\bat\s+([\d.]+)\s*(B|KiB|MiB|GiB|TiB)\/s)?/i
      )
      if (prog) {
        const percent = Math.max(0, Math.min(100, parseFloat(prog[1])))
        const total = parseSize(prog[2], prog[3])
        const speed = prog[4] ? parseSize(prog[4], prog[5]) : undefined
        if (total > 0) lastTotal = total
        options.onProgress?.({
          percent,
          totalBytes: lastTotal || undefined,
          receivedBytes: lastTotal > 0 ? Math.round((lastTotal * percent) / 100) : undefined,
          speedBps: speed
        })
      }
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      outBuffer += chunk.toString('utf8')
      // yt-dlp uses \r for progress even with --newline in some versions.
      const parts = outBuffer.split(/\r\n|\n|\r/)
      outBuffer = parts.pop() || ''
      for (const part of parts) handleLine(part)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      if (stderrFull.length < STDERR_CAPTURE_LIMIT) {
        const room = STDERR_CAPTURE_LIMIT - stderrFull.length
        stderrFull += text.slice(0, room)
        if (text.length > room) stderrTruncated = true
      } else if (text) {
        stderrTruncated = true
      }
    })
    child.on('error', (err) => {
      if (settled || cancelled) return
      const error = `yt-dlp could not start: ${err.message}`
      console.error(
        `[yt-dlp] job failed\n` +
          `  executable: ${options.ytDlpPath}\n` +
          `  version: unknown\n` +
          `  failed format: ${label}\n` +
          `  args: ${formatYtDlpCommandForLog(options.ytDlpPath, args)}\n` +
          `  error: ${err.message}\n` +
          `  stderr:\n${(stderrFull || '(empty)').trim()}`
      )
      finish({ ok: false, error, version: null, failedFormat: label, stderr: stderrFull })
    })
    child.on('close', (code, signal) => {
      if (settled) return
      if (cancelled) {
        finish({ ok: false, error: 'yt-dlp was stopped' })
        return
      }
      if (outBuffer.trim()) handleLine(outBuffer)
      outBuffer = ''
      const fullStderr = stderrTruncated
        ? `${stderrFull}\n...[stderr truncated at ${STDERR_CAPTURE_LIMIT} bytes]`
        : stderrFull
      if (code === 0) {
        const final = finalPath || destination
        if (final && existsSync(final)) {
          finish({ ok: true, path: final })
        } else if (final) {
          // yt-dlp exits 0 when the file "has already been downloaded" or when
          // post-processing moved it; check the folder for the reported file.
          failJob({
            error: `yt-dlp finished but the output file was not found at ${final}`,
            stderr: fullStderr,
            exitCode: code
          })
        } else {
          failJob({
            error: 'yt-dlp finished but did not report an output file',
            stderr: fullStderr,
            exitCode: code
          })
        }
        return
      }
      if (signal) {
        failJob({
          error: `yt-dlp was stopped (${signal})`,
          stderr: fullStderr,
          exitCode: null
        })
        return
      }
      // Very old yt-dlp builds do not know --js-runtimes; rerun this same
      // attempt without the runtime instead of failing with an option error.
      const runtimeUnsupported =
        withRuntime &&
        /no such option:\s*--js-runtimes|unrecognized arguments:[^\n]*--js-runtimes/i.test(stderrFull)
      if (runtimeUnsupported) {
        useJsRuntime = false
        console.warn(
          `[yt-dlp] ${label}: this yt-dlp build does not support --js-runtimes; retrying without a JS runtime (run Update yt-dlp to fix YouTube downloads)`
        )
        runAttempt()
        return
      }

      const stderrLines = fullStderr
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
      const allLines = [...stderrLines, ...stdoutErrors]
      const detail =
        allLines.filter((l) => /^ERROR:/i.test(l)).pop() || allLines[allLines.length - 1] || ''
      const formatUnavailable = isFormatUnavailableError(detail) || isFormatUnavailableError(fullStderr)
      if (formatUnavailable) sawFormatUnavailable = true

      // Automatic retries while selectors remain: `-f b`, then no `-f` at all.
      // Earlier attempts never got as far as writing a file, so there is
      // nothing to clean up before the next spawn.
      if (formatUnavailable && attemptIndex < plan.length - 1) {
        const next = plan[attemptIndex + 1]
        console.warn(`[yt-dlp] ${label} unavailable; retrying with ${describeYtDlpFormat(next.format)}`)
        attemptIndex += 1
        runAttempt()
        return
      }
      const hint = sawFormatUnavailable ? formatUnavailableHint(hasFfmpeg) : ''
      const base = `yt-dlp exited with code ${code}${detail ? `: ${detail.replace(/^ERROR:\s*/i, '').slice(0, 240)}` : ''}`
      console.warn(
        `[yt-dlp] ${label} failed with exit code ${code}` +
          `${attemptIndex + 1 < plan.length ? '' : ' (no more selectors to try)'}`
      )
      failJob({
        error: hint ? `${base} ${hint}` : base,
        stderr: fullStderr,
        exitCode: code
      })
    })
  }

  runAttempt()

  return {
    cancel: () => {
      cancelled = true
      if (current) killTree(current)
    },
    pid: () => current?.pid ?? null
  }
}

// ---------------------------------------------------------------------------
// ffmpeg (HLS / DASH remux without re-encoding)
// ---------------------------------------------------------------------------

export interface FfmpegOptions {
  url: string
  /** Base output path without extension; the tool appends .mp4 (or .ts). */
  outputBase: string
  kind: 'hls' | 'dash'
  ffmpegPath: string
  headers?: Record<string, string>
  onProgress?: (progress: { receivedBytes: number }) => void
  onDone: (result: { ok: boolean; path?: string; error?: string }) => void
}

/**
 * Remuxes an HLS/DASH stream to a local file with ffmpeg (`-c copy`, no
 * re-encode). HLS first tries an MP4 with the AAC bitstream filter and falls
 * back to a plain MPEG-TS file if that fails.
 */
export function startFfmpeg(options: FfmpegOptions): ExternalHandle {
  const attempts: { path: string; extra: string[] }[] =
    options.kind === 'hls'
      ? [
          { path: `${options.outputBase}.mp4`, extra: ['-bsf:a', 'aac_adtstoasc'] },
          { path: `${options.outputBase}.ts`, extra: [] }
        ]
      : [{ path: `${options.outputBase}.mp4`, extra: [] }]

  let attemptIndex = 0
  let current: ChildProcess | null = null
  let cancelled = false
  let settled = false
  const finish = (result: { ok: boolean; path?: string; error?: string }): void => {
    if (settled) return
    settled = true
    options.onDone(result)
  }

  const runAttempt = (): void => {
    const attempt = attempts[attemptIndex]
    const args: string[] = ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1']
    const headers = options.headers || {}
    const ua = headers['User-Agent'] || headers['user-agent']
    if (ua) args.push('-user_agent', ua)
    const headerLines: string[] = []
    const cookie = headers['Cookie'] || headers['cookie']
    if (cookie) headerLines.push(`Cookie: ${cookie}`)
    const referer = headers['Referer'] || headers['referer']
    if (referer) headerLines.push(`Referer: ${referer}`)
    if (headerLines.length > 0) args.push('-headers', `${headerLines.join('\r\n')}\r\n`)
    args.push('-i', options.url, '-c', 'copy', ...attempt.extra, attempt.path)

    let stderrTail: string[] = []
    let child: ChildProcess
    try {
      child = spawn(options.ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      finish({ ok: false, error: `ffmpeg could not start: ${err instanceof Error ? err.message : String(err)}` })
      return
    }
    current = child
    child.stdout?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r\n|\n|\r/)) {
        const m = line.match(/^total_size=(\d+)/)
        if (m) options.onProgress?.({ receivedBytes: Number(m[1]) })
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r\n|\n|\r/)) {
        const t = line.trim()
        if (t) stderrTail.push(t)
        if (stderrTail.length > 10) stderrTail = stderrTail.slice(-10)
      }
    })
    child.on('error', (err) => {
      if (cancelled) return finish({ ok: false, error: 'cancelled' })
      finish({ ok: false, error: `ffmpeg could not start: ${err.message}` })
    })
    child.on('close', (code) => {
      if (cancelled) {
        finish({ ok: false, error: 'cancelled' })
        return
      }
      let size = 0
      try {
        size = existsSync(attempt.path) ? statSync(attempt.path).size : 0
      } catch {
        size = 0
      }
      if (code === 0 && size > 0) {
        finish({ ok: true, path: attempt.path })
        return
      }
      if (attemptIndex < attempts.length - 1) {
        console.warn(`[Downloads] ffmpeg attempt failed for ${attempt.path}; trying the next container`)
        attemptIndex++
        runAttempt()
        return
      }
      const detail = stderrTail[stderrTail.length - 1] || ''
      finish({ ok: false, error: `ffmpeg exited with code ${code}${detail ? `: ${detail.slice(0, 240)}` : ''}` })
    })
  }

  runAttempt()
  return {
    cancel: () => {
      cancelled = true
      if (current) killTree(current)
    },
    pid: () => current?.pid ?? null
  }
}
