/**
 * First-launch Widevine opt-in decision (pure; no Electron imports).
 *
 * Lenore ships DRM playback OFF by default. On a fresh profile the shell
 * asks once whether to enable protected playback (services like Spotify and
 * Netflix); "Yes" turns on the existing drmPlayback setting (which then
 * downloads Google's Widevine module through the Chromium component updater
 * on the next launch), and "Not now" dismisses the prompt forever. The
 * Privacy panel switch remains the way to change the choice later.
 *
 * Kept separate from any first-run setup flow on purpose: when first-run
 * setup lands, it can call shouldPromptDrmOptIn() / recordDrmOptIn*() and
 * reuse the same decision. There is deliberately NO site/EME detection here
 * and nothing bundles Widevine files — the CDM is only ever fetched by
 * Chromium's component updater into the user profile (src/main/drm.ts).
 */

export interface DrmOptInSettings {
  drmPlayback?: boolean
  drmOptInPromptSeen?: boolean
}

/** True while the one-time first-launch prompt should be shown. */
export function shouldPromptDrmOptIn(settings: DrmOptInSettings): boolean {
  // Already enabled (e.g. via the Privacy panel): never ask.
  if (settings.drmPlayback === true) return false
  // Asked before (Yes or Not now): never ask again.
  if (settings.drmOptInPromptSeen === true) return false
  return true
}

/** Settings patch for "Yes": enable DRM playback and mark the prompt seen. */
export function drmOptInYesPatch(): { drmPlayback: boolean; drmOptInPromptSeen: boolean } {
  return { drmPlayback: true, drmOptInPromptSeen: true }
}

/** Settings patch for "Not now": downloads nothing, never asks again. */
export function drmOptInDismissedPatch(): { drmOptInPromptSeen: boolean } {
  return { drmOptInPromptSeen: true }
}
