import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CaseSticker, Easel } from '../../../shared/types'
import {
  addCaseEvent,
  addCaseFolder,
  addCaseSticker,
  buildCaseFilesExport,
  deleteCaseFolder,
  ensureCaseFilesHub,
  mergeCaseFilesImport,
  moveCaseFolder,
  openCaseFolder,
  parseCaseFilesExport,
  removeCaseEvent,
  removeCaseSticker,
  setCaseHubTitle,
  setGcalClientId,
  updateCaseFolder,
  updateCaseSticker,
  type CaseHub,
  type CaseStickerInput
} from '../../../shared/caseFiles'
import { dataUrlToBlob, loadCaseAssetDataUrls, saveCaseAsset } from '../caseFilesAssets'
import { CaseFilesBoard } from './CaseFilesBoard'
import { CaseFilesHome } from './CaseFilesHome'
import { CalendarModal, FolderModal } from './CaseFilesModals'
import './caseFiles.css'

interface CaseFilesViewProps {
  easel: Easel
  /** URL of the tab this view belongs to (prefills the Capture modal). */
  activePageUrl?: string | null
}

type FolderModalState = { mode: 'create' } | { mode: 'edit'; folderId: string } | null

interface Notice {
  text: string
  kind: 'info' | 'error'
}

/** Import guard: exports embed base64 assets, so allow generous but bounded files. */
const IMPORT_FILE_LIMIT = 80 * 1024 * 1024

/**
 * Stable content fingerprint of a hub, ignoring `updatedAt` (main stamps it on
 * every save). Used to tell our own pushed edits apart from snapshots that
 * carry changes made elsewhere (migration hook, context-menu pin, ...).
 */
function hubFingerprint(hub: CaseHub): string {
  return JSON.stringify({ ...hub, updatedAt: 0 })
}

function exportFileName(title: string): string {
  const base = (title || 'case-files')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  return `${base || 'case-files'}.casefiles.json`
}

/**
 * Case Files container for one Easel record. Owns the hub state, pushes every
 * change to main through the existing `updateEasel` channel, adopts snapshots
 * that changed elsewhere, and switches between the folder hub and a board.
 */
export const CaseFilesView: React.FC<CaseFilesViewProps> = ({ easel, activePageUrl }) => {
  const [hub, setHub] = useState<CaseHub>(() => ensureCaseFilesHub(easel))
  const hubRef = useRef(hub)
  // Fingerprints of hubs we pushed that main has not echoed back yet (in order).
  const pendingFpsRef = useRef<string[]>([])
  // Fingerprint of the last hub adopted from the `easel` prop / initial state.
  const adoptedFpRef = useRef<string>(hubFingerprint(hub))

  const [folderModal, setFolderModal] = useState<FolderModalState>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [exporting, setExporting] = useState(false)

  const noticeTimerRef = useRef<number | null>(null)
  const exportingRef = useRef(false)

  const showNotice = useCallback((text: string, kind: 'info' | 'error' = 'info'): void => {
    setNotice({ text, kind })
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(
      () => {
        noticeTimerRef.current = null
        setNotice(null)
      },
      kind === 'error' ? 5200 : 3600
    )
  }, [])

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current)
        noticeTimerRef.current = null
      }
    }
  }, [])

  /**
   * Adopts the hub from the latest snapshot. Main echoes our own pushes back
   * (normalized, with a fresh `updatedAt`), so those are skipped by
   * fingerprint. Anything else (migration rewrite, context-menu pin, another
   * window) is newer and replaces local state.
   */
  useEffect(() => {
    const normalized = ensureCaseFilesHub(easel)
    const fp = hubFingerprint(normalized)
    const pending = pendingFpsRef.current
    const echoIdx = pending.indexOf(fp)
    if (echoIdx >= 0) {
      pending.splice(0, echoIdx + 1)
      return
    }
    pending.length = 0
    if (fp === adoptedFpRef.current) return
    adoptedFpRef.current = fp
    hubRef.current = normalized
    setHub(normalized)
  }, [easel])

  /** Pushes a new hub to local state and to main synchronously. */
  const commit = useCallback((next: CaseHub): void => {
    const prev = hubRef.current
    if (next === prev) return
    hubRef.current = next
    const fp = hubFingerprint(next)
    const pending = pendingFpsRef.current
    pending.push(fp)
    if (pending.length > 32) pending.splice(0, pending.length - 32)
    setHub(next)
    try {
      window.lenore.updateEasel(next)
    } catch {
      // Bridge unavailable (window tearing down): local state still updated.
    }
  }, [])

  /**
   * Applies a pure shared mutator to the latest hub, commits the result and
   * returns it (callers rely on the synchronous return, e.g. to inspect
   * remaining asset references).
   */
  const applyHub = useCallback(
    (updater: (prev: CaseHub) => CaseHub): CaseHub => {
      const prev = hubRef.current
      let next: CaseHub
      try {
        next = updater(prev)
      } catch {
        return prev
      }
      if (!next || next === prev) return prev
      commit(next)
      return next
    },
    [commit]
  )

  const activeFolder = useMemo(
    () => hub.folders.find((f) => f.id === hub.activeFolderId) ?? null,
    [hub.folders, hub.activeFolderId]
  )

  const editingFolder = useMemo(() => {
    if (!folderModal || folderModal.mode !== 'edit') return null
    return hub.folders.find((f) => f.id === folderModal.folderId) ?? null
  }, [folderModal, hub.folders])

  // The folder being edited was deleted elsewhere: close the modal.
  useEffect(() => {
    if (folderModal?.mode === 'edit' && !editingFolder) setFolderModal(null)
  }, [folderModal, editingFolder])

  // ---- Hub / folder handlers ------------------------------------------------

  const handleOpenFolder = useCallback(
    (folderId: string): void => {
      applyHub((h) => openCaseFolder(h, folderId))
    },
    [applyHub]
  )

  const handleBack = useCallback((): void => {
    applyHub((h) => openCaseFolder(h, null))
  }, [applyHub])

  const handleRename = useCallback(
    (title: string): void => {
      applyHub((h) => setCaseHubTitle(h, title))
    },
    [applyHub]
  )

  const handleMoveFolder = useCallback(
    (folderId: string, delta: number): void => {
      applyHub((h) => moveCaseFolder(h, folderId, delta))
    },
    [applyHub]
  )

  const handleRemoveEvent = useCallback(
    (eventId: string): void => {
      applyHub((h) => removeCaseEvent(h, eventId))
    },
    [applyHub]
  )

  const handleSaveFolder = useCallback(
    (input: { name: string; colorHex: string }): void => {
      if (folderModal?.mode === 'edit') {
        const folderId = folderModal.folderId
        applyHub((h) => updateCaseFolder(h, folderId, { name: input.name, colorHex: input.colorHex }))
        setFolderModal(null)
        return
      }
      applyHub((h) => addCaseFolder(h, { name: input.name, colorHex: input.colorHex }))
      setFolderModal(null)
    },
    [applyHub, folderModal]
  )

  const handleDeleteFolder = useCallback((): void => {
    if (folderModal?.mode !== 'edit') return
    const folderId = folderModal.folderId
    applyHub((h) => deleteCaseFolder(h, folderId))
    setFolderModal(null)
    showNotice('Folder deleted.')
  }, [applyHub, folderModal, showNotice])

  // ---- Table stickers (hub surface) -------------------------------------------

  const handleAddTableSticker = useCallback(
    (input: CaseStickerInput): string | null => {
      const before = hubRef.current.tableStickers.length
      const next = applyHub((h) => addCaseSticker(h, { surface: 'table' }, input))
      if (next.tableStickers.length <= before) return null
      return next.tableStickers[next.tableStickers.length - 1].id
    },
    [applyHub]
  )

  const handleUpdateTableSticker = useCallback(
    (stickerId: string, patch: Partial<Pick<CaseSticker, 'x' | 'y' | 'size' | 'rot'>>): void => {
      applyHub((h) => updateCaseSticker(h, { surface: 'table' }, stickerId, patch))
    },
    [applyHub]
  )

  const handleRemoveTableSticker = useCallback(
    (stickerId: string): void => {
      applyHub((h) => removeCaseSticker(h, { surface: 'table' }, stickerId))
    },
    [applyHub]
  )

  // ---- Export / import --------------------------------------------------------

  const handleExport = useCallback(async (): Promise<void> => {
    if (exportingRef.current) return
    exportingRef.current = true
    setExporting(true)
    let objectUrl = ''
    try {
      const h = hubRef.current
      const ids: string[] = []
      for (const folder of h.folders) {
        for (const card of folder.cards) {
          if ((card.type === 'image' || card.type === 'pdf') && card.assetId) ids.push(card.assetId)
        }
      }
      const assets = ids.length > 0 ? await loadCaseAssetDataUrls(ids) : {}
      const text = buildCaseFilesExport(h, assets)
      const blob = new Blob([text], { type: 'application/json' })
      objectUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objectUrl
      a.download = exportFileName(h.title)
      a.rel = 'noopener'
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      showNotice('Case Files export downloaded.')
    } catch {
      showNotice('Could not export this Case Files board.', 'error')
    } finally {
      if (objectUrl) {
        const url = objectUrl
        window.setTimeout(() => URL.revokeObjectURL(url), 5000)
      }
      exportingRef.current = false
      setExporting(false)
    }
  }, [showNotice])

  const handleImportFile = useCallback(
    async (file: File): Promise<void> => {
      if (!file) return
      if (file.size > IMPORT_FILE_LIMIT) {
        showNotice('That file is too large to import (80 MB max).', 'error')
        return
      }
      let text = ''
      try {
        text = await file.text()
      } catch {
        showNotice('Could not read that file.', 'error')
        return
      }
      const parsed = parseCaseFilesExport(text)
      if (!parsed) {
        showNotice("That file isn't a valid Lenore Case Files export.", 'error')
        return
      }
      // Binary assets arrive as data URLs; store each as a Blob in IndexedDB
      // under the same assetId the cards reference. Image cards also keep an
      // inline fallback, so a failed write only loses the PDF preview.
      let assetsStored = 0
      for (const [assetId, dataUrl] of Object.entries(parsed.assets)) {
        const blob = dataUrlToBlob(dataUrl)
        if (!blob) continue
        const ok = await saveCaseAsset({
          id: assetId,
          blob,
          name: assetId,
          mime: blob.type || 'application/octet-stream'
        }).catch(() => false)
        if (ok) assetsStored += 1
      }
      const cardCount = parsed.folders.reduce((sum, f) => sum + f.cards.length, 0)
      applyHub((h) => mergeCaseFilesImport(h, parsed))
      showNotice(
        `Imported ${parsed.folders.length} ${parsed.folders.length === 1 ? 'folder' : 'folders'} with ${cardCount} ${cardCount === 1 ? 'card' : 'cards'}.`
      )
      void assetsStored
    },
    [applyHub, showNotice]
  )

  // ---- Render ---------------------------------------------------------------

  return (
    <div className="cf-root">
      <div className="cf-grain" aria-hidden="true" />

      {activeFolder ? (
        <CaseFilesBoard
          key={activeFolder.id}
          hub={hub}
          folder={activeFolder}
          applyHub={applyHub}
          onBack={handleBack}
          onEditFolder={(folderId) => setFolderModal({ mode: 'edit', folderId })}
          onNotice={showNotice}
          activePageUrl={activePageUrl}
        />
      ) : (
        <CaseFilesHome
          hub={hub}
          onOpenFolder={handleOpenFolder}
          onEditFolder={(folderId) =>
            setFolderModal(folderId ? { mode: 'edit', folderId } : { mode: 'create' })
          }
          onMoveFolder={handleMoveFolder}
          onRename={handleRename}
          onOpenCalendar={() => setCalendarOpen(true)}
          onRemoveEvent={handleRemoveEvent}
          onNewFolder={() => setFolderModal({ mode: 'create' })}
          onExport={handleExport}
          onImportFile={handleImportFile}
          exporting={exporting}
          onAddSticker={handleAddTableSticker}
          onUpdateSticker={handleUpdateTableSticker}
          onRemoveSticker={handleRemoveTableSticker}
        />
      )}

      {notice && (
        <div
          className={`cf-notice${notice.kind === 'error' ? ' is-error' : ''}`}
          role={notice.kind === 'error' ? 'alert' : 'status'}
          aria-live={notice.kind === 'error' ? 'assertive' : 'polite'}
        >
          <span className="cf-notice-text">{notice.text}</span>
          <button
            type="button"
            className="cf-notice-close"
            aria-label="Dismiss notification"
            title="Dismiss"
            onClick={() => setNotice(null)}
          >
            &times;
          </button>
        </div>
      )}

      {folderModal && (folderModal.mode === 'create' || editingFolder) && (
        <FolderModal
          mode={folderModal.mode}
          folder={editingFolder}
          folderCount={hub.folders.length}
          onSave={handleSaveFolder}
          onDelete={folderModal.mode === 'edit' ? handleDeleteFolder : undefined}
          onClose={() => setFolderModal(null)}
        />
      )}

      {calendarOpen && (
        <CalendarModal
          events={hub.events}
          gcalClientId={hub.gcalClientId}
          onAddEvent={(text) => applyHub((h) => addCaseEvent(h, text))}
          onRemoveEvent={handleRemoveEvent}
          onSaveGcal={(clientId) => {
            applyHub((h) => setGcalClientId(h, clientId))
            showNotice(clientId.trim() ? 'Google Calendar client ID saved.' : 'Google Calendar client ID cleared.')
          }}
          onClose={() => setCalendarOpen(false)}
        />
      )}
    </div>
  )
}
