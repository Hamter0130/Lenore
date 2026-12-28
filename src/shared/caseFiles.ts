/**
 * Case Files — shared data model, sanitizers and pure state transitions for
 * Lenore's evidence-board Easel (schemaVersion 2).
 *
 * This module is intentionally dependency-free (type-only imports) so it can
 * run in the main process, the shell renderer and `node --test` alike. Every
 * function here is pure: mutators return a new hub object and never touch the
 * input. Renderer code funnels every edit through these helpers, pushes the
 * result to main via `window.lenore.updateEasel`, and main re-normalizes on
 * receipt/persist so a malformed payload can never corrupt the store.
 */
import type {
  CaseCard,
  CaseCardType,
  CaseEvent,
  CaseFolder,
  CaseLink,
  CasePriority,
  CaseSticker,
  Easel
} from './types'

export const CASE_SCHEMA_VERSION = 2
export const CASE_MIGRATION_FLAG = 'lenore_easel_migrated_v1'
export const CASE_MIGRATION_BACKUP_KEY = 'lenore_easel_backup_v1'

export const CASE_EXPORT_APP = 'lenore.case-files'
export const CASE_EXPORT_VERSION = 1

/** Flaticon sticker collection the bundled Case Files set comes from. */
export const CASE_STICKER_CREDIT_URL = 'https://www.flaticon.com/stickers'

export const CASE_LIMITS = {
  folders: 40,
  cardsPerFolder: 300,
  linksPerFolder: 400,
  events: 200,
  /** Decorative stickers per surface (hub table, or each folder's board). */
  stickers: 60,
  stickerMinSize: 40,
  stickerMaxSize: 280,
  stickerDefaultSize: 96,
  /** Stickers may be dragged this far from the origin in either axis. */
  stickerCoord: 20000,
  nameLength: 22,
  titleLength: 80,
  cardTitleLength: 140,
  cardContentLength: 20000,
  exportTextLength: 50_000_000,
  importAssetChars: 90_000_000,
  inlineImageChars: 8_000_000
} as const

export interface FolderColor {
  name: string
  hex: string
  text: string
}

/**
 * Dossier palette shared by the hub modal and tabs: muted noir / earth tones
 * first (the starter folders rely on the first four entries), followed by
 * jewel and paper shades. Every pair meets WCAG AA (>= 4.5:1) for tab text.
 */
export const FOLDER_COLORS: FolderColor[] = [
  { name: 'Forest Olive', hex: '#3f4d3b', text: '#e8dcc8' },
  { name: 'Aged Cream', hex: '#a89b86', text: '#1c1815' },
  { name: 'Slate Blue', hex: '#2e3f4a', text: '#e8dcc8' },
  { name: 'Rust Brown', hex: '#733e29', text: '#f4e8dc' },
  { name: 'Charcoal', hex: '#323030', text: '#e8dcc8' },
  { name: 'Deep Burgundy', hex: '#4f2326', text: '#f2dede' },
  { name: 'Midnight Navy', hex: '#1e2b3c', text: '#e3e9f2' },
  { name: 'Pine Teal', hex: '#22403d', text: '#e0ece8' },
  { name: 'Plum', hex: '#46294a', text: '#f0e2f0' },
  { name: 'Oxblood', hex: '#5a2124', text: '#f6dede' },
  { name: 'Moss Green', hex: '#4c5730', text: '#edf0d6' },
  { name: 'Espresso', hex: '#3d2c22', text: '#e8dcc8' },
  { name: 'Denim Blue', hex: '#2f4066', text: '#e4eaf6' },
  { name: 'Smoke Taupe', hex: '#6a5e55', text: '#f3ebdf' },
  { name: 'Aged Brass', hex: '#b08a3e', text: '#1c1815' },
  { name: 'Kraft Tan', hex: '#b59b74', text: '#1c1815' },
  { name: 'Sage', hex: '#7f8f6d', text: '#1c1815' },
  { name: 'Ivory Bone', hex: '#d2c7b2', text: '#1c1815' }
]

export const CASE_PRIORITIES: Record<
  CasePriority,
  { label: string; weight: number; dot: string; badgeBg: string; badgeText: string }
> = {
  critical: { label: 'Critical', weight: 4, dot: '#b83227', badgeBg: '#b83227', badgeText: '#ffffff' },
  high: { label: 'High', weight: 3, dot: '#c97a32', badgeBg: '#c97a32', badgeText: '#1a1614' },
  medium: { label: 'Medium', weight: 2, dot: '#c59b49', badgeBg: '#c59b49', badgeText: '#1a1614' },
  low: { label: 'Low', weight: 1, dot: '#4f6457', badgeBg: '#4f6457', badgeText: '#e8dcc8' }
}

export const CASE_PRIORITY_ORDER: CasePriority[] = ['critical', 'high', 'medium', 'low']
export const CASE_CARD_TYPES: CaseCardType[] = [
  'sticky',
  'note',
  'link',
  'webpage',
  'image',
  'pdf',
  'capture'
]

export interface CaseStickerDef {
  id: string
  label: string
}

/**
 * Bundled Case Files sticker set (noir / detective props). Artwork comes from
 * Flaticon free stickers (https://www.flaticon.com/stickers) and lives locally
 * in src/renderer/src/assets/case-stickers; see CREDITS.md there for the
 * per-file author attribution required by the Flaticon Free license.
 * This registry is the single source of truth for which ids are accepted.
 */
export const CASE_STICKERS: CaseStickerDef[] = [
  { id: 'detective-a', label: 'Detective & Magnifier' },
  { id: 'detective-b', label: 'Detective & Cat' },
  { id: 'detective-c', label: 'Detective with Evidence' },
  { id: 'detective-d', label: 'Lady Detective' },
  { id: 'detective-e', label: 'Detective on the Case' },
  { id: 'detective-f', label: 'Sly Detective' },
  { id: 'magnifier-a', label: 'Magnifying Glass' },
  { id: 'magnifier-b', label: 'Green Magnifier' },
  { id: 'magnifier-c', label: 'Rose Magnifier' },
  { id: 'camera-a', label: 'Vintage Camera' },
  { id: 'camera-b', label: 'Photo Camera' },
  { id: 'camera-c', label: 'Instant Camera' },
  { id: 'typewriter-a', label: 'Typewriter' },
  { id: 'typewriter-b', label: 'News Typewriter' },
  { id: 'pocket-watch', label: 'Pocket Watch' },
  { id: 'candle-a', label: 'Melting Candle' },
  { id: 'candle-b', label: 'Candlelight' },
  { id: 'quill', label: 'Quill Pen' },
  { id: 'ink-bottle', label: 'Ink & Quill' },
  { id: 'coffee-cup', label: 'Coffee Cup' },
  { id: 'flashlight', label: 'Flashlight' },
  { id: 'compass', label: 'Brass Compass' },
  { id: 'map-board', label: 'Case Map Board' },
  { id: 'map-pointer', label: 'Pinned Map' },
  { id: 'handcuffs', label: 'Handcuffs' },
  { id: 'padlock-a', label: 'Heart Padlock' },
  { id: 'padlock-b', label: 'Padlock' },
  { id: 'police-badge', label: 'Police Badge' },
  { id: 'police-hat', label: 'Police Cap' },
  { id: 'id-card', label: 'ID Badge' },
  { id: 'envelope', label: 'Sealed Envelope' },
  { id: 'kiss', label: 'Lip Mark' },
  { id: 'lipstick', label: 'Lipstick' },
  { id: 'rubber-stamp', label: 'Rubber Stamp' },
  { id: 'stamp', label: 'Sealed Document' },
  { id: 'skull', label: 'Skull & Candle' }
]

const CASE_STICKER_IDS = new Set(CASE_STICKERS.map((s) => s.id))

export function isCaseStickerId(value: unknown): value is string {
  return typeof value === 'string' && CASE_STICKER_IDS.has(value)
}

export function caseStickerLabel(stickerId: string): string {
  return CASE_STICKERS.find((s) => s.id === stickerId)?.label ?? 'Sticker'
}

/**
 * A fully normalized Case Files hub (schemaVersion 2). Mutators accept any
 * `Easel` (they normalize first) and always return a `CaseHub`, so callers get
 * non-optional folders/events after the first touch.
 */
export interface CaseHub extends Easel {
  schemaVersion: number
  folders: CaseFolder[]
  events: CaseEvent[]
  gcalClientId: string
  activeFolderId: string | null
  tableStickers: CaseSticker[]
}

const CAPTURE_REFRESH_OPTIONS = [0, 30, 120, 300] as const

// ---------------------------------------------------------------------------
// Small type guards / coercion helpers
// ---------------------------------------------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCasePriority(value: unknown): value is CasePriority {
  return value === 'critical' || value === 'high' || value === 'medium' || value === 'low'
}

function isCaseCardType(value: unknown): value is CaseCardType {
  return typeof value === 'string' && (CASE_CARD_TYPES as string[]).includes(value)
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** Accepts #rgb / #rrggbb only and returns lowercase #rrggbb. */
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const s = value.trim()
  const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(s)
  if (!m) return null
  const hex = m[1].toLowerCase()
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
  }
  return `#${hex}`
}

function textColorForFolder(color: string, index = 0): string {
  const palette = FOLDER_COLORS.find((c) => c.hex === color)
  if (palette) return palette.text
  // Unknown custom colour: pick light text for dark fills, dark for light.
  const r = parseInt(color.slice(1, 3), 16)
  const g = parseInt(color.slice(3, 5), 16)
  const b = parseInt(color.slice(5, 7), 16)
  if (!Number.isFinite(r + g + b)) return FOLDER_COLORS[index % FOLDER_COLORS.length].text
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.6 ? '#1c1815' : '#e8dcc8'
}

function randomSuffix(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  try {
    if (c && typeof c.randomUUID === 'function') return c.randomUUID().replace(/-/g, '').slice(0, 10)
  } catch {
    // fall through to Math.random
  }
  return Math.random().toString(36).slice(2, 12)
}

/** Collision-resistant id for folders, cards, links and local events. */
export function createCaseId(prefix = 'c'): string {
  return `${prefix}-${Date.now().toString(36)}-${randomSuffix()}`
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

// ---------------------------------------------------------------------------
// URL / asset sanitizers
// ---------------------------------------------------------------------------

/**
 * Normalizes user input to a canonical http(s) URL. Anything else - including
 * `javascript:`, `data:`, `file:`, `vbscript:` and `mailto:` - returns null so
 * it can never reach an href, iframe src or image src.
 */
export function normalizeCaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 4096) return null
  // Reject embedded control characters outright.
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname) return null
    return url.href
  } catch {
    return null
  }
}

/**
 * Finalizes a URL field the user is typing into: empty stays empty, an input
 * without a scheme gets `https://`, and non-http(s) values are rejected (null).
 */
export function finalizeCaseUrlInput(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().slice(0, 2048)
  if (!trimmed) return ''
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return normalizeCaseUrl(trimmed)
  return normalizeCaseUrl(`https://${trimmed.replace(/^\/+/, '')}`)
}

/** Hostname without a leading `www.` for display/title fallbacks. */
export function urlHostname(raw: unknown): string {
  const url = normalizeCaseUrl(raw)
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./i, '') || url
  } catch {
    return ''
  }
}

/** Only raster `data:image/...;base64,` payloads (legacy captures, inline fallback). */
export function normalizeCaseAssetDataUrl(
  raw: unknown,
  maxChars: number = CASE_LIMITS.inlineImageChars
): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (s.length <= 32 || s.length > maxChars) return null
  if (!/^data:image\/(png|jpe?g|gif|webp|avif|bmp|x-icon);base64,[a-z0-9+/=\s]+$/i.test(s)) return null
  return s
}

/** Inline data URL accepted inside an export bundle (image or PDF attachment). */
function normalizeCaseExportDataUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (s.length <= 32 || s.length > 20_000_000) return null
  if (
    !/^data:(image\/(png|jpe?g|gif|webp|avif|bmp|x-icon)|application\/pdf);base64,[a-z0-9+/=\s]+$/i.test(
      s
    )
  ) {
    return null
  }
  return s
}

const ASSET_ID_RE = /^[A-Za-z0-9_-]{4,80}$/

export function isCaseAssetId(value: unknown): value is string {
  return typeof value === 'string' && ASSET_ID_RE.test(value)
}

export function normalizeGcalClientId(value: unknown): string {
  if (typeof value !== 'string') return ''
  const s = value.trim()
  if (!s || s.length > 200 || !/^[A-Za-z0-9._-]+$/.test(s)) return ''
  return s
}

function normalizeRefreshInterval(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  // Snap to the supported presets so timers stay predictable.
  let best: number = CAPTURE_REFRESH_OPTIONS[1]
  for (const option of CAPTURE_REFRESH_OPTIONS) {
    if (option > 0 && n >= option) best = option
  }
  return best
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/**
 * Defensive normalization of one card. Handles current cards, legacy notes and
 * legacy live-capture snapshots, and strips unsafe URLs. `finalizeUrls: false`
 * skips URL finalization so link/webpage inputs can be edited while typing.
 */
export function normalizeCaseCard(
  raw: unknown,
  index = 0,
  opts: { finalizeUrls?: boolean } = {}
): CaseCard {
  const r = isRecord(raw) ? raw : {}
  const finalize = opts.finalizeUrls !== false
  const type: CaseCardType = isCaseCardType(r.type) ? r.type : 'sticky'
  const priority: CasePriority = isCasePriority(r.priority) ? r.priority : 'medium'
  const title =
    typeof r.title === 'string'
      ? r.title.replace(/[\r\n]+/g, ' ').slice(0, CASE_LIMITS.cardTitleLength)
      : ''
  let content = typeof r.content === 'string' ? r.content.slice(0, CASE_LIMITS.cardContentLength) : ''

  if (type === 'image') {
    // Image cards hold a remote http(s) URL in `content`; uploads use assets.
    content = normalizeCaseUrl(content) ?? ''
  } else if (type === 'webpage' || type === 'link') {
    if (finalize) {
      const finalized = finalizeCaseUrlInput(content)
      content = finalized ?? (type === 'webpage' ? 'https://example.com/' : '')
    } else {
      content = content.slice(0, 2048)
    }
  } else if (type === 'capture') {
    content = ''
  }

  const rawId = typeof r.id === 'string' ? r.id.trim() : ''
  const card: CaseCard = {
    id: rawId && rawId.length <= 80 ? rawId : `c-${index}`,
    type,
    title,
    content,
    x: clampNumber(r.x, -100000, 100000, 110 + index * 26),
    y: clampNumber(r.y, -100000, 100000, 90 + index * 26),
    rot: clampNumber(r.rot, -12, 12, 0),
    priority
  }

  if (type === 'note' && r.expanded === true) card.expanded = true

  if (type === 'image' || type === 'pdf') {
    if (isCaseAssetId(r.assetId)) {
      card.assetId = r.assetId
      card.assetName =
        typeof r.assetName === 'string' && r.assetName.trim()
          ? r.assetName.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
          : type === 'pdf'
            ? 'Document.pdf'
            : 'Image'
      card.assetMime =
        typeof r.assetMime === 'string' && r.assetMime.trim()
          ? r.assetMime.trim().slice(0, 80)
          : type === 'pdf'
            ? 'application/pdf'
            : 'application/octet-stream'
    }
    if (type === 'image') {
      const inline = normalizeCaseAssetDataUrl(r.assetDataUrl)
      if (inline) card.assetDataUrl = inline
    }
  }

  if (type === 'capture') {
    const url = normalizeCaseUrl(r.url) ?? normalizeCaseUrl(r.content)
    if (url) card.url = url
    const snapshot = normalizeCaseAssetDataUrl(r.snapshotDataUrl)
    if (snapshot) card.snapshotDataUrl = snapshot
    const capturedAt = Number(r.lastCapturedAt)
    if (Number.isFinite(capturedAt) && capturedAt > 0) card.lastCapturedAt = capturedAt
    card.refreshIntervalSec = normalizeRefreshInterval(r.refreshIntervalSec)
  }

  return card
}

/** Normalizes a folder's card list and guarantees unique ids inside it. */
export function normalizeCaseCards(rawCards: unknown[]): CaseCard[] {
  const out: CaseCard[] = []
  const seen = new Set<string>()
  rawCards.forEach((item, i) => {
    if (out.length >= CASE_LIMITS.cardsPerFolder) return
    if (!isRecord(item)) return
    const card = normalizeCaseCard(item, i)
    if (seen.has(card.id)) card.id = createCaseId('c')
    seen.add(card.id)
    out.push(card)
  })
  return out
}

// ---------------------------------------------------------------------------
// Links (red strings)
// ---------------------------------------------------------------------------

/**
 * Normalizes strings for a folder: both endpoints must be existing cards,
 * self-links and duplicates (either direction) are dropped, and link ids are
 * made unique. Dangling links are removed rather than kept as ghosts.
 */
export function normalizeCaseLinks(rawLinks: unknown[], cardIds: Set<string>): CaseLink[] {
  const out: CaseLink[] = []
  const seenPairs = new Set<string>()
  const seenIds = new Set<string>()
  for (const item of rawLinks) {
    if (out.length >= CASE_LIMITS.linksPerFolder) break
    if (!isRecord(item)) continue
    const from = typeof item.from === 'string' ? item.from : ''
    const to = typeof item.to === 'string' ? item.to : ''
    if (!from || !to || from === to) continue
    if (!cardIds.has(from) || !cardIds.has(to)) continue
    const pairKey = from < to ? `${from}\u0000${to}` : `${to}\u0000${from}`
    if (seenPairs.has(pairKey)) continue
    seenPairs.add(pairKey)
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : ''
    if (!id || seenIds.has(id)) id = createCaseId('l')
    seenIds.add(id)
    out.push({ id, from, to })
  }
  return out
}

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

function normalizeFolderName(raw: unknown, fallback = 'UNTITLED'): string {
  if (typeof raw !== 'string') return fallback
  const s = raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, CASE_LIMITS.nameLength)
  return s || fallback
}

/**
 * Normalizes a sticker list: unknown artwork ids are dropped, positions/sizes/
 * rotations are clamped, ids are made unique and the per-surface cap applies.
 * Returns [] for anything that is not an array.
 */
export function normalizeCaseStickers(rawStickers: unknown[]): CaseSticker[] {
  const out: CaseSticker[] = []
  if (!Array.isArray(rawStickers)) return out
  const seen = new Set<string>()
  for (const item of rawStickers) {
    if (out.length >= CASE_LIMITS.stickers) break
    if (!isRecord(item)) continue
    if (!isCaseStickerId(item.sticker)) continue
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : ''
    if (!id || seen.has(id)) id = createCaseId('s')
    seen.add(id)
    const coord = CASE_LIMITS.stickerCoord
    out.push({
      id,
      sticker: item.sticker,
      x: Math.round(clampNumber(item.x, -coord, coord, 0)),
      y: Math.round(clampNumber(item.y, -coord, coord, 0)),
      size: Math.round(
        clampNumber(
          item.size,
          CASE_LIMITS.stickerMinSize,
          CASE_LIMITS.stickerMaxSize,
          CASE_LIMITS.stickerDefaultSize
        )
      ),
      rot: Math.round(clampNumber(item.rot, -180, 180, 0) * 10) / 10
    })
  }
  return out
}

/** Fresh ids for a sticker list (used when importing so repeats never collide). */
function rekeyStickers(stickers: CaseSticker[]): CaseSticker[] {
  return stickers.map((s) => ({ ...s, id: createCaseId('s') }))
}

export function createDefaultFolder(): CaseFolder {
  return {
    id: createCaseId('f'),
    name: 'CASE FILES',
    color: FOLDER_COLORS[0].hex,
    textColor: FOLDER_COLORS[0].text,
    tabOffset: 6,
    cards: [],
    links: [],
    stickers: []
  }
}

export function normalizeCaseFolder(raw: unknown, index = 0): CaseFolder {
  const r = isRecord(raw) ? raw : {}
  const cards = normalizeCaseCards(Array.isArray(r.cards) ? r.cards : [])
  const links = normalizeCaseLinks(
    Array.isArray(r.links) ? r.links : [],
    new Set(cards.map((c) => c.id))
  )
  const color = normalizeHexColor(r.color) ?? FOLDER_COLORS[index % FOLDER_COLORS.length].hex
  const textColor = normalizeHexColor(r.textColor) ?? textColorForFolder(color, index)
  const id =
    typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : createCaseId('f')
  return {
    id,
    name: normalizeFolderName(r.name),
    color,
    textColor,
    tabOffset: clampNumber(r.tabOffset, 0, 80, (index * 22 + 6) % 58),
    cards,
    links,
    stickers: normalizeCaseStickers(Array.isArray(r.stickers) ? r.stickers : [])
  }
}

/** Normalizes a folder list: per-folder ids become unique, invalid entries dropped. */
export function normalizeCaseFolders(rawFolders: unknown[]): CaseFolder[] {
  const out: CaseFolder[] = []
  const seenIds = new Set<string>()
  rawFolders.forEach((item, i) => {
    if (out.length >= CASE_LIMITS.folders) return
    if (!isRecord(item)) return
    const folder = normalizeCaseFolder(item, i)
    if (seenIds.has(folder.id)) folder.id = createCaseId('f')
    seenIds.add(folder.id)
    out.push(folder)
  })
  return out
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export function normalizeCaseEvents(rawEvents: unknown[]): CaseEvent[] {
  const out: CaseEvent[] = []
  const seen = new Set<string>()
  for (const item of rawEvents) {
    if (out.length >= CASE_LIMITS.events) break
    if (!isRecord(item)) continue
    if (typeof item.text !== 'string') continue
    const text = item.text.replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!text) continue
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : ''
    if (!id || seen.has(id)) id = createCaseId('ev')
    seen.add(id)
    const ev: CaseEvent = { id, text }
    if (typeof item.date === 'string' && item.date.trim()) ev.date = item.date.trim().slice(0, 40)
    out.push(ev)
  }
  return out
}

// ---------------------------------------------------------------------------
// Hub (Easel record) + legacy migration
// ---------------------------------------------------------------------------

function folderFromLegacyItems(rawItems: unknown[], hubTitle: string): CaseFolder {
  const base = createDefaultFolder()
  const name = normalizeFolderName(hubTitle, 'EVIDENCE')
  const cards: CaseCard[] = []
  rawItems.forEach((item, i) => {
    if (cards.length >= CASE_LIMITS.cardsPerFolder) return
    if (!isRecord(item)) return
    const isCapture = item.type === 'capture'
    // Only live captures and notes were ever rendered by the legacy Easel;
    // other legacy kinds (text/link/shape) are folded into notes.
    const raw = isCapture
      ? {
          id: item.id,
          type: 'capture',
          title: item.title,
          x: item.x,
          y: item.y,
          url: item.url,
          snapshotDataUrl: item.snapshotDataUrl,
          lastCapturedAt: item.lastCapturedAt,
          refreshIntervalSec: item.refreshIntervalSec
        }
      : {
          id: item.id,
          type: 'note',
          title: item.title,
          content:
            typeof item.content === 'string' && item.content
              ? item.content
              : typeof item.url === 'string'
                ? item.url
                : '',
          x: item.x,
          y: item.y
        }
    const card = normalizeCaseCard(raw, i)
    cards.push(card)
  })
  return { ...base, name, cards, links: [] }
}

/** True when a stored record still uses the pre-Case-Files shape. */
export function isLegacyEaselRecord(raw: unknown): boolean {
  if (!isRecord(raw)) return false
  return raw.schemaVersion !== CASE_SCHEMA_VERSION || !Array.isArray(raw.folders)
}

/**
 * One-time migration plan for the renderer: lists which stored Easel records
 * still need to be rewritten as Case Files hubs.
 */
export function planEaselMigration(easels: unknown[]): { legacyIds: string[] } {
  const legacyIds: string[] = []
  if (!Array.isArray(easels)) return { legacyIds }
  for (const raw of easels) {
    if (isLegacyEaselRecord(raw) && isRecord(raw) && typeof raw.id === 'string' && raw.id) {
      legacyIds.push(raw.id)
    }
  }
  return { legacyIds }
}

/**
 * Converts any stored Easel record (legacy v1 or Case Files v2, clean or
 * corrupted) into a valid Case Files hub. Legacy `items` become cards inside a
 * single folder named after the old Easel; a hub always keeps >= 1 folder.
 */
export function ensureCaseFilesHub(raw: unknown): CaseHub {
  const r = isRecord(raw) ? raw : {}
  const id =
    typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : createCaseId('easel')
  const title =
    typeof r.title === 'string' && r.title.trim()
      ? r.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
      : 'Case Files'
  const spaceId = typeof r.spaceId === 'string' ? r.spaceId : ''
  const backgroundColor = normalizeHexColor(r.backgroundColor) ?? '#211a16'
  const updatedAt =
    typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0

  let folders: CaseFolder[]
  if (Array.isArray(r.folders)) {
    folders = normalizeCaseFolders(r.folders)
  } else {
    folders = [folderFromLegacyItems(Array.isArray(r.items) ? r.items : [], title)]
  }
  if (folders.length === 0) folders = [createDefaultFolder()]

  const activeFolderId =
    typeof r.activeFolderId === 'string' && folders.some((f) => f.id === r.activeFolderId)
      ? r.activeFolderId
      : null

  return {
    id,
    spaceId,
    title,
    backgroundColor,
    updatedAt,
    schemaVersion: CASE_SCHEMA_VERSION,
    folders,
    events: normalizeCaseEvents(Array.isArray(r.events) ? r.events : []),
    gcalClientId: normalizeGcalClientId(r.gcalClientId),
    activeFolderId,
    tableStickers: normalizeCaseStickers(Array.isArray(r.tableStickers) ? r.tableStickers : [])
  }
}

/** Alias used by the migration hook + tests: legacy record -> Case Files hub. */
export function migrateEaselRecord(raw: unknown): CaseHub {
  return ensureCaseFilesHub(raw)
}

/** Title stored on the hub/tab: trimmed, capped, never empty. */
export function normalizeCaseTitle(raw: unknown, fallback = 'Case Files'): string {
  if (typeof raw !== 'string') return fallback
  const s = raw.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
  return s || fallback
}

/** First-run hub content: four stacked dossiers with a wired-up example board. */
export function createStarterCaseHub(opts: {
  id: string
  spaceId: string
  title: string
  now?: number
}): CaseHub {
  const welcomeId = 'f-welcome'
  const priorityId = 'f-priority'
  const researchId = 'f-research'
  const batchId = 'f-batch2'
  return {
    id: opts.id,
    spaceId: opts.spaceId,
    title: opts.title || 'Case Files',
    backgroundColor: '#211a16',
    updatedAt: opts.now ?? Date.now(),
    schemaVersion: CASE_SCHEMA_VERSION,
    activeFolderId: null,
    gcalClientId: '',
    tableStickers: [],
    events: [
      { id: 'ev-welcome-1', text: 'Review Case Files', date: 'Today' },
      { id: 'ev-welcome-2', text: 'Connect evidence with red strings', date: 'Tomorrow' }
    ],
    folders: [
      {
        id: welcomeId,
        name: 'WELCOME',
        color: FOLDER_COLORS[0].hex,
        textColor: FOLDER_COLORS[0].text,
        tabOffset: 4,
        cards: [
          {
            id: 'c-welcome-1',
            type: 'sticky',
            title: 'Core Lead',
            content:
              'Click the red pin on top of any card, then click another pin to tie them together.',
            x: 110,
            y: 90,
            rot: -2.2,
            priority: 'critical'
          },
          {
            id: 'c-welcome-2',
            type: 'note',
            title: 'Case Overview',
            content:
              'Use the Priority dropdown on each card. The right panel auto-builds your hierarchy tree.',
            x: 390,
            y: 165,
            rot: 1.8,
            priority: 'high'
          },
          {
            id: 'c-welcome-3',
            type: 'link',
            title: 'Reference Link',
            content: 'https://example.com/',
            x: 220,
            y: 315,
            rot: -1.1,
            priority: 'medium'
          }
        ],
        links: [
          { id: 'l-welcome-1', from: 'c-welcome-1', to: 'c-welcome-2' },
          { id: 'l-welcome-2', from: 'c-welcome-2', to: 'c-welcome-3' }
        ],
        stickers: []
      },
      {
        id: priorityId,
        name: 'PRIORITY',
        color: FOLDER_COLORS[1].hex,
        textColor: FOLDER_COLORS[1].text,
        tabOffset: 38,
        cards: [
          {
            id: 'c-priority-1',
            type: 'sticky',
            title: 'Main Objective',
            content: 'Track high-priority deadlines and connect supporting docs here.',
            x: 150,
            y: 120,
            rot: 1.5,
            priority: 'critical'
          }
        ],
        links: [],
        stickers: []
      },
      {
        id: researchId,
        name: 'RESEARCH',
        color: FOLDER_COLORS[2].hex,
        textColor: FOLDER_COLORS[2].text,
        tabOffset: 54,
        cards: [],
        links: [],
        stickers: []
      },
      {
        id: batchId,
        name: 'BATCH 2',
        color: FOLDER_COLORS[3].hex,
        textColor: FOLDER_COLORS[3].text,
        tabOffset: 10,
        cards: [],
        links: [],
        stickers: []
      }
    ]
  }
}

// ---------------------------------------------------------------------------
// Pure hub transitions
// ---------------------------------------------------------------------------

function asHub(hub: Easel): CaseHub {
  if (
    hub &&
    typeof hub === 'object' &&
    hub.schemaVersion === CASE_SCHEMA_VERSION &&
    Array.isArray(hub.folders) &&
    hub.folders.length > 0 &&
    hub.folders.every((f) => isRecord(f) && Array.isArray(f.stickers)) &&
    Array.isArray(hub.events) &&
    typeof hub.gcalClientId === 'string' &&
    (hub.activeFolderId === null || typeof hub.activeFolderId === 'string') &&
    Array.isArray(hub.tableStickers)
  ) {
    // Already a complete hub: keep the same reference so no-op transitions can
    // return the input untouched (cheap React bail-outs and identity checks).
    return hub as CaseHub
  }
  return ensureCaseFilesHub(hub)
}

function withFolders(hub: CaseHub, folders: CaseFolder[]): CaseHub {
  const nextFolders = folders.length ? folders : [createDefaultFolder()]
  const activeFolderId =
    hub.activeFolderId && nextFolders.some((f) => f.id === hub.activeFolderId)
      ? hub.activeFolderId
      : null
  return {
    ...hub,
    schemaVersion: CASE_SCHEMA_VERSION,
    folders: nextFolders,
    events: hub.events,
    gcalClientId: hub.gcalClientId,
    activeFolderId
  }
}

function mapFolder(hub: Easel, folderId: string, fn: (folder: CaseFolder) => CaseFolder): CaseHub {
  const base = asHub(hub)
  let changed = false
  const folders = base.folders.map((folder) => {
    if (folder.id !== folderId) return folder
    const next = fn(folder)
    if (next !== folder) changed = true
    return next
  })
  return changed ? { ...base, folders } : base
}

export function setCaseHubTitle(hub: Easel, title: string): CaseHub {
  const base = asHub(hub)
  return { ...base, title: typeof title === 'string' ? title.slice(0, 120) : '' }
}

export function setCaseHubBackground(hub: Easel, color: string): CaseHub {
  const base = asHub(hub)
  return { ...base, backgroundColor: normalizeHexColor(color) ?? base.backgroundColor }
}

/** Opens a folder on the board, or returns to the hub with `null`. */
export function openCaseFolder(hub: Easel, folderId: string | null): CaseHub {
  const base = asHub(hub)
  const activeFolderId =
    folderId && base.folders.some((f) => f.id === folderId) ? folderId : null
  return activeFolderId === (base.activeFolderId ?? null) ? base : { ...base, activeFolderId }
}

/** Adds a stacked folder (created from the hub "New Folder" modal). */
export function addCaseFolder(hub: Easel, input: { name: string; colorHex?: string }): CaseHub {
  const base = asHub(hub)
  if (base.folders.length >= CASE_LIMITS.folders) return base
  const palette = FOLDER_COLORS[base.folders.length % FOLDER_COLORS.length]
  const color = normalizeHexColor(input.colorHex) ?? palette.hex
  const folder: CaseFolder = {
    id: createCaseId('f'),
    name: normalizeFolderName(input.name),
    color,
    textColor: textColorForFolder(color, base.folders.length),
    tabOffset: (base.folders.length * 19 + 6) % 55,
    cards: [],
    links: [],
    stickers: []
  }
  return { ...base, folders: [...base.folders, folder] }
}

/** Renames and/or recolors a folder; keeps its cards and strings untouched. */
export function updateCaseFolder(
  hub: Easel,
  folderId: string,
  patch: { name?: string; colorHex?: string }
): CaseHub {
  return mapFolder(hub, folderId, (folder) => {
    const color = normalizeHexColor(patch.colorHex) ?? folder.color
    const name = patch.name !== undefined ? normalizeFolderName(patch.name) : folder.name
    const textColor = color === folder.color ? folder.textColor : textColorForFolder(color)
    if (name === folder.name && color === folder.color && textColor === folder.textColor) {
      return folder
    }
    return { ...folder, name, color, textColor }
  })
}

/**
 * Reorders the folder stack: `delta` -1 moves the folder one step earlier
 * (higher in the stack), +1 one step later. Out-of-range moves are no-ops.
 */
export function moveCaseFolder(hub: Easel, folderId: string, delta: number): CaseHub {
  const base = asHub(hub)
  const idx = base.folders.findIndex((f) => f.id === folderId)
  if (idx < 0) return base
  const target = idx + (delta < 0 ? -1 : delta > 0 ? 1 : 0)
  if (target === idx || target < 0 || target >= base.folders.length) return base
  const folders = base.folders.slice()
  const [moved] = folders.splice(idx, 1)
  folders.splice(target, 0, moved)
  return withFolders(base, folders)
}

/**
 * Deletes a folder. The last remaining folder is never removed: deleting it
 * clears its contents and falls back to a fresh default folder. If the open
 * folder is deleted the hub returns to the folder stack (`activeFolderId: null`).
 */
export function deleteCaseFolder(hub: Easel, folderId: string): CaseHub {
  const base = asHub(hub)
  const remaining = base.folders.filter((f) => f.id !== folderId)
  if (remaining.length === base.folders.length) return base
  const folders = remaining.length > 0 ? remaining : [createDefaultFolder()]
  const activeFolderId =
    base.activeFolderId === folderId || !folders.some((f) => f.id === base.activeFolderId)
      ? null
      : (base.activeFolderId ?? null)
  return { ...base, folders, activeFolderId }
}

// ---- Cards ----------------------------------------------------------------

/** Grid seed used when a card is created without a viewport position (capture, context-menu pin). */
export function seedNextCardPosition(cards: CaseCard[]): { x: number; y: number } {
  const n = cards.length % 6
  return { x: 90 + n * 44, y: 90 + n * 40 }
}

export function addCaseCard(hub: Easel, folderId: string, card: CaseCard): CaseHub {
  const base = asHub(hub)
  let normalized: CaseCard
  try {
    normalized = normalizeCaseCard(cloneJson(card), 0)
  } catch {
    return base
  }
  return mapFolder(base, folderId, (folder) => {
    if (folder.cards.length >= CASE_LIMITS.cardsPerFolder) return folder
    const cards = folder.cards.some((c) => c.id === normalized.id)
      ? [...folder.cards, { ...normalized, id: createCaseId('c') }]
      : [...folder.cards, normalized]
    return { ...folder, cards }
  })
}

export function updateCaseCard(
  hub: Easel,
  folderId: string,
  cardId: string,
  patch: Partial<CaseCard>,
  opts: { finalizeUrls?: boolean } = {}
): CaseHub {
  return mapFolder(hub, folderId, (folder) => {
    const idx = folder.cards.findIndex((c) => c.id === cardId)
    if (idx < 0) return folder
    const prev = folder.cards[idx]
    const merged = { ...prev, ...patch, id: prev.id, type: prev.type }
    // Type-specific fields can never be smuggled in through a generic patch.
    if (prev.type !== 'capture') {
      delete merged.url
      delete merged.snapshotDataUrl
      delete merged.lastCapturedAt
      delete merged.refreshIntervalSec
    }
    if (prev.type !== 'note') delete merged.expanded
    if (prev.type !== 'image' && prev.type !== 'pdf') {
      delete merged.assetId
      delete merged.assetName
      delete merged.assetMime
      delete merged.assetDataUrl
    }
    let next = normalizeCaseCard(merged, 0, opts)
    // Keep optional fields that normalization intentionally drops for editing.
    if (opts.finalizeUrls === false && (prev.type === 'webpage' || prev.type === 'link')) {
      next = { ...next, content: String(patch.content ?? prev.content).slice(0, 2048) }
    }
    const cards = folder.cards.slice()
    cards[idx] = next
    return { ...folder, cards }
  })
}

/** Removes a card and every red string attached to it. */
export function deleteCaseCard(hub: Easel, folderId: string, cardId: string): CaseHub {
  return mapFolder(hub, folderId, (folder) => {
    if (!folder.cards.some((c) => c.id === cardId)) return folder
    return {
      ...folder,
      cards: folder.cards.filter((c) => c.id !== cardId),
      links: folder.links.filter((l) => l.from !== cardId && l.to !== cardId)
    }
  })
}

// ---- Links ----------------------------------------------------------------

/**
 * Ties two pins together. The pair is deduplicated regardless of direction,
 * self-links and unknown card ids are ignored, and the folder cap is enforced.
 */
export function addCaseLink(hub: Easel, folderId: string, from: string, to: string): CaseHub {
  return mapFolder(hub, folderId, (folder) => {
    if (!from || !to || from === to) return folder
    if (folder.links.length >= CASE_LIMITS.linksPerFolder) return folder
    const ids = new Set(folder.cards.map((c) => c.id))
    if (!ids.has(from) || !ids.has(to)) return folder
    const exists = folder.links.some(
      (l) => (l.from === from && l.to === to) || (l.from === to && l.to === from)
    )
    if (exists) return folder
    return { ...folder, links: [...folder.links, { id: createCaseId('l'), from, to }] }
  })
}

export function removeCaseLink(hub: Easel, folderId: string, linkId: string): CaseHub {
  return mapFolder(hub, folderId, (folder) => {
    if (!folder.links.some((l) => l.id === linkId)) return folder
    return { ...folder, links: folder.links.filter((l) => l.id !== linkId) }
  })
}

// ---- Stickers ---------------------------------------------------------------

/** Where a decorative sticker lives: on the hub table or on a folder's board. */
export type CaseStickerTarget = { surface: 'table' } | { surface: 'board'; folderId: string }

export interface CaseStickerInput {
  sticker: string
  x: number
  y: number
  size?: number
  rot?: number
}

function mapStickers(
  hub: Easel,
  target: CaseStickerTarget,
  fn: (stickers: CaseSticker[]) => CaseSticker[]
): CaseHub {
  const base = asHub(hub)
  if (target.surface === 'table') {
    const next = fn(base.tableStickers)
    return next === base.tableStickers ? base : { ...base, tableStickers: next }
  }
  return mapFolder(base, target.folderId, (folder) => {
    const next = fn(folder.stickers)
    return next === folder.stickers ? folder : { ...folder, stickers: next }
  })
}

/** Pins a sticker on the table or a board; unknown artwork and full surfaces are ignored. */
export function addCaseSticker(
  hub: Easel,
  target: CaseStickerTarget,
  input: CaseStickerInput
): CaseHub {
  return mapStickers(hub, target, (stickers) => {
    if (stickers.length >= CASE_LIMITS.stickers) return stickers
    const normalized = normalizeCaseStickers([
      {
        id: createCaseId('s'),
        sticker: input?.sticker,
        x: input?.x,
        y: input?.y,
        size: input?.size ?? CASE_LIMITS.stickerDefaultSize,
        rot: input?.rot ?? 0
      }
    ])
    if (normalized.length === 0) return stickers
    return [...stickers, normalized[0]]
  })
}

/** Moves / resizes / rotates (or swaps the artwork of) an existing sticker. */
export function updateCaseSticker(
  hub: Easel,
  target: CaseStickerTarget,
  stickerId: string,
  patch: Partial<Pick<CaseSticker, 'sticker' | 'x' | 'y' | 'size' | 'rot'>>
): CaseHub {
  return mapStickers(hub, target, (stickers) => {
    const idx = stickers.findIndex((s) => s.id === stickerId)
    if (idx < 0) return stickers
    const prev = stickers[idx]
    const merged: CaseSticker = {
      id: prev.id,
      sticker: patch.sticker !== undefined && isCaseStickerId(patch.sticker) ? patch.sticker : prev.sticker,
      x: patch.x !== undefined ? patch.x : prev.x,
      y: patch.y !== undefined ? patch.y : prev.y,
      size: patch.size !== undefined ? patch.size : prev.size,
      rot: patch.rot !== undefined ? patch.rot : prev.rot
    }
    const next = normalizeCaseStickers([merged])[0]
    if (!next) return stickers
    if (
      next.x === prev.x &&
      next.y === prev.y &&
      next.size === prev.size &&
      next.rot === prev.rot &&
      next.sticker === prev.sticker
    ) {
      return stickers
    }
    const out = stickers.slice()
    out[idx] = next
    return out
  })
}

/** Removes a sticker from the table or a board; unknown ids are no-ops. */
export function removeCaseSticker(
  hub: Easel,
  target: CaseStickerTarget,
  stickerId: string
): CaseHub {
  return mapStickers(hub, target, (stickers) => {
    if (!stickers.some((s) => s.id === stickerId)) return stickers
    return stickers.filter((s) => s.id !== stickerId)
  })
}

// ---- Calendar ---------------------------------------------------------------

export function addCaseEvent(hub: Easel, text: string, date?: string): CaseHub {
  const base = asHub(hub)
  const clean = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  if (!clean || base.events.length >= CASE_LIMITS.events) return base
  const ev: CaseEvent = { id: createCaseId('ev'), text: clean }
  const d = typeof date === 'string' ? date.trim().slice(0, 40) : ''
  if (d) ev.date = d
  return { ...base, events: [ev, ...base.events] }
}

export function removeCaseEvent(hub: Easel, eventId: string): CaseHub {
  const base = asHub(hub)
  if (!base.events.some((e) => e.id === eventId)) return base
  return { ...base, events: base.events.filter((e) => e.id !== eventId) }
}

export function setGcalClientId(hub: Easel, clientId: string): CaseHub {
  const base = asHub(hub)
  const next = normalizeGcalClientId(clientId)
  return next === base.gcalClientId ? base : { ...base, gcalClientId: next }
}

// ---- Browser integration ("Add current tab" / context-menu "Pin to Easel") ---

/**
 * Pins a page or link URL into the hub's active folder (or its first folder)
 * as a live webpage card, or a link card when `kind: 'link'`. Non-http(s)
 * URLs are rejected and leave the hub untouched.
 */
export function pinUrlToEaselHub(
  hub: Easel,
  input: { url: string; title?: string; kind?: 'webpage' | 'link' }
): CaseHub {
  const base = asHub(hub)
  const url = normalizeCaseUrl(input.url)
  if (!url) return base
  const kind: CaseCardType = input.kind === 'link' ? 'link' : 'webpage'
  const title =
    typeof input.title === 'string' && input.title.trim()
      ? input.title.replace(/[\r\n]+/g, ' ').trim().slice(0, CASE_LIMITS.cardTitleLength)
      : urlHostname(url) || 'Webpage Preview'
  const folderId =
    base.activeFolderId && base.folders.some((f) => f.id === base.activeFolderId)
      ? base.activeFolderId
      : base.folders[0]?.id
  if (!folderId) return base
  return mapFolder(base, folderId, (folder) => {
    if (folder.cards.length >= CASE_LIMITS.cardsPerFolder) return folder
    const pos = seedNextCardPosition(folder.cards)
    const card = normalizeCaseCard(
      { id: createCaseId('c'), type: kind, title, content: url, x: pos.x, y: pos.y, rot: 0, priority: 'medium' },
      0
    )
    return { ...folder, cards: [...folder.cards, card] }
  })
}

// ---- Search -----------------------------------------------------------------

/** Live board search: title, body/URL, type and priority (case-insensitive). */
export function cardMatchesSearch(card: CaseCard, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const haystack = `${card.title} ${card.content} ${card.url ?? ''} ${card.type} ${card.priority}`.toLowerCase()
  return q.split(/\s+/).every((token) => haystack.includes(token))
}

// ---- Export / import ----------------------------------------------------------

export interface CaseFilesExport {
  app: typeof CASE_EXPORT_APP
  version: typeof CASE_EXPORT_VERSION
  exportedAt: string
  hub: {
    title: string
    events: CaseEvent[]
    gcalClientId: string
    /** Decorative stickers on the hub table surface. */
    tableStickers: CaseSticker[]
  }
  folders: CaseFolder[]
  /** assetId -> data URL for uploaded images / PDFs referenced by the cards. */
  assets: Record<string, string>
}

/**
 * Serializes a hub (folders, cards, strings, events) into a portable JSON
 * document. `assets` maps assetId -> data URL; only assets still referenced
 * by a card are embedded.
 */
export function buildCaseFilesExport(hub: Easel, assets: Record<string, string> = {}): string {
  const h = ensureCaseFilesHub(hub)
  const used: Record<string, string> = {}
  const folders: CaseFolder[] = h.folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    color: folder.color,
    textColor: folder.textColor,
    tabOffset: folder.tabOffset,
    cards: folder.cards.map((card) => {
      const out: CaseCard = { ...card }
      const inline = card.assetId ? normalizeCaseExportDataUrl(assets[card.assetId]) : null
      if (inline && card.assetId) {
        used[card.assetId] = inline
        // The asset travels in `assets`; don't duplicate an inline fallback.
        delete out.assetDataUrl
      }
      return out
    }),
    links: folder.links.map((l) => ({ ...l })),
    stickers: folder.stickers.map((s) => ({ ...s }))
  }))
  const doc: CaseFilesExport = {
    app: CASE_EXPORT_APP,
    version: CASE_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    hub: {
      title: h.title,
      events: h.events,
      gcalClientId: h.gcalClientId,
      tableStickers: h.tableStickers.map((s) => ({ ...s }))
    },
    folders,
    assets: used
  }
  return JSON.stringify(doc, null, 1)
}

/**
 * Validates and sanitizes an exported Case Files document. Returns null when
 * the text is not a Case Files export or contains no usable folders. Card ids
 * are regenerated here (links are remapped) so repeated imports never collide.
 */
export function parseCaseFilesExport(text: string): CaseFilesExport | null {
  if (typeof text !== 'string' || !text || text.length > CASE_LIMITS.exportTextLength) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed) || parsed.app !== CASE_EXPORT_APP || parsed.version !== CASE_EXPORT_VERSION) {
    return null
  }
  if (!Array.isArray(parsed.folders) || parsed.folders.length === 0) return null

  const folders: CaseFolder[] = []
  for (const rawFolder of parsed.folders) {
    if (folders.length >= CASE_LIMITS.folders) break
    if (!isRecord(rawFolder)) continue
    const cards: CaseCard[] = []
    const idMap = new Map<string, string>()
    const rawCards = Array.isArray(rawFolder.cards) ? rawFolder.cards : []
    for (const rc of rawCards) {
      if (cards.length >= CASE_LIMITS.cardsPerFolder) break
      if (!isRecord(rc)) continue
      const oldId = typeof rc.id === 'string' ? rc.id : ''
      const freshId = createCaseId('c')
      const card = normalizeCaseCard({ ...rc, id: freshId }, 0)
      cards.push(card)
      if (oldId) idMap.set(oldId, card.id)
    }
    const rawLinks = Array.isArray(rawFolder.links) ? rawFolder.links : []
    const mappedLinks = rawLinks.map((l) =>
      isRecord(l) ? { id: '', from: idMap.get(String(l.from)), to: idMap.get(String(l.to)) } : l
    )
    const links = normalizeCaseLinks(mappedLinks, new Set(cards.map((c) => c.id)))
    const color = normalizeHexColor(rawFolder.color) ?? FOLDER_COLORS[folders.length % FOLDER_COLORS.length].hex
    folders.push({
      id: createCaseId('f'),
      name: normalizeFolderName(rawFolder.name),
      color,
      textColor: normalizeHexColor(rawFolder.textColor) ?? textColorForFolder(color, folders.length),
      tabOffset: clampNumber(rawFolder.tabOffset, 0, 80, (folders.length * 22 + 6) % 58),
      cards,
      links,
      stickers: rekeyStickers(
        normalizeCaseStickers(Array.isArray(rawFolder.stickers) ? rawFolder.stickers : [])
      )
    })
  }
  if (folders.length === 0) return null

  // Validated asset table; image cards keep an inline fallback so they still
  // render when IndexedDB storage is unavailable.
  const assets: Record<string, string> = {}
  let assetChars = 0
  if (isRecord(parsed.assets)) {
    for (const [key, value] of Object.entries(parsed.assets)) {
      if (!isCaseAssetId(key)) continue
      const dataUrl = normalizeCaseExportDataUrl(value)
      if (!dataUrl) continue
      if (assetChars + dataUrl.length > CASE_LIMITS.importAssetChars) break
      assets[key] = dataUrl
      assetChars += dataUrl.length
    }
  }
  for (const folder of folders) {
    for (const card of folder.cards) {
      if (card.type !== 'image' || !card.assetId) continue
      const inline = assets[card.assetId]
      const imageInline = inline ? normalizeCaseAssetDataUrl(inline) : null
      if (imageInline && !card.assetDataUrl) card.assetDataUrl = imageInline
    }
  }

  const rawHub = isRecord(parsed.hub) ? parsed.hub : {}
  return {
    app: CASE_EXPORT_APP,
    version: CASE_EXPORT_VERSION,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt.slice(0, 40) : '',
    hub: {
      title: typeof rawHub.title === 'string' ? rawHub.title.slice(0, 120) : 'Imported Case Files',
      events: normalizeCaseEvents(Array.isArray(rawHub.events) ? rawHub.events : []),
      gcalClientId: normalizeGcalClientId(rawHub.gcalClientId),
      tableStickers: rekeyStickers(
        normalizeCaseStickers(Array.isArray(rawHub.tableStickers) ? rawHub.tableStickers : [])
      )
    },
    folders,
    assets
  }
}

/**
 * Merges a parsed export into an existing hub as additional stacked folders
 * (always re-keyed so importing the same file twice stays idempotent in
 * structure). Events are merged by text+date; the hub title is kept.
 */
export function mergeCaseFilesImport(hub: Easel, parsed: CaseFilesExport): CaseHub {
  const base = asHub(hub)
  const folders = base.folders.slice()
  for (const folder of parsed.folders) {
    if (folders.length >= CASE_LIMITS.folders) break
    const idMap = new Map<string, string>()
    const cards = folder.cards.map((card) => {
      const nextId = createCaseId('c')
      idMap.set(card.id, nextId)
      return normalizeCaseCard({ ...card, id: nextId }, 0)
    })
    const links: CaseLink[] = []
    const seen = new Set<string>()
    for (const link of folder.links) {
      const from = idMap.get(link.from)
      const to = idMap.get(link.to)
      if (!from || !to || from === to) continue
      const key = from < to ? `${from}\u0000${to}` : `${to}\u0000${from}`
      if (seen.has(key)) continue
      seen.add(key)
      links.push({ id: createCaseId('l'), from, to })
    }
    folders.push({
      id: createCaseId('f'),
      name: folder.name,
      color: folder.color,
      textColor: folder.textColor,
      tabOffset: folder.tabOffset,
      cards,
      links,
      stickers: rekeyStickers(normalizeCaseStickers(folder.stickers ?? []))
    })
  }

  // Table stickers travel with the import (up to the per-surface cap); each
  // gets a fresh id so importing the same file twice never collides.
  let tableStickers = base.tableStickers
  const incomingTable = normalizeCaseStickers(
    Array.isArray(parsed.hub.tableStickers) ? parsed.hub.tableStickers : []
  )
  if (incomingTable.length > 0 && tableStickers.length < CASE_LIMITS.stickers) {
    const room = CASE_LIMITS.stickers - tableStickers.length
    tableStickers = [...tableStickers, ...rekeyStickers(incomingTable.slice(0, room))]
  }

  let events = base.events.slice()
  const evKeys = new Set(events.map((e) => `${e.text}\u0000${e.date ?? ''}`))
  for (const ev of parsed.hub.events) {
    if (events.length >= CASE_LIMITS.events) break
    const key = `${ev.text}\u0000${ev.date ?? ''}`
    if (evKeys.has(key)) continue
    evKeys.add(key)
    events = [...events, { ...ev, id: createCaseId('ev') }]
  }

  return {
    ...base,
    folders,
    events,
    tableStickers,
    gcalClientId: base.gcalClientId || parsed.hub.gcalClientId
  }
}

// ---- Clipboard ------------------------------------------------------------------

export interface ParsedCaseClipboard {
  card?: Record<string, unknown>
  url?: string
}

/**
 * Interprets copied clipboard text on the board: either a Case Files card
 * payload (written by Ctrl+C) or a bare http(s) URL (pasted as a link card).
 */
export function parseCaseCardClipboard(raw: string): ParsedCaseClipboard | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s || s.length > CASE_LIMITS.cardContentLength + 4000) return null
  if (s.startsWith('{')) {
    try {
      const obj = JSON.parse(s) as unknown
      if (isRecord(obj) && isRecord(obj.lenoreCaseCard)) return { card: obj.lenoreCaseCard }
    } catch {
      // not JSON; fall through
    }
  }
  if (!/\s/.test(s)) {
    const url = normalizeCaseUrl(s)
    if (url) return { url }
  }
  return null
}

/** Payload written to the clipboard when a card is copied on the board. */
export function buildCaseCardClipboard(card: CaseCard): string {
  return JSON.stringify({ lenoreCaseCard: card })
}

// ---- Strict clipboard card validation (main-mediated cross-window paste) ----

export const CASE_CARD_CLIPBOARD_MAX_CHARS = CASE_LIMITS.cardContentLength + 4000

const CASE_CARD_REQUIRED_KEYS = [
  'id',
  'type',
  'title',
  'content',
  'x',
  'y',
  'rot',
  'priority'
] as const
const CASE_CARD_OPTIONAL_KEYS = [
  'expanded',
  'assetId',
  'assetName',
  'assetMime',
  'assetDataUrl',
  'url',
  'snapshotDataUrl',
  'lastCapturedAt',
  'refreshIntervalSec'
] as const
const CASE_CARD_ALLOWED_KEYS = new Set<string>([
  ...CASE_CARD_REQUIRED_KEYS,
  ...CASE_CARD_OPTIONAL_KEYS
])

function isPlainFiniteNumberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

/**
 * Strict validator for the main-mediated Case Card clipboard channel.
 *
 * Accepts ONLY the exact { "lenoreCaseCard": CaseCard } envelope with known
 * fields of the right types and within the model limits (no bare URLs, no
 * unknown fields, no coercion or truncation). Returns the canonical JSON
 * string for a valid card, or null for anything else.
 */
export function parseStrictCaseCardClipboard(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (raw.length === 0 || raw.length > CASE_CARD_CLIPBOARD_MAX_CHARS) return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > CASE_CARD_CLIPBOARD_MAX_CHARS) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const topKeys = Object.keys(parsed)
  if (topKeys.length !== 1 || topKeys[0] !== 'lenoreCaseCard') return null
  const rawCard = parsed.lenoreCaseCard
  if (!isRecord(rawCard)) return null
  for (const key of Object.keys(rawCard)) {
    if (!CASE_CARD_ALLOWED_KEYS.has(key)) return null
  }
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(rawCard, key)
  for (const key of CASE_CARD_REQUIRED_KEYS) {
    if (!has(key)) return null
  }

  const id = rawCard.id
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    id.length > 80 ||
    id.trim() !== id ||
    /[\u0000-\u001f\u007f]/.test(id)
  ) {
    return null
  }
  const type = rawCard.type
  if (!isCaseCardType(type)) return null
  const title = rawCard.title
  if (
    typeof title !== 'string' ||
    title.length > CASE_LIMITS.cardTitleLength ||
    /[\r\n]/.test(title)
  ) {
    return null
  }
  const content = rawCard.content
  if (typeof content !== 'string' || content.length > CASE_LIMITS.cardContentLength) return null
  if (type === 'capture') {
    if (content !== '') return null
  } else if (type === 'image') {
    if (content !== '' && normalizeCaseUrl(content) !== content) return null
  } else if (type === 'link' || type === 'webpage') {
    if (content !== '' && (content.length > 2048 || normalizeCaseUrl(content) !== content)) {
      return null
    }
  }
  const x = rawCard.x
  if (!isPlainFiniteNumberInRange(x, -100000, 100000)) return null
  const y = rawCard.y
  if (!isPlainFiniteNumberInRange(y, -100000, 100000)) return null
  const rot = rawCard.rot
  if (!isPlainFiniteNumberInRange(rot, -12, 12)) return null
  const priority = rawCard.priority
  if (!isCasePriority(priority)) return null

  const card: CaseCard = { id, type, title, content, x, y, rot, priority }

  if (has('expanded')) {
    if (type !== 'note' || rawCard.expanded !== true) return null
    card.expanded = true
  }

  const assetKeys = ['assetId', 'assetName', 'assetMime', 'assetDataUrl']
  if (assetKeys.some(has)) {
    if (type !== 'image' && type !== 'pdf') return null
    if (!has('assetId') || !isCaseAssetId(rawCard.assetId)) return null
    card.assetId = rawCard.assetId
    if (!has('assetName')) return null
    const assetName = rawCard.assetName
    if (
      typeof assetName !== 'string' ||
      assetName.length === 0 ||
      assetName.length > 120 ||
      assetName.trim() !== assetName ||
      /[\r\n]/.test(assetName)
    ) {
      return null
    }
    card.assetName = assetName
    if (!has('assetMime')) return null
    const assetMime = rawCard.assetMime
    if (
      typeof assetMime !== 'string' ||
      assetMime.length === 0 ||
      assetMime.length > 80 ||
      assetMime.trim() !== assetMime
    ) {
      return null
    }
    card.assetMime = assetMime
    if (has('assetDataUrl')) {
      if (type !== 'image') return null
      const dataUrl = rawCard.assetDataUrl
      const normalized = normalizeCaseAssetDataUrl(dataUrl)
      if (typeof dataUrl !== 'string' || normalized !== dataUrl) return null
      card.assetDataUrl = dataUrl
    }
  }

  const captureKeys = ['url', 'snapshotDataUrl', 'lastCapturedAt', 'refreshIntervalSec']
  if (captureKeys.some(has)) {
    if (type !== 'capture') return null
    if (has('url')) {
      const url = rawCard.url
      if (typeof url !== 'string' || normalizeCaseUrl(url) !== url) return null
      card.url = url
    }
    if (has('snapshotDataUrl')) {
      const snapshot = rawCard.snapshotDataUrl
      const normalized = normalizeCaseAssetDataUrl(snapshot)
      if (typeof snapshot !== 'string' || normalized !== snapshot) return null
      card.snapshotDataUrl = snapshot
    }
    if (has('lastCapturedAt')) {
      const capturedAt = rawCard.lastCapturedAt
      if (typeof capturedAt !== 'number' || !Number.isFinite(capturedAt) || capturedAt <= 0) {
        return null
      }
      card.lastCapturedAt = capturedAt
    }
    if (has('refreshIntervalSec')) {
      const refresh = rawCard.refreshIntervalSec
      if (
        typeof refresh !== 'number' ||
        !(CAPTURE_REFRESH_OPTIONS as readonly number[]).includes(refresh)
      ) {
        return null
      }
      card.refreshIntervalSec = refresh
    }
  }

  return JSON.stringify({ lenoreCaseCard: card })
}
