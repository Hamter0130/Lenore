import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  Columns2,
  Command,
  ExternalLink,
  Eye,
  Globe,
  History,
  KeyRound,
  Layers,
  Moon,
  Palette,
  Plus,
  Puzzle,
  Search,
  Shield,
  Sparkles,
  Star,
  Wand2,
  Zap
} from 'lucide-react'
import { HOME_URL } from '../../../shared/internalPages'
import { openCaseFolder, pinUrlToEaselHub, type CaseHub } from '../../../shared/caseFiles'
import { classifyAddressInput } from '../../../shared/urlInput'
import { getThemeAccent } from '../themeAccent'
import type { AppViewSnapshot, Easel, SettingsTab, SpaceTheme } from '../../../shared/types'

interface CommandBarProps {
  snapshot: AppViewSnapshot
  /** Effective theme for the active Space (wallpaper palette when active). */
  theme?: SpaceTheme | null
  initialQuery?: string
  onClose: () => void
  onOpenThemeStudio: () => void
  onOpenBoosts: () => void
  onOpenAtc: () => void
  onOpenPasswords: () => void
  onOpenSettings: (tab?: SettingsTab) => void
}

interface PaletteItem {
  id: string
  kind: 'tab' | 'history' | 'action' | 'navigate'
  title: string
  subtitle: string
  badge?: string
  icon: React.ReactNode
  run: (mode?: 'default' | 'peek' | 'lenore-mini') => void
}

export const CommandBar: React.FC<CommandBarProps> = ({
  snapshot,
  theme,
  initialQuery = '',
  onClose,
  onOpenThemeStudio,
  onOpenBoosts,
  onOpenAtc,
  onOpenPasswords,
  onOpenSettings
}) => {
  const [query, setQuery] = useState(initialQuery)
  const [selectedIndex, setSelectedIndex] = useState(0)
  // Accent scale for this subtree (emerald utilities re-tint) + the accent-tinted
  // panel surface from the root theme tokens.
  const accent = useMemo(() => getThemeAccent(theme), [theme?.accent, theme?.colors?.join('|')])

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase()
    const list: PaletteItem[] = []

    const activeTab = snapshot.tabs.find((t) => t.id === snapshot.activeTabId)
    // "Add current tab to Case Files" only applies to real web pages: not the
    // built-in home page, internal lenore:// pages, or another board.
    const canPinActivePage = Boolean(
      activeTab &&
        !activeTab.easelId &&
        /^https?:\/\//i.test(activeTab.url || '') &&
        activeTab.url !== HOME_URL
    )

    // Direct URL or Search entry when user types
    if (query.trim()) {
      // Same URL-vs-search rule as the main process (dotted version strings
      // such as "batman2.1" or "python3.12" are searches, not hosts).
      const looksLikeUrl = classifyAddressInput(query) === 'url'
      list.push({
        id: 'go-direct',
        kind: 'navigate',
        title: looksLikeUrl ? `Open ${query.trim()}` : `Search "${query.trim()}"`,
        subtitle: 'Enter: New Tab · Shift+Enter: Peek · Alt+Enter: Lenore Mini',
        badge: looksLikeUrl ? 'URL' : 'Search',
        icon: looksLikeUrl ? (
          <Globe className="w-4 h-4 text-sky-400" />
        ) : (
          <Search className="w-4 h-4 text-[var(--accent)]" />
        ),
        run: (mode) => {
          if (mode === 'peek') {
            void window.lenore.openPeek(query.trim(), activeTab?.id)
          } else if (mode === 'lenore-mini') {
            void window.lenore.openLenoreMini(query.trim(), snapshot.activeSpaceId)
          } else {
            void window.lenore.createTab({ url: query.trim(), tier: 'today', activate: true })
          }
          onClose()
        }
      })
    }

    // Open tabs across all Spaces
    for (const tab of snapshot.tabs) {
      const sp = snapshot.spaces.find((s) => s.id === tab.spaceId)
      const label = tab.customTitle || tab.title || tab.url
      if (!q || label.toLowerCase().includes(q) || tab.url.toLowerCase().includes(q)) {
        list.push({
          id: `tab-${tab.id}`,
          kind: 'tab',
          title: label,
          subtitle: tab.url,
          badge: `${sp?.emoji ?? ''} ${sp?.name ?? 'Tab'}`,
          icon: tab.easelId ? (
            <Layers className="w-4 h-4 text-amber-300" />
          ) : (
            <Globe className="w-4 h-4 text-emerald-300" />
          ),
          run: () => {
            void window.lenore.activateTab(tab.id)
            onClose()
          }
        })
      }
    }

    // Browser actions & Extensions
    const actions: PaletteItem[] = [
      {
        id: 'act-new-tab',
        kind: 'action',
        title: 'New Tab — Lenore Homepage',
        subtitle: 'Open a new tab with the Lenore search homepage',
        badge: 'Tab',
        icon: <Plus className="w-4 h-4 text-emerald-300" />,
        run: () => {
          void window.lenore.createTab({ url: HOME_URL, tier: 'today', activate: true })
          onClose()
        }
      },
      {
        id: 'act-split-view',
        kind: 'action',
        title: snapshot.splitTabs
          ? 'Close Split View'
          : 'Split View - Two Tabs Side by Side',
        subtitle: snapshot.splitTabs
          ? 'Return the focused tab to full width (Ctrl+Shift+\\)'
          : 'Open the last-used tab beside this one (Ctrl+Shift+\\)',
        badge: 'Layout',
        icon: <Columns2 className="w-4 h-4 text-sky-300" />,
        run: () => {
          void window.lenore.toggleSplit()
          onClose()
        }
      },
      {
        id: 'act-lenore-mini',
        kind: 'action',
        title: 'Open Lenore Mini Window',
        subtitle: 'Lightweight disposable mini-window (Alt+Ctrl+N)',
        badge: 'Action',
        icon: <ExternalLink className="w-4 h-4 text-cyan-300" />,
        run: () => {
          void window.lenore.openLenoreMini(query.trim() || undefined, snapshot.activeSpaceId)
          onClose()
        }
      },
      {
        id: 'act-theme',
        kind: 'action',
        title: 'Lenore Theme Studio',
        subtitle: 'Customize gradient angle dial, grain noise & Lenore palettes',
        badge: 'Theme',
        icon: <Palette className="w-4 h-4 text-pink-300" />,
        run: () => {
          onClose()
          onOpenThemeStudio()
        }
      },
      {
        id: 'act-zap',
        kind: 'action',
        title: 'Boost Zap Tool — Remove Page Elements',
        subtitle: 'Click any annoying element on the active page to zap it forever',
        badge: 'Boost',
        icon: <Zap className="w-4 h-4 text-rose-400" />,
        run: () => {
          onClose()
          void window.lenore.toggleZapMode()
        }
      },
      {
        id: 'act-boosts',
        kind: 'action',
        title: 'Open Boosts Studio',
        subtitle: 'Restyle websites with custom colors, fonts & CSS',
        badge: 'Boost',
        icon: <Wand2 className="w-4 h-4 text-violet-300" />,
        run: () => {
          onClose()
          onOpenBoosts()
        }
      },
      {
        id: 'act-easel',
        kind: 'action',
        title: 'Create New Case Files Board',
        subtitle: 'Noir evidence hub: stacked case folders, corkboard, red strings & live captures',
        badge: 'Case Files',
        icon: <Layers className="w-4 h-4 text-amber-300" />,
        run: () => {
          void window.lenore.createEasel(snapshot.activeSpaceId, query.trim() || 'New Case Files Board')
          onClose()
        }
      },
      ...(canPinActivePage
        ? [
            {
              id: 'act-pin-case-file',
              kind: 'action' as const,
              title: 'Add Current Tab to Case Files',
              subtitle: `Pin ${activeTab?.title || activeTab?.url || 'this page'} as a live webpage card on the Case Files board`,
              badge: 'Case Files',
              icon: <Layers className="w-4 h-4 text-rose-300" />,
              run: () => {
                const url = activeTab?.url ?? ''
                const title = activeTab?.title || undefined
                const spaceHubs = snapshot.easels.filter(
                  (e) => e.spaceId === snapshot.activeSpaceId
                )
                // Prefer the board already open as a tab in this Space so the
                // user lands on the card that was just pinned; otherwise open
                // a fresh board and pin the page there.
                const openBoardTab = snapshot.tabs.find(
                  (t) => t.easelId && spaceHubs.some((e) => e.id === t.easelId)
                )
                const openHub = openBoardTab
                  ? spaceHubs.find((e) => e.id === openBoardTab.easelId)
                  : undefined
                // A pin drops the card into the hub's open folder (or its first
                // one). If the hub is sitting on its folder home, switch it to
                // the folder that just received the card so the user lands on
                // the evidence instead of an empty-looking home screen.
                const revealPinned = (before: Easel, after: CaseHub): CaseHub => {
                  if (after === before) return after
                  const targetId = after.folders.some((f) => f.id === before.activeFolderId)
                    ? before.activeFolderId
                    : after.folders[0]?.id ?? null
                  return targetId && targetId !== after.activeFolderId
                    ? openCaseFolder(after, targetId)
                    : after
                }
                if (openHub && openBoardTab) {
                  const next = revealPinned(
                    openHub,
                    pinUrlToEaselHub(openHub, { url, title, kind: 'webpage' })
                  )
                  if (next !== openHub) window.lenore.updateEasel(next)
                  void window.lenore.activateTab(openBoardTab.id)
                } else {
                  void (async () => {
                    try {
                      const created = await window.lenore.createEasel(
                        snapshot.activeSpaceId,
                        'New Case Files Board'
                      )
                      const hub = created?.easel
                      if (!hub) return
                      const next = revealPinned(
                        hub,
                        pinUrlToEaselHub(hub, { url, title, kind: 'webpage' })
                      )
                      if (next !== hub) window.lenore.updateEasel(next)
                      if (created.tab) void window.lenore.activateTab(created.tab.id)
                    } catch {
                      // Bridge hiccup: nothing was pinned, palette still closes.
                    }
                  })()
                }
                onClose()
              }
            }
          ]
        : []),
      {
        id: 'act-passwords',
        kind: 'action',
        title: 'Passwords',
        subtitle: 'Open the local password vault (locked or unlocked)',
        badge: 'Vault',
        icon: <KeyRound className="w-4 h-4 text-violet-300" />,
        run: () => {
          onClose()
          onOpenPasswords()
        }
      },
      {
        id: 'act-atc',
        kind: 'action',
        title: 'Air Traffic Control Rules',
        subtitle: 'Route external links from Slack/Mail into specific Spaces',
        badge: 'Routing',
        icon: <Sparkles className="w-4 h-4 text-indigo-300" />,
        run: () => {
          onClose()
          onOpenAtc()
        }
      },
      {
        id: 'act-ublock-pop',
        kind: 'action',
        title: 'uBlock Origin — Extension Popup',
        subtitle: snapshot.stats.ublockLoaded
          ? `Active (${snapshot.stats.blockedRequests} requests blocked)`
          : 'Configure uBlock Origin',
        badge: 'Extension',
        icon: <Shield className="w-4 h-4 text-red-400" />,
        run: () => {
          onClose()
          void window.lenore.openUblockPopup()
        }
      },
      {
        id: 'act-ublock-dash',
        kind: 'action',
        title: 'uBlock Origin — Full Filter Dashboard',
        subtitle: 'Manage filter lists, My Filters, and dynamic rules',
        badge: 'Extension',
        icon: <Shield className="w-4 h-4 text-red-400" />,
        run: () => {
          onClose()
          void window.lenore.openUblockDashboard()
        }
      },
      {
        id: 'act-hibernate',
        kind: 'action',
        title: 'Hibernate Inactive Tabs (Zero Idle Processes)',
        subtitle: `Sleep ${snapshot.stats.awakeTabs > 1 ? snapshot.stats.awakeTabs - 1 : 0} background tab(s) immediately`,
        badge: 'Lenore',
        icon: <Moon className="w-4 h-4 text-emerald-300" />,
        run: () => {
          void window.lenore.hibernateInactiveTabs()
          onClose()
        }
      },
      {
        id: 'act-archive',
        kind: 'action',
        title: 'View 12h Auto-Archived Tabs',
        subtitle: `${snapshot.archivedTabs.length} archived tabs`,
        badge: 'Archive',
        icon: <History className="w-4 h-4 text-zinc-300" />,
        run: () => {
          onClose()
          onOpenSettings('archive')
        }
      },
      {
        id: 'act-history',
        kind: 'action',
        title: 'History',
        subtitle: `Search and delete browsing history (${snapshot.history.length} entries)`,
        badge: 'Settings',
        icon: <History className="w-4 h-4 text-zinc-300" />,
        run: () => {
          onClose()
          onOpenSettings('history')
        }
      },
      {
        id: 'act-bookmarks',
        kind: 'action',
        title: 'Bookmarks',
        subtitle: `Manage saved bookmarks (${snapshot.bookmarks.length})`,
        badge: 'Settings',
        icon: <Star className="w-4 h-4 text-amber-300" />,
        run: () => {
          onClose()
          onOpenSettings('bookmarks')
        }
      },
      {
        id: 'act-extensions',
        kind: 'action',
        title: 'Extensions',
        subtitle: 'Chrome Web Store, Developer mode, installed extensions',
        badge: 'Settings',
        icon: <Puzzle className="w-4 h-4 text-emerald-300" />,
        run: () => {
          onClose()
          onOpenSettings('extensions')
        }
      }
    ]

    for (const act of actions) {
      if (!q || act.title.toLowerCase().includes(q) || act.subtitle.toLowerCase().includes(q)) {
        list.push(act)
      }
    }

    // Bookmarks
    for (const b of snapshot.bookmarks) {
      if (q && !b.title.toLowerCase().includes(q) && !b.url.toLowerCase().includes(q)) continue
      list.push({
        id: `bm-${b.id}`,
        kind: 'history',
        title: b.title || b.url,
        subtitle: b.url,
        badge: 'Bookmark',
        icon: <Star className="w-4 h-4 text-amber-300" />,
        run: (mode) => {
          if (mode === 'peek') {
            void window.lenore.openPeek(b.url, activeTab?.id)
          } else if (mode === 'lenore-mini') {
            void window.lenore.openLenoreMini(b.url, snapshot.activeSpaceId)
          } else {
            void window.lenore.createTab({ url: b.url, title: b.title, tier: 'today', activate: true })
          }
          onClose()
        }
      })
      if (list.length >= 24) break
    }

    // History search
    const seenUrls = new Set(snapshot.tabs.map((t) => t.url))
    for (const h of snapshot.history) {
      if (seenUrls.has(h.url)) continue
      if (q && !h.title.toLowerCase().includes(q) && !h.url.toLowerCase().includes(q)) continue
      list.push({
        id: `hist-${h.id}`,
        kind: 'history',
        title: h.title || h.url,
        subtitle: h.url,
        badge: 'History',
        icon: <History className="w-4 h-4 text-zinc-400" />,
        run: (mode) => {
          if (mode === 'peek') {
            void window.lenore.openPeek(h.url, activeTab?.id)
          } else if (mode === 'lenore-mini') {
            void window.lenore.openLenoreMini(h.url, snapshot.activeSpaceId)
          } else {
            void window.lenore.createTab({ url: h.url, title: h.title, tier: 'today', activate: true })
          }
          onClose()
        }
      })
      if (list.length >= 24) break
    }

    return list.slice(0, 24)
  }, [
    query,
    snapshot,
    onClose,
    onOpenThemeStudio,
    onOpenBoosts,
    onOpenAtc,
    onOpenPasswords,
    onOpenSettings
  ])

  useEffect(() => {
    setSelectedIndex(0)
  }, [query])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIndex((prev) => (items.length ? (prev + 1) % items.length : 0))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const chosen = items[selectedIndex]
      if (!chosen) return
      const mode = e.shiftKey ? 'peek' : e.altKey ? 'lenore-mini' : 'default'
      chosen.run(mode)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[13vh] bg-black/45 backdrop-blur-md px-4"
      style={accent.cssVars as React.CSSProperties}
      onClick={onClose}
    >
      <div
        data-command-bar
        className="lenore-surface w-full max-w-2xl border shadow-2xl overflow-hidden text-white"
        style={{
          background:
            'linear-gradient(180deg, color-mix(in srgb, var(--surface-panel-raised, #1b1c26) 94%, transparent), color-mix(in srgb, var(--surface-panel, #14151c) 96%, transparent))',
          borderColor: 'color-mix(in srgb, var(--accent, #a78bfa) 26%, rgba(255,255,255,0.16))'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/10">
          <Command className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search tabs, history, uBlock Origin, actions, or type a URL..."
            className="flex-1 bg-transparent text-[15px] text-white placeholder-zinc-400 outline-none"
          />
          <kbd className="text-[11px] font-mono text-zinc-400 px-2 py-0.5 rounded bg-white/10">
            ESC
          </kbd>
        </div>

        <div className="max-h-[400px] overflow-y-auto p-2 space-y-0.5">
          {items.map((item, idx) => {
            const active = idx === selectedIndex
            return (
              <div
                key={item.id}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => item.run('default')}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition ${
                  active ? 'bg-white/14 text-white' : 'text-zinc-300 hover:bg-white/8'
                }`}
              >
                <div className="w-7 h-7 rounded-lg bg-white/8 flex items-center justify-center shrink-0">
                  {item.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium truncate">{item.title}</div>
                  <div className="text-[11px] text-zinc-400 truncate">{item.subtitle}</div>
                </div>
                {item.badge && (
                  <span className="text-[10.5px] px-2 py-0.5 rounded-md bg-white/10 text-zinc-300 shrink-0">
                    {item.badge}
                  </span>
                )}
                {active && <ArrowRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
              </div>
            )
          })}
          {items.length === 0 && (
            <div className="py-8 text-center text-xs text-zinc-400">
              Type a URL or search query...
            </div>
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-2 border-t border-white/10 bg-black/25 text-[11px] text-zinc-400">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Eye className="w-3 h-3" /> Shift+Enter: Peek
            </span>
            <span className="flex items-center gap-1">
              <ExternalLink className="w-3 h-3" /> Alt+Enter: Lenore Mini
            </span>
          </div>
          <span>Spotlight Launcher</span>
        </div>
      </div>
    </div>
  )
}
