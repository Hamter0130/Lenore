import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Download,
  Film,
  FolderOpen,
  Loader2,
  Music,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Settings2,
  X
} from 'lucide-react'
import type {
  AppSnapshot,
  DetectedStream,
  DownloadEntry,
  ExternalMediaTools,
  MediaToolsState
} from '../../../shared/types'
import { youtubeVideoPage } from '../../../shared/media'
import { handedOffEngineLabel, handedOffLabel } from '../../../shared/downloads'
import { themeWithWallpaper } from '../../../shared/themes'
import { getThemeAccent } from '../themeAccent'
import { useDownloadsCollection } from '../useDownloadsCollection'
import { useJournalSkin } from '../uiSkin'

// ---------------------------------------------------------------------------
// Chrome-style Downloads popover (rendered in its own small WebContentsView)
// ---------------------------------------------------------------------------
// Flat dark surfaces, hairline borders, tight rows. The download list is
// global (shared by every Space) and the "Detected media" section follows the
// active Space. Live structural snapshot pushes keep the media list and Space
// context current, and downloads deltas (PERF-01: `lenore:downloads-delta`)
// keep progress, pause/resume and retry current.

/** Tallest the scrolling body may grow before it scrolls internally. */
const MAX_BODY_HEIGHT = 430

function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
}

/** Collapses the full managed-tool state into what media jobs care about. */
function toolsFromState(state: MediaToolsState): ExternalMediaTools {
  return {
    ytDlp: state.ytDlp.path,
    ffmpeg: state.ffmpeg.path,
    ytDlpSource: state.ytDlp.source,
    ffmpegSource: state.ffmpeg.source
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  return i === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[i]}`
}

function downloadPct(entry: DownloadEntry): number {
  if (entry.totalBytes <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((entry.receivedBytes / entry.totalBytes) * 100)))
}

function statusLabel(entry: DownloadEntry): string {
  const handedOff = handedOffLabel(entry)
  if (handedOff) return handedOff
  if (entry.state === 'completed') return 'Completed'
  if (entry.state === 'cancelled') return 'Cancelled'
  if (entry.state === 'interrupted') return 'Failed'
  if (entry.state === 'paused') return 'Paused'
  return entry.totalBytes > 0 ? `Downloading ${downloadPct(entry)}%` : 'Downloading…'
}

function engineLabel(entry: DownloadEntry): string {
  const handedOff = handedOffEngineLabel(entry)
  if (handedOff) return handedOff
  if (entry.engine === 'segmented') {
    const total = entry.segments && entry.segments > 0 ? entry.segments : 1
    const active =
      entry.state === 'progressing' && typeof entry.activeSegments === 'number'
        ? Math.max(0, Math.min(total, entry.activeSegments))
        : 0
    if (total <= 1) return 'Segmented engine · 1 stream'
    return `Segmented engine · ${total} segments${entry.state === 'progressing' ? ` (${active} active)` : ''}`
  }
  if (entry.engine === 'yt-dlp') return 'External · yt-dlp'
  if (entry.engine === 'ffmpeg') return 'External · ffmpeg'
  return 'Browser download'
}

function streamKindLabel(kind: DetectedStream['kind']): string {
  switch (kind) {
    case 'hls':
      return 'HLS'
    case 'dash':
      return 'DASH'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
  }
}

function streamDisplayName(stream: DetectedStream): string {
  try {
    const u = new URL(stream.url)
    const last = u.pathname.split('/').filter(Boolean).pop()
    if (last) {
      try {
        return decodeURIComponent(last)
      } catch {
        return last
      }
    }
    return u.hostname
  } catch {
    return stream.url
  }
}

function streamPageLabel(stream: DetectedStream): string {
  if (stream.pageTitle) return stream.pageTitle
  if (stream.pageUrl) {
    try {
      return new URL(stream.pageUrl).hostname.replace(/^www\./, '')
    } catch {
      return stream.pageUrl
    }
  }
  return 'Unknown page'
}

function shortTime(ts: number): string {
  return new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

/** Active transfers first, then paused, failed, and the recent history. */
function sortDownloads(downloads: DownloadEntry[]): DownloadEntry[] {
  const rank = (d: DownloadEntry): number => {
    if (d.state === 'progressing') return 0
    if (d.state === 'paused') return 1
    if (d.state === 'interrupted') return 2
    return 3
  }
  return [...downloads].sort((a, b) => rank(a) - rank(b) || (b.startedAt || 0) - (a.startedAt || 0))
}

export const DownloadsPopover: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  // Notebook / Field Journal UI (experimental): purely visual root attribute.
  useJournalSkin(snapshot?.settings.experimentalJournalUi === true)
  // PERF-01: the downloads list is no longer part of the structural snapshot;
  // it is fetched once and then kept current by bounded deltas.
  const downloadsCollection = useDownloadsCollection()
  const [tools, setTools] = useState<ExternalMediaTools | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [mediaNote, setMediaNote] = useState<{ streamId: string; text: string } | null>(null)
  const [ytCopied, setYtCopied] = useState(false)
  const [ytBusy, setYtBusy] = useState(false)
  const [ytStatus, setYtStatus] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const [ytInstalling, setYtInstalling] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    let gotBroadcast = false
    const unsub = window.lenore.onSnapshot((next) => {
      gotBroadcast = true
      if (!cancelled) setSnapshot(next)
    })
    void window.lenore
      .getSnapshot()
      .then((initial) => {
        if (!cancelled && !gotBroadcast) setSnapshot(initial)
      })
      .catch((err) => console.warn('[DownloadsPopover] getSnapshot failed:', err))
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    window.lenore
      .getMediaTools(false)
      .then((res) => {
        if (!cancelled) setTools(res)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  // Report the NATURAL content size (header + body content + footer) to the
  // host. The root is a 100vh flex column, so the measurement never echoes the
  // viewport height back: a small popover hugs its content, a long one caps
  // the body and scrolls.
  const reportSize = (): void => {
    const root = rootRef.current
    const body = bodyRef.current
    if (!root || !body) return
    const width = Math.ceil(root.offsetWidth)
    const header = root.querySelector('[data-downloads-popup-header]') as HTMLElement | null
    const footer = root.querySelector('[data-downloads-popup-footer]') as HTMLElement | null
    const content = body.firstElementChild as HTMLElement | null
    const contentHeight = content ? content.offsetHeight : 0
    const natural = Math.ceil(
      (header?.offsetHeight ?? 0) +
        Math.min(contentHeight, MAX_BODY_HEIGHT) +
        (footer?.offsetHeight ?? 0)
    )
    if (width > 0 && natural > 0) window.lenore.setDownloadsPopupSize(width, natural)
  }
  useEffect(() => {
    reportSize()
  })
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const ro = new ResizeObserver(() => reportSize())
    ro.observe(root)
    const body = bodyRef.current
    if (body?.firstElementChild) ro.observe(body.firstElementChild)
    window.addEventListener('load', reportSize)
    return () => {
      ro.disconnect()
      window.removeEventListener('load', reportSize)
    }
  }, [])

  const run = async (task: () => Promise<unknown>): Promise<boolean> => {
    try {
      await task()
      setError(null)
      return true
    } catch (err) {
      setError(cleanError(err))
      return false
    }
  }

  const copyStreamUrl = async (stream: DetectedStream): Promise<void> => {
    const ok = await run(() => window.lenore.copyText(stream.url))
    if (!ok) return
    setCopiedId(stream.id)
    window.setTimeout(() => setCopiedId((cur) => (cur === stream.id ? null : cur)), 1600)
  }

  const downloadStream = async (stream: DetectedStream): Promise<void> => {
    setError(null)
    setMediaNote(null)
    try {
      const result = await window.lenore.downloadMediaStream(stream.id)
      if (result?.note) setMediaNote({ streamId: stream.id, text: result.note })
    } catch (err) {
      setError(cleanError(err))
    }
  }

  const copyYouTubeUrl = async (): Promise<void> => {
    if (!ytUrl) return
    const ok = await run(() => window.lenore.copyText(ytUrl))
    if (!ok) return
    setYtCopied(true)
    window.setTimeout(() => setYtCopied(false), 1600)
  }

  const downloadYouTubeWithYtDlp = async (): Promise<void> => {
    if (!ytUrl || ytBusy) return
    setError(null)
    setYtBusy(true)
    setYtStatus(null)
    try {
      // The engine re-checks PATH here, so a missing yt-dlp is reported as a
      // clear status message instead of failing silently.
      const entry = await window.lenore.downloadWithYtDlp(ytUrl, {
        titleHint: activeTab?.title || undefined
      })
      setYtStatus({
        tone: 'ok',
        text: `Handed to yt-dlp${entry?.filename ? ` as ${entry.filename}` : ''}. Progress is listed under Downloads.`
      })
    } catch (err) {
      setYtStatus({ tone: 'warn', text: cleanError(err) })
    } finally {
      setYtBusy(false)
    }
  }

  // One-click in-app install: yt-dlp first (so the video can be fetched right
  // away), then ffmpeg (needed to merge video+audio). Both land in Lenore's
  // managed `<userData>/bin` folder; the engine re-resolves tools afterwards,
  // so "Download with yt-dlp" works without restarting Lenore.
  const installYouTubeTools = async (): Promise<void> => {
    if (ytInstalling) return
    setError(null)
    setYtStatus(null)
    setYtInstalling(true)
    try {
      let state = await window.lenore.installMediaTool('yt-dlp')
      setTools(toolsFromState(state))
      try {
        // Always fetch ffmpeg too: merging separate video/audio streams needs it.
        state = await window.lenore.installMediaTool('ffmpeg')
        setTools(toolsFromState(state))
      } catch (ffErr) {
        setYtStatus({
          tone: 'warn',
          text: `yt-dlp is ready, but ffmpeg could not be installed: ${cleanError(ffErr)}`
        })
        return
      }
      setYtStatus({
        tone: 'ok',
        text: 'yt-dlp and ffmpeg are ready. Click "Download with yt-dlp" to fetch this video.'
      })
    } catch (err) {
      setYtStatus({ tone: 'warn', text: cleanError(err) })
    } finally {
      setYtInstalling(false)
    }
  }

  // Active tab: a YouTube video page gets an explanation instead of an empty
  // "Detected media" list (YouTube's player owns its segmented playback; the
  // passive sniffer does not list it).
  const activeTab = snapshot?.tabs.find((t) => t.id === snapshot.activeTabId) || null
  const ytPage = activeTab ? youtubeVideoPage(activeTab.url) : null
  const ytUrl = ytPage && activeTab ? activeTab.url : null

  // A different page starts with a clean YouTube status/copied state, and the
  // optional yt-dlp hand-off re-checks PATH so a newly installed tool is seen.
  useEffect(() => {
    setYtStatus(null)
    setYtCopied(false)
    if (!ytUrl) return
    let cancelled = false
    window.lenore
      .getMediaTools(true)
      .then((res) => {
        if (!cancelled) setTools(res)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [ytUrl])

  const downloads = downloadsCollection ?? []
  const mediaStreams = snapshot?.mediaStreams || []
  const sorted = sortDownloads(downloads)
  const activeCount = downloads.filter((d) => d.state === 'progressing').length
  const pausedCount = downloads.filter((d) => d.state === 'paused').length
  const failedCount = downloads.filter((d) => d.state === 'interrupted').length
  const clearableCount = downloads.filter(
    (d) => d.state === 'completed' || d.state === 'cancelled'
  ).length
  const hasManifestStreams = mediaStreams.some((s) => s.kind === 'hls' || s.kind === 'dash')
  const spaceName =
    snapshot?.spaces.find((s) => s.id === snapshot.activeSpaceId)?.name || 'active Space'
  // Live tool availability: the snapshot's managed-tool state flips to
  // "installed" the moment an in-app install finishes, merged with the local
  // check so a tool found via PATH is never hidden by a stale snapshot (and
  // vice versa).
  const snapshotTools = snapshot?.mediaTools ? toolsFromState(snapshot.mediaTools) : null
  const effectiveTools: ExternalMediaTools | null =
    tools || snapshotTools
      ? {
          ytDlp: snapshotTools?.ytDlp || tools?.ytDlp || null,
          ffmpeg: snapshotTools?.ffmpeg || tools?.ffmpeg || null,
          ytDlpSource: snapshotTools?.ytDlp ? snapshotTools.ytDlpSource : tools?.ytDlpSource ?? null,
          ffmpegSource: snapshotTools?.ffmpeg
            ? snapshotTools.ffmpegSource
            : tools?.ffmpegSource ?? null
        }
      : null
  const ytDlpMissing = Boolean(effectiveTools && !effectiveTools.ytDlp)
  const toolProgress = (snapshot?.mediaToolProgress || []).filter(
    (p) => p.tool === 'yt-dlp' || p.tool === 'ffmpeg'
  )
  const ytToolBusy =
    ytInstalling || toolProgress.some((p) => p.phase !== 'done' && p.phase !== 'error')
  const toolsHint = effectiveTools?.ytDlp
    ? 'HLS/DASH via yt-dlp'
    : effectiveTools?.ffmpeg
      ? 'HLS/DASH via ffmpeg'
      : effectiveTools
        ? 'No yt-dlp/ffmpeg - playlist only'
        : null

  const summaryParts: string[] = []
  if (activeCount > 0) summaryParts.push(`${activeCount} active`)
  if (pausedCount > 0) summaryParts.push(`${pausedCount} paused`)
  if (failedCount > 0) summaryParts.push(`${failedCount} failed`)
  if (summaryParts.length === 0) summaryParts.push(downloads.length > 0 ? `${downloads.length} total` : 'No downloads yet')
  else if (downloads.length > 0) summaryParts.push(`${downloads.length} total`)
  const summary = `${summaryParts.join(' · ')} · All Spaces`

  // Accent follows the active Space's drawn theme (wallpaper palette when set)
  // so the popover belongs to the rest of the chrome.
  const activeSpaceForTheme = snapshot
    ? snapshot.spaces.find((s) => s.id === snapshot.activeSpaceId) || snapshot.spaces[0]
    : undefined
  const popupAccent = getThemeAccent(
    activeSpaceForTheme
      ? themeWithWallpaper(activeSpaceForTheme.theme, snapshot?.settings.homeWallpaper ?? null)
      : undefined
  )

  return (
    <div
      ref={rootRef}
      data-downloads-popup
      data-downloads-count={downloads.length}
      data-downloads-active={activeCount}
      data-downloads-media-count={mediaStreams.length}
      data-downloads-open={snapshot?.downloadsPopup?.isOpen ? 'true' : 'false'}
      style={{
        ...(popupAccent.cssVars as React.CSSProperties),
        width: 380,
        maxWidth: '100vw',
        height: '100vh'
      }}
      className="relative select-none flex flex-col overflow-hidden text-zinc-100 antialiased"
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(120% 70% at 12% 0%, color-mix(in srgb, var(--accent, #34d399) 14%, rgba(255,255,255,0.06)) 0%, transparent 60%), linear-gradient(180deg, var(--surface-panel-raised, #1a1a22) 0%, var(--surface-panel, #131319) 100%)'
        }}
      />

      {/* Header */}
      <div
        data-downloads-popup-header
        className="relative flex-none flex items-center gap-2.5 px-3.5 pt-3 pb-2"
      >
        <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border border-white/10 bg-white/[0.06] text-zinc-200">
          <Download className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold text-zinc-50 leading-[18px]">Downloads</div>
          <div
            data-downloads-summary
            className="text-[10px] text-zinc-400 leading-4 truncate"
            title="Download history is shared by every Space; detected media belongs to the active Space."
          >
            {summary}
          </div>
        </div>
      </div>

      {/* Body: the only scrolling region */}
      <div
        ref={bodyRef}
        data-downloads-popup-body
        className="relative flex-1 min-h-0 overflow-y-auto"
        style={{ flex: '1 1 0%', minHeight: 0 }}
      >
        <div className="px-2 pb-2">
          {error && (
            <div
              data-downloads-error
              className="mx-1.5 mb-2 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200 break-words"
            >
              {error}
            </div>
          )}

          {/* Downloads */}
          <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5 pb-1">
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-400">
              Downloads
              <span className="ml-1.5 font-mono tabular-nums text-zinc-500">{downloads.length}</span>
            </span>
            {clearableCount > 0 && (
              <button
                type="button"
                data-downloads-clear-completed
                onClick={() => void run(() => window.lenore.clearCompletedDownloads())}
                title="Remove finished downloads from the list; files on disk stay"
                className="shrink-0 px-1.5 py-0.5 rounded-md text-[10.5px] font-medium text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors duration-150 motion-reduce:transition-none"
              >
                Clear completed
              </button>
            )}
          </div>

          {sorted.length === 0 ? (
            <div
              data-downloads-empty
              className="mx-0.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-3 text-[11.5px] text-zinc-500"
            >
              No downloads yet. Files you download in any Space show up here with live progress.
            </div>
          ) : (
            <div data-downloads-list className="space-y-0.5">
              {sorted.map((d) => {
                const pct = downloadPct(d)
                const isExternal = d.engine === 'yt-dlp' || d.engine === 'ffmpeg'
                const canPause = d.state === 'progressing' && !isExternal
                const canResume = d.state === 'paused' && !isExternal
                const canRetry = d.state === 'interrupted'
                const completed = d.state === 'completed'
                const handedOff = d.state === 'handed-off'
                const showBar = d.state === 'progressing' || d.state === 'paused'
                const metaParts: string[] = [statusLabel(d)]
                if (handedOff) {
                  // External manager owns the transfer; byte counts are not meaningful here.
                } else if (d.state === 'progressing' && d.totalBytes > 0) {
                  metaParts.push(`${formatBytes(d.receivedBytes)} of ${formatBytes(d.totalBytes)}`)
                } else if (d.state === 'progressing' || d.state === 'paused') {
                  metaParts.push(formatBytes(d.receivedBytes))
                } else {
                  metaParts.push(formatBytes(d.totalBytes || d.receivedBytes))
                }
                if (d.state === 'progressing' && d.speedBps && d.speedBps > 0) {
                  metaParts.push(`${formatBytes(d.speedBps)}/s`)
                }
                if (d.engine === 'segmented') {
                  const total = d.segments && d.segments > 0 ? d.segments : 1
                  if (total > 1) {
                    const active =
                      d.state === 'progressing' && typeof d.activeSegments === 'number'
                        ? Math.max(0, Math.min(total, d.activeSegments))
                        : 0
                    metaParts.push(
                      d.state === 'progressing' ? `${active}/${total} segments` : `${total} segments`
                    )
                  }
                }
                if (!showBar) metaParts.push(shortTime(d.endedAt || d.startedAt))
                const nameEl = completed ? (
                  <button
                    type="button"
                    onClick={() => void run(() => window.lenore.openDownload(d.id))}
                    className="block max-w-full text-left text-[12px] font-medium text-zinc-100 truncate hover:text-white hover:underline decoration-white/30 underline-offset-2"
                    title={`Open ${d.path || d.filename}`}
                  >
                    {d.filename}
                  </button>
                ) : (
                  <div className="text-[12px] font-medium text-zinc-100 truncate" title={d.path || d.filename}>
                    {d.filename}
                  </div>
                )
                return (
                  <div
                    key={d.id}
                    data-download-row={d.id}
                    data-download-state={d.state}
                    data-download-engine={d.engine || 'browser'}
                    data-download-handed-off={handedOff ? (d.handedOffTo || 'external') : undefined}
                    className="rounded-xl px-2 py-2 hover:bg-white/[0.04] transition-colors duration-150 motion-reduce:transition-none"
                  >
                    <div className="flex items-start gap-2.5">
                      <div
                        className={`mt-0.5 w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                          d.state === 'completed'
                            ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
                            : d.state === 'progressing'
                              ? 'bg-sky-500/15 border-sky-400/25 text-sky-300'
                              : d.state === 'paused'
                                ? 'bg-amber-500/15 border-amber-400/25 text-amber-300'
                                : d.state === 'interrupted'
                                  ? 'bg-rose-500/15 border-rose-400/25 text-rose-300'
                                  : handedOff
                                    ? 'bg-amber-500/15 border-amber-400/25 text-amber-300'
                                    : 'bg-white/5 border-white/10 text-zinc-400'
                        }`}
                      >
                        {d.state === 'progressing' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : d.state === 'paused' ? (
                          <Pause className="w-3.5 h-3.5" />
                        ) : d.state === 'interrupted' ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        {nameEl}
                        <div className="text-[10.5px] text-zinc-400 leading-4 truncate" title={metaParts.join(' · ')}>
                          {metaParts.join(' · ')}
                        </div>
                        <div
                          className="text-[10px] text-zinc-500 leading-4 truncate"
                          data-download-engine-label
                          title={engineLabel(d)}
                        >
                          {engineLabel(d)}
                        </div>
                        {handedOff && (
                          <div className="mt-1.5">
                            <button
                              type="button"
                              data-download-action="download-in-lenore"
                              data-download-id={d.id}
                              onClick={() =>
                                void run(() => window.lenore.downloadInLenoreInstead(d.id))
                              }
                              title="Download this file in Lenore instead of the external download manager"
                              className="px-2 py-1 rounded-md text-[10.5px] font-medium bg-white/[0.06] text-amber-200 hover:bg-amber-500/15 hover:text-amber-100 border border-amber-400/20 transition-colors duration-150 motion-reduce:transition-none"
                            >
                              Download in Lenore instead
                            </button>
                          </div>
                        )}
                        {d.state === 'interrupted' && d.error && (
                          <div
                            data-download-error={d.id}
                            className="text-[10.5px] leading-4 text-rose-300/90 break-words"
                            title={d.error}
                          >
                            {d.error}
                          </div>
                        )}
                        {d.state === 'interrupted' && (d.ytDlpVersion || d.failedFormat) && (
                          <div
                            data-download-diagnostics={d.id}
                            className="text-[10px] leading-4 text-zinc-500 break-words"
                          >
                            {[
                              d.ytDlpVersion
                                ? `yt-dlp --version ${d.ytDlpVersion}`
                                : 'yt-dlp --version unknown',
                              d.failedFormat ? `failed format: ${d.failedFormat}` : ''
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0 -mr-0.5">
                        {canPause && (
                          <button
                            type="button"
                            data-download-action="pause"
                            onClick={() => void run(() => window.lenore.pauseDownload(d.id))}
                            title="Pause"
                            aria-label={`Pause ${d.filename}`}
                            className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors duration-150"
                          >
                            <Pause className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canResume && (
                          <button
                            type="button"
                            data-download-action="resume"
                            onClick={() => void run(() => window.lenore.resumeDownload(d.id))}
                            title="Resume"
                            aria-label={`Resume ${d.filename}`}
                            className="w-6 h-6 rounded-md flex items-center justify-center text-emerald-300 hover:text-emerald-200 hover:bg-emerald-500/15 transition-colors duration-150"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canRetry && (
                          <button
                            type="button"
                            data-download-action="retry"
                            onClick={() => void run(() => window.lenore.retryDownload(d.id))}
                            title="Retry"
                            aria-label={`Retry ${d.filename}`}
                            className="w-6 h-6 rounded-md flex items-center justify-center text-amber-300 hover:text-amber-200 hover:bg-amber-500/15 transition-colors duration-150"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {completed && (
                          <>
                            <button
                              type="button"
                              data-download-action="open"
                              onClick={() => void run(() => window.lenore.openDownload(d.id))}
                              title="Open file"
                              aria-label={`Open ${d.filename}`}
                              className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors duration-150"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              data-download-action="folder"
                              onClick={() => void run(async () => window.lenore.showDownloadInFolder(d.id))}
                              title="Show in folder"
                              aria-label={`Show ${d.filename} in folder`}
                              className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors duration-150"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          data-download-action="remove"
                          onClick={() => void run(() => window.lenore.removeDownload(d.id))}
                          title="Remove from list"
                          aria-label={`Remove ${d.filename} from list`}
                          className="w-6 h-6 rounded-md flex items-center justify-center text-zinc-500 hover:text-rose-300 hover:bg-rose-500/15 transition-colors duration-150"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {showBar && (
                      <div
                        data-download-progress={d.state === 'progressing' ? pct : ''}
                        data-download-progress-state={d.state}
                        className="mt-1.5 ml-[38px] h-1 rounded-full bg-white/10 overflow-hidden"
                      >
                        <div
                          className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${
                            d.state === 'paused' ? 'bg-amber-400/80' : 'bg-emerald-400/85'
                          }`}
                          style={{ width: d.totalBytes > 0 ? `${pct}%` : '35%' }}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* Detected media (active Space) */}
          <div className="mt-2 pt-2 border-t border-white/[0.06]">
            <div className="flex items-center justify-between gap-2 px-1.5 pb-1">
              <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-400">
                Detected media
                <span
                  data-media-count
                  className="ml-1.5 font-mono tabular-nums text-zinc-500"
                >
                  {mediaStreams.length}
                </span>
              </span>
              <div className="flex items-center gap-1.5 min-w-0">
                {hasManifestStreams && toolsHint && (
                  <span
                    data-media-tools-hint
                    className="truncate text-[10px] text-zinc-500"
                    title="HLS and DASH streams are fetched with yt-dlp or ffmpeg when those tools are on PATH; otherwise Lenore saves the playlist/manifest. DRM-protected streams are not supported."
                  >
                    {toolsHint}
                  </span>
                )}
                {mediaStreams.length > 0 && (
                  <button
                    type="button"
                    data-media-action="clear"
                    onClick={() => {
                      setMediaNote(null)
                      void run(async () => window.lenore.clearMediaStreams())
                    }}
                    title={`Clear detected streams for ${spaceName}`}
                    className="shrink-0 px-1.5 py-0.5 rounded-md text-[10.5px] font-medium text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors duration-150"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {ytPage && activeTab && (
              <div
                data-media-youtube-notice={ytPage}
                className="mx-0.5 mb-1 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] px-3 py-2.5"
              >
                <div className="text-[11px] leading-4 text-amber-50/90">
                  YouTube plays video as protected, segmented streams that the passive sniffer
                  does not capture, so YouTube videos don't appear under Detected media.
                </div>
                <div className="mt-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    data-media-action="youtube-copy"
                    data-copied={ytCopied ? 'true' : 'false'}
                    onClick={() => void copyYouTubeUrl()}
                    title="Copy the YouTube page URL"
                    className={`h-6 px-2 rounded-md flex items-center justify-center gap-1 text-[10.5px] font-medium border transition-colors duration-150 ${
                      ytCopied
                        ? 'text-emerald-300 bg-emerald-500/15 border-emerald-400/25'
                        : 'text-zinc-300 bg-white/[0.06] hover:text-white hover:bg-white/[0.12] border-white/10'
                    }`}
                  >
                    {ytCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {ytCopied ? 'Copied' : 'Copy URL'}
                  </button>
                  {ytDlpMissing ? (
                    <button
                      type="button"
                      data-media-action="youtube-install"
                      data-installing={ytToolBusy ? 'true' : 'false'}
                      disabled={ytToolBusy}
                      onClick={() => void installYouTubeTools()}
                      title="Download yt-dlp and ffmpeg into Lenore (no admin rights needed)"
                      className="h-6 px-2.5 rounded-md flex items-center justify-center gap-1 text-[10.5px] font-semibold text-emerald-950 bg-emerald-300 hover:bg-emerald-200 border border-emerald-200/40 transition-colors duration-150 disabled:opacity-70"
                    >
                      {ytToolBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      {ytToolBusy ? 'Installing…' : 'Install yt-dlp & ffmpeg'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-media-action="youtube-ytdlp"
                      data-ytdlp-available={
                        effectiveTools ? (effectiveTools.ytDlp ? 'true' : 'false') : 'unknown'
                      }
                      disabled={ytBusy}
                      onClick={() => void downloadYouTubeWithYtDlp()}
                      title={
                        effectiveTools?.ytDlp
                          ? 'Download this video with yt-dlp'
                          : 'Download this video with yt-dlp'
                      }
                      className="h-6 px-2 rounded-md flex items-center justify-center gap-1 text-[10.5px] font-medium border transition-colors duration-150 disabled:opacity-60 text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/20"
                    >
                      {ytBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      Download with yt-dlp
                    </button>
                  )}
                </div>
                {ytDlpMissing && (
                  <div className="mt-1.5 flex items-start justify-between gap-2">
                    <div
                      data-media-youtube-hint
                      className="text-[10.5px] leading-4 text-amber-200/70"
                    >
                      yt-dlp isn't installed yet. Lenore can download it and ffmpeg for you, or
                      use Copy URL in your own tool.
                    </div>
                    <button
                      type="button"
                      data-media-action="youtube-open-settings"
                      onClick={() => window.lenore.openDownloadsSettings()}
                      className="shrink-0 text-[10.5px] leading-4 text-zinc-400 hover:text-white underline decoration-white/25 underline-offset-2 transition-colors duration-150"
                    >
                      Open Downloads settings
                    </button>
                  </div>
                )}
                {toolProgress.length > 0 && (
                  <div data-media-tools-progress className="mt-1.5 space-y-1">
                    {toolProgress.map((p) => {
                      const pct = p.percent >= 0 ? Math.max(0, Math.min(100, p.percent)) : null
                      const size =
                        p.totalBytes > 0
                          ? `${formatBytes(p.receivedBytes)} of ${formatBytes(p.totalBytes)}`
                          : p.receivedBytes > 0
                            ? formatBytes(p.receivedBytes)
                            : ''
                      return (
                        <div
                          key={p.tool}
                          data-media-tool-progress={p.tool}
                          data-progress-phase={p.phase}
                          data-progress-percent={pct !== null ? String(Math.round(pct)) : ''}
                        >
                          <div className="flex items-center justify-between gap-2 text-[10.5px] leading-4">
                            <span
                              className={`truncate ${
                                p.phase === 'error' ? 'text-rose-300' : 'text-amber-100/85'
                              }`}
                              title={p.error || p.message}
                            >
                              {p.phase === 'error' && p.error ? p.error : p.message}
                            </span>
                            {pct !== null && p.phase === 'downloading' && (
                              <span className="shrink-0 font-mono tabular-nums text-amber-100/70">
                                {Math.round(pct)}%{size ? ` · ${size}` : ''}
                              </span>
                            )}
                          </div>
                          {p.phase === 'downloading' && (
                            <div className="mt-0.5 h-1 rounded-full bg-white/10 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-400/85 transition-[width] duration-200 motion-reduce:transition-none"
                                style={{ width: pct !== null ? `${pct}%` : '35%' }}
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
                {ytStatus && (
                  <div
                    data-media-youtube-status={ytStatus.tone}
                    className={`mt-1.5 text-[10.5px] leading-4 break-words ${
                      ytStatus.tone === 'ok' ? 'text-emerald-200/90' : 'text-amber-200/90'
                    }`}
                  >
                    {ytStatus.text}
                  </div>
                )}
              </div>
            )}

            {mediaStreams.length === 0 ? (
              ytPage ? null : (
                <div
                  data-media-empty
                  className="mx-0.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 text-[11px] text-zinc-500"
                >
                  No media streams in {spaceName} yet. Play a video or open a stream page and HLS
                  playlists, DASH manifests and direct video/audio files appear here.
                </div>
              )
            ) : (
              <div data-media-list className="space-y-0.5">
                {mediaStreams.map((s) => (
                  <div
                    key={s.id}
                    data-media-row={s.id}
                    data-media-stream-kind={s.kind}
                    className="rounded-xl px-2 py-2 hover:bg-white/[0.04] transition-colors duration-150"
                  >
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                          s.kind === 'audio'
                            ? 'bg-violet-500/15 border-violet-400/25 text-violet-300'
                            : s.kind === 'video'
                              ? 'bg-sky-500/15 border-sky-400/25 text-sky-300'
                              : 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
                        }`}
                      >
                        {s.kind === 'audio' ? (
                          <Music className="w-3.5 h-3.5" />
                        ) : s.kind === 'video' ? (
                          <Film className="w-3.5 h-3.5" />
                        ) : (
                          <Radio className="w-3.5 h-3.5" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-1 py-px rounded bg-white/10 text-[9px] font-semibold uppercase tracking-wide text-zinc-300 shrink-0">
                            {streamKindLabel(s.kind)}
                          </span>
                          <span
                            className="text-[11.5px] font-medium text-zinc-100 truncate"
                            title={s.url}
                          >
                            {streamDisplayName(s)}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-zinc-500 leading-4 truncate">
                          {streamPageLabel(s)}
                          {s.totalBytes > 0 ? ` · ${formatBytes(s.totalBytes)}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          data-media-action="copy"
                          data-copied={copiedId === s.id ? 'true' : 'false'}
                          onClick={() => void copyStreamUrl(s)}
                          title="Copy URL"
                          aria-label={`Copy URL for ${streamDisplayName(s)}`}
                          className={`h-6 px-1.5 rounded-md flex items-center justify-center gap-1 text-[10.5px] transition-colors duration-150 ${
                            copiedId === s.id
                              ? 'text-emerald-300 bg-emerald-500/15'
                              : 'text-zinc-400 hover:text-white hover:bg-white/10'
                          }`}
                        >
                          {copiedId === s.id ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-media-action="download"
                          onClick={() => void downloadStream(s)}
                          title={
                            s.kind === 'hls' || s.kind === 'dash'
                              ? effectiveTools?.ytDlp
                                ? 'Download with yt-dlp'
                                : effectiveTools?.ffmpeg
                                  ? 'Remux with ffmpeg'
                                  : 'Save the playlist/manifest file'
                              : 'Download with the segmented engine'
                          }
                          aria-label={`Download ${streamDisplayName(s)}`}
                          className="h-6 px-2 rounded-md flex items-center justify-center gap-1 text-[10.5px] font-medium text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/20 transition-colors duration-150"
                        >
                          <Download className="w-3 h-3" />
                          Download
                        </button>
                      </div>
                    </div>
                    {mediaNote?.streamId === s.id && (
                      <div
                        data-media-note
                        className="mt-1.5 ml-[38px] text-[10.5px] leading-4 text-amber-200/90 break-words"
                      >
                        {mediaNote.text}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div
        data-downloads-popup-footer
        className="relative flex-none border-t border-white/[0.06] px-3 py-2 flex items-center justify-between gap-2"
      >
        <button
          type="button"
          data-downloads-open-folder
          onClick={() => void run(() => window.lenore.openDownloadsFolder())}
          title="Open the download folder"
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10.5px] font-medium text-zinc-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] transition-colors duration-150"
        >
          <FolderOpen className="w-3 h-3" /> Open folder
        </button>
        <button
          type="button"
          data-downloads-manage
          onClick={() => window.lenore.openDownloadsSettings()}
          title="Open Settings › Downloads for folder, concurrency and external tools"
          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-medium text-zinc-300 hover:text-white hover:bg-white/10 transition-colors duration-150"
        >
          <Settings2 className="w-3 h-3" /> Manage
        </button>
      </div>
    </div>
  )
}
