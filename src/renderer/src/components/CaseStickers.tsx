import React, { useEffect, useRef, useState } from 'react'
import { Minus, Plus, RotateCcw, RotateCw, Sticker as StickerIcon, Trash2 } from 'lucide-react'
import type { CaseSticker } from '../../../shared/types'
import {
  CASE_LIMITS,
  CASE_STICKER_CREDIT_URL,
  caseStickerLabel
} from '../../../shared/caseFiles'
import { CASE_STICKER_ART, caseStickerUrl } from '../caseStickers'

/**
 * Decorative Case Files stickers.
 *
 * Stickers are pure set dressing: the layer sits BEHIND the evidence on both
 * surfaces (under the folder stack + calendar on the hub table, under strings
 * and cards on a board) and pans/zooms with the board world. The layer itself
 * never takes pointer events; only the stickers and the selected sticker's
 * small toolbar do, so card dragging, panning and zooming keep working
 * everywhere else.
 */

const SIZE_STEP = 16
const ROT_STEP = 15
const NUDGE = 8
const NUDGE_FAST = 24
const DRAG_THRESHOLD = 3

function clampCoord(v: number): number {
  const coord = CASE_LIMITS.stickerCoord
  return Math.max(-coord, Math.min(coord, Math.round(v)))
}

function clampSize(v: number): number {
  return Math.max(CASE_LIMITS.stickerMinSize, Math.min(CASE_LIMITS.stickerMaxSize, Math.round(v)))
}

/** Wraps an angle to [-180, 180]. */
function wrapRot(v: number): number {
  const wrapped = ((((v + 180) % 360) + 360) % 360) - 180
  return Math.round(wrapped * 10) / 10
}

// ---------------------------------------------------------------------------
// Sticker layer (table surface + board world surface)
// ---------------------------------------------------------------------------

interface StickerLayerProps {
  stickers: CaseSticker[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  onMove: (id: string, x: number, y: number) => void
  onResize: (id: string, size: number) => void
  onRotate: (id: string, rot: number) => void
  onRemove: (id: string) => void
  /**
   * Current board zoom. World-space layers pass `() => camRef.current.zoom`
   * so pointer deltas (screen px) convert to world px while dragging.
   */
  getZoom?: () => number
  className?: string
}

interface StickerDragState {
  id: string
  pointerId: number
  startX: number
  startY: number
  origX: number
  origY: number
  zoom: number
  moved: boolean
}

export const StickerLayer: React.FC<StickerLayerProps> = ({
  stickers,
  selectedId,
  onSelect,
  onMove,
  onResize,
  onRotate,
  onRemove,
  getZoom,
  className
}) => {
  // Live drag position (world/surface px) while a sticker is being dragged.
  const [draft, setDraft] = useState<{ id: string; x: number; y: number } | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const dragRef = useRef<StickerDragState | null>(null)
  const handlersRef = useRef({ onSelect, onMove, getZoom })
  handlersRef.current = { onSelect, onMove, getZoom }

  // Window-level listeners only exist while a drag is active, so they are
  // attached once per drag and always removed (including on unmount).
  useEffect(() => {
    if (!draggingId) return
    const onPointerMove = (ev: PointerEvent): void => {
      const d = dragRef.current
      if (!d || ev.pointerId !== d.pointerId) return
      const dx = ev.clientX - d.startX
      const dy = ev.clientY - d.startY
      if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      d.moved = true
      setDraft({ id: d.id, x: clampCoord(d.origX + dx / d.zoom), y: clampCoord(d.origY + dy / d.zoom) })
    }
    const finish = (ev: PointerEvent | null, canceled: boolean): void => {
      const d = dragRef.current
      if (!d) return
      if (ev && ev.pointerId !== d.pointerId) return
      dragRef.current = null
      setDraft(null)
      setDraggingId(null)
      if (!canceled && d.moved && ev) {
        const x = clampCoord(d.origX + (ev.clientX - d.startX) / d.zoom)
        const y = clampCoord(d.origY + (ev.clientY - d.startY) / d.zoom)
        if (x !== d.origX || y !== d.origY) handlersRef.current.onMove(d.id, x, y)
      }
    }
    const onPointerUp = (ev: PointerEvent): void => finish(ev, false)
    const onPointerCancel = (ev: PointerEvent): void => finish(ev, true)
    const onBlur = (): void => finish(null, true)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('blur', onBlur)
    }
  }, [draggingId])

  const handleStickerPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    sticker: CaseSticker
  ): void => {
    if (e.button !== 0) return
    // Never let the board start panning / the card handler run under a sticker.
    e.stopPropagation()
    try {
      e.currentTarget.focus({ preventScroll: true })
    } catch {
      e.currentTarget.focus()
    }
    const getZoom = handlersRef.current.getZoom
    const zoom = Math.max(0.1, getZoom ? getZoom() : 1)
    dragRef.current = {
      id: sticker.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: sticker.x,
      origY: sticker.y,
      zoom,
      moved: false
    }
    handlersRef.current.onSelect(sticker.id)
    setDraft({ id: sticker.id, x: sticker.x, y: sticker.y })
    setDraggingId(sticker.id)
  }

  const handleStickerKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    sticker: CaseSticker
  ): void => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      e.stopPropagation()
      onRemove(sticker.id)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onSelect(null)
      e.currentTarget.blur()
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      e.stopPropagation()
      onSelect(sticker.id)
      return
    }
    const step = e.shiftKey ? NUDGE_FAST : NUDGE
    let dx = 0
    let dy = 0
    if (e.key === 'ArrowLeft') dx = -step
    else if (e.key === 'ArrowRight') dx = step
    else if (e.key === 'ArrowUp') dy = -step
    else if (e.key === 'ArrowDown') dy = step
    else return
    e.preventDefault()
    e.stopPropagation()
    onMove(sticker.id, clampCoord(sticker.x + dx), clampCoord(sticker.y + dy))
  }

  const selected = selectedId ? stickers.find((s) => s.id === selectedId) ?? null : null
  const selectedPos = selected && draft && draft.id === selected.id ? draft : selected
  const selectedLabel = selected ? caseStickerLabel(selected.sticker) : ''

  return (
    <div
      className={`cf-stickers${className ? ` ${className}` : ''}`}
      role="group"
      aria-label="Decorative stickers"
    >
      {stickers.map((sticker) => {
        const url = caseStickerUrl(sticker.sticker)
        if (!url) return null
        const pos = draft && draft.id === sticker.id ? draft : sticker
        const isSelected = selectedId === sticker.id
        const isDragging = draggingId === sticker.id
        const label = caseStickerLabel(sticker.sticker)
        return (
          <div
            key={sticker.id}
            className={`cf-sticker${isSelected ? ' is-selected' : ''}${
              isDragging ? ' is-dragging' : ''
            }`}
            role="button"
            tabIndex={0}
            aria-pressed={isSelected}
            aria-label={`${label} sticker`}
            title={`${label} sticker — drag to move`}
            data-sticker-id={sticker.id}
            data-sticker={sticker.sticker}
            style={{
              left: `${pos.x}px`,
              top: `${pos.y}px`,
              width: `${sticker.size}px`,
              height: `${sticker.size}px`,
              transform: `rotate(${sticker.rot}deg)`
            }}
            onPointerDown={(e) => handleStickerPointerDown(e, sticker)}
            onKeyDown={(e) => handleStickerKeyDown(e, sticker)}
            onFocus={() => {
              if (selectedId !== sticker.id) onSelect(sticker.id)
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onSelect(sticker.id)
            }}
          >
            <img src={url} alt="" draggable={false} aria-hidden="true" />
          </div>
        )
      })}

      {selected && selectedPos && (
        <div
          className="cf-sticker-tools"
          role="toolbar"
          aria-label={`Sticker controls: ${selectedLabel}`}
          style={{
            left: `${selectedPos.x + selected.size / 2}px`,
            top: selectedPos.y < 56 ? `${selectedPos.y + selected.size + 10}px` : `${selectedPos.y - 10}px`,
            transform: selectedPos.y < 56 ? 'translate(-50%, 0)' : 'translate(-50%, -100%)'
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          <button
            type="button"
            className="cf-sticker-tool"
            title="Smaller"
            aria-label="Make sticker smaller"
            disabled={selected.size <= CASE_LIMITS.stickerMinSize}
            onClick={() => onResize(selected.id, clampSize(selected.size - SIZE_STEP))}
          >
            <Minus size={12} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="cf-sticker-tool"
            title="Larger"
            aria-label="Make sticker larger"
            disabled={selected.size >= CASE_LIMITS.stickerMaxSize}
            onClick={() => onResize(selected.id, clampSize(selected.size + SIZE_STEP))}
          >
            <Plus size={12} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="cf-sticker-tool"
            title="Rotate left"
            aria-label="Rotate sticker left"
            onClick={() => onRotate(selected.id, wrapRot(selected.rot - ROT_STEP))}
          >
            <RotateCcw size={12} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="cf-sticker-tool"
            title="Rotate right"
            aria-label="Rotate sticker right"
            onClick={() => onRotate(selected.id, wrapRot(selected.rot + ROT_STEP))}
          >
            <RotateCw size={12} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="cf-sticker-tool cf-sticker-tool--danger"
            title="Delete sticker"
            aria-label="Delete sticker"
            onClick={() => onRemove(selected.id)}
          >
            <Trash2 size={12} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sticker picker modal
// ---------------------------------------------------------------------------

interface StickerPickerProps {
  title: string
  /** Stickers already on the target surface and the per-surface cap. */
  count: number
  limit: number
  onPick: (stickerId: string) => void
  onClose: () => void
}

export const StickerPicker: React.FC<StickerPickerProps> = ({
  title,
  count,
  limit,
  onPick,
  onClose
}) => {
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  // Escape closes the picker (capture phase, scoped to the picker lifetime).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      closeRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const full = count >= limit

  const openCredit = (): void => {
    try {
      void window.lenore.createTab({ url: CASE_STICKER_CREDIT_URL, tier: 'today', activate: true })
    } catch {
      // Bridge unavailable: keep the picker open.
    }
  }

  return (
    <div
      className="cf-modal-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div
        className="cf-modal cf-modal--stickers"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cf-sticker-picker-title"
      >
        <h3 className="cf-modal-title" id="cf-sticker-picker-title">
          <StickerIcon size={14} aria-hidden="true" /> {title}
        </h3>
        <p className="cf-modal-note">
          Pick a sticker, then drag it into place. Stickers always sit underneath your evidence.
        </p>
        {full && (
          <p className="cf-sticker-limit" role="status">
            This surface already has {limit} stickers (the maximum). Delete one to add another.
          </p>
        )}
        <div className="cf-sticker-grid" role="group" aria-label="Sticker artwork">
          {CASE_STICKER_ART.map((art) => (
            <button
              key={art.id}
              type="button"
              className="cf-sticker-pick"
              disabled={full}
              title={art.label}
              aria-label={`Add ${art.label} sticker`}
              onClick={() => {
                if (!full) onPick(art.id)
              }}
            >
              <img src={art.url} alt="" draggable={false} aria-hidden="true" />
            </button>
          ))}
        </div>
        <div className="cf-modal-foot cf-modal-foot--split">
          <button
            type="button"
            className="cf-sticker-credit"
            title="Open Flaticon in a new tab (sticker attribution)"
            onClick={openCredit}
          >
            Stickers from Flaticon
          </button>
          <button type="button" className="cf-btn cf-btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
