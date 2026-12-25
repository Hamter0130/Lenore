import React from 'react'
import { ExternalLink, Maximize2, X } from 'lucide-react'
import type { PeekState } from '../../../shared/types'

interface PeekFrameProps {
  peek: PeekState
  spaceId: string
}

export const PeekFrame: React.FC<PeekFrameProps> = ({ peek, spaceId }) => {
  if (!peek.isOpen) return null

  return (
    <div
      className="fixed inset-0 z-40 bg-black/55 backdrop-blur-sm flex items-center justify-center"
      onClick={() => window.lenore.closePeek()}
    >
      {/* Top Floating Peek Bar positioned right above the Peek WebContentsView */}
      <div
        className="absolute top-[max(54px,10vh)] left-[max(60px,11vw)] right-[max(60px,11vw)] h-11 rounded-t-[var(--lenore-radius)] bg-zinc-900/95 border border-b-0 border-white/20 px-4 flex items-center justify-between text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-purple-500/25 text-purple-300 border border-purple-400/30">
            Peek
          </span>
          <span className="text-xs font-medium truncate text-zinc-200">
            {peek.title || peek.url}
          </span>
          <span className="text-[11px] text-zinc-400 truncate hidden md:inline">{peek.url}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => {
              const url = peek.url
              window.lenore.closePeek()
              void window.lenore.openLenoreMini(url, spaceId)
            }}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition"
            title="Pop out to a Lenore Mini window"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Lenore Mini</span>
          </button>
          <button
            onClick={() => void window.lenore.expandPeek()}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-500/30 hover:bg-purple-500/50 text-xs font-medium transition"
            title="Expand into Today Tab"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Open Tab</span>
          </button>
          <button
            onClick={() => window.lenore.closePeek()}
            className="p-1.5 rounded-lg hover:bg-white/15 text-zinc-400 hover:text-white transition"
            title="Close Peek (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  )
}
