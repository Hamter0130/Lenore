import type { ThemeTokenPayload } from '../../shared/types'
import { normalizeCornerRadius } from '../../shared/sidebarStyle'
import { setCornerRadius } from './cornerRadius'

/**
 * Applies resolved theme tokens (accent, accent-tinted tab-strip/panel
 * surfaces, the emerald utility scale) to the document root. Every renderer
 * view — the main shell, floating sidebar, flyouts, menus, Shields/Extensions/
 * Downloads popovers, Find bar and Lenore Mini — runs this so chrome follows
 * the active Space's theme (and its homepage wallpaper palette) live.
 */
export function applyThemeTokens(payload: ThemeTokenPayload | null | undefined): void {
  if (!payload || typeof payload !== 'object' || !payload.vars) return
  if (typeof document === 'undefined') return
  const root = document.documentElement
  for (const [name, value] of Object.entries(payload.vars)) {
    if (typeof value === 'string' && name.startsWith('--')) {
      root.style.setProperty(name, value)
    }
  }
  // Global corner radius (Settings > Appearance > Corner radius): written as
  // the --lenore-radius token every chrome surface reads, and mirrored into
  // the live radius store so Liquid Glass rebuilds its refraction map.
  if (typeof payload.radius === 'number' && Number.isFinite(payload.radius)) {
    const px = normalizeCornerRadius(payload.radius)
    root.style.setProperty('--lenore-radius', `${px}px`)
    setCornerRadius(px)
  }
  if (payload.appearance === 'light' || payload.appearance === 'dark') {
    // `data-mode` drives the explicit dark/light foreground + surface token
    // sets in index.css (`--text-primary`, `--text-muted`, `--surface-pill`,
    // `--border-hairline`, `--popup-bg`); `data-lenore-theme` keeps the legacy
    // appearance marker for existing selectors.
    root.dataset.mode = payload.appearance
    root.dataset.lenoreTheme = payload.appearance
  }
  if (typeof payload.spaceId === 'string' && payload.spaceId) {
    root.dataset.lenoreSpace = payload.spaceId
  }
  if (typeof payload.source === 'string' && payload.source) {
    root.dataset.lenoreThemeSource = payload.source
  }
}

/**
 * Subscribes the current view to live theme tokens. Call once before mounting
 * React: the preload buffers the latest broadcast so a payload sent before the
 * view loaded is replayed immediately, and the initial invoke covers the
 * window between preload evaluation and main's first broadcast.
 */
export function installThemeTokenSync(): void {
  if (typeof window === 'undefined') return
  // The Widevine card view runs a minimal dedicated preload (window.drmOptIn,
  // no window.lenore); it relays theme tokens the same way.
  const api = (window.lenore ??
    (window as unknown as { drmOptIn?: unknown }).drmOptIn) as
    | {
        onThemeTokens?: (cb: (payload: ThemeTokenPayload) => void) => () => void
        getThemeTokens?: () => Promise<ThemeTokenPayload>
      }
    | undefined
  if (!api) return
  const { onThemeTokens, getThemeTokens } = api
  if (typeof onThemeTokens === 'function') {
    onThemeTokens((payload) => applyThemeTokens(payload))
  }
  if (typeof getThemeTokens === 'function') {
    void getThemeTokens()
      .then((payload) => applyThemeTokens(payload))
      .catch(() => {
        // Main may not be ready yet; the broadcast stream will catch us up.
      })
  }
}
