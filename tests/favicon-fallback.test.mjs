// Favicon fallback for fresh-profile Favorites / pinned tiles:
//  - missing/stored-failed favicons try public provider endpoints and persist
//  - Globe is only the final onError fallback
//  - provider requests are routed through the unfiltered lenore-favicon session
//  - updateTabMeta accepts only sanitized raw http(s)/image-data favicons
// Run with: npm run test:unit  (tests/favicon-fallback.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => readFileSync(path.join(root, ...parts), 'utf8')

const helpers = read('src/shared/favicon.ts')
const siteFavicon = read('src/renderer/src/components/SiteFavicon.tsx')
const sidebar = read('src/renderer/src/components/Sidebar.tsx')
const assets = read('src/main/assets.ts')
const engine = read('src/main/browserEngine.ts')
const overlay = read('src/preload/bridge/overlay.ts')

test('shared helper builds DuckDuckGo + Google S2 fallback endpoints from the tab URL', () => {
  // DuckDuckGo's transparent site icons come first. Google S2 is only the
  // secondary fallback because it pads icons onto an opaque white square.
  assert.match(helpers, /https:\/\/icons\.duckduckgo\.com\/ip3\/\$\{encoded\}\.ico/)
  assert.match(helpers, /https:\/\/www\.google\.com\/s2\/favicons\?domain=\$\{encoded\}&sz=64/)
  assert.ok(
    helpers.indexOf('icons.duckduckgo.com/ip3/') < helpers.indexOf('www.google.com/s2/favicons')
  )
  assert.ok(helpers.includes("export const FAVICON_FALLBACK_PARTITION = 'lenore-favicon'"))
  assert.ok(helpers.includes('export function fallbackFaviconUrls'))
  assert.ok(helpers.includes('export function themeFaviconUrls'))
  assert.ok(helpers.includes('export function isFaviconProviderUrl'))
  assert.ok(helpers.includes('export function storedFallbackProviderUrl'))
  assert.ok(helpers.includes('export function fallbackFaviconAssetUrl'))
})

test('dark tiles request GitHub\'s white mark instead of the black provider icon', () => {
  assert.ok(helpers.includes('https://github.githubassets.com/favicons/favicon-dark.png'))
  assert.ok(helpers.includes('if (host === \'github.com\')'))
  assert.ok(helpers.includes('...themeFaviconUrls(url, dark)'))
  assert.ok(helpers.includes("parsed.pathname === '/favicons/favicon-dark.png'"))
  assert.ok(helpers.includes("if (parsed.hostname !== 'favicon') return null"))
})

test('SiteFavicon persists a loaded provider icon and keeps Globe as the last fallback', () => {
  assert.ok(siteFavicon.includes('fallbackFaviconUrls(tab.url, dark)'))
  assert.ok(siteFavicon.includes('storedFallbackProviderUrl(stored)'))
  assert.ok(siteFavicon.includes('if (stored && !storedFallbackProviderUrl(stored)) add({ src: stored })'))
  assert.ok(siteFavicon.includes('dark = false'))
  assert.ok(siteFavicon.includes('fallbackFaviconAssetUrl(remote)'))
  assert.ok(siteFavicon.includes("window.lenore.updateTabMeta(tab.id, { favicon: remote })"))
  assert.ok(siteFavicon.includes('setFailure({ signature, index: index + 1 })'))
  assert.ok(siteFavicon.includes('const candidate = index < candidates.length ? candidates[index] : undefined'))
  assert.ok(siteFavicon.includes('<Globe className='))
  // Globe must only render when every candidate failed, never as the default
  // for a tab with a stored favicon or a resolvable URL.
  assert.ok(siteFavicon.indexOf('<Globe') > siteFavicon.indexOf('if (!candidate)'))
})

test('Sidebar top Favorites tiles use SiteFavicon instead of hiding failed images', () => {
  assert.ok(sidebar.includes("import { SiteFavicon } from './SiteFavicon'"))
  assert.ok(sidebar.includes('return <SiteFavicon tab={tab} size={size} dark={!isLightBg} />'))
  assert.equal(sidebar.includes("style.display = 'none'"), false)
  // The tile loop still renders the shared component for each favorite.
  const favStart = sidebar.indexOf('{favoriteTabs.map((tab) => {')
  assert.ok(favStart > 0)
  assert.ok(sidebar.slice(favStart, favStart + 4200).includes("renderFavicon(tab, 'w-5 h-5')"))
})

test('main process routes provider favicon fetches through the unfiltered fallback session', () => {
  assert.match(assets, /import \{ FAVICON_FALLBACK_PARTITION, isFaviconProviderUrl \} from '\.\.\/shared\/favicon'/)
  assert.ok(assets.includes('const fetchPartition = isFaviconProviderUrl(remoteUrl)'))
  assert.ok(assets.includes('? FAVICON_FALLBACK_PARTITION'))
  assert.ok(assets.includes('fetchIntoSpace(key, fetchPartition, remoteUrl)'))
  // Stored provider favicons are wrapped with the same unfiltered partition,
  // so later startups never send them through a Shields-filtered Space session.
  assert.ok(engine.includes('if (isFaviconProviderUrl(remote)) {'))
  assert.ok(engine.includes("buildAssetUrl('favicon', FAVICON_FALLBACK_PARTITION, remote)"))
})

test('updateTabMeta accepts favicon and sanitizes it to raw http(s) or image data', () => {
  assert.match(engine, /patch: Partial<Pick<BrowserTab, 'tier' \| 'folderId' \| 'customTitle' \| 'spaceId' \| 'order' \| 'favicon'>>/)
  assert.ok(engine.includes('function sanitizeTabFavicon(value: unknown): string | undefined'))
  assert.ok(engine.includes('const cleaned = sanitizeTabFavicon(next.favicon)'))
  assert.ok(engine.includes("if (/^data:image\\/[a-z0-9.+-]+(?:;[^,]*)?,/i.test(remote)) return remote"))
  assert.match(overlay, /'order' \| 'favicon'/)
})
