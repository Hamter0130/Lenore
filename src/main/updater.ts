import { Notification, shell } from 'electron'
import {
  autoUpdater,
  type AppUpdater,
  type ProgressInfo,
  type UpdateDownloadedEvent,
  type UpdateInfo
} from 'electron-updater'
import {
  availableUpdateStatus,
  checkingUpdateStatus,
  disabledUpdateStatus,
  downloadingUpdateStatus,
  errorUpdateStatus,
  idleUpdateStatus,
  normalizeUpdateReleaseUrl,
  normalizeUpdateVersion,
  readyUpdateStatus,
  resolveUpdateSupport,
  upToDateUpdateStatus,
  type UpdateStatus
} from '../shared/updates'

/**
 * In-app auto-update service backed by electron-updater's GitHub Releases
 * provider (see publish in electron-builder.yml).
 *
 * electron-updater checks latest.yml, verifies the downloaded installer's
 * SHA-512 hash and hands off to NSIS for the restart-and-install step. Builds
 * are Authenticode-unsigned today, so win.verifyUpdateCodeSignature is false
 * in electron-builder.yml.
 *
 * Downloads are always explicit (autoDownload = false) and nothing installs
 * on a normal quit (autoInstallOnAppQuit = false): the user chooses Download,
 * then Restart & Install in Settings > About.
 *
 * Disabled cleanly in development builds and in the Windows portable build
 * (electron-builder sets PORTABLE_EXECUTABLE_DIR there): no listeners are
 * attached and no updater call or network request is made.
 */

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
  /** Test seam; production uses electron-updater's shared autoUpdater. */
  autoUpdater?: AppUpdater
  /** Test seam; production opens the release page in the default browser. */
  openExternal?: (url: string) => void
  /** Test seam; production shows a native Windows toast. */
  notify?: (title: string, body: string, onClick: () => void) => void
}

export interface UpdateService {
  getStatus(): UpdateStatus
  /** Manual checks always run (unless disabled); automatic checks respect the setting. */
  check(options?: { manual?: boolean }): Promise<UpdateStatus>
  /** Downloads the update found by the latest check and reports progress via status. */
  downloadUpdate(): Promise<UpdateStatus>
  /** Restarts into the downloaded NSIS installer once the status is ready. */
  installUpdate(): UpdateStatus
  /** Schedules the one-time startup update check. */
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
  const updater = options.autoUpdater ?? autoUpdater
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
  let checkInFlight: Promise<UpdateStatus> | null = null
  let downloadInFlight: Promise<UpdateStatus> | null = null
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let checkWasManual = false
  let disposed = false
  let detachUpdater: (() => void) | null = null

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

  const openReleasePage = (next: UpdateStatus): void => {
    const releaseUrl = normalizeUpdateReleaseUrl(next.releaseUrl)
    if (releaseUrl) openExternal(releaseUrl)
  }

  const notifyAvailable = (next: UpdateStatus): void => {
    const releaseUrl = normalizeUpdateReleaseUrl(next.releaseUrl)
    if (next.state !== 'available' || !releaseUrl) return
    notify(
      'Lenore update available',
      `Lenore ${next.latestVersion} is available (you're on v${next.currentVersion}). Open Settings > About to download it.`,
      () => openExternal(releaseUrl)
    )
  }

  const notifyReady = (next: UpdateStatus): void => {
    if (next.state !== 'ready') return
    const versionLabel = next.latestVersion ? `Lenore ${next.latestVersion}` : 'A Lenore update'
    notify(
      'Lenore update ready',
      `${versionLabel} has been downloaded. Open Settings > About and choose Restart & Install.`,
      () => openReleasePage(next)
    )
  }

  // Explicit user-controlled flow: checks never download, and a normal quit
  // never installs a staged update. Only installUpdate() calls quitAndInstall.
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false

  if (support.enabled) {
    const onCheckingForUpdate = (): void => {
      if (disposed) return
      setStatus(checkingUpdateStatus(options.currentVersion))
    }

    const onUpdateAvailable = (info: UpdateInfo): void => {
      if (disposed) return
      const version = normalizeUpdateVersion(info?.version)
      if (!version) {
        setStatus(
          errorUpdateStatus(
            options.currentVersion,
            'The update metadata contains an invalid version.',
            Date.now()
          )
        )
        return
      }
      const next = setStatus(
        availableUpdateStatus(options.currentVersion, version, info?.releaseName, Date.now())
      )
      if (!checkWasManual) notifyAvailable(next)
    }

    const onUpdateNotAvailable = (info: UpdateInfo): void => {
      if (disposed) return
      setStatus(
        upToDateUpdateStatus(
          options.currentVersion,
          normalizeUpdateVersion(info?.version) ?? undefined,
          Date.now()
        )
      )
    }

    const onDownloadProgress = (progress: ProgressInfo): void => {
      if (disposed) return
      setStatus(
        downloadingUpdateStatus(
          options.currentVersion,
          status.latestVersion,
          progress?.percent,
          status.releaseName,
          status.checkedAt
        )
      )
    }

    const onUpdateDownloaded = (event: UpdateDownloadedEvent): void => {
      if (disposed) return
      const version = normalizeUpdateVersion(event?.version) ?? status.latestVersion
      const releaseName =
        typeof event?.releaseName === 'string' && event.releaseName.trim()
          ? event.releaseName.trim()
          : status.releaseName
      const wasReady = status.state === 'ready'
      const next = setStatus(
        readyUpdateStatus(
          options.currentVersion,
          version,
          releaseName,
          status.checkedAt ?? Date.now()
        )
      )
      if (!wasReady && next.state === 'ready') notifyReady(next)
    }

    const onUpdaterError = (error: unknown): void => {
      if (disposed) return
      setStatus(errorUpdateStatus(options.currentVersion, error, Date.now()))
    }

    updater.on('checking-for-update', onCheckingForUpdate)
    updater.on('update-available', onUpdateAvailable)
    updater.on('update-not-available', onUpdateNotAvailable)
    updater.on('download-progress', onDownloadProgress)
    updater.on('update-downloaded', onUpdateDownloaded)
    updater.on('error', onUpdaterError)

    detachUpdater = () => {
      updater.removeListener('checking-for-update', onCheckingForUpdate)
      updater.removeListener('update-available', onUpdateAvailable)
      updater.removeListener('update-not-available', onUpdateNotAvailable)
      updater.removeListener('download-progress', onDownloadProgress)
      updater.removeListener('update-downloaded', onUpdateDownloaded)
      updater.removeListener('error', onUpdaterError)
    }
  }

  const runCheck = (manual: boolean): Promise<UpdateStatus> => {
    if (!support.enabled) {
      return Promise.resolve(setStatus(disabledUpdateStatus(options.currentVersion, support.reason)))
    }
    if (checkInFlight) return checkInFlight

    checkWasManual = manual
    setStatus(checkingUpdateStatus(options.currentVersion))

    const task = (async (): Promise<UpdateStatus> => {
      try {
        const result = await updater.checkForUpdates()
        if (!result) {
          return status.state === 'checking'
            ? setStatus(
                errorUpdateStatus(
                  options.currentVersion,
                  'The updater is not active in this build.',
                  Date.now()
                )
              )
            : status
        }
        // Event handlers normally set the final status first; this fallback
        // keeps injected/test updaters and edge cases consistent.
        if (status.state !== 'checking') return status
        const info = result.updateInfo ?? result.versionInfo
        const version = normalizeUpdateVersion(info?.version)
        if (!result.isUpdateAvailable) {
          return setStatus(
            upToDateUpdateStatus(options.currentVersion, version ?? undefined, Date.now())
          )
        }
        if (!version) {
          return setStatus(
            errorUpdateStatus(
              options.currentVersion,
              'The update metadata contains an invalid version.',
              Date.now()
            )
          )
        }
        const next = setStatus(
          availableUpdateStatus(options.currentVersion, version, info?.releaseName, Date.now())
        )
        if (!manual) notifyAvailable(next)
        return next
      } catch (error) {
        if (status.state === 'error') return status
        return setStatus(errorUpdateStatus(options.currentVersion, error, Date.now()))
      } finally {
        checkInFlight = null
        checkWasManual = false
      }
    })()
    checkInFlight = task
    return task
  }

  const runDownload = (): Promise<UpdateStatus> => {
    if (!support.enabled) {
      return Promise.resolve(setStatus(disabledUpdateStatus(options.currentVersion, support.reason)))
    }
    if (downloadInFlight) return downloadInFlight
    if (status.state === 'ready') return Promise.resolve(status)
    // Fail closed: downloading is only valid immediately after a check found
    // an available update and the service holds its version metadata.
    if (status.state !== 'available' || !status.latestVersion) return Promise.resolve(status)

    setStatus(
      downloadingUpdateStatus(
        options.currentVersion,
        status.latestVersion,
        0,
        status.releaseName,
        status.checkedAt
      )
    )

    const task = (async (): Promise<UpdateStatus> => {
      try {
        await updater.downloadUpdate()
        if (status.state !== 'ready' && status.state !== 'error') {
          const next = setStatus(
            readyUpdateStatus(
              options.currentVersion,
              status.latestVersion,
              status.releaseName,
              status.checkedAt ?? Date.now()
            )
          )
          notifyReady(next)
          return next
        }
        return status
      } catch (error) {
        if (status.state === 'error') return status
        return setStatus(errorUpdateStatus(options.currentVersion, error, Date.now()))
      } finally {
        downloadInFlight = null
      }
    })()
    downloadInFlight = task
    return task
  }

  const runInstall = (): UpdateStatus => {
    if (!support.enabled) {
      return setStatus(disabledUpdateStatus(options.currentVersion, support.reason))
    }
    // Fail closed until the download finished and electron-updater staged it.
    if (status.state !== 'ready') return status
    try {
      // isSilent = true passes NSIS /S (no setup UI), isForceRunAfter = true
      // passes --force-run so the updated Lenore relaunches automatically.
      updater.quitAndInstall(true, true)
    } catch (error) {
      return setStatus(errorUpdateStatus(options.currentVersion, error, Date.now()))
    }
    return status
  }

  return {
    getStatus: () => status,
    check: (request?: { manual?: boolean }) => {
      // Only a real boolean manual flag is honored; callers cannot switch on
      // any other behavior through the IPC-shaped object.
      const manual = request?.manual === true
      return runCheck(manual)
    },
    downloadUpdate: runDownload,
    installUpdate: runInstall,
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
      detachUpdater?.()
      detachUpdater = null
      if (startupTimer) {
        clearTimeout(startupTimer)
        startupTimer = null
      }
    }
  }
}
