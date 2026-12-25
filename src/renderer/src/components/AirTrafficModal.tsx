import React, { useState } from 'react'
import { CornerDownRight, Play, Plus, Trash2 } from 'lucide-react'
import type { AirTrafficRule, Space } from '../../../shared/types'
import { Sheet, SheetHeader } from './Sheet'

interface AirTrafficModalProps {
  rules: AirTrafficRule[]
  spaces: Space[]
  onClose: () => void
}

export const AirTrafficModal: React.FC<AirTrafficModalProps> = ({
  rules,
  spaces,
  onClose
}) => {
  const [name, setName] = useState('')
  const [pattern, setPattern] = useState('')
  const [sourceApp, setSourceApp] = useState('*')
  const [targetSpaceId, setTargetSpaceId] = useState(spaces[0]?.id || '')
  const [openInLenoreMini, setOpenInLenoreMini] = useState(false)

  const [testUrl, setTestUrl] = useState('https://github.com/trending')
  const [testApp, setTestApp] = useState('Slack')
  const [testResult, setTestResult] = useState<string | null>(null)

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    if (!pattern.trim() || !targetSpaceId) return
    window.lenore.upsertAirTrafficRule({
      id: crypto.randomUUID(),
      name: name.trim() || `${pattern.trim()} → Space`,
      pattern: pattern.trim(),
      isRegex: false,
      sourceApp: sourceApp.trim() || '*',
      targetSpaceId,
      enabled: true,
      openInLenoreMini
    })
    setName('')
    setPattern('')
  }

  const handleSimulate = async () => {
    if (!testUrl.trim()) return
    const res = await window.lenore.testAirTrafficRoute(testUrl.trim(), testApp)
    const sp = spaces.find((s) => s.id === res.spaceId)
    setTestResult(
      `Routed to ${sp?.emoji ?? ''} ${sp?.name ?? res.spaceId} ${
        res.lenoreMini ? '(Lenore Mini)' : '(Main Tab)'
      }${res.ruleName ? ` via "${res.ruleName}"` : ' (Default)'}`
    )
  }

  return (
    <Sheet variant="sheet" label="Air Traffic Control" onClose={onClose}>
      <SheetHeader
        icon={<CornerDownRight className="h-3.5 w-3.5 shrink-0 text-indigo-300" />}
        title="Air Traffic Control"
        subtitle="Link Router"
        onClose={onClose}
      />

      <div className="lenore-sheet-body space-y-2.5 px-3.5 pb-3.5 pt-3">
        <p className="text-[10.5px] leading-relaxed text-zinc-500">
          Route links from external apps (Slack, Mail, Discord, CLI) into the right Space or a
          Lenore Mini window.
        </p>

        {/* Existing rules — compact rows */}
        <div className="space-y-0.5">
          {rules.map((rule) => {
            const target = spaces.find((s) => s.id === rule.targetSpaceId)
            return (
              <div
                key={rule.id}
                className="group flex items-center gap-2 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-white/[0.04]"
              >
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(e) =>
                    window.lenore.upsertAirTrafficRule({ ...rule, enabled: e.target.checked })
                  }
                  className="lenore-check"
                  title={rule.enabled ? 'Rule is on' : 'Rule is off'}
                  aria-label={`Enable ${rule.name}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[11.5px] font-medium text-zinc-100">
                      {rule.name}
                    </span>
                    <span className="lenore-chip h-[17px] shrink-0 rounded-[5px] px-1.5 text-[9.5px]">
                      {rule.sourceApp === '*' ? 'Any app' : rule.sourceApp}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[10px] text-zinc-500">{rule.pattern}</div>
                </div>
                <span className="lenore-chip h-[22px] shrink-0 rounded-[7px] text-zinc-200">
                  {target?.emoji} {target?.name}
                  {rule.openInLenoreMini && (
                    <span className="text-zinc-500">· Mini</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => window.lenore.deleteAirTrafficRule(rule.id)}
                  className="lenore-icon-btn lenore-icon-btn--sm lenore-icon-btn--danger"
                  title="Delete rule"
                  aria-label={`Delete ${rule.name}`}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            )
          })}
          {rules.length === 0 && (
            <div className="rounded-lg border border-dashed border-white/[0.08] px-3 py-4 text-center text-[10.5px] text-zinc-500">
              No routing rules yet. Incoming links open in their current Space.
            </div>
          )}
        </div>

        {/* Single-line add bar */}
        <form
          onSubmit={handleAdd}
          className="rounded-[10px] border border-white/[0.07] bg-white/[0.025] p-2"
        >
          <div className="flex items-center gap-1.5">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Rule name"
              className="lenore-field min-w-0 flex-1 basis-[70px]"
              aria-label="Rule name"
            />
            <input
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="*figma.com*|*jira*"
              className="lenore-field lenore-field--mono min-w-0 flex-[1.5_1_110px]"
              aria-label="URL pattern"
              title="URL patterns separated by | (e.g. *figma.com*|*jira*)"
            />
            <select
              value={sourceApp}
              onChange={(e) => setSourceApp(e.target.value)}
              className="lenore-field w-[74px] shrink-0"
              aria-label="Source app"
              title="Source app"
            >
              <option value="*">Any app</option>
              <option value="Slack">Slack</option>
              <option value="Mail">Mail</option>
              <option value="Discord">Discord</option>
              <option value="Teams">Teams</option>
            </select>
            <select
              value={targetSpaceId}
              onChange={(e) => setTargetSpaceId(e.target.value)}
              className="lenore-field w-[96px] shrink-0"
              aria-label="Target space"
              title="Target Space"
            >
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.emoji} {s.name}
                </option>
              ))}
            </select>
            <label
              className="flex shrink-0 cursor-pointer items-center gap-1 text-[10.5px] text-zinc-400"
              title="Open matched links in a Lenore Mini window"
            >
              <input
                type="checkbox"
                checked={openInLenoreMini}
                onChange={(e) => setOpenInLenoreMini(e.target.checked)}
                className="lenore-check"
              />
              Mini
            </label>
            <button type="submit" className="lenore-btn lenore-btn--primary shrink-0" title="Add routing rule">
              <Plus className="h-3 w-3" /> Add
            </button>
          </div>
        </form>

        {/* Subtle inline test strip */}
        <div className="rounded-[10px] border border-white/[0.07] bg-white/[0.025] px-2 py-1.5">
          <div className="flex items-center gap-1.5">
            <span className="lenore-label shrink-0">Test link</span>
            <select
              value={testApp}
              onChange={(e) => setTestApp(e.target.value)}
              className="lenore-field h-6 shrink-0"
              aria-label="Test source app"
            >
              <option value="Slack">Slack</option>
              <option value="Mail">Mail</option>
              <option value="Discord">Discord</option>
              <option value="External">Other app</option>
            </select>
            <input
              value={testUrl}
              onChange={(e) => setTestUrl(e.target.value)}
              className="lenore-field lenore-field--mono h-6 min-w-0 flex-1"
              placeholder="https://…"
              aria-label="Test URL"
            />
            <button
              type="button"
              onClick={() => void handleSimulate()}
              className="lenore-btn lenore-btn--sm h-6 shrink-0"
            >
              <Play className="h-2.5 w-2.5" /> Test
            </button>
          </div>
          {testResult && (
            <div className="mt-1.5 flex items-center gap-1.5 px-0.5 text-[10.5px] text-zinc-300">
              <span className="lenore-dot shrink-0 bg-emerald-400" />
              <span className="min-w-0 break-words">{testResult}</span>
            </div>
          )}
        </div>
      </div>
    </Sheet>
  )
}
