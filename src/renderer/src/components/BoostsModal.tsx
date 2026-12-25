import React, { useMemo, useState } from 'react'
import { Braces, Plus, RotateCcw, Sparkles, Trash2, X, Zap } from 'lucide-react'
import type { BoostRule } from '../../../shared/types'
import { Sheet, SheetHeader } from './Sheet'

interface BoostsModalProps {
  boosts: BoostRule[]
  activeUrl: string
  onClose: () => void
  onStartZap: () => void
}

const FONT_OPTIONS: { value: string; label: string }[] = [
  { value: 'default', label: 'Site Default' },
  { value: "'Inter', system-ui, sans-serif", label: 'Clean Sans (Inter)' },
  { value: "Georgia, 'Times New Roman', serif", label: 'Editorial Serif' },
  { value: "'Cascadia Code', Consolas, monospace", label: 'Developer Mono' },
  { value: "'Comic Sans MS', Verdana, sans-serif", label: 'Rounded Casual' }
]

function getHostname(url: string): string {
  try {
    return new URL(url).hostname || 'example.com'
  } catch {
    return 'example.com'
  }
}

function fontLabel(value: string | undefined): string {
  return FONT_OPTIONS.find((f) => f.value === (value || 'default'))?.label ?? 'Site Default'
}

/** Inline color dot + label + compact reset icon (disabled until an override exists). */
const ColorControl: React.FC<{
  label: string
  value: string | undefined
  fallback: string
  onPick: (value: string) => void
  onReset: () => void
}> = ({ label, value, fallback, onPick, onReset }) => (
  <div className="flex min-w-0 items-center gap-1.5">
    <input
      type="color"
      value={value || fallback}
      onChange={(e) => onPick(e.target.value)}
      className="lenore-color-dot"
      title={label}
      aria-label={label}
    />
    <span className="lenore-label min-w-0 truncate">{label}</span>
    <button
      type="button"
      onClick={onReset}
      disabled={!value}
      className="lenore-icon-btn lenore-icon-btn--sm ml-auto"
      title={`Reset ${label}`}
      aria-label={`Reset ${label}`}
    >
      <RotateCcw className="h-2.5 w-2.5" />
    </button>
  </div>
)

export const BoostsModal: React.FC<BoostsModalProps> = ({
  boosts,
  activeUrl,
  onClose,
  onStartZap
}) => {
  const currentHost = useMemo(() => getHostname(activeUrl), [activeUrl])
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const match = boosts.find((b) => b.domain.toLowerCase() === currentHost.toLowerCase())
    return match?.id ?? boosts[0]?.id ?? null
  })

  const selected = boosts.find((b) => b.id === selectedId) ?? null
  // Single-row toggle bar: the CSS editor and the zapped-element list share the
  // lower pane instead of stacking as two heavy blocks.
  const [pane, setPane] = useState<'css' | 'zap'>('css')

  const createBoostForHost = () => {
    const rule: BoostRule = {
      id: crypto.randomUUID(),
      domain: currentHost,
      enabled: true,
      name: `${currentHost} Boost`,
      customCss: '',
      fontFamily: 'default',
      zoom: 1,
      invertMode: false,
      zappedSelectors: []
    }
    window.lenore.upsertBoost(rule)
    setSelectedId(rule.id)
  }

  const updateSelected = (patch: Partial<BoostRule>) => {
    if (!selected) return
    window.lenore.upsertBoost({ ...selected, ...patch })
  }

  return (
    <Sheet variant="sheet" label="Boosts Studio" onClose={onClose}>
      <SheetHeader
        icon={<Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-300" />}
        title="Boosts Studio"
        subtitle="Restyle & Zap websites"
        onClose={onClose}
        actions={
          <button
            type="button"
            onClick={() => {
              onClose()
              onStartZap()
            }}
            className="lenore-btn lenore-btn--sm"
            title="Pick elements on the current page to hide"
          >
            <Zap className="h-3 w-3 text-amber-300" /> Launch Zap Tool
          </button>
        }
      />

      <div className="lenore-sheet-split">
        {/* Left: slim domain list */}
        <div className="flex w-[176px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-white/[0.07] p-2">
          <button
            type="button"
            onClick={createBoostForHost}
            className="lenore-btn lenore-btn--primary mb-1 w-full"
          >
            <Plus className="h-3 w-3" /> Boost {currentHost}
          </button>

          {boosts.map((b) => {
            const active = b.id === selectedId
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => setSelectedId(b.id)}
                aria-pressed={active}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                  active ? 'bg-white/[0.11]' : 'hover:bg-white/[0.05]'
                }`}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: b.enabled
                      ? b.accentOverride || '#a78bfa'
                      : 'rgba(255,255,255,0.22)'
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={`block truncate text-[11.5px] font-medium ${
                      active ? 'text-white' : 'text-zinc-200'
                    }`}
                  >
                    {b.domain}
                  </span>
                  <span className="block truncate text-[10px] text-zinc-500">
                    {b.zappedSelectors.length} zapped · {fontLabel(b.fontFamily)}
                  </span>
                </span>
              </button>
            )
          })}

          {boosts.length === 0 && (
            <div className="px-1.5 py-4 text-center text-[10.5px] leading-relaxed text-zinc-500">
              No Boosts yet. Click &ldquo;Boost {currentHost}&rdquo; or use the Zap Tool on any
              page.
            </div>
          )}
        </div>

        {/* Right: editor */}
        <div className="min-w-0 flex-1 overflow-y-auto p-3">
          {selected ? (
            <div className="space-y-2.5">
              {/* Domain row */}
              <div className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={selected.enabled}
                  onChange={(e) => updateSelected({ enabled: e.target.checked })}
                  className="lenore-check"
                  title={selected.enabled ? 'Boost is on' : 'Boost is off'}
                  aria-label="Enable boost"
                />
                <input
                  value={selected.domain}
                  onChange={(e) => updateSelected({ domain: e.target.value })}
                  className="lenore-field lenore-field--mono min-w-0 flex-1"
                  placeholder="Domain (e.g. github.com or *)"
                  aria-label="Domain"
                />
                <button
                  type="button"
                  onClick={() => {
                    window.lenore.deleteBoost(selected.id)
                    setSelectedId(null)
                  }}
                  className="lenore-icon-btn lenore-icon-btn--danger"
                  title="Delete Boost"
                  aria-label="Delete Boost"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Inline color dots */}
              <div className="grid grid-cols-3 gap-1.5 rounded-[10px] border border-white/[0.07] bg-white/[0.025] px-2 py-1.5">
                <ColorControl
                  label="Background"
                  value={selected.bgOverride}
                  fallback="#14141c"
                  onPick={(v) => updateSelected({ bgOverride: v })}
                  onReset={() => updateSelected({ bgOverride: undefined })}
                />
                <ColorControl
                  label="Text"
                  value={selected.textOverride}
                  fallback="#f4f4f5"
                  onPick={(v) => updateSelected({ textOverride: v })}
                  onReset={() => updateSelected({ textOverride: undefined })}
                />
                <ColorControl
                  label="Accent"
                  value={selected.accentOverride}
                  fallback="#a78bfa"
                  onPick={(v) => updateSelected({ accentOverride: v })}
                  onReset={() => updateSelected({ accentOverride: undefined })}
                />
              </div>

              {/* Typography + zoom */}
              <div className="grid grid-cols-2 items-center gap-2">
                <select
                  value={selected.fontFamily || 'default'}
                  onChange={(e) => updateSelected({ fontFamily: e.target.value })}
                  className="lenore-field w-full min-w-0"
                  aria-label="Font family"
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2">
                  <span className="lenore-label shrink-0">Zoom</span>
                  <input
                    type="range"
                    min={0.7}
                    max={1.5}
                    step={0.05}
                    value={selected.zoom || 1}
                    onChange={(e) => updateSelected({ zoom: parseFloat(e.target.value) })}
                    className="lenore-range min-w-0 flex-1"
                    aria-label="Page zoom"
                  />
                  <span className="w-8 shrink-0 text-right text-[10.5px] tabular-nums text-zinc-400">
                    {Math.round((selected.zoom || 1) * 100)}%
                  </span>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-[10.5px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={Boolean(selected.invertMode)}
                  onChange={(e) => updateSelected({ invertMode: e.target.checked })}
                  className="lenore-check"
                />
                <span>
                  Smart Dark Invert{' '}
                  <span className="text-zinc-500">— forces dark mode, keeps photos &amp; videos</span>
                </span>
              </label>

              {/* Single-row Zap / Custom CSS toggle bar */}
              <div className="lenore-toggle-bar">
                <div
                  className="lenore-seg"
                  role="tablist"
                  aria-label="Boost editor pane"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={pane === 'css'}
                    aria-pressed={pane === 'css'}
                    onClick={() => setPane('css')}
                    className="lenore-seg-btn"
                  >
                    <Braces className="h-2.5 w-2.5" /> Custom CSS
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={pane === 'zap'}
                    aria-pressed={pane === 'zap'}
                    onClick={() => setPane('zap')}
                    className="lenore-seg-btn"
                  >
                    <Zap className="h-2.5 w-2.5" /> Zapped
                    <span className="lenore-count">{selected.zappedSelectors.length}</span>
                  </button>
                </div>
                <span className="pr-1.5 text-[10px] text-zinc-500">
                  {pane === 'css' ? 'Applies to this site only' : 'Hidden elements on this site'}
                </span>
              </div>

              {pane === 'css' ? (
                <textarea
                  rows={7}
                  value={selected.customCss}
                  onChange={(e) => updateSelected({ customCss: e.target.value })}
                  placeholder="/* e.g. header { backdrop-filter: blur(10px); } */"
                  className="lenore-textarea"
                  aria-label="Custom CSS"
                />
              ) : (
                <div className="rounded-[10px] border border-white/[0.07] bg-white/[0.02] p-2">
                  <div className="flex flex-wrap gap-1">
                    {selected.zappedSelectors.map((sel) => (
                      <span
                        key={sel}
                        className="lenore-chip lenore-field--mono h-auto min-h-[22px] max-w-full rounded-[7px] py-0.5"
                      >
                        <span className="max-w-[190px] truncate">{sel}</span>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelected({
                              zappedSelectors: selected.zappedSelectors.filter((s) => s !== sel)
                            })
                          }
                          className="lenore-bare-btn h-3.5 w-3.5"
                          title="Restore element"
                          aria-label={`Restore ${sel}`}
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    ))}
                    {selected.zappedSelectors.length === 0 && (
                      <span className="px-0.5 py-1 text-[10.5px] text-zinc-500">
                        Nothing zapped yet — use the Zap Tool to click &amp; remove elements on
                        this site.
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onStartZap()
                    }}
                    className="lenore-btn lenore-btn--sm mt-2"
                  >
                    <Zap className="h-2.5 w-2.5 text-amber-300" /> Pick elements on page
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full min-h-[180px] items-center justify-center text-[11px] text-zinc-500">
              Select or create a Boost rule on the left.
            </div>
          )}
        </div>
      </div>
    </Sheet>
  )
}
