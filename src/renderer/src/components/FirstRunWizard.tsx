import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  FileJson,
  FileText,
  Flame,
  Globe,
  Layers,
  Leaf,
  Loader2,
  Minimize2,
  Shield,
  Waves,
  X,
  type LucideIcon
} from 'lucide-react'
import type {
  AppViewSnapshot,
  EdgeToEdgeMode,
  FingerprintProtectionMode,
  GlassStyle,
  SpaceIsolation
} from '../../../shared/types'
import {
  contrastForUiMode,
  getGrainTexture,
  normalizeGlassStyle,
  resolveUiMode
} from '../../../shared/themes'
import { clampAccentForContrast } from '../../../shared/themeTokens'
import { normalizeEdgeToEdge } from '../../../shared/edgeToEdge'
import {
  DOH_PROVIDERS,
  normalizeDnsMode,
  normalizeDnsProvider,
  normalizeDohServer,
  type DnsMode,
  type DnsProviderId
} from '../../../shared/dns'
import { SEARCH_ENGINE_PRESETS } from '../../../shared/searchEngines'
import {
  formatShortcutHint,
  getEffectiveCombos
} from '../../../shared/shortcutRegistry'
import {
  ONBOARDING_ACCENT_SWATCHES,
  ONBOARDING_BROWSERS,
  ONBOARDING_DEFAULT_THEME_ID,
  ONBOARDING_LOOK_PRESETS,
  ONBOARDING_STEPS,
  type OnboardingBrowserId,
  type OnboardingBrowserInfo,
  type OnboardingFinishPayload
} from '../../../shared/onboarding'
import {
  normalizeSearchTemplate,
  type BrowserImportProfile
} from '../../../shared/browserImport'
import { WelcomeAnimation } from './WelcomeAnimation'
import watermarkUrl from '../assets/lenore-watermark.png'

function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

type Notice = { kind: 'ok' | 'info' | 'error'; text: string }
type ImportBusy = string | null
type TabLayoutChoice = 'sidebar' | 'topbar' | 'notch'
type UiTone = 'light' | 'dark'
type BrowserImportChoice = 'bookmarks' | 'arcSidebar'

interface BrowserCardSelection {
  profileId: string
  bookmarks: boolean
  /** Arc only: bring over Spaces, folders and pinned tabs. */
  arcSidebar: boolean
}

function defaultSelection(
  browser: OnboardingBrowserInfo,
  profile: BrowserImportProfile
): BrowserCardSelection {
  return {
    profileId: profile.id,
    bookmarks: profile.features.bookmarks > 0,
    arcSidebar: browser.id === 'arc' && (profile.arcSpaces ?? 0) > 0
  }
}

// Calm, tinted glyph per browser so the selector cards read at a glance
// without shipping third-party brand artwork.
const BROWSER_VISUALS: Record<OnboardingBrowserId, { icon: LucideIcon; tint: string }> = {
  chrome: { icon: Globe, tint: '#7cc4ff' },
  brave: { icon: Shield, tint: '#fb8b6b' },
  edge: { icon: Waves, tint: '#5fd0c4' },
  firefox: { icon: Flame, tint: '#ffb35c' },
  zen: { icon: Leaf, tint: '#9bd6a4' },
  arc: { icon: Layers, tint: '#f09bb5' }
}

const EXTREME_WARNING =
  'Extreme mode can break web apps: audio/video players, CAPTCHAs, date/time pickers, ' +
  'layout/text rendering and anti-bot checks on login pages may stop working. Switch back ' +
  'to Standard at any time; the change takes effect on the next reload or navigation.'

const TAB_LAYOUT_OPTIONS: readonly { value: TabLayoutChoice; label: string }[] = [
  { value: 'sidebar', label: 'Vertical Sidebar' },
  { value: 'topbar', label: 'Horizontal Classic' },
  { value: 'notch', label: 'Horizontal Compact' }
]

const EDGE_OPTIONS: readonly { value: EdgeToEdgeMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'hide-sidebar', label: 'Hide sidebar' },
  { value: 'hide-toolbar', label: 'Hide toolbar' },
  { value: 'hide-both', label: 'Hide both' }
]

const TONE_OPTIONS: readonly { value: UiTone; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
]

const HEX_ACCENT_RE = /^#[0-9a-fA-F]{6}$/

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Roving arrow-key navigation for radio groups (segmented controls, choice
 * cards, theme and accent grids). Arrow keys never switch setup steps; they
 * only move between the radio options inside the focused group.
 */
function onRadioGroupKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
  const key = event.key
  if (
    key !== 'ArrowLeft' &&
    key !== 'ArrowRight' &&
    key !== 'ArrowUp' &&
    key !== 'ArrowDown' &&
    key !== 'Home' &&
    key !== 'End'
  ) {
    return
  }
  const origin = (event.target as HTMLElement | null)?.closest?.('[role="radio"]')
  if (!origin || !event.currentTarget.contains(origin)) return
  const radios = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')
  )
  const current = radios.indexOf(origin as HTMLButtonElement)
  if (current < 0 || radios.length === 0) return
  let next = current
  if (key === 'ArrowRight' || key === 'ArrowDown') next = (current + 1) % radios.length
  else if (key === 'ArrowLeft' || key === 'ArrowUp') {
    next = (current - 1 + radios.length) % radios.length
  } else if (key === 'Home') next = 0
  else if (key === 'End') next = radios.length - 1
  event.preventDefault()
  event.stopPropagation()
  const target = radios[next]
  target.focus()
  if (target !== origin) target.click()
}

export interface FirstRunWizardProps {
  snapshot: AppViewSnapshot
  onFinished?: (skipped: boolean) => void
}

/**
 * First-run setup wizard, six steps:
 *  - Welcome: flame -> LENORE -> "Surf in Style" canvas morph plays once,
 *    followed by the Poe quote and Start/Skip setup;
 *  - Import: read-only browser profile cards (bookmarks/settings/extensions,
 *    Arc Spaces/folders/pinned tabs, optional bookmarks HTML file);
 *  - Layout: tab layout, edge-to-edge, search engine, plus a short look at
 *    Spaces and Split View;
 *  - Privacy: per-Space isolation, Shields/blocking, fingerprinting, Secure DNS
 *    and a one-line password manager note;
 *  - Polish: palette, Light/Dark and accent with a live preview (no glass
 *    picker; the Space keeps its existing glass finish);
 *  - Done: summary of the choices, then Finish setup.
 *
 * Every choice lives in this component's state, so Back never loses it. Only
 * the final Finish call persists layout/privacy/theme changes; closing the
 * setup window early leaves the saved Space and settings untouched.
 */
export const FirstRunWizard: React.FC<FirstRunWizardProps> = ({ snapshot, onFinished }) => {
  const { settings } = snapshot
  const activeSpace = useMemo(
    () => snapshot.spaces.find((s) => s.id === snapshot.activeSpaceId) || snapshot.spaces[0],
    [snapshot.spaces, snapshot.activeSpaceId]
  )

  const defaultPresetId = useMemo(() => {
    const current = activeSpace?.theme?.id
    return ONBOARDING_LOOK_PRESETS.some((p) => p.id === current)
      ? (current as string)
      : ONBOARDING_DEFAULT_THEME_ID
  }, [activeSpace?.theme?.id])
  // Setup no longer picks a glass finish: the Space keeps whatever it already
  // has (the fresh-profile default, or an existing user's saved choice).
  const currentGlassStyle = useMemo<GlassStyle>(
    () => normalizeGlassStyle(activeSpace?.theme?.glassStyle),
    [activeSpace?.theme?.glassStyle]
  )
  const selectedPreset = useMemo(
    () => ONBOARDING_LOOK_PRESETS.find((p) => p.id === defaultPresetId) || ONBOARDING_LOOK_PRESETS[0],
    [defaultPresetId]
  )

  // ---- welcome hero: the canvas morph runs once, then Start unlocks ----
  const reducedMotion = useMemo(() => prefersReducedMotion(), [])
  const [heroReady, setHeroReady] = useState(() => reducedMotion)
  const [heroPlayed, setHeroPlayed] = useState(() => reducedMotion)
  // Step 0 is Welcome (hero, no setup shell); steps 1..5 are the shell steps.
  const [step, setStep] = useState(0)
  const showShell = step > 0
  const isLastStep = step === ONBOARDING_STEPS.length - 1
  const stepMeta = ONBOARDING_STEPS[step]

  // ---- import step ----
  const [browsers, setBrowsers] = useState<OnboardingBrowserInfo[]>(() =>
    ONBOARDING_BROWSERS.map((b) => ({ ...b, detected: false, profiles: [] }))
  )
  const [browsersLoaded, setBrowsersLoaded] = useState(false)
  const [selectedBrowserId, setSelectedBrowserId] = useState<string | null>(null)
  const [selections, setSelections] = useState<Record<string, BrowserCardSelection>>({})
  const [importBusy, setImportBusy] = useState<ImportBusy>(null)
  const [importNotice, setImportNotice] = useState<Notice | null>(null)
  const [importedMessages, setImportedMessages] = useState<string[]>([])

  // ---- layout step (local until Finish) ----
  const [tabLayout, setTabLayout] = useState<TabLayoutChoice>(() =>
    settings.tabLayout === 'topbar' || settings.tabLayout === 'notch'
      ? settings.tabLayout
      : 'sidebar'
  )
  const [edgeToEdge, setEdgeToEdge] = useState<EdgeToEdgeMode>(() =>
    normalizeEdgeToEdge(settings.edgeToEdge)
  )
  const initialSearchEngine = useMemo(
    () =>
      SEARCH_ENGINE_PRESETS.some((e) => e.url === settings.searchEngineUrl)
        ? settings.searchEngineUrl
        : 'custom',
    [settings.searchEngineUrl]
  )
  const [searchEngine, setSearchEngine] = useState<string>(initialSearchEngine)
  const [customSearch, setCustomSearch] = useState<string>(() =>
    SEARCH_ENGINE_PRESETS.some((e) => e.url === settings.searchEngineUrl)
      ? ''
      : settings.searchEngineUrl || ''
  )
  const searchPresetUrl = useMemo(
    () =>
      SEARCH_ENGINE_PRESETS.find((e) => e.url === searchEngine)?.url ||
      (SEARCH_ENGINE_PRESETS.some((e) => e.url === searchEngine) ? searchEngine : null),
    [searchEngine]
  )
  const resolvedSearchUrl =
    searchPresetUrl || (searchEngine === 'custom' ? normalizeSearchTemplate(customSearch) : null)
  const searchInvalid = !resolvedSearchUrl
  const searchLabel =
    SEARCH_ENGINE_PRESETS.find((e) => e.url === resolvedSearchUrl)?.name || 'Custom'

  // ---- privacy step (local until Finish; starts from saved/safe defaults) ----
  const [shieldsEnabled, setShieldsEnabled] = useState(settings.shieldsEnabled !== false)
  const [enableUblockOrigin, setEnableUblockOrigin] = useState(
    settings.enableUblockOrigin !== false
  )
  const [enableNativeBlocker, setEnableNativeBlocker] = useState(
    settings.enableNativeBlocker !== false
  )
  const [shieldsHttpsUpgrade, setShieldsHttpsUpgrade] = useState(
    settings.shieldsHttpsUpgrade !== false
  )
  const [blockFingerprinting, setBlockFingerprinting] = useState(
    settings.shieldsBlockFingerprinting !== false
  )
  const [fingerprintMode, setFingerprintMode] = useState<FingerprintProtectionMode>(
    settings.shieldsFingerprintMode === 'extreme' ? 'extreme' : 'standard'
  )
  const [drmPlayback] = useState(settings.drmPlayback === true)
  const [spaceIsolation, setSpaceIsolation] = useState<SpaceIsolation>(() =>
    activeSpace?.isolation === 'ephemeral' ? 'ephemeral' : 'persistent'
  )
  const [dnsMode, setDnsMode] = useState<DnsMode>(() => normalizeDnsMode(settings.dnsMode))
  const [dnsProvider, setDnsProvider] = useState<DnsProviderId>(() =>
    normalizeDnsProvider(settings.dnsProvider)
  )
  const [dnsCustomServer, setDnsCustomServer] = useState(settings.dnsCustomServer || '')
  const normalizedDohServer = normalizeDohServer(dnsCustomServer)
  const dnsInvalid = dnsMode === 'secure' && dnsProvider === 'custom' && !normalizedDohServer

  // ---- polish step: live preview only; committed with Finish ----
  const initialTone = useMemo<UiTone>(
    () => (resolveUiMode(activeSpace?.theme) === 'light' ? 'light' : 'dark'),
    [activeSpace?.theme]
  )
  const [tone, setTone] = useState<UiTone>(() => initialTone)
  const isLight = tone === 'light'
  const [presetId, setPresetId] = useState<string>(defaultPresetId)
  const [accentRaw, setAccentRaw] = useState<string>(() => {
    const raw = activeSpace?.theme?.accent
    if (typeof raw === 'string' && HEX_ACCENT_RE.test(raw)) return raw
    return selectedPreset.accent || '#c9c9d2'
  })
  const accentContrast = contrastForUiMode(tone)
  const accent = clampAccentForContrast(accentRaw, accentContrast)
  const previewPreset =
    ONBOARDING_LOOK_PRESETS.find((p) => p.id === presetId) || ONBOARDING_LOOK_PRESETS[0]
  // On the Polish step the backdrop's nebula wash follows the palette being
  // previewed; every other step uses the default violet/indigo/slate wash.
  const overlayStyle = {
    '--fr-accent': accent,
    '--fr-accent-strong': accent,
    ...(step === 4
      ? {
          '--fr-ambient-a': previewPreset.ambient[0],
          '--fr-ambient-b': previewPreset.ambient[1],
          '--fr-ambient-c': previewPreset.ambient[2]
        }
      : {})
  } as React.CSSProperties

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const heroHeadingRef = useRef<HTMLHeadingElement>(null)
  const grainTexture = useMemo(() => getGrainTexture(), [])
  const anyBrowserAvailable = useMemo(
    () => browsers.some((b) => b.detected || b.profiles.length > 0),
    [browsers]
  )
  const selectedBrowser = useMemo(
    () => browsers.find((b) => b.id === selectedBrowserId) || null,
    [browsers, selectedBrowserId]
  )

  const shortcutPreset = settings.shortcutPreset || 'arc'
  const splitToggleHint = useMemo(() => {
    const combo = getEffectiveCombos(
      'split-toggle',
      shortcutPreset,
      settings.shortcutOverrides
    )[0]
    return combo ? formatShortcutHint(combo) : ''
  }, [shortcutPreset, settings.shortcutOverrides])
  const splitCloseHint = useMemo(() => {
    const combo = getEffectiveCombos(
      'split-close',
      shortcutPreset,
      settings.shortcutOverrides
    )[0]
    return combo ? formatShortcutHint(combo) : ''
  }, [shortcutPreset, settings.shortcutOverrides])

  useEffect(() => {
    let cancelled = false
    window.lenore
      .detectOnboardingBrowsers()
      .then((list) => {
        if (cancelled) return
        if (Array.isArray(list) && list.length > 0) {
          setBrowsers(list)
          setSelections((prev) => {
            const next = { ...prev }
            for (const b of list) {
              const first = b.profiles[0]
              if (first && !next[b.id]) next[b.id] = defaultSelection(b, first)
            }
            return next
          })
        }
      })
      .catch(() => {
        // Detection is best-effort; the import cards still work.
      })
      .finally(() => {
        if (!cancelled) setBrowsersLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Move keyboard focus to the visible heading so screen readers announce it.
  useEffect(() => {
    if (showShell) headingRef.current?.focus({ preventScroll: true })
    else heroHeadingRef.current?.focus({ preventScroll: true })
  }, [showShell, step])

  const startSetup = (): void => {
    if (busy || !heroReady) return
    setError(null)
    setHeroPlayed(true)
    setStep(1)
  }

  const layoutError = (): string | null =>
    searchInvalid
      ? 'Enter a valid search URL template that starts with http:// or https:// and contains %s.'
      : null
  const privacyError = (): string | null =>
    dnsInvalid
      ? 'Enter a full https:// DNS-over-HTTPS URL (for example https://dns.example/dns-query) or pick a provider.'
      : null

  const finish = async (skipped: boolean): Promise<void> => {
    if (busy) return
    if (!skipped) {
      const invalid = layoutError() || privacyError()
      if (invalid) {
        setError(invalid)
        return
      }
    }
    setBusy(true)
    setError(null)
    try {
      const payload: OnboardingFinishPayload = skipped
        ? { skipped: true }
        : {
            skipped: false,
            fingerprintMode,
            drmPlayback,
            themePresetId: presetId,
            themeToneMode: tone,
            themeAccent: accent,
            tabLayout,
            edgeToEdge,
            searchEngineUrl: resolvedSearchUrl as string,
            spaceIsolation,
            shieldsEnabled,
            shieldsHttpsUpgrade,
            shieldsBlockFingerprinting: blockFingerprinting,
            enableUblockOrigin,
            enableNativeBlocker,
            dnsMode,
            dnsProvider,
            dnsCustomServer: normalizedDohServer
          }
      const result = await window.lenore.completeOnboarding(payload)
      if (result && result.ok) {
        onFinished?.(skipped)
      } else {
        setError('Lenore could not save your setup choices. Please try again.')
      }
    } catch (err) {
      setError(cleanError(err) || 'Lenore could not save your setup choices.')
    } finally {
      setBusy(false)
    }
  }

  const selectionFor = (browser: OnboardingBrowserInfo): BrowserCardSelection | null => {
    const stored = selections[browser.id]
    const profile =
      browser.profiles.find((item) => item.id === stored?.profileId) || browser.profiles[0]
    if (!profile) return null
    if (stored && stored.profileId === profile.id) return stored
    return defaultSelection(browser, profile)
  }

  const selectProfile = (browser: OnboardingBrowserInfo, profileId: string): void => {
    const profile = browser.profiles.find((item) => item.id === profileId)
    if (!profile) return
    setSelections((prev) => ({ ...prev, [browser.id]: defaultSelection(browser, profile) }))
  }

  const setFeature = (
    browser: OnboardingBrowserInfo,
    feature: BrowserImportChoice,
    checked: boolean
  ): void => {
    const current = selectionFor(browser)
    if (!current) return
    setSelections((prev) => ({
      ...prev,
      [browser.id]: { ...current, [feature]: checked }
    }))
  }

  const runBrowserImport = async (browser: OnboardingBrowserInfo): Promise<void> => {
    if (importBusy) return
    const selection = selectionFor(browser)
    if (!selection) return
    setImportBusy(browser.id)
    setImportNotice(null)
    try {
      const result = await window.lenore.importFromBrowserProfile({
        browserId: browser.id,
        profileId: selection.profileId,
        bookmarks: selection.bookmarks,
        settings: false,
        extensions: false,
        arcSidebar: browser.id === 'arc' ? selection.arcSidebar : undefined
      })
      if (result.ok) {
        const warnings = result.warnings && result.warnings.length > 0 ? result.warnings : []
        const text = warnings.length > 0 ? `${result.message} ${warnings.join(' ')}` : result.message
        setImportNotice({
          kind: warnings.length > 0 ? 'info' : 'ok',
          text
        })
        setImportedMessages((prev) => [...prev, text])
      } else {
        setImportNotice({
          kind: 'error',
          text: result.message || 'Import failed.'
        })
      }
    } catch (err) {
      setImportNotice({ kind: 'error', text: cleanError(err) || 'Import failed.' })
    } finally {
      setImportBusy(null)
    }
  }

  const runArcImport = async (): Promise<void> => {
    if (importBusy) return
    setImportBusy('arc')
    setImportNotice(null)
    try {
      const result = await window.lenore.importArcFromFile()
      if (result.ok) {
        setImportNotice({ kind: 'ok', text: result.message })
        setImportedMessages((prev) => [...prev, result.message])
      } else {
        const cancelled = /cancel/i.test(result.message || '')
        setImportNotice({
          kind: cancelled ? 'info' : 'error',
          text: result.message || 'Import failed.'
        })
      }
    } catch (err) {
      setImportNotice({ kind: 'error', text: cleanError(err) || 'Import failed.' })
    } finally {
      setImportBusy(null)
    }
  }

  const runHtmlImport = async (): Promise<void> => {
    if (importBusy) return
    setImportBusy('html')
    setImportNotice(null)
    try {
      const result = await window.lenore.importBookmarksHtmlFromFile()
      if (result.ok) {
        setImportNotice({ kind: 'ok', text: result.message })
        setImportedMessages((prev) => [...prev, result.message])
      } else {
        const cancelled = /cancel/i.test(result.message || '')
        setImportNotice({
          kind: cancelled ? 'info' : 'error',
          text: result.message || 'Import failed.'
        })
      }
    } catch (err) {
      setImportNotice({ kind: 'error', text: cleanError(err) || 'Import failed.' })
    } finally {
      setImportBusy(null)
    }
  }

  const goNext = (): void => {
    if (busy) return
    if (stepMeta.id === 'layout') {
      const invalid = layoutError()
      if (invalid) {
        setError(invalid)
        return
      }
    }
    if (stepMeta.id === 'privacy') {
      const invalid = privacyError()
      if (invalid) {
        setError(invalid)
        return
      }
    }
    setError(null)
    setStep((s) => Math.min(ONBOARDING_STEPS.length - 1, s + 1))
  }
  const goBack = (): void => {
    if (busy) return
    setError(null)
    setStep((s) => Math.max(0, s - 1))
  }

  const choosePalette = (id: string): void => {
    const preset = ONBOARDING_LOOK_PRESETS.find((p) => p.id === id)
    if (!preset) return
    setError(null)
    setPresetId(preset.id)
    setAccentRaw(preset.accent)
    setTone(preset.toneMode === 'light' ? 'light' : 'dark')
  }

  const tabLayoutLabel =
    TAB_LAYOUT_OPTIONS.find((item) => item.value === tabLayout)?.label || tabLayout
  const edgeLabel = EDGE_OPTIONS.find((item) => item.value === edgeToEdge)?.label || edgeToEdge
  const activeSpaceName = activeSpace?.name || 'this Space'
  const dnsProviderName =
    dnsProvider === 'custom'
      ? 'Custom server'
      : DOH_PROVIDERS.find((p) => p.id === dnsProvider)?.name || dnsProvider
  const dnsSummary =
    dnsMode === 'secure' ? 'Secure DoH · ' + dnsProviderName : 'System DNS'

  return (
    <div
      className="fr-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={showShell ? 'fr-title' : 'fr-hero-title'}
      data-onboarding-wizard
      data-mode={isLight ? 'light' : 'dark'}
      data-step={showShell ? stepMeta.id : 'welcome'}
      data-hero={showShell ? undefined : 'true'}
      data-hero-ready={!showShell ? (heroReady ? 'true' : 'false') : undefined}
      data-ambient={step === 4 ? previewPreset.id : undefined}
      style={overlayStyle}
    >
      <div className="fr-ambient" aria-hidden="true" />
      <div
        className="fr-grain mica-grain lnr-appearance-grain"
        aria-hidden="true"
        style={{ backgroundImage: grainTexture }}
      />
      <div className="fr-grain fr-grain--film" aria-hidden="true" />

      {!showShell && (
        <>
        <div className="fr-winbar">
          <div className="fr-winbar-brand" aria-hidden="true">
            <span className="fr-logo fr-logo--sm">
              <img src={watermarkUrl} alt="" draggable={false} />
            </span>
            <span className="fr-winbar-name">Lenore</span>
          </div>
          <div className="fr-winbar-controls">
            <button
              type="button"
              className="fr-winbtn"
              title="Minimize"
              aria-label="Minimize"
              data-fr-win="minimize"
              data-win-control="minimize"
              onClick={() => window.lenore.windowAction('minimize')}
            >
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="fr-winbtn fr-winbtn--close"
              title="Close"
              aria-label="Close"
              data-fr-win="close"
              data-win-control="close"
              onClick={() => window.lenore.windowAction('close')}
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
        <section className="fr-hero" aria-labelledby="fr-hero-title">
          <div className="fr-hero-stage">
            <WelcomeAnimation
              ink={isLight ? '#000' : '#fff'}
              onDone={() => setHeroReady(true)}
              still={heroPlayed}
              className="fr-hero-canvas"
            />
            <h1 className="fr-sr-only" id="fr-hero-title" ref={heroHeadingRef} tabIndex={-1}>
              Lenore. Surf in Style.
            </h1>
          </div>
          <figure className="fr-hero-sub fr-hero-quote">
            <blockquote className="fr-hero-quote-text">&ldquo;...the rare and radiant maiden whom the angels name Lenore.&rdquo;</blockquote>
            <figcaption className="fr-hero-quote-by">&mdash; Edgar Allan Poe</figcaption>
          </figure>
          <div className="fr-hero-actions">
            <button
              type="button"
              className="fr-btn fr-btn--primary fr-btn--lg"
              onClick={startSetup}
              disabled={!heroReady || busy}
              data-onboarding-start
            >
              Start
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="fr-btn fr-btn--ghost fr-btn--lg"
              onClick={() => void finish(true)}
              disabled={busy}
              data-onboarding-skip
            >
              Skip setup
            </button>
          </div>
          <p className="fr-hint">
            Six quick steps set up imports, layout, privacy and your look. Everything can be
            changed later in Settings.
          </p>
        </section>
        </>
      )}

      {showShell && (
        <div className="fr-shell" data-look={presetId} data-glass={currentGlassStyle}>
          <header className="fr-head">
            <div className="fr-brand">
              <span className="fr-logo" aria-hidden="true">
                <img src={watermarkUrl} alt="" draggable={false} />
              </span>
              <div className="fr-brand-text">
                <span className="fr-brand-name" id="fr-title">
                  Lenore
                </span>
                <span className="fr-brand-sub">Surf in Style</span>
              </div>
            </div>

            <ol className="fr-steps" aria-label="Setup progress">
              {ONBOARDING_STEPS.map((item, index) => (
                <li
                  key={item.id}
                  className="fr-step-pill"
                  data-active={index === step ? 'true' : undefined}
                  data-done={index < step ? 'true' : undefined}
                  aria-current={index === step ? 'step' : undefined}
                >
                  <span className="fr-step-dot" aria-hidden="true">
                    {index < step ? <Check className="w-3 h-3" /> : index + 1}
                  </span>
                  <span className="fr-step-label">{item.label}</span>
                </li>
              ))}
            </ol>

            <button
              type="button"
              className="fr-skip"
              onClick={() => void finish(true)}
              disabled={busy}
              data-onboarding-skip
            >
              Skip setup
            </button>
            <div className="fr-wins">
              <button
                type="button"
                className="fr-winbtn"
                title="Minimize"
                aria-label="Minimize"
                data-fr-win="minimize"
                data-win-control="minimize"
                onClick={() => window.lenore.windowAction('minimize')}
              >
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="fr-winbtn fr-winbtn--close"
                title="Close"
                aria-label="Close"
                data-fr-win="close"
                data-win-control="close"
                onClick={() => window.lenore.windowAction('close')}
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </header>

          <div
            className={
              'fr-body' +
              (step === 1 ? ' fr-body--import' : '') +
              (step === 2 ? ' fr-body--layout' : '') +
              (step === 3 ? ' fr-body--privacy' : '') +
              (step === 4 ? ' fr-body--look' : '') +
              (step === 5 ? ' fr-body--done' : '')
            }
          >
            {step === 1 && (
              <section className="fr-panel" aria-labelledby="fr-import-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.title}
                </p>
                <h1 className="fr-heading" id="fr-import-title" ref={headingRef} tabIndex={-1}>
                  Import data
                </h1>
                <p className="fr-lede">
                  Pick a browser to bring over bookmarks or your Arc sidebar. Only the items you
                  tick are read — browsing history, saved passwords and cookies are never opened or
                  imported, account sync is not imported, and your other browser is never changed.
                </p>

                {!browsersLoaded ? (
                  <p className="fr-browser-empty">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Checking installed browsers…
                  </p>
                ) : (
                  <>
                    <div className="fr-browser-grid" data-onboarding-browser-list>
                      {browsers.map((browser) => {
                        const visual = BROWSER_VISUALS[browser.id] || BROWSER_VISUALS.chrome
                        const VisualIcon = visual.icon
                        const available = browser.detected || browser.profiles.length > 0
                        const selected = selectedBrowserId === browser.id
                        return (
                          <button
                            key={browser.id}
                            type="button"
                            className="fr-browser-tile"
                            data-selected={selected ? 'true' : undefined}
                            data-available={available ? 'true' : undefined}
                            data-onboarding-browser={browser.id}
                            aria-pressed={selected}
                            disabled={!available}
                            onClick={() => {
                              setError(null)
                              setSelectedBrowserId(browser.id)
                            }}
                            style={{ '--fr-tint': visual.tint } as React.CSSProperties}
                          >
                            <span className="fr-browser-icon" aria-hidden="true">
                              <VisualIcon className="fr-ico" />
                            </span>
                            <span className="fr-browser-tile-text">
                              <span className="fr-browser-name">{browser.name}</span>
                              <span
                                className="fr-browser-status"
                                data-detected={available ? 'true' : undefined}
                              >
                                <span className="fr-detect-dot" aria-hidden="true" />
                                {available ? 'Detected' : 'Not found'}
                              </span>
                            </span>
                            {selected && (
                              <Check className="fr-browser-tile-check" aria-hidden="true" />
                            )}
                          </button>
                        )
                      })}
                    </div>

                    {!anyBrowserAvailable && (
                      <p className="fr-browser-empty fr-browser-empty--quiet">
                        No supported browser profiles were found on this PC. You can still use the
                        import options below.
                      </p>
                    )}

                    {selectedBrowser &&
                      (() => {
                        const hasProfiles = selectedBrowser.profiles.length > 0
                        const selection = hasProfiles ? selectionFor(selectedBrowser) : null
                        const profile = hasProfiles
                          ? selectedBrowser.profiles.find(
                              (item) => item.id === selection?.profileId
                            ) || selectedBrowser.profiles[0]
                          : null
                        const features = profile?.features
                        const visual =
                          BROWSER_VISUALS[selectedBrowser.id] || BROWSER_VISUALS.chrome
                        const VisualIcon = visual.icon
                        const busyThis = importBusy === selectedBrowser.id
                        const arcSpaces = profile?.arcSpaces ?? 0
                        const arcSidebarAvailable = selectedBrowser.id === 'arc' && arcSpaces > 0
                        const canImport =
                          !!selection &&
                          (selection.bookmarks ||
                            (selectedBrowser.id === 'arc' &&
                              selection.arcSidebar &&
                              arcSidebarAvailable)) &&
                          importBusy === null &&
                          !busy
                        return (
                          <section
                            key={selectedBrowser.id}
                            className="fr-import-panel"
                            aria-label={`Import from ${selectedBrowser.name}`}
                            data-onboarding-browser-panel={selectedBrowser.id}
                            style={{ '--fr-tint': visual.tint } as React.CSSProperties}
                          >
                            {!hasProfiles || !profile || !features || !selection ? (
                              <p className="fr-import-panel-empty">
                                No profile found for {selectedBrowser.name} on this PC.
                              </p>
                            ) : (
                              <>
                                <div className="fr-import-panel-head">
                                  <div className="fr-import-panel-id">
                                    <span className="fr-browser-icon" aria-hidden="true">
                                      <VisualIcon className="fr-ico" />
                                    </span>
                                    <div className="fr-import-panel-titles">
                                      <h2 className="fr-import-panel-title">
                                        {selectedBrowser.name}
                                      </h2>
                                      {selectedBrowser.profiles.length > 1 ? (
                                        <>
                                          <label
                                            className="fr-sr-only"
                                            htmlFor={`fr-profile-${selectedBrowser.id}`}
                                          >
                                            {selectedBrowser.name} profile
                                          </label>
                                          <select
                                            id={`fr-profile-${selectedBrowser.id}`}
                                            className="fr-browser-profile"
                                            value={selection.profileId}
                                            onChange={(event) =>
                                              selectProfile(selectedBrowser, event.target.value)
                                            }
                                            disabled={importBusy !== null || busy}
                                            data-onboarding-profile={selectedBrowser.id}
                                          >
                                            {selectedBrowser.profiles.map((item) => (
                                              <option key={item.id} value={item.id}>
                                                {item.name}
                                              </option>
                                            ))}
                                          </select>
                                        </>
                                      ) : (
                                        <span className="fr-import-profile-name">
                                          Profile: {profile.name}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    className="fr-btn fr-btn--primary fr-import-action"
                                    onClick={() => void runBrowserImport(selectedBrowser)}
                                    disabled={!canImport}
                                    data-onboarding-browser-import={selectedBrowser.id}
                                  >
                                    {busyThis ? (
                                      <Loader2
                                        className="w-4 h-4 animate-spin"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Download className="w-4 h-4" aria-hidden="true" />
                                    )}
                                    {busyThis ? 'Importing…' : 'Import'}
                                  </button>
                                </div>

                                <div
                                  className="fr-import-options"
                                  role="group"
                                  aria-label={`What to import from ${selectedBrowser.name}`}
                                >
                                  <label
                                    className="fr-option"
                                    data-disabled={features.bookmarks === 0 ? 'true' : undefined}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={selection.bookmarks}
                                      disabled={features.bookmarks === 0 || importBusy !== null}
                                      onChange={(event) =>
                                        setFeature(
                                          selectedBrowser,
                                          'bookmarks',
                                          event.target.checked
                                        )
                                      }
                                      data-onboarding-feature={`${selectedBrowser.id}-bookmarks`}
                                    />
                                    <span className="fr-option-text">
                                      <span className="fr-option-name">Bookmarks</span>
                                      <span className="fr-option-meta">
                                        {features.bookmarks > 0
                                          ? `${features.bookmarks} found`
                                          : 'None found'}
                                      </span>
                                    </span>
                                  </label>

                                  {selectedBrowser.id === 'arc' && (
                                    <label
                                      className="fr-option"
                                      data-disabled={!arcSidebarAvailable ? 'true' : undefined}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={selection.arcSidebar}
                                        disabled={!arcSidebarAvailable || importBusy !== null}
                                        onChange={(event) =>
                                          setFeature(
                                            selectedBrowser,
                                            'arcSidebar',
                                            event.target.checked
                                          )
                                        }
                                        data-onboarding-feature={`${selectedBrowser.id}-arc-sidebar`}
                                      />
                                      <span className="fr-option-text">
                                        <span className="fr-option-name">Arc sidebar</span>
                                        <span className="fr-option-meta">
                                          {arcSidebarAvailable
                                            ? `${arcSpaces} ${
                                                arcSpaces === 1 ? 'Space' : 'Spaces'
                                              } · folders & pinned tabs`
                                            : 'No Arc sidebar found'}
                                        </span>
                                      </span>
                                    </label>
                                  )}
                                </div>

                                {selectedBrowser.id === 'arc' && (
                                  <p className="fr-import-panel-note">
                                    {arcSpaces > 0
                                      ? `${arcSpaces} Arc ${
                                          arcSpaces === 1 ? 'Space' : 'Spaces'
                                        } — spaces, folders and pinned tabs — come over with the Arc sidebar.`
                                      : 'Spaces, folders and pinned tabs come over with the Arc sidebar.'}
                                  </p>
                                )}
                              </>
                            )}
                          </section>
                        )
                      })()}
                  </>
                )}

                <div className="fr-import-alt">
                  <button
                    type="button"
                    className="fr-alt-btn"
                    onClick={() => void runHtmlImport()}
                    disabled={importBusy !== null || busy}
                    data-onboarding-import-bookmarks
                  >
                    {importBusy === 'html' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {importBusy === 'html' ? 'Opening…' : 'Import bookmarks HTML file…'}
                  </button>
                  <button
                    type="button"
                    className="fr-alt-btn"
                    onClick={() => void runArcImport()}
                    disabled={importBusy !== null || busy}
                    data-onboarding-import-arc
                  >
                    {importBusy === 'arc' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <FileJson className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {importBusy === 'arc' ? 'Opening…' : 'Import Arc StorableSidebar.json…'}
                  </button>
                </div>

                {importNotice && (
                  <p className="fr-notice" data-kind={importNotice.kind} role="status">
                    {importNotice.text}
                  </p>
                )}

                <p className="fr-hint">
                  Imports are optional — continue without importing, or import again later from
                  Settings › General.
                </p>
              </section>
            )}

            {step === 2 && (
              <section className="fr-panel" aria-labelledby="fr-layout-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.title}
                </p>
                <h1 className="fr-heading" id="fr-layout-title" ref={headingRef} tabIndex={-1}>
                  Layout and navigation
                </h1>
                <p className="fr-lede">
                  Pick how tabs sit, how much browser chrome stays out of the way, and what
                  searches use. Every choice can be changed later in Settings.
                </p>

                <div className="fr-card fr-settings-card">
                  <div className="fr-setting-row">
                    <div className="fr-setting-label">
                      <h2 className="fr-subhead">Tab layout</h2>
                      <p className="fr-setting-desc">{tabLayoutLabel}</p>
                    </div>
                    <div className="fr-setting-control">
                      <div
                        className="fr-segmented"
                        role="radiogroup"
                        aria-label="Tab layout"
                        onKeyDown={onRadioGroupKeyDown}
                      >
                        {TAB_LAYOUT_OPTIONS.map((option) => {
                          const selected = tabLayout === option.value
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              tabIndex={selected ? 0 : -1}
                              className="fr-seg-btn"
                              data-selected={selected ? 'true' : undefined}
                              onClick={() => {
                                setError(null)
                                setTabLayout(option.value)
                              }}
                              data-onboarding-tab-layout={option.value}
                            >
                              {option.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="fr-setting-row">
                    <div className="fr-setting-label">
                      <h2 className="fr-subhead">Edge-to-edge</h2>
                      <p className="fr-setting-desc">{edgeLabel}</p>
                    </div>
                    <div className="fr-setting-control">
                      <div
                        className="fr-segmented fr-segmented--wrap"
                        role="radiogroup"
                        aria-label="Edge-to-edge"
                        onKeyDown={onRadioGroupKeyDown}
                      >
                        {EDGE_OPTIONS.map((option) => {
                          const selected = edgeToEdge === option.value
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              tabIndex={selected ? 0 : -1}
                              className="fr-seg-btn"
                              data-selected={selected ? 'true' : undefined}
                              onClick={() => {
                                setError(null)
                                setEdgeToEdge(option.value)
                              }}
                              data-onboarding-edge-to-edge={option.value}
                            >
                              {option.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="fr-setting-row fr-setting-row--stack">
                    <div className="fr-setting-label">
                      <h2 className="fr-subhead">Search engine</h2>
                      <p className="fr-setting-desc">
                        Used for searches from the address bar. Quick words like !w or !gh still
                        work from Settings.
                      </p>
                    </div>
                    <div className="fr-setting-control fr-setting-control--search">
                      <label className="fr-sr-only" htmlFor="fr-search-engine">
                        Search engine
                      </label>
                      <select
                        id="fr-search-engine"
                        className="fr-select"
                        value={searchEngine}
                        onChange={(event) => {
                          const next = event.target.value
                          setError(null)
                          if (next === 'custom' && !customSearch && searchEngine !== 'custom') {
                            setCustomSearch(searchEngine)
                          }
                          setSearchEngine(next)
                        }}
                        disabled={busy}
                        data-onboarding-search-engine
                      >
                        {SEARCH_ENGINE_PRESETS.map((engine) => (
                          <option key={engine.url} value={engine.url}>
                            {engine.name}
                          </option>
                        ))}
                        <option value="custom">Custom…</option>
                      </select>
                    </div>
                    {searchEngine === 'custom' && (
                      <div className="fr-setting-block">
                        <label className="fr-sr-only" htmlFor="fr-search-custom">
                          Custom search URL template
                        </label>
                        <input
                          id="fr-search-custom"
                          type="text"
                          className="fr-input"
                          value={customSearch}
                          onChange={(event) => {
                            setError(null)
                            setCustomSearch(event.target.value)
                          }}
                          placeholder="https://example.com/search?q=%s"
                          spellCheck={false}
                          autoComplete="off"
                          disabled={busy}
                          data-onboarding-search-custom
                        />
                      </div>
                    )}
                    {searchEngine === 'custom' && searchInvalid && (
                      <p
                        className="fr-inline-error fr-setting-block"
                        role="alert"
                        data-onboarding-search-error
                      >
                        Enter a full http:// or https:// URL template containing %s where the
                        search terms go.
                      </p>
                    )}
                  </div>
                </div>

                <div className="fr-tour-grid">
                  <article className="fr-tour-card">
                    <h3 className="fr-tour-title">Spaces keep things apart</h3>
                    <p className="fr-tour-text">
                      Each Space has its own tabs, logins and cookies. Switch Spaces from the
                      sidebar or Space menu; open pages stay where you left them.
                    </p>
                  </article>
                  <article className="fr-tour-card">
                    <h3 className="fr-tour-title">Split View shows two tabs at once</h3>
                    <p className="fr-tour-text">
                      Put two pages side by side and keep working in both.
                      {splitToggleHint ? (
                        <>
                          {' '}
                          Toggle Split View with <kbd className="fr-kbd">{splitToggleHint}</kbd>
                          {splitCloseHint ? (
                            <>
                              , close it with <kbd className="fr-kbd">{splitCloseHint}</kbd>
                            </>
                          ) : null}
                          .
                        </>
                      ) : (
                        ' Open it from the tab menu; shortcut labels can be changed in Settings.'
                      )}
                    </p>
                  </article>
                </div>
              </section>
            )}

            {step === 3 && (
              <section className="fr-panel" aria-labelledby="fr-privacy-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.title}
                </p>
                <h1 className="fr-heading" id="fr-privacy-title" ref={headingRef} tabIndex={-1}>
                  Privacy and Spaces
                </h1>
                <p className="fr-lede">
                  Lenore starts from safe defaults: Shields, blockers and HTTPS upgrades are on and
                  fingerprinting protection is Standard. Change any of it below or later per site.
                </p>

                <div className="fr-privacy-top">
                  <div className="fr-card fr-privacy-card">
                    <div className="fr-privacy-card-head">
                      <h2 className="fr-subhead">Space login separation</h2>
                      <span className="fr-note">{activeSpaceName}</span>
                    </div>
                    <p className="fr-card-note">
                      Every Space already keeps its own cookies and logins, so accounts from one
                      Space never leak into another.
                    </p>
                    <div
                      className="fr-choice-grid"
                      role="radiogroup"
                      aria-label="Space isolation"
                      onKeyDown={onRadioGroupKeyDown}
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={spaceIsolation === 'persistent'}
                        tabIndex={spaceIsolation === 'persistent' ? 0 : -1}
                        className="fr-choice fr-choice--compact"
                        data-selected={spaceIsolation === 'persistent' ? 'true' : undefined}
                        onClick={() => {
                          setError(null)
                          setSpaceIsolation('persistent')
                        }}
                        data-onboarding-isolation="persistent"
                      >
                        <span className="fr-choice-top">
                          <span className="fr-choice-name">Persistent</span>
                          <span className="fr-pill fr-pill--good">Default</span>
                        </span>
                        <span className="fr-choice-desc">
                          Logins and site data survive restarts.
                        </span>
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={spaceIsolation === 'ephemeral'}
                        tabIndex={spaceIsolation === 'ephemeral' ? 0 : -1}
                        className="fr-choice fr-choice--compact"
                        data-selected={spaceIsolation === 'ephemeral' ? 'true' : undefined}
                        onClick={() => {
                          setError(null)
                          setSpaceIsolation('ephemeral')
                        }}
                        data-onboarding-isolation="ephemeral"
                      >
                        <span className="fr-choice-top">
                          <span className="fr-choice-name">Ephemeral</span>
                        </span>
                        <span className="fr-choice-desc">
                          Fresh cookies and logins each visit; cleared on leaving.
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="fr-card fr-privacy-card">
                    <div className="fr-privacy-card-head">
                      <h2 className="fr-subhead">Ad &amp; tracker blocking</h2>
                      <span className="fr-note">Safe defaults</span>
                    </div>
                    <div className="fr-toggle-grid">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={shieldsEnabled}
                        className="fr-toggle-row fr-toggle-row--compact"
                        onClick={() => {
                          setError(null)
                          setShieldsEnabled((v) => !v)
                        }}
                        data-onboarding-shields={shieldsEnabled ? 'on' : 'off'}
                      >
                        <span className="fr-toggle-label">Lenore Shields</span>
                        <span className="fr-switch" aria-hidden="true">
                          <span className="fr-switch-thumb" />
                        </span>
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enableUblockOrigin}
                        className="fr-toggle-row fr-toggle-row--compact"
                        onClick={() => {
                          setError(null)
                          setEnableUblockOrigin((v) => !v)
                        }}
                        data-onboarding-ublock={enableUblockOrigin ? 'on' : 'off'}
                      >
                        <span className="fr-toggle-label">uBlock Origin</span>
                        <span className="fr-switch" aria-hidden="true">
                          <span className="fr-switch-thumb" />
                        </span>
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enableNativeBlocker}
                        className="fr-toggle-row fr-toggle-row--compact"
                        onClick={() => {
                          setError(null)
                          setEnableNativeBlocker((v) => !v)
                        }}
                        data-onboarding-native-blocker={enableNativeBlocker ? 'on' : 'off'}
                      >
                        <span className="fr-toggle-label">Native blocker</span>
                        <span className="fr-switch" aria-hidden="true">
                          <span className="fr-switch-thumb" />
                        </span>
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={shieldsHttpsUpgrade}
                        className="fr-toggle-row fr-toggle-row--compact"
                        onClick={() => {
                          setError(null)
                          setShieldsHttpsUpgrade((v) => !v)
                        }}
                        data-onboarding-https-upgrade={shieldsHttpsUpgrade ? 'on' : 'off'}
                      >
                        <span className="fr-toggle-label">HTTPS upgrades</span>
                        <span className="fr-switch" aria-hidden="true">
                          <span className="fr-switch-thumb" />
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="fr-card fr-settings-card fr-privacy-settings">
                  <div className="fr-setting-row">
                    <div className="fr-setting-label">
                      <h2 className="fr-subhead">Fingerprinting protection</h2>
                      <p className="fr-setting-desc">Recommended: Standard</p>
                    </div>
                    <div className="fr-setting-control fr-setting-control--privacy">
                      <div
                        className="fr-segmented"
                        role="radiogroup"
                        aria-label="Fingerprinting protection"
                        onKeyDown={onRadioGroupKeyDown}
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={fingerprintMode === 'standard'}
                          tabIndex={fingerprintMode === 'standard' ? 0 : -1}
                          className="fr-seg-btn"
                          data-selected={fingerprintMode === 'standard' ? 'true' : undefined}
                          onClick={() => {
                            setError(null)
                            setFingerprintMode('standard')
                          }}
                          data-onboarding-fingerprint="standard"
                        >
                          Standard
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={fingerprintMode === 'extreme'}
                          tabIndex={fingerprintMode === 'extreme' ? 0 : -1}
                          className="fr-seg-btn"
                          data-selected={fingerprintMode === 'extreme' ? 'true' : undefined}
                          onClick={() => {
                            setError(null)
                            setFingerprintMode('extreme')
                          }}
                          data-onboarding-fingerprint="extreme"
                        >
                          Extreme
                          <span className="fr-pill fr-pill--warn">May break sites</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={blockFingerprinting}
                        className="fr-toggle-row fr-toggle-row--compact fr-toggle-row--inline"
                        onClick={() => {
                          setError(null)
                          setBlockFingerprinting((v) => !v)
                        }}
                        data-onboarding-block-fingerprinting={blockFingerprinting ? 'on' : 'off'}
                      >
                        <span className="fr-toggle-label">Block fingerprinting</span>
                        <span className="fr-switch" aria-hidden="true">
                          <span className="fr-switch-thumb" />
                        </span>
                      </button>
                    </div>
                    {fingerprintMode === 'extreme' && (
                      <p
                        className="fr-warning fr-setting-block"
                        role="alert"
                        data-onboarding-extreme-warning
                      >
                        {EXTREME_WARNING}
                      </p>
                    )}
                  </div>

                  <div className="fr-setting-row fr-setting-row--stack">
                    <div className="fr-setting-label">
                      <h2 className="fr-subhead">Secure DNS</h2>
                      <p className="fr-setting-desc">App-wide</p>
                    </div>
                    <div className="fr-setting-control fr-setting-control--dns">
                      <div
                        className="fr-segmented"
                        role="radiogroup"
                        aria-label="DNS mode"
                        onKeyDown={onRadioGroupKeyDown}
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={dnsMode === 'system'}
                          tabIndex={dnsMode === 'system' ? 0 : -1}
                          className="fr-seg-btn"
                          data-selected={dnsMode === 'system' ? 'true' : undefined}
                          onClick={() => {
                            setError(null)
                            setDnsMode('system')
                          }}
                          data-onboarding-dns-mode="system"
                        >
                          System DNS
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={dnsMode === 'secure'}
                          tabIndex={dnsMode === 'secure' ? 0 : -1}
                          className="fr-seg-btn"
                          data-selected={dnsMode === 'secure' ? 'true' : undefined}
                          onClick={() => {
                            setError(null)
                            setDnsMode('secure')
                          }}
                          data-onboarding-dns-mode="secure"
                        >
                          Secure DoH
                        </button>
                      </div>
                    </div>
                    {dnsMode === 'secure' && (
                      <div className="fr-setting-block fr-dns-extra">
                        <label className="fr-sr-only" htmlFor="fr-dns-provider">
                          DNS provider
                        </label>
                        <select
                          id="fr-dns-provider"
                          className="fr-select"
                          value={dnsProvider}
                          onChange={(event) => {
                            setError(null)
                            setDnsProvider(normalizeDnsProvider(event.target.value))
                          }}
                          disabled={busy}
                          data-onboarding-dns-provider
                        >
                          {DOH_PROVIDERS.map((provider) => (
                            <option key={provider.id} value={provider.id}>
                              {provider.name}
                            </option>
                          ))}
                          <option value="custom">Custom server…</option>
                        </select>
                        {dnsProvider === 'custom' && (
                          <>
                            <label className="fr-sr-only" htmlFor="fr-dns-custom">
                              Custom DNS-over-HTTPS URL
                            </label>
                            <input
                              id="fr-dns-custom"
                              type="text"
                              className="fr-input"
                              value={dnsCustomServer}
                              onChange={(event) => {
                                setError(null)
                                setDnsCustomServer(event.target.value)
                              }}
                              placeholder="https://dns.example/dns-query"
                              spellCheck={false}
                              autoComplete="off"
                              disabled={busy}
                              data-onboarding-dns-custom
                            />
                          </>
                        )}
                      </div>
                    )}
                    {dnsInvalid && (
                      <p
                        className="fr-inline-error fr-setting-block"
                        role="alert"
                        data-onboarding-dns-error
                      >
                        Enter a full https:// DNS-over-HTTPS URL (for example
                        https://dns.example/dns-query) or pick a provider above.
                      </p>
                    )}
                  </div>
                </div>

                <p className="fr-inline-note" data-onboarding-password-note>
                  Password manager: Lenore Vault stays off until you create one in Settings ›
                  Passwords &amp; autofill.
                </p>
              </section>
            )}

            {step === 4 && (
              <section className="fr-panel" aria-labelledby="fr-polish-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.title}
                </p>
                <h1 className="fr-heading" id="fr-polish-title" ref={headingRef} tabIndex={-1}>
                  Polish your look
                </h1>
                <p className="fr-lede">
                  Pick a palette, Light or Dark, and an accent. The preview updates as you choose;
                  nothing is saved until you finish. Your Space's current glass finish stays as it
                  is and is still edited in Theme Studio.
                </p>

                <div className="fr-look-layout">
                  <div className="fr-look-controls">
                    <div className="fr-block fr-block--tight">
                      <div className="fr-block-head">
                        <h2 className="fr-subhead">Mode</h2>
                        <span className="fr-note">{tone === 'light' ? 'Light UI' : 'Dark UI'}</span>
                      </div>
                      <div
                        className="fr-segmented"
                        role="radiogroup"
                        aria-label="Light or Dark mode"
                        onKeyDown={onRadioGroupKeyDown}
                      >
                        {TONE_OPTIONS.map((option) => {
                          const selected = tone === option.value
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              tabIndex={selected ? 0 : -1}
                              className="fr-seg-btn"
                              data-selected={selected ? 'true' : undefined}
                              onClick={() => {
                                setError(null)
                                setTone(option.value)
                              }}
                              data-onboarding-tone={option.value}
                            >
                              {option.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div className="fr-block fr-block--tight">
                      <div className="fr-block-head">
                        <h2 className="fr-subhead">Accent</h2>
                        <span className="fr-note">{accent}</span>
                      </div>
                      <div
                        className="fr-swatches"
                        role="radiogroup"
                        aria-label="Accent colour"
                        onKeyDown={onRadioGroupKeyDown}
                      >
                        {ONBOARDING_ACCENT_SWATCHES.map((swatch) => {
                          const swatchAccent = clampAccentForContrast(swatch.hex, accentContrast)
                          const selected =
                            swatchAccent.toLowerCase() === accent.toLowerCase()
                          return (
                            <button
                              key={swatch.hex}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={swatch.name}
                              title={swatch.name}
                              tabIndex={selected ? 0 : -1}
                              className="fr-swatch"
                              style={{ background: swatchAccent }}
                              data-selected={selected ? 'true' : undefined}
                              onClick={() => {
                                setError(null)
                                setAccentRaw(swatch.hex)
                              }}
                              data-onboarding-accent={swatch.hex}
                            >
                              {selected ? <Check className="w-3 h-3" aria-hidden="true" /> : null}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div className="fr-block fr-block--tight">
                      <div className="fr-block-head">
                        <h2 className="fr-subhead">Palette</h2>
                        <span className="fr-note">{previewPreset.name}</span>
                      </div>
                      <div
                        className="fr-theme-grid"
                        role="radiogroup"
                        aria-label="Theme preset"
                        onKeyDown={onRadioGroupKeyDown}
                      >
                        {ONBOARDING_LOOK_PRESETS.map((preset) => {
                          const active = preset.id === presetId
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              tabIndex={active ? 0 : -1}
                              className="fr-theme-card"
                              data-selected={active ? 'true' : undefined}
                              onClick={() => choosePalette(preset.id)}
                              data-onboarding-theme={preset.id}
                              data-tone={preset.toneMode === 'light' ? 'light' : 'dark'}
                            >
                              <span
                                className="fr-theme-swatch"
                                style={{ background: preset.gradient }}
                                aria-hidden="true"
                              >
                                <span
                                  className="fr-theme-swatch-dot"
                                  style={{
                                    background: clampAccentForContrast(
                                      preset.accent,
                                      contrastForUiMode(tone)
                                    )
                                  }}
                                />
                              </span>
                              <span className="fr-theme-name">{preset.name}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>

                  <div
                    className="fr-preview"
                    data-look={presetId}
                    data-glass={currentGlassStyle}
                    data-tone={isLight ? 'light' : 'dark'}
                    data-preview-tone={tone}
                    style={{ '--fr-accent': accent, '--fr-accent-strong': accent } as React.CSSProperties}
                    aria-label={`Preview of ${previewPreset.name}, ${tone === 'light' ? 'Light' : 'Dark'} mode`}
                    role="img"
                  >
                    <div className="fr-preview-stage" style={{ background: previewPreset.gradient }}>
                      <div className="fr-preview-window">
                        <div className="fr-preview-sidebar">
                          <span className="fr-preview-logo" aria-hidden="true">
                            <img src={watermarkUrl} alt="" draggable={false} />
                          </span>
                          <span className="fr-preview-pill fr-preview-pill--active" />
                          <span className="fr-preview-pill" />
                          <span className="fr-preview-pill fr-preview-pill--short" />
                          <span className="fr-preview-pill" />
                        </div>
                        <div className="fr-preview-main">
                          <div className="fr-preview-toolbar">
                            <span className="fr-preview-address" />
                            <span
                              className="fr-preview-dot"
                              style={{ background: accent }}
                            />
                          </div>
                          <div className="fr-preview-page">
                            <span className="fr-preview-kicker">Lenore</span>
                            <span className="fr-preview-title">Surf in Style</span>
                            <span className="fr-preview-line" />
                            <span className="fr-preview-line fr-preview-line--short" />
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="fr-preview-caption">
                      <span>{previewPreset.name}</span>
                      <span>{tone === 'light' ? 'Light' : 'Dark'}</span>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {step === 5 && (
              <section className="fr-panel" aria-labelledby="fr-done-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.title}
                </p>
                <h1 className="fr-heading" id="fr-done-title" ref={headingRef} tabIndex={-1}>
                  You're all set
                </h1>
                <p className="fr-lede">
                  Review your choices below. Nothing is saved until you press Finish setup; after
                  that Lenore opens with these settings and you can change any of them later.
                </p>

                <dl className="fr-summary" data-onboarding-summary>
                  <div className="fr-summary-row">
                    <dt>Import</dt>
                    <dd>
                      {importedMessages.length > 0 ? (
                        importedMessages.map((msg, i) => <span key={i}>{msg}</span>)
                      ) : (
                        <span>Nothing imported — imports are optional.</span>
                      )}
                    </dd>
                  </div>
                  <div className="fr-summary-row">
                    <dt>Layout</dt>
                    <dd>
                      <span>{tabLayoutLabel}</span>
                      <span>Edge-to-edge: {edgeLabel}</span>
                      <span>Search: {searchLabel}</span>
                    </dd>
                  </div>
                  <div className="fr-summary-row">
                    <dt>Privacy</dt>
                    <dd>
                      <span>
                        {activeSpaceName}: {spaceIsolation === 'ephemeral' ? 'Ephemeral' : 'Persistent'}{' '}
                        Space
                      </span>
                      <span>
                        Blocking: Shields {shieldsEnabled ? 'on' : 'off'}, uBlock Origin{' '}
                        {enableUblockOrigin ? 'on' : 'off'}, native blocker{' '}
                        {enableNativeBlocker ? 'on' : 'off'}, HTTPS upgrades{' '}
                        {shieldsHttpsUpgrade ? 'on' : 'off'}
                      </span>
                      <span>
                        Fingerprinting:{' '}
                        {blockFingerprinting
                          ? fingerprintMode === 'extreme'
                            ? 'Extreme (may break some sites)'
                            : 'Standard'
                          : 'off'}{' '}
                        · {dnsSummary}
                      </span>
                    </dd>
                  </div>
                  <div className="fr-summary-row">
                    <dt>Look</dt>
                    <dd>
                      <span className="fr-summary-look">
                        <span
                          className="fr-summary-dot"
                          style={{ background: accent }}
                          aria-hidden="true"
                        />
                        {previewPreset.name} · {tone === 'light' ? 'Light' : 'Dark'} · {accent}
                      </span>
                      <span>Password manager: Vault stays off until you create one in Settings.</span>
                    </dd>
                  </div>
                </dl>
              </section>
            )}
          </div>

          <footer className="fr-foot">
            <div className="fr-foot-left">
              <button
                type="button"
                className="fr-btn fr-btn--ghost"
                onClick={goBack}
                disabled={busy}
                data-onboarding-back
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                Back
              </button>
            </div>
            <div className="fr-foot-right">
              {error && (
                <span className="fr-foot-error" role="alert">
                  {error}
                </span>
              )}
              <span className="fr-foot-step">
                Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.title}
              </span>
              {!isLastStep && (
                <button
                  type="button"
                  className="fr-btn fr-btn--primary"
                  onClick={goNext}
                  disabled={busy}
                  data-onboarding-next
                >
                  Next
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
              {isLastStep && (
                <button
                  type="button"
                  className="fr-btn fr-btn--primary"
                  onClick={() => void finish(false)}
                  disabled={busy}
                  data-onboarding-finish
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="w-4 h-4" aria-hidden="true" />
                  )}
                  Finish setup
                </button>
              )}
            </div>
          </footer>
        </div>
      )}
    </div>
  )
}

export default FirstRunWizard