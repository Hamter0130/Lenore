/**
 * Formats a RAM amount stored in MB for the compact sidebar readout:
 * 812 -> "812 MB", 1126 -> "1.1 GB", 1536 -> "1.5 GB".
 */
export function formatMemoryMb(mb: number): string {
  const safe = Number.isFinite(mb) ? Math.max(0, mb) : 0
  if (safe >= 1024) return `${(safe / 1024).toFixed(1)} GB`
  return `${Math.round(safe)} MB`
}

/** Default heavy-tab RAM badge threshold (MB) when a setting is missing. */
export const DEFAULT_MEMORY_BADGE_THRESHOLD_MB = 300

/** Clamps a stored/user-supplied badge threshold into a sane range. */
export function normalizeMemoryBadgeThreshold(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_MEMORY_BADGE_THRESHOLD_MB
  return Math.max(50, Math.min(4000, Math.round(n)))
}
