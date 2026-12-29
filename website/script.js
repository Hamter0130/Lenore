(() => {
  "use strict";

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* ---------- Scroll reveals ---------- */
  const revealEls = document.querySelectorAll("[data-reveal]");
  if (!("IntersectionObserver" in window) || reduceMotion.matches) {
    revealEls.forEach((el) => el.classList.add("is-visible"));
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );
    revealEls.forEach((el) => observer.observe(el));
  }

  /* ---------- Welcome replay ---------- */
  const welcome = () => window.LenoreWelcome;

  function spin(btn) {
    btn.classList.remove("is-spinning");
    void btn.offsetWidth;
    btn.classList.add("is-spinning");
    window.setTimeout(() => btn.classList.remove("is-spinning"), 900);
  }

  document.querySelectorAll("[data-replay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!welcome()) return;
      spin(btn);
      if (btn.hasAttribute("data-scroll-top")) {
        const hero = document.querySelector(".hero");
        if (hero) {
          hero.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
        }
        window.setTimeout(() => welcome().play(), reduceMotion.matches ? 60 : 650);
      } else {
        welcome().play();
      }
    });
  });

  const canvas = document.querySelector("[data-welcome]");
  if (canvas) {
    canvas.addEventListener("click", () => welcome()?.play());
    canvas.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        welcome()?.play();
      }
    });
  }

  /* ---------- Interactive homepage demo ---------- */
  const wallpapers = {
    twilight: { name: "Twilight", base: "#43383d", colors: ["#7da58f", "#ab8b9d", "#d78850", "#5e7c8d"] },
    gold: { name: "Gold", base: "#473b32", colors: ["#d6a25d", "#b47d66", "#8a778e", "#52656e"] },
    lavender: { name: "Lavender", base: "#293e43", colors: ["#6fb4b5", "#4c8a9b", "#c8a177", "#405873"] },
    nebula: { name: "Nebula", base: "#372c4c", colors: ["#a67ac6", "#e39191", "#5b6aa8", "#c5a173"] },
    slate: { name: "Slate", base: "#2c3846", colors: ["#6e8fba", "#b6a18e", "#5e708b", "#8a7c9e"] },
  };

  const spaces = {
    drift: {
      label: "Drift",
      workspace: "Drift space",
      hint: "Try “quiet web” or search for a space.",
      accent: "#ff9b7c",
      shields: 4,
      wallpaper: "twilight",
      pins: ["quiet-web", "fifty-fonts", "tidal-notebook"],
    },
    studio: {
      label: "Studio",
      workspace: "Studio space",
      hint: "Try “fonts”, “grid”, or “colour”.",
      accent: "#f6c177",
      shields: 3,
      wallpaper: "gold",
      pins: ["fifty-fonts", "grid-systems", "color-notes"],
    },
    reading: {
      label: "Reading room",
      workspace: "Reading room",
      hint: "Try “slow”, “quiet”, or “margins”.",
      accent: "#76c7bd",
      shields: 5,
      wallpaper: "lavender",
      pins: ["quiet-web", "slow-internet", "margin-notes"],
    },
    night: {
      label: "Night swims",
      workspace: "Night swims",
      hint: "Try “moon”, “night”, or “sea”.",
      accent: "#b7a2f5",
      shields: 2,
      wallpaper: "nebula",
      pins: ["night-swims", "moon-garden", "tidal-notebook"],
    },
    archive: {
      label: "Archive",
      workspace: "Archive",
      hint: "Try “tide”, “grid”, or “slow”.",
      accent: "#9bb8e8",
      shields: 6,
      wallpaper: "slate",
      pins: ["slow-internet", "grid-systems", "moon-garden"],
    },
  };

  const pages = {
    "quiet-web": {
      space: "drift",
      short: "The quiet web",
      meta: "Essay · 12 min",
      tag: "Reading room",
      icon: "R",
      color: "#e58369",
      kicker: "Essay · 12 min read",
      title: "The quiet web",
      lead: "What if the best part of the internet was the part that left you alone?",
      body: [
        "We built Lenore around a simple idea: a browser should feel like a room, not a railway station. No flashing counters, no sidebar shouting for attention. Just the pages you chose, arranged the way you like them.",
        "The quiet web is not empty. It is full of long reads, small gardens, and people writing about what they love. You just need a calmer window to find it.",
      ],
    },
    "fifty-fonts": {
      space: "drift",
      short: "Fifty fonts worth keeping",
      meta: "Reference · saved Tuesday",
      tag: "Studio",
      icon: "Ff",
      color: "#e0a553",
      kicker: "Type reference",
      title: "Fifty fonts worth keeping",
      lead: "A shelf of typefaces with real personality, from workhorse sans to display serif.",
      body: [
        "Good type does two jobs at once: it tells you what to read, and how to feel about it. This shelf collects fifty faces that do both without showing off.",
        "Each entry includes a short note on where it shines, a pairing suggestion, and a link to the free or open license. Save the ones you like to your Studio space.",
      ],
    },
    "tidal-notebook": {
      space: "archive",
      short: "Tidal notebook",
      meta: "Field notes · 4 min",
      tag: "Archive",
      icon: "T",
      color: "#83a9da",
      kicker: "Field notes",
      title: "Tidal notebook",
      lead: "A pocket log of tides, weather, and small things worth remembering.",
      body: [
        "High water at 06:12. Wind from the west. A heron on the third post, unbothered by the cold.",
        "The notebook is not for anyone else. It is a way of keeping a day from slipping straight through your hands.",
      ],
    },
    "grid-systems": {
      space: "studio",
      short: "Grids that breathe",
      meta: "Notes · 8 min",
      tag: "Studio",
      icon: "G",
      color: "#e68b69",
      kicker: "Design notes",
      title: "Grids that breathe",
      lead: "A field guide to layouts that feel ordered without feeling stiff.",
      body: [
        "A grid is not a cage. It is a set of promises you make to the reader: this belongs here, that lines up with this, nothing is lost in the gap.",
        "Start with margins wide enough to rest in. Let one element break the grid on purpose. Then stop. Restraint is what makes the break feel like a decision.",
      ],
    },
    "color-notes": {
      space: "studio",
      short: "Colour notes for a softer screen",
      meta: "Swatches · 6 min",
      tag: "Studio",
      icon: "C",
      color: "#c98298",
      kicker: "Palette study",
      title: "Colour notes for a softer screen",
      lead: "Warm neutrals, low-contrast backgrounds, and one bright accent to show the way.",
      body: [
        "Dark interfaces do not have to be black. A little clay in the shadows and a little sea in the highlights make a screen feel closer to paper.",
        "Pick one accent for action, one warm tone for welcome, and let everything else step back. The result feels calm without looking empty.",
      ],
    },
    "slow-internet": {
      space: "reading",
      short: "A slow internet",
      meta: "Essay · 9 min",
      tag: "Reading room",
      icon: "S",
      color: "#5fae9f",
      kicker: "Essay · 9 min read",
      title: "A slow internet",
      lead: "In praise of small sites, slow mornings, and reading to the end.",
      body: [
        "There is a version of the web that does not rush you. It has one column, a readable font size, and no idea what you did five minutes ago.",
        "Finding it takes intention. Lenore helps by keeping the page in front of you and everything else politely out of the way.",
      ],
    },
    "margin-notes": {
      space: "reading",
      short: "Margins full of notes",
      meta: "Journal · 5 min",
      tag: "Reading room",
      icon: "M",
      color: "#82ae8c",
      kicker: "Reading journal",
      title: "Margins full of notes",
      lead: "How a tiny column of scribbles makes every book feel like a conversation.",
      body: [
        "A margin is an invitation. Write the question, not the summary. Mark the line you want to argue with later.",
        "When you come back, the page is no longer just the author's. It has become a record of your own attention.",
      ],
    },
    "night-swims": {
      space: "night",
      short: "Night swims",
      meta: "Photo essay · 7 min",
      tag: "Night swims",
      icon: "N",
      color: "#9484db",
      kicker: "Photo essay",
      title: "Night swims",
      lead: "The sea after dark is a different country: louder, wider, and entirely yours.",
      body: [
        "At night the horizon disappears and the water becomes a sound rather than a view. You stop looking and start listening.",
        "These are notes from a winter of swimming after sunset, collected in a space that only opens when the day is done.",
      ],
    },
    "moon-garden": {
      space: "night",
      short: "The moon garden",
      meta: "Fiction · 14 min",
      tag: "Night swims",
      icon: "Mg",
      color: "#7f7bc9",
      kicker: "Short fiction",
      title: "The moon garden",
      lead: "A small story about night-blooming flowers, a locked greenhouse, and a key that appears at dusk.",
      body: [
        "Every evening at nine the garden unlocked itself. No one knew who held the key. The flowers, pale as paper, turned their faces toward the dark.",
        "Mira came with a notebook and a torch. She wrote down what moved. By the third night, she had stopped looking for an explanation and started looking for a way to stay.",
      ],
    },
  };

  const browser = document.querySelector("[data-browser]");
  if (browser) {
    const homeView = browser.querySelector('[data-view="home"]');
    const pageView = browser.querySelector('[data-view="page"]');
    const pinList = browser.querySelector("[data-pin-list]");
    const tabList = browser.querySelector("[data-tab-list]");
    const address = browser.querySelector("[data-address]");
    const homeForm = browser.querySelector("[data-home-search]");
    const homeInput = browser.querySelector("[data-home-input]");
    const homeHint = browser.querySelector("[data-home-hint]");
    const spaceName = browser.querySelector("[data-space-name]");
    const spaceSub = browser.querySelector("[data-space-sub]");
    const tabCount = browser.querySelector("[data-tab-count]");
    const tabStatus = browser.querySelector("[data-tab-status]");
    const shieldsCount = browser.querySelector("[data-shields-count]");
    const pageTag = browser.querySelector("[data-page-tag]");
    const pageKicker = browser.querySelector("[data-page-kicker]");
    const pageTitle = browser.querySelector("[data-page-title]");
    const pageLead = browser.querySelector("[data-page-lead]");
    const pageContent = browser.querySelector("[data-page-content]");
    const pageNote = browser.querySelector("[data-page-note]");
    const toast = browser.querySelector("[data-wallpaper-toast]");
    const homeBtns = [...browser.querySelectorAll("[data-home-btn]")];
    const spaceBtns = [...browser.querySelectorAll("[data-space-btn]")];
    const wallpaperBtn = browser.querySelector("[data-wallpaper-btn]");
    const focusSearchBtn = browser.querySelector("[data-focus-search]");
    const shieldsToggle = browser.querySelector("[data-shields-toggle]");
    const shieldsPanel = browser.querySelector("[data-shields-panel]");
    const shieldsSite = browser.querySelector("[data-shields-site]");
    const shieldsStatus = browser.querySelector("[data-shields-status]");
    const shieldsBadge = browser.querySelector("[data-shields-badge]");
    const shieldsMaster = browser.querySelector("[data-shields-master]");
    const shieldsControlsView = browser.querySelector('[data-shields-view="controls"]');
    const shieldsTabs = [...browser.querySelectorAll("[data-shields-tab]")];
    const shieldSwitches = [...browser.querySelectorAll("[data-shield-control]")];
    const shieldsTotal = browser.querySelector("[data-shields-total]");
    const shieldsActive = browser.querySelector("[data-shields-active]");
    const shieldsHttps = browser.querySelector("[data-shields-https]");
    const shieldsTrackers = browser.querySelector("[data-shields-trackers]");

    const state = {
      space: "drift",
      wallpaper: "twilight",
      view: "home",
      activeTab: "home",
      currentPage: null,
      tabs: [{ id: "home", kind: "home" }],
      lastSearch: null,
    };
    let toastTimer = 0;
    const shieldDefaults = { ads: true, https: true, fingerprint: true, params: true, scripts: false, cookies: true, forget: false };
    const shieldState = { open: false, on: true, tab: "controls", controls: { ...shieldDefaults } };

    const esc = (value) =>
      String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

    const homePlaceholder = "Search the web or type a URL";

    function showToast(message) {
      if (!toast) return;
      window.clearTimeout(toastTimer);
      toast.textContent = message;
      toast.classList.add("is-visible");
      toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 1800);
    }

    function hideToast() {
      if (!toast) return;
      window.clearTimeout(toastTimer);
      toast.classList.remove("is-visible");
    }

    function applyWallpaper(key, announce = false) {
      const paper = wallpapers[key] || wallpapers.twilight;
      state.wallpaper = key in wallpapers ? key : "twilight";
      browser.dataset.wallpaper = state.wallpaper;
      browser.style.setProperty("--wall-base", paper.base);
      paper.colors.forEach((color, index) => browser.style.setProperty(`--wall-${index + 1}`, color));
      if (announce) showToast(`Wallpaper · ${paper.name}`);
    }

    function setAddress(text) {
      if (address) address.textContent = text || homePlaceholder;
    }

    function syncView() {
      const isHome = state.view === "home";
      homeView.hidden = !isHome;
      pageView.hidden = isHome;
      homeBtns.forEach((btn) => {
        btn.disabled = isHome;
      });
      if (shieldState.open) syncShieldsUI();
    }

    function updateStats() {
      const awake = state.tabs.length;
      if (tabCount) tabCount.textContent = `${awake} awake`;
      if (tabStatus) tabStatus.textContent = `${awake} awake · 1 sleeping`;
    }

    function tabIcon(tab) {
      if (tab.kind === "home") {
        return '<span class="chrome-tab__icon chrome-tab__icon--home"><img src="assets/logo-mark.svg" alt=""></span>';
      }
      if (tab.kind === "search") {
        return '<span class="chrome-tab__icon chrome-tab__icon--home"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4"/><path d="m10 10 3 3"/></svg></span>';
      }
      const page = pages[tab.id];
      return `<span class="chrome-tab__icon" style="--tab:${page.color}">${esc(page.icon)}</span>`;
    }

    function renderTabs() {
      if (!tabList) return;
      tabList.innerHTML = state.tabs
        .map((tab) => {
          const active = state.activeTab === tab.id;
          let title = "New Tab";
          let fullTitle = "New Tab";
          if (tab.kind === "search" && state.lastSearch) {
            title = `Search · ${state.lastSearch.query}`;
            fullTitle = title;
          } else if (tab.kind === "page") {
            title = pages[tab.id].short;
            fullTitle = pages[tab.id].title;
          }
          const close =
            tab.kind === "home"
              ? ""
              : `<button class="chrome-tab__close" type="button" data-close-tab="${tab.id}" aria-label="Close ${esc(fullTitle)} tab" title="Close tab"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>`;
          return `<li class="chrome-tab-row"><button class="chrome-tab${active ? " is-active" : ""}" type="button" data-tab-id="${tab.id}" title="${esc(fullTitle)}"${active ? ' aria-current="page"' : ""}>${tabIcon(tab)}<span class="chrome-tab__title">${esc(title)}</span></button>${close}</li>`;
        })
        .join("");
      updateStats();
    }

    function renderPins() {
      if (!pinList) return;
      pinList.innerHTML = spaces[state.space].pins
        .map((id) => {
          const page = pages[id];
          const active = state.view === "page" && state.currentPage === id;
          return `<li><button class="chrome-pin${active ? " is-active" : ""}" type="button" data-open-page="${id}" aria-label="Open ${esc(page.title)}"><span class="chrome-pin__icon" style="--pin:${page.color}">${esc(page.icon)}</span><span class="chrome-pin__text"><strong>${esc(page.short)}</strong><small>${esc(page.meta)}</small></span></button></li>`;
        })
        .join("");
    }

    function paintPage(id) {
      const page = pages[id];
      pageTag.textContent = page.tag;
      pageKicker.textContent = page.kicker;
      pageTitle.textContent = page.title;
      pageLead.textContent = page.lead;
      pageNote.textContent = "Concept page · part of the Lenore showcase";
      pageContent.innerHTML = `<div class="page-view__cols"><div class="page-view__prose">${page.body
        .map((text) => `<p>${esc(text)}</p>`)
        .join("")}</div><aside class="page-view__art" style="--art:${page.color}" aria-hidden="true"><span class="page-view__art-mark">${esc(page.icon)}</span><small>${esc(page.tag)}</small></aside></div>`;
    }

    function paintSearch(search) {
      const space = search.spaceKey ? spaces[search.spaceKey] : null;
      const spaceDirect = Boolean(space && search.exactCount === 0);
      pageTag.textContent = spaceDirect ? "Space match" : "Search preview";
      pageKicker.textContent = search.fallback
        ? "No exact match · places to start"
        : spaceDirect
          ? `Space match · ${space.label}`
          : `Lenore search · ${search.exactCount} ${search.exactCount === 1 ? "result" : "results"}`;
      pageTitle.textContent = search.fallback ? "Start with these" : `Results for “${search.query}”`;
      pageLead.textContent = search.fallback
        ? `Nothing matched “${search.query}” exactly, so here are a few saved pages from ${spaces[state.space].label}.`
        : spaceDirect
          ? `“${search.query}” points to the ${space.label} space. Open it, or start with one of its saved pages.`
          : `A few places from your spaces that mention “${search.query}”.`;
      pageNote.textContent = "Search preview · part of the Lenore showcase";

      const openSpace = space
        ? `<button class="search-space" type="button" data-open-space="${search.spaceKey}"><span class="search-result__icon" style="--pin:${space.accent}">${esc(space.label[0])}</span><strong class="search-space__label">Open ${esc(space.label)} space</strong><small>${space.pins.length} saved pages</small><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg></button>`
        : "";
      const results = search.resultIds
        .map((id) => {
          const page = pages[id];
          return `<li><button class="search-result" type="button" data-open-page="${id}"><span class="search-result__icon" style="--pin:${page.color}">${esc(page.icon)}</span><span class="search-result__text"><strong>${esc(page.title)}</strong><small>${esc(page.meta)} · ${esc(spaces[page.space].label)}</small></span><span class="search-result__tag">${esc(page.tag)}</span></button></li>`;
        })
        .join("");
      pageContent.innerHTML = `${openSpace}<ul class="search-results">${results}</ul>`;
    }

    function searchAddress(query) {
      return `lenore://search?q=${encodeURIComponent(query).replace(/%20/g, "+")}`;
    }

    function showHome(options = {}) {
      state.view = "home";
      state.activeTab = "home";
      state.currentPage = null;
      syncView();
      setAddress(null);
      renderTabs();
      renderPins();
      if (options.focusSearch) {
        window.setTimeout(() => homeInput?.focus(), 40);
      }
    }

    function showPage(id) {
      const page = pages[id];
      if (!page) return;
      state.view = "page";
      state.currentPage = id;
      state.activeTab = id;
      paintPage(id);
      syncView();
      setAddress(`lenore://${state.space}/${id}`);
      renderTabs();
      renderPins();
      if (pageView) pageView.scrollTop = 0;
    }

    function openPage(id) {
      if (!pages[id]) return;
      if (!state.tabs.some((tab) => tab.id === id)) {
        state.tabs.push({ id, kind: "page" });
      }
      showPage(id);
    }

    function showSearch() {
      if (!state.lastSearch) {
        showHome();
        return;
      }
      state.view = "page";
      state.currentPage = null;
      state.activeTab = "search";
      paintSearch(state.lastSearch);
      syncView();
      setAddress(searchAddress(state.lastSearch.query));
      renderTabs();
      renderPins();
      if (pageView) pageView.scrollTop = 0;
    }

    function performSearch(raw) {
      const query = raw.trim();
      if (!query) {
        homeInput?.focus();
        return;
      }
      const norm = query.toLowerCase();
      const spaceEntry = Object.entries(spaces).find(([key, space]) => {
        const label = space.label.toLowerCase();
        return norm === key || norm === label || norm.includes(label) || label.includes(norm);
      });
      const words = norm.split(/\s+/).filter((word) => word.length > 2);
      const exactIds = Object.entries(pages)
        .filter(([, page]) => {
          const haystack = `${page.title} ${page.short} ${page.meta} ${page.tag} ${page.kicker} ${page.lead} ${page.body.join(" ")}`.toLowerCase();
          return words.length ? words.some((word) => haystack.includes(word)) : haystack.includes(norm);
        })
        .map(([id]) => id);

      const resultIds = [...exactIds];
      if (spaceEntry) {
        for (const id of spaceEntry[1].pins) {
          if (!resultIds.includes(id)) resultIds.push(id);
        }
      }
      const fallback = resultIds.length === 0;
      if (fallback) resultIds.push(...spaces[state.space].pins);

      state.lastSearch = {
        query,
        spaceKey: spaceEntry ? spaceEntry[0] : null,
        exactCount: exactIds.length,
        resultIds,
        fallback,
      };
      if (!state.tabs.some((tab) => tab.id === "search")) {
        state.tabs.push({ id: "search", kind: "search" });
      }
      showSearch();
    }

    function activateTab(id) {
      if (id === "home") {
        showHome();
        return;
      }
      const tab = state.tabs.find((item) => item.id === id);
      if (!tab) return;
      if (tab.kind === "search") {
        showSearch();
      } else {
        showPage(id);
      }
    }

    function closeTab(id) {
      const index = state.tabs.findIndex((tab) => tab.id === id);
      if (index < 0 || state.tabs[index].kind === "home") return;
      const wasActive = state.activeTab === id;
      state.tabs.splice(index, 1);
      if (id === "search") state.lastSearch = null;
      if (wasActive) {
        const next = state.tabs[Math.min(index, state.tabs.length - 1)];
        activateTab(next.id);
      } else {
        renderTabs();
      }
    }

    function setSpace(key) {
      const space = spaces[key];
      if (!space) return;
      state.space = key;
      state.view = "home";
      state.activeTab = "home";
      state.currentPage = null;
      state.lastSearch = null;
      state.tabs = [{ id: "home", kind: "home" }];

      browser.dataset.space = key;
      browser.style.setProperty("--accent", space.accent);
      spaceBtns.forEach((btn) => {
        const active = btn.dataset.spaceBtn === key;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      if (spaceName) spaceName.textContent = space.label;
      if (spaceSub) spaceSub.textContent = space.workspace;
      if (homeHint) homeHint.textContent = space.hint;
      syncShieldsUI();
      if (homeInput) homeInput.value = "";
      hideToast();
      applyWallpaper(space.wallpaper);
      syncView();
      setAddress(null);
      renderTabs();
      renderPins();
      if (pageView) pageView.scrollTop = 0;
    }

    function currentSiteLabel() {
      if (state.currentPage) return `lenore://${state.space}/${state.currentPage}`;
      if (state.activeTab === "search" && state.view !== "home") return "lenore://search";
      return `lenore://${state.space}`;
    }

    function syncShieldsUI() {
      if (!shieldsPanel) return;
      const on = shieldState.on;
      const activeControls = Object.values(shieldState.controls).filter(Boolean).length;

      if (shieldsMaster) {
        shieldsMaster.classList.toggle("is-on", on);
        shieldsMaster.setAttribute("aria-checked", String(on));
      }
      if (shieldsStatus) {
        shieldsStatus.textContent = on ? "Shields are UP" : "Shields are DOWN";
        shieldsStatus.classList.toggle("is-down", !on);
      }
      if (shieldsBadge) shieldsBadge.classList.toggle("is-off", !on);
      if (shieldsSite) shieldsSite.textContent = currentSiteLabel();
      if (shieldsControlsView) shieldsControlsView.classList.toggle("is-disabled", !on);

      shieldSwitches.forEach((btn) => {
        const key = btn.dataset.shieldControl;
        const isOn = Boolean(shieldState.controls[key]);
        btn.classList.toggle("is-on", isOn);
        btn.setAttribute("aria-checked", String(isOn));
        btn.disabled = !on;
      });

      if (shieldsTotal) shieldsTotal.textContent = on ? String(spaces[state.space].shields) : "0";
      if (shieldsActive) shieldsActive.textContent = `${activeControls} of ${shieldSwitches.length}`;
      if (shieldsHttps) shieldsHttps.textContent = on && shieldState.controls.https ? "HTTPS upgraded" : "Not upgraded";
      if (shieldsTrackers) shieldsTrackers.textContent = on ? `${spaces[state.space].shields} this session` : "None blocked";
      if (shieldsCount) shieldsCount.textContent = on ? String(spaces[state.space].shields) : "0";

      if (shieldsToggle) {
        shieldsToggle.setAttribute("aria-expanded", String(shieldState.open));
        shieldsToggle.classList.toggle("is-off", !on);
      }
    }

    function selectShieldsTab(name, focus = false) {
      shieldState.tab = name;
      shieldsTabs.forEach((tab) => {
        const active = tab.dataset.shieldsTab === name;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        if (active && focus) tab.focus({ preventScroll: true });
      });
      browser.querySelectorAll("[data-shields-view]").forEach((view) => {
        view.hidden = view.dataset.shieldsView !== name;
      });
    }

    function setShieldsOpen(open, options = {}) {
      if (!shieldsPanel || !shieldsToggle) return;
      shieldState.open = open;
      shieldsPanel.hidden = !open;
      shieldsToggle.setAttribute("aria-expanded", String(open));

      if (open) {
        selectShieldsTab("controls", false);
        syncShieldsUI();
        if (options.focus !== false) {
          window.setTimeout(() => {
            shieldsPanel.querySelector('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
          }, 0);
        }
      } else if (options.returnFocus) {
        shieldsToggle.focus({ preventScroll: true });
      }
    }

    shieldsToggle?.addEventListener("click", () => {
      setShieldsOpen(!shieldState.open);
    });

    shieldsPanel?.addEventListener("click", (event) => {
      const tab = event.target.closest("[data-shields-tab]");
      if (tab) {
        selectShieldsTab(tab.dataset.shieldsTab);
        return;
      }

      const control = event.target.closest("[data-shield-control]");
      if (control && !control.disabled) {
        const key = control.dataset.shieldControl;
        shieldState.controls[key] = !shieldState.controls[key];
        syncShieldsUI();
        return;
      }

      if (event.target.closest("[data-shields-master]")) {
        shieldState.on = !shieldState.on;
        syncShieldsUI();
        return;
      }

      if (event.target.closest("[data-shields-reset]")) {
        shieldState.on = true;
        shieldState.controls = { ...shieldDefaults };
        syncShieldsUI();
      }
    });

    shieldsPanel?.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const tab = event.target.closest("[data-shields-tab]");
      if (!tab) return;
      event.preventDefault();
      const current = shieldsTabs.indexOf(tab);
      let next = current;
      if (event.key === "ArrowRight") next = (current + 1) % shieldsTabs.length;
      else if (event.key === "ArrowLeft") next = (current - 1 + shieldsTabs.length) % shieldsTabs.length;
      else if (event.key === "Home") next = 0;
      else next = shieldsTabs.length - 1;
      selectShieldsTab(shieldsTabs[next].dataset.shieldsTab, true);
    });

    document.addEventListener("pointerdown", (event) => {
      if (!shieldState.open) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (shieldsPanel?.contains(target) || shieldsToggle?.contains(target)) return;
      setShieldsOpen(false);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && shieldState.open) {
        event.preventDefault();
        setShieldsOpen(false, { returnFocus: true });
      }
    });

    homeForm?.addEventListener("submit", (event) => {
      event.preventDefault();
      performSearch(homeInput?.value || "");
    });

    homeBtns.forEach((btn) => {
      btn.addEventListener("click", () => showHome());
    });

    focusSearchBtn?.addEventListener("click", () => {
      if (state.view !== "home") showHome();
      window.setTimeout(() => homeInput?.focus(), 50);
    });

    wallpaperBtn?.addEventListener("click", () => {
      const order = ["twilight", "gold", "lavender", "nebula", "slate"];
      const next = order[(order.indexOf(state.wallpaper) + 1) % order.length];
      applyWallpaper(next, true);
    });

    browser.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button || !browser.contains(button)) return;
      const { spaceBtn, openPage: openPageId, openSpace, tabId, closeTab: closeTabId } = button.dataset;
      if (spaceBtn) setSpace(spaceBtn);
      else if (openPageId) openPage(openPageId);
      else if (openSpace) setSpace(openSpace);
      else if (tabId) activateTab(tabId);
      else if (closeTabId) closeTab(closeTabId);
    });

    browser.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (state.view !== "home") showHome();
        homeInput?.focus();
      }
    });

    applyWallpaper(spaces[state.space].wallpaper);
    syncView();
    renderTabs();
    renderPins();
    syncShieldsUI();
  }

  /* ---------- Theme picker ---------- */
  const themeNames = { twilight: "Twilight", lavender: "Lavender", nebula: "Nebula", mint: "Mint" };

  document.querySelectorAll("[data-theme-picker]").forEach((picker) => {
    const name = picker.querySelector("[data-theme-name]");
    const buttons = picker.querySelectorAll("[data-theme-btn]");

    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const theme = btn.dataset.themeBtn;
        picker.dataset.theme = theme;
        buttons.forEach((other) => {
          const active = other === btn;
          other.classList.toggle("is-active", active);
          other.setAttribute("aria-pressed", String(active));
        });
        if (name) name.textContent = themeNames[theme] || theme;
      });
    });
  });
})();
