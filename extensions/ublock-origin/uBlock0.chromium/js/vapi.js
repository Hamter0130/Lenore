/*******************************************************************************

    uBlock Origin - a comprehensive, efficient content blocker
    Copyright (C) 2017-present Raymond Hill

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with this program.  If not, see {http://www.gnu.org/licenses/}.

    Home: https://github.com/gorhill/uBlock
*/

// For background page, auxiliary pages, and content scripts.

/******************************************************************************/

if (
    self.browser instanceof Object &&
    self.browser instanceof Element === false
) {
    self.chrome = self.browser;
} else {
    self.browser = self.chrome;
}

// Lenore Electron MV2 extension API shim for unsupported chrome.* namespaces
if (
    typeof location === 'object' &&
    location.protocol === 'chrome-extension:' &&
    self.chrome instanceof Object
) {
    const noopEvent = () => ({ addListener() {}, removeListener() {}, hasListener() { return false; } });
    const noopCb = (...args) => {
        const cb = args[args.length - 1];
        if (typeof cb === 'function') cb();
    };
    const c = self.chrome;

    // Host bridge (Lenore): Electron exposes neither chrome.webNavigation nor
    // chrome.tabs.insertCSS/removeCSS to MV2 extension pages, so uBO's scriptlet
    // engine never saw a commit and its cosmetic CSS was silently dropped.
    //  - `emit(name, details)` fires a webNavigation event registered here.
    //  - `take()` parks until CSS operations queued below are picked up by the
    //    host, which applies them with webContents.insertCSS({ cssOrigin: 'user' }).
    const navEvents = new Map();
    const makeNavEvent = (name) => {
        const listeners = [];
        const event = {
            addListener(fn) {
                if (typeof fn === 'function' && listeners.includes(fn) === false) listeners.push(fn);
            },
            removeListener(fn) {
                const i = listeners.indexOf(fn);
                if (i !== -1) listeners.splice(i, 1);
            },
            hasListener(fn) { return listeners.includes(fn); }
        };
        navEvents.set(name, { event, listeners });
        return event;
    };
    let cssQueue = [];
    let cssResolve = null;
    const pushCssOp = (op) => {
        cssQueue.push(op);
        if (cssResolve !== null) {
            const resolve = cssResolve;
            cssResolve = null;
            resolve(cssQueue);
            cssQueue = [];
        }
    };
    const takeCssOps = () => {
        if (cssQueue.length !== 0) {
            const ops = cssQueue;
            cssQueue = [];
            return Promise.resolve(ops);
        }
        if (cssResolve === null) {
            return new Promise((resolve) => { cssResolve = resolve; });
        }
        return new Promise((resolve) => {
            const previous = cssResolve;
            cssResolve = (ops) => { previous(ops); resolve(ops); };
        });
    };
    // PRIV-02 header hygiene (Lenore): uBlock Origin owns the session's
    // webRequest pipeline, so the host header hook cannot be registered while
    // uBO runs. This background-page listener provides the same hardening:
    // remove X-Client-Data (any casing) and force Sec-GPC: 1 + DNT: 1. It is
    // registered once in the background page and stays inert (headers passed
    // through untouched) until the host enables it via `setHeaderHygiene`.
    let headerHygieneEnabled = false;
    let headerHygieneRegistered = false;
    // Google sign-in compatibility (Lenore): the host passes the Chrome-shaped
    // identity via setHeaderHygiene({ google }). Only requests to the exact
    // sign-in/OAuth hosts get the UA + Sec-CH-UA rewrite; every other site
    // keeps its normal headers. Keep isGoogleSignInUrl in lockstep with
    // src/main/googleSignIn.ts.
    let googleSignInCompat = null;
    const isGoogleSignInUrl = (rawUrl) => {
        if (typeof rawUrl !== 'string' || rawUrl === '') return false;
        try {
            const u = new URL(rawUrl);
            const host = u.hostname.toLowerCase().replace(/\.$/, '');
            if (host === 'accounts.google.com' || host === 'myaccount.google.com') return true;
            if (host === 'google.com' || host === 'www.google.com') {
                const path = u.pathname.toLowerCase();
                return path === '/o/oauth2' || path.indexOf('/o/oauth2/') === 0;
            }
        } catch (e) {}
        return false;
    };
    const applyGoogleSignInHeaders = (input, cfg) => {
        const out = [];
        let hadFullVersionList = false;
        let hadLegacyFullVersion = false;
        for (const header of input) {
            if (!header || typeof header.name !== 'string') { out.push(header); continue; }
            const lower = header.name.toLowerCase();
            if (lower === 'user-agent' || lower === 'sec-ch-ua' || lower === 'sec-ch-ua-mobile' || lower === 'sec-ch-ua-platform') continue;
            if (lower === 'sec-ch-ua-full-version-list') { hadFullVersionList = true; continue; }
            if (lower === 'sec-ch-ua-full-version') { hadLegacyFullVersion = true; continue; }
            out.push(header);
        }
        out.push({ name: 'User-Agent', value: cfg.userAgent });
        out.push({ name: 'Sec-CH-UA', value: cfg.brands });
        out.push({ name: 'Sec-CH-UA-Mobile', value: cfg.mobile === '?1' ? '?1' : '?0' });
        out.push({ name: 'Sec-CH-UA-Platform', value: '"' + String(cfg.platform || 'Windows') + '"' });
        if (hadFullVersionList) out.push({ name: 'Sec-CH-UA-Full-Version-List', value: cfg.fullVersionList });
        if (hadLegacyFullVersion) out.push({ name: 'Sec-CH-UA-Full-Version', value: cfg.legacyFullVersion });
        return out;
    };
    const onHeaderHygiene = (details) => {
        const input = details && Array.isArray(details.requestHeaders) ? details.requestHeaders : [];
        if (headerHygieneEnabled === false && googleSignInCompat === null) return { requestHeaders: input };
        let out;
        if (headerHygieneEnabled) {
            out = [];
            let hasGpc = false;
            let hasDnt = false;
            for (const header of input) {
                if (!header || typeof header.name !== 'string') { out.push(header); continue; }
                const lower = header.name.toLowerCase();
                if (lower === 'x-client-data') continue;
                if (lower === 'sec-gpc') {
                    if (hasGpc === false) { out.push({ name: 'Sec-GPC', value: '1' }); hasGpc = true; }
                    continue;
                }
                if (lower === 'dnt') {
                    if (hasDnt === false) { out.push({ name: 'DNT', value: '1' }); hasDnt = true; }
                    continue;
                }
                out.push(header);
            }
            if (hasGpc === false) out.push({ name: 'Sec-GPC', value: '1' });
            if (hasDnt === false) out.push({ name: 'DNT', value: '1' });
        } else {
            out = input.slice();
        }
        if (googleSignInCompat !== null && isGoogleSignInUrl(details && details.url)) {
            out = applyGoogleSignInHeaders(out, googleSignInCompat);
        }
        return { requestHeaders: out };
    };
    const registerHeaderHygiene = () => {
        if (headerHygieneRegistered) return true;
        if (typeof location !== 'object' || /\/background\.html$/.test(location.pathname || '') === false) return false;
        const wr = c.webRequest;
        if (!wr || !wr.onBeforeSendHeaders || typeof wr.onBeforeSendHeaders.addListener !== 'function') return false;
        const filter = { urls: ['http://*/*', 'https://*/*'] };
        try {
            wr.onBeforeSendHeaders.addListener(onHeaderHygiene, filter, ['blocking', 'requestHeaders', 'extraHeaders']);
        } catch (e) {
            try {
                wr.onBeforeSendHeaders.addListener(onHeaderHygiene, filter, ['blocking', 'requestHeaders']);
            } catch (e2) {
                return false;
            }
        }
        headerHygieneRegistered = true;
        return true;
    };
    self.__lenoreUboBridge = {
        emit(name, details) {
            const entry = navEvents.get(name);
            if (entry === undefined) return false;
            let fired = false;
            for (const fn of entry.listeners.slice()) {
                try { fn(details); fired = true; } catch (e) { console.error(e); }
            }
            return fired;
        },
        take: takeCssOps,
        setHeaderHygiene(config) {
            const next = !!(config && config.enabled === true);
            const g = config && config.google && typeof config.google === 'object' ? config.google : null;
            if (g && typeof g.userAgent === 'string' && g.userAgent !== '') {
                googleSignInCompat = {
                    userAgent: g.userAgent,
                    brands: typeof g.brands === 'string' ? g.brands : '',
                    fullVersionList: typeof g.fullVersionList === 'string' ? g.fullVersionList : '',
                    legacyFullVersion: typeof g.legacyFullVersion === 'string' ? g.legacyFullVersion : '',
                    platform: typeof g.platform === 'string' ? g.platform : 'Windows',
                    mobile: g.mobile === '?1' ? '?1' : '?0'
                };
            }
            if (next === false) {
                headerHygieneEnabled = false;
                if (googleSignInCompat === null) return true;
                return registerHeaderHygiene() !== false;
            }
            if (registerHeaderHygiene() === false) {
                headerHygieneEnabled = false;
                return false;
            }
            headerHygieneEnabled = true;
            return true;
        }
    };
    // Register the inert listener as soon as the background page boots, so the
    // host only has to flip the flag when uBO finishes loading.
    registerHeaderHygiene();
    if (c.tabs instanceof Object) {
        const queueCss = (kind) => function(tabId, details, cb) {
            if (typeof tabId === 'number' && details instanceof Object && typeof details.code === 'string') {
                pushCssOp({
                    kind,
                    tabId,
                    frameId: typeof details.frameId === 'number' ? details.frameId : 0,
                    code: details.code
                });
            }
            if (typeof cb === 'function') { cb(); return; }
            return Promise.resolve();
        };
        if (typeof c.tabs.insertCSS !== 'function') {
            c.tabs.insertCSS = queueCss('insert');
        }
        if (typeof c.tabs.removeCSS !== 'function') {
            c.tabs.removeCSS = queueCss('remove');
        }
    }
    if (!c.alarms) {
        c.alarms = { clear: noopCb, clearAll: noopCb, create() {}, get: noopCb, getAll: (cb) => cb && cb([]), onAlarm: noopEvent() };
    }
    if (!c.browserAction) {
        c.browserAction = {
            setBadgeBackgroundColor: noopCb,
            setBadgeText: noopCb,
            setBadgeTextColor: noopCb,
            setIcon: noopCb,
            setTitle: noopCb,
            onClicked: noopEvent()
        };
    }
    if (!c.contextMenus) {
        c.contextMenus = { create: noopCb, remove: noopCb, removeAll: noopCb, onClicked: noopEvent() };
    }
    if (!c.commands) {
        c.commands = { onCommand: noopEvent(), getAll: (cb) => cb && cb([]) };
    }
    if (!c.webNavigation) {
        c.webNavigation = {
            getFrame: noopCb,
            getAllFrames: (d, cb) => cb && cb([]),
            onBeforeNavigate: makeNavEvent('webNavigation.onBeforeNavigate'),
            onCommitted: makeNavEvent('webNavigation.onCommitted'),
            onCreatedNavigationTarget: makeNavEvent('webNavigation.onCreatedNavigationTarget'),
            onDOMContentLoaded: makeNavEvent('webNavigation.onDOMContentLoaded'),
            onCompleted: makeNavEvent('webNavigation.onCompleted'),
            onErrorOccurred: makeNavEvent('webNavigation.onErrorOccurred'),
            onHistoryStateUpdated: makeNavEvent('webNavigation.onHistoryStateUpdated'),
            onReferenceFragmentUpdated: makeNavEvent('webNavigation.onReferenceFragmentUpdated')
        };
    }
    if (!c.windows) {
        c.windows = {
            WINDOW_ID_NONE: -1,
            get: noopCb,
            create: noopCb,
            update: noopCb,
            onFocusChanged: noopEvent()
        };
    }
    if (!c.privacy) {
        const settingStub = () => ({ clear: noopCb, get: (d, cb) => cb && cb({ value: true, levelOfControl: 'not_controllable' }), set: noopCb });
        c.privacy = {
            network: { networkPredictionEnabled: settingStub(), webRTCIPHandlingPolicy: settingStub() },
            websites: { hyperlinkAuditingEnabled: settingStub() }
        };
    }
    self.browser = c;
}

/******************************************************************************/

// https://bugzilla.mozilla.org/show_bug.cgi?id=1408996#c9
var vAPI = self.vAPI; // jshint ignore:line

// https://github.com/chrisaljoudi/uBlock/issues/464
// https://github.com/chrisaljoudi/uBlock/issues/1528
//   A XMLDocument can be a valid HTML document.

// https://github.com/gorhill/uBlock/issues/1124
//   Looks like `contentType` is on track to be standardized:
//   https://dom.spec.whatwg.org/#concept-document-content-type

// https://forums.lanik.us/viewtopic.php?f=64&t=31522
//   Skip text/plain documents.

if (
    (
        document instanceof HTMLDocument ||
        document instanceof XMLDocument &&
        document.createElement('div') instanceof HTMLDivElement
    ) &&
    (
        /^image\/|^text\/plain/.test(document.contentType || '') === false
    ) &&
    (
        self.vAPI instanceof Object === false || vAPI.uBO !== true
    )
) {
    vAPI = self.vAPI = { uBO: true };
}








/*******************************************************************************

    DO NOT:
    - Remove the following code
    - Add code beyond the following code
    Reason:
    - https://github.com/gorhill/uBlock/pull/3721
    - uBO never uses the return value from injected content scripts

**/

void 0;
