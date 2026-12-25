import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { useJournalSkinSync } from '../uiSkin'

// ---------------------------------------------------------------------------
// Find in page bar (Ctrl+F)
// ---------------------------------------------------------------------------
// Rendered in its own compact overlay view anchored top-right inside the active
// tab area. Fully opaque, flat dark surface: no backdrop blur, no transparency,
// no shadows. The glyph and match counter pick up the live `--accent` token
// (the same token stream as every other chrome surface), so the bar follows
// the active Space / wallpaper palette. The main process drives
// `webContents.findInPage` and pushes the
// live match counter on `lenore:find-state`; this component owns the query text
// (so typing is never echoed back over the caret) and forwards it on change.

interface FindCounts {
  active: number
  total: number
}

export const FindBar: React.FC = () => {
  // Notebook / Field Journal UI (experimental): this view holds no snapshot of
  // its own, so follow the shared snapshot stream for the visual skin flag.
  useJournalSkinSync()
  const [query, setQuery] = useState('')
  const [counts, setCounts] = useState<FindCounts>({ active: 0, total: 0 })
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const input = inputRef.current
    if (input) {
      input.focus()
      input.select()
    }
    const unsubState = window.lenore.onShellEvent('lenore:find-state', (payload) => {
      const data = (payload || {}) as { active?: unknown; total?: unknown }
      setCounts({ active: Number(data.active) || 0, total: Number(data.total) || 0 })
    })
    // Ctrl+F while the bar is already open: focus + select the query again.
    const unsubFocus = window.lenore.onShellEvent('lenore:find-focus', () => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.select()
    })
    return () => {
      unsubState()
      unsubFocus()
    }
  }, [])

  const changeQuery = (value: string): void => {
    setQuery(value)
    window.lenore.findQuery(value)
  }

  const step = (forward: boolean): void => {
    const input = inputRef.current
    if (input) {
      input.focus()
      input.select()
    }
    if (!query) return
    window.lenore.findStep(forward)
  }

  const close = (): void => window.lenore.closeFindBar()

  const counter = counts.total > 0 ? `${counts.active}/${counts.total}` : '0/0'
  const noMatches = query.length > 0 && counts.total === 0
  const btn =
    'flex items-center justify-center w-6 h-6 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition shrink-0 disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-zinc-400'

  return (
    <div
      data-find-bar
      data-find-query={query}
      data-find-active={counts.active}
      data-find-total={counts.total}
      className="lenore-surface flex items-center gap-1 h-full w-full pl-2.5 pr-1.5 border border-white/12 bg-[#1a1a21] text-zinc-100 antialiased select-none"
    >
      <Search
        className="w-3.5 h-3.5 text-[var(--accent,#a78bfa)] shrink-0"
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => changeQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            step(!e.shiftKey)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            close()
          }
        }}
        placeholder="Find in page"
        aria-label="Find in page"
        spellCheck={false}
        autoComplete="off"
        className="flex-1 min-w-0 h-full bg-transparent border-0 outline-none px-1 text-xs text-zinc-100 placeholder:text-zinc-500"
      />
      <span
        data-find-counter
        aria-live="polite"
        title={noMatches ? 'No matches on this page' : 'Current match / total matches'}
        className={`shrink-0 min-w-[34px] text-right text-[11px] tabular-nums ${
          noMatches
            ? 'text-zinc-500'
            : counts.total > 0
              ? 'text-[var(--accent,#d4d4d8)]'
              : 'text-zinc-300'
        }`}
      >
        {counter}
      </span>
      <button
        type="button"
        data-find-prev
        disabled={counts.total === 0}
        onClick={() => step(false)}
        title="Previous match (Shift+Enter)"
        aria-label="Previous match"
        className={btn}
      >
        <ChevronUp className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        data-find-next
        disabled={counts.total === 0}
        onClick={() => step(true)}
        title="Next match (Enter)"
        aria-label="Next match"
        className={btn}
      >
        <ChevronDown className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        data-find-close
        onClick={close}
        title="Close (Esc)"
        aria-label="Close find bar"
        className={btn}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}
