import React, { useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import type { ThemeTokenPayload } from '../../../shared/types'

/**
 * Widevine opt-in card, rendered in its own native WebContentsView ABOVE the
 * active page (like the Find bar), anchored near the top of the page area.
 * It floats: the page never shrinks. Main decides when it shows (active tab
 * on a known protected-playback site, DRM off, host not dismissed) and pushes
 * 'lenore:drm-optin-state' via the minimal drmOptIn preload. Intents carry no
 * host — main applies them to the prompt it currently shows.
 */
interface DrmOptInState {
  host: string
  name: string
  restartOffered: boolean
}

declare global {
  interface Window {
    drmOptIn?: {
      onThemeTokens?: (cb: (payload: ThemeTokenPayload) => void) => () => void
      getThemeTokens?: () => Promise<ThemeTokenPayload>
      onState: (cb: (state: DrmOptInState) => void) => () => void
      yes: () => void
      notNow: () => void
      restartNow: () => void
    }
  }
}

export const DrmOptInCard: React.FC = () => {
  const [state, setState] = useState<DrmOptInState | null>(null)

  useEffect(() => {
    const bridge = window.drmOptIn
    if (!bridge) return
    return bridge.onState((s) => {
      if (!s || typeof s.name !== 'string' || !s.name) setState(null)
      else setState(s)
    })
  }, [])

  if (!state) return null
  const restartOffered = state.restartOffered === true

  return (
    <div
      data-drm-optin-banner
      role="dialog"
      aria-label="Enable protected playback"
      className="flex h-full w-full flex-col justify-center gap-2.5 overflow-hidden rounded-xl border border-white/15 bg-zinc-950/95 p-3.5 text-zinc-100 shadow-2xl select-none"
    >
      <div className="flex items-start gap-2.5">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-tight">Enable protected playback?</p>
          {restartOffered ? (
            <p className="mt-1 text-[11px] leading-snug text-zinc-300" data-drm-optin-restart-text>
              Protected playback is on. Restart Lenore once so it can download Google&apos;s
              Widevine module (about 23&nbsp;MB) from Google&apos;s update server. Nothing else
              changes.
            </p>
          ) : (
            <p className="mt-1 text-[11px] leading-snug text-zinc-300">
              {state.name} plays protected content through Google&apos;s Widevine module. Lenore
              never downloads it unless you say yes: enabling it downloads the module (about
              23&nbsp;MB) and needs a restart. You can change this anytime in Privacy settings.
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center justify-end gap-2">
        {restartOffered ? (
          <>
            <button
              type="button"
              data-drm-optin-later
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => window.drmOptIn?.notNow()}
              className="rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/10"
            >
              Later
            </button>
            <button
              type="button"
              data-drm-optin-restart
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => window.drmOptIn?.restartNow()}
              className="rounded-full bg-emerald-400 px-3 py-1.5 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-300"
            >
              Restart now
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-drm-optin-no
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => window.drmOptIn?.notNow()}
              className="rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/10"
            >
              Not now
            </button>
            <button
              type="button"
              data-drm-optin-yes
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => window.drmOptIn?.yes()}
              className="rounded-full bg-emerald-400 px-3 py-1.5 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-300"
            >
              Yes, enable
            </button>
          </>
        )}
      </div>
    </div>
  )
}
