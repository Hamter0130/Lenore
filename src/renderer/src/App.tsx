import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Columns2,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  PanelLeft,
  Plus,
  Puzzle,
  RotateCw,
  ShieldCheck,
  ShieldOff,
  Star,
  TriangleAlert,
  Wand2,
  X,
  Zap
} from 'lucide-react'
import { buildThemeGradient, getGrainTexture, themeWithWallpaper } from '../../shared/themes'
import {
  buildThemeTokens,
  cozyLightSidebarFill,
  isPureBlackTheme,
  themeGradientStops
} from '../../shared/themeTokens'
import {
  grainLayerOpacity,
  normalizeGrainIntensity,
  normalizeTransparency,
  transparencyAlphaFactor
} from '../../shared/appearance'
import { applyThemeTokens } from './themeSync'
import { shouldShowWelcomeTour } from '../../shared/onboarding'
import { WelcomeTour } from './components/WelcomeTour'
import { useJournalSeason, useJournalSkin } from './uiSkin'
import { JournalSheetDecor } from './components/JournalStickers'
import { setPageViewportRect } from './shellPopup'
import { isHomeUrl } from '../../shared/internalPages'
import {
  edgeHidesSidebar,
  edgeSidebarAutoHide,
  edgeSidebarFloating,
  edgeToEdgeEnabled,
  edgeToolbarCollapsed
} from '../../shared/edgeToEdge'
import {
  FROSTED_BORDER,
  FROSTED_INSET_HIGHLIGHT,
  getFloatingAccent,
  getGlassRecipe,
  getThemeAccentColor,
  mixThemeColors,
  parseThemeColor,
  themeColorRgba
} from './themeAccent'
import type { AppViewSnapshot, GlassPreviewVars, SettingsTab, SpaceTheme } from '../../shared/types'
import { useLenoreSnapshot } from './useLenoreSnapshot'
import { useShieldsState } from './useShieldsState'

function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

/** Returns the extension ID when the active tab is a Chrome Web Store listing. */
function getStoreExtensionId(url: string | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase()
    const isStore =
      host === 'chromewebstore.google.com' ||
      (host === 'chrome.google.com' && u.pathname.startsWith('/webstore'))
    if (!isStore) return null
    const match = u.pathname.match(/([a-p]{32})/)
    return match ? match[1] : null
  } catch {
    return null
  }
}

type UrlBadgeKind = 'secure' | 'insecure' | 'internal'

/**
 * Security / scheme badge shown inside the left edge of the URL pill:
 *  - https:  subtle muted lock
 *  - http:   amber warning triangle, "Not secure" tooltip
 *  - lenore: / about: / file: / blank: muted globe (internal page)
 */
function urlSecurityBadge(url: string | undefined): {
  kind: UrlBadgeKind
  label: string
  title: string
} {
  const raw = (url || '').trim()
  if (!raw || isHomeUrl(raw)) {
    return { kind: 'internal', label: 'Lenore start page', title: 'Lenore start page' }
  }
  let protocol = ''
  try {
    protocol = new URL(raw).protocol.toLowerCase()
  } catch {
    return { kind: 'internal', label: 'Page', title: 'Page address' }
  }
  if (protocol === 'https:') {
    return { kind: 'secure', label: 'Connection is secure', title: 'Connection is secure (HTTPS)' }
  }
  if (protocol === 'http:') {
    return {
      kind: 'insecure',
      label: 'Not secure',
      title: 'Not secure — this page is not encrypted (HTTP)'
    }
  }
  if (protocol === 'file:') {
    return { kind: 'internal', label: 'Local file', title: 'Local file' }
  }
  return { kind: 'internal', label: 'Internal page', title: 'Internal page' }
}

const UrlSecurityBadge: React.FC<{ url: string | undefined }> = ({ url }) => {
  const badge = urlSecurityBadge(url)
  const iconClass = `w-3 h-3 shrink-0 ${badge.kind === 'insecure' ? 'text-amber-500' : 'text-zinc-500'}`
  return (
    <span
      data-url-badge={badge.kind}
      role="img"
      aria-label={badge.label}
      title={badge.title}
      className="pl-2.5 pr-0.5 flex items-center justify-center shrink-0"
    >
      {badge.kind === 'secure' ? (
        <Lock className={iconClass} aria-hidden="true" />
      ) : badge.kind === 'insecure' ? (
        <TriangleAlert className={iconClass} aria-hidden="true" />
      ) : (
        <Globe className={iconClass} aria-hidden="true" />
      )}
    </span>
  )
}

import { useEaselMigration } from './useEaselMigration'
import { ExtensionsMenu, TopBarExtensions } from './components/ExtensionsMenu'
import { FloatingSidebarView } from './components/FloatingSidebarView'
import { SidebarFlyoutView } from './components/SidebarFlyoutView'
import { HomePage } from './components/HomePage'
import { LenoreMiniView } from './components/LenoreMiniView'
import { PasswordsSheet } from './components/PasswordsSheet'
import { PeekFrame } from './components/PeekFrame'
import { DrmOptInCard } from './components/DrmOptInCard'
import { FirstRunWizard } from './components/FirstRunWizard'
import { formatShortcutHint } from '../../shared/shortcutRegistry'
import { shouldShowFirstRun } from '../../shared/onboarding'
import { SETUP_EXIT_RESIZE_MS } from '../../shared/windowState'
import { Sidebar } from './components/Sidebar'
import { FuturisticSidebar } from './components/FuturisticSidebar'
import {
  FUTURISTIC_SIDEBAR_WIDTH,
  getSidebarPanelWidth,
  normalizeSidebarStyle
} from '../../shared/sidebarStyle'
import { TopBarTabs } from './components/TopBarTabs'
import { NotchTabStrip } from './components/NotchTabStrip'
import { DownloadsButton } from './components/DownloadsButton'
import { FindBar } from './components/FindBar'
import { TabGroupMenuView } from './components/TabGroupMenuView'
import { FullscreenExitView } from './components/FullscreenExitView'
import { SPACE_ICON_CHOICES } from './components/SpaceEditPopover'

// PERF: overlays and modals that are closed on startup are split out of the
// shell bundle and parsed only when the user actually opens them.
const AirTrafficModal = lazy(() =>
  import('./components/AirTrafficModal').then((m) => ({ default: m.AirTrafficModal }))
)
const BoostsModal = lazy(() =>
  import('./components/BoostsModal').then((m) => ({ default: m.BoostsModal }))
)
const CommandBar = lazy(() =>
  import('./components/CommandBar').then((m) => ({ default: m.CommandBar }))
)
const CaseFilesView = lazy(() =>
  import('./components/CaseFilesView').then((m) => ({ default: m.CaseFilesView }))
)
const PrivacyPanel = lazy(() =>
  import('./components/PrivacyPanel').then((m) => ({ default: m.PrivacyPanel }))
)
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
)
// Kept separate so the sidebar can warm the chunk on hover: the sheet then
// mounts in the same frame as the click instead of suspending mid-open.
const loadThemeStudio = (): Promise<typeof import('./components/ThemeStudioModal')> =>
  import('./components/ThemeStudioModal')
const ThemeStudioModal = lazy(() =>
  loadThemeStudio().then((m) => ({ default: m.ThemeStudioModal }))
)
const ShieldsPopup = lazy(() =>
  import('./components/ShieldsPopup').then((m) => ({ default: m.ShieldsPopup }))
)
const DownloadsPopover = lazy(() =>
  import('./components/DownloadsPopover').then((m) => ({ default: m.DownloadsPopover }))
)

// Shared with the profile editor so New Space and Edit profile offer the same icons.
const SPACE_EMOJIS = SPACE_ICON_CHOICES

export function App(): React.ReactElement {
  const searchParams = useMemo(() => new URLSearchParams(window.location.search), [])
  const mode = searchParams.get('mode')
  const lenoreMiniId = searchParams.get('id')

  if (mode === 'lenore-mini' && lenoreMiniId) {
    return <LenoreMiniView id={lenoreMiniId} />
  }

  if (mode === 'floating-sidebar') {
    return <FloatingSidebarView />
  }

  if (mode === 'sidebar-flyout') {
    return <SidebarFlyoutView />
  }

  if (mode === 'shields-popup') {
    return <ShieldsPopup />
  }

  if (mode === 'extensions-menu') {
    return <ExtensionsMenu />
  }

  if (mode === 'downloads-popup') {
    return <DownloadsPopover />
  }

  if (mode === 'find-bar') {
    return <FindBar />
  }

  if (mode === 'drm-optin') {
    return <DrmOptInCard />
  }

  if (mode === 'tab-group-menu') {
    return <TabGroupMenuView />
  }

  if (mode === 'fullscreen-exit') {
    return <FullscreenExitView />
  }

  return <MainBrowserShell />
}

const MainBrowserShell: React.FC = () => {
  // PERF-01: structural snapshot + stats + history + downloads from their own
  // channels; shield counters arrive on the coalesced shields channel.
  const snapshot = useLenoreSnapshot()
  // One-time, backed-up rewrite of legacy Easel records into Case Files hubs.
  useEaselMigration(snapshot)
  const shieldsState = useShieldsState()
  // Notebook / Field Journal UI (experimental): purely visual root attribute,
  // read from the same snapshot every chrome surface already renders.
  const journalUiEnabled = snapshot?.settings.experimentalJournalUi === true
  useJournalSkin(journalUiEnabled)
  // Seasonal sticker pack for the notebook skin (Auto resolves by month);
  // writes data-journal-season on <html> while the skin is active.
  useJournalSeason(snapshot?.settings.journalStickers, journalUiEnabled)
  // Latest snapshot for the long-lived shortcut listener below.
  const snapshotRef = useRef<AppViewSnapshot | null>(null)
  snapshotRef.current = snapshot
  const [commandBarOpen, setCommandBarOpen] = useState(false)
  const [themeStudioOpen, setThemeStudioOpen] = useState(false)
  const [boostsOpen, setBoostsOpen] = useState(false)
  const [atcOpen, setAtcOpen] = useState(false)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [passwordsOpen, setPasswordsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null)
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null)
  const [installingExt, setInstallingExt] = useState(false)
  const [createSpaceOpen, setCreateSpaceOpen] = useState(false)
  const [newSpaceName, setNewSpaceName] = useState('')
  const [newSpaceEmoji, setNewSpaceEmoji] = useState('🚀')
  const [zapActive, setZapActive] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [urlFocused, setUrlFocused] = useState(false)
  const urlInputRef = useRef<HTMLInputElement>(null)
  // Latest bookmark toggle for the long-lived shortcut subscription below
  // (the subscription is created once, so it must not close over stale state).
  const toggleBookmarkRef = useRef<() => void>(() => {})
  const [sidebarHovered, setSidebarHovered] = useState(false)
  const [edgeRevealed, setEdgeRevealed] = useState(false)
  // Top-edge hover in Edge-to-Edge hide-toolbar / hide-both: reveals the top chrome.
  const [toolbarHovered, setToolbarHovered] = useState(false)
  const [isDraggingSidebar, setIsDraggingSidebar] = useState(false)
  // Which edge of the page area an in-flight tab drag is hovering (arms a split).
  const [tabDragSide, setTabDragSide] = useState<'left' | 'right' | null>(null)

  const viewportRef = useRef<HTMLDivElement>(null)
  const hideSidebarTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  // Lock the native page view before the modal state commits. The anyModalOpen
  // effect below only runs post-paint, which leaves a frame where the
  // WebContentsView could sit above the studio sheet while the overlay enters.
  const openThemeStudio = useCallback(() => {
    window.lenore.setOverlayOpen(true)
    void loadThemeStudio()
    setThemeStudioOpen(true)
  }, [])
  const preloadThemeStudio = useCallback(() => {
    void loadThemeStudio()
  }, [])

  const showToast = (text: string, kind: 'ok' | 'error' = 'ok'): void => {
    setToast({ text, kind })
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(
      () => setToast(null),
      kind === 'error' ? 6500 : 3200
    )
  }

  useEffect(
    () => () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    },
    []
  )

  useEffect(() => {
    let cancelled = false
    const unsubShortcut = window.lenore.onShellEvent('lenore:shortcut', (action) => {
      if (action === 'command-bar') {
        setCommandBarOpen((prev) => !prev)
      } else if (action === 'toggle-sidebar') {
        const curr = snapshotRef.current
        if (curr) {
          window.lenore.updateSettings({ sidebarCollapsed: !curr.settings.sidebarCollapsed })
        }
      } else if (action === 'focus-url') {
        // Ctrl+L: focus and select the URL bar text (even when it already has
        // focus, e.g. mid-edit).
        const input = urlInputRef.current
        if (input) {
          input.focus()
          input.select()
        }
      } else if (action === 'toggle-bookmark') {
        toggleBookmarkRef.current()
      } else if (action === 'url-copied') {
        showToast('Link copied')
      } else if (action === 'url-markdown-copied') {
        showToast('Link copied as Markdown')
      } else if (action === 'copy-url-empty') {
        showToast('No page link to copy', 'error')
      } else if (action === 'compact-mode-on') {
        showToast('Compact mode on')
      } else if (action === 'compact-mode-off') {
        showToast('Compact mode off')
      } else if (action === 'floating-sidebar-on') {
        showToast('Floating sidebar on')
      } else if (action === 'floating-sidebar-off') {
        showToast('Floating sidebar off')
      } else if (action === 'open-settings') {
        setCommandBarOpen(false)
        setSettingsTab('general')
      } else if (action === 'tab-pinned') {
        showToast('Pinned as a Persistent tab in this Space')
      } else if (action === 'tab-unpinned') {
        showToast('Moved to Temporary tabs')
      } else if (action === 'pin-favorite') {
        showToast('Favorites already stay pinned in every Space', 'error')
      } else if (action === 'pin-no-tab') {
        showToast('No active tab to pin', 'error')
      } else if (action === 'open-history') {
        setCommandBarOpen(false)
        setSettingsTab('history')
      } else if (action === 'toggle-downloads') {
        // Ctrl+J: same toggle as clicking the header Downloads button; main
        // closes the popover when it is already open.
        const button = document.querySelector('[data-download-button]')
        const rect = button?.getBoundingClientRect()
        void window.lenore.toggleDownloadsPopup(
          rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : undefined
        )
      } else if (action === 'escape') {
        setCommandBarOpen(false)
        setThemeStudioOpen(false)
        setBoostsOpen(false)
        setAtcOpen(false)
        setPrivacyOpen(false)
        setPasswordsOpen(false)
        setSettingsTab(null)
        setCreateSpaceOpen(false)
        window.lenore.closePeek()
        // Escape relayed from a focused page also dismisses the notch shelf.
        window.dispatchEvent(new CustomEvent('lenore:dismiss-notch-shelf'))
      }
    })
    const unsubZap = window.lenore.onShellEvent('lenore:zap-state', (val) => {
      setZapActive(Boolean(val))
    })
    const unsubTabDrag = window.lenore.onShellEvent('lenore:tab-drag-hover', (side) => {
      setTabDragSide(side === 'left' || side === 'right' ? side : null)
    })
    const unsubEdge = window.lenore.onShellEvent('lenore:sidebar-edge-hover', (hovered) => {
      setEdgeRevealed(hovered === true)
      // The native page view can swallow the shell's DOM mouseleave. The main
      // process watches the real cursor, so trust its leave signal to clear
      // the hover latch as well (otherwise the sidebar can stay stuck open).
      if (hovered !== true) setSidebarHovered(false)
    })
    // Edge-to-Edge (hide-toolbar / hide-both): the main process watches the top
    // edge of the window and tells the shell when to drop the top chrome in.
    const unsubToolbarEdge = window.lenore.onShellEvent('lenore:toolbar-edge-hover', (hovered) => {
      setToolbarHovered(hovered === true)
    })
    // The floating sidebar lives in its own overlay view; it asks the shell to
    // open modals through this relay.
    const unsubFloating = window.lenore.onShellEvent('lenore:floating-action', (payload) => {
      const data = (payload || {}) as { action?: string; tab?: string }
      if (data.action === 'command-bar') setCommandBarOpen(true)
      else if (data.action === 'theme-studio') openThemeStudio()
      else if (data.action === 'settings') {
        setSettingsTab((data.tab as SettingsTab) || 'general')
      } else if (data.action === 'atc') setAtcOpen(true)
      else if (data.action === 'privacy') setPrivacyOpen(true)
      else if (data.action === 'passwords') setPasswordsOpen(true)
      else if (data.action === 'create-space') setCreateSpaceOpen(true)
    })
    // Short notices from the Extensions host (action could not open, not loaded
    // in this Space, popup failed, …) surface as the shell toast.
    const unsubExtNotice = window.lenore.onShellEvent('lenore:extension-notice', (payload) => {
      const text = (payload as { text?: unknown } | null)?.text
      if (typeof text === 'string' && text.trim()) showToast(text, 'error')
    })
    // Managed yt-dlp / ffmpeg installs and updates report success (failures use
    // the existing extension-notice toast channel above).
    const unsubToolNotice = window.lenore.onMediaToolNotice((text) => showToast(text, 'ok'))
    // Renderer-originated extension failures (IPC rejection / empty result from
    // a pinned icon click) use the same toast via a DOM CustomEvent.
    const onExtNoticeUi = (ev: Event): void => {
      const text = (ev as CustomEvent<{ text?: unknown }>).detail?.text
      if (typeof text === 'string' && text.trim()) showToast(text, 'error')
    }
    window.addEventListener('lenore:extension-notice-ui', onExtNoticeUi)
    return () => {
      cancelled = true
      unsubShortcut()
      unsubZap()
      unsubTabDrag()
      unsubEdge()
      unsubToolbarEdge()
      unsubFloating()
      unsubExtNotice()
      unsubToolNotice()
      window.removeEventListener('lenore:extension-notice-ui', onExtNoticeUi)
    }
  }, [])

  // Fresh profiles (firstRunCompleted === false) open the setup wizard once.
  // Replay from Settings resets the flag to false; finishing/skipping stores true.
  const showFirstRun = shouldShowFirstRun(snapshot?.settings)
  // Keep the wizard mounted after the setting flips to true so it can animate
  // out over the already-visible workspace. onFinished clears this latch.
  const [keepSetupMounted, setKeepSetupMounted] = useState(false)
  useEffect(() => {
    if (showFirstRun) setKeepSetupMounted(true)
  }, [showFirstRun])
  const setupVisible = showFirstRun || keepSetupMounted
  // Two-phase Finish exit: keep the heavy workspace hidden behind the Done
  // surface while main eases the window to browser bounds (phase 1), then
  // reveal it at full size for the fade (phase 2). This avoids re-laying out
  // and repainting the browser UI on every resize frame.
  const [setupWorkspaceRevealed, setSetupWorkspaceRevealed] = useState(false)
  useEffect(() => {
    if (showFirstRun) {
      setSetupWorkspaceRevealed(false)
      return
    }
    if (!keepSetupMounted) return
    const id = window.setTimeout(() => setSetupWorkspaceRevealed(true), SETUP_EXIT_RESIZE_MS)
    return () => window.clearTimeout(id)
  }, [showFirstRun, keepSetupMounted])
  const setupHoldWorkspace = !showFirstRun && keepSetupMounted && !setupWorkspaceRevealed

  // Lightweight 3-card welcome tour: shown once after first-run setup finishes
  // until skipped or completed (persisted as onboardingCompleted).
  const showWelcomeTour =
    Boolean(snapshot) && !setupVisible && shouldShowWelcomeTour(snapshot?.settings)

  const anyModalOpen =
    setupVisible ||
    showWelcomeTour ||
    commandBarOpen ||
    themeStudioOpen ||
    boostsOpen ||
    atcOpen ||
    privacyOpen ||
    passwordsOpen ||
    settingsTab !== null ||
    createSpaceOpen

  useEffect(() => {
    window.lenore.setOverlayOpen(anyModalOpen)
  }, [anyModalOpen])

  // Sync WebContentsView bounds precisely to the rounded viewport container
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const updateBounds = () => {
      const rect = el.getBoundingClientRect()
      setPageViewportRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height })
      window.lenore.setContentBounds({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height
      })
    }
    updateBounds()
    const observer = new ResizeObserver(updateBounds)
    observer.observe(el)
    window.addEventListener('resize', updateBounds)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateBounds)
      setPageViewportRect(null)
    }
  }, [
    snapshot?.settings.sidebarCollapsed,
    snapshot?.settings.sidebarWidth,
    snapshot?.settings.sidebarStyle,
    snapshot?.settings.sidebarMode,
    snapshot?.settings.sidebarAutoHide,
    snapshot?.settings.tabLayout,
    snapshot?.settings.edgeToEdge,
    sidebarHovered,
    toolbarHovered,
    isDraggingSidebar
  ])

  const activeSpace = useMemo(() => {
    if (!snapshot) return null
    return snapshot.spaces.find((s) => s.id === snapshot.activeSpaceId) || snapshot.spaces[0]
  }, [snapshot])

  const activeTab = useMemo(() => {
    if (!snapshot) return null
    return snapshot.tabs.find((t) => t.id === snapshot.activeTabId) || null
  }, [snapshot])

  const activeEasel = useMemo(() => {
    if (!snapshot || !activeTab?.easelId) return null
    return snapshot.easels.find((e) => e.id === activeTab.easelId) || null
  }, [snapshot, activeTab])

  // Built-in homepage: a new-tab page, or the ready screen when no tab is open.
  // Both are rendered by the shell itself (no page view behind it).
  const activeIsHome = !activeTab || isHomeUrl(activeTab.url)

  // Split view: two tabs side by side. `activeTabId` is whichever pane is
  // focused; the pair always lives in the current Space (or Favorites).
  const splitTabs = snapshot?.splitTabs ?? null
  const splitLeftTab = splitTabs
    ? snapshot?.tabs.find((t) => t.id === splitTabs[0]) || null
    : null
  const splitRightTab = splitTabs
    ? snapshot?.tabs.find((t) => t.id === splitTabs[1]) || null
    : null
  const inSplit = Boolean(splitLeftTab && splitRightTab)
  // True whenever a native page view (WebContentsView) covers the shell's
  // viewport: the frame's grain layer is then completely hidden behind the
  // view, so skip painting/blending it while a web page is showing.
  const nativeViewCoversViewport = !inSplit && !activeIsHome && !activeEasel

  // When a homepage wallpaper is set, its derived palette drives the chrome;
  // otherwise the Space's own theme colors are used.
  const wallpaper = snapshot?.settings.homeWallpaper ?? null
  const drawnTheme = activeSpace ? themeWithWallpaper(activeSpace.theme, wallpaper) : undefined
  // Recomputing the multi-layer gradient string on every snapshot render is
  // wasted work; key it on the primitives that actually shape the gradient.
  const themeKey = drawnTheme
    ? `${drawnTheme.colors.join('|')}|${drawnTheme.angle}|${drawnTheme.vibrancy ?? 0.9}|${
        drawnTheme.toneMode ?? ''
      }|${drawnTheme.accent ?? ''}|${drawnTheme.contrast}|${wallpaper?.url ?? ''}`
    : ''
  // Global Appearance tuning (Settings > Appearance). Grain and Transparency
  // are scoped to the main shell: homepage, outer frame/borders and a docked
  // sidebar. Floating-sidebar views never receive these vars/styles.
  const grainIntensitySetting = normalizeGrainIntensity(snapshot?.settings.grainIntensity)
  const transparencySetting = normalizeTransparency(snapshot?.settings.transparency)
  const grainOpacitySetting = grainLayerOpacity(grainIntensitySetting)
  // Alpha multiplier for the shell gradient; at the 70% default this is 1.
  const gradientAlphaFactor = transparencyAlphaFactor(transparencySetting)
  const themeBackground = useMemo(
    () => (drawnTheme ? buildThemeGradient(drawnTheme, gradientAlphaFactor) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themeKey, gradientAlphaFactor]
  )
  // Pre-rasterized grain tile (see getGrainTexture): avoids a full-window
  // feTurbulence SVG filter being re-evaluated on every composite.
  const grainTexture = useMemo(() => getGrainTexture(), [])

  useEffect(() => {
    // Also clear the pill when the active tab goes away (the homepage is then
    // rendered directly), otherwise the last URL would linger in the bar.
    if (!urlFocused) {
      setUrlInput(activeTab && !isHomeUrl(activeTab.url) ? activeTab.url : '')
    }
  }, [activeTab, urlFocused])

  // Memory monitor: main samples RAM only while it is actually on screen — the
  // expanded docked sidebar (not the rail, not auto-hidden). Neither horizontal
  // layout (Classic tabs or the Compact notch strip) has a sidebar to badge.
  // The Futuristic style keeps its ring gauge / segmented meter live even when
  // collapsed to the 56px icon rail, so it samples memory in rail mode too.
  const isFuturisticStyle = normalizeSidebarStyle(snapshot?.settings.sidebarStyle) === 'futuristic'
  const memoryWatchOn =
    Boolean(snapshot) &&
    (snapshot?.settings.tabLayout ?? 'sidebar') === 'sidebar' &&
    (snapshot?.settings.sidebarMode ?? 'docked') !== 'floating' &&
    (!snapshot?.settings.sidebarCollapsed || isFuturisticStyle) &&
    (!snapshot?.settings.sidebarAutoHide || sidebarHovered || edgeRevealed || isDraggingSidebar)
  useEffect(() => {
    window.lenore.setSidebarMemoryWatch('shell', memoryWatchOn)
  }, [memoryWatchOn])
  useEffect(
    () => () => {
      window.lenore.setSidebarMemoryWatch('shell', false)
    },
    []
  )

  // Floating sidebar overlay: the Theme Studio behaves like Settings — the
  // overlay is hidden while any modal (theme studio included) is open, so the
  // sidebar cannot sit on top of the sheet or be clicked through it. Make sure
  // a stale preview pin from an earlier build can never keep it on screen.
  useEffect(() => {
    window.lenore.setFloatingSidebarPreview(false)
  }, [])

  // Live glass tokens from the Theme Studio slider (pushed on every input
  // event): write them straight onto the docked panel so blur/tint update
  // without waiting for the debounced theme save + snapshot broadcast.
  const sidebarPanelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const apply = (vars: GlassPreviewVars): void => {
      const el = sidebarPanelRef.current
      if (!el) return
      if (vars['--glass-blur']) el.style.setProperty('--glass-blur', vars['--glass-blur'])
      if (vars['--glass-alpha']) el.style.setProperty('--glass-alpha', vars['--glass-alpha'])
      if (vars['--glass-saturate']) el.style.setProperty('--glass-saturate', vars['--glass-saturate'])
      if (vars['--glass-tint-source'] !== undefined) {
        el.style.setProperty('--glass-tint-source', vars['--glass-tint-source'])
      }
    }
    return window.lenore.onGlassPreview(apply)
  }, [])

  // Root theme tokens (accent, tab-strip/panel surfaces, emerald scale): main
  // pushes them over IPC for every view; applying them from the effective
  // (wallpaper-resolved) theme here too keeps the shell in lock-step with the
  // snapshot it already renders.
  const tokenThemeKey = drawnTheme
    ? `${drawnTheme.id ?? ''}|${drawnTheme.accent}|${drawnTheme.contrast}|${drawnTheme.toneMode ?? ''}|${drawnTheme.colors.join('|')}`
    : ''
  useEffect(() => {
    if (drawnTheme) applyThemeTokens(buildThemeTokens(drawnTheme))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenThemeKey])

  if (!snapshot || !activeSpace) {
    return (
      <div className="w-full h-full bg-zinc-950 flex items-center justify-center text-zinc-400 text-sm">
        Loading Lenore...
      </div>
    )
  }

  const activeTheme = drawnTheme ?? activeSpace.theme
  const displaySpace = activeTheme === activeSpace.theme ? activeSpace : { ...activeSpace, theme: activeTheme }
  const isLightBg = activeTheme.contrast === 'dark'
  // Pure Black (OLED): true #000000 canvas with elevated #050507-#0A0A0E glass
  // pills, crisp 8% white hairlines and NO haze, sheen, colour pools or grain.
  const isOled = isPureBlackTheme(activeTheme)
  // Pure Black is exempt from Transparency (stays true black with its pinned
  // chrome); every other theme scales surface alphas around the tuned default.
  const alphaFactor = isOled ? 1 : transparencyAlphaFactor(transparencySetting)
  const grainOpacity = grainOpacitySetting
  const headerText = isLightBg ? 'text-zinc-900' : 'text-white'
  // Quiet theme-tinted hairline edges for the Mica frame + top bar: the Space
  // accent mixed into the mode's edge ink instead of a harsh neutral border.
  // Pure Black pins both to a crisp 1px 8%-white line on the black canvas.
  // Transparency scales these outer/inset hairlines with the surfaces.
  const themeAccentRgb = getThemeAccentColor(activeTheme)
  // Light UI uses a clearly readable accent-ink hairline (0.22 / 0.24) so the
  // frame edge and the top-bar divider stay visible against the pale chrome.
  const frameHairline = isOled
    ? 'rgba(255, 255, 255, 0.08)'
    : isLightBg
      ? themeColorRgba(
          mixThemeColors(themeAccentRgb, { r: 23, g: 22, b: 28 }, 0.82),
          0.22 * alphaFactor
        )
      : themeColorRgba(
          mixThemeColors(themeAccentRgb, { r: 255, g: 255, b: 255 }, 0.72),
          0.11 * alphaFactor
        )
  const headerHairline = isOled
    ? 'rgba(255, 255, 255, 0.08)'
    : isLightBg
      ? themeColorRgba(
          mixThemeColors(themeAccentRgb, { r: 23, g: 22, b: 28 }, 0.8),
          0.24 * alphaFactor
        )
      : themeColorRgba(
          mixThemeColors(themeAccentRgb, { r: 255, g: 255, b: 255 }, 0.78),
          0.09 * alphaFactor
        )
  const tabLayout = snapshot.settings.tabLayout ?? 'sidebar'
  // Both horizontal layouts hide the vertical sidebar and give the page the
  // full width; only the strip's own appearance differs.
  const isHorizontalTabs = tabLayout === 'topbar' || tabLayout === 'notch'
  const isTopBar = isHorizontalTabs
  // Floating mode: the sidebar is a frosted-glass overlay view managed by the
  // main process, so the shell leaves no column for it and the page keeps its
  // full width (no content is rearranged when it opens or hides).
  // Edge-to-Edge / Compact Mode: 'hide-sidebar' / 'hide-both' turn on the same
  // floating overlay + auto-hide path as Floating / Auto-hide, and
  // 'hide-toolbar' / 'hide-both' collapse the top chrome behind a top-edge reveal.
  const edgeToEdgeMode = snapshot.settings.edgeToEdge ?? 'off'
  const edgeEnabled = edgeToEdgeEnabled(edgeToEdgeMode)
  const edgeHidesSidebarMode = !isTopBar && edgeHidesSidebar(edgeToEdgeMode)
  const toolbarCollapsed = edgeToolbarCollapsed(edgeToEdgeMode, toolbarHovered)
  const floatingSidebar = edgeSidebarFloating(snapshot.settings)
  const autoHideEnabled = edgeSidebarAutoHide(snapshot.settings)
  // Auto-hide: when hidden, the sidebar takes zero width and the
  // page extends to the window edge. Touching the left edge slides it back in.
  const sidebarShown = !autoHideEnabled || sidebarHovered || edgeRevealed || isDraggingSidebar
  const isFuturisticSidebar = isFuturisticStyle
  const sidebarPanelWidth = getSidebarPanelWidth(snapshot.settings)
  const sidebarStyle = normalizeSidebarStyle(snapshot.settings.sidebarStyle)
  // Sidebar surface: Glass Style (Solid / Acrylic / Frosted) + blur scaled by
  // the Glass slider. Acrylic/Frosted glass is a FLOATING-only material: the
  // floating overlay view follows the theme's Glass Style, while the docked
  // sidebar is always the opaque solid surface (no backdrop blur, no frosted
  // chrome, no grain). In floating + Frosted mode the shell's frame and top
  // bar adopt the same frosted material so the floating chrome reads as one
  // glass surface.
  const glassOpacity = Math.max(0.1, Math.min(0.9, activeTheme.glassOpacity ?? 0.25))
  const glassAccent = getFloatingAccent(activeTheme, isLightBg)
  const sidebarGlass = floatingSidebar
    ? getGlassRecipe(activeTheme, isLightBg, glassAccent)
    : getGlassRecipe({ ...activeTheme, glassStyle: 'solid' }, isLightBg, glassAccent)
  const frostedChrome = floatingSidebar && sidebarGlass.style === 'frosted'
  // Note: the horizontal tab strips (`TopBarTabs`, `NotchTabStrip`) take only
  // the Space accent — their tinted surface is opaque in every glass mode, so
  // page/toolbar content never bleeds through them. Glass stays on the sidebar,
  // floating sidebar, popovers, menus, modals and Command Bar.
  // Performance: backdrop-filter on the always-visible shell chrome (frame,
  // header, docked sidebar, URL pill) forces the GPU to re-blur the shell
  // underlay on every page frame, even though the only backdrop behind it is
  // the shell's own smooth root gradient (or the OS acrylic). Blur is kept
  // only where real content sits behind the surface (the floating Frosted
  // panel itself, popovers, menus, modals, Command Bar).
  // Frosted chrome (floating sidebar): the full-window frame and header paint
  // the frosted chromeFill wash, rim and inset highlight, but nothing sits
  // behind them except the shell's own smooth gradient - a 22px backdrop blur
  // there was a constant full-window GPU re-blur with no visible gain, so it
  // is dropped here just like the other shell chrome surfaces.
  const glassBlur = 'none'
  // Docked sidebar: a soft top light over a translucent smoked-glass wash, so
  // the sidebar sits in the ambient root backdrop instead of reading as an
  // opaque slab with a hard divider (Frosted never reaches this panel; it only
  // exists in the floating overlay view).
  const panelSheenAlpha =
    frostedChrome || isOled
      ? 0
      : Math.min(1, Math.round((isLightBg ? 0.22 : 0.065) * alphaFactor * 1000) / 1000)
  const glassPanelSheen =
    panelSheenAlpha > 0
      ? `radial-gradient(130% 80% at 22% 0%, rgba(255,255,255,${panelSheenAlpha}) 0%, transparent 64%)`
      : ''
  const glassPanelBackgroundImage = [glassPanelSheen, sidebarGlass.frostSheen]
    .filter(Boolean)
    .join(', ')
  // Docked panel fill (overrides the opaque solid recipe fill only in-shell;
  // the floating overlay keeps its own opaque Solid fill over page content).
  // True translucency: on dark UI the panel adds only a 10-18% smoke tint on
  // top of the thin shell tint, so the Acrylic backdrop (blurred desktop) is
  // plainly visible through the docked sidebar. Light UI paints its own
  // accent-tinted pane (15-25% raw accent over white/warm paper at 0.74-0.82
  // alpha, NOT the floating recipe's near-white milk) so the docked sidebar
  // reads as a distinct paper slab against the homepage. Pure Black uses the
  // elevated opaque #0A0A0E -> #050507 pair instead. Cozy presets swap the
  // light-UI sheet for their own paper stops (cozyLightSidebarFill), since the
  // generic white + accent mix washed out beside their richer backdrop.
  const cozyLightFill = cozyLightSidebarFill(activeTheme, alphaFactor)
  const dockedSidebarFill = isOled
    ? 'linear-gradient(180deg, #0A0A0E 0%, #050507 100%)'
    : cozyLightFill ??
      (isLightBg
        ? `linear-gradient(180deg, ${themeColorRgba(
            mixThemeColors({ r: 255, g: 255, b: 255 }, themeAccentRgb, 0.15),
            Math.min(1, Math.round(0.82 * alphaFactor * 1000) / 1000)
          )} 0%, ${themeColorRgba(
            mixThemeColors({ r: 250, g: 247, b: 244 }, themeAccentRgb, 0.25),
            Math.min(1, Math.round(0.74 * alphaFactor * 1000) / 1000)
          )} 100%)`
        : `linear-gradient(180deg, ${themeColorRgba(
            glassAccent.baseTop,
            0.18 * alphaFactor
          )} 0%, ${themeColorRgba(glassAccent.baseBottom, 0.1 * alphaFactor)} 100%)`)
  // Docked panel edge: Light UI uses a dark accent-ink hairline (the solid
  // recipe's border is a white-on-pale rim that vanishes), dark UI and the
  // floating overlay keep the recipe border. Docked-only: this value is only
  // read inside the `!floatingSidebar` branch below.
  const dockedSidebarBorder = isLightBg
    ? themeColorRgba(mixThemeColors(themeAccentRgb, { r: 23, g: 22, b: 28 }, 0.55), 0.3)
    : sidebarGlass.border
  // Docked sidebar: the tint fills below already sit over the shell's smooth
  // root gradient, so a backdrop blur here only re-blurs a gradient and costs
  // a full GPU backdrop pass per frame. Keep the tint, drop the blur.
  const dockedSidebarBackdrop = 'none'
  // Soft elevation: a thin top rim plus a long, low-contrast outer shadow so
  // the pane floats off the backdrop without a heavy black halo. Light UI
  // gets a slightly deeper close shadow so the pane edge separates clearly.
  // Docked chrome only has the 6px gap between panels to show an outer shadow
  // in; wide 38-60px blur shadows are almost entirely clipped or hidden under
  // the native page view yet still cost GPU blend work each frame. Keep a
  // compact elevation shadow in docked mode and the full soft shadow for the
  // floating frosted chrome.
  const sidebarPanelShadow = frostedChrome
    ? `${sidebarGlass.highlight}, ${
        isLightBg ? '0 12px 30px -6px rgba(15,23,42,0.14)' : '0 14px 34px -8px rgba(0,0,0,0.34)'
      }`
    : `${sidebarGlass.highlight}, ${
        isLightBg ? '0 2px 8px -3px rgba(23,22,28,0.16)' : '0 2px 8px -3px rgba(0,0,0,0.32)'
      }`
  // Soft outer elevation for the main frame: recessed, floating feel.
  // Frosted floating chrome only shows a 6px gutter inside the window edge
  // (the shell's p-1.5 padding), so its elevation is a compact rim shadow - a
  // wide 46-60px halo was almost entirely clipped yet still blended across
  // the shell on every frame.
  const frameShadow = frostedChrome
    ? isLightBg
      ? '0 4px 14px -6px rgba(23,22,28,0.24), 0 1px 4px -2px rgba(23,22,28,0.1)'
      : '0 4px 16px -6px rgba(0,0,0,0.55), 0 1px 5px -2px rgba(0,0,0,0.32)'
    : isLightBg
      ? '0 2px 8px -4px rgba(23,22,28,0.18)'
      : '0 2px 10px -6px rgba(0,0,0,0.45)'
  // Zen Mica chrome: the frame is clear glass and the top bar is only a thin
  // frosted sheen, so the root's Mica backdrop (base tint + colour pools)
  // runs seamlessly across the horizontal bar and the homepage canvas behind
  // one shared frost. Light UI gives the top bar its own tinted band (the
  // Space's start -> mid gradient stops) so it separates from the canvas
  // below. The frosted-sidebar recipe keeps its own chromeFill.
  const headerTintAlpha = (base: number): number =>
    Math.min(1, Math.round(base * alphaFactor * 1000) / 1000)
  const lightHeaderStops = isLightBg && !isOled ? themeGradientStops(activeTheme) : null
  const lightHeaderTop = parseThemeColor(lightHeaderStops?.start) || themeAccentRgb
  const lightHeaderBottom = parseThemeColor(lightHeaderStops?.mid) || themeAccentRgb
  const glassHeaderBackground = frostedChrome
    ? sidebarGlass.chromeFill
    : isOled
      ? 'linear-gradient(180deg, #0a0a0e 0%, #050507 100%)'
      : isLightBg
        ? `linear-gradient(180deg, ${themeColorRgba(lightHeaderTop, headerTintAlpha(0.94))} 0%, ${themeColorRgba(lightHeaderBottom, headerTintAlpha(0.88))} 100%)`
        : `linear-gradient(180deg, rgba(255,255,255,${headerTintAlpha(0.07)}) 0%, rgba(255,255,255,${headerTintAlpha(0.02)}) 100%)`
  const glassFrameBackground = frostedChrome ? sidebarGlass.chromeFill : 'transparent'

  // --- Split view helpers ---------------------------------------------------
  const splitRatio = Math.max(
    0.2,
    Math.min(0.8, Number(snapshot.settings.splitRatio) || 0.5)
  )

  // Page views are native children above the shell DOM, so the main process
  // follows the OS cursor while dragging the divider (see beginSplitDrag).
  const beginSplitDividerDrag = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()
    // Double-press resets to 50/50. Handle it here rather than on dblclick:
    // the second press must not start a drag that would override the reset.
    // (Uses the mouse event because pointer events report detail as 0.)
    if (e.detail >= 2) {
      window.lenore.endSplitDrag()
      window.lenore.updateSettings({ splitRatio: 0.5 })
      return
    }
    window.lenore.beginSplitDrag()
    const stop = (): void => {
      window.lenore.endSplitDrag()
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('mouseup', stop)
      window.removeEventListener('blur', stop)
    }
    window.addEventListener('pointerup', stop)
    window.addEventListener('mouseup', stop)
    window.addEventListener('blur', stop)
  }

  const renderSplitPane = (tab: NonNullable<typeof activeTab>, pane: 'left' | 'right') => {
    const easel = tab.easelId ? snapshot.easels.find((e) => e.id === tab.easelId) || null : null
    const home = !easel && (!tab.url || isHomeUrl(tab.url))
    const focused = snapshot.activeTabId === tab.id
    return (
      <div
        key={tab.id}
        data-split-pane={pane}
        data-tab-id={tab.id}
        data-focused={focused ? 'true' : 'false'}
        onMouseDown={() => {
          if (!focused) window.lenore.activateTab(tab.id)
        }}
        style={
          pane === 'left'
            ? { width: `calc((100% - 8px) * ${splitRatio})`, flex: '0 0 auto' }
            : undefined
        }
        className={`split-pane lenore-surface relative h-full min-w-0 overflow-hidden ring-1 ring-inset ${
          pane === 'right' ? 'flex-1' : ''
        } ${
          focused
            ? isLightBg
              ? 'ring-black/20'
              : 'ring-white/25'
            : isLightBg
              ? 'ring-black/5'
              : 'ring-white/8'
        }`}
      >
        {easel ? (
          <Suspense fallback={null}>
            <CaseFilesView key={easel.id} easel={easel} activePageUrl={tab.url} />
          </Suspense>
        ) : home ? (
          <HomePage
            key={tab.id}
            theme={activeTheme}
            isLightBg={isLightBg}
            wallpaper={wallpaper}
            tabId={tab.id}
            transparency={transparencySetting}
            grainOpacity={grainOpacity}
            history={snapshot.history}
            bookmarks={snapshot.bookmarks}
            searchEngineUrl={snapshot.settings.searchEngineUrl}
          />
        ) : null}
      </div>
    )
  }

  const handleSidebarEnter = () => {
    if (hideSidebarTimerRef.current) {
      window.clearTimeout(hideSidebarTimerRef.current)
      hideSidebarTimerRef.current = null
    }
    // Warm the Theme Studio chunk once the pointer reaches the sidebar so the
    // first click on the palette button never waits on a lazy import.
    preloadThemeStudio()
    setSidebarHovered(true)
  }

  const handleSidebarLeave = () => {
    if (hideSidebarTimerRef.current) {
      window.clearTimeout(hideSidebarTimerRef.current)
    }
    hideSidebarTimerRef.current = window.setTimeout(() => {
      setSidebarHovered(false)
    }, 420)
  }

  const handleUpdateTheme = (theme: SpaceTheme) => {
    window.lenore.updateSpace(activeSpace.id, { theme })
    // Force Light / Dark for websites straight from the Theme Engine.
    const websiteTheme = theme.websiteAppearance ?? 'auto'
    if (websiteTheme !== (snapshot?.settings.websiteTheme ?? 'auto')) {
      window.lenore.setWebsiteTheme(websiteTheme)
    }
  }

  const handleCreateSpace = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newSpaceName.trim()) return
    void window.lenore.createSpace(newSpaceName.trim(), newSpaceEmoji)
    setNewSpaceName('')
    setCreateSpaceOpen(false)
  }

  const activeUrl = activeTab?.url || ''
  const shieldState = shieldsState?.activeTabShields ?? null
  const shieldsUp = shieldState && shieldState.supported ? shieldState.enabled : true
  const shieldBlocked = shieldState?.blockedCount ?? 0
  const canBookmark = /^https?:\/\//i.test(activeUrl)
  const activeBookmark = canBookmark
    ? snapshot.bookmarks.find((b) => b.url === activeUrl) || null
    : null
  const storeExtensionId = getStoreExtensionId(activeUrl)

  const toggleBookmark = (): void => {
    if (!activeTab || !canBookmark) return
    if (activeBookmark) {
      void window.lenore.removeBookmark(activeBookmark.id)
      showToast('Bookmark removed')
    } else {
      void window.lenore.addBookmark({
        url: activeTab.url,
        title: activeTab.title,
        favicon: activeTab.favicon,
        spaceId: activeTab.spaceId
      })
      showToast('Bookmark added')
    }
  }
  toggleBookmarkRef.current = toggleBookmark

  const installStoreExtension = async (): Promise<void> => {
    if (!storeExtensionId || installingExt) return
    setInstallingExt(true)
    try {
      const res = await window.lenore.installExtension(storeExtensionId)
      showToast(`Installed ${res.extension.name} ${res.extension.version}`)
    } catch (err) {
      showToast(cleanError(err), 'error')
    } finally {
      setInstallingExt(false)
    }
  }

  return (
        <div
        data-lenore-shell
        data-first-run={showFirstRun ? 'true' : undefined}
        data-setup-hold={setupHoldWorkspace ? 'true' : undefined}
        data-mode={isLightBg ? 'light' : 'dark'}
        data-appearance={isLightBg ? 'light' : 'dark'}
        data-oled={isOled ? 'true' : undefined}
        data-sidebar-mode={floatingSidebar ? 'floating' : 'docked'}
        data-edge-to-edge={edgeEnabled ? edgeToEdgeMode : undefined}
        data-grain-intensity={grainIntensitySetting}
        data-transparency={transparencySetting}
        className={`relative w-full h-full flex overflow-hidden ${
          edgeEnabled ? 'p-0 gap-0' : 'p-1.5 gap-1.5'
        }`}
        style={
          {
            // During first-run setup the overlay paints a neutral tint directly
            // over the native window acrylic; drop the shell's own theme wash so
            // the blurred desktop shows through instead of the gradient pools.
            background: showFirstRun ? 'transparent' : themeBackground,
            '--lenore-grain-opacity': String(grainOpacity),
            '--lenore-transparency': String(transparencySetting / 100)
          } as React.CSSProperties
        }
      >
      {/* Left Three-Tier Sidebar (slides out from the left edge) */}
      {!isTopBar && !floatingSidebar && (
        <div
          onMouseEnter={handleSidebarEnter}
          onMouseLeave={handleSidebarLeave}
          data-open={sidebarShown}
          style={{ width: sidebarShown ? sidebarPanelWidth : 0 }}
          className="sidebar-shell relative z-10 h-full shrink-0 overflow-hidden"
        >
          {isFuturisticSidebar ? (
            // Futuristic style: the outer box animates width + radius while
            // clipping a static fixed-width inner glass layer (.ft-glass) that
            // carries the theme fill; the rim overlay follows the outer shape.
            <div
              ref={sidebarPanelRef}
              data-glass-style={sidebarGlass.style}
              data-appearance={isLightBg ? 'light' : 'dark'}
              data-sidebar-style="futuristic"
              className="sidebar-panel sidebar-panel--futuristic relative h-full overflow-hidden"
              inert={!sidebarShown}
              aria-hidden={!sidebarShown}
              style={{
                width: sidebarPanelWidth,
                // The outer box follows --lenore-radius (global Corner radius);
                // .sidebar-panel supplies it so it animates with width.
                ...(sidebarGlass.cssVars as React.CSSProperties),
                background: 'transparent',
                boxShadow: sidebarPanelShadow,
                borderColor: dockedSidebarBorder
              }}
            >
              <div
                className="ft-glass"
                style={{
                  width: FUTURISTIC_SIDEBAR_WIDTH,
                  // Docked sidebar: translucent smoked-glass wash under the soft
                  // top light, over the ambient root backdrop.
                  background: [glassPanelBackgroundImage, dockedSidebarFill]
                    .filter(Boolean)
                    .join(', '),
                  backdropFilter: dockedSidebarBackdrop,
                  WebkitBackdropFilter: dockedSidebarBackdrop
                }}
              >
                {!isOled && grainOpacity > 0 && (
                  <div
                    data-docked-grain
                    aria-hidden
                    className="mica-grain lnr-appearance-grain lnr-docked-grain"
                    style={{ backgroundImage: grainTexture }}
                  />
                )}
                <FuturisticSidebar
                  snapshot={snapshot}
                  activeSpace={displaySpace}
                  collapsed={snapshot.settings.sidebarCollapsed}
                  autoHideEnabled={Boolean(snapshot.settings.sidebarAutoHide)}
                  surfaceLight={isLightBg}
                  onOpenCommandBar={() => setCommandBarOpen(true)}
                  onOpenThemeStudio={openThemeStudio}
                  onOpenSettings={(tab = 'general') => setSettingsTab(tab)}
                  onOpenAtc={() => setAtcOpen(true)}
                  onCreateSpace={() => setCreateSpaceOpen(true)}
                  onOpenPrivacy={() => setPrivacyOpen(true)}
                  onOpenPasswords={() => setPasswordsOpen(true)}
                />
              </div>
              <span
                className="ft-rim"
                aria-hidden
                style={{ borderColor: dockedSidebarBorder, boxShadow: sidebarGlass.highlight }}
              />
            </div>
          ) : (
            <div
              ref={sidebarPanelRef}
              data-glass-style={sidebarGlass.style}
              data-appearance={isLightBg ? 'light' : 'dark'}
              className="sidebar-panel lenore-surface relative h-full overflow-hidden border"
              inert={!sidebarShown}
              aria-hidden={!sidebarShown}
              style={{
                width: sidebarPanelWidth,
                ...(sidebarGlass.cssVars as React.CSSProperties),
                // Docked sidebar: translucent smoked-glass wash under the soft
                // top light, over the ambient root backdrop.
                background: [glassPanelBackgroundImage, dockedSidebarFill].filter(Boolean).join(', '),
                backdropFilter: dockedSidebarBackdrop,
                WebkitBackdropFilter: dockedSidebarBackdrop,
                borderColor: dockedSidebarBorder,
                boxShadow: sidebarPanelShadow
              }}
            >
              {!isOled && grainOpacity > 0 && (
                <div
                  data-docked-grain
                  aria-hidden
                  className="mica-grain lnr-appearance-grain lnr-docked-grain"
                  style={{ backgroundImage: grainTexture }}
                />
              )}
              <Sidebar
                snapshot={snapshot}
                activeSpace={displaySpace}
                collapsed={snapshot.settings.sidebarCollapsed}
                autoHideEnabled={Boolean(snapshot.settings.sidebarAutoHide)}
                onDraggingChange={setIsDraggingSidebar}
                onOpenCommandBar={() => setCommandBarOpen(true)}
                onOpenThemeStudio={openThemeStudio}
                onOpenSettings={(tab = 'general') => setSettingsTab(tab)}
                onOpenAtc={() => setAtcOpen(true)}
                onCreateSpace={() => setCreateSpaceOpen(true)}
                onOpenPrivacy={() => setPrivacyOpen(true)}
                onOpenPasswords={() => setPasswordsOpen(true)}
              />
            </div>
          )}
        </div>
      )}

      {/* Right Main Floating Frame (rounded content container) */}
      <div
        data-glass-chrome={frostedChrome ? 'frosted' : undefined}
        data-shell-frame
        data-edge-to-edge={edgeEnabled ? 'true' : undefined}
        className={`lenore-surface relative z-10 flex-1 flex flex-col min-w-0 h-full overflow-hidden border ${
          frostedChrome
            ? 'lenore-frosted-chrome'
            : isLightBg
              ? 'border-black/8'
              : 'border-white/[0.075]'
        }`}
        style={{
          background: glassFrameBackground,
          backdropFilter: glassBlur,
          WebkitBackdropFilter: glassBlur,
          boxShadow: frameShadow,
          ...(frostedChrome ? { borderColor: FROSTED_BORDER } : { borderColor: frameHairline }),
          // Edge-to-Edge: the page frame fills the window with square corners
          // and no border/rim (inline so it also beats the Journal skin).
          ...(edgeEnabled ? { borderWidth: 0, borderRadius: 0, boxShadow: 'none' } : {})
        }}
      >
        {/* Mica micro-grain: a 3% cached noise tile painted between the frosted
            backdrop and the chrome (negative z keeps it under the header and
            content) so the base tint and colour pools never band. Skipped on
            Pure Black (OLED): no dusty overlay over the true-black canvas. */}
        {!isOled && grainOpacity > 0 && !nativeViewCoversViewport && (
          <div
            data-mica-grain
            aria-hidden
            className="mica-grain lnr-appearance-grain absolute inset-0"
            style={{
              zIndex: -1,
              backgroundImage: grainTexture
            }}
          />
        )}
        {/* Top chrome: horizontal tab strip (optional layouts) + the slim
            toolbar. Edge-to-Edge hide-toolbar / hide-both collapse this whole
            block to 0 height while the top edge is not hovered, so the page
            viewport fills the window; the real header (window controls,
            Shields, extensions, downloads…) drops back in on top-edge hover. */}
        <div
          data-top-chrome
          data-collapsed={toolbarCollapsed ? 'true' : undefined}
          className="lnr-top-chrome grid shrink-0"
          style={{ gridTemplateRows: toolbarCollapsed ? '0fr' : '1fr' }}
          inert={toolbarCollapsed}
          aria-hidden={toolbarCollapsed}
        >
          <div className="lnr-top-chrome-inner min-h-0 overflow-hidden">
        {/* Horizontal tab bar (optional layouts): Classic full-width tabs or the
            Compact favicon strip with its attached hover notch */}
        {tabLayout === 'topbar' && (
          <TopBarTabs
            snapshot={snapshot}
            activeSpace={displaySpace}
            isLightBg={isLightBg}
            onOpenSettings={(tab = 'general') => setSettingsTab(tab)}
            onCreateSpace={() => setCreateSpaceOpen(true)}
            onSwitchToSidebar={() => window.lenore.updateSettings({ tabLayout: 'sidebar' })}
          />
        )}
        {tabLayout === 'notch' && (
          <NotchTabStrip
            snapshot={snapshot}
            activeSpace={displaySpace}
            onOpenSettings={(tab = 'general') => setSettingsTab(tab)}
            onCreateSpace={() => setCreateSpaceOpen(true)}
            onSwitchToSidebar={() => window.lenore.updateSettings({ tabLayout: 'sidebar' })}
          />
        )}

        {/* Top Slim Navigation & Control Bar */}
        <header
          data-shell-header
          className={`h-11 px-3 flex items-center justify-between gap-2 border-b drag-region select-none ${
            isLightBg ? 'border-black/5 text-zinc-900' : 'border-white/[0.05] text-white'
          }`}
          style={{
            background: glassHeaderBackground,
            backdropFilter: glassBlur,
            WebkitBackdropFilter: glassBlur,
            boxShadow: frostedChrome
              ? FROSTED_INSET_HIGHLIGHT
              : isLightBg
                ? 'inset 0 1px 0 rgba(255,255,255,0.6)'
                : 'inset 0 1px 0 rgba(255,255,255,0.07)',
            ...(frostedChrome ? {} : { borderBottomColor: headerHairline })
          }}
        >
          <div className="flex items-center gap-0.5 no-drag shrink-0" data-header-nav>
            {!isTopBar && (
              <button
                onClick={() =>
                  window.lenore.updateSettings({
                    sidebarCollapsed: !snapshot.settings.sidebarCollapsed
                  })
                }
                className="lnr-chrome-btn p-1.5 rounded-lg transition"
                title={`Toggle Sidebar (${formatShortcutHint('Ctrl+S')})`}
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}
            <button
              disabled={!activeTab?.canGoBack}
              onClick={() => activeTab && window.lenore.tabAction(activeTab.id, 'back')}
              className="lnr-chrome-btn p-1.5 rounded-lg transition"
              title="Back"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              disabled={!activeTab?.canGoForward}
              onClick={() => activeTab && window.lenore.tabAction(activeTab.id, 'forward')}
              className="lnr-chrome-btn p-1.5 rounded-lg transition"
              title="Forward"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() =>
                activeTab &&
                window.lenore.tabAction(activeTab.id, activeTab.isLoading ? 'stop' : 'reload')
              }
              className="lnr-chrome-btn p-1.5 rounded-lg transition"
              title="Reload"
            >
              {/* The spinner gets its own composited layer (lnr-spin-layer) so
                  it rotates on the compositor thread instead of repainting the
                  header on every frame while a tab is loading. */}
              <span
                className={`inline-flex w-3.5 h-3.5 items-center justify-center ${
                  activeTab?.isLoading ? 'animate-spin lnr-spin-layer' : ''
                }`}
              >
                <RotateCw className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>

          {/* URL Pill + Bookmark star */}
          <div className="flex-1 max-w-2xl flex items-center gap-1 no-drag min-w-0">
            <form
              className="flex-1 min-w-0"
              onSubmit={(e) => {
                e.preventDefault()
                if (activeTab && urlInput.trim()) {
                  window.lenore.navigateTab(activeTab.id, urlInput.trim())
                  setUrlFocused(false)
                } else if (urlInput.trim()) {
                  void window.lenore.createTab({
                    url: urlInput.trim(),
                    tier: 'today',
                    activate: true
                  })
                }
              }}
            >
              {/* The pill border/background lives on the wrapper so the badge
                  sits inside the left edge; the input keeps the exact py-1 /
                  text-xs sizing, so the pill height matches the old input. */}
              <div
                data-url-pill
                className={`lnr-url-pill lenore-surface flex items-center w-full min-w-0 border transition ${
                  isLightBg ? 'text-zinc-900' : 'text-zinc-100'
                }`}
              >
                <UrlSecurityBadge url={activeTab?.url} />
                <input
                  ref={urlInputRef}
                  value={urlInput}
                  onFocus={(e) => {
                    setUrlFocused(true)
                    e.currentTarget.select()
                  }}
                  onBlur={() => setUrlFocused(false)}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder={`Enter URL or press ${formatShortcutHint('Ctrl+T')} for Command Bar...`}
                  className="flex-1 min-w-0 bg-transparent border-0 outline-none py-1 pr-3 pl-1 text-xs"
                />
              </div>
            </form>
            {activeTab && canBookmark && (
              <button
                type="button"
                onClick={toggleBookmark}
                data-bookmark-toggle
                aria-pressed={Boolean(activeBookmark)}
                aria-label={activeBookmark ? 'Remove bookmark' : 'Bookmark this page'}
                title={activeBookmark ? 'Remove bookmark' : 'Bookmark this page'}
                data-active={activeBookmark ? 'true' : 'false'}
                className={`lnr-chrome-btn p-1.5 rounded-lg transition shrink-0 ${
                  activeBookmark ? 'text-amber-300' : ''
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${activeBookmark ? 'fill-amber-300' : ''}`} />
              </button>
            )}
          </div>

          {/* Right Tools: Store install, pinned extensions, Zap, Boosts, Lenore Mini, Shields, Window Controls.
              shrink-0 + whitespace-nowrap on every fixed control so Shields and
              the window controls can never be truncated; the pinned strip
              measures the header and caps itself instead. */}
          <div data-header-tools className="flex items-center gap-0.5 no-drag shrink-0 whitespace-nowrap">
            {storeExtensionId && (
              <button
                type="button"
                onClick={() => void installStoreExtension()}
                disabled={installingExt}
                data-store-install
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 disabled:opacity-50 border border-emerald-400/30 text-[11px] font-medium text-emerald-100 transition shrink-0"
                title="Install this Chrome Web Store extension into every Space"
              >
                {installingExt ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Puzzle className="w-3.5 h-3.5" />
                )}
                <span>{installingExt ? 'Installing…' : 'Add to Lenore'}</span>
              </button>
            )}

            {/* Pinned extensions for this Space + puzzle-piece Extensions menu */}
            <TopBarExtensions snapshot={snapshot} activeSpace={displaySpace} />

            <button
              onClick={() => void window.lenore.toggleZapMode()}
              data-active={zapActive ? 'true' : 'false'}
              className={`lnr-chrome-btn p-1.5 rounded-lg shrink-0 transition ${
                zapActive ? 'lnr-chrome-btn--zap bg-rose-500 text-white shadow' : ''
              }`}
              title="Zap Tool — Click elements to remove them"
            >
              <Zap className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => setBoostsOpen(true)}
              className="lnr-chrome-btn p-1.5 rounded-lg shrink-0 transition"
              title="Boosts Studio (Restyle Site)"
            >
              <Wand2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-split-toggle
              data-split-active={inSplit ? 'true' : 'false'}
              data-active={inSplit ? 'true' : 'false'}
              onClick={() => window.lenore.toggleSplit()}
              className={`lnr-chrome-btn p-1.5 rounded-lg shrink-0 transition ${
                inSplit ? 'lnr-chrome-btn--on' : ''
              }`}
              title={
                inSplit
                  ? `Close split view (${formatShortcutHint('Ctrl+Shift+\\')})`
                  : `Split view — two tabs side by side (${formatShortcutHint('Ctrl+Shift+\\')})`
              }
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() =>
                void window.lenore.openLenoreMini(activeTab?.url || undefined, activeSpace.id)
              }
              className="lnr-chrome-btn p-1.5 rounded-lg shrink-0 transition"
              title={`Lenore Mini Window (${formatShortcutHint('Alt+Ctrl+N')})`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-shield-button
              data-topbar-shields
              data-shield-enabled={shieldsUp ? 'true' : 'false'}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                void window.lenore.toggleShieldsPopup({
                  x: rect.left,
                  y: rect.top,
                  width: rect.width,
                  height: rect.height
                })
              }}
              className={`lnr-shield-chip flex items-center gap-1 px-2 py-1 rounded-lg border text-xs shrink-0 whitespace-nowrap transition ${
                shieldsUp
                  ? shieldBlocked > 0
                    ? 'is-blocking'
                    : ''
                  : 'is-off'
              }`}
              title={
                shieldState && shieldState.domain
                  ? `Lenore Shields — ${shieldsUp ? 'UP' : 'DOWN'} for ${shieldState.domain}`
                  : 'Lenore Shields'
              }
            >
              {shieldsUp ? (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
              ) : (
                <ShieldOff className="w-3.5 h-3.5 text-zinc-400" />
              )}
              <span className="text-[10.5px] font-mono whitespace-nowrap" data-shield-header-count>
                {shieldsUp ? (shieldBlocked > 0 ? shieldBlocked : 'Shields') : 'Off'}
              </span>
            </button>

            {/* Chrome-style Downloads button: outside TopBarExtensions and
                shrink-0/whitespace-nowrap so it never clips Shields or the
                window controls; shows flat progress and completion/error state. */}
            <DownloadsButton snapshot={snapshot} />

            {!isTopBar && (
              <>
                <div
                  data-header-sep
                  className={`w-px h-4 mx-0.5 bg-current opacity-10 ${headerText}`}
                />
                <button
                  onClick={() => window.lenore.windowAction('minimize')}
                  data-win-control="minimize"
                  className="lnr-chrome-btn lnr-win-btn p-1.5 rounded-lg shrink-0 transition"
                  title="Minimize"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => window.lenore.windowAction('maximize')}
                  data-win-control="maximize"
                  className="lnr-chrome-btn lnr-win-btn p-1.5 rounded-lg shrink-0 transition"
                  title="Maximize"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => window.lenore.windowAction('close')}
                  data-win-control="close"
                  className="lnr-chrome-btn lnr-win-btn lnr-win-btn--close p-1.5 rounded-lg shrink-0 transition"
                  title="Close"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </header>
          </div>
        </div>

        {/* Browser Content Viewport (WebContentsView sits over this div, or Easel/Homepage renders inside it).
            No opaque backdrop while a native page view covers this area: it is
            never visible, but painting it made the GPU blend a full-viewport
            dark quad under every page frame. The root gradient shows in the
            1-frame gaps while a view is being created. */}
        <div
          ref={viewportRef}
          data-page-viewport
          data-split={inSplit ? 'true' : 'false'}
          className={`relative flex-1 min-h-0 ${inSplit ? 'flex' : ''}`}
        >
          {inSplit && splitLeftTab && splitRightTab ? (
            <>
              {renderSplitPane(splitLeftTab, 'left')}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize split view panes"
                aria-valuemin={20}
                aria-valuemax={80}
                aria-valuenow={Math.round(splitRatio * 100)}
                data-split-divider
                onMouseDown={beginSplitDividerDrag}
                className="split-divider group relative w-2 shrink-0 cursor-col-resize flex items-center justify-center"
                title="Drag to resize panes (double-click to reset)"
              >
                <div
                  className={`w-1 h-10 rounded-full transition ${
                    isLightBg
                      ? 'bg-black/20 group-hover:bg-black/45'
                      : 'bg-white/25 group-hover:bg-white/60'
                  }`}
                />
                <button
                  type="button"
                  data-split-swap
                  aria-label="Swap split view panes"
                  title="Swap left and right panes (focus stays on the same tab)"
                  onMouseDown={(e) => {
                    // Do not let the divider start a resize drag from the button.
                    e.stopPropagation()
                    e.preventDefault()
                  }}
                  onClick={(e) => {
                    e.stopPropagation()
                    window.lenore.swapSplit()
                  }}
                  className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 flex items-center justify-center w-6 h-6 rounded-full border shadow-md cursor-pointer transition ${
                    isLightBg
                      ? 'bg-white/95 border-black/15 text-zinc-700 hover:text-zinc-950 hover:bg-white'
                      : 'bg-zinc-900/95 border-white/20 text-zinc-200 hover:text-white hover:bg-zinc-800'
                  }`}
                >
                  <ArrowLeftRight className="w-3 h-3" />
                </button>
              </div>
              {renderSplitPane(splitRightTab, 'right')}
            </>
          ) : activeEasel ? (
            <Suspense fallback={null}>
              <CaseFilesView
                key={activeEasel.id}
                easel={activeEasel}
                activePageUrl={activeTab?.url}
              />
            </Suspense>
          ) : activeIsHome ? (
            <HomePage
              key={activeTab?.id ?? 'lenore-home'}
              theme={activeTheme}
              isLightBg={isLightBg}
              wallpaper={wallpaper}
              tabId={activeTab?.id ?? null}
              transparency={transparencySetting}
              grainOpacity={grainOpacity}
              history={snapshot.history}
              bookmarks={snapshot.bookmarks}
              searchEngineUrl={snapshot.settings.searchEngineUrl}
            />
          ) : null}
          {/* Seasonal sticker overlays (experimental journal skin): purely
              decorative, pointer-events: none, shown only over the built-in
              home canvas so native page views, Easels and sheets are never
              covered. Anchored to this viewport (below the header). */}
          {activeIsHome && journalUiEnabled && <JournalSheetDecor />}
        </div>
      </div>

      {/* Peek Overlay Header */}
      <PeekFrame peek={snapshot.peek} spaceId={activeSpace.id} />

      {/* Tab drag-to-edge drop-zone indicator: the page area is covered by
          native views, so the only chrome the shell can draw this over is the
          header strip. Main emits a side only once the dragged tab has left
          the floating sidebar and crossed the outside-drag threshold, so this
          preview never appears while the pointer is over the sidebar. */}
      {tabDragSide && (
        <div
          data-split-drag-hint={tabDragSide}
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed top-2 left-1/2 -translate-x-1/2 z-[90] lenore-surface flex items-center gap-2 h-9 px-4 rounded-full border-2 text-[12.5px] font-bold shadow-2xl backdrop-blur-xl ${
            isLightBg
              ? 'bg-white/95 border-black/25 text-zinc-900'
              : 'bg-zinc-900/95 border-white/30 text-white'
          }`}
          style={{
            boxShadow: `0 0 0 3px ${activeTheme.accent}33, 0 14px 34px -12px ${activeTheme.accent}cc`
          }}
        >
          {tabDragSide === 'left' ? (
            <ArrowLeft className="w-4 h-4" style={{ color: activeTheme.accent }} />
          ) : (
            <ArrowRight className="w-4 h-4" style={{ color: activeTheme.accent }} />
          )}
          <Columns2 className="w-3.5 h-3.5 opacity-80" />
          <span>Drop to split {tabDragSide}</span>
          <span className="ml-0.5 text-[10.5px] font-semibold uppercase tracking-wider opacity-65">
            release mouse
          </span>
        </div>
      )}

      {/* Anchored extension action popup (rendered as a native panel, with a
          click-catcher + shadow around it) */}
      {snapshot.extensionPopup.isOpen && (
        <>
          <div
            className="popup-click-catcher fixed inset-0 z-30"
            onMouseDown={() => window.lenore.closeUblockPopup()}
          />
          <div
            className="popup-shadow lenore-surface pointer-events-none fixed z-30"
            style={{
              left: snapshot.extensionPopup.x - 1,
              top: snapshot.extensionPopup.y - 1,
              width: snapshot.extensionPopup.width + 2,
              height: snapshot.extensionPopup.height + 2,
              border: '1px solid rgba(255,255,255,0.16)',
              boxShadow:
                '0 26px 70px rgba(0,0,0,0.55), 0 4px 16px rgba(0,0,0,0.35)'
            }}
          />
        </>
      )}

      {/* Modals */}
      {commandBarOpen && (
        <Suspense fallback={null}>
        <CommandBar
          snapshot={snapshot}
          theme={activeTheme}
          onClose={() => setCommandBarOpen(false)}
          onOpenThemeStudio={openThemeStudio}
          onOpenBoosts={() => setBoostsOpen(true)}
          onOpenAtc={() => setAtcOpen(true)}
          onOpenPasswords={() => setPasswordsOpen(true)}
          onOpenSettings={(t = 'general') => setSettingsTab(t)}
        />
        </Suspense>
      )}

      {themeStudioOpen && (
        <Suspense fallback={<div className="lenore-sheet-boot" aria-hidden="true" />}>
        <ThemeStudioModal
          space={activeSpace}
          effectiveTheme={activeTheme}
          wallpaperActive={activeTheme.id === 'wallpaper'}
          isLightBg={isLightBg}
          sidebarStyle={sidebarStyle}
          onUpdateSidebarStyle={(next) => window.lenore.updateSettings({ sidebarStyle: next })}
          tabLayout={tabLayout}
          onUpdateTabLayout={(next) => window.lenore.updateSettings({ tabLayout: next })}
          sidebarMode={snapshot.settings.sidebarMode ?? 'docked'}
          onUpdateSidebarMode={(next) => window.lenore.updateSettings({ sidebarMode: next })}
          liquidGlass={snapshot.settings.liquidGlass}
          onUpdateLiquidGlass={(next) => window.lenore.updateSettings({ liquidGlass: next })}
          homeWallpaper={wallpaper}
          savedWallpapers={snapshot.settings.savedWallpapers ?? []}
          grainIntensity={grainIntensitySetting}
          transparency={transparencySetting}
          onUpdateAppearance={(patch) => window.lenore.updateSettings(patch)}
          onClose={() => setThemeStudioOpen(false)}
          onUpdateTheme={handleUpdateTheme}
        />
        </Suspense>
      )}

      {boostsOpen && (
        <Suspense fallback={null}>
        <BoostsModal
          boosts={snapshot.boosts}
          activeUrl={activeTab?.url || ''}
          onClose={() => setBoostsOpen(false)}
          onStartZap={() => void window.lenore.toggleZapMode()}
        />
        </Suspense>
      )}

      {atcOpen && (
        <Suspense fallback={null}>
        <AirTrafficModal
          rules={snapshot.airTrafficRules}
          spaces={snapshot.spaces}
          onClose={() => setAtcOpen(false)}
        />
        </Suspense>
      )}

      {privacyOpen && (
        <Suspense fallback={null}>
          <PrivacyPanel accent={activeTheme.accent} onClose={() => setPrivacyOpen(false)} />
        </Suspense>
      )}

      {/* Widevine opt-in card is a native overlay view owned by main (above the
          page, floating - never in this shell DOM, which sits UNDER the native
          page views). Main shows/hides it from the same drmOptInPrompt decision. */}

      {passwordsOpen && (
        <PasswordsSheet onClose={() => setPasswordsOpen(false)} onToast={showToast} />
      )}

      {snapshot && setupVisible && (
        <FirstRunWizard
          snapshot={snapshot}
          onFinished={(skipped) => {
            setKeepSetupMounted(false)
            showToast(
              skipped
                ? 'Setup skipped - safe defaults applied. You can rerun it from Settings > About.'
                : 'Setup complete. Welcome to Lenore.',
              'ok'
            )
          }}
        />
      )}

      {showWelcomeTour && (
        <WelcomeTour
          onDone={(skipped) => {
            showToast(
              skipped
                ? 'Tour skipped - you can explore at your own pace.'
                : 'You are all set. Enjoy Lenore.',
              'ok'
            )
          }}
        />
      )}

      {settingsTab && (
        <Suspense fallback={<div className="lenore-sheet-boot" aria-hidden="true" />}>
        <SettingsModal
          snapshot={snapshot}
          initialTab={settingsTab}
          onClose={() => setSettingsTab(null)}
          onToast={showToast}
          onOpenThemeStudio={() => {
            setSettingsTab(null)
            openThemeStudio()
          }}
          onReplaySetup={() => {
            setSettingsTab(null)
            window.lenore.updateSettings({ firstRunCompleted: false })
          }}
        />
        </Suspense>
      )}

      {toast && (
        <div
          role="status"
          data-lenore-toast
          data-kind={toast.kind}
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] lenore-surface max-w-[440px] px-4 py-2 border text-xs shadow-2xl backdrop-blur-md ${
            toast.kind === 'error'
              ? 'bg-rose-950/90 border-rose-400/35 text-rose-100'
              : 'bg-zinc-900/95 border-white/15 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}

      {createSpaceOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-md p-6"
          onClick={() => setCreateSpaceOpen(false)}
        >
          <form
            onSubmit={handleCreateSpace}
            onClick={(e) => e.stopPropagation()}
            className="lenore-surface w-full max-w-sm border border-white/15 bg-zinc-900/95 p-5 text-white shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Create New Space</span>
              <button
                type="button"
                onClick={() => setCreateSpaceOpen(false)}
                className="p-1 rounded-lg hover:bg-white/10 text-zinc-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Each Space gets isolated logins, cookies, history, and its own Lenore theme.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SPACE_EMOJIS.map((em) => (
                <button
                  type="button"
                  key={em}
                  onClick={() => setNewSpaceEmoji(em)}
                  className={`w-8 h-8 rounded-lg text-base flex items-center justify-center transition ${
                    newSpaceEmoji === em
                      ? 'bg-purple-500/40 border border-purple-300'
                      : 'bg-white/5 hover:bg-white/12'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
            <input
              autoFocus
              value={newSpaceName}
              onChange={(e) => setNewSpaceName(e.target.value)}
              placeholder="Space name (e.g. Side Project, Finance)"
              className="w-full bg-black/35 border border-white/15 rounded-xl px-3 py-2 text-xs outline-none focus:border-purple-400"
            />
            <button
              type="submit"
              className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-purple-500 hover:bg-purple-400 text-xs font-semibold transition"
            >
              <Plus className="w-4 h-4" /> Create Space
            </button>
          </form>
        </div>
      )}

      {/* Notebook / Field Journal UI decoration (experimental): purely visual,
          pointer-events: none and hidden unless the journal skin is active
          (see `.jn-decor` in index.css). Never captures clicks or drags. */}
      <div className="jn-decor" aria-hidden="true">
        <span className="jn-tape jn-tape--br" />
        <span className="jn-botanical jn-botanical--bl">
          <svg viewBox="0 0 120 120" width="120" height="120" fill="none" focusable="false">
            <path
              d="M8 112 C 26 92, 44 74, 66 56 C 80 44, 94 34, 110 26"
              stroke="#6b7d55"
              strokeWidth="1.6"
              strokeLinecap="round"
              opacity="0.55"
            />
            <path
              d="M30 92 C 20 84, 16 74, 18 62 C 30 66, 38 74, 40 84 Z"
              fill="#8ea27a"
              opacity="0.28"
            />
            <path
              d="M48 76 C 38 68, 36 56, 40 44 C 52 50, 58 60, 58 70 Z"
              fill="#8ea27a"
              opacity="0.24"
            />
            <path
              d="M68 58 C 62 46, 64 34, 72 24 C 82 34, 84 46, 80 56 Z"
              fill="#9a5560"
              opacity="0.18"
            />
            <path
              d="M30 92 C 42 94, 52 88, 58 80 C 48 76, 38 80, 30 92 Z"
              fill="#6b7d55"
              opacity="0.14"
            />
            <path
              d="M84 46 C 94 48, 104 44, 112 36 C 102 34, 92 36, 84 46 Z"
              fill="#8a5a2b"
              opacity="0.18"
            />
            <circle cx="110" cy="26" r="2.2" fill="#9a5560" opacity="0.35" />
          </svg>
        </span>
        <span className="jn-botanical jn-botanical--tr">
          <svg viewBox="0 0 90 90" width="90" height="90" fill="none" focusable="false">
            <path
              d="M6 6 C 20 12, 34 22, 46 36 C 56 48, 66 62, 78 78"
              stroke="#8a5a2b"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeDasharray="1 5"
              opacity="0.35"
            />
            <path
              d="M22 14 C 30 8, 40 6, 50 8 C 44 16, 34 20, 24 20 Z"
              fill="#8ea27a"
              opacity="0.22"
            />
            <path
              d="M46 36 C 54 30, 64 28, 74 30 C 68 38, 58 42, 48 42 Z"
              fill="#8ea27a"
              opacity="0.18"
            />
          </svg>
        </span>
      </div>
      </div>
  )
}

export default App
