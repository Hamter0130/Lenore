import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, FolderPlus, Ungroup } from 'lucide-react'
import type { AppSnapshot, TabFolder, TabGroupMenuTarget } from '../../../shared/types'
import {
  DEFAULT_TAB_GROUP_EMOJI,
  TAB_GROUP_COLORS,
  TAB_GROUP_EMOJIS,
  folderSubtreeIds,
  tabGroupColor
} from '../../../shared/tabGroups'

/**
 * What the menu was opened for:
 *  - `tab`: right-click on a tab in a horizontal strip (Classic top bar or
 *    Compact favicon slot). Offers "New group", "New group with next tab",
 *    "Add to group" for every group of the Space, and "Remove from group".
 *  - `group`: right-click on a group chip. Offers rename, glyph, colour,
 *    collapse/expand and ungroup.
 */
export type { TabGroupMenuTarget } from '../../../shared/types'

/** Margin kept between the menu and the window edges while clamping. */
const VIEWPORT_MARGIN = 8
/** Gap between a trigger pill's bottom edge and the top of its menu. */
const ANCHOR_GAP = 6

/**
 * Anchor for a menu opened from a trigger pill (group chip / folder row):
 * directly below the pill, left-aligned with its left edge. The overlay view
 * clamps the menu into the window, so this never needs to move the strip.
 * Falls back to the pointer position when no element rectangle is available.
 */
export function groupMenuAnchor(
  el: Element | null,
  fallbackX: number,
  fallbackY: number
): { x: number; y: number } {
  if (!el) return { x: Math.round(fallbackX), y: Math.round(fallbackY) }
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 && rect.height <= 0) {
    return { x: Math.round(fallbackX), y: Math.round(fallbackY) }
  }
  return { x: Math.round(rect.left), y: Math.round(rect.bottom + ANCHOR_GAP) }
}

interface TabGroupMenuProps {
  snapshot: AppSnapshot
  activeSpaceId: string
  target: TabGroupMenuTarget
  onClose: () => void
}

const itemClass =
  'w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left hover:bg-white/10 transition'
const sectionLabel =
  'px-2 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-500'

const hexToRgba = (hex: string, alpha: number): string => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return `rgba(167, 139, 250, ${alpha})`
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

function groupMemberCount(snapshot: AppSnapshot, folder: TabFolder): number {
  const spaceFolders = snapshot.folders.filter((f) => f.spaceId === folder.spaceId)
  const ids = folderSubtreeIds(spaceFolders, folder.id)
  return snapshot.tabs.filter((t) => t.tier === 'pinned' && t.folderId && ids.has(t.folderId)).length
}

export const TabGroupMenu: React.FC<TabGroupMenuProps> = ({
  snapshot,
  activeSpaceId,
  target,
  onClose
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  // Bumped when the overlay view is resized so the clamp re-runs against the
  // new window size (the overlay is full-window, its size follows the window).
  const [, setViewportTick] = useState(0)

  useEffect(() => {
    const onResize = (): void => setViewportTick((n) => n + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const folders = useMemo(
    () =>
      snapshot.folders
        .filter((f) => f.spaceId === activeSpaceId)
        .slice()
        .sort((a, b) => a.order - b.order),
    [snapshot.folders, activeSpaceId]
  )

  const tab = target.kind === 'tab' ? snapshot.tabs.find((t) => t.id === target.tabId) ?? null : null
  const folder =
    target.kind === 'group' ? snapshot.folders.find((f) => f.id === target.folderId) ?? null : null

  // Group rename draft (only for the group menu).
  const [draftName, setDraftName] = useState(folder?.name ?? '')
  useEffect(() => {
    setDraftName(folder?.name ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.kind === 'group' ? target.folderId : ''])

  // Anchor the menu at the target (tab pointer position, or the trigger pill's
  // left edge + bottom gap for a group) and clamp it inside the window with an
  // 8px margin so it is never clipped at an edge. This runs inside the menu's
  // own transparent overlay view, which sits above the page views: no page
  // view is hidden, nothing in the tab strip moves, and the menu cannot
  // trigger a re-layout of the shell.
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN)
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.height - VIEWPORT_MARGIN)
    const left = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(target.x, maxLeft)))
    const top = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(target.y, maxTop)))
    setPos((cur) => (cur && cur.left === left && cur.top === top ? cur : { left, top }))
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  if (!tab && !folder) return null

  // ---- actions -----------------------------------------------------------
  const createGroupWith = async (tabIds: string[]) => {
    const spaceFolders = snapshot.folders.filter((f) => f.spaceId === activeSpaceId)
    const created = await window.lenore.createFolder(
      activeSpaceId,
      `Group ${spaceFolders.length + 1}`,
      DEFAULT_TAB_GROUP_EMOJI,
      null
    )
    tabIds.forEach((id, index) => {
      window.lenore.moveTab(id, {
        tier: 'pinned',
        folderId: created.id,
        spaceId: activeSpaceId,
        ...(index > 0 ? { targetTabId: tabIds[0], position: 'after' as const } : {})
      })
    })
    onClose()
  }

  const addToGroup = (folderId: string) => {
    if (!tab) return
    window.lenore.moveTab(tab.id, { tier: 'pinned', folderId, spaceId: activeSpaceId })
    onClose()
  }

  const removeFromGroup = () => {
    if (!tab) return
    window.lenore.moveTab(tab.id, { tier: 'pinned', folderId: null, spaceId: activeSpaceId })
    onClose()
  }

  const commitRename = () => {
    if (!folder) return
    const trimmed = draftName.trim()
    if (trimmed && trimmed !== folder.name) window.lenore.updateFolder(folder.id, { name: trimmed })
  }

  const tabBody = tab ? (
    <>
      <div className="px-2 pb-1 pt-0.5">
        <span className="block truncate text-[11px] font-medium text-zinc-400">
          {tab.customTitle || tab.title || tab.url}
        </span>
      </div>
      <button
        type="button"
        data-group-action="new"
        className={itemClass}
        onClick={() => void createGroupWith([tab.id])}
        title="Create a new group containing this tab (moves it to Pinned)"
      >
        <FolderPlus className="h-3.5 w-3.5 shrink-0 opacity-75" />
        <span className="flex-1">New group with this tab</span>
      </button>
      {target.kind === 'tab' && target.nextTabId && (
        <button
          type="button"
          data-group-action="new-with-next"
          className={itemClass}
          onClick={() => void createGroupWith([tab.id, target.nextTabId as string])}
          title="Create a new group containing this tab and the next one"
        >
          <FolderPlus className="h-3.5 w-3.5 shrink-0 opacity-75" />
          <span className="flex-1">New group with next tab</span>
        </button>
      )}
      {folders.length > 0 && (
        <>
          <div className="my-1 h-px bg-white/10" />
          <div className={sectionLabel}>Add to group</div>
          <div className="max-h-44 overflow-y-auto">
            {folders.map((f) => {
              const active = tab.folderId === f.id
              const count = groupMemberCount(snapshot, f)
              return (
                <button
                  key={f.id}
                  type="button"
                  data-group-action={`add:${f.id}`}
                  className={itemClass}
                  onClick={() => addToGroup(f.id)}
                  title={`Move this tab into ${f.name}`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tabGroupColor(f) }}
                  />
                  <span className="shrink-0 text-[12px] leading-none">{f.emoji}</span>
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-500">
                    {count}
                  </span>
                  {active && <Check className="h-3 w-3 shrink-0 opacity-80" />}
                </button>
              )
            })}
          </div>
        </>
      )}
      {tab.folderId && folders.some((f) => f.id === tab.folderId) && (
        <>
          <div className="my-1 h-px bg-white/10" />
          <button
            type="button"
            data-group-action="remove"
            className={itemClass}
            onClick={removeFromGroup}
            title="Take this tab out of its group (it stays pinned)"
          >
            <Ungroup className="h-3.5 w-3.5 shrink-0 opacity-75" />
            <span className="flex-1">Remove from group</span>
          </button>
        </>
      )}
      {tab.tier !== 'pinned' && (
        <div className="px-2 pb-0.5 pt-1 text-[10px] leading-snug text-zinc-500">
          Grouping moves this tab to Pinned so the sidebar and tab strip agree.
        </div>
      )}
    </>
  ) : null

  const groupBody = folder ? (
    (() => {
      const currentColor = tabGroupColor(folder)
      const count = groupMemberCount(snapshot, folder)
      return (
        <>
          <div className="flex items-center gap-2 px-2 pb-1 pt-0.5">
            <span className="shrink-0 text-[13px] leading-none">{folder.emoji}</span>
            <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-zinc-400">
              {folder.name}
            </span>
            <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-500">
              {count} {count === 1 ? 'tab' : 'tabs'}
            </span>
          </div>
          <input
            data-group-rename
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitRename()
                ;(e.currentTarget as HTMLInputElement).blur()
              }
              if (e.key === 'Escape') {
                setDraftName(folder.name)
                ;(e.currentTarget as HTMLInputElement).blur()
                e.stopPropagation()
              }
            }}
            placeholder="Group name"
            aria-label="Group name"
            className="mx-1 mb-1 w-[calc(100%-8px)] rounded-lg border border-white/15 bg-black/35 px-2 py-1.5 text-xs text-white outline-none focus:border-violet-400"
          />
          <button
            type="button"
            data-group-action={folder.collapsed ? 'expand' : 'collapse'}
            className={itemClass}
            onClick={() => {
              window.lenore.updateFolder(folder.id, { collapsed: !folder.collapsed })
              onClose()
            }}
          >
            <span
              className={`inline-block h-3 w-3 shrink-0 opacity-75 transition-transform ${
                folder.collapsed ? '' : 'rotate-90'
              }`}
              aria-hidden
            >
              ›
            </span>
            <span className="flex-1">{folder.collapsed ? 'Expand group' : 'Collapse group'}</span>
          </button>
          <div className="my-1 h-px bg-white/10" />
          <div className={sectionLabel}>Colour</div>
          <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1.5">
            {TAB_GROUP_COLORS.map((color) => {
              const selected = color.toLowerCase() === currentColor.toLowerCase()
              return (
                <button
                  key={color}
                  type="button"
                  data-group-color={color}
                  data-selected={selected ? 'true' : undefined}
                  aria-label={`Group colour ${color}`}
                  aria-pressed={selected}
                  title={color}
                  onClick={() => window.lenore.updateFolder(folder.id, { color })}
                  className="flex h-5 w-5 items-center justify-center rounded-full transition hover:scale-110"
                  style={{
                    backgroundColor: color,
                    boxShadow: selected ? `0 0 0 2px #18181b, 0 0 0 3.5px ${color}` : 'none'
                  }}
                >
                  {selected && <Check className="h-3 w-3 text-zinc-950" strokeWidth={3} />}
                </button>
              )
            })}
          </div>
          <div className={sectionLabel}>Label glyph</div>
          <div className="flex flex-wrap items-center gap-0.5 px-2 pb-1.5">
            {TAB_GROUP_EMOJIS.map((emoji) => {
              const selected = emoji === folder.emoji
              return (
                <button
                  key={emoji}
                  type="button"
                  data-group-emoji={emoji}
                  data-selected={selected ? 'true' : undefined}
                  aria-label={`Group glyph ${emoji}`}
                  aria-pressed={selected}
                  onClick={() => window.lenore.updateFolder(folder.id, { emoji })}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[13px] transition hover:bg-white/10"
                  style={selected ? { backgroundColor: hexToRgba(currentColor, 0.32) } : undefined}
                >
                  {emoji}
                </button>
              )
            })}
          </div>
          <div className="my-1 h-px bg-white/10" />
          <button
            type="button"
            data-group-action="ungroup"
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left text-rose-300 hover:bg-rose-500/25 transition"
            onClick={() => {
              window.lenore.deleteFolder(folder.id)
              onClose()
            }}
            title="Delete the group — its tabs stay open and pinned"
          >
            <Ungroup className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1">Ungroup (tabs stay pinned)</span>
          </button>
        </>
      )
    })()
  ) : null

  // Rendered inline in the overlay view's own document (not portaled into the
  // shell): the overlay is a transparent full-window WebContentsView above the
  // page views, so the transparent backdrop below only needs to catch
  // outside clicks / right-clicks and ask main to dismiss the menu.
  return (
    <>
      <div
        className="fixed inset-0 z-[80]"
        data-group-menu-backdrop
        onMouseDown={onClose}
        onContextMenu={(e) => {
          e.preventDefault()
          onClose()
        }}
      />
      <div
        ref={menuRef}
        role="menu"
        data-tab-group-menu={target.kind}
        data-group-menu-folder={folder ? folder.id : undefined}
        data-group-menu-color={folder ? tabGroupColor(folder) : undefined}
        className="lenore-surface fixed z-[81] w-60 border border-white/15 bg-zinc-900 p-1.5 text-white shadow-2xl"
        style={{
          left: pos?.left ?? target.x,
          top: pos?.top ?? target.y,
          visibility: pos ? 'visible' : 'hidden'
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        {tabBody}
        {groupBody}
      </div>
    </>
  )
}

export default TabGroupMenu
