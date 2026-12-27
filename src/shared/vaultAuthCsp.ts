/**
 * Content-Security-Policy for the dedicated vault auth window.
 *
 * Production is locked down completely: no inline script/style, no remote
 * resources, no network, no frames, no workers, no forms. Development adds
 * only what the Vite dev server needs for HMR (inline style injection and the
 * dev-server websocket); the production build never includes those tokens.
 */
export function vaultAuthCsp(isDev: boolean): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    isDev ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
    "font-src 'self'",
    "img-src 'none'",
    isDev ? "connect-src 'self' ws: wss: http: https:" : "connect-src 'none'",
    "media-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
}
