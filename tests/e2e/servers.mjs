import https from 'node:https'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const pfx = readFileSync(join(here, 'fixtures', 'cert.pfx'))
const PASSPHRASE = 'lenore-test'

export const HTTPS_PORTS = [8443, 8444, 8445]
export const HTTP_PORT = 18080

const BASE_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", system-ui, sans-serif; background: #eef0f4; color: #1c2230; }
  header { display:flex; align-items:center; gap:10px; height:44px; padding:0 18px; background:#fff; border-bottom:1px solid #d9dde6; }
  header .logo { width:20px; height:20px; border-radius:6px; background:#5b5bd6; }
  main { padding: 16px; }
  .card { background:#fff; border:1px solid #d9dde6; border-radius:12px; padding:18px; width:420px; max-width:100%; }
  h1 { margin:0 0 4px; font-size:20px; }
  p.sub { margin:0 0 14px; color:#5b6475; font-size:13px; }
  label { display:block; font-size:12px; font-weight:600; margin:0 0 4px; color:#333c4e; }
  input[type=text], input[type=search], input[type=password] { width:100%; height:36px; padding:0 10px; border:1px solid #c6ccd8; border-radius:8px; font-size:14px; background:#fff; color:#111; }
  input:focus { outline:none; border-color:#5b5bd6; box-shadow:0 0 0 3px rgba(91,91,214,.2); }
  .field { margin-bottom:10px; }
  button[type=submit], button[type=button] { height:36px; padding:0 18px; border:0; border-radius:8px; background:#5b5bd6; color:#fff; font-size:14px; font-weight:600; cursor:pointer; }
  .other { margin-top:12px; font-size:12px; color:#5b6475; }
  .msg { margin-top:10px; font-size:13px; color:#a12b2b; }
  body.embed { background:#fff; }
  body.embed header, body.embed h1, body.embed .sub, body.embed label, body.embed .other { display:none; }
  body.embed main { padding:0; }
  body.embed .card { width:100%; border:0; border-radius:0; padding:0; box-shadow:none; }
  body.embed .field { margin:0 0 8px; }
  body.embed button { display:block; }
  #frame { position:absolute; left:40px; top:470px; width:440px; height:140px; border:0; background:#fff; }
`

function page({ title = 'Acme Account', body, script = '', embedAware = false }) {
  const embedScript = embedAware
    ? "(function(){ if (new URLSearchParams(location.search).get('embed') === '1') { document.body.classList.add('embed'); var ping = function(m){ try { fetch('/ping?embed=' + m + '&t=' + encodeURIComponent(new URLSearchParams(location.search).get('t') || '')); } catch (e) {} }; var u = document.getElementById('user'); if (u) u.addEventListener('focus', function(){ ping('focus-user'); }); var p = document.getElementById('pass'); if (p) p.addEventListener('focus', function(){ ping('focus-pass'); }); var f = document.getElementById('login-form'); if (f) f.addEventListener('submit', function(){ ping('submit'); }); } })();"
    : ''
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + title + '</title>' +
    '<style>' + BASE_CSS + '</style></head><body>' +
    body +
    '<script>' + embedScript + '\n' + script + '</script></body></html>'
  )
}

const DONE_REPLACE_SCRIPT = `
  function showDone(form, text) {
    var done = document.createElement('div');
    done.id = 'login-done';
    done.textContent = text || 'Signed in.';
    form.replaceWith(done);
  }
`

function loginBody(opts = {}) {
  const autofocus = opts.autofocus ? ' autofocus' : '';
  const pwAutocomplete = opts.newPassword ? 'new-password' : 'current-password';
  return `<header><span class="logo"></span><strong>Acme Account</strong></header>
<main><div class="card" id="login-card">
  <h1>Sign in</h1>
  <p class="sub">Use your Acme account to continue.</p>
  <form id="login-form" method="post" action="/login" novalidate>
    <div class="field"><label for="user">Username or email</label><input id="user" name="username" type="text" autocomplete="username" placeholder="you@example.com"${autofocus}></div>
    <div class="field"><label for="pass">Password</label><input id="pass" name="password" type="password" autocomplete="${pwAutocomplete}" placeholder="Your password"></div>
    <button type="submit" id="submit">Sign in</button>
    <div class="msg" id="msg" hidden>Invalid username or password.</div>
    <div class="other">New here? Create an account</div>
  </form>
</div></main>`
}

function loginScript(behavior) {
  const head = DONE_REPLACE_SCRIPT + `
  var form = document.getElementById('login-form');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var behavior = ` + JSON.stringify(behavior) + `;
    if (behavior === 'stay') {
      var m = document.getElementById('msg');
      m.hidden = false;
      return;
    }
    if (behavior === 'spa') {
      history.pushState({}, '', location.pathname + '?step=2&t=' + (new URLSearchParams(location.search).get('t') || ''));
      showDone(form, 'Signed in (single-page app).');
      return;
    }
    if (behavior === 'redirect') {
      showDone(form, 'Signed in. Redirecting...');
      setTimeout(function () { location.href = 'https://localhost:8444/done?from=' + location.port; }, 20);
      return;
    }
    showDone(form, 'Signed in. Redirecting to your dashboard...');
  });
`
  return head
}

const TWO_STEP_BODY = `<header><span class="logo"></span><strong>Acme Account</strong></header>
<main><div class="card">
  <h1>Sign in</h1>
  <p class="sub">Two-step sign in.</p>
  <form id="step1">
    <div class="field"><label for="user">Username or email</label><input id="user" name="username" type="text" autocomplete="username"></div>
    <button type="button" id="next">Next</button>
  </form>
</div></main>`

const TWO_STEP_SCRIPT = DONE_REPLACE_SCRIPT + `
  document.getElementById('next').addEventListener('click', function () {
    var username = document.getElementById('user').value;
    var step1 = document.getElementById('step1');
    var step2 = document.createElement('form');
    step2.id = 'step2';
    step2.setAttribute('novalidate', '');
    step2.innerHTML = '<input type="hidden" name="username" id="username-hidden" autocomplete="username">' +
      '<div class="field"><label for="pass">Password</label><input id="pass" name="password" type="password" autocomplete="current-password"></div>' +
      '<button type="submit" id="submit">Sign in</button>';
    step2.querySelector('#username-hidden').value = username;
    step1.replaceWith(step2);
    step2.addEventListener('submit', function (e) {
      e.preventDefault();
      showDone(step2, 'Signed in (two-step).');
    });
  });
`

const SIGNUP_BODY = `<header><span class="logo"></span><strong>Acme Account</strong></header>
<main><div class="card">
  <h1>Create account</h1>
  <p class="sub">New account.</p>
  <form id="signup-form" novalidate>
    <div class="field"><label for="user">Username or email</label><input id="user" name="username" type="text" autocomplete="username"></div>
    <div class="field"><label for="pass">New password</label><input id="pass" name="new-password" type="password" autocomplete="new-password"></div>
    <div class="field"><label for="confirm">Confirm password</label><input id="confirm" name="confirm-password" type="password" autocomplete="new-password"></div>
    <button type="submit" id="submit">Create account</button>
  </form>
</div></main>`

const SIGNUP_SCRIPT = DONE_REPLACE_SCRIPT + `
  var form = document.getElementById('signup-form');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    showDone(form, 'Account created.');
  });
`

const IFRAME_BODY = `<header><span class="logo"></span><strong>Acme Account</strong></header>
<main><div class="card" style="width:520px">
  <h1>Sign in</h1>
  <p class="sub">Top frame login form.</p>
  <form id="login-form" novalidate>
    <div class="field"><label for="user">Username or email</label><input id="user" name="username" type="text" autocomplete="username"></div>
    <div class="field"><label for="pass">Password</label><input id="pass" name="password" type="password" autocomplete="current-password"></div>
    <button type="submit" id="submit">Sign in</button>
  </form>
</div></main>
<iframe id="frame" title="Embedded sign in"></iframe>`

const IFRAME_SCRIPT = DONE_REPLACE_SCRIPT + `
  var form = document.getElementById('login-form');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    showDone(form, 'Top frame signed in.');
  });
  var t = new URLSearchParams(location.search).get('t') || '';
  document.getElementById('frame').src = 'https://localhost:8444/login?embed=1&t=' + encodeURIComponent(t);
`

const SEARCH_LIKE_BODY = `<header><span class="logo"></span><strong>Lenore Video</strong>
<form id="search-form" role="search" action="/results" method="get" novalidate>
  <div id="search-container">
    <input id="search" name="search_query" type="text" placeholder="Search" aria-label="Search" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="search" role="combobox" aria-autocomplete="list" aria-haspopup="listbox">
    <button id="search-btn" type="submit" aria-label="Search">Search</button>
  </div>
</form></header>
<main>
  <div class="card" id="video-card">
    <h1>Videos</h1>
    <p class="sub">A YouTube-like search page for autofill checks.</p>
    <div class="field"><label for="search-mobile">Search on mobile</label><input id="search-mobile" type="search" name="q" aria-label="Search" placeholder="Search"></div>
    <form id="site-search-form" action="/site-search" method="get" novalidate>
      <div class="field"><label for="site-search">Search this site</label><input id="site-search" name="site_search" type="text" placeholder="Search this site"></div>
      <button type="submit" id="site-search-btn" aria-label="Search">Search</button>
    </form>
  </div>
  <div class="card" id="quick-card">
    <h1>Quick search</h1>
    <div class="field"><input id="quick-search" name="search_query" type="text" placeholder="Search" aria-label="Search"></div>
    <button type="submit" id="quick-search-btn" aria-label="Search">Search</button>
  </div>
  <div class="card" id="bare-query-card">
    <h1>Query field</h1>
    <form id="bare-query-form" action="/results" method="get" novalidate>
      <div class="field"><input id="field-q" name="q" type="text" placeholder="Type here"></div>
      <button type="submit" id="go-btn">Go</button>
    </form>
  </div>
  <div class="card" id="filter-card">
    <h1>Filter fields</h1>
    <form id="filter-form" action="/filter" method="get" novalidate>
      <div class="field"><input id="field-inputmode" name="filter_text" type="text" placeholder="Find" aria-label="Find" inputmode="search" autocomplete="off"></div>
      <div class="field"><input id="field-role-hint" name="filter_words" type="text" placeholder="Type to filter" aria-label="Filter" role="searchbox" autocomplete="off"></div>
      <button type="submit" id="filter-btn">Apply</button>
    </form>
  </div>
  <div class="card" id="login-card">
    <h1>Sign in</h1>
    <p class="sub">Same page login form.</p>
    <form id="login-form" novalidate>
      <div class="field"><label for="user">Username or email</label><input id="user" name="username" type="text" autocomplete="username"></div>
      <div class="field"><label for="pass">Password</label><input id="pass" name="password" type="password" autocomplete="current-password"></div>
      <button type="submit" id="submit">Sign in</button>
    </form>
  </div>
</main>`

const SEARCH_LIKE_SCRIPT = `
  ['search-form', 'site-search-form', 'login-form', 'bare-query-form', 'filter-form'].forEach(function (id) {
    var form = document.getElementById(id);
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); });
  });
`

const SEARCH_PASSWORD_BODY = `<main>
  <div class="card" id="secret-card">
    <h1>Password field with a search label</h1>
    <form id="secret-form" action="/results" method="get" novalidate>
      <div class="field"><label for="secret-note">Search passphrase</label><input id="secret-note" name="secret_note" type="password" placeholder="Search passphrase"></div>
      <button type="submit" id="go-btn">Go</button>
    </form>
  </div>
</main>`

const SEARCH_PASSWORD_SCRIPT = `
  var sf = document.getElementById('secret-form');
  if (sf) sf.addEventListener('submit', function (e) { e.preventDefault(); });
`

const DONE_BODY = `<header><span class="logo"></span><strong>Acme Account</strong></header>
<main><div class="card"><h1 id="done">Done</h1><p class="sub" id="done-text">Redirected.</p></div></main>`

const DONE_SCRIPT = `
  document.getElementById('done-text').textContent = 'Redirected to ' + location.href;
`

const UA_SHARED_WORKER_JS = `
self.onconnect = function (event) {
  var port = event.ports[0];
  port.onmessage = function () {
    fetch('/ping?workerFetch=shared&includeUa=1').catch(function () {});
    port.postMessage({ ua: navigator.userAgent });
  };
};
`

const UA_SERVICE_WORKER_JS = `
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });
self.addEventListener('message', function (event) {
  if (event.source) event.source.postMessage({ ua: navigator.userAgent });
  fetch('/ping?workerFetch=service&includeUa=1').catch(function () {});
});
`

const UA_PAGE_SCRIPT = `
  window.__ua = { page: navigator.userAgent };
  function recordUa(kind, ua) {
    window.__ua[kind] = ua;
    var el = document.getElementById('ua-result');
    if (el) el.textContent = JSON.stringify(window.__ua);
  }
  fetch('/ping?workerFetch=page&includeUa=1');
  try {
    var shared = new SharedWorker('/ua-worker.js');
    shared.port.onmessage = function (ev) { recordUa('shared', ev.data.ua); };
    shared.port.start();
    shared.port.postMessage('ua');
  } catch (e) { recordUa('sharedError', String(e)); }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (ev) { recordUa('service', ev.data.ua); });
    navigator.serviceWorker.register('/ua-sw.js').then(function (reg) {
      return navigator.serviceWorker.ready.then(function () {
        var target = navigator.serviceWorker.controller || reg.active;
        if (target) target.postMessage('ua');
      });
    }).catch(function (e) { recordUa('serviceError', String(e)); });
  }
`

export const pingLog = [];
export function clearPingLog() {
  pingLog.length = 0;
}

function handler(req, res) {
  const url = new URL(req.url, 'https://localhost')
  if (url.pathname === '/ping') {
    if (url.searchParams.get('includeUa') === '1') {
      pingLog.push('workerRequestUa:' + url.searchParams.get('workerFetch') + '=' + (req.headers['user-agent'] || ''))
    }
    pingLog.push(url.search.replace(/^\?/, ''));
    res.writeHead(204, { 'cache-control': 'no-store' })
    res.end()
    return
  }
  if (url.pathname === '/ua-worker.js' || url.pathname === '/ua-sw.js') {
    res.writeHead(200, {
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'no-store',
      'service-worker-allowed': '/'
    })
    res.end(url.pathname === '/ua-worker.js' ? UA_SHARED_WORKER_JS : UA_SERVICE_WORKER_JS)
    return
  }
  if (url.pathname.startsWith('/download/')) {
    const rawName = decodeURIComponent(url.pathname.slice('/download/'.length))
    const name = rawName.replace(/[^A-Za-z0-9._-]/g, '_') || 'download.bin'
    const body = Buffer.from('LENORE-E2E-DOWNLOAD:' + name + '\n', 'utf8')
    // Deliberately ignore Range: the accelerator probe should report no
    // byte-range support and let the browser DownloadItem path take over.
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment; filename="' + name + '"',
      'content-length': String(body.length),
      'accept-ranges': 'none',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*'
    })
    res.end(body)
    return
  }
  if (url.pathname !== '/favicon.ico') pingLog.push('req:' + req.headers.host + url.pathname)
  const send = (html, status = 200) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(html)
  }
  if (url.pathname === '/login') {
    const opts = {
      autofocus: url.searchParams.get('autofocus') === '1',
      newPassword: url.searchParams.get('newpw') === '1'
    };
    if (url.searchParams.get('embed') === '1') {
      return send(page({ title: 'Embedded login', body: loginBody(opts), script: loginScript('replace'), embedAware: true }))
    }
    return send(page({ title: 'Acme Account', body: loginBody(opts), script: loginScript('replace') }))
  }
  if (url.pathname === '/login-stay') {
    return send(page({ title: 'Acme Account', body: loginBody(), script: loginScript('stay') }))
  }
  if (url.pathname === '/login-spa') {
    return send(page({ title: 'Acme Account', body: loginBody(), script: loginScript('spa') }))
  }
  if (url.pathname === '/login-redirect') {
    return send(page({ title: 'Acme Account', body: loginBody(), script: loginScript('redirect') }))
  }
  if (url.pathname === '/two-step') {
    return send(page({ title: 'Acme Account', body: TWO_STEP_BODY, script: TWO_STEP_SCRIPT }))
  }
  if (url.pathname === '/search-like') {
    return send(page({ title: 'Lenore Video', body: SEARCH_LIKE_BODY, script: SEARCH_LIKE_SCRIPT }))
  }
  if (url.pathname === '/search-password-like') {
    return send(page({ title: 'Lenore Video', body: SEARCH_PASSWORD_BODY, script: SEARCH_PASSWORD_SCRIPT }))
  }
  if (url.pathname === '/signup') {
    return send(page({ title: 'Acme Account', body: SIGNUP_BODY, script: SIGNUP_SCRIPT }))
  }
  if (url.pathname === '/iframe') {
    return send(page({ title: 'Acme Account', body: IFRAME_BODY, script: IFRAME_SCRIPT }))
  }
  if (url.pathname === '/drm-redir-to-listed') {
    res.writeHead(302, { location: 'https://localhost:8443/drm-page' })
    return res.end()
  }
  if (url.pathname === '/drm-redir-to-ordinary') {
    res.writeHead(302, { location: 'http://127.0.0.1:18080/drm-page' })
    return res.end()
  }
  if (url.pathname === '/drm-page') {
    return send(page({ title: 'DRM test page', body: '<main><h1>DRM test page</h1></main>' }))
  }
  if (url.pathname === '/worker-identity') {
    return send(page({
      title: 'Worker identity',
      body: '<main><div class="card"><h1>Worker identity</h1><pre id="ua-result"></pre></div></main>',
      script: UA_PAGE_SCRIPT
    }))
  }
  if (url.pathname === '/done') {
    return send(page({ title: 'Done', body: DONE_BODY, script: DONE_SCRIPT }))
  }
  if (url.pathname === '/capture') {
    return send(page({ title: 'Acme Account', body: '<main><div class="card"><h1>Welcome back</h1><p class="sub">Your dashboard is ready.</p></div></main>' }))
  }
  if (url.pathname === '/') {
    return send(page({ title: 'Acme Account', body: '<main><div class="card"><h1>Home</h1><p class="sub">Acme home page.</p></div></main>' }))
  }
  return send(page({ title: 'Not found', body: '<main><h1>404</h1></main>' }), 404)
}

export async function startServers() {
  const servers = []
  const listenHttps = (port) =>
    new Promise((resolve, reject) => {
      const s = https.createServer({ pfx, passphrase: PASSPHRASE }, handler)
      s.on('error', reject)
      s.listen(port, '127.0.0.1', () => resolve(s))
    })
  const listenHttp = (port) =>
    new Promise((resolve, reject) => {
      const s = http.createServer(handler)
      s.on('error', reject)
      s.listen(port, '127.0.0.1', () => resolve(s))
    })
  for (const port of HTTPS_PORTS) servers.push(await listenHttps(port))
  servers.push(await listenHttp(HTTP_PORT))
  return {
    close: async () => {
      await Promise.all(servers.map((s) => new Promise((r) => s.close(() => r()))))
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith('servers.mjs')) {
  const s = await startServers()
  console.log('servers up on https 8443/8444/8445 + http 8080')
  process.on('SIGTERM', async () => { await s.close(); process.exit(0) })
}
