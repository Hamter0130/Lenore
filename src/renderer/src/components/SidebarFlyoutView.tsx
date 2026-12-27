import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AppSnapshot, DockedSidebarFlyoutState, SettingsTab } from '../../../shared/types'
import { parseThemeColor } from '../themeAccent'
import { themeWithWallpaper } from '../../../shared/themes'
import { FtSpacePopover } from './FtSpacePopover'
import { useJournalSkin } from '../uiSkin'

/**
 * Docked Futuristic rail flyout renderer (loaded in a small transparent
 * WebContentsView above the native page view). Mirrors the popover & tooltip
 * the floating overlay draws inside itself, so the collapsed rail behaves the
 * same in both sidebar placements. Main pushes the flyout state and this view
 * reports its natural content size so the view can hug the pill / card.
 */
export const SidebarFlyoutView: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  const [state, setState] = useState<DockedSidebarFlyoutState | null>(null)
  // Notebook / Field Journal UI (experimental): purely visual root attribute.
  useJournalSkin(snapshot?.settings.experimentalJournalUi === true)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    let gotBroadcast = false
    const unsub = window.lenore.onSnapshot((next) => {
      gotBroadcast = true
      if (!cancelled) setSnapshot(next)
    })
    void window.lenore.getSnapshot().then((initial) => {
      if (!cancelled && !gotBroadcast) setSnapshot(initial)
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  useEffect(() => window.lenore.onDockedSidebarFlyout((next) => setState(next)), [])

  const kind = state?.kind ?? null

  // Report the natural content size so main sizes the popup view to it.
  useEffect(() => {
    const el = rootRef.current
    if (!el || !kind) return
    let lastKey = ''
    const report = (): void => {
      const width = Math.ceil(el.offsetWidth)
      const height = Math.ceil(el.offsetHeight)
      if (width <= 0 || height <= 0) return
      const key = `${kind}:${width}x${height}`
      if (key === lastKey) return
      lastKey = key
      window.lenore.setDockedSidebarFlyoutSize({ kind, width, height })
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    window.addEventListener('load', report)
    return () => {
      ro.disconnect()
      window.removeEventListener('load', report)
    }
  }, [kind])

  const dismiss = (which?: 'tooltip' | 'popover'): void => {
    window.lenore.dismissDockedSidebarFlyout(which)
  }

  // Escape closes an open popover (tooltips are non-interactive).
  useEffect(() => {
    if (kind !== 'popover') return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') dismiss('popover')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [kind])

  const activeSpace = useMemo(() => {
    if (!snapshot) return null
    return snapshot.spaces.find((s) => s.id === snapshot.activeSpaceId) || snapshot.spaces[0] || null
  }, [snapshot])

  if (state?.kind === 'tooltip') {
    return (
      <div
        ref={rootRef}
        data-ft-flyout-view
        data-ft-flyout-kind="tooltip"
        className="ft-flyout-root ft-flyout-root--tip"
      >
        <div
          data-ft-tooltip
          role="tooltip"
          className="ft-tooltip ft-tooltip-view flex items-center gap-2 whitespace-nowrap"
        >
          <span className="ft-tooltip-label">{state.label}</span>
          {state.badge && <span className="ft-tooltip-badge">{state.badge}</span>}
          {state.shortcut && <kbd className="ft-tooltip-kbd font-mono">{state.shortcut}</kbd>}
        </div>
      </div>
    )
  }

  if (state?.kind === 'popover' && snapshot && activeSpace) {
    // Accent follows the drawn theme (wallpaper palette when one is set).
    const drawnTheme = themeWithWallpaper(
      activeSpace.theme,
      snapshot.settings.homeWallpaper ?? null
    )
    const accentRaw = drawnTheme.accent || activeSpace.theme.accent || '#7c75ff'
    const rgb = parseThemeColor(accentRaw)
    const accentColor = rgb ? `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})` : accentRaw
    const send = (action: string, payload?: { tab?: string }): void => {
      window.lenore.floatingSidebarAction(action, payload)
    }
    return (
      <div
        ref={rootRef}
        data-ft-flyout-view
        data-ft-flyout-kind="popover"
        className="ft-flyout-root ft-flyout-root--pop"
        style={{ width: state.width + 24 }}
      >
        <FtSpacePopover
          snapshot={snapshot}
          activeSpace={activeSpace}
          isLightBg={state.light}
          accentRaw={accentRaw}
          accentColor={accentColor}
          placement="fill"
          onClose={() => dismiss('popover')}
          onOpenSettings={(tab?: SettingsTab) => {
            dismiss('popover')
            send('settings', { tab })
          }}
          onOpenThemeStudio={() => {
            dismiss('popover')
            send('theme-studio')
          }}
          onCreateSpace={() => {
            dismiss('popover')
            send('create-space')
          }}
          onOpenPasswords={() => {
            dismiss('popover')
            send('passwords')
          }}
        />
      </div>
    )
  }

  return <div ref={rootRef} style={{ background: 'transparent' }} />
}
