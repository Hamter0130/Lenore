// Widevine first-launch opt-in decision + wiring (no Electron needed).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  shouldPromptDrmOptIn,
  drmOptInYesPatch,
  drmOptInDismissedPatch
} from '../src/main/drmOptIn.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

test('fresh profile asks once; already-enabled or already-asked never asks', () => {
  assert.equal(shouldPromptDrmOptIn({}), true, 'fresh profile (both fields unset) asks')
  assert.equal(
    shouldPromptDrmOptIn({ drmPlayback: false, drmOptInPromptSeen: false }),
    true,
    'explicit defaults still ask'
  )
  assert.equal(
    shouldPromptDrmOptIn({ drmPlayback: true, drmOptInPromptSeen: false }),
    false,
    'already enabled via Privacy panel: do not show the popup'
  )
  assert.equal(
    shouldPromptDrmOptIn({ drmPlayback: true, drmOptInPromptSeen: true }),
    false,
    'enabled and seen: no popup'
  )
  assert.equal(
    shouldPromptDrmOptIn({ drmPlayback: false, drmOptInPromptSeen: true }),
    false,
    'dismissed with Not now: never asks again'
  )
  // Non-boolean junk from an old profile is treated as unset (fail to ask once, not twice).
  assert.equal(shouldPromptDrmOptIn({ drmPlayback: 1, drmOptInPromptSeen: 1 }), true)
})

test('Yes enables the existing drmPlayback setting; Not now downloads nothing', () => {
  assert.deepEqual(drmOptInYesPatch(), { drmPlayback: true, drmOptInPromptSeen: true })
  const dismissed = drmOptInDismissedPatch()
  assert.deepEqual(dismissed, { drmOptInPromptSeen: true })
  assert.equal('drmPlayback' in dismissed, false, 'Not now must not touch drmPlayback')
})

test('opt-in is wired through store, snapshot, banner and Privacy panel', () => {
  const store = read('src/main/store.ts')
  assert.match(store, /drmPlayback: false,/)
  assert.match(store, /drmOptInPromptSeen: false,/)
  const engine = read('src/main/browserEngine.ts')
  assert.match(engine, /drmOptInPending: shouldPromptDrmOptIn\(settings\)/)
  assert.match(engine, /drmError: drm\.lastError/)
  const types = read('src/shared/types.ts')
  assert.match(types, /drmOptInPromptSeen\?: boolean/)
  assert.match(types, /drmOptInPending: boolean/)
  assert.match(types, /drmError: string \| null/)
  const banner = read('src/renderer/src/components/DrmOptInBanner.tsx')
  assert.match(banner, /Enable protected playback\?/)
  assert.match(banner, /Spotify and Netflix/)
  assert.match(banner, /about 23/)
  assert.match(banner, /data-drm-optin-yes/)
  assert.match(banner, /data-drm-optin-no/)
  assert.match(banner, /Not now/)
  assert.match(banner, /Restart now/)
  assert.match(banner, /window\.lenore\.relaunchApp\(\)/)
  const app = read('src/renderer/src/App.tsx')
  assert.match(app, /shieldsState\?\.privacy\.drmOptInPending/)
  assert.match(app, /updateSettings\(\{ drmPlayback: true, drmOptInPromptSeen: true \}\)/)
  assert.match(app, /updateSettings\(\{ drmOptInPromptSeen: true \}\)/)
  assert.match(app, /restartOffered=\{drmOptInRestartOffered\}/)
  assert.match(app, /setDrmOptInRestartOffered\(true\)/)
  const panel = read('src/renderer/src/components/PrivacyPanel.tsx')
  assert.match(panel, /data-privacy-drm-retry/)
  assert.match(panel, /Retry/)
  assert.match(panel, /data-privacy-drm-error/)
  assert.match(panel, /privacy\.drmError/)
  assert.match(panel, /data-privacy-drm-note/)
  // The Privacy panel master switch still exists and drives the same setting.
  assert.match(panel, /updateSettings\(\{ drmPlayback: enabled \}\)/)
})
