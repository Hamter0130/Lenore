import type {
  BrowserSettings,
  PrivacyDnsState,
  PrivacyServiceRow,
  Space
} from '../shared/types'
import { areThirdPartyCookiesBlocked } from './shields'
import { dohProviderLabel } from '../shared/dns'
import { normalizeFingerprintMode } from '../shared/fingerprintMode'

// ---------------------------------------------------------------------------
// Privacy Transparency: Background Services registry
// ---------------------------------------------------------------------------
// One honest row per background-capable subsystem: what it is set to, why,
// and where (if anywhere) the user can change it. Keep this list in sync with
// the launch switches in index.ts and the session hooks in browserEngine.ts.

export interface PrivacyServiceInputs {
  settings: BrowserSettings
  activeSpace: Space
  /** Live session partition of the active Space (ephemeral Spaces get a fresh one). */
  effectivePartition: string
  ublockActive: boolean
  ublockLastUpdatedAt: number | null
  ublockUpdating: boolean
  nativeBlockerAttached: boolean
  /** DNS configuration actually applied to Chromium's host resolver. */
  dns: PrivacyDnsState
  /** Sensitive-permission grants remembered for the current Space visit. */
  permissionGrants: number
  /** Clean Chrome-aligned User-Agent applied to the active Space session (PRIV-01). */
  userAgent: string
  /** Whether uBO's background header-hygiene rule confirmed it is attached (PRIV-02). */
  uboHeaderHygieneApplied: boolean
}

export function buildPrivacyServices(input: PrivacyServiceInputs): PrivacyServiceRow[] {
  const { settings } = input
  const uboOn = settings.enableUblockOrigin !== false
  const nativeOn = settings.enableNativeBlocker !== false
  const shieldsOn = settings.shieldsEnabled !== false
  const dns = input.dns
  const dnsRow: PrivacyServiceRow =
    dns.mode === 'secure' && dns.server
      ? {
          id: 'dns',
          name: 'DNS resolution',
          status: 'Active',
          reason: `Secure DoH: DNS queries are sent only over HTTPS to ${dohProviderLabel(dns.provider)} (${dns.server}). No plaintext DNS fallback is allowed (${
            dns.provider === 'custom' ? 'custom server' : 'preset provider'
          }). Applied to Chromium after the app became ready; a relaunch re-applies it from settings.`,
          controlledBy: 'Privacy panel → DNS'
        }
      : {
          id: 'dns',
          name: 'DNS resolution',
          status: 'Local-Only',
          reason: dns.fallback
            ? 'Secure DoH was requested but the custom server address is missing or not a valid https:// URL, so Lenore is using System DNS. Fix the endpoint or pick a preset.'
            : 'System DNS: domain names are resolved by your operating system’s configured DNS servers. DNS-over-HTTPS is switched off; no encrypted DNS request is sent to a third-party resolver.',
          controlledBy: 'Privacy panel → DNS'
        }
  const thirdPartyMismatch =
    (settings.shieldsBlockThirdPartyCookies !== false) !== areThirdPartyCookiesBlocked()

  // PRIV-02: who applies DNT + X-Client-Data stripping depends on whether
  // Privacy Hardening is on and on which network owner is active, because the
  // host webRequest hook cannot coexist with uBlock Origin.
  const hardeningOn = settings.lenorePrivacyHardening !== false
  const gpcBase =
    'Chromium sends Sec-GPC: 1 and exposes navigator.globalPrivacyControl = true on every site, with or without uBlock Origin.'
  const gpcReason = !hardeningOn
    ? `${gpcBase} Privacy Hardening is off, so DNT: 1 and X-Client-Data stripping are not applied.`
    : input.ublockActive
      ? input.uboHeaderHygieneApplied
        ? `${gpcBase} Privacy Hardening is on: uBlock Origin's own background header rule also sends DNT: 1 and strips X-Client-Data on every request. The host header hook stands down while uBO owns the session's webRequest pipeline.`
        : `${gpcBase} Privacy Hardening is on, but DNT: 1 and X-Client-Data stripping are not confirmed active for this uBlock Origin session yet — the rule lives in uBO's background page and may still be starting. If this persists, reload the Space or toggle uBlock Origin.`
      : `${gpcBase} Privacy Hardening is on: the host header hook also sends DNT: 1 and strips X-Client-Data on every request (uBlock Origin is off, so the hook can run).`

  const rows: PrivacyServiceRow[] = [
    {
      id: 'crash-reports',
      name: 'Crash reports (Breakpad / crashpad)',
      status: 'Disabled',
      reason: 'Crash dumps are never collected or uploaded. --disable-breakpad is passed at launch.',
      controlledBy: 'Launch switch (not configurable)'
    },
    {
      id: 'component-updater',
      name: 'Chromium component updater (Widevine CDM & security components)',
      status: settings.drmPlayback === true ? 'On-demand' : 'Disabled',
      reason:
        settings.drmPlayback === true
          ? 'DRM playback is enabled in the Privacy panel: the component updater is switched on only long enough to download or refresh the Widevine CDM for protected playback (e.g. Spotify), then switched back to offline mode for this session, so no persistent update connection stays open. Startup never waits for the CDM; the first protected play may need a moment while it installs.'
          : 'DRM playback is off (default): the Chromium component updater is disabled, so no Widevine CDM download, component update, or background update connection to Google takes place. DRM-protected audio/video will not play until you enable DRM playback in the Privacy panel.',
      controlledBy: 'Privacy panel - DRM playback (Widevine)'
    },
    {
      id: 'field-trials',
      name: 'Field trials / variation config',
      status: 'Disabled',
      reason: 'No remote experiment configuration is fetched or applied (--disable-field-trial-config).',
      controlledBy: 'Launch switch (not configurable)'
    },
    {
      id: 'background-networking',
      name: 'Background networking, Safe Browsing, optimization hints, media router, translate, autofill upload',
      status: 'Disabled',
      reason:
        '--disable-background-networking plus disabled features (OptimizationHints, MediaRouter, Translate, InterestFeedContentSuggestions, AutofillServerCommunication).',
      controlledBy: 'Launch switch (not configurable)'
    },
    {
      id: 'telemetry',
      name: 'Domain reliability, sync, metrics, pings',
      status: 'Disabled',
      reason:
        'No usage metrics, domain reliability reports, sync data, or hyperlink pings are sent (--disable-domain-reliability, --disable-sync, --metrics-recording-only, --no-pings).',
      controlledBy: 'Launch switch (not configurable)'
    },
    {
      id: 'connectivity-checks',
      name: 'Captive portal, connectivity and network-time checks',
      status: 'Disabled',
      reason:
        'No captive-portal probe, connectivity check or network time query is made. --dns-prefetch-disable stops speculative DNS lookups for links.',
      controlledBy: 'Launch switch (not configurable)'
    },
    dnsRow,
    {
      id: 'permissions',
      name: 'Sensitive site permissions (camera, microphone, location, notifications, screen capture, clipboard read)',
      status: 'On-demand',
      reason:
        input.permissionGrants > 0
          ? `${input.permissionGrants} ${
              input.permissionGrants === 1 ? 'grant is' : 'grants are'
            } remembered for the current Space visit (in memory only; cleared when Lenore closes or the Space is left if ephemeral). Every other request shows a native Allow / Block prompt — sensitive permissions are never auto-allowed, whether Privacy Hardening is on or off.`
          : 'Every camera, microphone, location, notification, screen-capture and clipboard-read request shows a native Allow / Block prompt. Nothing is auto-allowed, whether Privacy Hardening is on or off; grants are remembered in memory for the current Space visit only and can be reset in the Shields panel.',
      controlledBy: 'Shields panel → Permissions (per site)'
    },
    {
      id: 'spellcheck',
      name: 'Spellcheck downloads',
      status: 'Disabled',
      reason:
        'The spellchecker is disabled on every Space session and on every internal view (tabs, shell, Shields, Peek, Lenore Mini), so no dictionary is downloaded.',
      controlledBy: 'Fixed by Lenore'
    },
    {
      id: 'ublock-filter-updates',
      name: 'uBlock Origin filter-list updates',
      status: input.ublockActive ? 'Local-Only' : 'Disabled',
      reason: input.ublockActive
        ? input.ublockUpdating
          ? 'Updating filter lists now. Automatic updates are off; lists are fetched only when you press the button.'
          : 'Automatic updates are off (autoUpdate = false). The bundled lists are in use; newer lists are fetched only when you press "Update filter lists now".'
        : 'uBlock Origin is switched off in this Space, so it does not update any lists.',
      controlledBy: 'Privacy panel → Update filter lists now'
    },
    {
      id: 'ublock',
      name: 'uBlock Origin (network blocker)',
      status: uboOn && input.ublockActive ? 'Active' : uboOn ? 'On-demand' : 'Disabled',
      reason:
        uboOn && input.ublockActive
          ? 'Blocks ad and tracker requests in each Space session with the bundled filter lists. Loads when a Space session starts.'
          : uboOn
            ? 'Enabled, but not loaded yet in this Space (loads the next time a page is opened here).'
            : 'Switched off in Settings → Privacy & Shields.',
      controlledBy: 'Settings → Lenore Shields'
    },
    {
      id: 'native-blocker',
      name: 'Native fallback tracker blocker',
      status:
        nativeOn && !uboOn
          ? input.nativeBlockerAttached
            ? 'Active'
            : 'On-demand'
          : 'Disabled',
      reason:
        nativeOn && !uboOn
          ? 'Second-layer blocker used only while uBlock Origin is off. On first use it downloads its prebuilt ads/tracking list into the Lenore data folder.'
          : uboOn
            ? 'Standby: uBlock Origin owns request blocking while it is enabled.'
            : 'Switched off in Settings → Privacy & Shields.',
      controlledBy: 'Settings → Lenore Shields'
    },
    {
      id: 'gpc',
      name: 'Global Privacy Control, Do Not Track, X-Client-Data stripping',
      status: 'Active',
      reason: gpcReason,
      controlledBy: 'Settings → Lenore Privacy Hardening (Sec-GPC is always on)'
    },
    {
      id: 'user-agent',
      name: 'User-Agent & client hints',
      status: 'Active',
      reason:
        `Every Space session sends a clean, current Chrome User-Agent without an Electron token: "${input.userAgent}". Downloads and media tools reuse the same session User-Agent. ` +
        'Chromium generates Sec-CH-UA, Sec-CH-UA-Mobile and Sec-CH-UA-Platform natively from the same Chrome major version, so they stay aligned with the User-Agent. High-entropy hints (full version list, platform version, architecture, bitness, model) are only sent to sites that ask for them with Accept-CH; Lenore neither adds nor spoofs them.',
      controlledBy: 'Fixed by Lenore (per Space session)'
    },
    {
      id: 'webrtc',
      name: 'WebRTC local IP leak protection',
      status: settings.webrtcLeakProtection !== false ? 'Active' : 'Disabled',
      reason:
        settings.webrtcLeakProtection !== false
          ? 'App-wide policy: WebRTC may only use the public interface (default_public_interface_only), so local/LAN IP candidates are not exposed. It applies to every site and cannot be overridden per site; some LAN-only video calls or screen shares may not connect while it is on.'
          : 'App-wide policy is the Chromium default, so WebRTC may expose local/LAN addresses to sites.',
      controlledBy: 'Privacy panel → WebRTC toggle (app-wide)'
    },
    {
      id: 'fingerprinting',
      name:
        normalizeFingerprintMode(settings.shieldsFingerprintMode) === 'extreme'
          ? 'Fingerprinting protection (Extreme tier)'
          : 'Fingerprinting protection (Standard: canvas / WebGL / hardware)',
      status: shieldsOn && settings.shieldsBlockFingerprinting !== false ? 'Active' : 'Disabled',
      reason:
        shieldsOn && settings.shieldsBlockFingerprinting !== false
          ? normalizeFingerprintMode(settings.shieldsFingerprintMode) === 'extreme'
            ? 'Extreme tier: deterministic per-session noise is injected before page scripts run in tabs, Peek previews, Lenore Mini and Easel captures for canvas readback, WebGL, hardware hints, plugins, AudioContext/analyser, screen metrics, timezone and text measurements. Apps that rely on media playback, CAPTCHAs, date/time pickers or exact text metrics may break; switch back to Standard in Settings and reload.'
            : 'Standard tier: deterministic per-session noise is injected before page scripts run in tabs, Peek previews, Lenore Mini and Easel captures for canvas readback, WebGL vendor/renderer strings and readPixels, hardware concurrency/memory hints, plugin subsets and native-code masking. AudioContext, screen, timezone/locale and fonts are not altered.'
          : 'Switched off in Settings → Lenore Shields.',
      controlledBy: 'Settings → Lenore Shields (Standard / Extreme); per-site in the Shields panel'
    },
    {
      id: 'https-upgrades',
      name: 'HTTPS upgrades',
      status: shieldsOn && settings.shieldsHttpsUpgrade !== false ? 'Active' : 'Disabled',
      reason:
        shieldsOn && settings.shieldsHttpsUpgrade !== false
          ? 'Main-frame http:// navigations are upgraded to https://, with a one-shot plain-http fallback only when the HTTPS site cannot be reached (never for certificate errors).'
          : 'Switched off in Settings → Lenore Shields.',
      controlledBy: 'Settings → Lenore Shields; per-site in the Shields panel'
    },
    {
      id: 'third-party-cookies',
      name: 'Third-party cookie blocking',
      status: settings.shieldsBlockThirdPartyCookies !== false ? 'Active' : 'Disabled',
      reason: thirdPartyMismatch
        ? 'Changed since launch — restart Lenore to apply the new third-party cookie setting.'
        : settings.shieldsBlockThirdPartyCookies !== false
          ? 'Chromium’s third-party cookie phase-out is enabled for every Space session.'
          : 'Switched off in Settings → Lenore Shields.',
      controlledBy: 'Settings → Lenore Shields (needs restart)'
    },
    {
      id: 'tracking-params',
      name: 'Tracking-parameter stripping',
      status: shieldsOn && settings.shieldsStripTrackingParams !== false ? 'Active' : 'Disabled',
      reason:
        shieldsOn && settings.shieldsStripTrackingParams !== false
          ? 'Known click-id / campaign parameters (utm_*, fbclid, gclid, msclkid, mc_cid, ...) are removed from the URL before loading and before history/archive store it. Functional parameters are never touched.'
          : 'Switched off — URLs load and are saved exactly as written.',
      controlledBy: 'Privacy panel → toggle; per-site in the Shields panel'
    },
    {
      id: 'forget-on-close',
      name: 'Forget me when I close this site',
      status: 'On-demand',
      reason:
        'For sites you mark in the Shields panel: cookies, storage and code cache for that site are cleared when its last tab closes or when Lenore quits.',
      controlledBy: 'Shields panel → Forget when closed'
    },
    {
      id: 'ephemeral-space',
      name: `Space storage isolation — ${input.activeSpace.name}`,
      status: input.activeSpace.isolation === 'ephemeral' ? 'Active' : 'Disabled',
      reason:
        input.activeSpace.isolation === 'ephemeral'
          ? `Ephemeral: this visit uses the in-memory session "${input.effectivePartition}". Cookies, storage and cache are discarded when you leave the Space or quit, and no history or archived tabs are kept for it.`
          : `Persistent: this Space keeps its own session (${input.effectivePartition}) on disk until you delete the Space or clear its data.`,
      controlledBy: 'Privacy panel → Space isolation'
    },
    {
      id: 'favicons-artwork',
      name: 'Favicons and media artwork',
      status: 'On-demand',
      reason:
        'Site icons and now-playing artwork are fetched by the main process through the Space’s own session (never the browser shell’s default session) and cached in memory only.',
      controlledBy: 'Fixed by Lenore'
    },
    {
      id: 'easel-capture',
      name: 'Easel web capture',
      status: 'On-demand',
      reason:
        'An offscreen view loads only the URL you ask to capture, inside that Easel’s Space session, with Shields and the fingerprinting guard applied, then closes immediately.',
      controlledBy: 'Easel → Capture page'
    },
    {
      id: 'extension-store',
      name: 'Chrome Web Store extension installs',
      status: 'On-demand',
      reason:
        'The main process contacts the Chrome Web Store only when you install or open the store from the Extensions page.',
      controlledBy: 'Extensions page'
    },
    {
      id: 'homepage-wallpaper',
      name: 'Homepage wallpaper',
      status: 'Local-Only',
      reason: 'Your chosen wallpaper is read from the Lenore data folder. No image service is contacted.',
      controlledBy: 'Settings → Appearance'
    }
  ]
  return rows
}
