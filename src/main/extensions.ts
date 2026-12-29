import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { session, type Extension, type Session } from 'electron'
import { getDataDir, storeManager } from './store'
import {
  actionKindOf,
  limitedApisProp,
  normalizeActionBadgeText,
  normalizeActionColor,
  normalizeActionTitle
} from '../shared/extensionAction'
import { permissionPolicyFromManifest } from '../shared/extensionBridgePolicy'
import type {
  ExtensionActionInfo,
  ExtensionActionState,
  InstalledExtension,
  Space,
  UnpackedExtensionRecord
} from '../shared/types'

export type { ExtensionActionInfo }

type ChromeWebStoreModule = typeof import('electron-chrome-web-store')

let chromeWebStoreModule: Promise<ChromeWebStoreModule> | null = null

/**
 * electron-chrome-web-store loads on first use: its module init is only
 * needed once a Space actually loads extensions, not during browser startup.
 */
function chromeWebStore(): Promise<ChromeWebStoreModule> {
  if (!chromeWebStoreModule) {
    chromeWebStoreModule = import('electron-chrome-web-store').catch((err) => {
      chromeWebStoreModule = null
      throw err
    })
  }
  return chromeWebStoreModule
}

const EXTENSION_ID_RE = /^[a-p]{32}$/

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/** True only when the manifest grants the "downloads" permission. */
function downloadsPermissionProp(manifest: unknown): boolean | undefined {
  try {
    return permissionPolicyFromManifest(manifest).permissions.includes('downloads')
      ? true
      : undefined
  } catch {
    return undefined
  }
}

function friendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  if (/readableStream|ERR_INVALID_ARG_TYPE/i.test(message)) {
    return 'Chrome Web Store did not return a download for this extension (Manifest V2 extensions are no longer served).'
  }
  if (/Failed to download extension/i.test(message)) {
    return 'Chrome Web Store did not return a download for this extension.'
  }
  return message
}

class ExtensionManager {
  private loadedPartitions = new Set<string>()
  private loading = new Map<string, Promise<void>>()
  /** Short-lived cache so snapshot broadcasts do not re-read manifests each tick. */
  private listCache: { at: number; value: InstalledExtension[] } | null = null
  private iconCache = new Map<string, string>()
  /**
   * Per-partition, per-extension load failures (key = partition + NUL + id).
   * electron-chrome-web-store's loadAllExtensions swallows per-extension
   * errors, so failures are recorded from an explicit retry/probe and cleared
   * as soon as a later load succeeds. Surfaced via resolveAction().loadError
   * and list()[].loadError.
   */
  private loadErrors = new Map<string, string>()
  /**
   * Toolbar-action state reported by extension workers (badge/title setters),
   * keyed by partition + NUL + id. Kept out of the cached list() rows because
   * the same extension can report different state in each Space's session.
   */
  private actionStates = new Map<string, ExtensionActionState>()

  private loadErrorKey(partition: string, id: string): string {
    return `${partition}\u0000${id}`
  }

  /** Last state an extension's worker reported in this partition, if any. */
  getActionState(partition: string | null | undefined, id: string): ExtensionActionState | undefined {
    if (!partition) return undefined
    return this.actionStates.get(this.loadErrorKey(partition, id))
  }

  /**
   * Stores a toolbar-action state patch reported by a verified worker. Only
   * the three tracked fields are read and each is normalized here. Returns
   * true when the stored state changed (so the caller can broadcast).
   */
  updateActionState(
    partition: string,
    id: string,
    patch: Record<string, unknown>
  ): boolean {
    if (!partition || !EXTENSION_ID_RE.test(id) || !patch || typeof patch !== 'object') return false
    const key = this.loadErrorKey(partition, id)
    const previous = this.actionStates.get(key)
    const next: ExtensionActionState = {
      badgeText: 'badgeText' in patch ? normalizeActionBadgeText(patch.badgeText) : previous?.badgeText,
      badgeBackgroundColor:
        'badgeBackgroundColor' in patch
          ? normalizeActionColor(patch.badgeBackgroundColor)
          : previous?.badgeBackgroundColor,
      title: 'title' in patch ? normalizeActionTitle(patch.title) : previous?.title,
      reportedAt: Date.now()
    }
    const changed =
      !previous ||
      previous.badgeText !== next.badgeText ||
      previous.badgeBackgroundColor !== next.badgeBackgroundColor ||
      previous.title !== next.title
    if (changed) {
      this.actionStates.set(key, next)
      this.invalidateList()
    }
    return changed
  }

  private clearActionStatesForId(id: string): void {
    const suffix = `\u0000${id}`
    let changed = false
    for (const key of [...this.actionStates.keys()]) {
      if (key.endsWith(suffix)) {
        this.actionStates.delete(key)
        changed = true
      }
    }
    if (changed) this.invalidateList()
  }

  private clearActionStatesForPartition(partition: string): void {
    const prefix = `${partition}\u0000`
    let changed = false
    for (const key of [...this.actionStates.keys()]) {
      if (key.startsWith(prefix)) {
        this.actionStates.delete(key)
        changed = true
      }
    }
    if (changed) this.invalidateList()
  }

  private recordLoadError(partition: string, id: string, err: unknown): void {
    this.loadErrors.set(this.loadErrorKey(partition, id), friendlyError(err))
    this.invalidateList()
  }

  private clearLoadError(partition: string, id: string): void {
    const key = this.loadErrorKey(partition, id)
    if (this.loadErrors.delete(key)) this.invalidateList()
  }

  private clearLoadErrorsForId(id: string): void {
    const suffix = `\u0000${id}`
    let changed = false
    for (const key of [...this.loadErrors.keys()]) {
      if (key.endsWith(suffix)) {
        this.loadErrors.delete(key)
        changed = true
      }
    }
    if (changed) this.invalidateList()
  }

  private clearLoadErrorsForPartition(partition: string): void {
    const prefix = `${partition}\u0000`
    let changed = false
    for (const key of [...this.loadErrors.keys()]) {
      if (key.startsWith(prefix)) {
        this.loadErrors.delete(key)
        changed = true
      }
    }
    if (changed) this.invalidateList()
  }

  getLoadError(partition: string | null, id: string): string | undefined {
    if (!partition) return undefined
    return this.loadErrors.get(this.loadErrorKey(partition, id))
  }

  /** Most recently recorded load error for an extension in any Space session. */
  private loadErrorForInstalled(id: string): string | undefined {
    const suffix = `\u0000${id}`
    let found: string | undefined
    for (const [key, message] of this.loadErrors) {
      if (key.endsWith(suffix)) found = message
    }
    return found
  }

  /**
   * loadAllExtensions catches per-extension failures internally, so after it
   * runs, retry every enabled store extension that is still missing from the
   * session: a successful retry clears any previous error, a failing one
   * records Chromium's message for the UI.
   */
  private async probeStoreLoadFailures(
    ses: Session,
    partition: string,
    disabled: ReadonlySet<string>
  ): Promise<void> {
    for (const ext of this.list()) {
      if (ext.unpacked) continue
      if (disabled.has(ext.id) || ext.enabled === false) {
        this.clearLoadError(partition, ext.id)
        continue
      }
      if (ses.getExtension(ext.id)) {
        this.clearLoadError(partition, ext.id)
        continue
      }
      const found = this.findStoreExtensionPath(ext.id)
      if (!found) continue
      try {
        // Extensions never get local file:// access (Chrome-style default).
        await ses.loadExtension(found.path, { allowFileAccess: false })
        this.clearLoadError(partition, ext.id)
      } catch (err) {
        this.recordLoadError(partition, ext.id, err)
        console.warn(`[Extensions] Could not load ${ext.id} in ${partition}:`, err)
      }
    }
  }

  private invalidateList(): void {
    this.listCache = null
  }

  /** Picks the manifest icon (action icon preferred at 48-128px, else largest icon). */
  private resolveIconPath(manifest: Record<string, unknown>): string | undefined {
    const pickFromSizes = (value: unknown): string | undefined => {
      if (typeof value === 'string') return this.resolveManifestPath(value)
      if (!value || typeof value !== 'object') return undefined
      const entries = Object.entries(value as Record<string, unknown>)
        .map(([size, p]) => ({ size: Number(size) || 0, path: this.resolveManifestPath(p) }))
        .filter((e) => Boolean(e.path))
        .sort((a, b) => a.size - b.size)
      if (!entries.length) return undefined
      // Prefer a crisp-but-small icon for sidebar tiles and cards.
      const preferred = entries.filter((e) => e.size <= 128).pop() || entries[entries.length - 1]
      return preferred.path
    }
    const action = (manifest.action || manifest.browser_action || {}) as Record<string, unknown>
    return pickFromSizes(action.default_icon) || pickFromSizes(manifest.icons)
  }

  /** Reads an icon from the extension folder as a data URL (cached per file mtime). */
  private readIconDataUrl(extPath: string, relPath: string | undefined): string | undefined {
    if (!relPath) return undefined
    const full = join(extPath, relPath)
    try {
      const stat = statSync(full)
      if (!stat.isFile() || stat.size > 512 * 1024) return undefined
      const key = `${full}:${stat.mtimeMs}`
      const cached = this.iconCache.get(key)
      if (cached) return cached
      const lower = relPath.toLowerCase()
      const mime = lower.endsWith('.svg')
        ? 'image/svg+xml'
        : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
          ? 'image/jpeg'
          : lower.endsWith('.webp')
            ? 'image/webp'
            : lower.endsWith('.gif')
              ? 'image/gif'
              : 'image/png'
      const dataUrl = `data:${mime};base64,${readFileSync(full).toString('base64')}`
      this.iconCache.set(key, dataUrl)
      return dataUrl
    } catch {
      return undefined
    }
  }

  private readIconFromFolder(extPath: string): string | undefined {
    try {
      const manifest = JSON.parse(readFileSync(join(extPath, 'manifest.json'), 'utf-8')) as Record<
        string,
        unknown
      >
      return this.readIconDataUrl(extPath, this.resolveIconPath(manifest))
    } catch {
      return undefined
    }
  }

  getExtensionsPath(): string {
    const dir = join(getDataDir(), 'Extensions')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    return dir
  }

  /** Resolves a Space to its live partition (ephemeral Spaces use a per-visit session). */
  private partitionResolver: ((space: Space) => string) | null = null

  setPartitionResolver(resolver: (space: Space) => string): void {
    this.partitionResolver = resolver
  }

  /** Drops bookkeeping for a retired partition (ephemeral Space left or Space deleted). */
  forgetPartition(partition: string): void {
    this.loadedPartitions.delete(partition)
    this.loading.delete(partition)
    this.clearLoadErrorsForPartition(partition)
    this.clearActionStatesForPartition(partition)
  }

  private allSpaceSessions(): Array<{ partition: string; ses: Session }> {
    const store = storeManager.get()
    return store.spaces.map((space) => {
      const partition = this.partitionResolver?.(space) ?? space.partition
      return { partition, ses: session.fromPartition(partition) }
    })
  }

  /** Accepts a Chrome Web Store URL or a raw 32-character extension ID. */
  parseExtensionId(input: string): string | null {
    const trimmed = input.trim()
    if (EXTENSION_ID_RE.test(trimmed)) return trimmed
    try {
      const url = new URL(trimmed)
      const match = url.pathname.match(/\/([a-p]{32})(?:\/|$)/)
      if (match) return match[1]
      const queryId = url.searchParams.get('id')
      if (queryId && EXTENSION_ID_RE.test(queryId)) return queryId
    } catch {
      // not a URL
    }
    return null
  }

  private resolveManifestPath(path: unknown): string | undefined {
    if (typeof path !== 'string' || !path.trim()) return undefined
    return path.replace(/^\/+/, '')
  }

  private localize(extPath: string, manifest: Record<string, unknown>, value: unknown): string {
    const raw = String(value || '')
    const msg = raw.match(/^__MSG_(.+)__$/)
    if (msg && typeof manifest.default_locale === 'string') {
      try {
        const messages = JSON.parse(
          readFileSync(
            join(extPath, '_locales', manifest.default_locale, 'messages.json'),
            'utf-8'
          )
        ) as Record<string, { message?: string }>
        const key = Object.keys(messages).find((k) => k.toLowerCase() === msg[1].toLowerCase())
        const localized = key ? messages[key]?.message : undefined
        if (localized) return localized
      } catch {
        // fall through to raw value
      }
    }
    return raw
  }

  /** Locates the newest unpacked version folder (with manifest.json) for a store extension. */
  private findStoreExtensionPath(id: string): { path: string; manifest: Record<string, unknown> } | null {
    const idDir = join(this.getExtensionsPath(), id)
    let best: { path: string; manifest: Record<string, unknown>; mtime: number } | null = null
    try {
      for (const versionEntry of readdirSync(idDir, { withFileTypes: true })) {
        if (!versionEntry.isDirectory()) continue
        const extPath = join(idDir, versionEntry.name)
        const manifestPath = join(extPath, 'manifest.json')
        if (!existsSync(manifestPath)) continue
        try {
          const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>
          const mtime = statSync(manifestPath).mtimeMs
          if (!best || mtime > best.mtime) best = { path: extPath, manifest, mtime }
        } catch {
          // skip corrupt install
        }
      }
    } catch {
      return null
    }
    return best ? { path: best.path, manifest: best.manifest } : null
  }

  /** Returns the folder to load for an extension: unpacked record first, then store folder. */
  private getExtensionPath(id: string): string | null {
    const unpacked = storeManager.get().unpackedExtensions.find((u) => u.id === id)
    if (unpacked && existsSync(unpacked.path)) return unpacked.path
    const storeExt = this.findStoreExtensionPath(id)
    return storeExt ? storeExt.path : null
  }

  /**
   * Reads a file from inside an installed extension package. Used by the
   * chrome.scripting.executeScript `files` bridge; only regular UTF-8 files
   * inside the extension's own folder are readable (absolute paths, `..`
   * segments, symlink escapes outside the root and oversized files are
   * rejected).
   */
  readExtensionFile(id: string, relPath: string, maxBytes = 4 * 1024 * 1024): string | null {
    if (!EXTENSION_ID_RE.test(id)) return null
    if (typeof relPath !== 'string') return null
    const cleaned = relPath.trim().replace(/\\/g, '/')
    if (
      !cleaned ||
      cleaned.includes('\0') ||
      cleaned.startsWith('/') ||
      /^[a-zA-Z]:/.test(cleaned) ||
      cleaned.split('/').some((part) => part === '..')
    ) {
      return null
    }
    const extPath = this.getExtensionPath(id)
    if (!extPath) return null
    try {
      const root = resolve(extPath)
      const full = resolve(root, cleaned)
      if (full !== root && !full.startsWith(root + sep)) return null
      const stat = statSync(full)
      if (!stat.isFile() || stat.size > maxBytes) return null
      return readFileSync(full, 'utf-8')
    } catch {
      return null
    }
  }

  list(): InstalledExtension[] {
    const now = Date.now()
    if (this.listCache && now - this.listCache.at < 1000) return this.listCache.value
    const store = storeManager.get()
    const disabled = new Set(store.settings.disabledExtensions || [])
    const root = this.getExtensionsPath()
    const installed: InstalledExtension[] = []
    const idEntries = (() => {
      try {
        return readdirSync(root, { withFileTypes: true })
      } catch {
        return []
      }
    })()

    for (const idEntry of idEntries) {
      if (!idEntry.isDirectory() || !EXTENSION_ID_RE.test(idEntry.name)) continue
      const found = this.findStoreExtensionPath(idEntry.name)
      if (!found) continue
      const { path: extPath, manifest } = found
      const browserAction = (manifest.browser_action || manifest.action || {}) as Record<
        string,
        unknown
      >
      const optionsUi = (manifest.options_ui || {}) as Record<string, unknown>
      const popup = this.resolveManifestPath(browserAction.default_popup)
      const options = this.resolveManifestPath(optionsUi.page || manifest.options_page)

      installed.push({
        id: idEntry.name,
        name: this.localize(extPath, manifest, manifest.name) || 'Extension',
        version: String(manifest.version || ''),
        description: this.localize(extPath, manifest, manifest.description),
        manifestVersion: Number(manifest.manifest_version || 0),
        popupUrl: popup ? `chrome-extension://${idEntry.name}/${popup}` : undefined,
        optionsUrl: options ? `chrome-extension://${idEntry.name}/${options}` : undefined,
        enabled: !disabled.has(idEntry.name),
        unpacked: false,
        iconUrl: this.readIconDataUrl(extPath, this.resolveIconPath(manifest)),
        actionKind: actionKindOf(manifest),
        limitedApis: limitedApisProp(manifest),
        downloadsPermission: downloadsPermissionProp(manifest),
        loadError: this.loadErrorForInstalled(idEntry.name)
      })
    }

    // Extensions loaded from local folders in developer mode.
    for (const rec of store.unpackedExtensions) {
      if (installed.some((e) => e.id === rec.id)) continue
      // Prefer the manifest currently on disk so an edited popup/options page
      // (e.g. Local Memory's options_ui) is reflected without re-adding the
      // folder; fall back to the stored record when the folder is unreadable.
      let popupPath = rec.popupPath
      let optionsPath = rec.optionsPath
      let unpackedActionKind: InstalledExtension['actionKind']
      let unpackedLimitedApis: InstalledExtension['limitedApis']
      let unpackedDownloadsPermission: InstalledExtension['downloadsPermission']
      try {
        const diskManifest = asRecord(
          JSON.parse(readFileSync(join(rec.path, 'manifest.json'), 'utf-8'))
        )
        const diskAction = asRecord(diskManifest.browser_action || diskManifest.action)
        const diskOptionsUi = asRecord(diskManifest.options_ui)
        popupPath = this.resolveManifestPath(diskAction.default_popup)
        optionsPath = this.resolveManifestPath(diskOptionsUi.page || diskManifest.options_page)
        unpackedActionKind = actionKindOf(diskManifest)
        unpackedLimitedApis = limitedApisProp(diskManifest)
        unpackedDownloadsPermission = downloadsPermissionProp(diskManifest)
      } catch {
        // Folder missing or manifest unreadable: keep the stored paths.
      }
      installed.push({
        id: rec.id,
        name: rec.name || 'Unpacked Extension',
        version: rec.version,
        description: rec.description,
        manifestVersion: rec.manifestVersion,
        popupUrl: popupPath ? `chrome-extension://${rec.id}/${popupPath}` : undefined,
        optionsUrl: optionsPath ? `chrome-extension://${rec.id}/${optionsPath}` : undefined,
        enabled: !disabled.has(rec.id),
        unpacked: true,
        iconUrl: this.readIconFromFolder(rec.path),
        actionKind: unpackedActionKind,
        limitedApis: unpackedLimitedApis,
        downloadsPermission: unpackedDownloadsPermission,
        loadError: this.loadErrorForInstalled(rec.id)
      })
    }

    installed.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    this.listCache = { at: Date.now(), value: installed }
    return installed
  }

  get(id: string): InstalledExtension | undefined {
    return this.list().find((ext) => ext.id === id)
  }

  /**
   * Installed extensions decorated with the action state reported in one
   * Space's partition. Falls back to the plain list when no partition is given.
   */
  listForPartition(partition: string | null | undefined): InstalledExtension[] {
    const list = this.list()
    if (!partition) return list
    const loadedIds = new Set<string>()
    try {
      const live = session.fromPartition(partition).extensions?.getAllExtensions?.() || []
      for (const ext of live) {
        if (ext && typeof ext.id === 'string') loadedIds.add(ext.id)
      }
    } catch {
      // session without extensions support: treat everything as not loaded
    }
    return list.map((ext) => {
      const actionState = this.getActionState(partition, ext.id)
      const loadedInSession = loadedIds.has(ext.id)
      return {
        ...ext,
        loadedInSession,
        ...(actionState ? { actionState } : {})
      }
    })
  }

  /**
   * Reads what a sidebar/toolbar action should open for an extension in the
   * session of the given Space partition. The live Chrome extension object is
   * authoritative (it is the manifest Chromium actually loaded); the copy on
   * disk is only a fallback so a failed/unloaded extension still reports its
   * popup/options URLs and an honest reason.
   */
  resolveAction(
    id: string,
    partition: string | null,
    ephemeral = false
  ): ExtensionActionInfo | null {
    if (!EXTENSION_ID_RE.test(id)) return null
    const ext = this.get(id)
    let live: Extension | null = null
    if (partition) {
      try {
        live = session.fromPartition(partition).extensions?.getExtension(id) ?? null
      } catch {
        live = null
      }
    }
    if (!ext && !live) return null

    const disabled = (storeManager.get().settings.disabledExtensions || []).includes(id)
    const extPath = this.getExtensionPath(id)
    let diskManifest: Record<string, unknown> | null = null
    if (extPath) {
      try {
        diskManifest = asRecord(JSON.parse(readFileSync(join(extPath, 'manifest.json'), 'utf-8')))
      } catch {
        diskManifest = null
      }
    }
    const liveManifest = asRecord(live?.manifest)
    const manifestSource: Record<string, unknown> = Object.keys(liveManifest).length
      ? liveManifest
      : diskManifest || {}
    const actionKind: ExtensionActionInfo['actionKind'] = actionKindOf(manifestSource)
    const action = asRecord(
      actionKind === 'action' ? manifestSource.action : manifestSource.browser_action
    )
    const optionsUi = asRecord(manifestSource.options_ui)
    const popupPath = this.resolveManifestPath(action.default_popup)
    const optionsPath = this.resolveManifestPath(optionsUi.page || manifestSource.options_page)
    const popupUrl = popupPath ? `chrome-extension://${id}/${popupPath}` : undefined
    const optionsUrl = optionsPath ? `chrome-extension://${id}/${optionsPath}` : undefined
    const loadedInSession = Boolean(live)
    const name =
      (typeof live?.name === 'string' && live.name) ||
      ext?.name ||
      this.localize(extPath || '', manifestSource, manifestSource.name) ||
      'Extension'
    const actionTitle = this.localize(extPath || '', manifestSource, action.default_title) || undefined

    // What clicking the icon does, in order: open default_popup; otherwise
    // dispatch chrome.action.onClicked into the extension's own worker (an
    // action with no popup is a click-handler action); if no handler acks, fall
    // back to the declared options page. A loaded no-popup action is therefore
    // perfectly runnable: issue is only set when nothing can run here
    // (turned off, not loaded, or no toolbar action declared at all).
    let issue: string | undefined
    const hasPageAction = Boolean(
      manifestSource.page_action && typeof manifestSource.page_action === 'object'
    )
    if (disabled) {
      issue = 'This extension is turned off.'
    } else if (!live) {
      issue =
        'This extension is not loaded in this Space’s session, so its pages cannot open here. Try reopening the Space or check Settings › Extensions.'
    } else if (popupUrl) {
      issue = undefined
    } else if (actionKind !== 'none') {
      // No popup, but clicking is meaningful: the host dispatches the toolbar
      // click handler. An options page, when declared, is only the fallback
      // after the handler does not ack, so this is not a problem to flag.
      issue = undefined
    } else if (hasPageAction) {
      issue = optionsUrl
        ? 'This extension uses page_action only, so clicking its icon cannot run it here. Use the options button to open its options page.'
        : 'This extension uses page_action only, so clicking its icon cannot run it here. It has no options page either.'
    } else if (optionsUrl) {
      issue = 'This extension declares no toolbar action; use the options button to open its options page.'
    } else {
      issue = 'This extension declares no toolbar action, popup, or options page.'
    }

    return {
      id,
      name,
      version: String(live?.version || ext?.version || manifestSource.version || ''),
      description: ext?.description || this.localize(extPath || '', manifestSource, manifestSource.description),
      manifestVersion: Number(manifestSource.manifest_version || ext?.manifestVersion || 0),
      iconUrl: ext?.iconUrl,
      enabled: !disabled,
      unpacked: Boolean(ext?.unpacked ?? !this.findStoreExtensionPath(id)),
      loadedInSession,
      popupUrl,
      optionsUrl,
      actionKind,
      actionTitle,
      limitedApis: limitedApisProp(manifestSource),
      downloadsPermission: downloadsPermissionProp(manifestSource),
      issue,
      ephemeral: ephemeral || undefined,
      loadError: this.getLoadError(partition, id),
      actionState: this.getActionState(partition, id)
    }
  }

  /**
   * The Chrome Web Store page installs extensions straight into the session
   * that is viewing the store. Pick those up in every other Space session that
   * is already running (idle Spaces load them from disk when first opened).
   */
  async syncAcrossSessions(): Promise<void> {
    const store = storeManager.get()
    const root = this.getExtensionsPath()
    const disabled = new Set(store.settings.disabledExtensions || [])
    for (const { partition, ses } of this.allSpaceSessions()) {
      if (!this.loadedPartitions.has(partition)) continue
      try {
        await (await chromeWebStore()).loadAllExtensions(ses, root, { allowUnpacked: false })
        await this.probeStoreLoadFailures(ses, partition, disabled)
        for (const rec of store.unpackedExtensions) {
          if (disabled.has(rec.id) || ses.getExtension(rec.id)) continue
          if (!existsSync(join(rec.path, 'manifest.json'))) continue
          try {
            // Extensions never get local file:// access (Chrome-style default).
            await ses.loadExtension(rec.path, { allowFileAccess: false })
            this.clearLoadError(partition, rec.id)
          } catch (err) {
            this.recordLoadError(partition, rec.id, err)
            console.warn(`[Extensions] Could not sync unpacked extension ${rec.name}:`, err)
          }
        }
        await this.removeDisabledFromSession(ses)
      } catch (err) {
        console.warn(`[Extensions] Could not sync extensions in ${partition}:`, err)
      }
    }
    this.invalidateList()
  }

  private async removeDisabledFromSession(ses: Session): Promise<void> {
    const disabled = storeManager.get().settings.disabledExtensions || []
    for (const id of disabled) {
      if (!EXTENSION_ID_RE.test(id)) continue
      try {
        if (ses.getExtension(id)) ses.removeExtension(id)
      } catch (err) {
        console.warn(`[Extensions] Could not switch off ${id}:`, err)
      }
    }
  }

  /** Loads all unpacked store extensions from disk into a Space session (once). */
  async loadForSession(ses: Session, partition: string): Promise<void> {
    if (this.loadedPartitions.has(partition)) return
    const inFlight = this.loading.get(partition)
    if (inFlight) return inFlight

    const task = (async () => {
      try {
        // Register the Chrome Web Store helper preload + IPC for this Space so
        // the "Add to Chrome" button on chromewebstore.google.com works.
        try {
          await (await chromeWebStore()).installChromeWebStore({
            session: ses,
            extensionsPath: this.getExtensionsPath(),
            loadExtensions: false,
            autoUpdate: false
          })
        } catch (err) {
          console.warn(`[Extensions] Could not enable Chrome Web Store in ${partition}:`, err)
        }
        await (await chromeWebStore()).loadAllExtensions(ses, this.getExtensionsPath(), { allowUnpacked: false })
        const disabled = new Set<string>(storeManager.get().settings.disabledExtensions || [])
        await this.probeStoreLoadFailures(ses, partition, disabled)
        this.loadedPartitions.add(partition)
        await this.removeDisabledFromSession(ses)
        // Developer-mode unpacked folders are re-loaded from disk on every launch.
        for (const rec of storeManager.get().unpackedExtensions) {
          if (disabled.has(rec.id) || ses.getExtension(rec.id)) continue
          if (!existsSync(join(rec.path, 'manifest.json'))) continue
          try {
            // Extensions never get local file:// access (Chrome-style default).
            await ses.loadExtension(rec.path, { allowFileAccess: false })
            this.clearLoadError(partition, rec.id)
          } catch (err) {
            this.recordLoadError(partition, rec.id, err)
            console.warn(`[Extensions] Could not load unpacked extension ${rec.name}:`, err)
          }
        }
        await this.removeDisabledFromSession(ses)
      } catch (err) {
        console.warn(`[Extensions] Could not load store extensions in ${partition}:`, err)
      }
    })().finally(() => {
      this.loading.delete(partition)
    })

    this.loading.set(partition, task)
    return task
  }

  private chromeStoreCrxUrl(id: string): string {
    const url = new URL('https://clients2.google.com/service/update2/crx')
    url.searchParams.append('response', 'redirect')
    url.searchParams.append('acceptformat', 'crx2,crx3')
    const x = new URLSearchParams()
    x.append('id', id)
    x.append('uc', '')
    url.searchParams.append('x', x.toString())
    url.searchParams.append('prodversion', process.versions.chrome || '131.0.0.0')
    return url.toString()
  }

  /**
   * The store's update endpoint answers 302 (to the .crx) when an extension is
   * downloadable, and 204 when it is not (e.g. Manifest V2 extensions, which
   * Google no longer serves). electron-chrome-web-store treats 204 as success
   * and then crashes reading an empty body, so preflight it here.
   */
  private async preflightStoreDownload(id: string): Promise<void> {
    let response: Response
    try {
      response = await fetch(this.chromeStoreCrxUrl(id), { redirect: 'manual' })
    } catch {
      throw new Error('Could not reach the Chrome Web Store. Check your internet connection.')
    }
    if (response.status === 204) {
      throw new Error(
        'Chrome Web Store is not offering this extension for download. Manifest V2 extensions (such as uBlock Origin) are no longer served by Google — uBlock Origin is already bundled with Lenore.'
      )
    }
    const location = response.headers.get('location') || ''
    if (response.status < 300 || response.status >= 400 || !location) {
      if (response.status === 400 || response.status === 404) {
        throw new Error('Extension not found on the Chrome Web Store.')
      }
      throw new Error(`Chrome Web Store download failed (HTTP ${response.status}).`)
    }
    try {
      await response.body?.cancel()
    } catch {
      // ignore
    }
  }

  private async loadIntoAllSessions(id: string): Promise<InstalledExtension | undefined> {
    const extensionsPath = this.getExtensionsPath()
    const sessions = this.allSpaceSessions()
    let firstError: unknown = null

    for (let i = 0; i < sessions.length; i++) {
      const { partition, ses } = sessions[i]
      try {
        await (await chromeWebStore()).installExtension(id, {
          session: ses,
          extensionsPath,
          // Extensions never get local file:// access (Chrome-style default).
          loadExtensionOptions: { allowFileAccess: false }
        })
        // Do not mark the partition as fully initialised here: loadForSession
        // still needs to register the Web Store preload and unpacked extensions
        // the first time the user actually opens that Space.
      } catch (err) {
        if (i === 0) {
          firstError = err
          break
        }
        console.warn(`[Extensions] Could not load ${id} in ${partition}:`, err)
      }
    }

    if (firstError) {
      if (!this.get(id)) throw new Error(friendlyError(firstError))
      console.warn(`[Extensions] Skipped initial load of ${id}:`, firstError)
    }
    return this.get(id)
  }

  async installFromStore(input: string): Promise<{
    extension: InstalledExtension
    extensions: InstalledExtension[]
  }> {
    const id = this.parseExtensionId(input)
    if (!id) {
      throw new Error('Enter a Chrome Web Store link or a 32-character extension ID.')
    }

    if (!this.get(id)) {
      await this.preflightStoreDownload(id)
    }

    const extension = await this.loadIntoAllSessions(id)
    if (!extension) {
      throw new Error('Extension was installed but its manifest could not be read.')
    }

    // Installing switches a previously disabled extension back on.
    const store = storeManager.get()
    if (store.settings.disabledExtensions.includes(id)) {
      store.settings.disabledExtensions = store.settings.disabledExtensions.filter((x) => x !== id)
      storeManager.scheduleSave()
    }
    this.invalidateList()

    return { extension: this.get(id) || extension, extensions: this.list() }
  }

  /**
   * Persists the disabled set BEFORE any session is mutated, so an
   * interruption can never leave disk state ahead of (or behind) the live
   * sessions. `ensureSpaceSession` reconciles against this set on every call.
   */
  private persistDisabledExtensions(disabled: ReadonlySet<string>): void {
    storeManager.get().settings.disabledExtensions = Array.from(disabled)
    storeManager.scheduleSave()
  }

  /** Reconciles one session's live extensions against the persisted disabled set. */
  async reconcileDisabled(ses: Session): Promise<void> {
    await this.removeDisabledFromSession(ses)
  }

  /** Switches an installed extension on or off across every Space session. */
  async setEnabled(id: string, enabled: boolean): Promise<InstalledExtension[]> {
    if (!EXTENSION_ID_RE.test(id)) throw new Error('Invalid extension ID.')
    const ext = this.get(id)
    if (!ext) throw new Error('Extension is not installed.')
    const store = storeManager.get()
    const disabled = new Set(store.settings.disabledExtensions || [])
    if (enabled) disabled.delete(id)
    else disabled.add(id)
    // Persist first: if the process dies mid-mutation, the next session
    // reconcile (run on every ensureSpaceSession) still converges.
    this.persistDisabledExtensions(disabled)

    let firstError: unknown = null
    for (const { partition, ses } of this.allSpaceSessions()) {
      try {
        if (!enabled) {
          if (ses.getExtension(id)) ses.removeExtension(id)
          this.clearLoadError(partition, id)
        } else {
          if (!ses.getExtension(id)) {
            const extPath = this.getExtensionPath(id)
            if (!extPath) throw new Error('Extension files are missing from disk.')
            // Extensions never get local file:// access (Chrome-style default).
            await ses.loadExtension(extPath, { allowFileAccess: false })
          }
          this.clearLoadError(partition, id)
        }
      } catch (err) {
        if (!firstError) firstError = err
        if (enabled) this.recordLoadError(partition, id, err)
        console.warn(`[Extensions] Could not ${enabled ? 'enable' : 'disable'} ${id}:`, err)
      }
    }
    if (!enabled) this.clearActionStatesForId(id)
    this.invalidateList()
    if (enabled && firstError) throw new Error(friendlyError(firstError))
    return this.list()
  }

  /** Developer mode: loads an unpacked extension folder into every Space and remembers it. */
  async loadUnpacked(dir: string): Promise<InstalledExtension> {
    const manifestPath = join(dir, 'manifest.json')
    if (!existsSync(manifestPath)) {
      throw new Error('That folder does not contain a manifest.json file.')
    }
    let manifest: Record<string, unknown>
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>
    } catch {
      throw new Error('manifest.json could not be read. Check that it is valid JSON.')
    }

    const sessions = this.allSpaceSessions()
    let loaded: Extension | null = null
    let firstError: unknown = null
    const failures: Array<{ partition: string; err: unknown }> = []
    for (const { partition, ses } of sessions) {
      try {
        // Unpacked folders are arbitrary user paths; they get no file:// access.
        loaded = await ses.loadExtension(dir, { allowFileAccess: false })
        this.clearLoadError(partition, loaded.id)
      } catch (err) {
        failures.push({ partition, err })
        if (!firstError) firstError = err
        console.warn('[Extensions] Could not load unpacked folder in a session:', err)
      }
    }
    if (!loaded) {
      throw new Error(friendlyError(firstError || new Error('Could not load the extension folder.')))
    }
    for (const failure of failures) {
      this.recordLoadError(failure.partition, loaded.id, failure.err)
    }

    const loadedManifest = (loaded.manifest || manifest) as Record<string, unknown>
    const browserAction = (loadedManifest.browser_action || loadedManifest.action || {}) as Record<
      string,
      unknown
    >
    const optionsUi = (loadedManifest.options_ui || {}) as Record<string, unknown>
    const record: UnpackedExtensionRecord = {
      id: loaded.id,
      path: dir,
      name: this.localize(dir, loadedManifest, loadedManifest.name) || loaded.name || 'Unpacked Extension',
      version: String(loaded.version || loadedManifest.version || ''),
      description: this.localize(dir, loadedManifest, loadedManifest.description),
      manifestVersion: Number(loadedManifest.manifest_version || 0),
      popupPath: this.resolveManifestPath(browserAction.default_popup),
      optionsPath: this.resolveManifestPath(optionsUi.page || loadedManifest.options_page)
    }

    const store = storeManager.get()
    store.unpackedExtensions = [
      record,
      ...store.unpackedExtensions.filter((u) => u.id !== record.id)
    ]
    // Loading a folder explicitly means it should be switched on.
    store.settings.disabledExtensions = (store.settings.disabledExtensions || []).filter(
      (x) => x !== record.id
    )
    storeManager.scheduleSave()
    this.invalidateList()

    return this.get(record.id) || {
      id: record.id,
      name: record.name,
      version: record.version,
      description: record.description,
      manifestVersion: record.manifestVersion,
      popupUrl: record.popupPath ? `chrome-extension://${record.id}/${record.popupPath}` : undefined,
      optionsUrl: record.optionsPath
        ? `chrome-extension://${record.id}/${record.optionsPath}`
        : undefined,
      enabled: true,
      unpacked: true,
      actionKind: actionKindOf(loadedManifest),
      limitedApis: limitedApisProp(loadedManifest),
      downloadsPermission: downloadsPermissionProp(loadedManifest)
    }
  }

  async uninstall(id: string): Promise<InstalledExtension[]> {
    if (!EXTENSION_ID_RE.test(id)) throw new Error('Invalid extension ID.')
    const extensionsPath = this.getExtensionsPath()
    const store = storeManager.get()
    const unpacked = store.unpackedExtensions.find((u) => u.id === id)

    if (unpacked) {
      for (const { ses } of this.allSpaceSessions()) {
        try {
          if (ses.getExtension(id)) ses.removeExtension(id)
        } catch (err) {
          console.warn(`[Extensions] Could not remove ${id}:`, err)
        }
      }
      store.unpackedExtensions = store.unpackedExtensions.filter((u) => u.id !== id)
    } else {
      for (const { partition, ses } of this.allSpaceSessions()) {
        try {
          await (await chromeWebStore()).uninstallExtension(id, { session: ses, extensionsPath })
          this.loadedPartitions.add(partition)
        } catch (err) {
          console.warn(`[Extensions] Could not remove ${id} from ${partition}:`, err)
        }
      }
    }
    store.settings.disabledExtensions = (store.settings.disabledExtensions || []).filter(
      (x) => x !== id
    )
    // A removed extension cannot stay pinned to any Space's top bar/sidebar.
    store.settings.pinnedExtensions = (store.settings.pinnedExtensions || []).filter(
      (x) => x !== id
    )
    for (const space of store.spaces) {
      if (Array.isArray(space.pinnedExtensionIds)) {
        space.pinnedExtensionIds = space.pinnedExtensionIds.filter((x) => x !== id)
      }
    }
    storeManager.scheduleSave()
    this.clearLoadErrorsForId(id)
    this.clearActionStatesForId(id)
    this.invalidateList()
    return this.list()
  }
}

export const extensionManager = new ExtensionManager()
