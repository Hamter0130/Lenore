import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  Camera,
  ChevronDown,
  Clipboard,
  Cookie,
  FileCode,
  Fingerprint,
  Link2,
  LockKeyhole,
  MapPin,
  Mic,
  MonitorUp,
  RotateCcw,
  Settings2,
  Shield,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Unplug
} from 'lucide-react'
import type {
  AppSnapshot,
  ShieldSiteRule,
  SitePermissionId,
  SitePermissionView,
  Space,
  SpaceTheme
} from '../../../shared/types'
import { getThemeAccent } from '../themeAccent'
import { themeWithWallpaper } from '../../../shared/themes'
import { useShieldsState } from '../useShieldsState'
import { useJournalSkin } from '../uiSkin'
import {
  shieldOverrideCount,
  shieldOverrideNote,
  shieldOverrideSummary,
  withShieldOverrideNote
} from '../../../shared/shieldControls'

// ---------------------------------------------------------------------------
// Lenore Shields popover (rendered in its own small WebContentsView)
// ---------------------------------------------------------------------------
// A compact, non-scrolling popover: header (domain + master switch), a
// three-tab body (Overview | Controls | Permissions) and a thin footer.
// Long explanations live in `title` tooltips here and in the Privacy panel —
// never as stacked paragraphs. Flat colours + colour-only transitions only:
// no blur, no backdrop filters, no layout animations.

type TabId = 'overview' | 'controls' | 'permissions'

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'controls', label: 'Controls' },
  { id: 'permissions', label: 'Permissions' }
]

const PERMISSION_ICONS: Record<SitePermissionId, React.ReactNode> = {
  camera: <Camera className="w-3 h-3" />,
  microphone: <Mic className="w-3 h-3" />,
  geolocation: <MapPin className="w-3 h-3" />,
  notifications: <Bell className="w-3 h-3" />,
  'screen-capture': <MonitorUp className="w-3 h-3" />,
  'clipboard-read': <Clipboard className="w-3 h-3" />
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
    data-shield-toggle={testId}
    disabled={disabled}
    onClick={onChange}
    className={`relative w-9 h-5 rounded-full shrink-0 transition-colors duration-150 motion-reduce:transition-none border disabled:opacity-40 disabled:cursor-not-allowed ${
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

/**
 * One-line control row. The explanation is a tooltip (`title`), not a
 * paragraph, so all seven controls fit without scrolling.
 */
const ControlRow: React.FC<{
  testId: string
  icon: React.ReactNode
  title: React.ReactNode
  /** Tooltip text (the full explanation lives here and in the Privacy panel). */
  hint: string
  checked: boolean
  disabled?: boolean
  onChange: () => void
  afterTitle?: React.ReactNode
}> = ({ testId, icon, title, hint, checked, disabled, onChange, afterTitle }) => (
  <div
    data-shield-row={testId}
    title={hint}
    className={`flex items-center gap-2.5 px-4 py-[7px] transition-colors duration-150 motion-reduce:transition-none ${
      disabled ? 'opacity-55' : 'hover:bg-white/[0.035]'
    }`}
  >
    <div
      className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border ${
        checked
          ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
          : 'bg-white/[0.04] border-white/10 text-zinc-500'
      }`}
    >
      {icon}
    </div>
    <div className="min-w-0 flex-1 flex items-center gap-1.5">
      <span className="text-[11.5px] font-medium text-zinc-100 leading-5 truncate">{title}</span>
      {afterTitle}
    </div>
    <Switch checked={checked} onChange={onChange} disabled={disabled} label={hint} testId={testId} />
  </div>
)

/** Three-way Ask / Allow / Block control for one sensitive permission. */
const PermissionControl: React.FC<{
  item: SitePermissionView
  disabled: boolean
  onSet: (state: 'ask' | 'allowed' | 'blocked') => void
}> = ({ item, disabled, onSet }) => {
  const active = item.state
  const options: Array<{ value: 'ask' | 'allowed' | 'blocked'; label: string; title: string; cls: string }> = [
    {
      value: 'ask',
      label: 'Ask',
      title: 'Ask with a native prompt when this site requests it (never auto-allowed)',
      cls: 'bg-white/10 text-zinc-100'
    },
    {
      value: 'allowed',
      label: 'Allow',
      title: 'Allow for this visit only (remembered in memory until Lenore closes)',
      cls: 'bg-emerald-500/25 text-emerald-100'
    },
    {
      value: 'blocked',
      label: 'Block',
      title: 'Block without asking for this visit',
      cls: 'bg-rose-500/25 text-rose-100'
    }
  ]
  return (
    <div
      data-shield-permission={item.id}
      data-permission-state={active}
      title={`${item.label} — ${options.find((o) => o.value === active)?.title || ''}`}
      className="flex items-center gap-2 px-4 py-[5px]"
    >
      <span className="w-5 h-5 rounded-md flex items-center justify-center shrink-0 border border-white/10 bg-white/[0.04] text-zinc-300">
        {PERMISSION_ICONS[item.id]}
      </span>
      <span className="text-[11px] text-zinc-200 flex-1 min-w-0 truncate">{item.label}</span>
      <div
        className="flex items-center rounded-md border border-white/10 overflow-hidden shrink-0"
        role="group"
        aria-label={`${item.label} permission`}
      >
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            title={opt.title}
            aria-pressed={active === opt.value}
            data-permission-action={`${item.id}:${opt.value}`}
            disabled={disabled}
            onClick={() => {
              if (active !== opt.value) onSet(opt.value)
            }}
            className={`px-1.5 py-0.5 text-[10px] transition-colors duration-150 motion-reduce:transition-none disabled:opacity-40 ${
              active === opt.value ? opt.cls : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export const ShieldsPopup: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  // Notebook / Field Journal UI (experimental): purely visual root attribute.
  useJournalSkin(snapshot?.settings.experimentalJournalUi === true)
  // PERF-01: per-tab block counts arrive on the coalesced shields channel; the
  // structural snapshot still supplies the Space list and theme settings.
  const shields = useShieldsState()
  const [busy, setBusy] = useState<string | null>(null)
  const [tab, setTab] = useState<TabId>('overview')
  const [domainsOpen, setDomainsOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    let gotBroadcast = false
    const unsub = window.lenore.onSnapshot((next) => {
      gotBroadcast = true
      if (!cancelled) setSnapshot(next)
    })
    void window.lenore.getSnapshot().then((initial) => {
      if (!cancelled && !gotBroadcast) setSnapshot(initial)
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  // Report the natural content size so the host panel hugs the popover.
  // Tab switches and the expandable domain list change the height and are
  // picked up by the ResizeObserver automatically.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const report = (): void => {
      const width = Math.ceil(el.offsetWidth)
      const height = Math.ceil(el.offsetHeight)
      if (width > 0 && height > 0) window.lenore.setShieldsPopupSize(width, height)
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    window.addEventListener('load', report)
    return () => {
      ro.disconnect()
      window.removeEventListener('load', report)
    }
  }, [])

  const activeSpace = useMemo<Space | null>(() => {
    if (!snapshot) return null
    return snapshot.spaces.find((s) => s.id === snapshot.activeSpaceId) || snapshot.spaces[0] || null
  }, [snapshot])

  // Draw the wallpaper palette when one is set (unless overridden) so the
  // popover accent tracks the rest of the chrome.
  const theme = useMemo<SpaceTheme | undefined>(
    () =>
      activeSpace
        ? themeWithWallpaper(activeSpace.theme, snapshot?.settings.homeWallpaper ?? null)
        : undefined,
    [activeSpace, snapshot?.settings.homeWallpaper]
  )
  const accent = useMemo(
    () => getThemeAccent(theme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [theme?.accent, theme?.colors?.join('|')]
  )

  const state = shields?.activeTabShields || null
  const s = state

  // The blocked-domain list starts collapsed for every new page / tab.
  const stateTabId = s?.tabId || ''
  const stateDomain = s?.domain || ''
  useEffect(() => {
    setDomainsOpen(false)
  }, [stateTabId, stateDomain])

  // Brave-style optimistic site controls: the switch flips on click and the
  // rows stay interactive while the rule is persisted and pushed to uBlock
  // Origin in the main process. `pending` holds the clicked values until the
  // authoritative state from the main process matches them (or the call
  // fails), so the popup never sits on a stale or dimmed toggle.
  const [pending, setPending] = useState<{
    tabId: string
    values: Partial<Record<keyof ShieldSiteRule, boolean>>
  }>({ tabId: '', values: {} })

  const pendingValues = s && pending.tabId === s.tabId ? pending.values : {}
  const valueOf = (key: keyof ShieldSiteRule): boolean => {
    if (!s) return false
    const optimistic = pendingValues[key]
    return typeof optimistic === 'boolean' ? optimistic : Boolean(s[key])
  }

  // Drop pending clicks once the stored state agrees with them (a toggle that
  // returns to the global default removes the override key entirely).
  useEffect(() => {
    const current = shields?.activeTabShields || null
    setPending((prev) => {
      if (!current || prev.tabId !== current.tabId) {
        return prev.tabId === '' && Object.keys(prev.values).length === 0
          ? prev
          : { tabId: current?.tabId || '', values: {} }
      }
      const keys = Object.keys(prev.values) as Array<keyof ShieldSiteRule>
      if (keys.length === 0) return prev
      let changed = false
      const values = { ...prev.values }
      for (const key of keys) {
        if (Boolean(current[key]) === values[key]) {
          delete values[key]
          changed = true
        }
      }
      return changed ? { tabId: prev.tabId, values } : prev
    })
  }, [shields])

  const rememberPending = (tabId: string, key: keyof ShieldSiteRule, value: boolean): void => {
    setPending((prev) =>
      prev.tabId === tabId
        ? { tabId, values: { ...prev.values, [key]: value } }
        : { tabId, values: { [key]: value } }
    )
  }

  const forgetPending = (tabId: string, key: keyof ShieldSiteRule): void => {
    setPending((prev) => {
      if (prev.tabId !== tabId || !(key in prev.values)) return prev
      const values = { ...prev.values }
      delete values[key]
      return { tabId, values }
    })
  }

  const run = async (key: string, fn: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(key)
    try {
      await fn()
    } finally {
      setBusy(null)
    }
  }

  const toggle = (key: keyof ShieldSiteRule): void => {
    if (!s) return
    // Individual controls are only locked while the site's Shields are down;
    // the master switch itself can always be flipped back on. Block scripts
    // is enforced by uBlock Origin, so it is also inert while uBO is off.
    if (key !== 'enabled' && !s.enabled) return
    if (key === 'blockScripts' && s.ublockOriginEnabled === false) return
    const tabId = s.tabId
    const next = !valueOf(key)
    rememberPending(tabId, key, next)
    void window.lenore
      .setShieldRule(tabId, { [key]: next })
      .catch(() => {
        forgetPending(tabId, key)
      })
      .finally(() => {
        // Safety net: if the stored state never confirms the click (tab
        // closed, push failed), fall back to the stored value instead of
        // showing an optimistic toggle forever.
        window.setTimeout(() => forgetPending(tabId, key), 4000)
      })
  }

  // Clear every per-site override and fall back to the global defaults, the
  // way Brave's "Reset to defaults" reverts a site.
  const resetSite = (): void => {
    if (!s) return
    const tabId = s.tabId
    setPending({ tabId, values: {} })
    void window.lenore.resetShieldRule(tabId).catch(() => undefined)
  }

  // A row whose effective value differs from the global default gets a small
  // "site override" badge so "off for this site" is never mistaken for "off
  // everywhere". The badge tooltip repeats the note shown in the row tooltip.
  const overrideBadge = (effective: boolean, global: boolean): React.ReactNode => {
    const note = shieldOverrideNote(effective, global, Boolean(s?.enabled))
    if (!note) return undefined
    return (
      <span
        data-shield-override
        title={note}
        className="shrink-0 rounded px-1 py-px text-[9px] font-medium leading-[11px] text-amber-300/90 bg-amber-400/10 border border-amber-400/20"
      >
        site override
      </span>
    )
  }

  let body: React.ReactNode

  if (!s) {
    body = <div className="px-4 py-5 text-[12px] text-zinc-400">Loading Shields…</div>
  } else if (!s.supported) {
    body = (
      <div className="px-4 py-4">
        <div className="text-[12.5px] font-medium text-zinc-100">No site loaded</div>
        <div className="text-[11px] text-zinc-400 mt-1 leading-snug">
          Open a website to control its Shields: ad and tracker blocking, HTTPS upgrades,
          fingerprinting protection, scripts and cookies.
        </div>
      </div>
    )
  } else {
    // Optimistic master state: flipping Shields off/on updates the whole
    // panel at once, and the stored state confirms it moments later.
    const shieldsUp = valueOf('enabled')
    const domains = s.blockedDomains || []
    const strippedCount = s.strippedParamCount || 0
    const strippedNames = s.strippedParamNames || []
    // Block scripts is enforced by uBlock Origin's no-scripting switch; when
    // uBO is disabled in Settings the row must not claim to be enforcing.
    const uboOn = s.ublockOriginEnabled !== false
    // Fingerprinting tier comes from Settings > Privacy (Standard default,
    // Extreme opt-in); the per-site toggle gates whichever tier is selected.
    const fpMode = s.fingerprintMode === 'extreme' ? 'extreme' : 'standard'
    // Mirror the Privacy panel's DNT state instead of assuming confirmation
    // while uBlock Origin's background header rule is still starting.
    const dntStatus =
      s.dntStatus || (snapshot?.settings.lenorePrivacyHardening !== false ? 'on' : 'off')

    // Rows that differ from the global defaults (Settings > Privacy) carry a
    // "site override" badge; the override bar shows the count and offers a
    // one-click reset to the inherited defaults.
    const overrideCount = shieldOverrideCount({
      enabled: shieldsUp,
      httpsUpgrade: valueOf('httpsUpgrade'),
      blockFingerprinting: valueOf('blockFingerprinting'),
      stripTrackingParams: valueOf('stripTrackingParams'),
      blockScripts: uboOn && valueOf('blockScripts'),
      forgetOnClose: valueOf('forgetOnClose'),
      globalHttpsUpgrade: s.globalHttpsUpgrade,
      globalBlockFingerprinting: s.globalBlockFingerprinting,
      globalStripTrackingParams: s.globalStripTrackingParams,
      // With uBO off, Block scripts is inert for every site: do not count the
      // global preference as a per-site override.
      globalBlockScripts: uboOn && s.globalBlockScripts,
      globalForgetOnClose: s.globalForgetOnClose
    })

    const compatButton = (
      <button
        type="button"
        data-shield-compat
        aria-pressed={s.compatMode}
        title={
          s.compatMode
            ? 'Leave Compatibility mode and restore the default protections for this site'
            : 'Site broken? Switches Shields, ad blocking, tracking-parameter stripping and fingerprinting protection off for this site only, then reloads. WebRTC protection is app-wide and unaffected.'
        }
        onClick={() =>
          void run('compat', () => window.lenore.setShieldCompatibilityMode(s.tabId, !s.compatMode))
        }
        disabled={busy !== null}
        className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-1.5 rounded-lg text-[10.5px] border whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none disabled:opacity-40 ${
          s.compatMode
            ? 'text-amber-100 border-amber-400/30 bg-amber-500/15 hover:bg-amber-500/25'
            : 'text-zinc-300 hover:text-white hover:bg-white/10 border-white/10'
        }`}
      >
        <Unplug className="w-3 h-3" />
        {s.compatMode ? 'Restore protections' : 'Compatibility Mode'}
      </button>
    )

    let panel: React.ReactNode
    if (tab === 'overview') {
      panel = (
        <div className="px-4 pb-2.5 space-y-2" data-shield-panel="overview">
          {s.compatMode && (
            <div
              data-shield-compat-note
              title="Shields, ad blocking, tracking-parameter stripping and fingerprinting protection are off for this site. WebRTC protection is app-wide and is not changed by this."
              className="rounded-lg border border-amber-400/20 bg-amber-500/[0.08] px-2.5 py-1.5 text-[10.5px] text-amber-100/90 leading-snug"
            >
              Compatibility Mode: protections are off for this site. WebRTC protection is
              app-wide and stays as set in Privacy.
            </div>
          )}

          <div className="flex items-center gap-2">
            {shieldsUp ? (
              <button
                type="button"
                data-shield-stats
                aria-expanded={domainsOpen}
                aria-label={
                  domainsOpen ? 'Hide blocked domains' : 'Show blocked domains on this page'
                }
                title={
                  domains.length > 0
                    ? `${domains.length} ${domains.length === 1 ? 'domain' : 'domains'} blocked on this page — click to ${domainsOpen ? 'hide' : 'show'}`
                    : 'Nothing blocked on this page'
                }
                onClick={() => setDomainsOpen((v) => !v)}
                className="flex-1 min-w-0 flex items-center gap-1 px-2 py-1.5 rounded-lg border border-white/[0.08] bg-white/[0.035] hover:bg-white/[0.07] text-left transition-colors duration-150 motion-reduce:transition-none"
              >
                <span className="text-[11.5px] font-medium text-zinc-100 font-mono whitespace-nowrap truncate">
                  <span data-shield-stat="blocked">{s.blockedCount}</span>
                  <span className="text-zinc-400 font-sans"> blocked</span>
                  <span className="text-zinc-600"> · </span>
                  <span data-shield-stat="upgrades">{s.httpsUpgrades}</span>
                  <span className="text-zinc-400 font-sans"> upgraded</span>
                </span>
                {domains.length > 0 && (
                  <ChevronDown
                    className={`w-3.5 h-3.5 ml-auto shrink-0 text-zinc-500 transition-transform duration-150 motion-reduce:transition-none ${
                      domainsOpen ? 'rotate-180' : ''
                    }`}
                  />
                )}
              </button>
            ) : (
              <span className="flex-1 min-w-0 text-[11px] text-zinc-400 leading-snug">
                Shields are down — nothing is blocked on this page.
              </span>
            )}
            {compatButton}
          </div>

          {shieldsUp && domainsOpen && (
            <div
              data-shield-domains
              className="rounded-lg border border-white/[0.06] bg-black/20 px-2.5 py-2 max-h-32 overflow-y-auto"
            >
              {domains.length === 0 ? (
                <span className="text-[10.5px] text-zinc-500">Nothing blocked on this page.</span>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {domains.slice(0, 40).map((d) => (
                    <span
                      key={d}
                      title={d}
                      className="max-w-full truncate rounded-md border border-emerald-400/15 bg-emerald-500/[0.08] px-1.5 py-0.5 text-[10px] text-emerald-100/90"
                    >
                      {d}
                    </span>
                  ))}
                  {domains.length > 40 && (
                    <span className="px-1.5 py-0.5 text-[10px] text-zinc-400">
                      +{domains.length - 40} more
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <div
            data-shield-compat-scope
            title="Compatibility Mode applies to this site only. WebRTC leak protection is an app-wide setting and is not changed by it."
            className="text-[10px] text-zinc-500 leading-4 truncate"
          >
            Compatibility Mode is per site
            <span className="text-zinc-600"> · </span>
            WebRTC protection is app-wide
          </div>

          {shieldsUp && strippedCount > 0 && (
            <div
              data-shield-stripped
              title={`Removed from this page’s address: ${strippedNames.join(', ')}`}
              className="text-[10.5px] text-zinc-400 leading-snug truncate"
            >
              <span className="text-zinc-200 font-medium">{strippedCount}</span> tracking{' '}
              {strippedCount === 1 ? 'parameter' : 'parameters'} removed
              {strippedNames.length > 0 && (
                <>
                  <span className="text-zinc-600"> · </span>
                  <span className="font-mono text-[10px] text-emerald-200/90">
                    {strippedNames.slice(0, 3).join(', ')}
                    {strippedNames.length > 3 ? ` +${strippedNames.length - 3}` : ''}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      )
    } else if (tab === 'controls') {
      panel = (
        <div
          data-shield-panel="controls"
          className="border-t border-white/[0.06] py-1"
        >
          {shieldsUp && overrideCount > 0 && (
            <div
              data-shield-override-bar
              className="mx-4 mt-1 mb-1.5 flex items-center justify-between gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-2.5 py-1.5"
            >
              <span
                data-shield-override-count
                title="These settings apply to this site only. Every other site keeps the global defaults from Settings → Privacy."
                className="min-w-0 text-[10.5px] leading-snug text-amber-100/90"
              >
                {shieldOverrideSummary(overrideCount)}
              </span>
              <button
                type="button"
                data-shield-reset-overrides
                title="Reset every Shield for this site to the global defaults and reload"
                onClick={resetSite}
                className="shrink-0 inline-flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-100 hover:bg-amber-400/20 transition-colors duration-150 motion-reduce:transition-none"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Reset to defaults
              </button>
            </div>
          )}
          <ControlRow
            testId="ads"
            icon={<Shield className="w-3 h-3" />}
            title="Block ads & trackers"
            hint={
              valueOf('blockAdsTrackers')
                ? 'Filter lists are cleaning up this page.'
                : 'Allowed on this site — reloading to apply.'
            }
            checked={valueOf('blockAdsTrackers')}
            disabled={!shieldsUp}
            onChange={() => toggle('blockAdsTrackers')}
          />
          <ControlRow
            testId="https"
            icon={<LockKeyhole className="w-3 h-3" />}
            title="Upgrade connections to HTTPS"
            hint={withShieldOverrideNote(
              'Rewrites insecure http:// links to https:// and falls back if the site has no HTTPS.',
              valueOf('httpsUpgrade'),
              s.globalHttpsUpgrade,
              shieldsUp
            )}
            checked={valueOf('httpsUpgrade')}
            disabled={!shieldsUp}
            afterTitle={overrideBadge(valueOf('httpsUpgrade'), s.globalHttpsUpgrade)}
            onChange={() => toggle('httpsUpgrade')}
          />
          <ControlRow
            testId="fingerprint"
            icon={<Fingerprint className="w-3 h-3" />}
            title="Block fingerprinting"
            hint={withShieldOverrideNote(
              fpMode === 'extreme'
                ? 'Extreme mode: standard canvas, WebGL and hardware protection plus AudioContext/analyser noise, screen metrics, timezone and text measurement noise. May break media players, CAPTCHAs and date/time pickers.'
                : 'Standard mode: fuzzes canvas readback, masks WebGL vendor strings and device hardware hints, and trims the plugin list.',
              valueOf('blockFingerprinting'),
              s.globalBlockFingerprinting,
              shieldsUp
            )}
            checked={valueOf('blockFingerprinting')}
            disabled={!shieldsUp}
            afterTitle={
              <>
                {fpMode === 'extreme' && (
                  <span
                    data-shield-fp-extreme
                    title="Extreme fingerprinting protection is selected in Settings > Privacy. Switch back to Standard there at any time; the change takes effect on the next reload or navigation."
                    className="shrink-0 rounded px-1 py-px text-[9px] font-medium leading-[11px] text-amber-300/90 bg-amber-400/10 border border-amber-400/20"
                  >
                    Extreme
                  </span>
                )}
                {overrideBadge(valueOf('blockFingerprinting'), s.globalBlockFingerprinting)}
              </>
            }
            onChange={() => toggle('blockFingerprinting')}
          />
          <ControlRow
            testId="strip"
            icon={<Link2 className="w-3 h-3" />}
            title="Strip tracking parameters"
            hint={withShieldOverrideNote(
              'Removes utm_*, fbclid, gclid and similar click IDs from addresses before this site loads or history saves them. Functional parameters are never touched.',
              valueOf('stripTrackingParams'),
              s.globalStripTrackingParams,
              shieldsUp
            )}
            checked={valueOf('stripTrackingParams')}
            disabled={!shieldsUp}
            afterTitle={overrideBadge(valueOf('stripTrackingParams'), s.globalStripTrackingParams)}
            onChange={() => toggle('stripTrackingParams')}
          />
          <ControlRow
            testId="scripts"
            icon={<FileCode className="w-3 h-3" />}
            title="Block scripts"
            hint={
              uboOn
                ? withShieldOverrideNote(
                    'Blocks page and third-party JavaScript via uBlock Origin. Reloads this page.',
                    valueOf('blockScripts'),
                    s.globalBlockScripts,
                    shieldsUp
                  )
                : 'Requires uBlock Origin - enable it in Settings > Privacy to block page and third-party JavaScript.'
            }
            checked={uboOn && valueOf('blockScripts')}
            disabled={!shieldsUp || !uboOn}
            afterTitle={
              uboOn ? (
                overrideBadge(valueOf('blockScripts'), s.globalBlockScripts)
              ) : (
                <span
                  data-shield-scripts-requires-ubo
                  title="Block scripts is enforced by uBlock Origin, which is disabled in Settings > Privacy."
                  className="shrink-0 rounded px-1 py-px text-[9px] font-medium leading-[11px] text-amber-300/90 bg-amber-400/10 border border-amber-400/20"
                >
                  Requires uBlock Origin
                </span>
              )
            }
            onChange={() => toggle('blockScripts')}
          />
          <ControlRow
            testId="cookies"
            icon={<Cookie className="w-3 h-3" />}
            title="Block third-party cookies"
            hint="A global shield for every Space. Takes effect after restarting Lenore."
            checked={s.blockThirdPartyCookies}
            disabled={busy !== null}
            afterTitle={
              s.thirdPartyCookiesRestartRequired ? (
                <button
                  type="button"
                  data-shield-relaunch
                  onClick={() => void window.lenore.relaunchApp()}
                  className="shrink-0 text-[10px] text-emerald-300 hover:text-emerald-200 underline underline-offset-2"
                >
                  Restart now
                </button>
              ) : undefined
            }
            onChange={() => {
              const next = !s.blockThirdPartyCookies
              void run('cookies', async () => {
                window.lenore.updateSettings({ shieldsBlockThirdPartyCookies: next })
              })
            }}
          />
          <ControlRow
            testId="forget"
            icon={<Trash2 className="w-3 h-3" />}
            title="Forget me when I close this site"
            hint={withShieldOverrideNote(
              'Clears cookies, storage and cache for this site when its last tab closes.',
              valueOf('forgetOnClose'),
              s.globalForgetOnClose,
              shieldsUp
            )}
            checked={valueOf('forgetOnClose')}
            disabled={!shieldsUp}
            afterTitle={overrideBadge(valueOf('forgetOnClose'), s.globalForgetOnClose)}
            onChange={() => toggle('forgetOnClose')}
          />
        </div>
      )
    } else {
      panel = (
        <div data-shield-panel="permissions" className="px-0">
          <div
            data-shield-permissions
            className="px-4 pt-1 pb-1.5 text-[10px] text-zinc-500 leading-snug"
          >
            Always asks first — even with Privacy Hardening off. Choices last until Lenore closes.
          </div>
          {s.permissions && s.permissions.length > 0 ? (
            s.permissions.map((item) => (
              <PermissionControl
                key={item.id}
                item={item}
                disabled={busy !== null}
                onSet={(next) =>
                  void run(`perm:${item.id}`, () =>
                    window.lenore.setSitePermission(
                      s.tabId,
                      item.id,
                      next === 'allowed' ? 'allow' : next === 'blocked' ? 'block' : 'reset'
                    )
                  )
                }
              />
            ))
          ) : (
            <div className="px-4 py-2 text-[10.5px] text-zinc-500">No permissions to review.</div>
          )}
        </div>
      )
    }

    body = (
      <>
        {/* Header: domain + master Shields switch */}
        <div className="flex items-center gap-2.5 px-4 pt-3 pb-2">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{
              backgroundImage: shieldsUp
                ? 'var(--settings-accent-gradient)'
                : 'linear-gradient(135deg, rgba(113,113,122,0.9), rgba(63,63,70,0.9))'
            }}
          >
            {shieldsUp ? (
              <ShieldCheck className="w-4 h-4 text-white" />
            ) : (
              <ShieldOff className="w-4 h-4 text-zinc-200" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-semibold text-zinc-50 leading-[18px] truncate" data-shields-domain>
              {s.domain}
            </div>
            <div className="text-[10px] text-zinc-400 flex items-center gap-1 leading-4">
              <span
                className={shieldsUp ? 'text-emerald-300 font-medium' : 'text-zinc-400 font-medium'}
                data-shields-status
              >
                Shields are {shieldsUp ? 'UP' : 'DOWN'}
              </span>
              {s.compatMode && (
                <>
                  <span className="text-zinc-600">·</span>
                  <span className="text-amber-300/90">compatibility mode</span>
                </>
              )}
            </div>
          </div>
          <Switch
            checked={shieldsUp}
            label="Shields for this site"
            testId="master"
            onChange={() => toggle('enabled')}
          />
        </div>

        {/* Tabs */}
        <div role="tablist" aria-label="Shields sections" className="flex items-center gap-1 px-4 pb-2">
          {TABS.map((t) => {
            const active = tab === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`shields-tab-${t.id}`}
                aria-selected={active}
                aria-controls={`shields-panel-${t.id}`}
                data-shield-tab={t.id}
                onClick={() => setTab(t.id)}
                className={`flex-1 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors duration-150 motion-reduce:transition-none ${
                  active
                    ? 'bg-white/[0.11] text-zinc-50'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]'
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </div>

        {/* Tab body. Scrolls only when the window is too short to fit the
            natural popup height; the default view never needs a scrollbar. */}
        <div
          role="tabpanel"
          id={`shields-panel-${tab}`}
          aria-labelledby={`shields-tab-${tab}`}
          className="max-h-[calc(100vh-124px)] overflow-y-auto"
        >
          {panel}
        </div>

        {/* Footer */}
        <div className="border-t border-white/[0.06] px-4 py-2 flex items-center justify-between gap-2">
          <div
            data-shield-dnt={dntStatus}
            className="flex items-center gap-1.5 text-[10px] text-zinc-500 min-w-0"
            title={
              `Global Privacy Control: requests carry Sec-GPC: 1 (or DNT where GPC is not used). ` +
              (dntStatus === 'off'
                ? 'Privacy Hardening is off: DNT and X-Client-Data stripping are not applied.'
                : dntStatus === 'pending'
                  ? 'Privacy Hardening is on, but DNT: 1 and X-Client-Data stripping are not confirmed active for this uBlock Origin session yet - the rule lives in uBO’s background page and may still be starting. If this persists, reload the Space or toggle uBlock Origin.'
                  : uboOn && s.ublockActive
                    ? 'Privacy Hardening is on: DNT: 1 and X-Client-Data stripping are applied by uBlock Origin’s background header rule.'
                    : 'Privacy Hardening is on: DNT: 1 and X-Client-Data stripping are applied by the host header hook.')
            }
          >
            <LockKeyhole className="w-3 h-3 shrink-0" />
            <span className="truncate" data-shield-dnt-label>
              GPC signal sent
              {dntStatus === 'on'
                ? ' · DNT on'
                : dntStatus === 'pending'
                  ? ' · DNT not confirmed yet'
                  : ''}
            </span>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              data-shield-clear-data
              title="Clear cookies and site data for this site now"
              onClick={() => void run('clear', () => window.lenore.clearShieldSiteData(s.tabId))}
              disabled={busy !== null}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors duration-150 motion-reduce:transition-none disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            {s.ublockActive && (
              <button
                type="button"
                data-shield-ublock
                title="Open uBlock Origin dashboard for this Space"
                onClick={() => void window.lenore.openUblockDashboard()}
                disabled={busy !== null}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors duration-150 motion-reduce:transition-none disabled:opacity-40"
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              data-shield-reset
              title="Reset Shields for this site to global defaults (clears every site override)"
              aria-label="Reset Shields for this site to global defaults"
              onClick={resetSite}
              disabled={!s.hasSiteRule}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition-colors duration-150 motion-reduce:transition-none disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </>
    )
  }

  return (
    <div
      ref={rootRef}
      data-shields-popup
      data-shield-enabled={s?.supported ? (s.enabled ? 'true' : 'false') : 'none'}
      data-shield-domain={s?.domain || ''}
      style={{ ...(accent.cssVars as React.CSSProperties), width: 360, maxWidth: '100vw' }}
      className="relative select-none text-zinc-100 antialiased"
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(120% 70% at 12% 0%, color-mix(in srgb, var(--accent, #34d399) 14%, rgba(255,255,255,0.06)) 0%, transparent 60%), linear-gradient(180deg, var(--surface-panel-raised, #1a1a22) 0%, var(--surface-panel, #131319) 100%)'
        }}
      />
      <div className="relative">{body}</div>
    </div>
  )
}
