// ---------------------------------------------------------------------------
// Load-error interstitial
// ---------------------------------------------------------------------------
// A self-contained, flat dark page loaded into the tab when a main-frame load
// fails (DNS failure, refused connection, offline, timeout, blocked
// navigation...). It replaces Electron's blank fail canvas with readable text
// and two explicit choices:
//
//   - "Try again" (primary): asks the main process to retry the failed URL.
//   - "Go back": leaves the failed address for the previous page / home.
//
// Buttons reuse the `data-lenore-cert-action` relay understood by the
// sandboxed page preload (the only tokens it forwards are `back` and
// `proceed`). On a load-error page `proceed` means "retry"; BrowserEngine's
// interstitial action handler dispatches by the entry's `kind`.
// No scripts are needed on this page.
// ---------------------------------------------------------------------------

export interface LoadErrorInfo {
  /** Failing host as shown to the user (hostname, plus :port when present). */
  host: string
  /** Full URL that failed to load. */
  url: string
  /** Chromium error code, e.g. ERR_NAME_NOT_RESOLVED. */
  errorCode: string
  /** True for navigations blocked by a content blocker (ERR_BLOCKED_*). */
  blocked?: boolean
}

function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

export function buildLoadErrorHtml(info: LoadErrorInfo): string {
  const host = escapeHtml(info.host || 'this address')
  const rawUrl = escapeHtml(info.url || '')
  const code = escapeHtml(info.errorCode || 'ERR_FAILED')
  const blocked = Boolean(info.blocked)
  const title = blocked ? 'This page was blocked' : 'This site can&#39;t be reached'
  const lead = blocked
    ? `Lenore blocked <strong>${host}</strong> before it loaded. Lenore Shields or an extension matched this address.`
    : `Lenore couldn&#39;t load <strong>${host}</strong>. The address may be misspelled, the site may be down, or your connection may be offline.`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${blocked ? 'Page blocked' : 'Site unreachable'}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    background: #101016;
    color: #e4e4e7;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    font-size: 14px;
    line-height: 1.55;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    overflow: auto;
  }
  main { width: 100%; max-width: 640px; padding: 12vh 32px 48px; }
  .icon {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #1c2433;
    border: 1px solid rgba(125, 211, 252, 0.32);
    color: #7dd3fc;
    margin-bottom: 20px;
  }
  h1 { font-size: 24px; font-weight: 600; letter-spacing: -0.01em; margin: 0 0 12px; color: #fafafa; }
  p { margin: 0 0 12px; color: #a1a1aa; }
  p.lead { font-size: 14px; }
  p.lead strong { color: #f4f4f5; font-weight: 600; }
  .meta {
    margin: 18px 0 22px;
    padding: 12px 14px;
    border-radius: 10px;
    background: #17171f;
    border: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 12px;
    color: #a1a1aa;
  }
  .meta div { display: flex; gap: 8px; flex-wrap: wrap; }
  .meta div + div { margin-top: 6px; }
  .meta span { color: #71717a; min-width: 92px; }
  code {
    font-family: Consolas, "Cascadia Mono", ui-monospace, monospace;
    font-size: 12px;
    color: #e4e4e7;
    background: rgba(255, 255, 255, 0.06);
    padding: 1px 6px;
    border-radius: 6px;
    word-break: break-all;
  }
  .actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-top: 4px; }
  button { font: inherit; cursor: pointer; }
  button:focus-visible { outline: 2px solid #a78bfa; outline-offset: 2px; }
  .primary {
    background: #6d5dfc;
    color: #ffffff;
    border: 1px solid #7c6cfc;
    border-radius: 10px;
    padding: 9px 18px;
    font-size: 13px;
    font-weight: 600;
  }
  .primary:hover { background: #7a6bff; }
  .secondary {
    background: transparent;
    color: #d4d4d8;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 10px;
    padding: 8px 16px;
    font-size: 13px;
    font-weight: 500;
  }
  .secondary:hover { background: rgba(255, 255, 255, 0.06); }
  .hint { margin-top: 18px; font-size: 12.5px; color: #71717a; }
</style>
</head>
<body>
<main data-load-error data-load-error-code="${code}" data-load-error-url="${rawUrl}">
  <div class="icon" aria-hidden="true">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
  </div>
  <h1>${title}</h1>
  <p class="lead">${lead}</p>
  <div class="meta">
    <div><span>Address</span><code data-load-error-host-text>${host}</code></div>
    <div><span>Error code</span><code data-load-error-code-text>${code}</code></div>
  </div>
  <div class="actions">
    <button type="button" class="primary" id="load-retry" data-lenore-cert-action="proceed" autofocus>Try again</button>
    <button type="button" class="secondary" id="load-back" data-lenore-cert-action="back">Go back</button>
  </div>
  <p class="hint">If you typed the address, check the spelling and try again.</p>
</main>
</body>
</html>`
}

export function buildLoadErrorDataUrl(info: LoadErrorInfo): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(buildLoadErrorHtml(info))}`
}
