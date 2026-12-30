import { app, session, webContents } from 'electron'
import { randomInt } from 'node:crypto'
import type {
  BrowserSettings,
  DntHeaderStatus,
  FingerprintProtectionMode,
  PrivacyBlockedDomain,
  PrivacyTrackingName,
  ShieldSiteRule,
  ShieldTabState
} from '../shared/types'
import { stripTrackingParams } from '../shared/privacy'
import { mergeEnableFeature } from '../shared/chromiumFlags'
import { normalizeFingerprintMode } from '../shared/fingerprintMode'
import { storeManager } from './store'
import { buildGoogleSignInHints, googleSignInUboConfig, isGoogleSignInUrl } from './googleSignIn'

// ---------------------------------------------------------------------------
// Lenore Shields: Brave-style privacy/security layer
// ---------------------------------------------------------------------------
// Built on the stack Lenore already ships:
//  - uBlock Origin owns session.webRequest while enabled. Rather than fighting
//    it for network events, Shields talks to uBO's own popup channel from
//    uBO's background page (no extra hidden window or renderer process) to
//    read per-tab blocked counts, whitelist ("Shields down") a site, and
//    toggle per-site script blocking.
//  - HTTPS upgrades + link-click safety + forget-on-close live in the host.
//  - Fingerprinting protection is injected in the page's MAIN world by the
//    sandboxed webView preload (canvas / WebGL / hardware).
//  - Global Privacy Control is native via Chromium's GlobalPrivacyControlForce
//    feature; third-party cookie blocking uses Chromium's phase-out switch.
// ---------------------------------------------------------------------------

const MULTI_PART_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'me.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'co.nz',
  'net.nz',
  'com.cn',
  'net.cn',
  'org.cn',
  'com.br',
  'com.mx',
  'com.tr',
  'co.in',
  'co.za',
  'com.sg',
  'com.hk',
  'co.kr',
  'com.tw',
  'com.ar',
  'co.id'
])

let thirdPartyCookiesBlockedAtLaunch = false

/**
 * Applies Chromium command-line switches for Shields. Must run before app
 * `ready` (the store is loaded early so the user's saved settings decide the
 * third-party cookie flag).
 */
export function applyShieldLaunchSwitches(settings: BrowserSettings): void {
  // Native Global Privacy Control: sends `Sec-GPC: 1` on every request and
  // exposes navigator.globalPrivacyControl. Process-wide, always on.
  // `appendSwitch` replaces the whole `enable-features` value, so merge into
  // the existing list: the relaunch bootstrap puts OverlayScrollbar there on
  // the real command line and overwriting it would silently drop overlay
  // scrollbars again (Electron 44+ reads that feature before the main script).
  const enabledFeatures = app.commandLine.getSwitchValue('enable-features')
  const mergedFeatures = mergeEnableFeature(enabledFeatures, 'GlobalPrivacyControlForce')
  if (mergedFeatures !== enabledFeatures) {
    app.commandLine.appendSwitch('enable-features', mergedFeatures)
  }

  thirdPartyCookiesBlockedAtLaunch = settings.shieldsBlockThirdPartyCookies !== false
  if (thirdPartyCookiesBlockedAtLaunch) {
    app.commandLine.appendSwitch('test-third-party-cookie-phaseout')
  }
}

export function areThirdPartyCookiesBlocked(): boolean {
  return thirdPartyCookiesBlockedAtLaunch
}

/** Lowercases a hostname and reduces it to an eTLD+1-ish site key. */
export function normalizeSiteDomain(hostname: string): string {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '')
  if (!host) return ''
  if (host === 'localhost' || isIpHost(host)) return host
  const parts = host.split('.')
  if (parts.length <= 2) return host
  const lastTwo = parts.slice(-2).join('.')
  if (MULTI_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.')
  }
  return lastTwo
}

export function siteDomainFromUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return normalizeSiteDomain(url.hostname)
  } catch {
    return ''
  }
}

/** Lower-cased URL hostname (exact host, not the registrable domain). */
function hostnameFromUrl(rawUrl: string, fallback = ''): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase() || fallback
  } catch {
    return fallback
  }
}

function isIpHost(host: string): boolean {
  return (
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.startsWith('[') ||
    (host.includes(':') && /^[0-9a-f:.]+$/i.test(host))
  )
}

/**
 * Derives the fingerprint-noise seed for one frame: the tab's random seed
 * mixed with the frame's origin (scheme + host + port). Same origin => same
 * seed for the lifetime of the tab; a different origin (first-party page vs
 * third-party iframe) gets an unrelated noise stream.
 */
function originScopedSeed(seed: number, rawUrl: string): number {
  let origin = ''
  try {
    const url = new URL(rawUrl)
    origin = url.origin && url.origin !== 'null' ? url.origin : `${url.protocol}//${url.host}`
  } catch {
    origin = rawUrl || ''
  }
  let h = (seed ^ 0x811c9dc5) >>> 0
  for (let i = 0; i < origin.length; i++) {
    h ^= origin.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  // murmur3 fmix32 avalanche so neighbouring origins/seeds diverge fully.
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b) >>> 0
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35) >>> 0
  h ^= h >>> 16
  return (h >>> 0) || 0x9e3779b9
}

/** Returns the https:// form of an http:// URL, or null when it should stay put. */
export function httpsUpgradeCandidate(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'http:') return null
    const host = url.hostname.toLowerCase()
    if (!host) return null
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      isIpHost(host)
    ) {
      return null
    }
    url.protocol = 'https:'
    return url.toString()
  } catch {
    return null
  }
}

interface EffectiveShields {
  enabled: boolean
  blockAdsTrackers: boolean
  httpsUpgrade: boolean
  blockFingerprinting: boolean
  blockThirdPartyCookies: boolean
  blockScripts: boolean
  forgetOnClose: boolean
  stripTrackingParams: boolean
}

interface WebContentsMeta {
  wcId: number
  tabId: string
  partition: string
  topUrl: string
  seed: number
  httpsUpgrades: number
  /** Tracking parameter names stripped since the current page started (name -> count). */
  strippedNames: Map<string, number>
}

export interface PreparedNavigation {
  url: string
  httpsUpgraded: boolean
  /** Tracking parameter names removed from the URL (lowercased). */
  strippedParams: string[]
}

export interface UblockListStats {
  listCount: number
  lastUpdatedAt: number | null
  autoUpdate: boolean
}

/** Applies the app-wide WebRTC IP handling policy to a page-like webContents. */
export function applyWebRtcPolicy(wc: Electron.WebContents | null | undefined, enabled: boolean): void {
  if (!wc || wc.isDestroyed()) return
  try {
    wc.setWebRTCIPHandlingPolicy(enabled ? 'default_public_interface_only' : 'default')
  } catch {
    // ignore webContents that do not support the policy (e.g. non-page types)
  }
}

/** True when the WebRTC leak-protection toggle is on. */
export function isWebRtcLeakProtectionOn(): boolean {
  return storeManager.get().settings.webrtcLeakProtection !== false
}

interface UboPopupData {
  isTrustedSite?: boolean
  noScripting?: boolean
  pageHostname?: string
  pageDomain?: string
  pageURL?: string
  pageCounts?: { blocked?: { any?: number } }
  hostnameDict?: Record<string, { counts?: { blocked?: { any?: number } } } | undefined>
  [key: string]: unknown
}

interface UboStatsCache {
  blockedCount: number
  blockedDomains: string[]
  updatedAt: number
}

/**
 * uBlock Origin's per-tab counters are cumulative for as long as it keeps the
 * tab's page store. On Electron, uBO never receives `webNavigation` events, so
 * a same-site reload does not reset its store (counts keep growing and old
 * domains linger). We therefore remember the raw cumulative totals uBO last
 * reported and treat the value at the moment a new document starts as the
 * baseline: the page's count is the growth since then.
 */
interface UboRawState {
  count: number
  pageHost: string
  hosts: Map<string, number>
}

interface NativeStats {
  count: number
  domains: Set<string>
}

export interface ShieldFrameConfig {
  fingerprint: boolean
  seed: number
  /** Fingerprinting protection tier; Extreme only when Settings explicitly opt in. */
  mode: FingerprintProtectionMode
  /** Present only on Google sign-in/OAuth frames: Chrome brand data for navigator.userAgentData. */
  googleSignIn?: { major: string; fullVersion: string } | null
}

export type UblockInfoResolver = (partition: string) => { loaded: boolean; id?: string }

const STORAGE_TYPES = [
  'cookies',
  'filesystem',
  'indexdb',
  'localstorage',
  'shadercache',
  'serviceworkers',
  'cachestorage'
] as const

class ShieldManager {
  private registered = new Map<number, WebContentsMeta>()
  private nativeStats = new Map<number, NativeStats>()
  private uboStats = new Map<number, UboStatsCache>()
  private uboRaw = new Map<number, UboRawState>()
  private uboBaseline = new Map<number, UboRawState>()
  private uboBackground = new Map<string, Electron.WebContents>()
  /** Partitions whose uBO host-bridge loop is running (one loop per partition). */
  private uboBridgeLoops = new Set<string>()
  /** PRIV-02: whether uBO's background header-hygiene rule is armed per partition. */
  private uboHeaderHygiene = new Map<string, { enabled: boolean; applied: boolean }>()
  /** Per-tab document generation: bumped on every main-frame commit so an
   *  in-flight `insertCSS` from the previous document is never recorded. */
  private uboDocGen = new Map<number, number>()
  /** Per-tab cosmetic CSS inserted through uBO: CSS text -> insertion keys. */
  private uboCssKeys = new Map<number, Map<string, string[]>>()
  /**
   * Hostname whose uBO `no-scripting` switch was pushed BEFORE the document
   * started loading (or by an explicit rule change), with the state pushed.
   * uBO decides whether to inject its no-scripting CSP when the document's
   * response headers arrive, so only a pre-load push counts as "ready".
   */
  private blockScriptsReady = new Map<number, { hostname: string; blocked: boolean }>()
  private resolveUblock: UblockInfoResolver | null = null
  private onChange: (() => void) | null = null
  private pollSource: (() => Array<{ tabId: string; wcId: number }>) | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private pollInFlight = false
  /** Polling only runs while someone is looking or a page just loaded (idle = silent). */
  private livePolling = false
  private disposed = false
  /** Session-wide Privacy panel counters (never store URLs, only names/counts). */
  private sessionHttpsUpgrades = 0
  private sessionStrippedNames = new Map<string, number>()

  setUblockResolver(resolver: UblockInfoResolver): void {
    this.resolveUblock = resolver
  }

  setOnChange(cb: () => void): void {
    this.onChange = cb
  }

  setPollSource(source: () => Array<{ tabId: string; wcId: number }>): void {
    this.pollSource = source
    if (this.livePolling) this.startPollTimer()
  }

  private startPollTimer(): void {
    if (this.pollTimer || !this.pollSource) return
    this.pollTimer = setInterval(() => void this.pollOnce(), 1300)
    this.pollTimer.unref?.()
  }

  private stopPollTimer(): void {
    if (!this.pollTimer) return
    clearInterval(this.pollTimer)
    this.pollTimer = null
  }

  /**
   * Enables/disables the live stats feed. The feed only wakes uBlock Origin
   * while the Shields popover is open or a page has just loaded; idle browsing
   * does zero polling so background renderers can sleep.
   */
  setLivePolling(active: boolean): void {
    if (this.livePolling === active) return
    this.livePolling = active
    if (active) {
      this.startPollTimer()
      void this.pollOnce()
    } else {
      this.stopPollTimer()
    }
  }

  // -------------------------------------------------------------------------
  // Site rules & effective configuration
  // -------------------------------------------------------------------------

  private ruleKey(partition: string, domain: string): string {
    return `${partition}|${domain}`
  }

  getRule(partition: string, domain: string): ShieldSiteRule {
    const rules = storeManager.get().settings.shieldSiteRules || {}
    return rules[this.ruleKey(partition, domain)] || {}
  }

  hasAnyRule(partition: string, domain: string): boolean {
    return Object.keys(this.getRule(partition, domain)).length > 0
  }

  /** Merges a patch into the persisted per-site rule; empty rules are removed. */
  setRule(partition: string, domain: string, patch: Partial<ShieldSiteRule>): ShieldSiteRule {
    if (!domain) return {}
    const settings = storeManager.get().settings
    if (!settings.shieldSiteRules || typeof settings.shieldSiteRules !== 'object') {
      settings.shieldSiteRules = {}
    }
    const key = this.ruleKey(partition, domain)
    const next: ShieldSiteRule = { ...(settings.shieldSiteRules[key] || {}), ...patch }
    // Brave-style overrides: a key is stored whenever the site's choice
    // differs from the global default, in EITHER direction (a site may turn a
    // protection on that is off by default, or off that is on by default).
    // Keys equal to the current global default are dropped so a rule only
    // stores genuine per-site overrides (and "Reset to defaults" leaves
    // nothing behind).
    if (next.enabled === undefined || next.enabled === true) delete next.enabled
    if (next.blockAdsTrackers === undefined || next.blockAdsTrackers === true) {
      delete next.blockAdsTrackers
    }
    if (
      next.httpsUpgrade === undefined ||
      next.httpsUpgrade === (settings.shieldsHttpsUpgrade !== false)
    ) {
      delete next.httpsUpgrade
    }
    if (
      next.blockFingerprinting === undefined ||
      next.blockFingerprinting === (settings.shieldsBlockFingerprinting !== false)
    ) {
      delete next.blockFingerprinting
    }
    if (next.blockScripts === undefined || next.blockScripts === (settings.shieldsBlockScripts === true)) {
      delete next.blockScripts
    }
    if (next.forgetOnClose === undefined || next.forgetOnClose === (settings.shieldsForgetOnClose === true)) {
      delete next.forgetOnClose
    }
    if (
      next.stripTrackingParams === undefined ||
      next.stripTrackingParams === (settings.shieldsStripTrackingParams !== false)
    ) {
      delete next.stripTrackingParams
    }
    if (Object.keys(next).length === 0) {
      delete settings.shieldSiteRules[key]
    } else {
      settings.shieldSiteRules[key] = next
    }
    storeManager.scheduleSave()
    return next
  }

  resetRule(partition: string, domain: string): void {
    if (!domain) return
    const settings = storeManager.get().settings
    if (!settings.shieldSiteRules) return
    delete settings.shieldSiteRules[this.ruleKey(partition, domain)]
    storeManager.scheduleSave()
  }

  clearRuleByKey(key: string): void {
    const settings = storeManager.get().settings
    if (!settings.shieldSiteRules?.[key]) return
    delete settings.shieldSiteRules[key]
    storeManager.scheduleSave()
  }

  effectiveFor(partition: string, domain: string): EffectiveShields {
    const settings = storeManager.get().settings
    return this.effectiveFrom(settings, domain ? this.getRule(partition, domain) : {})
  }

  private effectiveFrom(settings: BrowserSettings, rule: ShieldSiteRule): EffectiveShields {
    const enabled = settings.shieldsEnabled !== false && rule.enabled !== false
    const networkBlockerOn =
      settings.enableUblockOrigin !== false || settings.enableNativeBlocker !== false
    // Block scripts is enforced by uBlock Origin's no-scripting switch, so it
    // can never be active while uBlock Origin is disabled in Settings.
    const ublockOriginOn = settings.enableUblockOrigin !== false
    return {
      enabled,
      blockAdsTrackers: enabled && networkBlockerOn && rule.blockAdsTrackers !== false,
      // Per-site overrides win in both directions, like Brave Shields: a site
      // can keep a protection on when the global default is off, or off when
      // the default is on. `undefined` inherits the global default.
      httpsUpgrade: enabled && (rule.httpsUpgrade ?? settings.shieldsHttpsUpgrade !== false),
      blockFingerprinting:
        enabled && (rule.blockFingerprinting ?? settings.shieldsBlockFingerprinting !== false),
      blockThirdPartyCookies: settings.shieldsBlockThirdPartyCookies !== false,
      blockScripts:
        enabled && ublockOriginOn && (rule.blockScripts ?? settings.shieldsBlockScripts === true),
      forgetOnClose: enabled && (rule.forgetOnClose ?? settings.shieldsForgetOnClose === true),
      stripTrackingParams:
        enabled && (rule.stripTrackingParams ?? settings.shieldsStripTrackingParams !== false)
    }
  }

  // -------------------------------------------------------------------------
  // Web contents registry & navigation helpers
  // -------------------------------------------------------------------------

  registerWebContents(wcId: number, tabId: string, partition: string, initialUrl: string): void {
    this.nativeStats.delete(wcId)
    this.uboStats.delete(wcId)
    this.uboRaw.delete(wcId)
    this.uboBaseline.delete(wcId)
    this.uboCssKeys.delete(wcId)
    this.blockScriptsReady.delete(wcId)
    this.uboDocGen.set(wcId, (this.uboDocGen.get(wcId) || 0) + 1)
    this.registered.set(wcId, {
      wcId,
      tabId,
      partition,
      topUrl: initialUrl,
      seed: randomInt(1, 0x7fffffff),
      httpsUpgrades: 0,
      strippedNames: new Map()
    })
  }

  /** Drops every registry entry + uBO bridge handle for a retired partition. */
  forgetPartition(partition: string): void {
    this.dropUblockBridge(partition)
    for (const [wcId, meta] of [...this.registered.entries()]) {
      if (meta.partition !== partition) continue
      this.unregisterWebContents(wcId)
    }
  }

  /** Removes stored per-site rules for a deleted Space's partitions. */
  forgetRulesForPartitions(partitions: string[]): void {
    const settings = storeManager.get().settings
    const rules = settings.shieldSiteRules
    if (!rules) return
    let changed = false
    for (const key of Object.keys(rules)) {
      if (partitions.some((p) => key.startsWith(`${p}|`))) {
        delete rules[key]
        changed = true
      }
    }
    if (changed) storeManager.scheduleSave()
  }

  unregisterWebContents(wcId: number): void {
    const hadUbo = this.uboStats.delete(wcId)
    const hadNative = this.nativeStats.delete(wcId)
    this.uboRaw.delete(wcId)
    this.uboBaseline.delete(wcId)
    this.uboCssKeys.delete(wcId)
    this.blockScriptsReady.delete(wcId)
    this.uboDocGen.set(wcId, (this.uboDocGen.get(wcId) || 0) + 1)
    this.registered.delete(wcId)
    if (hadUbo || hadNative) this.onChange?.()
  }

  getMeta(wcId: number): WebContentsMeta | undefined {
    return this.registered.get(wcId)
  }

  /** MAIN-world preload asks synchronously at document start for its config. */
  getFrameConfig(wcId: number, frameUrl: string, isTopFrame: boolean): ShieldFrameConfig {
    const meta = this.registered.get(wcId)
    const googleCompat = (): { major: string; fullVersion: string } => {
      const hints = buildGoogleSignInHints()
      return { major: hints.major, fullVersion: hints.fullVersion }
    }
    if (!meta) {
      // Hidden popup windows are not registered with Shields, but a Google
      // sign-in popup still needs the Chrome-branded client hints.
      return {
        fingerprint: false,
        seed: 0,
        mode: 'standard',
        googleSignIn: isGoogleSignInUrl(frameUrl) ? googleCompat() : null
      }
    }
    const topUrl = isTopFrame && frameUrl ? frameUrl : meta.topUrl || frameUrl
    if (isTopFrame && frameUrl) meta.topUrl = frameUrl
    const domain = siteDomainFromUrl(topUrl)
    const eff = this.effectiveFor(meta.partition, domain)
    // Google sign-in/OAuth pages are the one narrow carve-out: anti-bot
    // scripts there compare UA/client hints/fingerprint surfaces, and canvas /
    // WebGL noise can make sign-in look like an unsupported or automated
    // browser. The guard stays on for every other site and frame.
    const googleSignIn = isGoogleSignInUrl(frameUrl) || isGoogleSignInUrl(topUrl)
    // Fingerprint noise is scoped to the frame's own origin: stable across
    // reloads and frames of one site, but different for first-party and
    // third-party origins (and between tabs, via the random tab seed). The
    // mode is read at document start, so a change applies on the next reload.
    return {
      fingerprint: eff.blockFingerprinting && !googleSignIn,
      seed: originScopedSeed(meta.seed, frameUrl || topUrl),
      mode: normalizeFingerprintMode(storeManager.get().settings.shieldsFingerprintMode),
      googleSignIn: googleSignIn ? googleCompat() : null
    }
  }

  /** Called by the engine after a committed navigation so site rules apply. */
  setTopUrl(wcId: number, url: string): void {
    const meta = this.registered.get(wcId)
    if (meta) meta.topUrl = url
  }

  /**
   * Prepares a main-frame URL for loading in a Space: strips known tracking
   * parameters (per-site rule aware) and upgrades http:// to https:// when
   * Shields allow it. Idempotent.
   */
  prepareNavigation(rawUrl: string, partition: string): PreparedNavigation {
    const stripped = this.stripTrackers(rawUrl, partition)
    let url = stripped.url
    let httpsUpgraded = false
    const candidate = httpsUpgradeCandidate(url)
    if (candidate) {
      const cdomain = siteDomainFromUrl(candidate)
      if (cdomain && this.effectiveFor(partition, cdomain).httpsUpgrade) {
        url = candidate
        httpsUpgraded = true
      }
    }
    return { url, httpsUpgraded, strippedParams: stripped.strippedParams }
  }

  /** Strips known tracking parameters for a URL in this partition (per-site rule aware). */
  stripTrackers(rawUrl: string, partition: string): { url: string; strippedParams: string[] } {
    const domain = siteDomainFromUrl(rawUrl)
    if (!domain || !this.effectiveFor(partition, domain).stripTrackingParams) {
      return { url: rawUrl, strippedParams: [] }
    }
    const res = stripTrackingParams(rawUrl, true)
    return { url: res.url, strippedParams: res.stripped }
  }

  /** Upgrades an http:// main-frame navigation when Shields allow it. */
  prepareNavigationUrl(rawUrl: string, partition: string): string {
    return this.prepareNavigation(rawUrl, partition).url
  }

  /** Counts stripped tracking parameter names for the current page + session. */
  noteStrippedParams(wcId: number | null, names: string[]): void {
    if (names.length === 0) return
    for (const name of names) {
      const key = name.trim().toLowerCase()
      if (!key) continue
      this.sessionStrippedNames.set(key, (this.sessionStrippedNames.get(key) || 0) + 1)
      const meta = wcId !== null ? this.registered.get(wcId) : undefined
      if (meta) meta.strippedNames.set(key, (meta.strippedNames.get(key) || 0) + 1)
    }
    this.onChange?.()
  }

  noteHttpsUpgrade(wcId: number): void {
    const meta = this.registered.get(wcId)
    if (!meta) return
    meta.httpsUpgrades += 1
    this.sessionHttpsUpgrades += 1
    this.onChange?.()
  }

  resetHttpsUpgrades(wcId: number): void {
    const meta = this.registered.get(wcId)
    if (meta) meta.httpsUpgrades = 0
  }

  /** Clears the per-page counters when a tab starts loading a new document. */
  resetPageStats(wcId: number): void {
    const meta = this.registered.get(wcId)
    this.nativeStats.delete(wcId)
    this.uboStats.delete(wcId)
    // Whatever uBO has counted so far belongs to the previous document; the
    // next page starts from that cumulative value.
    const raw = this.uboRaw.get(wcId)
    if (raw) {
      this.uboBaseline.set(wcId, {
        count: raw.count,
        pageHost: raw.pageHost,
        hosts: new Map(raw.hosts)
      })
    } else {
      this.uboBaseline.delete(wcId)
    }
    if (meta) {
      meta.httpsUpgrades = 0
      meta.strippedNames.clear()
    }
  }

  /**
   * The document a tab is actually showing. Live WebContents URL wins over the
   * recorded top URL; this is the single source of truth for per-site actions
   * (never uBO's possibly-stale popup data).
   */
  private tabTarget(
    wcId: number,
    explicitUrl?: string
  ): { meta: WebContentsMeta; domain: string; hostname: string; url: string } | null {
    const meta = this.registered.get(wcId)
    if (!meta) return null
    let url = meta.topUrl
    if (explicitUrl !== undefined) {
      // A destination that is about to load (or just committed): never let the
      // tab's current document override the URL the rules are pushed for.
      url = explicitUrl
    } else {
      const wc = webContents.fromId(wcId)
      if (wc && !wc.isDestroyed()) {
        const live = wc.getURL()
        if (/^https?:\/\//i.test(live)) url = live
      }
    }
    const domain = siteDomainFromUrl(url)
    if (!domain) return null
    let hostname = ''
    try {
      hostname = new URL(url).hostname
    } catch {
      hostname = domain
    }
    return { meta, domain, hostname, url }
  }

  // -------------------------------------------------------------------------
  // Stats
  // -------------------------------------------------------------------------

  /** Native fallback blocker reports each blocked request with its tab id. */
  noteNativeBlocked(wcId: number, hostname?: string): void {
    if (!this.registered.has(wcId)) return
    let entry = this.nativeStats.get(wcId)
    if (!entry) {
      entry = { count: 0, domains: new Set() }
      this.nativeStats.set(wcId, entry)
    }
    entry.count += 1
    if (hostname) entry.domains.add(hostname.toLowerCase())
    this.onChange?.()
  }

  private ublockInfo(partition: string): { loaded: boolean; id?: string } {
    return this.resolveUblock?.(partition) ?? { loaded: false }
  }

  private cacheUboStats(wcId: number, data: UboPopupData): boolean {
    const pageHost = (data.pageHostname || '').toLowerCase()
    // uBO's popup data is keyed to its own tab context. If that context has
    // not caught up with the document the tab is really showing, the numbers
    // (and hostnames) belong to another page: ignore them rather than showing
    // a stale count under the current site.
    const current = this.tabTarget(wcId)
    if (!current) return false
    if (pageHost && pageHost !== current.hostname.toLowerCase()) return false
    const rawCount = Math.max(0, Math.round(Number(data.pageCounts?.blocked?.any) || 0))
    const rawHosts = new Map<string, number>()
    const dict = data.hostnameDict
    if (dict && typeof dict === 'object') {
      for (const [host, details] of Object.entries(dict)) {
        const blocked = Math.max(0, Math.round(Number(details?.counts?.blocked?.any) || 0))
        if (blocked > 0) rawHosts.set(host.toLowerCase(), blocked)
      }
    }

    // If uBO's cumulative total went down, its page store was replaced (e.g.
    // the tab moved to another hostname): the old baseline no longer applies.
    const prevRaw = this.uboRaw.get(wcId)
    let baseline = this.uboBaseline.get(wcId)
    if (prevRaw && rawCount < prevRaw.count) {
      baseline = undefined
      this.uboBaseline.delete(wcId)
    }
    const baseCount = baseline?.count ?? 0
    const baseHosts = baseline?.hosts ?? new Map<string, number>()

    const blockedCount = Math.max(0, rawCount - baseCount)
    const domains: string[] = []
    for (const [host, count] of rawHosts) {
      if (host === pageHost) continue
      const before = baseHosts.get(host) || 0
      if (count > before) domains.push(host)
    }
    domains.sort()

    this.uboRaw.set(wcId, { count: rawCount, pageHost, hosts: rawHosts })

    const prev = this.uboStats.get(wcId)
    const changed =
      !prev ||
      prev.blockedCount !== blockedCount ||
      prev.blockedDomains.length !== domains.length ||
      prev.blockedDomains.some((d, i) => d !== domains[i])
    this.uboStats.set(wcId, { blockedCount, blockedDomains: domains, updatedAt: Date.now() })
    return changed
  }

  async refreshTabStats(tabId: string, wcId: number, quiet = false): Promise<void> {
    const meta = this.registered.get(wcId)
    if (!meta || meta.tabId !== tabId) return
    if (!this.ublockInfo(meta.partition).loaded) return
    const data = (await this.uboRequest(
      meta.partition,
      { what: 'getPopupData', tabId: wcId },
      quiet ? 1500 : 2500
    )) as UboPopupData | null
    if (!data || typeof data !== 'object') return
    const changed = this.cacheUboStats(wcId, data)
    if (changed) this.onChange?.()
  }

  private async pollOnce(): Promise<void> {
    if (!this.livePolling || this.pollInFlight || this.disposed) return
    const targets = this.pollSource?.() || []
    if (targets.length === 0) return
    this.pollInFlight = true
    try {
      await Promise.all(targets.map((t) => this.refreshTabStats(t.tabId, t.wcId, true)))
    } catch {
      // ignore polling failures
    } finally {
      this.pollInFlight = false
    }
  }

  // -------------------------------------------------------------------------
  // Snapshot of a tab's shield state
  // -------------------------------------------------------------------------

  getTabState(
    partition: string,
    tabId: string,
    wcId: number | null,
    url: string
  ): ShieldTabState {
    const settings = storeManager.get().settings
    const domain = siteDomainFromUrl(url)
    const rule = domain ? this.getRule(partition, domain) : {}
    const eff = this.effectiveFrom(settings, domain ? rule : {})
    const info = this.ublockInfo(partition)
    const ublockActive = Boolean(info.loaded)
    const ublockOriginEnabled = settings.enableUblockOrigin !== false
    // Mirror the Privacy panel's DNT state: with Privacy Hardening off the
    // headers are not sent; with uBlock Origin active the rule lives in uBO's
    // background page and is 'pending' until that page confirms it is armed;
    // with uBO off the host header hook applies DNT live.
    const dntStatus: DntHeaderStatus =
      settings.lenorePrivacyHardening === false
        ? 'off'
        : ublockActive
          ? this.isUboHeaderHygieneApplied(partition)
            ? 'on'
            : 'pending'
          : 'on'
    const uboStats = wcId !== null ? this.uboStats.get(wcId) : undefined
    const native = wcId !== null ? this.nativeStats.get(wcId) : undefined
    const meta = wcId !== null ? this.registered.get(wcId) : undefined

    let blockedCount = 0
    let blockedDomains: string[] = []
    if (!eff.blockAdsTrackers) {
      // Shields down / ads allowed for this site: nothing is being blocked, so
      // report zero even if the blocker's cumulative counters still hold the
      // totals from before the site was trusted.
      blockedCount = 0
      blockedDomains = []
    } else if (ublockActive) {
      blockedCount = uboStats?.blockedCount ?? 0
      blockedDomains = uboStats?.blockedDomains ?? []
    } else if (native) {
      blockedCount = native.count
      blockedDomains = [...native.domains].sort()
    }

    return {
      tabId,
      url,
      domain,
      supported: Boolean(domain),
      enabled: eff.enabled,
      blockAdsTrackers: eff.blockAdsTrackers,
      httpsUpgrade: eff.httpsUpgrade,
      blockFingerprinting: eff.blockFingerprinting,
      blockThirdPartyCookies: eff.blockThirdPartyCookies,
      blockScripts: eff.blockScripts,
      forgetOnClose: eff.forgetOnClose,
      stripTrackingParams: eff.stripTrackingParams,
      globalEnabled: settings.shieldsEnabled !== false,
      globalHttpsUpgrade: settings.shieldsHttpsUpgrade !== false,
      globalBlockFingerprinting: settings.shieldsBlockFingerprinting !== false,
      globalBlockThirdPartyCookies: settings.shieldsBlockThirdPartyCookies !== false,
      globalBlockScripts: settings.shieldsBlockScripts === true,
      globalForgetOnClose: settings.shieldsForgetOnClose === true,
      globalStripTrackingParams: settings.shieldsStripTrackingParams !== false,
      blockedCount,
      blockedDomains,
      httpsUpgrades: meta?.httpsUpgrades ?? 0,
      strippedParamCount: meta ? [...meta.strippedNames.values()].reduce((a, b) => a + b, 0) : 0,
      strippedParamNames: meta ? [...meta.strippedNames.keys()].sort() : [],
      fingerprintProtected: eff.blockFingerprinting,
      hasSiteRule: Object.keys(rule).length > 0,
      compatMode: rule.enabled === false,
      ublockActive,
      ublockOriginEnabled,
      fingerprintMode: normalizeFingerprintMode(settings.shieldsFingerprintMode),
      dntStatus,
      thirdPartyCookiesRestartRequired:
        (settings.shieldsBlockThirdPartyCookies !== false) !== thirdPartyCookiesBlockedAtLaunch,
      adblockerPerSite: ublockActive,
      // Filled in by BrowserEngine from the permission manager (per-site, in-memory).
      permissions: []
    }
  }

  // -------------------------------------------------------------------------
  // uBlock Origin popup channel (runs in uBO's own background page; no hidden
  // window or extra renderer is created). The vendored extension is uBO
  // 1.77.4 with one Lenore addition: `js/vapi.js` shims the chrome.* APIs
  // Electron lacks (`webNavigation`, `tabs.insertCSS`/`removeCSS`), adds the
  // PRIV-02 background header-hygiene rule (X-Client-Data strip, Sec-GPC/DNT)
  // and exposes them to this class as `self.__lenoreUboBridge`. Upstream uBO
  // logic is untouched.
  // -------------------------------------------------------------------------

  /** Called when uBlock Origin is unloaded or a session is reconfigured. */
  dropUblockBridge(partition: string): void {
    this.uboBackground.delete(partition)
    this.uboHeaderHygiene.delete(partition)
    this.clearUboCssForPartition(partition)
  }

  private async uboRequest(
    partition: string,
    msg: Record<string, unknown>,
    timeoutMs = 2500
  ): Promise<unknown> {
    if (this.disposed) return null
    const bg = this.findUboBackground(partition)
    if (!bg || bg.isDestroyed()) return null
    // uBO does not answer `chrome.runtime.connect` from its own background
    // page, so invoke the registered `popupPanel` handler directly with the
    // same request uBO's popup would send.
    const script = `new Promise((resolve) => {
      try {
        const entry = self.vAPI.messaging.listeners.get('popupPanel')
        if (!entry || typeof entry.fn !== 'function') { resolve(null); return }
        let done = false
        const finish = (value) => {
          if (done) return
          done = true
          resolve(value === undefined ? null : value)
        }
        entry.fn(${JSON.stringify(msg)}, { privileged: true, frameId: 0 }, finish)
        setTimeout(() => finish(null), ${Math.max(300, Math.round(timeoutMs))})
      } catch (e) { resolve(null) }
    })`
    try {
      const res = await bg.executeJavaScript(script, true)
      return res ?? null
    } catch {
      return null
    }
  }

  private async fetchPopupData(partition: string, wcId: number, timeoutMs = 2000): Promise<UboPopupData | null> {
    const data = await this.uboRequest(partition, { what: 'getPopupData', tabId: wcId }, timeoutMs)
    return data && typeof data === 'object' ? (data as UboPopupData) : null
  }

  // -------------------------------------------------------------------------
  // uBlock Origin tab context sync + host bridge
  // -------------------------------------------------------------------------
  // Electron's extension API has neither `chrome.webNavigation` nor
  // `chrome.tabs.insertCSS`/`removeCSS`. The Lenore shim in `js/vapi.js`
  // provides both and exposes them on the background page as
  // `self.__lenoreUboBridge`:
  //  - `emit(name, details)` fires uBO's own `webNavigation` listeners, so
  //    uBO's scriptlet engine injects `##+js(...)` code on commit and uBO
  //    updates its tab context/page store exactly as it would in Chrome.
  //  - `take()` parks until uBO queues cosmetic CSS operations, which the
  //    host applies with `webContents.insertCSS(code, { cssOrigin: 'user' })`
  //    and removes again when uBO asks for it.
  //  - `setHeaderHygiene({ enabled })` arms the PRIV-02 `onBeforeSendHeaders`
  //    rule (inert until enabled): strips X-Client-Data and forces
  //    Sec-GPC/DNT: 1 while Privacy Hardening is on, because the host's own
  //    session.webRequest hook cannot coexist with uBO.
  // Same-document URL changes (`did-navigate-in-page`) have no webNavigation
  // event here, so those alone replay uBO's `tabs.onUpdated` path via
  // `self.µBlock`. Upstream uBO filtering logic is not modified.

  private findUboBackground(partition: string): Electron.WebContents | null {
    const info = this.ublockInfo(partition)
    if (!info.loaded || !info.id) return null
    const prefix = `chrome-extension://${info.id}/`
    const cached = this.uboBackground.get(partition)
    if (cached && !cached.isDestroyed() && cached.getURL().startsWith(prefix)) return cached
    const found =
      webContents
        .getAllWebContents()
        .find(
          (w) =>
            !w.isDestroyed() && w.getType() === 'backgroundPage' && w.getURL().startsWith(prefix)
        ) || null
    if (!found) {
      this.uboBackground.delete(partition)
      return null
    }
    this.uboBackground.set(partition, found)
    return found
  }

  /** Emits one `webNavigation` event into uBO's background through the shim. */
  private emitUboNavigation(
    wcId: number,
    event: 'webNavigation.onBeforeNavigate' | 'webNavigation.onCommitted',
    url: string,
    extra: Record<string, unknown> = {}
  ): void {
    const meta = this.registered.get(wcId)
    if (!meta || !/^https?:\/\//i.test(url)) return
    if (!this.ublockInfo(meta.partition).loaded) return
    const bg = this.findUboBackground(meta.partition)
    if (!bg || bg.isDestroyed()) return
    const details = {
      tabId: wcId,
      frameId: 0,
      parentFrameId: -1,
      url,
      timeStamp: Date.now(),
      ...extra
    }
    const script =
      `(() => { try { const b = self.__lenoreUboBridge;` +
      ` if (!b || typeof b.emit !== 'function') return false;` +
      ` return b.emit(${JSON.stringify(event)}, ${JSON.stringify(details)}) === true;` +
      ` } catch (e) { return false } })()`
    void bg.executeJavaScript(script, true).catch(() => undefined)
  }

  /** Mirrors uBO's `webNavigation.onBeforeNavigate` when a main-frame navigation starts. */
  noteTabStart(wcId: number, url: string): void {
    this.emitUboNavigation(wcId, 'webNavigation.onBeforeNavigate', url)
  }

  /**
   * Mirrors uBO's `webNavigation.onCommitted` (a new document, `commit`) or
   * `tabs.onUpdated` (same-document URL change, `update`) for one of Lenore's
   * tabs.
   *
   * `commit` runs when the main frame commits (`did-navigate`): uBO's own
   * `webNavigation.onCommitted` handler rebuilds its tab context and page
   * store from that event, so per-page counters start from zero and the
   * hostname key matches the document being shown. `update` covers
   * `did-navigate-in-page` and only refreshes the URL, keeping the counters
   * when the hostname is unchanged.
   */
  noteTabNavigation(
    wcId: number,
    url: string,
    mode: 'commit' | 'update' = 'commit',
    title = ''
  ): void {
    const meta = this.registered.get(wcId)
    if (!meta) return
    if (mode === 'commit') {
      // A new document replaced the previous one: CSS inserted into the old
      // document went away with it, and an in-flight insertCSS from the old
      // document must never be recorded against the new one.
      this.uboCssKeys.delete(wcId)
      this.uboDocGen.set(wcId, (this.uboDocGen.get(wcId) || 0) + 1)
      // onBeforeNavigate first so uBO's scriptlet engine has registered the
      // committed hostname (redirects, or an engine that started late) before
      // onCommitted asks it to inject the scriptlet code.
      this.emitUboNavigation(wcId, 'webNavigation.onBeforeNavigate', url)
      this.emitUboNavigation(wcId, 'webNavigation.onCommitted', url, {
        transitionType: 'link',
        transitionQualifiers: []
      })
      return
    }
    if (!/^https?:\/\//i.test(url)) return
    if (!this.ublockInfo(meta.partition).loaded) return
    const bg = this.findUboBackground(meta.partition)
    if (!bg) return
    const detail = JSON.stringify({ tabId: wcId, url, title })
    const script =
      `(() => { try { const µb = self['\\u00b5Block']; if (!µb || !µb.tabContextManager || !µb.bindTabToPageStore) return false;` +
      ` const d = ${detail}; µb.tabContextManager.commit(d.tabId, d.url);` +
      ` µb.bindTabToPageStore(d.tabId, 'tabUpdated', { id: d.tabId, url: d.url, title: d.title });` +
      ` return true } catch (e) { return false } })()`
    void bg.executeJavaScript(script, true).catch(() => undefined)
  }

  /** Mirrors uBO's `tabs.onRemoved`: forget the tab's context and page store. */
  noteTabClosed(wcId: number): void {
    const meta = this.registered.get(wcId)
    if (!meta || !this.ublockInfo(meta.partition).loaded) return
    const bg = this.findUboBackground(meta.partition)
    if (!bg) return
    const script =
      `(() => { try { const µb = self['\\u00b5Block']; if (!µb) return false;` +
      ` if (µb.unbindTabFromPageStore) µb.unbindTabFromPageStore(${wcId});` +
      ` const ctx = µb.tabContextManager && µb.tabContextManager.lookup && µb.tabContextManager.lookup(${wcId}); if (ctx && ctx.destroy) ctx.destroy();` +
      ` return true } catch (e) { return false } })()`
    void bg.executeJavaScript(script, true).catch(() => undefined)
  }

  // -------------------------------------------------------------------------
  // uBlock Origin host bridge: cosmetic CSS queue
  // -------------------------------------------------------------------------

  /**
   * Starts the host-bridge loop for a partition whose uBO background is up.
   * Idempotent: at most one loop runs per partition, and it keeps running
   * across extension reloads (it re-resolves the background page each pass).
   */
  armUblockBridge(partition: string): void {
    if (this.disposed) return
    if (!this.ublockInfo(partition).loaded) return
    if (this.uboBridgeLoops.has(partition)) return
    this.uboBridgeLoops.add(partition)
    void this.runUboBridgeLoop(partition)
  }

  private async runUboBridgeLoop(partition: string): Promise<void> {
    // Parks in the background page on `__lenoreUboBridge.take()` (resolved by
    // the shim the moment uBO queues CSS); the short delays only cover the
    // page booting, reloading or going away.
    let idleRounds = 0
    try {
      while (!this.disposed) {
        const bg = this.ublockInfo(partition).loaded
          ? this.findUboBackground(partition)
          : null
        if (!bg || bg.isDestroyed()) {
          // Unloaded, or the background page is still coming up. Give a
          // reconfigure a few seconds to finish, then let the loop retire;
          // the next armUblockBridge() starts a fresh one.
          if (++idleRounds > 24) break
          await new Promise<void>((resolve) => setTimeout(resolve, 250))
          continue
        }
        let ops: unknown
        try {
          ops = await bg.executeJavaScript(
            `(() => { const b = self.__lenoreUboBridge;` +
              ` return b && typeof b.take === 'function' ? b.take() : null })()`,
            true
          )
        } catch {
          // Background page navigated away or was destroyed mid-wait.
          await new Promise<void>((resolve) => setTimeout(resolve, 150))
          continue
        }
        if (this.disposed) break
        if (Array.isArray(ops)) {
          idleRounds = 0
          if (ops.length > 0) this.applyUboCssOps(partition, ops)
          continue
        }
        // Shim not evaluated yet (page still loading): wait briefly.
        idleRounds = 0
        await new Promise<void>((resolve) => setTimeout(resolve, 150))
      }
    } finally {
      this.uboBridgeLoops.delete(partition)
      // If uBO was re-enabled while this loop was retiring, the arm call may
      // have been swallowed by the Set above; restart for the live extension.
      if (!this.disposed && this.ublockInfo(partition).loaded) this.armUblockBridge(partition)
    }
  }

  private applyUboCssOps(partition: string, ops: unknown[]): void {
    for (const op of ops) {
      try {
        this.applyUboCssOp(partition, op)
      } catch {
        // never let one malformed op break the bridge
      }
    }
  }

  private applyUboCssOp(partition: string, raw: unknown): void {
    if (!raw || typeof raw !== 'object') return
    const op = raw as { kind?: unknown; tabId?: unknown; frameId?: unknown; code?: unknown }
    const kind = op.kind === 'remove' ? 'remove' : op.kind === 'insert' ? 'insert' : null
    const tabId = typeof op.tabId === 'number' ? op.tabId : 0
    const code = typeof op.code === 'string' ? op.code : ''
    if (!kind || !code || tabId <= 0) return
    // webContents.insertCSS only targets the main frame; subframe cosmetic CSS
    // (frameId !== 0) is skipped.
    if ((typeof op.frameId === 'number' ? op.frameId : 0) !== 0) return
    const meta = this.registered.get(tabId)
    if (!meta || meta.partition !== partition) return
    const wc = webContents.fromId(tabId)
    if (!wc || wc.isDestroyed()) return

    if (kind === 'insert') {
      const gen = this.uboDocGen.get(tabId) || 0
      void wc.insertCSS(code, { cssOrigin: 'user' }).then(
        (key) => {
          if (this.disposed) return
          if ((this.uboDocGen.get(tabId) || 0) !== gen) {
            // The document was replaced while the insert was in flight.
            void wc.removeInsertedCSS(key).catch(() => undefined)
            return
          }
          let byCode = this.uboCssKeys.get(tabId)
          if (!byCode) {
            byCode = new Map()
            this.uboCssKeys.set(tabId, byCode)
          }
          const keys = byCode.get(code)
          if (keys) keys.push(key)
          else byCode.set(code, [key])
        },
        () => undefined
      )
      return
    }

    const byCode = this.uboCssKeys.get(tabId)
    const keys = byCode?.get(code)
    if (!byCode || !keys) return
    byCode.delete(code)
    if (byCode.size === 0) this.uboCssKeys.delete(tabId)
    for (const key of keys) void wc.removeInsertedCSS(key).catch(() => undefined)
  }

  /** Removes every cosmetic stylesheet uBO inserted into this Space's tabs. */
  private clearUboCssForPartition(partition: string): void {
    for (const [wcId, byCode] of [...this.uboCssKeys.entries()]) {
      const meta = this.registered.get(wcId)
      if (meta && meta.partition !== partition) continue
      this.uboCssKeys.delete(wcId)
      this.uboDocGen.set(wcId, (this.uboDocGen.get(wcId) || 0) + 1)
      const wc = webContents.fromId(wcId)
      if (!wc || wc.isDestroyed()) continue
      for (const keys of byCode.values()) {
        for (const key of keys) void wc.removeInsertedCSS(key).catch(() => undefined)
      }
    }
  }

  /**
   * Pushes Lenore's effective settings for a tab into uBlock Origin, using
   * the host's own view of the tab for the URL and hostname. uBO's toggle
   * requests are idempotent (they no-op when the state already matches), so
   * they are sent unconditionally — never gated on uBO's possibly-stale
   * `isTrustedSite`/`noScripting`/`pageHostname` fields.
   */
  private async pushRulesToUbo(
    wcId: number,
    syncTrust: boolean,
    syncScripts: boolean,
    explicitUrl?: string,
    remember = true
  ): Promise<{ data: UboPopupData | null; scriptsSynced: boolean } | null> {
    const target = this.tabTarget(wcId, explicitUrl)
    if (!target) return null
    const { meta, domain, hostname, url } = target
    if (!this.ublockInfo(meta.partition).loaded) return null
    const eff = this.effectiveFor(meta.partition, domain)
    const jobs: Array<Promise<unknown>> = []
    let scriptsJob: Promise<unknown> | null = null
    if (syncTrust) {
      const trusted = !(eff.enabled && eff.blockAdsTrackers)
      jobs.push(
        this.uboRequest(
          meta.partition,
          {
            what: 'toggleTrustedStatus',
            tabId: wcId,
            url,
            scope: 'domain',
            state: trusted
          },
          1500
        )
      )
    }
    if (syncScripts) {
      scriptsJob = this.uboRequest(
        meta.partition,
        {
          what: 'toggleHostnameSwitch',
          name: 'no-scripting',
          hostname,
          state: eff.blockScripts,
          tabId: wcId,
          persist: false
        },
        1500
      )
      jobs.push(scriptsJob)
    }
    if (jobs.length > 0) await Promise.all(jobs)
    let scriptsSynced = false
    if (scriptsJob) {
      // uBO's popupPanel handler answers with popup data once the switch has
      // been applied; null means the background page never handled it.
      scriptsSynced = (await scriptsJob) != null
      if (remember && scriptsSynced) {
        this.blockScriptsReady.set(wcId, {
          hostname: hostname.toLowerCase(),
          blocked: eff.blockScripts
        })
      }
    }
    return { data: await this.fetchPopupData(meta.partition, wcId), scriptsSynced }
  }

  /**
   * Pushes Lenore's stored site rules into uBlock Origin for a tab (whitelist
   * state for "Shields down"/ads off, and the per-hostname no-scripting switch).
   */
  async syncTab(wcId: number): Promise<void> {
    const pushed = await this.pushRulesToUbo(wcId, true, true)
    if (pushed?.data) this.cacheUboStats(wcId, pushed.data)
  }

  /** Applies a rule change to a live tab immediately (before its reload). */
  async applyRuleToTab(wcId: number, patch: Partial<ShieldSiteRule>): Promise<void> {
    const syncTrust = 'enabled' in patch || 'blockAdsTrackers' in patch
    const syncScripts = 'blockScripts' in patch || 'enabled' in patch
    if (!syncTrust && !syncScripts) return
    const pushed = await this.pushRulesToUbo(wcId, syncTrust, syncScripts)
    if (pushed?.data) this.cacheUboStats(wcId, pushed.data)
  }

  /** True when the uBO no-scripting switch for `hostname` is known to be `blocked`. */
  isBlockScriptsReady(wcId: number, hostname: string, blocked: boolean): boolean {
    const ready = this.blockScriptsReady.get(wcId)
    return Boolean(ready && ready.hostname === hostname.toLowerCase() && ready.blocked === blocked)
  }

  /** Forgets the pre-load policy marker for a tab (e.g. in tests / teardown). */
  clearBlockScriptsReady(wcId: number): void {
    this.blockScriptsReady.delete(wcId)
  }

  /**
   * True when `url` should have scripts blocked but uBO's `no-scripting`
   * switch for its hostname was not pushed before this document loaded.
   */
  needsBlockScriptsPolicy(wcId: number, url: string): boolean {
    const meta = this.registered.get(wcId)
    if (!meta) return false
    const domain = siteDomainFromUrl(url)
    if (!domain) return false
    if (!this.effectiveFor(meta.partition, domain).blockScripts) return false
    return !this.isBlockScriptsReady(wcId, hostnameFromUrl(url, domain), true)
  }

  /**
   * Pushes the destination's trust + `no-scripting` state into uBlock Origin
   * BEFORE a document starts loading, and records the hostname as ready.
   * uBO computes its no-scripting CSP when the response headers arrive, so the
   * switch must already be set at that moment; syncing after did-finish-load
   * is too late for the first document of a hostname.
   *
   * Returns true when uBO's switch for the destination now matches the site's
   * effective Block scripts setting.
   */
  async syncForNavigation(wcId: number, url: string): Promise<boolean> {
    const meta = this.registered.get(wcId)
    if (!meta) return false
    if (!/^https?:\/\//i.test(url)) return false
    const domain = siteDomainFromUrl(url)
    if (!domain) return false
    const eff = this.effectiveFor(meta.partition, domain)
    const hostname = hostnameFromUrl(url, domain)
    const pushed = await this.pushRulesToUbo(wcId, true, true, url, true)
    if (pushed?.data) this.cacheUboStats(wcId, pushed.data)
    if (!pushed?.scriptsSynced) return false
    return this.isBlockScriptsReady(wcId, hostname, eff.blockScripts)
  }

  /**
   * Best-effort pre-header push fired when a main-frame navigation starts
   * (link click, redirect, script navigation). Never marks the hostname as
   * ready - the response may already have passed uBO's header hook - so the
   * commit handler still forces one cache-bypassing reload when the policy
   * was not applied before the load. In the common case the push lands in
   * time and that reload is not needed.
   */
  async prepareForNavigation(wcId: number, url: string): Promise<void> {
    const meta = this.registered.get(wcId)
    if (!meta) return
    if (!/^https?:\/\//i.test(url)) return
    const domain = siteDomainFromUrl(url)
    if (!domain) return
    const eff = this.effectiveFor(meta.partition, domain)
    const hostname = hostnameFromUrl(url, domain)
    if (this.isBlockScriptsReady(wcId, hostname, eff.blockScripts)) return
    if (!this.ublockInfo(meta.partition).loaded) return
    await this.pushRulesToUbo(wcId, true, true, url, false)
  }

  // -------------------------------------------------------------------------
  // Forget me when I close this site
  // -------------------------------------------------------------------------

  shouldForgetOnClose(partition: string, url: string): boolean {
    const domain = siteDomainFromUrl(url)
    if (!domain) return false
    return this.effectiveFor(partition, domain).forgetOnClose
  }

  /**
   * Clears cookies, storage and code cache for a site. `urls` are the full
   * page URLs that were open for the site: they matter because an origin on a
   * non-default port (e.g. http://localhost:3000) is a different storage
   * bucket than http://localhost.
   */
  async forgetSiteData(partition: string, domain: string, urls: string[] = []): Promise<void> {
    if (!domain) return
    const ses = session.fromPartition(partition)
    try {
      const cookies = await ses.cookies.get({ domain })
      await Promise.all(
        cookies.map((cookie) => {
          const host = (cookie.domain || domain).replace(/^\./, '')
          const protocol = cookie.secure ? 'https' : 'http'
          const path = cookie.path || '/'
          return ses.cookies
            .remove(`${protocol}://${host}${path}`, cookie.name)
            .catch(() => undefined)
        })
      )
    } catch {
      // ignore cookie lookup failures
    }
    const origins = new Set<string>([
      `https://${domain}`,
      `http://${domain}`,
      `https://www.${domain}`
    ])
    for (const raw of urls) {
      try {
        const u = new URL(raw)
        if (u.protocol === 'http:' || u.protocol === 'https:') origins.add(u.origin)
      } catch {
        // ignore malformed URL
      }
    }
    const originList = [...origins]
    await Promise.all(
      originList.map((origin) =>
        ses
          .clearStorageData({ origin, storages: [...STORAGE_TYPES] })
          .catch(() => undefined)
      )
    )
    try {
      await ses.clearCodeCaches({ urls: originList.map((origin) => `${origin}/*`) })
    } catch {
      // best effort
    }
  }

  /** Clears storage for the exact page URL a tab was showing (same-site tabs). */
  async forgetUrls(partition: string, urls: string[]): Promise<void> {
    const first = urls[0]
    const domain = first ? siteDomainFromUrl(first) : ''
    if (!domain) return
    await this.forgetSiteData(partition, domain, urls)
  }

  /** Clears every site currently marked "Forget me when I close this site". */
  async forgetOpenSites(entries: Array<{ partition: string; url: string }>): Promise<void> {
    const seen = new Set<string>()
    const jobs: Array<Promise<void>> = []
    for (const entry of entries) {
      if (!this.shouldForgetOnClose(entry.partition, entry.url)) continue
      const domain = siteDomainFromUrl(entry.url)
      const key = `${entry.partition}|${domain}`
      if (!domain || seen.has(key)) continue
      seen.add(key)
      const urls = entries.filter((e) => e.partition === entry.partition && siteDomainFromUrl(e.url) === domain).map((e) => e.url)
      jobs.push(this.forgetSiteData(entry.partition, domain, urls))
    }
    await Promise.all(jobs)
  }

  // -------------------------------------------------------------------------
  // Privacy Transparency summary (counts and names only, never URLs)
  // -------------------------------------------------------------------------

  getPrivacySummary(): {
    blockedRequests: number
    blockedDomains: PrivacyBlockedDomain[]
    httpsUpgrades: number
    fingerprintProtectedViews: number
    strippedTotal: number
    strippedNames: PrivacyTrackingName[]
  } {
    let blockedRequests = 0
    const domainCounts = new Map<string, number>()
    let fingerprintProtectedViews = 0
    for (const [wcId, meta] of this.registered) {
      const wc = webContents.fromId(wcId)
      if (!wc || wc.isDestroyed()) continue
      const domain = siteDomainFromUrl(meta.topUrl)
      const eff = this.effectiveFor(meta.partition, domain)
      if (eff.blockFingerprinting && domain) fingerprintProtectedViews += 1
      if (!eff.blockAdsTrackers || !domain) continue
      const ubo = this.uboStats.get(wcId)
      if (ubo) {
        blockedRequests += ubo.blockedCount
        for (const host of ubo.blockedDomains) {
          domainCounts.set(host, (domainCounts.get(host) || 0) + 1)
        }
      }
      const native = this.nativeStats.get(wcId)
      if (!ubo && native) {
        blockedRequests += native.count
        for (const host of native.domains) {
          domainCounts.set(host, (domainCounts.get(host) || 0) + 1)
        }
      }
    }
    const blockedDomains = [...domainCounts.entries()]
      .map(([domainName, count]) => ({ domain: domainName, count }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
      .slice(0, 60)
    const strippedNames = [...this.sessionStrippedNames.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    const strippedTotal = strippedNames.reduce((acc, n) => acc + n.count, 0)
    return {
      blockedRequests,
      blockedDomains,
      httpsUpgrades: this.sessionHttpsUpgrades,
      fingerprintProtectedViews,
      strippedTotal,
      strippedNames
    }
  }

  isFingerprintDefaultOn(): boolean {
    const settings = storeManager.get().settings
    return settings.shieldsEnabled !== false && settings.shieldsBlockFingerprinting !== false
  }

  // -------------------------------------------------------------------------
  // uBlock Origin filter lists: Local-Only by default, manual update on demand
  // -------------------------------------------------------------------------

  private runUboScript(partition: string, script: string): Promise<unknown> {
    const bg = this.findUboBackground(partition)
    if (!bg || bg.isDestroyed()) return Promise.resolve(null)
    return bg.executeJavaScript(script, true).catch(() => null)
  }

  /** Turns off uBO's automatic filter-list updates (runs once its background is ready). */
  async enforceUblockLocalOnly(partition: string): Promise<boolean> {
    if (this.disposed) return false
    if (!this.ublockInfo(partition).loaded) return false
    const script = `new Promise((resolve) => {
      const started = Date.now();
      const tick = () => {
        try {
          const ub = self['\\u00b5Block'];
          if (ub && ub.userSettings) {
            try { if (ub.userSettings.autoUpdate !== false) ub.changeUserSettings('autoUpdate', false) } catch (e) {}
            resolve(true); return;
          }
        } catch (e) {}
        if (Date.now() - started > 8000) { resolve(false); return; }
        setTimeout(tick, 200);
      };
      tick();
    })`
    const res = await this.runUboScript(partition, script)
    return res === true
  }

  /**
   * PRIV-02: arms or disarms the header-hygiene listener that Lenore adds to
   * uBO's own background page (js/vapi.js). While uBlock Origin is active the
   * host cannot register its `session.webRequest` hook without starving uBO's
   * chrome.webRequest listeners, so this uBO-side rule applies the same
   * X-Client-Data removal and Sec-GPC/DNT: 1 headers. Polls briefly while the
   * background page boots, then records whether the rule was actually armed.
   */
  async pushHeaderHygieneToUbo(partition: string): Promise<boolean> {
    if (this.disposed || !this.ublockInfo(partition).loaded) {
      this.uboHeaderHygiene.delete(partition)
      return false
    }
    const enabled = storeManager.get().settings.lenorePrivacyHardening !== false
    const state = { enabled, applied: false }
    this.uboHeaderHygiene.set(partition, state)
    const flag = enabled ? 'true' : 'false'
    const google = JSON.stringify(googleSignInUboConfig())
    const deadline = Date.now() + 8000
    let ok = false
    while (
      !this.disposed &&
      Date.now() < deadline &&
      this.ublockInfo(partition).loaded &&
      this.uboHeaderHygiene.get(partition) === state
    ) {
      const bg = this.findUboBackground(partition)
      if (!bg || bg.isDestroyed()) {
        // Background page not created yet (or mid-reload): wait and retry.
        await new Promise<void>((resolve) => setTimeout(resolve, 200))
        continue
      }
      const remaining = Math.max(400, deadline - Date.now())
      const script = `new Promise((resolve) => {
        const started = Date.now();
        const tick = () => {
          try {
            const b = self.__lenoreUboBridge;
            if (b && typeof b.setHeaderHygiene === 'function') {
              resolve(b.setHeaderHygiene({ enabled: ${flag}, google: ${google} }) === true ? 'ok' : 'failed');
              return;
            }
          } catch (e) {}
          if (Date.now() - started > ${remaining}) { resolve('timeout'); return; }
          setTimeout(tick, 150);
        };
        tick();
      })`
      let res: unknown = null
      try {
        res = await bg.executeJavaScript(script, true)
      } catch {
        // Background page navigated/reloaded while we talked to it: retry.
      }
      if (res === 'ok') {
        ok = true
        break
      }
      if (res === 'failed') break
      await new Promise<void>((resolve) => setTimeout(resolve, 200))
    }
    if (this.uboHeaderHygiene.get(partition) === state) state.applied = ok
    return ok
  }

  /** True once uBO's background page confirmed its header-hygiene rule is attached. */
  isUboHeaderHygieneApplied(partition: string): boolean {
    return this.uboHeaderHygiene.get(partition)?.applied === true
  }

  /** Reads the selected filter-list count + newest list timestamp from uBO. */
  async getUblockListStats(partition: string): Promise<UblockListStats | null> {
    if (this.disposed || !this.ublockInfo(partition).loaded) return null
    const script = `(() => {
      try {
        const ub = self['\\u00b5Block'];
        if (!ub || !ub.userSettings) return null;
        const lists = ub.availableFilterLists || {};
        const selected = Array.isArray(ub.selectedFilterLists) ? ub.selectedFilterLists : null;
        let listCount = 0, last = 0;
        for (const key in lists) {
          const l = lists[key];
          if (!l || l.content !== 'filters') continue;
          if (selected && !selected.includes(key)) continue;
          listCount++;
          const wt = Number(l.writeTime) || 0;
          if (wt > last) last = wt;
        }
        return { listCount, lastUpdatedAt: last > 0 ? last : null, autoUpdate: ub.userSettings.autoUpdate !== false };
      } catch (e) { return null }
    })()`
    const res = await this.runUboScript(partition, script)
    if (!res || typeof res !== 'object') return null
    const data = res as Record<string, unknown>
    return {
      listCount: Math.max(0, Math.round(Number(data.listCount) || 0)),
      lastUpdatedAt:
        typeof data.lastUpdatedAt === 'number' && data.lastUpdatedAt > 0 ? data.lastUpdatedAt : null,
      autoUpdate: data.autoUpdate !== false
    }
  }

  /**
   * User-initiated filter-list update. uBO's automatic updater stays off; this
   * fires one `scheduleAssetUpdater({ now: true })` pass and waits for the
   * newest list timestamp to move.
   */
  async updateUblockFiltersNow(partition: string): Promise<{ ok: boolean; message?: string }> {
    if (this.disposed || !this.ublockInfo(partition).loaded) {
      return { ok: false, message: 'uBlock Origin is not active in this Space.' }
    }
    const before = await this.getUblockListStats(partition)
    const trigger = `new Promise((resolve) => {
      const started = Date.now();
      const tick = () => {
        try {
          const ub = self['\\u00b5Block'];
          if (ub && ub.userSettings && ub.scheduleAssetUpdater) {
            try { if (ub.userSettings.autoUpdate !== false) ub.changeUserSettings('autoUpdate', false) } catch (e) {}
            try { ub.scheduleAssetUpdater({ now: true, fetchDelay: 60, auto: true }); resolve(true); return; } catch (e) {}
          }
        } catch (e) {}
        if (Date.now() - started > 8000) { resolve(false); return; }
        setTimeout(tick, 200);
      };
      tick();
    })`
    const fired = await this.runUboScript(partition, trigger)
    if (fired !== true) {
      return { ok: false, message: 'uBlock Origin is still starting. Try again in a moment.' }
    }
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline && !this.disposed) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      const now = await this.getUblockListStats(partition)
      if (!now) continue
      if (
        !before ||
        now.lastUpdatedAt !== before.lastUpdatedAt ||
        now.listCount !== before.listCount
      ) {
        return { ok: true }
      }
    }
    return { ok: true, message: 'No newer filter lists were available.' }
  }

  dispose(): void {
    this.disposed = true
    this.stopPollTimer()
    this.livePolling = false
    this.uboBackground.clear()
    this.uboBridgeLoops.clear()
    this.uboHeaderHygiene.clear()
    this.uboCssKeys.clear()
    this.uboDocGen.clear()
    this.blockScriptsReady.clear()
    this.registered.clear()
    this.nativeStats.clear()
    this.uboStats.clear()
    this.uboRaw.clear()
    this.uboBaseline.clear()
  }
}

export const shieldManager = new ShieldManager()
