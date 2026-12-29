// Widevine opt-in: known-site list + decision + wiring (no Electron needed).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DRM_SITES,
  drmPromptForUrl,
  drmSiteNameForHost,
  hostnameOfUrl,
  normalizeDismissedHosts,
  drmOptInYesPatch,
  drmOptInDismissedPatch,
  shouldPromptDrmOptIn
} from '../src/main/drmOptIn.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

test('listed sites match by exact hostname only (no lookalikes, no subdomains)', () => {
  for (const { host, name } of DRM_SITES) {
    assert.equal(drmSiteNameForHost(host), name, host)
    assert.equal(drmSiteNameForHost(host.toUpperCase()), name, host + ' is case-insensitive')
  }
  assert.equal(drmSiteNameForHost('open.spotify.com'), 'Spotify')
  assert.equal(drmSiteNameForHost('www.netflix.com'), 'Netflix')
  // Lookalikes / suffix tricks / subdomains must never match.
  for (const bad of [
    'open.spotify.com.evil.example',
    'evilopen.spotify.com',
    'sub.open.spotify.com',
    'www.open.spotify.com',
    'notnetflix.com',
    'netflix.com.evil.example',
    'primevideo.com.evil.example',
    'amazon.com',
    'youtube.com',
    'tv.apple.com',
    'localhost',
    ''
  ]) {
    assert.equal(drmSiteNameForHost(bad), null, bad + ' must not match')
  }
  assert.equal(hostnameOfUrl('https://OPEN.Spotify.COM:443/play?x=1'), 'open.spotify.com')
  assert.equal(hostnameOfUrl('not a url'), '')
})

test('prompt decision: DRM off + listed active host + not dismissed', () => {
  const off = { drmPlayback: false, drmOptInDismissedHosts: [] }
  assert.deepEqual(drmPromptForUrl('https://open.spotify.com/', off), { host: 'open.spotify.com', name: 'Spotify' })
  assert.deepEqual(drmPromptForUrl('https://www.netflix.com/browse', off), { host: 'www.netflix.com', name: 'Netflix' })
  // DRM on: never prompt.
  assert.equal(drmPromptForUrl('https://open.spotify.com/', { drmPlayback: true, drmOptInDismissedHosts: [] }), null)
  // Dismissed host: never prompt for that site again.
  assert.equal(
    drmPromptForUrl('https://open.spotify.com/', { drmPlayback: false, drmOptInDismissedHosts: ['open.spotify.com'] }),
    null
  )
  // ...but a different listed site still prompts.
  assert.deepEqual(
    drmPromptForUrl('https://www.netflix.com/', { drmPlayback: false, drmOptInDismissedHosts: ['open.spotify.com'] }),
    { host: 'www.netflix.com', name: 'Netflix' }
  )
  // Ordinary + lookalike URLs: no prompt.
  assert.equal(drmPromptForUrl('https://example.com/', off), null)
  assert.equal(drmPromptForUrl('https://open.spotify.com.evil.example/', off), null)
  assert.equal(drmPromptForUrl('lenore://home', off), null)
  assert.equal(drmPromptForUrl('', off), null)
  // Extra (test-only) hosts append, production list unchanged.
  assert.deepEqual(
    drmPromptForUrl('https://drmtest.invalid/', off, [{ host: 'drmtest.invalid', name: 'DRM Test' }]),
    { host: 'drmtest.invalid', name: 'DRM Test' }
  )
  // Junk dismissal state is treated as empty, not as a crash.
  assert.deepEqual(drmPromptForUrl('https://open.spotify.com/', { drmPlayback: false, drmOptInDismissedHosts: 'oops' }), { host: 'open.spotify.com', name: 'Spotify' })
})

test('dismissal list is normalized; Yes/Not-now patches behave', () => {
  assert.deepEqual(normalizeDismissedHosts(['OPEN.Spotify.COM ', 'open.spotify.com', 42, 'https://x.com/', 'nodot', 'www.netflix.com']), ['open.spotify.com', 'www.netflix.com'])
  assert.deepEqual(normalizeDismissedHosts(['localhost']), ['localhost'])
  assert.deepEqual(normalizeDismissedHosts('nope'), [])
  assert.deepEqual(normalizeDismissedHosts(undefined), [])
  assert.deepEqual(drmOptInYesPatch(), { drmPlayback: true })
  assert.deepEqual(drmOptInDismissedPatch({ drmOptInDismissedHosts: ['a.example'] }, 'B.Example'), { drmOptInDismissedHosts: ['a.example', 'b.example'] })
  const dismissed = drmOptInDismissedPatch({}, 'open.spotify.com')
  assert.equal('drmPlayback' in dismissed, false, 'Not now must not touch drmPlayback')
  // Legacy first-launch helper stays inert.
  assert.equal(shouldPromptDrmOptIn({}), false)
})

test('opt-in is wired through store, main-process decision, banner and Privacy panel', () => {
  const store = read('src/main/store.ts')
  assert.match(store, /drmPlayback: false,/s)
  assert.match(store, /drmOptInDismissedHosts: \[\]/)
  assert.match(store, /normalizeDismissedHosts\(rawSettings\.drmOptInDismissedHosts\)/)
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /drmPromptForUrl\(tab\.url, settings, drmExtraSiteHosts\(\)\)/)
  assert.match(engine, /drmOptInPrompt: this\.drmOptInPromptForActiveTab\(settings\)/)
  assert.match(engine, /drmError: drm\.lastError/)
  assert.match(engine, /normalizeDismissedHosts\(\s*patch\.drmOptInDismissedHosts/)
  const types = read('src/shared/types.ts')
  assert.match(types, /drmOptInDismissedHosts\?: string\[\]/)
  assert.match(types, /drmOptInPrompt: DrmOptInPrompt \| null/)
  assert.match(types, /interface DrmOptInPrompt/)
  assert.match(types, /drmError: string \| null/)
  const card = read('src/renderer/src/components/DrmOptInCard.tsx')
  assert.match(card, /Enable protected playback\?/)
  assert.match(card, /about 23/)
  assert.match(card, /data-drm-optin-yes/)
  assert.match(card, /data-drm-optin-no/)
  assert.match(card, /Not now/)
  assert.match(card, /Restart now/)
  assert.match(card, /window\.drmOptIn\?\.restartNow\(\)/)
  // Native overlay, NOT shell DOM: the shell renderer paints UNDER the
  // native page views, so a banner there can be covered. Fail if it returns.
  const app = read('src/renderer/src/App.tsx')
  assert.match(app, /mode === 'drm-optin'/)
  assert.match(app, /<DrmOptInCard \/>/)
  assert.doesNotMatch(app, /data-drm-optin-banner|DrmOptInBanner/)
  assert.match(engine, /new WebContentsView\(\{[\s\S]*?lenore-drm-optin/)
  assert.match(engine, /role: 'drm-optin'/)
  assert.match(engine, /layoutDrmOptInCard/)
  assert.match(engine, /raiseDrmOptInCard/)
  assert.match(engine, /syncDrmOptInCard\(\)/)
  assert.match(engine, /drmOptInYes\(\)/)
  assert.match(engine, /drmOptInNotNow\(\)/)
  // Minimal dedicated preload, separate from vault overlay + popup bridge.
  const preload = read('src/preload/drmOptInPreload.ts')
  assert.match(preload, /exposeInMainWorld\('drmOptIn'/)
  assert.match(preload, /lenore:drm-optin-yes/)
  assert.match(preload, /lenore:drm-optin-not-now/)
  assert.match(preload, /lenore:drm-optin-restart-now/)
  assert.doesNotMatch(preload, /exposeInMainWorld\('lenore'|popupBridge|commonBridge|bridge\//)
  const vite = read('electron.vite.config.ts')
  assert.match(vite, /drmOptInPreload/)
  const policies = read('src/main/ipcPolicies.ts')
  assert.match(policies, /'lenore:drm-optin-yes': DRM_OPTIN_ONLY/)
  assert.match(policies, /'lenore:drm-optin-not-now': DRM_OPTIN_ONLY/)
  assert.match(policies, /'lenore:drm-optin-restart-now': DRM_OPTIN_ONLY/)
  assert.match(read('src/main/senderGuard.ts'), /'drm-optin'/)
  assert.match(read('src/main/index.ts'), /lenore:drm-optin-yes/);
  const panel = read('src/renderer/src/components/PrivacyPanel.tsx')
  assert.match(panel, /data-privacy-drm-retry/)
  assert.match(panel, /data-privacy-drm-error/)
  assert.match(panel, /privacy\.drmError/)
  assert.match(panel, /updateSettings\(\{ drmPlayback: enabled \}\)/)
  // No first-launch prompt remains and no page injection was added.
  assert.doesNotMatch(read('src/renderer/src/App.tsx'), /drmOptInPromptSeen/)
  assert.doesNotMatch(read('src/main/browserEngine.ts'), /drmOptInPending/)
})
