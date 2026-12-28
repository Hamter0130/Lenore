// Shared contract for password-manager autofill (phase 6). Pure types and
// helpers only so main, both preloads, the overlay renderer and unit tests can
// import them without Electron.

export const VAULT_OVERLAY_PARTITION = 'lenore-vault-overlay'

export const VAULT_OVERLAY_CLICK_GUARD_MS = 500
export const VAULT_CAPTURE_PENDING_MS = 10_000
export const VAULT_CAPTURE_HARD_MS = 60_000
export const VAULT_PENDING_FILL_MS = 2_000
export const VAULT_CAPTURE_COALESCE_MS = 150
export const VAULT_FORM_GONE_MS = 500
export const VAULT_UNLOCK_PENDING_MS = 5 * 60_000
export const VAULT_NOTICE_MS = 2600
export const VAULT_FOCUS_ACTIVATION_FALLBACK_MS = 5_000
export const VAULT_NEVER_SAVE_MAX = 200

export const VAULT_PAGE_FIELD_CHANNEL = 'lenore-page:field'
export const VAULT_PAGE_LOGIN_CAPTURE_CHANNEL = 'lenore-page:login-capture'
export const VAULT_PAGE_LOGIN_STATE_CHANNEL = 'lenore-page:login-state'
export const VAULT_PAGE_SUGGEST_DISMISS_CHANNEL = 'lenore-page:suggest-dismiss'
export const VAULT_PAGE_SUGGEST_STATE_CHANNEL = 'lenore:page-suggest-state'
export const VAULT_OVERLAY_CHOOSE_CHANNEL = 'vault-overlay:choose'
export const VAULT_OVERLAY_UNLOCK_CHANNEL = 'vault-overlay:unlock'
export const VAULT_OVERLAY_PROMPT_RESPONSE_CHANNEL = 'vault-overlay:prompt-response'
export const VAULT_OVERLAY_DISMISS_CHANNEL = 'vault-overlay:dismiss'
export const VAULT_OVERLAY_STATE_CHANNEL = 'vault-overlay:state'
export const VAULT_PAGE_FILL_CHANNEL = 'lenore:page-fill'

/** DOM CustomEvent names used between the overlay preload and its own document. */
export const VAULT_OVERLAY_STATE_EVENT = 'lenore:vault-overlay-state'
export const VAULT_OVERLAY_INTENT_EVENT = 'lenore:vault-overlay-intent'

export const VAULT_PAGE_INBOUND_CHANNELS = [
  VAULT_PAGE_FIELD_CHANNEL,
  VAULT_PAGE_LOGIN_CAPTURE_CHANNEL,
  VAULT_PAGE_LOGIN_STATE_CHANNEL,
  VAULT_PAGE_SUGGEST_DISMISS_CHANNEL
] as const

export const VAULT_OVERLAY_INBOUND_CHANNELS = [
  VAULT_OVERLAY_CHOOSE_CHANNEL,
  VAULT_OVERLAY_UNLOCK_CHANNEL,
  VAULT_OVERLAY_PROMPT_RESPONSE_CHANNEL,
  VAULT_OVERLAY_DISMISS_CHANNEL
] as const

export type VaultFieldKind = 'username' | 'password'

export interface VaultFieldRect {
  x: number
  y: number
  width: number
  height: number
}

export type VaultPageFieldMessage =
  | { action: 'focus' | 'blur' | 'dismiss'; kind: VaultFieldKind; fieldToken: string }
  | { action: 'rect'; kind: VaultFieldKind; fieldToken: string; rect: VaultFieldRect }
  | { action: 'move'; kind: VaultFieldKind; fieldToken: string; delta: -1 | 1 }
  | { action: 'accept'; kind: VaultFieldKind; fieldToken: string }

/** Main -> page hint: whether the suggestion list is currently open for this tab. */
export interface VaultPageSuggestState {
  open: boolean
}

export interface VaultPageLoginCapture {
  username: string
  password: string
  fieldToken: string
  formToken: string
}

export interface VaultPageLoginState {
  formToken: string
  state: 'form-gone'
}

export type VaultPageSuggestDismissReason = 'scroll' | 'resize' | 'blur'

export interface VaultPageSuggestDismiss {
  reason: VaultPageSuggestDismissReason
}

export interface VaultOverlayChoose {
  sessionId: string
  key: string
}

export interface VaultOverlayUnlock {
  sessionId: string
}

export type VaultPromptChoice = 'save' | 'update' | 'not-now' | 'never' | 'dismiss'

export interface VaultOverlayPromptResponse {
  promptId: string
  choice: VaultPromptChoice
}

export interface VaultOverlayDismiss {
  sessionId?: string
}

export interface VaultOverlayItem {
  key: string
  username: string
}

export interface VaultOverlayBaseState {
  /** Monotonic per-window revision; every show/move re-sends state and re-arms the click guard. */
  revision: number
  /** Click guard duration from this state arriving (rows/buttons ignore clicks). */
  guardMs: number
}

export type VaultOverlayState =
  | ({ mode: 'hidden' } & Partial<VaultOverlayBaseState>)
  | ({
      mode: 'locked'
      sessionId: string
      origin: string
      host: string
    } & VaultOverlayBaseState)
  | ({
      mode: 'suggestions'
      sessionId: string
      origin: string
      host: string
      items: VaultOverlayItem[]
      selectedIndex: number
    } & VaultOverlayBaseState)
  | ({
      mode: 'prompt'
      promptId: string
      kind: 'save' | 'update'
      origin: string
      host: string
      username: string
    } & VaultOverlayBaseState)
  | ({
      mode: 'notice'
      text: string
      origin?: string
      host?: string
      durationMs: number
    } & VaultOverlayBaseState)

export interface VaultPageFillMessage {
  origin: string
  username: string
  password: string
  fillId: string
  fieldToken: string
}

export type VaultOverlayShowMode = 'locked' | 'suggestions' | 'prompt' | 'notice'

export interface OverlayRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Canonical HTTPS origin (scheme + punycode-normalized host + port), or null
 * for anything that is not a plain https:// URL without embedded credentials.
 */
export function canonicalHttpsOrigin(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 4096) return null
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return null
    if (parsed.username !== '' || parsed.password !== '') return null
    if (!parsed.hostname) return null
    return parsed.origin
  } catch {
    return null
  }
}

export function isHttpsUrl(rawUrl: unknown): boolean {
  return canonicalHttpsOrigin(rawUrl) !== null
}

/** Host (including a non-default port) for a canonical origin. */
export function hostFromOrigin(origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return ''
  }
}

/** Pathname + query for a URL; used to tell SPA path/query changes from hash-only changes. */
export function pathAndQueryOf(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return null
  try {
    const parsed = new URL(rawUrl)
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return null
  }
}

/**
 * Never-save list normalization: keep only canonical HTTPS origins, drop
 * duplicates and anything malformed. Order is oldest -> newest. Corrupt input
 * becomes an empty list rather than blocking vault operation.
 */
export function normalizeNeverSaveOrigins(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of input) {
    const origin = canonicalHttpsOrigin(item)
    if (!origin || seen.has(origin)) continue
    seen.add(origin)
    out.push(origin)
  }
  return out.length > VAULT_NEVER_SAVE_MAX ? out.slice(-VAULT_NEVER_SAVE_MAX) : out
}

/** Add one origin once; when over cap the oldest entries are dropped. */
export function addNeverSaveOrigin(
  input: unknown,
  originInput: unknown,
  cap = VAULT_NEVER_SAVE_MAX
): string[] {
  const list = normalizeNeverSaveOrigins(input)
  const origin = canonicalHttpsOrigin(originInput)
  if (!origin) return cap === VAULT_NEVER_SAVE_MAX ? list : list.slice(-cap)
  if (list.includes(origin)) return list
  list.push(origin)
  const limit = Math.max(1, Math.floor(cap))
  return list.length > limit ? list.slice(-limit) : list
}

export function removeNeverSaveOrigin(input: unknown, originInput: unknown): string[] {
  const list = normalizeNeverSaveOrigins(input)
  const origin = canonicalHttpsOrigin(originInput)
  if (!origin) return list
  return list.filter((item) => item !== origin)
}

export function isOriginNeverSaved(input: unknown, origin: string): boolean {
  return normalizeNeverSaveOrigins(input).includes(origin)
}

/** Field viewport rect in the main window's screen/DIP coordinates. */
export function fieldToScreenRect(
  field: VaultFieldRect,
  pageContent: OverlayRect,
  zoomFactor: number
): OverlayRect {
  const zoom = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1
  return {
    x: pageContent.x + field.x * zoom,
    y: pageContent.y + field.y * zoom,
    width: Math.max(0, field.width * zoom),
    height: Math.max(0, field.height * zoom)
  }
}

/**
 * Clamp an overlay below/above its anchor hint to the active tab's page
 * content rect (never over browser chrome, the auth window or outside the
 * main window). The anchor is only a hint; the content rect wins.
 */
export function computeSuggestionOverlayBounds(options: {
  anchor: OverlayRect | null | undefined
  content: OverlayRect
  width: number
  height: number
  gap?: number
  margin?: number
}): OverlayRect {
  const gap = options.gap ?? 4
  const margin = Math.max(0, options.margin ?? 0)
  const content = options.content
  const availableWidth = Math.max(1, content.width - margin * 2)
  const availableHeight = Math.max(1, content.height - margin * 2)
  const width = Math.min(Math.max(1, Math.round(options.width)), availableWidth)
  const height = Math.min(Math.max(1, Math.round(options.height)), availableHeight)
  const minX = Math.round(content.x + margin)
  const minY = Math.round(content.y + margin)
  const maxX = Math.max(minX, Math.round(content.x + content.width - margin - width))
  const maxY = Math.max(minY, Math.round(content.y + content.height - margin - height))
  const clampX = (value: number): number => Math.max(minX, Math.min(maxX, Math.round(value)))
  const clampY = (value: number): number => Math.max(minY, Math.min(maxY, Math.round(value)))

  const anchor = options.anchor
  if (!anchor) return { x: minX, y: minY, width, height }
  const x = clampX(anchor.x)
  const below = anchor.y + anchor.height + gap
  const above = anchor.y - height - gap
  const contentBottom = content.y + content.height - margin
  const contentTop = content.y + margin
  let y: number
  if (below + height <= contentBottom) y = below
  else if (above >= contentTop) y = above
  else y = below
  return { x, y: clampY(y), width, height }
}

/** Prompt/notice position: main-anchored inside the page content's top-right corner. */
export function computeContentOverlayBounds(options: {
  content: OverlayRect
  width: number
  height: number
  margin?: number
}): OverlayRect {
  const margin = Math.max(0, options.margin ?? 12)
  const content = options.content
  const availableWidth = Math.max(1, content.width - margin * 2)
  const availableHeight = Math.max(1, content.height - margin * 2)
  const width = Math.min(Math.max(1, Math.round(options.width)), availableWidth)
  const height = Math.min(Math.max(1, Math.round(options.height)), availableHeight)
  const minX = Math.round(content.x + margin)
  const minY = Math.round(content.y + margin)
  const maxX = Math.max(minX, Math.round(content.x + content.width - margin - width))
  const maxY = Math.max(minY, Math.round(content.y + content.height - margin - height))
  return {
    x: Math.max(minX, Math.min(maxX, Math.round(content.x + content.width - margin - width))),
    y: Math.max(minY, Math.min(maxY, minY)),
    width,
    height
  }
}

export function overlaySizeForState(
  state: VaultOverlayState
): { width: number; height: number } {
  switch (state.mode) {
    case 'suggestions': {
      const rows = Math.max(1, Math.min(state.items.length, 8))
      return { width: 300, height: Math.min(380, 54 + rows * 40) }
    }
    case 'locked':
      return { width: 320, height: 132 }
    case 'prompt':
      // 2px border + 10px top/bottom padding + tallest skin content (journal
      // 59px meta + 5px gap + 30px actions = 94px); shorter default content
      // is vertically centred so top and bottom padding stay balanced.
      return { width: 348, height: 116 }
    case 'notice':
      return { width: 320, height: 68 }
    case 'hidden':
    default:
      return { width: 0, height: 0 }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isBoundedToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
}

export function isValidFieldRect(value: unknown): value is VaultFieldRect {
  if (!isRecord(value)) return false
  const { x, y, width, height } = value
  for (const n of [x, y, width, height]) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return false
  }
  const rect = value as unknown as VaultFieldRect
  if (Math.abs(rect.x) > 100_000 || Math.abs(rect.y) > 100_000) return false
  return rect.width >= 0 && rect.height >= 0 && rect.width <= 10_000 && rect.height <= 10_000
}

export function parsePageFieldMessage(
  value: unknown
): { ok: true; message: VaultPageFieldMessage } | { ok: false } {
  if (!isRecord(value)) return { ok: false }
  const action = value.action
  if (
    action !== 'focus' &&
    action !== 'blur' &&
    action !== 'rect' &&
    action !== 'dismiss' &&
    action !== 'move' &&
    action !== 'accept'
  ) {
    return { ok: false }
  }
  if (value.kind !== 'username' && value.kind !== 'password') return { ok: false }
  if (!isBoundedToken(value.fieldToken)) return { ok: false }
  if (action === 'rect') {
    if (!isValidFieldRect(value.rect)) return { ok: false }
    return {
      ok: true,
      message: {
        action,
        kind: value.kind,
        fieldToken: value.fieldToken,
        rect: {
          x: value.rect.x,
          y: value.rect.y,
          width: value.rect.width,
          height: value.rect.height
        }
      }
    }
  }
  if (action === 'move') {
    if (value.delta !== -1 && value.delta !== 1) return { ok: false }
    return {
      ok: true,
      message: {
        action,
        kind: value.kind,
        fieldToken: value.fieldToken,
        delta: value.delta
      }
    }
  }
  return { ok: true, message: { action, kind: value.kind, fieldToken: value.fieldToken } }
}

export function parsePageSuggestDismiss(value: unknown): VaultPageSuggestDismiss | null {
  if (!isRecord(value)) return null
  if (value.reason === 'scroll' || value.reason === 'resize' || value.reason === 'blur') {
    return { reason: value.reason }
  }
  return null
}

export function parsePageLoginState(value: unknown): VaultPageLoginState | null {
  if (!isRecord(value)) return null
  if (value.state !== 'form-gone' || !isBoundedToken(value.formToken)) return null
  return { formToken: value.formToken, state: 'form-gone' }
}

export function parseOverlayChoose(value: unknown): VaultOverlayChoose | null {
  if (!isRecord(value)) return null
  if (!isBoundedToken(value.sessionId) || !isBoundedToken(value.key)) return null
  return { sessionId: value.sessionId, key: value.key }
}

export function parseOverlayUnlock(value: unknown): VaultOverlayUnlock | null {
  if (!isRecord(value)) return null
  if (!isBoundedToken(value.sessionId)) return null
  return { sessionId: value.sessionId }
}

export function parseOverlayPromptResponse(value: unknown): VaultOverlayPromptResponse | null {
  if (!isRecord(value)) return null
  if (!isBoundedToken(value.promptId)) return null
  const choice = value.choice
  if (
    choice !== 'save' &&
    choice !== 'update' &&
    choice !== 'not-now' &&
    choice !== 'never' &&
    choice !== 'dismiss'
  ) {
    return null
  }
  return { promptId: value.promptId, choice }
}

export function parseOverlayDismiss(value: unknown): VaultOverlayDismiss | null {
  if (value === undefined || value === null) return {}
  if (!isRecord(value)) return null
  if (value.sessionId === undefined || value.sessionId === null) return {}
  if (!isBoundedToken(value.sessionId)) return null
  return { sessionId: value.sessionId }
}
