// Main-process controller for the password-manager autofill overlay, fill,
// unlock offer and save/update prompt (phase 6).
//
// Deliberately Electron-free: main injects the engine/overlay/vault ports,
// so the whole state machine runs in Node unit tests with fake ports, clock
// and timers. All identity/origin values come from the engine's tab snapshot
// (derived from the sending WebContents), never from page messages.

import { randomBytes, randomUUID } from 'node:crypto'
import {
  VAULT_CAPTURE_HARD_MS,
  VAULT_CAPTURE_PENDING_MS,
  VAULT_NOTICE_MS,
  VAULT_OVERLAY_CLICK_GUARD_MS,
  VAULT_PENDING_FILL_MS,
  VAULT_UNLOCK_PENDING_MS,
  canonicalHttpsOrigin,
  computeContentOverlayBounds,
  computeSuggestionOverlayBounds,
  fieldToScreenRect,
  hostFromOrigin,
  isOriginNeverSaved,
  normalizeNeverSaveOrigins,
  overlaySizeForState,
  parseOverlayChoose,
  parseOverlayDismiss,
  parseOverlayPromptResponse,
  parseOverlayUnlock,
  parsePageFieldMessage,
  parsePageLoginState,
  parsePageSuggestDismiss,
  type OverlayRect,
  type VaultFieldKind,
  type VaultFieldRect,
  type VaultOverlayState,
  type VaultPageFillMessage,
  type VaultPageSuggestState
} from '../shared/vaultAutofill.ts'
import { MAX_PASSWORD_FIELD_CHARS, MAX_USERNAME_CHARS } from './vault/limits.ts'

// --- injected ports --------------------------------------------------------

export interface AutofillTabSnapshot {
  tabId: string
  webContentsId: number
  isActive: boolean
  topUrl: string
  hasInterstitial: boolean
  windowFocused: boolean
  windowMinimized: boolean
  windowVisible: boolean
  visible: boolean
  contentRect: OverlayRect
  zoomFactor: number
}

export interface AutofillEnginePort {
  getTabState(tabId: string): AutofillTabSnapshot | null
  sendFill(tabId: string, message: VaultPageFillMessage): boolean
  /** Tell a tab's preload whether the suggestion list is open (no secrets). */
  sendSuggestionState?(tabId: string, state: VaultPageSuggestState): boolean
}

export interface AutofillOriginMatch {
  entryId: string
  username: string
}

export type AutofillMatchesResult =
  | { ok: true; matches: AutofillOriginMatch[] }
  | { ok: false; error: 'locked' | 'invalid-input' }

export type AutofillReadSecretResult =
  | { ok: true; username: string; password: Buffer }
  | { ok: false; error: 'locked' | 'invalid-input' | 'not-found' }

export type AutofillClassifyResult =
  | { ok: true; decision: 'save' | 'update' | 'identical'; entryId?: string }
  | { ok: false; error: 'locked' | 'invalid-input' }

export type AutofillCommitResult =
  | { ok: true; action: 'saved' | 'updated' }
  | { ok: false; error: 'locked' | 'invalid-input' | 'io-error' | 'never-saved' }

export interface AutofillVaultPort {
  isLocked(): boolean
  getPresence(): Promise<{ hasPrimary: boolean; hasBackup: boolean }>
  matchesForOrigin(origin: string): Promise<AutofillMatchesResult>
  readForFill(entryId: string): Promise<AutofillReadSecretResult>
  classifyCapture(
    origin: string,
    username: string,
    password: Buffer
  ): Promise<AutofillClassifyResult>
  commitCapture(
    origin: string,
    username: string,
    password: Buffer
  ): Promise<AutofillCommitResult>
  requestUnlock(): void
  getNeverSaveOrigins(): string[]
  addNeverSaveOrigin(origin: string): void
}

export interface AutofillOverlayPort {
  show(bounds: OverlayRect, state: VaultOverlayState): void
  update(bounds: OverlayRect, state: VaultOverlayState): void
  hide(state?: VaultOverlayState): void
  isVisible(): boolean
}

export interface AutofillControllerOptions {
  engine: AutofillEnginePort
  vault: AutofillVaultPort
  overlay: AutofillOverlayPort
  now?: () => number
  randomToken?: () => string
  randomUUID?: () => string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

// --- internal state --------------------------------------------------------

type SessionMode = 'suggestions' | 'locked'

interface SuggestionKey {
  key: string
  entryId: string
  username: string
}

interface SuggestionSession {
  mode: SessionMode
  sessionId: string
  tabId: string
  webContentsId: number
  origin: string
  host: string
  fieldToken: string
  kind: VaultFieldKind
  viewportRect: VaultFieldRect | null
  keys: SuggestionKey[]
  selectedIndex: number
  explicitChoice: boolean
  guardUntil: number
}

interface FocusedField {
  tabId: string
  webContentsId: number
  origin: string
  fieldToken: string
  kind: VaultFieldKind
  viewportRect: VaultFieldRect | null
  suppressUntilBlur: boolean
}

interface PendingUnlock {
  tabId: string
  webContentsId: number
  origin: string
  fieldToken: string
  kind: VaultFieldKind
  viewportRect: VaultFieldRect | null
  createdAt: number
}

type CapturePhase = 'pending' | 'classifying' | 'prompting' | 'deciding' | 'done'

interface CaptureRecord {
  captureId: string
  tabId: string
  webContentsId: number
  origin: string
  username: string
  passwordBuf: Buffer | null
  fieldToken: string
  formToken: string
  capturedAt: number
  phase: CapturePhase
  pendingTimer: unknown
  hardTimer: unknown
  activePromptId: string | null
}

interface ActivePrompt {
  promptId: string
  captureId: string
  tabId: string
  kind: 'save' | 'update'
  origin: string
  host: string
  username: string
  guardUntil: number
}

interface NoticeState {
  tabId: string
  text: string
  origin?: string
  host?: string
  /** Field whose unlock produced this notice; a same-field refocus keeps it. */
  fieldToken?: string
  durationMs: number
  expiresAt: number
}

interface PendingFill {
  fillId: string
  tabId: string
  webContentsId: number
  origin: string
  fieldToken: string
  timer: unknown
}

interface OverlayView {
  source: 'prompt' | 'notice' | 'session'
  bounds: OverlayRect
  signature: string
  state:
    | { mode: 'prompt'; promptId: string; kind: 'save' | 'update'; origin: string; host: string; username: string }
    | { mode: 'notice'; text: string; origin?: string; host?: string; durationMs: number }
    | {
        mode: 'suggestions'
        sessionId: string
        origin: string
        host: string
        items: Array<{ key: string; username: string }>
        selectedIndex: number
      }
    | { mode: 'locked'; sessionId: string; origin: string; host: string }
}

const SAVE_FAILED_NOTICE = "Couldn't save password"
const UNLOCK_NO_MATCH_NOTICE = 'No saved login for this site'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isBoundedToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
}

function countChars(value: string): number {
  let count = 0
  for (const _ of value) count++
  return count
}

export interface AutofillController {
  // page  main channel handlers (sender already resolved to a live tab)
  handlePageField(tabId: string, webContentsId: number, raw: unknown): void
  handlePageSuggestDismiss(tabId: string, webContentsId: number, raw: unknown): void
  handlePageLoginCapture(tabId: string, webContentsId: number, raw: unknown): void
  handlePageLoginState(tabId: string, webContentsId: number, raw: unknown): void
  // overlay  main channel handlers (sender already verified as overlay)
  handleOverlayChoose(raw: unknown): void
  handleOverlayUnlock(raw: unknown): void
  handleOverlayPromptResponse(raw: unknown): void
  handleOverlayDismiss(raw: unknown): void
  // engine observer callbacks
  notifyActiveTabChanged(activeTabId: string | null): void
  notifyTabClosed(tabId: string): void
  notifyNavigationStart(tabId: string, webContentsId: number, url: string): void
  notifyNavigationCommit(
    tabId: string,
    webContentsId: number,
    url: string,
    isInPage: boolean,
    pathOrQueryChanged: boolean
  ): void
  notifyLayoutChanged(): void
  // main-window lifecycle
  notifyMainWindowBlur(): void
  notifyMainWindowFocus(): void
  notifyMainWindowMinimized(): void
  notifyMainWindowRestore(): void
  notifyMainWindowClosed(): void
  // vault lifecycle
  notifyVaultLocked(): void
  notifyVaultChanged(): void
  onAuthWindowClosed(): void
  destroy(): void
}

export function createAutofillController(
  options: AutofillControllerOptions
): AutofillController {
  const { engine, vault, overlay } = options
  const now = options.now ?? (() => Date.now())
  const makeToken =
    options.randomToken ??
    (() => randomBytes(18).toString('base64url'))
  const makeUuid = options.randomUUID ?? (() => randomUUID())
  const setTimer =
    options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearTimer =
    options.clearTimer ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))

  let session: SuggestionSession | null = null
  let focusedField: FocusedField | null = null
  let pendingUnlock: PendingUnlock | null = null
  let deferredUnlock: PendingUnlock | null = null
  let resolvingUnlock: PendingUnlock | null = null
  let pendingFill: PendingFill | null = null
  const captures = new Map<string, CaptureRecord>()
  let activePrompt: ActivePrompt | null = null
  let notice: NoticeState | null = null
  let noticeTimer: unknown = null

  let focusSeq = 0
  let overlayRevision = 0
  let overlayShown = false
  let currentDisplaySig: string | null = null
  let overlayGuardUntil = 0
  let pageSuggestOpenTab: string | null = null
  let windowBlurred = false
  let windowMinimized = false
  let destroyed = false

  // --- small helpers -------------------------------------------------------

  const newId = (): string => makeUuid()
  const newOpaqueKey = (): string => makeToken()
  const newToken = (): string => makeToken()

  const clearPendingFill = (tabId?: string): void => {
    if (!pendingFill) return
    if (tabId !== undefined && pendingFill.tabId !== tabId) return
    if (pendingFill.timer !== null) {
      clearTimer(pendingFill.timer)
      pendingFill.timer = null
    }
    pendingFill = null
  }

  const endSession = (): void => {
    session = null
  }

  const clearNotice = (tabId?: string): void => {
    if (!notice) return
    if (tabId !== undefined && notice.tabId !== tabId) return
    notice = null
    if (noticeTimer !== null) {
      clearTimer(noticeTimer)
      noticeTimer = null
    }
  }

  const forgetPendingUnlock = (tabId?: string): void => {
    if (pendingUnlock && (tabId === undefined || pendingUnlock.tabId === tabId)) {
      pendingUnlock = null
    }
    if (deferredUnlock && (tabId === undefined || deferredUnlock.tabId === tabId)) {
      deferredUnlock = null
    }
  }

  const zeroizeCapture = (capture: CaptureRecord): void => {
    const buf = capture.passwordBuf
    capture.passwordBuf = null
    if (buf) {
      try {
        buf.fill(0)
      } catch {
        // best effort
      }
    }
    if (capture.pendingTimer !== null) {
      clearTimer(capture.pendingTimer)
      capture.pendingTimer = null
    }
    if (capture.hardTimer !== null) {
      clearTimer(capture.hardTimer)
      capture.hardTimer = null
    }
  }

  const dropCapture = (capture: CaptureRecord): void => {
    const promptWasActive = activePrompt?.captureId === capture.captureId
    zeroizeCapture(capture)
    capture.phase = 'done'
    if (captures.get(capture.tabId) === capture) captures.delete(capture.tabId)
    if (promptWasActive) {
      activePrompt = null
      refreshOverlay()
    }
  }

  const zeroizeAllCaptures = (): void => {
    activePrompt = null
    for (const capture of [...captures.values()]) {
      zeroizeCapture(capture)
      capture.phase = 'done'
    }
    captures.clear()
  }

  // --- overlay presentation ------------------------------------------------

  const canShowOverlay = (state: AutofillTabSnapshot): boolean => {
    if (!state.isActive || state.webContentsId < 0) return false
    if (!state.visible || !state.windowVisible) return false
    if (!state.windowFocused || state.windowMinimized) return false
    if (windowBlurred || windowMinimized) return false
    if (!(state.contentRect.width > 0 && state.contentRect.height > 0)) return false
    if (state.hasInterstitial) return false
    return canonicalHttpsOrigin(state.topUrl) !== null
  }

  const buildOverlayView = (): OverlayView | null => {
    const locked = vault.isLocked()

    // 1. Save/Update prompt (only while unlocked and capture still alive).
    if (activePrompt && !locked) {
      const prompt = activePrompt
      const capture = captures.get(prompt.tabId)
      if (
        capture &&
        capture.captureId === prompt.captureId &&
        capture.phase === 'prompting' &&
        capture.passwordBuf !== null
      ) {
        const state = engine.getTabState(prompt.tabId)
        if (
          state &&
          state.webContentsId === capture.webContentsId &&
          canShowOverlay(state)
        ) {
          const base: Extract<OverlayView['state'], { mode: 'prompt' }> = {
            mode: 'prompt',
            promptId: prompt.promptId,
            kind: prompt.kind,
            origin: prompt.origin,
            host: prompt.host,
            username: prompt.username
          }
          const size = overlaySizeForState({ ...base, revision: 0, guardMs: 0 })
          const bounds = computeContentOverlayBounds({
            content: state.contentRect,
            width: size.width,
            height: size.height
          })
          return {
            source: 'prompt',
            bounds,
            signature: JSON.stringify(['prompt', base, bounds]),
            state: base
          }
        }
      }
    }

    // 2. Transient notice.
    if (notice && !locked && now() < notice.expiresAt) {
      const current = notice
      const state = engine.getTabState(current.tabId)
      if (state && canShowOverlay(state)) {
        const base: Extract<OverlayView['state'], { mode: 'notice' }> = {
          mode: 'notice',
          text: current.text,
          durationMs: current.durationMs
        }
        if (current.origin) base.origin = current.origin
        if (current.host) base.host = current.host
        const size = overlaySizeForState({ ...base, revision: 0, guardMs: 0 })
        const bounds = computeContentOverlayBounds({
          content: state.contentRect,
          width: size.width,
          height: size.height
        })
        return {
          source: 'notice',
          bounds,
          signature: JSON.stringify(['notice', base, bounds]),
          state: base
        }
      }
    }

    // 3. Suggestion list / locked unlock offer.
    if (session) {
      const current = session
      const stale =
        (current.mode === 'suggestions' && locked) ||
        (current.mode === 'locked' && !locked)
      if (!stale) {
        const state = engine.getTabState(current.tabId)
        if (
          state &&
          state.webContentsId === current.webContentsId &&
          canShowOverlay(state) &&
          canonicalHttpsOrigin(state.topUrl) === current.origin
        ) {
          const base: OverlayView['state'] =
            current.mode === 'suggestions'
              ? {
                  mode: 'suggestions',
                  sessionId: current.sessionId,
                  origin: current.origin,
                  host: current.host,
                  items: current.keys.map((item) => ({
                    key: item.key,
                    username: item.username
                  })),
                  selectedIndex: Math.max(
                    0,
                    Math.min(current.selectedIndex, current.keys.length - 1)
                  )
                }
              : {
                  mode: 'locked',
                  sessionId: current.sessionId,
                  origin: current.origin,
                  host: current.host
                }
          const size = overlaySizeForState({ ...base, revision: 0, guardMs: 0 })
          const anchor = current.viewportRect
            ? fieldToScreenRect(current.viewportRect, state.contentRect, state.zoomFactor)
            : null
          const bounds = computeSuggestionOverlayBounds({
            anchor,
            content: state.contentRect,
            width: size.width,
            height: size.height
          })
          return {
            source: 'session',
            bounds,
            signature: JSON.stringify(['session', base, bounds]),
            state: base
          }
        }
      }
    }

    return null
  }

  const syncPageSuggestState = (targetTabId: string | null): void => {
    const previous = pageSuggestOpenTab
    if (previous === targetTabId) return
    if (previous !== null) {
      try {
        engine.sendSuggestionState?.(previous, { open: false })
      } catch {
        // page state hints never affect controller state
      }
    }
    if (targetTabId !== null) {
      try {
        engine.sendSuggestionState?.(targetTabId, { open: true })
      } catch {
        // page state hints never affect controller state
      }
    }
    pageSuggestOpenTab = targetTabId
  }

  const hideOverlay = (): void => {
    currentDisplaySig = null
    syncPageSuggestState(null)
    if (!overlayShown) return
    overlayShown = false
    overlayRevision += 1
    try {
      overlay.hide({ mode: 'hidden', revision: overlayRevision })
    } catch {
      // overlay errors never affect controller state
    }
  }

  const refreshOverlay = (): void => {
    if (destroyed) return
    const view = buildOverlayView()
    const openTab =
      view && view.source === 'session' && view.state.mode === 'suggestions' && session
        ? session.tabId
        : null
    syncPageSuggestState(openTab)
    if (!view) {
      hideOverlay()
      return
    }
    if (overlayShown && currentDisplaySig === view.signature) return
    const revision = overlayRevision + 1
    overlayRevision = revision
    const guardUntil = now() + VAULT_OVERLAY_CLICK_GUARD_MS
    overlayGuardUntil = guardUntil
    if (view.source === 'session' && session) session.guardUntil = guardUntil
    if (view.source === 'prompt' && activePrompt) activePrompt.guardUntil = guardUntil
    const state = {
      ...view.state,
      revision,
      guardMs: VAULT_OVERLAY_CLICK_GUARD_MS
    } as VaultOverlayState
    const wasShown = overlayShown
    overlayShown = true
    currentDisplaySig = view.signature
    try {
      if (wasShown) overlay.update(view.bounds, state)
      else overlay.show(view.bounds, state)
    } catch {
      // overlay errors never affect controller state
    }
  }

  // --- field / suggestion resolution ---------------------------------------

  const currentFieldTabState = (field: FocusedField): AutofillTabSnapshot | null => {
    const state = engine.getTabState(field.tabId)
    if (!state) return null
    if (state.webContentsId !== field.webContentsId) return null
    if (!state.isActive) return null
    const origin = canonicalHttpsOrigin(state.topUrl)
    if (!origin || origin !== field.origin || state.hasInterstitial) return null
    return state
  }

  const resolveFieldSession = async (field: FocusedField, seq: number): Promise<void> => {
    const stillValid = (): boolean =>
      !destroyed &&
      focusSeq === seq &&
      focusedField === field &&
      !field.suppressUntilBlur

    for (let attempt = 0; attempt < 2; attempt++) {
      if (!stillValid() || !currentFieldTabState(field)) return

      if (vault.isLocked()) {
        let presence: { hasPrimary: boolean; hasBackup: boolean }
        try {
          presence = await vault.getPresence()
        } catch {
          return
        }
        if (!stillValid() || !currentFieldTabState(field)) return
        if (!presence.hasPrimary) return
        if (!vault.isLocked()) continue
        session = {
          mode: 'locked',
          sessionId: newId(),
          tabId: field.tabId,
          webContentsId: field.webContentsId,
          origin: field.origin,
          host: hostFromOrigin(field.origin),
          fieldToken: field.fieldToken,
          kind: field.kind,
          viewportRect: field.viewportRect ? { ...field.viewportRect } : null,
          keys: [],
          selectedIndex: 0,
          explicitChoice: false,
          guardUntil: 0
        }
        refreshOverlay()
        return
      }

      let result: AutofillMatchesResult
      try {
        result = await vault.matchesForOrigin(field.origin)
      } catch {
        return
      }
      if (!stillValid() || !currentFieldTabState(field)) return
      if (vault.isLocked()) continue
      if (!result.ok) {
        if (result.error === 'locked') continue
        return
      }
      if (result.matches.length === 0) return
      const keys: SuggestionKey[] = result.matches.map((match) => ({
        key: newOpaqueKey(),
        entryId: match.entryId,
        username: match.username
      }))
      session = {
        mode: 'suggestions',
        sessionId: newId(),
        tabId: field.tabId,
        webContentsId: field.webContentsId,
        origin: field.origin,
        host: hostFromOrigin(field.origin),
        fieldToken: field.fieldToken,
        kind: field.kind,
        viewportRect: field.viewportRect ? { ...field.viewportRect } : null,
        keys,
        selectedIndex: 0,
        explicitChoice: false,
        guardUntil: 0
      }
      refreshOverlay()
      return
    }
  }

  const handleFieldFocus = (
    tabId: string,
    webContentsId: number,
    origin: string,
    kind: VaultFieldKind,
    fieldToken: string
  ): void => {
    const field: FocusedField = {
      tabId,
      webContentsId,
      origin,
      fieldToken,
      kind,
      viewportRect: null,
      suppressUntilBlur: false
    }
    focusSeq += 1
    const seq = focusSeq
    focusedField = field
    clearPendingFill()
    if (
      pendingUnlock &&
      (pendingUnlock.tabId !== tabId ||
        pendingUnlock.fieldToken !== fieldToken ||
        pendingUnlock.origin !== origin)
    ) {
      forgetPendingUnlock()
    }
    if (
      deferredUnlock &&
      (deferredUnlock.tabId !== tabId ||
        deferredUnlock.webContentsId !== webContentsId ||
        deferredUnlock.fieldToken !== fieldToken ||
        deferredUnlock.origin !== origin)
    ) {
      deferredUnlock = null
    }
    // Closing the modal auth window returns focus to the main window, and
    // Chromium fires focusin again on the still-focused field. That refocus
    // is not the user moving to another field, so keep the no-login notice
    // that the unlock completion just raised for this same field.
    const keepUnlockNotice =
      notice !== null &&
      notice.fieldToken === fieldToken &&
      notice.tabId === tabId &&
      notice.origin === origin
    endSession()
    if (!keepUnlockNotice) clearNotice()
    if (tryResolveDeferredUnlock()) return
    refreshOverlay()
    void resolveFieldSession(field, seq)
  }

  const handleFieldRect = (
    tabId: string,
    webContentsId: number,
    origin: string,
    kind: VaultFieldKind,
    fieldToken: string,
    rect: VaultFieldRect
  ): void => {
    const field = focusedField
    if (!field) return
    if (field.tabId !== tabId || field.webContentsId !== webContentsId) return
    if (field.origin !== origin || field.fieldToken !== fieldToken || field.kind !== kind) return
    field.viewportRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    if (
      session &&
      session.tabId === tabId &&
      session.fieldToken === fieldToken &&
      session.mode === 'suggestions'
    ) {
      session.viewportRect = { ...field.viewportRect }
      refreshOverlay()
    }
  }

  const handleFieldBlur = (
    tabId: string,
    webContentsId: number,
    fieldToken: string
  ): void => {
    const field = focusedField
    if (!field) return
    if (field.tabId !== tabId || field.webContentsId !== webContentsId) return
    if (field.fieldToken !== fieldToken) return
    // The modal auth window takes OS focus, which makes Chromium fire a
    // trusted focusout in the page before main-window blur is observed.
    // That is not the user leaving the field, so keep the pending unlock
    // (and the focused field) intact while the window is unfocused.
    const unlockTarget = pendingUnlock ?? resolvingUnlock ?? deferredUnlock
    if (unlockTarget && pendingFieldMatches(unlockTarget, field)) {
      const state = engine.getTabState(tabId)
      const windowUnfocused =
        windowBlurred ||
        windowMinimized ||
        (state !== null && state.windowFocused === false)
      // A modal auth window stealing focus, and the window regain that
      // follows it, fire focusout/blur in the page; neither is the user
      // leaving the field, so keep the focused field and the unlock flow.
      if (windowUnfocused || resolvingUnlock !== null || deferredUnlock !== null) return
    }
    focusedField = null
    focusSeq += 1
    clearPendingFill()
    if (session && session.tabId === tabId && session.fieldToken === fieldToken) {
      endSession()
    }
    if (
      pendingUnlock &&
      pendingUnlock.tabId === tabId &&
      pendingUnlock.fieldToken === fieldToken
    ) {
      forgetPendingUnlock()
    }
    refreshOverlay()
  }

  const handleFieldDismiss = (
    tabId: string,
    webContentsId: number,
    fieldToken: string
  ): void => {
    const field = focusedField
    if (!field) return
    if (field.tabId !== tabId || field.webContentsId !== webContentsId) return
    if (field.fieldToken !== fieldToken) return
    field.suppressUntilBlur = true
    focusSeq += 1
    clearPendingFill()
    if (session && session.tabId === tabId && session.fieldToken === fieldToken) {
      endSession()
    }
    refreshOverlay()
  }

  // --- unlock flow ---------------------------------------------------------

  const pendingTabValid = (pending: PendingUnlock): boolean => {
    const state = engine.getTabState(pending.tabId)
    if (!state || state.webContentsId !== pending.webContentsId || !state.isActive) {
      return false
    }
    const origin = canonicalHttpsOrigin(state.topUrl)
    return origin === pending.origin && !state.hasInterstitial
  }

  const pendingFieldMatches = (pending: PendingUnlock, field: FocusedField): boolean => {
    return (
      field.tabId === pending.tabId &&
      field.webContentsId === pending.webContentsId &&
      field.origin === pending.origin &&
      field.fieldToken === pending.fieldToken &&
      field.kind === pending.kind
    )
  }

  const pendingFieldValid = (pending: PendingUnlock): boolean => {
    const field = focusedField
    if (!field) return false
    if (!pendingFieldMatches(pending, field)) return false
    if (field.suppressUntilBlur) return false
    return pendingTabValid(pending)
  }

  const resolveUnlockedPending = async (pending: PendingUnlock): Promise<void> => {
    resolvingUnlock = pending
    let result: AutofillMatchesResult
    try {
      result = await vault.matchesForOrigin(pending.origin)
    } catch {
      if (resolvingUnlock === pending) resolvingUnlock = null
      return
    }
    if (resolvingUnlock === pending) resolvingUnlock = null
    if (destroyed) return
    if (!pendingFieldValid(pending) || vault.isLocked() || !result.ok) {
      if (deferredUnlock === pending) deferredUnlock = null
      return
    }
    if (deferredUnlock === pending) deferredUnlock = null
    if (result.matches.length === 0) {
      showNotice(pending.tabId, UNLOCK_NO_MATCH_NOTICE, pending.origin, pending.fieldToken)
      return
    }
    if (session) return
    const keys: SuggestionKey[] = result.matches.map((match) => ({
      key: newOpaqueKey(),
      entryId: match.entryId,
      username: match.username
    }))
    const field = focusedField
    session = {
      mode: 'suggestions',
      sessionId: newId(),
      tabId: pending.tabId,
      webContentsId: pending.webContentsId,
      origin: pending.origin,
      host: hostFromOrigin(pending.origin),
      fieldToken: pending.fieldToken,
      kind: pending.kind,
      viewportRect: field?.viewportRect ? { ...field.viewportRect } : pending.viewportRect ? { ...pending.viewportRect } : null,
      keys,
      selectedIndex: 0,
      explicitChoice: false,
      guardUntil: 0
    }
    refreshOverlay()
  }

  const tryResolveDeferredUnlock = (): boolean => {
    const pending = deferredUnlock
    if (!pending) return false
    if (now() - pending.createdAt > VAULT_UNLOCK_PENDING_MS) {
      deferredUnlock = null
      return false
    }
    if (vault.isLocked() || !pendingFieldValid(pending)) {
      deferredUnlock = null
      return false
    }
    const state = engine.getTabState(pending.tabId)
    if (!state || !canShowOverlay(state)) return false
    if (resolvingUnlock === pending) return true
    void resolveUnlockedPending(pending)
    return true
  }

  const showNotice = (
    tabId: string,
    text: string,
    origin?: string,
    fieldToken?: string
  ): void => {
    clearNotice()
    const durationMs = VAULT_NOTICE_MS
    const entry: NoticeState = {
      tabId,
      text,
      durationMs,
      expiresAt: now() + durationMs
    }
    if (origin) {
      entry.origin = origin
      entry.host = hostFromOrigin(origin)
    }
    if (fieldToken) entry.fieldToken = fieldToken
    notice = entry
    noticeTimer = setTimer(() => {
      noticeTimer = null
      if (notice === entry) {
        notice = null
        refreshOverlay()
      }
    }, durationMs)
    refreshOverlay()
  }

  // --- capture / prompt ----------------------------------------------------

  const showPromptFor = (capture: CaptureRecord, kind: 'save' | 'update'): void => {
    if (destroyed) return
    if (captures.get(capture.tabId) !== capture || capture.phase !== 'classifying') return
    if (vault.isLocked() || isOriginNeverSaved(vault.getNeverSaveOrigins(), capture.origin)) {
      dropCapture(capture)
      return
    }
    if (activePrompt) {
      const old = captures.get(activePrompt.tabId)
      if (old && old.captureId === activePrompt.captureId) {
        dropCapture(old)
      } else {
        activePrompt = null
      }
    }
    const promptId = newId()
    activePrompt = {
      promptId,
      captureId: capture.captureId,
      tabId: capture.tabId,
      kind,
      origin: capture.origin,
      host: hostFromOrigin(capture.origin),
      username: capture.username,
      guardUntil: 0
    }
    capture.phase = 'prompting'
    capture.activePromptId = promptId
    refreshOverlay()
  }

  const completeCapture = (capture: CaptureRecord): void => {
    if (captures.get(capture.tabId) !== capture) return
    if (capture.phase !== 'pending') return
    if (capture.pendingTimer !== null) {
      clearTimer(capture.pendingTimer)
      capture.pendingTimer = null
    }
    capture.phase = 'classifying'
    if (
      vault.isLocked() ||
      isOriginNeverSaved(vault.getNeverSaveOrigins(), capture.origin) ||
      !capture.passwordBuf
    ) {
      dropCapture(capture)
      return
    }
    let promise: Promise<AutofillClassifyResult>
    try {
      promise = vault.classifyCapture(capture.origin, capture.username, capture.passwordBuf)
    } catch {
      dropCapture(capture)
      return
    }
    void Promise.resolve(promise)
      .then((result) => {
        if (captures.get(capture.tabId) !== capture || capture.phase !== 'classifying') return
        if (!result.ok) {
          dropCapture(capture)
          return
        }
        if (result.decision === 'identical') {
          dropCapture(capture)
          return
        }
        showPromptFor(capture, result.decision)
      })
      .catch(() => {
        if (captures.get(capture.tabId) === capture && capture.phase === 'classifying') {
          dropCapture(capture)
        }
      })
  }

  const onPendingTimeout = (captureId: string): void => {
    for (const capture of [...captures.values()]) {
      if (capture.captureId !== captureId) continue
      capture.pendingTimer = null
      if (capture.phase === 'pending') dropCapture(capture)
      return
    }
  }

  const onHardExpiry = (captureId: string): void => {
    for (const capture of [...captures.values()]) {
      if (capture.captureId !== captureId) continue
      capture.hardTimer = null
      dropCapture(capture)
      return
    }
  }

  const isCaptureContextValid = (
    capture: CaptureRecord,
    tabId: string,
    webContentsId: number
  ): boolean => {
    if (capture.tabId !== tabId || capture.webContentsId !== webContentsId) return false
    const state = engine.getTabState(tabId)
    if (!state || state.webContentsId !== webContentsId) return false
    if (state.hasInterstitial) return false
    return canonicalHttpsOrigin(state.topUrl) !== null
  }

  // --- fill path -----------------------------------------------------------

  const sessionTabValid = (current: SuggestionSession): boolean => {
    const state = engine.getTabState(current.tabId)
    if (!state || state.webContentsId !== current.webContentsId || !state.isActive) return false
    const origin = canonicalHttpsOrigin(state.topUrl)
    return origin === current.origin && !state.hasInterstitial
  }

  const performFill = async (
    entryId: string,
    tabId: string,
    webContentsId: number,
    origin: string,
    fieldToken: string,
    fillId: string
  ): Promise<void> => {
    let result: AutofillReadSecretResult
    try {
      result = await vault.readForFill(entryId)
    } catch {
      return
    }
    if (!result.ok) return
    const secret = result.password
    try {
      if (destroyed || vault.isLocked()) return
      const state = engine.getTabState(tabId)
      if (!state || state.webContentsId !== webContentsId || !state.isActive) return
      if (canonicalHttpsOrigin(state.topUrl) !== origin || state.hasInterstitial) return
      const field = focusedField
      if (
        !field ||
        field.tabId !== tabId ||
        field.webContentsId !== webContentsId ||
        field.origin !== origin ||
        field.fieldToken !== fieldToken
      ) {
        return
      }
      clearPendingFill()
      const message: VaultPageFillMessage = {
        origin,
        username: result.username,
        password: secret.toString('utf8'),
        fillId,
        fieldToken
      }
      const timer = setTimer(() => {
        if (pendingFill && pendingFill.fillId === fillId) {
          pendingFill.timer = null
          pendingFill = null
        }
      }, VAULT_PENDING_FILL_MS)
      pendingFill = { fillId, tabId, webContentsId, origin, fieldToken, timer }
      const sent = engine.sendFill(tabId, message)
      if (!sent) clearPendingFill()
    } finally {
      try {
        secret.fill(0)
      } catch {
        // best effort
      }
    }
  }

  // --- keyboard suggestion intents (trusted page key events) ----------------

  const keyboardSessionValid = (current: SuggestionSession): boolean => {
    const field = focusedField
    if (!field || field.suppressUntilBlur) return false
    if (
      field.tabId !== current.tabId ||
      field.webContentsId !== current.webContentsId ||
      field.origin !== current.origin ||
      field.fieldToken !== current.fieldToken ||
      field.kind !== current.kind
    ) {
      return false
    }
    return !vault.isLocked() && sessionTabValid(current)
  }

  const suggestionsVisible = (): boolean => {
    const view = buildOverlayView()
    return Boolean(
      view && view.source === 'session' && view.state.mode === 'suggestions'
    )
  }

  const handleFieldMove = (
    tabId: string,
    webContentsId: number,
    origin: string,
    kind: VaultFieldKind,
    fieldToken: string,
    delta: -1 | 1
  ): void => {
    const current = session
    if (!current || current.mode !== 'suggestions') return
    if (
      current.tabId !== tabId ||
      current.webContentsId !== webContentsId ||
      current.origin !== origin ||
      current.kind !== kind ||
      current.fieldToken !== fieldToken
    ) {
      return
    }
    if (!keyboardSessionValid(current)) {
      if (vault.isLocked()) {
        endSession()
        refreshOverlay()
      }
      return
    }
    if (!suggestionsVisible()) return
    const count = current.keys.length
    if (count === 0) return
    // Arrow navigation is an explicit choice, even when a single entry wraps
    // back to itself, so a later Enter may accept it.
    current.explicitChoice = true
    const next = ((current.selectedIndex + delta) % count + count) % count
    if (next === current.selectedIndex) return
    current.selectedIndex = next
    refreshOverlay()
  }

  const handleFieldAccept = (
    tabId: string,
    webContentsId: number,
    origin: string,
    kind: VaultFieldKind,
    fieldToken: string
  ): void => {
    const current = session
    if (!current || current.mode !== 'suggestions') return
    if (
      current.tabId !== tabId ||
      current.webContentsId !== webContentsId ||
      current.origin !== origin ||
      current.kind !== kind ||
      current.fieldToken !== fieldToken
    ) {
      return
    }
    if (!keyboardSessionValid(current)) {
      if (vault.isLocked()) {
        endSession()
        refreshOverlay()
      }
      return
    }
    if (!suggestionsVisible()) return
    // Enter only fills after the user explicitly moved through the list with
    // the arrow keys; plain Enter with the auto-highlighted first row stays
    // with the page (for example to submit a username-only step).
    if (!current.explicitChoice) return
    // Keyboard accept is page-originated: an untrusted page can script focus
    // and intercept a quick Enter, so it must respect the same 500 ms guard
    // as overlay clicks. Only a deliberate choice after the guard fills.
    if (now() < overlayGuardUntil || now() < current.guardUntil) return
    if (current.keys.length === 0) return
    const index = Math.max(0, Math.min(current.selectedIndex, current.keys.length - 1))
    const match = current.keys[index]
    if (!match) return
    const field = focusedField
    if (!field) return
    const fillId = newToken()
    const { tabId: targetTab, webContentsId: targetWc, origin: targetOrigin, fieldToken: targetField } = current
    field.suppressUntilBlur = true
    endSession()
    refreshOverlay()
    void performFill(match.entryId, targetTab, targetWc, targetOrigin, targetField, fillId)
  }

  // --- navigation / tab lifecycle ------------------------------------------

  const onFullNavigationBegin = (tabId: string): void => {
    if (session && session.tabId === tabId) endSession()
    if (focusedField && focusedField.tabId === tabId) {
      focusedField = null
      focusSeq += 1
    }
    clearPendingFill(tabId)
    forgetPendingUnlock(tabId)
    clearNotice(tabId)
    const capture = captures.get(tabId)
    if (capture && (capture.phase === 'prompting' || capture.phase === 'classifying')) {
      dropCapture(capture)
    }
  }

  // --- public API ----------------------------------------------------------

  return {
    handlePageField(tabId, webContentsId, raw) {
      if (destroyed) return
      const parsed = parsePageFieldMessage(raw)
      if (!parsed.ok) return
      const message = parsed.message
      const state = engine.getTabState(tabId)
      if (!state || state.webContentsId !== webContentsId) return
      const origin = canonicalHttpsOrigin(state.topUrl)
      if (!origin || state.hasInterstitial) return
      if (!state.isActive) return
      switch (message.action) {
        case 'focus':
          handleFieldFocus(tabId, webContentsId, origin, message.kind, message.fieldToken)
          return
        case 'rect':
          handleFieldRect(
            tabId,
            webContentsId,
            origin,
            message.kind,
            message.fieldToken,
            message.rect
          )
          return
        case 'blur':
          handleFieldBlur(tabId, webContentsId, message.fieldToken)
          return
        case 'dismiss':
          handleFieldDismiss(tabId, webContentsId, message.fieldToken)
          return
        case 'move':
          handleFieldMove(
            tabId,
            webContentsId,
            origin,
            message.kind,
            message.fieldToken,
            message.delta
          )
          return
        case 'accept':
          handleFieldAccept(
            tabId,
            webContentsId,
            origin,
            message.kind,
            message.fieldToken
          )
          return
      }
    },

    handlePageSuggestDismiss(tabId, webContentsId, raw) {
      if (destroyed) return
      const parsed = parsePageSuggestDismiss(raw)
      if (!parsed) return
      const state = engine.getTabState(tabId)
      if (!state || state.webContentsId !== webContentsId) return
      const origin = canonicalHttpsOrigin(state.topUrl)
      if (!origin || state.hasInterstitial || !state.isActive) return
      if (focusedField && focusedField.tabId === tabId) {
        focusedField.suppressUntilBlur = true
        focusSeq += 1
      }
      if (parsed.reason === 'blur') clearPendingFill(tabId)
      if (session && session.tabId === tabId && session.mode !== 'locked') {
        endSession()
      } else if (session && session.tabId === tabId) {
        // Scroll/resize/blur also hides the locked unlock offer.
        endSession()
      }
      refreshOverlay()
    },

    handlePageLoginCapture(tabId, webContentsId, raw) {
      if (destroyed) return
      if (!isRecord(raw)) return
      const { username, password, fieldToken, formToken } = raw
      if (typeof username !== 'string' || typeof password !== 'string') return
      if (!isBoundedToken(fieldToken) || !isBoundedToken(formToken)) return
      if (countChars(username) > MAX_USERNAME_CHARS) return
      if (password.length === 0 || countChars(password) > MAX_PASSWORD_FIELD_CHARS) return
      const state = engine.getTabState(tabId)
      if (!state || state.webContentsId !== webContentsId) return
      const origin = canonicalHttpsOrigin(state.topUrl)
      if (!origin || state.hasInterstitial) return
      if (vault.isLocked()) return
      const never = normalizeNeverSaveOrigins(vault.getNeverSaveOrigins())
      if (never.includes(origin)) return
      let passwordBuf: Buffer
      try {
        passwordBuf = Buffer.from(password, 'utf8')
      } catch {
        return
      }
      if (passwordBuf.length === 0 || passwordBuf.length > MAX_PASSWORD_FIELD_CHARS * 4) {
        passwordBuf.fill(0)
        return
      }
      const existing = captures.get(tabId)
      if (existing) dropCapture(existing)
      const captureId = newId()
      const capture: CaptureRecord = {
        captureId,
        tabId,
        webContentsId,
        origin,
        username,
        passwordBuf,
        fieldToken,
        formToken,
        capturedAt: now(),
        phase: 'pending',
        pendingTimer: null,
        hardTimer: null,
        activePromptId: null
      }
      capture.pendingTimer = setTimer(
        () => onPendingTimeout(captureId),
        VAULT_CAPTURE_PENDING_MS
      )
      capture.hardTimer = setTimer(() => onHardExpiry(captureId), VAULT_CAPTURE_HARD_MS)
      captures.set(tabId, capture)
    },

    handlePageLoginState(tabId, webContentsId, raw) {
      if (destroyed) return
      const parsed = parsePageLoginState(raw)
      if (!parsed || parsed.state !== 'form-gone') return
      const capture = captures.get(tabId)
      if (!capture) return
      if (capture.webContentsId !== webContentsId) return
      if (capture.formToken !== parsed.formToken) return
      if (capture.phase !== 'pending') return
      if (!isCaptureContextValid(capture, tabId, webContentsId)) {
        dropCapture(capture)
        return
      }
      const state = engine.getTabState(tabId)
      const origin = state ? canonicalHttpsOrigin(state.topUrl) : null
      if (!origin || origin !== capture.origin) {
        dropCapture(capture)
        return
      }
      completeCapture(capture)
    },

    handleOverlayChoose(raw) {
      if (destroyed) return
      const parsed = parseOverlayChoose(raw)
      if (!parsed) return
      if (now() < overlayGuardUntil) return
      const current = session
      if (!current || current.mode !== 'suggestions') return
      if (current.sessionId !== parsed.sessionId) return
      if (now() < current.guardUntil) return
      if (vault.isLocked()) {
        endSession()
        refreshOverlay()
        return
      }
      const field = focusedField
      if (
        !sessionTabValid(current) ||
        !field ||
        field.tabId !== current.tabId ||
        field.webContentsId !== current.webContentsId ||
        field.origin !== current.origin ||
        field.fieldToken !== current.fieldToken ||
        field.kind !== current.kind
      ) {
        endSession()
        refreshOverlay()
        return
      }
      const match = current.keys.find((entry) => entry.key === parsed.key)
      if (!match) return
      const fillId = newToken()
      const { tabId, webContentsId, origin, fieldToken } = current
      field.suppressUntilBlur = true
      endSession()
      refreshOverlay()
      void performFill(match.entryId, tabId, webContentsId, origin, fieldToken, fillId)
    },

    handleOverlayUnlock(raw) {
      if (destroyed) return
      const parsed = parseOverlayUnlock(raw)
      if (!parsed) return
      if (now() < overlayGuardUntil) return
      const current = session
      if (!current || current.mode !== 'locked') return
      if (current.sessionId !== parsed.sessionId) return
      if (now() < current.guardUntil) return
      if (!vault.isLocked()) {
        endSession()
        refreshOverlay()
        return
      }
      if (!sessionTabValid(current)) {
        endSession()
        refreshOverlay()
        return
      }
      const field = focusedField
      if (
        !field ||
        field.tabId !== current.tabId ||
        field.webContentsId !== current.webContentsId ||
        field.origin !== current.origin ||
        field.fieldToken !== current.fieldToken ||
        field.kind !== current.kind
      ) {
        endSession()
        refreshOverlay()
        return
      }
      pendingUnlock = {
        tabId: current.tabId,
        webContentsId: current.webContentsId,
        origin: current.origin,
        fieldToken: current.fieldToken,
        kind: current.kind,
        viewportRect: field.viewportRect ? { ...field.viewportRect } : null,
        createdAt: now()
      }
      deferredUnlock = null
      endSession()
      refreshOverlay()
      try {
        vault.requestUnlock()
      } catch {
        forgetPendingUnlock()
      }
    },

    handleOverlayPromptResponse(raw) {
      if (destroyed) return
      const parsed = parseOverlayPromptResponse(raw)
      if (!parsed) return
      if (now() < overlayGuardUntil) return
      const prompt = activePrompt
      if (!prompt || prompt.promptId !== parsed.promptId) return
      if (now() < prompt.guardUntil) return
      const capture = captures.get(prompt.tabId)
      if (
        !capture ||
        capture.captureId !== prompt.captureId ||
        capture.phase !== 'prompting' ||
        capture.passwordBuf === null
      ) {
        return
      }
      if (vault.isLocked()) {
        dropCapture(capture)
        return
      }
      const choice = parsed.choice
      if (choice === 'not-now' || choice === 'dismiss') {
        dropCapture(capture)
        return
      }
      if (choice === 'never') {
        try {
          vault.addNeverSaveOrigin(capture.origin)
        } catch {
          // Never list write failure must not block zeroization.
        }
        dropCapture(capture)
        return
      }
      // Affirmative: Save or Update (commitCapture re-evaluates precedence).
      const origin = capture.origin
      const username = capture.username
      const passwordBuf = capture.passwordBuf
      capture.phase = 'deciding'
      activePrompt = null
      refreshOverlay()
      let promise: Promise<AutofillCommitResult>
      try {
        promise = vault.commitCapture(origin, username, passwordBuf)
      } catch {
        promise = Promise.resolve({ ok: false, error: 'io-error' })
      }
      void Promise.resolve(promise)
        .then((result) => {
          const stillCurrent = captures.get(capture.tabId) === capture
          const canNotify =
            !result.ok && result.error !== 'never-saved' && stillCurrent && !vault.isLocked()
          dropCapture(capture)
          if (canNotify) showNotice(prompt.tabId, SAVE_FAILED_NOTICE)
        })
        .catch(() => {
          const stillCurrent = captures.get(capture.tabId) === capture
          const canNotify = stillCurrent && !vault.isLocked()
          dropCapture(capture)
          if (canNotify) showNotice(prompt.tabId, SAVE_FAILED_NOTICE)
        })
    },

    handleOverlayDismiss(raw) {
      if (destroyed) return
      const parsed = parseOverlayDismiss(raw)
      if (!parsed) return
      if (now() < overlayGuardUntil) return
      const sessionId = parsed.sessionId
      if (session && (sessionId === undefined || session.sessionId === sessionId)) {
        endSession()
        refreshOverlay()
        return
      }
      if (sessionId === undefined && notice) {
        clearNotice()
        refreshOverlay()
      }
    },

    notifyActiveTabChanged(_activeTabId) {
      if (destroyed) return
      endSession()
      clearNotice()
      clearPendingFill()
      focusedField = null
      focusSeq += 1
      forgetPendingUnlock()
      refreshOverlay()
    },

    notifyTabClosed(tabId) {
      if (destroyed) return
      const capture = captures.get(tabId)
      if (capture) dropCapture(capture)
      if (session && session.tabId === tabId) endSession()
      if (focusedField && focusedField.tabId === tabId) {
        focusedField = null
        focusSeq += 1
      }
      clearPendingFill(tabId)
      forgetPendingUnlock(tabId)
      clearNotice(tabId)
      refreshOverlay()
    },

    notifyNavigationStart(tabId, webContentsId, _url) {
      if (destroyed) return
      const state = engine.getTabState(tabId)
      if (!state || state.webContentsId !== webContentsId) {
        // Even without a live snapshot, a full navigation invalidates this tab.
      }
      onFullNavigationBegin(tabId)
      refreshOverlay()
    },

    notifyNavigationCommit(tabId, webContentsId, url, isInPage, pathOrQueryChanged) {
      if (destroyed) return
      if (isInPage) {
        if (!pathOrQueryChanged) return
        if (session && session.tabId === tabId) endSession()
        clearPendingFill(tabId)
        clearNotice(tabId)
        const capture = captures.get(tabId)
        if (
          capture &&
          capture.webContentsId === webContentsId &&
          capture.phase === 'pending' &&
          isCaptureContextValid(capture, tabId, webContentsId)
        ) {
          completeCapture(capture)
        }
        refreshOverlay()
        return
      }
      onFullNavigationBegin(tabId)
      const origin = canonicalHttpsOrigin(url)
      const state = engine.getTabState(tabId)
      const interstitial = Boolean(state?.hasInterstitial) || url.startsWith('data:')
      const valid = origin !== null && !interstitial
      const capture = captures.get(tabId)
      if (capture && capture.webContentsId === webContentsId && capture.phase === 'pending') {
        if (valid) completeCapture(capture)
        else dropCapture(capture)
      }
      refreshOverlay()
    },

    notifyLayoutChanged() {
      if (destroyed) return
      tryResolveDeferredUnlock()
      refreshOverlay()
    },

    notifyMainWindowBlur() {
      if (destroyed) return
      windowBlurred = true
      endSession()
      clearNotice()
      clearPendingFill()
      refreshOverlay()
    },

    notifyMainWindowFocus() {
      if (destroyed) return
      windowBlurred = false
      tryResolveDeferredUnlock()
      refreshOverlay()
    },

    notifyMainWindowMinimized() {
      if (destroyed) return
      windowMinimized = true
      endSession()
      clearNotice()
      clearPendingFill()
      refreshOverlay()
    },

    notifyMainWindowRestore() {
      if (destroyed) return
      windowMinimized = false
      tryResolveDeferredUnlock()
      refreshOverlay()
    },

    notifyMainWindowClosed() {
      if (destroyed) return
      windowMinimized = false
      windowBlurred = false
      endSession()
      clearNotice()
      clearPendingFill()
      focusedField = null
      focusSeq += 1
      forgetPendingUnlock()
      zeroizeAllCaptures()
      refreshOverlay()
    },

    notifyVaultLocked() {
      if (destroyed) return
      endSession()
      clearNotice()
      clearPendingFill()
      focusedField = null
      focusSeq += 1
      forgetPendingUnlock()
      zeroizeAllCaptures()
      refreshOverlay()
    },

    notifyVaultChanged() {
      if (destroyed) return
      // A vault change (save/update/import/delete) invalidates an open
      // suggestion list so stale usernames are not shown. Prompts stay.
      if (session) endSession()
      if (activePrompt) {
        refreshOverlay()
        return
      }
      const field = focusedField
      if (field && !field.suppressUntilBlur && currentFieldTabState(field)) {
        focusSeq += 1
        const seq = focusSeq
        void resolveFieldSession(field, seq)
      }
      refreshOverlay()
    },

    onAuthWindowClosed() {
      if (destroyed) return
      const pending = pendingUnlock
      pendingUnlock = null
      if (!pending) return
      if (now() - pending.createdAt > VAULT_UNLOCK_PENDING_MS) return
      if (vault.isLocked()) return
      if (!pendingTabValid(pending)) return
      const field = focusedField
      if (field && !pendingFieldMatches(pending, field)) {
        // A different field is focused now; the pending offer is stale.
        return
      }
      const state = engine.getTabState(pending.tabId)
      if (!field || !state || !canShowOverlay(state)) {
        deferredUnlock = pending
        return
      }
      void resolveUnlockedPending(pending)
    },

    destroy() {
      if (destroyed) return
      endSession()
      clearNotice()
      clearPendingFill()
      focusedField = null
      focusSeq += 1
      forgetPendingUnlock()
      zeroizeAllCaptures()
      hideOverlay()
      destroyed = true
    }
  }
}

