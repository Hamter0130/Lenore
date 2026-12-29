/**
 * One-time first-launch Widevine opt-in banner.
 *
 * Shown only while shieldsState.privacy.drmOptInPending is true (fresh
 * profile, DRM off, never asked), and kept mounted by the parent for the
 * restart offer after "Yes" via the controlled `restartOffered` prop.
 * "Yes" persists drmPlayback=true + prompt-seen (the Widevine module then
 * downloads via the component updater on the next launch, after the offered
 * restart) and "Not now" only marks it seen, so nothing downloads and the
 * prompt never appears again. Deliberately a standalone component so
 * first-run setup can lift it later.
 */
import { Lock } from 'lucide-react'

interface Props {
  restartOffered: boolean
  onYes: () => void
  onDismiss: () => void
}

export function DrmOptInBanner({ restartOffered, onYes, onDismiss }: Props) {
  return (
    <div
      data-drm-optin-banner
      className="pointer-events-auto absolute left-1/2 top-3 z-40 w-[min(520px,calc(100vw-32px))] -translate-x-1/2 rounded-2xl border border-white/15 bg-zinc-950/90 p-4 text-zinc-100 shadow-2xl backdrop-blur"
      role="dialog"
      aria-label="Enable protected playback"
    >
      <div className="flex items-start gap-3">
        <Lock className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Enable protected playback?</p>
          {restartOffered ? (
            <p className="mt-1 text-xs leading-relaxed text-zinc-300" data-drm-optin-restart-text>
              Protected playback is on. Restart Lenore once so it can download Google&apos;s Widevine
              module (about 23&nbsp;MB) from Google&apos;s update server. Nothing else changes.
            </p>
          ) : (
            <p className="mt-1 text-xs leading-relaxed text-zinc-300">
              Services like Spotify and Netflix play protected audio and video through Google&apos;s
              Widevine module. Lenore never downloads it unless you say yes: enabling it downloads
              the module (about 23&nbsp;MB) and needs a restart. You can change this anytime in
              Privacy settings.
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        {restartOffered ? (
          <>
            <button
              type="button"
              data-drm-optin-later
              onClick={onDismiss}
              className="rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10"
            >
              Later
            </button>
            <button
              type="button"
              data-drm-optin-restart
              onClick={() => void window.lenore.relaunchApp()}
              className="rounded-full bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-300"
            >
              Restart now
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-drm-optin-no
              onClick={onDismiss}
              className="rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10"
            >
              Not now
            </button>
            <button
              type="button"
              data-drm-optin-yes
              onClick={onYes}
              className="rounded-full bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-300"
            >
              Yes, enable
            </button>
          </>
        )}
      </div>
    </div>
  )
}
