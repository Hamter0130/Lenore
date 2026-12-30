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

  // Real Chrome exposes three members on `window.chrome` (`loadTimes`, `csi`
  // and `app`); Electron leaves `window.chrome` an empty object, and Google's
  // sign-in check reads that surface as an embedded-browser signal. Fill in
  // only the missing members so a real Chrome surface is never replaced.
  try {
    const existing = (w as { chrome?: unknown }).chrome
    const chromeObj: Record<string, unknown> =
      existing && typeof existing === 'object' ? (existing as Record<string, unknown>) : {}
    if (chromeObj !== existing) {
      Object.defineProperty(window, 'chrome', {
        value: chromeObj,
        writable: true,
        enumerable: true,
        configurable: true
      })
    }
    const nativeLike = (
      name: string,
      impl: (...args: unknown[]) => unknown
    ): ((...args: unknown[]) => unknown) => {
      const target = function (): undefined {
        return undefined
      }
      try {
        Object.defineProperty(target, 'name', { value: name, configurable: true })
      } catch {
        // ignore
      }
      // A Proxy around a function reports "[native code]" through
      // Function.prototype.toString, like Chrome's own bindings.
      return new Proxy(target, {
        apply(_target, thisArg, args) {
          return impl.apply(thisArg, args)
        }
      }) as unknown as (...args: unknown[]) => unknown
    }
    const defineMember = (key: string, value: unknown): void => {
      if (key in chromeObj) return
      try {
        Object.defineProperty(chromeObj, key, {
          value,
          writable: true,
          enumerable: true,
          configurable: true
        })
      } catch {
        // ignore
      }
    }
    const perf =
      typeof performance !== 'undefined' && performance && typeof performance.now === 'function'
        ? performance
        : null
    const navEntry = (() => {
      try {
        const entries =
          perf && typeof perf.getEntriesByType === 'function'
            ? perf.getEntriesByType('navigation')
            : []
        const first =
          entries && entries.length > 0 ? (entries[0] as unknown as Record<string, unknown>) : null
        return first
      } catch {
        return null
      }
    })()
    const legacyTiming = (() => {
      try {
        const t = perf ? (perf as unknown as { timing?: Record<string, number> }).timing : null
        return t && typeof t === 'object' ? t : null
      } catch {
        return null
      }
    })()
    const originMs = (() => {
      try {
        const value = perf && typeof perf.timeOrigin === 'number' ? perf.timeOrigin : 0
        if (value > 0) return value
        if (legacyTiming && typeof legacyTiming.navigationStart === 'number') {
          return legacyTiming.navigationStart
        }
      } catch {
        // ignore
      }
      return 0
    })()
    const navValue = (key: string): number => {
      const value = navEntry ? navEntry[key] : undefined
      return typeof value === 'number' && isFinite(value) && value > 0 ? value : 0
    }
    const legacyValue = (key: string): number => {
      const value = legacyTiming ? legacyTiming[key] : undefined
      return typeof value === 'number' && isFinite(value) && value > 0 ? value : 0
    }
    const secondsFromOrigin = (offsetMs: number): number =>
      offsetMs > 0 && originMs > 0 ? (originMs + offsetMs) / 1000 : 0
    const firstPaintMs = (() => {
      try {
        const entries =
          perf && typeof perf.getEntriesByType === 'function' ? perf.getEntriesByType('paint') : []
        for (const entry of entries as unknown as Array<Record<string, unknown>>) {
          if (entry && entry.name === 'first-paint' && typeof entry.startTime === 'number') {
            return entry.startTime
          }
        }
      } catch {
        // ignore
      }
      return 0
    })()
    const domContentLoadedMs = (() => {
      const fromEntry = navValue('domContentLoadedEventEnd')
      return fromEntry > 0 ? fromEntry : legacyValue('domContentLoadedEventEnd')
    })()
    const loadEndMs = (() => {
      const fromEntry = navValue('loadEventEnd')
      return fromEntry > 0 ? fromEntry : legacyValue('loadEventEnd')
    })()
    defineMember(
      'loadTimes',
      nativeLike('', () => ({
        requestTime: originMs > 0 ? originMs / 1000 : 0,
        startLoadTime: secondsFromOrigin(navValue('fetchStart')),
        commitLoadTime: secondsFromOrigin(navValue('responseStart')),
        finishDocumentLoadTime: secondsFromOrigin(domContentLoadedMs),
        finishLoadTime: secondsFromOrigin(loadEndMs),
        firstPaintTime: secondsFromOrigin(firstPaintMs),
        firstPaintAfterLoadTime: 0,
        navigationType: (() => {
          const type = navEntry && typeof navEntry.type === 'string' ? navEntry.type : ''
          if (type === 'reload') return 'Reload'
          if (type === 'back_forward') return 'BackForward'
          return 'Other'
        })(),
        wasFetchedViaSpdy: false,
        wasNpnNegotiated: false,
        npnNegotiatedProtocol: '',
        wasAlternateProtocolAvailable: false,
        connectionInfo: 'unknown'
      }))
    )
    defineMember(
      'csi',
      nativeLike('', () => ({
        startE: originMs > 0 ? Math.round(originMs) : 0,
        onloadT:
          domContentLoadedMs > 0 && originMs > 0 ? Math.round(originMs + domContentLoadedMs) : 0,
        pageT: perf ? perf.now() : 0,
        tran: 15
      }))
    )
    defineMember('app', {
      isInstalled: false,
      getDetails: nativeLike('getDetails', () => null),
      getIsInstalled: nativeLike('getIsInstalled', () => false),
      installState: nativeLike('installState', () => undefined),
      runningState: nativeLike('runningState', () => 'cannot_run'),
      InstallState: {
        DISABLED: 'disabled',
        INSTALLED: 'installed',
        NOT_INSTALLED: 'not_installed'
      },
      RunningState: {
        CANNOT_RUN: 'cannot_run',
        READY_TO_RUN: 'ready_to_run',
        RUNNING: 'running'
      }
    })
  } catch {
    // ignore
  }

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
