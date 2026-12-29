import React, { useMemo, useState } from 'react'
import {
  Archive,
  ChevronRight,
  Columns2,
  Globe,
  LayoutGrid,
  Layers,
  Maximize2,
  Minimize2,
  Moon,
  PanelLeft,
  Plus,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { HOME_URL, isHomeUrl } from '../../../shared/internalPages'
import type { AppSnapshot, BrowserTab, SettingsTab, Space, TabFolder } from '../../../shared/types'
import { buildHorizontalStrip } from '../../../shared/tabGroups'
import homeLogoUrl from '../assets/lenore-flame.png'
import { SpaceEditPopover, anchorFromRect, type SpaceEditorAnchor } from './SpaceEditPopover'
import { groupMenuAnchor } from './TabGroupMenu'
import { formatShortcutForPlatform } from '../../../shared/platformStyle'
import { usePlatformStyle } from '../platformStyleContext'

interface TopBarTabsProps {
  snapshot: AppSnapshot
  activeSpace: Space
  isLightBg: boolean
  onOpenSettings: (tab?: SettingsTab) => void
  onCreateSpace: () => void
  onSwitchToSidebar: () => void
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export const TopBarTabs: React.FC<TopBarTabsProps> = ({
  snapshot,
  activeSpace,
  isLightBg,
  onOpenSettings,
  onCreateSpace,
  onSwitchToSidebar
}) => {
  const platformStyle = usePlatformStyle()
  const [dragTabId, setDragTabId] = useState<string | null>(null)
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
    const anchor = anchorFromRect(e.currentTarget.getBoundingClientRect())
    setSpaceEditor((cur) => (cur?.spaceId === spaceId ? null : { spaceId, anchor }))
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

  const textMuted = isLightBg ? 'text-zinc-700/80' : 'text-white/65'
  // Accent-tinted pills (see the token block in index.css): resting chips use
  // a light mix of `--accent` and hover to a slightly brighter one; the active
  // chip/tab uses the strongest accent mix so it never reads as a flat grey
  // square on the tinted bar.
  const tileBg = 'lenore-tab-pill'
  const activeTileBg = `lenore-tab-pill-active shadow-md ${isLightBg ? 'text-zinc-900' : 'text-white'}`
  const iconHover = 'hover:bg-[var(--tab-pill-hover)]'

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
  // Groups first (as capsules that hold their member pills), then ungrouped
  // pinned tabs, then Today tabs — groups collapsed in the sidebar or in the
  // menu hide their member pills here too (same store record).
  const strip = useMemo(
    () => buildHorizontalStrip(snapshot.folders, activeSpace.id, pinnedTabs, todayTabs),
    [snapshot.folders, activeSpace.id, pinnedTabs, todayTabs]
  )
  // Flat, visible order used for "New group with next tab".
  const visibleTabIds = useMemo(() => {
    const ids: string[] = []
    for (const item of strip) {
      if (item.kind === 'group') {
        if (!item.folder.collapsed) for (const t of item.tabs) ids.push(t.id)
      } else ids.push(item.tab.id)
    }
    return ids
  }, [strip])

  const nextTabIdAfter = (tabId: string): string | null => {
    const idx = visibleTabIds.indexOf(tabId)
    return idx >= 0 && idx + 1 < visibleTabIds.length ? visibleTabIds[idx + 1] : null
  }

  // Menus are painted by main in their own transparent overlay view above the
  // page views, so opening one never hides the active page.
  const openTabMenu = (e: React.MouseEvent, tab: BrowserTab) => {
    e.preventDefault()
    e.stopPropagation()
    window.lenore.openTabGroupMenu({
      kind: 'tab',
      tabId: tab.id,
      nextTabId: tab.tier === 'favorite' ? null : nextTabIdAfter(tab.id),
      x: Math.round(e.clientX),
      y: Math.round(e.clientY)
    })
  }

  const openGroupMenu = (e: React.MouseEvent, folder: TabFolder) => {
    e.preventDefault()
    e.stopPropagation()
    window.lenore.openTabGroupMenu({
      kind: 'group',
      folderId: folder.id,
      ...groupMenuAnchor(e.currentTarget, e.clientX, e.clientY)
    })
  }

  const endDrag = () => {
    setDragTabId(null)
    setGroupDrop(null)
  }

  const renderFavicon = (tab: BrowserTab, size = 'w-3.5 h-3.5') => {
    if (tab.easelId) return <Layers className={`${size} text-amber-300 shrink-0`} />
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

  const renderTab = (tab: BrowserTab, group?: { folder: TabFolder; color: string }) => {
    const isActive = snapshot.activeTabId === tab.id
    const isInSplit = Boolean(snapshot.splitTabs?.includes(tab.id))
    const title = tab.customTitle || tab.title || getHostname(tab.url)
    const groupStyle = group
      ? ({
          ['--group-color' as string]: group.color,
          backgroundColor: `color-mix(in srgb, ${group.color} 14%, transparent)`,
          boxShadow: `inset 0 -2px 0 ${group.color}`
        } as React.CSSProperties)
      : undefined
    return (
      <div
        key={tab.id}
        role="button"
        tabIndex={0}
        data-tab-id={tab.id}
        data-tab-group={group ? group.folder.id : undefined}
        data-group-color={group ? group.color : undefined}
        draggable
        onDragStart={(e) => {
          setDragTabId(tab.id)
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', tab.id)
        }}
        onDragEnd={endDrag}
        onDragOver={(e) => {
          if (!dragTabId || dragTabId === tab.id) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
        }}
        onDrop={(e) => {
          e.preventDefault()
          const src = dragTabId
          if (src && src !== tab.id) {
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
            const position = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
            window.lenore.moveTab(src, {
              tier: tab.tier,
              folderId: tab.tier === 'pinned' ? tab.folderId : null,
              spaceId: activeSpace.id,
              targetTabId: tab.id,
              position
            })
          }
          endDrag()
        }}
        onClick={() => void window.lenore.activateTab(tab.id)}
        onContextMenu={(e) => openTabMenu(e, tab)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') void window.lenore.activateTab(tab.id)
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault()
            void window.lenore.closeTab(tab.id)
          }
        }}
        className={`group lenore-surface relative flex items-center gap-1.5 h-7 pl-2 pr-1 border text-[11.5px] shrink-0 max-w-[200px] cursor-pointer transition-all duration-150 ${
          isActive ? activeTileBg : `border-transparent ${tileBg}`
        } ${isInSplit ? (isLightBg ? 'ring-1 ring-black/20' : 'ring-1 ring-white/30') : ''}`}
        style={groupStyle}
        title={`${title}\n${tab.url}${tab.isSleeping ? ' (Sleeping)' : ''}${isInSplit ? ' (In split view)' : ''}${group ? `\nGroup: ${group.folder.name}` : ''}`}
      >
        {isInSplit && <Columns2 className="w-3 h-3 shrink-0 opacity-80" />}
        {renderFavicon(tab)}
        <span className={`truncate max-w-[140px] ${isActive ? 'font-semibold' : ''}`}>{title}</span>
        {!isInSplit && !isActive && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              window.lenore.splitWithTab(tab.id)
            }}
            data-split-open={tab.id}
            className={`hidden group-hover:flex p-0.5 rounded ${iconHover} shrink-0`}
            title="Open in split view"
          >
            <Columns2 className="w-3 h-3" />
          </button>
        )}
        {tab.isAudioPlaying && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              window.lenore.tabAction(tab.id, 'mute')
            }}
            className="p-0.5 rounded hover:bg-white/15 shrink-0"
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
          <Moon className="w-2.5 h-2.5 opacity-45 shrink-0" />
        )}
        <button
          onClick={(e) => {
            e.stopPropagation()
            void window.lenore.closeTab(tab.id)
          }}
          className="hidden group-hover:flex p-0.5 rounded hover:bg-rose-500/30 shrink-0"
          title="Close Tab"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    )
  }

  const renderGroup = (folder: TabFolder, tabs: BrowserTab[], color: string) => {
    const collapsed = folder.collapsed
    const isDrop = groupDrop === folder.id
    return (
      <div
        key={`group:${folder.id}`}
        data-tab-group-wrap={folder.id}
        data-group-color={color}
        data-collapsed={collapsed ? 'true' : 'false'}
        className={`lenore-surface topbar-group-wrap flex items-center gap-1 h-7 border transition-[background-color,border-color,box-shadow] duration-150 ${
          isDrop ? 'ring-2' : ''
        }`}
        style={{
          borderColor: isDrop
            ? color
            : `color-mix(in srgb, ${color} 55%, transparent)`,
          backgroundColor: `color-mix(in srgb, ${color} ${isDrop ? 26 : 15}%, transparent)`,
          boxShadow: isDrop ? `0 0 0 2px color-mix(in srgb, ${color} 35%, transparent)` : undefined
        }}
        onDragOver={(e) => {
          if (!dragTabId) return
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
          const src = dragTabId
          if (src) {
            window.lenore.moveTab(src, {
              tier: 'pinned',
              folderId: folder.id,
              spaceId: activeSpace.id
            })
          }
          endDrag()
        }}
      >
        <button
          type="button"
          data-tab-group-chip={folder.id}
          data-collapsed={collapsed ? 'true' : 'false'}
          aria-expanded={!collapsed}
          aria-label={`${folder.name} group, ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'} — click to ${collapsed ? 'expand' : 'collapse'}, right-click for options`}
          onClick={() => window.lenore.updateFolder(folder.id, { collapsed: !collapsed })}
          onContextMenu={(e) => openGroupMenu(e, folder)}
          title={`${folder.name} — ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'} (click to ${collapsed ? 'expand' : 'collapse'}, right-click to rename, recolour or ungroup)`}
          className="topbar-group-chip flex items-center gap-1.5 h-6 pl-1.5 pr-2 shrink-0 text-[11px] font-medium transition hover:bg-white/10"
          style={{ color: isLightBg ? '#17161C' : '#fafafa' }}
        >
          <ChevronRight
            className={`w-3 h-3 shrink-0 opacity-70 transition-transform duration-150 ${
              collapsed ? 'rotate-0' : 'rotate-90'
            }`}
          />
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: color }}
            aria-hidden
          />
          <span className="shrink-0 text-[11px] leading-none">{folder.emoji}</span>
          {!collapsed && <span className="lenore-group-name max-w-[92px]">{folder.name}</span>}
          <span
            data-tab-group-count={folder.id}
            className="shrink-0 rounded-full px-1 font-mono text-[9.5px] leading-[14px] tabular-nums"
            style={{
              backgroundColor: `color-mix(in srgb, ${color} 30%, transparent)`,
              color: isLightBg ? '#17161C' : '#ffffff'
            }}
          >
            {tabs.length}
          </span>
        </button>
        {!collapsed && tabs.map((t) => renderTab(t, { folder, color }))}
      </div>
    )
  }

  return (
    <>
      <div
        className={`topbar-tabs h-10 shrink-0 px-2 flex items-center gap-1.5 border-b drag-region select-none ${
          isLightBg ? 'border-black/5 text-zinc-900' : 'border-white/[0.05] text-white'
        }`}
        data-topbar-tabs
        data-appearance={isLightBg ? 'light' : 'dark'}
        style={
          {
            // The accent drives the opaque `--surface-tabstrip` gradient and the
            // pill tokens in CSS. No glass alpha and no backdrop filter here: the
            // strip keeps the same opaque tinted fill in Solid, Acrylic and
            // Frosted modes, so nothing behind it can bleed through.
            '--accent': activeSpace.theme.accent
          } as React.CSSProperties
        }
      >
        {/* Workspace switcher — Dia-style profile chips + a labelled New Space chip
            (a bare "+" here read as New Tab, which lives at the right end). */}
        <div className="flex items-center gap-0.5 no-drag shrink-0" data-workspace-cluster>
          {snapshot.spaces.map((sp, i) => {
            const isCurrent = sp.id === activeSpace.id
            return (
              <button
                key={sp.id}
                type="button"
                data-space-chip={sp.id}
                data-space-editor-trigger={sp.id}
                data-jn-tone={String(i % 5)}
                onClick={() => switchToSpace(sp.id)}
                onContextMenu={(e) => openSpaceEditor(e, sp.id)}
                className={`h-6 min-w-6 px-1 rounded-md text-[13px] flex items-center justify-center transition ${
                  isCurrent ? activeTileBg : `opacity-60 hover:opacity-100 ${iconHover}`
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
            className={`h-6 pl-1 pr-1.5 ml-0.5 rounded-md flex items-center gap-1 transition ${tileBg} lenore-tab-pill-border border text-[10.5px] font-medium`}
            title="New Space — its own logins, cookies, history and theme"
            aria-label="New Space"
          >
            <LayoutGrid className="w-3 h-3 shrink-0" />
            <span className="whitespace-nowrap leading-none">New Space</span>
          </button>
        </div>

        <div className="w-px h-4 bg-current opacity-15 shrink-0" />

        {/* Favorites — app-style icon chips */}
        <div className="flex items-center gap-1 no-drag shrink-0" data-favorite-chips>
          {favorites.map((tab) => {
            const isActive = snapshot.activeTabId === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => void window.lenore.activateTab(tab.id)}
                onContextMenu={(e) => openTabMenu(e, tab)}
                className={`h-7 w-7 rounded-lg border flex items-center justify-center transition shrink-0 ${
                  isActive ? activeTileBg : `${tileBg} lenore-tab-pill-border`
                }`}
                title={`${tab.customTitle || tab.title}\n${tab.url}`}
              >
                {renderFavicon(tab, 'w-4 h-4')}
              </button>
            )
          })}
        </div>

        {favorites.length > 0 && <div className="w-px h-4 bg-current opacity-10 shrink-0" />}

        {/* Open tabs — group capsules + horizontal pill strip */}
        <div
          className="topbar-tabstrip flex items-center gap-1 flex-1 min-w-0 overflow-x-auto no-scrollbar no-drag"
          data-topbar-tabstrip
        >
          {strip.map((item) =>
            item.kind === 'group'
              ? renderGroup(item.folder, item.tabs, item.color)
              : renderTab(item.tab)
          )}
          {strip.length === 0 && (
            <span className={`text-[11px] px-1.5 shrink-0 ${textMuted}`}>
              No open tabs in {activeSpace.name}
            </span>
          )}
        </div>

        {/* Right controls: New Tab leads the utility cluster so it shares the
            same 26px hit box, radius, gap and vertical centring as the icons
            beside it and sits before the window controls. */}
        <div className="flex items-center gap-0.5 no-drag shrink-0" data-topbar-right-cluster>
          <button
            type="button"
            onClick={() =>
              void window.lenore.createTab({ url: HOME_URL, tier: 'today', activate: true })
            }
            data-new-tab
            className="h-[26px] w-[26px] rounded-lg border flex items-center justify-center transition shrink-0 lenore-tab-pill lenore-tab-pill-border"
            title="New Tab (opens the Lenore homepage)"
            aria-label="New Tab"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 mx-0.5 bg-current opacity-10" />

          <button
            type="button"
            onClick={() => onOpenSettings('archive')}
            className="lnr-strip-btn h-[26px] w-[26px] rounded-lg flex items-center justify-center transition"
            title={`Archived Tabs (${snapshot.archivedTabs.length})`}
          >
            <Archive className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onSwitchToSidebar}
            className="lnr-strip-btn h-[26px] w-[26px] rounded-lg flex items-center justify-center transition"
            title={`Switch to Vertical Sidebar (${formatShortcutForPlatform('Ctrl+Shift+S', platformStyle)})`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 mx-0.5 bg-current opacity-10" />

          <button
            type="button"
            onClick={() => window.lenore.windowAction('minimize')}
            data-win-control="minimize"
            className="lnr-strip-btn h-[26px] w-[26px] rounded-lg flex items-center justify-center transition"
            title="Minimize"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => window.lenore.windowAction('maximize')}
            data-win-control="maximize"
            className="lnr-strip-btn h-[26px] w-[26px] rounded-lg flex items-center justify-center transition"
            title="Maximize"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => window.lenore.windowAction('close')}
            data-win-control="close"
            className="lnr-strip-btn lnr-win-btn--close h-[26px] w-[26px] rounded-lg flex items-center justify-center bg-transparent transition"
            title="Close"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      {spaceEditorNode}
    </>
  )
}
