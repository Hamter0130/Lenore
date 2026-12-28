import './vaultOverlay.css'
import {
  VAULT_OVERLAY_CLICK_GUARD_MS,
  VAULT_OVERLAY_INTENT_EVENT,
  VAULT_OVERLAY_STATE_EVENT,
  type VaultOverlayState
} from '../../shared/vaultAutofill'

/**
 * Trusted, tiny renderer for the password-manager autofill overlay window.
 *
 * Receives only main-derived view state (hosts, usernames, opaque keys,
 * prompt copy) over the preload's DOM CustomEvent bridge and renders every
 * string with `textContent` — never HTML from page/vault data. Replies only
 * with the one-way intent events mapped by the preload to the §5.1 overlay
 * channels. No storage, no network, no logs, no passwords ever reach here.
 *
 * Click guard: every state arrival (appear, state change, move/resize hint)
 * re-arms a 500 ms window during which pointer clicks on rows/buttons are
 * swallowed by the overlay and never produce an intent. Main enforces the
 * same guard with its own clock, so the page cannot shorten it.
 */
// Presentational skin passed by main (?skin=journal); default chrome otherwise.
if (new URLSearchParams(window.location.search).get('skin') === 'journal') {
  document.documentElement.dataset.uiSkin = 'journal'
}

const root = document.getElementById('vault-overlay-root')
if (!root) throw new Error('overlay root missing')

let guardUntil = 0
let lastRevision = -1
let currentState: VaultOverlayState | null = null

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function inGuard(): boolean {
  return nowMs() < guardUntil
}

function swallowDuringGuard(event: Event): void {
  if (!inGuard()) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) {
  root.addEventListener(type, swallowDuringGuard, true)
}

function sendIntent(intent: Record<string, unknown>): void {
  if (inGuard()) return
  try {
    window.dispatchEvent(
      new CustomEvent(VAULT_OVERLAY_INTENT_EVENT, { detail: JSON.stringify(intent) })
    )
  } catch {
    // ignore dispatch failures
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function makeCard(className = 'card'): HTMLDivElement {
  return el('div', className)
}

function makeCardHead(host: string): HTMLDivElement {
  const head = el('div', 'card-head')
  head.appendChild(el('div', 'heading', 'Lenore Passwords'))
  head.appendChild(el('div', 'host', host))
  return head
}

function renderSuggestions(state: Extract<VaultOverlayState, { mode: 'suggestions' }>): void {
  const card = makeCard()
  card.appendChild(makeCardHead(state.host))
  const list = el('div', 'list')
  list.setAttribute('role', 'listbox')
  const selectedIndex = Number.isInteger(state.selectedIndex)
    ? Math.max(0, Math.min(state.selectedIndex, state.items.length - 1))
    : 0
  state.items.forEach((item, index) => {
    const row = el('button', 'row')
    row.type = 'button'
    row.setAttribute('role', 'option')
    if (index === selectedIndex) {
      row.classList.add('selected')
      row.setAttribute('aria-selected', 'true')
      row.setAttribute('data-selected', 'true')
    } else {
      row.setAttribute('aria-selected', 'false')
    }
    const label = el('span', 'row-label', item.username.length > 0 ? item.username : '(no username)')
    if (item.username.length === 0) label.classList.add('empty-label')
    row.appendChild(label)
    row.addEventListener('click', () => {
      sendIntent({ type: 'choose', sessionId: state.sessionId, key: item.key })
    })
    list.appendChild(row)
  })
  card.appendChild(list)
  root!.replaceChildren(card)
}

function renderLocked(state: Extract<VaultOverlayState, { mode: 'locked' }>): void {
  const card = makeCard()
  card.appendChild(makeCardHead(state.host))
  card.appendChild(el('div', 'body-text', 'Unlock Lenore Passwords to fill saved logins.'))
  const actions = el('div', 'actions')
  const unlock = el('button', 'btn primary', 'Unlock')
  unlock.type = 'button'
  unlock.addEventListener('click', () => {
    sendIntent({ type: 'unlock', sessionId: state.sessionId })
  })
  actions.appendChild(unlock)
  card.appendChild(actions)
  root!.replaceChildren(card)
}

function renderPrompt(state: Extract<VaultOverlayState, { mode: 'prompt' }>): void {
  const card = makeCard()
  const meta = el('div', 'prompt-meta')
  meta.appendChild(
    el('div', 'prompt-title', state.kind === 'update' ? 'Update password?' : 'Save password?')
  )
  meta.appendChild(el('div', 'host', state.host))
  meta.appendChild(
    el(
      'div',
      'body-text',
      state.username.length > 0 ? state.username : '(no username)'
    )
  )
  card.appendChild(meta)
  const actions = el('div', 'actions')
  const addButton = (label: string, choice: string, primary = false): void => {
    const btn = el('button', primary ? 'btn primary' : 'btn', label)
    if (choice === 'never') btn.classList.add('subtle')
    btn.type = 'button'
    btn.addEventListener('click', () => {
      sendIntent({ type: 'prompt-response', promptId: state.promptId, choice })
    })
    actions.appendChild(btn)
  }
  addButton(state.kind === 'update' ? 'Update' : 'Save', state.kind, true)
  addButton('Not now', 'not-now')
  addButton('Never for this site', 'never')
  card.appendChild(actions)
  root!.replaceChildren(card)
}

function renderNotice(state: Extract<VaultOverlayState, { mode: 'notice' }>): void {
  const card = makeCard()
  card.appendChild(el('div', 'notice', state.text))
  root!.replaceChildren(card)
}

function hideAll(): void {
  currentState = null
  root!.setAttribute('data-mode', 'hidden')
  root!.replaceChildren()
}

function applyState(state: VaultOverlayState): void {
  if (!state || typeof state !== 'object') {
    hideAll()
    return
  }
  const revision = typeof state.revision === 'number' ? state.revision : 0
  if (revision < lastRevision) return
  lastRevision = revision

  const guardMs =
    typeof state.guardMs === 'number' && Number.isFinite(state.guardMs) && state.guardMs >= 0
      ? state.guardMs
      : VAULT_OVERLAY_CLICK_GUARD_MS
  guardUntil = nowMs() + guardMs

  switch (state.mode) {
    case 'suggestions':
      currentState = state
      root!.setAttribute('data-mode', 'suggestions')
      renderSuggestions(state)
      return
    case 'locked':
      currentState = state
      root!.setAttribute('data-mode', 'locked')
      renderLocked(state)
      return
    case 'prompt':
      currentState = state
      root!.setAttribute('data-mode', 'prompt')
      renderPrompt(state)
      return
    case 'notice':
      currentState = state
      root!.setAttribute('data-mode', 'notice')
      renderNotice(state)
      return
    case 'hidden':
    default:
      hideAll()
      return
  }
}

window.addEventListener(VAULT_OVERLAY_STATE_EVENT, (event: Event) => {
  const detail = (event as CustomEvent).detail
  if (typeof detail !== 'string' || detail.length > 64_000) return
  let parsed: unknown
  try {
    parsed = JSON.parse(detail)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
  applyState(parsed as VaultOverlayState)
})

// Keep the bundled document inert: no navigation, no forms, no drag/drop.
window.addEventListener('dragover', (event) => event.preventDefault())
window.addEventListener('drop', (event) => event.preventDefault())
