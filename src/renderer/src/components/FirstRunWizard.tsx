import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bookmark as BookmarkIcon,
  Check,
  CheckCircle2,
  Download,
  Globe,
  History as HistoryIcon,
  KeyRound,
  Loader2,
  Shield,
  Sparkles
} from 'lucide-react'
import type {
  AppViewSnapshot,
  FingerprintProtectionMode,
  GlassStyle
} from '../../../shared/types'
import { normalizeGlassStyle } from '../../../shared/themes'
import {
  ONBOARDING_BROWSERS,
  ONBOARDING_DEFAULT_THEME_ID,
  ONBOARDING_GLASS_STYLES,
  ONBOARDING_IMPORT_KINDS,
  ONBOARDING_LOOK_PRESETS,
  ONBOARDING_STEPS,
  type OnboardingBrowserId,
  type OnboardingBrowserInfo,
  type OnboardingImportKind
} from '../../../shared/onboarding'
import watermarkUrl from '../assets/lenore-watermark.png'

function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

type Notice = { kind: 'ok' | 'info' | 'error'; text: string }

const EXTREME_WARNING =
  'Extreme mode can break web apps: audio/video players, CAPTCHAs, date/time pickers, ' +
  'layout/text rendering and anti-bot checks on login pages may stop working. Switch back ' +
  'to Standard at any time; the change takes effect on the next reload or navigation.'

const IMPORT_ICONS: Record<OnboardingImportKind, React.ReactNode> = {
  bookmarks: <BookmarkIcon className="fr-ico" aria-hidden="true" />,
  history: <HistoryIcon className="fr-ico" aria-hidden="true" />,
  passwords: <KeyRound className="fr-ico" aria-hidden="true" />
}

export interface FirstRunWizardProps {
  snapshot: AppViewSnapshot
  onFinished?: (skipped: boolean) => void
}

/**
 * First-run setup wizard (Prompt 7): welcome, browser-import prototype with a
 * real Bookmarks HTML importer, Shields / DRM defaults and a theme + glass
 * quick-pick. Rendered by the shell only when the store says
 * `firstRunCompleted === false`; finishing or skipping stores true.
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

  const [step, setStep] = useState(0)
  const [browsers, setBrowsers] = useState<OnboardingBrowserInfo[]>(() =>
    ONBOARDING_BROWSERS.map((b) => ({ ...b, detected: false }))
  )
  const [browsersLoaded, setBrowsersLoaded] = useState(false)
  const [sourceBrowser, setSourceBrowser] = useState<OnboardingBrowserId>('chrome')
  const [wants, setWants] = useState<Record<OnboardingImportKind, boolean>>({
    bookmarks: true,
    history: false,
    passwords: false
  })
  const [importBusy, setImportBusy] = useState(false)
  const [importNotice, setImportNotice] = useState<Notice | null>(null)
  const [fingerprintMode, setFingerprintMode] = useState<FingerprintProtectionMode>(
    settings.shieldsFingerprintMode === 'extreme' ? 'extreme' : 'standard'
  )
  const [drmPlayback, setDrmPlayback] = useState(settings.drmPlayback === true)
  const [presetId, setPresetId] = useState<string>(defaultPresetId)
  const [glassStyle, setGlassStyle] = useState<GlassStyle>(defaultGlassStyle)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const isLastStep = step === ONBOARDING_STEPS.length - 1
  const stepMeta = ONBOARDING_STEPS[step]
  const selectedPreset = ONBOARDING_LOOK_PRESETS.find((p) => p.id === presetId) || ONBOARDING_LOOK_PRESETS[0]
  const sourceBrowserName = browsers.find((b) => b.id === sourceBrowser)?.name || 'your browser'
  const selectedStubs = (['history', 'passwords'] as const).filter((k) => wants[k])

  useEffect(() => {
    let cancelled = false
    window.lenore
      .detectOnboardingBrowsers()
      .then((list) => {
        if (cancelled) return
        if (Array.isArray(list) && list.length > 0) setBrowsers(list)
      })
      .catch(() => {
        // Detection is best-effort; the full browser list still renders.
      })
      .finally(() => {
        if (!cancelled) setBrowsersLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Move keyboard focus to the new step heading so screen readers announce it.
  useEffect(() => {
    headingRef.current?.focus()
  }, [step])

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
              glassStyle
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

  const handleImportBookmarks = async (): Promise<void> => {
    if (importBusy) return
    setImportBusy(true)
    setImportNotice(null)
    try {
      const result = await window.lenore.importBookmarksHtmlFromFile()
      if (result.ok) {
        setImportNotice({ kind: 'ok', text: result.message })
      } else {
        const cancelled = /cancel/i.test(result.message || '')
        setImportNotice({ kind: cancelled ? 'info' : 'error', text: result.message || 'Import failed.' })
      }
    } catch (err) {
      setImportNotice({ kind: 'error', text: cleanError(err) || 'Import failed.' })
    } finally {
      setImportBusy(false)
    }
  }

  const toggleWant = (kind: OnboardingImportKind): void => {
    setWants((prev) => ({ ...prev, [kind]: !prev[kind] }))
    setImportNotice(null)
  }

  const goNext = (): void => {
    if (busy) return
    setError(null)
    setStep((s) => Math.min(ONBOARDING_STEPS.length - 1, s + 1))
  }
  const goBack = (): void => {
    if (busy) return
    setError(null)
    setStep((s) => Math.max(0, s - 1))
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      void finish(true)
    }
  }

  return (
    <div
      className="fr-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fr-title"
      data-onboarding-wizard
      data-step={stepMeta.id}
      onKeyDown={onKeyDown}
    >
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
            <section className="fr-welcome" aria-labelledby="fr-welcome-title">
              <span className="fr-welcome-glow" aria-hidden="true" />
              <img className="fr-welcome-watermark" src={watermarkUrl} alt="" aria-hidden="true" draggable={false} />
              <div className="fr-welcome-icon" aria-hidden="true">
                <img src={watermarkUrl} alt="" draggable={false} />
              </div>
              <p className="fr-eyebrow">First-run setup</p>
              <h1 className="fr-heading fr-heading--hero" id="fr-welcome-title" ref={headingRef} tabIndex={-1}>
                Welcome to Lenore
              </h1>
              <p className="fr-lede">
                A calm, private browser with Spaces, a fast vertical sidebar and glass that follows your
                style. Four quick steps set up imports, Shields, playback and your look. Everything can
                be changed later in Settings.
              </p>
              <ul className="fr-welcome-points">
                <li>
                  <Sparkles className="fr-ico" aria-hidden="true" />
                  <span>Pick a theme and glass finish in seconds</span>
                </li>
                <li>
                  <Shield className="fr-ico" aria-hidden="true" />
                  <span>Start with strong privacy defaults: Standard Shields, DRM off</span>
                </li>
                <li>
                  <BookmarkIcon className="fr-ico" aria-hidden="true" />
                  <span>Bring bookmarks over from a browser export file if you want</span>
                </li>
              </ul>
              <div className="fr-welcome-actions">
                <button type="button" className="fr-btn fr-btn--primary fr-btn--lg" onClick={goNext} data-onboarding-start>
                  Get started
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <p className="fr-hint">
                Choose Skip setup above (or press Esc anytime) to start with safe defaults: Standard
                Shields, DRM off and Lenore&apos;s default theme.
              </p>
            </section>
          )}

          {step === 1 && (
            <section className="fr-panel" aria-labelledby="fr-import-title">
              <p className="fr-eyebrow">Step 2 of 4 · Import</p>
              <h1 className="fr-heading" id="fr-import-title" ref={headingRef} tabIndex={-1}>
                Import from another browser
              </h1>
              <p className="fr-lede">
                Lenore never reads another browser&apos;s profile folder or locked database. Choose a
                browser to see what can be brought over safely. Bookmarks import from an HTML export
                file works today; History and Passwords are clearly marked prototype stubs.
              </p>

              <div className="fr-block">
                <div className="fr-block-head">
                  <h2 className="fr-subhead">Source browser</h2>
                  <span className="fr-note">{browsersLoaded ? 'Detected from installed apps' : 'Checking installed apps…'}</span>
                </div>
                <div className="fr-browser-grid" role="radiogroup" aria-label="Source browser">
                  {browsers.map((browser) => {
                    const active = browser.id === sourceBrowser
                    return (
                      <button
                        key={browser.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className="fr-browser"
                        data-selected={active ? 'true' : undefined}
                        data-detected={browser.detected ? 'true' : undefined}
                        onClick={() => {
                          setSourceBrowser(browser.id)
                          setImportNotice(null)
                        }}
                      >
                        <span className="fr-browser-icon" aria-hidden="true">
                          <Globe className="w-4 h-4" />
                        </span>
                        <span className="fr-browser-text">
                          <span className="fr-browser-name">{browser.name}</span>
                          <span className="fr-browser-status">
                            {browsersLoaded ? (browser.detected ? 'Detected on this PC' : 'Not detected') : 'Checking…'}
                          </span>
                        </span>
                        {active && <CheckCircle2 className="w-4 h-4 fr-browser-check" aria-hidden="true" />}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="fr-block">
                <div className="fr-block-head">
                  <h2 className="fr-subhead">What to bring over</h2>
                  <span className="fr-note">From {sourceBrowserName}</span>
                </div>
                <div className="fr-check-list">
                  {ONBOARDING_IMPORT_KINDS.map((kind) => (
                    <label key={kind.id} className="fr-check-row" data-kind={kind.id}>
                      <input
                        type="checkbox"
                        checked={wants[kind.id]}
                        onChange={() => toggleWant(kind.id)}
                        disabled={importBusy || busy}
                      />
                      <span className="fr-check-icon" aria-hidden="true">
                        {IMPORT_ICONS[kind.id]}
                      </span>
                      <span className="fr-check-text">
                        <span className="fr-check-title">
                          {kind.label}
                          {kind.prototype && <span className="fr-badge">Prototype stub</span>}
                        </span>
                        <span className="fr-check-desc">
                          {kind.id === 'bookmarks' && 'Netscape bookmarks HTML export (.html) — imports http/https links into the active Space.'}
                          {kind.id === 'history' && 'Prototype only: nothing is imported and no history database is opened.'}
                          {kind.id === 'passwords' && 'Prototype only: nothing is imported. Lenore never reads a browser password store; CSV import is available in Settings › Passwords.'}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {wants.bookmarks && (
                <div className="fr-import-action">
                  <div>
                    <div className="fr-import-title">Bookmarks HTML import</div>
                    <div className="fr-import-desc">
                      In {sourceBrowserName}, export bookmarks to an HTML file, then choose it here.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="fr-btn fr-btn--secondary"
                    onClick={() => void handleImportBookmarks()}
                    disabled={importBusy || busy}
                    data-onboarding-import-bookmarks
                  >
                    {importBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="w-4 h-4" aria-hidden="true" />
                    )}
                    {importBusy ? 'Opening…' : 'Choose bookmarks HTML…'}
                  </button>
                </div>
              )}

              {importNotice && (
                <p className="fr-notice" data-kind={importNotice.kind} role="status">
                  {importNotice.text}
                </p>
              )}

              {selectedStubs.length > 0 && (
                <div className="fr-stub-note" role="note" data-onboarding-stub-note>
                  <strong>Prototype importer stub.</strong> History and Passwords import are not part of
                  this build. No file, profile or database was read from {sourceBrowserName}. You can
                  continue setup; bookmarks HTML import is the only live import path right now.
                </div>
              )}
            </section>
          )}

          {step === 2 && (
            <section className="fr-panel" aria-labelledby="fr-privacy-title">
              <p className="fr-eyebrow">Step 3 of 4 · Privacy</p>
              <h1 className="fr-heading" id="fr-privacy-title" ref={headingRef} tabIndex={-1}>
                Privacy &amp; Shields defaults
              </h1>
              <p className="fr-lede">
                These are your starting choices. Lenore Shields stay on by default and can be tuned per
                site from the Shields button at any time.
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
                      background. You can turn it on anytime in Settings › Privacy &amp; security, or
                      Lenore will offer it when you open Spotify, Netflix and other protected players.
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
              <p className="fr-eyebrow">Step 4 of 4 · Look</p>
              <h1 className="fr-heading" id="fr-look-title" ref={headingRef} tabIndex={-1}>
                Theme &amp; glass look
              </h1>
              <p className="fr-lede">
                Pick a starting theme for your active Space and a glass finish. Both match the choices
                in Settings › Appearance and can be changed whenever you like.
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
                              <span className="fr-theme-swatch-dot" style={{ background: preset.accent }} />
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
                          <span className="fr-preview-dot" style={{ background: selectedPreset.accent }} />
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
                    <span>{ONBOARDING_GLASS_STYLES.find((g) => g.value === glassStyle)?.label}</span>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>

        <footer className="fr-foot">
          <div className="fr-foot-left">
            {step > 0 ? (
              <button type="button" className="fr-btn fr-btn--ghost" onClick={goBack} disabled={busy} data-onboarding-back>
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                Back
              </button>
            ) : (
              <span className="fr-foot-note">Step {step + 1} of {ONBOARDING_STEPS.length} · {stepMeta.label}</span>
            )}
          </div>
          <div className="fr-foot-right">
            {error && (
              <span className="fr-foot-error" role="alert">
                {error}
              </span>
            )}
            {step > 0 && (
              <span className="fr-foot-step">Step {step + 1} of {ONBOARDING_STEPS.length}</span>
            )}
            {step > 0 && !isLastStep && (
              <button type="button" className="fr-btn fr-btn--primary" onClick={goNext} disabled={busy} data-onboarding-next>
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
                {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Check className="w-4 h-4" aria-hidden="true" />}
                Finish setup
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  )
}

export default FirstRunWizard
