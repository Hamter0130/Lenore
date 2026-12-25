// ---------------------------------------------------------------------------
// Certificate error interstitial
// ---------------------------------------------------------------------------
// A self-contained, flat dark page loaded into the tab when a main-frame load
// fails with a certificate error (ERR_CERT_*). It replaces Chromium's blank
// fail page with readable text and two explicit choices:
//
//   - "Go back to safety" (default, primary): leaves the failed host.
//   - "Advanced" -> "Proceed to <host> (unsafe)": asks the main process to
//     allow that host for this tab only, for this session only.
//
// The buttons carry `data-lenore-cert-action`; the sandboxed page preload
// relays clicks on them to the main process (pages never get an API object).
// ---------------------------------------------------------------------------

export interface CertInterstitialInfo {
  /** Failing host as shown to the user (hostname, plus :port when present). */
  host: string
  /** Full https URL that failed. */
  url: string
  /** Chromium error code, e.g. ERR_CERT_AUTHORITY_INVALID. */
  errorCode: string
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

export function buildCertInterstitialHtml(info: CertInterstitialInfo): string {
  const host = escapeHtml(info.host || 'this site')
  const url = escapeHtml(info.url || '')
  const code = escapeHtml(info.errorCode || 'ERR_CERT_INVALID')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Privacy error</title>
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
  main {
    width: 100%;
    max-width: 640px;
    padding: 12vh 32px 48px;
  }
  .icon {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #2a1d20;
    border: 1px solid rgba(248, 113, 113, 0.35);
    color: #f87171;
    margin-bottom: 20px;
  }
  h1 {
    font-size: 24px;
    font-weight: 600;
    letter-spacing: -0.01em;
    margin: 0 0 12px;
    color: #fafafa;
  }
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
  .link {
    background: transparent;
    border: 0;
    padding: 6px 2px;
    color: #a1a1aa;
    font-size: 12.5px;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .link:hover { color: #e4e4e7; }
  .advanced { margin-top: 14px; }
  .advanced-body { margin-top: 10px; padding-top: 12px; border-top: 1px solid rgba(255, 255, 255, 0.08); }
  .advanced-body p { font-size: 12.5px; margin-bottom: 10px; }
  .advanced-body strong { color: #f4f4f5; }
  .danger {
    background: transparent;
    color: #fbbf24;
    border: 1px solid rgba(251, 191, 36, 0.4);
    border-radius: 10px;
    padding: 8px 14px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .danger:hover { background: rgba(251, 191, 36, 0.1); }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main data-cert-interstitial data-cert-host="${host}" data-cert-code="${code}">
  <div class="icon" aria-hidden="true">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
  </div>
  <h1>This connection is not private</h1>
  <p class="lead">Lenore stopped loading <strong>${host}</strong> because its security certificate could not be verified. Someone could be trying to intercept your connection, or the site could be misconfigured.</p>
  <div class="meta">
    <div><span>Failing host</span><code data-cert-host-text>${host}</code></div>
    <div><span>Error code</span><code data-cert-code-text>${code}</code></div>
    ${url ? `<div><span>Address</span><code data-cert-url-text>${url}</code></div>` : ''}
  </div>
  <div class="actions">
    <button type="button" class="primary" id="cert-back" data-lenore-cert-action="back" autofocus>Go back to safety</button>
  </div>
  <div class="advanced">
    <button type="button" class="link" id="cert-advanced" aria-expanded="false" aria-controls="cert-advanced-body">Advanced</button>
    <div class="advanced-body" id="cert-advanced-body" hidden>
      <p>Proceeding is unsafe. Lenore will only trust this certificate for <strong>${host}</strong>, in this tab, until you close it or Lenore exits. Nothing else on this device is changed.</p>
      <button type="button" class="danger" id="cert-proceed" data-lenore-cert-action="proceed">Proceed to ${host} (unsafe)</button>
    </div>
  </div>
</main>
<script>
  (function () {
    var toggle = document.getElementById('cert-advanced');
    var body = document.getElementById('cert-advanced-body');
    if (!toggle || !body) return;
    toggle.addEventListener('click', function () {
      var open = body.hidden;
      body.hidden = !open;
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        var proceed = document.getElementById('cert-proceed');
        if (proceed) proceed.focus();
      }
    });
  })();
</script>
</body>
</html>`
}

export function buildCertInterstitialDataUrl(info: CertInterstitialInfo): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(buildCertInterstitialHtml(info))}`
}
