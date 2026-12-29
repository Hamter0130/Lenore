import { Notification, net, shell } from 'electron'
import {
  UPDATE_RELEASE_API_URL,
  disabledUpdateStatus,
  evaluateLatestRelease,
  idleUpdateStatus,
  normalizeUpdateReleaseUrl,
  resolveUpdateSupport,
  type UpdateStatus
} from '../shared/updates'

/**
 * Prompt 6: notify-only update service.
 *
 * Checks GitHub Releases for a newer stable tag and tells the user where to
 * get it. It deliberately has no download, staged-update, quit-and-install or
 * third-party updater-library path: the shipped builds are Authenticode-unsigned,
 * so the user always opens the release page and chooses whether to install.
 *
 * Disabled cleanly in development builds and in the Windows portable build
 * (electron-builder sets PORTABLE_EXECUTABLE_DIR there), with no network call.
 */

const CHECK_TIMEOUT_MS = 10_000
const STARTUP_CHECK_DELAY_MS = 4_000

export interface UpdateServiceOptions {
  currentVersion: string
  isPackaged: boolean
  platform?: string
  env?: Record<string, string | undefined>
  /** Reads the live "check for updates automatically" user setting. */
  isAutoCheckEnabled: () => boolean
  /** Called whenever the status changes so the shell Settings page can update. */
  onStatus?: (status: UpdateStatus) => void
  /** Test seam; production uses Electron's net.fetch. */
  fetchRelease?: (
    url: string,
    init: { method: string; headers: Record<string, string>; signal: AbortSignal }
  ) => Promise<Response>
  /** Test seam; production opens the release page in the default browser. */
  openExternal?: (url: string) => void
  /** Test seam; production shows a native Windows toast. */
  notify?: (title: string, body: string, onClick: () => void) => void
}

export interface UpdateService {
  getStatus(): UpdateStatus
  /** Manual checks always run (unless disabled); automatic checks respect the setting. */
  check(options?: { manual?: boolean }): Promise<UpdateStatus>
  /** Schedules the one-time startup notify-only check. */
  scheduleStartupCheck(): void
  dispose(): void
}

function defaultNotify(title: string, body: string, onClick: () => void): void {
  try {
    if (!Notification.isSupported()) return
    const notification = new Notification({ title, body })
    notification.on('click', () => {
      try {
        onClick()
      } catch {
        // ignore
      }
    })
    notification.show()
  } catch {
    // Notifications are best-effort; the Settings status still shows the update.
  }
}

export function createUpdateService(options: UpdateServiceOptions): UpdateService {
  const support = resolveUpdateSupport({
    isPackaged: options.isPackaged,
    platform: options.platform ?? process.platform,
    env: options.env ?? process.env
  })
  const fetchRelease = options.fetchRelease ?? ((url, init) => net.fetch(url, init))
  const openExternal =
    options.openExternal ??
    ((url: string) => {
      const safe = normalizeUpdateReleaseUrl(url)
      if (safe) void shell.openExternal(safe)
    })
  const notify = options.notify ?? defaultNotify

  let status: UpdateStatus = support.enabled
    ? idleUpdateStatus(options.currentVersion)
    : disabledUpdateStatus(options.currentVersion, support.reason)
  let inFlight: Promise<UpdateStatus> | null = null
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const setStatus = (next: UpdateStatus): UpdateStatus => {
    status = next
    if (!disposed) {
      try {
        options.onStatus?.(status)
      } catch {
        // status UI updates are best-effort
      }
    }
    return status
  }

  const notifyAvailable = (next: UpdateStatus): void => {
    if (next.state !== 'available' || !next.releaseUrl) return
    const releaseUrl = normalizeUpdateReleaseUrl(next.releaseUrl)
    if (!releaseUrl) return
    notify(
      'Lenore update available',
      `Lenore ${next.latestVersion} is available (you're on v${next.currentVersion}). Click to open the release page.`,
      () => openExternal(releaseUrl)
    )
  }

  const runCheck = async (manual: boolean): Promise<UpdateStatus> => {
    if (!support.enabled) {
      return setStatus(disabledUpdateStatus(options.currentVersion, support.reason))
    }
    if (inFlight) return inFlight

    setStatus({
      state: 'checking',
      currentVersion: options.currentVersion,
      releasePageUrl: status.releasePageUrl
    })

    const task = (async (): Promise<UpdateStatus> => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
      try {
        const response = await fetchRelease(UPDATE_RELEASE_API_URL, {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `Lenore/${options.currentVersion}`,
            'X-GitHub-Api-Version': '2022-11-28'
          },
          signal: controller.signal
        })
        if (response.status === 404) {
          return setStatus({
            state: 'error',
            currentVersion: options.currentVersion,
            releasePageUrl: status.releasePageUrl,
            checkedAt: Date.now(),
            message: 'No published GitHub release was found yet.'
          })
        }
        if (!response.ok) {
          return setStatus({
            state: 'error',
            currentVersion: options.currentVersion,
            releasePageUrl: status.releasePageUrl,
            checkedAt: Date.now(),
            message: `GitHub returned HTTP ${response.status} while checking for updates.`
          })
        }
        let payload: unknown
        try {
          payload = await response.json()
        } catch {
          return setStatus({
            state: 'error',
            currentVersion: options.currentVersion,
            releasePageUrl: status.releasePageUrl,
            checkedAt: Date.now(),
            message: 'GitHub returned an unreadable release response.'
          })
        }
        const next = setStatus(evaluateLatestRelease(payload, options.currentVersion))
        if (!manual) notifyAvailable(next)
        return next
      } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError'
        return setStatus({
          state: 'error',
          currentVersion: options.currentVersion,
          releasePageUrl: status.releasePageUrl,
          checkedAt: Date.now(),
          message: aborted
            ? 'The update check timed out. You can try again from Settings.'
            : 'Could not reach GitHub Releases. Check your connection and try again.'
        })
      } finally {
        clearTimeout(timer)
      }
    })().finally(() => {
      inFlight = null
    })
    inFlight = task
    return task
  }

  return {
    getStatus: () => status,
    check: (request?: { manual?: boolean }) => {
      // Only a real boolean manual flag is honored; callers cannot switch on
      // any other behavior through the IPC-shaped object.
      const manual = request?.manual === true
      return runCheck(manual)
    },
    scheduleStartupCheck: () => {
      if (!support.enabled || startupTimer || disposed) return
      if (!options.isAutoCheckEnabled()) return
      startupTimer = setTimeout(() => {
        startupTimer = null
        if (disposed || !options.isAutoCheckEnabled()) return
        void runCheck(false)
      }, STARTUP_CHECK_DELAY_MS)
    },
    dispose: () => {
      disposed = true
      if (startupTimer) {
        clearTimeout(startupTimer)
        startupTimer = null
      }
    }
  }
}
