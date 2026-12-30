import React, { useEffect, useRef, useState } from 'react'
import { WELCOME_TOUR_CARDS } from '../../../shared/onboarding'

/**
 * Lightweight, skippable 3-card welcome tour shown once after first-run setup.
 * Skipping or finishing persists `onboardingCompleted: true`; the tour never
 * appears again unless the profile is reset. Returning/legacy users are
 * normalized to completed so they never see it.
 */
export const WelcomeTour: React.FC<{ onDone: (skipped: boolean) => void }> = ({ onDone }) => {
  const [index, setIndex] = useState(0)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const card = WELCOME_TOUR_CARDS[index]
  const last = index === WELCOME_TOUR_CARDS.length - 1

  const complete = (skipped: boolean): void => {
    try {
      void window.lenore.updateSettings({ onboardingCompleted: true })
    } catch {
      // Persisting is best-effort; the tour still closes for this session.
    }
    onDone(skipped)
  }

  useEffect(() => {
    primaryRef.current?.focus()
  }, [index])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        complete(true)
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        setIndex((i) => Math.min(WELCOME_TOUR_CARDS.length - 1, i + 1))
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setIndex((i) => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  return (
    <div
      className="welcome-tour-overlay"
      data-welcome-tour
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-tour-title"
      onMouseDown={(event) => {
        // Only a press that starts on the overlay itself is ignored; the card
        // keeps focus and cannot be dismissed accidentally while selecting.
        if (event.target === event.currentTarget) event.stopPropagation()
      }}
    >
      <div
        className="welcome-tour-card"
        data-welcome-tour-card={card.id}
        data-welcome-tour-index={index}
      >
        <div className="welcome-tour-eyebrow">{card.eyebrow}</div>
        <h2 className="welcome-tour-title" id="welcome-tour-title">
          {card.title}
        </h2>
        <p className="welcome-tour-body">{card.body}</p>
        <ul className="welcome-tour-points">
          {card.points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <div className="welcome-tour-footer">
          <div className="welcome-tour-dots" aria-hidden="true">
            {WELCOME_TOUR_CARDS.map((c, i) => (
              <span
                key={c.id}
                className="welcome-tour-dot"
                data-active={i === index ? 'true' : 'false'}
              />
            ))}
          </div>
          <div className="welcome-tour-actions">
            <button
              type="button"
              className="welcome-tour-btn welcome-tour-btn--ghost"
              data-welcome-tour-skip
              onClick={() => complete(true)}
            >
              Skip
            </button>
            {index > 0 && (
              <button
                type="button"
                className="welcome-tour-btn"
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
              >
                Back
              </button>
            )}
            <button
              ref={primaryRef}
              type="button"
              className="welcome-tour-btn welcome-tour-btn--primary"
              data-welcome-tour-primary
              onClick={() => {
                if (last) complete(false)
                else setIndex((i) => Math.min(WELCOME_TOUR_CARDS.length - 1, i + 1))
              }}
            >
              {last ? 'Finish' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
