/* Lenore website — interactions, preview controller, cutout reveals */
(function () {
  'use strict';

  const root = document.documentElement;
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasIO = 'IntersectionObserver' in window;

  /* ── Year ─────────────────────────────────────────────── */
  const yearEl = $('#year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  /* ── Toast ────────────────────────────────────────────── */
  let toastTimer = 0;
  function showToast(message) {
    const toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2600);
  }

  /* ── Header scroll state ──────────────────────────────── */
  const header = $('#siteHeader');
  function onScroll() {
    if (!header) return;
    header.classList.toggle('is-scrolled', window.scrollY > 12);
  }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ── Site theme toggle (persists in localStorage as 'lenore-theme') ── */
  const themeBtn = $('.theme-toggle');
  const metaTheme = $('meta[name="theme-color"]');
  function applySiteTheme(theme, persist) {
    root.dataset.theme = theme;
    if (themeBtn) {
      const next = theme === 'dark' ? 'light' : 'dark';
      themeBtn.setAttribute('aria-label', `Switch to ${next} theme`);
      themeBtn.setAttribute('title', `Switch to ${next} theme`);
    }
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#08060a' : '#f6f3fa');
    if (persist) {
      try { localStorage.setItem('lenore-theme', theme); } catch (e) { /* private mode */ }
    }
  }
  applySiteTheme(root.dataset.theme === 'light' ? 'light' : 'dark', false);
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      applySiteTheme(root.dataset.theme === 'light' ? 'dark' : 'light', true);
    });
  }

  /* ── Mobile menu ──────────────────────────────────────── */
  const menuBtn = $('.menu-toggle');
  const mobileMenu = $('#mobileMenu');
  function setMenu(open) {
    if (!menuBtn || !mobileMenu) return;
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    mobileMenu.hidden = !open;
    if (header) header.classList.toggle('menu-open', open);
    document.body.classList.toggle('menu-open', open);
  }
  if (menuBtn && mobileMenu) {
    menuBtn.addEventListener('click', () => setMenu(mobileMenu.hidden));
    $$('a', mobileMenu).forEach((link) => link.addEventListener('click', () => setMenu(false)));
    document.addEventListener('click', (event) => {
      if (mobileMenu.hidden) return;
      if (header && !header.contains(event.target)) setMenu(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !mobileMenu.hidden) {
        setMenu(false);
        menuBtn.focus();
      }
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 960 && !mobileMenu.hidden) setMenu(false);
    });
  }

  /* ══════════════════════════════════════════════════════
     Cutout reveal system
     One IntersectionObserver (threshold 0.15) reveals every
     [data-reveal] block, .mask line and .mark-cutout once.
     Hash targets and anchor clicks reveal immediately.
     ══════════════════════════════════════════════════════ */
  const REVEAL_SELECTOR = '[data-reveal], .mask, .mark-cutout, .cutout';
  const revealTargets = $$(REVEAL_SELECTOR).filter((el) => !el.classList.contains('is-visible'));
  let revealIO = null;

  function reveal(el) {
    if (!el || el.classList.contains('is-visible')) return;
    el.classList.add('is-visible');
    if (revealIO) revealIO.unobserve(el);
  }
  function revealWithin(scope) {
    if (!scope || scope.nodeType !== 1) return;
    if (scope.matches(REVEAL_SELECTOR)) reveal(scope);
    $$(REVEAL_SELECTOR, scope).forEach(reveal);
  }

  if (reduceMotion || !hasIO) {
    revealTargets.forEach(reveal);
  } else {
    revealIO = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) reveal(entry.target);
        });
      },
      { threshold: 0.15 }
    );
    revealTargets.forEach((el) => revealIO.observe(el));
  }

  // URL hash on load, on hashchange, and on any in-page anchor click
  function hashTarget(hash) {
    if (!hash || hash.length < 2) return null;
    try { return document.getElementById(decodeURIComponent(hash.slice(1))); } catch (e) { return document.getElementById(hash.slice(1)); }
  }
  function revealHash(hash) {
    const target = hashTarget(hash || window.location.hash);
    if (target) revealWithin(target);
  }
  revealHash();
  window.addEventListener('hashchange', () => revealHash());
  document.addEventListener('click', (event) => {
    const link = event.target && event.target.closest ? event.target.closest('a[href^="#"]') : null;
    if (!link) return;
    const hash = link.getAttribute('href');
    if (hash && hash.length > 1) revealWithin(hashTarget(hash));
  });
  // hash may arrive slightly later on some browsers
  window.addEventListener('load', () => revealHash());

  /* ══════════════════════════════════════════════════════
     Preview state controller
     Drives every [data-preview] instance (hero showcase +
     the Theme Studio feature preview) from one state:
       space : personal | work | school
       theme : twilight | mint | nebula | graphite
       mode  : dark | light
     ══════════════════════════════════════════════════════ */

  /* ── Media clip slots ─────────────────────────────────
     Drop looping, muted, playsInline clips in here and the
     media layer will crossfade them over the poster. Keys:
     `${space}-${theme}-${mode}` (see below), or FALLBACK_CLIP
     to use one clip for every state. Until a clip is listed
     (or if it fails to load) the crisp poster stays on screen.
     Example:
       'personal-twilight-dark': { mp4: 'assets/clips/personal-twilight-dark.mp4', webm: 'assets/clips/personal-twilight-dark.webm' }
  ─────────────────────────────────────────────────────── */
  const MEDIA_CLIPS = {
    // 'personal-twilight-dark': { mp4: 'assets/clips/personal-twilight-dark.mp4', webm: 'assets/clips/personal-twilight-dark.webm' },
  };
  const FALLBACK_CLIP = null; // e.g. { mp4: 'assets/clips/lenore-loop.mp4', webm: 'assets/clips/lenore-loop.webm' }

  const SPACES = {
    personal: {
      label: 'Personal',
      folder: 'Reading List',
      rows: ['Wikipedia', 'Lenore Welcome Easel'],
      tabs: ['New Tab', 'Wikipedia'],
      url: 'lenore://newtab',
      poster: 'assets/lenore-home.webp',
      alt: 'Lenore 1.0.0 in its default Personal Space: a violet New Tab page with the Lenore flame and search box, a docked sidebar holding a Reading List folder with Wikipedia and the Lenore Welcome Easel, and one New Tab.'
    },
    work: {
      label: 'Work',
      folder: 'Standups & Docs',
      rows: ['Trending repositories on GitHub', 'New Tab'],
      tabs: ['Trending repositories on GitHub', 'New Tab'],
      url: 'github.com/trending',
      poster: 'assets/lenore-work.webp',
      alt: 'Lenore switched to its Work Space: a slate-blue sidebar with a pinned “Standups & Docs” folder holding a GitHub Trending tab, and GitHub Trending open in the page area.'
    },
    school: {
      label: 'School',
      folder: 'Reading List',
      rows: ['New Tab'],
      tabs: ['New Tab'],
      url: 'lenore://newtab',
      poster: null, // ← awaiting a real capture of the School Space
      slotTitle: 'School Space',
      slotSub: 'Poster & clip pending recording',
      alt: ''
    }
  };
  const THEMES = {
    twilight: { name: 'Twilight' },
    mint: { name: 'Mint' },
    nebula: { name: 'Nebula' },
    graphite: { name: 'Graphite' }
  };
  const MODES = { dark: 'Dark', light: 'Light' };
  const POSTER_TIMELINE = 14; // seconds for the poster drift loop when no clip is supplied

  const state = {
    space: 'personal',
    theme: 'twilight',
    mode: 'dark',
    playing: !reduceMotion,
    muted: true,
    t: 0,
    duration: POSTER_TIMELINE
  };

  const pvRoots = $$('[data-preview]');
  const instances = pvRoots.map((pv) => ({
    root: pv,
    frame: $('[data-pv-frame]', pv),
    tabs: $('[data-pv-tabs]', pv),
    url: $('[data-pv-url]', pv),
    labels: $$('[data-pv-label]', pv),
    folder: $('[data-pv-folder]', pv),
    rows: $('[data-pv-rows]', pv),
    count: $('[data-pv-count]', pv),
    layers: $$('[data-pv-layer]', pv).map((el) => ({
      el,
      img: $('[data-pv-poster]', el),
      video: $('[data-pv-video]', el)
    })),
    slot: $('[data-pv-slot]', pv),
    slotTitle: $('[data-pv-slot-title]', pv),
    slotSub: $('[data-pv-slot-sub]', pv),
    scrub: $('[data-pv-scrub]', pv),
    time: $('[data-pv-time]', pv),
    status: $('[data-pv-status]', pv),
    active: 0,
    mediaKey: '',
    pending: 0
  }));

  if (instances.length) initPreview();

  function initPreview() {
    /* ── helpers ── */
    const mediaKeyOf = () => `${state.space}-${state.theme}-${state.mode}`;
    const clipFor = (key) => MEDIA_CLIPS[key] || FALLBACK_CLIP || null;
    const fmt = (sec) => {
      const s = Math.max(0, Math.round(sec));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    const canPlay = (type) => {
      try { return document.createElement('video').canPlayType(type); } catch (e) { return ''; }
    };
    const pickClipSrc = (clip) => {
      if (!clip) return '';
      if (clip.mp4 && canPlay('video/mp4')) return clip.mp4;
      if (clip.webm && canPlay('video/webm')) return clip.webm;
      return clip.mp4 || clip.webm || '';
    };

    /* ── video wiring (per layer) ── */
    instances.forEach((inst) => {
      inst.layers.forEach((layer) => {
        const v = layer.video;
        if (!v) return;
        v.addEventListener('loadeddata', () => {
          if (v.dataset.wanted === '1' && !v.error) layer.el.classList.add('has-video');
        });
        v.addEventListener('error', () => {
          if (v.dataset.wanted !== '1') return;
          v.dataset.wanted = '0';
          layer.el.classList.remove('has-video');
          if (layer.el.classList.contains('is-active')) {
            // clip failed → stay on the poster, reset the poster timeline
            state.t = 0; state.duration = POSTER_TIMELINE;
            ensureClock(); paintTime();
          }
        });
        v.addEventListener('timeupdate', () => {
          if (!layer.el.classList.contains('is-active') || !layer.el.classList.contains('has-video')) return;
          state.t = v.currentTime || 0;
          if (v.duration && isFinite(v.duration)) state.duration = v.duration;
          paintTime();
        });
      });
    });

    function loadLayerVideo(layer, clip) {
      const v = layer.video;
      if (!v) return;
      const src = pickClipSrc(clip);
      layer.el.classList.remove('has-video');
      if (!src) {
        if (v.dataset.wanted === '1' || v.getAttribute('src')) {
          v.dataset.wanted = '0';
          v.pause();
          v.removeAttribute('src');
          v.load();
        }
        return;
      }
      v.dataset.wanted = '1';
      v.muted = state.muted;
      v.loop = true;
      v.playsInline = true;
      v.src = src;
      v.load();
      if (state.playing) {
        const p = v.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    }
    function stopVideo(layer) {
      const v = layer.video;
      if (!v) return;
      v.dataset.wanted = '0';
      v.pause();
      if (v.getAttribute('src')) { v.removeAttribute('src'); v.load(); }
      layer.el.classList.remove('has-video');
    }
    function activeVideos() {
      const out = [];
      instances.forEach((inst) => {
        const layer = inst.layers[inst.active];
        if (layer && layer.el.classList.contains('has-video') && layer.video && layer.video.dataset.wanted === '1') out.push(layer.video);
      });
      return out;
    }

    /* ── paint chrome + sidebar + pills for one instance ── */
    function paintInstance(inst, opts) {
      const sp = SPACES[state.space];
      inst.root.dataset.space = state.space;
      inst.root.dataset.theme = state.theme;
      inst.root.dataset.mode = state.mode;

      // tabs (the active Space's open tabs)
      if (inst.tabs) {
        const sig = sp.tabs.join('|');
        if (inst.tabs.dataset.sig !== sig) {
          inst.tabs.dataset.sig = sig;
          inst.tabs.textContent = '';
          sp.tabs.forEach((title, i) => {
            const tab = document.createElement('span');
            tab.className = 'pv-tab' + (i === 0 ? ' is-active' : '');
            tab.style.animationDelay = `${i * 60}ms`;
            const fav = document.createElement('span');
            fav.className = 'pv-tab-fav';
            const label = document.createElement('span');
            label.className = 'pv-tab-title';
            label.textContent = title;
            tab.append(fav, label);
            inst.tabs.append(tab);
          });
        }
      }
      if (inst.url) inst.url.textContent = sp.url;

      // sidebar label + pinned rows
      inst.labels.forEach((el) => {
        if (el.textContent !== sp.label) {
          el.textContent = sp.label;
          el.style.animation = 'none';
          void el.offsetWidth;
          el.style.animation = '';
        }
      });
      if (inst.folder) inst.folder.textContent = sp.folder;
      if (inst.rows) {
        const sig = sp.rows.join('|');
        if (inst.rows.dataset.sig !== sig) {
          inst.rows.dataset.sig = sig;
          inst.rows.textContent = '';
          sp.rows.forEach((row) => {
            const li = document.createElement('li');
            li.textContent = row;
            inst.rows.append(li);
          });
        }
      }
      if (inst.count) inst.count.textContent = `${sp.tabs.length} ${sp.tabs.length === 1 ? 'tab' : 'tabs'}`;

      // pills state
      $$('[data-set-space]', inst.root).forEach((b) => {
        const on = b.dataset.setSpace === state.space;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      $$('[data-set-theme]', inst.root).forEach((b) => {
        const on = b.dataset.setTheme === state.theme;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      $$('[data-set-mode]', inst.root).forEach((b) => {
        const on = b.dataset.setMode === state.mode;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });

      if (inst.status) {
        inst.status.textContent = `Preview: ${sp.label} Space, ${THEMES[state.theme].name} theme, ${MODES[state.mode]} mode.`;
      }

      // media layer
      const key = mediaKeyOf();
      if (opts.force || inst.mediaKey !== key) {
        inst.mediaKey = key;
        swapMedia(inst, key);
      }
    }

    /* ── media layer: crossfade poster ↔ clip ↔ placeholder slot ── */
    function swapMedia(inst, key) {
      const sp = SPACES[state.space];
      const clip = clipFor(key);
      const useSlot = !sp.poster && !clip;
      const incomingIndex = inst.active === 0 ? 1 : 0;
      const incoming = inst.layers[incomingIndex];
      const outgoing = inst.layers[inst.active];
      const token = ++inst.pending;

      if (useSlot) {
        inst.slotTitle && (inst.slotTitle.textContent = sp.slotTitle || `${sp.label} Space`);
        inst.slotSub && (inst.slotSub.textContent = sp.slotSub || 'Poster & clip pending recording');
      }

      function commit() {
        if (token !== inst.pending) return; // a newer switch superseded this one
        if (sp.poster) {
          incoming.img.alt = sp.alt || '';
        } else {
          incoming.img.removeAttribute('src');
          incoming.img.alt = '';
        }
        // stop the outgoing layer's clip, then crossfade
        stopVideo(outgoing);
        outgoing.el.classList.remove('is-active');
        incoming.el.classList.add('is-active');
        inst.active = incomingIndex;
        loadLayerVideo(incoming, clip);
        inst.slot.classList.toggle('is-active', useSlot);
      }

      if (sp.poster) {
        const img = incoming.img;
        if (img.getAttribute('src') !== sp.poster) img.src = sp.poster;
        if (img.complete && img.naturalWidth > 0) {
          commit();
        } else {
          // wait for the new poster to decode so the frame never blanks out
          let done = false;
          const fin = () => { if (done) return; done = true; img.removeEventListener('load', fin); img.removeEventListener('error', fin); commit(); };
          img.addEventListener('load', fin);
          img.addEventListener('error', fin);
          window.setTimeout(fin, 260);
        }
      } else {
        commit();
      }
    }

    /* ── timeline / transport ── */
    let rafId = 0;
    let lastTs = 0;
    function tick(ts) {
      rafId = 0;
      const dt = Math.min(0.2, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;
      if (!state.playing) return;
      if (!activeVideos().length) {
        state.t = (state.t + dt) % state.duration;
        paintTime();
      }
      rafId = window.requestAnimationFrame(tick);
    }
    function ensureClock() {
      if (rafId || !state.playing || reduceMotion) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    }
    function paintTime() {
      const p = Math.max(0, Math.min(1, state.t / (state.duration || 1)));
      instances.forEach((inst) => {
        if (inst.scrub) {
          if (document.activeElement !== inst.scrub || !inst.scrub.matches(':active')) {
            inst.scrub.value = String(Math.round(p * 1000));
          }
          inst.scrub.style.setProperty('--p', `${(p * 100).toFixed(2)}%`);
        }
        if (inst.time) inst.time.textContent = `${fmt(state.t)} / ${fmt(state.duration)}`;
      });
    }

    function paintTransport() {
      instances.forEach((inst) => {
        inst.root.classList.toggle('is-playing', state.playing);
        inst.root.classList.toggle('is-paused', !state.playing);
        const playBtn = $('[data-pv-act="play"]', inst.root);
        if (playBtn) {
          playBtn.setAttribute('aria-label', state.playing ? 'Pause preview' : 'Play preview');
          playBtn.setAttribute('aria-pressed', String(state.playing));
        }
        const muteBtn = $('[data-pv-act="mute"]', inst.root);
        if (muteBtn) {
          muteBtn.setAttribute('aria-pressed', String(state.muted));
          muteBtn.setAttribute('aria-label', state.muted ? 'Unmute preview' : 'Mute preview');
        }
      });
    }

    function setPlaying(next) {
      state.playing = next;
      paintTransport();
      instances.forEach((inst) => {
        inst.layers.forEach((layer) => {
          const v = layer.video;
          if (!v || v.dataset.wanted !== '1') return;
          if (next) { const p = v.play(); if (p && p.catch) p.catch(() => {}); } else v.pause();
        });
      });
      if (next) ensureClock();
    }
    function setMuted(next) {
      state.muted = next;
      instances.forEach((inst) => inst.layers.forEach((layer) => {
        if (layer.video) layer.video.muted = next;
      }));
      paintTransport();
    }
    function seek(fraction) {
      const f = Math.max(0, Math.min(1, fraction));
      state.t = f * state.duration;
      instances.forEach((inst) => inst.layers.forEach((layer) => {
        const v = layer.video;
        if (v && v.dataset.wanted === '1' && layer.el.classList.contains('is-active') && isFinite(v.duration)) {
          try { v.currentTime = f * v.duration; } catch (e) { /* ignore */ }
        }
      }));
      paintTime();
    }

    function toggleFullscreen(inst) {
      const frame = inst.frame;
      if (!frame) return;
      if (document.fullscreenElement === frame) { document.exitFullscreen(); return; }
      if (document.fullscreenElement) { document.exitFullscreen().then(() => tryFullscreen(inst)); return; }
      tryFullscreen(inst);
    }
    function tryFullscreen(inst) {
      const frame = inst.frame;
      if (frame.requestFullscreen) {
        const p = frame.requestFullscreen();
        if (p && typeof p.catch === 'function') p.catch(() => frame.classList.add('is-fallback-full'));
      } else {
        frame.classList.add('is-fallback-full');
      }
    }

    /* ── apply state to every instance ── */
    function apply(opts) {
      instances.forEach((inst) => paintInstance(inst, opts || {}));
      paintTransport();
      paintTime();
    }

    function setState(patch) {
      const changed = Object.keys(patch).some((k) => state[k] !== patch[k]);
      if (!changed) return;
      Object.assign(state, patch);
      state.t = 0;
      state.duration = POSTER_TIMELINE;
      // restart the outgoing clips from zero for the new state
      instances.forEach((inst) => inst.layers.forEach((layer) => {
        if (layer.video && layer.el.classList.contains('is-active')) stopVideo(layer);
      }));
      apply();
      ensureClock();
    }

    /* ── events (delegated, all instances) ── */
    document.addEventListener('click', (event) => {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target) return;

      const spaceBtn = target.closest('[data-set-space]');
      if (spaceBtn) { setState({ space: spaceBtn.dataset.setSpace }); return; }
      const themeBtnPv = target.closest('[data-set-theme]');
      if (themeBtnPv) { setState({ theme: themeBtnPv.dataset.setTheme }); return; }
      const modeBtn = target.closest('[data-set-mode]');
      if (modeBtn) { setState({ mode: modeBtn.dataset.setMode }); return; }

      const actBtn = target.closest('[data-pv-act]');
      if (actBtn) {
        const inst = instances.find((i) => i.root.contains(actBtn));
        if (!inst) return;
        const act = actBtn.dataset.pvAct;
        if (act === 'play') setPlaying(!state.playing);
        else if (act === 'mute') setMuted(!state.muted);
        else if (act === 'full') toggleFullscreen(inst);
      }
    });

    document.addEventListener('input', (event) => {
      const scrub = event.target;
      if (scrub && scrub.matches && scrub.matches('[data-pv-scrub]')) {
        seek(Number(scrub.value) / 1000);
        // keep every instance's scrubber in step while dragging
        instances.forEach((inst) => { if (inst.scrub && inst.scrub !== scrub) inst.scrub.value = scrub.value; });
        // restart the clock so the new position sticks while playing
        if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
        ensureClock();
      }
    });

    document.addEventListener('fullscreenchange', () => {
      const fsEl = document.fullscreenElement;
      instances.forEach((inst) => {
        const btn = $('[data-pv-act="full"]', inst.root);
        if (btn) btn.setAttribute('aria-label', fsEl === inst.frame ? 'Exit fullscreen preview' : 'Fullscreen preview');
      });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      instances.forEach((inst) => inst.frame && inst.frame.classList.remove('is-fallback-full'));
    });

    // first paint
    apply({ force: true });
    ensureClock();
  }

  /* ── Downloads: inline confirmation ───────────────────── */
  $$('[data-download]').forEach((link) => {
    const label = $('.dl-btn-label', link);
    const original = label ? label.textContent : '';
    let resetTimer = 0;
    link.addEventListener('click', () => {
      const name = link.getAttribute('download') || 'Lenore';
      showToast(`Your download of ${name} is starting…`);
      if (label) {
        link.classList.add('is-downloading');
        label.textContent = 'Starting download…';
        window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          link.classList.remove('is-downloading');
          link.classList.add('is-done');
          label.textContent = 'Download started ✓';
          resetTimer = window.setTimeout(() => {
            link.classList.remove('is-done');
            label.textContent = original;
          }, 5000);
        }, 1800);
      }
    });
  });

  /* ── Copy checksums ───────────────────────────────────── */
  $$('[data-copy]').forEach((btn) => {
    const textEl = $('span', btn);
    const original = textEl ? textEl.textContent : 'Copy';
    let resetTimer = 0;
    btn.addEventListener('click', async () => {
      const value = btn.dataset.copy || '';
      let ok = false;
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(value);
          ok = true;
        }
      } catch (e) { ok = false; }
      if (!ok) {
        try {
          const ta = document.createElement('textarea');
          ta.value = value;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          document.body.removeChild(ta);
        } catch (e) { ok = false; }
      }
      if (textEl) textEl.textContent = ok ? 'Copied' : 'Select & copy';
      btn.classList.toggle('is-copied', ok);
      showToast(ok ? 'SHA-256 checksum copied to clipboard.' : 'Couldn’t copy automatically — select the checksum text to copy it.');
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        if (textEl) textEl.textContent = original;
        btn.classList.remove('is-copied');
      }, 2200);
    });
  });

  /* ── FAQ: one open at a time ──────────────────────────── */
  const faqItems = $$('.faq-item');
  faqItems.forEach((item) => {
    item.addEventListener('toggle', () => {
      if (!item.open) return;
      faqItems.forEach((other) => {
        if (other !== item && other.open) other.open = false;
      });
    });
  });
})();
