import React, { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, RotateCw, X } from 'lucide-react'
import type { LenoreMiniState } from '../../../shared/types'
import { useJournalSkinSync } from '../uiSkin'

interface LenoreMiniViewProps {
  id: string
}

export const LenoreMiniView: React.FC<LenoreMiniViewProps> = ({ id }) => {
  // Notebook / Field Journal UI (experimental): follow the shared snapshot
  // stream for the visual skin flag (no behavioural effect).
  useJournalSkinSync()
  const [state, setState] = useState<LenoreMiniState | null>(null)
  const [urlInput, setUrlInput] = useState('')

  useEffect(() => {
    void window.lenore.getLenoreMiniState(id).then((s) => {
      if (s) {
        setState(s)
        setUrlInput(s.url)
      }
    })
    return window.lenore.onLenoreMiniState((next) => {
      setState(next)
      setUrlInput(next.url)
    })
  }, [id])

  return (
    <div
      data-lenore-mini
      className="w-full h-[46px] border-b flex items-center gap-2 px-2.5 text-white drag-region select-none"
      style={{
        background:
          'linear-gradient(180deg, var(--surface-tabstrip-top, #0f1016) 0%, var(--surface-tabstrip, #15161e) 100%)',
        borderColor: 'color-mix(in srgb, var(--accent, #a78bfa) 28%, rgba(255,255,255,0.1))'
      }}
    >
      <div className="flex items-center gap-1 no-drag">
        <button
          disabled={!state?.canGoBack}
          onClick={() => window.lenore.lenoreMiniAction(id, 'back')}
          className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
        <button
          disabled={!state?.canGoForward}
          onClick={() => window.lenore.lenoreMiniAction(id, 'forward')}
          className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 transition"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => window.lenore.lenoreMiniAction(id, 'reload')}
          className="p-1.5 rounded-lg hover:bg-white/10 transition text-[var(--accent)]"
        >
          <RotateCw className={`w-3.5 h-3.5 ${state?.isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <form
        className="flex-1 no-drag"
        onSubmit={(e) => {
          e.preventDefault()
          if (urlInput.trim()) {
            window.lenore.lenoreMiniAction(id, 'reload', urlInput.trim())
          }
        }}
      >
        <input
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          className="w-full bg-white/8 border border-white/10 rounded-lg px-2.5 py-1 text-xs text-zinc-200 outline-none focus:border-[color-mix(in_srgb,var(--accent,#a78bfa)_65%,transparent)]"
          placeholder="Lenore Mini URL..."
        />
      </form>

      <div className="flex items-center gap-1 no-drag">
        <button
          onClick={() => window.lenore.lenoreMiniAction(id, 'promote')}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition"
          style={{
            background: 'color-mix(in srgb, var(--accent, #a78bfa) 26%, transparent)',
            color: 'var(--color-emerald-100, #f4f4f5)'
          }}
          title="Move into Main Lenore Window"
        >
          <ArrowUpRight className="w-3.5 h-3.5" />
          <span>Expand</span>
        </button>
        <button
          onClick={() => window.lenore.lenoreMiniAction(id, 'close')}
          className="p-1.5 rounded-lg hover:bg-rose-500/30 text-zinc-400 hover:text-white transition"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}
