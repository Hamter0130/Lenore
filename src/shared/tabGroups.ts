/**
 * Tab-group (internally `TabFolder`) helpers shared by the main process and
 * the renderer. A group is a named, coloured, collapsible bucket of pinned
 * tabs inside one Space. The sidebar renders groups as nestable folders while
 * the two horizontal strips render them as compact coloured capsules/chips;
 * both views read the same `TabFolder` records from the store snapshot, so a
 * rename, recolour, collapse or membership change made in one place shows up
 * in the other immediately.
 */
import type { BrowserTab, TabFolder } from './types'

/** Curated group colours: readable on both the dark and the light tab strip. */
export const TAB_GROUP_COLORS = [
  '#f59e0b', // amber
  '#f43f5e', // rose
  '#a78bfa', // violet
  '#38bdf8', // sky
  '#34d399', // emerald
  '#fb923c', // orange
  '#e879f9', // fuchsia
  '#60a5fa' // blue
] as const

/** Default label glyphs offered in the group menu (the first one is default). */
export const TAB_GROUP_EMOJIS = ['🗂️', '📁', '⭐', '📚', '🎯', '🧪', '🎨', '💼'] as const

export const DEFAULT_TAB_GROUP_EMOJI = TAB_GROUP_EMOJIS[0]
export const DEFAULT_TAB_GROUP_NAME = 'New Group'

const HEX_COLOR = /^#[0-9a-f]{6}$/i

/** True when `value` is a plain 6-digit hex colour (`#rrggbb`). */
export function isTabGroupColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value)
}

/** Returns the colour unchanged (lower-cased) when valid, otherwise undefined. */
export function normalizeTabGroupColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!HEX_COLOR.test(trimmed)) return undefined
  return trimmed.toLowerCase()
}

/** Deterministic palette pick for a group that has no stored colour yet. */
export function defaultTabGroupColor(seed: string, index = 0): string {
  let hash = 0
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  const slot = (hash + Math.max(0, index)) % TAB_GROUP_COLORS.length
  return TAB_GROUP_COLORS[slot]
}

/**
 * Colour a group should paint with: its stored colour when valid, otherwise a
 * stable palette colour derived from its id so legacy folders (created before
 * colours were stored) still read as coloured groups in every view.
 */
export function tabGroupColor(folder: Pick<TabFolder, 'id' | 'color'>, index = 0): string {
  return normalizeTabGroupColor(folder.color) ?? defaultTabGroupColor(folder.id, index)
}

/** Next palette colour for a brand-new group in a Space with `existingCount` groups. */
export function nextTabGroupColor(existingCount: number): string {
  return TAB_GROUP_COLORS[Math.max(0, existingCount) % TAB_GROUP_COLORS.length]
}

/** Ids of `folderId` and every folder nested below it (cycle-safe). */
export function folderSubtreeIds(folders: TabFolder[], folderId: string): Set<string> {
  const ids = new Set<string>([folderId])
  let grew = true
  while (grew) {
    grew = false
    for (const folder of folders) {
      if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id)
        grew = true
      }
    }
  }
  return ids
}

/**
 * Validates persisted folders while preserving arbitrary multi-level nesting.
 * Rules:
 *  - `id` and `spaceId` must be non-empty strings; ids are unique (first wins)
 *    and the Space must still exist.
 *  - `parentId` must reference another folder of the same Space; self-parents,
 *    missing/foreign parents and any parent chain that would form a cycle are
 *    detached to the top level so the folder (and its tabs) still render.
 *  - Name, emoji, colour, collapsed and order are coerced to valid values.
 * Pure and deterministic: safe to run on every profile load and in tests.
 */
export function normalizeFolders(input: unknown, spaceIds: Iterable<string>): TabFolder[] {
  if (!Array.isArray(input)) return []
  const knownSpaces = new Set<string>(spaceIds)
  const result: TabFolder[] = []
  const byId = new Map<string, TabFolder>()
  for (let index = 0; index < input.length; index++) {
    const raw = input[index] as Partial<TabFolder> | null | undefined
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    const spaceId = typeof raw.spaceId === 'string' ? raw.spaceId : ''
    if (!id || !spaceId || byId.has(id) || !knownSpaces.has(spaceId)) continue
    const folder: TabFolder = {
      id,
      spaceId,
      parentId: typeof raw.parentId === 'string' && raw.parentId ? raw.parentId : null,
      name:
        typeof raw.name === 'string' && raw.name.trim()
          ? raw.name.trim().slice(0, 60)
          : DEFAULT_TAB_GROUP_NAME,
      emoji:
        typeof raw.emoji === 'string' && raw.emoji.trim()
          ? raw.emoji.trim().slice(0, 8)
          : DEFAULT_TAB_GROUP_EMOJI,
      collapsed: raw.collapsed === true,
      order: typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : index
    }
    const color = normalizeTabGroupColor(raw.color)
    if (color) folder.color = color
    byId.set(id, folder)
    result.push(folder)
  }
  // Drop self / missing / cross-Space parent links.
  for (const folder of result) {
    if (!folder.parentId) {
      folder.parentId = null
      continue
    }
    const parent = byId.get(folder.parentId)
    if (!parent || parent.id === folder.id || parent.spaceId !== folder.spaceId) {
      folder.parentId = null
    }
  }
  // Break cycles: walk each ancestor chain, detaching the edge that closes a loop.
  for (const folder of result) {
    const seen = new Set<string>([folder.id])
    let cursor: TabFolder | undefined = folder
    while (cursor && cursor.parentId) {
      const parent: TabFolder | undefined = byId.get(cursor.parentId)
      if (!parent || seen.has(parent.id) || parent.spaceId !== folder.spaceId) {
        cursor.parentId = null
        break
      }
      seen.add(parent.id)
      cursor = parent
    }
  }
  return result
}

export type HorizontalStripItem =
  | {
      kind: 'group'
      key: string
      folder: TabFolder
      /** Every pinned tab inside the group, including nested sub-groups. */
      tabs: BrowserTab[]
      color: string
    }
  | { kind: 'tab'; key: string; tab: BrowserTab }

/**
 * Builds the left-to-right order the horizontal strips use for a Space:
 *   1. groups (top-level folders in their sidebar order; nested folders are
 *      folded into their top-level group so the compact strip stays one row),
 *   2. ungrouped pinned tabs,
 *   3. Today tabs.
 * Tabs whose `folderId` points at a missing or foreign-space folder are shown
 * as ungrouped instead of disappearing. Empty groups are omitted from the
 * strip (the sidebar still lists them so they can be renamed or removed).
 */
export function buildHorizontalStrip(
  folders: TabFolder[],
  spaceId: string,
  pinnedTabs: BrowserTab[],
  todayTabs: BrowserTab[]
): HorizontalStripItem[] {
  const spaceFolders = folders
    .filter((f) => f.spaceId === spaceId)
    .slice()
    .sort((a, b) => a.order - b.order)
  const byId = new Map(spaceFolders.map((f) => [f.id, f]))
  const byOrder = (a: BrowserTab, b: BrowserTab) => a.order - b.order

  const items: HorizontalStripItem[] = []
  const claimed = new Set<string>()

  // Top-level folders: no parent, or a parent that no longer exists in this Space.
  const tops = spaceFolders.filter((f) => !f.parentId || !byId.has(f.parentId))
  tops.forEach((folder, index) => {
    const subtree = folderSubtreeIds(spaceFolders, folder.id)
    const members = pinnedTabs.filter((t) => t.folderId && subtree.has(t.folderId)).sort(byOrder)
    members.forEach((t) => claimed.add(t.id))
    if (members.length === 0) return
    items.push({
      kind: 'group',
      key: `group:${folder.id}`,
      folder,
      tabs: members,
      color: tabGroupColor(folder, index)
    })
  })

  for (const tab of pinnedTabs.slice().sort(byOrder)) {
    if (!claimed.has(tab.id)) items.push({ kind: 'tab', key: `tab:${tab.id}`, tab })
  }
  for (const tab of todayTabs.slice().sort(byOrder)) {
    items.push({ kind: 'tab', key: `tab:${tab.id}`, tab })
  }
  return items
}

/** All tabs a strip currently shows, in display order (collapsed groups included). */
export function stripTabIds(items: HorizontalStripItem[]): string[] {
  const ids: string[] = []
  for (const item of items) {
    if (item.kind === 'group') for (const t of item.tabs) ids.push(t.id)
    else ids.push(item.tab.id)
  }
  return ids
}
