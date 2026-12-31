import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Image as ImageIcon,
  Link as LinkIcon,
  List,
  Maximize2,
  Minimize2,
  Minus,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SquareCheck,
  Sticker,
  StickyNote,
  Trash2,
  Unlink,
  Upload,
  X
} from 'lucide-react'
import type {
  CaseCard,
  CaseCardType,
  CaseFolder,
  CasePriority,
  CaseSticker
} from '../../../shared/types'
import {
  addCaseCard,
  addCaseLink,
  addCaseSticker,
  buildCaseCardClipboard as buildClipboardPayload,
  cardMatchesSearch,
  CASE_LIMITS,
  CASE_PRIORITIES,
  CASE_PRIORITY_ORDER,
  createCaseId,
  deleteCaseCard,
  finalizeCaseUrlInput,
  normalizeCaseAssetDataUrl,
  normalizeCaseCard,
  normalizeCaseUrl,
  parseCaseCardClipboard,
  removeCaseLink,
  removeCaseSticker,
  updateCaseCard,
  updateCaseSticker,
  urlHostname,
  type CaseHub
} from '../../../shared/caseFiles'
import {
  CASE_ASSET_LIMITS,
  blobToDataUrl,
  isPdfFile,
  loadCaseAsset,
  removeCaseAsset,
  resolveImageMime,
  saveCaseAsset
} from '../caseFilesAssets'
import { CaptureModal, ImageModal, WebpageModal } from './CaseFilesModals'
import { StickerLayer, StickerPicker } from './CaseStickers'

// ---------------------------------------------------------------------------
// Public props
// ---------------------------------------------------------------------------

export type CaseFilesBoardModal = 'webpage' | 'image' | 'capture' | null

interface CaseFilesBoardProps {
  hub: CaseHub
  folder: CaseFolder
  /** Applies a pure mutator to the latest hub and returns the resulting hub. */
  applyHub: (updater: (hub: CaseHub) => CaseHub) => CaseHub
  onBack: () => void
  onEditFolder: (folderId: string) => void
  onNotice: (text: string, kind?: 'info' | 'error') => void
  /** URL of the tab that is currently browsing (used to prefill Capture). */
  activePageUrl?: string | null
  /** When set (e.g. from "Add current tab"), open this builder modal. */
  requestedModal?: CaseFilesBoardModal
  onModalRequestHandled?: () => void
}

interface Camera {
  x: number
  y: number
  zoom: number
}

interface PanState {
  startX: number
  startY: number
  camX: number
  camY: number
}

interface PinDragState {
  fromId: string
  folderId: string
  curWorldX: number
  curWorldY: number
  targetId: string | null
  /** Canvas viewport origin captured at pointerdown (avoids layout reads per move). */
  canvasLeft: number
  canvasTop: number
}

interface CardDragState {
  cardId: string
  folderId: string
  el: HTMLDivElement
  startX: number
  startY: number
  origX: number
  origY: number
  curX: number
  curY: number
  rot: number
  moved: boolean
}

const OX = 5000
const OY = 5000
const MIN_ZOOM = 0.25
const MAX_ZOOM = 2.5
const DEFAULT_WEBPAGE = 'https://example.com/'
const INTERACTIVE_CARD_SELECTOR =
  'input, textarea, select, button, a, iframe, label, .cf-tack, .cf-card-footer'

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
}

/**
 * Stable 0..3 pick (from the card id) for the paper/photo wear variant:
 * which fold seam, dog-ear and scuff pattern the card gets. Derived from the
 * id so a card looks the same across re-renders and restarts, and deleting a
 * neighbour never reshuffles the remaining cards.
 */
function wearVariant(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h % 4
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.closest !== 'function') return false
  if (el.isContentEditable) return true
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"]'))
}

function wordCount(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

function noteTimerClass(): string {
  const now = new Date()
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  return `[${hh}:${mm}] `
}

// ---------------------------------------------------------------------------
// Draft inputs: edit locally, commit on blur / Enter so typing doesn't flood
// main with an IPC update on every keystroke (and drafts survive re-renders).
// ---------------------------------------------------------------------------

interface CardInputProps {
  value: string
  onCommit: (value: string) => void
  className?: string
  placeholder?: string
  title?: string
  ariaLabel?: string
  maxLength?: number
  spellCheck?: boolean
  style?: React.CSSProperties
}

const CardInput: React.FC<CardInputProps> = ({
  value,
  onCommit,
  className,
  placeholder,
  title,
  ariaLabel,
  maxLength,
  spellCheck,
  style
}) => {
  const [draft, setDraft] = useState(value)
  const draftRef = useRef(draft)
  const committedRef = useRef(value)

  useEffect(() => {
    if (value !== committedRef.current) {
      committedRef.current = value
      draftRef.current = value
      setDraft(value)
    }
  }, [value])

  const commit = (): void => {
    const next = draftRef.current
    if (next === committedRef.current) return
    committedRef.current = next
    onCommit(next)
  }

  return (
    <input
      className={className ?? 'cf-card-input'}
      type="text"
      value={draft}
      placeholder={placeholder}
      title={title}
      aria-label={ariaLabel ?? placeholder}
      maxLength={maxLength}
      spellCheck={spellCheck}
      style={style}
      onChange={(e) => {
        draftRef.current = e.target.value
        setDraft(e.target.value)
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          draftRef.current = committedRef.current
          setDraft(committedRef.current)
          e.currentTarget.blur()
        }
      }}
    />
  )
}

interface DraftTextareaProps {
  value: string
  onCommit: (value: string) => void
  className?: string
  placeholder?: string
  ariaLabel?: string
  rows?: number
  maxLength?: number
  style?: React.CSSProperties
}

const DraftTextarea: React.FC<DraftTextareaProps> = ({
  value,
  onCommit,
  className,
  placeholder,
  ariaLabel,
  rows = 3,
  maxLength,
  style
}) => {
  const [draft, setDraft] = useState(value)
  const draftRef = useRef(draft)
  const committedRef = useRef(value)

  useEffect(() => {
    if (value !== committedRef.current) {
      committedRef.current = value
      draftRef.current = value
      setDraft(value)
    }
  }, [value])

  const commit = (): void => {
    const next = draftRef.current
    if (next === committedRef.current) return
    committedRef.current = next
    onCommit(next)
  }

  return (
    <textarea
      className={className ?? 'cf-card-input'}
      rows={rows}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel ?? placeholder}
      maxLength={maxLength}
      style={style}
      onChange={(e) => {
        draftRef.current = e.target.value
        setDraft(e.target.value)
      }}
      onBlur={commit}
    />
  )
}

// ---------------------------------------------------------------------------
// Card bodies
// ---------------------------------------------------------------------------

type CardPatch = (patch: Partial<CaseCard>) => void

const StickyBody: React.FC<{ card: CaseCard; onUpdate: CardPatch }> = ({ card, onUpdate }) => (
  <>
    <CardInput
      className="cf-card-input cf-input-title-sticky"
      value={card.title}
      placeholder="Title..."
      ariaLabel="Sticky title"
      maxLength={140}
      onCommit={(v) => onUpdate({ title: v })}
    />
    <DraftTextarea
      className="cf-card-input cf-input-sticky-body"
      value={card.content}
      placeholder="Write quick sticky note..."
      ariaLabel="Sticky note"
      rows={4}
      maxLength={20000}
      onCommit={(v) => onUpdate({ content: v })}
    />
  </>
)

const NoteBody: React.FC<{ card: CaseCard; onUpdate: CardPatch }> = ({ card, onUpdate }) => {
  const [draft, setDraft] = useState(card.content)
  const draftRef = useRef(draft)
  const committedRef = useRef(card.content)
  const areaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (card.content !== committedRef.current) {
      committedRef.current = card.content
      draftRef.current = card.content
      setDraft(card.content)
    }
  }, [card.content])

  const commit = (value: string): void => {
    if (value === committedRef.current) return
    committedRef.current = value
    draftRef.current = value
    onUpdate({ content: value })
  }

  const insert = (mode: 'bullet' | 'check' | 'hr' | 'time'): void => {
    const ta = areaRef.current
    if (!ta) return
    const start = ta.selectionStart ?? draftRef.current.length
    const end = ta.selectionEnd ?? start
    const val = draftRef.current
    const needsNewline = start > 0 && val[start - 1] !== '\n'
    let snippet = ''
    if (mode === 'bullet') snippet = `${needsNewline ? '\n' : ''}• `
    else if (mode === 'check') snippet = `${needsNewline ? '\n' : ''}☐ `
    else if (mode === 'hr') snippet = `${needsNewline ? '\n' : ''}────────────\n`
    else snippet = noteTimerClass()

    const next = val.slice(0, start) + snippet + val.slice(end)
    draftRef.current = next
    setDraft(next)
    commit(next)
    const pos = start + snippet.length
    window.requestAnimationFrame(() => {
      const el = areaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(pos, pos)
    })
  }

  const words = wordCount(draft)

  return (
    <>
      <div className="cf-note-head">
        <div className="cf-note-head-title">
          <FileText size={12} aria-hidden="true" />
          <CardInput
            className="cf-card-input cf-note-title"
            value={card.title}
            placeholder="Notepad title..."
            ariaLabel="Notepad title"
            maxLength={140}
            onCommit={(v) => onUpdate({ title: v })}
          />
        </div>
        <button
          type="button"
          className="cf-note-expand"
          title={card.expanded ? 'Collapse notepad' : 'Expand notepad'}
          aria-label={card.expanded ? 'Collapse notepad' : 'Expand notepad'}
          onClick={() => onUpdate({ expanded: !card.expanded })}
        >
          {card.expanded ? <Minimize2 size={12} aria-hidden="true" /> : <Maximize2 size={12} aria-hidden="true" />}
        </button>
      </div>

      <div className="cf-note-tools">
        <button
          type="button"
          className="cf-note-tool"
          title="Bullet item"
          aria-label="Insert bullet item"
          onClick={() => insert('bullet')}
        >
          <List size={12} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="cf-note-tool"
          title="Checkbox"
          aria-label="Insert checkbox"
          onClick={() => insert('check')}
        >
          <SquareCheck size={12} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="cf-note-tool"
          title="Divider line"
          aria-label="Insert divider line"
          onClick={() => insert('hr')}
        >
          <Minus size={12} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="cf-note-tool"
          title="Insert timestamp"
          aria-label="Insert timestamp"
          onClick={() => insert('time')}
        >
          <Clock size={12} aria-hidden="true" />
        </button>
        <span className="cf-note-wc" aria-live="polite">
          {words} {words === 1 ? 'word' : 'words'}
        </span>
      </div>

      <textarea
        ref={areaRef}
        className="cf-card-input cf-note-area"
        rows={card.expanded ? 11 : 6}
        value={draft}
        placeholder="Write detailed notes, checklists, or findings..."
        aria-label="Notepad content"
        maxLength={20000}
        onChange={(e) => {
          draftRef.current = e.target.value
          setDraft(e.target.value)
        }}
        onBlur={() => commit(draftRef.current)}
      />
    </>
  )
}

const LinkBody: React.FC<{ card: CaseCard; onUpdate: CardPatch }> = ({ card, onUpdate }) => {
  const safeUrl = normalizeCaseUrl(card.content)
  return (
    <>
      <CardInput
        className="cf-card-input cf-link-title"
        value={card.title}
        placeholder="Link title..."
        ariaLabel="Link title"
        maxLength={140}
        onCommit={(v) => onUpdate({ title: v })}
      />
      <CardInput
        className="cf-card-input cf-link-url"
        value={card.content}
        placeholder="https://..."
        ariaLabel="Link URL"
        spellCheck={false}
        maxLength={2048}
        onCommit={(v) => onUpdate({ content: v })}
      />
      <button
        type="button"
        className="cf-link-open"
        disabled={!safeUrl}
        title={safeUrl ? `Open ${safeUrl} in a new tab` : 'Enter a valid http(s) URL first'}
        onClick={() => {
          if (!safeUrl) return
          void window.lenore.createTab({ url: safeUrl, tier: 'today', activate: true })
        }}
      >
        <ExternalLink size={10} aria-hidden="true" /> Open link
      </button>
    </>
  )
}

const WebpageBody: React.FC<{ card: CaseCard; onUpdate: CardPatch }> = ({ card, onUpdate }) => {
  const [reloadTick, setReloadTick] = useState(0)
  const safeUrl = normalizeCaseUrl(card.content)
  return (
    <>
      <div className="cf-web-head">
        <div className="cf-web-head-title">
          <Globe size={12} aria-hidden="true" />
          <CardInput
            className="cf-card-input cf-web-title"
            value={card.title}
            placeholder="Webpage title..."
            ariaLabel="Webpage title"
            maxLength={140}
            onCommit={(v) => onUpdate({ title: v })}
          />
        </div>
        <div className="cf-web-head-actions">
          <button
            type="button"
            className="cf-icon-btn"
            title="Reload preview"
            aria-label="Reload webpage preview"
            onClick={() => setReloadTick((t) => t + 1)}
          >
            <RefreshCw size={12} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="cf-icon-btn is-ext"
            title="Open in new tab"
            aria-label="Open webpage in a new tab"
            disabled={!safeUrl}
            onClick={() => {
              if (!safeUrl) return
              void window.lenore.createTab({ url: safeUrl, tier: 'today', activate: true })
            }}
          >
            <ExternalLink size={12} aria-hidden="true" />
          </button>
        </div>
      </div>
      <CardInput
        className="cf-card-input cf-web-url"
        value={card.content}
        placeholder="https://..."
        ariaLabel="Webpage URL"
        spellCheck={false}
        maxLength={2048}
        onCommit={(v) => {
          onUpdate({ content: v })
          setReloadTick((t) => t + 1)
        }}
      />
      <div className="cf-web-frame">
        <iframe
          key={reloadTick}
          src={safeUrl ?? 'about:blank'}
          title={card.title || 'Pinned webpage'}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      </div>
    </>
  )
}

const ImageBody: React.FC<{
  card: CaseCard
  assetUrl?: string
  onUpdate: CardPatch
}> = ({ card, assetUrl, onUpdate }) => {
  const [imgError, setImgError] = useState(false)
  const fallbackInline = normalizeCaseAssetDataUrl(card.assetDataUrl)
  const remoteUrl = normalizeCaseUrl(card.content)
  const src = assetUrl || fallbackInline || remoteUrl || ''

  useEffect(() => {
    setImgError(false)
  }, [src])

  return (
    <>
      <div className="cf-img-wrap">
        {src && !imgError ? (
          <img
            src={src}
            alt={card.title || 'Pinned evidence photo'}
            draggable={false}
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="cf-img-fallback" role="img" aria-label="Image unavailable">
            <ImageIcon size={22} aria-hidden="true" />
            <span>{card.assetId && !src ? 'Image not available on this device' : 'Image could not be loaded'}</span>
          </div>
        )}
      </div>
      <CardInput
        className="cf-card-input cf-img-caption"
        value={card.title}
        placeholder="Photo caption..."
        ariaLabel="Photo caption"
        maxLength={140}
        onCommit={(v) => onUpdate({ title: v })}
      />
    </>
  )
}

const PdfBody: React.FC<{
  card: CaseCard
  assetUrl?: string
  onUpdate: CardPatch
  onNotice: (text: string, kind?: 'info' | 'error') => void
}> = ({ card, assetUrl, onUpdate, onNotice }) => {
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const attachPdf = async (file: File | undefined): Promise<void> => {
    if (!file || busy) return
    if (!isPdfFile(file)) {
      onNotice('Only PDF documents can be attached to a PDF card.', 'error')
      return
    }
    if (file.size > CASE_ASSET_LIMITS.pdfBytes) {
      onNotice('That PDF is larger than 40 MB and was not attached.', 'error')
      return
    }
    setBusy(true)
    try {
      const assetId = createCaseId('a')
      const blob = new Blob([file], { type: 'application/pdf' })
      const saved = await saveCaseAsset({
        id: assetId,
        blob,
        name: file.name || 'Document.pdf',
        mime: 'application/pdf'
      })
      if (!aliveRef.current) return
      if (!saved) {
        onNotice('Could not store the PDF — local storage may be full.', 'error')
        return
      }
      onUpdate({
        assetId,
        assetName: (file.name || 'Document.pdf').slice(0, 120),
        assetMime: 'application/pdf'
      })
    } catch {
      if (aliveRef.current) onNotice('Could not read that PDF file.', 'error')
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  const hasPdf = Boolean(card.assetId)
  return (
    <>
      <div className="cf-pdf-head">
        <FileText className="cf-pdf-icon" size={18} aria-hidden="true" />
        <CardInput
          className="cf-card-input cf-pdf-title"
          value={card.title}
          placeholder="Document name.pdf"
          ariaLabel="PDF title"
          maxLength={140}
          onCommit={(v) => onUpdate({ title: v })}
        />
      </div>
      <div className="cf-pdf-meta" title={card.assetName}>
        {hasPdf ? card.assetName || 'Attached document.pdf' : 'No PDF attached yet'}
      </div>

      {hasPdf && assetUrl && (
        <iframe
          className="cf-pdf-preview"
          src={`${assetUrl}#toolbar=0&navpanes=0`}
          title={card.assetName || card.title || 'PDF preview'}
        />
      )}

      <div className="cf-pdf-actions">
        <button
          type="button"
          className="cf-pdf-btn"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          <Upload size={11} aria-hidden="true" />
          {busy ? 'Saving...' : hasPdf ? 'Replace PDF' : 'Attach PDF'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          style={{ display: 'none' }}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            void attachPdf(file)
          }}
        />
        {hasPdf && assetUrl && (
          <a
            className="cf-pdf-btn"
            href={assetUrl}
            download={card.assetName || 'document.pdf'}
            title="Download attached PDF"
          >
            <FileText size={11} aria-hidden="true" /> Download
          </a>
        )}
      </div>

      <DraftTextarea
        className="cf-card-input cf-pdf-summary"
        value={card.content}
        placeholder="Summary or reference notes..."
        ariaLabel="PDF summary"
        rows={2}
        maxLength={20000}
        onCommit={(v) => onUpdate({ content: v })}
      />
    </>
  )
}

const CaptureBody: React.FC<{
  card: CaseCard
  refreshing: boolean
  onUpdate: CardPatch
  onRefresh: () => void
}> = ({ card, refreshing, onUpdate, onRefresh }) => {
  const safeUrl = normalizeCaseUrl(card.url)
  const snapshot = normalizeCaseAssetDataUrl(card.snapshotDataUrl)
  return (
    <>
      <div className="cf-cap-shot">
        {snapshot ? (
          <img src={snapshot} alt={card.title || 'Captured page snapshot'} draggable={false} />
        ) : (
          <div className="cf-cap-empty">
            <RefreshCw size={18} className={refreshing ? 'cf-spin' : undefined} aria-hidden="true" />
            <span>{refreshing ? 'Capturing live page...' : 'No snapshot yet'}</span>
          </div>
        )}
      </div>
      <div className="cf-cap-meta">
        <CardInput
          className="cf-card-input"
          value={card.title}
          placeholder="Capture title..."
          ariaLabel="Capture title"
          maxLength={140}
          style={{ fontWeight: 600 }}
          onCommit={(v) => onUpdate({ title: v })}
        />
        <div className="cf-cap-url" title={safeUrl ?? card.url ?? ''}>
          {safeUrl ?? 'No page URL'}
        </div>
      </div>
      <div className="cf-cap-row">
        <button
          type="button"
          className="cf-icon-btn"
          title="Refresh snapshot"
          aria-label="Refresh capture snapshot"
          disabled={refreshing || !safeUrl}
          onClick={onRefresh}
        >
          <RefreshCw size={13} className={refreshing ? 'cf-spin' : undefined} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="cf-icon-btn"
          title="Peek live page"
          aria-label="Peek at the live page"
          disabled={!safeUrl}
          onClick={() => {
            if (safeUrl) void window.lenore.openPeek(safeUrl)
          }}
        >
          <Eye size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="cf-icon-btn"
          title="Open in new tab"
          aria-label="Open captured page in a new tab"
          disabled={!safeUrl}
          onClick={() => {
            if (safeUrl) void window.lenore.createTab({ url: safeUrl, tier: 'today', activate: true })
          }}
        >
          <ExternalLink size={13} aria-hidden="true" />
        </button>
        <select
          className="cf-cap-select"
          aria-label="Auto refresh interval"
          title="Auto-refresh interval"
          value={String(card.refreshIntervalSec ?? 0)}
          onChange={(e) => onUpdate({ refreshIntervalSec: Number(e.target.value) })}
        >
          <option value="0">Manual</option>
          <option value="30">Live 30s</option>
          <option value="120">Live 2m</option>
          <option value="300">Live 5m</option>
        </select>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// One card (wrapper + type-specific body + footer)
// ---------------------------------------------------------------------------

interface CardItemProps {
  card: CaseCard
  folderId: string
  selected: boolean
  dimmed: boolean
  matched: boolean
  assetUrl?: string
  refreshing: boolean
  registerCardEl: (cardId: string, el: HTMLDivElement | null) => void
  onCardPointerDown: (cardId: string, e: React.PointerEvent<HTMLDivElement>) => void
  onPinDown: (cardId: string, e: React.PointerEvent<HTMLDivElement>) => void
  onUpdate: (cardId: string, patch: Partial<CaseCard>) => void
  onDeleteCard: (cardId: string) => void
  onRefreshCapture: (cardId: string) => void
  onNotice: (text: string, kind?: 'info' | 'error') => void
}

const CardItem: React.FC<CardItemProps> = React.memo(
  ({
    card,
    folderId,
    selected,
    dimmed,
    matched,
    assetUrl,
    refreshing,
    registerCardEl,
    onCardPointerDown,
    onPinDown,
    onUpdate,
    onDeleteCard,
    onRefreshCapture,
    onNotice
  }) => {
    const refCallback = useCallback(
      (el: HTMLDivElement | null) => {
        registerCardEl(card.id, el)
      },
      [registerCardEl, card.id]
    )

    const update: CardPatch = useCallback(
      (patch) => onUpdate(card.id, patch),
      [onUpdate, card.id]
    )

    const priority = CASE_PRIORITIES[card.priority] ?? CASE_PRIORITIES.medium
    const classes = [
      'cf-card',
      `cf-card--${card.type}`,
      selected ? 'is-selected' : '',
      dimmed ? 'is-dim' : '',
      matched ? 'is-match' : ''
    ]
      .filter(Boolean)
      .join(' ')

    let body: React.ReactNode
    switch (card.type) {
      case 'note':
        body = <NoteBody card={card} onUpdate={update} />
        break
      case 'link':
        body = <LinkBody card={card} onUpdate={update} />
        break
      case 'webpage':
        body = <WebpageBody card={card} onUpdate={update} />
        break
      case 'image':
        body = <ImageBody card={card} assetUrl={assetUrl} onUpdate={update} />
        break
      case 'pdf':
        body = <PdfBody card={card} assetUrl={assetUrl} onUpdate={update} onNotice={onNotice} />
        break
      case 'capture':
        body = (
          <CaptureBody
            card={card}
            refreshing={refreshing}
            onUpdate={update}
            onRefresh={() => onRefreshCapture(card.id)}
          />
        )
        break
      case 'sticky':
      default:
        body = <StickyBody card={card} onUpdate={update} />
        break
    }

    return (
      <div
        ref={refCallback}
        className={classes}
        data-id={card.id}
        data-card-type={card.type}
        data-folder-id={folderId}
        data-wear={wearVariant(card.id)}
        style={{
          // Positioned by ONE composited transform (no left/top layout writes).
          transform: `translate3d(${card.x}px, ${card.y}px, 0) rotate(${card.rot || 0}deg)`
        }}
        onPointerDown={(e) => onCardPointerDown(card.id, e)}
      >
        <div
          className="cf-tack"
          data-pin={card.id}
          title="Press & hold to drag red string"
          onPointerDown={(e) => onPinDown(card.id, e)}
          onContextMenu={(e) => e.preventDefault()}
        />
        {body}
        <div className="cf-card-footer">
          <select
            className="cf-prio-select"
            aria-label="Priority"
            title="Priority"
            style={{ backgroundColor: priority.badgeBg, color: priority.badgeText }}
            value={card.priority}
            onChange={(e) => update({ priority: e.target.value as CasePriority })}
          >
            {CASE_PRIORITY_ORDER.map((p) => (
              <option key={p} value={p}>
                {CASE_PRIORITIES[p].label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="cf-icon-btn cf-icon-btn--danger"
            title="Remove card"
            aria-label={`Remove card ${card.title || ''}`.trim()}
            onClick={() => onDeleteCard(card.id)}
          >
            <Trash2 size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
    )
  }
)
CardItem.displayName = 'CaseCardItem'

// ---------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------

/** Files from the card order on the board. Kept stable per card for aria labels. */
const CARD_TYPE_LABEL: Record<CaseCardType, string> = {
  sticky: 'Sticky note',
  note: 'Notepad',
  link: 'Link',
  webpage: 'Live webpage',
  image: 'Image',
  pdf: 'PDF',
  capture: 'Web capture'
}

/** Sidebar filter order + compact labels for the card-type pills. */
const HIER_TYPE_ORDER: CaseCardType[] = [
  'image',
  'note',
  'sticky',
  'link',
  'pdf',
  'webpage',
  'capture'
]
const HIER_TYPE_FILTER_LABEL: Record<CaseCardType, string> = {
  image: 'Image',
  note: 'Note',
  sticky: 'Sticky',
  link: 'Link',
  pdf: 'PDF',
  webpage: 'Web',
  capture: 'Capture'
}

type HierPriorityFilter = 'all' | CasePriority
type HierTypeFilter = 'all' | CaseCardType

/** Floating dropdown opened from a sidebar row (priority) or the inspector (+ Link). */
interface HierMenuState {
  kind: 'priority' | 'link'
  /** Board-relative anchor point (already clamped to the board). */
  x: number
  y: number
  /** Priority menu: the row's card. Link menu: the selected card the string starts from. */
  cardId: string
}

function knownPriority(value: string): value is CasePriority {
  return Object.prototype.hasOwnProperty.call(CASE_PRIORITIES, value)
}

function priorityMeta(priority: CasePriority): (typeof CASE_PRIORITIES)[CasePriority] {
  return knownPriority(priority) ? CASE_PRIORITIES[priority] : CASE_PRIORITIES.medium
}

/** One-line preview under a hierarchy row title (body text, else asset/url/notes). */
function caseCardSnippet(card: CaseCard): string {
  const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()
  const body = flat(card.content || '')
  if (body) return body
  if (card.assetName) return card.assetName
  if (card.url) {
    const host = urlHostname(card.url)
    if (host) return host
    const raw = flat(card.url)
    if (raw) return raw
  }
  return ''
}

/**
 * Emphasizes the strings attached to the hovered sidebar row and mutes the
 * rest. Threads carry data-from / data-to (set in renderStrings) so the SVG
 * can be re-styled in place without rebuilding it.
 */
function applyStringEmphasis(svg: SVGSVGElement | null, hoverId: string | null): void {
  if (!svg) return
  const paths = svg.querySelectorAll<SVGPathElement>('.cf-string-path, .cf-string-under')
  for (const path of paths) {
    const related =
      Boolean(hoverId) &&
      (path.getAttribute('data-from') === hoverId || path.getAttribute('data-to') === hoverId)
    path.classList.toggle('is-emph', related)
    path.classList.toggle('is-muted', Boolean(hoverId) && !related)
  }
  const hits = svg.querySelectorAll<SVGPathElement>('.cf-string-hit')
  for (const hit of hits) {
    const related =
      Boolean(hoverId) &&
      (hit.getAttribute('data-from') === hoverId || hit.getAttribute('data-to') === hoverId)
    hit.classList.toggle('is-muted', Boolean(hoverId) && !related)
  }
}

/** SVG path data for a gently sagging red string between two world-space pins. */
function threadPathD(x1: number, y1: number, x2: number, y2: number): string {
  const midX = (x1 + x2) / 2
  const sag = Math.min(64, Math.hypot(x2 - x1, y2 - y1) * 0.14)
  const midY = (y1 + y2) / 2 + sag
  return `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`
}

interface ThreadGeometry {
  fromId: string
  toId: string
  x1: number
  y1: number
  x2: number
  y2: number
}

interface ThreadEls {
  under: SVGPathElement
  path: SVGPathElement
  hit: SVGPathElement
}

export const CaseFilesBoard: React.FC<CaseFilesBoardProps> = ({
  hub,
  folder,
  applyHub,
  onBack,
  onEditFolder,
  onNotice,
  activePageUrl,
  requestedModal,
  onModalRequestHandled
}) => {
  const [searchQuery, setSearchQuery] = useState('')
  const [hierarchyOpen, setHierarchyOpen] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null)
  const [stickerPickerOpen, setStickerPickerOpen] = useState(false)
  const [modal, setModal] = useState<CaseFilesBoardModal>(null)
  const [capturingIds, setCapturingIds] = useState<Set<string>>(new Set())
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({})

  // Priority Hierarchy sidebar: search, quick filters, row hover sync, menus.
  const [hierQuery, setHierQuery] = useState('')
  const [hierPriority, setHierPriority] = useState<HierPriorityFilter>('all')
  const [hierType, setHierType] = useState<HierTypeFilter>('all')
  const [hierUnlinked, setHierUnlinked] = useState(false)
  const [hierMenu, setHierMenu] = useState<HierMenuState | null>(null)

  // Refs mirroring the latest props/state for long-lived (once-attached)
  // pointer/keyboard/interval listeners.
  const hubRef = useRef(hub)
  hubRef.current = hub
  const folderRef = useRef(folder)
  folderRef.current = folder
  const applyHubRef = useRef(applyHub)
  applyHubRef.current = applyHub
  const onNoticeRef = useRef(onNotice)
  onNoticeRef.current = onNotice
  const selectedRef = useRef(selectedId)
  selectedRef.current = selectedId
  const selectedStickerRef = useRef(selectedStickerId)
  selectedStickerRef.current = selectedStickerId
  const pickerOpenRef = useRef(stickerPickerOpen)
  pickerOpenRef.current = stickerPickerOpen
  const modalRef = useRef<CaseFilesBoardModal>(modal)
  modalRef.current = modal
  const searchRef = useRef(searchQuery)
  searchRef.current = searchQuery
  // Hover emphasis is applied imperatively (DOM classes) so moving the pointer
  // across the hierarchy rows never re-renders the board or its cards.
  const hoverCardIdRef = useRef<string | null>(null)
  const neighborsRef = useRef<Map<string, Set<string>>>(new Map())

  // DOM refs
  const boardRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const stringsRef = useRef<SVGSVGElement>(null)
  const cardsLayerRef = useRef<HTMLDivElement>(null)
  const hierarchyRef = useRef<HTMLDivElement>(null)
  const zoomReadoutRef = useRef<HTMLSpanElement>(null)
  const cardElsRef = useRef<Map<string, HTMLDivElement>>(new Map())

  // Camera & gestures
  const camRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 })
  const panRef = useRef<PanState | null>(null)
  const pinDragRef = useRef<PinDragState | null>(null)
  const cardDragRef = useRef<CardDragState | null>(null)
  const capturingRef = useRef<Set<string>>(new Set())
  const autoPlanRef = useRef<Map<string, { interval: number; next: number }>>(new Map())
  const rafRef = useRef<number | null>(null)
  const cameraRafRef = useRef<number | null>(null)
  const dragRafRef = useRef<number | null>(null)
  const pendingPointerRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const flashTimersRef = useRef<Map<string, number>>(new Map())
  const moveHintTimerRef = useRef<number | null>(null)
  const camAnimRef = useRef<number | null>(null)

  // Red-string caches: world-space pin positions, thread geometry and the SVG
  // elements per link. During a card drag only the links touching that card are
  // re-pathed; everything else stays untouched.
  const pinCacheRef = useRef<Map<string, { x: number; y: number }>>(new Map())
  const threadGeometryRef = useRef<Map<string, ThreadGeometry>>(new Map())
  const threadElsRef = useRef<Map<string, ThreadEls>>(new Map())
  const linksByCardRef = useRef<Map<string, Set<string>>>(new Map())
  const previewElsRef = useRef<{ under: SVGPathElement; path: SVGPathElement } | null>(null)
  const pinTargetElRef = useRef<HTMLElement | null>(null)

  // -------------------------------------------------------------------------
  // Camera helpers (world <-> screen is always computed here, never guessed)
  // -------------------------------------------------------------------------

  /** Stops an in-flight "fly to card" animation (user took over the camera). */
  const cancelCameraAnim = useCallback((): void => {
    if (camAnimRef.current !== null) {
      window.cancelAnimationFrame(camAnimRef.current)
      camAnimRef.current = null
    }
  }, [])

  /**
   * Applies the camera as ONE composited transform on the world stage. The
   * dot grid lives inside the stage (.cf-grid), so panning/zooming never
   * rewrites background-position/size or repaints the canvas per frame.
   */
  const applyCamera = useCallback((): void => {
    const cam = camRef.current
    const world = worldRef.current
    if (world) {
      world.style.transform = `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.zoom})`
      // Compositing hint only while the camera is in motion (see the
      // .cf-world--moving rule in caseFiles.css). While it is set Chromium may
      // pin the world's raster scale to the device scale and skip re-rasterizing
      // when the zoom changes, which left zoomed-in photos soft until an
      // unrelated repaint refreshed them. Dropping the hint once the gesture
      // settles lets the board re-rasterize at the final zoom.
      if (!world.classList.contains('cf-world--moving')) world.classList.add('cf-world--moving')
      if (moveHintTimerRef.current !== null) window.clearTimeout(moveHintTimerRef.current)
      moveHintTimerRef.current = window.setTimeout(() => {
        moveHintTimerRef.current = null
        worldRef.current?.classList.remove('cf-world--moving')
      }, 180)
    }
    const readout = zoomReadoutRef.current
    if (readout) {
      const label = `${Math.round(cam.zoom * 100)}%`
      if (readout.textContent !== label) readout.textContent = label
    }
  }, [])

  /** Coalesces pan/wheel camera changes into at most one transform per frame. */
  const scheduleCameraApply = useCallback((): void => {
    if (cameraRafRef.current !== null) return
    cameraRafRef.current = window.requestAnimationFrame(() => {
      cameraRafRef.current = null
      applyCamera()
    })
  }, [applyCamera])

  /** Applies any pending camera frame immediately (gesture end / reset / focus). */
  const flushCameraApply = useCallback((): void => {
    if (cameraRafRef.current !== null) {
      window.cancelAnimationFrame(cameraRafRef.current)
      cameraRafRef.current = null
    }
    applyCamera()
  }, [applyCamera])

  const screenToWorld = useCallback((clientX: number, clientY: number): { x: number; y: number } => {
    const canvas = canvasRef.current
    const cam = camRef.current
    if (!canvas) return { x: (clientX - cam.x) / cam.zoom, y: (clientY - cam.y) / cam.zoom }
    const rect = canvas.getBoundingClientRect()
    return {
      x: (clientX - rect.left - cam.x) / cam.zoom,
      y: (clientY - rect.top - cam.y) / cam.zoom
    }
  }, [])

  const zoomBy = useCallback(
    (factor: number, centerX?: number, centerY?: number): void => {
      const canvas = canvasRef.current
      if (!canvas) return
      cancelCameraAnim()
      const rect = canvas.getBoundingClientRect()
      const cam = camRef.current
      const cx = centerX !== undefined ? centerX : rect.width / 2
      const cy = centerY !== undefined ? centerY : rect.height / 2
      const newZoom = clampZoom(cam.zoom * factor)
      const ratio = newZoom / cam.zoom
      cam.x = cx - (cx - cam.x) * ratio
      cam.y = cy - (cy - cam.y) * ratio
      cam.zoom = newZoom
      scheduleCameraApply()
    },
    [cancelCameraAnim, scheduleCameraApply]
  )

  const resetView = useCallback((): void => {
    cancelCameraAnim()
    camRef.current = { x: 0, y: 0, zoom: 1 }
    flushCameraApply()
  }, [cancelCameraAnim, flushCameraApply])

  // -------------------------------------------------------------------------
  // Red strings (world-space SVG inside #board-world, offset by OX/OY)
  // -------------------------------------------------------------------------

  const snipLink = useCallback((linkId: string): void => {
    const folderId = folderRef.current.id
    applyHubRef.current((h) => removeCaseLink(h, folderId, linkId))
  }, [])

  const renderStrings = useCallback((): void => {
    const svg = stringsRef.current
    if (!svg) return
    while (svg.firstChild) svg.removeChild(svg.firstChild)
    threadGeometryRef.current.clear()
    threadElsRef.current.clear()
    linksByCardRef.current.clear()
    pinCacheRef.current.clear()
    previewElsRef.current = null

    const activeFolder = folderRef.current
    const svgNS = 'http://www.w3.org/2000/svg'

    const pinWorld = (cardId: string): { x: number; y: number } | null => {
      const cached = pinCacheRef.current.get(cardId)
      if (cached) return cached
      const cardEl = cardElsRef.current.get(cardId)
      if (!cardEl) return null
      const tack = cardEl.querySelector('.cf-tack') as HTMLElement | null
      if (!tack) return null
      const r = tack.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) return null
      const p = screenToWorld(r.left + r.width / 2, r.top + r.height / 2)
      pinCacheRef.current.set(cardId, p)
      return p
    }

    const appendThread = (
      pA: { x: number; y: number },
      pB: { x: number; y: number },
      linkId: string | null,
      fromId?: string,
      toId?: string
    ): void => {
      const x1 = pA.x + OX
      const y1 = pA.y + OY
      const x2 = pB.x + OX
      const y2 = pB.y + OY
      const d = threadPathD(x1, y1, x2, y2)

      if (linkId) {
        // Soft shadow underlay (replaces the old SVG drop-shadow filter).
        const under = document.createElementNS(svgNS, 'path')
        under.setAttribute('d', d)
        under.setAttribute('class', 'cf-string-under')
        under.setAttribute('pointer-events', 'none')
        under.setAttribute('aria-hidden', 'true')
        under.setAttribute('data-link', linkId)
        if (fromId) under.setAttribute('data-from', fromId)
        if (toId) under.setAttribute('data-to', toId)
        svg.appendChild(under)

        // Wide transparent hit target under the visible thread.
        const hit = document.createElementNS(svgNS, 'path')
        hit.setAttribute('d', d)
        hit.setAttribute('class', 'cf-string-hit')
        hit.setAttribute('data-link', linkId)
        if (fromId) hit.setAttribute('data-from', fromId)
        if (toId) hit.setAttribute('data-to', toId)
        hit.setAttribute('aria-hidden', 'true')
        hit.addEventListener('pointerdown', (e) => e.stopPropagation())
        hit.addEventListener('click', (e) => {
          e.stopPropagation()
          snipLink(linkId)
        })
        hit.addEventListener('contextmenu', (e) => {
          e.preventDefault()
          e.stopPropagation()
          snipLink(linkId)
        })
        svg.appendChild(hit)

        const path = document.createElementNS(svgNS, 'path')
        path.setAttribute('d', d)
        path.setAttribute('class', 'cf-string-path')
        path.setAttribute('data-link', linkId)
        if (fromId) path.setAttribute('data-from', fromId)
        if (toId) path.setAttribute('data-to', toId)
        path.addEventListener('pointerdown', (e) => e.stopPropagation())
        path.addEventListener('click', (e) => {
          e.stopPropagation()
          snipLink(linkId)
        })
        path.addEventListener('contextmenu', (e) => {
          e.preventDefault()
          e.stopPropagation()
          snipLink(linkId)
        })
        svg.appendChild(path)

        threadGeometryRef.current.set(linkId, {
          fromId: fromId ?? '',
          toId: toId ?? '',
          x1,
          y1,
          x2,
          y2
        })
        threadElsRef.current.set(linkId, { under, path, hit })
        if (fromId) {
          let set = linksByCardRef.current.get(fromId)
          if (!set) {
            set = new Set()
            linksByCardRef.current.set(fromId, set)
          }
          set.add(linkId)
        }
        if (toId && toId !== fromId) {
          let set = linksByCardRef.current.get(toId)
          if (!set) {
            set = new Set()
            linksByCardRef.current.set(toId, set)
          }
          set.add(linkId)
        }
        return
      }

      const under = document.createElementNS(svgNS, 'path')
      under.setAttribute('d', d)
      under.setAttribute('class', 'cf-string-preview-under')
      under.setAttribute('pointer-events', 'none')
      svg.appendChild(under)
      const path = document.createElementNS(svgNS, 'path')
      path.setAttribute('d', d)
      path.setAttribute('class', 'cf-string-preview')
      path.setAttribute('pointer-events', 'none')
      svg.appendChild(path)
      previewElsRef.current = { under, path }
    }

    const cardIds = new Set(activeFolder.cards.map((c) => c.id))
    // Measure each pin once per card instead of once per link endpoint.
    for (const card of activeFolder.cards) pinWorld(card.id)
    for (const link of activeFolder.links) {
      if (!cardIds.has(link.from) || !cardIds.has(link.to)) continue
      const pA = pinWorld(link.from)
      const pB = pinWorld(link.to)
      if (!pA || !pB) continue
      appendThread(pA, pB, link.id, link.from, link.to)
    }
    // Re-apply the sidebar row-hover emphasis to the freshly built threads.
    applyStringEmphasis(svg, hoverCardIdRef.current)

    // Live sagging preview while press-and-holding a pin.
    const pin = pinDragRef.current
    if (pin) {
      const pA = pinWorld(pin.fromId)
      if (pA) {
        let pB = { x: pin.curWorldX, y: pin.curWorldY }
        if (pin.targetId) {
          const pT = pinWorld(pin.targetId)
          if (pT) pB = pT
        }
        appendThread(pA, pB, null)
      }
    }
  }, [screenToWorld, snipLink])

  /** Re-paths ONLY the threads attached to the card currently being dragged. */
  const updateDraggedCardThreads = useCallback(
    (cardId: string, dx: number, dy: number): void => {
      const ids = linksByCardRef.current.get(cardId)
      if (!ids) return
      for (const id of ids) {
        const g = threadGeometryRef.current.get(id)
        const els = threadElsRef.current.get(id)
        if (!g || !els) continue
        let { x1, y1, x2, y2 } = g
        if (g.fromId === cardId) {
          x1 += dx
          y1 += dy
        }
        if (g.toId === cardId) {
          x2 += dx
          y2 += dy
        }
        const d = threadPathD(x1, y1, x2, y2)
        els.under.setAttribute('d', d)
        els.path.setAttribute('d', d)
        els.hit.setAttribute('d', d)
      }
    },
    []
  )

  /** Updates the live pin-drag preview and target highlight from cached pins. */
  const updatePinDragState = useCallback(
    (pin: PinDragState, clientX: number, clientY: number, cam: Camera): void => {
      const ptX = (clientX - pin.canvasLeft - cam.x) / cam.zoom
      const ptY = (clientY - pin.canvasTop - cam.y) / cam.zoom
      pin.curWorldX = ptX
      pin.curWorldY = ptY

      // Target pick uses cached world coordinates (no per-move layout reads).
      let foundTarget: string | null = null
      let bestDist = 30 / cam.zoom
      for (const [id, p] of pinCacheRef.current) {
        if (id === pin.fromId) continue
        const dist = Math.hypot(ptX - p.x, ptY - p.y)
        if (dist < bestDist) {
          bestDist = dist
          foundTarget = id
        }
      }
      if (foundTarget !== pin.targetId) {
        pinTargetElRef.current?.classList.remove('pin-target')
        pinTargetElRef.current = foundTarget
          ? (cardElsRef.current.get(foundTarget)?.querySelector('.cf-tack') as HTMLElement | null) ??
            null
          : null
        pinTargetElRef.current?.classList.add('pin-target')
        pin.targetId = foundTarget
      }

      const pA = pinCacheRef.current.get(pin.fromId)
      const svg = stringsRef.current
      if (!pA || !svg) return
      let pB = { x: pin.curWorldX, y: pin.curWorldY }
      if (pin.targetId) {
        const pT = pinCacheRef.current.get(pin.targetId)
        if (pT) pB = pT
      }
      const d = threadPathD(pA.x + OX, pA.y + OY, pB.x + OX, pB.y + OY)
      let preview = previewElsRef.current
      if (!preview) {
        const under = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        under.setAttribute('class', 'cf-string-preview-under')
        under.setAttribute('pointer-events', 'none')
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        path.setAttribute('class', 'cf-string-preview')
        path.setAttribute('pointer-events', 'none')
        svg.appendChild(under)
        svg.appendChild(path)
        preview = { under, path }
        previewElsRef.current = preview
      }
      preview.under.setAttribute('d', d)
      preview.path.setAttribute('d', d)
    },
    []
  )

  // rAF coalescer for ref callbacks / observers / resize events.
  const scheduleStrings = useCallback((): void => {
    if (rafRef.current !== null) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null
      renderStrings()
    })
  }, [renderStrings])

  // Keep the strings in sync when cards/links change (e.g. after a drag, add,
  // delete, snip, or an external snapshot).
  useEffect(() => {
    scheduleStrings()
  }, [folder.cards, folder.links, scheduleStrings])

  /**
   * Sidebar row hover: emphasis is applied directly to the DOM (card/sidebar
   * classes + thread classes) so hovering never re-renders cards or links.
   */
  const setHoverEmphasis = useCallback((id: string | null): void => {
    if (hoverCardIdRef.current === id) return
    hoverCardIdRef.current = id
    const neighbors = id ? neighborsRef.current.get(id) : undefined

    for (const [cardId, el] of cardElsRef.current) {
      const hovered = id !== null && cardId === id
      const related = id !== null && !hovered && (neighbors?.has(cardId) ?? false)
      el.classList.toggle('is-hover', hovered)
      el.classList.toggle('is-hover-rel', related)
      el.classList.toggle('is-hover-dim', id !== null && !hovered && !related)
    }

    hierarchyRef.current?.querySelectorAll<HTMLElement>('.cf-tier-card').forEach((row) => {
      row.classList.toggle('is-hover', id !== null && row.dataset.cardId === id)
    })

    applyStringEmphasis(stringsRef.current, id)
  }, [])

  // Drop a stale hover if the hovered card is deleted (or the folder changes).
  useEffect(() => {
    const hovered = hoverCardIdRef.current
    if (hovered && !folder.cards.some((c) => c.id === hovered)) setHoverEmphasis(null)
  }, [folder.cards, setHoverEmphasis])

  // Window resize + card layer ResizeObserver.
  useEffect(() => {
    const onResize = (): void => scheduleStrings()
    window.addEventListener('resize', onResize)
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && cardsLayerRef.current) {
      ro = new ResizeObserver(() => scheduleStrings())
      ro.observe(cardsLayerRef.current)
    }
    return () => {
      window.removeEventListener('resize', onResize)
      ro?.disconnect()
    }
  }, [scheduleStrings])

  // Clear pending rAF / flash timers on unmount.
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      for (const timer of flashTimersRef.current.values()) window.clearTimeout(timer)
      flashTimersRef.current.clear()
      if (moveHintTimerRef.current !== null) {
        window.clearTimeout(moveHintTimerRef.current)
        moveHintTimerRef.current = null
      }
      if (camAnimRef.current !== null) {
        window.cancelAnimationFrame(camAnimRef.current)
        camAnimRef.current = null
      }
      if (cameraRafRef.current !== null) {
        window.cancelAnimationFrame(cameraRafRef.current)
        cameraRafRef.current = null
      }
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current)
        dragRafRef.current = null
      }
    }
  }, [])

  // -------------------------------------------------------------------------
  // Asset object URLs (IndexedDB blobs -> blob: URLs, revoked when unused)
  // -------------------------------------------------------------------------

  const assetIdsSignature = useMemo(() => {
    const ids = new Set<string>()
    for (const c of folder.cards) {
      if ((c.type === 'image' || c.type === 'pdf') && c.assetId) ids.add(c.assetId)
    }
    return Array.from(ids).sort().join('|')
  }, [folder.cards])

  const assetMapRef = useRef<Map<string, string>>(new Map())
  const assetPendingRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const wanted = new Set(assetIdsSignature ? assetIdsSignature.split('|') : [])
    const map = assetMapRef.current

    // Revoke URLs for assets no longer referenced by this folder.
    for (const [id, url] of Array.from(map.entries())) {
      if (!wanted.has(id)) {
        URL.revokeObjectURL(url)
        map.delete(id)
      }
    }
    for (const id of Array.from(assetPendingRef.current)) {
      if (!wanted.has(id)) assetPendingRef.current.delete(id)
    }

    let alive = true
    const toPublish: string[] = []
    for (const id of wanted) {
      if (map.has(id) || assetPendingRef.current.has(id)) continue
      assetPendingRef.current.add(id)
      toPublish.push(id)
    }
    if (toPublish.length === 0) {
      // Publish a shallow copy so removals are reflected immediately.
      setAssetUrls(Object.fromEntries(map.entries()))
      return () => {
        alive = false
      }
    }

    void Promise.all(
      toPublish.map(async (id) => {
        try {
          const record = await loadCaseAsset(id)
          if (!alive) return
          assetPendingRef.current.delete(id)
          if (!record) return
          if (!wanted.has(id)) return
          if (!map.has(id)) {
            const url = URL.createObjectURL(record.blob)
            map.set(id, url)
          }
        } catch {
          assetPendingRef.current.delete(id)
        }
      })
    ).then(() => {
      if (!alive) return
      setAssetUrls(Object.fromEntries(map.entries()))
    })

    return () => {
      alive = false
      for (const id of toPublish) assetPendingRef.current.delete(id)
    }
  }, [assetIdsSignature])

  // Unmount: revoke every object URL this board created.
  useEffect(() => {
    const map = assetMapRef.current
    return () => {
      for (const url of map.values()) URL.revokeObjectURL(url)
      map.clear()
    }
  }, [])

  // -------------------------------------------------------------------------
  // Card operations
  // -------------------------------------------------------------------------

  const registerCardEl = useCallback(
    (cardId: string, el: HTMLDivElement | null): void => {
      if (el) cardElsRef.current.set(cardId, el)
      else cardElsRef.current.delete(cardId)
      scheduleStrings()
    },
    [scheduleStrings]
  )

  const updateCard = useCallback((cardId: string, patch: Partial<CaseCard>): void => {
    const folderId = folderRef.current.id
    applyHubRef.current((h) => updateCaseCard(h, folderId, cardId, patch))
  }, [])

  const deleteCardById = useCallback((cardId: string): void => {
    const activeFolder = folderRef.current
    const card = activeFolder.cards.find((c) => c.id === cardId)
    if (!card) return
    const assetId = card.assetId
    const next = applyHubRef.current((h) => deleteCaseCard(h, activeFolder.id, cardId))
    setSelectedId((prev) => (prev === cardId ? null : prev))
    if (assetId) {
      const stillUsed = next.folders.some((f) => f.cards.some((c) => c.assetId === assetId))
      if (!stillUsed) void removeCaseAsset(assetId)
    }
  }, [])

  const releaseDragLockIfIdle = useCallback((): void => {
    if (!panRef.current && !pinDragRef.current && !cardDragRef.current) {
      canvasRef.current?.classList.remove('cf-drag-lock')
    }
  }, [])

  const clearPinClasses = useCallback((): void => {
    const fromId = pinDragRef.current?.fromId
    pinTargetElRef.current?.classList.remove('pin-target')
    pinTargetElRef.current = null
    if (fromId) {
      const tack = cardElsRef.current.get(fromId)?.querySelector('.cf-tack')
      tack?.classList.remove('pin-active')
    }
    cardsLayerRef.current?.querySelectorAll('.cf-tack.pin-active').forEach((p) => {
      if (!fromId || (p as HTMLElement).dataset.pin !== fromId) p.classList.remove('pin-active')
    })
  }, [])

  const easelIdRef = useRef(hub.id)
  easelIdRef.current = hub.id

  const refreshCapture = useCallback(async (cardId: string): Promise<void> => {
    const activeFolder = folderRef.current
    const card = activeFolder.cards.find((c) => c.id === cardId && c.type === 'capture')
    if (!card) return
    const url = normalizeCaseUrl(card.url)
    if (!url) return
    if (capturingRef.current.has(cardId)) return
    capturingRef.current.add(cardId)
    setCapturingIds(new Set(capturingRef.current))
    const folderId = activeFolder.id
    try {
      const item = await window.lenore.captureWebForEasel(easelIdRef.current, url, cardId)
      const currentFolder = folderRef.current
      const current = currentFolder.cards.find((c) => c.id === cardId && c.type === 'capture')
      if (!current) return
      if (!item || !item.snapshotDataUrl) {
        onNoticeRef.current('Capture failed — that page could not be loaded.', 'error')
        return
      }
      if (item.snapshotDataUrl === current.snapshotDataUrl) return
      const latestTitle = current.title.trim() ? current.title : item.title || current.title
      applyHubRef.current((h) =>
        updateCaseCard(h, folderId, cardId, {
          snapshotDataUrl: item.snapshotDataUrl,
          lastCapturedAt: item.lastCapturedAt ?? Date.now(),
          title: latestTitle
        })
      )
    } catch {
      onNoticeRef.current('Capture failed — that page could not be loaded.', 'error')
    } finally {
      capturingRef.current.delete(cardId)
      const plan = autoPlanRef.current.get(cardId)
      if (plan) plan.next = Date.now() + plan.interval * 1000
      setCapturingIds(new Set(capturingRef.current))
    }
  }, [])

  const handleRefreshCapture = useCallback(
    (cardId: string): void => {
      void refreshCapture(cardId)
    },
    [refreshCapture]
  )

  // -------------------------------------------------------------------------
  // Auto-refresh capture cards (one timer; plans kept in a ref)
  // -------------------------------------------------------------------------

  const autoSignature = useMemo(
    () =>
      folder.cards
        .filter((c) => c.type === 'capture' && (c.refreshIntervalSec ?? 0) > 0)
        .map((c) => `${c.id}:${c.refreshIntervalSec ?? 0}:${c.url ?? ''}`)
        .join('|'),
    [folder.cards]
  )

  useEffect(() => {
    const plans = autoPlanRef.current
    const wanted = new Set<string>()
    const now = Date.now()
    for (const c of folderRef.current.cards) {
      if (c.type !== 'capture') continue
      const interval = c.refreshIntervalSec ?? 0
      if (interval <= 0) continue
      wanted.add(c.id)
      const existing = plans.get(c.id)
      if (!existing || existing.interval !== interval) {
        plans.set(c.id, { interval, next: now + interval * 1000 })
      }
    }
    for (const id of Array.from(plans.keys())) {
      if (!wanted.has(id)) plans.delete(id)
    }

    const timer = window.setInterval(() => {
      if (document.hidden) return
      const currentNow = Date.now()
      for (const [id, plan] of Array.from(plans.entries())) {
        if (plan.next > currentNow) continue
        const activeFolder = folderRef.current
        const card = activeFolder.cards.find((c) => c.id === id && c.type === 'capture')
        if (!card || !normalizeCaseUrl(card.url)) {
          plans.delete(id)
          continue
        }
        if (capturingRef.current.has(id)) continue
        plan.next = currentNow + plan.interval * 1000
        void refreshCapture(id)
      }
    }, 1000)

    return () => window.clearInterval(timer)
  }, [autoSignature, refreshCapture])

  // Keep selection valid when cards disappear.
  useEffect(() => {
    if (selectedId && !folder.cards.some((c) => c.id === selectedId)) {
      setSelectedId(null)
    }
  }, [folder.cards, selectedId])

  // -------------------------------------------------------------------------
  // Adding cards
  // -------------------------------------------------------------------------

  const nextCardPosition = useCallback((): { x: number; y: number; rot: number } => {
    const canvas = canvasRef.current
    let cx = 420
    let cy = 300
    if (canvas) {
      const rect = canvas.getBoundingClientRect()
      const center = screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
      cx = center.x
      cy = center.y
    }
    return {
      x: Math.round(cx - 105 + (Math.random() * 140 - 70)),
      y: Math.round(cy - 70 + (Math.random() * 100 - 50)),
      rot: Number((Math.random() * 5 - 2.5).toFixed(1))
    }
  }, [screenToWorld])

  const addCard = useCallback(
    (type: CaseCardType, overrides: Partial<CaseCard> = {}): CaseCard | null => {
      const folderId = folderRef.current.id
      const pos = nextCardPosition()
      const defaults: Record<CaseCardType, { title: string; content: string }> = {
        sticky: { title: 'Quick Clue', content: 'New observation...' },
        note: { title: 'Field Note', content: 'Details and context...' },
        link: { title: 'Reference Link', content: 'https://example.com/' },
        pdf: { title: 'Report.pdf', content: 'Key takeaway from document...' },
        image: { title: 'Photo Evidence', content: '' },
        webpage: { title: 'Webpage Preview', content: DEFAULT_WEBPAGE },
        capture: { title: 'Web Capture', content: '' }
      }
      const d = defaults[type]
      const raw: Partial<CaseCard> = {
        id: createCaseId('c'),
        type,
        title: d.title,
        content: d.content,
        x: pos.x,
        y: pos.y,
        rot: pos.rot,
        priority: 'medium',
        ...overrides
      }
      let card: CaseCard
      try {
        card = normalizeCaseCard(raw, 0)
      } catch {
        return null
      }
      const nextHub = applyHubRef.current((h) => addCaseCard(h, folderId, card))
      // Keep the synchronous mirrors fresh: callers that run right after
      // addCard (e.g. the first snapshot of a new capture card) look the new
      // card up in folderRef before React has re-rendered.
      const nextFolder = nextHub.folders.find((f) => f.id === folderId)
      if (nextFolder && nextFolder.cards.some((c) => c.id === card.id)) {
        hubRef.current = nextHub
        folderRef.current = nextFolder
      }
      setSelectedId(card.id)
      setSelectedStickerId(null)
      return card
    },
    [nextCardPosition]
  )

  const modalHandlers = useMemo(
    () => ({
      addWebpage: (input: { title: string; url: string }): string | null => {
        const url = finalizeCaseUrlInput(input.url)
        if (url === null || url === '') return 'Enter a valid http:// or https:// webpage URL.'
        const title = input.title.trim() || urlHostname(url) || 'Webpage Preview'
        addCard('webpage', { title, content: url })
        return null
      },
      addImageUrl: (raw: string): string | null => {
        const url = finalizeCaseUrlInput(raw)
        if (url === null || url === '') return 'Enter a valid http:// or https:// image URL.'
        addCard('image', { title: 'Photo Evidence', content: url })
        return null
      },
      addImageFile: async (file: File): Promise<string | null> => {
        const mime = resolveImageMime(file)
        if (!mime) return 'Unsupported image type. Use PNG, JPEG, GIF, WebP, AVIF, BMP or ICO.'
        if (file.size > CASE_ASSET_LIMITS.imageBytes) return 'That image is larger than 25 MB.'
        try {
          const assetId = createCaseId('a')
          const blob = new Blob([file], { type: mime })
          const saved = await saveCaseAsset({
            id: assetId,
            blob,
            name: file.name || 'Image',
            mime
          })
          if (saved) {
            const card = addCard('image', {
              title: 'Photo Evidence',
              content: '',
              assetId,
              assetName: (file.name || 'Image').slice(0, 120),
              assetMime: mime
            })
            if (!card) {
              void removeCaseAsset(assetId)
              return 'Could not pin that image.'
            }
            return null
          }
          // IndexedDB unavailable or quota exceeded: fall back to an inline
          // image data URL only when it fits the small inline budget.
          let dataUrl = ''
          try {
            dataUrl = await blobToDataUrl(blob)
          } catch {
            dataUrl = ''
          }
          const inline = normalizeCaseAssetDataUrl(dataUrl)
          if (!inline) return 'Could not store the image — local storage is unavailable or full.'
          const card = addCard('image', {
            title: 'Photo Evidence',
            content: '',
            assetDataUrl: inline
          })
          return card ? null : 'Could not pin that image.'
        } catch {
          return 'Could not save that image.'
        }
      },
      addCapture: (rawUrl: string): string | null => {
        const url = finalizeCaseUrlInput(rawUrl)
        if (url === null || url === '') return 'Enter a valid http:// or https:// page URL.'
        const card = addCard('capture', {
          title: 'Web Capture',
          content: '',
          url,
          refreshIntervalSec: 0
        })
        if (!card) return 'Could not create the capture card.'
        // The card is in the hub synchronously (applyHub updates the ref), so
        // the capture can start immediately; main fills the snapshot in place.
        void refreshCapture(card.id)
        return null
      }
    }),
    [addCard, refreshCapture]
  )

  // Open capture/webpage modal when requested from outside (e.g. Command Bar).
  useEffect(() => {
    if (!requestedModal) return
    setModal(requestedModal)
    onModalRequestHandled?.()
  }, [requestedModal, onModalRequestHandled])

  // -------------------------------------------------------------------------
  // Search / focus / flash
  // -------------------------------------------------------------------------

  /** Pulses the locate glow on one card for ~950 ms (restartable). */
  const flashCard = useCallback((cardId: string): void => {
    const el = cardElsRef.current.get(cardId)
    const prevTimer = flashTimersRef.current.get(cardId)
    if (prevTimer !== undefined) window.clearTimeout(prevTimer)
    el?.classList.remove('is-flash')
    // Restart the CSS animation even if it flashed recently.
    if (el) void el.offsetWidth
    el?.classList.add('is-flash')
    const timer = window.setTimeout(() => {
      flashTimersRef.current.delete(cardId)
      cardElsRef.current.get(cardId)?.classList.remove('is-flash')
    }, 950)
    flashTimersRef.current.set(cardId, timer)
  }, [])

  const focusCard = useCallback(
    (cardId: string): void => {
      const canvas = canvasRef.current
      if (!canvas) return
      const card = folderRef.current.cards.find((c) => c.id === cardId)
      if (!card) return
      cancelCameraAnim()
      const el = cardElsRef.current.get(cardId)
      const cssW = el?.offsetWidth || 220
      const cssH = el?.offsetHeight || 140
      const rect = canvas.getBoundingClientRect()
      const cam = camRef.current
      cam.x = rect.width / 2 - (card.x + cssW / 2) * cam.zoom
      cam.y = rect.height / 2 - (card.y + cssH / 2) * cam.zoom
      flushCameraApply()
      setSelectedId(cardId)
      setSelectedStickerId(null)
      setHoverEmphasis(null)
      flashCard(cardId)
    },
    [cancelCameraAnim, flashCard, flushCameraApply, setHoverEmphasis]
  )

  /**
   * Sidebar row click: smoothly pans (and, when zoomed far out, zooms in to
   * 100%) so the card lands in the middle of the canvas, then selects and
   * flashes it. Takes over from any earlier fly-to; interruptible at any time
   * by wheel, drag, zoom buttons or Reset. Instant under reduced motion.
   */
  const focusCardSmooth = useCallback(
    (cardId: string): void => {
      cancelCameraAnim()
      const canvas = canvasRef.current
      const card = folderRef.current.cards.find((c) => c.id === cardId)
      if (!canvas || !card) return
      setSelectedId(cardId)
      setSelectedStickerId(null)
      setHoverEmphasis(null)
      if (cameraRafRef.current !== null) {
        window.cancelAnimationFrame(cameraRafRef.current)
        cameraRafRef.current = null
      }

      const el = cardElsRef.current.get(cardId)
      const cssW = el?.offsetWidth || 220
      const cssH = el?.offsetHeight || 140
      const rect = canvas.getBoundingClientRect()
      const cam = camRef.current
      const targetZoom = cam.zoom < 0.85 ? 1 : cam.zoom
      const toX = rect.width / 2 - (card.x + cssW / 2) * targetZoom
      const toY = rect.height / 2 - (card.y + cssH / 2) * targetZoom
      const fromX = cam.x
      const fromY = cam.y
      const fromZoom = cam.zoom
      const dx = toX - fromX
      const dy = toY - fromY
      const dz = targetZoom - fromZoom

      const reducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches

      if (reducedMotion || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(dz) < 0.001)) {
        cam.x = toX
        cam.y = toY
        cam.zoom = targetZoom
        flushCameraApply()
        flashCard(cardId)
        return
      }

      const duration = 320
      let start: number | null = null
      const step = (now: number): void => {
        if (start === null) start = now
        const t = Math.min(1, (now - start) / duration)
        const ease = 1 - Math.pow(1 - t, 3)
        cam.x = fromX + dx * ease
        cam.y = fromY + dy * ease
        cam.zoom = fromZoom + dz * ease
        applyCamera()
        if (t < 1) {
          camAnimRef.current = window.requestAnimationFrame(step)
        } else {
          camAnimRef.current = null
          flashCard(cardId)
        }
      }
      camAnimRef.current = window.requestAnimationFrame(step)
    },
    [applyCamera, cancelCameraAnim, flashCard, flushCameraApply, setHoverEmphasis]
  )

  const jumpToFirstMatch = useCallback((): void => {
    const q = searchRef.current.trim()
    if (!q) return
    const match = folderRef.current.cards.find((c) => cardMatchesSearch(c, q))
    if (match) focusCard(match.id)
  }, [focusCard])

  // -------------------------------------------------------------------------
  // Pointer gestures (card drag, pin/string drag, pan, wheel zoom)
  // -------------------------------------------------------------------------

  const handleCardPointerDown = useCallback(
    (cardId: string, e: React.PointerEvent<HTMLDivElement>): void => {
      cancelCameraAnim()
      setSelectedId(cardId)
      setSelectedStickerId(null)
      if (e.button !== 0) return
      const target = e.target as HTMLElement
      if (target.closest(INTERACTIVE_CARD_SELECTOR)) return
      e.stopPropagation()
      const card = folderRef.current.cards.find((c) => c.id === cardId)
      const el = cardElsRef.current.get(cardId) ?? (e.currentTarget as HTMLDivElement)
      if (!card || !el) return
      cardDragRef.current = {
        cardId,
        folderId: folderRef.current.id,
        el,
        startX: e.clientX,
        startY: e.clientY,
        origX: card.x,
        origY: card.y,
        curX: card.x,
        curY: card.y,
        rot: card.rot || 0,
        moved: false
      }
      el.classList.add('is-dragging')
      canvasRef.current?.classList.add('cf-drag-lock')
    },
    [cancelCameraAnim]
  )

  const handlePinDown = useCallback(
    (cardId: string, e: React.PointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0) return
      e.stopPropagation()
      e.preventDefault()
      setSelectedId(cardId)
      const folderId = folderRef.current.id
      const pt = screenToWorld(e.clientX, e.clientY)
      const canvasRect = canvasRef.current?.getBoundingClientRect()
      pinDragRef.current = {
        fromId: cardId,
        folderId,
        curWorldX: pt.x,
        curWorldY: pt.y,
        targetId: null,
        canvasLeft: canvasRect?.left ?? 0,
        canvasTop: canvasRect?.top ?? 0
      }
      const tack = e.currentTarget
      tack.classList.add('pin-active')
      canvasRef.current?.classList.add('cf-drag-lock')
      renderStrings()
    },
    [renderStrings, screenToWorld]
  )

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      const target = e.target as HTMLElement
      if (
        target.closest(
          '.cf-card, .cf-tack, button, a, input, textarea, select, label, iframe, .cf-zoom, .cf-hierarchy, .cf-sticker, .cf-sticker-tools'
        )
      ) {
        return
      }
      if (e.button !== 0 && e.button !== 1) return
      if (e.button === 1) e.preventDefault()
      // Grabbing the board interrupts any fly-to from the hierarchy sidebar.
      cancelCameraAnim()
      setSelectedId(null)
      setSelectedStickerId(null)
      const cam = camRef.current
      panRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        camX: cam.x,
        camY: cam.y
      }
      canvasRef.current?.classList.add('is-panning', 'cf-drag-lock')
    },
    [cancelCameraAnim]
  )

  /** Applies the latest pointer sample to the active pin/card drag (one per frame). */
  const applyDragFrame = useCallback(
    (clientX: number, clientY: number): void => {
      if (pinDragRef.current) {
        updatePinDragState(pinDragRef.current, clientX, clientY, camRef.current)
        return
      }
      const drag = cardDragRef.current
      if (drag) {
        drag.el.style.transform = `translate3d(${drag.curX}px, ${drag.curY}px, 0) rotate(${drag.rot}deg)`
        updateDraggedCardThreads(drag.cardId, drag.curX - drag.origX, drag.curY - drag.origY)
      }
    },
    [updateDraggedCardThreads, updatePinDragState]
  )

  const scheduleDragFrame = useCallback((): void => {
    if (dragRafRef.current !== null) return
    dragRafRef.current = window.requestAnimationFrame(() => {
      dragRafRef.current = null
      const pt = pendingPointerRef.current
      pendingPointerRef.current = null
      if (pt) applyDragFrame(pt.clientX, pt.clientY)
    })
  }, [applyDragFrame])

  const flushDragFrame = useCallback((): void => {
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current)
      dragRafRef.current = null
    }
    const pt = pendingPointerRef.current
    pendingPointerRef.current = null
    if (pt) applyDragFrame(pt.clientX, pt.clientY)
  }, [applyDragFrame])

  // Global pointer listeners are attached once and cleanly removed on unmount.
  useEffect(() => {
    const resetCardEl = (drag: CardDragState): void => {
      drag.el.style.transform = `translate3d(${drag.origX}px, ${drag.origY}px, 0) rotate(${drag.rot}deg)`
    }

    const cancelDrags = (): void => {
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current)
        dragRafRef.current = null
      }
      pendingPointerRef.current = null
      if (panRef.current) {
        panRef.current = null
        canvasRef.current?.classList.remove('is-panning')
      }
      if (cardDragRef.current) {
        const drag = cardDragRef.current
        resetCardEl(drag)
        drag.el.classList.remove('is-dragging')
        cardDragRef.current = null
        scheduleStrings()
      }
      if (pinDragRef.current) {
        clearPinClasses()
        pinDragRef.current = null
        scheduleStrings()
      }
      canvasRef.current?.classList.remove('cf-drag-lock', 'is-panning')
    }

    const onPointerMove = (e: PointerEvent): void => {
      const cam = camRef.current

      // 1. Panning the infinite board — transform updates coalesce per frame.
      if (panRef.current) {
        const pan = panRef.current
        cam.x = pan.camX + (e.clientX - pan.startX)
        cam.y = pan.camY + (e.clientY - pan.startY)
        scheduleCameraApply()
        return
      }

      // 2. Press-and-hold live red string (coalesced to one update per frame).
      if (pinDragRef.current) {
        pendingPointerRef.current = { clientX: e.clientX, clientY: e.clientY }
        scheduleDragFrame()
        return
      }

      // 3. Dragging a card in world space — write ONE transform, re-path only
      //    the threads attached to this card.
      if (cardDragRef.current) {
        const drag = cardDragRef.current
        const dx = (e.clientX - drag.startX) / cam.zoom
        const dy = (e.clientY - drag.startY) / cam.zoom
        if (!drag.moved && Math.hypot(dx, dy) * cam.zoom > 2) drag.moved = true
        drag.curX = drag.origX + dx
        drag.curY = drag.origY + dy
        pendingPointerRef.current = { clientX: e.clientX, clientY: e.clientY }
        scheduleDragFrame()
      }
    }

    const finishPointer = (canceled: boolean): void => {
      // Pan
      if (panRef.current) {
        panRef.current = null
        canvasRef.current?.classList.remove('is-panning')
        flushCameraApply()
        releaseDragLockIfIdle()
      }

      // String / pin drag
      if (pinDragRef.current) {
        const pin = pinDragRef.current
        flushDragFrame()
        clearPinClasses()
        pinDragRef.current = null
        if (!canceled && pin.targetId && pin.targetId !== pin.fromId) {
          const { folderId, fromId, targetId } = pin
          applyHubRef.current((h) => addCaseLink(h, folderId, fromId, targetId))
        }
        releaseDragLockIfIdle()
        renderStrings()
      }

      // Card drag
      if (cardDragRef.current) {
        const drag = cardDragRef.current
        flushDragFrame()
        cardDragRef.current = null
        drag.el.classList.remove('is-dragging')
        if (!canceled && drag.moved) {
          const x = Math.round(drag.origX + (drag.curX - drag.origX))
          const y = Math.round(drag.origY + (drag.curY - drag.origY))
          drag.el.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${drag.rot}deg)`
          applyHubRef.current((h) =>
            updateCaseCard(h, drag.folderId, drag.cardId, { x, y })
          )
        } else {
          // Canceled or a click without movement: restore the committed pose.
          resetCardEl(drag)
        }
        releaseDragLockIfIdle()
        scheduleStrings()
      }
    }

    const onPointerUp = (): void => finishPointer(false)
    const onPointerCancel = (): void => finishPointer(true)
    const onBlur = (): void => cancelDrags()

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
  }, [
    clearPinClasses,
    flushCameraApply,
    flushDragFrame,
    releaseDragLockIfIdle,
    renderStrings,
    scheduleCameraApply,
    scheduleDragFrame,
    scheduleStrings
  ])

  // Wheel zoom centered on the cursor (non-passive so preventDefault works).
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const factor = e.deltaY < 0 ? 1.1 : 0.9
      zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top)
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [zoomBy])

  // -------------------------------------------------------------------------
  // Clipboard + keyboard shortcuts
  // -------------------------------------------------------------------------

  const copySelected = useCallback((): void => {
    const id = selectedRef.current
    if (!id) return
    const card = folderRef.current.cards.find((c) => c.id === id)
    if (!card) return
    const payload = buildClipboardPayload(card)
    try {
      void window.lenore.writeCaseCardBuffer(payload).catch(() => {})
    } catch {
      // Main card buffer unavailable.
    }
    onNoticeRef.current('Card copied. Press Ctrl+V on the board to paste it.')
  }, [])

  const pasteClipboard = useCallback(async (): Promise<void> => {
    let raw: string | null = null
    try {
      // Cards come only from main's validated in-memory card buffer, never the
      // system clipboard.
      raw = (await window.lenore.readCaseCardBuffer()) || null
    } catch {
      raw = null
    }
    if (!raw) return
    const parsed = parseCaseCardClipboard(raw)
    if (!parsed) return
    const pos = nextCardPosition()
    const folderId = folderRef.current.id
    let card: CaseCard | null = null
    if (parsed.card) {
      try {
        const source = parsed.card as Partial<CaseCard>
        card = normalizeCaseCard(
          {
            ...source,
            id: createCaseId('c'),
            x: pos.x,
            y: pos.y,
            rot: typeof source.rot === 'number' ? source.rot : pos.rot,
            priority: 'medium'
          },
          0
        )
      } catch {
        card = null
      }
    } else if (parsed.url) {
      card = normalizeCaseCard(
        {
          id: createCaseId('c'),
          type: 'link',
          title: urlHostname(parsed.url) || 'Reference Link',
          content: parsed.url,
          x: pos.x,
          y: pos.y,
          rot: pos.rot,
          priority: 'medium'
        },
        0
      )
    }
    if (!card) return
    const newCard = card
    applyHubRef.current((h) => addCaseCard(h, folderId, newCard))
    setSelectedId(newCard.id)
    setSelectedStickerId(null)
    scheduleStrings()
  }, [nextCardPosition, scheduleStrings])

  const cancelPinDrag = useCallback((): void => {
    if (!pinDragRef.current) return
    clearPinClasses()
    pinDragRef.current = null
    releaseDragLockIfIdle()
    renderStrings()
  }, [clearPinClasses, releaseDragLockIfIdle, renderStrings])

  // -------------------------------------------------------------------------
  // Decorative stickers (corkboard surface, stored per folder)
  // -------------------------------------------------------------------------

  // Drop the selection when the selected board sticker disappears.
  useEffect(() => {
    if (!selectedStickerId) return
    if (!folder.stickers.some((s) => s.id === selectedStickerId)) setSelectedStickerId(null)
  }, [folder.stickers, selectedStickerId])

  /** Picks a sticker: drops it around the current view centre in world space. */
  const addBoardSticker = useCallback(
    (stickerId: string): void => {
      const folderId = folderRef.current.id
      const current = hubRef.current.folders.find((f) => f.id === folderId) ?? folderRef.current
      const existing = current.stickers.length
      let worldX = 420
      let worldY = 300
      const canvas = canvasRef.current
      if (canvas) {
        const rect = canvas.getBoundingClientRect()
        const center = screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
        worldX = center.x
        worldY = center.y
      }
      const size = CASE_LIMITS.stickerDefaultSize
      const x = Math.round(worldX - size / 2 + ((existing % 5) - 2) * 46)
      const y = Math.round(worldY - size / 2 + ((existing % 4) - 1.5) * 40)
      const rot = -8 + (existing % 5) * 4
      const next = applyHubRef.current((h) =>
        addCaseSticker(h, { surface: 'board', folderId }, { sticker: stickerId, x, y, size, rot })
      )
      const nextFolder = next.folders.find((f) => f.id === folderId)
      if (nextFolder && nextFolder.stickers.length > existing) {
        // Keep the synchronous mirrors fresh so rapid follow-up actions see it.
        hubRef.current = next
        folderRef.current = nextFolder
        setSelectedStickerId(nextFolder.stickers[nextFolder.stickers.length - 1].id)
        setSelectedId(null)
      }
      setStickerPickerOpen(false)
    },
    [screenToWorld]
  )

  const updateBoardSticker = useCallback(
    (stickerId: string, patch: Partial<Pick<CaseSticker, 'x' | 'y' | 'size' | 'rot'>>): void => {
      const folderId = folderRef.current.id
      applyHubRef.current((h) => updateCaseSticker(h, { surface: 'board', folderId }, stickerId, patch))
    },
    []
  )

  const removeBoardSticker = useCallback((stickerId: string): void => {
    const folderId = folderRef.current.id
    applyHubRef.current((h) => removeCaseSticker(h, { surface: 'board', folderId }, stickerId))
    setSelectedStickerId((prev) => (prev === stickerId ? null : prev))
  }, [])

  // Selecting a sticker on the board gives up any selected card (only one
  // thing is selected at a time, so shortcuts like Delete are unambiguous).
  const selectBoardSticker = useCallback((stickerId: string | null): void => {
    setSelectedStickerId(stickerId)
    if (stickerId) setSelectedId(null)
  }, [])

  // Keyboard shortcuts: attached once; uses refs so it always sees fresh state.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (modalRef.current || pickerOpenRef.current) return
      if (e.key === 'Escape') {
        cancelCameraAnim()
        if (pinDragRef.current) {
          cancelPinDrag()
          return
        }
        if (isTypingTarget(e.target)) return
        // A selected sticker gives up its selection before any selected card.
        if (selectedStickerRef.current) {
          e.preventDefault()
          setSelectedStickerId(null)
          return
        }
        if (selectedRef.current) {
          e.preventDefault()
          setSelectedId(null)
        }
        return
      }
      if (isTypingTarget(e.target)) return

      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod && !e.altKey && key === 'c') {
        if (!selectedRef.current) return
        e.preventDefault()
        copySelected()
        return
      }
      if (mod && !e.altKey && key === 'v') {
        e.preventDefault()
        void pasteClipboard()
        return
      }
      if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
        // Delete removes the selected sticker first; otherwise the selected card.
        if (selectedStickerRef.current) {
          e.preventDefault()
          removeBoardSticker(selectedStickerRef.current)
          return
        }
        if (!selectedRef.current) return
        e.preventDefault()
        deleteCardById(selectedRef.current)
        return
      }
      if (!mod && !e.altKey && selectedStickerRef.current) {
        // Arrow keys nudge the selected sticker in world px (Shift = bigger
        // steps). Focused stickers handle this themselves; this covers toolbar
        // focus, including a sticker slipped underneath a card.
        const step = e.shiftKey ? 24 : 8
        let dx = 0
        let dy = 0
        if (e.key === 'ArrowLeft') dx = -step
        else if (e.key === 'ArrowRight') dx = step
        else if (e.key === 'ArrowUp') dy = -step
        else if (e.key === 'ArrowDown') dy = step
        if (dx === 0 && dy === 0) return
        const id = selectedStickerRef.current
        const cur = folderRef.current.stickers.find((s) => s.id === id)
        if (!cur) return
        e.preventDefault()
        const coord = CASE_LIMITS.stickerCoord
        updateBoardSticker(id, {
          x: Math.max(-coord, Math.min(coord, cur.x + dx)),
          y: Math.max(-coord, Math.min(coord, cur.y + dy))
        })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    cancelCameraAnim,
    cancelPinDrag,
    copySelected,
    deleteCardById,
    pasteClipboard,
    removeBoardSticker,
    updateBoardSticker
  ])

  // -------------------------------------------------------------------------
  // Derived render data
  // -------------------------------------------------------------------------

  const trimmedQuery = searchQuery.trim()
  const cardIndex = useMemo(() => {
    const map = new Map<string, CaseCard>()
    for (const c of folder.cards) map.set(c.id, c)
    return map
  }, [folder.cards])

  const validLinks = useMemo(
    () =>
      folder.links
        .map((link) => ({
          link,
          from: cardIndex.get(link.from),
          to: cardIndex.get(link.to)
        }))
        .filter(
          (row): row is { link: (typeof folder.links)[number]; from: CaseCard; to: CaseCard } =>
            Boolean(row.from && row.to)
        ),
    [folder.links, cardIndex]
  )

  // -------------------------------------------------------------------------
  // Priority Hierarchy sidebar: derived data, filters, menus
  // -------------------------------------------------------------------------

  /** Connections per card (each valid string counts once for both ends). */
  const linkCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { link } of validLinks) {
      counts.set(link.from, (counts.get(link.from) ?? 0) + 1)
      counts.set(link.to, (counts.get(link.to) ?? 0) + 1)
    }
    return counts
  }, [validLinks])

  /** cardId -> ids of cards directly tied to it (for hover emphasis on the canvas). */
  const neighborsByCard = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const { link } of validLinks) {
      let fromSet = map.get(link.from)
      if (!fromSet) {
        fromSet = new Set()
        map.set(link.from, fromSet)
      }
      fromSet.add(link.to)
      let toSet = map.get(link.to)
      if (!toSet) {
        toSet = new Set()
        map.set(link.to, toSet)
      }
      toSet.add(link.from)
    }
    return map
  }, [validLinks])
  neighborsRef.current = neighborsByCard

  const priorityCounts = useMemo(() => {
    const counts: Record<CasePriority, number> = { critical: 0, high: 0, medium: 0, low: 0 }
    let unassigned = 0
    for (const c of folder.cards) {
      if (knownPriority(c.priority)) counts[c.priority] += 1
      else unassigned += 1
    }
    return { counts, unassigned }
  }, [folder.cards])

  const hierFiltersActive =
    Boolean(hierQuery.trim()) || hierPriority !== 'all' || hierType !== 'all' || hierUnlinked

  const clearHierFilters = useCallback((): void => {
    setHierQuery('')
    setHierPriority('all')
    setHierType('all')
    setHierUnlinked(false)
  }, [])

  const hierTiers = useMemo(() => {
    const tokens = hierQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const matches = (c: CaseCard): boolean => {
      if (hierPriority !== 'all' && c.priority !== hierPriority) return false
      if (hierType !== 'all' && c.type !== hierType) return false
      if (hierUnlinked && (linkCounts.get(c.id) ?? 0) > 0) return false
      if (tokens.length === 0) return true
      const hay =
        `${c.title} ${caseCardSnippet(c)} ${c.url ?? ''} ${c.type} ${HIER_TYPE_FILTER_LABEL[c.type] ?? ''} ${c.priority}`.toLowerCase()
      return tokens.every((tok) => hay.includes(tok))
    }
    const groups: { key: string; label: string; dot: string; cards: CaseCard[] }[] = []
    for (const tier of CASE_PRIORITY_ORDER) {
      const cards = folder.cards.filter((c) => c.priority === tier && matches(c))
      if (cards.length === 0) continue
      const meta = CASE_PRIORITIES[tier]
      groups.push({ key: tier, label: meta.label, dot: meta.dot, cards })
    }
    const stray = folder.cards.filter((c) => !knownPriority(c.priority) && matches(c))
    if (stray.length > 0) {
      groups.push({
        key: 'unassigned',
        label: 'Unassigned',
        dot: 'rgba(232, 220, 200, 0.35)',
        cards: stray
      })
    }
    return groups
  }, [folder.cards, hierQuery, hierPriority, hierType, hierUnlinked, linkCounts])

  const hierMatchCount = hierTiers.reduce((sum, g) => sum + g.cards.length, 0)

  const selectedCard = selectedId ? cardIndex.get(selectedId) ?? null : null

  const incomingLinks = selectedCard
    ? validLinks.filter((row) => row.link.to === selectedCard.id)
    : []
  const outgoingLinks = selectedCard
    ? validLinks.filter((row) => row.link.from === selectedCard.id)
    : []

  /** Opens (or toggles closed) a dropdown anchored to a sidebar trigger. */
  const openHierMenu = useCallback(
    (kind: 'priority' | 'link', trigger: HTMLElement, cardId: string): void => {
      const board = boardRef.current
      if (!board) return
      setHierMenu((prev) => {
        if (prev && prev.kind === kind && prev.cardId === cardId) return null
        const br = board.getBoundingClientRect()
        const tr = trigger.getBoundingClientRect()
        const menuW = kind === 'link' ? 232 : 170
        const rows =
          kind === 'link'
            ? Math.min(Math.max(folderRef.current.cards.length - 1, 1), 9)
            : CASE_PRIORITY_ORDER.length
        const menuH = rows * 30 + 44
        // Priority menus open rightward from the row's dot; the link menu is
        // right-aligned to its button. Both stay inside the board.
        const rawX = kind === 'link' ? tr.right - br.left - menuW : tr.left - br.left
        const x = Math.max(8, Math.min(br.width - menuW - 8, rawX))
        let y = tr.bottom - br.top + 4
        if (y + menuH > br.height - 8) y = Math.max(8, tr.top - br.top - menuH - 4)
        return { kind, x, y, cardId }
      })
    },
    []
  )

  // Close a dropdown on: click outside, Escape (capture phase so the board's
  // own Escape handling does not also clear the card selection), scrolling
  // the list, resizing, or the window losing focus.
  useEffect(() => {
    if (!hierMenu) return
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target as Element | null
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest('.cf-hier-menu, [data-hier-menu-trigger]')
      ) {
        return
      }
      setHierMenu(null)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setHierMenu(null)
    }
    const close = (): void => setHierMenu(null)
    const onScroll = (e: Event): void => {
      const target = e.target as Element | null
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest('.cf-hier-menu')
      ) {
        return
      }
      close()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [hierMenu])

  // Changing the selection or folder dismisses any open dropdown (the
  // priority menu never changes the selection, so it stays open until used).
  useEffect(() => {
    setHierMenu(null)
  }, [selectedId, folder.id])

  const captureUrl =
    (activePageUrl && normalizeCaseUrl(activePageUrl)) || DEFAULT_WEBPAGE

  const cardCountLabel = `${folder.cards.length} evidence ${
    folder.cards.length === 1 ? 'item' : 'items'
  }`

  // Dropdown contents (the menu lives on the board, not inside the blurred
  // sidebar, so it can float above both the sidebar and the canvas).
  const menuCard = hierMenu ? cardIndex.get(hierMenu.cardId) ?? null : null
  const menuLinkTargets =
    hierMenu?.kind === 'link' && menuCard
      ? folder.cards.filter(
          (c) => c.id !== menuCard.id && !(neighborsByCard.get(menuCard.id)?.has(c.id) ?? false)
        )
      : []

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <section
      ref={boardRef}
      className="cf-board"
      aria-label={`Evidence board: ${folder.name}`}
    >
      <header className="cf-header">
        <div className="cf-header-left">
          <button
            type="button"
            className="cf-hbtn cf-hbtn--back"
            title="Back to case folders"
            onClick={onBack}
          >
            <ArrowLeft size={14} aria-hidden="true" /> Folders
          </button>
          <div className="cf-vsep" aria-hidden="true" />
          <div className="cf-folder-title">
            <span className="cf-folder-dot" style={{ backgroundColor: folder.color }} aria-hidden="true" />
            <h2 className="cf-folder-name" title={`${folder.name} — ${cardCountLabel}`}>
              {folder.name}
            </h2>
            <button
              type="button"
              className="cf-folder-pen"
              title="Rename, recolor, or delete folder"
              aria-label="Customize this folder"
              onClick={() => onEditFolder(folder.id)}
            >
              <Pencil size={11} aria-hidden="true" />
            </button>
          </div>

          <div className="cf-search">
            <Search className="cf-search-icon" size={12} aria-hidden="true" />
            <input
              className="cf-search-input"
              type="text"
              placeholder="Search board..."
              aria-label="Search this evidence board"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  jumpToFirstMatch()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setSearchQuery('')
                  e.currentTarget.blur()
                }
              }}
            />
            {searchQuery && (
              <button
                type="button"
                className="cf-search-clear"
                title="Clear search"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
              >
                <X size={11} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="cf-header-right">
          <button
            type="button"
            className="cf-hbtn cf-hbtn--sticky"
            title="Add a sticky note"
            onClick={() => addCard('sticky')}
          >
            <StickyNote size={13} aria-hidden="true" /> Sticky
          </button>
          <button
            type="button"
            className="cf-hbtn cf-hbtn--note"
            title="Add a lined notepad with checklist tools"
            onClick={() => addCard('note')}
          >
            <FileText size={13} aria-hidden="true" /> Note
          </button>
          <button
            type="button"
            className="cf-hbtn cf-hbtn--link"
            title="Add a reference link"
            onClick={() => addCard('link')}
          >
            <LinkIcon size={13} aria-hidden="true" /> Link
          </button>
          <button
            type="button"
            className="cf-hbtn cf-hbtn--web"
            title="Embed a live webpage"
            onClick={() => setModal('webpage')}
          >
            <Globe size={13} aria-hidden="true" /> Webpage
          </button>
          <button
            type="button"
            className="cf-hbtn cf-hbtn--image"
            title="Pin an evidence photo from a URL or local file"
            onClick={() => setModal('image')}
          >
            <ImageIcon size={13} aria-hidden="true" /> Image
          </button>
          <button
            type="button"
            className="cf-hbtn cf-hbtn--pdf"
            title="Add a PDF document card"
            onClick={() => addCard('pdf')}
          >
            <FileText size={13} aria-hidden="true" /> PDF
          </button>
          <button
            type="button"
            className="cf-hbtn cf-hbtn--capture"
            title="Capture a live webpage snapshot"
            onClick={() => setModal('capture')}
          >
            <Camera size={13} aria-hidden="true" /> Capture
          </button>
          <button
            type="button"
            className="cf-hbtn cf-hbtn--sticker"
            title="Add a decorative sticker to the corkboard (stickers sit under strings and cards)"
            aria-haspopup="dialog"
            onClick={() => setStickerPickerOpen(true)}
          >
            <Sticker size={13} aria-hidden="true" /> Sticker
          </button>
          <div className="cf-vsep" aria-hidden="true" />
          <button
            type="button"
            className={`cf-hbtn cf-hbtn--hier${hierarchyOpen ? ' is-active' : ''}`}
            title="Toggle the priority hierarchy panel"
            aria-pressed={hierarchyOpen}
            onClick={() => setHierarchyOpen((v) => !v)}
          >
            <Network size={13} aria-hidden="true" /> Hierarchy
          </button>
        </div>
      </header>

      <div className="cf-main">
        <div
          ref={canvasRef}
          className="cf-canvas"
          data-cf-board-folder={folder.id}
          onPointerDown={handleCanvasPointerDown}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div ref={worldRef} className="cf-world">
            {/* Board dot grid rides inside the transformed stage so panning and
                zooming never repaint the canvas background. */}
            <div className="cf-grid" aria-hidden="true" />
            {/* Decorative stickers: inside the world (pan/zoom with the board)
                and below strings + cards (z 1 vs 10/20). */}
            <StickerLayer
              stickers={folder.stickers}
              selectedId={selectedStickerId}
              onSelect={selectBoardSticker}
              onMove={(id, x, y) => updateBoardSticker(id, { x, y })}
              onResize={(id, size) => updateBoardSticker(id, { size })}
              onRotate={(id, rot) => updateBoardSticker(id, { rot })}
              onRemove={removeBoardSticker}
              getZoom={() => camRef.current.zoom}
            />
            <svg ref={stringsRef} className="cf-strings" aria-hidden="true" />
            <div ref={cardsLayerRef} className="cf-cards">
              {folder.cards.map((card) => {
                const matches = !trimmedQuery || cardMatchesSearch(card, trimmedQuery)
                const assetKey = card.assetId ?? ''
                return (
                  <CardItem
                    key={card.id}
                    card={card}
                    folderId={folder.id}
                    selected={selectedId === card.id}
                    dimmed={Boolean(trimmedQuery) && !matches}
                    matched={Boolean(trimmedQuery) && matches}
                    assetUrl={assetUrls[assetKey]}
                    refreshing={capturingIds.has(card.id)}
                    registerCardEl={registerCardEl}
                    onCardPointerDown={handleCardPointerDown}
                    onPinDown={handlePinDown}
                    onUpdate={updateCard}
                    onDeleteCard={deleteCardById}
                    onRefreshCapture={handleRefreshCapture}
                    onNotice={onNotice}
                  />
                )
              })}
            </div>
          </div>

          <div className="cf-board-vignette" aria-hidden="true" />

          <div className="cf-zoom" role="group" aria-label="Board zoom controls">
            <button
              type="button"
              className="cf-zoom-btn"
              title="Zoom Out"
              aria-label="Zoom out"
              onClick={() => zoomBy(0.85)}
            >
              <Minus size={13} aria-hidden="true" />
            </button>
            <span ref={zoomReadoutRef} className="cf-zoom-readout" aria-live="polite">
              100%
            </span>
            <button
              type="button"
              className="cf-zoom-btn"
              title="Zoom In"
              aria-label="Zoom in"
              onClick={() => zoomBy(1.18)}
            >
              <Plus size={13} aria-hidden="true" />
            </button>
            <div
              style={{ width: 1, height: 16, background: 'rgba(232,220,200,0.15)', margin: '0 2px' }}
              aria-hidden="true"
            />
            <button
              type="button"
              className="cf-zoom-btn cf-zoom-reset"
              title="Reset View"
              onClick={resetView}
            >
              Reset
            </button>
          </div>

          <div className="cf-board-hint" aria-hidden="true">
            Drag empty board to pan &bull; Scroll to zoom &bull; Press &amp; hold pin to drag string
            &bull; Click/right-click string to snip &bull; Ctrl+C / Ctrl+V copy &amp; paste &bull;
            Delete removes selected
          </div>
        </div>

        {hierarchyOpen && (
          <aside className="cf-hierarchy" aria-label="Priority hierarchy">
            <div className="cf-hier-head">
              <div className="cf-hier-headrow">
                <h3 className="cf-hier-title">Priority Hierarchy</h3>
                <button
                  type="button"
                  className="cf-hier-close"
                  title="Hide priority hierarchy"
                  aria-label="Hide priority hierarchy"
                  onClick={() => setHierarchyOpen(false)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>

              {/* Board overview: one flex-grow segment per tier, sized by count. */}
              <div className="cf-hier-bar" role="group" aria-label="Share of cards per priority tier">
                {folder.cards.length === 0 ? (
                  <span className="cf-hier-seg cf-hier-seg--empty" aria-hidden="true" />
                ) : (
                  <>
                    {CASE_PRIORITY_ORDER.map((tier) => {
                      const count = priorityCounts.counts[tier]
                      if (count === 0) return null
                      const meta = CASE_PRIORITIES[tier]
                      const active = hierPriority === tier
                      const pct = Math.round((count / folder.cards.length) * 100)
                      return (
                        <button
                          key={tier}
                          type="button"
                          className={`cf-hier-seg${active ? ' is-active' : ''}`}
                          data-tier={tier}
                          style={{ flexGrow: count, backgroundColor: meta.dot }}
                          title={`${meta.label}: ${count} of ${folder.cards.length} cards (${pct}%) — click to filter`}
                          aria-label={`${meta.label}: ${count} of ${folder.cards.length} cards, ${pct}%`}
                          aria-pressed={active}
                          onClick={() =>
                            setHierPriority((prev) => (prev === tier ? 'all' : tier))
                          }
                        />
                      )
                    })}
                    {priorityCounts.unassigned > 0 && (
                      <span
                        className="cf-hier-seg cf-hier-seg--unassigned"
                        style={{
                          flexGrow: priorityCounts.unassigned,
                          backgroundColor: 'rgba(232, 220, 200, 0.28)'
                        }}
                        title={`Unassigned: ${priorityCounts.unassigned} of ${folder.cards.length} cards`}
                      />
                    )}
                  </>
                )}
              </div>

              <div className="cf-hier-legend" aria-label="Card counts per tier">
                {CASE_PRIORITY_ORDER.map((tier) => {
                  const count = priorityCounts.counts[tier]
                  const meta = CASE_PRIORITIES[tier]
                  return (
                    <button
                      key={tier}
                      type="button"
                      className={`cf-hier-legend-item${
                        hierPriority === tier ? ' is-active' : ''
                      }${count === 0 ? ' is-zero' : ''}`}
                      title={`Filter by ${meta.label}`}
                      aria-pressed={hierPriority === tier}
                      onClick={() =>
                        setHierPriority((prev) => (prev === tier ? 'all' : tier))
                      }
                    >
                      <span
                        className="cf-hier-legend-dot"
                        style={{ backgroundColor: meta.dot }}
                        aria-hidden="true"
                      />
                      {meta.label}
                      <span className="cf-hier-legend-count">{count}</span>
                    </button>
                  )
                })}
                {priorityCounts.unassigned > 0 && (
                  <span className="cf-hier-legend-item is-static" title="Cards with no known priority">
                    <span
                      className="cf-hier-legend-dot"
                      style={{ backgroundColor: 'rgba(232, 220, 200, 0.35)' }}
                      aria-hidden="true"
                    />
                    Unassigned
                    <span className="cf-hier-legend-count">{priorityCounts.unassigned}</span>
                  </span>
                )}
              </div>
            </div>

            <div className="cf-hier-filters">
              <div className="cf-hier-search">
                <Search size={12} aria-hidden="true" />
                <input
                  className="cf-hier-search-input"
                  type="text"
                  placeholder="Search cards..."
                  aria-label="Search cards in the hierarchy"
                  value={hierQuery}
                  onChange={(e) => setHierQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      e.stopPropagation()
                      if (hierQuery) setHierQuery('')
                      else e.currentTarget.blur()
                    }
                  }}
                />
                {hierQuery && (
                  <button
                    type="button"
                    className="cf-hier-search-clear"
                    title="Clear card search"
                    aria-label="Clear card search"
                    onClick={() => setHierQuery('')}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="cf-hier-pills" role="group" aria-label="Filter by priority tier" data-pill-group="priority">
                <button
                  type="button"
                  className={`cf-pill${hierPriority === 'all' ? ' is-active' : ''}`}
                  data-pill="all"
                  aria-pressed={hierPriority === 'all'}
                  onClick={() => setHierPriority('all')}
                >
                  All
                </button>
                {CASE_PRIORITY_ORDER.map((tier) => {
                  const meta = CASE_PRIORITIES[tier]
                  return (
                    <button
                      key={tier}
                      type="button"
                      className={`cf-pill cf-pill--prio${hierPriority === tier ? ' is-active' : ''}`}
                      data-pill={tier}
                      aria-pressed={hierPriority === tier}
                      onClick={() =>
                        setHierPriority((prev) => (prev === tier ? 'all' : tier))
                      }
                    >
                      <span
                        className="cf-hier-legend-dot"
                        style={{ backgroundColor: meta.dot }}
                        aria-hidden="true"
                      />
                      {meta.label}
                    </button>
                  )
                })}
              </div>

              <div className="cf-hier-pills" role="group" aria-label="Filter by card type" data-pill-group="type">
                <button
                  type="button"
                  className={`cf-pill${hierType === 'all' ? ' is-active' : ''}`}
                  data-pill="all"
                  aria-pressed={hierType === 'all'}
                  onClick={() => setHierType('all')}
                >
                  All
                </button>
                {HIER_TYPE_ORDER.map((type) => (
                  <button
                    key={type}
                    type="button"
                    className={`cf-pill${hierType === type ? ' is-active' : ''}`}
                    data-pill={type}
                    aria-pressed={hierType === type}
                    onClick={() => setHierType((prev) => (prev === type ? 'all' : type))}
                  >
                    {HIER_TYPE_FILTER_LABEL[type]}
                  </button>
                ))}
                <button
                  type="button"
                  className={`cf-pill cf-pill--unlinked${hierUnlinked ? ' is-active' : ''}`}
                  data-pill="unlinked"
                  aria-pressed={hierUnlinked}
                  title="Only cards with no red-string connections"
                  onClick={() => setHierUnlinked((prev) => !prev)}
                >
                  <Unlink size={10} aria-hidden="true" />
                  Unlinked
                </button>
              </div>
            </div>

            {selectedCard && (
              <section
                className="cf-hier-inspector"
                aria-label="Connections of the selected card"
                data-selected-id={selectedCard.id}
              >
                <div className="cf-hier-insp-head">
                  <div className="cf-hier-insp-title">
                    <span className="cf-hier-overline">Selected</span>
                    <span
                      className="cf-hier-insp-name"
                      title={selectedCard.title || 'Untitled'}
                    >
                      <span
                        className="cf-conn-dot"
                        style={{ backgroundColor: priorityMeta(selectedCard.priority).dot }}
                        aria-hidden="true"
                      />
                      {selectedCard.title || 'Untitled'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="cf-hier-addlink"
                    data-hier-menu-trigger="link"
                    title="Connect the selected card to another card"
                    aria-haspopup="menu"
                    aria-expanded={hierMenu?.kind === 'link'}
                    onClick={(e) => {
                      e.stopPropagation()
                      openHierMenu('link', e.currentTarget, selectedCard.id)
                    }}
                  >
                    <Plus size={11} aria-hidden="true" /> Link
                  </button>
                </div>

                {(
                  [
                    { key: 'incoming', label: 'Incoming', rows: incomingLinks },
                    { key: 'outgoing', label: 'Outgoing', rows: outgoingLinks }
                  ] as const
                ).map((group) => (
                  <div
                    key={group.key}
                    className="cf-hier-insp-group"
                    data-group={group.key}
                  >
                    <div
                      className={`cf-hier-conn-title${group.rows.length === 0 ? ' is-empty' : ''}`}
                    >
                      <Network size={11} aria-hidden="true" /> {group.label} ({group.rows.length})
                    </div>
                    {group.rows.length === 0 ? (
                      <p className="cf-hier-conn-hint">
                        {group.key === 'incoming'
                          ? 'No strings point to this card.'
                          : 'No strings leave this card.'}
                      </p>
                    ) : (
                      <div className="cf-conn-list">
                        {group.rows.map(({ link, from, to }) => {
                          const other = group.key === 'incoming' ? from : to
                          const otherLabel = other.title || 'Untitled'
                          const fromLabel = from.title || 'Untitled'
                          const toLabel = to.title || 'Untitled'
                          return (
                            <div
                              key={link.id}
                              className="cf-conn-row"
                              data-link-id={link.id}
                              data-other-id={other.id}
                              data-direction={group.key}
                            >
                              <button
                                type="button"
                                className="cf-conn-card"
                                title={`Center ${otherLabel} on the board`}
                                onClick={() => focusCardSmooth(other.id)}
                              >
                                <span
                                  className="cf-conn-dot"
                                  style={{ backgroundColor: priorityMeta(other.priority).dot }}
                                  aria-hidden="true"
                                />
                                <span>{otherLabel}</span>
                              </button>
                              <button
                                type="button"
                                className="cf-conn-snip"
                                title="Unlink"
                                aria-label={`Snip thread between ${fromLabel} and ${toLabel}`}
                                onClick={() => snipLink(link.id)}
                              >
                                &times;
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}

            <div
              ref={hierarchyRef}
              className="cf-hier-content"
              onMouseLeave={() => setHoverEmphasis(null)}
            >
              {folder.cards.length === 0 ? (
                <p className="cf-hier-empty">
                  No evidence pinned yet. Add cards to see the priority hierarchy.
                </p>
              ) : hierTiers.length === 0 ? (
                <div className="cf-hier-nomatch">
                  <p>No cards match these filters.</p>
                  <button type="button" className="cf-hier-clear" onClick={clearHierFilters}>
                    Clear filters
                  </button>
                </div>
              ) : (
                <>
                  {hierFiltersActive && (
                    <div className="cf-hier-summary">
                      <span>
                        Showing {hierMatchCount} of {folder.cards.length} cards
                      </span>
                      <button type="button" className="cf-hier-clear" onClick={clearHierFilters}>
                        Clear filters
                      </button>
                    </div>
                  )}
                  {hierTiers.map((group) => (
                    <div
                      key={group.key}
                      className={`cf-tier${group.key === 'unassigned' ? ' cf-tier--unassigned' : ''}`}
                      data-tier={group.key}
                    >
                      <div className="cf-tier-head">
                        <span
                          className="cf-tier-dot"
                          style={{ backgroundColor: group.dot }}
                          aria-hidden="true"
                        />
                        {group.label} ({group.cards.length})
                      </div>
                      <div className="cf-tier-items">
                        {group.cards.map((c) => {
                          const title = c.title || 'Untitled'
                          const meta = priorityMeta(c.priority)
                          const links = linkCounts.get(c.id) ?? 0
                          const snippet = caseCardSnippet(c)
                          const isSelected = selectedCard?.id === c.id
                          const prioOpen = hierMenu?.kind === 'priority' && hierMenu.cardId === c.id
                          return (
                            <div
                              key={c.id}
                              className={`cf-tier-card${isSelected ? ' is-selected' : ''}`}
                              data-card-id={c.id}
                              data-priority={c.priority}
                              data-card-type={c.type}
                              onMouseEnter={() => setHoverEmphasis(c.id)}
                              onMouseLeave={() => {
                                if (hoverCardIdRef.current === c.id) setHoverEmphasis(null)
                              }}
                              onClick={() => focusCardSmooth(c.id)}
                            >
                              <button
                                type="button"
                                className="cf-hier-prio"
                                data-hier-menu-trigger="priority"
                                style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                                title={`Priority: ${meta.label} — click to change`}
                                aria-label={`Change priority for ${title}, currently ${meta.label}`}
                                aria-haspopup="menu"
                                aria-expanded={prioOpen}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  openHierMenu('priority', e.currentTarget, c.id)
                                }}
                              >
                                <ChevronDown size={10} aria-hidden="true" />
                              </button>
                              <div className="cf-tier-body">
                                <div className="cf-tier-card-head">
                                  <button
                                    type="button"
                                    className="cf-tier-card-btn"
                                    title={`Center ${title} on the board`}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      focusCardSmooth(c.id)
                                    }}
                                  >
                                    {title}
                                  </button>
                                  <span className="cf-tier-type">
                                    {CARD_TYPE_LABEL[c.type] ?? c.type}
                                  </span>
                                </div>
                                <div className="cf-tier-meta">
                                  <span
                                    className={`cf-tier-snippet${snippet ? '' : ' is-empty'}`}
                                    title={snippet || undefined}
                                  >
                                    {snippet || 'No text'}
                                  </span>
                                  {links > 0 ? (
                                    <span
                                      className="cf-tier-links"
                                      title={`${links} connection${links === 1 ? '' : 's'}`}
                                    >
                                      {links} {links === 1 ? 'link' : 'links'}
                                    </span>
                                  ) : (
                                    <span
                                      className="cf-tier-links is-unlinked"
                                      title="No connections yet"
                                    >
                                      Unlinked
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          </aside>
        )}
      </div>

      {hierMenu && menuCard && (
        <div
          className={`cf-hier-menu${hierMenu.kind === 'link' ? ' cf-hier-menu--link' : ''}`}
          role="menu"
          aria-label={hierMenu.kind === 'link' ? 'Link to another card' : 'Change priority'}
          data-menu-kind={hierMenu.kind}
          style={{
            left: hierMenu.x,
            top: hierMenu.y,
            width: hierMenu.kind === 'link' ? 232 : 170
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {hierMenu.kind === 'priority' ? (
            <>
              <div className="cf-hier-menu-title">Priority</div>
              {CASE_PRIORITY_ORDER.map((p) => {
                const meta = CASE_PRIORITIES[p]
                const active = menuCard.priority === p
                return (
                  <button
                    key={p}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={`cf-hier-menu-item${active ? ' is-active' : ''}`}
                    data-priority-option={p}
                    onClick={() => {
                      updateCard(menuCard.id, { priority: p })
                      setHierMenu(null)
                    }}
                  >
                    <span
                      className="cf-hier-menu-dot"
                      style={{ backgroundColor: meta.dot }}
                      aria-hidden="true"
                    />
                    <span className="cf-hier-menu-label">{meta.label}</span>
                    {active && (
                      <span className="cf-hier-menu-check" aria-hidden="true">
                        <Check size={12} />
                      </span>
                    )}
                  </button>
                )
              })}
            </>
          ) : (
            <>
              <div className="cf-hier-menu-title">Link to&hellip;</div>
              <div className="cf-hier-menu-list">
                {menuLinkTargets.length === 0 ? (
                  <p className="cf-hier-menu-empty">
                    {folder.cards.length <= 1
                      ? 'Add another card to link to.'
                      : 'Already linked to every other card.'}
                  </p>
                ) : (
                  menuLinkTargets.map((target) => {
                    const targetTitle = target.title || 'Untitled'
                    return (
                      <button
                        key={target.id}
                        type="button"
                        role="menuitem"
                        className="cf-hier-menu-item"
                        data-link-target={target.id}
                        title={`Link ${menuCard.title || 'Untitled'} → ${targetTitle}`}
                        onClick={() => {
                          const fromId = menuCard.id
                          const folderId = folderRef.current.id
                          setHierMenu(null)
                          applyHubRef.current((h) => addCaseLink(h, folderId, fromId, target.id))
                        }}
                      >
                        <span
                          className="cf-hier-menu-dot"
                          style={{ backgroundColor: priorityMeta(target.priority).dot }}
                          aria-hidden="true"
                        />
                        <span className="cf-hier-menu-label">{targetTitle}</span>
                        <span className="cf-hier-menu-type">
                          {HIER_TYPE_FILTER_LABEL[target.type] ?? target.type}
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
            </>
          )}
        </div>
      )}

      {modal === 'webpage' && (
        <WebpageModal onAdd={modalHandlers.addWebpage} onClose={() => setModal(null)} />
      )}
      {modal === 'image' && (
        <ImageModal
          onAddUrl={modalHandlers.addImageUrl}
          onAddFile={modalHandlers.addImageFile}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'capture' && (
        <CaptureModal
          initialUrl={captureUrl}
          onCapture={modalHandlers.addCapture}
          onClose={() => setModal(null)}
        />
      )}
      {stickerPickerOpen && (
        <StickerPicker
          title="Add sticker to the board"
          count={folder.stickers.length}
          limit={CASE_LIMITS.stickers}
          onPick={addBoardSticker}
          onClose={() => setStickerPickerOpen(false)}
        />
      )}
    </section>
  )
}
