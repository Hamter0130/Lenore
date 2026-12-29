import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRightLeft, X } from 'lucide-react'
import type { Space } from '../../../shared/types'
import { parseThemeColor } from '../themeAccent'

/** Quick-pick icons offered in the profile editor (and the New Space sheet). */
export const SPACE_ICON_CHOICES = [
  '🌿',
  '💼',
  '📚',
  '🎨',
  '🚀',
  '🎮',
  '🧪',
  '🎧',
  '✨',
  '🏠',
  '💰',
  '📈',
  '🛒',
  '🧠',
  '🛠️',
  '🌙',
  '🔥',
  '💜'
]

/**
 * First user-perceived character of a string (keeps emoji sequences such as
 * flags, skin tones and ZWJ families in one piece).
 */
export function firstGrapheme(text: string, fallback = ''): string {
  const trimmed = text.trim()
  if (!trimmed) return fallback
  const Segmenter = (
    Intl as unknown as {
      Segmenter?: new (
        locales?: string,
        opts?: { granularity: 'grapheme' }
      ) => { segment(input: string): Iterable<{ segment: string }> }
    }
  ).Segmenter
  if (Segmenter) {
    try {
      for (const part of new Segmenter(undefined, { granularity: 'grapheme' }).segment(trimmed)) {
        return part.segment
      }
    } catch {
      /* fall through to code points */
    }
  }
  return Array.from(trimmed)[0] || fallback
}

/** Anchor rectangle captured from the chip that was left-clicked. */
export interface SpaceEditorAnchor {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

/**
 * Visible shell region the floating editor must stay inside. In docked mode
 * the native page view covers every pixel to the right of the sidebar, so a
 * document-level portal that spills past the sidebar is painted underneath it.
 */
export interface SpaceEditorBounds {
  left: number
  top: number
  right: number
  bottom: number
}

export function anchorFromRect(rect: DOMRect | DOMRectReadOnly): SpaceEditorAnchor {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height
  }
}

interface SpaceEditFormProps {
  space: Space
  isCurrent: boolean
  /** Accent used for the switch row / preview ring (falls back to `--ft-accent`). */
  accentColor?: string
  /** Provided by popover callers; omitted when the editor lives inside a menu. */
  onSwitch?: () => void
  /** Called after Save or Cancel (or the header close button). */
  onDone: () => void
  /** Render a compact header (used inline inside the futuristic Space menu). */
  inline?: boolean
}

/**
 * Name + icon editor for a single profile (Space). Shared by the floating
 * editor popover and the futuristic sidebar's Space menu, and coloured through
 * the `--ft-*` tokens so it follows both the dark card and light surfaces.
 */
export const SpaceEditForm: React.FC<SpaceEditFormProps> = ({
  space,
  isCurrent,
  accentColor,
  onSwitch,
  onDone,
  inline = false
}) => {
  const [name, setName] = useState(space.name)
  const [emoji, setEmoji] = useState(space.emoji || '🌿')
  const [custom, setCustom] = useState(
    SPACE_ICON_CHOICES.includes(space.emoji) ? '' : space.emoji || ''
  )
  const nameRef = useRef<HTMLInputElement>(null)

  // Re-seed the drafts when the editor is pointed at a different profile and
  // put the caret in the name field with the text selected.
  useEffect(() => {
    setName(space.name)
    setEmoji(space.emoji || '🌿')
    setCustom(SPACE_ICON_CHOICES.includes(space.emoji) ? '' : space.emoji || '')
    const focusName = (): void => {
      const el = nameRef.current
      if (!el) return
      el.focus()
      el.select()
    }
    focusName()
    // The floating card starts hidden until it has been positioned (first
    // layout effect), and a hidden element cannot take focus — retry on the
    // next frame once it is visible.
    const raf = window.requestAnimationFrame(focusName)
    return () => window.cancelAnimationFrame(raf)
  }, [space.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const trimmed = name.trim()
  const canSave = trimmed.length > 0
  const dirty = trimmed !== space.name || emoji !== space.emoji

  const pickEmoji = (em: string): void => {
    setEmoji(em)
    setCustom('')
  }

  const save = (): void => {
    if (!canSave) return
    const patch: { name?: string; emoji?: string } = {}
    if (trimmed !== space.name) patch.name = trimmed
    if (emoji !== space.emoji) patch.emoji = emoji
    if (patch.name !== undefined || patch.emoji !== undefined) {
      void window.lenore.updateSpace(space.id, patch)
    }
    onDone()
  }

  const rgb = accentColor ? parseThemeColor(accentColor) : null
  const accentVars = rgb
    ? ({ '--space-editor-accent': `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})` } as React.CSSProperties)
    : undefined

  return (
    <div
      className="space-editor-form"
      data-space-editor-form={space.id}
      style={accentVars}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          // Inline in the futuristic Space menu, let Escape bubble so the menu
          // itself closes; in the floating card it simply cancels the editor.
          if (inline) return
          e.preventDefault()
          e.stopPropagation()
          onDone()
          return
        }
        // Enter saves from the text fields; on a focused button (icon tile,
        // Cancel, Switch…) Enter keeps its normal "press the button" meaning.
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
          e.preventDefault()
          e.stopPropagation()
          if (!e.nativeEvent.isComposing) save()
        }
      }}
    >
      <div className="space-editor-head">
        <div className="min-w-0">
          <div className="space-editor-title">{inline ? 'Edit profile' : 'Edit profile'}</div>
          <div className="space-editor-sub truncate">
            {isCurrent ? 'Name and icon for this profile' : space.name}
          </div>
        </div>
        <button
          type="button"
          className="space-editor-close"
          data-space-editor-close
          onClick={onDone}
          title="Close"
          aria-label="Close profile editor"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {!isCurrent && onSwitch && (
        <button
          type="button"
          className="space-editor-switch"
          data-space-editor-switch
          onClick={() => {
            onDone()
            onSwitch()
          }}
        >
          <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" />
          <span className="space-editor-switch-text">Switch to {space.name}</span>
        </button>
      )}

      <div className="space-editor-preview" aria-hidden>
        <span className="space-editor-preview-icon">{emoji}</span>
        <span className="space-editor-preview-name">{trimmed || 'Profile name'}</span>
      </div>

      <label className="space-editor-field">
        <span className="space-editor-label">Name</span>
        <input
          ref={nameRef}
          className="space-editor-input"
          data-space-editor-name
          value={name}
          maxLength={40}
          spellCheck={false}
          autoComplete="off"
          placeholder="Profile name"
          onChange={(e) => setName(e.target.value)}
        />
      </label>

      <div className="space-editor-field">
        <span className="space-editor-label">
          <span>Icon</span>
          <span className="space-editor-label-hint">pick or type an emoji</span>
        </span>
        <div className="space-editor-grid" role="group" aria-label="Profile icon">
          {SPACE_ICON_CHOICES.map((em) => (
            <button
              key={em}
              type="button"
              data-space-editor-emoji={em}
              data-active={emoji === em}
              aria-pressed={emoji === em}
              className="space-editor-tile"
              onClick={() => pickEmoji(em)}
              title={em}
            >
              {em}
            </button>
          ))}
        </div>
        <input
          className="space-editor-input space-editor-custom"
          data-space-editor-custom
          value={custom}
          maxLength={8}
          spellCheck={false}
          autoComplete="off"
          placeholder="Custom emoji…"
          onChange={(e) => {
            const value = e.target.value
            setCustom(value)
            const first = firstGrapheme(value)
            if (first) setEmoji(first)
          }}
        />
      </div>

      <div className="space-editor-actions">
        <button
          type="button"
          className="space-editor-btn"
          data-space-editor-cancel
          onClick={onDone}
        >
          Cancel
        </button>
        <button
          type="button"
          className="space-editor-btn space-editor-save"
          data-space-editor-save
          disabled={!canSave}
          onClick={save}
        >
          Save
        </button>
      </div>
      {dirty && <span className="sr-only">Unsaved changes</span>}
    </div>
  )
}

interface SpaceEditPopoverProps {
  space: Space
  isCurrent: boolean
  anchor: SpaceEditorAnchor
  /**
   * Optional visible shell container (the expanded sidebar). When supplied,
   * the card is sized and clamped to this rectangle instead of the whole
   * window so native page views can never cover part of the editor.
   */
  bounds?: SpaceEditorBounds
  /** Raw accent colour of the active profile, e.g. `#8b5cf6`. */
  accent?: string
  onSwitch: () => void
  onClose: () => void
}

const CARD_WIDTH = 296

/**
 * Floating profile editor opened by left-clicking a Space chip. Rendered in a
 * portal at `z-[120]` so the sliding sidebar / top bar never clip it; closes
 * on outside pointer-down, Escape, resize, or after Save/Cancel.
 */
export const SpaceEditPopover: React.FC<SpaceEditPopoverProps> = ({
  space,
  isCurrent,
  anchor,
  bounds,
  accent,
  onSwitch,
  onClose
}) => {
  const cardRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{
    left: number
    top: number
    width: number
    maxHeight: number
  } | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    const margin = 8
    const reposition = (): void => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      // Stay inside the sidebar (minus a small inset) when the caller provides
      // one; otherwise use the whole viewport as before.
      const minLeft = bounds ? Math.max(margin, bounds.left + margin) : margin
      const maxRight = bounds ? Math.min(vw - margin, bounds.right - margin) : vw - margin
      const minTop = bounds ? Math.max(margin, bounds.top + margin) : margin
      const maxBottom = bounds ? Math.min(vh - margin, bounds.bottom - margin) : vh - margin
      const width = Math.max(1, Math.min(CARD_WIDTH, maxRight - minLeft))
      const maxHeight = Math.max(1, maxBottom - minTop)
      // Scrolling is capped by maxHeight, so offsetHeight is the visible card
      // height even when the content is taller than the viewport.
      const height = cardRef.current?.offsetHeight ?? 360
      let left: number
      if (anchor.right <= 108) left = anchor.right + 10
      else if (anchor.left >= vw - 108) left = anchor.left - width - 10
      else left = anchor.left + anchor.width / 2 - width / 2
      left = Math.max(minLeft, Math.min(left, maxRight - width))
      let top = anchor.bottom + 8
      if (top + height > maxBottom) {
        const above = anchor.top - height - margin
        top = above >= minTop ? above : Math.max(minTop, maxBottom - height)
      }
      setPos((prev) =>
        prev &&
        prev.left === left &&
        prev.top === top &&
        prev.width === width &&
        prev.maxHeight === maxHeight
          ? prev
          : { left, top, width, maxHeight }
      )
    }
    reposition()
    // A narrower card reflows the emoji grid onto more rows, which changes the
    // height used to decide whether the card fits below or above its anchor.
    const el = cardRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(reposition)
    observer.observe(el)
    return () => observer.disconnect()
  }, [
    anchor.left,
    anchor.top,
    anchor.right,
    anchor.bottom,
    anchor.width,
    anchor.height,
    bounds?.left,
    bounds?.top,
    bounds?.right,
    bounds?.bottom,
    space.id
  ])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
      }
    }
    const onDown = (e: PointerEvent): void => {
      const target = e.target as Element | null
      if (cardRef.current && target && cardRef.current.contains(target)) return
      // The chip that opened this card owns the toggle through its click handler.
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest(`[data-space-editor-trigger="${space.id}"]`)
      ) {
        return
      }
      onCloseRef.current()
    }
    const onResize = (): void => onCloseRef.current()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('resize', onResize)
    }
  }, [space.id])

  const parsed = accent ? parseThemeColor(accent) : null
  const accentRaw = parsed ? accent! : '#8b5cf6'
  const rgb = parsed || { r: 139, g: 92, b: 246 }

  const vars = {
    '--ft-ink': '#ffffff',
    '--ft-muted': 'rgba(255, 255, 255, 0.6)',
    '--ft-field': 'rgba(255, 255, 255, 0.08)',
    '--ft-field-border': 'rgba(255, 255, 255, 0.14)',
    '--ft-tile': 'rgba(255, 255, 255, 0.09)',
    '--ft-tile-hover': 'rgba(255, 255, 255, 0.16)',
    '--ft-row-hover': 'rgba(255, 255, 255, 0.09)',
    '--ft-accent': accentRaw,
    '--ft-accent-soft': `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.26)`,
    '--ft-accent-line': `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.65)`
  } as React.CSSProperties

  return createPortal(
    <div
      ref={cardRef}
      data-space-editor={space.id}
      data-space-editor-open="true"
      role="dialog"
      aria-label={`Edit profile ${space.name}`}
      className="space-editor-panel lenore-surface"
      style={{
        ...vars,
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        width: pos?.width ?? CARD_WIDTH,
        maxHeight: pos?.maxHeight,
        visibility: pos ? 'visible' : 'hidden'
      }}
    >
      <SpaceEditForm
        space={space}
        isCurrent={isCurrent}
        accentColor={accentRaw}
        onSwitch={onSwitch}
        onDone={onClose}
      />
    </div>,
    document.body
  )
}
