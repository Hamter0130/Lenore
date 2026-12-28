// Pure manifest helpers for extension toolbar actions. Kept free of Electron
// imports so the main process, renderer, and unit tests can share them.

export type ExtensionActionKind = 'action' | 'browser_action' | 'none'

/**
 * Which manifest toolbar-action key an extension declares.
 * MV3 `action` wins when both keys are present, matching what Chromium loads.
 */
export function actionKindOf(manifest: unknown): ExtensionActionKind {
  const m = manifest && typeof manifest === 'object' ? (manifest as Record<string, unknown>) : {}
  if (m.action && typeof m.action === 'object') return 'action'
  if (m.browser_action && typeof m.browser_action === 'object') return 'browser_action'
  return 'none'
}

/**
 * Declared permissions / manifest features whose chrome.* API Lenore does not
 * provide to extension workers:
 * - namespaces the MV3 service-worker shim replaces with inert stubs (cookies,
 *   contextMenus, alarms, notifications, webNavigation, declarativeNetRequest,
 *   identity, idle, power, session, topSites);
 * - namespaces Electron does not expose in extension workers at all
 *   (sidePanel, offscreen) and the manifest "commands" shortcuts, which
 *   Lenore does not wire.
 * chrome.webRequest is deliberately NOT listed: Electron exposes it natively
 * and a live probe confirmed its listeners fire for the active Space's
 * session, so flagging it would be inaccurate.
 */
export const LIMITED_EXTENSION_APIS = [
  'cookies',
  'contextMenus',
  'alarms',
  'notifications',
  'webNavigation',
  'declarativeNetRequest',
  'identity',
  'idle',
  'power',
  'session',
  'topSites',
  'sidePanel',
  'offscreen',
  'commands'
] as const

export type LimitedExtensionApi = (typeof LIMITED_EXTENSION_APIS)[number]

/**
 * Which declared permissions / manifest features fall in LIMITED_EXTENSION_APIS,
 * in the canonical order above (stable regardless of manifest key order).
 */
export function limitedApisOf(manifest: unknown): LimitedExtensionApi[] {
  const m = manifest && typeof manifest === 'object' ? (manifest as Record<string, unknown>) : {}
  const permissions = new Set(
    Array.isArray(m.permissions)
      ? m.permissions.filter((p): p is string => typeof p === 'string')
      : []
  )
  const hasCommands = Boolean(
    m.commands && typeof m.commands === 'object' && Object.keys(m.commands as object).length
  )
  const out: LimitedExtensionApi[] = []
  for (const api of LIMITED_EXTENSION_APIS) {
    if (api === 'commands' ? hasCommands : permissions.has(api)) out.push(api)
  }
  return out
}

/**
 * Optional-field form of limitedApisOf: undefined when the extension declares
 * none of the limited APIs, so callers can omit the field entirely.
 */
export function limitedApisProp(manifest: unknown): LimitedExtensionApi[] | undefined {
  const list = limitedApisOf(manifest)
  return list.length ? list : undefined
}

// ---------------------------------------------------------------------------
// Extensions header counts
// ---------------------------------------------------------------------------

export interface ExtensionCountInput {
  /** Switched on in Lenore (enabled !== false on InstalledExtension) */
  enabled: boolean
  /** Actually loaded in the active Space's session (from ExtensionActionInfo) */
  loaded: boolean
}

export interface ExtensionCounts {
  total: number
  enabled: number
  disabled: number
  loaded: number
  notLoaded: number
}

/**
 * Counts installed extensions for the Extensions header. A disabled extension
 * never counts as loaded even if a stale action-info snapshot still says so,
 * and disabled extensions are reported separately as "off" so they stay
 * visible in the label instead of disappearing from the denominator.
 */
export function extensionCounts(rows: readonly ExtensionCountInput[]): ExtensionCounts {
  let enabled = 0
  let loaded = 0
  for (const row of rows) {
    if (!row.enabled) continue
    enabled += 1
    if (row.loaded) loaded += 1
  }
  return {
    total: rows.length,
    enabled,
    disabled: rows.length - enabled,
    loaded,
    notLoaded: enabled - loaded
  }
}

/** Header summary such as "3 loaded · 1 off" (and "N not loaded" when needed). */
export function extensionCountLabel(counts: ExtensionCounts): string {
  const parts = [`${counts.loaded} loaded`]
  if (counts.disabled > 0) parts.push(`${counts.disabled} off`)
  if (counts.notLoaded > 0) parts.push(`${counts.notLoaded} not loaded`)
  return parts.join(' · ')
}

/**
 * Plain-language explanation for each limited API: what an extension loses in
 * Lenore, without jargon like "stubbed" or "not wired".
 */
export const LIMITED_API_DESCRIPTIONS: Record<LimitedExtensionApi, string> = {
  cookies:
    'Reading or setting cookies directly is not available; sites still keep their own sign-ins in Lenore’s cookie jar.',
  contextMenus: 'Right-click menu items added by the extension are not shown.',
  alarms: 'Timed background tasks scheduled by the extension do not fire.',
  notifications: 'System notifications from the extension are not shown.',
  webNavigation: 'Callbacks for page loads and navigations do not fire.',
  declarativeNetRequest:
    'Network request blocking, redirects, and header changes requested by the extension are not applied.',
  identity: 'Google sign-in and account token requests are not available.',
  idle: 'Detecting when the computer is idle or locked is not available.',
  power: 'Battery and power-state information is not available.',
  session: 'Restoring the extension’s tab or window state after a restart is not available.',
  topSites: 'Reading the most-visited sites list is not available.',
  sidePanel: 'The extension’s side panel cannot open because Lenore has no Chrome side panel.',
  offscreen: 'Offscreen documents do not run.',
  commands: 'Keyboard shortcuts declared by the extension are not registered.'
}

/** Plain-language sentence for one limited API, or undefined for an unknown name. */
export function limitedApiDescription(api: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(LIMITED_API_DESCRIPTIONS, api)
    ? LIMITED_API_DESCRIPTIONS[api as LimitedExtensionApi]
    : undefined
}

export interface LimitedApiDetail {
  api: string
  text: string
}

/** Per-API plain-language details, in the given order, skipping unknown names. */
export function describeLimitedApiDetails(list: readonly string[]): LimitedApiDetail[] {
  const out: LimitedApiDetail[] = []
  for (const api of list) {
    const text = limitedApiDescription(api)
    if (text) out.push({ api, text })
  }
  return out
}

/** Concise list for chips/notes, e.g. "cookies, contextMenus". */
export function describeLimitedApis(list: readonly string[]): string {
  return list.join(', ')
}

/**
 * Full plain-language note for a row/icon: names each limited API and explains
 * what will not work, then reassures that the rest of the extension runs.
 * Callers must render it wrapped in the DOM, not title-only or truncated.
 */
export function limitedApisNote(list: readonly string[]): string | undefined {
  if (!list.length) return undefined
  const details = describeLimitedApiDetails(list)
  if (!details.length) {
    return `Limited in Lenore: ${list.join(', ')} ${
      list.length === 1 ? 'is' : 'are'
    } not available, so extension features that rely on ${
      list.length === 1 ? 'it' : 'them'
    } will not work. Everything else runs normally.`
  }
  const body = details.map((item) => `${item.api} — ${item.text}`).join(' ')
  return `Limited in Lenore: ${body} Everything else runs normally.`
}


/**
 * Toolbar-action state an extension reported through chrome.action setters
 * (badge text, badge background, title). Absent until the extension sets
 * something, so extensions that never use these APIs show nothing extra.
 */
export interface ExtensionActionState {
  /** Current badge text (empty string when the extension cleared it). */
  badgeText?: string
  /** CSS color string from setBadgeBackgroundColor (validated before storage). */
  badgeBackgroundColor?: string
  /** Current action title (whitespace normalized for display). */
  title?: string
  /** Host timestamp of the last reported setter call. */
  reportedAt: number
}

/** Restricts badge text to one short line (Chrome badges are tiny pills). */
export function normalizeActionBadgeText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, 24)
}

/** Normalizes an action title into one readable line. */
export function normalizeActionTitle(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/\r\n|\r|\n/g, ' \u00b7 ')
    .replace(/[\t ]+/g, ' ')
    .replace(/(?:\s*\u00b7\s*)+/g, ' \u00b7 ')
    .trim()
    .slice(0, 200)
}

/**
 * Accepts only plain CSS color syntaxes a badge background can safely use
 * (hex, rgb/rgba, hsl/hsla, or a simple named color). Anything else
 * (url(), expressions, var(), ...) is rejected so extension-provided values
 * never become arbitrary CSS.
 */
export function normalizeActionColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const color = value.trim()
  if (!color || color.length > 64) return undefined
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return color
  if (/^rgba?\(\s*[0-9.]+%?\s*,\s*[0-9.]+%?\s*,\s*[0-9.]+%?\s*(?:,\s*[0-9.]+%?\s*)?\)$/i.test(color)) {
    return color
  }
  if (/^hsla?\(\s*[0-9.]+(?:deg)?\s*,\s*[0-9.]+%\s*,\s*[0-9.]+%\s*(?:,\s*[0-9.]+%?\s*)?\)$/i.test(color)) {
    return color
  }
  if (/^[a-z]{3,20}$/i.test(color)) return color
  return undefined
}

/** Picks a readable foreground for a solid badge background. */
export function actionBadgeTextColor(background: string | undefined): string {
  if (!background) return '#ffffff'
  let r: number
  let g: number
  let b: number
  let match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(background)
  if (match) {
    let hex = match[1]
    if (hex.length === 3 || hex.length === 4) {
      hex = hex
        .slice(0, 3)
        .split('')
        .map((c) => c + c)
        .join('')
    }
    r = parseInt(hex.slice(0, 2), 16)
    g = parseInt(hex.slice(2, 4), 16)
    b = parseInt(hex.slice(4, 6), 16)
  } else {
    match = /^rgba?\(\s*([0-9.]+)%?\s*,\s*([0-9.]+)%?\s*,\s*([0-9.]+)%?/i.exec(background)
    if (!match) return '#ffffff'
    const channel = (raw: string, index: number): number => {
      const n = Number(raw)
      return /%/.test(raw) ? (n / 100) * 255 : n
    }
    r = channel(match[1], 1)
    g = channel(match[2], 2)
    b = channel(match[3], 3)
  }
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.62 ? '#0c0c11' : '#ffffff'
}

export interface ActionBadgePresentation {
  text: string
  backgroundColor: string
  color: string
}

/** Badge chip shown for an extension-reported non-empty badge text. */
export function actionBadgeForState(
  state: ExtensionActionState | undefined
): ActionBadgePresentation | null {
  if (!state) return null
  const text = normalizeActionBadgeText(state.badgeText)
  if (!text) return null
  const backgroundColor = normalizeActionColor(state.badgeBackgroundColor) || '#3f3f46'
  return { text, backgroundColor, color: actionBadgeTextColor(backgroundColor) }
}

/** Single-line title an extension reported, or undefined when empty/unset. */
export function actionTitleForState(state: ExtensionActionState | undefined): string | undefined {
  if (!state) return undefined
  const title = normalizeActionTitle(state.title)
  return title || undefined
}
