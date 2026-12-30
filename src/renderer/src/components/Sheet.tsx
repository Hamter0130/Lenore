import React, { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import {
  getReducedTransparencyActive,
  subscribeReducedTransparency
} from '../reducedTransparency'

/**
 * Shared floating glass sheet used by the Theme, Boosts Studio and Air
 * Traffic Control modals.
 *
 * The scrim carries the only backdrop blur (restrained 12px); the sheet itself
 * is a translucent tint on top of it, so opening a sheet stays cheap for the
 * compositor. When the OS asks for reduced transparency (or the compositor
 * cannot blur), the scrim drops its filter and the sheet falls back to an
 * opaque tint.
 */
interface SheetProps {
  /**
   * 'popover' ≈ 360px, 'sheet' ≈ 580px (Boosts Studio, Air Traffic Control),
   * 'studio' fills the window as the full-screen Lenore Theme Studio.
   */
  variant?: 'popover' | 'sheet' | 'studio'
  label: string
  onClose: () => void
  children: React.ReactNode
}

function prefersReducedGlass(): boolean {
  try {
    if (getReducedTransparencyActive()) return true
    const transparency = window.matchMedia('(prefers-reduced-transparency: reduce)').matches
    const blurSupported =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      (CSS.supports('backdrop-filter', 'blur(2px)') ||
        CSS.supports('-webkit-backdrop-filter', 'blur(2px)'))
    return transparency || !blurSupported
  } catch {
    return true
  }
}

export const Sheet: React.FC<SheetProps> = ({ variant = 'sheet', label, onClose, children }) => {
  const [reducedGlass, setReducedGlass] = useState(prefersReducedGlass)

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-transparency: reduce)')
    const onChange = () => setReducedGlass(prefersReducedGlass())
    query.addEventListener?.('change', onChange)
    const unsubscribe = subscribeReducedTransparency(onChange)
    onChange()
    return () => {
      query.removeEventListener?.('change', onChange)
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  return (
    <div
      className="lenore-sheet-scrim"
      data-variant={variant}
      data-reduced-glass={reducedGlass ? 'true' : 'false'}
      onMouseDown={(event) => {
        // Only a press that starts on the scrim itself closes the sheet, so
        // dragging a text selection out of an input never dismisses it.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={`lenore-sheet ${
          variant === 'popover'
            ? 'lenore-sheet--popover'
            : variant === 'studio'
              ? 'lenore-sheet--studio'
              : 'lenore-sheet--sheet'
        }`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

/** Compact single-line header: icon + title + inline subtitle, then actions + close. */
export const SheetHeader: React.FC<{
  icon?: React.ReactNode
  title: string
  subtitle?: string
  onClose: () => void
  actions?: React.ReactNode
}> = ({ icon, title, subtitle, onClose, actions }) => (
  <div className="lenore-sheet-head">
    <div className="flex min-w-0 items-center gap-2">
      {icon}
      <span className="lenore-sheet-title shrink-0">{title}</span>
      {subtitle && <span className="lenore-sheet-sub min-w-0">· {subtitle}</span>}
    </div>
    <div className="flex shrink-0 items-center gap-1">
      {actions}
      <button
        type="button"
        onClick={onClose}
        className="lenore-sheet-close"
        title="Close (Esc)"
        aria-label="Close"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  </div>
)
