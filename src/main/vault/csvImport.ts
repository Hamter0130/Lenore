// Strict CSV password-import parser (main-process only).
//
// Supports unmodified Chrome/Edge, Firefox and Bitwarden CSV exports. The
// parser is pure (no I/O, no Electron) so every limit and failure mode can be
// unit-tested in Node. Any column outside the recognized export schemas stops
// the whole file; row-level problems (non-HTTPS URLs, empty passwords, wrong
// column count, oversized vault fields) are counted as skipped instead.

import {
  MAX_NOTES_CHARS,
  MAX_PASSWORD_FIELD_CHARS,
  MAX_TITLE_CHARS,
  MAX_URL_CHARS,
  MAX_USERNAME_CHARS
} from './limits.ts'
import type {
  VaultCsvFormat,
  VaultCsvPreviewCounts
} from '../../shared/vault.ts'

export const MAX_CSV_BYTES = 2 * 1024 * 1024
export const MAX_CSV_ROWS = 5_000
export const MAX_CSV_FIELD_CHARS = 16_384
export const MAX_CSV_COLUMNS = 64

export type CsvParseErrorCode =
  | 'too-large'
  | 'too-many-rows'
  | 'field-too-long'
  | 'too-many-columns'
  | 'invalid-encoding'
  | 'empty-file'
  | 'malformed-csv'
  | 'unrecognized-columns'
  | 'missing-columns'

export interface CsvImportRow {
  title: string
  url: string
  origin: string
  username: string
  password: string
  notes: string
}

export type CsvParseResult =
  | {
      ok: true
      format: VaultCsvFormat
      rows: CsvImportRow[]
      skippedCount: number
    }
  | { ok: false; error: CsvParseErrorCode }

interface FormatSpec {
  format: VaultCsvFormat
  required: readonly string[]
  allowed: readonly string[]
}

const FORMATS: readonly FormatSpec[] = [
  {
    format: 'chrome-edge',
    required: ['name', 'url', 'username', 'password'],
    allowed: ['name', 'url', 'username', 'password', 'note']
  },
  {
    format: 'firefox',
    required: ['url', 'username', 'password'],
    allowed: [
      'url',
      'username',
      'password',
      'httpRealm',
      'formActionOrigin',
      'guid',
      'timeCreated',
      'timeLastUsed',
      'timePasswordChanged'
    ]
  },
  {
    format: 'bitwarden',
    required: ['name', 'login_uri', 'login_username', 'login_password'],
    allowed: [
      'folder',
      'favorite',
      'type',
      'name',
      'notes',
      'fields',
      'reprompt',
      'login_uri',
      'login_username',
      'login_password',
      'login_totp'
    ]
  }
]

function countChars(value: string): number {
  let count = 0
  for (const _ of value) count++
  return count
}

function fail(error: CsvParseErrorCode): CsvParseResult {
  return { ok: false, error }
}

/**
 * Parse RFC-4180-style CSV with quotes, escaped quotes and embedded CR/LF
 * line breaks. Enforces byte, row, column and per-field limits while scanning
 * so a hostile file cannot force unbounded work or memory.
 */
function parseRawCsv(text: string): { ok: true; rows: string[][] } | { ok: false; error: CsvParseErrorCode } {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let fieldChars = 0
  let inQuotes = false
  let justClosedQuote = false

  const pushField = (): { ok: true } | { ok: false; error: CsvParseErrorCode } => {
    if (row.length >= MAX_CSV_COLUMNS) return { ok: false, error: 'too-many-columns' }
    row.push(field)
    field = ''
    fieldChars = 0
    return { ok: true }
  }
  const pushRow = (): { ok: true } | { ok: false; error: CsvParseErrorCode } => {
    // Ignore completely blank lines (a single empty field), but keep rows
    // such as ",," so they are counted/skipped rather than silently dropped.
    if (row.length === 1 && row[0] === '') {
      row = []
      return { ok: true }
    }
    if (row.length === 0 && field === '') return { ok: true }
    if (rows.length >= MAX_CSV_ROWS + 1) return { ok: false, error: 'too-many-rows' }
    rows.push(row)
    row = []
    return { ok: true }
  }
  const append = (value: string): { ok: true } | { ok: false; error: CsvParseErrorCode } => {
    field += value
    fieldChars += value.length
    if (fieldChars > MAX_CSV_FIELD_CHARS) return { ok: false, error: 'field-too-long' }
    return { ok: true }
  }

  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          const res = append('"')
          if (!res.ok) return res
          i += 2
          continue
        }
        inQuotes = false
        justClosedQuote = true
        i++
        continue
      }
      const res = append(ch)
      if (!res.ok) return res
      i++
      continue
    }
    if (justClosedQuote) {
      if (ch === ',' || ch === '\r' || ch === '\n') {
        justClosedQuote = false
      } else {
        // Only a delimiter or line ending may follow a closing quote.
        return { ok: false, error: 'malformed-csv' }
      }
    }
    if (ch === '"') {
      if (field.length !== 0) return { ok: false, error: 'malformed-csv' }
      inQuotes = true
      i++
      continue
    }
    if (ch === ',') {
      const res = pushField()
      if (!res.ok) return res
      i++
      continue
    }
    if (ch === '\r' || ch === '\n') {
      const pushed = pushField()
      if (!pushed.ok) return pushed
      const rowRes = pushRow()
      if (!rowRes.ok) return rowRes
      if (ch === '\r' && text[i + 1] === '\n') i += 2
      else i++
      continue
    }
    const res = append(ch)
    if (!res.ok) return res
    i++
  }

  if (inQuotes) return { ok: false, error: 'malformed-csv' }
  if (justClosedQuote || field.length > 0 || row.length > 0) {
    const pushed = pushField()
    if (!pushed.ok) return pushed
    const rowRes = pushRow()
    if (!rowRes.ok) return rowRes
  }
  return { ok: true, rows }
}

function deriveTitle(hostname: string): string {
  return hostname.length > 0 ? hostname : 'Imported login'
}

// Unicode format characters (Cf): bidi overrides/isolates, zero-width
// characters, soft hyphen, BOM, invisible operators and similar spoofing aids.
// They are never valid in imported vault fields.
const FORMAT_CHARS = /\p{Cf}/u

/**
 * Reject NUL, C0/C1 control characters, DEL and Unicode Cf format characters.
 * Notes may contain tabs and CR/LF line breaks; every other field must be a
 * single clean line.
 */
function hasInvalidControl(value: string, allowNoteWhitespace: boolean): boolean {
  if (FORMAT_CHARS.test(value)) return true
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20) {
      if (allowNoteWhitespace && (code === 0x09 || code === 0x0a || code === 0x0d)) continue
      return true
    }
    if (code === 0x7f || (code >= 0x80 && code <= 0x9f)) return true
  }
  return false
}

function validateRow(
  titleRaw: string,
  urlRaw: string,
  usernameRaw: string,
  password: string,
  notes: string
): CsvImportRow | null {
  if (
    hasInvalidControl(titleRaw, false) ||
    hasInvalidControl(urlRaw, false) ||
    hasInvalidControl(usernameRaw, false) ||
    hasInvalidControl(password, false) ||
    hasInvalidControl(notes, true)
  ) {
    return null
  }
  const url = urlRaw.trim()
  if (url.length === 0 || countChars(url) > MAX_URL_CHARS) return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.username !== '' || parsed.password !== '') return null
  const origin = parsed.origin

  let title = titleRaw.trim()
  if (title.length === 0) title = deriveTitle(parsed.hostname)
  if (countChars(title) > MAX_TITLE_CHARS) return null
  const username = usernameRaw.trim()
  if (countChars(username) > MAX_USERNAME_CHARS) return null
  if (password.length === 0 || countChars(password) > MAX_PASSWORD_FIELD_CHARS) return null
  if (countChars(notes) > MAX_NOTES_CHARS) return null

  return { title, url, origin, username, password, notes }
}

/**
 * Parse an exported password CSV. Recognized headers are matched exactly
 * against each export schema after trimming/lowercasing; duplicate or unknown
 * columns stop the import with unrecognized-columns.
 */
export function parsePasswordCsv(bytes: Uint8Array): CsvParseResult {
  if (!(bytes instanceof Uint8Array)) return fail('empty-file')
  if (bytes.byteLength > MAX_CSV_BYTES) return fail('too-large')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return fail('invalid-encoding')
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  if (text.trim().length === 0) return fail('empty-file')

  const parsed = parseRawCsv(text)
  if (!parsed.ok) return parsed
  if (parsed.rows.length === 0) return fail('empty-file')

  const rawHeader = parsed.rows[0]
  const headers = rawHeader.map((cell) => cell.trim().toLowerCase())
  const headerSet = new Set(headers)
  if (headers.length === 0 || headerSet.size !== headers.length || headerSet.has('')) {
    return fail('unrecognized-columns')
  }

  const candidates = FORMATS.filter((spec) => {
    const allowed = spec.allowed.map((name) => name.toLowerCase())
    return headers.every((name) => allowed.includes(name))
  })
  if (candidates.length === 0) return fail('unrecognized-columns')
  const matching = candidates.find((spec) => {
    const required = spec.required.map((name) => name.toLowerCase())
    return required.every((name) => headerSet.has(name))
  })
  if (!matching) return fail('missing-columns')
  const format = matching.format
  const indexOf = new Map<string, number>()
  headers.forEach((name, idx) => indexOf.set(name, idx))
  const valueAt = (fields: string[], column: string): string => {
    const idx = indexOf.get(column.toLowerCase())
    return idx === undefined ? '' : (fields[idx] ?? '')
  }

  const dataRows = parsed.rows.slice(1)
  if (dataRows.length > MAX_CSV_ROWS) return fail('too-many-rows')
  const rows: CsvImportRow[] = []
  let skippedCount = 0
  for (const fields of dataRows) {
    if (fields.length !== headers.length) {
      skippedCount++
      continue
    }
    let row: CsvImportRow | null = null
    if (format === 'chrome-edge') {
      row = validateRow(
        valueAt(fields, 'name'),
        valueAt(fields, 'url'),
        valueAt(fields, 'username'),
        valueAt(fields, 'password'),
        valueAt(fields, 'note')
      )
    } else if (format === 'firefox') {
      row = validateRow(
        '',
        valueAt(fields, 'url'),
        valueAt(fields, 'username'),
        valueAt(fields, 'password'),
        ''
      )
    } else {
      const typeIndex = indexOf.get('type')
      const type = typeIndex === undefined ? 'login' : (fields[typeIndex] ?? '').trim().toLowerCase()
      if (type !== 'login') {
        skippedCount++
        continue
      }
      const uriLines = valueAt(fields, 'login_uri')
        .split(/\r?\n/)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
      let chosen = uriLines[0] ?? ''
      for (const candidate of uriLines) {
        try {
          if (new URL(candidate).protocol === 'https:') {
            chosen = candidate
            break
          }
        } catch {
          // keep looking for a valid https URI
        }
      }
      row = validateRow(
        valueAt(fields, 'name'),
        chosen,
        valueAt(fields, 'login_username'),
        valueAt(fields, 'login_password'),
        valueAt(fields, 'notes')
      )
    }
    if (row) rows.push(row)
    else skippedCount++
  }
  return { ok: true, format, rows, skippedCount }
}

export interface CsvClassifyExisting {
  id: string
  origin: string
  username: string
  password: string
  updatedAt: string
}

export type CsvRowDecision =
  | { kind: 'new'; row: CsvImportRow }
  | { kind: 'duplicate'; row: CsvImportRow }
  | { kind: 'conflict'; row: CsvImportRow; existingEntryId?: string }
  | { kind: 'skipped'; row: CsvImportRow }

function rowKey(origin: string, username: string): string {
  return JSON.stringify([origin, username])
}

/**
 * Classify parsed rows against the existing vault and earlier rows in the
 * same batch. A row is duplicate when origin+username and password already
 * exist (existing vault or earlier batch row), conflicting when the key exists
 * with a different password, new otherwise. New rows beyond the vault's entry
 * capacity are skipped.
 */
export function classifyCsvRows(
  existing: readonly CsvClassifyExisting[],
  rows: readonly CsvImportRow[],
  maxEntries: number
): CsvRowDecision[] {
  const known = new Map<string, Set<string>>()
  const newestExisting = new Map<string, CsvClassifyExisting>()
  for (const entry of existing) {
    const key = rowKey(entry.origin, entry.username)
    let passwords = known.get(key)
    if (!passwords) {
      passwords = new Set()
      known.set(key, passwords)
    }
    passwords.add(entry.password)
    const current = newestExisting.get(key)
    if (!current || entry.updatedAt.localeCompare(current.updatedAt) > 0) {
      newestExisting.set(key, entry)
    }
  }

  const decisions: CsvRowDecision[] = []
  let newCount = 0
  for (const row of rows) {
    const key = rowKey(row.origin, row.username)
    const passwords = known.get(key)
    if (!passwords || passwords.size === 0) {
      if (existing.length + newCount >= maxEntries) {
        decisions.push({ kind: 'skipped', row })
        continue
      }
      newCount++
      known.set(key, new Set([row.password]))
      decisions.push({ kind: 'new', row })
      continue
    }
    if (passwords.has(row.password)) {
      decisions.push({ kind: 'duplicate', row })
      continue
    }
    passwords.add(row.password)
    const existingMatch = newestExisting.get(key)
    decisions.push({
      kind: 'conflict',
      row,
      ...(existingMatch ? { existingEntryId: existingMatch.id } : {})
    })
  }
  return decisions
}

export function countCsvDecisions(
  decisions: readonly CsvRowDecision[],
  parserSkippedCount: number
): VaultCsvPreviewCounts {
  let newCount = 0
  let duplicateCount = 0
  let conflictCount = 0
  let skippedCount = parserSkippedCount
  for (const decision of decisions) {
    if (decision.kind === 'new') newCount++
    else if (decision.kind === 'duplicate') duplicateCount++
    else if (decision.kind === 'conflict') conflictCount++
    else skippedCount++
  }
  return { newCount, duplicateCount, conflictCount, skippedCount }
}
