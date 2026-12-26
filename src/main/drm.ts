import { components } from 'electron'

/**
 * Widevine / Chromium component-updater gate.
 *
 * Lenore ships DRM playback OFF by default: the Chromium component updater is
 * a background network service (it fetches the ~23 MB Widevine CDM and can
 * keep a connection open to Google's update servers), so it only runs when the
 * user explicitly turns on "DRM playback (Widevine)" in the Privacy panel.
 *
 * Electron 45 (castlabs wvcus) starts the component updater when the app
 * launches; it cannot start an install for the first time later in the same
 * run. So the setting is applied at startup: when DRM is on Lenore enables the
 * updater just long enough to download/refresh the CDM, then returns it to
 * offline mode for the rest of the session. Enabling DRM mid-session persists
 * the choice and asks for a restart (see getDrmStatus().restartRequired).
 */

const INSTALL_TIMEOUT_MS = 60000

let desired = false
let launchEnabled = false
let restartNeeded = false
let installStarted = false
let installing = false
let ready = false
let lastError: string | null = null

function setUpdatesEnabled(enabled: boolean): void {
  try {
    components.updatesEnabled = enabled
  } catch (err) {
    console.warn('[widevine] could not set component updates:', err)
  }
}

function cdmVersion(): string | null {
  try {
    const status = components.status() as Record<string, { version?: string | null }>
    const info = status?.[components.WIDEVINE_CDM_ID]
    return info && typeof info.version === 'string' && info.version ? info.version : null
  } catch {
    return null
  }
}

function cdmInstalled(): boolean {
  return ready || cdmVersion() !== null
}

function startWidevineInstall(): void {
  if (installStarted || installing) return
  installStarted = true
  installing = true
  try {
    const wid = components.WIDEVINE_CDM_ID
    void Promise.race([
      components.whenReady([wid]),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error(`Widevine CDM install timed out after ${INSTALL_TIMEOUT_MS / 1000}s`)),
          INSTALL_TIMEOUT_MS
        )
      )
    ])
      .then(() => {
        if (!cdmInstalled()) throw new Error('Widevine CDM was not installed')
        ready = true
        lastError = null
        console.log('[widevine] CDM ready')
      })
      .catch((err) => {
        lastError = err instanceof Error ? err.message : String(err)
        console.warn('[widevine] CDM not installed:', lastError)
      })
      .finally(() => {
        installing = false
        // Return to offline mode once the CDM is present (or the attempt
        // settled): nothing polls in the background while the browser sits idle.
        setUpdatesEnabled(false)
      })
  } catch (err) {
    installing = false
    installStarted = false
    lastError = err instanceof Error ? err.message : String(err)
    console.warn('[widevine] CDM install failed to start:', lastError)
  }
}

/**
 * Apply the DRM playback setting. Called once at app ready (atStartup = true)
 * and on every setting change from the Privacy panel.
 */
export function configureDrm(enabled: boolean, atStartup = false): void {
  desired = enabled === true
  if (atStartup) {
    launchEnabled = desired
    restartNeeded = false
    if (!desired) {
      setUpdatesEnabled(false)
      return
    }
    setUpdatesEnabled(true)
    // Allow a retry if the previous launch's attempt failed.
    if (lastError) installStarted = false
    startWidevineInstall()
    return
  }
  if (!desired) {
    restartNeeded = false
    setUpdatesEnabled(false)
    return
  }
  // Toggled on mid-session. If DRM was already registered at launch and the
  // CDM is installed, playback works now; otherwise the component updater
  // cannot be started until the next launch. Keep this run offline.
  if (launchEnabled && cdmInstalled()) {
    restartNeeded = false
    setUpdatesEnabled(false)
    return
  }
  restartNeeded = true
  setUpdatesEnabled(false)
}

export interface DrmStatus {
  enabled: boolean
  installing: boolean
  ready: boolean
  restartRequired: boolean
  version: string | null
  lastError: string | null
}

export function getDrmStatus(): DrmStatus {
  const version = cdmVersion()
  const isReady = ready || version !== null
  return {
    enabled: desired,
    installing,
    ready: isReady,
    restartRequired: desired && (restartNeeded || (!installing && !isReady)),
    version,
    lastError
  }
}
