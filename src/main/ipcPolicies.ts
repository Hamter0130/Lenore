import type { SenderRole } from './senderGuard'

/**
 * SEC-01: explicit allowlist for every `ipcMain` channel registered in
 * `registerIpc()` (src/main/index.ts). The guarded registrar is deny-by-default:
 * a channel missing from this table is blocked and logged, never exposed.
 *
 * Roles are described in src/main/senderGuard.ts. `unknown` is never listed.
 * Each role set below has been checked against what the corresponding renderer
 * view actually calls (from the `window.lenore` bridge in src/preload/index.ts).
 */

type Policy = readonly SenderRole[]

// --- Role groups -----------------------------------------------------------

/** Every view that runs the shell preload (`index.js`) and calls getSnapshot. */
const BRIDGE_VIEWS: Policy = ['shell', 'overlay', 'popup']

/** Main browser window only. */
const SHELL: Policy = ['shell']

/** Main shell + floating sidebar / docked flyout / tab-group menu overlays. */
const SHELL_OVERLAY: Policy = ['shell', 'overlay']

/** Main shell + a popup view that legitimately drives the same feature. */
const SHELL_POPUP: Policy = ['shell', 'popup']

/** Overlay views only (the shell posts the same messages for popups it owns). */
const OVERLAY_ONLY: Policy = ['overlay']

/** Popup views only (Lemini and Peek windows). */
const POPUP_ONLY: Policy = ['popup']

/** Sandboxed web-page preload only. */
const PAGE_ONLY: Policy = ['page']

/** Main shell plus sandboxed pages (the webview preload relays these). */
const SHELL_PAGE: Policy = ['shell', 'page']

/** Dedicated password-manager auth window only (own preload, own role). */
const VAULT_AUTH_ONLY: Policy = ['vault-auth']

/** Dedicated password-manager autofill overlay window only. */
const VAULT_OVERLAY_ONLY: Policy = ['vault-overlay']

/** Widevine opt-in card view only (dedicated minimal preload). */
const DRM_OPTIN_ONLY: Policy = ['drm-optin']

// --- Channel allowlist ------------------------------------------------------

export const IPC_ROLE_POLICIES: Readonly<Record<string, Policy>> = {
  // Read-only shared channels: every renderer view (shell, overlays, popups)
  // syncs the snapshot and resolved theme tokens. No page view can reach them
  // because the webview preload exposes no bridge.
  'lenore:get-snapshot': BRIDGE_VIEWS,
  'lenore:get-theme-tokens': ['shell', 'overlay', 'popup', 'drm-optin'],
  // PERF-01 collection reads: full copies used to (re)baseline the incremental
  // history / downloads state in the shell, floating sidebar and downloads popover.
  'lenore:get-downloads': BRIDGE_VIEWS,

  // Stats / shields / history / memory monitor (PERF-01: these replace the
  // stats, activeTabShields, privacy, history and downloads fields the
  // structural snapshot used to carry).
  'lenore:get-stats': SHELL_OVERLAY,
  'lenore:get-shields-state': SHELL_POPUP, // shell chip + Shields popover
  'lenore:get-history': SHELL_OVERLAY, // shell history views + sidebar history count
  'lenore:get-memory-snapshot': SHELL_OVERLAY,
  'lenore:set-memory-watch': SHELL_OVERLAY, // shell + floating sidebar report visibility
  'lenore:sleep-tab': SHELL_OVERLAY,
  'lenore:wake-tab': SHELL_OVERLAY,

  // Window & layout
  'lenore:window-action': SHELL,
  'lenore:set-content-bounds': SHELL,
  'lenore:set-overlay-open': SHELL,
  'lenore:set-shell-popup-open': SHELL,

  // Tabs
  'lenore:activate-tab': SHELL_OVERLAY,
  'lenore:create-tab': SHELL_OVERLAY,
  'lenore:close-tab': SHELL_OVERLAY,
  'lenore:navigate-tab': SHELL,
  'lenore:tab-action': SHELL_OVERLAY,
  'lenore:update-tab-meta': SHELL_OVERLAY,
  'lenore:move-tab': SHELL_OVERLAY,
  'lenore:clear-today': SHELL_OVERLAY,
  'lenore:toggle-split': SHELL,
  'lenore:split-with-tab': SHELL_OVERLAY,
  'lenore:close-split': SHELL,
  'lenore:split-drag-start': SHELL,
  // The page preload sends this when the user releases a split-drag mouseup
  // inside the page view; reported behaviour is unchanged.
  'lenore:split-drag-end': SHELL_PAGE,
  'lenore:tab-drag-start': SHELL_OVERLAY,
  'lenore:tab-drag-end': SHELL_OVERLAY,
  'lenore:restore-archived': SHELL,
  'lenore:delete-archived': SHELL,
  'lenore:clear-archived': SHELL,
  'lenore:hibernate-inactive': SHELL,
  'lenore:hibernate-tab': SHELL,

  // Spaces
  'lenore:switch-space': SHELL_OVERLAY,
  'lenore:create-space': SHELL,
  'lenore:update-space': SHELL_OVERLAY,
  'lenore:delete-space': SHELL,

  // Folders
  'lenore:create-folder': SHELL_OVERLAY,
  'lenore:update-folder': SHELL_OVERLAY,
  'lenore:delete-folder': SHELL_OVERLAY,
  'lenore:move-folder': SHELL_OVERLAY,

  // Peek & Lemini (a page preload can request a peek via webview-peek; the
  // shell opens/closes the floating windows, while each window's own header
  // drives its state and actions through the popup bridge)
  'lenore:open-peek': SHELL,
  'lenore:close-peek': SHELL,
  'lenore:expand-peek': SHELL,
  'lenore:get-peek-state': POPUP_ONLY, // Peek window header (role: popup)
  'lenore:peek-action': POPUP_ONLY,
  'lenore:open-mini': SHELL,
  'lenore:get-mini-state': POPUP_ONLY, // Lemini window header (role: popup)
  'lenore:mini-action': POPUP_ONLY,

  // WebView preload relays: sandboxed page views only.
  'lenore:webview-peek': PAGE_ONLY,
  'lenore:webview-shortcut': PAGE_ONLY,
  'lenore:webview-page-painted': PAGE_ONLY,
  'lenore:media-report': PAGE_ONLY,

  // Page-generated shield frame config (sendSync from the page preload).
  'lenore:shield-frame-config': PAGE_ONLY,
  // Interstitial actions (certificate / load-error pages) come from the
  // interstitial loaded in a page view (webViewPreload relay), so only `page`
  // may send them.
  'lenore:cert-action': PAGE_ONLY,

  // Media controller
  'lenore:get-media-state': SHELL_OVERLAY,
  'lenore:media-command': SHELL_OVERLAY,

  // Air Traffic Control / Boosts / Zap
  'lenore:route-incoming': SHELL,
  'lenore:test-air-traffic': SHELL,
  'lenore:upsert-atc': SHELL,
  'lenore:delete-atc': SHELL,
  'lenore:upsert-boost': SHELL,
  'lenore:delete-boost': SHELL,
  'lenore:toggle-zap': SHELL,

  // Easels
  'lenore:create-easel': SHELL_OVERLAY,
  'lenore:update-easel': SHELL,
  'lenore:delete-easel': SHELL,
  'lenore:capture-easel': SHELL,

  // uBlock panels
  'lenore:open-ublock-popup': SHELL,
  // The shell dismisses the extension popup; main also closes it on Escape/blur.
  'lenore:close-ublock-popup': SHELL,
  'lenore:open-ublock-dashboard': SHELL_POPUP, // ShieldsPopup has a dashboard button

  // Shields
  'lenore:toggle-shields-popup': SHELL,
  'lenore:close-shields-popup': SHELL,
  'lenore:shields-popup-size': POPUP_ONLY,
  'lenore:shields-set-rule': SHELL_POPUP,
  'lenore:shields-reset-rule': SHELL_POPUP,
  'lenore:shields-clear-site-data': SHELL_POPUP,
  'lenore:shields-compat': SHELL_POPUP,
  'lenore:shields-set-permission': SHELL_POPUP,
  'lenore:shields-reset-permissions': SHELL,
  'lenore:get-privacy-state': SHELL,
  'lenore:privacy-update-ublock': SHELL,
  'lenore:privacy-set-space-isolation': SHELL,
  'lenore:privacy-clear-space-data': SHELL,
  'lenore:privacy-set-dns': SHELL,
  // ShieldsPopup offers "Relaunch now"; the shell's Settings offers it too.
  'lenore:relaunch-app': SHELL_POPUP,

  // Extensions
  'lenore:extensions-list': SHELL_POPUP, // Extensions popup lists; Settings manages
  'lenore:extensions-install': SHELL,
  'lenore:extensions-uninstall': SHELL,
  'lenore:extensions-set-enabled': SHELL_POPUP, // shell Settings + Extensions popover
  'lenore:extensions-load-unpacked': SHELL,
  'lenore:extensions-open-store': SHELL,
  'lenore:extensions-open-popup': SHELL_POPUP,
  'lenore:extensions-open-options': SHELL_POPUP,
  'lenore:extensions-action-info': SHELL_POPUP,
  'lenore:extensions-set-pinned': SHELL_POPUP,
  'lenore:extensions-context-menu': SHELL_POPUP,
  'lenore:extensions-open-manager': SHELL_POPUP,
  // ExtensionsMenu.tsx hosts both the top-bar button and the popover content
  // (`?mode=extensions-menu`), so the popup can close the menu itself.
  'lenore:toggle-extensions-menu': SHELL_POPUP,
  'lenore:close-extensions-menu': SHELL_POPUP,
  'lenore:extensions-menu-size': POPUP_ONLY,

  // History & bookmarks (Settings / shell surfaces only)
  'lenore:history-delete': SHELL,
  'lenore:history-clear': SHELL,
  'lenore:bookmark-add': SHELL,
  'lenore:bookmark-remove': SHELL,
  'lenore:bookmark-update': SHELL,

  // Downloads
  'lenore:download-open': SHELL_POPUP,
  'lenore:download-show': SHELL_POPUP,
  'lenore:download-remove': SHELL_POPUP,
  'lenore:downloads-clear': SHELL,
  'lenore:downloads-clear-completed': SHELL_POPUP,
  'lenore:downloads-open-settings': SHELL_POPUP,
  'lenore:toggle-downloads-popup': SHELL,
  'lenore:downloads-open-folder': SHELL_POPUP,
  'lenore:downloads-choose-dir': SHELL,
  'lenore:download-pause': SHELL_POPUP,
  'lenore:download-resume': SHELL_POPUP,
  'lenore:download-retry': SHELL_POPUP,
  'lenore:download-in-lenore': SHELL_POPUP,
  'lenore:downloads-popup-size': POPUP_ONLY,
  // Currently unused by the renderer (main closes on Escape/toggle); allowed
  // for the popup itself so a self-dismiss remains legal.
  'lenore:close-downloads-popup': SHELL_POPUP,

  // Media streams & managed tools
  'lenore:media-streams': SHELL,
  'lenore:media-streams-clear': SHELL_POPUP,
  'lenore:media-download': SHELL_POPUP,
  'lenore:ytdlp-download': SHELL_POPUP,
  'lenore:media-tools': SHELL_POPUP, // getMediaTools(): Settings + Downloads popover
  'lenore:media-tools-state': SHELL,
  'lenore:media-tool-install': SHELL_POPUP,
  'lenore:media-tool-remove': SHELL,
  'lenore:media-tool-choose': SHELL,
  'lenore:media-tool-clear-custom': SHELL,
  'lenore:copy-text': SHELL_POPUP, // clipboard write: shell + Downloads popover copy link
  // Case Files cross-window card copy/paste: main keeps an in-memory buffer,
  // stores only strictly validated Case Card payloads, and returns only that
  // buffer (never raw system clipboard text).
  'lenore:read-case-card': SHELL,
  'lenore:write-case-card': SHELL,

  // Homepage wallpapers (shell Settings / Home only)
  'lenore:pick-home-wallpaper': SHELL,
  'lenore:set-home-wallpaper': SHELL,
  'lenore:remove-home-wallpaper': SHELL,
  'lenore:save-home-wallpaper': SHELL,
  'lenore:apply-saved-wallpaper': SHELL,
  'lenore:delete-saved-wallpaper': SHELL,
  'lenore:reextract-home-wallpaper': SHELL,

  // Browsing data & app info
  'lenore:clear-browsing-data': SHELL,
  'lenore:app-info': SHELL,

  // In-app auto-updates: shell bridge only; payloads validated in main and
  // opening a release page is limited to GitHub URLs for Hamter0130/Lenore
  // release tags. Download and install take no payload.
  'lenore:update-status': SHELL,
  'lenore:update-check': SHELL,
  'lenore:update-download': SHELL,
  'lenore:update-install': SHELL,
  'lenore:update-open-release': SHELL,

  // First-run onboarding (shell bridge only; payloads validated in main)
  'lenore:onboarding-detect-browsers': SHELL,
  'lenore:onboarding-import-bookmarks': SHELL,
  'lenore:onboarding-complete': SHELL,

  // Settings & appearance
  // Shared settings channel (temporary exception): the shell, the floating
  // sidebar overlay (collapse/expand, style) and the Shields popup (cookie
  // toggle) all patch the settings object through this one handler. Kept open
  // to every shell-preload view; the patch validation lives in updateSettings.
  'lenore:update-settings': BRIDGE_VIEWS,
  'lenore:set-website-theme': SHELL,
  'lenore:glass-preview': SHELL,
  'lenore:floating-sidebar-preview': SHELL,
  'lenore:floating-sidebar-action': OVERLAY_ONLY, // relay from overlays to shell modals
  'lenore:floating-sidebar-flyout': SHELL_OVERLAY,
  'lenore:docked-sidebar-flyout': SHELL_OVERLAY,
  'lenore:docked-sidebar-flyout-dismiss': OVERLAY_ONLY,
  'lenore:docked-sidebar-flyout-size': OVERLAY_ONLY,

  // Tab-group menu lifecycle
  'lenore:open-tab-group-menu': SHELL_OVERLAY,
  'lenore:close-tab-group-menu': OVERLAY_ONLY,

  // Find bar (a popup view; the shell opens it via main-process shortcuts)
  'lenore:find-query': POPUP_ONLY,
  'lenore:find-step': POPUP_ONLY,
  'lenore:close-find-bar': POPUP_ONLY,

  // Widevine opt-in card (native view above the page; main applies Yes /
  // Not-now / Restart to the prompt it currently shows, renderer sends no host)
  'lenore:drm-optin-yes': DRM_OPTIN_ONLY,
  'lenore:drm-optin-not-now': DRM_OPTIN_ONLY,
  'lenore:drm-optin-restart-now': DRM_OPTIN_ONLY,

  // Password manager (v1, local only). The two roles are mutually exclusive:
  // the shell never receives the master password and the auth window never
  // sees vault listings or stored entries. There is deliberately NO
  // `vault:reveal` channel in v1 — passwords stay write-only for the shell.
  'vault:open-auth': SHELL,
  'vault:status': SHELL,
  'vault:list': SHELL,
  'vault:get-for-edit': SHELL,
  'vault:save': SHELL,
  'vault:delete': SHELL,
  'vault:generate': SHELL,
  'vault:copy': SHELL,
  'vault:export': SHELL,
  'vault:csv-preview': SHELL,
  'vault:csv-import': SHELL,
  'vault:csv-cancel': SHELL,
  'vault:csv-cleanup': SHELL,
  'vault:csv-delete': SHELL,
  'vault:remove-never-origin': SHELL,
  'vault:lock': SHELL,

  'vault-auth:status': VAULT_AUTH_ONLY,
  'vault-auth:create': VAULT_AUTH_ONLY,
  'vault-auth:unlock': VAULT_AUTH_ONLY,
  'vault-auth:change-master': VAULT_AUTH_ONLY,
  'vault-auth:restore-backup': VAULT_AUTH_ONLY,
  'vault-auth:delete-all': VAULT_AUTH_ONLY,
  'vault-auth:pick-import-file': VAULT_AUTH_ONLY,
  'vault-auth:import-file': VAULT_AUTH_ONLY,
  'vault-auth:cancel': VAULT_AUTH_ONLY,

  // Password-manager autofill (phase 6). Page → main and overlay → main are
  // one-way `ipcMain.on` channels with no reply value. Pages can only report
  // field/capture hints for their own top frame; the overlay can only send
  // user intents. Neither role can reach vault:* or vault-auth:*.
  'lenore-page:field': PAGE_ONLY,
  'lenore-page:login-capture': PAGE_ONLY,
  'lenore-page:login-state': PAGE_ONLY,
  'lenore-page:suggest-dismiss': PAGE_ONLY,
  'vault-overlay:choose': VAULT_OVERLAY_ONLY,
  'vault-overlay:unlock': VAULT_OVERLAY_ONLY,
  'vault-overlay:prompt-response': VAULT_OVERLAY_ONLY,
  'vault-overlay:dismiss': VAULT_OVERLAY_ONLY
}
