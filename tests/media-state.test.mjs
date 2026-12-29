// Sidebar media helpers: untrusted report normalization, Spotify/document-title
// parsing, artwork validation and the audible-tab fallback entry.
// Run with: npm run test:unit
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MEDIA_ARTWORK_TARGET_PX,
  MEDIA_EMPTY_GRACE_MS,
  buildFallbackMediaState,
  isMediaSkipService,
  mediaHost,
  mediaSiteLabel,
  normalizeArtworkUrl,
  normalizeMediaReport,
  parseMediaDocumentTitle,
  pickArtworkUrl
} from '../src/shared/mediaState.ts'

const NOW = 1_700_000_000_000
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

test('media state: grace window is a short positive one-shot delay', () => {
  assert.ok(Number.isFinite(MEDIA_EMPTY_GRACE_MS))
  assert.ok(MEDIA_EMPTY_GRACE_MS >= 1000 && MEDIA_EMPTY_GRACE_MS <= 5000)
})

test('media state: mediaHost strips www and rejects non-web URLs', () => {
  assert.equal(mediaHost('https://open.spotify.com/player'), 'open.spotify.com')
  assert.equal(mediaHost('https://www.youtube.com/watch?v=1'), 'youtube.com')
  assert.equal(mediaHost('http://EXAMPLE.com:8080/a'), 'example.com')
  assert.equal(mediaHost('lenore://home'), '')
  assert.equal(mediaHost('about:blank'), '')
  assert.equal(mediaHost('not a url'), '')
  assert.equal(mediaHost(''), '')
  assert.equal(mediaHost(null), '')
})

test('media state: known music services get friendly labels and skip support', () => {
  assert.equal(mediaSiteLabel('https://open.spotify.com/'), 'Spotify')
  assert.equal(mediaSiteLabel('https://music.youtube.com/watch?v=1'), 'YouTube Music')
  assert.equal(mediaSiteLabel('https://soundcloud.com/artist/track'), 'SoundCloud')
  assert.equal(mediaSiteLabel('https://music.apple.com/us/album/1'), 'Apple Music')
  assert.equal(mediaSiteLabel('https://www.deezer.com/track/1'), 'Deezer')
  assert.equal(mediaSiteLabel('https://tidal.com/browse/track/1'), 'TIDAL')
  assert.equal(mediaSiteLabel('https://www.pandora.com/station'), 'Pandora')
  assert.equal(mediaSiteLabel('https://music.amazon.co.uk/player'), 'Amazon Music')
  assert.equal(mediaSiteLabel('https://music.amazon.com/player'), 'Amazon Music')
  assert.equal(mediaSiteLabel('https://example.com/watch'), 'example.com')
  assert.equal(mediaSiteLabel('lenore://home'), '')

  for (const url of [
    'https://open.spotify.com/',
    'https://music.youtube.com/',
    'https://soundcloud.com/',
    'https://music.apple.com/',
    'https://www.deezer.com/',
    'https://tidal.com/',
    'https://www.pandora.com/',
    'https://music.amazon.co.uk/'
  ]) {
    assert.equal(isMediaSkipService(url), true, url)
  }
  assert.equal(isMediaSkipService('https://example.com/video'), false)
  assert.equal(isMediaSkipService('https://notspotify.com/'), false)
  assert.equal(isMediaSkipService('lenore://home'), false)
})

test('media state: document titles lose redundant music-service suffixes', () => {
  assert.deepEqual(parseMediaDocumentTitle('Blinding Lights - Spotify', 'https://open.spotify.com/'), {
    title: 'Blinding Lights',
    artist: 'Spotify'
  })
  assert.deepEqual(parseMediaDocumentTitle('Blinding Lights | Spotify', 'https://open.spotify.com/'), {
    title: 'Blinding Lights',
    artist: 'Spotify'
  })
  assert.deepEqual(parseMediaDocumentTitle('Spotify - Web Player', 'https://open.spotify.com/'), {
    title: 'Spotify',
    artist: 'Web Player'
  })
  assert.deepEqual(
    parseMediaDocumentTitle('Spotify – Web Player: Music for everyone', 'https://open.spotify.com/'),
    { title: 'Spotify', artist: 'Web Player' }
  )
  assert.deepEqual(parseMediaDocumentTitle('YouTube Music', 'https://music.youtube.com/'), {
    title: 'YouTube Music',
    artist: 'Web Player'
  })
  assert.deepEqual(parseMediaDocumentTitle('Some Track - SoundCloud', 'https://soundcloud.com/a/b'), {
    title: 'Some Track',
    artist: 'SoundCloud'
  })
  assert.deepEqual(parseMediaDocumentTitle('', 'https://open.spotify.com/'), {
    title: 'Spotify',
    artist: 'Web Player'
  })
  assert.deepEqual(parseMediaDocumentTitle('Example Domain', 'https://example.com/'), {
    title: 'Example Domain',
    artist: 'example.com'
  })
  assert.deepEqual(parseMediaDocumentTitle('', 'https://example.com/'), {
    title: 'example.com',
    artist: 'example.com'
  })
})

test('media state: artwork accepts only http(s) and data:image URLs', () => {
  assert.equal(normalizeArtworkUrl('https://i.scdn.co/image/abc'), 'https://i.scdn.co/image/abc')
  assert.equal(normalizeArtworkUrl('  http://example.com/art.jpg  '), 'http://example.com/art.jpg')
  assert.equal(normalizeArtworkUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA')
  assert.equal(normalizeArtworkUrl('javascript:alert(1)'), '')
  assert.equal(normalizeArtworkUrl('blob:https://open.spotify.com/123'), '')
  assert.equal(normalizeArtworkUrl('file:///C:/art.png'), '')
  assert.equal(normalizeArtworkUrl('https://'), '')
  assert.equal(normalizeArtworkUrl('data:text/html,<b>x</b>'), '')
  assert.equal(normalizeArtworkUrl(123), '')
  assert.equal(normalizeArtworkUrl(undefined), '')
})

test('media state: artwork picks the best-sized MediaSession entry', () => {
  const spotify = [
    { src: 'https://i.scdn.co/image/small', sizes: '64x64' },
    { src: 'https://i.scdn.co/image/large', sizes: '640x640' },
    { src: 'https://i.scdn.co/image/medium', sizes: '300x300' }
  ]
  assert.equal(pickArtworkUrl(spotify), 'https://i.scdn.co/image/medium')
  assert.equal(pickArtworkUrl('https://i.scdn.co/image/abc'), 'https://i.scdn.co/image/abc')
  assert.equal(pickArtworkUrl(' data:image/png;base64,AAAA '), 'data:image/png;base64,AAAA')
  // No entry reaches the target: take the largest known.
  assert.equal(
    pickArtworkUrl([
      { src: 'https://i.scdn.co/image/a', sizes: '64x64' },
      { src: 'https://i.scdn.co/image/b', sizes: '128x128' }
    ]),
    'https://i.scdn.co/image/b'
  )
  // Missing/invalid sizes: take the first valid URL.
  assert.equal(
    pickArtworkUrl([{ src: 'https://i.scdn.co/image/only' }, { src: 'https://i.scdn.co/image/x', sizes: 'bogus' }]),
    'https://i.scdn.co/image/only'
  )
  // Unsafe schemes are skipped before choosing.
  assert.equal(
    pickArtworkUrl([
      { src: 'javascript:alert(1)', sizes: '1000x1000' },
      { src: 'blob:https://open.spotify.com/123', sizes: '640x640' },
      { src: 'https://i.scdn.co/image/ok', sizes: '300x300' }
    ]),
    'https://i.scdn.co/image/ok'
  )
  assert.equal(
    pickArtworkUrl([{ src: 'javascript:alert(1)', sizes: '300x300' }, { src: 'blob:x', sizes: '300x300' }]),
    ''
  )
  assert.equal(pickArtworkUrl(null), '')
  assert.equal(pickArtworkUrl([]), '')
  assert.ok(MEDIA_ARTWORK_TARGET_PX >= 128 && MEDIA_ARTWORK_TARGET_PX <= 512)
})

test('media state: report uses MediaSession metadata + artwork list without a media element', () => {
  const out = normalizeMediaReport(
    {
      hasMedia: true,
      pageUrl: 'https://open.spotify.com/playlist/abc',
      title: "Don't Be so Serious",
      artist: 'Low Roar',
      album: 'Death Stranding',
      artwork: [
        { src: 'https://i.scdn.co/image/64', sizes: '64x64' },
        { src: 'https://i.scdn.co/image/300', sizes: '300x300' },
        { src: 'https://i.scdn.co/image/640', sizes: '640x640' }
      ],
      duration: 373,
      position: 34,
      paused: false,
      rate: 1,
      canNext: true,
      canPrev: true
    },
    { now: NOW }
  )
  assert.equal(out.hasMedia, true)
  assert.equal(out.state.title, "Don't Be so Serious")
  assert.equal(out.state.artist, 'Low Roar')
  assert.equal(out.state.album, 'Death Stranding')
  assert.equal(out.state.artworkUrl, 'https://i.scdn.co/image/300')
  assert.equal(out.state.duration, 373)
  assert.equal(out.state.position, 34)
})

test('media state: artwork list falls back to artworkUrl and rejects unsafe entries', () => {
  const fromDataUrl = normalizeMediaReport(
    {
      hasMedia: true,
      pageUrl: 'https://open.spotify.com/',
      title: 'Track',
      artist: 'Artist',
      artwork: [
        { src: 'javascript:alert(1)', sizes: '300x300' },
        { src: 'blob:https://open.spotify.com/opaque', sizes: '640x640' }
      ],
      artworkUrl: 'data:image/png;base64,AAAA'
    },
    { now: NOW }
  )
  assert.equal(fromDataUrl.state.artworkUrl, 'data:image/png;base64,AAAA')

  const noArtwork = normalizeMediaReport(
    {
      hasMedia: true,
      pageUrl: 'https://open.spotify.com/',
      title: 'Track',
      artist: 'Artist',
      artwork: [{ src: 'file:///C:/art.png', sizes: '300x300' }],
      artworkUrl: 'javascript:alert(1)'
    },
    { now: NOW }
  )
  // Empty artwork lets the sidebar fall back to the tab favicon.
  assert.equal(noArtwork.state.artworkUrl, '')
})

test('media state: non-object reports are ignored', () => {
  assert.equal(normalizeMediaReport(null), null)
  assert.equal(normalizeMediaReport(undefined), null)
  assert.equal(normalizeMediaReport('bad'), null)
  assert.equal(normalizeMediaReport(42), null)
})

test('media state: empty reports keep page identity for the grace window', () => {
  assert.deepEqual(
    normalizeMediaReport(
      { hasMedia: false, pageUrl: 'https://open.spotify.com/player' },
      { documentTitle: 'Spotify - Web Player', now: NOW }
    ),
    {
      hasMedia: false,
      pageUrl: 'https://open.spotify.com/player',
      documentTitle: 'Spotify - Web Player'
    }
  )
  assert.deepEqual(
    normalizeMediaReport(
      { hasMedia: false },
      { pageUrl: 'https://example.com/', documentTitle: 'Example', now: NOW }
    ),
    { hasMedia: false, pageUrl: 'https://example.com/', documentTitle: 'Example' }
  )
})

test('media state: valid reports are sanitized and clamped', () => {
  const out = normalizeMediaReport(
    {
      hasMedia: true,
      pageUrl: 'https://open.spotify.com/',
      title: '  Song Name  ',
      artist: '  Artist Name  ',
      album: '  Album Name  ',
      artworkUrl: ' https://i.scdn.co/image/abc ',
      duration: 200,
      position: 250,
      paused: false,
      rate: 9,
      canNext: 1,
      canPrev: 0
    },
    { now: NOW }
  )
  assert.equal(out.hasMedia, true)
  assert.equal(out.pageUrl, 'https://open.spotify.com/')
  assert.deepEqual(out.state, {
    title: 'Song Name',
    artist: 'Artist Name',
    album: 'Album Name',
    artworkUrl: 'https://i.scdn.co/image/abc',
    duration: 200,
    position: 200,
    paused: false,
    rate: 4,
    canNext: true,
    canPrev: false,
    reportedAt: NOW
  })
})

test('media state: malformed report numbers fall back safely', () => {
  const out = normalizeMediaReport(
    {
      hasMedia: true,
      pageUrl: 'https://open.spotify.com/',
      title: 'Track',
      artist: 'Artist',
      artworkUrl: 'javascript:alert(1)',
      duration: -30,
      position: -5,
      rate: 0,
      paused: true,
      canNext: false,
      canPrev: true
    },
    { now: NOW }
  )
  assert.equal(out.hasMedia, true)
  assert.equal(out.state.duration, 0)
  assert.equal(out.state.position, 0)
  assert.equal(out.state.rate, 1)
  assert.equal(out.state.artworkUrl, '')
  assert.equal(out.state.paused, true)
  assert.equal(out.state.canNext, false)
  assert.equal(out.state.canPrev, true)
  assert.equal(out.state.reportedAt, NOW)
  assert.equal('tabId' in out.state, false)
  assert.equal('isActiveTab' in out.state, false)

  const rateTooLow = normalizeMediaReport(
    { hasMedia: true, pageUrl: 'https://example.com/', title: 'T', artist: 'A', rate: 0.01 },
    { now: NOW }
  )
  assert.equal(rateTooLow.state.rate, 0.25)

  const stringNumbers = normalizeMediaReport(
    { hasMedia: true, pageUrl: 'https://example.com/', title: 'T', artist: 'A', duration: '100', position: '4', rate: '2' },
    { now: NOW }
  )
  assert.equal(stringNumbers.state.duration, 0)
  assert.equal(stringNumbers.state.position, 0)
  assert.equal(stringNumbers.state.rate, 1)
})

test('media state: missing title/artist derive from document title and page', () => {
  const parsed = normalizeMediaReport(
    {
      hasMedia: true,
      pageUrl: 'https://open.spotify.com/',
      documentTitle: 'Track Name - Spotify'
    },
    { now: NOW }
  )
  assert.equal(parsed.state.title, 'Track Name')
  assert.equal(parsed.state.artist, 'Spotify')

  const generic = normalizeMediaReport(
    { hasMedia: true, pageUrl: 'https://open.spotify.com/', documentTitle: 'Spotify - Web Player' },
    { now: NOW }
  )
  assert.equal(generic.state.title, 'Spotify')
  assert.equal(generic.state.artist, 'Web Player')

  const bare = normalizeMediaReport({ hasMedia: true, pageUrl: 'https://example.com/watch' }, { now: NOW })
  assert.equal(bare.state.title, 'example.com')
  assert.equal(bare.state.artist, 'example.com')
})

test('media state: audible Spotify tab gets a fallback with skip controls', () => {
  const state = buildFallbackMediaState({
    pageUrl: 'https://open.spotify.com/',
    tabTitle: 'Blinding Lights - Spotify',
    isPlaying: true,
    now: NOW
  })
  assert.deepEqual(state, {
    title: 'Blinding Lights',
    artist: 'Spotify',
    album: '',
    artworkUrl: '',
    duration: 0,
    position: 0,
    paused: false,
    rate: 1,
    canNext: true,
    canPrev: true,
    reportedAt: NOW
  })
})

test('media state: generic Spotify web-player title falls back to the service name', () => {
  const state = buildFallbackMediaState({
    pageUrl: 'https://open.spotify.com/',
    tabTitle: 'Spotify - Web Player',
    isPlaying: true,
    now: NOW
  })
  assert.equal(state.title, 'Spotify')
  assert.equal(state.artist, 'Web Player')
  assert.equal(state.paused, false)
  assert.equal(state.canNext, true)
  assert.equal(state.canPrev, true)
})

test('media state: unknown audible sites fall back without skip buttons', () => {
  const state = buildFallbackMediaState({
    pageUrl: 'https://example.com/watch?v=1',
    tabTitle: 'Big Buck Bunny',
    isPlaying: true,
    now: NOW
  })
  assert.deepEqual(state, {
    title: 'Big Buck Bunny',
    artist: 'example.com',
    album: '',
    artworkUrl: '',
    duration: 0,
    position: 0,
    paused: false,
    rate: 1,
    canNext: false,
    canPrev: false,
    reportedAt: NOW
  })
})

test('media state: sidebar artwork renders remote art with no-referrer and falls back to favicon', () => {
  const mediaBar = read('src/renderer/src/components/MediaBar.tsx')
  // Artwork wins while it loads; onError flips artFailed and the favicon is used.
  assert.match(mediaBar, /const artSrc = media && media\.artworkUrl && !artFailed \? media\.artworkUrl : ''/)
  assert.match(mediaBar, /const favSrc = !artSrc && fallbackIcon && !iconFailed \? fallbackIcon : ''/)
  assert.match(mediaBar, /onError=\{\(\) => setArtFailed\(true\)\}/)
  assert.match(mediaBar, /onError=\{\(\) => setIconFailed\(true\)\}/)
  // Every artwork/favicon <img> must not leak a Referer header.
  const imgs = mediaBar.match(/<img[\s\S]*?\/>/g) || []
  assert.ok(imgs.length >= 4, 'expected rail + card artwork/favicon images')
  for (const img of imgs) {
    assert.match(img, /referrerPolicy="no-referrer"/)
  }
  // The shell CSP allows the proxied lenore-asset: artwork scheme in <img>.
  const html = read('src/renderer/index.html')
  assert.match(html, /img-src[^;]*lenore-asset:/)
  assert.match(html, /img-src[^;]*data:/)
})

test('media state: fallback honors paused input and rejects non-web pages', () => {
  const paused = buildFallbackMediaState({
    pageUrl: 'https://open.spotify.com/',
    tabTitle: 'Blinding Lights - Spotify',
    isPlaying: false,
    now: NOW
  })
  assert.equal(paused.paused, true)
  assert.equal(buildFallbackMediaState({ pageUrl: 'lenore://home', tabTitle: 'Home', now: NOW }), null)
  assert.equal(buildFallbackMediaState({ pageUrl: 'about:blank', tabTitle: '', now: NOW }), null)
  assert.equal(buildFallbackMediaState({ pageUrl: '', tabTitle: '', now: NOW }), null)
})
