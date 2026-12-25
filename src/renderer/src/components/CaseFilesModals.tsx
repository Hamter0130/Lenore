import React, { useEffect, useRef, useState } from 'react'
import {
  CalendarDays,
  Camera,
  FileText,
  Globe,
  Image as ImageIcon,
  SlidersHorizontal,
  Trash2,
  Upload
} from 'lucide-react'
import type { CaseEvent, CaseFolder } from '../../../shared/types'
import { FOLDER_COLORS } from '../../../shared/caseFiles'

/**
 * Escape-to-close + focus trap-lite for Case Files dialogs. The listener is
 * scoped to the modal's lifetime and stops propagation so the board's own
 * Escape handler (deselect) does not also fire.
 */
function useModalEscape(onClose: () => void): void {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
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
}

interface BackdropProps {
  children: React.ReactNode
  onClose: () => void
  labelledBy?: string
}

const ModalBackdrop: React.FC<BackdropProps> = ({ children, onClose, labelledBy }) => (
  <div
    className="cf-modal-backdrop"
    onPointerDown={(e) => {
      if (e.target === e.currentTarget) onClose()
    }}
    onContextMenu={(e) => e.stopPropagation()}
  >
    <div className="cf-modal" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
      {children}
    </div>
  </div>
)

// ---------------------------------------------------------------------------
// Folder create / customize (rename, recolor, reorder hint, two-step delete)
// ---------------------------------------------------------------------------

interface FolderModalProps {
  mode: 'create' | 'edit'
  folder?: CaseFolder | null
  folderCount: number
  onSave: (input: { name: string; colorHex: string }) => void
  onDelete?: () => void
  onClose: () => void
}

export const FolderModal: React.FC<FolderModalProps> = ({
  mode,
  folder,
  folderCount,
  onSave,
  onDelete,
  onClose
}) => {
  const editing = mode === 'edit' && Boolean(folder)
  const initialHex = editing
    ? folder!.color
    : FOLDER_COLORS[folderCount % FOLDER_COLORS.length].hex
  const [name, setName] = useState(editing ? folder!.name : '')
  const [colorHex, setColorHex] = useState(initialHex)
  const [confirming, setConfirming] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useModalEscape(onClose)

  useEffect(() => {
    const id = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 50)
    return () => window.clearTimeout(id)
  }, [])

  const isLastFolder = editing && folderCount <= 1
  const cardCount = folder?.cards.length ?? 0

  const submit = (): void => {
    const cleanName = name.trim().toUpperCase() || 'UNTITLED'
    onSave({ name: cleanName, colorHex })
  }

  return (
    <ModalBackdrop onClose={onClose} labelledBy="cf-folder-modal-title">
      <h3 id="cf-folder-modal-title" className="cf-modal-title">
        <SlidersHorizontal size={14} aria-hidden="true" />
        {editing ? 'Customize Folder' : 'New Case Folder'}
      </h3>

      <label className="cf-field-label" htmlFor="cf-folder-name">
        Folder Label
      </label>
      <input
        id="cf-folder-name"
        ref={inputRef}
        className="cf-field cf-field--name cf-field--mb-sm"
        type="text"
        maxLength={22}
        value={name}
        placeholder="e.g., RESEARCH, ALPHAS..."
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          }
        }}
      />
      <p className="cf-field-hint" style={{ marginTop: 0 }}>
        Up to 22 characters. Labels are shown uppercase on the folder tab.
      </p>

      <div className="cf-color-head">
        <span className="cf-field-label">Dossier Color</span>
        <span className="cf-color-current" aria-live="polite">
          {FOLDER_COLORS.find((c) => c.hex === colorHex)?.name ?? 'Custom color'}
        </span>
      </div>
      <div className="cf-swatches" role="group" aria-label="Folder color">
        {FOLDER_COLORS.map((c) => (
          <button
            key={c.hex}
            type="button"
            className={`cf-swatch${colorHex === c.hex ? ' is-selected' : ''}`}
            style={{ backgroundColor: c.hex }}
            title={c.name}
            aria-label={c.name}
            aria-pressed={colorHex === c.hex}
            onClick={() => setColorHex(c.hex)}
          />
        ))}
      </div>

      <div className="cf-modal-foot cf-modal-foot--split">
        {editing && onDelete ? (
          confirming ? (
            <div className="cf-modal-foot-right" style={{ marginLeft: 0 }}>
              <button type="button" className="cf-btn cf-btn--ghost" onClick={() => setConfirming(false)}>
                Keep
              </button>
              <button type="button" className="cf-btn cf-btn--red" onClick={onDelete}>
                {isLastFolder ? 'Clear folder' : 'Delete folder'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="cf-btn cf-btn--danger-text"
              onClick={() => setConfirming(true)}
              title={
                isLastFolder
                  ? 'The last folder cannot be removed; deleting clears it'
                  : 'Delete this folder and its cards'
              }
            >
              <Trash2 size={13} aria-hidden="true" /> Delete
            </button>
          )
        ) : (
          <span />
        )}
        {!(editing && onDelete && confirming) && (
          <div className="cf-modal-foot-right">
            <button type="button" className="cf-btn cf-btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="cf-btn cf-btn--brass" onClick={submit}>
              Save
            </button>
          </div>
        )}
      </div>

      {confirming && (
        <p className="cf-modal-note" style={{ marginTop: 10, marginBottom: 0 }}>
          {isLastFolder
            ? `This is the last folder. Clearing it removes ${cardCount} card${cardCount === 1 ? '' : 's'} and keeps a fresh empty folder.`
            : `Delete "${folder?.name}" and its ${cardCount} card${cardCount === 1 ? '' : 's'}? Its red strings go too.`}
        </p>
      )}
    </ModalBackdrop>
  )
}

// ---------------------------------------------------------------------------
// Calendar & Google sync
// ---------------------------------------------------------------------------

interface CalendarModalProps {
  events: CaseEvent[]
  gcalClientId: string
  onAddEvent: (text: string) => void
  onRemoveEvent: (eventId: string) => void
  onSaveGcal: (clientId: string) => void
  onClose: () => void
}

export const CalendarModal: React.FC<CalendarModalProps> = ({
  events,
  gcalClientId,
  onAddEvent,
  onRemoveEvent,
  onSaveGcal,
  onClose
}) => {
  const [eventText, setEventText] = useState('')
  const [clientId, setClientId] = useState(gcalClientId)
  const eventInputRef = useRef<HTMLInputElement>(null)

  useModalEscape(onClose)

  useEffect(() => {
    const id = window.setTimeout(() => eventInputRef.current?.focus(), 50)
    return () => window.clearTimeout(id)
  }, [])

  const add = (): void => {
    const text = eventText.trim()
    if (!text) return
    onAddEvent(text)
    setEventText('')
    eventInputRef.current?.focus()
  }

  return (
    <ModalBackdrop onClose={onClose} labelledBy="cf-calendar-modal-title">
      <h3 id="cf-calendar-modal-title" className="cf-modal-title">
        <CalendarDays size={14} aria-hidden="true" />
        Calendar &amp; Google Sync
      </h3>

      <label className="cf-field-label" htmlFor="cf-new-event">
        Add Quick Event / Deadline
      </label>
      <div className="cf-event-form">
        <input
          id="cf-new-event"
          ref={eventInputRef}
          className="cf-field"
          type="text"
          maxLength={200}
          value={eventText}
          placeholder="e.g., Review leads..."
          onChange={(e) => setEventText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add()
            }
          }}
        />
        <button type="button" className="cf-btn cf-btn--brass" onClick={add} disabled={!eventText.trim()}>
          Add
        </button>
      </div>

      {events.length > 0 && (
        <div className="cf-event-rows" aria-label="Scheduled items">
          {events.map((ev) => (
            <div key={ev.id} className="cf-event">
              <span className="cf-event-text">
                &bull; {ev.text}
                {ev.date ? <span style={{ opacity: 0.55 }}> &middot; {ev.date}</span> : null}
              </span>
              <button
                type="button"
                className="cf-event-del"
                title="Remove item"
                aria-label={`Remove ${ev.text}`}
                onClick={() => onRemoveEvent(ev.id)}
              >
                &times;
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="cf-modal-section">
        <label className="cf-field-label" htmlFor="cf-gcal-client-id">
          Google Calendar OAuth Client ID
        </label>
        <input
          id="cf-gcal-client-id"
          className="cf-field cf-field--mb-sm"
          type="text"
          maxLength={200}
          spellCheck={false}
          value={clientId}
          placeholder="xxxx.apps.googleusercontent.com"
          onChange={(e) => setClientId(e.target.value)}
        />
        <p className="cf-field-hint">
          {gcalClientId
            ? 'Client ID configured. Stored locally on this board for OAuth sync wiring.'
            : 'Save your Client ID for extension/OAuth sync. Local schedule items stay persisted automatically.'}
        </p>
        <div className="cf-modal-foot">
          <button type="button" className="cf-btn cf-btn--ghost" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="cf-btn cf-btn--olive"
            onClick={() => {
              onSaveGcal(clientId)
              onClose()
            }}
          >
            Save Sync
          </button>
        </div>
      </div>
    </ModalBackdrop>
  )
}

// ---------------------------------------------------------------------------
// Image modal (remote URL or local upload)
// ---------------------------------------------------------------------------

interface ImageModalProps {
  onAddUrl: (rawUrl: string) => Promise<string | null> | string | null
  onAddFile: (file: File) => Promise<string | null> | string | null
  onClose: () => void
}

export const ImageModal: React.FC<ImageModalProps> = ({ onAddUrl, onAddFile, onClose }) => {
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const urlRef = useRef<HTMLInputElement>(null)
  const aliveRef = useRef(true)

  useModalEscape(() => {
    if (!busy) onClose()
  })

  useEffect(() => {
    aliveRef.current = true
    const id = window.setTimeout(() => urlRef.current?.focus(), 50)
    return () => {
      aliveRef.current = false
      window.clearTimeout(id)
    }
  }, [])

  const finish = (err: string | null): void => {
    if (!aliveRef.current) return
    setBusy(false)
    if (err) setError(err)
    else onClose()
  }

  const addFromUrl = async (): Promise<void> => {
    if (busy) return
    const raw = url.trim()
    if (!raw) {
      setError('Paste an image URL or upload a local image first.')
      return
    }
    setError(null)
    setBusy(true)
    try {
      finish(await onAddUrl(raw))
    } catch {
      finish('Could not pin that image.')
    }
  }

  const addFromFile = async (file: File | undefined): Promise<void> => {
    if (!file || busy) return
    setError(null)
    setBusy(true)
    try {
      finish(await onAddFile(file))
    } catch {
      finish('Could not read that image file.')
    }
  }

  return (
    <ModalBackdrop onClose={() => !busy && onClose()} labelledBy="cf-image-modal-title">
      <h3 id="cf-image-modal-title" className="cf-modal-title">
        <ImageIcon size={14} aria-hidden="true" />
        Pin Evidence Photo
      </h3>

      <label className="cf-field-label" htmlFor="cf-img-url">
        Paste Image URL
      </label>
      <input
        id="cf-img-url"
        ref={urlRef}
        className="cf-field cf-field--mb-sm"
        type="text"
        value={url}
        placeholder="https://..."
        spellCheck={false}
        onChange={(e) => {
          setUrl(e.target.value)
          if (error) setError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void addFromUrl()
          }
        }}
      />
      <div className="cf-swirl">&mdash; OR &mdash;</div>
      <label className="cf-upload">
        <span className="cf-upload-inner">
          <Upload size={13} aria-hidden="true" /> Upload Local Image
        </span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/x-icon,image/*"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            void addFromFile(file)
          }}
        />
      </label>
      {error && (
        <p className="cf-modal-error" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}
      <div className="cf-modal-foot">
        <button type="button" className="cf-btn cf-btn--ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="cf-btn cf-btn--rust"
          onClick={() => void addFromUrl()}
          disabled={busy}
        >
          {busy ? 'Saving...' : 'Pin Photo'}
        </button>
      </div>
    </ModalBackdrop>
  )
}

// ---------------------------------------------------------------------------
// Webpage embed modal
// ---------------------------------------------------------------------------

interface WebpageModalProps {
  onAdd: (input: { title: string; url: string }) => string | null
  onClose: () => void
}

export const WebpageModal: React.FC<WebpageModalProps> = ({ onAdd, onClose }) => {
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const urlRef = useRef<HTMLInputElement>(null)

  useModalEscape(onClose)

  useEffect(() => {
    const id = window.setTimeout(() => urlRef.current?.focus(), 50)
    return () => window.clearTimeout(id)
  }, [])

  const submit = (): void => {
    const raw = url.trim()
    if (!raw) {
      setError('Enter a webpage URL (http or https).')
      return
    }
    const err = onAdd({ title: title.trim(), url: raw })
    if (err) setError(err)
    else onClose()
  }

  return (
    <ModalBackdrop onClose={onClose} labelledBy="cf-webpage-modal-title">
      <h3 id="cf-webpage-modal-title" className="cf-modal-title">
        <Globe size={14} aria-hidden="true" />
        Pin Live Webpage
      </h3>

      <label className="cf-field-label" htmlFor="cf-web-title">
        Webpage Title (optional)
      </label>
      <input
        id="cf-web-title"
        className="cf-field cf-field--mb-sm"
        type="text"
        maxLength={140}
        value={title}
        placeholder="e.g., Wikipedia Lead, Docs..."
        onChange={(e) => setTitle(e.target.value)}
      />

      <label className="cf-field-label" htmlFor="cf-web-url">
        Webpage URL
      </label>
      <input
        id="cf-web-url"
        ref={urlRef}
        className="cf-field cf-field--mb-sm"
        type="text"
        value={url}
        placeholder="https://example.com"
        spellCheck={false}
        onChange={(e) => {
          setUrl(e.target.value)
          if (error) setError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          }
        }}
      />
      <p className="cf-field-hint">
        Embeds the page live on the board. Some sites block iframe previews for security — you can
        still open them in a new tab from the card header.
      </p>
      {error && (
        <p className="cf-modal-error" role="alert">
          {error}
        </p>
      )}
      <div className="cf-modal-foot">
        <button type="button" className="cf-btn cf-btn--ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="cf-btn cf-btn--violet" onClick={submit}>
          Pin Webpage
        </button>
      </div>
    </ModalBackdrop>
  )
}

// ---------------------------------------------------------------------------
// Live web capture modal (legacy capture snapshots kept as capture cards)
// ---------------------------------------------------------------------------

interface CaptureModalProps {
  initialUrl: string
  onCapture: (rawUrl: string) => string | null
  onClose: () => void
}

export const CaptureModal: React.FC<CaptureModalProps> = ({ initialUrl, onCapture, onClose }) => {
  const [url, setUrl] = useState(initialUrl)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useModalEscape(onClose)

  useEffect(() => {
    const id = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 50)
    return () => window.clearTimeout(id)
  }, [])

  const submit = (): void => {
    const raw = url.trim()
    if (!raw) {
      setError('Enter the page URL to capture (http or https).')
      return
    }
    const err = onCapture(raw)
    if (err) setError(err)
    else onClose()
  }

  return (
    <ModalBackdrop onClose={onClose} labelledBy="cf-capture-modal-title">
      <h3 id="cf-capture-modal-title" className="cf-modal-title">
        <Camera size={14} aria-hidden="true" />
        Capture Live Webpage
      </h3>

      <label className="cf-field-label" htmlFor="cf-capture-url">
        Page URL
      </label>
      <input
        id="cf-capture-url"
        ref={inputRef}
        className="cf-field cf-field--mb-sm"
        type="text"
        value={url}
        placeholder="https://example.com"
        spellCheck={false}
        onChange={(e) => {
          setUrl(e.target.value)
          if (error) setError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          }
        }}
      />
      <p className="cf-field-hint">
        Lenore loads the page in an offscreen, shield-protected view and pins a snapshot card.
        Refresh it anytime from the card, or set it to auto-refresh. Use &ldquo;Add current tab to
        Case Files&rdquo; in the Command Bar to pin the page you are browsing.
      </p>
      {error && (
        <p className="cf-modal-error" role="alert">
          {error}
        </p>
      )}
      <div className="cf-modal-foot">
        <button type="button" className="cf-btn cf-btn--ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="cf-btn cf-btn--capture-cta cf-btn--red" onClick={submit}>
          <FileText size={13} aria-hidden="true" />
          Capture Snapshot
        </button>
      </div>
    </ModalBackdrop>
  )
}
