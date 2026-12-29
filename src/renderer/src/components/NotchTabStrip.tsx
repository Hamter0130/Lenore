import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ChevronRight,
  Columns2,
  Globe,
  LayoutGrid,
  Layers,
  Maximize2,
  Minimize2,
  PanelLeft,
  Plus,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { HOME_URL, isHomeUrl } from '../../../shared/internalPages'
import { NOTCH_BAR_H, NOTCH_SHELF_MARGIN, NOTCH_SHELF_W } from '../../../shared/notchShelf'
import { buildHorizontalStrip, tabGroupColor } from '../../../shared/tabGroups'
import type { AppSnapshot, BrowserTab, SettingsTab, Space, TabFolder } from '../../../shared/types'
import homeLogoUrl from '../assets/lenore-flame.png'
import { notchShelfTheme } from '../notchShelfTheme'
import { NotchHover } from './NotchHover'
import { SpaceEditPopover, anchorFromRect, type SpaceEditorAnchor } from './SpaceEditPopover'
import { groupMenuAnchor } from './TabGroupMenu'
import { formatShortcutForPlatform } from '../../../shared/platformStyle'
import { usePlatformStyle } from '../platformStyleContext'

interface NotchTabStripProps {
  snapshot: AppSnapshot
  activeSpace: Space
  onOpenSettings: (tab?: SettingsTab) => void
  onCreateSpace: () => void
  onSwitchToSidebar: () => void
}

/** How long the pointer may leave a slot or the notch before it is dismissed. */
const LEAVE_MS = 120
/** Length of the notch's close animation; it unmounts once this has played. */
const EXIT_MS = 150

type NotchPhase = 'closed' | 'open' | 'closing'

interface Anchor {
  /** Notch body's left edge in bar-local CSS px. */
  left: number
  width: number
  /** Slot centre in bar-local CSS px (used to pick the slide direction). */
  center: number
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function tabTitle(tab: BrowserTab): string {
  return tab.customTitle || tab.title || getHostname(tab.url)
}

/**
 * Horizontal Compact tabs: every tab rests as a compact favicon slot flush
 * along a solid ink bar. Hovering a slot hangs an attached notch from the
 * bar's bottom edge directly under that favicon — one 34px row with the tab's
 * favicon, truncated title (plus a subtle host/status suffix) and at most three
 * slim ghost icons, painted from the bar's own surface token with wide eased
 * concave fillets at the seam and a soft accent-tinted glow behind it. The
 * notch is rendered in the shell DOM
 * (over the nav-bar strip, above the native page view), so moving from one
 * favicon to an adjacent one slides the same element horizontally instead of
 * remounting it. This component owns the hover/debounce state and the notch's
 * anchor.
 */
export const NotchTabStrip: React.FC<NotchTabStripProps> = ({
  snapshot,
  activeSpace,
  onOpenSettings,
  onCreateSpace,
  onSwitchToSidebar
}) => {
  const platformStyle = usePlatformStyle()
  // A Space theme with `contrast: 'dark'` wants dark ink on a light background;
  // its strip uses the light tint of `--surface-tabstrip`.
  const isLightBg = activeSpace.theme.contrast === 'dark'
  const rootRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useRef<HTMLDivElement | null>(null)

  const [hoverTabId, setHoverTabId] = useState<string | null>(null)
  const [phase, setPhase] = useState<NotchPhase>('closed')
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  // Direction of the last slot-to-slot move, so the inner row slides the way
  // the notch travels.
  const [direction, setDirection] = useState<1 | -1>(1)
  const hoverIdRef = useRef<string | null>(null)
  const phaseRef = useRef<NotchPhase>('closed')
  const anchorRef = useRef<Anchor | null>(null)
  const lastCenterRef = useRef<number | null>(null)

  // Drag-to-reorder state (HTML5 drag, same moveTab path the sidebar uses).
  const dragRef = useRef<BrowserTab | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState<{ id: string; pos: 'before' | 'after' } | null>(null)
  // The group chip a dragged tab is hovering over. (The right-click menu for
  // tabs / group chips is painted by main in its own overlay view above the
  // page views, so opening it never hides the active page.)
  const [groupDrop, setGroupDrop] = useState<string | null>(null)
  // Right-click profile editor (name + icon) anchored to the Space chip clicked.
  const [spaceEditor, setSpaceEditor] = useState<{
    spaceId: string
    anchor: SpaceEditorAnchor
  } | null>(null)

  // Left-clicking a Space chip switches to that Space immediately. Right-click
  // opens the name + icon editor anchored to the chip (clicking the same chip
  // again toggles it closed); the OS context menu is suppressed.
  const openSpaceEditor = (e: React.MouseEvent<HTMLElement>, spaceId: string): void => {
    e.preventDefault()
    e.stopPropagation()
    const anchorRect = anchorFromRect(e.currentTarget.getBoundingClientRect())
    setSpaceEditor((cur) => (cur?.spaceId === spaceId ? null : { spaceId, anchor: anchorRect }))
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
        accent={activeSpace.theme.accent}
        onSwitch={() => void window.lenore.switchSpace(editedSpace.id)}
        onClose={() => setSpaceEditor(null)}
      />
    ) : null

  /** Leave debounce: slot/notch → closing. */
  const closeTimerRef = useRef<number | null>(null)
  /** Closing animation timer: closing → closed (unmount). */
  const exitTimerRef = useRef<number | null>(null)

  const favorites = useMemo(
    () =>
      snapshot.tabs
        .filter((t) => t.tier === 'favorite')
        .sort((a, b) => a.order - b.order),
    [snapshot.tabs]
  )
  const pinnedTabs = useMemo(
    () =>
      snapshot.tabs
        .filter((t) => t.spaceId === activeSpace.id && t.tier === 'pinned')
        .sort((a, b) => a.order - b.order),
    [snapshot.tabs, activeSpace.id]
  )
  const todayTabs = useMemo(
    () =>
      snapshot.tabs
        .filter((t) => t.spaceId === activeSpace.id && t.tier === 'today')
        .sort((a, b) => a.order - b.order),
    [snapshot.tabs, activeSpace.id]
  )
  // Group capsules + ungrouped pinned tabs + Today tabs, in display order.
  // The same `folders` records drive the sidebar tree, so collapsing,
  // renaming or recolouring a group in either view updates both.
  const strip = useMemo(
    () => buildHorizontalStrip(snapshot.folders, activeSpace.id, pinnedTabs, todayTabs),
    [snapshot.folders, activeSpace.id, pinnedTabs, todayTabs]
  )
  // Flat list of the slots actually on the bar right now (collapsed groups hide
  // their members), in visual order, plus a lookup for the hover notch.
  const slotTabs = useMemo(() => {
    const list: { tab: BrowserTab; group: { folder: TabFolder; color: string } | null }[] = []
    for (const item of strip) {
      if (item.kind === 'group') {
        if (!item.folder.collapsed) {
          for (const tab of item.tabs) list.push({ tab, group: { folder: item.folder, color: item.color } })
        }
      } else {
        list.push({ tab: item.tab, group: null })
      }
    }
    return list
  }, [strip])
  const allTabIds = useMemo(
    () => new Set([...favorites.map((t) => t.id), ...slotTabs.map((s) => s.tab.id)]),
    [favorites, slotTabs]
  )
  const slotGroupById = useMemo(() => {
    const map = new Map<string, { folder: TabFolder; color: string }>()
    for (const s of slotTabs) if (s.group) map.set(s.tab.id, s.group)
    return map
  }, [slotTabs])

  const openTabMenu = (e: React.MouseEvent, tab: BrowserTab) => {
    e.preventDefault()
    e.stopPropagation()
    const ids = slotTabs.map((s) => s.tab.id)
    const idx = ids.indexOf(tab.id)
    const nextTabId =
      tab.tier === 'favorite' ? null : idx >= 0 && idx + 1 < ids.length ? ids[idx + 1] : null
    window.lenore.openTabGroupMenu({
      kind: 'tab',
      tabId: tab.id,
      nextTabId,
      x: Math.round(e.clientX),
      y: Math.round(e.clientY)
    })
  }

  const openGroupMenu = (e: React.MouseEvent, folder: TabFolder) => {
    e.preventDefault()
    e.stopPropagation()
    // Hangs directly below the trigger capsule (clamped inside the window by
    // the overlay view), so nothing in the strip shifts or clips.
    window.lenore.openTabGroupMenu({
      kind: 'group',
      folderId: folder.id,
      ...groupMenuAnchor(e.currentTarget, e.clientX, e.clientY)
    })
  }

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const clearExitTimer = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
  }, [])

  /** Entering the notch (or a slot) cancels a pending leave debounce. */
  const cancelClose = useCallback(() => {
    clearCloseTimer()
  }, [clearCloseTimer])

  /** Drop the notch at once: action taken, Escape, dismiss request, drag. */
  const closeShelfNow = useCallback(() => {
    clearCloseTimer()
    clearExitTimer()
    if (phaseRef.current === 'closed' && hoverIdRef.current === null) return
    phaseRef.current = 'closed'
    hoverIdRef.current = null
    lastCenterRef.current = null
    anchorRef.current = null
    setPhase('closed')
    setHoverTabId(null)
    setAnchor(null)
  }, [clearCloseTimer, clearExitTimer])

  /**
   * The pointer left a slot and the notch: after the leave debounce the notch
   * plays its close animation (data-phase='closing') and unmounts once done.
   */
  const scheduleClose = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      if (phaseRef.current !== 'open') return
      phaseRef.current = 'closing'
      setPhase('closing')
      clearExitTimer()
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null
        phaseRef.current = 'closed'
        hoverIdRef.current = null
        lastCenterRef.current = null
        anchorRef.current = null
        setPhase('closed')
        setHoverTabId(null)
        setAnchor(null)
      }, EXIT_MS)
    }, LEAVE_MS)
  }, [clearCloseTimer, clearExitTimer])

  /**
   * Places the notch's top edge flush on the bar's bottom edge, centred under
   * the hovered favicon and clamped so the body and its fillets stay inside
   * the bar. All values are bar-local CSS px, so the notch can sit directly in
   * the bar's own (position: relative) box.
   */
  const computeAnchor = useCallback((tabId: string): Anchor | null => {
    const root = rootRef.current
    if (!root) return null
    const slot = root.querySelector<HTMLElement>(`[data-notch-slot="${tabId}"]`)
    if (!slot) return null
    const rootRect = root.getBoundingClientRect()
    const slotRect = slot.getBoundingClientRect()
    if (rootRect.width <= 0) return null
    const width = Math.round(
      Math.min(NOTCH_SHELF_W, Math.max(160, rootRect.width - NOTCH_SHELF_MARGIN * 2))
    )
    const center = slotRect.left + slotRect.width / 2 - rootRect.left
    const minLeft = NOTCH_SHELF_MARGIN
    const maxLeft = Math.max(minLeft, rootRect.width - NOTCH_SHELF_MARGIN - width)
    // Whole CSS pixels only: a fractional left lands the shelf on fractional
    // device pixels at 125% / 150% DPI, which can open a 1px seam between the
    // body and its fillets. The fillets also overlap the body by 1px in CSS.
    const left = Math.round(Math.max(minLeft, Math.min(maxLeft, center - width / 2)))
    return { left, width, center }
  }, [])

  /**
   * Pointer/focus entered a slot. While the notch is already open this only
   * moves its anchor — the same element stays mounted and slides to the new
   * favicon; the first hover (or a re-entry while closing) opens it.
   */
  const openFor = useCallback(
    (tabId: string) => {
      clearCloseTimer()
      clearExitTimer()
      const next = computeAnchor(tabId)
      if (!next) return
      const changed = hoverIdRef.current !== tabId
      if (changed) {
        const prevCenter = lastCenterRef.current
        if (prevCenter !== null) setDirection(next.center >= prevCenter ? 1 : -1)
        hoverIdRef.current = tabId
        setHoverTabId(tabId)
      }
      lastCenterRef.current = next.center
      const cur = anchorRef.current
      if (!cur || cur.left !== next.left || cur.width !== next.width || cur.center !== next.center) {
        anchorRef.current = next
        setAnchor(next)
      }
      if (phaseRef.current !== 'open') {
        phaseRef.current = 'open'
        setPhase('open')
      }
    },
    [clearCloseTimer, clearExitTimer, computeAnchor]
  )

  // Clear both timers on unmount.
  useEffect(
    () => () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current)
    },
    []
  )

  // Close immediately if the hovered tab disappears (closed from the notch,
  // middle-click, or elsewhere) so the notch never lingers over a stale slot.
  useEffect(() => {
    if (hoverTabId && !allTabIds.has(hoverTabId)) closeShelfNow()
  }, [hoverTabId, allTabIds, closeShelfNow])

  // Main relays dismiss requests (a popup/modal opening over the shell, a
  // layout switch); they clear the hover state at once.
  useEffect(() => {
    const unsubDismiss = window.lenore.onShellEvent('lenore:notch-shelf-dismiss', () => {
      closeShelfNow()
    })
    const onDismiss = () => closeShelfNow()
    window.addEventListener('lenore:dismiss-notch-shelf', onDismiss)
    return () => {
      unsubDismiss()
      window.removeEventListener('lenore:dismiss-notch-shelf', onDismiss)
    }
  }, [closeShelfNow])

  // Keep the notch under its favicon while the strip scrolls (the slide
  // transition follows the slot smoothly); dismiss on resize instead, so the
  // drop animation does not replay.
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const onScroll = () => {
      const id = hoverIdRef.current
      if (!id) return
      const next = computeAnchor(id)
      if (!next) return
      lastCenterRef.current = next.center
      const cur = anchorRef.current
      if (!cur || cur.left !== next.left || cur.width !== next.width) {
        anchorRef.current = next
        setAnchor(next)
      }
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [computeAnchor])

  useEffect(() => {
    const onResize = () => {
      if (hoverIdRef.current) closeShelfNow()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [closeShelfNow])

  // Vertical wheel over the strip scrolls tabs horizontally (React's synthetic
  // wheel listener is passive, so bind a non-passive one directly).
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      if (el.scrollWidth <= el.clientWidth) return
      event.preventDefault()
      el.scrollLeft += event.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Escape dismisses the notch without touching anything else.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && hoverIdRef.current) closeShelfNow()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeShelfNow])

  const hoverTab = useMemo(
    () =>
      hoverTabId
        ? (favorites.find((t) => t.id === hoverTabId) ??
            slotTabs.find((s) => s.tab.id === hoverTabId)?.tab ??
            null)
        : null,
    [hoverTabId, favorites, slotTabs]
  )
  const hoverGroup = hoverTab ? slotGroupById.get(hoverTab.id) ?? null : null

  // Notch colours follow the active Space's theme (only the hairline strength
  // differs between Light and Dark chrome; the fill is always the bar's ink).
  const notchTheme = useMemo(() => notchShelfTheme(activeSpace.theme), [activeSpace.theme])

  const renderFavicon = (tab: BrowserTab, size = 'w-4 h-4') => {
    if (tab.easelId) return <Layers className={`${size} shrink-0 text-amber-300`} />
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
          draggable={false}
          className={`${size} shrink-0 rounded-[4px] object-contain`}
          onError={(e) => {
            ;(e.currentTarget as HTMLImageElement).style.display = 'none'
          }}
        />
      )
    }
    return <Globe className={`${size} shrink-0 opacity-70`} />
  }

  // ----- Drag to reorder (no wrapping, no second row) -----
  const endDrag = () => {
    dragRef.current = null
    setDragId(null)
    setDragOver(null)
    setGroupDrop(null)
  }

  const onSlotDragStart = (e: React.DragEvent, tab: BrowserTab) => {
    dragRef.current = tab
    setDragId(tab.id)
    closeShelfNow()
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', tab.id)
  }

  const dropPosition = (e: React.DragEvent): 'before' | 'after' => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
  }

  const onSlotDragOver = (e: React.DragEvent, tab: BrowserTab) => {
    const src = dragRef.current
    if (!src || src.id === tab.id) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const pos = dropPosition(e)
    setDragOver((prev) => (prev && prev.id === tab.id && prev.pos === pos ? prev : { id: tab.id, pos }))
  }

  const onSlotDrop = (e: React.DragEvent, tab: BrowserTab) => {
    e.preventDefault()
    const src = dragRef.current
    if (src && src.id !== tab.id) {
      window.lenore.moveTab(src.id, {
        tier: tab.tier,
        folderId: tab.folderId,
        spaceId: activeSpace.id,
        targetTabId: tab.id,
        position: dropPosition(e)
      })
    }
    endDrag()
  }

  const renderSlot = (tab: BrowserTab, group?: { folder: TabFolder; color: string } | null) => {
    const isActive = snapshot.activeTabId === tab.id
    const isInSplit = Boolean(snapshot.splitTabs?.includes(tab.id))
    const title = tabTitle(tab)
    const isHot = hoverTabId === tab.id && !dragId
    return (
      <div
        key={tab.id}
        data-notch-slot={tab.id}
        data-active={isActive ? 'true' : 'false'}
        data-hot={isHot ? 'true' : 'false'}
        data-drop={dragOver?.id === tab.id ? dragOver.pos : undefined}
        data-dragging={dragId === tab.id ? 'true' : undefined}
        data-group={group ? group.folder.id : undefined}
        data-group-color={group ? group.color : undefined}
        style={group ? ({ ['--group-color' as string]: group.color } as React.CSSProperties) : undefined}
        role="tab"
        aria-selected={isActive}
        aria-label={`${title}${tab.isSleeping ? ' (Sleeping)' : ''}${isInSplit ? ' (In split view)' : ''}${group ? ` (Group: ${group.folder.name})` : ''}`}
        title={group ? `${title}\nGroup: ${group.folder.name}` : undefined}
        tabIndex={0}
        draggable
        className="lenore-notch-slot"
        onContextMenu={(e) => openTabMenu(e, tab)}
        onClick={() => void window.lenore.activateTab(tab.id)}
        onMouseDown={(e) => {
          // Middle click closes the tab; suppress Chromium's autoscroll puck.
          if (e.button === 1) e.preventDefault()
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault()
            e.stopPropagation()
            if (hoverIdRef.current === tab.id) closeShelfNow()
            void window.lenore.closeTab(tab.id)
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            void window.lenore.activateTab(tab.id)
          }
        }}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch' && !dragRef.current) openFor(tab.id)
        }}
        onPointerLeave={scheduleClose}
        onFocus={() => {
          if (!dragRef.current) openFor(tab.id)
        }}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null
          if (!next || !rootRef.current?.contains(next)) scheduleClose()
        }}
        onDragStart={(e) => onSlotDragStart(e, tab)}
        onDragOver={(e) => onSlotDragOver(e, tab)}
        onDrop={(e) => onSlotDrop(e, tab)}
        onDragEnd={endDrag}
      >
        {isInSplit && (
          <Columns2 className="lenore-notch-splitmark h-2.5 w-2.5" aria-hidden="true" />
        )}
        {renderFavicon(tab)}
        {tab.isAudioPlaying && (
          <span
            className={`lenore-notch-audio ${tab.isMuted ? 'is-muted' : ''}`}
            aria-hidden="true"
          >
            {tab.isMuted ? (
              <VolumeX className="h-2.5 w-2.5" />
            ) : (
              <Volume2 className="h-2.5 w-2.5" />
            )}
          </span>
        )}
      </div>
    )
  }

  // Compact group indicator: a small coloured capsule that sits in the strip
  // inline with the favicon slots (never over the bar's bottom edge, so the
  // attached notch and its concave fillets are unaffected). It shows the group
  // glyph, its colour dot, the name while expanded and a live member count.
  // Clicking collapses/expands the group; right-click opens rename / colour /
  // ungroup; dropping a dragged slot on it adds that tab to the group.
  const renderGroupChip = (folder: TabFolder, tabs: BrowserTab[], color: string) => {
    const collapsed = folder.collapsed
    const isDrop = groupDrop === folder.id
    const count = tabs.length
    return (
      <button
        key={`group:${folder.id}`}
        type="button"
        data-notch-group={folder.id}
        data-collapsed={collapsed ? 'true' : 'false'}
        data-group-color={color}
        data-drop-target={isDrop ? 'true' : undefined}
        aria-expanded={!collapsed}
        aria-label={`${folder.name} group, ${count} ${count === 1 ? 'tab' : 'tabs'} — click to ${collapsed ? 'expand' : 'collapse'}, right-click for rename, colour and ungroup`}
        title={`${folder.name} — ${count} ${count === 1 ? 'tab' : 'tabs'} (click to ${collapsed ? 'expand' : 'collapse'}, right-click to rename, recolour or ungroup)`}
        className="lenore-notch-group"
        style={{ ['--group-color' as string]: color } as React.CSSProperties}
        onClick={() => window.lenore.updateFolder(folder.id, { collapsed: !collapsed })}
        onContextMenu={(e) => openGroupMenu(e, folder)}
        onDragOver={(e) => {
          if (!dragRef.current) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          if (groupDrop !== folder.id) setGroupDrop(folder.id)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setGroupDrop((cur) => (cur === folder.id ? null : cur))
          }
        }}
        onDrop={(e) => {
          e.preventDefault()
          const src = dragRef.current
          if (src) {
            window.lenore.moveTab(src.id, {
              tier: 'pinned',
              folderId: folder.id,
              spaceId: activeSpace.id
            })
          }
          endDrag()
        }}
      >
        <ChevronRight
          className={`lenore-notch-group-chev ${collapsed ? 'rotate-0' : 'rotate-90'}`}
          aria-hidden="true"
        />
        <span className="lenore-notch-group-dot" aria-hidden="true" />
        <span className="lenore-notch-group-emoji" aria-hidden="true">
          {folder.emoji}
        </span>
        {!collapsed && <span className="lenore-notch-group-name">{folder.name}</span>}
        <span className="lenore-notch-group-count">{count}</span>
      </button>
    )
  }

  // Accent-tinted pills derived from the strip's own tokens (see index.css):
  // resting buttons and the active Space chip pick up a lighter mix of
  // `--accent` so they read as part of the Space theme, not flat grey squares.
  const tileBg = 'lenore-tab-pill'
  const activeTileBg = 'lenore-tab-pill-active'
  const iconHover = 'hover:bg-[var(--tab-pill-hover)]'
  // Shared hit box for every button in the right utility cluster: 26×26 with
  // an 8px radius, so New Tab, archive, sidebar toggle and the window controls
  // line up on the same vertical centre with the same 2px gap.
  const clusterBtn = 'h-[26px] w-[26px] rounded-lg flex items-center justify-center shrink-0 transition'

  return (
    <>
    <div
      ref={rootRef}
      className={`lenore-notch-bar drag-region select-none ${isLightBg ? 'text-zinc-900' : 'text-white'}`}
      data-notch-open={phase !== 'closed' ? 'true' : undefined}
      data-appearance={isLightBg ? 'light' : 'dark'}
      style={
        {
          height: NOTCH_BAR_H,
          // The active Space's accent drives the opaque strip tint and the
          // notch glow (`--surface-tabstrip` gradient, solid shelf/fillets and
          // `--notch-glow` in CSS). The Glass style never makes this bar or the
          // notch translucent, so nothing behind them can bleed through.
          '--accent': activeSpace.theme.accent
        } as React.CSSProperties
      }
    >
      {/* Workspace switcher + a labelled New Space chip — the sidebar is hidden
          in horizontal layouts, and a bare "+" here read as New Tab (which now
          lives in the right utility cluster). */}
      <div className="no-drag flex h-full shrink-0 items-center gap-0.5" data-workspace-cluster>
        {snapshot.spaces.map((sp) => {
          const isCurrent = sp.id === activeSpace.id
          return (
            <button
              key={sp.id}
              type="button"
              data-space-chip={sp.id}
              data-space-editor-trigger={sp.id}
              onClick={() => switchToSpace(sp.id)}
              onContextMenu={(e) => openSpaceEditor(e, sp.id)}
              className={`lenore-surface h-6 min-w-6 px-1 text-[13px] flex items-center justify-center transition ${
                isCurrent ? activeTileBg : `opacity-55 hover:opacity-100 ${iconHover}`
              }`}
              title={`${sp.name} (Isolated Workspace Session) — click to switch, right-click to edit name & icon`}
              aria-label={`${sp.name} — switch Space (right-click to edit name and icon)`}
              aria-pressed={isCurrent}
            >
              {sp.emoji}
            </button>
          )
        })}
        <button
          type="button"
          data-create-space
          onClick={onCreateSpace}
          className={`lenore-surface h-6 pl-1 pr-1.5 ml-0.5 border flex items-center gap-1 transition ${tileBg} lenore-tab-pill-border text-[10.5px] font-medium`}
          title="New Space — its own logins, cookies, history and theme"
          aria-label="New Space"
        >
          <LayoutGrid className="h-3 w-3 shrink-0" />
          <span className="whitespace-nowrap leading-none">New Space</span>
        </button>
      </div>

      <div className="lenore-notch-divider" />

      {/* Favorites — same favicon slots, flush with the bar bottom */}
      {favorites.length > 0 && (
        <>
          <div
            className="no-drag flex h-full shrink-0 items-end gap-px"
            role="tablist"
            aria-label="Favorites"
          >
            {favorites.map((t) => renderSlot(t))}
          </div>
          <div className="lenore-notch-divider" />
        </>
      )}

      {/* Open tabs — one non-wrapping row: coloured group capsules holding their
          favicon slots (hidden while collapsed), then ungrouped slots. */}
      <div
        ref={scrollerRef}
        className="lenore-notch-scroller no-scrollbar no-drag"
        role="tablist"
        aria-label={`Open tabs in ${activeSpace.name}`}
      >
        {strip.map((item) => {
          if (item.kind === 'group') {
            return (
              <React.Fragment key={item.key}>
                {renderGroupChip(item.folder, item.tabs, item.color)}
                {!item.folder.collapsed &&
                  item.tabs.map((t) => renderSlot(t, { folder: item.folder, color: item.color }))}
              </React.Fragment>
            )
          }
          return renderSlot(item.tab)
        })}
        {strip.length === 0 && (
          <span className="lenore-notch-empty">No open tabs in {activeSpace.name}</span>
        )}
      </div>

      {/* Right controls: New Tab leads the utility cluster with the same hit
          box, radius, gap and vertical centre as the icons beside it. */}
      <div
        className="no-drag flex h-full shrink-0 items-center gap-0.5"
        data-notch-right-cluster
      >
        <button
          type="button"
          onClick={() =>
            void window.lenore.createTab({ url: HOME_URL, tier: 'today', activate: true })
          }
          data-new-tab
          className={`${clusterBtn} border ${tileBg} lenore-tab-pill-border`}
          title="New Tab (opens the Lenore homepage)"
          aria-label="New Tab"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        <div className="w-px h-4 mx-0.5 bg-current opacity-15" />

        <button
          type="button"
          onClick={() => onOpenSettings('archive')}
          className={`${clusterBtn} ${iconHover} opacity-70 hover:opacity-100`}
          title={`Archived Tabs (${snapshot.archivedTabs.length})`}
        >
          <Archive className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onSwitchToSidebar}
          className={`${clusterBtn} ${iconHover} opacity-70 hover:opacity-100`}
          title={`Switch to Vertical Sidebar (${formatShortcutForPlatform('Ctrl+Shift+S', platformStyle)})`}
        >
          <PanelLeft className="h-3.5 w-3.5" />
        </button>

        <div className="w-px h-4 mx-0.5 bg-current opacity-15" />

        <button
          type="button"
          onClick={() => window.lenore.windowAction('minimize')}
          className={`${clusterBtn} ${iconHover} opacity-70 hover:opacity-100`}
          title="Minimize"
        >
          <Minimize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => window.lenore.windowAction('maximize')}
          className={`${clusterBtn} ${iconHover} opacity-70 hover:opacity-100`}
          title="Maximize"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => window.lenore.windowAction('close')}
          className={`${clusterBtn} hover:bg-rose-500/70 opacity-70 hover:opacity-100`}
          title="Close"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Attached hover notch: hangs flush from the bar's bottom edge under
          the hovered favicon and slides horizontally between slots. */}
      {phase !== 'closed' && hoverTab && anchor && (
        <NotchHover
          tab={hoverTab}
          title={tabTitle(hoverTab)}
          isSplit={Boolean(snapshot.splitTabs?.includes(hoverTab.id))}
          isActive={snapshot.activeTabId === hoverTab.id}
          group={hoverGroup ? { name: hoverGroup.folder.name, color: hoverGroup.color } : null}
          phase={phase}
          left={anchor.left}
          width={anchor.width}
          direction={direction}
          theme={notchTheme}
          onPointerEnter={cancelClose}
          onPointerLeave={scheduleClose}
          onDismiss={closeShelfNow}
        />
      )}
    </div>
    {spaceEditorNode}
    </>
  )
}
