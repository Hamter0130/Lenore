import React, { useState } from 'react'
import { Check, KeyRound, Keyboard, Moon, Pencil, Plus, Settings, Sparkles, Sun } from 'lucide-react'
import type { AppSnapshot, SettingsTab, Space } from '../../../shared/types'
import { FUTURISTIC_SIDEBAR_WIDTH, SIDEBAR_COLLAPSED_WIDTH } from '../../../shared/sidebarStyle'
import { parseThemeColor } from '../themeAccent'
import { SpaceEditForm } from './SpaceEditPopover'
import { formatShortcutForPlatform } from '../../../shared/platformStyle'
import { usePlatformStyle } from '../platformStyleContext'

export type FtPopoverPlacement =
  /** Inside the expanded 260px panel, anchored to the footer card. */
  | 'panel'
  /** Collapsed rail inside the floating overlay view: flies out to the right. */
  | 'rail'
  /** Collapsed rail in docked mode: rendered in its own popup view, fills it edge to edge. */
  | 'fill'

interface FtSpacePopoverProps {
  snapshot: AppSnapshot
  activeSpace: Space
  isLightBg: boolean
  accentRaw: string
  accentColor: string
  placement: FtPopoverPlacement
  /** Distance from the bottom of the window (panel & rail placements). */
  bottom?: number
  popoverRef?: React.RefObject<HTMLDivElement | null>
  /** Close the popover (callers own the open state). */
  onClose: () => void
  onOpenSettings: (tab?: SettingsTab) => void
  onOpenThemeStudio: () => void
  onCreateSpace: () => void
  onOpenPasswords: () => void
}

function hexToRgba(color: string, alpha: number): string {
  const rgb = parseThemeColor(color)
  if (!rgb) return `rgba(124, 117, 255, ${alpha})`
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`
}

/**
 * Futuristic sidebar footer popover: Switch Space, New Space, Shortcuts,
 * Dark/Light toggle, Settings and Theme Studio. Shared by the three places it
 * can appear: the expanded panel, the floating overlay's collapsed rail, and
 * the docked rail's popup view (which paints above the native page view).
 */
export const FtSpacePopover: React.FC<FtSpacePopoverProps> = ({
  snapshot,
  activeSpace,
  isLightBg,
  accentRaw,
  accentColor,
  placement,
  bottom = 64,
  popoverRef,
  onClose,
  onOpenSettings,
  onOpenThemeStudio,
  onCreateSpace,
  onOpenPasswords
}) => {
  const platformStyle = usePlatformStyle()
  const positionStyle: React.CSSProperties =
    placement === 'fill'
      ? {}
      : placement === 'rail'
        ? // Collapsed rail: fly out to the right of the 56px rail, anchored to
          // the bottom (portaled inside the overlay view so the outer panel
          // clip can never cut it off).
          {
            left: SIDEBAR_COLLAPSED_WIDTH + 20,
            bottom,
            width: FUTURISTIC_SIDEBAR_WIDTH - 24
          }
        : { left: 8, right: 8, bottom }

  const placementClass =
    placement === 'fill'
      ? 'ft-popover-fill relative w-full'
      : placement === 'rail'
        ? 'ft-popover-portal fixed z-[85]'
        : 'absolute z-30'

  // Inline profile editor: swapped in place of the menu list so it works in
  // every placement (including the docked rail's separate flyout view, where
  // a document-level portal would be clipped). Left-clicking a row switches to
  // that Space (and closes the menu); right-clicking a row, or the pencil on
  // any row, opens the editor.
  const [editingId, setEditingId] = useState<string | null>(null)
  const editingSpace = editingId
    ? snapshot.spaces.find((sp) => sp.id === editingId) || null
    : null

  return (
    <div
      ref={popoverRef}
      data-ft-popover
      data-ft-placement={placement}
      data-ft-portaled={placement === 'rail' ? 'true' : 'false'}
      data-surface-light={isLightBg ? 'true' : 'false'}
      role="menu"
      aria-label="Space menu"
      className={`ft-popover lenore-surface p-1.5 ${placementClass}`}
      style={
        {
          ...positionStyle,
          '--ft-accent': accentColor,
          '--ft-accent-soft': hexToRgba(accentRaw, 0.24),
          '--ft-accent-line': hexToRgba(accentRaw, 0.6)
        } as unknown as React.CSSProperties
      }
      onMouseDown={(e) => e.stopPropagation()}
    >
      {editingSpace ? (
        <div data-ft-space-editor={editingSpace.id} className="px-1 pb-0.5 pt-1">
          <SpaceEditForm
            key={editingSpace.id}
            space={editingSpace}
            isCurrent={editingSpace.id === activeSpace.id}
            accentColor={accentColor}
            inline
            onSwitch={() => {
              onClose()
              void window.lenore.switchSpace(editingSpace.id)
            }}
            onDone={() => setEditingId(null)}
          />
        </div>
      ) : (
        <>
      <div className="ft-popover-label px-2 pb-1 pt-1 font-mono text-[9px] font-semibold uppercase tracking-[0.16em]">
        Switch Space
      </div>
      <div className="space-y-0.5">
        {snapshot.spaces.map((sp) => {
          const isCurrent = sp.id === activeSpace.id
          return (
            <div key={sp.id} className="flex items-center gap-0.5">
              <button
                type="button"
                role="menuitem"
                data-ft-space={sp.id}
                onClick={() => {
                  onClose()
                  if (!isCurrent) void window.lenore.switchSpace(sp.id)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setEditingId(sp.id)
                }}
                title={
                  isCurrent
                    ? `${sp.name} — current Space (right-click to edit name & icon)`
                    : `${sp.name} — click to switch, right-click to edit name & icon`
                }
                className="ft-popover-item flex min-w-0 flex-1 items-center gap-2 rounded-[9px] px-2 py-[6px] text-left text-[12px] transition-colors"
              >
                <span className="text-[14px] leading-none">{sp.emoji}</span>
                <span className="min-w-0 flex-1 truncate">{sp.name}</span>
                {isCurrent && <Check className="h-3 w-3 shrink-0" style={{ color: accentColor }} />}
              </button>
              <button
                type="button"
                data-ft-space-edit={sp.id}
                onClick={() => setEditingId(sp.id)}
                title={`Edit ${sp.name} profile — name & icon`}
                aria-label={`Edit ${sp.name} profile name and icon`}
                className="ft-popover-item flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] transition-colors"
              >
                <Pencil className="h-3 w-3 opacity-75" />
              </button>
            </div>
          )
        })}
        <button
          type="button"
          role="menuitem"
          data-ft-space-new
          onClick={() => {
            onClose()
            onCreateSpace()
          }}
          className="ft-popover-item flex w-full items-center gap-2 rounded-[9px] px-2 py-[6px] text-left text-[12px] transition-colors"
        >
          <Plus className="h-3.5 w-3.5 shrink-0 opacity-75" />
          <span>New Space</span>
        </button>
      </div>

      <div className="ft-popover-sep my-1.5 h-px" aria-hidden />

      <button
        type="button"
        role="menuitem"
        data-ft-pop-shortcuts
        onClick={() => {
          onClose()
          onOpenSettings('about')
        }}
        className="ft-popover-item flex w-full items-center gap-2 rounded-[9px] px-2 py-[6px] text-left text-[12px] transition-colors"
      >
        <Keyboard className="h-3.5 w-3.5 shrink-0 opacity-80" />
        <span className="flex-1">Shortcuts</span>
        <kbd className="ft-kbd font-mono text-[9px]">
          {formatShortcutForPlatform('Ctrl+T', platformStyle)}
        </kbd>
      </button>

      <div
        role="menuitemcheckbox"
        aria-checked={isLightBg}
        data-ft-pop-theme
        onClick={() => {
          const theme = activeSpace.theme
          window.lenore.updateSpace(activeSpace.id, {
            theme: {
              ...theme,
              contrast: isLightBg ? 'light' : 'dark',
              toneMode: isLightBg ? 'dark' : 'light'
            }
          })
        }}
        className="ft-popover-item flex cursor-pointer items-center gap-2 rounded-[9px] px-2 py-[6px] text-left text-[12px] transition-colors"
      >
        {isLightBg ? (
          <Moon className="h-3.5 w-3.5 shrink-0 opacity-80" />
        ) : (
          <Sun className="h-3.5 w-3.5 shrink-0 opacity-80" />
        )}
        <span className="flex-1">{isLightBg ? 'Dark mode' : 'Light mode'}</span>
        <span className={`ft-switch ${isLightBg ? 'ft-switch-on' : ''}`} aria-hidden>
          <span className="ft-switch-knob" />
        </span>
      </div>

      <button
        type="button"
        role="menuitem"
        data-ft-pop-passwords
        onClick={() => {
          onClose()
          onOpenPasswords()
        }}
        className="ft-popover-item flex w-full items-center gap-2 rounded-[9px] px-2 py-[6px] text-left text-[12px] transition-colors"
      >
        <KeyRound className="h-3.5 w-3.5 shrink-0 opacity-80" />
        <span className="flex-1">Passwords</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-ft-pop-settings
        onClick={() => {
          onClose()
          onOpenSettings('general')
        }}
        className="ft-popover-item flex w-full items-center gap-2 rounded-[9px] px-2 py-[6px] text-left text-[12px] transition-colors"
      >
        <Settings className="h-3.5 w-3.5 shrink-0 opacity-80" />
        <span className="flex-1">Settings</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-ft-pop-theme-studio
        onClick={() => {
          onClose()
          onOpenThemeStudio()
        }}
        className="ft-popover-item flex w-full items-center gap-2 rounded-[9px] px-2 py-[6px] text-left text-[12px] transition-colors"
      >
        <Sparkles className="h-3.5 w-3.5 shrink-0 opacity-80" />
        <span className="flex-1">Theme Studio</span>
      </button>
        </>
      )}
    </div>
  )
}
