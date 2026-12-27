import { ipcRenderer } from 'electron'
import type { VaultOverlayState } from '../shared/vaultAutofill'

/**
 * Minimal preload for the password-manager autofill overlay window ONLY.
 *
 * It exposes NOTHING on the document's global object (no contextBridge call,
 * no window.lenore, no window.vault*): the bundled overlay document and this
 * isolated-world preload talk through DOM CustomEvents carrying JSON strings.
 * Inbound state is relayed from the one-way `vault-overlay:state` channel;
 * outbound user intents are validated for shape and mapped to the four
 * one-way overlay channels in §5.1. No passwords, notes, master password or
 * raw entry ids ever pass through here, and nothing is stored or logged.
 */
const STATE_EVENT = 'lenore:vault-overlay-state'
const INTENT_EVENT = 'lenore:vault-overlay-intent'
const MAX_STATE_JSON = 64_000
const MAX_INTENT_JSON = 4_096

// The sandboxed preload has no DOM lib in the main tsconfig; type only the
// tiny surface used here instead of pulling in the whole DOM global scope.
interface OverlayGlobal {
  addEventListener(type: string, listener: (event: { detail?: unknown }) => void): void
  dispatchEvent(event: unknown): boolean
}
interface OverlayEventCtor {
  new (type: string, init?: { detail?: string }): unknown
}
const overlayGlobal = globalThis as unknown as OverlayGlobal
const OverlayCustomEvent = (
  globalThis as unknown as { CustomEvent: OverlayEventCtor }
).CustomEvent

function boundedToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
}

ipcRenderer.on('vault-overlay:state', (_event, state: unknown) => {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return
  try {
    const json = JSON.stringify(state as VaultOverlayState)
    if (typeof json !== 'string' || json.length > MAX_STATE_JSON) return
    overlayGlobal.dispatchEvent(new OverlayCustomEvent(STATE_EVENT, { detail: json }))
  } catch {
    // ignore malformed state
  }
})

overlayGlobal.addEventListener(INTENT_EVENT, (event) => {
  const detail = event.detail
  if (typeof detail !== 'string' || detail.length > MAX_INTENT_JSON) return
  let parsed: unknown
  try {
    parsed = JSON.parse(detail)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
  const intent = parsed as Record<string, unknown>
  switch (intent.type) {
    case 'choose': {
      if (!boundedToken(intent.sessionId) || !boundedToken(intent.key)) return
      ipcRenderer.send('vault-overlay:choose', {
        sessionId: intent.sessionId,
        key: intent.key
      })
      return
    }
    case 'unlock': {
      if (!boundedToken(intent.sessionId)) return
      ipcRenderer.send('vault-overlay:unlock', { sessionId: intent.sessionId })
      return
    }
    case 'prompt-response': {
      if (!boundedToken(intent.promptId)) return
      const choice = intent.choice
      if (
        choice !== 'save' &&
        choice !== 'update' &&
        choice !== 'not-now' &&
        choice !== 'never' &&
        choice !== 'dismiss'
      ) {
        return
      }
      ipcRenderer.send('vault-overlay:prompt-response', {
        promptId: intent.promptId,
        choice
      })
      return
    }
    case 'dismiss': {
      const payload: { sessionId?: string } = {}
      if (intent.sessionId !== undefined && intent.sessionId !== null) {
        if (!boundedToken(intent.sessionId)) return
        payload.sessionId = intent.sessionId
      }
      ipcRenderer.send('vault-overlay:dismiss', payload)
      return
    }
    default:
      return
  }
})
