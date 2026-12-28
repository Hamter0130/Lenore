/**
 * Smoothed live transfer speed for Chromium DownloadItem progress events.
 *
 * Pure and Electron-free so the calculation can be unit-tested with a fake
 * clock. Samples are byte counts collected from DownloadItem.getReceivedBytes
 * on each 'updated' event; the returned value is bytes per second.
 */
export class DownloadSpeedMeter {
  private lastBytes: number | null = null
  private lastAt = 0
  private smoothed = 0
  private readonly alpha: number

  constructor(options: { smoothing?: number } = {}) {
    const raw = Number(options.smoothing)
    this.alpha = Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : 0.35
  }

  /** Starts a fresh measurement window, e.g. when a transfer starts/resumes. */
  reset(bytes = 0, at = Date.now()): void {
    const safeBytes = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
    this.lastBytes = safeBytes
    this.lastAt = Number.isFinite(at) ? at : Date.now()
    this.smoothed = 0
  }

  /** Clears the window while paused; the next sample only sets a baseline. */
  pause(): void {
    this.lastBytes = null
    this.lastAt = 0
    this.smoothed = 0
  }

  /** Feeds one progress sample and returns the smoothed speed in bytes/sec. */
  sample(receivedBytes: number, at = Date.now()): number {
    const bytes = Number.isFinite(receivedBytes) ? Math.max(0, receivedBytes) : 0
    const now = Number.isFinite(at) ? at : Date.now()
    if (this.lastBytes === null) {
      this.lastBytes = bytes
      this.lastAt = now
      this.smoothed = 0
      return 0
    }
    const dt = now - this.lastAt
    if (dt <= 0) return Math.round(this.smoothed)
    const delta = bytes - this.lastBytes
    this.lastBytes = bytes
    this.lastAt = now
    if (delta < 0) {
      // The item restarted or truncated; begin a fresh average.
      this.smoothed = 0
      return 0
    }
    const instant = (delta * 1000) / dt
    this.smoothed =
      this.smoothed > 0 ? this.smoothed * (1 - this.alpha) + instant * this.alpha : instant
    return Math.round(this.smoothed)
  }
}
