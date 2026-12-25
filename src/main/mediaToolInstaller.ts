import { app, net } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import {
  chmodSync,
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { inflateRawSync } from 'node:zlib'
import type { MediaToolName, MediaToolProgress } from '../shared/types'
import { debugLog } from '../shared/debug'
import { managedBinDir, managedToolFile, parseToolVersion } from './ytdlp'

const IS_WIN = process.platform === 'win32'
const IS_MAC = process.platform === 'darwin'

// ---------------------------------------------------------------------------
// Where each tool comes from (official release channels, no credentials)
// ---------------------------------------------------------------------------
// yt-dlp: github.com/yt-dlp/yt-dlp official release binaries.
// ffmpeg: BtbN/FFmpeg-Builds official GPL builds on GitHub for Windows/Linux
//         (the builds ffmpeg.org links to); macOS uses evermeet.cx, the macOS
//         build linked from ffmpeg.org's download page.

export interface ToolAsset {
  url: string
  /** How the downloaded file is turned into the executable. */
  kind: 'raw' | 'zip' | 'tarxz'
  /** File name inside the archive to extract (zip/tarxz only). */
  entryName?: string
  /** Rough download size, used for the "preparing" progress line. */
  approxBytes: number
  label: string
}

export function toolAsset(tool: MediaToolName): ToolAsset {
  const arch = process.arch
  if (tool === 'yt-dlp') {
    const asset = IS_WIN
      ? 'yt-dlp.exe'
      : IS_MAC
        ? 'yt-dlp_macos'
        : arch === 'arm64'
          ? 'yt-dlp_linux_aarch64'
          : 'yt-dlp_linux'
    return {
      url: `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`,
      kind: 'raw',
      approxBytes: IS_WIN ? 23_700_000 : 41_000_000,
      label: 'yt-dlp'
    }
  }
  if (IS_WIN) {
    const asset = arch === 'arm64'
      ? 'ffmpeg-master-latest-winarm64-gpl.zip'
      : 'ffmpeg-master-latest-win64-gpl.zip'
    return {
      url: `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/${asset}`,
      kind: 'zip',
      entryName: 'ffmpeg.exe',
      approxBytes: arch === 'arm64' ? 150_000_000 : 206_000_000,
      label: 'ffmpeg'
    }
  }
  if (IS_MAC) {
    return {
      url: 'https://evermeet.cx/ffmpeg/getrelease/zip',
      kind: 'zip',
      entryName: 'ffmpeg',
      approxBytes: 40_000_000,
      label: 'ffmpeg'
    }
  }
  const asset = arch === 'arm64'
    ? 'ffmpeg-master-latest-linuxarm64-gpl.tar.xz'
    : 'ffmpeg-master-latest-linux64-gpl.tar.xz'
  return {
    url: `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/${asset}`,
    kind: 'tarxz',
    entryName: 'ffmpeg',
    approxBytes: arch === 'arm64' ? 60_000_000 : 66_000_000,
    label: 'ffmpeg'
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function humanSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

function tempName(tool: MediaToolName, ext: string): string {
  return `${tool}-${Date.now()}-${randomBytes(4).toString('hex')}${ext}`
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Removes a file/folder without ever throwing (cleanup paths). */
function safeRemove(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch {
    // A still-locked temp file is retried on the next install.
  }
}

// ---------------------------------------------------------------------------
// Download with progress (Electron's network stack: honours system proxy)
// ---------------------------------------------------------------------------

const STALL_TIMEOUT_MS = 90_000

async function downloadFile(
  url: string,
  dest: string,
  onProgress: (received: number, total: number) => void
): Promise<{ received: number; total: number }> {
  const controller = new AbortController()
  let stallTimer: ReturnType<typeof setTimeout> | null = null
  const armStall = (): void => {
    if (stallTimer) clearTimeout(stallTimer)
    stallTimer = setTimeout(() => controller.abort(), STALL_TIMEOUT_MS)
  }
  const clearStall = (): void => {
    if (stallTimer) clearTimeout(stallTimer)
    stallTimer = null
  }
  armStall()
  try {
    let res: Response
    try {
      const fetchFn = typeof net?.fetch === 'function' ? net.fetch.bind(net) : fetch
      res = await fetchFn(url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': `Lenore/${app.getVersion()} media-tools` }
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(
        /abort/i.test(msg)
          ? 'The download stalled and was stopped.'
          : `Could not reach the download server (${msg}). Check your connection and try again.`
      )
    }
    if (!res.ok) {
      throw new Error(
        `The download server answered with HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ''}.`
      )
    }
    const total = Number(res.headers.get('content-length')) || 0
    if (!res.body) throw new Error('The download server sent an empty response.')
    const out = createWriteStream(dest, { flags: 'w' })
    let received = 0
    onProgress(0, total)
    // Bridge the web ReadableStream into a Node stream so pipeline() handles
    // backpressure (the Readable pulls again through `_read` after each drain)
    // and errors on the write side.
    const reader = res.body.getReader()
    let pumping = false
    let ended = false
    const source = new Readable({
      read(): void {
        if (pumping || ended) return
        pumping = true
        void (async () => {
          try {
            while (!ended) {
              const { done, value } = await reader.read()
              if (done) {
                ended = true
                source.push(null)
                break
              }
              if (value && value.byteLength > 0) {
                armStall()
                received += value.byteLength
                onProgress(received, total)
                if (!source.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))) {
                  break
                }
              }
            }
          } catch (err) {
            ended = true
            source.destroy(err instanceof Error ? err : new Error(String(err)))
          } finally {
            pumping = false
          }
        })()
      }
    })
    try {
      await pipeline(source, out, { signal: controller.signal })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(
        /abort/i.test(msg)
          ? 'The download stalled and was stopped.'
          : `The download was interrupted (${msg}).`
      )
    }
    if (total > 0 && received < total) {
      throw new Error(`The download ended early (${humanSize(received)} of ${humanSize(total)}).`)
    }
    if (received <= 0) throw new Error('The download server sent no data.')
    return { received, total: total || received }
  } finally {
    clearStall()
  }
}

// ---------------------------------------------------------------------------
// Minimal single-entry ZIP reader (no native deps; reads only the entry we need)
// ---------------------------------------------------------------------------

function extractZipEntry(archive: string, entryName: string, outFile: string): void {
  const fd = openSync(archive, 'r')
  const readAt = (position: number, length: number): Buffer => {
    const buf = Buffer.alloc(length)
    let offset = 0
    while (offset < length) {
      const n = readSync(fd, buf, offset, length - offset, position + offset)
      if (n <= 0) break
      offset += n
    }
    return offset === length ? buf : buf.subarray(0, offset)
  }
  try {
    const size = statSync(archive).size
    const tailLen = Math.min(size, 65_557 + 22)
    const tailStart = size - tailLen
    const tail = readAt(tailStart, tailLen)
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd < 0) throw new Error('The downloaded archive is not a valid ZIP file.')
    const entryCount = tail.readUInt16LE(eocd + 10)
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOffset = tail.readUInt32LE(eocd + 16)
    if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new Error('This archive uses an unsupported ZIP64 layout.')
    }
    if (cdOffset + cdSize > size) throw new Error('The downloaded archive is truncated.')
    const cd = readAt(cdOffset, cdSize)
    const wanted = entryName.toLowerCase()
    let pos = 0
    let found: { method: number; compSize: number; uncompSize: number; localOffset: number } | null = null
    for (let i = 0; i < entryCount && pos + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(pos) !== 0x02014b50) break
      const method = cd.readUInt16LE(pos + 10)
      const compSize = cd.readUInt32LE(pos + 20)
      const uncompSize = cd.readUInt32LE(pos + 24)
      const nameLen = cd.readUInt16LE(pos + 28)
      const extraLen = cd.readUInt16LE(pos + 30)
      const commentLen = cd.readUInt16LE(pos + 32)
      const localOffset = cd.readUInt32LE(pos + 42)
      const name = cd.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
      if (basename(name).toLowerCase() === wanted && !name.endsWith('/')) {
        found = { method, compSize, uncompSize, localOffset }
        break
      }
      pos += 46 + nameLen + extraLen + commentLen
    }
    if (!found) throw new Error(`The archive did not contain ${entryName}.`)
    if (found.compSize === 0xffffffff || found.localOffset === 0xffffffff) {
      throw new Error('This archive uses an unsupported ZIP64 layout.')
    }
    if (found.compSize > 1_500_000_000) throw new Error('The archive entry is unexpectedly large.')
    const local = readAt(found.localOffset, 30)
    if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) {
      throw new Error('The downloaded archive is damaged (bad local header).')
    }
    const localNameLen = local.readUInt16LE(26)
    const localExtraLen = local.readUInt16LE(28)
    const dataStart = found.localOffset + 30 + localNameLen + localExtraLen
    if (dataStart + found.compSize > size) throw new Error('The downloaded archive is truncated.')
    const compressed = readAt(dataStart, found.compSize)
    let data: Buffer
    if (found.method === 0) {
      data = compressed
    } else if (found.method === 8) {
      data = inflateRawSync(compressed)
    } else {
      throw new Error(`Unsupported ZIP compression method (${found.method}).`)
    }
    if (data.length === 0) throw new Error(`The archive entry ${entryName} was empty.`)
    writeFileSync(outFile, data)
  } finally {
    closeSync(fd)
  }
}

// ---------------------------------------------------------------------------
// TAR.XZ extraction (Linux): the system tar is always present and handles xz.
// ---------------------------------------------------------------------------

function runTar(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('tar', args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (c) => {
      if (stdout.length < 1_000_000) stdout += c.toString('utf8')
    })
    child.stderr?.on('data', (c) => {
      if (stderr.length < 8192) stderr += c.toString('utf8')
    })
    child.on('error', (err) => reject(new Error(`Could not run tar: ${err.message}`)))
    child.on('close', (code) => {
      if (code === 0) resolve(stdout)
      else reject(new Error(`tar failed (code ${code})${stderr.trim() ? `: ${stderr.trim().slice(0, 200)}` : ''}`))
    })
  })
}

async function extractTarXzEntry(archive: string, entryName: string, outFile: string, workDir: string): Promise<void> {
  const listing = await runTar(['-tJf', archive], workDir)
  const entry = listing
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => basename(l) === entryName && !l.endsWith('/'))
  if (!entry) throw new Error(`The archive did not contain ${entryName}.`)
  const outDir = join(workDir, 'extract')
  mkdirSync(outDir, { recursive: true })
  await runTar(['-xJf', archive, '-C', outDir, entry], workDir)
  const extracted = join(outDir, entry)
  if (!existsSync(extracted)) throw new Error(`Could not extract ${entryName} from the archive.`)
  renameSync(extracted, outFile)
}

// ---------------------------------------------------------------------------
// Verification: the staged executable must run and print its version.
// ---------------------------------------------------------------------------

function verifyStagedBinary(tool: MediaToolName, file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!IS_WIN) {
      try {
        chmodSync(file, 0o755)
      } catch {
        // best effort; exec will report EACCES below
      }
    }
    let child: ChildProcess
    try {
      child = spawn(file, tool === 'yt-dlp' ? ['--version'] : ['-hide_banner', '-version'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (err) {
      reject(new Error(`The downloaded ${tool} could not be started: ${err instanceof Error ? err.message : String(err)}`))
      return
    }
    let output = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try {
        child.kill()
      } catch {
        // ignore
      }
      reject(new Error(`The downloaded ${tool} did not respond when started.`))
    }, 25_000)
    child.stdout?.on('data', (c: Buffer) => {
      if (output.length < 8192) output += c.toString('utf8')
    })
    child.stderr?.on('data', (c: Buffer) => {
      if (stderr.length < 2048) stderr += c.toString('utf8')
    })
    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new Error(`The downloaded ${tool} could not be started: ${err.message}`))
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const version = code === 0 ? parseToolVersion(tool, output) : null
      if (version) resolve(version)
      else {
        const detail = (stderr || output).trim().split(/\r?\n/)[0]?.slice(0, 160) || ''
        reject(new Error(`The downloaded ${tool} failed verification${detail ? `: ${detail}` : ''}.`))
      }
    })
  })
}

// ---------------------------------------------------------------------------
// Install / update
// ---------------------------------------------------------------------------

export interface InstallResult {
  tool: MediaToolName
  path: string
  version: string
  source: string
}

const jobs = new Set<MediaToolName>()

export function isMediaToolJobRunning(tool: MediaToolName): boolean {
  return jobs.has(tool)
}

/**
 * Downloads the latest official build of `tool`, stages it under
 * `<userData>/bin/.tmp`, verifies it runs, then swaps it into
 * `<userData>/bin/<tool>[.exe]` with an atomic rename. No admin rights and
 * nothing outside userData is touched.
 */
export async function installMediaToolBinary(
  tool: MediaToolName,
  onProgress: (progress: Omit<MediaToolProgress, 'updatedAt'>) => void
): Promise<InstallResult> {
  if (jobs.has(tool)) throw new Error(`${tool} is already being installed.`)
  jobs.add(tool)
  const binDir = managedBinDir()
  const tmpDir = join(binDir, '.tmp')
  const finalPath = managedToolFile(tool)
  const asset = toolAsset(tool)
  const archivePath = join(tmpDir, tempName(tool, asset.kind === 'raw' ? '.download' : asset.kind === 'zip' ? '.zip' : '.tar.xz'))
  const stagedPath = join(tmpDir, tempName(tool, IS_WIN ? '.exe' : '.bin'))
  let lastEmit = 0
  let lastPhase = ''
  const emit = (
    phase: MediaToolProgress['phase'],
    percent: number,
    receivedBytes: number,
    totalBytes: number,
    message: string,
    error?: string
  ): void => {
    lastPhase = phase
    onProgress({ tool, phase, percent, receivedBytes, totalBytes, message, error })
  }
  const emitThrottled = (
    phase: MediaToolProgress['phase'],
    percent: number,
    receivedBytes: number,
    totalBytes: number,
    message: string
  ): void => {
    const now = Date.now()
    if (now - lastEmit < 120) return
    lastEmit = now
    emit(phase, percent, receivedBytes, totalBytes, message)
  }

  try {
    mkdirSync(tmpDir, { recursive: true })
    // Old leftovers from crashed installs (best effort, only our own names).
    try {
      for (const f of readdirSync(tmpDir)) {
        const full = join(tmpDir, f)
        try {
          if (Date.now() - statSync(full).mtimeMs > 24 * 60 * 60 * 1000) safeRemove(full)
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }

    const action = existsSync(finalPath) ? 'Updating' : 'Installing'
    emit('preparing', 0, 0, 0, `${action} ${asset.label}…`)
    debugLog(`[MediaTools] ${action} ${tool} from ${asset.url}`)

    const { received, total } = await downloadFile(asset.url, archivePath, (rec, tot) => {
      const pct = tot > 0 ? Math.min(100, Math.round((rec / tot) * 1000) / 10) : -1
      const sizeLine = tot > 0 ? `${humanSize(rec)} of ${humanSize(tot)}` : humanSize(rec)
      emitThrottled('downloading', pct, rec, tot, `Downloading ${asset.label}… ${sizeLine}`)
    })
    const archiveBytes = received
    const archiveTotal = total
    emit('downloading', 100, archiveBytes, archiveTotal, `Downloaded ${asset.label} (${humanSize(archiveBytes)})`)

    if (asset.kind === 'raw') {
      renameSync(archivePath, stagedPath)
    } else if (asset.kind === 'zip') {
      emit('extracting', -1, archiveBytes, archiveTotal, `Extracting ${asset.entryName || tool}…`)
      // Yield once so the "Extracting…" progress paints before the sync inflate.
      await delay(30)
      extractZipEntry(archivePath, asset.entryName || (IS_WIN ? `${tool}.exe` : tool), stagedPath)
      safeRemove(archivePath)
    } else {
      emit('extracting', -1, archiveBytes, archiveTotal, `Extracting ${asset.entryName || tool}…`)
      await extractTarXzEntry(archivePath, asset.entryName || tool, stagedPath, tmpDir)
      safeRemove(archivePath)
    }

    emit('verifying', -1, archiveBytes, archiveTotal, `Verifying ${asset.label}…`)
    const version = await verifyStagedBinary(tool, stagedPath)
    emit('verifying', -1, archiveBytes, archiveTotal, `${asset.label} ${version} verified`)

    // Atomic swap inside userData/bin (same volume as the temp file).
    try {
      renameSync(stagedPath, finalPath)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/EBUSY|EPERM|EACCES/i.test(msg)) {
        throw new Error(
          `${asset.label} is currently in use (a download is running). Stop it and try again.`
        )
      }
      throw new Error(`Could not place ${asset.label} in ${binDir}: ${msg}`)
    }
    // yt-dlp leaves a `.old` copy behind after a self-update; clean it up.
    if (tool === 'yt-dlp') safeRemove(`${finalPath}.old`)

    let size = archiveBytes
    try {
      size = statSync(finalPath).size
    } catch {
      // keep archive size
    }
    emit('done', 100, size, size, `${asset.label} ${version} ${action === 'Updating' ? 'updated' : 'installed'}`)
    debugLog(`[MediaTools] ${tool} ${version} ready at ${finalPath} (${size} bytes)`)
    return { tool, path: finalPath, version, source: asset.url }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.warn(`[MediaTools] ${tool} install failed: ${message}`)
    safeRemove(archivePath)
    safeRemove(stagedPath)
    emit('error', 0, 0, 0, `Could not install ${asset.label}`, message)
    throw new Error(message)
  } finally {
    jobs.delete(tool)
    // Never leave a stray empty .tmp from an aborted run.
    if (lastPhase === 'done' || lastPhase === 'error') {
      try {
        if (readdirSync(tmpDir).length === 0) rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        // ignore
      }
    }
  }
}

/** Deletes the Lenore-managed copy of `tool` (custom overrides and PATH are untouched). */
export function removeManagedToolBinary(tool: MediaToolName): void {
  if (jobs.has(tool)) throw new Error(`${tool} is being installed right now. Wait for it to finish.`)
  const file = managedToolFile(tool)
  try {
    rmSync(file, { force: true })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/EBUSY|EPERM|EACCES/i.test(msg)) {
      throw new Error(`${tool} is currently in use (a download is running). Stop it and try again.`)
    }
    throw new Error(`Could not remove ${tool}: ${msg}`)
  }
}
