/**
 * Arc Browser import: parses Arc's `StorableSidebar.json` into a flat plan of
 * Lenore Spaces, nested folders, Persistent (pinned) tabs, Temporary (Today)
 * tabs and Favorites — nothing is flattened except where Lenore has no
 * equivalent (Arc split views and Favorites folders).
 *
 * Arc's on-disk schema (reversed by the community; see Firefox's
 * ArcMigrationUtils and several open-source exporters):
 *   { sidebar: { containers: [ {global: {}}, { topAppsContainerIDs,
 *       spaces: [id, space, ...], items: [id, item, ...] }, ... ] } }
 *  - Swift dictionaries are stored as flat alternating [key, value] arrays.
 *  - Space: { id, title, profile, containerIDs/newContainerIDs:
 *      ["pinned", id, "unpinned", id] or [{pinned:{}}, id, {unpinned:{}}, id],
 *      customInfo.iconType.emoji }
 *  - Item: { id, parentID, title, childrenIds, customInfo, data }
 *      data.tab       = { savedURL, savedTitle }      -> tab
 *      data.list      = {}                            -> folder (nestable)
 *      data.splitView = { ... }                       -> children flattened
 *      data.tabGroup  = { ... }                       -> folder
 *      data.itemContainer = pinned/unpinned root      -> traversed from Space
 *      anything else (easel, arcDocument, ...)        -> skipped
 *  - Favorites are the `topAppsContainerIDs` roots (shared across Spaces).
 *
 * Everything here is pure and DOM-free so it can be unit-tested with Node.
 */

export interface ArcImportTab {
  type: 'tab'
  url: string
  title: string
}

export interface ArcImportFolder {
  type: 'folder'
  title: string
  emoji?: string
  items: ArcImportItem[]
}

export type ArcImportItem = ArcImportTab | ArcImportFolder

export interface ArcImportSpace {
  title: string
  emoji?: string
  /** Persistent (Arc "Pinned"/Essentials) items, folders nested to any depth. */
  pinned: ArcImportItem[]
  /** Temporary (Arc "Today"/unpinned) tabs, flattened. */
  today: ArcImportTab[]
}

export interface ArcImportPlan {
  format: 'arc-sidebar'
  favorites: ArcImportTab[]
  spaces: ArcImportSpace[]
  stats: {
    spaces: number
    folders: number
    pinnedTabs: number
    todayTabs: number
    favorites: number
  }
}

const MAX_DEPTH = 64
const MAX_TABS = 10000
const MAX_FOLDERS = 4000

type Rec = Record<string, unknown>

function asRec(value: unknown): Rec | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : null
}

/** Arc stores Swift dictionaries as flat [key, value, key, value, ...] arrays. */
function pairs(list: unknown): Array<[unknown, unknown]> {
  if (!Array.isArray(list)) return []
  const out: Array<[unknown, unknown]> = []
  for (let i = 0; i + 1 < list.length; i += 2) out.push([list[i], list[i + 1]])
  return out
}

const TITLE_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g
const MAX_ARC_TITLE_LENGTH = 200
const MAX_ARC_URL_LENGTH = 4096

function cleanTitle(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(TITLE_CONTROL_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ARC_TITLE_LENGTH)
    .trim()
}

/** Only web/file URLs are importable as tabs (no arc://, javascript:, etc.). */
export function normalizeArcUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_ARC_URL_LENGTH) return null
  // Reject raw control characters (tabs/newlines/NUL) instead of letting the
  // URL parser silently strip or reinterpret them.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    if (!/^(https?|file):$/.test(parsed.protocol)) return null
    return parsed.href
  } catch {
    return null
  }
}

function iconEmoji(customInfo: unknown): string | undefined {
  const info = asRec(customInfo)
  const iconType = asRec(info?.iconType)
  if (!iconType) return undefined
  for (const key of ['emoji', 'emoji_v2']) {
    const value = iconType[key]
    if (typeof value === 'string') {
      const cleaned = cleanTitle(value).slice(0, 8).trim()
      if (cleaned) return cleaned
    }
  }
  return undefined
}

/** True when the parsed JSON looks like an Arc StorableSidebar export. */
export function isArcSidebarExport(value: unknown): boolean {
  const root = asRec(value)
  if (!root) return false
  const sidebar = asRec(root.sidebar) ?? root
  return Array.isArray(sidebar.containers)
}

function sidebarRoot(value: unknown): Rec {
  const root = asRec(value)
  if (!root) throw new Error('This file is not an Arc StorableSidebar.json export.')
  const sidebar = asRec(root.sidebar) ?? root
  if (!Array.isArray(sidebar.containers)) {
    throw new Error('This file is not an Arc StorableSidebar.json export.')
  }
  return sidebar
}

/** The `global` sidebar container(s); Little Arc window sidebars are skipped. */
function mainContainers(sidebar: Rec): Rec[] {
  const raw = sidebar.containers
  if (!Array.isArray(raw)) return []
  const isContainer = (x: Rec | null): x is Rec =>
    Boolean(x && (Array.isArray(x.spaces) || Array.isArray(x.items)))
  // On-disk format: a flat pair list of kind marker ({global: {}} or
  // {littleBrowser: {}}) -> container. Little Arc window sidebars only hold
  // transient untitled tabs, so only `global` containers are imported.
  const hasMarkers = raw.some((entry) => {
    const rec = asRec(entry)
    return Boolean(rec && ('global' in rec || 'littleBrowser' in rec))
  })
  if (hasMarkers) {
    const out: Rec[] = []
    for (const [kindRaw, containerRaw] of pairs(raw)) {
      const kind = asRec(kindRaw)
      const container = asRec(containerRaw)
      if (!kind || !container || !('global' in kind)) continue
      if (isContainer(container)) out.push(container)
    }
    return out
  }
  // Tolerate exports that stored the container objects directly without the
  // kind markers.
  return raw.map(asRec).filter((x): x is Rec => isContainer(x))
}

function looksLikeItem(x: unknown): boolean {
  const rec = asRec(x)
  if (!rec || typeof rec.id !== 'string') return false
  return 'data' in rec || 'childrenIds' in rec || 'parentID' in rec
}

function buildItemMap(rawItems: unknown): Map<string, Rec> {
  const map = new Map<string, Rec>()
  const add = (entry: Rec | null): void => {
    if (!entry || typeof entry.id !== 'string' || map.has(entry.id)) return
    map.set(entry.id, entry)
  }
  if (!Array.isArray(rawItems)) return map
  if (rawItems.some(looksLikeItem)) {
    for (const entry of rawItems) add(asRec(entry))
  } else {
    for (const [, value] of pairs(rawItems)) add(asRec(value))
  }
  return map
}

function looksLikeSpace(x: unknown): boolean {
  const rec = asRec(x)
  if (!rec || typeof rec.id !== 'string') return false
  return (
    'title' in rec ||
    'containerIDs' in rec ||
    'newContainerIDs' in rec ||
    'profile' in rec ||
    'customInfo' in rec
  )
}

function parseSpaceEntries(rawSpaces: unknown): Array<{ id: string; space: Rec }> {
  const out: Array<{ id: string; space: Rec }> = []
  if (!Array.isArray(rawSpaces)) return out
  if (rawSpaces.some(looksLikeSpace)) {
    for (const entry of rawSpaces) {
      const rec = asRec(entry)
      if (rec && typeof rec.id === 'string') out.push({ id: rec.id, space: rec })
    }
  } else {
    for (const [, value] of pairs(rawSpaces)) {
      const rec = asRec(value)
      if (rec && typeof rec.id === 'string') out.push({ id: rec.id, space: rec })
    }
  }
  return out
}

function containerKind(key: unknown): 'pinned' | 'unpinned' | null {
  if (typeof key === 'string') {
    return key === 'pinned' ? 'pinned' : key === 'unpinned' ? 'unpinned' : null
  }
  const rec = asRec(key)
  if (!rec) return null
  if ('pinned' in rec) return 'pinned'
  if ('unpinned' in rec) return 'unpinned'
  return null
}

/** Pinned / unpinned root item ids referenced by a Space. */
function spaceRoots(space: Rec): { pinned: Set<string>; unpinned: Set<string> } {
  const pinned = new Set<string>()
  const unpinned = new Set<string>()
  const addPairs = (raw: unknown): void => {
    if (!Array.isArray(raw)) return
    for (const [key, value] of pairs(raw)) {
      if (typeof value !== 'string' || !value) continue
      const kind = containerKind(key)
      if (kind === 'pinned') pinned.add(value)
      else if (kind === 'unpinned') unpinned.add(value)
    }
  }
  addPairs(space.containerIDs)
  addPairs(space.newContainerIDs)
  // Dictionary form fallback: { pinned: "id", unpinned: "id" }
  for (const key of ['containerIDs', 'newContainerIDs']) {
    const dict = asRec(space[key])
    if (!dict) continue
    if (typeof dict.pinned === 'string' && dict.pinned) pinned.add(dict.pinned)
    if (typeof dict.unpinned === 'string' && dict.unpinned) unpinned.add(dict.unpinned)
  }
  return { pinned, unpinned }
}

function flattenTabs(items: ArcImportItem[]): ArcImportTab[] {
  const tabs: ArcImportTab[] = []
  for (const item of items) {
    if (item.type === 'tab') tabs.push(item)
    else tabs.push(...flattenTabs(item.items))
  }
  return tabs
}

function countPlan(plan: Omit<ArcImportPlan, 'stats'>): ArcImportPlan['stats'] {
  let folders = 0
  let pinnedTabs = 0
  let todayTabs = 0
  const walk = (items: ArcImportItem[]): void => {
    for (const item of items) {
      if (item.type === 'tab') pinnedTabs++
      else {
        folders++
        walk(item.items)
      }
    }
  }
  for (const space of plan.spaces) {
    walk(space.pinned)
    todayTabs += space.today.length
  }
  return { spaces: plan.spaces.length, folders, pinnedTabs, todayTabs, favorites: plan.favorites.length }
}

/**
 * Converts a parsed StorableSidebar.json into an import plan.
 * Never throws on malformed items (they are skipped); throws a friendly Error
 * when the document is not an Arc sidebar export or contains no Spaces.
 */
export function parseArcSidebar(value: unknown): ArcImportPlan {
  const sidebar = sidebarRoot(value)
  const containers = mainContainers(sidebar)
  const favorites: ArcImportTab[] = []
  const favoriteUrls = new Set<string>()
  const spaces: ArcImportSpace[] = []
  const seenSpaceIds = new Set<string>()
  let totalTabs = 0
  let totalFolders = 0

  for (const container of containers) {
    const items = buildItemMap(container.items)
    const childrenCache = new Map<string, Rec[]>()
    const childrenOf = (parentId: string): Rec[] => {
      const cached = childrenCache.get(parentId)
      if (cached) return cached
      const parent = items.get(parentId)
      let children: Rec[] = []
      if (parent && Array.isArray(parent.childrenIds)) {
        for (const childId of parent.childrenIds) {
          if (typeof childId !== 'string') continue
          const child = items.get(childId)
          if (child) children.push(child)
        }
      }
      if (children.length === 0) {
        // Fallback for exports that only carry parentID links.
        children = []
        for (const item of items.values()) {
          if (item.parentID === parentId) children.push(item)
        }
      }
      childrenCache.set(parentId, children)
      return children
    }

    const convert = (
      parentId: string,
      depth: number,
      visited: Set<string>,
      keepFolders: boolean
    ): ArcImportItem[] => {
      const out: ArcImportItem[] = []
      if (depth > MAX_DEPTH) return out
      for (const item of childrenOf(parentId)) {
        const id = typeof item.id === 'string' ? item.id : ''
        if (!id || visited.has(id)) continue
        visited.add(id)
        if (totalTabs >= MAX_TABS && totalFolders >= MAX_FOLDERS) break
        const data = asRec(item.data) ?? {}
        if (data.tab) {
          if (totalTabs >= MAX_TABS) continue
          const tabData = asRec(data.tab) ?? {}
          const url = normalizeArcUrl(tabData.savedURL)
          if (!url) continue
          const title = cleanTitle(item.title) || cleanTitle(tabData.savedTitle) || url
          out.push({ type: 'tab', url, title })
          totalTabs++
          continue
        }
        if (data.list || data.tabGroup) {
          const sub = convert(id, depth + 1, visited, keepFolders)
          if (sub.length === 0) continue
          // Today tabs and Favorites have no folders: flatten them.
          if (!keepFolders || totalFolders >= MAX_FOLDERS) {
            out.push(...sub)
            continue
          }
          totalFolders++
          const folder: ArcImportFolder = {
            type: 'folder',
            title: cleanTitle(item.title) || 'Folder',
            items: sub
          }
          const emoji = iconEmoji(item.customInfo)
          if (emoji) folder.emoji = emoji
          out.push(folder)
          continue
        }
        if (data.splitView) {
          // Arc split views hold two tabs side by side -> both tabs, in order.
          out.push(...convert(id, depth + 1, visited, keepFolders))
          continue
        }
        // easel / arcDocument / itemContainer / unknown: skipped.
      }
      return out
    }

    // Favorites (top apps) are app-wide: flatten any folders inside them.
    const rawTopApps = container.topAppsContainerIDs
    const topIds: string[] = []
    if (Array.isArray(rawTopApps)) {
      if (rawTopApps.length > 0 && rawTopApps.every((x) => typeof x === 'string')) {
        for (const id of rawTopApps) if (typeof id === 'string') topIds.push(id)
      } else {
        for (const [, value] of pairs(rawTopApps)) {
          if (typeof value === 'string') topIds.push(value)
        }
      }
    }
    for (const rootId of topIds) {
      const visited = new Set<string>([rootId])
      const tabs = flattenTabs(convert(rootId, 0, visited, false))
      for (const tab of tabs) {
        if (favoriteUrls.has(tab.url)) continue
        favoriteUrls.add(tab.url)
        favorites.push(tab)
      }
    }

    const entries = parseSpaceEntries(container.spaces)
    for (const { id: spaceId, space } of entries) {
      if (seenSpaceIds.has(spaceId)) continue
      seenSpaceIds.add(spaceId)
      const index = spaces.length
      const roots = spaceRoots(space)
      const pinned: ArcImportItem[] = []
      for (const rootId of roots.pinned) {
        const visited = new Set<string>([rootId])
        pinned.push(...convert(rootId, 0, visited, true))
      }
      const today: ArcImportTab[] = []
      for (const rootId of roots.unpinned) {
        const visited = new Set<string>([rootId])
        today.push(...flattenTabs(convert(rootId, 0, visited, false)))
      }
      const imported: ArcImportSpace = {
        title: cleanTitle(space.title) || `Space ${index + 1}`,
        pinned,
        today
      }
      const emoji = iconEmoji(space.customInfo)
      if (emoji) imported.emoji = emoji
      spaces.push(imported)
    }
  }

  if (spaces.length === 0) {
    throw new Error('No Arc Spaces were found in this StorableSidebar.json export.')
  }
  const base = { format: 'arc-sidebar' as const, favorites, spaces }
  return { ...base, stats: countPlan(base) }
}
