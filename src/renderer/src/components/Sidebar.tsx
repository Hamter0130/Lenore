import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Archive,
  Bookmark,
  Check,
  ChevronRight,
  Columns2,
  EyeOff,
  FolderPlus,
  Globe,
  History,
  KeyRound,
  Layers,
  Moon,
  Palette,
  PanelTop,
  PenLine,
  Pin,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import type {
  AppViewSnapshot,
  BrowserTab,
  SettingsTab,
  Space,
  TabFolder
} from '../../../shared/types'
import {
  SpaceEditPopover,
  anchorFromRect,
  type SpaceEditorAnchor,
  type SpaceEditorBounds
} from './SpaceEditPopover'
import { HOME_URL, isHomeUrl } from '../../../shared/internalPages'
import { formatMemoryMb, normalizeMemoryBadgeThreshold } from '../../../shared/memoryFormat'
import {
  buildHorizontalStrip,
  DEFAULT_TAB_GROUP_EMOJI,
  tabGroupColor
} from '../../../shared/tabGroups'
import { getFloatingAccent } from '../themeAccent'
import { useMemorySnapshot } from '../useMemorySnapshot'
import homeLogoUrl from '../assets/lenore-flame.png'
import { MediaBar } from './MediaBar'
import { groupMenuAnchor } from './TabGroupMenu'
import { formatShortcutHint } from '../../../shared/shortcutRegistry'

interface SidebarProps {
  snapshot: AppViewSnapshot
  activeSpace: Space
  collapsed: boolean
  autoHideEnabled: boolean
  /** True when rendered inside the floating glass overlay view (anchor coordinates are view-local). */
  floating?: boolean
  /**
   * Ink appearance resolved from the actual sidebar surface (the page behind a
   * Frosted pane can flip its ink between light and dark independently of the
   * Space contrast).
   */
  surfaceLight?: boolean
  onDraggingChange?: (dragging: boolean) => void
  onOpenCommandBar: () => void
  onOpenThemeStudio: () => void
  onOpenSettings: (tab?: SettingsTab) => void
  onOpenAtc: () => void
  onCreateSpace: () => void
  onOpenPrivacy: () => void
  onOpenPasswords: () => void
}

type DragPayload =
  | { kind: 'tab'; tabId: string }
  | { kind: 'folder'; folderId: string }
  | null

type DropTarget =
  | { zone: 'favorites'; targetTabId?: string; position?: 'before' | 'after' }
  | { zone: 'pinned-root' }
  | { zone: 'folder'; folderId: string }
  | { zone: 'tab'; tabId: string; position: 'before' | 'after' }
  | { zone: 'today-root' }
  | null

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  snapshot,
  activeSpace,
  collapsed,
  autoHideEnabled,
  floating = false,
  surfaceLight,
  onDraggingChange,
  onOpenCommandBar,
  onOpenThemeStudio,
  onOpenSettings,
  onOpenAtc,
  onCreateSpace,
  onOpenPrivacy,
  onOpenPasswords
}) => {
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null)
  const [renameFolderText, setRenameFolderText] = useState('')
  const [creatingFolderParent, setCreatingFolderParent] = useState<string | null | undefined>(
    undefined
  )
  const [newFolderName, setNewFolderName] = useState('')

  const [dragPayload, setDragPayload] = useState<DragPayload>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget>(null)
  // Right-click menu shared by every tab row (favorites, pinned, folder, today).
  const [tabMenu, setTabMenu] = useState<{ tabId: string; x: number; y: number } | null>(null)
  // Left-click profile editor (name + icon) anchored to the Space chip clicked.
  const [spaceEditor, setSpaceEditor] = useState<{
    spaceId: string
    anchor: SpaceEditorAnchor
    bounds?: SpaceEditorBounds
  } | null>(null)
  // Folder (tab group) context menu: the same menu the horizontal bars use is
  // painted by main in its own overlay view above the page views (rename /
  // colour / emoji / collapse / ungroup behave identically in every view).
  const hoverExpandTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!tabMenu) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabMenu(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tabMenu])

  // Live RAM samples (pushed by main only while this sidebar is on screen).
  const memory = useMemorySnapshot()
  const memoryByTab = useMemo(() => {
    const map = new Map<string, number>()
    if (memory) for (const sample of memory.tabs) map.set(sample.tabId, sample.memoryMb)
    return map
  }, [memory])
  const badgeThresholdMb = normalizeMemoryBadgeThreshold(snapshot.settings.memoryBadgeThresholdMb)
  const awakeCount = memory ? memory.awakeTabs : snapshot.stats.awakeTabs
  const sleepingCount = memory ? memory.sleepingTabs : snapshot.stats.sleepingTabs
  const totalMemMb = memory ? memory.totalMemoryMb : snapshot.stats.totalMemoryMb

  const openTabMenu = (tabId: string, e: React.MouseEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    const menuWidth = 208
    const menuHeight = 460
    setTabMenu({
      tabId,
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight - 8))
    })
  }

  // Frosted glass resolves its light/dark look from the surface luminance
  // (passed in by the floating overlay); docked and other styles follow contrast.
  const isLightBg = surfaceLight ?? activeSpace.theme.contrast === 'dark'
  // Text/icon ink comes from the panel's theme tokens (index.css): crisp white
  // on the dark frosted pane, #14151a / #4b5563 on the light frosted pane.
  const textPrimary = 'side-ink'
  const textMuted = 'side-muted'
  // Translucent glass tiles + active rows come from the shared sidebar token
  // classes (index.css, `.lnr-side-tile*`): quiet accent-tinted pills with a
  // soft inner luminance instead of flat white slabs.
  const tileBg = 'lnr-side-tile'
  const activeTileBg = 'lnr-side-tile lnr-side-tile--active'
  // In the floating Acrylic/Solid sidebar the selected space / active tab pill
  // picks up the space accent too, so the overlay echoes the theme like the
  // rest of the chrome. Floating Frosted keeps neutral white pills (the
  // reference fog card has no accent-tinted pills), docked keeps its own.
  const floatingAccent =
    floating && activeSpace.theme.glassStyle !== 'frosted'
      ? getFloatingAccent(activeSpace.theme, isLightBg)
      : null
  const floatingActiveStyle: React.CSSProperties | undefined = floatingAccent
    ? {
        backgroundColor: floatingAccent.activeFill,
        borderColor: floatingAccent.activeBorder,
        boxShadow: floatingAccent.activeShadow,
        color: floatingAccent.activeText
      }
    : undefined

  // Left-clicking a Space (profile) chip switches to that Space immediately.
  // Right-clicking opens the name + icon editor anchored to the chip (clicking
  // the same chip again toggles it closed); the OS context menu is suppressed.
  const openSpaceEditor = (e: React.MouseEvent<HTMLElement>, spaceId: string): void => {
    e.preventDefault()
    e.stopPropagation()
    const anchor = anchorFromRect(e.currentTarget.getBoundingClientRect())
    // The expanded sidebar is the only area the shell paints outside the
    // native page view in docked mode, so keep the portaled editor inside it.
    // The collapsed rail has no room; it keeps the viewport fallback.
    const sidebarRect = collapsed
      ? null
      : e.currentTarget.closest('aside')?.getBoundingClientRect() ?? null
    const bounds: SpaceEditorBounds | undefined = sidebarRect
      ? {
          left: sidebarRect.left,
          top: sidebarRect.top,
          right: sidebarRect.right,
          bottom: sidebarRect.bottom
        }
      : undefined
    setSpaceEditor((cur) => (cur?.spaceId === spaceId ? null : { spaceId, anchor, bounds }))
  }
  const switchToSpace = (spaceId: string): void => {
    setSpaceEditor(null)
    if (spaceId === activeSpace.id) return
    void window.lenore.switchSpace(spaceId)
  }
  const editedSpace = spaceEditor
    ? snapshot.spaces.find((sp) => sp.id === spaceEditor.spaceId) || null
    : null
  const spaceEditorNode =
    spaceEditor && editedSpace ? (
      <SpaceEditPopover
        key={spaceEditor.spaceId}
        space={editedSpace}
        isCurrent={editedSpace.id === activeSpace.id}
        anchor={spaceEditor.anchor}
        bounds={spaceEditor.bounds}
        accent={activeSpace.theme.accent}
        onSwitch={() => void window.lenore.switchSpace(editedSpace.id)}
        onClose={() => setSpaceEditor(null)}
      />
    ) : null

  const favoriteTabs = snapshot.tabs
    .filter((t) => t.tier === 'favorite')
    .sort((a, b) => a.order - b.order)

  const pinnedTabs = snapshot.tabs
    .filter((t) => t.tier === 'pinned' && t.spaceId === activeSpace.id)
    .sort((a, b) => a.order - b.order)

  const todayTabs = snapshot.tabs
    .filter((t) => t.tier === 'today' && t.spaceId === activeSpace.id)
    .sort((a, b) => a.order - b.order)

  const spaceFolders = snapshot.folders
    .filter((f) => f.spaceId === activeSpace.id)
    .sort((a, b) => a.order - b.order)

  const clearHoverExpand = () => {
    if (hoverExpandTimerRef.current) {
      window.clearTimeout(hoverExpandTimerRef.current)
      hoverExpandTimerRef.current = null
    }
  }

  const endDrag = () => {
    clearHoverExpand()
    setDragPayload(null)
    setDropTarget(null)
    onDraggingChange?.(false)
    // If the drag ended over an edge zone of the page area, main commits the
    // split; otherwise this just stops cursor tracking.
    window.lenore.endTabDrag()
  }

  const isDescendantFolder = (ancestorId: string, candidateId: string | null): boolean => {
    let cursor = candidateId
    while (cursor) {
      if (cursor === ancestorId) return true
      const f = spaceFolders.find((x) => x.id === cursor)
      cursor = f ? f.parentId : null
    }
    return false
  }

  const startRename = (tab: BrowserTab) => {
    setRenamingTabId(tab.id)
    setRenameText(tab.customTitle || tab.title)
  }

  const commitRename = (tabId: string) => {
    const trimmed = renameText.trim()
    window.lenore.updateTabMeta(tabId, { customTitle: trimmed || undefined })
    setRenamingTabId(null)
  }

  const commitFolderRename = (folderId: string) => {
    const trimmed = renameFolderText.trim()
    if (trimmed) {
      window.lenore.updateFolder(folderId, { name: trimmed })
    }
    setRenamingFolderId(null)
  }

  const handleCreateFolder = (parentId: string | null) => {
    if (!newFolderName.trim()) {
      setCreatingFolderParent(undefined)
      return
    }
    void window.lenore.createFolder(
      activeSpace.id,
      newFolderName.trim(),
      DEFAULT_TAB_GROUP_EMOJI,
      parentId
    )
    setNewFolderName('')
    setCreatingFolderParent(undefined)
  }

  const renderFavicon = (tab: BrowserTab, size = 'w-4 h-4') => {
    if (tab.easelId) {
      return <Layers className={`${size} text-amber-300 shrink-0`} />
    }
    if (isHomeUrl(tab.url)) {
      return (
        <img
          src={homeLogoUrl}
          alt=""
          draggable={false}
          className={`${size} shrink-0 object-contain`}
        />
      )
    }
    if (tab.favicon) {
      return (
        <img
          src={tab.favicon}
          alt=""
          className={`${size} rounded-sm shrink-0 object-contain`}
          onError={(e) => {
            ;(e.currentTarget as HTMLImageElement).style.display = 'none'
          }}
        />
      )
    }
    return <Globe className={`${size} opacity-70 shrink-0`} />
  }

  const handleDropOnFavorites = (e: React.DragEvent, targetTabId?: string) => {
    e.preventDefault()
    e.stopPropagation()
    if (dragPayload?.kind === 'tab' && dragPayload.tabId !== targetTabId) {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
      const position = e.clientX - rect.left > rect.width / 2 ? 'after' : 'before'
      window.lenore.moveTab(dragPayload.tabId, {
        tier: 'favorite',
        folderId: null,
        targetTabId,
        position: targetTabId ? position : 'after'
      })
    }
    endDrag()
  }

  const handleDropOnPinnedRoot = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (dragPayload?.kind === 'tab') {
      window.lenore.moveTab(dragPayload.tabId, {
        tier: 'pinned',
        folderId: null,
        spaceId: activeSpace.id
      })
    } else if (dragPayload?.kind === 'folder') {
      window.lenore.moveFolder(dragPayload.folderId, { parentId: null })
    }
    endDrag()
  }

  const handleDropOnTodayRoot = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (dragPayload?.kind === 'tab') {
      window.lenore.moveTab(dragPayload.tabId, {
        tier: 'today',
        folderId: null,
        spaceId: activeSpace.id
      })
    }
    endDrag()
  }

  const handleDropOnFolder = (e: React.DragEvent, folder: TabFolder) => {
    e.preventDefault()
    e.stopPropagation()
    if (dragPayload?.kind === 'tab') {
      window.lenore.moveTab(dragPayload.tabId, {
        tier: 'pinned',
        folderId: folder.id,
        spaceId: activeSpace.id
      })
    } else if (dragPayload?.kind === 'folder') {
      if (
        dragPayload.folderId !== folder.id &&
        !isDescendantFolder(dragPayload.folderId, folder.id)
      ) {
        window.lenore.moveFolder(dragPayload.folderId, { parentId: folder.id })
      }
    }
    endDrag()
  }

  const handleDropOnTab = (e: React.DragEvent, targetTab: BrowserTab) => {
    e.preventDefault()
    e.stopPropagation()
    if (dragPayload?.kind !== 'tab' || dragPayload.tabId === targetTab.id) {
      endDrag()
      return
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const position = e.clientY - rect.top > rect.height / 2 ? 'after' : 'before'
    window.lenore.moveTab(dragPayload.tabId, {
      tier: targetTab.tier,
      folderId: targetTab.folderId,
      spaceId: activeSpace.id,
      targetTabId: targetTab.id,
      position
    })
    endDrag()
  }

  const renderTabRow = (tab: BrowserTab, depth = 0) => {
    const isActive = snapshot.activeTabId === tab.id
    const isInSplit = Boolean(snapshot.splitTabs?.includes(tab.id))
    const displayTitle = tab.customTitle || tab.title || getHostname(tab.url)
    const isRenaming = renamingTabId === tab.id
    const isBeingDragged = dragPayload?.kind === 'tab' && dragPayload.tabId === tab.id
    const dropHere =
      dropTarget?.zone === 'tab' && dropTarget.tabId === tab.id ? dropTarget.position : null
    // Per-tab RAM: always visible for heavy tabs (>= threshold), on hover otherwise.
    const tabMemMb = tab.easelId ? undefined : memoryByTab.get(tab.id)
    const isHeavyTab = tabMemMb !== undefined && tabMemMb >= badgeThresholdMb

    return (
      <div
        key={tab.id}
        draggable={!isRenaming}
        onContextMenu={(e) => openTabMenu(tab.id, e)}
        data-tab-row={tab.id}
        data-sleeping={tab.isSleeping && !tab.easelId ? 'true' : undefined}
        onDragStart={(e) => {
          e.stopPropagation()
          e.dataTransfer.effectAllowed = 'move'
          // Custom MIME (not text/plain) so dropping over a page can never
          // paste the payload into an input or contenteditable.
          e.dataTransfer.setData('application/x-lenore-tab', tab.id)
          setDragPayload({ kind: 'tab', tabId: tab.id })
          onDraggingChange?.(true)
          window.lenore.beginTabDrag(tab.id)
        }}
        onDragEnd={endDrag}
        onDragOver={(e) => {
          if (dragPayload?.kind !== 'tab' || dragPayload.tabId === tab.id) return
          e.preventDefault()
          e.stopPropagation()
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
          const position = e.clientY - rect.top > rect.height / 2 ? 'after' : 'before'
          setDropTarget({ zone: 'tab', tabId: tab.id, position })
        }}
        onDrop={(e) => handleDropOnTab(e, tab)}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        onClick={() => void window.lenore.activateTab(tab.id)}
        onDoubleClick={() => {
          if (tab.tier === 'pinned') startRename(tab)
        }}
        className={`lenore-tab-enter relative group flex items-center gap-2 pr-1.5 py-1.5 rounded-xl cursor-pointer transition-all duration-150 border ${
          isBeingDragged ? 'opacity-40 scale-95' : ''
        } ${
          isActive
            ? activeTileBg
            : `border-transparent ${isLightBg ? 'hover:bg-black/8' : 'hover:bg-white/10'}`
        }`}
      >
        {dropHere === 'before' && (
          <div className="pointer-events-none absolute -top-0.5 left-2 right-2 h-0.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]" />
        )}
        {dropHere === 'after' && (
          <div className="pointer-events-none absolute -bottom-0.5 left-2 right-2 h-0.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]" />
        )}

        {renderFavicon(tab)}

        {isRenaming ? (
          <input
            autoFocus
            value={renameText}
            onChange={(e) => setRenameText(e.target.value)}
            onBlur={() => commitRename(tab.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename(tab.id)
              if (e.key === 'Escape') setRenamingTabId(null)
            }}
            onClick={(e) => e.stopPropagation()}
            className="side-field flex-1 min-w-0 text-xs px-1.5 py-0.5 rounded outline-none border"
          />
        ) : (
          <span
            className={`flex-1 min-w-0 truncate text-[12.5px] ${
              isActive ? 'font-semibold' : 'font-normal'
            } ${tab.isSleeping && !tab.easelId ? 'opacity-70' : ''}`}
            title={`${displayTitle}\n${tab.url}${
              tab.isSleeping
                ? ' (Sleeping — 0 processes)'
                : tabMemMb !== undefined
                  ? ` (${tabMemMb} MB RAM)`
                  : ''
            }`}
          >
            {displayTitle}
          </span>
        )}

        {/* Status & Quick Actions */}
        <div className="flex items-center gap-0.5 shrink-0">
          {tabMemMb !== undefined && (
            <span
              data-tab-ram={tab.id}
              data-heavy={isHeavyTab ? 'true' : undefined}
              title={`This tab is using about ${tabMemMb} MB of RAM${
                isHeavyTab ? ` (at or above your ${badgeThresholdMb} MB heavy-tab threshold)` : ''
              }`}
              className={`${
                isHeavyTab ? 'inline-flex' : 'hidden group-hover:inline-flex'
              } items-center font-mono tabular-nums text-[9.5px] leading-none px-1 py-0.5 mr-0.5 rounded border ${
                isHeavyTab
                  ? 'bg-amber-400/20 text-amber-200 border-amber-300/25'
                  : isLightBg
                    ? 'bg-black/10 text-zinc-700 border-black/10'
                    : 'bg-white/10 text-white/70 border-white/10'
              }`}
            >
              {tabMemMb} MB
            </span>
          )}
          {isInSplit && (
            <span
              title="In split view"
              data-split-member={tab.id}
              className="flex p-0.5 rounded"
              style={{ color: floatingAccent?.usable }}
            >
              <Columns2 className="w-3 h-3" />
            </span>
          )}
          {tab.isAudioPlaying && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                window.lenore.tabAction(tab.id, 'mute')
              }}
              className="lnr-side-btn p-0.5 rounded"
              title={tab.isMuted ? 'Unmute' : 'Mute'}
            >
              {tab.isMuted ? (
                <VolumeX className="w-3 h-3 text-rose-400" />
              ) : (
                <Volume2 className="w-3 h-3 text-emerald-400" />
              )}
            </button>
          )}

          {tab.isSleeping && !tab.easelId && !isActive && (
            <span title="Sleeping (0 processes)" className="flex">
              <Moon className="w-2.5 h-2.5 opacity-45 group-hover:hidden" />
            </span>
          )}

          {tab.tier === 'today' && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                window.lenore.moveTab(tab.id, {
                  tier: 'pinned',
                  folderId: null,
                  spaceId: activeSpace.id
                })
              }}
              className="hidden group-hover:flex p-0.5 rounded lnr-side-btn"
              title="Pin to Space"
            >
              <Pin className="w-3 h-3" />
            </button>
          )}

          {tab.tier === 'pinned' && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                startRename(tab)
              }}
              className="hidden group-hover:flex p-0.5 rounded lnr-side-btn"
              title="Rename Pinned Tab"
            >
              <PenLine className="w-3 h-3" />
            </button>
          )}

          {!isInSplit && !isActive && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                window.lenore.splitWithTab(tab.id)
              }}
              data-split-open={tab.id}
              className="hidden group-hover:flex p-0.5 rounded lnr-side-btn"
              title="Open in split view"
            >
              <Columns2 className="w-3 h-3" />
            </button>
          )}

          {tab.tier !== 'favorite' && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                window.lenore.moveTab(tab.id, { tier: 'favorite', folderId: null })
              }}
              className="hidden group-hover:flex p-0.5 rounded lnr-side-btn"
              title="Add to Favorites"
            >
              <Star className="w-3 h-3" />
            </button>
          )}

          <button
            onClick={(e) => {
              e.stopPropagation()
              void window.lenore.closeTab(tab.id)
            }}
            className="hidden group-hover:flex p-0.5 rounded hover:bg-rose-500/30 opacity-75 hover:opacity-100"
            title="Close Tab"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>
    )
  }

  const renderFolderTree = (parentId: string | null, depth = 0): React.ReactNode => {
    const foldersHere = spaceFolders.filter((f) => f.parentId === parentId)
    return foldersHere.map((folder: TabFolder) => {
      const childTabs = pinnedTabs.filter((t) => t.folderId === folder.id)
      const folderColor = tabGroupColor(folder, spaceFolders.indexOf(folder))
      const isFolderDropTarget = dropTarget?.zone === 'folder' && dropTarget.folderId === folder.id
      const isBeingDragged = dragPayload?.kind === 'folder' && dragPayload.folderId === folder.id
      const canAcceptDrop =
        dragPayload?.kind === 'tab' ||
        (dragPayload?.kind === 'folder' &&
          dragPayload.folderId !== folder.id &&
          !isDescendantFolder(dragPayload.folderId, folder.id))

      return (
        <div
          key={folder.id}
          className={`space-y-0.5 rounded-xl transition-all duration-150 ${
            isFolderDropTarget
              ? 'ring-2 ring-white/60 bg-white/15 scale-[1.01] shadow-lg'
              : ''
          } ${isBeingDragged ? 'opacity-40 scale-95' : ''}`}
          onDragOver={(e) => {
            if (!canAcceptDrop) return
            e.preventDefault()
            e.stopPropagation()
            if (dropTarget?.zone !== 'folder' || dropTarget.folderId !== folder.id) {
              setDropTarget({ zone: 'folder', folderId: folder.id })
              clearHoverExpand()
              if (folder.collapsed) {
                hoverExpandTimerRef.current = window.setTimeout(() => {
                  window.lenore.updateFolder(folder.id, { collapsed: false })
                }, 420)
              }
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              clearHoverExpand()
            }
          }}
          onDrop={(e) => handleDropOnFolder(e, folder)}
        >
          <div
            draggable={renamingFolderId !== folder.id}
            onDragStart={(e) => {
              e.stopPropagation()
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', `folder:${folder.id}`)
              setDragPayload({ kind: 'folder', folderId: folder.id })
              onDraggingChange?.(true)
            }}
            onDragEnd={endDrag}
            data-folder-head={folder.id}
            data-jn-tone={String(spaceFolders.indexOf(folder) % 5)}
            data-folder-color={folderColor}
            style={{ paddingLeft: `${6 + depth * 12}px` }}
            onClick={() =>
              window.lenore.updateFolder(folder.id, { collapsed: !folder.collapsed })
            }
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              window.lenore.openTabGroupMenu({
                kind: 'group',
                folderId: folder.id,
                ...groupMenuAnchor(e.currentTarget, e.clientX, e.clientY)
              })
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              setRenamingFolderId(folder.id)
              setRenameFolderText(folder.name)
            }}
            className={`group flex items-center gap-1.5 pr-1.5 py-1.5 rounded-xl cursor-pointer transition ${
              isLightBg ? 'hover:bg-black/8' : 'hover:bg-white/10'
            }`}
          >
            <ChevronRight
              className={`w-3.5 h-3.5 opacity-60 shrink-0 transition-transform duration-200 ${
                folder.collapsed ? 'rotate-0' : 'rotate-90'
              }`}
            />
            <span
              data-folder-dot
              aria-hidden="true"
              className="w-2 h-2 rounded-full shrink-0"
              style={{ background: folderColor }}
            />
            <span className="text-xs shrink-0">{folder.emoji}</span>
            {renamingFolderId === folder.id ? (
              <input
                autoFocus
                value={renameFolderText}
                onChange={(e) => setRenameFolderText(e.target.value)}
                onBlur={() => commitFolderRename(folder.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitFolderRename(folder.id)
                  if (e.key === 'Escape') setRenamingFolderId(null)
                }}
                onClick={(e) => e.stopPropagation()}
                className="side-field flex-1 min-w-0 text-xs px-1.5 py-0.5 rounded outline-none border"
              />
            ) : (
              <span className="flex-1 min-w-0 truncate text-[12.5px] font-medium">
                {folder.name}
              </span>
            )}
            <div className="hidden group-hover:flex items-center gap-0.5">
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  if (folder.collapsed) {
                    window.lenore.updateFolder(folder.id, { collapsed: false })
                  }
                  setCreatingFolderParent(folder.id)
                  setNewFolderName('')
                }}
                className="p-0.5 rounded lnr-side-btn"
                title="Add Nested Subfolder"
              >
                <FolderPlus className="w-3 h-3" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  window.lenore.deleteFolder(folder.id)
                }}
                className="p-0.5 rounded hover:bg-rose-500/30 opacity-75 hover:opacity-100"
                title="Delete Folder"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="lenore-folder-body" data-open={!folder.collapsed}>
            <div className="lenore-folder-inner space-y-0.5">
              {creatingFolderParent === folder.id && (
                <div style={{ paddingLeft: `${20 + depth * 12}px` }} className="pr-2 py-1">
                  <input
                    autoFocus
                    placeholder="Subfolder name..."
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateFolder(folder.id)
                      if (e.key === 'Escape') setCreatingFolderParent(undefined)
                    }}
                    onBlur={() => handleCreateFolder(folder.id)}
                    className="side-field w-full text-xs px-2 py-1 rounded-lg outline-none border"
                  />
                </div>
              )}
              {renderFolderTree(folder.id, depth + 1)}
              {childTabs.map((t) => renderTabRow(t, depth + 1))}
            </div>
          </div>
        </div>
      )
    })
  }

  if (collapsed) {
    // Compact Rail Mode
    return (
      <aside
        className={`w-full min-w-0 shrink-0 flex flex-col items-center py-2.5 gap-2 ${textPrimary} no-drag select-none transition-colors duration-300`}
      >
        <button
          type="button"
          onClick={() => switchToSpace(activeSpace.id)}
          onContextMenu={(e) => openSpaceEditor(e, activeSpace.id)}
          data-space-editor-trigger={activeSpace.id}
          className="text-lg cursor-pointer rounded-lg px-1 leading-none transition hover:bg-white/10"
          title={`${activeSpace.name} — right-click to edit profile name & icon`}
          aria-label={`${activeSpace.name} — current Space (right-click to edit profile)`}
        >
          {activeSpace.emoji}
        </button>
        <button
          onClick={onOpenCommandBar}
          className={`w-9 h-9 rounded-xl border flex items-center justify-center transition ${tileBg}`}
          title={`Command Bar (${formatShortcutHint('Ctrl+T')})`}
        >
          <Search className="w-4 h-4" />
        </button>
        <button
          onClick={onOpenPrivacy}
          data-privacy-open
          className={`w-9 h-9 rounded-xl border flex items-center justify-center transition ${tileBg}`}
          title="Privacy — what's blocked, stripped and kept"
          aria-label="Privacy"
        >
          <ShieldCheck className="w-4 h-4" />
        </button>
        <div className="w-7 h-px bg-white/15 my-0.5" />
        <div className="flex-1 overflow-y-auto flex flex-col items-center gap-1.5 w-full px-2">
          {[...favoriteTabs, ...pinnedTabs, ...todayTabs].map((tab) => {
            const isActive = snapshot.activeTabId === tab.id
            return (
              <button
                key={tab.id}
                onClick={() => void window.lenore.activateTab(tab.id)}
                style={isActive ? floatingActiveStyle : undefined}
                className={`w-9 h-9 rounded-xl border flex items-center justify-center transition shrink-0 ${
                  isActive ? activeTileBg : tileBg
                }`}
                title={tab.customTitle || tab.title}
              >
                {renderFavicon(tab, 'w-4 h-4')}
              </button>
            )
          })}
        </div>
        {/* Now-playing tile (click to play/pause) */}
        <MediaBar theme={activeSpace.theme} tabs={snapshot.tabs} variant="rail" />
        <div className="flex flex-col items-center gap-1.5 pt-1">
          {snapshot.spaces.map((sp, i) => (
            <button
              key={sp.id}
              type="button"
              onClick={() => switchToSpace(sp.id)}
              onContextMenu={(e) => openSpaceEditor(e, sp.id)}
              data-space-editor-trigger={sp.id}
              data-space-chip={sp.id}
              data-jn-tone={String(i % 5)}
              style={sp.id === activeSpace.id ? floatingActiveStyle : undefined}
              className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm transition ${
                sp.id === activeSpace.id ? activeTileBg : 'opacity-60 hover:opacity-100'
              }`}
              title={`${sp.name} — click to switch, right-click to edit name & icon`}
              aria-label={`${sp.name} — switch Space (right-click to edit name and icon)`}
              aria-pressed={sp.id === activeSpace.id}
            >
              {sp.emoji}
            </button>
          ))}
        </div>
        {spaceEditorNode}
      </aside>
    )
  }

  const unfolderedPinned = pinnedTabs.filter((t) => !t.folderId)
  const tabMenuTab = tabMenu ? snapshot.tabs.find((t) => t.id === tabMenu.tabId) || null : null
  // Homepages and easels are shell-rendered, so they have no renderer to sleep or wake.
  const tabMenuCanSleep = Boolean(tabMenuTab && !tabMenuTab.easelId && !isHomeUrl(tabMenuTab.url))
  const tabMenuSleeping = Boolean(tabMenuCanSleep && tabMenuTab?.isSleeping)
  const tabMenuMemMb =
    tabMenuTab && !tabMenuTab.isSleeping ? memoryByTab.get(tabMenuTab.id) : undefined

  // Group actions in the tab right-click menu. The "next tab" is the next slot
  // actually visible on the bar (collapsed groups hide their members), which is
  // the same order the horizontal strip uses.
  const stripTabIds: string[] = []
  for (const item of buildHorizontalStrip(spaceFolders, activeSpace.id, pinnedTabs, todayTabs)) {
    if (item.kind === 'group') {
      if (!item.folder.collapsed) for (const t of item.tabs) stripTabIds.push(t.id)
    } else {
      stripTabIds.push(item.tab.id)
    }
  }
  const tabMenuIdx = tabMenuTab ? stripTabIds.indexOf(tabMenuTab.id) : -1
  const tabMenuNextId =
    tabMenuTab &&
    tabMenuTab.tier !== 'favorite' &&
    tabMenuIdx >= 0 &&
    tabMenuIdx + 1 < stripTabIds.length
      ? stripTabIds[tabMenuIdx + 1]
      : null
  const groupMemberCount = (folderId: string): number =>
    pinnedTabs.filter((t) => t.folderId === folderId).length
  const createGroupWithTab = (tabId: string, nextTabId: string | null): void => {
    void (async () => {
      const n = spaceFolders.filter((f) => !f.parentId).length + 1
      const created = await window.lenore.createFolder(
        activeSpace.id,
        `Group ${n}`,
        DEFAULT_TAB_GROUP_EMOJI,
        null
      )
      if (!created) return
      window.lenore.moveTab(tabId, {
        tier: 'pinned',
        folderId: created.id,
        spaceId: activeSpace.id
      })
      if (nextTabId) {
        window.lenore.moveTab(nextTabId, {
          tier: 'pinned',
          folderId: created.id,
          spaceId: activeSpace.id,
          targetTabId: tabId,
          position: 'after'
        })
      }
    })()
  }

  // The Space header holds the name plus seven utility buttons. When the
  // sidebar is narrow, move the buttons to their own row (and tighten their
  // padding at the 200px minimum) so nothing overlaps or squeezes the name.
  const sidebarWidth = snapshot.settings.sidebarWidth
  const compactHeader = sidebarWidth < 320
  const headerBtnClass = `lnr-side-btn rounded-lg transition ${
    sidebarWidth < 236 ? 'p-1' : 'p-1.5'
  }`

  return (
    <aside
      style={{ width: `${sidebarWidth}px` }}
      className={`relative z-[1] shrink-0 flex flex-col h-full px-2.5 pt-2 pb-2.5 ${textPrimary} no-drag select-none transition-colors duration-300`}
    >
      {/* Space Header — right-click the profile to edit its name and icon */}
      <div
        data-space-header
        className={`px-1 mb-2 ${
          compactHeader
            ? 'flex flex-col items-stretch gap-1.5'
            : 'flex items-center justify-between gap-2'
        }`}
      >
        <button
          type="button"
          onClick={() => switchToSpace(activeSpace.id)}
          onContextMenu={(e) => openSpaceEditor(e, activeSpace.id)}
          data-space-editor-trigger={activeSpace.id}
          className={`flex items-center gap-2 min-w-0 rounded-lg px-1 -mx-1 py-0.5 text-left transition hover:bg-current/[0.06] ${
            compactHeader ? 'w-full' : 'flex-1'
          }`}
          title={`${activeSpace.name} — right-click to edit profile name & icon`}
        >
          <span className="text-base leading-none">{activeSpace.emoji}</span>
          <span className="font-semibold text-[13.5px] truncate">{activeSpace.name}</span>
        </button>
        <div
          className={`flex items-center gap-0.5 ${
            compactHeader ? 'w-full justify-between' : 'shrink-0'
          }`}
        >
          <button
            onClick={() => window.lenore.updateSettings({ tabLayout: 'notch' })}
            className={headerBtnClass}
            title={`Switch to Horizontal Compact Tabs (${formatShortcutHint('Ctrl+Shift+S')})`}
          >
            <PanelTop className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() =>
              window.lenore.updateSettings({ sidebarAutoHide: !autoHideEnabled })
            }
            className={`${headerBtnClass} ${autoHideEnabled ? 'lnr-side-btn--on' : ''}`}
            title={
              autoHideEnabled
                ? 'Auto-Hide Sidebar ON (touch the left edge of the window to reveal)'
                : 'Enable Auto-Hide Sidebar'
            }
          >
            <EyeOff className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenThemeStudio}
            className={headerBtnClass}
            title="Lenore Theme Engine"
          >
            <Palette className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenAtc}
            className={headerBtnClass}
            title="Air Traffic Control"
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenPrivacy}
            data-privacy-open
            className={headerBtnClass}
            title="Privacy — what's blocked, stripped and kept"
            aria-label="Privacy"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenPasswords}
            data-passwords-open
            className={headerBtnClass}
            title="Passwords — local vault"
            aria-label="Passwords"
          >
            <KeyRound className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onOpenSettings('general')}
            className={headerBtnClass}
            title="Settings & Performance"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Spotlight Search Trigger */}
      <button
        onClick={onOpenCommandBar}
        className={`flex items-center gap-2 px-2.5 py-1.5 mb-2.5 rounded-xl border text-xs transition ${tileBg}`}
      >
        <Search className="w-3.5 h-3.5 opacity-65" />
        <span className={`flex-1 text-left truncate ${textMuted}`}>Search or enter URL...</span>
        <kbd className="text-[10px] font-mono opacity-65 px-1.5 py-0.5 rounded bg-black/15">
          {formatShortcutHint('Ctrl+T')}
        </kbd>
      </button>

      {/* TIER 1: FAVORITES (App-like icons pinned across ALL Spaces - Drop Zone) */}
      <div
        onDragOver={(e) => {
          if (dragPayload?.kind !== 'tab') return
          e.preventDefault()
          setDropTarget({ zone: 'favorites' })
        }}
        onDrop={(e) => handleDropOnFavorites(e)}
        className={`grid grid-cols-3 gap-1.5 mb-3 rounded-xl transition-all duration-150 ${
          dropTarget?.zone === 'favorites'
            ? 'ring-2 ring-white/60 bg-white/15 p-1 -m-1 scale-[1.01]'
            : ''
        }`}
      >
        {favoriteTabs.map((tab) => {
          const isActive = snapshot.activeTabId === tab.id
          const isDragging = dragPayload?.kind === 'tab' && dragPayload.tabId === tab.id
          const favMemMb = tab.easelId ? undefined : memoryByTab.get(tab.id)
          const favHeavy = favMemMb !== undefined && favMemMb >= badgeThresholdMb
          return (
            <button
              key={tab.id}
              draggable
              data-fav-tile={tab.id}
              onDragStart={(e) => {
                e.stopPropagation()
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('application/x-lenore-tab', tab.id)
                setDragPayload({ kind: 'tab', tabId: tab.id })
                onDraggingChange?.(true)
                window.lenore.beginTabDrag(tab.id)
              }}
              onDragEnd={endDrag}
              onDragOver={(e) => {
                if (dragPayload?.kind !== 'tab' || dragPayload.tabId === tab.id) return
                e.preventDefault()
                e.stopPropagation()
                setDropTarget({ zone: 'favorites', targetTabId: tab.id })
              }}
              onDrop={(e) => handleDropOnFavorites(e, tab.id)}
              onClick={() => void window.lenore.activateTab(tab.id)}
              onContextMenu={(e) => openTabMenu(tab.id, e)}
              style={isActive ? floatingActiveStyle : undefined}
              className={`lenore-tab-enter group relative h-11 rounded-xl border flex items-center justify-center transition-all duration-150 ${
                isDragging ? 'opacity-40 scale-90' : ''
              } ${isActive ? activeTileBg : tileBg}`}
              title={`${tab.customTitle || tab.title}${
                favMemMb !== undefined ? ` · ${favMemMb} MB RAM` : ''
              } (Drag to reorder · Right-click for options)`}
            >
              {renderFavicon(tab, 'w-5 h-5')}
              {tab.isAudioPlaying && (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-400" />
              )}
              {favHeavy && (
                <span
                  data-fav-ram={tab.id}
                  data-heavy="true"
                  title={`Heavy tab: about ${favMemMb} MB of RAM (threshold ${badgeThresholdMb} MB)`}
                  className="pointer-events-none absolute bottom-0.5 right-1 px-0.5 rounded font-mono tabular-nums text-[8.5px] leading-[1.15] bg-amber-400/25 text-amber-100"
                >
                  {favMemMb} MB
                </span>
              )}
              {!favHeavy && favMemMb !== undefined && (
                <span
                  data-fav-ram={tab.id}
                  title={`This tab is using about ${favMemMb} MB of RAM`}
                  className="pointer-events-none hidden group-hover:block absolute bottom-0.5 right-1 px-0.5 rounded font-mono tabular-nums text-[8.5px] leading-[1.15] bg-black/45 text-white/85"
                >
                  {favMemMb} MB
                </span>
              )}
            </button>
          )
        })}
        {favoriteTabs.length === 0 && (
          <div
            className={`col-span-3 h-10 rounded-xl border border-dashed border-current/25 flex items-center justify-center text-[11px] ${textMuted}`}
          >
            Drag any tab here for Favorites
          </div>
        )}
      </div>

      {/* Scrollable Pinned + Today Tiers */}
      <div className="flex-1 overflow-y-auto space-y-3 pr-0.5">
        {/* TIER 2: PINNED TABS & NESTABLE FOLDERS (Drop Zone for promoting Today tabs or un-nesting folders) */}
        <div
          onDragOver={(e) => {
            if (!dragPayload) return
            e.preventDefault()
            setDropTarget({ zone: 'pinned-root' })
          }}
          onDrop={handleDropOnPinnedRoot}
          className={`space-y-1 rounded-xl transition-all duration-150 ${
            dropTarget?.zone === 'pinned-root'
              ? 'ring-2 ring-white/50 bg-white/10 p-1 -m-1'
              : ''
          }`}
        >
          <div className="flex items-center justify-between px-1.5">
            <span className={`lnr-side-label text-[10.5px] uppercase tracking-wider font-semibold ${textMuted}`}>
              Pinned
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => void window.lenore.createEasel(activeSpace.id, 'New Case Files Board')}
                className="p-0.5 rounded lnr-side-btn"
                title="New Case Files Board"
              >
                <Layers className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  setCreatingFolderParent(null)
                  setNewFolderName('')
                }}
                className="p-0.5 rounded lnr-side-btn"
                title="New Folder"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {creatingFolderParent === null && (
            <div className="px-1 py-0.5">
              <input
                autoFocus
                placeholder="Folder name..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateFolder(null)
                  if (e.key === 'Escape') setCreatingFolderParent(undefined)
                }}
                onBlur={() => handleCreateFolder(null)}
                className="side-field w-full text-xs px-2 py-1 rounded-lg outline-none border"
              />
            </div>
          )}

          <div className="space-y-0.5 min-h-[14px]">
            {renderFolderTree(null, 0)}
            {unfolderedPinned.map((t) => renderTabRow(t, 0))}
          </div>
        </div>

        {/* Divider */}
        <div className="flex items-center gap-2 px-1.5 pt-1">
          <div className="flex-1 h-px bg-current opacity-[0.08]" />
          <span className={`lnr-side-label text-[10px] ${textMuted}`}>
            Today · {snapshot.settings.autoArchiveHours}h
          </span>
          {todayTabs.length > 0 && (
            <button
              onClick={() => window.lenore.clearTodayTabs(activeSpace.id)}
              className={`lnr-side-label text-[10px] hover:underline ${textMuted}`}
              title="Archive all Today Tabs"
            >
              Clear
            </button>
          )}
        </div>

        {/* TIER 3: TODAY TABS (Drop Zone) */}
        <div
          onDragOver={(e) => {
            if (dragPayload?.kind !== 'tab') return
            e.preventDefault()
            setDropTarget({ zone: 'today-root' })
          }}
          onDrop={handleDropOnTodayRoot}
          className={`space-y-0.5 rounded-xl min-h-[48px] transition-all duration-150 ${
            dropTarget?.zone === 'today-root'
              ? 'ring-2 ring-white/45 bg-white/10 p-1 -m-1'
              : ''
          }`}
        >
          <button
            onClick={() =>
              void window.lenore.createTab({ url: HOME_URL, tier: 'today', activate: true })
            }
            data-new-tab
            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-xl text-[12.5px] transition ${
              isLightBg ? 'hover:bg-black/8' : 'hover:bg-white/10'
            } ${textMuted}`}
            title="New Tab (opens the Lenore homepage)"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Tab</span>
          </button>

          {todayTabs.map((t) => renderTabRow(t, 0))}
        </div>
      </div>

      {/* Now-playing mini media controller */}
      <MediaBar theme={activeSpace.theme} tabs={snapshot.tabs} />

      {/* Bottom Space Switcher + Archive + Zero-Idle Process Pill */}
      <div data-side-divider className="pt-2 mt-1 border-t border-current/[0.07] space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <div data-side-spaces className="flex items-center gap-1 overflow-x-auto">
            {snapshot.spaces.map((sp, i) => {
              const isCurrent = sp.id === activeSpace.id
              return (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => switchToSpace(sp.id)}
                  onContextMenu={(e) => openSpaceEditor(e, sp.id)}
                  data-space-editor-trigger={sp.id}
                  data-space-chip={sp.id}
                  data-jn-tone={String(i % 5)}
                  style={isCurrent ? floatingActiveStyle : undefined}
                  className={`px-2 py-1 rounded-lg text-xs flex items-center gap-1 transition-all duration-150 shrink-0 ${
                    isCurrent
                      ? activeTileBg
                      : 'lnr-side-btn'
                  }`}
                  title={
                    sp.isolation === 'ephemeral'
                      ? `${sp.name} (Ephemeral — cleared when you leave) — click to switch, right-click to edit name & icon`
                      : `${sp.name} (Isolated Workspace Session) — click to switch, right-click to edit name & icon`
                  }
                  aria-label={`${sp.name} — switch Space (right-click to edit name and icon)`}
                  aria-pressed={isCurrent}
                >
                  <span>{sp.emoji}</span>
                  {isCurrent && <span className="font-medium text-[11px]">{sp.name}</span>}
                </button>
              )
            })}
            <button
              onClick={onCreateSpace}
              className="p-1.5 rounded-lg lnr-side-btn transition"
              title="Create New Space"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              onClick={() => onOpenSettings('bookmarks')}
              className="p-1.5 rounded-lg lnr-side-btn transition"
              title={`Bookmarks (${snapshot.bookmarks.length})`}
              aria-label="Bookmarks"
            >
              <Bookmark className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onOpenSettings('history')}
              className="p-1.5 rounded-lg lnr-side-btn transition"
              title={`History (${snapshot.history.length})`}
              aria-label="History"
            >
              <History className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onOpenSettings('archive')}
              className="p-1.5 rounded-lg lnr-side-btn transition"
              title={`Archived Tabs (${snapshot.archivedTabs.length})`}
              aria-label="Archived tabs"
            >
              <Archive className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Lenore Memory Monitor Pill: awake / sleeping / total RAM */}
        <button
          onClick={() => onOpenSettings('processes')}
          data-memory-footer
          data-awake={awakeCount}
          data-sleeping={sleepingCount}
          data-total-mb={totalMemMb}
          className={`lnr-side-tile lnr-side-footer w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg text-[10.5px] border transition`}
          title={`${awakeCount} awake · ${sleepingCount} sleeping · ${formatMemoryMb(
            totalMemMb
          )} total — click for Lenore Process & Memory Inspector`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                awakeCount > 0 ? 'bg-emerald-400' : 'bg-zinc-500'
              }`}
            />
            <span className="truncate">
              {awakeCount} awake · {sleepingCount} sleeping
            </span>
          </span>
          <span className="font-mono opacity-85 shrink-0">{formatMemoryMb(totalMemMb)}</span>
        </button>
      </div>

      {/* Tab context menu (portal so the sliding sidebar never clips it). Flat dark
          surface, no backdrop blur. */}
      {tabMenu &&
        tabMenuTab &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[70]"
              onMouseDown={() => setTabMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault()
                setTabMenu(null)
              }}
            />
            <div
              data-tab-menu={tabMenuTab.id}
              className="lenore-surface fixed z-[71] w-52 max-h-[calc(100vh-16px)] overflow-y-auto no-scrollbar border border-white/15 bg-zinc-900 p-1.5 text-white shadow-2xl"
              style={{ left: tabMenu.x, top: tabMenu.y }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div className="px-2 pb-1 pt-0.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-zinc-400 truncate">
                  {tabMenuTab.customTitle || tabMenuTab.title}
                </span>
                {tabMenuMemMb !== undefined && (
                  <span
                    data-menu-ram
                    className="font-mono tabular-nums text-[10px] text-zinc-500 shrink-0"
                  >
                    {tabMenuMemMb} MB
                  </span>
                )}
              </div>
              <button
                onClick={() => {
                  void window.lenore.activateTab(tabMenuTab.id)
                  setTabMenu(null)
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-white/10 transition"
              >
                <Globe className="w-3.5 h-3.5 opacity-70" /> Open
              </button>
              {tabMenuCanSleep &&
                (tabMenuSleeping ? (
                  <button
                    data-menu-action="wake"
                    onClick={() => {
                      void window.lenore.wakeTab(tabMenuTab.id)
                      setTabMenu(null)
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-white/10 transition"
                    title="Reload this tab's page in the background (it stays in its Space)"
                  >
                    <Sun className="w-3.5 h-3.5 opacity-70" /> Wake Tab
                  </button>
                ) : (
                  <button
                    data-menu-action="sleep"
                    onClick={() => {
                      void window.lenore.sleepTab(tabMenuTab.id)
                      setTabMenu(null)
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-white/10 transition"
                    title="Discard this tab's renderer to free RAM — URL, title, favicon and Space are kept"
                  >
                    <Moon className="w-3.5 h-3.5 opacity-70" /> Sleep Tab
                  </button>
                ))}
              {tabMenuTab.tier === 'favorite' && (
                <button
                  onClick={() => {
                    window.lenore.moveTab(tabMenuTab.id, {
                      tier: 'pinned',
                      folderId: null,
                      spaceId: activeSpace.id
                    })
                    setTabMenu(null)
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-white/10 transition"
                >
                  <Pin className="w-3.5 h-3.5 opacity-70" /> Unpin to Pinned Tabs
                </button>
              )}
              {tabMenuTab.tier !== 'favorite' && (
                <>
                  <div className="my-1 h-px bg-white/10" />
                  <div className="px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    Tab group
                  </div>
                  <button
                    data-menu-action="group-new"
                    onClick={() => {
                      createGroupWithTab(tabMenuTab.id, null)
                      setTabMenu(null)
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-white/10 transition"
                  >
                    <FolderPlus className="w-3.5 h-3.5 opacity-70" /> New group with this tab
                  </button>
                  {tabMenuNextId && (
                    <button
                      data-menu-action="group-new-next"
                      onClick={() => {
                        createGroupWithTab(tabMenuTab.id, tabMenuNextId)
                        setTabMenu(null)
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-white/10 transition"
                    >
                      <FolderPlus className="w-3.5 h-3.5 opacity-70" /> New group with next tab
                    </button>
                  )}
                  {spaceFolders.length > 0 && (
                    <>
                      <div className="px-2 pb-0.5 pt-1 text-[10px] text-zinc-500">
                        Add to group
                      </div>
                      <div className="max-h-32 overflow-y-auto">
                        {spaceFolders.map((f) => {
                          const c = tabGroupColor(f, spaceFolders.indexOf(f))
                          const inGroup = tabMenuTab.folderId === f.id
                          return (
                            <button
                              key={f.id}
                              data-menu-group={f.id}
                              onClick={() => {
                                if (!inGroup) {
                                  window.lenore.moveTab(tabMenuTab.id, {
                                    tier: 'pinned',
                                    folderId: f.id,
                                    spaceId: activeSpace.id
                                  })
                                }
                                setTabMenu(null)
                              }}
                              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs transition ${
                                inGroup ? 'bg-white/10' : 'hover:bg-white/10'
                              }`}
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ background: c }}
                              />
                              <span className="shrink-0 text-[11px]">{f.emoji}</span>
                              <span className="flex-1 min-w-0 truncate text-left">{f.name}</span>
                              <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                                {groupMemberCount(f.id)}
                              </span>
                              {inGroup && <Check className="w-3 h-3 shrink-0 opacity-80" />}
                            </button>
                          )
                        })}
                      </div>
                    </>
                  )}
                  {tabMenuTab.folderId && (
                    <button
                      data-menu-action="group-remove"
                      onClick={() => {
                        window.lenore.moveTab(tabMenuTab.id, {
                          tier: 'pinned',
                          folderId: null,
                          spaceId: activeSpace.id
                        })
                        setTabMenu(null)
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-white/10 transition"
                    >
                      <X className="w-3.5 h-3.5 opacity-70" /> Remove from group
                    </button>
                  )}
                </>
              )}
              <div className="my-1 h-px bg-white/10" />
              <button
                onClick={() => {
                  void window.lenore.closeTab(tabMenuTab.id)
                  setTabMenu(null)
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-rose-300 hover:bg-rose-500/25 transition"
              >
                <X className="w-3.5 h-3.5" /> Close Tab
              </button>
            </div>
          </>,
          document.body
        )}
      {spaceEditorNode}
    </aside>
  )
}
