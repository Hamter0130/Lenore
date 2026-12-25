import React, { useEffect, useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import type { AppViewSnapshot } from '../../../shared/types'

// ---------------------------------------------------------------------------
// Top-bar Downloads button (Chrome-style): flat progress under the icon while
// downloads run, a small colour dot for unseen completions / failures, and it
// opens the anchored Downloads popover. Sits outside the TopBarExtensions
// shrink container and never takes width from Shields or the window controls.
// ---------------------------------------------------------------------------

const SEEN_KEY = 'lenore:downloads-seen-at'

function readSeen(): number {
  try {
    const value = Number(window.localStorage.getItem(SEEN_KEY) || '0')
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

export const DownloadsButton: React.FC<{ snapshot: AppViewSnapshot }> = ({ snapshot }) => {
  const [seen, setSeen] = useState<number>(readSeen)
  const downloads = snapshot.downloads || []
  const popupOpen = Boolean(snapshot.downloadsPopup?.isOpen)

  const stats = useMemo(() => {
    let active = 0
    let paused = 0
    let received = 0
    let total = 0
    let unknown = false
    let newestDone = 0
    let newestError = 0
    let newestEvent = 0
    for (const d of downloads) {
      if (d.state === 'progressing') {
        active += 1
        if (d.totalBytes > 0) {
          received += Math.max(0, d.receivedBytes || 0)
          total += d.totalBytes
        } else {
          unknown = true
        }
      } else if (d.state === 'paused') {
        paused += 1
      }
      const at = d.endedAt || d.startedAt || 0
      if (d.state === 'completed') {
        newestDone = Math.max(newestDone, at)
        newestEvent = Math.max(newestEvent, at)
      } else if (d.state === 'interrupted') {
        newestError = Math.max(newestError, at)
        newestEvent = Math.max(newestEvent, at)
      }
    }
    const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((received / total) * 100))) : 0
    return { active, paused, pct, unknown, newestDone, newestError, newestEvent }
  }, [downloads])

  // Opening the popover marks every finished/failed entry as seen; while it
  // stays open, completions that arrive in the meantime are seen too.
  useEffect(() => {
    if (!popupOpen) return
    if (stats.newestEvent <= seen) return
    setSeen(stats.newestEvent)
    try {
      window.localStorage.setItem(SEEN_KEY, String(stats.newestEvent))
    } catch {
      // storage unavailable: just keep the in-memory value
    }
  }, [popupOpen, stats.newestEvent, seen])

  const unseenError = stats.newestError > seen
  const unseenDone = stats.newestDone > seen
  const state: 'active' | 'error' | 'done' | 'paused' | 'idle' =
    stats.active > 0
      ? 'active'
      : unseenError
        ? 'error'
        : unseenDone
          ? 'done'
          : stats.paused > 0
            ? 'paused'
            : 'idle'

  const title =
    state === 'active'
      ? `Downloads — ${stats.active} active${stats.pct > 0 ? `, ${stats.pct}%` : ''}`
      : state === 'error'
        ? 'Downloads — a download failed'
        : state === 'done'
          ? 'Downloads — download complete'
          : state === 'paused'
            ? `Downloads — ${stats.paused} paused`
            : 'Downloads'

  return (
    <button
      type="button"
      data-download-button
      data-download-button-state={state}
      data-download-active={stats.active}
      data-download-progress={state === 'active' && !stats.unknown ? stats.pct : ''}
      aria-haspopup="dialog"
      aria-expanded={popupOpen}
      aria-label={title}
      title={title}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        void window.lenore.toggleDownloadsPopup({
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height
        })
      }}
      className={`lnr-chrome-btn relative p-1.5 rounded-lg shrink-0 whitespace-nowrap transition ${
        popupOpen ? 'lnr-chrome-btn--on' : ''
      }`}
    >
      <Download className="w-3.5 h-3.5" />
      {(state === 'error' || state === 'done' || state === 'paused') && (
        <span
          data-download-button-dot={state}
          className={`pointer-events-none absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
            state === 'error'
              ? 'bg-rose-400'
              : state === 'paused'
                ? 'bg-amber-400'
                : 'bg-emerald-400'
          }`}
        />
      )}
      {state === 'active' && (
        <span
          data-download-button-bar
          className="pointer-events-none absolute left-1.5 right-1.5 bottom-0.5 h-[2px] rounded-full bg-white/20 overflow-hidden"
        >
          <span
            className="block h-full rounded-full bg-emerald-400 transition-[width] duration-200 motion-reduce:transition-none"
            style={{ width: stats.unknown && stats.pct === 0 ? '35%' : `${stats.pct}%` }}
          />
        </span>
      )}
    </button>
  )
}
