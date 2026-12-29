// Fingerprinting protection tiers + Shields polish gating checks.
// Run with: npm run test:unit  (tests/fingerprint-mode.test.mjs)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_FINGERPRINT_MODE,
  normalizeFingerprintMode
} from '../src/shared/fingerprintMode.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8')

test('normalizeFingerprintMode defaults to standard and only accepts exact extreme', () => {
  assert.equal(DEFAULT_FINGERPRINT_MODE, 'standard')
  assert.equal(normalizeFingerprintMode('extreme'), 'extreme')
  assert.equal(normalizeFingerprintMode('standard'), 'standard')
  for (const v of [undefined, null, '', 'Extreme', 'EXTREME', ' extreme', true, 1, {}, []]) {
    assert.equal(normalizeFingerprintMode(v), 'standard', JSON.stringify(v))
  }
})

test('fingerprint mode is stored, normalised and exposed in Settings/BrowserSettings', () => {
  const types = read('../src/shared/types.ts')
  assert.ok(types.includes("export type FingerprintProtectionMode = 'standard' | 'extreme'"))
  assert.ok(types.includes('shieldsFingerprintMode?: FingerprintProtectionMode'))
  const store = read('../src/main/store.ts')
  assert.ok(store.includes("shieldsFingerprintMode: 'standard'"))
  assert.ok(
    store.includes(
      'shieldsFingerprintMode: normalizeFingerprintMode(rawSettings.shieldsFingerprintMode)'
    )
  )
  const engine = read('../src/main/browserEngine.ts')
  assert.ok(
    engine.includes(
      'store.settings.shieldsFingerprintMode = normalizeFingerprintMode(patch.shieldsFingerprintMode)'
    )
  )
  assert.ok(engine.includes('patch.shieldsFingerprintMode !== undefined ||'))
  assert.ok(
    engine.includes('fingerprintMode: normalizeFingerprintMode(settings.shieldsFingerprintMode)')
  )
})

test('main-process frame config carries the selected mode to the preload guard', () => {
  const shields = read('../src/main/shields.ts')
  assert.ok(shields.includes('mode: FingerprintProtectionMode'))
  assert.ok(shields.includes("if (!meta) return { fingerprint: false, seed: 0, mode: 'standard' }"))
  const frameCfg = shields.slice(
    shields.indexOf('getFrameConfig(wcId: number'),
    shields.indexOf('setTopUrl(wcId: number')
  )
  assert.ok(
    frameCfg.includes(
      'mode: normalizeFingerprintMode(storeManager.get().settings.shieldsFingerprintMode)'
    )
  )
  const preload = read('../src/preload/webViewPreload.ts')
  assert.ok(preload.includes("mode: shieldConfig.mode === 'extreme' ? 'extreme' : 'standard'"))
  assert.ok(preload.includes('const extreme = Boolean(config && config.mode === \'extreme\')'))
})

test('Settings exposes Standard / Extreme selector with an inline Extreme warning', () => {
  const modal = read('../src/renderer/src/components/SettingsModal.tsx')
  assert.ok(modal.includes('<Segmented<FingerprintProtectionMode>'))
  assert.ok(modal.includes('onChange={(v) => update({ shieldsFingerprintMode: v })}'))
  assert.ok(modal.includes("{ value: 'standard', label: 'Standard' }"))
  assert.ok(modal.includes("{ value: 'extreme', label: 'Extreme' }"))
  const fpStart = modal.indexOf('title="Block fingerprinting"')
  const fpBlock = modal.slice(fpStart, modal.indexOf('title="Block third-party cookies"', fpStart))
  assert.ok(fpBlock.includes('data-fingerprint-mode-controls'))
  assert.ok(fpBlock.includes('data-fingerprint-extreme-warning'))
  assert.ok(fpBlock.includes("settings.shieldsFingerprintMode === 'extreme'"))
  const fpBlockText = fpBlock.replace(/\s+/g, ' ')
  for (const phrase of [
    'audio/video players',
    'CAPTCHAs',
    'date/time pickers',
    'layout/text rendering',
    'anti-bot checks on login pages',
    'Switch back to Standard at any time',
    'next reload or navigation'
  ]) {
    assert.ok(fpBlockText.includes(phrase), 'Extreme warning mentions ' + phrase)
  }
  // Standard tier copy must not claim AudioContext/screen/timezone/fonts are spoofed.
  assert.ok(fpBlockText.includes('AudioContext, screen, timezone and fonts are left untouched'))
  // Scripts row explains that Block scripts needs uBO when it is off.
  const scriptsStart = modal.indexOf('title="Block scripts by default"')
  const scriptsBlock = modal.slice(
    scriptsStart,
    modal.indexOf('title="Forget me when I close a site"', scriptsStart)
  )
  assert.ok(scriptsBlock.includes('settings.enableUblockOrigin === false'))
  assert.ok(scriptsBlock.includes('Requires uBlock Origin'))
})

test('Shields popup mirrors the fingerprint tier and keeps Block scripts gated on uBO', () => {
  const popup = read('../src/renderer/src/components/ShieldsPopup.tsx')
  assert.ok(popup.includes("const fpMode = s.fingerprintMode === 'extreme' ? 'extreme' : 'standard'"))
  assert.ok(popup.includes('data-shield-fp-extreme'))
  assert.ok(popup.includes("fpMode === 'extreme'"))
  assert.ok(
    popup.includes(
      'Extreme mode: standard canvas, WebGL and hardware protection plus AudioContext/analyser noise'
    )
  )
  assert.ok(popup.includes('Standard mode: fuzzes canvas readback'))
  assert.ok(popup.includes('const uboOn = s.ublockOriginEnabled !== false'))
  assert.ok(popup.includes("checked={uboOn && valueOf('blockScripts')}"))
  assert.ok(popup.includes('disabled={!shieldsUp || !uboOn}'))
  assert.ok(popup.includes('data-shield-scripts-requires-ubo'))
  assert.ok(popup.includes('Requires uBlock Origin'))
  assert.ok(popup.includes("if (key === 'blockScripts' && s.ublockOriginEnabled === false) return"))
  assert.ok(popup.includes('globalBlockScripts: uboOn && s.globalBlockScripts'))
  // Footer mirrors the Privacy panel DNT pending state.
  assert.ok(popup.includes('data-shield-dnt={dntStatus}'))
  assert.ok(popup.includes('\u00b7 DNT not confirmed yet'))
  assert.ok(
    popup.includes(
      'DNT: 1 and X-Client-Data stripping are not confirmed active for this uBlock Origin session yet'
    )
  )
})

test('ShieldManager reports uBO availability, fingerprint mode and DNT status per tab', () => {
  const shields = read('../src/main/shields.ts')
  const tabStateStart = shields.indexOf('getTabState(')
  const tabState = shields.slice(tabStateStart, shields.indexOf('// uBlock Origin popup channel'))
  assert.ok(tabState.includes('const ublockOriginEnabled = settings.enableUblockOrigin !== false'))
  assert.ok(tabState.includes('isUboHeaderHygieneApplied(partition)'))
  assert.ok(tabState.includes(": 'pending'"))
  assert.ok(tabState.includes('settings.lenorePrivacyHardening === false'))
  assert.ok(tabState.includes('ublockOriginEnabled,'))
  assert.ok(
    tabState.includes(
      'fingerprintMode: normalizeFingerprintMode(settings.shieldsFingerprintMode),'
    )
  )
  assert.ok(tabState.includes('dntStatus,'))
  const effectiveStart = shields.indexOf('private effectiveFrom(')
  const effective = shields.slice(effectiveStart, shields.indexOf('registerWebContents(', effectiveStart))
  assert.ok(effective.includes('const ublockOriginOn = settings.enableUblockOrigin !== false'))
  assert.ok(
    effective.includes(
      'blockScripts:\n        enabled && ublockOriginOn && (rule.blockScripts ?? settings.shieldsBlockScripts === true),'
    )
  )
  const privacy = read('../src/main/privacy.ts')
  assert.ok(privacy.includes("'Fingerprinting protection (Extreme tier)'"))
  assert.ok(privacy.includes('Standard tier: deterministic per-session noise'))
  assert.ok(privacy.includes('Extreme tier: deterministic per-session noise'))
  const panel = read('../src/renderer/src/components/PrivacyPanel.tsx')
  assert.ok(panel.includes('data-privacy-fingerprint-mode={privacy.fingerprintMode'))
})