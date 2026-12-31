import { isGoogleSignInUrl } from './googleSignIn.ts'

// ---------------------------------------------------------------------------
// Page window.open policy (auth / OAuth popups)
// ---------------------------------------------------------------------------
// A plain Lenore tab load cannot carry a scripted window.open()'s opener
// relationship: the new tab has `window.opener === null`, so OAuth and Google
// Identity Services popups (accounts.google.com/gsi/transform) cannot
// postMessage credentials back or close themselves. Pages that ask for a real
// popup window (window.open with window features -> disposition 'new-window')
// or open a Google sign-in/OAuth URL are therefore allowed as native child
// windows in the same Space session. Everything else keeps Lenore's existing
// behavior: form-POST / non-http requests use the hidden same-session probe,
// and ordinary http(s) window.open targets open as a new Lenore tab.

export interface WindowOpenDetailsLike {
  url?: string | null
  features?: string | null
  disposition?: string | null
  postBody?: unknown
}

export interface PopupWindowBounds {
  width: number
  height: number
  x?: number
  y?: number
}

export type PageWindowOpenPlan =
  | { kind: 'native-popup'; auth: boolean; bounds: PopupWindowBounds }
  | { kind: 'hidden-probe' }
  | { kind: 'tab' }

const DEFAULT_POPUP_WIDTH = 500
const DEFAULT_POPUP_HEIGHT = 640
const MIN_POPUP_WIDTH = 320
const MIN_POPUP_HEIGHT = 320
const MAX_POPUP_WIDTH = 1400
const MAX_POPUP_HEIGHT = 1100
const MIN_POPUP_COORD = -10000
const MAX_POPUP_COORD = 10000

// Tokens that tell Chromium to create a real popup window rather than a tab.
// `noopener` / `noreferrer` alone do not make a window a popup (Chrome still
// opens a tab for `window.open(url, '_blank', 'noopener')`).
const POPUP_FEATURE_NAMES = new Set([
  'popup',
  'width',
  'height',
  'outerwidth',
  'outerheight',
  'left',
  'top',
  'screenx',
  'screeny',
  'menubar',
  'toolbar',
  'location',
  'status',
  'resizable',
  'scrollbars',
  'titlebar',
  'minimizable',
  'maximizable',
  'fullscreen'
])

function parsePopupFeatures(features: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of features.split(',')) {
    const token = part.trim()
    if (!token) continue
    const eq = token.indexOf('=')
    const rawName = eq === -1 ? token : token.slice(0, eq)
    const name = rawName.trim().toLowerCase()
    if (!name) continue
    const value = eq === -1 ? 'yes' : token.slice(eq + 1).trim()
    out.set(name, value)
  }
  return out
}

/** True when a window.open() features string requests a popup window. */
export function isPopupWindowFeatures(features: string | null | undefined): boolean {
  if (typeof features !== 'string' || !features.trim()) return false
  for (const name of parsePopupFeatures(features).keys()) {
    if (POPUP_FEATURE_NAMES.has(name)) return true
  }
  return false
}

function featureInteger(
  parsed: Map<string, string>,
  names: string[],
  min: number,
  max: number
): number | undefined {
  for (const name of names) {
    const value = parsed.get(name)
    if (value === undefined) continue
    const parsedInt = Number.parseInt(value, 10)
    if (!Number.isFinite(parsedInt)) continue
    return Math.min(max, Math.max(min, parsedInt))
  }
  return undefined
}

/** Window size/position requested by window features, clamped to sane bounds. */
export function parsePopupWindowBounds(features: string | null | undefined): PopupWindowBounds {
  const parsed = parsePopupFeatures(typeof features === 'string' ? features : '')
  const bounds: PopupWindowBounds = {
    width:
      featureInteger(parsed, ['width', 'outerwidth'], MIN_POPUP_WIDTH, MAX_POPUP_WIDTH) ??
      DEFAULT_POPUP_WIDTH,
    height:
      featureInteger(parsed, ['height', 'outerheight'], MIN_POPUP_HEIGHT, MAX_POPUP_HEIGHT) ??
      DEFAULT_POPUP_HEIGHT
  }
  const x = featureInteger(parsed, ['left', 'screenx'], MIN_POPUP_COORD, MAX_POPUP_COORD)
  const y = featureInteger(parsed, ['top', 'screeny'], MIN_POPUP_COORD, MAX_POPUP_COORD)
  if (x !== undefined) bounds.x = x
  if (y !== undefined) bounds.y = y
  return bounds
}

/**
 * Classifies a page view's window.open() request. `details` mirrors the
 * subset of Electron's HandlerDetails this decision depends on.
 */
export function planPageWindowOpen(details: WindowOpenDetailsLike): PageWindowOpenPlan {
  const url = typeof details.url === 'string' ? details.url : ''
  const bounds = parsePopupWindowBounds(details.features)
  const isHttp = /^https?:\/\//i.test(url)
  // Google sign-in / OAuth / GIS hosts need a native opener even when the
  // page calls window.open() without window features.
  if (isGoogleSignInUrl(url)) {
    return { kind: 'native-popup', auth: true, bounds }
  }
  // window.open() with popup features (or Electron's 'new-window'
  // disposition): a real child window so window.opener/postMessage work.
  if (details.disposition === 'new-window' || isPopupWindowFeatures(details.features)) {
    return { kind: 'native-popup', auth: false, bounds }
  }
  // Form POSTs and non-http targets (about:blank / blob: / data:) keep the
  // hidden same-session probe (downloads reach the session's will-download).
  if (details.postBody || !isHttp) return { kind: 'hidden-probe' }
  return { kind: 'tab' }
}
