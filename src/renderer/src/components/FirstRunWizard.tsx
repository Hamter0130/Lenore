import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bookmark as BookmarkIcon,
  Check,
  Command,
  Download,
  Layers,
  Loader2,
  Monitor,
  Terminal
} from 'lucide-react'
import type {
  AppViewSnapshot,
  FingerprintProtectionMode,
  GlassStyle
} from '../../../shared/types'
import { THEME_PRESETS, getGrainTexture, normalizeGlassStyle } from '../../../shared/themes'
import {
  ONBOARDING_BROWSERS,
  ONBOARDING_DEFAULT_THEME_ID,
  ONBOARDING_GLASS_STYLES,
  ONBOARDING_LOOK_PRESETS,
  ONBOARDING_STEPS,
  type OnboardingBrowserInfo
} from '../../../shared/onboarding'
import {
  PLATFORM_STYLES,
  formatShortcutForPlatform,
  normalizePlatformStyle,
  type PlatformStyleId
} from '../../../shared/platformStyle'
import { LenoreMorphLogo } from './LenoreMorphLogo'
import watermarkUrl from '../assets/lenore-watermark.png'

function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

type Notice = { kind: 'ok' | 'info' | 'error'; text: string }
type ImportSource = 'bookmarks' | 'arc'
type HeroStage = 'flame' | 'word' | 'tagline'

const EXTREME_WARNING =
  'Extreme mode can break web apps: audio/video players, CAPTCHAs, date/time pickers, ' +
  'layout/text rendering and anti-bot checks on login pages may stop working. Switch back ' +
  'to Standard at any time; the change takes effect on the next reload or navigation.'

// Approximate backdrop stack for the hero logo ink sampler: the real backdrop
// is the dark ambient overlay + grain, so dark layers resolve to white ink.
const HERO_SAMPLE_BACKDROP =
  'linear-gradient(135deg, rgba(10, 9, 13, 0.94) 0%, rgba(18, 14, 22, 0.94) 100%)'

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export interface FirstRunWizardProps {
  snapshot: AppViewSnapshot
  onFinished?: (skipped: boolean) => void
}

/**
 * First-run setup wizard (Prompt 7 + polish):
 *  - full-viewport Zen-style grainy translucent takeover (the shell chrome is
 *    hidden by App while this is open);
 *  - opening hero reuses the homepage Lenore morph logo (flame -> LENORE)
 *    before the "Surf in Style." tagline and the setup controls appear;
 *  - setup steps: Import (real Bookmarks HTML + Arc StorableSidebar.json
 *    file pickers only), System style, Privacy defaults and Look.
 * Rendered by the shell only when the store says `firstRunCompleted === false`;
 * finishing or skipping stores true.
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
  const defaultGlassStyle = useMemo<GlassStyle>(
    () => normalizeGlassStyle(activeSpace?.theme?.glassStyle),
    [activeSpace?.theme?.glassStyle]
  )

  // ---- opening hero: flame -> LENORE -> "Surf in Style." + controls --------
  const reducedMotion = useMemo(() => prefersReducedMotion(), [])
  const [heroStage, setHeroStage] = useState<HeroStage>(() =>
    prefersReducedMotion() ? 'tagline' : 'flame'
  )
  const [showShell, setShowShell] = useState(false)

  useEffect(() => {
    if (reducedMotion) {
      setHeroStage('tagline')
      return
    }
    if (heroStage === 'tagline') return
    if (heroStage === 'flame') {
      // Let the flame rest for a beat before morphing into the word.
      const timer = window.setTimeout(() => setHeroStage('word'), 480)
      return () => window.clearTimeout(timer)
    }
    // After the spring settles on LENORE, transition to the tagline + controls.
    const timer = window.setTimeout(() => setHeroStage('tagline'), 1450)
    return () => window.clearTimeout(timer)
  }, [heroStage, reducedMotion])

  const heroReady = heroStage === 'tagline'
  const [step, setStep] = useState(0)
  const [browsers, setBrowsers] = useState<OnboardingBrowserInfo[]>(() =>
    ONBOARDING_BROWSERS.map((b) => ({ ...b, detected: false }))
  )
  const [browsersLoaded, setBrowsersLoaded] = useState(false)
  const [importBusy, setImportBusy] = useState<ImportSource | null>(null)
  const [importNotice, setImportNotice] = useState<Notice | null>(null)
  const [platformStyle, setPlatformStyle] = useState<PlatformStyleId>(() =>
    normalizePlatformStyle(settings.platformStyle)
  )
  const [fingerprintMode, setFingerprintMode] = useState<FingerprintProtectionMode>(
    settings.shieldsFingerprintMode === 'extreme' ? 'extreme' : 'standard'
  )
  const [drmPlayback, setDrmPlayback] = useState(settings.drmPlayback === true)
  const [presetId, setPresetId] = useState<string>(defaultPresetId)
  const [glassStyle, setGlassStyle] = useState<GlassStyle>(defaultGlassStyle)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const heroHeadingRef = useRef<HTMLHeadingElement>(null)
  const isLastStep = step === ONBOARDING_STEPS.length - 1
  const stepMeta = ONBOARDING_STEPS[step]
  const selectedPreset = ONBOARDING_LOOK_PRESETS.find((p) => p.id === presetId) || ONBOARDING_LOOK_PRESETS[0]
  const activeAccent = activeSpace?.theme?.accent || ONBOARDING_LOOK_PRESETS[0].accent
  const ambientAccent = showShell ? selectedPreset.accent : activeAccent
  const grainTexture = useMemo(() => getGrainTexture(), [])
  const heroTheme = useMemo(
    () => activeSpace?.theme || THEME_PRESETS.find((t) => t.id === 'lenore-dark') || THEME_PRESETS[0],
    [activeSpace?.theme]
  )
  const detectedNames = browsers.filter((b) => b.detected).map((b) => b.name)

  useEffect(() => {
    let cancelled = false
    window.lenore
      .detectOnboardingBrowsers()
      .then((list) => {
        if (cancelled) return
        if (Array.isArray(list) && list.length > 0) setBrowsers(list)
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
    if (!showShell && heroReady) heroHeadingRef.current?.focus()
  }, [showShell, heroReady])
  useEffect(() => {
    if (showShell) headingRef.current?.focus()
  }, [showShell, step])

  const finish = async (skipped: boolean): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await window.lenore.completeOnboarding(
        skipped
          ? { skipped: true }
          : {
              skipped: false,
              fingerprintMode,
              drmPlayback,
              themePresetId: presetId,
              glassStyle,
              platformStyle
            }
      )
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

  const runImport = async (source: ImportSource): Promise<void> => {
    if (importBusy) return
    setImportBusy(source)
    setImportNotice(null)
    try {
      const result =
        source === 'bookmarks'
          ? await window.lenore.importBookmarksHtmlFromFile()
          : await window.lenore.importArcFromFile()
      if (result.ok) {
        setImportNotice({ kind: 'ok', text: result.message })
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
    setError(null)
    setImportNotice(null)
    setStep((s) => Math.min(ONBOARDING_STEPS.length - 1, s + 1))
  }
  const goBack = (): void => {
    if (busy) return
    setError(null)
    setImportNotice(null)
    setStep((s) => Math.max(0, s - 1))
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return
    if (!showShell && !heroReady) return
    event.preventDefault()
    event.stopPropagation()
    void finish(true)
  }

  return (
    <div
      className="fr-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={showShell ? 'fr-title' : 'fr-hero-title'}
      data-onboarding-wizard
      data-step={showShell ? stepMeta.id : 'welcome'}
      data-hero={showShell ? undefined : 'true'}
      data-hero-stage={!showShell ? heroStage : undefined}
      data-os-style={platformStyle}
      style={{ '--fr-ambient': ambientAccent } as React.CSSProperties}
      onKeyDown={onKeyDown}
    >
      <div
        className="fr-grain mica-grain lnr-appearance-grain"
        aria-hidden="true"
        style={{ backgroundImage: grainTexture }}
      />

      {!showShell && (
        <section className="fr-hero" aria-labelledby="fr-hero-title">
          <div className="fr-hero-stage">
            <div className="fr-hero-mark" data-lenore-home>
              <LenoreMorphLogo
                wallpaperUrl={null}
                theme={heroTheme}
                isLightBg={false}
                isOled={false}
                transparency={60}
                grainOpacity={0.05}
                homeBackgroundCss={HERO_SAMPLE_BACKDROP}
                controlledGoal={heroStage === 'flame' ? 0 : 1}
              />
            </div>
            <h1
              className="fr-hero-tagline"
              id="fr-hero-title"
              ref={heroHeadingRef}
              tabIndex={-1}
            >
              Surf in Style.
            </h1>
          </div>
          <p className="fr-hero-sub">
            A calm, private browser with Spaces, a fast vertical sidebar and glass that follows your
            style.
          </p>
          <div className="fr-hero-actions">
            <button
              type="button"
              className="fr-btn fr-btn--primary fr-btn--lg"
              onClick={() => setShowShell(true)}
              disabled={!heroReady || busy}
              data-onboarding-start
            >
              Get started
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="fr-btn fr-btn--ghost fr-btn--lg"
              onClick={() => void finish(true)}
              disabled={!heroReady || busy}
              data-onboarding-skip
            >
              Skip setup
            </button>
          </div>
          <p className="fr-hint">
            Four quick steps set up imports, system style, Shields and your look. Everything can be
            changed later in Settings.
          </p>
        </section>
      )}

      {showShell && (
        <div className="fr-shell" data-look={presetId} data-glass={glassStyle}>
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
          </header>

          <div className="fr-body">
            {step === 0 && (
              <section className="fr-panel" aria-labelledby="fr-import-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.label}
                </p>
                <h1 className="fr-heading" id="fr-import-title" ref={headingRef} tabIndex={-1}>
                  Import from another browser
                </h1>
                <p className="fr-lede">
                  Bring over bookmarks or an Arc sidebar without handing Lenore your browser&apos;s
                  profile. Lenore only reads the file you choose; it never opens another
                  browser&apos;s profile folder or locked database.
                </p>

                <div className="fr-import-grid">
                  <div className="fr-import-card" data-onboarding-import-card="bookmarks">
                    <div className="fr-import-card-head">
                      <span className="fr-import-card-icon" aria-hidden="true">
                        <BookmarkIcon className="fr-ico" />
                      </span>
                      <div>
                        <div className="fr-import-title">Bookmarks HTML</div>
                        <div className="fr-import-kicker">Chrome · Brave · Edge · Firefox · Zen</div>
                      </div>
                    </div>
                    <p className="fr-import-desc">
                      {browsersLoaded
                        ? detectedNames.length > 0
                          ? `Detected on this PC: ${detectedNames.join(', ')}. Export bookmarks to an HTML file, then choose it here.`
                          : 'In any browser, export your bookmarks to an HTML file, then choose it here.'
                        : 'Checking installed apps… You can export bookmarks to an HTML file in any browser.'}{' '}
                      Only http/https links are imported, into the active Space.
                    </p>
                    <button
                      type="button"
                      className="fr-btn fr-btn--secondary"
                      onClick={() => void runImport('bookmarks')}
                      disabled={importBusy !== null || busy}
                      data-onboarding-import-bookmarks
                    >
                      {importBusy === 'bookmarks' ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="w-4 h-4" aria-hidden="true" />
                      )}
                      {importBusy === 'bookmarks' ? 'Opening…' : 'Choose bookmarks HTML…'}
                    </button>
                  </div>

                  <div className="fr-import-card" data-onboarding-import-card="arc">
                    <div className="fr-import-card-head">
                      <span className="fr-import-card-icon" aria-hidden="true">
                        <Layers className="fr-ico" />
                      </span>
                      <div>
                        <div className="fr-import-title">Arc sidebar</div>
                        <div className="fr-import-kicker">StorableSidebar.json</div>
                      </div>
                    </div>
                    <p className="fr-import-desc">
                      Choose Arc&apos;s StorableSidebar.json file (inside Arc&apos;s LocalCache › Local
                      › Arc folder; Settings › General shows the full path). Each Arc Space becomes
                      a new Lenore Space with its folders, pinned tabs, Today tabs and favorites.
                      Lenore only opens the JSON file you pick and never reads Arc&apos;s profile
                      itself.
                    </p>
                    <button
                      type="button"
                      className="fr-btn fr-btn--secondary"
                      onClick={() => void runImport('arc')}
                      disabled={importBusy !== null || busy}
                      data-onboarding-import-arc
                    >
                      {importBusy === 'arc' ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="w-4 h-4" aria-hidden="true" />
                      )}
                      {importBusy === 'arc' ? 'Opening…' : 'Choose StorableSidebar.json…'}
                    </button>
                  </div>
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

            {step === 1 && (
              <section className="fr-panel" aria-labelledby="fr-os-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.label}
                </p>
                <h1 className="fr-heading" id="fr-os-title" ref={headingRef} tabIndex={-1}>
                  Which system should feel like home?
                </h1>
                <p className="fr-lede">
                  Lenore formats its keyboard-shortcut hints to match your operating system. The
                  shortcuts themselves work the same way — only the labels change.
                </p>

                <div className="fr-os-grid" role="radiogroup" aria-label="Operating system style">
                  {PLATFORM_STYLES.map((option) => {
                    const active = platformStyle === option.id
                    const Icon =
                      option.id === 'windows' ? Monitor : option.id === 'macos' ? Command : Terminal
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className="fr-os-card"
                        data-selected={active ? 'true' : undefined}
                        onClick={() => setPlatformStyle(option.id)}
                        data-onboarding-os={option.id}
                      >
                        <span className="fr-os-icon" aria-hidden="true">
                          <Icon className="w-5 h-5" />
                        </span>
                        <span className="fr-os-name">{option.label}</span>
                        <span className="fr-os-desc">{option.description}</span>
                        <span className="fr-os-example">
                          Shortcut hint{' '}
                          <kbd>{formatShortcutForPlatform('Ctrl+Shift+T', option.id)}</kbd>
                        </span>
                        {active && <Check className="fr-os-check" aria-hidden="true" />}
                      </button>
                    )
                  })}
                </div>

                <p className="fr-warning fr-os-note" role="note" data-onboarding-os-note>
                  This choice styles shortcut hints across Lenore, including Settings, sidebar tips
                  and tooltips. Window controls stay Lenore&apos;s custom buttons on the right for
                  every style.
                </p>
              </section>
            )}

            {step === 2 && (
              <section className="fr-panel" aria-labelledby="fr-privacy-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.label}
                </p>
                <h1 className="fr-heading" id="fr-privacy-title" ref={headingRef} tabIndex={-1}>
                  Privacy &amp; Shields defaults
                </h1>
                <p className="fr-lede">
                  These are your starting choices. Lenore Shields stay on by default and can be
                  tuned per site from the Shields button at any time.
                </p>

                <div className="fr-block">
                  <div className="fr-block-head">
                    <h2 className="fr-subhead">Fingerprinting protection</h2>
                    <span className="fr-note">Recommended: Standard</span>
                  </div>
                  <div className="fr-choice-grid" role="radiogroup" aria-label="Fingerprinting protection">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={fingerprintMode === 'standard'}
                      className="fr-choice"
                      data-selected={fingerprintMode === 'standard' ? 'true' : undefined}
                      onClick={() => setFingerprintMode('standard')}
                      data-onboarding-fingerprint="standard"
                    >
                      <span className="fr-choice-top">
                        <span className="fr-choice-name">Standard</span>
                        <span className="fr-pill fr-pill--good">Recommended</span>
                      </span>
                      <span className="fr-choice-desc">
                        Fuzzes canvas readback, masks WebGL strings and limits hardware details while
                        leaving audio, screen, timezone and fonts untouched. Best compatibility.
                      </span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={fingerprintMode === 'extreme'}
                      className="fr-choice"
                      data-selected={fingerprintMode === 'extreme' ? 'true' : undefined}
                      onClick={() => setFingerprintMode('extreme')}
                      data-onboarding-fingerprint="extreme"
                    >
                      <span className="fr-choice-top">
                        <span className="fr-choice-name">Extreme</span>
                        <span className="fr-pill fr-pill--warn">Opt-in</span>
                      </span>
                      <span className="fr-choice-desc">
                        Adds stronger masking on top of Standard. Only choose this if you accept that
                        some sites may stop working.
                      </span>
                    </button>
                  </div>
                  {fingerprintMode === 'extreme' && (
                    <p className="fr-warning" role="alert" data-onboarding-extreme-warning>
                      {EXTREME_WARNING}
                    </p>
                  )}
                </div>

                <div className="fr-block">
                  <div className="fr-block-head">
                    <h2 className="fr-subhead">DRM / Widevine playback</h2>
                    <span className="fr-note">Default: off</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={drmPlayback}
                    className="fr-toggle-row"
                    onClick={() => setDrmPlayback((v) => !v)}
                    data-onboarding-drm={drmPlayback ? 'on' : 'off'}
                  >
                    <span className="fr-toggle-text">
                      <span className="fr-choice-name">Enable DRM playback up front</span>
                      <span className="fr-choice-desc">
                        Off by default, so Lenore does not download or update the Widevine CDM in the
                        background. You can turn it on anytime in Settings › Privacy &amp; security,
                        or Lenore will offer it when you open Spotify, Netflix and other protected
                        players.
                      </span>
                    </span>
                    <span className="fr-switch" aria-hidden="true">
                      <span className="fr-switch-thumb" />
                    </span>
                  </button>
                </div>
              </section>
            )}

            {step === 3 && (
              <section className="fr-panel" aria-labelledby="fr-look-title">
                <p className="fr-eyebrow">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.label}
                </p>
                <h1 className="fr-heading" id="fr-look-title" ref={headingRef} tabIndex={-1}>
                  Theme &amp; glass look
                </h1>
                <p className="fr-lede">
                  Pick a starting theme for your active Space and a glass finish. Both match the
                  choices in Settings › Appearance and can be changed whenever you like.
                </p>

                <div className="fr-look-layout">
                  <div className="fr-look-controls">
                    <div className="fr-block">
                      <div className="fr-block-head">
                        <h2 className="fr-subhead">Theme preset</h2>
                        <span className="fr-note">{selectedPreset.name}</span>
                      </div>
                      <div className="fr-theme-grid" role="radiogroup" aria-label="Theme preset">
                        {ONBOARDING_LOOK_PRESETS.map((preset) => {
                          const active = preset.id === presetId
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              className="fr-theme-card"
                              data-selected={active ? 'true' : undefined}
                              onClick={() => setPresetId(preset.id)}
                              data-onboarding-theme={preset.id}
                            >
                              <span
                                className="fr-theme-swatch"
                                style={{ background: preset.gradient }}
                                aria-hidden="true"
                              >
                                <span
                                  className="fr-theme-swatch-dot"
                                  style={{ background: preset.accent }}
                                />
                              </span>
                              <span className="fr-theme-name">{preset.name}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div className="fr-block">
                      <div className="fr-block-head">
                        <h2 className="fr-subhead">Glass finish</h2>
                        <span className="fr-note">
                          {ONBOARDING_GLASS_STYLES.find((g) => g.value === glassStyle)?.label}
                        </span>
                      </div>
                      <div className="fr-glass-row" role="radiogroup" aria-label="Glass finish">
                        {ONBOARDING_GLASS_STYLES.map((option) => {
                          const active = option.value === glassStyle
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              className="fr-glass-chip"
                              data-selected={active ? 'true' : undefined}
                              onClick={() => setGlassStyle(option.value)}
                              data-onboarding-glass={option.value}
                            >
                              {option.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>

                  <div
                    className="fr-preview"
                    data-look={presetId}
                    data-glass={glassStyle}
                    aria-label={`Preview of ${selectedPreset.name} with ${glassStyle} glass`}
                    role="img"
                  >
                    <div className="fr-preview-stage" style={{ background: selectedPreset.gradient }}>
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
                              style={{ background: selectedPreset.accent }}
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
                      <span>{selectedPreset.name}</span>
                      <span>
                        {ONBOARDING_GLASS_STYLES.find((g) => g.value === glassStyle)?.label}
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>

          <footer className="fr-foot">
            <div className="fr-foot-left">
              {step > 0 ? (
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
              ) : (
                <span className="fr-foot-note">
                  Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.label}
                </span>
              )}
            </div>
            <div className="fr-foot-right">
              {error && (
                <span className="fr-foot-error" role="alert">
                  {error}
                </span>
              )}
              {step > 0 && (
                <span className="fr-foot-step">
                  Step {step + 1} of {ONBOARDING_STEPS.length}
                </span>
              )}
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
