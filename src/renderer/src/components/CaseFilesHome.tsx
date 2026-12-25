import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  FolderPlus,
  SlidersHorizontal,
  Sticker,
  Upload
} from 'lucide-react'
import type { CaseSticker } from '../../../shared/types'
import type { CaseHub, CaseStickerInput } from '../../../shared/caseFiles'
import { CASE_LIMITS } from '../../../shared/caseFiles'
import { StickerLayer, StickerPicker } from './CaseStickers'

interface CaseFilesHomeProps {
  hub: CaseHub
  onOpenFolder: (folderId: string) => void
  onEditFolder: (folderId: string | null) => void
  onMoveFolder: (folderId: string, delta: number) => void
  onRename: (title: string) => void
  onOpenCalendar: () => void
  onRemoveEvent: (eventId: string) => void
  onNewFolder: () => void
  onExport: () => void | Promise<void>
  onImportFile: (file: File) => void | Promise<void>
  exporting?: boolean
  /** Pins a sticker on the hub table; resolves to the new sticker id or null. */
  onAddSticker: (input: CaseStickerInput) => string | null
  onUpdateSticker: (
    stickerId: string,
    patch: Partial<Pick<CaseSticker, 'x' | 'y' | 'size' | 'rot'>>
  ) => void
  onRemoveSticker: (stickerId: string) => void
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.tagName !== 'string') return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

/** Spacing rules for the folder stack (px). */
const PEEK_PREFERRED = 104 // strip of each folder left visible under the next one
const PEEK_MIN = 52 // below this folders start scrolling instead of squashing
const PULL_MAX = 86 // how far a hovered folder lifts out of the stack

/** Small hand-drawn squiggle used as a dossier stamp on the folder body. */
const DossierSquiggle: React.FC = () => (
  <svg width="28" height="18" viewBox="0 0 26 16" fill="none" opacity="0.65" aria-hidden="true">
    <path
      d="M2 14C4 6 8 4 11 9C14 4 18 2 22 14"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
)

/**
 * Hub view: the stacked dossier folders, the hand-drawn calendar with quick
 * events, and the create/import/export actions. All state lives in the parent
 * container; this component is presentational apart from the title draft.
 */
export const CaseFilesHome: React.FC<CaseFilesHomeProps> = ({
  hub,
  onOpenFolder,
  onEditFolder,
  onMoveFolder,
  onRename,
  onOpenCalendar,
  onRemoveEvent,
  onNewFolder,
  onExport,
  onImportFile,
  exporting = false,
  onAddSticker,
  onUpdateSticker,
  onRemoveSticker
}) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [titleDraft, setTitleDraft] = useState(hub.title)
  const [peek, setPeek] = useState(PEEK_PREFERRED)
  const [itemHeight, setItemHeight] = useState(399)
  const [pullPx, setPullPx] = useState(PULL_MAX)
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null)
  const [stickerPickerOpen, setStickerPickerOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const homeRef = useRef<HTMLElement>(null)
  const stackRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const firstItemRef = useRef<HTMLDivElement>(null)
  const pickerOpenRef = useRef(stickerPickerOpen)
  pickerOpenRef.current = stickerPickerOpen
  const selectedStickerRef = useRef(selectedStickerId)
  selectedStickerRef.current = selectedStickerId
  const tableStickersRef = useRef(hub.tableStickers)
  tableStickersRef.current = hub.tableStickers
  const stickerHandlersRef = useRef({ onRemoveSticker, onUpdateSticker })
  stickerHandlersRef.current = { onRemoveSticker, onUpdateSticker }

  // Drop the selection when the selected table sticker disappears (removed,
  // undone by another window, board replaced by an import, ...).
  useEffect(() => {
    if (!selectedStickerId) return
    if (!hub.tableStickers.some((s) => s.id === selectedStickerId)) setSelectedStickerId(null)
  }, [hub.tableStickers, selectedStickerId])

  // Keyboard shortcuts for the selected table sticker (attached once; refs
  // keep it current). Stickers focused via Tab handle their own keys first.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (pickerOpenRef.current) return
      const key = e.key
      const isDelete = key === 'Delete' || key === 'Backspace'
      const isArrow =
        key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown'
      if (key !== 'Escape' && !isDelete && !isArrow) return
      if (isTypingTarget(e.target)) return
      const id = selectedStickerRef.current
      if (!id) return
      // A folder/calendar dialog may be open on top of the hub.
      if (document.querySelector('.cf-modal-backdrop')) return
      if (key === 'Escape') {
        e.preventDefault()
        setSelectedStickerId(null)
        return
      }
      if (isDelete) {
        e.preventDefault()
        stickerHandlersRef.current.onRemoveSticker(id)
        setSelectedStickerId(null)
        return
      }
      // Arrow keys nudge the selected sticker (Shift = bigger steps). Focused
      // stickers handle this themselves; this covers toolbar focus, including
      // a sticker that was dragged completely underneath the folder stack.
      const cur = tableStickersRef.current.find((s) => s.id === id)
      if (!cur) return
      e.preventDefault()
      const step = e.shiftKey ? 24 : 8
      const coord = CASE_LIMITS.stickerCoord
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0
      const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0
      stickerHandlersRef.current.onUpdateSticker(id, {
        x: Math.max(-coord, Math.min(coord, cur.x + dx)),
        y: Math.max(-coord, Math.min(coord, cur.y + dy))
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const removeTableSticker = (stickerId: string): void => {
    onRemoveSticker(stickerId)
    setSelectedStickerId((prev) => (prev === stickerId ? null : prev))
  }

  /**
   * Picks a sticker: places it in the open strip left of the folder stack, in
   * the currently visible part of the scrollable table, then selects it so
   * the toolbar shows up right away.
   */
  const addTableSticker = (stickerId: string): void => {
    const home = homeRef.current
    const existing = hub.tableStickers.length
    const scrollTop = home ? home.scrollTop : 0
    const clientHeight = home ? home.clientHeight : 600
    const x = 28 + (existing % 3) * 46
    const y = Math.round(scrollTop + clientHeight * 0.42) + (existing % 4) * 56
    const rot = -8 + (existing % 5) * 4
    const id = onAddSticker({
      sticker: stickerId,
      x,
      y,
      size: CASE_LIMITS.stickerDefaultSize,
      rot
    })
    if (!id) return
    setSelectedStickerId(id)
    setStickerPickerOpen(false)
  }

  // Keep the editable hub title in sync when the hub changes from main or
  // from a commit, without fighting the user while the field is focused.
  useEffect(() => {
    setTitleDraft(hub.title)
  }, [hub.title])

  const folderCount = hub.folders.length

  // Keep every folder reachable as the stack grows: each additional folder
  // takes `peek` px (what stays visible of the folder above it). With a few
  // folders that is the full preview strip; as folders are added the spacing
  // tightens so all tabs fit on screen. Past PEEK_MIN the page scrolls
  // instead (see .cf-home / .cf-stack-wrap auto margins).
  useLayoutEffect(() => {
    const home = homeRef.current
    const stack = stackRef.current
    const actions = actionsRef.current
    if (!home || !stack || !actions) return
    const measure = (): void => {
      const homeCs = getComputedStyle(home)
      const stackCs = getComputedStyle(stack)
      const wrap = stack.parentElement
      // Everything in the wrap that is not the stack itself (actions bar,
      // hint line, margins) is fixed height and comes straight from layout.
      const wrapChrome = wrap ? Math.max(0, wrap.offsetHeight - stack.offsetHeight) : actions.offsetHeight
      const chrome =
        (parseFloat(homeCs.paddingTop) || 0) +
        (parseFloat(homeCs.paddingBottom) || 0) +
        (parseFloat(stackCs.paddingTop) || 0) +
        wrapChrome
      const first = firstItemRef.current
      const itemH = first && first.offsetHeight > 0 ? first.offsetHeight : 399
      const avail = home.clientHeight - chrome
      let next = PEEK_PREFERRED
      if (folderCount > 1) {
        const fit = Math.floor((avail - itemH) / (folderCount - 1))
        next = Math.max(PEEK_MIN, Math.min(PEEK_PREFERRED, fit))
      }
      setItemHeight((prev) => (prev === itemH ? prev : itemH))
      setPeek((prev) => (prev === next ? prev : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(home)
    observer.observe(actions)
    let cancelled = false
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) measure()
      })
    }
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [folderCount])

  // Lift a hovered folder out of the stack, but never above the visible area
  // (the top folder used to slide off-screen when hovered).
  const pullFor = (el: HTMLElement): number => {
    const home = homeRef.current
    const stack = stackRef.current
    if (!home || !stack) return PULL_MAX
    const homeTop = home.getBoundingClientRect().top
    // 16px of headroom: the lift also scales/rotates the folder, which raises
    // its tab a few px above the item's layout box.
    const visibleTop = Math.max(homeTop, 0) + 16
    // offsetTop is layout position, unaffected by the pull/push transforms.
    const naturalTop = stack.getBoundingClientRect().top + el.offsetTop
    return Math.max(0, Math.min(PULL_MAX, Math.round(naturalTop - visibleTop)))
  }

  const handleHover = (idx: number, el: HTMLElement): void => {
    setHoverIndex((prev) => (prev === idx ? prev : idx))
    setPullPx((prev) => {
      const next = pullFor(el)
      return prev === next ? prev : next
    })
  }

  const peekShift = peek - itemHeight

  const commitTitle = (): void => {
    const next = titleDraft.trim()
    if (!next) {
      setTitleDraft(hub.title)
      return
    }
    if (next !== hub.title) onRename(next)
    else setTitleDraft(hub.title)
  }

  const calendar = useMemo(() => {
    const now = new Date()
    const year = now.getFullYear()
    const month = now.getMonth()
    const today = now.getDate()
    const firstDay = new Date(year, month, 1).getDay()
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    return {
      monthLabel: now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      blanks: Array.from({ length: firstDay }, (_, i) => i),
      days: Array.from({ length: daysInMonth }, (_, i) => i + 1),
      today
    }
  }, [])

  return (
    <>
    <main
      className="cf-home cf-vignette-bg"
      ref={homeRef}
      onPointerDown={(e) => {
        // Clicking bare table clears the sticker selection (sticker/toolbar
        // pointerdowns stop propagation, so they never reach this).
        if (e.target === e.currentTarget) setSelectedStickerId(null)
      }}
    >
      {/* Decorative table stickers: always the bottom layer of the hub, under
          the folder stack and calendar (first child, z-index 0). */}
      <StickerLayer
        className="cf-stickers--table"
        stickers={hub.tableStickers}
        selectedId={selectedStickerId}
        onSelect={setSelectedStickerId}
        onMove={(id, x, y) => onUpdateSticker(id, { x, y })}
        onResize={(id, size) => onUpdateSticker(id, { size })}
        onRotate={(id, rot) => onUpdateSticker(id, { rot })}
        onRemove={removeTableSticker}
      />

      {/* Top-left brand with editable hub title */}
      <div className="cf-brand">
        <div className="cf-brand-icon">
          <FolderOpen size={17} aria-hidden="true" />
        </div>
        <div className="cf-brand-text">
          <input
            className="cf-brand-title"
            type="text"
            aria-label="Case Files board title"
            title="Click to rename this Case Files board"
            maxLength={CASE_LIMITS.titleLength}
            value={titleDraft}
            spellCheck={false}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                e.currentTarget.blur()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setTitleDraft(hub.title)
                e.currentTarget.blur()
              }
            }}
          />
          <p className="cf-brand-sub">Browser Easel &amp; Evidence Hub</p>
        </div>
      </div>

      {/* Top-right hand-drawn calendar */}
      <aside className="cf-cal" aria-label="Schedule and deadlines">
        <div className="cf-cal-card">
          <svg
            className="cf-cal-frame"
            viewBox="0 0 268 290"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d="M8,6 C80,2 190,10 260,5 C265,90 261,195 264,282 C190,287 82,281 7,284 C3,190 9,92 8,6 Z"
              fill="none"
              stroke="#e8dcc8"
              strokeOpacity="0.42"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <path
              d="M12,9 C90,5 180,12 256,8 C261,95 258,190 260,278 C185,283 88,278 10,280 C6,185 12,98 12,9 Z"
              fill="none"
              stroke="#c59b49"
              strokeOpacity="0.18"
              strokeWidth="1"
              strokeDasharray="6 4"
            />
          </svg>

          <div className="cf-cal-inner">
            <div className="cf-cal-head">
              <div>
                <h2 className="cf-cal-month">{calendar.monthLabel}</h2>
                <p className="cf-cal-sub">Schedule &amp; Deadlines</p>
              </div>
              <button
                type="button"
                className="cf-cal-btn"
                title="Quick events & Google Calendar sync"
                aria-label="Open calendar and Google sync"
                onClick={onOpenCalendar}
              >
                <CalendarDays size={13} aria-hidden="true" />
              </button>
            </div>

            <div className="cf-cal-weekdays" aria-hidden="true">
              {WEEKDAYS.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <div className="cf-cal-days">
              {calendar.blanks.map((i) => (
                <span key={`blank-${i}`} className="cf-cal-blank" aria-hidden="true" />
              ))}
              {calendar.days.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`cf-cal-day${d === calendar.today ? ' is-today' : ''}`}
                  aria-label={`${calendar.monthLabel} ${d}${d === calendar.today ? ' (today)' : ''}`}
                  aria-current={d === calendar.today ? 'date' : undefined}
                  onClick={onOpenCalendar}
                >
                  {d}
                </button>
              ))}
            </div>

            <div className="cf-cal-events-wrap">
              <ul className="cf-cal-events" aria-label="Upcoming items">
                {hub.events.length === 0 ? (
                  <li className="cf-cal-empty">No upcoming deadlines</li>
                ) : (
                  hub.events.map((ev) => (
                    <li key={ev.id} className="cf-event">
                      <span className="cf-event-text" title={ev.text}>
                        {ev.text}
                        {ev.date ? (
                          <span style={{ opacity: 0.55 }}> &middot; {ev.date}</span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        className="cf-event-del"
                        title="Remove item"
                        aria-label={`Remove ${ev.text}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          onRemoveEvent(ev.id)
                        }}
                      >
                        &times;
                      </button>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </div>
        </div>
      </aside>

      {/* Center stacked folders */}
      <div className="cf-stack-wrap">
        <div
          ref={stackRef}
          className={`cf-folder-stack${hoverIndex !== null ? ' has-hover' : ''}`}
          style={{ '--cf-pull': `${pullPx}px` } as React.CSSProperties}
          onMouseLeave={() => setHoverIndex(null)}
        >
          {hub.folders.map((folder, idx) => {
            const pulled = hoverIndex === idx
            const pushedDown = hoverIndex !== null && idx > hoverIndex
            const cardCount = folder.cards.length
            const tabLeft = folder.tabOffset ?? (idx * 22 + 6) % 58
            const previewTitles = folder.cards.slice(0, 2).map((c) => c.title || 'Untitled')
            const itemClass = `cf-folder-item${pulled ? ' is-pulled' : ''}${
              pushedDown ? ' is-pushed-down' : ''
            }`
            return (
              <div
                key={folder.id}
                ref={idx === 0 ? firstItemRef : undefined}
                className={itemClass}
                style={{ marginTop: idx === 0 ? 0 : peekShift, zIndex: idx + 1 }}
                role="button"
                tabIndex={0}
                aria-label={`Open folder ${folder.name}, ${cardCount} evidence ${
                  cardCount === 1 ? 'item' : 'items'
                }`}
                onMouseEnter={(e) => handleHover(idx, e.currentTarget)}
                onFocus={(e) => handleHover(idx, e.currentTarget)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setHoverIndex((prev) => (prev === idx ? null : prev))
                  }
                }}
                onClick={() => onOpenFolder(folder.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onOpenFolder(folder.id)
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onEditFolder(folder.id)
                }}
              >
                <div className="cf-folder-tab-row" style={{ paddingLeft: `${tabLeft}%` }}>
                  <div
                    className="cf-folder-tab"
                    style={{ backgroundColor: folder.color, color: folder.textColor }}
                  >
                    <span className="cf-folder-tab-name">{folder.name}</span>
                    <span className="cf-folder-tab-count">{cardCount}</span>
                    <button
                      type="button"
                      className="cf-folder-edit"
                      title="Rename, recolor, or delete folder"
                      aria-label={`Customize folder ${folder.name}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onEditFolder(folder.id)
                      }}
                    >
                      <SlidersHorizontal size={10} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div
                  className="cf-folder-body"
                  style={{ backgroundColor: folder.color, color: folder.textColor }}
                >
                  <div className="cf-folder-moves">
                    <button
                      type="button"
                      className="cf-folder-move"
                      title="Move folder up the stack"
                      aria-label={`Move ${folder.name} up`}
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation()
                        onMoveFolder(folder.id, -1)
                      }}
                    >
                      <ChevronUp size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="cf-folder-move"
                      title="Move folder down the stack"
                      aria-label={`Move ${folder.name} down`}
                      disabled={idx === folderCount - 1}
                      onClick={(e) => {
                        e.stopPropagation()
                        onMoveFolder(folder.id, 1)
                      }}
                    >
                      <ChevronDown size={13} aria-hidden="true" />
                    </button>
                  </div>

                  {previewTitles.length > 0 && (
                    <div className="cf-folder-items" aria-hidden="true">
                      {previewTitles.map((title, i) => (
                        <span
                          key={i}
                          style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        >
                          {title}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="cf-folder-meta">
                    <div>
                      {cardCount} evidence {cardCount === 1 ? 'item' : 'items'}
                    </div>
                    <DossierSquiggle />
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Folder controls bar */}
        <div className="cf-home-actions" ref={actionsRef}>
          <button
            type="button"
            className="cf-home-btn"
            onClick={onNewFolder}
            title="Create a new stacked case folder"
          >
            <FolderPlus size={14} aria-hidden="true" /> New Folder
          </button>
          <button
            type="button"
            className="cf-home-btn cf-home-btn--sticker"
            onClick={() => setStickerPickerOpen(true)}
            title="Add a decorative sticker to the table (stickers sit under the folders)"
            aria-haspopup="dialog"
          >
            <Sticker size={14} aria-hidden="true" /> Sticker
          </button>
          <button
            type="button"
            className="cf-home-btn cf-home-btn--mobile-cal"
            onClick={onOpenCalendar}
          >
            <CalendarDays size={14} aria-hidden="true" /> Calendar
          </button>
          <button
            type="button"
            className="cf-home-btn"
            onClick={() => void onExport()}
            disabled={exporting}
            title="Export this board (folders, cards, strings, events & assets) as a JSON file"
          >
            <Download size={14} aria-hidden="true" /> {exporting ? 'Exporting...' : 'Export'}
          </button>
          <button
            type="button"
            className="cf-home-btn"
            onClick={() => fileInputRef.current?.click()}
            title="Import folders from a Case Files export file"
          >
            <Upload size={14} aria-hidden="true" /> Import
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void onImportFile(file)
            }}
          />
        </div>
        <p className="cf-home-hint">
          Hover to pull a dossier &bull; Click to open its evidence board
        </p>
      </div>
    </main>

    {stickerPickerOpen && (
      <StickerPicker
        title="Add sticker to the table"
        count={hub.tableStickers.length}
        limit={CASE_LIMITS.stickers}
        onPick={addTableSticker}
        onClose={() => setStickerPickerOpen(false)}
      />
    )}
    </>
  )
}
