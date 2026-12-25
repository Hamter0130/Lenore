/**
 * Pure yt-dlp format-selection helpers (no Electron/Node imports) so the
 * selector plan and the "Requested format is not available" detection can be
 * unit-tested outside of the app.
 */

export interface YtDlpFormatAttempt {
  /** Value passed to `-f`. `null` omits `-f` entirely (yt-dlp's default selector). */
  format: string | null
  /** Pass `--merge-output-format mp4` (only useful when ffmpeg can merge). */
  merge: boolean
}

/** Best video + best audio, merged; falls back to the best single file. */
export const YTDLP_FORMAT_MERGE = 'bv*+ba/b'
/** Single file that needs no merging: prefer mp4, otherwise the best one. */
export const YTDLP_FORMAT_SINGLE_MP4 = 'b[ext=mp4]/b'
/** Plain best single file (first fallback). */
export const YTDLP_FORMAT_BEST = 'b'

/**
 * Selector plan for a YouTube (or any other) download, in order:
 *  1. the primary selector - `bv*+ba/b` with `--merge-output-format mp4` when
 *     ffmpeg is available (separate video-only + audio-only streams), else
 *     `b[ext=mp4]/b` (a single file, no merging required);
 *  2. a retry with plain `b`;
 *  3. a last retry with no `-f` at all, letting yt-dlp use its default selector.
 *
 * Steps 2 and 3 run only when the previous attempt exited with "Requested
 * format is not available".
 */
export function ytDlpFormatPlan(ffmpegAvailable: boolean): YtDlpFormatAttempt[] {
  const primary: YtDlpFormatAttempt = ffmpegAvailable
    ? { format: YTDLP_FORMAT_MERGE, merge: true }
    : { format: YTDLP_FORMAT_SINGLE_MP4, merge: false }
  return [
    primary,
    { format: YTDLP_FORMAT_BEST, merge: false },
    { format: null, merge: false }
  ]
}

/** Human-readable selector label used in logs and failure details. */
export function describeYtDlpFormat(format: string | null): string {
  return format ? `-f ${format}` : 'default selector (no -f)'
}

/** True when yt-dlp could not find any format matching the selector. */
export function isFormatUnavailableError(detail: string | null | undefined): boolean {
  return /requested format is not available/i.test(detail || '')
}

/**
 * Actionable hint appended when an attempt failed with "Requested format is
 * not available".
 */
export function formatUnavailableHint(ffmpegAvailable: boolean): string {
  if (ffmpegAvailable) {
    return 'Try Update yt-dlp in Settings > Downloads, then download again.'
  }
  return 'YouTube needs ffmpeg to merge separate video and audio streams - install ffmpeg in Settings > Downloads (or run Update yt-dlp), then try again.'
}

/** Redacts credentials in a single CLI argument before it is written to a log. */
function redactArg(arg: string): string {
  if (/^cookie:/i.test(arg)) {
    const count = arg
      .slice(arg.indexOf(':') + 1)
      .split(';')
      .filter((part) => part.trim()).length
    return `Cookie: <redacted; ${count} cookie${count === 1 ? '' : 's'}>`
  }
  return arg
}

/** Quotes one argument for a log line, redacting cookie values first. */
export function quoteYtDlpArgForLog(arg: string): string {
  const redacted = redactArg(arg)
  return /[\s"]/.test(redacted) ? `"${redacted.replace(/"/g, '\\"')}"` : redacted
}

/** Full yt-dlp command line for the main-process log (cookies redacted). */
export function formatYtDlpCommandForLog(exePath: string, args: string[]): string {
  return [exePath, ...args].map(quoteYtDlpArgForLog).join(' ')
}
