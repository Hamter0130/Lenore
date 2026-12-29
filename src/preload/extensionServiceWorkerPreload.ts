import { contextBridge, ipcRenderer } from 'electron'

/**
 * MV3 service-worker shim preload (registered per session with
 * `registerPreloadScript({ type: 'service-worker' })`).
 *
 * Electron 45 runs service-worker preloads in a separate preload realm, so
 * mutating this realm's `chrome` object has no effect in the worker. The
 * patch must be installed in the main world via
 * `contextBridge.evaluateInMainWorld` (mirrors Electron's own spec fixtures:
 * preload.ts uses `contextBridge.evaluateInMainWorld` to overwrite
 * `chrome.action` in the worker global). The main-world patch functions below
 * cannot use Node-only APIs; they call back into this preload realm through
 * the exposed `lenoreExtBridge` object (ipcRenderer.invoke/send), which in
 * turn talks to the main-process host bridge over the dedicated
 * service-worker IPC channels (never ipcMain, so senderGuard/ipcPolicies are
 * untouched).
 *
 * Every stubbed/unimplemented chrome.* access is reported so the host logs a
 * structured `[ext-api]` line instead of the extension dying silently.
 */

/* ------------------------------------------------------------------ */
/* Preload realm: bridge to the host                                  */
/* ------------------------------------------------------------------ */

type AnyObj = Record<string, unknown>

const invoke = async (op: string, payload: AnyObj): Promise<unknown> => {
  return ipcRenderer.invoke('lenore:ext-bridge', { op, ...payload }) as Promise<unknown>
}

const bridgeApi = {
  invoke,
  reportMissing: (api: string, extId: string): void => {
    try {
      ipcRenderer.send('lenore:ext-missing-api', { api, extId })
    } catch {
      // never throw from the shim
    }
  },
  onActionClicked: (cb: (payload: { tab?: unknown }) => void): void => {
    ipcRenderer.on('lenore:ext-action-clicked', (_event, payload: { tab?: unknown }) => {
      try {
        cb(payload || {})
      } catch {
        // listener errors are logged in the worker patch below
      }
    })
  },
  sendActionAck: (extId: string): void => {
    try {
      ipcRenderer.send('lenore:ext-action-clicked-ack', { extId })
    } catch {
      // ignore
    }
  },
  onDownloadEvent: (cb: (payload: AnyObj) => void): void => {
    ipcRenderer.on('lenore:ext-download-event', (_event, payload: AnyObj) => {
      try {
        cb(payload && typeof payload === 'object' ? payload : {})
      } catch {
        // never throw from the shim
      }
    })
  }
}

contextBridge.exposeInMainWorld('lenoreExtBridge', bridgeApi)

// Electron 45 renamed the API: contextBridge.executeInMainWorld({ func }).
contextBridge.executeInMainWorld({
  func: () => {
    ;(function () {
  // Service workers have no `window`: the global is `self`/`globalThis`.
  var g = typeof self !== 'undefined' ? self : globalThis;
  if (typeof window !== 'undefined') g = window;
  var bridge = g.lenoreExtBridge || (typeof window !== 'undefined' ? window.lenoreExtBridge : undefined);
  if (!bridge) return;
  var chrome = g.chrome || (g.chrome = {});

  function extUrl() {
    try { return location.href || ''; } catch (e) { return ''; }
  }
  function extId() {
    var m = extUrl().match(/^chrome-extension:\/\/([a-p]{32})\//)
    return m ? m[1] : ''
  }
  function reportMissing(api) {
    try { bridge.reportMissing(api, extId()); } catch (e) {}
  }
  function noopEvent() {
    return {
      addListener: function () {},
      removeListener: function () {},
      hasListener: function () { return false; },
      hasListeners: function () { return false; }
    };
  }
  function dual(cb, promise) {
    if (typeof cb === 'function') {
      promise.then(
        function (v) { try { cb(v); } catch (e) {} },
        function () { try { cb(undefined); } catch (e) {} }
      );
      return undefined;
    }
    return promise;
  }
  function invokeHost(op, payload) {
    payload = payload || {};
    payload.extId = extId();
    return bridge.invoke(op, payload);
  }
  function lastCallback(args) {
    for (var i = args.length - 1; i >= 0; i--) {
      if (typeof args[i] === 'function') return args[i];
    }
    return undefined;
  }

  /* tabs.create / tabs.remove -------------------------------------- */
  var tabs = chrome.tabs || (chrome.tabs = {});
  if (typeof tabs.create !== 'function') {
    tabs.create = function (createProps, cb) {
      reportMissing('chrome.tabs.create');
      createProps = createProps || {};
      var url = typeof createProps.url === 'string' ? createProps.url : undefined;
      var resolvedUrl = url;
      if (url && !/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url) && !/^[a-z][a-z0-9+.-]*:/i.test(url)) {
        try {
          var base = chrome.runtime && chrome.runtime.getURL ? chrome.runtime.getURL(url) : url;
          resolvedUrl = new URL(base, extUrl()).href;
        } catch (e) { resolvedUrl = url; }
      }
      var active = createProps.active !== false;
      return dual(cb, invokeHost('tabs.create', { url: resolvedUrl, active: active }).catch(function () { return { id: -1 }; }));
    };
  }
  if (typeof tabs.remove !== 'function') {
    tabs.remove = function (tabIds, cb) {
      reportMissing('chrome.tabs.remove');
      var ids = Array.isArray(tabIds) ? tabIds : [tabIds];
      return dual(cb, invokeHost('tabs.remove', { tabIds: ids }).then(function () { return undefined; }));
    };
  }

  /* windows.* -------------------------------------------------------- */
  var windows = chrome.windows || (chrome.windows = {});
  if (typeof windows.create !== 'function') {
    windows.create = function (createData, cb) {
      reportMissing('chrome.windows.create');
      createData = createData || {};
      var url = typeof createData.url === 'string' ? createData.url : undefined;
      return dual(cb, invokeHost('windows.create', { url: url, focused: createData.focused !== false }).catch(function () { return { id: -1, tabs: [] }; }));
    };
  }
  if (typeof windows.getAll !== 'function') {
    windows.getAll = function (cb) {
      reportMissing('chrome.windows.getAll');
      return dual(cb, invokeHost('windows.getAll', {}));
    };
  }
  if (typeof windows.get !== 'function') {
    windows.get = function (windowId, cb) {
      reportMissing('chrome.windows.get');
      return dual(cb, invokeHost('windows.get', { windowId: windowId }));
    };
  }
  if (windows.WINDOW_ID_NONE === undefined) windows.WINDOW_ID_NONE = -1;
  ['onCreated', 'onRemoved', 'onFocusChanged'].forEach(function (ev) {
    if (!windows[ev]) windows[ev] = noopEvent();
  });

  /* scripting.* ------------------------------------------------------ */
  // Electron 45 ships a native chrome.scripting whose tab registry only knows
  // windows/tabs Electron created itself, so it fails with "No tab with id"
  // for every Lenore tab (Lenore's tabs are bridged to Space web views, not
  // native browser tabs). Always override with the host-bridged version.
  var scripting = chrome.scripting || (chrome.scripting = {});
  scripting.executeScript = function (injection, cb) {
      reportMissing('chrome.scripting.executeScript');
      injection = injection || {};
      var target = injection.target || {};
      var payload = {
        tabId: typeof target.tabId === 'number' ? target.tabId : undefined,
        frameId: typeof injection.frameId === 'number' ? injection.frameId : undefined,
        func: typeof injection.func === 'function' ? String(injection.func) : undefined,
        args: Array.isArray(injection.args) ? injection.args : undefined,
        files: Array.isArray(injection.files) ? injection.files : undefined,
        world: typeof injection.world === 'string' ? injection.world : undefined
      };
      return dual(cb, invokeHost('scripting.executeScript', payload));
  };
  scripting.insertCSS = function (injection, cb) {
      reportMissing('chrome.scripting.insertCSS');
      injection = injection || {};
      var target = injection.target || {};
      return dual(cb, invokeHost('scripting.insertCSS', {
        tabId: typeof target.tabId === 'number' ? target.tabId : undefined,
        css: typeof injection.css === 'string' ? injection.css : undefined,
        files: Array.isArray(injection.files) ? injection.files : undefined
      }).then(function () { return undefined; }));
  };
  scripting.removeCSS = function (injection, cb) {
      reportMissing('chrome.scripting.removeCSS');
      injection = injection || {};
      var target = injection.target || {};
      return dual(cb, invokeHost('scripting.removeCSS', {
        tabId: typeof target.tabId === 'number' ? target.tabId : undefined,
        css: typeof injection.css === 'string' ? injection.css : undefined
      }).then(function () { return undefined; }));
  };

  /* downloads (minimal bridge) --------------------------------------- */
  var downloads = chrome.downloads || (chrome.downloads = {});
  if (typeof downloads.download !== 'function') {
    downloads.download = function (options, cb) {
      reportMissing('chrome.downloads.download');
      options = options || {};
      return dual(cb, invokeHost('downloads.download', {
        url: typeof options.url === 'string' ? options.url : undefined,
        filename: typeof options.filename === 'string' ? options.filename : undefined,
        saveAs: options.saveAs === true,
        conflictAction: typeof options.conflictAction === 'string' ? options.conflictAction : undefined
      }));
    };
  }
  if (typeof downloads.search !== 'function') {
    downloads.search = function (query, cb) {
      reportMissing('chrome.downloads.search');
      return dual(cb, invokeHost('downloads.search', { query: query || {} }));
    };
  }
  if (typeof downloads.cancel !== 'function') {
    downloads.cancel = function (downloadId, cb) {
      reportMissing('chrome.downloads.cancel');
      return dual(cb, invokeHost('downloads.cancel', { downloadId: downloadId }).then(function () { return undefined; }));
    };
  }
  if (typeof downloads.pause !== 'function') {
    downloads.pause = function (downloadId, cb) {
      reportMissing('chrome.downloads.pause');
      return dual(cb, invokeHost('downloads.pause', { downloadId: downloadId }).then(function () { return undefined; }));
    };
  }
  if (typeof downloads.resume !== 'function') {
    downloads.resume = function (downloadId, cb) {
      reportMissing('chrome.downloads.resume');
      return dual(cb, invokeHost('downloads.resume', { downloadId: downloadId }).then(function () { return undefined; }));
    };
  }
  if (typeof downloads.erase !== 'function') {
    downloads.erase = function (query, cb) {
      reportMissing('chrome.downloads.erase');
      return dual(cb, invokeHost('downloads.erase', { query: query || {} }).then(function () { return undefined; }));
    };
  }
  if (typeof downloads.show !== 'function') {
    downloads.show = function (downloadId) {
      reportMissing('chrome.downloads.show');
      invokeHost('downloads.show', { downloadId: downloadId }).catch(function () {});
    };
  }
  // chrome.downloads events are host-dispatched (Electron 45 fires no native
  // downloads events for browser downloads, verified by spike). The main
  // process sends 'lenore:ext-download-event' to workers with the "downloads"
  // permission while a download is paused for extension handoff; the
  // onDeterminingFilename listener's suggest() claims it for that download.
  var downloadListeners = { onCreated: [], onChanged: [], onDeterminingFilename: [] };
  function downloadEvent(name) {
    return {
      addListener: function (fn) {
        var list = downloadListeners[name];
        if (typeof fn === 'function' && list.indexOf(fn) === -1) list.push(fn);
      },
      removeListener: function (fn) {
        var list = downloadListeners[name];
        var i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      hasListener: function (fn) { return downloadListeners[name].indexOf(fn) >= 0; },
      hasListeners: function () { return downloadListeners[name].length > 0; }
    };
  }
  downloads.onCreated = downloadEvent('onCreated');
  downloads.onChanged = downloadEvent('onChanged');
  downloads.onDeterminingFilename = downloadEvent('onDeterminingFilename');
  try {
    bridge.onDownloadEvent(function (payload) {
      var type = payload && payload.type;
      var listeners = downloadListeners[type];
      if (!listeners || !listeners.length) return;
      var item = payload.item || {};
      if (type === 'onDeterminingFilename') {
        var settled = false;
        var suggest = function (download) {
          if (settled) return;
          settled = true;
          download = download || {};
          invokeHost('downloads.suggest', {
            claimId: payload.claimId,
            filename: typeof download.filename === 'string' ? download.filename : undefined,
            conflictAction: typeof download.conflictAction === 'string' ? download.conflictAction : undefined
          }).catch(function () {});
        };
        listeners.slice().forEach(function (fn) {
          try { fn(item, suggest); } catch (e) { console.warn('[ext-api] downloads.onDeterminingFilename listener threw:', e); }
        });
      } else {
        listeners.slice().forEach(function (fn) {
          try { fn(item); } catch (e) { console.warn('[ext-api] downloads.' + type + ' listener threw:', e); }
        });
      }
    });
  } catch (e) {}

  /* action / browserAction onClicked dispatch ------------------------ */
  var clickedListeners = [];
  function wrapAction(ns) {
    var wrapped = ns._lenoreExtShimWrapped;
    if (wrapped) return;
    ns._lenoreExtShimWrapped = true;
    var ev = ns.onClicked || (ns.onClicked = {});
    var originalAdd = typeof ev.addListener === 'function' ? ev.addListener : null;
    ev.addListener = function (fn) {
      if (typeof fn !== 'function') return;
      clickedListeners.push(fn);
      if (originalAdd) { try { originalAdd.call(ev, fn); } catch (e) {} }
    };
  }
  if (!chrome.action) chrome.action = {};
  wrapAction(chrome.action);
  if (!chrome.browserAction) chrome.browserAction = chrome.action;
  else if (chrome.browserAction !== chrome.action) wrapAction(chrome.browserAction);
  if (!chrome.pageAction) chrome.pageAction = chrome.action;

  /* action / browserAction badge + title state ------------------------ */
  // Electron's native chrome.action getters return empty values even after
  // setters, so Lenore tracks the values the extension sets and reports them
  // to the host (which shows them in the Extensions menu / pinned strip).
  // Only values an extension actually sets are ever reported: an extension
  // that never calls these setters has no action state at all.
  var actionState = { badgeText: '', title: '', badgeBackgroundColor: '', badgeColorArray: null };
  function setActionMethods(ns, name, fn) {
    try {
      Object.defineProperty(ns, name, { value: fn, writable: true, configurable: true });
    } catch (e) {
      try { ns[name] = fn; } catch (e2) {}
    }
  }
  function actionColorString(color) {
    if (typeof color === 'string') return color;
    if (Array.isArray(color)) {
      var c = color.map(function (n) { return Number(n) || 0; });
      var a = c.length > 3 ? c[3] / 255 : 1;
      // Chrome accepts [r,g,b] or [r,g,b,a], all channels 0-255.
      return 'rgba(' + Math.round(c[0] || 0) + ', ' + Math.round(c[1] || 0) + ', ' + Math.round(c[2] || 0) + ', ' + a + ')';
    }
    return '';
  }
  function reportActionState(patch) {
    return invokeHost('action.setState', patch).catch(function () { return undefined; });
  }
  function wrapActionState(ns) {
    if (!ns || ns._lenoreActionStateWrapped) return;
    ns._lenoreActionStateWrapped = true;
    setActionMethods(ns, 'setBadgeText', function (details, cb) {
      var text = details && typeof details.text === 'string' ? details.text : String((details && details.text) || '');
      actionState.badgeText = text;
      return dual(cb, reportActionState({ badgeText: text }).then(function () { return undefined; }));
    });
    setActionMethods(ns, 'getBadgeText', function (details, cb) {
      if (typeof details === 'function') { cb = details; details = undefined; }
      return dual(cb, Promise.resolve(actionState.badgeText));
    });
    setActionMethods(ns, 'setTitle', function (details, cb) {
      var title = details && typeof details.title === 'string' ? details.title : String((details && details.title) || '');
      actionState.title = title;
      return dual(cb, reportActionState({ title: title }).then(function () { return undefined; }));
    });
    setActionMethods(ns, 'getTitle', function (details, cb) {
      if (typeof details === 'function') { cb = details; details = undefined; }
      return dual(cb, Promise.resolve(actionState.title));
    });
    setActionMethods(ns, 'setBadgeBackgroundColor', function (details, cb) {
      var color = actionColorString(details && details.color);
      actionState.badgeBackgroundColor = color;
      actionState.badgeColorArray = Array.isArray(details && details.color)
        ? [Number(details.color[0]) || 0, Number(details.color[1]) || 0, Number(details.color[2]) || 0, details.color.length > 3 ? Number(details.color[3]) : 255]
        : null;
      return dual(cb, reportActionState({ badgeBackgroundColor: color }).then(function () { return undefined; }));
    });
    setActionMethods(ns, 'getBadgeBackgroundColor', function (details, cb) {
      if (typeof details === 'function') { cb = details; details = undefined; }
      return dual(cb, Promise.resolve(actionState.badgeColorArray ? actionState.badgeColorArray.slice() : [0, 0, 0, 255]));
    });
  }
  wrapActionState(chrome.action);
  if (chrome.browserAction && chrome.browserAction !== chrome.action) wrapActionState(chrome.browserAction);
  if (chrome.pageAction && chrome.pageAction !== chrome.action) wrapActionState(chrome.pageAction);

  try {
    bridge.onActionClicked(function (payload) {
      var tab = payload && typeof payload === 'object' ? payload.tab : undefined;
      clickedListeners.slice().forEach(function (fn) {
        try { fn(tab); } catch (e) { console.warn('[ext-api] action.onClicked listener threw:', e); }
      });
      bridge.sendActionAck(extId());
    });
  } catch (e) {}

  /* missing-namespace stubs ------------------------------------------ */
  var MISSING = ['cookies', 'contextMenus', 'alarms', 'notifications', 'webRequest',
    'webNavigation', 'declarativeNetRequest', 'identity', 'idle', 'power',
    'session', 'topSites', 'webRequestBlocking'];
  function stubMethod(ns, value) {
    return function () {
      reportMissing('chrome.' + ns + '.' + stubMethod._name);
      var cb = lastCallback(arguments);
      if (cb) { try { cb(value === undefined ? undefined : JSON.parse(JSON.stringify(value))); } catch (e) {} }
      return undefined;
    };
  }
  MISSING.forEach(function (ns) {
    if (chrome[ns] !== undefined) return;
    var stub = {};
    ['create', 'remove', 'removeAll', 'get', 'getAll', 'clear', 'update', 'set'].forEach(function (m) {
      var f = stubMethod(ns, m === 'getAll' ? [] : undefined);
      f._name = m;
      stub[m] = f;
    });
    ['onClicked', 'onChanged', 'onCreated', 'onRemoved', 'onAlarm', 'onMessage',
     'onAuthRequired', 'onBeforeRequest', 'onBeforeSendHeaders', 'onHeadersReceived',
     'onCompleted', 'onErrorOccurred', 'onReferenceFragmentUpdated',
     'onHistoryStateUpdated', 'onDOMContentLoaded', 'onCommitted',
     'onBeforeNavigate', 'onCreatedNavigationTarget'].forEach(function (ev) {
      stub[ev] = noopEvent();
    });
    chrome[ns] = stub;
  });

  /* storage.onChanged presence check --------------------------------- */
  try {
    var storage = chrome.storage;
    if (storage && typeof storage.set === 'function') {
      var onChanged = storage.onChanged;
      if (!onChanged || typeof onChanged.addListener !== 'function') {
        reportMissing('chrome.storage.onChanged');
      }
    }
  } catch (e) {}

  /* marker + browser alias ------------------------------------------- */
  g.__lenoreExtSwShim = 'ran:' + Date.now();
  if (!g.browser) g.browser = chrome;
  try { console.log('[ext-api] service-worker shim installed in worker', extUrl()); } catch (e) {}
    })()
  }
})
