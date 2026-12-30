import { app, webContents, type Session, type WebContents } from 'electron'
import { existsSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { ElectronBlocker } from '@ghostery/adblocker-electron'
import { getDataDir, storeManager } from './store'
import { permissionManager } from './permissions'
import { applyPrivacyHardeningHeaders, type HeaderMap } from './headerHygiene'
import { applyGoogleSignInHeaders } from './googleSignIn'
import { UblockReadinessGate } from '../shared/ublockGate'

export interface UblockInfo {
  loaded: boolean
  id?: string
  popupUrl?: string
  dashboardUrl?: string
}

class AdblockManager {
  private blocker: ElectronBlocker | null = null
  private blockerReady: Promise<ElectronBlocker | null> | null = null
  private attachedSessions = new Set<string>()
  private permissionHandlers = new Set<string>()
  private ublockByPartition = new Map<string, UblockInfo>()
  private ublockLoading = new Map<string, Promise<void>>()
  /** Per-partition fail-closed readiness gate for external http(s) navigations. */
  private ublockGate = new UblockReadinessGate()
  private blockedRequests = 0
  private onBlockedChange: ((count: number) => void) | null = null
  private onNativeBlocked: ((webContentsId: number, hostname?: string) => void) | null = null

  setOnBlockedChange(cb: (count: number) => void): void {
    this.onBlockedChange = cb
  }

  /** Per-tab attribution for the native fallback blocker (Shields counts). */
  setOnNativeBlocked(cb: (webContentsId: number, hostname?: string) => void): void {
    this.onNativeBlocked = cb
  }

  getBlockedCount(): number {
    return this.blockedRequests
  }

  getUblockInfo(partition: string): UblockInfo {
    return this.ublockByPartition.get(partition) ?? { loaded: false }
  }

  /**
   * Fast path for navigation guards: true when an external http(s) page may
   * load right now. A pending or failed uBlock Origin load is closed; a
   * partition where uBlock Origin was never armed (disabled) is open.
   */
  isUblockReadyForNavigation(partition: string): boolean {
    return this.ublockGate.isOpen(partition)
  }

  /** Shared readiness wait for an external http(s) navigation (never rejects). */
  whenUblockReady(partition: string): Promise<boolean> {
    return this.ublockGate.wait(partition)
  }

  private resolveUblockPath(): string | null {
    // Chromium cannot load an extension from inside app.asar, so prefer the
    // extraResources copy installed by electron-builder in packaged builds.
    const candidates = [
      join(process.resourcesPath, 'extensions', 'ublock-origin', 'uBlock0.chromium'),
      join(app.getAppPath(), 'extensions', 'ublock-origin', 'uBlock0.chromium'),
      join(process.cwd(), 'extensions', 'ublock-origin', 'uBlock0.chromium')
    ]
    for (const p of candidates) {
      if (existsSync(join(p, 'manifest.json'))) return p
    }
    return null
  }

  private async ensureNativeBlocker(): Promise<ElectronBlocker | null> {
    if (this.blocker) return this.blocker
    if (!this.blockerReady) {
      this.blockerReady = (async () => {
        try {
          // Loaded on demand: the native fallback blocker is only used when
          // uBlock Origin is off, and both packages cost hundreds of ms to
          // require at main-process startup.
          const { ElectronBlocker: NativeBlocker } = await import(
            '@ghostery/adblocker-electron'
          )
          const { fetch } = await import('undici')
          const cachePath = join(getDataDir(), 'native-adblocker.bin')
          const blocker = await NativeBlocker.fromPrebuiltAdsAndTracking(
            fetch as unknown as typeof globalThis.fetch,
            {
              path: cachePath,
              read: fs.readFile,
              write: fs.writeFile
            }
          )
          blocker.on('request-blocked', (request) => {
            this.blockedRequests += 1
            if (request && typeof request.tabId === 'number' && request.tabId > 0) {
              this.onNativeBlocked?.(request.tabId, request.hostname)
            }
            this.onBlockedChange?.(this.blockedRequests)
          })
          this.blocker = blocker
          return blocker
        } catch (err) {
          console.warn('[Adblock] Failed to initialize native blocker:', err)
          // Allow a later call to retry (e.g. network was unavailable at startup).
          this.blockerReady = null
          return null
        }
      })()
    }
    return this.blockerReady
  }

  /**
   * Resolves true once uBlock Origin's background page reports
   * `readyToFilter`: its network listeners are attached and its filter lists
   * are in memory. The background page is created asynchronously after
   * `loadExtension` and on a never-used profile uBO reloads its own background
   * once before it settles, so the check waits inside the background page with
   * a single executeJavaScript call (a tiny timer that resolves as soon as
   * `readyToFilter` flips true) instead of hammering a busy page with repeated
   * script evaluations. If that background is destroyed/reloaded, a fresh call
   * is armed on the new one. Bounded so a broken uBO can never hold startup
   * forever.
   */
  private async waitForUblockReady(extensionId: string, timeoutMs = 15000): Promise<boolean> {
    const prefix = `chrome-extension://${extensionId}/`
    const deadline = Date.now() + timeoutMs
    const findBackground = (): WebContents | undefined =>
      webContents
        .getAllWebContents()
        .find(
          (w) =>
            !w.isDestroyed() &&
            w.getType() === 'backgroundPage' &&
            w.getURL().startsWith(prefix)
        )
    while (Date.now() < deadline) {
      const bg = findBackground()
      if (!bg) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        continue
      }
      const remaining = Math.max(1, deadline - Date.now())
      let destroyed = false
      try {
        const result = await Promise.race([
          bg.executeJavaScript(
            'new Promise((resolve) => { const check = () => { try { if (self["\u00b5Block"] && self["\u00b5Block"].readyToFilter === true) { resolve(true); return } } catch {} setTimeout(check, 25) }; check() })',
            true
          ) as Promise<boolean>,
          new Promise<null>((resolve) => {
            const onGone = (): void => {
              destroyed = true
              resolve(null)
            }
            if (bg.isDestroyed()) onGone()
            else bg.once('destroyed', onGone)
            setTimeout(() => {
              try {
                bg.removeListener('destroyed', onGone)
              } catch {
                // webContents already gone
              }
              resolve(null)
            }, remaining)
          })
        ])
        if (result === true) return true
        if (destroyed) continue
        if (Date.now() >= deadline) break
      } catch {
        // The background may be reloading; try again on the new instance.
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
    console.warn(`[uBlock Origin] background not ready after ${timeoutMs} ms; continuing`)
    return false
  }

  private async loadUblock(ses: Session, partition: string): Promise<void> {
    if (this.ublockByPartition.get(partition)?.loaded) return
    const inFlight = this.ublockLoading.get(partition)
    if (inFlight) return inFlight

    // Arm the per-partition gate before the background load starts so every
    // external http(s) navigation sees a closed gate until readyToFilter.
    let settleGate!: (ready: boolean) => void
    const readiness = new Promise<boolean>((resolve) => {
      settleGate = resolve
    })
    this.ublockGate.arm(partition, readiness)

    const task = (async () => {
      const ublockPath = this.resolveUblockPath()
      if (!ublockPath) {
        console.warn('[uBlock Origin] Extension files not found (extensions/ublock-origin)')
        this.ublockByPartition.set(partition, { loaded: false })
        settleGate(false)
        return
      }
      try {
        // uBlock Origin reads only its own chrome-extension:// package files,
        // so it does not need local file:// access either: keep the
        // Chrome-style default of false for the bundled extension too.
        const loader = ses.extensions?.loadExtension
          ? ses.extensions.loadExtension(ublockPath, { allowFileAccess: false })
          : // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (ses as any).loadExtension(ublockPath, { allowFileAccess: false })
        const ext = await loader
        // uBlock Origin attaches its network listeners - and thereby enforces
        // Lenore's "Block scripts" switch (the no-scripting CSP) - only once
        // its background has finished loading filter lists. On a brand-new
        // profile that takes a while (the background even reloads itself
        // once), and a tab loaded in the meantime would run its scripts with
        // "Block scripts" ON. Report uBO as loaded only when it can filter, so
        // the Space's first document is never loaded ahead of the policy.
        const ready = await this.waitForUblockReady(ext.id)
        if (!ready) {
          // Timeout is fail-closed: external pages stay blocked rather than
          // loading ahead of the filter policy.
          this.ublockByPartition.set(partition, { loaded: false })
          settleGate(false)
          return
        }
        this.ublockByPartition.set(partition, {
          loaded: true,
          id: ext.id,
          popupUrl: `chrome-extension://${ext.id}/popup-fenix.html`,
          dashboardUrl: `chrome-extension://${ext.id}/dashboard.html`
        })
        settleGate(true)
      } catch (err) {
        console.warn(`[uBlock Origin] Could not load in ${partition}:`, err)
        this.ublockByPartition.set(partition, { loaded: false })
        settleGate(false)
      }
    })().finally(() => {
      this.ublockLoading.delete(partition)
      // First settlement wins; this only closes the gate if the task threw
      // before reaching the explicit success/failure settle above.
      settleGate(false)
    })

    this.ublockLoading.set(partition, task)
    return task
  }

  private async unloadUblock(ses: Session, partition: string): Promise<void> {
    const inFlight = this.ublockLoading.get(partition)
    if (inFlight) {
      try {
        await inFlight
      } catch {
        // ignore
      }
    }
    const info = this.ublockByPartition.get(partition)
    if (!info?.loaded || !info.id) return
    try {
      if (ses.extensions?.removeExtension) {
        ses.extensions.removeExtension(info.id)
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ;(ses as any).removeExtension(info.id)
      }
    } catch (err) {
      console.warn(`[uBlock Origin] Could not unload in ${partition}:`, err)
    }
    this.ublockByPartition.set(partition, { loaded: false })
  }

  private async attachNativeBlocker(ses: Session, partition: string): Promise<void> {
    if (this.attachedSessions.has(partition)) return
    const blocker = await this.ensureNativeBlocker()
    if (!blocker) return
    try {
      blocker.enableBlockingInSession(ses)
    } catch {
      // already enabled in session
    }
    this.attachedSessions.add(partition)
  }

  private detachNativeBlocker(ses: Session, partition: string): void {
    if (!this.attachedSessions.has(partition)) return
    if (this.blocker) {
      try {
        this.blocker.disableBlockingInSession(ses)
      } catch {
        // ignore if state already matches
      }
    }
    this.attachedSessions.delete(partition)
  }

  private applyPrivacyHeaders(ses: Session, enabled: boolean): void {
    if (!enabled) {
      // Passing null unregisters our handler. While uBlock Origin is active the
      // embedder must NOT hold this webRequest hook: registering any
      // session.webRequest listener makes Electron stop delivering network
      // events to the extension's chrome.webRequest listeners, which leaves
      // uBlock's per-tab page stores empty (popup shows "behind-the-scene").
      // PRIV-02: DNT / X-Client-Data hygiene is handled on the uBO side instead
      // (see extensions/ublock-origin/uBlock0.chromium/js/vapi.js).
      ses.webRequest.onBeforeSendHeaders(null)
      return
    }
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      let headers: HeaderMap = details.requestHeaders
      if (storeManager.get().settings.lenorePrivacyHardening) {
        // Case-insensitive strip + force (shared with the uBO-side rule).
        headers = applyPrivacyHardeningHeaders(headers)
      }
      // Narrow Google sign-in/OAuth carve-out: clean Chrome UA + matching
      // Sec-CH-UA* brand list. Runs regardless of Privacy Hardening so sign-in
      // compatibility never depends on a privacy toggle; other sites are
      // returned untouched.
      headers = applyGoogleSignInHeaders(headers, details.url)
      callback({ requestHeaders: headers })
    })
  }

  private installPermissionHandler(ses: Session, partition: string): void {
    // Fail-closed permission policy lives in permissions.ts: sensitive
    // permissions (camera, microphone, location, notifications, screen
    // capture, clipboard read) always need an explicit user decision, no
    // matter whether Privacy Hardening is on or off. Harmless browser
    // permissions keep working; everything else is denied.
    this.permissionHandlers.add(partition)
    permissionManager.install(ses, partition)
  }

  async configureSession(
    ses: Session,
    partition: string,
    opts: {
      enableUblockOrigin: boolean
      enableNativeBlocker: boolean
    }
  ): Promise<UblockInfo> {
    this.installPermissionHandler(ses, partition)

    // 1. Full uBlock Origin gets exclusive ownership of session.webRequest.
    //    It already blocks ads/trackers, so the native blocker and the
    //    privacy-header hook step aside until uBlock Origin is disabled.
    if (opts.enableUblockOrigin) {
      this.applyPrivacyHeaders(ses, false)
      this.detachNativeBlocker(ses, partition)
      // Start uBlock Origin without blocking session setup (and shell
      // startup): the gate is armed synchronously inside loadUblock and
      // external http(s) navigations wait on it before their first document.
      void this.loadUblock(ses, partition).catch(() => undefined)
      return this.getUblockInfo(partition)
    }

    // 2. uBlock Origin disabled: remove it, then layer the native blocker and
    //    the live-read privacy header hook.
    await this.unloadUblock(ses, partition)
    this.ublockGate.clear(partition)
    this.applyPrivacyHeaders(ses, true)
    if (opts.enableNativeBlocker) {
      await this.attachNativeBlocker(ses, partition)
    } else {
      this.detachNativeBlocker(ses, partition)
    }
    return this.getUblockInfo(partition)
  }

  /** True when the native fallback blocker is attached to this partition's session. */
  isNativeBlockerAttached(partition: string): boolean {
    return this.attachedSessions.has(partition)
  }

  /**
   * Tears down everything Lenore attached to a session that is being retired
   * (ephemeral Space left, or Space deleted): unloads uBlock Origin, detaches
   * the native blocker, drops the header/permission hooks and forgets the
   * partition so a future session with the same name starts clean.
   */
  async retirePartition(ses: Session, partition: string): Promise<void> {
    try {
      await this.unloadUblock(ses, partition)
    } catch {
      // best effort
    }
    try {
      this.detachNativeBlocker(ses, partition)
    } catch {
      // best effort
    }
    try {
      this.applyPrivacyHeaders(ses, false)
    } catch {
      // best effort
    }
    this.permissionHandlers.delete(partition)
    this.ublockByPartition.delete(partition)
    this.ublockLoading.delete(partition)
    this.ublockGate.clear(partition)
    permissionManager.forgetPartition(partition)
    try {
      ses.setPermissionRequestHandler(null)
      ses.setPermissionCheckHandler(null)
    } catch {
      // session may already be gone
    }
  }
}

export const adblockManager = new AdblockManager()
