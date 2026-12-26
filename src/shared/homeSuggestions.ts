// Homepage search suggestions: pure ranking over browsing history + bookmarks.
// Shared by the renderer HomePage; unit-tested with Node's type stripping.
import type { Bookmark, HistoryEntry } from './types'
import { classifyAddressInput, normalizeUrlInput } from './urlInput.ts'

export type HomeSuggestionKind = 'search' | 'url' | 'history' | 'bookmark'

export interface HomeSuggestion {
  id: string
  kind: HomeSuggestionKind
  /** Main row text ("Search for ...", page title, ...). */
  label: string
  /** Secondary row text (search engine or site/URL). */
  detail: string
  /** URL navigated to when the suggestion is chosen. */
  url: string
  /** Full accessible label. */
  title: string
  favicon?: string
}

export interface HomeSuggestionSources {
  history?: readonly HistoryEntry[]
  bookmarks?: readonly Bookmark[]
  searchEngineUrl?: string
  /** Maximum rows including the primary Search/Go to action (default 6). */
  limit?: number
}

export const DEFAULT_HOME_SUGGESTION_LIMIT = 6
const MAX_HOME_SUGGESTION_LIMIT = 12
const DEFAULT_SEARCH_ENGINE = 'https://duckduckgo.com/?q=%s'

/** Lower-case host without a leading www. label. */
function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '')
}

function searchEngineLabel(template: string | undefined): string {
  const raw = (template || '').trim() || DEFAULT_SEARCH_ENGINE
  try {
    const host = bareHost(new URL(raw.replace('%s', 'test')).hostname)
    if (host === 'google.com' || host.endsWith('.google.com')) return 'Google'
    if (host === 'bing.com') return 'Bing'
    if (host === 'duckduckgo.com') return 'DuckDuckGo'
    if (host === 'search.brave.com') return 'Brave Search'
    if (host === 'startpage.com') return 'Startpage'
    if (host === 'search.yahoo.com' || host === 'yahoo.com') return 'Yahoo'
    if (host === 'yandex.com' || host === 'yandex.ru') return 'Yandex'
    return host || 'the web'
  } catch {
    return 'the web'
  }
}

/**
 * Canonical key for de-duplicating history/bookmark URLs. Only web pages are
 * suggested (internal Lenore/about/file URLs never show in the dropdown).
 */
export function canonicalSuggestionUrl(raw: string): string | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  try {
    const url = new URL(text)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    url.hash = ''
    url.hostname = bareHost(url.hostname)
    if ((url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80')) {
      url.port = ''
    }
    const path = url.pathname.replace(/\/+$/, '')
    url.pathname = path || '/'
    return url.toString()
  } catch {
    return null
  }
}

function compactUrl(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function hasWordStart(haystack: string, token: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(token)}`).test(haystack)
}

interface MergedCandidate {
  canonicalUrl: string
  title: string
  favicon: string
  bookmark: boolean
  visitCount: number
  visitedAt: number
}

function scoreCandidate(
  phrase: string,
  tokens: string[],
  candidate: MergedCandidate,
  now: number
): number {
  let url: URL
  try {
    url = new URL(candidate.canonicalUrl)
  } catch {
    return Number.NEGATIVE_INFINITY
  }
  const host = bareHost(url.hostname)
  const title = candidate.title.toLowerCase()
  const urlText = `${host}${decodeURIComponent(url.pathname + url.search)}`.toLowerCase()
  let score = 0

  for (const token of tokens) {
    let tokenScore = 0
    if (title === token) tokenScore += 14
    else if (title.startsWith(token)) tokenScore += 9
    else if (hasWordStart(title, token)) tokenScore += 7
    else if (title.includes(token)) tokenScore += 4

    if (host === token) tokenScore += 12
    else if (host.startsWith(token)) tokenScore += 8
    else if (hasWordStart(host, token)) tokenScore += 6
    else if (host.includes(token)) tokenScore += 4

    if (urlText.includes(token)) tokenScore += 2
    // Every word of the query must match somewhere in the entry.
    if (tokenScore === 0) return Number.NEGATIVE_INFINITY
    score += tokenScore
  }

  if (title === phrase) score += 14
  else if (title.startsWith(phrase)) score += 7
  if (title.includes(phrase)) score += 5
  if (host.includes(phrase)) score += 5

  if (candidate.bookmark) score += 5
  if (candidate.visitCount > 0) {
    score += Math.min(4, Math.log2(candidate.visitCount + 1))
    const age = Math.max(0, now - candidate.visitedAt)
    const day = 24 * 60 * 60 * 1000
    if (age < day) score += 3
    else if (age < 7 * day) score += 2
    else if (age < 30 * day) score += 1
  }
  return score
}

/**
 * Builds the homepage dropdown rows for the current input:
 *   1. the primary Search / Go to action (always first for non-empty input),
 *   2. matching bookmarks + history entries, de-duplicated by canonical URL
 *      and ranked by title/host/URL match, bookmark boost and visit recency.
 */
export function getHomeSuggestions(
  input: string,
  sources: HomeSuggestionSources = {}
): HomeSuggestion[] {
  const trimmed = String(input ?? '').trim()
  if (!trimmed) return []

  const requested = sources.limit === undefined ? DEFAULT_HOME_SUGGESTION_LIMIT : Math.floor(sources.limit)
  const limit = Math.max(0, Math.min(MAX_HOME_SUGGESTION_LIMIT, Number.isFinite(requested) ? requested : DEFAULT_HOME_SUGGESTION_LIMIT))
  if (limit === 0) return []

  const phrase = trimmed.toLowerCase().replace(/\s+/g, ' ')
  const tokens = phrase.split(' ').filter(Boolean)
  const isUrl = classifyAddressInput(trimmed) === 'url'
  const targetUrl = normalizeUrlInput(trimmed, sources.searchEngineUrl)
  const engine = searchEngineLabel(sources.searchEngineUrl)
  const primary: HomeSuggestion = isUrl
    ? {
        id: 'action:go',
        kind: 'url',
        label: `Go to ${trimmed}`,
        detail: targetUrl,
        url: targetUrl,
        title: `Go to ${targetUrl}`
      }
    : {
        id: 'action:search',
        kind: 'search',
        label: `Search for "${trimmed}"`,
        detail: `Search with ${engine}`,
        url: targetUrl,
        title: `Search for ${trimmed} with ${engine}`
      }

  const primaryCanonical = isUrl ? canonicalSuggestionUrl(targetUrl) : null
  const merged = new Map<string, MergedCandidate>()
  const upsert = (
    raw: { url: string; title?: string; favicon?: string },
    patch: { bookmark?: boolean; visitCount?: number; visitedAt?: number }
  ): void => {
    const canonicalUrl = canonicalSuggestionUrl(raw.url)
    if (!canonicalUrl) return
    const fallbackTitle = compactUrl(canonicalUrl)
    const title = String(raw.title ?? '').trim().slice(0, 240) || fallbackTitle
    const favicon = typeof raw.favicon === 'string' ? raw.favicon.trim() : ''
    const existing = merged.get(canonicalUrl)
    if (!existing) {
      merged.set(canonicalUrl, {
        canonicalUrl,
        title,
        favicon,
        bookmark: Boolean(patch.bookmark),
        visitCount: patch.visitCount ?? 0,
        visitedAt: patch.visitedAt ?? 0
      })
      return
    }
    if (patch.bookmark) {
      existing.bookmark = true
      // Bookmark titles/favicons are user-curated; prefer them when present.
      if (String(raw.title ?? '').trim()) existing.title = title
      if (favicon) existing.favicon = favicon
    } else if (!existing.title || existing.title === compactUrl(canonicalUrl)) {
      existing.title = title
    }
    if (!existing.favicon && favicon) existing.favicon = favicon
    existing.visitCount = Math.max(existing.visitCount, patch.visitCount ?? 0)
    existing.visitedAt = Math.max(existing.visitedAt, patch.visitedAt ?? 0)
  }

  for (const entry of sources.bookmarks ?? []) {
    upsert(entry, { bookmark: true })
  }
  for (const entry of sources.history ?? []) {
    upsert(entry, {
      visitCount: Number.isFinite(entry.visitCount) ? Math.max(0, entry.visitCount) : 0,
      visitedAt: Number.isFinite(entry.visitedAt) ? entry.visitedAt : 0
    })
  }

  const now = Date.now()
  const ranked = [...merged.values()]
    .filter((candidate) => candidate.canonicalUrl !== primaryCanonical)
    .map((candidate) => ({
      candidate,
      score: scoreCandidate(phrase, tokens, candidate, now)
    }))
    .filter((item) => Number.isFinite(item.score))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      if (a.candidate.bookmark !== b.candidate.bookmark) return a.candidate.bookmark ? -1 : 1
      if (b.candidate.visitedAt !== a.candidate.visitedAt) return b.candidate.visitedAt - a.candidate.visitedAt
      return a.candidate.title.localeCompare(b.candidate.title)
    })

  const out: HomeSuggestion[] = [primary]
  for (const { candidate } of ranked) {
    if (out.length >= limit) break
    const host = compactUrl(candidate.canonicalUrl)
    const row: HomeSuggestion = {
      id: `${candidate.bookmark ? 'bookmark' : 'history'}:${candidate.canonicalUrl}`,
      kind: candidate.bookmark ? 'bookmark' : 'history',
      label: candidate.title,
      detail: host,
      url: candidate.canonicalUrl,
      title: `${candidate.title} - ${host}`
    }
    if (candidate.favicon) row.favicon = candidate.favicon
    out.push(row)
  }
  return out
}

export const __testing = { searchEngineLabel, compactUrl }
