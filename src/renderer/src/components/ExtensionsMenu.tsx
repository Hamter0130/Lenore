import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis, Loader2, Pin, Puzzle, Settings2, SlidersHorizontal, Timer } from 'lucide-react'
import type {
  AppSnapshot,
  ExtensionActionInfo,
  InstalledExtension,
  Space
} from '../../../shared/types'
import { getThemeAccent } from '../themeAccent'
import { themeWithWallpaper } from '../../../shared/themes'
import {
  actionBadgeForState,
  actionTitleForState,
  describeLimitedApis,
  extensionCountLabel,
  extensionCounts,
  limitedApisNote
} from '../../../shared/extensionAction'
import { ExtToggle } from './ExtToggle'
import { useJournalSkin } from '../uiSkin'

// ---------------------------------------------------------------------------
// Top-bar pinned extension strip + puzzle-piece Extensions popover
// ---------------------------------------------------------------------------
// Flat dark surfaces, hairline borders, tight rows, compact tabular badges.
// No blur, no backdrop filters, no layout animations. Pinning is per Space
// via `space.pinnedExtensionIds`, so a pin toggle updates the top bar (and
// the popover) immediately through the normal snapshot broadcast.

/** Hard inline top-bar shortcut cap; the rest stay reachable from the puzzle popover. */
const MAX_INLINE_PINS = 4
/** Compact pinned-icon footprint so the strip gives up width before Shields does. */
const PIN_WIDTH = 26
const PIN_GAP = 1
/** Gap between the last pin / overflow chip and the puzzle button. */
const STRIP_GAP = 4
/** Width reserved for the "+N" overflow counter. */
const OVERFLOW_WIDTH = 22
/** Minimum width the URL pill keeps before the strip gives up space. */
const MIN_URL_PILL = 104

/** Renderer-side notice toast (App.tsx listens for this CustomEvent). */
export function notifyExtensionNotice(text: string): void {
  try {
    window.dispatchEvent(new CustomEvent('lenore:extension-notice-ui', { detail: { text } }))
  } catch {
    // ignore
  }
}

function shortIssue(issue: string): string {
  const first = issue.split(/(?<=\.)\s/)[0] || issue
  return first
}

function cleanToggleError(raw: string): string {
  const cleaned = raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || 'Could not update the extension.'
}

/** Fallback icon: the extension's first letter in a hairline tile. */
const ExtIcon: React.FC<{ ext: InstalledExtension; size?: string }> = ({ ext, size = 'w-3.5 h-3.5' }) =>
  ext.iconUrl ? (
    <img
      src={ext.iconUrl}
      alt=""
      draggable={false}
      className={`${size} rounded-[3px] object-contain pointer-events-none`}
    />
  ) : (
    <span className="text-[10px] font-semibold uppercase leading-none pointer-events-none">
      {(ext.name || '?').slice(0, 1)}
    </span>
  )

/**
 * Per-Space pinned shortcuts rendered inline in the top bar, followed by the
 * puzzle-piece button that opens the Extensions popover. The strip measures
 * the header and shows only as many pins as fit before the URL pill / fixed
 * right-hand tools (Shields, window controls) would clip; the rest collapse
 * into a "+N" counter. Left-click opens default_popup; when no popup is
 * declared it runs the extension's toolbar action (chrome.action.onClicked),
 * falling back to its options page in a tab, and only shows why when the
 * extension declares no toolbar action at all; right-click shows the native
 * clean menu.
 */
export const TopBarExtensions: React.FC<{ snapshot: AppSnapshot; activeSpace: Space }> = ({
  snapshot,
  activeSpace
}) => {
  const accent = useMemo(() => getThemeAccent(activeSpace.theme), [activeSpace.theme])
  const stripRef = useRef<HTMLDivElement>(null)
  const puzzleRef = useRef<HTMLButtonElement>(null)
  const [visibleCount, setVisibleCount] = useState(MAX_INLINE_PINS)

  const installed = snapshot.extensions || []
  // Only this Space's pins, resolved to installed + enabled extensions.
  const allPinned = (activeSpace.pinnedExtensionIds || [])
    .map((id) => installed.find((ext) => ext.id === id))
    .filter((ext): ext is InstalledExtension => Boolean(ext && ext.enabled !== false))
  const pinnedCount = allPinned.length

  // Fit as many pins as the header can hold without squeezing the fixed
  // controls. The strip is the only part of the right-hand cluster that gives
  // up width: tools = [strip][shrink-0 tools...], and the strip is measured
  // against header - left - URL-pill-minimum - the fixed tools, so Shields and
  // the window controls always keep their full width.
  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const header = strip.closest('header')
    const tools = strip.parentElement
    if (!header || !tools) return
    const compute = (): void => {
      const left = header.children[0] as HTMLElement | undefined
      const toolsStyle = getComputedStyle(tools)
      const toolsGap = parseFloat(toolsStyle.columnGap || toolsStyle.gap || '4') || 4
      const others = ([...tools.children] as HTMLElement[]).filter((c) => c !== strip)
      let othersWidth = 0
      for (const c of others) {
        const cs = getComputedStyle(c)
        othersWidth +=
          c.offsetWidth + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0)
      }
      const toolsGaps = toolsGap * Math.max(0, tools.children.length - 1)
      const puzzleWidth = puzzleRef.current?.offsetWidth ?? 26
      const headerStyle = getComputedStyle(header)
      const headerPad =
        (parseFloat(headerStyle.paddingLeft) || 0) + (parseFloat(headerStyle.paddingRight) || 0)
      const headerGap = parseFloat(headerStyle.columnGap || headerStyle.gap || '8') || 8
      // header = left | url pill (at least MIN_URL_PILL) | tools
      const maxToolsWidth =
        header.clientWidth - headerPad - (left?.offsetWidth ?? 0) - MIN_URL_PILL - headerGap * 2
      const spaceForStrip = Math.max(0, maxToolsWidth - othersWidth - toolsGaps)
      const spaceForPins = Math.max(0, spaceForStrip - puzzleWidth - STRIP_GAP)
      const pinsWidth = (visible: number, hidden: number): number =>
        visible * PIN_WIDTH +
        Math.max(0, visible - 1) * PIN_GAP +
        (hidden > 0 ? (visible > 0 ? PIN_GAP : 0) + OVERFLOW_WIDTH : 0)
      let visible = Math.min(pinnedCount, MAX_INLINE_PINS)
      while (visible > 0 && pinsWidth(visible, pinnedCount - visible) > spaceForPins) visible -= 1
      setVisibleCount((prev) => (prev === visible ? prev : visible))
    }
    compute()
    // The header can change width without a window resize (sidebar toggle,
    // store-install button appearing, zoom), so observe the real boxes too.
    const ro = new ResizeObserver(() => compute())
    ro.observe(header)
    ro.observe(tools)
    window.addEventListener('resize', compute)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', compute)
    }
  }, [pinnedCount, snapshot.settings?.sidebarCollapsed, snapshot.spaces.length])

  const pinned = allPinned.slice(0, visibleCount)
  const overflow = pinnedCount - pinned.length
  const menuOpen = Boolean(snapshot.extensionsMenu?.isOpen)

  const openPinned = (ext: InstalledExtension, e: React.MouseEvent<HTMLElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    window.lenore
      .openExtensionPopup(
        ext.id,
        { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        { floating: false }
      )
      .then((res) => {
        // Never fail silently: surface host notes and empty results. The host
        // verifies its own state before returning, so there is no delayed
        // snapshot re-check here (that raced rapid clicks and reported false
        // mismatches).
        if (!res) {
          notifyExtensionNotice(`${ext.name}: the extension host returned no result for this click.`)
        } else if (res.note) {
          notifyExtensionNotice(res.note)
        } else if (res.outcome === 'none') {
          notifyExtensionNotice(
            `${ext.name}: nothing opened — no popup, toolbar action, or options page ran for it in this Space.`
          )
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        notifyExtensionNotice(`${ext.name}: the action failed (${msg}).`)
      })
  }

  return (
    <div
      ref={stripRef}
      data-topbar-extensions
      data-extension-visible-pins={pinned.length}
      data-extension-pinned-total={pinnedCount}
      style={accent.cssVars as React.CSSProperties}
      className="flex items-center gap-1 shrink-0 no-drag whitespace-nowrap"
    >
      {pinned.map((ext) => {
        // No fake ON/OFF pill: a loaded action with no popup is runnable
        // (Lenore dispatches chrome.action.onClicked into the extension's
        // worker), so a pinned icon is only dimmed when nothing can run here.
        const hasPopup = Boolean(ext.popupUrl)
        const hasOptions = Boolean(ext.optionsUrl)
        const runsAction = !hasPopup && (ext.actionKind ?? 'none') !== 'none'
        // The host only opens the options page as a fallback after the toolbar
        // click handler, so an options-only extension is not click-runnable.
        const hasTarget = hasPopup || runsAction
        const opensKind = hasPopup ? 'popup' : runsAction ? 'action' : 'none'
        // Loaded or not, declared permissions Lenore only stubs/unwires stay
        // visible on the pinned icon through its tooltip.
        const limitedApis = ext.limitedApis || []
        const limitedSuffix = limitedApis.length
          ? ` - limited: ${describeLimitedApis(limitedApis)}`
          : ''
        const actionBadge = actionBadgeForState(ext.actionState)
        const actionTitle = actionTitleForState(ext.actionState)
        const actionSuffix = actionTitle ? ` - ${actionTitle}` : ''
        return (
          <button
            key={ext.id}
            type="button"
            data-pinned-extension={ext.id}
            data-pinned-placement="topbar"
            data-extension-opens={opensKind}
            data-extension-limited={limitedApis.length ? 'true' : undefined}
            onClick={(e) => openPinned(ext, e)}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              void window.lenore.showExtensionContextMenu(ext.id).catch(() => undefined)
            }}
            title={`${
              hasPopup
                ? `${ext.name}${ext.version ? ` ${ext.version}` : ''} — click to open, right-click to pin/unpin or see options`
                : runsAction
                  ? `${ext.name}${ext.version ? ` ${ext.version}` : ''} — no popup; click to run its toolbar action${hasOptions ? ' (options page as fallback)' : ''}`
                  : hasOptions
                    ? `${ext.name}${ext.version ? ` ${ext.version}` : ''} — no toolbar action; open its options from the Extensions menu`
                    : `${ext.name}${ext.version ? ` ${ext.version}` : ''} — no popup, toolbar action, or options page`
            }${actionSuffix}${limitedSuffix}`}
            className={`relative w-[26px] h-[26px] rounded-lg flex items-center justify-center shrink-0 transition-colors duration-150 motion-reduce:transition-none ${
              hasTarget ? 'lnr-chrome-btn' : 'lnr-chrome-btn opacity-60'
            }`}
          >
            <ExtIcon ext={ext} size="w-[15px] h-[15px]" />
            {actionBadge && (
              <span
                data-pinned-action-badge={ext.id}
                style={{ backgroundColor: actionBadge.backgroundColor, color: actionBadge.color }}
                className="absolute -bottom-0.5 -right-0.5 max-w-[22px] truncate rounded px-[2px] text-[7px] leading-[10px] font-semibold pointer-events-none"
              >
                {actionBadge.text}
              </span>
            )}
          </button>
        )
      })}
      {overflow > 0 && (
        <span
          data-extensions-pin-overflow
          title={`${overflow} more pinned ${overflow === 1 ? 'extension is' : 'extensions are'} in the Extensions menu`}
          className="inline-flex items-center justify-center h-[18px] min-w-[20px] px-1 rounded-md border border-white/15 bg-white/[0.06] text-[9px] font-mono tabular-nums text-zinc-200 shrink-0 whitespace-nowrap"
        >
          +{overflow}
        </span>
      )}
      <button
        ref={puzzleRef}
        type="button"
        data-extensions-menu-button
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          void window.lenore
            .toggleExtensionsMenu({
              x: rect.left,
              y: rect.top,
              width: rect.width,
              height: rect.height
            })
            .catch(() => notifyExtensionNotice('The Extensions menu could not be opened.'))
        }}
        title={
          pinnedCount > 0
            ? `Extensions — ${pinnedCount} pinned in ${activeSpace.name}`
            : 'Extensions'
        }
        className={`lnr-chrome-btn relative p-1.5 rounded-lg shrink-0 transition-colors duration-150 motion-reduce:transition-none ${
          menuOpen ? 'lnr-chrome-btn--on' : ''
        }`}
      >
        <Puzzle className="w-3.5 h-3.5" />
        {pinnedCount > 0 && (
          <span
            data-extensions-pin-badge
            style={{ backgroundColor: accent.accent, color: '#0c0c11' }}
            className="absolute -top-0.5 -right-0.5 min-w-[13px] h-[13px] px-[3px] rounded-full text-[8.5px] leading-[13px] font-mono tabular-nums text-center font-semibold"
          >
            {pinnedCount > 9 ? '9+' : pinnedCount}
          </span>
        )}
      </button>
    </div>
  )
}

type RowBadge = {
  text: string
  tone: string
  title: string
  style?: React.CSSProperties
}

function rowBadgeFor(
  ext: InstalledExtension,
  info: ExtensionActionInfo | undefined,
  spaceName: string,
  ephemeral: boolean
): RowBadge | null {
  if (ext.enabled === false) {
    return {
      text: 'off',
      tone: 'border-white/10 bg-white/[0.05] text-zinc-500',
      title: 'Turned off in Settings › Extensions. Enable it there to load it into each Space.'
    }
  }
  if (!info) return null
  if (!info.loadedInSession) {
    return {
      text: 'not loaded',
      tone: 'border-amber-400/20 bg-amber-500/10 text-amber-200/90',
      title: `Not loaded in ${spaceName}${ephemeral ? ' (ephemeral Space: sessions reset on each visit)' : ''}${info.loadError ? ` — ${info.loadError}` : ''}. Open Settings › Extensions to check it.`
    }
  }
  if (!info.popupUrl && info.actionKind === 'none') {
    // No runnable toolbar action at all (no action/browser_action key, or a
    // page_action-only extension): say so instead of a fake ON/OFF pill. A
    // loaded no-popup action is runnable via chrome.action.onClicked, so it
    // never gets a warning badge.
    return {
      text: 'no action',
      tone: 'border-amber-400/20 bg-amber-500/10 text-amber-200/90',
      title: info.issue || 'This extension declares no toolbar action, popup, or options page.'
    }
  }
  const limitedApis = info.limitedApis || []
  if (limitedApis.length) {
    // Loaded and runnable, but some declared permissions map to chrome.*
    // namespaces Lenore only stubs or does not wire. The amber "limited"
    // badge replaces the version tag; the inline note lists the APIs.
    return {
      text: 'limited',
      tone: 'border-amber-400/20 bg-amber-500/10 text-amber-200/90',
      title: limitedApisNote(limitedApis) || 'Some declared extension APIs are limited in Lenore.'
    }
  }
  return null
}

/** Natural list height cap; the host window height can still clamp lower (then it scrolls). */
const MAX_LIST_HEIGHT = 360

/** Popover content (loaded with `?mode=extensions-menu`). */
export const ExtensionsMenu: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  // Notebook / Field Journal UI (experimental): purely visual root attribute.
  useJournalSkin(snapshot?.settings.experimentalJournalUi === true)
  const [infos, setInfos] = useState<Record<string, ExtensionActionInfo>>({})
  const [infosLoading, setInfosLoading] = useState(true)
  const [unresolved, setUnresolved] = useState<string[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [toggleErrors, setToggleErrors] = useState<Record<string, string>>({})
  /** Optimistic enabled state until setExtensionEnabled settles and the broadcast arrives. */
  const [enabledOverrides, setEnabledOverrides] = useState<Record<string, boolean>>({})
  /** Bumped when a toggle settles so action info is refetched from the host. */
  const [infoNonce, setInfoNonce] = useState(0)
  /** Per-row "Details" toggle for the plain-language limited-API breakdown. */
  const [limitsOpen, setLimitsOpen] = useState<Record<string, boolean>>({})
  /** Rows fetched straight from the `lenore:extensions-list` IPC, used when the
   * snapshot's extension array comes back empty or out of sync with it. */
  const [ipcRows, setIpcRows] = useState<InstalledExtension[] | null>(null)
  const [ipcError, setIpcError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    let gotBroadcast = false
    const unsub = window.lenore.onSnapshot((next) => {
      gotBroadcast = true
      if (!cancelled) setSnapshot(next)
    })
    void window.lenore
      .getSnapshot()
      .then((initial) => {
        if (!cancelled && !gotBroadcast) setSnapshot(initial)
      })
      .catch((err) => console.warn('[ExtensionsMenu] getSnapshot failed:', err))
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  // Ask the extension host directly for the installed list, so the popover can
  // never be blank just because the snapshot broadcast raced or carried a
  // filtered/empty array for this Space.
  useEffect(() => {
    let cancelled = false
    void window.lenore
      .listExtensions()
      .then((list) => {
        if (cancelled) return
        const rows = Array.isArray(list) ? list : []
        setIpcRows(rows)
        setIpcError(null)
        if (!Array.isArray(list)) {
          console.warn('[ExtensionsMenu] lenore:extensions-list returned a non-array:', list)
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const msg = err instanceof Error ? err.message : String(err)
        console.warn('[ExtensionsMenu] lenore:extensions-list failed:', err)
        setIpcError(msg)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Log whenever the snapshot's extension array and the IPC list disagree so a
  // partition/filter mismatch is visible in the console instead of showing up
  // as an empty popover.
  const snapIdsKey = (snapshot?.extensions || []).map((ext) => ext.id).join(',')
  const ipcIdsKey = (ipcRows || []).map((ext) => ext.id).join(',')
  useEffect(() => {
    if (!snapshot || !ipcRows) return
    if (snapIdsKey !== ipcIdsKey) {
      console.warn('[ExtensionsMenu] extension list mismatch', {
        spaceId: snapshot.activeSpaceId,
        snapshotIds: snapIdsKey || '(empty)',
        ipcIds: ipcIdsKey || '(empty)'
      })
    }
  }, [snapshot, ipcRows, snapIdsKey, ipcIdsKey])

  // Once the snapshot carries the value a toggle just produced, drop the
  // optimistic override so the snapshot is authoritative again.
  useEffect(() => {
    if (!snapshot) return
    const list = snapshot.extensions || []
    setEnabledOverrides((prev) => {
      const keys = Object.keys(prev)
      if (!keys.length) return prev
      let changed = false
      const next = { ...prev }
      for (const id of keys) {
        const ext = list.find((e) => e.id === id)
        if (ext && (ext.enabled !== false) === prev[id]) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [snapshot])

  // Report the NATURAL content size (header + rows + footer) to the host.
  // The root is a 100vh flex column, so the measured height is independent of
  // the viewport: a small initial view can never shrink the reported height.
  const reportSize = (): void => {
    const root = rootRef.current
    const body = bodyRef.current
    if (!root || !body) return
    const width = Math.ceil(root.offsetWidth)
    const header = root.querySelector('[data-extensions-menu-header]') as HTMLElement | null
    const footer = root.querySelector('[data-extensions-menu-footer]') as HTMLElement | null
    // The body is flex:1 1 0, so it grows to fill the viewport; measure the
    // natural content child instead of body.scrollHeight (which equals the
    // grown height and would echo the viewport size back to the host).
    const content = body.firstElementChild as HTMLElement | null
    // When rows exist, never report a height that would leave the list with no
    // room: at least two rows (44px) must always fit between header and footer.
    const hasRows = Boolean(body.querySelector('[data-extension-rows]'))
    const contentHeight = Math.max(content ? content.offsetHeight : 0, hasRows ? 44 : 0)
    const natural = Math.ceil(
      (header?.offsetHeight ?? 0) +
        Math.min(contentHeight, MAX_LIST_HEIGHT) +
        (footer?.offsetHeight ?? 0)
    )
    if (width > 0 && natural > 0) window.lenore.setExtensionsMenuSize(width, natural)
  }
  // Re-report whenever rows or their content change (snapshot ticks, infos).
  useEffect(() => {
    reportSize()
  })
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const body = bodyRef.current
    const ro = new ResizeObserver(() => reportSize())
    ro.observe(root)
    if (body) {
      for (const child of [...body.children]) ro.observe(child as Element)
      ro.observe(body)
    }
    const onLoad = (): void => reportSize()
    window.addEventListener('load', onLoad)
    return () => {
      ro.disconnect()
      window.removeEventListener('load', onLoad)
    }
  }, [])

  const activeSpace = useMemo<Space | null>(() => {
    if (!snapshot) return null
    return snapshot.spaces.find((s) => s.id === snapshot.activeSpaceId) || snapshot.spaces[0] || null
  }, [snapshot])

  const snapExts = snapshot?.extensions || []
  const ipcExts = ipcRows || []
  // Every installed extension for the active Space, pinned or not. Disabled
  // entries stay listed (dimmed, "off" badge) so the list is never silently
  // empty when an extension failed to load in an ephemeral Space. The snapshot
  // is the primary source; the `lenore:extensions-list` IPC result backs it up
  // if the snapshot array is empty or out of sync, so the popover can never
  // show zero rows while the header counts extensions.
  let installed: InstalledExtension[] = snapExts
  let rowsSource: 'snapshot' | 'ipc' | 'none' = snapExts.length > 0 ? 'snapshot' : 'none'
  if (snapExts.length === 0 && ipcExts.length > 0) {
    installed = ipcExts
    rowsSource = 'ipc'
  } else if (snapExts.length > 0 && ipcExts.length > 0 && snapIdsKey !== ipcIdsKey) {
    const seen = new Set(snapExts.map((ext) => ext.id))
    installed = [...snapExts, ...ipcExts.filter((ext) => !seen.has(ext.id))]
    rowsSource = 'ipc'
  }
  const extList = installed
  const isEnabled = (ext: InstalledExtension): boolean =>
    enabledOverrides[ext.id] ?? ext.enabled !== false
  const enabledExts = installed.filter((ext) => isEnabled(ext))
  const spaceId = activeSpace?.id || ''
  const ephemeral = activeSpace?.isolation === 'ephemeral'
  // Stable key so snapshot ticks (stats, clock) do not re-query action info.
  const extKey = extList.map((ext) => ext.id).join(',')
  // Enabled state is part of the action-info query: toggling an extension
  // changes what getExtensionActionInfo reports (loadedInSession, issue).
  const enabledKey = extList.map((ext) => `${ext.id}:${isEnabled(ext) ? '1' : '0'}`).join(',')

  // Read each extension's action/options from the active Space's live session.
  // IDs are taken from the same snapshot list that drives the rows; null /
  // mismatched responses are recorded (and logged) instead of silently dropped.
  useEffect(() => {
    let cancelled = false
    const ids = extKey ? extKey.split(',') : []
    if (ids.length === 0) {
      setInfos({})
      setUnresolved([])
      setInfosLoading(false)
      return
    }
    setInfosLoading(true)
    void Promise.all(
      ids.map(async (id) => {
        try {
          const info = await window.lenore.getExtensionActionInfo(id)
          if (info && info.id !== id) {
            console.warn(`[ExtensionsMenu] action info id mismatch: asked ${id}, got ${info.id}`)
            return [id, null] as const
          }
          return [id, info] as const
        } catch (err) {
          console.warn(`[ExtensionsMenu] getExtensionActionInfo failed for ${id}:`, err)
          return [id, null] as const
        }
      })
    )
      .then((pairs) => {
        if (cancelled) return
        const next: Record<string, ExtensionActionInfo> = {}
        const missing: string[] = []
        for (const [id, info] of pairs) {
          if (info) next[id] = info
          else missing.push(id)
        }
        if (missing.length > 0) {
          console.warn(
            `[ExtensionsMenu] host returned no action info for ${missing.length}/${ids.length} extension(s): ${missing.join(', ')}`
          )
        }
        setInfos(next)
        setUnresolved(missing)
        setInfosLoading(false)
      })
      .catch((err) => {
        console.warn('[ExtensionsMenu] action info batch failed:', err)
        if (!cancelled) setInfosLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [spaceId, extKey, enabledKey, infoNonce])

  const pinnedIds = activeSpace?.pinnedExtensionIds || []
  // Theme the popover accent to the active Space's drawn theme (wallpaper
  // palette when one is set) so pin/on badges match the top-bar strip.
  const effectiveTheme = useMemo(
    () =>
      activeSpace
        ? themeWithWallpaper(activeSpace.theme, snapshot?.settings.homeWallpaper ?? null)
        : undefined,
    [activeSpace, snapshot?.settings.homeWallpaper]
  )
  const accent = useMemo(
    () => getThemeAccent(effectiveTheme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [effectiveTheme?.accent, effectiveTheme?.colors?.join('|')]
  )

  const togglePin = (ext: InstalledExtension): void => {
    if (!spaceId) return
    const current = activeSpace?.pinnedExtensionIds || []
    const next = current.includes(ext.id)
      ? current.filter((id) => id !== ext.id)
      : [...current, ext.id]
    void window.lenore
      .setPinnedExtensions(spaceId, next)
      .catch(() => notifyExtensionNotice(`Could not update pinned extensions for ${spaceId}.`))
  }

  // Row left-click: popup when default_popup exists and is loaded; otherwise
  // the host dispatches the toolbar action (chrome.action.onClicked), falls
  // back to the declared options page, or reports why nothing could run.
  const openExtension = (ext: InstalledExtension): void => {
    if (busyId) return
    setBusyId(ext.id)
    window.lenore
      .openExtensionPopup(ext.id)
      .then((res) => {
        // No delayed snapshot re-check: the host confirms its own result and
        // the old 450 ms comparison raced rapid clicks.
        if (!res) notifyExtensionNotice(`${ext.name}: the extension host returned no result.`)
        else if (res.note) notifyExtensionNotice(res.note)
        else if (res.outcome === 'none') {
          notifyExtensionNotice(
            `${ext.name}: nothing opened — no popup, toolbar action, or options page ran for it in this Space.`
          )
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        notifyExtensionNotice(`${ext.name}: the action failed (${msg}).`)
      })
      .finally(() => setBusyId((curr) => (curr === ext.id ? null : curr)))
  }

  const openOptions = (ext: InstalledExtension): void => {
    window.lenore
      .openExtensionOptions(ext.id)
      .catch(() => notifyExtensionNotice(`${ext.name}: the options page could not be opened.`))
  }

  const openMenu = (ext: InstalledExtension): void => {
    void window.lenore.showExtensionContextMenu(ext.id).catch(() => undefined)
  }

  const toggleLimits = (id: string): void => {
    setLimitsOpen((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const toggleExtension = (ext: InstalledExtension, next: boolean): void => {
    if (togglingId) return
    const name = ext.name || 'Extension'
    setTogglingId(ext.id)
    setToggleErrors((prev) => {
      if (!(ext.id in prev)) return prev
      const copy = { ...prev }
      delete copy[ext.id]
      return copy
    })
    // Flip optimistically; the row keeps its new state while the host loads
    // or removes the extension, then reverts if the call fails.
    setEnabledOverrides((prev) => ({ ...prev, [ext.id]: next }))
    window.lenore
      .setExtensionEnabled(ext.id, next)
      .then((list) => {
        const updated = Array.isArray(list) ? list.find((e) => e.id === ext.id) : undefined
        setEnabledOverrides((prev) => ({
          ...prev,
          [ext.id]: updated ? updated.enabled !== false : next
        }))
        if (Array.isArray(list)) setIpcRows(list)
        notifyExtensionNotice(`${name} ${next ? 'enabled' : 'disabled'}.`)
      })
      .catch((err: unknown) => {
        const raw = err instanceof Error ? err.message : String(err)
        const msg = cleanToggleError(raw)
        setEnabledOverrides((prev) => {
          if (!(ext.id in prev)) return prev
          const copy = { ...prev }
          delete copy[ext.id]
          return copy
        })
        setToggleErrors((prev) => ({ ...prev, [ext.id]: msg }))
        notifyExtensionNotice(`${name}: ${msg}`)
      })
      .finally(() => {
        setTogglingId((curr) => (curr === ext.id ? null : curr))
        setInfoNonce((n) => n + 1)
      })
  }

  const manageExtensions = (): void => {
    void window.lenore.openExtensionsManager().catch(() => undefined)
  }

  const counts = extensionCounts(
    extList.map((ext) => ({
      enabled: isEnabled(ext),
      loaded: Boolean(infos[ext.id]?.loadedInSession)
    }))
  )
  const countLabel = extensionCountLabel(counts)
  const pinnedCount = pinnedIds.filter((id) => enabledExts.some((ext) => ext.id === id)).length
  const orphanPins = pinnedIds.filter((id) => !extList.some((ext) => ext.id === id))
  const spaceName = activeSpace?.name || 'this Space'

  let listBody: React.ReactNode
  // Loading until BOTH the snapshot and the direct `lenore:extensions-list` IPC
  // have answered (or the IPC failed), so an empty list is never a flash of
  // "No extensions installed" while rows are en route.
  const ipcPending = ipcRows === null && !ipcError
  if (!snapshot || (snapExts.length === 0 && ipcPending)) {
    listBody = (
      <div className="px-3.5 py-4 flex items-center gap-2 text-[11px] text-zinc-400">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading extensions…
      </div>
    )
  } else if (extList.length === 0) {
    listBody = (
      <div className="px-3.5 py-4 text-center" data-extensions-empty>
        <Puzzle className="w-5 h-5 text-zinc-600 mx-auto" />
        <div className="mt-1.5 text-[11.5px] font-medium text-zinc-200">No extensions installed</div>
        <div className="mt-0.5 text-[10.5px] text-zinc-500 leading-snug">
          {orphanPins.length > 0
            ? `${orphanPins.length} pinned ${orphanPins.length === 1 ? 'ID is' : 'IDs are'} not in the installed list returned for this Space.`
            : ipcError
              ? `The extension host could not be reached (${ipcError}).`
              : 'Add extensions from the Chrome Web Store to see them here in every Space.'}
        </div>
      </div>
    )
  } else {
    listBody = (
      <div className="border-t border-white/[0.06] py-1 shrink-0" data-extension-rows>
        {extList.map((ext) => {
          const info = infos[ext.id]
          const rowEnabled = isEnabled(ext)
          // Pass the effective enabled state (optimistic override or snapshot)
          // to the badge so an off extension shows "off" immediately.
          const effectiveExt: InstalledExtension = { ...ext, enabled: rowEnabled }
          const off = !rowEnabled
          const name = info?.name || ext.name || 'Extension'
          const version = info?.version || ext.version
          const loaded = Boolean(info?.loadedInSession)
          const pinned = pinnedIds.includes(ext.id)
          const hasOptions = loaded && Boolean(info?.optionsUrl)
          const badge = rowBadgeFor(effectiveExt, info, spaceName, ephemeral)
          const busy = busyId === ext.id
          const toggling = togglingId === ext.id
          const toggleError = toggleErrors[ext.id]
          const loadError = info?.loadError ?? (loaded ? undefined : ext.loadError)
          const failedInfo = unresolved.includes(ext.id)
          // Amber inline note only when the extension declares no toolbar
          // action Lenore can run at all. A loaded action with no popup is
          // runnable (the host dispatches chrome.action.onClicked), so it is
          // never flagged here.
          const actionIssue =
            info && !info.popupUrl && info.actionKind === 'none' ? info.issue : undefined
          const runsAction = Boolean(info && info.actionKind !== 'none')
          const clickHint = !info
            ? failedInfo
              ? 'The host returned no action info for this extension'
              : 'Checking extension…'
            : info.popupUrl && loaded
              ? `Open ${info.actionTitle || name}`
              : info.popupUrl
                ? `Not loaded in ${spaceName}`
                : !loaded
                  ? runsAction || info.optionsUrl
                    ? `Not loaded in ${spaceName}`
                    : 'This extension has no toolbar action'
                  : runsAction
                    ? `Run ${name}’s toolbar action${info.optionsUrl ? ' (options page as fallback)' : ' (no popup declared)'}`
                    : 'This extension has no toolbar action'
          // Declared APIs that are stubbed/unwired are listed under the row
          // once the extension is loaded and has a runnable action; the badge
          // alone carries "not loaded" / "no action" states.
          const actionState = info?.actionState ?? ext.actionState
          const actionBadge = actionBadgeForState(actionState)
          const actionTitle = actionTitleForState(actionState)
          const limitedApis = loaded ? info?.limitedApis || [] : []
          const limitedNote = limitedApis.length ? limitedApisNote(limitedApis) : undefined
          const showLimits = Boolean(limitedNote && !actionIssue)
          const limitsExpanded = Boolean(limitsOpen[ext.id])
          const rowTitle = info?.issue ? `${name} — ${info.issue}` : `${name} · ${clickHint}`
          const rowTitleWithLimits = showLimits
            ? `${rowTitle} — limited: ${describeLimitedApis(limitedApis)}`
            : rowTitle
          return (
            <div
              key={ext.id}
              data-extension-row={ext.id}
              data-extension-loaded={info ? (loaded ? 'true' : 'false') : 'unknown'}
              data-extension-pinned={pinned ? 'true' : 'false'}
              data-extension-issue={actionIssue ? 'true' : undefined}
              data-extension-limited={limitedApis.length ? 'true' : undefined}
              data-extension-enabled={rowEnabled ? 'true' : 'false'}
              data-extension-load-error={loadError ? 'true' : undefined}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                openMenu(ext)
              }}
            >
              <div className="flex items-center gap-0.5 pl-3 pr-1.5 py-[5px] hover:bg-white/[0.035] transition-colors duration-150 motion-reduce:transition-none">
              <button
                type="button"
                data-extension-open={ext.id}
                disabled={!info || busy || toggling || off}
                title={rowTitleWithLimits}
                onClick={() => openExtension(ext)}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left py-[2px] disabled:opacity-60"
              >
                <span className="w-5 h-5 rounded-md border border-white/10 bg-white/[0.04] flex items-center justify-center overflow-hidden shrink-0 text-zinc-200">
                  {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <ExtIcon ext={ext} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="text-[11.5px] font-medium text-zinc-100 leading-5 truncate">
                      {name}
                    </span>
                    {badge ? (
                      <span
                        data-extension-badge={ext.id}
                        title={badge.title}
                        style={badge.style}
                        className={`text-[9px] font-mono px-1 rounded border shrink-0 leading-[14px] ${badge.tone}`}
                      >
                        {badge.text}
                      </span>
                    ) : failedInfo ? (
                      <span
                        data-extension-badge={ext.id}
                        title="The extension host returned null for this ID. Try reopening this Space or Manage extensions."
                        className="text-[9px] font-mono px-1 rounded border shrink-0 leading-[14px] border-rose-400/30 bg-rose-500/10 text-rose-200"
                      >
                        no info
                      </span>
                    ) : (
                      version && (
                        <span className="text-[9.5px] font-mono tabular-nums text-zinc-500 shrink-0">
                          v{version}
                        </span>
                      )
                    )}
                    {actionBadge && (
                      <span
                        data-extension-action-badge={ext.id}
                        title={actionTitle || actionBadge.text}
                        style={{ backgroundColor: actionBadge.backgroundColor, color: actionBadge.color }}
                        className="max-w-[92px] truncate rounded px-1 text-[9px] font-semibold leading-[14px] shrink-0"
                      >
                        {actionBadge.text}
                      </span>
                    )}
                  </span>
                  {actionTitle && (
                    <span
                      data-extension-action-title={ext.id}
                      title={actionTitle}
                      className="block text-[9.5px] leading-[13px] text-zinc-400 truncate"
                    >
                      {actionTitle}
                    </span>
                  )}
                  {actionIssue && (
                    <span
                      data-extension-issue-text={ext.id}
                      title={actionIssue}
                      className="block text-[9.5px] leading-[13px] text-amber-200/75 truncate"
                    >
                      {shortIssue(actionIssue)}
                    </span>
                  )}
                  {loadError && (
                    <span
                      data-extension-load-error-text={ext.id}
                      role="alert"
                      title={loadError}
                      className="block text-[9.5px] leading-[13px] text-rose-300/90 break-words"
                    >
                      Could not load: {loadError}
                    </span>
                  )}
                </span>
              </button>
              <ExtToggle
                size="sm"
                label={rowEnabled ? `Disable ${name}` : `Enable ${name}`}
                checked={rowEnabled}
                loading={toggling}
                disabled={Boolean(togglingId) && !toggling}
                error={toggleError}
                onChange={() => toggleExtension(ext, !rowEnabled)}
              />
              <button
                type="button"
                data-extension-options={ext.id}
                disabled={!hasOptions}
                aria-label={`${name} options`}
                title={
                  hasOptions
                    ? `Open ${name} options`
                    : info?.optionsUrl
                      ? `Options cannot open: ${name} is not loaded in ${spaceName}`
                      : `${name} has no options page`
                }
                onClick={() => openOptions(ext)}
                className="w-6 h-6 rounded-md flex items-center justify-center shrink-0 text-zinc-500 hover:text-zinc-100 hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-500 transition-colors duration-150 motion-reduce:transition-none"
              >
                <SlidersHorizontal className="w-3 h-3" />
              </button>
              <button
                type="button"
                data-pin-extension={ext.id}
                disabled={off}
                aria-pressed={pinned}
                aria-label={pinned ? `Unpin ${name} from the top bar` : `Pin ${name} to the top bar`}
                title={
                  pinned
                    ? `Unpin from the top bar (${spaceName})`
                    : `Pin to the top bar (${spaceName})`
                }
                onClick={() => togglePin(ext)}
                className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 border disabled:opacity-30 disabled:cursor-not-allowed transition-colors duration-150 motion-reduce:transition-none ${
                  pinned
                    ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/25'
                    : 'border-transparent text-zinc-500 hover:text-zinc-100 hover:bg-white/10'
                }`}
              >
                <Pin className={`w-3 h-3 ${pinned ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                data-extension-manage-row={ext.id}
                aria-haspopup="menu"
                aria-label={`Manage ${name}`}
                title={`Manage ${name} — Open, Options, Pin/Unpin, Manage extensions`}
                onClick={() => openMenu(ext)}
                className="w-6 h-6 rounded-md flex items-center justify-center shrink-0 text-zinc-500 hover:text-zinc-100 hover:bg-white/10 transition-colors duration-150 motion-reduce:transition-none"
              >
                <Ellipsis className="w-3.5 h-3.5" />
              </button>
              </div>
              {showLimits && (
                <div className="px-3.5 pb-2 text-[9.5px] leading-[13px] text-amber-200/75">
                  <div className="flex items-start gap-2">
                    <span
                      data-extension-limits-text={ext.id}
                      title={limitedNote}
                      className="flex-1 min-w-0 whitespace-normal break-words"
                    >
                      Limited in Lenore: {describeLimitedApis(limitedApis)}
                    </span>
                    <button
                      type="button"
                      data-extension-limits-toggle={ext.id}
                      aria-expanded={limitsExpanded}
                      aria-controls={`extension-limits-details-${ext.id}`}
                      aria-label={`${limitsExpanded ? 'Hide' : 'Show'} limited API details for ${name}`}
                      onClick={() => toggleLimits(ext.id)}
                      className="shrink-0 rounded px-1.5 py-0.5 border border-amber-300/25 bg-amber-500/10 text-amber-100 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70"
                    >
                      {limitsExpanded ? 'Hide details' : 'Details'}
                    </button>
                  </div>
                  <div
                    id={`extension-limits-details-${ext.id}`}
                    data-extension-limits-details={ext.id}
                    hidden={!limitsExpanded}
                    className="mt-1 space-y-0.5"
                  >
                    {limitedNote && (
                      <div className="whitespace-normal break-words" data-extension-limits-full={ext.id}>
                        {limitedNote}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
        {infosLoading && (
          <div className="px-3.5 pt-1 pb-0.5 text-[10px] text-zinc-500 flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin" /> Checking loaded actions…
          </div>
        )}
      </div>
    )
  }

  const issueNote =
    'Extensions run in the active Space’s session. Clicking an extension opens its popup, runs its toolbar action when no popup is declared (falling back to its options page), or explains why nothing can run.'

  return (
    <div
      ref={rootRef}
      data-extensions-menu-popup
      data-extension-space={spaceId}
      data-extension-ephemeral={ephemeral ? 'true' : 'false'}
      data-extension-installed={extKey}
      data-extension-unresolved={unresolved.length}
      data-extension-rows-source={rowsSource}
      data-extension-ipc-count={ipcRows ? ipcRows.length : -1}
      data-extension-row-count={extList.length}
      style={{ ...(accent.cssVars as React.CSSProperties), width: 320, maxWidth: '100vw', height: '100vh' }}
      className="relative select-none flex flex-col overflow-hidden text-zinc-100 antialiased"
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(120% 70% at 12% 0%, color-mix(in srgb, var(--accent, #34d399) 14%, rgba(255,255,255,0.06)) 0%, transparent 60%), linear-gradient(180deg, var(--surface-panel-raised, #1a1a22) 0%, var(--surface-panel, #131319) 100%)'
        }}
      />
      {/* Header: puzzle tile + title + loaded/pinned counts */}
      <div
        data-extensions-menu-header
        className="relative flex-none flex items-center gap-2.5 px-3.5 pt-3 pb-2"
      >
        <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border border-white/10 bg-white/[0.06] text-zinc-200">
          <Puzzle className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold text-zinc-50 leading-[18px]">Extensions</div>
          <div className="text-[10px] text-zinc-400 leading-4 truncate">
            {activeSpace ? `${activeSpace.emoji} ${activeSpace.name}` : 'Space'}
            <span className="text-zinc-600"> · </span>
            <span data-extension-count-label className="font-mono tabular-nums">
              {countLabel}
            </span>
            {orphanPins.length > 0 && (
              <>
                <span className="text-zinc-600"> · </span>
                <span className="text-amber-300/90 font-mono tabular-nums">
                  {orphanPins.length} missing
                </span>
              </>
            )}
          </div>
        </div>
        <span
          data-extension-pinned-count={pinnedCount}
          title={`${pinnedCount} pinned to the top bar in ${spaceName}`}
          className="shrink-0 inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-[9.5px] font-mono tabular-nums text-zinc-300"
        >
          <Pin className="w-2.5 h-2.5" /> {pinnedCount}
        </span>
      </div>

      {/* Rows: the only scrolling region. flex 1 1 0 + min-h-0 inside a 100vh
          flex column, so it takes every pixel the header and footer leave and
          scrolls instead of collapsing or pushing the footer out. */}
      <div
        ref={bodyRef}
        data-extensions-menu-body
        className="relative flex-1 min-h-0 overflow-y-auto"
        style={{ flex: '1 1 0%', minHeight: 0, display: 'flex', flexDirection: 'column' }}
      >
        {listBody}
      </div>

      {/* Footer: ephemeral note + Manage extensions */}
      <div
        data-extensions-menu-footer
        className="relative flex-none border-t border-white/[0.06] px-3.5 py-2 flex items-center justify-between gap-2"
      >
        {ephemeral ? (
          <div
            data-extension-ephemeral-note
            title="This is an ephemeral Space: its session is wiped when you leave, so extension state (logins, download lists, settings) resets on the next visit. Popups close when you switch Space."
            className="flex items-center gap-1.5 text-[10px] text-amber-100/80 min-w-0"
          >
            <Timer className="w-3 h-3 shrink-0" />
            <span className="truncate">Ephemeral Space · state resets on exit</span>
          </div>
        ) : (
          <span
            className="text-[10px] text-zinc-500 min-w-0 truncate"
            title="Pins are saved per Space; the extension itself is loaded in every Space."
          >
            Pins apply to this Space
          </span>
        )}
        <button
          type="button"
          data-extension-manage
          title={issueNote}
          onClick={manageExtensions}
          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-medium text-zinc-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] transition-colors duration-150 motion-reduce:transition-none"
        >
          <Settings2 className="w-3 h-3" /> Manage extensions
        </button>
      </div>
    </div>
  )
}
