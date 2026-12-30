import { contextBridge, ipcRenderer } from 'electron'

// ---------------------------------------------------------------------------
// Google sign-in compatibility: MAIN-world `navigator.userAgentData` override
// ---------------------------------------------------------------------------
// Everywhere else Lenore keeps Electron's native Chromium-only client hints
// (PRIV-01). On Google sign-in/OAuth origins the host rewrites the request
// headers to a Chrome-branded identity; this companion makes the page-visible
// `navigator.userAgentData` agree with those headers so Google's anti-bot
// checks do not see a UA claiming `Chrome/<major>` next to a brand list that
// lacks `Google Chrome`. Patched getters/methods are Proxies around the native
// ones so `Function.prototype.toString` still prints `[native code]`.
export function installGoogleSignInCompat(config: { major?: string; fullVersion?: string }): void {
  const w = window as unknown as Record<string, unknown>
  if (w.__lenoreGoogleSignInCompat) return
  w.__lenoreGoogleSignInCompat = true
  const major = String(config && config.major ? config.major : '').trim()
  if (!major) return
  const fullVersion =
    String(config && config.fullVersion ? config.fullVersion : '').trim() || major + '.0.0.0'
  let uad: Record<string, unknown> | null = null
  try {
    const nav = navigator as unknown as { userAgentData?: unknown }
    uad =
      nav && nav.userAgentData && typeof nav.userAgentData === 'object'
        ? (nav.userAgentData as Record<string, unknown>)
        : null
  } catch {
    uad = null
  }
  if (!uad) return
  const proto = Object.getPrototypeOf(uad) as object | null
  if (!proto) return
  const realBrands = uad.brands
  const freezeList = (
    out: Array<{ brand: string; version: string }>
  ): Array<{ brand: string; version: string }> =>
    Object.freeze(out.map((item) => Object.freeze(item))) as unknown as Array<{
      brand: string
      version: string
    }>
  const buildBrands = (): Array<{ brand: string; version: string }> => {
    const out: Array<{ brand: string; version: string }> = []
    if (Array.isArray(realBrands)) {
      for (const item of realBrands) {
        if (!item || typeof item !== 'object') continue
        const rec = item as { brand?: unknown; version?: unknown }
        if (typeof rec.brand !== 'string') continue
        if (rec.brand === 'Google Chrome' || rec.brand === 'Chromium') continue
        out.push({ brand: rec.brand, version: typeof rec.version === 'string' ? rec.version : '' })
      }
    }
    out.push({ brand: 'Chromium', version: major })
    out.push({ brand: 'Google Chrome', version: major })
    return freezeList(out)
  }
  const buildFullVersionList = (real: unknown): Array<{ brand: string; version: string }> => {
    const out: Array<{ brand: string; version: string }> = []
    if (Array.isArray(real)) {
      for (const item of real) {
        if (!item || typeof item !== 'object') continue
        const rec = item as { brand?: unknown; version?: unknown }
        if (typeof rec.brand !== 'string') continue
        if (rec.brand === 'Google Chrome' || rec.brand === 'Chromium') continue
        out.push({ brand: rec.brand, version: typeof rec.version === 'string' ? rec.version : '' })
      }
    }
    out.push({ brand: 'Chromium', version: fullVersion })
    out.push({ brand: 'Google Chrome', version: fullVersion })
    return freezeList(out)
  }
  const findDescriptor = (
    name: string
  ): { owner: object; desc: PropertyDescriptor } | null => {
    let owner: object | null = proto
    while (owner) {
      const desc = Object.getOwnPropertyDescriptor(owner, name)
      if (desc) return { owner, desc }
      owner = Object.getPrototypeOf(owner) as object | null
    }
    return null
  }
  try {
    const found = findDescriptor('brands')
    if (found && typeof found.desc.get === 'function') {
      const getter = new Proxy(found.desc.get, {
        apply() {
          return buildBrands()
        }
      })
      Object.defineProperty(found.owner, 'brands', {
        get: getter,
        set: found.desc.set,
        enumerable: found.desc.enumerable,
        configurable: true
      })
    }
  } catch {
    // ignore
  }
  try {
    const found = findDescriptor('getHighEntropyValues')
    if (found && typeof found.desc.value === 'function') {
      const orig = found.desc.value as (...args: unknown[]) => unknown
      const wrapped = new Proxy(orig, {
        apply(target, _thisArg, args) {
          let result: unknown
          try {
            result = Reflect.apply(target, uad, args)
          } catch (err) {
            return Promise.reject(err)
          }
          return Promise.resolve(result).then((res) => {
            if (!res || typeof res !== 'object') return res
            const source = res as Record<string, unknown>
            const copy: Record<string, unknown> = { ...source }
            copy.brands = buildBrands()
            if (Array.isArray(source.fullVersionList) || 'fullVersionList' in source) {
              copy.fullVersionList = buildFullVersionList(source.fullVersionList)
            }
            if (typeof source.uaFullVersion === 'string') copy.uaFullVersion = fullVersion
            return copy
          })
        }
      })
      Object.defineProperty(found.owner, 'getHighEntropyValues', {
        value: wrapped,
        writable: found.desc.writable,
        enumerable: found.desc.enumerable,
        configurable: true
      })
    }
  } catch {
    // ignore
  }
  try {
    const found = findDescriptor('toJSON')
    if (found && typeof found.desc.value === 'function') {
      const origJson = found.desc.value as (...args: unknown[]) => unknown
      const wrappedJson = new Proxy(origJson, {
        apply(target, _thisArg, args) {
          const res = Reflect.apply(target, uad, args)
          if (!res || typeof res !== 'object') return res
          const copy: Record<string, unknown> = { ...(res as Record<string, unknown>) }
          copy.brands = buildBrands()
          return copy
        }
      })
      Object.defineProperty(found.owner, 'toJSON', {
        value: wrappedJson,
        writable: found.desc.writable,
        enumerable: found.desc.enumerable,
        configurable: true
      })
    }
  } catch {
    // ignore
  }
}

export function applyGoogleSignInCompatFromShieldConfig(
  shieldConfig:
    | { googleSignIn?: { major?: string; fullVersion?: string } | null }
    | null
    | undefined
): void {
  const compat = shieldConfig && shieldConfig.googleSignIn
  if (!compat || typeof compat.major !== 'string' || !compat.major) return
  try {
    contextBridge.executeInMainWorld({
      func: installGoogleSignInCompat,
      args: [
        {
          major: compat.major,
          fullVersion: typeof compat.fullVersion === 'string' ? compat.fullVersion : ''
        }
      ]
    })
  } catch {
    // Shields unavailable: leave the native API untouched.
  }
}

export function requestGoogleSignInCompatFromHost(): void {
  try {
    const shieldConfig = ipcRenderer.sendSync('lenore:shield-frame-config', {
      frameUrl: window.location.href,
      isTopFrame: window === window.top
    }) as { googleSignIn?: { major?: string; fullVersion?: string } | null } | null
    applyGoogleSignInCompatFromShieldConfig(shieldConfig)
  } catch {
    // Host unavailable: leave the native API untouched.
  }
}
