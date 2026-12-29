import React, { useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  Globe,
  Loader2,
  Pin,
  Puzzle,
  Search,
  Settings2,
  Trash2
} from 'lucide-react'
import type { InstalledExtension } from '../../../shared/types'
import {
  actionBadgeForState,
  actionTitleForState,
  describeLimitedApiDetails,
  describeLimitedApis,
  limitedApisNote
} from '../../../shared/extensionAction'
import { ExtToggle } from './ExtToggle'

interface ExtensionsPanelProps {
  developerMode: boolean
  /** Space whose per-Space pinned list is being edited */
  spaceId: string
  spaceName: string
  /** Extension IDs pinned to the top bar / sidebar for that Space */
  pinnedExtensions: string[]
  onCloseModal: () => void
}

function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

export const ExtensionsPanel: React.FC<ExtensionsPanelProps> = ({
  developerMode,
  spaceId,
  spaceName,
  pinnedExtensions,
  onCloseModal
}) => {
  const [extensions, setExtensions] = useState<InstalledExtension[]>([])
  const [loading, setLoading] = useState(true)
  const [input, setInput] = useState('')
  const [installing, setInstalling] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [toggleErrors, setToggleErrors] = useState<Record<string, string>>({})
  const [loadingUnpacked, setLoadingUnpacked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [storeQuery, setStoreQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  useEffect(() => {
    let cancelled = false
    window.lenore
      .listExtensions()
      .then((list) => {
        if (!cancelled) setExtensions(list)
      })
      .catch((err) => {
        if (!cancelled) setError(cleanError(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const enabledCount = useMemo(
    () => extensions.filter((e) => e.enabled !== false).length,
    [extensions]
  )

  const flash = (text: string): void => {
    setNotice(text)
    window.setTimeout(() => setNotice((curr) => (curr === text ? null : curr)), 3200)
  }

  const openStore = (query?: string): void => {
    onCloseModal()
    void window.lenore.openChromeWebStore(query)
  }

  const install = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!input.trim() || installing) return
    setInstalling(true)
    setError(null)
    setNotice(null)
    try {
      const result = await window.lenore.installExtension(input)
      setExtensions(result.extensions)
      setInput('')
      flash(`Installed ${result.extension.name} ${result.extension.version}`)
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setInstalling(false)
    }
  }

  const remove = async (ext: InstalledExtension): Promise<void> => {
    if (busyId || installing) return
    if (!window.confirm(`Remove ${ext.name} from Lenore?`)) return
    setBusyId(ext.id)
    setError(null)
    setNotice(null)
    try {
      setExtensions(await window.lenore.uninstallExtension(ext.id))
      flash(`Removed ${ext.name}`)
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setBusyId(null)
    }
  }

  const toggleEnabled = async (ext: InstalledExtension): Promise<void> => {
    if (busyId) return
    const next = ext.enabled === false
    setBusyId(ext.id)
    setToggleErrors((prev) => {
      if (!(ext.id in prev)) return prev
      const copy = { ...prev }
      delete copy[ext.id]
      return copy
    })
    try {
      setExtensions(await window.lenore.setExtensionEnabled(ext.id, next))
      flash(`${next ? 'Enabled' : 'Disabled'} ${ext.name}`)
    } catch (err) {
      // Shown inline under the switch for the failing row (role=alert).
      setToggleErrors((prev) => ({ ...prev, [ext.id]: cleanError(err) }))
    } finally {
      setBusyId(null)
    }
  }

  const loadUnpacked = async (): Promise<void> => {
    if (loadingUnpacked) return
    setLoadingUnpacked(true)
    setError(null)
    setNotice(null)
    try {
      const ext = await window.lenore.loadUnpackedExtension()
      if (ext) {
        setExtensions(await window.lenore.listExtensions())
        flash(`Loaded unpacked extension ${ext.name} ${ext.version}`)
      }
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setLoadingUnpacked(false)
    }
  }

  const openPopup = (ext: InstalledExtension): void => {
    if (!ext.popupUrl) return
    onCloseModal()
    void window.lenore.openExtensionPopup(ext.id)
  }

  const openOptions = (ext: InstalledExtension): void => {
    if (!ext.optionsUrl) return
    onCloseModal()
    void window.lenore.openExtensionOptions(ext.id)
  }

  const togglePin = (ext: InstalledExtension): void => {
    if (ext.enabled === false) return
    const current = pinnedExtensions || []
    const next = current.includes(ext.id)
      ? current.filter((id) => id !== ext.id)
      : [...current, ext.id]
    void window.lenore.setPinnedExtensions(spaceId, next)
    flash(
      next.includes(ext.id)
        ? `${ext.name} pinned to the top bar in ${spaceName}`
        : `${ext.name} unpinned`
    )
  }

  return (
    <div className="space-y-5">
      {/* Chrome Web Store hero */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-400/20 bg-gradient-to-br from-emerald-500/[0.14] via-white/[0.04] to-emerald-400/[0.10] p-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
            <Globe className="w-5 h-5 text-emerald-300" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold">Chrome Web Store</div>
            <div className="text-[11px] text-zinc-300 mt-1 leading-relaxed">
              Browse chromewebstore.google.com in a tab and click{' '}
              <span className="text-white font-medium">Add to Chrome</span> on any extension page, or
              use the{' '}
              <span className="text-white font-medium">Add to Lenore</span> button in the toolbar
              while viewing an extension. Installed extensions are loaded into every Space.
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={storeQuery}
                  onChange={(e) => setStoreQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') openStore(storeQuery || undefined)
                  }}
                  placeholder="Search the Chrome Web Store"
                  spellCheck={false}
                  className="w-full bg-black/30 border border-white/15 rounded-lg pl-8 pr-3 py-1.5 text-xs outline-none focus:border-emerald-400/60 text-white placeholder:text-zinc-500"
                />
              </div>
              <button
                onClick={() => openStore(storeQuery || undefined)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/30 hover:bg-emerald-500/45 border border-emerald-400/35 text-xs font-medium text-emerald-50 transition shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {storeQuery.trim() ? 'Search store' : 'Open Chrome Web Store'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[11.5px] text-emerald-200">
          {notice}
        </div>
      )}

      {/* Installed header + Developer mode */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Installed extensions
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5">
            {enabledCount} of {extensions.length} enabled · uBlock Origin 1.77.4 is bundled and
            managed from Privacy &amp; security
          </div>
        </div>
        <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
          <span className="text-xs font-medium text-zinc-200">Developer mode</span>
          <ExtToggle
            label="Developer mode"
            checked={developerMode}
            onChange={() => window.lenore.updateSettings({ developerMode: !developerMode })}
          />
        </div>
      </div>

      {developerMode && (
        <div className="rounded-2xl border border-amber-300/20 bg-amber-400/[0.05] p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void loadUnpacked()}
              disabled={loadingUnpacked}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-50 text-xs font-medium transition shrink-0"
              title="Load an unpacked extension folder that contains manifest.json"
            >
              {loadingUnpacked ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5" />
              )}
              Load unpacked
            </button>
            <span className="text-[11px] text-zinc-400">
              Pick a folder with a <span className="font-mono">manifest.json</span>. Unpacked
              extensions stay loaded across launches until you remove them.
            </span>
          </div>
          <form onSubmit={(e) => void install(e)} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Puzzle className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Paste a Chrome Web Store link or a 32-character extension ID"
                className="w-full bg-black/30 border border-white/15 rounded-lg pl-9 pr-3 py-1.5 text-xs outline-none focus:border-emerald-400/50 text-white placeholder:text-zinc-500"
                spellCheck={false}
              />
            </div>
            <button
              type="submit"
              disabled={installing || !input.trim()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 disabled:opacity-40 border border-emerald-400/30 text-xs font-medium text-emerald-100 transition shrink-0"
            >
              {installing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Puzzle className="w-3.5 h-3.5" />
              )}
              {installing ? 'Installing…' : 'Install by link/ID'}
            </button>
          </form>
        </div>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin" /> Checking installed extensions…
        </div>
      ) : extensions.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-7 text-center space-y-1.5">
          <Puzzle className="w-7 h-7 text-zinc-500 mx-auto" />
          <div className="text-xs font-medium text-zinc-200">No extensions installed yet</div>
          <div className="text-[11px] text-zinc-400 max-w-md mx-auto">
            Open the Chrome Web Store above and click Add to Chrome on an extension page — or, with
            Developer mode on, load an unpacked folder or paste an extension link.
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {extensions.map((ext) => {
            const enabled = ext.enabled !== false
            const isOpen = Boolean(expanded[ext.id])
            const busy = busyId === ext.id
            const pinned = (pinnedExtensions || []).includes(ext.id)
            const actionBadge = actionBadgeForState(ext.actionState)
            const actionTitle = actionTitleForState(ext.actionState)
            return (
              <div
                key={ext.id}
                data-extension-card={ext.id}
                className={`rounded-2xl border border-white/10 bg-white/[0.045] p-4 transition ${
                  enabled ? '' : 'opacity-70'
                }`}
              >
                <div className="flex items-start gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-emerald-400/25 to-emerald-500/15 border border-white/10 flex items-center justify-center text-sm font-bold uppercase text-zinc-100 shrink-0 overflow-hidden">
                    {ext.iconUrl ? (
                      <img
                        src={ext.iconUrl}
                        alt=""
                        className="w-7 h-7 rounded-md object-contain"
                        draggable={false}
                      />
                    ) : (
                      (ext.name || '?').slice(0, 1)
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-semibold truncate">{ext.name}</span>
                      {ext.version && (
                        <span className="text-[10.5px] font-mono text-zinc-400">v{ext.version}</span>
                      )}
                      <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300 font-mono">
                        MV{ext.manifestVersion}
                      </span>
                      {ext.unpacked && (
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-200 border border-amber-300/25 font-medium">
                          Unpacked
                        </span>
                      )}
                      {!enabled && (
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-400 font-medium">
                          Disabled
                        </span>
                      )}
                      {actionBadge && (
                        <span
                          data-extension-action-badge={ext.id}
                          title={actionTitle || actionBadge.text}
                          style={{ backgroundColor: actionBadge.backgroundColor, color: actionBadge.color }}
                          className="max-w-[140px] truncate rounded px-1.5 py-0.5 text-[9.5px] font-semibold"
                        >
                          {actionBadge.text}
                        </span>
                      )}
                    </div>
                    {actionTitle && (
                      <div
                        data-extension-action-title={ext.id}
                        title={actionTitle}
                        className="text-[10.5px] text-zinc-300 mt-1 whitespace-normal break-words"
                      >
                        {actionTitle}
                      </div>
                    )}
                    {developerMode && (
                      <div className="text-[10px] text-zinc-500 font-mono mt-0.5 truncate">
                        ID: {ext.id}
                      </div>
                    )}
                    {ext.description && (
                      <div className="text-[11px] text-zinc-400 mt-1 line-clamp-2">
                        {ext.description}
                      </div>
                    )}
                    {ext.loadError && (
                      <div
                        data-extension-load-error={ext.id}
                        role="alert"
                        title={ext.loadError}
                        className="text-[10.5px] text-rose-200/95 mt-1 break-words"
                      >
                        Could not load: {ext.loadError}
                      </div>
                    )}
                    {ext.limitedApis && ext.limitedApis.length > 0 && (
                      <div
                        data-extension-limits-text={ext.id}
                        title={limitedApisNote(ext.limitedApis)}
                        className="text-[10.5px] text-amber-200/85 mt-1 whitespace-normal break-words"
                      >
                        Limited in Lenore: {describeLimitedApis(ext.limitedApis)}
                      </div>
                    )}
                    <div className="flex items-center flex-wrap gap-1.5 mt-2.5">
                      <button
                        onClick={() =>
                          setExpanded((prev) => ({ ...prev, [ext.id]: !prev[ext.id] }))
                        }
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.07] hover:bg-white/15 text-[11px] text-zinc-200 transition"
                        aria-expanded={isOpen}
                      >
                        {isOpen ? (
                          <ChevronDown className="w-3 h-3" />
                        ) : (
                          <ChevronRight className="w-3 h-3" />
                        )}
                        Details
                      </button>
                      <button
                        onClick={() => togglePin(ext)}
                        disabled={!enabled}
                        aria-pressed={pinned}
                        data-pin-extension={ext.id}
                        className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] transition disabled:opacity-40 disabled:cursor-not-allowed ${
                          pinned
                            ? 'bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/35 text-emerald-100'
                            : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                        }`}
                        title={
                          pinned
                            ? `Unpin from the top bar in ${spaceName}`
                            : enabled
                              ? `Pin to the top bar in ${spaceName} (saved per Space)`
                              : 'Enable the extension to pin it to the top bar'
                        }
                      >
                        <Pin className="w-3 h-3" />
                        {pinned ? 'Pinned' : 'Pin to top bar'}
                      </button>
                      {ext.popupUrl && (
                        <button
                          onClick={() => openPopup(ext)}
                          disabled={!enabled}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-[11px] transition"
                          title="Open extension popup"
                        >
                          <ExternalLink className="w-3 h-3" /> Popup
                        </button>
                      )}
                      {ext.optionsUrl && (
                        <button
                          onClick={() => openOptions(ext)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] transition"
                          title="Open extension settings page"
                        >
                          <Settings2 className="w-3 h-3" /> Settings
                        </button>
                      )}
                      <button
                        onClick={() => void remove(ext)}
                        disabled={busy || installing}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 disabled:opacity-40 text-[11px] text-rose-200 transition"
                        title="Remove extension"
                      >
                        {busy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                        Remove
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <ExtToggle
                      label={`Enable ${ext.name}`}
                      checked={enabled}
                      disabled={busy}
                      loading={busy}
                      error={toggleErrors[ext.id]}
                      onChange={() => void toggleEnabled(ext)}
                    />
                    <span className="text-[10px] text-zinc-500">{enabled ? 'On' : 'Off'}</span>
                  </div>
                </div>

                {isOpen && (
                  <div className="mt-3 pt-3 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
                    <div className="flex justify-between gap-3">
                      <span className="text-zinc-500">ID</span>
                      <span className="font-mono text-zinc-300 truncate">{ext.id}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-zinc-500">Version</span>
                      <span className="font-mono text-zinc-300">{ext.version || '—'}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-zinc-500">Manifest</span>
                      <span className="font-mono text-zinc-300">V{ext.manifestVersion}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-zinc-500">Source</span>
                      <span className="text-zinc-300">
                        {ext.unpacked ? 'Unpacked folder (Developer mode)' : 'Chrome Web Store'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-zinc-500">Status</span>
                      <span className={enabled ? 'text-emerald-300' : 'text-zinc-400'}>
                        {enabled ? 'Enabled in every Space' : 'Disabled'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-zinc-500">Permissions</span>
                      <span className="text-zinc-300">
                        {ext.optionsUrl ? 'Has options page' : 'No options page'}
                      </span>
                    </div>
                    {ext.limitedApis && ext.limitedApis.length > 0 && (
                      <div className="sm:col-span-2" data-extension-limits-details={ext.id}>
                        <div className="text-zinc-500 mb-0.5">Limited APIs</div>
                        <ul className="list-disc pl-4 space-y-0.5 text-[10.5px] text-amber-200/85">
                          {describeLimitedApiDetails(ext.limitedApis).map((item) => (
                            <li key={item.api} className="whitespace-normal break-words">
                              <span className="font-mono text-amber-100/90">{item.api}</span> —{' '}
                              {item.text}
                            </li>
                          ))}
                        </ul>
                        <div className="text-[10.5px] text-zinc-400 mt-0.5">
                          Everything else runs normally.
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 text-[10.5px] text-zinc-400 leading-relaxed">
        Extensions from the Chrome Web Store are downloaded and loaded with Electron&apos;s built-in
        extension runtime into each Space&apos;s isolated session. Manifest V3 extensions install and
        run, but Chrome-only APIs are limited; Manifest V2 store downloads are no longer served by
        Google (uBlock Origin is bundled separately). Very new store listings may not install if
        Google requires APIs Electron does not provide yet — the error is shown above.
      </div>
    </div>
  )
}
