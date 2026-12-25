/**
 * Per-Workspace (Space) isolated session naming.
 *
 * Every Space owns its own Chromium session partition so cookies, logins and
 * site storage never leak between Workspaces. Persistent sessions are always
 * named `persist:workspace-<key>` (also the on-disk folder name under
 * `<userData>/Partitions/workspace-<key>`); ephemeral Spaces keep their
 * in-memory `ephemeral:<spaceId>-<visit>` partitions.
 *
 * Older builds named the partitions `persist:space-<key>` (or, for Spaces
 * created by the Arc importer, `persist:<spaceId>`). The helpers below
 * canonicalize those names so existing profiles migrate without losing logins.
 */

export const WORKSPACE_PARTITION_PREFIX = 'persist:workspace-'

/** Stable, folder-safe key derived from a Space id (`space-personal` -> `personal`). */
export function workspacePartitionKey(spaceId: string): string {
  let key = String(spaceId || '').trim()
  if (key.startsWith('space-')) key = key.slice('space-'.length)
  key = key.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  return key || 'default'
}

/** Canonical persistent partition for a Space: `persist:workspace-<key>`. */
export function workspaceSessionPartition(spaceId: string): string {
  return `${WORKSPACE_PARTITION_PREFIX}${workspacePartitionKey(spaceId)}`
}

/** True when a partition name is a persistent (on-disk) session partition. */
export function isPersistedPartition(partition: unknown): partition is string {
  return typeof partition === 'string' && partition.startsWith('persist:')
}

/** On-disk folder name (under `<userData>/Partitions`) for a persisted partition. */
export function partitionDirName(partition: string): string | null {
  if (!isPersistedPartition(partition)) return null
  const name = partition.slice('persist:'.length)
  return /^[\w.-]+$/.test(name) ? name : null
}

/**
 * Older partition names a Space may have stored its data under before the
 * `persist:workspace-*` naming pass. Used once at load time to move the
 * on-disk folder and re-key site rules, and by Space deletion to make sure no
 * stale legacy folder is left behind.
 */
export function legacyWorkspacePartitions(spaceId: string, storedPartition?: unknown): string[] {
  const canonical = workspaceSessionPartition(spaceId)
  const out: string[] = []
  const add = (candidate: unknown): void => {
    if (!isPersistedPartition(candidate)) return
    if (candidate === canonical) return
    if (!out.includes(candidate)) out.push(candidate)
  }
  add(storedPartition)
  add(`persist:${spaceId}`)
  add(`persist:space-${workspacePartitionKey(spaceId)}`)
  return out
}

/**
 * Canonical partition for a stored Space record. Persistent Spaces always map
 * to `persist:workspace-<key>`; ephemeral Spaces keep their stored marker
 * partition (their live sessions are allocated in memory by the engine).
 */
export function canonicalSpacePartition(space: { id: string; partition?: unknown }): string {
  return workspaceSessionPartition(space.id)
}

export interface LegacyPartitionRename {
  from: string
  to: string
}

/**
 * Re-keys shield site rules (`<partition>|<domain>`) from legacy partition
 * names to the canonical ones. When both an old and a new rule exist for the
 * same host, the newer (canonical) rule wins.
 */
export function remapShieldSiteRules(
  rules: Record<string, unknown> | null | undefined,
  renames: ReadonlyArray<LegacyPartitionRename>
): Record<string, unknown> {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return {}
  if (renames.length === 0) return { ...rules }
  const lookup = new Map<string, string>()
  for (const r of renames) {
    if (r.from && r.to && r.from !== r.to) lookup.set(`${r.from}|`, `${r.to}|`)
  }
  const out: Record<string, unknown> = {}
  const pending: Array<[string, unknown]> = []
  for (const [key, value] of Object.entries(rules)) {
    const sep = key.indexOf('|')
    if (sep > 0) {
      const mapped = lookup.get(key.slice(0, sep + 1))
      if (mapped) {
        pending.push([`${mapped}${key.slice(sep + 1)}`, value])
        continue
      }
    }
    out[key] = value
  }
  for (const [key, value] of pending) {
    if (!(key in out)) out[key] = value
  }
  return out
}
