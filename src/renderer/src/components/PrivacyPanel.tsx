import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  Check,
  Clock,
  ExternalLink,
  EyeOff,
  Fingerprint,
  Globe,
  Link2,
  Loader2,
  Lock,
  Network,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wifi
} from 'lucide-react'
import type {
  DnsMode,
  DnsProviderId,
  PrivacyPanelState,
  PrivacyServiceStatusLabel,
  UblockUpdateResult
} from '../../../shared/types'
import { DOH_PROVIDERS, normalizeDohServer } from '../../../shared/dns'
import { useShieldsState } from '../useShieldsState'

// ---------------------------------------------------------------------------
// Privacy Transparency panel
// ---------------------------------------------------------------------------
// One flat, scrollable place that shows what Lenore blocks, what it strips,
// which protections are app-wide vs per-site, how the active Space's storage
// lives, and the honest state of every background-capable service.
// Deliberately flat: no blur/backdrop filters, no entrance animations.

interface PrivacyPanelProps {
  accent: string
  onClose: () => void
}

const STATUS_STYLES: Record<PrivacyServiceStatusLabel, string> = {
  Disabled: 'border-zinc-500/30 bg-zinc-500/10 text-zinc-300',
  'Local-Only': 'border-sky-400/30 bg-sky-500/10 text-sky-200',
  'On-demand': 'border-amber-400/30 bg-amber-500/10 text-amber-100',
  Active: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
}

function formatWhen(ts: number | null): string {
  if (!ts) return 'Not recorded yet'
  try {
    return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return new Date(ts).toLocaleString()
  }
}

const Switch: React.FC<{
  checked: boolean
  onChange: () => void
  disabled?: boolean
  label: string
  testId?: string
}> = ({ checked, onChange, disabled, label, testId }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    data-privacy-toggle={testId}
    disabled={disabled}
    onClick={onChange}
    className={`relative w-9 h-5 rounded-full shrink-0 border transition-colors duration-150 motion-reduce:transition-none disabled:opacity-40 disabled:cursor-not-allowed ${
      checked
        ? 'bg-emerald-500/80 border-emerald-300/50'
        : 'bg-black/50 border-white/15 hover:bg-black/60'
    }`}
  >
    <span
      className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white shadow transition-transform duration-150 motion-reduce:transition-none ${
        checked ? 'translate-x-4' : ''
      }`}
    />
  </button>
)

const Section: React.FC<{
  icon: React.ReactNode
  title: string
  hint?: string
  children: React.ReactNode
}> = ({ icon, title, hint, children }) => (
  <section className="rounded-xl border border-white/[0.08] bg-white/[0.025]">
    <div className="flex items-start gap-2.5 px-4 pt-3 pb-2">
      <div className="mt-0.5 w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border border-white/10 bg-white/[0.04] text-zinc-300">
        {icon}
      </div>
      <div className="min-w-0">
        <h3 className="text-[12.5px] font-semibold text-zinc-100 leading-5">{title}</h3>
        {hint && <p className="text-[10.5px] text-zinc-400 leading-snug mt-0.5">{hint}</p>}
      </div>
    </div>
    <div className="px-4 pb-3.5">{children}</div>
  </section>
)

const Stat: React.FC<{ value: string; label: string; testId?: string }> = ({ value, label, testId }) => (
  <div className="rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2 min-w-0">
    <div
      className="text-[17px] font-semibold font-mono leading-6 text-zinc-50 truncate"
      data-privacy-stat={testId}
    >
      {value}
    </div>
    <div className="text-[10px] text-zinc-400 leading-tight">{label}</div>
  </div>
)

export const PrivacyPanel: React.FC<PrivacyPanelProps> = ({ accent, onClose }) => {
  const [privacy, setPrivacy] = useState<PrivacyPanelState | null>(null)
  // PERF-01: live privacy counters now arrive on the coalesced shields channel
  // instead of riding the structural snapshot.
  const shields = useShieldsState()
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null)
  const [confirm, setConfirm] = useState<'ephemeral' | 'clear' | null>(null)
  const [ublockMsg, setUblockMsg] = useState<string | null>(null)
  const [dnsCustomDraft, setDnsCustomDraft] = useState('')
  const [dnsError, setDnsError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.lenore.getPrivacyState()
      setPrivacy(next)
    } catch {
      // keep the last known state
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!privacy?.drmInstalling) return
    const id = window.setInterval(() => void refresh(), 1500)
    return () => window.clearInterval(id)
  }, [privacy?.drmInstalling, refresh])

  useEffect(() => {
    const next = shields?.privacy
    if (!next) return
    // Only accept pushed copies that are at least as new as what we hold, so a
    // slow invoke can never overwrite fresher data.
    setPrivacy((prev) => (!prev || next.generatedAt >= prev.generatedAt ? next : prev))
  }, [shields])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (confirm) setConfirm(null)
        else onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirm, onClose])

  useEffect(() => {
    rootRef.current?.focus()
  }, [])

  const run = async (key: string, fn: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(key)
    setNotice(null)
    try {
      await fn()
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      setNotice({ text: raw.replace(/^Error invoking remote method '[^']+':\s*/i, ''), kind: 'error' })
    } finally {
      setBusy(null)
      void refresh()
    }
  }

  const setWebRtc = (enabled: boolean): void => {
    window.lenore.updateSettings({ webrtcLeakProtection: enabled })
  }

  const setStripParams = (enabled: boolean): void => {
    window.lenore.updateSettings({ shieldsStripTrackingParams: enabled })
  }

  const setDrm = (enabled: boolean): void => {
    window.lenore.updateSettings({ drmPlayback: enabled })
    window.setTimeout(() => void refresh(), 250)
  }

  // Retry a failed CDM install: turning DRM off and back on re-runs the
  // startup gate for this session when possible, and stays honest about the
  // restart Electron needs when the updater only started at launch.
  const retryDrm = (): void => {
    window.lenore.updateSettings({ drmPlayback: false })
    window.setTimeout(() => {
      window.lenore.updateSettings({ drmPlayback: true })
      void refresh()
    }, 300)
  }

  const applyIsolation = (isolation: 'persistent' | 'ephemeral'): void => {
    if (!privacy) return
    void run('isolation', async () => {
      await window.lenore.setSpaceIsolation(privacy.space.id, isolation)
      setConfirm(null)
      setNotice({
        text:
          isolation === 'ephemeral'
            ? `“${privacy.space.name}” is now Ephemeral. Its saved data was wiped and every visit starts clean.`
            : `“${privacy.space.name}” is now Persistent. Storage will be kept on disk from now on.`,
        kind: 'ok'
      })
    })
  }

  const clearSpace = (): void => {
    if (!privacy) return
    void run('clear', async () => {
      await window.lenore.clearSpaceData(privacy.space.id)
      setConfirm(null)
      setNotice({
        text: `Cookies, storage, cache and history for “${privacy.space.name}” were cleared.`,
        kind: 'ok'
      })
    })
  }

  const updateLists = (): void => {
    setUblockMsg(null)
    void run('ublock', async () => {
      const result: UblockUpdateResult = await window.lenore.updateFilterListsNow()
      if (result.ok) {
        setUblockMsg(result.message || 'Filter lists updated. Automatic updates stay off.')
      } else {
        setUblockMsg(result.message || 'Could not update filter lists.')
      }
    })
  }

  // Keep the custom DoH field in sync when the saved value changes (e.g. after
  // a successful apply normalizes the URL, or settings are changed elsewhere).
  const savedCustomServer = privacy?.dns.customServer || ''
  useEffect(() => {
    setDnsCustomDraft(savedCustomServer)
  }, [savedCustomServer])

  const applyDns = (patch: { dnsMode?: DnsMode; dnsProvider?: DnsProviderId; dnsCustomServer?: string }): void => {
    setDnsError(null)
    if (patch.dnsCustomServer !== undefined && !normalizeDohServer(patch.dnsCustomServer)) {
      setDnsError('Enter a full https:// DNS-over-HTTPS URL (for example https://dns.example/dns-query).')
      return
    }
    void run('dns', async () => {
      const next = await window.lenore.setDnsSettings(patch)
      if (next) setPrivacy(next)
    })
  }

  const topDomains = useMemo(() => privacy?.blockedDomains.slice(0, 24) || [], [privacy])
  const topParams = useMemo(() => privacy?.strippedParams.names.slice(0, 24) || [], [privacy])

  const activeSpaceName = privacy?.space.name || 'this Space'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={rootRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Privacy"
        data-privacy-panel
        className="lenore-surface w-full max-w-3xl max-h-[88vh] flex flex-col border border-white/15 bg-[#131318] text-zinc-100 shadow-2xl outline-none overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-3.5 border-b border-white/[0.08] shrink-0">
          <div
            className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: `linear-gradient(135deg, ${accent}, rgba(255,255,255,0.12))` }}
          >
            <ShieldCheck className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[14px] font-semibold text-zinc-50 leading-5">Privacy</h2>
            <p className="text-[10.5px] text-zinc-400 leading-snug">
              What Lenore blocks, strips and keeps on this device — and nothing else.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-privacy-close
            className="px-2.5 py-1 rounded-lg text-[11px] text-zinc-300 hover:text-white hover:bg-white/10 border border-white/10 transition-colors duration-150 motion-reduce:transition-none"
          >
            Close
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3">
          {!privacy ? (
            <div className="py-10 text-center text-[12px] text-zinc-400">Loading privacy report…</div>
          ) : (
            <>
              {/* Session overview */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-privacy-overview>
                <Stat
                  value={String(privacy.blockedRequests)}
                  label={privacy.blockedRequests === 1 ? 'request blocked' : 'requests blocked'}
                  testId="blocked"
                />
                <Stat
                  value={String(privacy.strippedParams.total)}
                  label={
                    privacy.strippedParams.total === 1
                      ? 'tracking parameter removed'
                      : 'tracking parameters removed'
                  }
                  testId="stripped"
                />
                <Stat
                  value={String(privacy.httpsUpgrades)}
                  label={privacy.httpsUpgrades === 1 ? 'HTTPS upgrade' : 'HTTPS upgrades'}
                  testId="upgrades"
                />
                <Stat
                  value={String(privacy.fingerprintProtectedViews)}
                  label={
                    privacy.fingerprintProtectedViews === 1
                      ? 'view fingerprint-protected'
                      : 'views fingerprint-protected'
                  }
                  testId="fingerprint-views"
                />
              </div>

              {/* Blocked domains */}
              <Section
                icon={<EyeOff className="w-3.5 h-3.5" />}
                title="Blocked requests"
                hint="Counted from uBlock Origin page stores (or the native fallback blocker) in your open tabs. No full URLs are recorded here."
              >
                {topDomains.length === 0 ? (
                  <p className="text-[11px] text-zinc-400" data-privacy-no-blocked>
                    Nothing blocked in open tabs right now.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5" data-privacy-blocked-domains>
                    {topDomains.map((d) => (
                      <span
                        key={d.domain}
                        className="inline-flex items-center gap-1 max-w-full rounded-md border border-emerald-400/15 bg-emerald-500/[0.08] px-1.5 py-0.5 text-[10px] text-emerald-100/90"
                      >
                        <span className="truncate">{d.domain}</span>
                        <span className="font-mono text-emerald-300/80">×{d.count}</span>
                      </span>
                    ))}
                    {privacy.blockedDomains.length > topDomains.length && (
                      <span className="px-1.5 py-0.5 text-[10px] text-zinc-400">
                        +{privacy.blockedDomains.length - topDomains.length} more
                      </span>
                    )}
                  </div>
                )}
              </Section>

              {/* Tracking parameters */}
              <Section
                icon={<Link2 className="w-3.5 h-3.5" />}
                title="Tracking parameters removed"
                hint="Known click IDs and campaign tags are stripped from addresses before a page loads and before history saves them. Names only — never the address itself."
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    {topParams.length === 0 ? (
                      <p className="text-[11px] text-zinc-400" data-privacy-no-stripped>
                        No tracking parameters have been removed this session.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5" data-privacy-stripped-names>
                        {topParams.map((p) => (
                          <span
                            key={p.name}
                            className="inline-flex items-center gap-1 rounded-md border border-sky-400/15 bg-sky-500/[0.08] px-1.5 py-0.5 text-[10px] font-mono text-sky-100/90"
                          >
                            {p.name}
                            <span className="text-sky-300/80">×{p.count}</span>
                          </span>
                        ))}
                        {privacy.strippedParams.names.length > topParams.length && (
                          <span className="px-1.5 py-0.5 text-[10px] text-zinc-400">
                            +{privacy.strippedParams.names.length - topParams.length} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <Switch
                    checked={privacy.stripTrackingParams}
                    onChange={() => setStripParams(!privacy.stripTrackingParams)}
                    label="Strip tracking parameters by default"
                    testId="strip"
                  />
                </div>
                <p className="mt-2 text-[10px] text-zinc-500 leading-snug">
                  Applies to new navigations in every Space. Per-site override lives in the Shields
                  panel (Shields button in the toolbar).
                </p>
              </Section>

              {/* WebRTC */}
              <Section
                icon={<Wifi className="w-3.5 h-3.5" />}
                title="WebRTC IP leak protection (app-wide)"
                hint="One policy for the whole browser: WebRTC may only use the public network interface, so sites cannot learn local/LAN addresses through WebRTC."
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="text-zinc-400">Current policy</span>
                      <span className="font-mono text-[10.5px] text-zinc-200" data-privacy-webrtc-policy>
                        {privacy.webrtcPolicy}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-zinc-400 leading-snug">
                      This is applied to every site in every Space and cannot be overridden per
                      site or per Space. While it is on, some LAN-only video calls or screen shares
                      may fail to connect. Turning it off takes effect immediately for open views;
                      the launch policy changes on the next start of Lenore.
                    </p>
                  </div>
                  <Switch
                    checked={privacy.webrtcLeakProtection}
                    onChange={() => setWebRtc(!privacy.webrtcLeakProtection)}
                    label="WebRTC IP leak protection"
                    testId="webrtc"
                  />
                </div>
              </Section>

              {/* DRM playback */}
              <Section
                icon={<Lock className="w-3.5 h-3.5" />}
                title="DRM playback (Widevine CDM)"
                hint="Off by default. Protected audio/video such as Spotify needs Google's Widevine CDM, which Chromium fetches through its component updater."
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-[10.5px] text-zinc-400 leading-snug" data-privacy-drm-note>
                      {!privacy.drmPlayback ? (
                        <>
                          While off, the component updater is disabled: no CDM download and no
                          background update connection.
                        </>
                      ) : privacy.drmRestartRequired ? (
                        <>
                          DRM playback is on. Electron only starts the component updater at launch,
                          so restart Lenore once to download or register Widevine. After that the
                          updater returns to offline mode for the session.{' '}
                          <button
                            type="button"
                            data-privacy-drm-relaunch
                            onClick={() => void window.lenore.relaunchApp()}
                            className="text-emerald-300 hover:text-emerald-200 underline underline-offset-2"
                          >
                            Restart Lenore now
                          </button>
                        </>
                      ) : privacy.drmInstalling && !privacy.drmReady ? (
                        <>
                          DRM playback is on. Widevine CDM is downloading or being verified in the
                          background; the component updater returns to offline mode once it
                          finishes.
                        </>
                      ) : privacy.drmError ? (
                        <>
                          <span data-privacy-drm-error>
                            Widevine CDM install failed: {privacy.drmError}{' '}
                          </span>
                          <button
                            type="button"
                            data-privacy-drm-retry
                            onClick={retryDrm}
                            className="text-emerald-300 hover:text-emerald-200 underline underline-offset-2"
                          >
                            Retry
                          </button>
                        </>
                      ) : privacy.drmReady ? (
                        <>
                          DRM playback is on. Widevine CDM is ready; the component updater stays
                          offline for the rest of this session.
                        </>
                      ) : (
                        <>DRM playback is on. Restart Lenore to download Widevine CDM.</>
                      )}
                    </p>
                  </div>
                  <Switch
                    checked={privacy.drmPlayback}
                    onChange={() => setDrm(!privacy.drmPlayback)}
                    label="DRM playback (Widevine)"
                    testId="drm"
                  />
                </div>
              </Section>

              {/* DNS */}
              <Section
                icon={<Network className="w-3.5 h-3.5" />}
                title="DNS (app-wide)"
                hint="System DNS uses whatever resolver your operating system is configured with. Secure DoH sends every DNS lookup only over HTTPS to a resolver you choose, with no plaintext fallback."
              >
                <div className="flex flex-wrap items-center gap-2 mb-2.5">
                  {(['system', 'secure'] as DnsMode[]).map((mode) => {
                    const selected = privacy.dns.requestedMode === mode
                    return (
                      <button
                        key={mode}
                        type="button"
                        data-privacy-dns-mode={mode}
                        aria-pressed={selected}
                        disabled={busy !== null}
                        onClick={() => {
                          if (selected) return
                          if (mode === 'secure' && privacy.dns.provider === 'custom' && !normalizeDohServer(dnsCustomDraft)) {
                            setDnsError('Pick a preset provider or enter a valid https:// DoH URL before switching to Secure DoH.')
                            return
                          }
                          applyDns({ dnsMode: mode })
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] border transition-colors duration-150 motion-reduce:transition-none disabled:opacity-50 ${
                          selected
                            ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-100 font-medium'
                            : 'border-white/10 text-zinc-300 hover:bg-white/10'
                        }`}
                      >
                        {mode === 'system' ? 'System DNS' : 'Secure DoH'}
                      </button>
                    )
                  })}
                  <span className="inline-flex items-center gap-1.5 ml-auto text-[10.5px] text-zinc-400">
                    Active now:
                    <span
                      data-privacy-dns-active
                      className={`font-mono text-[10.5px] ${privacy.dns.mode === 'secure' ? 'text-emerald-200' : 'text-zinc-200'}`}
                    >
                      {privacy.dns.mode === 'secure' && privacy.dns.server
                        ? `secure · ${privacy.dns.server}`
                        : 'system'}
                    </span>
                  </span>
                </div>

                {privacy.dns.requestedMode === 'secure' && (
                  <div className="space-y-2 mb-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {DOH_PROVIDERS.map((p) => {
                        const selected = privacy.dns.provider === p.id
                        return (
                          <button
                            key={p.id}
                            type="button"
                            data-privacy-dns-provider={p.id}
                            aria-pressed={selected}
                            disabled={busy !== null}
                            onClick={() => {
                              setDnsError(null)
                              applyDns({ dnsProvider: p.id })
                            }}
                            className={`text-left px-2.5 py-1.5 rounded-lg border transition-colors duration-150 motion-reduce:transition-none disabled:opacity-50 ${
                              selected
                                ? 'border-sky-400/35 bg-sky-500/10'
                                : 'border-white/10 hover:bg-white/[0.06]'
                            }`}
                          >
                            <div className="text-[11px] font-medium text-zinc-100">{p.name}</div>
                            <div className="text-[10px] text-zinc-400 leading-snug">{p.note}</div>
                          </button>
                        )
                      })}
                      <button
                        type="button"
                        data-privacy-dns-provider="custom"
                        aria-pressed={privacy.dns.provider === 'custom'}
                        disabled={busy !== null}
                        onClick={() => {
                          setDnsError(null)
                          applyDns({ dnsProvider: 'custom' })
                        }}
                        className={`text-left px-2.5 py-1.5 rounded-lg border transition-colors duration-150 motion-reduce:transition-none disabled:opacity-50 ${
                          privacy.dns.provider === 'custom'
                            ? 'border-sky-400/35 bg-sky-500/10'
                            : 'border-white/10 hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="text-[11px] font-medium text-zinc-100">Custom server</div>
                        <div className="text-[10px] text-zinc-400 leading-snug">
                          Your own https:// DoH endpoint (RFC 8484 template).
                        </div>
                      </button>
                    </div>
                    {privacy.dns.provider === 'custom' && (
                      <form
                        className="flex flex-wrap items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault()
                          applyDns({ dnsCustomServer: dnsCustomDraft.trim() })
                        }}
                      >
                        <input
                          value={dnsCustomDraft}
                          onChange={(e) => setDnsCustomDraft(e.target.value)}
                          placeholder="https://dns.example/dns-query"
                          spellCheck={false}
                          autoComplete="off"
                          data-privacy-dns-custom
                          className="flex-1 min-w-[200px] bg-black/35 border border-white/15 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-zinc-100 outline-none focus:border-sky-400/50"
                        />
                        <button
                          type="submit"
                          disabled={busy !== null}
                          data-privacy-dns-custom-apply
                          className="px-2.5 py-1.5 rounded-lg text-[11px] border border-white/12 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-100 disabled:opacity-50"
                        >
                          Use this server
                        </button>
                      </form>
                    )}
                    {privacy.dns.fallback && (
                      <p className="text-[10.5px] text-amber-200 leading-snug" data-privacy-dns-fallback>
                        No valid custom endpoint is saved, so Lenore is falling back to System DNS
                        until you enter a valid https:// URL or pick a preset.
                      </p>
                    )}
                  </div>
                )}

                {dnsError && (
                  <p className="text-[10.5px] text-rose-200 mb-2" data-privacy-dns-error>
                    {dnsError}
                  </p>
                )}

                <p className="text-[10.5px] text-zinc-400 leading-snug">
                  Switching takes effect immediately for new lookups: Lenore flushes every Space’s
                  DNS cache and closes idle connections so open pages reconnect through the new
                  resolver. No relaunch is required; the mode is re-applied from settings on the
                  next start. Preset providers are third-party resolvers and will see the domains
                  you visit.
                </p>
              </Section>

              {/* Fingerprinting */}
              <Section
                icon={<Fingerprint className="w-3.5 h-3.5" />}
                title="Fingerprinting protection"
                hint={
                  privacy.fingerprintMode === 'extreme'
                    ? 'Extreme tier: deterministic per-session noise on canvas, WebGL, hardware hints, plugins, AudioContext/analyser, screen metrics, timezone and text measurements, injected before page scripts run.'
                    : 'Standard tier: deterministic per-session noise on canvas readback, WebGL vendor strings, hardware hints and plugins, injected before page scripts run.'
                }
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-300">
                  <span>
                    Default:{' '}
                    <span className="font-medium text-zinc-100" data-privacy-fingerprint-default>
                      {privacy.fingerprintDefault ? 'On' : 'Off'}
                    </span>
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span>
                    Mode:{' '}
                    <span
                      className="font-medium text-zinc-100"
                      data-privacy-fingerprint-mode={privacy.fingerprintMode || 'standard'}
                    >
                      {privacy.fingerprintMode === 'extreme' ? 'Extreme' : 'Standard'}
                    </span>
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span data-privacy-fingerprint-scope>
                    {privacy.fingerprintMode === 'extreme'
                      ? 'Applies to tabs, Peek previews, Lenore Mini and Easel captures. Extreme also alters AudioContext/analyser output, screen metrics, timezone and text measurements; it can break media players, CAPTCHAs and date/time pickers.'
                      : 'Applies to tabs, Peek previews, Lenore Mini and Easel captures. AudioContext, screen, timezone/locale and fonts are intentionally left untouched.'}
                  </span>
                </div>
              </Section>

              {/* Sensitive permissions */}
              <Section
                icon={<Lock className="w-3.5 h-3.5" />}
                title="Sensitive permissions"
                hint="Camera, microphone, location, notifications, screen capture and clipboard read always show an Allow / Block prompt first. Nothing is auto-allowed, whether Privacy Hardening is on or off."
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-300">
                  <span>
                    Auto-allow:{' '}
                    <span className="font-medium text-zinc-100" data-privacy-permissions-autoallow>
                      Never
                    </span>
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span>
                    Grants remembered this visit:{' '}
                    <span
                      className="font-mono font-medium text-zinc-100"
                      data-privacy-permission-grants
                    >
                      {privacy.permissions.grants}
                    </span>
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span className="text-zinc-400">
                    Kept in memory only, cleared when Lenore closes.{' '}
                    <button
                      type="button"
                      data-privacy-reset-permissions
                      disabled={busy !== null}
                      onClick={() =>
                        void run('reset-perms', async () => {
                          await window.lenore.resetSitePermissions(null)
                          setNotice({
                            text: 'Permission choices for the active site were reset to Ask.',
                            kind: 'ok'
                          })
                        })
                      }
                      className="underline decoration-dotted underline-offset-2 text-zinc-300 hover:text-white disabled:opacity-40"
                    >
                      Reset for active site
                    </button>
                  </span>
                </div>
              </Section>

              {/* Space isolation */}
              <Section
                icon={<Lock className="w-3.5 h-3.5" />}
                title={`Space storage — ${activeSpaceName}`}
                hint="Persistent keeps logins and site data on disk for this Space. Ephemeral uses a fresh in-memory session per visit and discards it when you leave the Space or quit."
              >
                <div className="flex flex-wrap items-center gap-2 mb-2.5">
                  <span
                    data-privacy-isolation={privacy.space.isolation}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${
                      privacy.space.isolation === 'ephemeral'
                        ? 'border-violet-400/30 bg-violet-500/15 text-violet-100'
                        : 'border-emerald-400/25 bg-emerald-500/10 text-emerald-100'
                    }`}
                  >
                    {privacy.space.isolation === 'ephemeral' ? 'Ephemeral' : 'Persistent'}
                  </span>
                  <span className="font-mono text-[10px] text-zinc-500 truncate max-w-[260px]" title={privacy.space.partition}>
                    {privacy.space.partition}
                  </span>
                </div>
                <p className="text-[10.5px] text-zinc-400 leading-snug mb-2.5">
                  {privacy.space.isolation === 'ephemeral'
                    ? 'This visit is running in an in-memory session. Cookies, storage, cache and logins disappear when you switch to another Space or quit; no history or archived tabs are kept for this Space.'
                    : 'This Space keeps its own cookies, storage and cache on disk. Turning on Ephemeral wipes its saved data now and starts every visit clean.'}
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  {privacy.space.isolation === 'persistent' ? (
                    confirm === 'ephemeral' ? (
                      <div
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-violet-400/25 bg-violet-500/10 px-2.5 py-2 text-[10.5px] text-violet-100"
                        data-privacy-confirm="ephemeral"
                      >
                        <span className="leading-snug">
                          Erase this Space’s saved cookies, logins, storage and cache now, and start
                          every visit empty?
                        </span>
                        <button
                          type="button"
                          data-privacy-confirm-yes
                          onClick={() => applyIsolation('ephemeral')}
                          disabled={busy !== null}
                          className="px-2 py-1 rounded-md bg-violet-500 hover:bg-violet-400 text-white font-medium disabled:opacity-50"
                        >
                          {busy === 'isolation' ? 'Switching…' : 'Make Ephemeral & erase'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirm(null)}
                          disabled={busy !== null}
                          className="px-2 py-1 rounded-md border border-white/15 text-zinc-200 hover:bg-white/10"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-privacy-make-ephemeral
                        onClick={() => setConfirm('ephemeral')}
                        disabled={busy !== null}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] border border-violet-400/25 bg-violet-500/10 hover:bg-violet-500/20 text-violet-100 disabled:opacity-50 transition-colors duration-150 motion-reduce:transition-none"
                      >
                        Make this Space Ephemeral…
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      data-privacy-make-persistent
                      onClick={() => applyIsolation('persistent')}
                      disabled={busy !== null}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] border border-emerald-400/25 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-100 disabled:opacity-50 transition-colors duration-150 motion-reduce:transition-none"
                    >
                      {busy === 'isolation' ? 'Switching…' : 'Switch to Persistent'}
                    </button>
                  )}

                  {confirm === 'clear' ? (
                    <div
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-400/25 bg-rose-500/10 px-2.5 py-2 text-[10.5px] text-rose-100"
                      data-privacy-confirm="clear"
                    >
                      <span className="leading-snug">
                        Clear cookies, storage, cache and history for {activeSpaceName}?
                      </span>
                      <button
                        type="button"
                        data-privacy-confirm-yes
                        onClick={clearSpace}
                        disabled={busy !== null}
                        className="px-2 py-1 rounded-md bg-rose-500 hover:bg-rose-400 text-white font-medium disabled:opacity-50"
                      >
                        {busy === 'clear' ? 'Clearing…' : 'Clear now'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirm(null)}
                        disabled={busy !== null}
                        className="px-2 py-1 rounded-md border border-white/15 text-zinc-200 hover:bg-white/10"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-privacy-clear-space
                      onClick={() => setConfirm('clear')}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] border border-white/10 text-zinc-200 hover:bg-white/10 disabled:opacity-50 transition-colors duration-150 motion-reduce:transition-none"
                    >
                      <Trash2 className="w-3 h-3" />
                      Clear this Space’s data…
                    </button>
                  )}
                </div>
              </Section>

              {/* uBlock Origin filter lists */}
              <Section
                icon={<RefreshCw className={`w-3.5 h-3.5 ${privacy.ublock.updating ? 'animate-spin motion-reduce:animate-none' : ''}`} />}
                title="uBlock Origin filter lists"
                hint="Local-Only: automatic list updates are switched off. Lenore uses the bundled lists and only fetches newer ones when you press the button."
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-300 mb-2.5">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3 h-3 text-zinc-500" />
                    Last updated:{' '}
                    <span className="font-medium text-zinc-100" data-privacy-ublock-updated>
                      {formatWhen(privacy.ublock.lastUpdatedAt)}
                    </span>
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span>
                    Lists in use:{' '}
                    <span className="font-mono text-zinc-100" data-privacy-ublock-lists>
                      {privacy.ublock.listCount}
                    </span>
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span data-privacy-ublock-active>
                    {privacy.ublock.active ? 'Active in this Space' : 'Not loaded in this Space yet'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    data-privacy-update-ublock
                    onClick={updateLists}
                    disabled={busy !== null || privacy.ublock.updating}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-white/12 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-100 disabled:opacity-50 transition-colors duration-150 motion-reduce:transition-none"
                  >
                    {busy === 'ublock' || privacy.ublock.updating ? (
                      <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none" />
                    ) : (
                      <RefreshCw className="w-3 h-3" />
                    )}
                    {busy === 'ublock' || privacy.ublock.updating
                      ? 'Updating filter lists…'
                      : 'Update filter lists now'}
                  </button>
                  {ublockMsg && (
                    <span className="text-[10.5px] text-zinc-400" data-privacy-ublock-message>
                      {ublockMsg}
                    </span>
                  )}
                </div>
              </Section>

              {/* Background services */}
              <Section
                icon={<Activity className="w-3.5 h-3.5" />}
                title="Background services"
                hint="Every subsystem that could talk to the network on its own, what it is set to, and where you can change it."
              >
                <div className="divide-y divide-white/[0.06] -mx-1" data-privacy-services>
                  {privacy.services.map((row) => (
                    <div
                      key={row.id}
                      data-privacy-service={row.id}
                      data-privacy-service-status={row.status}
                      className="flex flex-col sm:flex-row sm:items-start gap-1.5 sm:gap-3 px-1 py-2.5"
                    >
                      <div className="min-w-0 sm:w-[42%] shrink-0">
                        <div className="text-[11.5px] font-medium text-zinc-100 leading-snug">
                          {row.name}
                        </div>
                        <div className="text-[10px] text-zinc-500 leading-snug mt-0.5">
                          {row.controlledBy}
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <span
                          className={`inline-block rounded-md border px-1.5 py-0.5 text-[10px] font-medium mb-1 ${STATUS_STYLES[row.status]}`}
                        >
                          {row.status}
                        </span>
                        <p className="text-[10.5px] text-zinc-400 leading-snug">{row.reason}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </Section>

              {/* Space overview link */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 pb-1 text-[10.5px] text-zinc-500">
                <span className="inline-flex items-center gap-1.5">
                  <Globe className="w-3 h-3" />
                  Blocking, HTTPS upgrades and fingerprinting are per-site controllable from the
                  Shields panel in the toolbar.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    window.lenore.openUblockDashboard().catch(() => undefined)
                  }}
                  disabled={!privacy.ublock.active}
                  className="inline-flex items-center gap-1 text-zinc-300 hover:text-white disabled:opacity-40"
                >
                  Open uBlock Origin dashboard
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Footer notice */}
        {(notice || confirm) && (
          <div className="px-5 py-2.5 border-t border-white/[0.08] flex items-center gap-2 text-[11px] shrink-0">
            {notice ? (
              <>
                <Check className={`w-3.5 h-3.5 shrink-0 ${notice.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`} />
                <span
                  data-privacy-notice
                  className={notice.kind === 'ok' ? 'text-zinc-200' : 'text-rose-200'}
                >
                  {notice.text}
                </span>
              </>
            ) : (
              <span className="text-zinc-400">Confirm the action above to continue.</span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
