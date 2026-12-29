import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bookmark,
  Check,
  ChevronRight,
  ChevronUp,
  Download,
  FolderPlus,
  Globe,
  History,
  Layers,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  X
} from 'lucide-react'
import type {
  AppViewSnapshot,
  BrowserTab,
  DockedSidebarFlyoutState,
  DownloadEntry,
  SettingsTab,
  Space,
  TabFolder
} from '../../../shared/types'
import { HOME_URL, isHomeUrl } from '../../../shared/internalPages'
import { formatMemoryMb } from '../../../shared/memoryFormat'
import { FUTURISTIC_SIDEBAR_WIDTH, SIDEBAR_COLLAPSED_WIDTH } from '../../../shared/sidebarStyle'
import { DEFAULT_TAB_GROUP_EMOJI, tabGroupColor } from '../../../shared/tabGroups'
import { parseThemeColor } from '../themeAccent'
import { useMemorySnapshot } from '../useMemorySnapshot'
import { FtSpacePopover } from './FtSpacePopover'
import { groupMenuAnchor } from './TabGroupMenu'
import homeLogoUrl from '../assets/lenore-flame.png'
import { formatShortcutForPlatform } from '../../../shared/platformStyle'
import { usePlatformStyle } from '../platformStyleContext'

interface FuturisticSidebarProps {
  snapshot: AppViewSnapshot
  activeSpace: Space
  collapsed: boolean
  autoHideEnabled: boolean
  /** True when rendered inside the floating glass overlay view. */
  floating?: boolean
  /** Ink appearance resolved from the actual surface (the page behind a Frosted pane can flip it). */
  surfaceLight?: boolean
  onOpenCommandBar: () => void
  onOpenThemeStudio: () => void
  onOpenSettings: (tab?: SettingsTab) => void
  onOpenAtc: () => void
  onCreateSpace: () => void
  onOpenPrivacy: () => void
  onOpenPasswords: () => void
}

interface TooltipState {
  label: string
  badge?: string
  shortcut?: string
  x: number
  y: number
}

/** Memory scale used by the ring gauge and segmented bar meter (4 GB full scale). */
const MEMORY_SCALE_MB = 4096
const METER_SEGMENTS = 18

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function hexToRgba(color: string, alpha: number): string {
  const rgb = parseThemeColor(color)
  if (!rgb) return `rgba(124, 117, 255, ${alpha})`
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`
}

function downloadPct(entry: DownloadEntry): number {
  if (entry.totalBytes <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((entry.receivedBytes / entry.totalBytes) * 100)))
}

/**
 * "Futuristic" sidebar style: a floating HUD rail that collapses to a 56px icon
 * pill and expands to a ~260px panel. Rendered instead of the Classic Sidebar
 * (which stays untouched) when settings.sidebarStyle === 'futuristic'.
 *
 * The component fills the outer panel box (whose width animates in CSS); the
 * glass layer itself lives one level up and never resizes, so expand/collapse
 * only clips a static backdrop-filter.
 */
export const FuturisticSidebar: React.FC<FuturisticSidebarProps> = ({
  snapshot,
  activeSpace,
  collapsed,
  autoHideEnabled,
  floating = false,
  surfaceLight,
  onOpenCommandBar,
  onOpenThemeStudio,
  onOpenSettings,
  onCreateSpace,
  onOpenPrivacy,
  onOpenPasswords
}) => {
  const platformStyle = usePlatformStyle()
  const [popoverOpen, setPopoverOpen] = useState(false)
  // Folder (tab group) context menu: the same menu the horizontal bars and the
  // classic sidebar use is painted by main in its own overlay view above the
  // page views, so group state and behaviour stay one feature across every view.
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)
  const tooltipTimerRef = useRef<number | null>(null)
  const footerCardRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [popoverBottom, setPopoverBottom] = useState(64)
  const [popoverLeft, setPopoverLeft] = useState(SIDEBAR_COLLAPSED_WIDTH + 20)
  // Docked mode only: the popup view reports back when main dismisses the
  // flyout itself (outside click / page click). A press on the footer avatar is
  // handled by main first, so the click that follows must close (not re-open).
  const popoverDismissedAtRef = useRef(0)
  const floatingRef = useRef(floating)
  floatingRef.current = floating

  // Live RAM samples (pushed by main while this sidebar is on screen; the
  // collapsed rail also keeps its ring gauge live).
  const memory = useMemorySnapshot()
  const awakeCount = memory ? memory.awakeTabs : snapshot.stats.awakeTabs
  const sleepingCount = memory ? memory.sleepingTabs : snapshot.stats.sleepingTabs
  const totalMemMb = memory ? memory.totalMemoryMb : snapshot.stats.totalMemoryMb

  const isLightBg = surfaceLight ?? activeSpace.theme.contrast === 'dark'
  const accentRaw = activeSpace.theme.accent || '#7c75ff'
  const accentRgb = parseThemeColor(accentRaw)
  const accentColor = accentRgb
    ? `rgb(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b})`
    : accentRaw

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
  const unfolderedPinned = pinnedTabs.filter((t) => !t.folderId)

  const memoryRatio = Math.max(0.04, Math.min(1, totalMemMb / MEMORY_SCALE_MB))
  const memoryPct = Math.round(memoryRatio * 100)
  const filledSegments = Math.max(1, Math.round(memoryRatio * METER_SEGMENTS))
  const ringRadius = 14
  const ringCirc = 2 * Math.PI * ringRadius

  // ---------------------------------------------------------------------------
  // Hover tooltips (collapsed rail). Portaled to <body> so the panel clip never
  // cuts them, and anchored just right of the hovered icon.
  // ---------------------------------------------------------------------------
  const clearTooltipTimer = (): void => {
    if (tooltipTimerRef.current !== null) {
      window.clearTimeout(tooltipTimerRef.current)
      tooltipTimerRef.current = null
    }
  }
  const hideTooltip = (): void => {
    clearTooltipTimer()
    setTooltip((cur) => (cur ? null : cur))
  }
  const popoverOpenRef = useRef(false)
  popoverOpenRef.current = popoverOpen
  const showTooltip = (
    el: HTMLElement,
    data: { label: string; badge?: string; shortcut?: string }
  ): void => {
    clearTooltipTimer()
    tooltipTimerRef.current = window.setTimeout(() => {
      tooltipTimerRef.current = null
      // The footer popover is a flyout too: hovering other rail icons must not
      // replace it with a tooltip.
      if (popoverOpenRef.current) return
      const r = el.getBoundingClientRect()
      setTooltip({
        label: data.label,
        badge: data.badge,
        shortcut: data.shortcut,
        x: Math.round(r.right + 10),
        y: Math.round(r.top + r.height / 2)
      })
    }, 30)
  }
  const tipProps = (
    data: { label: string; badge?: string; shortcut?: string },
    onlyWhenCollapsed = true
  ): {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => void
    onMouseLeave: () => void
    onMouseDown: () => void
  } => ({
    onMouseEnter: (e) => {
      if (onlyWhenCollapsed && !collapsed) return
      showTooltip(e.currentTarget, data)
    },
    onMouseLeave: () => hideTooltip(),
    onMouseDown: () => hideTooltip()
  })
  useEffect(() => {
    if (!collapsed) hideTooltip()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed])
  useEffect(
    () => () => {
      clearTooltipTimer()
    },
    []
  )

  // Floating overlay: while a rail flyout (tooltip or the collapsed footer
  // popover) is visible, ask main to reserve transparent width to the right of
  // the 56px rail so the flyout is not clipped by the overlay view bounds.
  const flyoutNeeded = floating && collapsed && (tooltip !== null || popoverOpen)
  useEffect(() => {
    if (!floating) return
    window.lenore.setFloatingSidebarFlyout(flyoutNeeded)
  }, [floating, flyoutNeeded])
  useEffect(
    () => () => {
      if (floating) window.lenore.setFloatingSidebarFlyout(false)
    },
    [floating]
  )

  // Docked rail flyouts: the native page view covers everything right of the
  // 56px rail, so main paints the tooltip / popover in a transparent popup view
  // above the page. (Floating mode keeps both inside its overlay view.)
  const docked = !floating
  const dockedFlyout: DockedSidebarFlyoutState | null =
    docked && collapsed
      ? popoverOpen
        ? {
            kind: 'popover',
            left: popoverLeft,
            bottom: popoverBottom,
            width: FUTURISTIC_SIDEBAR_WIDTH - 24,
            light: isLightBg
          }
        : tooltip
          ? {
              kind: 'tooltip',
              label: tooltip.label,
              badge: tooltip.badge,
              shortcut: tooltip.shortcut,
              x: tooltip.x,
              y: tooltip.y
            }
          : null
      : null
  const dockedFlyoutKey = dockedFlyout ? JSON.stringify(dockedFlyout) : ''
  useEffect(() => {
    if (!docked) return
    const state = dockedFlyoutKey ? (JSON.parse(dockedFlyoutKey) as DockedSidebarFlyoutState) : null
    window.lenore.setDockedSidebarFlyout(state)
  }, [docked, dockedFlyoutKey])
  useEffect(() => {
    if (!docked) return
    return () => window.lenore.setDockedSidebarFlyout(null)
  }, [docked])
  useEffect(() => {
    if (!docked) return
    return window.lenore.onShellEvent('lenore:sidebar-flyout-dismissed', (payload) => {
      const kind = (payload as { kind?: string } | null)?.kind
      if (kind === 'popover') {
        popoverDismissedAtRef.current = performance.now()
        setPopoverOpen(false)
      } else {
        setTooltip((cur) => (cur ? null : cur))
      }
    })
  }, [docked])

  // Close the footer popover whenever the rail expands/collapses.
  useEffect(() => {
    setPopoverOpen(false)
  }, [collapsed])

  // Escape closes the popover.
  useEffect(() => {
    if (!popoverOpen) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setPopoverOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [popoverOpen])

  // Pointer down outside the popover / its anchor card closes it.
  useEffect(() => {
    if (!popoverOpen) return
    const onDown = (e: PointerEvent): void => {
      const target = e.target as Node | null
      if (!target) return
      if (popoverRef.current?.contains(target)) return
      if (footerCardRef.current?.contains(target)) return
      setPopoverOpen(false)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [popoverOpen])

  const togglePopover = (): void => {
    // Docked rail: main dismissed the open popover on the press that started
    // this click, so treat the click as the closing toggle.
    if (popoverDismissedAtRef.current && performance.now() - popoverDismissedAtRef.current < 350) {
      popoverDismissedAtRef.current = 0
      setPopoverOpen(false)
      return
    }
    if (!popoverOpen) hideTooltip()
    if (!popoverOpen && footerCardRef.current) {
      // Anchor the popover directly above the footer card / avatar pill, and
      // just right of the rail (so it clears the panel edge when collapsed).
      const r = footerCardRef.current.getBoundingClientRect()
      // Expanded panel: the popover is absolutely positioned against the panel
      // (its offsetParent), so measure from the panel's bottom edge. Collapsed
      // rail (floating overlay / docked flyout): viewport-relative.
      const railEl = footerCardRef.current.closest('[data-ft-sidebar]')
      const panelEl = footerCardRef.current.closest('[data-ft-panel]')
      const anchorBottom =
        collapsed || !panelEl ? window.innerHeight : panelEl.getBoundingClientRect().bottom
      setPopoverBottom(Math.max(12, Math.round(anchorBottom - r.top + 10)))
      if (collapsed && railEl) {
        setPopoverLeft(Math.round(railEl.getBoundingClientRect().right + 12))
      }
    }
    setPopoverOpen((v) => !v)
  }

  // ---------------------------------------------------------------------------
  // Inline download row: the active transfer, or a brief "Done" state right
  // after one completes before fading out.
  // ---------------------------------------------------------------------------
  const activeDownload = useMemo(() => {
    const active = snapshot.downloads
      .filter((d) => d.state === 'progressing' || d.state === 'paused')
      .sort((a, b) => b.startedAt - a.startedAt)
    return active[0] ?? null
  }, [snapshot.downloads])
  const [doneDownload, setDoneDownload] = useState<{ id: string; filename: string } | null>(null)
  const prevActiveDownloadRef = useRef<DownloadEntry | null>(null)
  const doneTimerRef = useRef<number | null>(null)
  useEffect(() => {
    const prev = prevActiveDownloadRef.current
    prevActiveDownloadRef.current = activeDownload
    if (activeDownload) {
      // A new transfer started: clear any lingering Done row.
      if (doneTimerRef.current !== null) {
        window.clearTimeout(doneTimerRef.current)
        doneTimerRef.current = null
      }
      setDoneDownload((cur) => (cur ? null : cur))
      return
    }
    if (prev) {
      const updated = snapshot.downloads.find((d) => d.id === prev.id)
      if (updated && updated.state === 'completed') {
        setDoneDownload({ id: updated.id, filename: updated.filename })
        if (doneTimerRef.current !== null) window.clearTimeout(doneTimerRef.current)
        doneTimerRef.current = window.setTimeout(() => {
          doneTimerRef.current = null
          setDoneDownload(null)
        }, 6000)
      }
    }
  }, [activeDownload, snapshot.downloads])
  useEffect(
    () => () => {
      if (doneTimerRef.current !== null) window.clearTimeout(doneTimerRef.current)
    },
    []
  )

  const downloadRow = activeDownload
    ? {
        id: activeDownload.id,
        filename: activeDownload.filename,
        pct: downloadPct(activeDownload),
        paused: activeDownload.state === 'paused',
        done: false
      }
    : doneDownload
      ? { id: doneDownload.id, filename: doneDownload.filename, pct: 100, paused: false, done: true }
      : null

  // ---------------------------------------------------------------------------
  // Shared bits
  // ---------------------------------------------------------------------------
  const activeTileStyle: React.CSSProperties = {
    backgroundColor: isLightBg ? 'rgba(255,255,255,0.86)' : hexToRgba(accentRaw, 0.26),
    borderColor: isLightBg ? hexToRgba(accentRaw, 0.5) : hexToRgba(accentRaw, 0.62),
    boxShadow: `0 6px 16px -8px ${hexToRgba(accentRaw, 0.8)}, inset 0 1px 0 rgba(255,255,255,0.3)`,
    color: isLightBg ? '#14151a' : '#ffffff'
  }

  const renderFavicon = (tab: BrowserTab, size = 'h-4 w-4'): React.ReactNode => {
    if (tab.easelId) return <Layers className={`${size} shrink-0 text-amber-300`} />
    if (isHomeUrl(tab.url)) {
      return <img src={homeLogoUrl} alt="" draggable={false} className={`${size} shrink-0 object-contain`} />
    }
    if (tab.favicon) {
      return (
        <img
          src={tab.favicon}
          alt=""
          className={`${size} shrink-0 rounded-sm object-contain`}
          onError={(e) => {
            ;(e.currentTarget as HTMLImageElement).style.display = 'none'
          }}
        />
      )
    }
    return <Globe className={`${size} shrink-0 opacity-70`} />
  }

  const tabLabel = (tab: BrowserTab): string => tab.customTitle || tab.title || getHostname(tab.url)

  // Recursive count of tabs inside a folder (including nested folders).
  const folderTabCount = (folderId: string): number =>
    pinnedTabs.filter((t) => t.folderId === folderId).length +
    spaceFolders
      .filter((f) => f.parentId === folderId)
      .reduce((sum, f) => sum + folderTabCount(f.id), 0)

  // ---------------------------------------------------------------------------
  // Collapsed icon rail (56px)
  // ---------------------------------------------------------------------------
  const renderRailIcon = (
    key: string,
    tab: BrowserTab,
    groupLabel: string
  ): React.ReactNode => {
    const isActive = snapshot.activeTabId === tab.id
    return (
      <button
        key={key}
        type="button"
        data-ft-rail-tab={tab.id}
        data-active={isActive ? 'true' : undefined}
        aria-label={`${tabLabel(tab)} (${groupLabel})`}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => void window.lenore.activateTab(tab.id)}
        onContextMenu={(e) => {
          e.preventDefault()
          // Right-click promotes to the expanded panel so the full list (with
          // options) is available.
          if (collapsed) window.lenore.updateSettings({ sidebarCollapsed: false })
        }}
        {...tipProps({
          label: tabLabel(tab),
          badge: groupLabel,
          shortcut: tab.isSleeping && !tab.easelId ? 'Sleeping' : isActive ? 'Active' : undefined
        })}
        className={`ft-tile relative flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[12px] border transition-all duration-150 ${
          isActive ? '' : 'ft-tile-idle'
        } ${tab.isSleeping && !tab.easelId && !isActive ? 'opacity-55' : ''}`}
        style={isActive ? activeTileStyle : undefined}
      >
        {isActive && <span className="ft-active-pill" aria-hidden />}
        {renderFavicon(tab, 'h-[18px] w-[18px]')}
        {tab.isAudioPlaying && (
          <span className="ft-dot-badge" aria-hidden style={{ backgroundColor: accentColor }} />
        )}
        {tab.isSleeping && !tab.easelId && !isActive && (
          <span className="ft-sleep-badge" aria-hidden>
            <Moon className="h-2 w-2" />
          </span>
        )}
      </button>
    )
  }

  const railDivider = (key: string): React.ReactNode => (
    <span key={key} className="ft-rail-divider" aria-hidden />
  )

  const collapsedRail = (
    <div className="ft-rail flex h-full flex-col items-center pb-2.5 pt-2.5" data-ft-rail>
      {/* Space / brand icon: click to expand the panel */}
      <button
        type="button"
        data-ft-brand
        onClick={() => window.lenore.updateSettings({ sidebarCollapsed: false })}
        {...tipProps({ label: activeSpace.name, shortcut: 'Expand' })}
        aria-label={`${activeSpace.name} - expand sidebar`}
        className="ft-brand relative flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[12px] text-[18px] transition-transform duration-150 hover:scale-[1.04]"
      >
        <span className="leading-none">{activeSpace.emoji}</span>
      </button>

      {/* Square Search / Command Bar trigger */}
      <button
        type="button"
        data-ft-search
        onClick={onOpenCommandBar}
        {...tipProps({
          label: 'Search or enter URL',
          shortcut: formatShortcutForPlatform('Ctrl+T', platformStyle)
        })}
        aria-label="Search or Command Bar"
        className="ft-tile ft-tile-idle mt-2 flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[12px] border transition-all duration-150"
      >
        <Search className="h-[17px] w-[17px]" />
      </button>

      <span className="ft-rail-divider mt-2.5" aria-hidden />

      {/* Middle: pinned / favorites / today icons */}
      <div className="ft-rail-scroll no-scrollbar mt-1 flex w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto py-1">
        {favoriteTabs.map((tab) => renderRailIcon(`fav-${tab.id}`, tab, 'Favorite'))}
        {favoriteTabs.length > 0 && (pinnedTabs.length > 0 || todayTabs.length > 0) && railDivider('d1')}
        {pinnedTabs.map((tab) => renderRailIcon(`pin-${tab.id}`, tab, 'Pinned'))}
        {pinnedTabs.length > 0 && todayTabs.length > 0 && railDivider('d2')}
        {todayTabs.map((tab) => renderRailIcon(`today-${tab.id}`, tab, 'Today'))}
        {favoriteTabs.length + pinnedTabs.length + todayTabs.length === 0 && (
          <button
            type="button"
            onClick={onOpenCommandBar}
            {...tipProps({
              label: 'New Tab',
              shortcut: formatShortcutForPlatform('Ctrl+T', platformStyle)
            })}
            className="ft-tile ft-tile-idle flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[12px] border transition-all"
            aria-label="New Tab"
          >
            <Plus className="h-[17px] w-[17px]" />
          </button>
        )}
      </div>

      {/* Bottom: circular memory ring gauge + Space avatar pill with status dot */}
      <div className="mt-1.5 flex shrink-0 flex-col items-center gap-2">
        <button
          type="button"
          data-ft-ring
          data-pct={memoryPct}
          onClick={() => onOpenSettings('processes')}
          {...tipProps({
            label: `Memory · ${formatMemoryMb(totalMemMb)}`,
            badge: `${awakeCount} awake / ${sleepingCount} sleeping`
          })}
          aria-label={`Memory ${memoryPct}%`}
          className="ft-ring relative flex h-[34px] w-[34px] items-center justify-center rounded-full"
        >
          <svg viewBox="0 0 36 36" className="h-[34px] w-[34px] -rotate-90" aria-hidden>
            <circle cx="18" cy="18" r={ringRadius} fill="none" stroke="var(--ft-track)" strokeWidth="2.6" />
            <circle
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke={accentColor}
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeDasharray={`${ringCirc}`}
              strokeDashoffset={`${ringCirc * (1 - memoryRatio)}`}
              style={{ transition: 'stroke-dashoffset 420ms cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
          </svg>
          <span className="ft-ring-text font-mono text-[8px] tabular-nums">{memoryPct}</span>
        </button>

        <button
          type="button"
          ref={collapsed ? footerCardRef : undefined}
          data-ft-avatar
          data-open={popoverOpen ? 'true' : 'false'}
          onClick={togglePopover}
          {...(popoverOpen ? {} : tipProps({ label: activeSpace.name, shortcut: 'Spaces & Settings' }))}
          aria-label={`${activeSpace.name} - Spaces and Settings`}
          aria-expanded={popoverOpen}
          className="ft-avatar relative flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full text-[17px]"
          style={{
            backgroundColor: isLightBg ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.18)',
            borderColor: hexToRgba(accentRaw, 0.55)
          }}
        >
          <span className="leading-none">{activeSpace.emoji}</span>
          <span
            className="ft-status-dot"
            aria-hidden
            style={{ backgroundColor: awakeCount > 0 ? '#34d399' : '#a1a1aa' }}
          />
        </button>
      </div>
    </div>
  )

  // ---------------------------------------------------------------------------
  // Expanded panel (260px)
  // ---------------------------------------------------------------------------
  const renderTabRow = (tab: BrowserTab, depth: number): React.ReactNode => {
    const isActive = snapshot.activeTabId === tab.id
    const title = tabLabel(tab)
    return (
      <div
        key={tab.id}
        role="button"
        tabIndex={0}
        data-ft-tab-row={tab.id}
        data-active={isActive ? 'true' : undefined}
        onClick={() => void window.lenore.activateTab(tab.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            void window.lenore.activateTab(tab.id)
          }
        }}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        className={`ft-row group relative flex cursor-pointer items-center gap-2 rounded-[10px] border py-[6px] pr-1.5 transition-colors duration-150 ${
          isActive ? '' : 'ft-row-idle border-transparent'
        }`}
      >
        {isActive && <span className="ft-active-pill" aria-hidden />}
        {renderFavicon(tab)}
        <span className={`min-w-0 flex-1 truncate text-[12px] leading-tight ${isActive ? 'font-semibold' : ''}`}>
          {title}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {tab.isAudioPlaying && (
            <span className="ft-dot-badge ft-dot-inline" aria-hidden style={{ backgroundColor: accentColor }} />
          )}
          {tab.isSleeping && !tab.easelId && !isActive && (
            <Moon className="h-2.5 w-2.5 opacity-50" aria-hidden />
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              void window.lenore.closeTab(tab.id)
            }}
            className="ft-row-close hidden h-4 w-4 items-center justify-center rounded hover:bg-rose-500/30 group-hover:flex"
            title="Close Tab"
            aria-label={`Close ${title}`}
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      </div>
    )
  }

  const renderFolderTree = (parentId: string | null, depth: number): React.ReactNode =>
    spaceFolders
      .filter((f) => f.parentId === parentId)
      .map((folder: TabFolder) => {
        const childTabs = pinnedTabs.filter((t) => t.folderId === folder.id)
        const count = folderTabCount(folder.id)
        const hasChildren = count > 0 || spaceFolders.some((f) => f.parentId === folder.id)
        const folderColor = tabGroupColor(folder, spaceFolders.indexOf(folder))
        return (
          <div key={folder.id} data-ft-folder={folder.id} data-open={!folder.collapsed ? 'true' : 'false'}>
            <button
              type="button"
              data-ft-folder-head={folder.id}
              data-folder-color={folderColor}
              aria-expanded={!folder.collapsed}
              onClick={() => window.lenore.updateFolder(folder.id, { collapsed: !folder.collapsed })}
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
                if (!folder.collapsed) window.lenore.updateFolder(folder.id, { collapsed: true })
              }}
              style={{ paddingLeft: `${6 + depth * 12}px` }}
              className="ft-row ft-row-idle flex w-full items-center gap-1.5 rounded-[10px] border border-transparent py-[6px] pr-1.5 text-left transition-colors duration-150"
            >
              <ChevronRight
                className={`h-3 w-3 shrink-0 opacity-65 transition-transform duration-200 ${
                  folder.collapsed ? 'rotate-0' : 'rotate-90'
                }`}
              />
              <span
                data-folder-dot
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: folderColor }}
              />
              <span className="shrink-0 text-[12px] leading-none">{folder.emoji}</span>
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{folder.name}</span>
              <span className="ft-count-badge shrink-0 font-mono text-[9.5px] tabular-nums">
                {count}
              </span>
            </button>
            <div className="lenore-folder-body" data-open={!folder.collapsed}>
              <div className="lenore-folder-inner">
                <div className="space-y-0.5">
                  {hasChildren ? (
                    <>
                      {renderFolderTree(folder.id, depth + 1)}
                      {childTabs.map((t) => renderTabRow(t, depth + 1))}
                    </>
                  ) : (
                    <div
                      style={{ paddingLeft: `${24 + depth * 12}px` }}
                      className="ft-empty-hint py-1 pr-2 text-[10.5px]"
                    >
                      Empty group
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )
      })

  const sectionLabel = (label: string, right?: React.ReactNode): React.ReactNode => (
    <div className="ft-section flex items-center gap-2 px-1.5 pb-1 pt-0.5">
      <span className="ft-section-label shrink-0 font-mono text-[9px] font-semibold uppercase tracking-[0.18em]">
        {label}
      </span>
      <span className="ft-section-line h-px flex-1" aria-hidden />
      {right}
    </div>
  )

  const popoverProps = {
    snapshot,
    activeSpace,
    isLightBg,
    accentRaw,
    accentColor,
    onClose: () => setPopoverOpen(false),
    onOpenSettings,
    onOpenThemeStudio,
    onCreateSpace,
    onOpenPasswords
  }

  const expandedPanel = (
    <div className="ft-panel relative flex h-full flex-col px-2.5 pb-2.5 pt-2.5" data-ft-panel>
      {/* Header: Space icon + name left, collapse toggle right */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="ft-brand flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[9px] text-[15px]"
            aria-hidden
          >
            {activeSpace.emoji}
          </span>
          <span className="min-w-0 truncate text-[13.5px] font-semibold">{activeSpace.name}</span>
        </div>
        <button
          type="button"
          data-ft-collapse
          onClick={() => window.lenore.updateSettings({ sidebarCollapsed: true })}
          title={`Collapse to icon rail (${formatShortcutForPlatform('Ctrl+S', platformStyle)})`}
          aria-label="Collapse to icon rail"
          className="ft-tile-idle flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[9px] border transition-colors duration-150"
        >
          <PanelLeftClose className="h-[15px] w-[15px]" />
        </button>
      </div>

      {/* Rounded Search / URL bar with keycap shortcut */}
      <button
        type="button"
        data-ft-searchbar
        onClick={onOpenCommandBar}
        title={`Search or enter URL (${formatShortcutForPlatform('Ctrl+T', platformStyle)})`}
        className="ft-search mt-2.5 flex h-[36px] w-full shrink-0 items-center gap-2 rounded-full border px-3 text-left transition-colors duration-150"
      >
        <Search className="h-3.5 w-3.5 shrink-0 opacity-65" />
        <span className="ft-search-placeholder min-w-0 flex-1 truncate text-[12px]">
          Search or enter URL...
        </span>
        <kbd className="ft-kbd shrink-0 font-mono text-[9.5px]">
          {formatShortcutForPlatform('Ctrl+T', platformStyle)}
        </kbd>
      </button>

      {/* Scrollable content */}
      <div className="ft-body no-scrollbar mt-2.5 min-h-0 flex-1 space-y-2.5 overflow-y-auto">
        {/* Favorites (cross-Space, same set as the rail's star tiles) */}
        {favoriteTabs.length > 0 && (
          <div>
            {sectionLabel('Favorites')}
            <div className="space-y-0.5">
              {favoriteTabs.map((t) => renderTabRow(t, 0))}
            </div>
          </div>
        )}

        {/* Pinned / folders */}
        <div>
          {sectionLabel(
            'Pinned',
            <button
              type="button"
              data-ft-new-folder
              onClick={() =>
                void window.lenore.createFolder(
                  activeSpace.id,
                  'New Group',
                  DEFAULT_TAB_GROUP_EMOJI,
                  null
                )
              }
              title="New group"
              aria-label="New group"
              className="ft-icon-btn flex h-[18px] w-[18px] items-center justify-center rounded-md"
            >
              <FolderPlus className="h-3 w-3" />
            </button>
          )}
          <div className="space-y-0.5">
            {renderFolderTree(null, 0)}
            {unfolderedPinned.map((t) => renderTabRow(t, 0))}
            {unfolderedPinned.length === 0 && spaceFolders.length === 0 && (
              <div className="ft-empty-hint px-2 py-1.5 text-[10.5px] leading-relaxed">
                Pin tabs to keep them in this Space. Right-click a tab to pin it.
              </div>
            )}
          </div>
        </div>

        {/* Today */}
        <div>
          {sectionLabel(
            `Today · ${snapshot.settings.autoArchiveHours}h`,
            todayTabs.length > 0 ? (
              <button
                type="button"
                onClick={() => window.lenore.clearTodayTabs(activeSpace.id)}
                className="ft-link text-[10px] hover:underline"
                title="Archive all Today Tabs"
              >
                Clear
              </button>
            ) : undefined
          )}
          <div className="space-y-0.5">
            {todayTabs.map((t) => renderTabRow(t, 0))}
            <button
              type="button"
              data-ft-newtab
              onClick={() =>
                void window.lenore.createTab({ url: HOME_URL, tier: 'today', activate: true })
              }
              className="ft-row ft-row-idle flex w-full items-center gap-2 rounded-[10px] border border-transparent px-2 py-[6px] text-left text-[12px] transition-colors duration-150"
              title="New Tab (opens the Lenore homepage)"
            >
              <Plus className="h-3.5 w-3.5 shrink-0 opacity-70" />
              <span>New Tab</span>
            </button>
          </div>
        </div>

        {/* Inline active download row (percentage -> Done) */}
        {downloadRow && (
          <div data-ft-download data-done={downloadRow.done ? 'true' : 'false'}>
            {sectionLabel('Download')}
            <div
              className="ft-download relative overflow-hidden rounded-[10px] border px-2 py-1.5"
              title={downloadRow.filename}
            >
              <div className="flex items-center gap-2">
                {downloadRow.done ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <Download className="h-3.5 w-3.5 shrink-0 opacity-80" />
                )}
                <span className="min-w-0 flex-1 truncate text-[11.5px]">{downloadRow.filename}</span>
                <span
                  className={`shrink-0 font-mono text-[10px] tabular-nums ${
                    downloadRow.done ? 'text-emerald-400' : ''
                  }`}
                >
                  {downloadRow.done ? 'Done' : `${downloadRow.pct}%`}
                </span>
              </div>
              <div className="ft-progress mt-1.5 h-[3px] w-full overflow-hidden rounded-full">
                <div
                  className="ft-progress-fill h-full rounded-full"
                  style={{
                    width: `${downloadRow.done ? 100 : downloadRow.pct}%`,
                    backgroundColor: downloadRow.done ? '#34d399' : accentColor,
                    opacity: downloadRow.paused ? 0.55 : 1
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom: segmented bar meter (live memory) */}
      <button
        type="button"
        data-ft-meter
        data-pct={memoryPct}
        data-awake={awakeCount}
        data-sleeping={sleepingCount}
        data-total-mb={Math.round(totalMemMb)}
        onClick={() => onOpenSettings('processes')}
        title={`${awakeCount} awake · ${sleepingCount} sleeping · ${formatMemoryMb(
          totalMemMb
        )} total - click for Lenore Process & Memory Inspector`}
        className="ft-meter mt-2 block w-full shrink-0 rounded-[11px] px-1.5 pb-1.5 pt-1.5 text-left transition-colors"
      >
        <span className="flex items-baseline justify-between gap-2">
          <span className="ft-section-label font-mono text-[9px] font-semibold uppercase tracking-[0.18em]">
            Memory
          </span>
          <span className="ft-meter-text truncate font-mono text-[9.5px] tabular-nums">
            {formatMemoryMb(totalMemMb)} · {awakeCount} awake / {sleepingCount} sleeping
          </span>
        </span>
        <span className="mt-1.5 flex h-[16px] items-end gap-[2.5px]" aria-hidden>
          {Array.from({ length: METER_SEGMENTS }, (_, i) => {
            const filled = i < filledSegments
            const isCap = i === filledSegments - 1
            return (
              <span
                key={i}
                className="ft-meter-bar block flex-1 rounded-full"
                data-filled={filled ? 'true' : 'false'}
                data-cap={isCap ? 'true' : undefined}
                style={{
                  height: isCap ? '16px' : filled ? '11px' : '7px',
                  backgroundColor: isCap
                    ? accentColor
                    : filled
                      ? 'var(--text-primary)'
                      : 'var(--ft-track)',
                  boxShadow: isCap ? `0 0 8px ${hexToRgba(accentRaw, 0.9)}` : undefined
                }}
              />
            )
          })}
        </span>
      </button>

      {/* Footer Space / profile card with up/down chevron */}
      <button
        type="button"
        ref={!collapsed ? footerCardRef : undefined}
        data-ft-footer
        data-open={popoverOpen ? 'true' : 'false'}
        aria-expanded={popoverOpen}
        aria-haspopup="menu"
        onClick={togglePopover}
        className="ft-footer mt-2 flex w-full shrink-0 items-center gap-2 rounded-[13px] border px-2 py-[7px] text-left transition-colors duration-150"
      >
        <span
          className="ft-avatar relative flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[15px]"
          style={{
            backgroundColor: isLightBg ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.18)',
            borderColor: hexToRgba(accentRaw, 0.55)
          }}
        >
          <span className="leading-none">{activeSpace.emoji}</span>
          <span
            className="ft-status-dot"
            aria-hidden
            style={{ backgroundColor: awakeCount > 0 ? '#34d399' : '#a1a1aa' }}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-semibold leading-tight">
            {activeSpace.name}
          </span>
          <span className="ft-footer-sub block truncate text-[10px] leading-tight">
            {snapshot.spaces.length} {snapshot.spaces.length === 1 ? 'Space' : 'Spaces'} ·{' '}
            {activeSpace.theme.name}
          </span>
        </span>
        <ChevronUp
          className={`ft-chevron h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
            popoverOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {popoverOpen && (
        <FtSpacePopover
          {...popoverProps}
          placement="panel"
          bottom={popoverBottom}
          popoverRef={popoverRef}
        />
      )}
    </div>
  )

  return (
    <aside
      className={`ft-sidebar relative z-[1] flex h-full min-w-0 flex-col no-drag select-none ${
        collapsed ? 'items-stretch' : ''
      }`}
      data-ft-sidebar
      data-collapsed={collapsed ? 'true' : 'false'}
      data-surface-light={isLightBg ? 'true' : 'false'}
      style={
        {
          '--ft-accent': accentColor,
          '--ft-accent-soft': hexToRgba(accentRaw, 0.24),
          '--ft-accent-line': hexToRgba(accentRaw, 0.6),
          width: collapsed ? SIDEBAR_COLLAPSED_WIDTH : FUTURISTIC_SIDEBAR_WIDTH
        } as React.CSSProperties
      }
    >
      {collapsed ? collapsedRail : expandedPanel}

      {/* Footer popover in rail mode (floating overlay only): portaled to <body>
          so it can fly out to the right of the 56px rail without being clipped
          by the panel. In docked mode main paints it above the page view. */}
      {floating &&
        collapsed &&
        popoverOpen &&
        createPortal(
          <FtSpacePopover
            {...popoverProps}
            placement="rail"
            bottom={popoverBottom}
            popoverRef={popoverRef}
          />,
          document.body
        )}

      {/* Hover tooltip (collapsed rail, floating overlay): crisp floating pill
          to the right of the icon. Docked mode paints it via main instead. */}
      {floating &&
        collapsed &&
        tooltip &&
        createPortal(
          <div
            data-ft-tooltip
            role="tooltip"
            className="ft-tooltip pointer-events-none fixed z-[90] flex items-center gap-2 whitespace-nowrap"
            style={{
              left: tooltip.x,
              top: tooltip.y,
              // Floating overlay: the flyout slack is a fixed 260px, so cap the
              // pill at the view's right edge (minus 8px) and let the label
              // ellipsize instead of clipping past the overlay bounds.
              maxWidth: floating ? `calc(100vw - ${tooltip.x}px - 8px)` : undefined
            }}
          >
            <span className="ft-tooltip-label">{tooltip.label}</span>
            {tooltip.badge && <span className="ft-tooltip-badge">{tooltip.badge}</span>}
            {tooltip.shortcut && <kbd className="ft-tooltip-kbd font-mono">{tooltip.shortcut}</kbd>}
          </div>,
          document.body
        )}
    </aside>
  )
}
