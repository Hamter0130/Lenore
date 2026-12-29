export interface SearchEnginePreset {
  name: string
  url: string
}

/**
 * Built-in search engine templates shared by Settings and first-run setup.
 * Each URL contains %s where the search query is inserted.
 */
export const SEARCH_ENGINE_PRESETS: readonly SearchEnginePreset[] = [
  { name: 'DuckDuckGo (Private)', url: 'https://duckduckgo.com/?q=%s' },
  { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  { name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=%s' },
  { name: 'Kagi', url: 'https://kagi.com/search?q=%s' },
  { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s' },
  { name: 'Bing', url: 'https://www.bing.com/search?q=%s' }
]
