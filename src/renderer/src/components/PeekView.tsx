import React, { useEffect, useState } from 'react'
import { ExternalLink, Maximize2, X } from 'lucide-react'
import type { PeekState } from '../../../shared/types'
import { useJournalSkinSync } from '../uiSkin'

interface PeekViewProps {
  id: string
}

/**
 * Header for the frameless Peek child window. The native page view sits below
 * this 44px drag region; Windows handles moving and resizing the window.
 */
export const PeekView: React.FC<PeekViewProps> = ({ id }) => {
  useJournalSkinSync()
  const [state, setState] = useState<PeekState | null>(null)

  useEffect(() => {
    void window.lenore.getPeekState(id).then((next) => {
      if (next) setState(next)
    })
    return window.lenore.onPeekState((next) => setState(next))
  }, [id])

  const act = (action: 'expand' | 'lemini' | 'close'): void => {
    window.lenore.peekAction(id, action)
  }

  return (
    <div
      data-peek-header
      className="w-full h-11 border-b flex items-center gap-2.5 px-3 text-white drag-region select-none"
      style={{
        background:
          'linear-gradient(180deg, var(--surface-tabstrip-top, #0f1016) 0%, var(--surface-tabstrip, #15161e) 100%)',
        borderColor: 'color-mix(in srgb, var(--accent, #a78bfa) 28%, rgba(255,255,255,0.1))'
      }}
    >
      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-purple-500/25 text-purple-300 border border-purple-400/30 shrink-0">
        Peek
      </span>
      <div className="flex-1 min-w-0 leading-tight">
        <div className="text-xs font-medium truncate text-zinc-200">
          {state?.title || state?.url || 'Peek'}
        </div>
        {state?.url && (
          <div className="text-[10px] text-zinc-400 truncate">{state.url}</div>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0 no-drag">
        <button
          type="button"
          disabled={!state}
          onClick={() => act('lemini')}
          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-[11px] transition"
          title="Pop out to a Lemini window"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span>Lemini</span>
        </button>
        <button
          type="button"
          disabled={!state}
          onClick={() => act('expand')}
          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-purple-500/30 hover:bg-purple-500/50 disabled:opacity-40 text-[11px] font-medium transition"
          title="Open in a Today Tab"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span>Open Tab</span>
        </button>
        <button
          type="button"
          onClick={() => act('close')}
          className="p-1.5 rounded-lg hover:bg-white/15 text-zinc-400 hover:text-white transition"
          title="Close Peek (Esc)"
          aria-label="Close Peek"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
