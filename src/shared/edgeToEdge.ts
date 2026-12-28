import type { EdgeToEdgeMode } from './types'

/** The three tab-layout values stored in BrowserSettings.tabLayout. */
export type EdgeTabLayout = 'sidebar' | 'topbar' | 'notch'

/** Edge-to-Edge / Compact Mode choices, in Settings display order. */
export const EDGE_TO_EDGE_MODES: readonly EdgeToEdgeMode[] = [
  'off',
  'hide-sidebar',
  'hide-toolbar',
  'hide-both'
]

/** Normalizes a stored / patched Edge-to-Edge mode; anything unknown is Off. */
export function normalizeEdgeToEdge(value: unknown): EdgeToEdgeMode {
  return value === 'hide-sidebar' || value === 'hide-toolbar' || value === 'hide-both'
    ? value
    : 'off'
}

/** True for any mode that turns on the zero-gap frame. */
export function edgeToEdgeEnabled(mode: unknown): boolean {
  return normalizeEdgeToEdge(mode) !== 'off'
}

/** True when the mode hides the sidebar behind the left-edge hover reveal. */
export function edgeHidesSidebar(mode: unknown): boolean {
  const m = normalizeEdgeToEdge(mode)
  return m === 'hide-sidebar' || m === 'hide-both'
}

/** True when the mode hides the top chrome (tab strip + toolbar) behind the top-edge hover reveal. */
export function edgeHidesToolbar(mode: unknown): boolean {
  const m = normalizeEdgeToEdge(mode)
  return m === 'hide-toolbar' || m === 'hide-both'
}

/** Hot edge thickness (px) at the left and top window borders that reveals hidden chrome. */
export const EDGE_REVEAL_PX = 12
/** Extra keep-open slack (px) past the revealed chrome before it hides again. */
export const EDGE_KEEP_OPEN_SLACK_PX = 48
/** Shell toolbar height (px): Tailwind h-11 on [data-shell-header]. */
export const SHELL_HEADER_HEIGHT = 44
/** Horizontal Classic strip height (px): Tailwind h-10 on .topbar-tabs. */
export const TOPBAR_STRIP_HEIGHT = 40
/** Horizontal Compact strip height (px): NOTCH_BAR_H in shared/notchShelf. */
export const NOTCH_STRIP_HEIGHT = 36

/**
 * Height (px) of the hidden top chrome for a tab layout: the tab strip (when
 * horizontal) plus the shell toolbar. The top-edge keep-open band uses this so
 * the revealed chrome stays open while the cursor is over it.
 */
export function edgeToolbarChromeHeight(tabLayout: EdgeTabLayout | undefined): number {
  if (tabLayout === 'topbar') return SHELL_HEADER_HEIGHT + TOPBAR_STRIP_HEIGHT
  if (tabLayout === 'notch') return SHELL_HEADER_HEIGHT + NOTCH_STRIP_HEIGHT
  return SHELL_HEADER_HEIGHT
}

/**
 * Whether the top chrome should render collapsed (hidden) right now. Only the
 * hide-toolbar / hide-both modes collapse it, and only while the top edge is
 * not hovered.
 */
export function edgeToolbarCollapsed(
  mode: unknown,
  toolbarHovered: boolean
): boolean {
  return edgeHidesToolbar(mode) && !toolbarHovered
}

/**
 * Edge-aware auto-hide for the sidebar: either the user's own Auto-hide
 * setting or an Edge-to-Edge mode that hides the sidebar. Horizontal tab
 * layouts have no sidebar, so this is always false for them.
 */
export function edgeSidebarAutoHide(
  settings:
    | { sidebarAutoHide?: boolean; edgeToEdge?: unknown; tabLayout?: EdgeTabLayout }
    | null
    | undefined
): boolean {
  if (!settings) return false
  if ((settings.tabLayout ?? 'sidebar') !== 'sidebar') return false
  return Boolean(settings.sidebarAutoHide) || edgeHidesSidebar(settings.edgeToEdge)
}

/**
 * Whether the shell must stay reactive even when a page view covers all of it.
 *
 * Chromium marks a renderer document hidden and throttles its frames/timers
 * once an Edge-to-Edge page view covers the entire shell. When hiding the
 * toolbar leaves no visible shell chrome, the hover reveal (CSS width
 * transition -> ResizeObserver -> setContentBounds) would never run, so the
 * page view would stay full-window and the sidebar reveal would deadlock.
 * This is true only for those modes: hide-toolbar with an auto-hidden docked
 * sidebar, a floating sidebar, or a horizontal (sidebar-less) tab layout, and
 * hide-both. Off, hide-sidebar, and hide-toolbar with a permanently visible
 * docked sidebar keep some shell chrome on screen and need no exception.
 */
export function edgeNeedsReactiveShell(
  settings:
    | {
        sidebarAutoHide?: boolean
        sidebarMode?: 'docked' | 'floating'
        edgeToEdge?: unknown
        tabLayout?: EdgeTabLayout
      }
    | null
    | undefined
): boolean {
  if (!settings) return false
  if (!edgeHidesToolbar(settings.edgeToEdge)) return false
  const verticalSidebar = (settings.tabLayout ?? 'sidebar') === 'sidebar'
  if (!verticalSidebar) return true
  return edgeSidebarFloating(settings) || edgeSidebarAutoHide(settings)
}

/**
 * Whether the sidebar should use the floating overlay presentation: either the
 * user's Floating sidebar mode or an Edge-to-Edge mode that hides the sidebar.
 */
export function edgeSidebarFloating(
  settings:
    | { sidebarMode?: 'docked' | 'floating'; edgeToEdge?: unknown; tabLayout?: EdgeTabLayout }
    | null
    | undefined
): boolean {
  if (!settings) return false
  if ((settings.tabLayout ?? 'sidebar') !== 'sidebar') return false
  return (settings.sidebarMode ?? 'docked') === 'floating' || edgeHidesSidebar(settings.edgeToEdge)
}
