// Shared download-list helpers and handoff UI wiring (no Electron needed).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  capDownloadsKeepingHandedOff,
  handedOffEngineLabel,
  handedOffLabel
} from '../src/shared/downloads.ts'
import { IPC_ROLE_POLICIES } from '../src/main/ipcPolicies.ts'
import { DownloadSpeedMeter } from '../src/main/downloadSpeed.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

test('LENORE_DEBUG_DOWNLOADS gates accelerator diagnostics separately from LENORE_DEBUG', async () => {
  const { isDownloadDebugEnabled } = await import('../src/shared/debug.ts')
  const prevDownloads = process.env.LENORE_DEBUG_DOWNLOADS
  const prevDebug = process.env.LENORE_DEBUG
  try {
    delete process.env.LENORE_DEBUG_DOWNLOADS
    process.env.LENORE_DEBUG = '1'
    assert.equal(isDownloadDebugEnabled(), false, 'LENORE_DEBUG does not enable download diagnostics')
    for (const value of ['1', 'true', 'yes', 'on', ' TRUE ']) {
      process.env.LENORE_DEBUG_DOWNLOADS = value
      assert.equal(isDownloadDebugEnabled(), true, value)
    }
    process.env.LENORE_DEBUG_DOWNLOADS = '0'
    assert.equal(isDownloadDebugEnabled(), false)
    delete process.env.LENORE_DEBUG_DOWNLOADS
    process.env.LENORE_DEBUG = '0'
    assert.equal(isDownloadDebugEnabled(), false)
  } finally {
    if (prevDownloads === undefined) delete process.env.LENORE_DEBUG_DOWNLOADS
    else process.env.LENORE_DEBUG_DOWNLOADS = prevDownloads
    if (prevDebug === undefined) delete process.env.LENORE_DEBUG
    else process.env.LENORE_DEBUG = prevDebug
  }
})

test('download accelerator diagnostics cover accept/skip reason, probes, segments and throughput', () => {
  const engine = read('src/main/browserEngine.ts')
  const downloader = read('src/main/downloader.ts')
  const debug = read('src/shared/debug.ts')
  const probeStart = downloader.indexOf('export async function probeDownload(')
  const probeEnd = downloader.indexOf('// Segmented task', probeStart)
  assert.ok(probeStart > 0 && probeEnd > probeStart, 'probeDownload section exists')
  const probe = downloader.slice(probeStart, probeEnd)
  // Probe is a ranged GET (never HEAD) and records the raw Accept-Ranges header.
  assert.match(probe, /requestFollowing\(url, \{/)
  assert.doesNotMatch(probe, /'HEAD'|method:\s*'HEAD'/)
  assert.match(probe, /probeHeaders\['Range'\] = 'bytes=0-0'/)
  assert.match(probe, /probeHeaders\['Accept-Encoding'\] = 'identity'/)
  assert.match(probe, /acceptRangesHeader/)
  // Skip decisions log an exact reason before falling back to the DownloadItem path.
  assert.match(engine, /reissued-accelerator-skip/)
  assert.match(engine, /const reason = !probe\.supported\s*\?\s*probe\.reason/)
  assert.match(engine, /logAcceleratorDiagnostic\(\s*'accepted',\s*'will-download'/)
  assert.match(engine, /logAcceleratorDiagnostic\('skipped', 'will-download', skipReason/)
  // Segmented task logs start, periodic active-segment progress and final throughput.
  assert.match(downloader, /\[DownloadDiag\] segmented start host=/)
  assert.match(downloader, /\[DownloadDiag\] segmented progress host=.*activeSegments=/)
  assert.match(downloader, /\[DownloadDiag\] segmented completed host=.*throughput=/)
  assert.match(debug, /LENORE_DEBUG_DOWNLOADS/)
  assert.match(debug, /export function downloadDebugLog/)
})

test('download accelerator defaults to 8 connections everywhere', () => {
  const store = read('src/main/store.ts')
  const engine = read('src/main/browserEngine.ts')
  const downloader = read('src/main/downloader.ts')
  const settings = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(store, /downloadConcurrency: 8,/)
  const clampStart = engine.indexOf('private clampDownloadConcurrency(')
  const clampEnd = engine.indexOf('\n  }', clampStart)
  assert.ok(clampStart > 0 && clampEnd > clampStart, 'clampDownloadConcurrency exists')
  const clamp = engine.slice(clampStart, clampEnd)
  assert.match(clamp, /if \(!Number\.isFinite\(n\) \|\| n <= 0\) return 8/)
  assert.match(clamp, /Math\.max\(1, Math\.min\(8, n\)\)/)
  assert.match(settings, /Math\.round\(Number\(settings\.downloadConcurrency\) \|\| 8\)/)
  assert.match(settings, /new Set\(\[4, 6, 8, concurrency\]\)/)
  assert.match(downloader, /Math\.round\(options\.concurrency \|\| 8\) \|\| 8/)
  assert.match(downloader, /Math\.round\(concurrency \|\| 8\) \|\| 8/)
  assert.doesNotMatch(store, /downloadConcurrency: 6,/)
  assert.doesNotMatch(settings, /settings\.downloadConcurrency\) \|\| 6\)/)
})

test('reissue markers suppress handoff but let handoff-timeout reissues use the accelerator', () => {
  const engine = read('src/main/browserEngine.ts')
  const start = engine.indexOf('private handleWillDownload(')
  const end = engine.indexOf('private recordHandedOffDownload(', start)
  assert.ok(start > 0 && end > start, 'handleWillDownload section exists')
  const section = engine.slice(start, end)
  // Marker carries both the handoff loop guard and the accelerator-skip flag.
  assert.match(
    engine,
    /private reissueMarkers = new WeakMap<\s*Session,\s*Map<string, \{ at: number; skipAccelerator: boolean \}>\s*>\(\)/
  )
  // Default reissue (fallback/retry/media) still skips both handoff and accelerator.
  assert.match(
    engine,
    /private reissueViaDownloadItem\(\s*ses: Session,\s*url: string,\s*options: \{ skipAccelerator\?: boolean \} = \{\}\s*\): boolean/
  )
  assert.match(engine, /const skipAccelerator = options\.skipAccelerator !== false/)
  assert.match(engine, /map\.set\(url, \{ at: Date\.now\(\), skipAccelerator \}\)/)
  // Consume returns both flags and treats expired markers as absent.
  assert.match(
    engine,
    /private consumeReissueMarker\(\s*ses: Session,\s*url: string\s*\): \{ reissued: boolean; skipAccelerator: boolean \}/
  )
  assert.match(engine, /if \(Date\.now\(\) - marker\.at >= 60_000\) return \{ reissued: false, skipAccelerator: false \}/)
  assert.match(engine, /return \{ reissued: true, skipAccelerator: marker\.skipAccelerator \}/)
  // Handoff still skips reissued downloads (no extension loop) but triage does not.
  assert.match(section, /const reissuedDownload = reissue\.reissued/)
  assert.match(section, /const skipAcceleratorForReissue = reissue\.skipAccelerator/)
  assert.match(section, /!reissuedDownload && isHandoffEligibleUrl\(url\)/)
  assert.match(section, /reissued: reissuedDownload/)
  assert.match(section, /skipAcceleratorForReissue \? 'reissued-accelerator-skip' : ''/)
  const skipBlock = section.slice(section.indexOf('const skipEngine'), section.indexOf('void this.tryInterceptWithEngine'))
  assert.match(skipBlock, /skipAcceleratorForReissue/)
  assert.doesNotMatch(skipBlock, /reissuedDownload/)
  // The unclaimed handoff timeout reissues into the accelerator-enabled path.
  assert.match(section, /reissueViaDownloadItem\(ses, url, \{ skipAccelerator: false \}\)/)
})

test('segmented downloads use stream backpressure instead of stop-and-wait chunk writes', () => {
  const downloader = read('src/main/downloader.ts')
  const start = downloader.indexOf('private fetchSegmentOnce(')
  const end = downloader.indexOf('\n  private fail(', start)
  assert.ok(start > 0 && end > start, 'fetchSegmentOnce exists')
  const fetchOnce = downloader.slice(start, end)
  // Chunks are queued without waiting for the previous write callback.
  assert.match(fetchOnce, /let pendingWrites = 0/)
  assert.match(fetchOnce, /let inFlightBytes = 0/)
  assert.match(fetchOnce, /let waitingDrain = false/)
  assert.doesNotMatch(fetchOnce, /let writing = false/)
  assert.doesNotMatch(fetchOnce, /writing = true/)
  assert.match(fetchOnce, /const remaining = length - seg\.done - inFlightBytes/)
  // Pause only when write() reports backpressure; resume on 'drain'.
  assert.match(fetchOnce, /attemptWriter\?\.on\('drain', onDrain\)/)
  assert.match(fetchOnce, /attemptWriter\?\.removeListener\('drain', onDrain\)/)
  assert.match(fetchOnce, /const ok = writer\.write\(slice, onWritten\)/)
  assert.match(fetchOnce, /if \(!ok && !waitingDrain\) \{\s*waitingDrain = true\s*res\.pause\(\)\s*\}/)
  assert.match(fetchOnce, /waitingDrain = false[\s\S]{0,120}res\.resume\(\)/)
  // Completion still waits for queued writes before settling 'end'.
  assert.match(fetchOnce, /if \(pendingWrites === 0\) finish\(\)/)
  assert.match(fetchOnce, /if \(endSeen && pendingWrites === 0\) \{/)
  // Append-only part files and epoch/attempt teardown remain intact.
  assert.match(downloader, /createWriteStream\(this\.segmentFile\(seg\.index\), \{ flags: 'a' \}\)/)
  assert.match(fetchOnce, /if \(!att\.active \|\| !this\.isRunActive\(runId\)\)/)
  assert.match(fetchOnce, /!att\.active \|\| !this\.isRunActive\(runId\) \|\| att\.writer !== writer/)
  assert.match(downloader, /seg\.done = this\.partSize\(seg\)/)
})

test('DownloadSpeedMeter derives live KB/s and MB/s from DownloadItem progress samples', () => {
  const meter = new DownloadSpeedMeter({ smoothing: 0.5 })
  meter.reset(0, 0)
  assert.equal(meter.sample(0, 1000), 0, 'no bytes yet is 0 B/s')
  assert.equal(meter.sample(102400, 2000), 102400, '100 KB over 1 s is 102400 B/s')
  assert.equal(meter.sample(512000, 3000), 256000, 'smoothed with the next 400 KB sample')
  assert.equal(meter.sample(512000, 3000), 256000, 'zero elapsed time keeps the last speed')
  assert.equal(meter.sample(1572864, 4000), 658432, 'smooths the next 1 MB sample')
  assert.ok(meter.sample(3670016, 5000) > 1024 * 1024, 'multi-MB/s stays in MB/s range')
  // Pausing clears the window; the first sample after resume starts a fresh baseline.
  meter.pause()
  assert.equal(meter.sample(5000000, 6000), 0)
  assert.equal(meter.sample(5102400, 7000), 102400)
  // A shrinking byte count (reissue/truncation) resets instead of going negative.
  assert.equal(meter.sample(1000, 8000), 0)
  assert.equal(meter.sample(2048, 9000), 1048)
  // Bad inputs never produce NaN.
  const safe = new DownloadSpeedMeter()
  safe.reset(Number.NaN, Number.NaN)
  assert.ok(Number.isFinite(safe.sample(Number.NaN, 1000)))
  assert.ok(Number.isFinite(safe.sample(1024, Number.NaN)))
})

test('browser DownloadItem progress feeds speedBps and the Downloads popup displays it', () => {
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /import { DownloadSpeedMeter } from '\.\/downloadSpeed'/)
  const updatedStart = engine.indexOf("item.on('updated'")
  const updatedEnd = engine.indexOf("item.once('done'", updatedStart)
  assert.ok(updatedStart > 0 && updatedEnd > updatedStart, 'runDownloadItem updated/done listeners exist')
  const progressHandler = engine.slice(updatedStart, updatedEnd)
  assert.match(progressHandler, /entry\.speedBps = speedMeter\.sample\(receivedBytes, now\)/)
  assert.match(progressHandler, /speedMeter\.reset\(receivedBytes, now\)/)
  assert.match(progressHandler, /speedMeter\.pause\(\)/)
  // Re-issued/resumed downloads go through the same browser path.
  const handoffStart = engine.indexOf('private handleWillDownload(')
  const handoffEnd = engine.indexOf('private recordHandedOffDownload(', handoffStart)
  const handoffSection = engine.slice(handoffStart, handoffEnd)
  assert.match(handoffSection, /const reissue = this\.consumeReissueMarker\(ses, url\)/)
  assert.match(handoffSection, /const reissuedDownload = reissue\.reissued/)
  assert.match(handoffSection, /const skipAcceleratorForReissue = reissue\.skipAccelerator/)
  assert.match(handoffSection, /skipEngine[\s\S]{0,160}skipAcceleratorForReissue/)
  assert.match(handoffSection, /reissueViaDownloadItem\(ses, url, \{ skipAccelerator: false \}\)/)
  const popover = read('src/renderer/src/components/DownloadsPopover.tsx')
  assert.match(popover, /d\.state === 'progressing' && d\.speedBps && d\.speedBps > 0/)
  assert.match(popover, /metaParts\.push\(`\$\{formatBytes\(d\.speedBps\)\}\/s`\)/)
  const settings = read('src/renderer/src/components/SettingsModal.tsx')
  assert.match(settings, /d\.state === 'progressing' && d\.speedBps && d\.speedBps > 0/)
  assert.match(settings, /metaParts\.push\(`\$\{formatBytes\(d\.speedBps\)\}\/s`\)/)
})

test('handoff cancels before any Save As prompt or built-in entry and claims never start Lenore', () => {
  const engine = read('src/main/browserEngine.ts')
  const start = engine.indexOf('private handleWillDownload(')
  const end = engine.indexOf('private recordHandedOffDownload(', start)
  assert.ok(start > 0 && end > start, 'handleWillDownload section exists')
  const section = engine.slice(start, end)
  // Save As is not allowed to bypass the extension claim window.
  assert.doesNotMatch(section, /store\.settings\.askWhereToSave/)
  assert.match(section, /shouldOfferDownloadHandoff\(\{/)
  assert.match(section, /this\.extensionsWithDownloadsPermission\(ses\)/)
  // The browser item is cancelled synchronously before the claim window:
  // Electron opens its default Save As dialog for any item without a save
  // path, and a buffered tiny download can finish during the claim window.
  const handoffStart = section.indexOf('const handoffFilename =')
  const handoffEnd = section.indexOf('startLenoreDownload()', handoffStart)
  assert.ok(handoffStart > 0 && handoffEnd > handoffStart, 'handoff block exists before Lenore fallback')
  const handoffBlock = section.slice(handoffStart, handoffEnd)
  assert.doesNotMatch(handoffBlock, /assignDownloadTarget\(|setSaveDialogOptions\(|setSavePath\(/)
  assert.doesNotMatch(handoffBlock, /createDownloadStagingDir\(|cleanupHandoffScratch\(|item\.pause\(\)/)
  const cancelAt = handoffBlock.indexOf('item.cancel()')
  const beginAt = handoffBlock.indexOf('this.downloadHandoff.begin(')
  assert.ok(cancelAt > 0 && beginAt > cancelAt, 'handoff cancels the item before starting the claim window')
  assert.doesNotMatch(handoffBlock.slice(0, cancelAt), /\bawait\b/)
  // A claim records only the handed-off placeholder: no Save As prompt and
  // no second (built-in) download is started.
  const claim = section.slice(section.indexOf('onClaim:'), section.indexOf('onResume:'))
  assert.match(claim, /recordHandedOffDownload\(\{/)
  assert.doesNotMatch(claim, /startLenoreDownload\(|assignDownloadTarget\(|setSaveDialogOptions\(/)
  // Unclaimed downloads are re-issued into the normal Lenore path, where Save As
  // (if enabled) opens only after the timeout and the browser speed meter runs.
  const resumeStart = section.indexOf('const resumeInLenore =')
  const resumeEnd = section.indexOf('this.downloadHandoff.begin(', resumeStart)
  assert.ok(resumeStart > 0 && resumeEnd > resumeStart, 'resumeInLenore section exists')
  const resume = section.slice(resumeStart, resumeEnd)
  assert.match(resume, /setExtDownloadFilenameHint\(ses, url, handoffFilename\)/)
  assert.match(resume, /reissueViaDownloadItem\(ses, url, \{ skipAccelerator: false \}\)/)
  assert.doesNotMatch(resume, /assignDownloadTarget\(|setSaveDialogOptions\(|item\.cancel\(\)/)
})

test('capDownloadsKeepingHandedOff never drops handed-off placeholders', () => {
  const entries = [
    { id: 'regular-1', state: 'completed' },
    { id: 'handed-1', state: 'handed-off' },
    { id: 'regular-2', state: 'progressing' },
    { id: 'handed-2', state: 'handed-off' },
    { id: 'regular-3', state: 'cancelled' },
    { id: 'regular-4', state: 'interrupted' }
  ]
  const kept = capDownloadsKeepingHandedOff(entries, 2)
  assert.deepEqual(
    kept.map((e) => e.id),
    ['regular-1', 'handed-1', 'regular-2', 'handed-2']
  )
  // Under the cap everything stays, and the input array is not mutated.
  const all = capDownloadsKeepingHandedOff(entries, 100)
  assert.equal(all.length, entries.length)
  assert.equal(entries.length, 6)
  // Only handed-off entries: the regular cap does not remove them.
  const onlyHanded = capDownloadsKeepingHandedOff(
    [
      { id: 'h1', state: 'handed-off' },
      { id: 'h2', state: 'handed-off' }
    ],
    0
  )
  assert.deepEqual(
    onlyHanded.map((e) => e.id),
    ['h1', 'h2']
  )
  assert.deepEqual(capDownloadsKeepingHandedOff(entries, 0).map((e) => e.id), [
    'handed-1',
    'handed-2'
  ])
})

test('handed-off labels use the claiming extension name, never a hardcoded manager', () => {
  assert.equal(
    handedOffLabel({ state: 'handed-off', handedOffTo: 'Example Download Manager' }),
    'Handed to Example Download Manager'
  )
  assert.equal(handedOffLabel({ state: 'handed-off' }), 'Handed off')
  assert.equal(handedOffLabel({ state: 'handed-off', handedOffTo: 'external' }), 'Handed off')
  for (const state of ['progressing', 'paused', 'completed', 'cancelled', 'interrupted']) {
    assert.equal(handedOffLabel({ state, handedOffTo: 'Example Download Manager' }), undefined, state)
  }
  assert.equal(
    handedOffEngineLabel({ state: 'handed-off', handedOffTo: 'Example Download Manager' }),
    'Example Download Manager (external download manager)'
  )
  assert.equal(handedOffEngineLabel({ state: 'handed-off' }), 'External download manager')
  assert.equal(
    handedOffEngineLabel({ state: 'completed', handedOffTo: 'Example Download Manager' }),
    undefined
  )
})

test('extensions popover can toggle extensions through the popup bridge and IPC allowlist', () => {
  const roles = IPC_ROLE_POLICIES['lenore:extensions-set-enabled'] || []
  assert.ok(roles.includes('shell'), 'shell Settings can still toggle extensions')
  assert.ok(roles.includes('popup'), 'Extensions popover can toggle extensions')
  const bridge = read('src/preload/bridge/popup.ts')
  assert.match(
    bridge,
    /setExtensionEnabled: \(id: string, enabled: boolean\): Promise<InstalledExtension\[\]> =>/
  )
  assert.match(
    bridge,
    /ipcRenderer\.invoke\('lenore:extensions-set-enabled', \{ id, enabled \}\)/
  )
  const menu = read('src/renderer/src/components/ExtensionsMenu.tsx')
  assert.match(menu, /window\.lenore\s*\n?\s*\.setExtensionEnabled\(ext\.id, next\)/)
})

test('download-in-lenore IPC is registered for the shell/popup and exposed in the popup bridge', () => {
  assert.ok(IPC_ROLE_POLICIES['lenore:download-in-lenore'], 'policy entry exists')
  const main = read('src/main/index.ts')
  const bridge = read('src/preload/bridge/popup.ts')
  assert.match(
    main,
    /handle\('lenore:download-in-lenore', \(_e, id: string\) => eng\.downloadInLenoreInstead\(id\)\)/
  )
  assert.match(bridge, /downloadInLenoreInstead: \(id: string\): Promise<void> =>/)
  assert.match(bridge, /ipcRenderer\.invoke\('lenore:download-in-lenore', id\)/)
})

test('handoff acceptance is generic, gated on the downloads permission and exact id', () => {
  const engine = read('src/main/browserEngine.ts')
  // No hardcoded download-handler setting or per-manager branching remains.
  assert.doesNotMatch(engine, /downloadHandler/)
  assert.doesNotMatch(engine, /normalizeDownloadHandler/)
  // Claim through cancel/erase after the permission check, with session + name.
  assert.match(
    engine,
    /case 'downloads\.cancel': \{\s+authorize\(null\)[\s\S]{0,1400}claimByDownloadId\(\s+payload\.downloadId,\s+this\.downloadSessionKey\(caller\.session\),\s+this\.extensionNameForId\(extId\)\s+\)/
  )
  assert.match(
    engine,
    /query\.id !== undefined &&\s+this\.downloadHandoff\.claimByDownloadId\(\s+query\.id,\s+this\.downloadSessionKey\(caller\.session\),\s+this\.extensionNameForId\(extId\)\s+\)/
  )
  // Handoff is offered to any loaded extension with the downloads permission
  // (the generic checks below run before handing off).
  assert.match(engine, /this\.extensionsWithDownloadsPermission\(ses\)/)
  // Cookies must never bypass the handoff window: a download-manager
  // extension can trigger its own download from the same response, so
  // resuming in Lenore before the claim/timer would duplicate it.
  assert.doesNotMatch(engine, /sessionHasCookies/)
  // No manager-specific ports or names in the handoff path.
  assert.doesNotMatch(engine, /probeDownloadManagerReachable/)
  assert.doesNotMatch(engine, /127\.0\.0\.1.*10007/)
})
