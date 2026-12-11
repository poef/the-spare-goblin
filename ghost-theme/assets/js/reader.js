/* The Spare Goblin — reader behaviour.
   Shows one chapter at a time. In "pages" layout the chapter is set in CSS
   columns and the viewport slides one page (or a two-page spread) at a time.
   Settings, reading position and finished episodes are kept in localStorage.
   Ghost theme copy of site/reader.js: episodes link to their own pages. */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const root = document.documentElement;

  const KEY_SETTINGS = "spare-goblin:settings";
  const KEY_POSITION = "spare-goblin:position";
  const KEY_READ = "spare-goblin:read";

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const DEFAULTS = {
    theme: "auto",
    contrast: matchMedia("(prefers-contrast: more)").matches ? "high" : "off",
    size: 1,
    leading: 1.6,
    font: "serif",
    spacing: "normal",
    measure: "medium",
    align: "left",
    layout: "pages",
    spread: "on",
    motion: reduceMotion ? "off" : "on",
  };
  const MEASURE_EM = { narrow: 28, medium: 34, wide: 42 };
  const LIMITS = { size: [0.8, 2.2, 0.05], leading: [1.2, 2.4, 0.1] };

  const store = {
    get(key, fallback) {
      try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
    },
  };

  // ------------------------------------------------------------- elements
  const reader = $("#reader");
  const viewport = $("#viewport");
  const book = $("#book");
  const chapters = $$(".chapter", book);
  const form = $("#settings-form");
  const tocDialog = $("#toc");
  const settingsDialog = $("#settings");
  const progressText = $("#progress-text");
  const progressFill = $("#progress-fill");
  const currentLabel = $("#current-chapter");
  const announcer = $("#announcer");
  const prevBtn = $("#prev");
  const nextBtn = $("#next");
  const resumeLink = $("#resume-reading");
  const themeMeta = $('meta[name="theme-color"]');
  const siteTitle = document.title;

  // ---------------------------------------------------------------- state
  let settings = { ...DEFAULTS, ...store.get(KEY_SETTINGS, {}) };
  let readSet = new Set(store.get(KEY_READ, []));
  let ci = 0;          // current chapter index
  let page = 0;        // current page within the chapter (pages layout)
  let pageCount = 1;
  let geo = null;      // page geometry for the pages layout
  let stickyAnchor = null; // place to hold on to while settings or window size change
  let ignoreScrollUntil = 0;

  const isPages = () => settings.layout === "pages";
  const chapterIndex = (id) => chapters.findIndex((c) => c.id === id);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ------------------------------------------------------------- settings
  function sanitise(s) {
    for (const key of ["size", "leading"]) {
      const [lo, hi] = LIMITS[key];
      const n = Number(s[key]);
      s[key] = Number.isFinite(n) ? clamp(n, lo, hi) : DEFAULTS[key];
    }
    if (!(s.measure in MEASURE_EM)) s.measure = DEFAULTS.measure;
    return s;
  }

  function applySettings({ keepPlace = true } = {}) {
    const anchor = keepPlace && ci >= 0 ? holdPlace() : null;
    for (const [key, value] of Object.entries(settings)) root.dataset[key] = value;
    root.style.setProperty("--size", settings.size);
    root.style.setProperty("--leading", settings.leading);
    $("#spread-row").hidden = !isPages();
    syncForm();
    if (themeMeta) {
      themeMeta.removeAttribute("media");
      $$('meta[name="theme-color"]').slice(1).forEach((m) => m.remove());
      themeMeta.content = getComputedStyle(document.body).backgroundColor;
    }
    layout();
    if (anchor) restoreAnchor(anchor);
    else showPosition();
  }

  function saveSettings() {
    store.set(KEY_SETTINGS, settings);
  }

  function syncForm() {
    for (const el of form.elements) {
      if (!el.name || !(el.name in settings)) continue;
      const value = settings[el.name];
      if (el.type === "radio") el.checked = el.value === String(value);
      else if (el.type === "checkbox") el.checked = value === el.value;
      else if (el.type === "range") el.value = value;
    }
    $("#size-out").textContent = `${Math.round(settings.size * 100)}%`;
    $("#leading-out").textContent = Number(settings.leading).toFixed(1);
  }

  function changeSetting(name, value) {
    if (settings[name] === value) return;
    settings[name] = value;
    sanitise(settings);
    saveSettings();
    applySettings();
  }

  form.addEventListener("input", (e) => {
    const el = e.target;
    if (!el.name) return;
    let value;
    if (el.type === "checkbox") value = el.checked ? el.value : "off";
    else if (el.type === "range") value = Number(el.value);
    else value = el.value;
    changeSetting(el.name, value);
  });

  form.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-step]");
    if (!btn) return;
    stepSetting(btn.dataset.step, Number(btn.dataset.dir));
  });

  function stepSetting(name, dir) {
    const [lo, hi, step] = LIMITS[name];
    const next = Math.round((Number(settings[name]) + dir * step) * 100) / 100;
    changeSetting(name, clamp(next, lo, hi));
  }

  $("#reset-settings").addEventListener("click", () => {
    settings = { ...DEFAULTS };
    saveSettings();
    applySettings();
    announce("Reading settings reset");
  });

  // --------------------------------------------------------------- layout
  function layout() {
    book.classList.remove("animate");
    if (!isPages()) {
      viewport.style.width = "";
      book.style.columnCount = book.style.columnGap = book.style.width = book.style.transform = "";
      geo = null;
      return;
    }
    const fontSize = parseFloat(getComputedStyle(book).fontSize);
    const avail = reader.clientWidth;
    const margin = clamp(Math.round(avail * 0.06), 16, Math.round(fontSize * 3));
    const usable = avail - margin * 2;
    const gap = Math.round(clamp(fontSize * 2.5, 32, 96));
    const measure = MEASURE_EM[settings.measure] * fontSize;
    const minSpreadCol = Math.min(measure, 24 * fontSize);
    const cols = settings.spread === "on" && avail >= 880 && usable >= minSpreadCol * 2 + gap ? 2 : 1;
    const colW = Math.floor(cols === 2 ? Math.min(measure, (usable - gap) / 2) : Math.min(measure, usable));
    const width = cols * colW + (cols - 1) * gap;
    geo = { cols, colW, gap, width, step: width + gap };

    viewport.style.width = `${width}px`;
    book.style.width = `${width}px`;
    book.style.columnCount = cols;
    book.style.columnGap = `${gap}px`;
    const pageH = viewport.clientHeight - parseFloat(getComputedStyle(viewport).paddingTop) - parseFloat(getComputedStyle(viewport).paddingBottom);
    root.style.setProperty("--page-h", `${pageH}px`);
    countPages();
  }

  function countPages() {
    if (!geo) return;
    const marker = $(".end-marker", book);
    const x = marker.getBoundingClientRect().left - book.getBoundingClientRect().left;
    pageCount = Math.max(1, Math.floor((x + 1) / geo.step) + 1);
  }

  function setTransform(animate) {
    if (!geo) return;
    book.classList.toggle("animate", !!animate && settings.motion === "on" && !reduceMotion);
    book.style.transform = `translateX(${-page * geo.step}px)`;
  }

  // ---------------------------------------------------- reading position
  function blocks(section = chapters[ci]) {
    return $$("h1, h2, p, pre, li, figure, .chapter-end", section);
  }

  /** The reader's place, kept stable across repeated relayouts until they move on. */
  function holdPlace() {
    if (!stickyAnchor) stickyAnchor = getAnchor();
    return stickyAnchor;
  }

  /** Index of the first block visible on the current page / screen. */
  function getAnchor() {
    const section = chapters[ci];
    if (!section || !section.classList.contains("current")) return null;
    const list = blocks(section);
    if (geo) {
      const left = viewport.getBoundingClientRect().left;
      let lastBefore = 0;
      for (let i = 0; i < list.length; i++) {
        const r = list[i].getBoundingClientRect();
        if (!r.width && !r.height) continue;
        if (r.left >= left - 2) return { id: section.id, block: i };
        lastBefore = i;
      }
      return { id: section.id, block: lastBefore };
    }
    const top = $("#bar-top").getBoundingClientRect().bottom;
    for (let i = 0; i < list.length; i++) {
      const r = list[i].getBoundingClientRect();
      if (r.bottom > top + 4) return { id: section.id, block: i };
    }
    return { id: section.id, block: 0 };
  }

  function restoreAnchor(anchor) {
    const list = blocks();
    const el = list[clamp(anchor.block || 0, 0, list.length - 1)];
    if (geo) {
      let target = 0;
      if (el && anchor.block > 0) {
        const x = el.getBoundingClientRect().left - book.getBoundingClientRect().left;
        target = Math.floor((x + 1) / geo.step);
      }
      goToPage(target, { animate: false, user: false });
    } else {
      ignoreScrollUntil = performance.now() + 150;
      if (el && anchor.block > 0) {
        const top = $("#bar-top").offsetHeight;
        window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - top - 12);
      } else {
        window.scrollTo(0, 0);
      }
      updateProgress();
    }
  }

  let saveTimer = 0;
  function savePosition() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const anchor = stickyAnchor || getAnchor();
      if (anchor) store.set(KEY_POSITION, anchor);
    }, 250);
  }

  function showPosition() {
    if (ci < 0) return;
    if (geo) goToPage(page, { animate: false, user: false });
    else updateProgress();
  }

  // ------------------------------------------------------------ chapters
  function openChapter(index, where = "start", { focus = false, push = false } = {}) {
    index = clamp(index, 0, chapters.length - 1);
    stickyAnchor = null;
    const changed = index !== ci || !chapters[index].classList.contains("current");
    chapters.forEach((c, i) => c.classList.toggle("current", i === index));
    ci = index;
    const section = chapters[ci];

    if (changed) {
      section.classList.remove("entering");
      void section.offsetWidth;
      section.classList.add("entering");
      const title = section.dataset.title;
      const label = section.dataset.label;
      currentLabel.textContent = label ? `${label} · ${title}` : title;
      document.title = section.id === "introduction" ? siteTitle : `${title} · ${siteTitle}`;
      const url = `#${section.id}`;
      if (location.hash !== url) history[push ? "pushState" : "replaceState"](null, "", url);
      $$("[data-target]").forEach((a) => {
        if (a.dataset.target === section.id) a.setAttribute("aria-current", "true");
        else a.removeAttribute("aria-current");
      });
      announce(label ? `${label}: ${title}` : title);
    }

    if (geo) {
      viewport.scrollLeft = 0;
      countPages();
    }

    if (where && typeof where === "object") restoreAnchor(where);
    else if (geo) goToPage(where === "end" ? pageCount - 1 : 0, { animate: false });
    else {
      window.scrollTo(0, where === "end" ? document.body.scrollHeight : 0);
      updateProgress();
    }

    if (focus) {
      const heading = $("h1, h2", section);
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
      if (geo) viewport.scrollLeft = 0;
    }
    updateResume();
    savePosition();
  }

  function goToPage(p, { animate = true, user = true } = {}) {
    if (user) stickyAnchor = null;
    page = clamp(p, 0, pageCount - 1);
    setTransform(animate);
    updateProgress();
    savePosition();
  }

  function nextPage() {
    if (!geo) return nextChapter();
    if (page < pageCount - 1) goToPage(page + 1);
    else if (ci < chapters.length - 1) openChapter(ci + 1, "start");
  }

  function prevPage() {
    if (!geo) return prevChapter();
    if (page > 0) goToPage(page - 1);
    else if (ci > 0) openChapter(ci - 1, "end");
  }

  function nextChapter() {
    if (ci < chapters.length - 1) openChapter(ci + 1, "start", { focus: !geo });
  }

  function prevChapter() {
    if (ci > 0) openChapter(ci - 1, "start", { focus: !geo });
  }

  // ------------------------------------------------------------ progress
  function updateProgress() {
    const section = chapters[ci];
    let fraction;
    if (geo) {
      fraction = pageCount > 1 ? page / (pageCount - 1) : 1;
      const left = pageCount - 1 - page;
      progressText.textContent =
        `Page ${page + 1} of ${pageCount}` + (left === 0 ? "" : left === 1 ? " · 1 page left" : ` · ${left} pages left`);
      prevBtn.setAttribute("aria-label", page === 0 && ci > 0 ? `Previous episode: ${chapters[ci - 1].dataset.title}` : "Previous page");
      nextBtn.setAttribute("aria-label", page === pageCount - 1 && ci < chapters.length - 1 ? `Next episode: ${chapters[ci + 1].dataset.title}` : "Next page");
      prevBtn.disabled = page === 0 && ci === 0;
      nextBtn.disabled = page === pageCount - 1 && ci === chapters.length - 1;
    } else {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      fraction = max > 0 ? clamp(window.scrollY / max, 0, 1) : 1;
      progressText.textContent = `${Math.round(fraction * 100)}% of ${section.dataset.label || "the introduction"}`;
      prevBtn.setAttribute("aria-label", ci > 0 ? `Previous episode: ${chapters[ci - 1].dataset.title}` : "Previous episode");
      nextBtn.setAttribute("aria-label", ci < chapters.length - 1 ? `Next episode: ${chapters[ci + 1].dataset.title}` : "Next episode");
      prevBtn.disabled = ci === 0;
      nextBtn.disabled = ci === chapters.length - 1;
    }
    progressFill.style.width = `${Math.round(fraction * 100)}%`;
    if (fraction >= 0.98 && section.id !== "introduction") markRead(section.id);
  }

  function markRead(id) {
    if (readSet.has(id)) return;
    readSet.add(id);
    store.set(KEY_READ, [...readSet]);
    renderTicks();
  }

  function renderTicks() {
    $$("[data-target]").forEach((a) => {
      const done = readSet.has(a.dataset.target);
      let tick = $(".tick", a);
      if (done && !tick) {
        tick = document.createElement("span");
        tick.className = "tick";
        tick.innerHTML = '<span aria-hidden="true">✓</span><span class="sr-only"> (finished)</span>';
        a.append(tick);
      } else if (!done && tick) tick.remove();
    });
  }

  function updateResume() {
    const saved = store.get(KEY_POSITION, null);
    const i = saved ? chapterIndex(saved.id) : -1;
    if (i > 0 && ci === 0) {
      const c = chapters[i];
      resumeLink.hidden = false;
      resumeLink.textContent = `Continue · ${c.dataset.label}: ${c.dataset.title}`;
      resumeLink.onclick = (e) => {
        e.preventDefault();
        openChapter(i, saved, { focus: true, push: true });
      };
    } else if (ci === 0) {
      resumeLink.hidden = true;
    }
  }

  let announceTimer = 0;
  let quietAnnounce = false;
  function announce(text) {
    if (quietAnnounce) return;
    clearTimeout(announceTimer);
    announcer.textContent = "";
    announceTimer = setTimeout(() => { announcer.textContent = text; }, 60);
  }

  // -------------------------------------------------------------- dialogs
  function openDialog(dialog) {
    if (dialog.open) return dialog.close();
    [tocDialog, settingsDialog].forEach((d) => d !== dialog && d.open && d.close());
    dialog.showModal();
    if (dialog === tocDialog) {
      const current = $('[aria-current="true"]', tocDialog);
      if (current) {
        current.focus();
        current.scrollIntoView({ block: "center" });
      }
    }
  }

  $("#open-toc").addEventListener("click", () => openDialog(tocDialog));
  $("#open-settings").addEventListener("click", () => openDialog(settingsDialog));
  for (const dialog of [tocDialog, settingsDialog]) {
    dialog.addEventListener("click", (e) => {
      if (e.target.closest("[data-close]")) return dialog.close();
      if (e.target === dialog) {
        // Click on the backdrop (outside the sheet's box).
        const r = dialog.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
      }
    });
  }

  // ---------------------------------------------------------------- links
  // In Ghost each episode also has its own page. Links to that page, or to
  // #slug, open the episode here in the reader instead.
  function chapterFromLink(a) {
    const href = a.getAttribute("href") || "";
    if (href.startsWith("#")) return chapterIndex(href.slice(1));
    let url;
    try { url = new URL(a.href, location.href); } catch { return -1; }
    if (url.origin !== location.origin || url.hash) return -1;
    return chapters.findIndex((c) => c.dataset.url && new URL(c.dataset.url, location.href).pathname === url.pathname);
  }

  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]");
    if (!a || a === resumeLink || a.classList.contains("skip-link") || a.hasAttribute("data-portal")) return;
    const i = chapterFromLink(a);
    if (i < 0) return;
    e.preventDefault();
    if (tocDialog.open) tocDialog.close();
    openChapter(i, "start", { focus: true, push: true });
  });

  window.addEventListener("popstate", () => {
    const i = chapterIndex(location.hash.slice(1));
    if (i >= 0 && i !== ci) openChapter(i, "start", { focus: true });
  });

  // ---------------------------------------------------------- navigation
  prevBtn.addEventListener("click", prevPage);
  nextBtn.addEventListener("click", nextPage);

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (tocDialog.open || settingsDialog.open) return;
    const t = e.target;
    if (t.closest && t.closest("input, textarea, select, [contenteditable]")) return;
    const onControl = t.closest && t.closest("button, a, summary");

    const key = e.key;
    const handlers = {
      "[": prevChapter,
      "]": nextChapter,
      t: () => openDialog(tocDialog),
      T: () => openDialog(tocDialog),
      s: () => openDialog(settingsDialog),
      S: () => openDialog(settingsDialog),
      "+": () => stepSetting("size", 1),
      "=": () => stepSetting("size", 1),
      "-": () => stepSetting("size", -1),
    };
    if (geo) {
      Object.assign(handlers, {
        ArrowRight: nextPage,
        ArrowDown: nextPage,
        PageDown: nextPage,
        ArrowLeft: prevPage,
        ArrowUp: prevPage,
        PageUp: prevPage,
        Home: () => goToPage(0),
        End: () => goToPage(pageCount - 1),
      });
      if (key === " " && !onControl) {
        e.preventDefault();
        return e.shiftKey ? prevPage() : nextPage();
      }
    }
    const handler = handlers[key];
    if (!handler) return;
    if (onControl && (key === "ArrowLeft" || key === "ArrowRight") && t.closest(".sheet")) return;
    e.preventDefault();
    handler();
  });

  // Tap or click the edges of the page to turn it; tap the middle for quiet mode.
  reader.addEventListener("click", (e) => {
    if (!geo) return;
    if (e.target.closest("a, button, input, select, textarea, summary, label, [tabindex='0']")) return;
    if (String(getSelection() || "").trim()) return;
    const r = reader.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (x < 0.28) prevPage();
    else if (x > 0.72) nextPage();
    else root.classList.toggle("quiet");
  });

  // Swipe. Ignored while pinch-zoomed so the reader can pan around instead.
  let touchStart = null;
  reader.addEventListener("touchstart", (e) => {
    touchStart = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });
  reader.addEventListener("touchend", (e) => {
    if (!geo || !touchStart) return;
    if (window.visualViewport && window.visualViewport.scale > 1.01) return;
    const dx = e.changedTouches[0].clientX - touchStart.x;
    const dy = e.changedTouches[0].clientY - touchStart.y;
    touchStart = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      dx < 0 ? nextPage() : prevPage();
    }
  }, { passive: true });

  // Mouse wheel and trackpad: one page per deliberate gesture.
  let wheelAcc = 0, wheelLock = 0, wheelIdle = 0;
  reader.addEventListener("wheel", (e) => {
    if (!geo || e.ctrlKey) return;
    e.preventDefault();
    const now = performance.now();
    clearTimeout(wheelIdle);
    wheelIdle = setTimeout(() => { wheelAcc = 0; }, 180);
    if (now < wheelLock) return;
    wheelAcc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(wheelAcc) > 50) {
      wheelAcc > 0 ? nextPage() : prevPage();
      wheelAcc = 0;
      wheelLock = now + 450;
    }
  }, { passive: false });

  // The browser may scroll the clipped viewport itself, for instance with
  // find-in-page or when tabbing to a link. Turn that into a page turn.
  viewport.addEventListener("scroll", () => {
    if (!geo || !viewport.scrollLeft) return;
    const offset = viewport.scrollLeft;
    viewport.scrollLeft = 0;
    goToPage(page + Math.floor((offset + 2) / geo.step), { animate: false });
  });

  window.addEventListener("scroll", () => {
    if (geo) return;
    if (performance.now() > ignoreScrollUntil) stickyAnchor = null;
    updateProgress();
    savePosition();
  }, { passive: true });

  // Keep the place when the window or text size changes.
  let resizeFrame = 0;
  let lastSize = "";
  new ResizeObserver(() => {
    const size = `${reader.clientWidth}x${reader.clientHeight}`;
    if (size === lastSize) return;
    lastSize = size;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      if (!isPages()) return updateProgress();
      const anchor = holdPlace();
      layout();
      if (anchor) restoreAnchor(anchor);
    });
  }).observe(reader);

  // Follow system colour changes when the theme is "auto".
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (themeMeta) themeMeta.content = getComputedStyle(document.body).backgroundColor;
  });

  // ---------------------------------------------------------------- start
  // Each episode ends with a link to the next one, when there is a next one.
  chapters.forEach((c, i) => {
    const fin = $("[data-fin]", c);
    const next = chapters[i + 1];
    if (!fin || !next) return;
    const a = document.createElement("a");
    a.className = "next";
    a.rel = "next";
    a.href = next.dataset.url || `#${next.id}`;
    const small = document.createElement("span");
    small.className = "small";
    small.textContent = next.dataset.label ? `Next · ${next.dataset.label}` : "Next";
    const t = document.createElement("span");
    t.className = "t";
    t.textContent = next.dataset.title;
    a.append(small, t);
    fin.replaceWith(a);
  });

  sanitise(settings);
  renderTicks();

  const hashIndex = chapterIndex(location.hash.slice(1));
  const saved = store.get(KEY_POSITION, null);
  const savedIndex = saved ? chapterIndex(saved.id) : -1;
  let startIndex = 0, startWhere = "start";
  if (hashIndex >= 0) {
    startIndex = hashIndex;
    if (savedIndex === hashIndex) startWhere = saved;
  } else if (savedIndex >= 0) {
    startIndex = savedIndex;
    startWhere = saved;
  }

  ci = -1;
  applySettings({ keepPlace: false });
  quietAnnounce = true;
  openChapter(startIndex, startWhere);
  quietAnnounce = false;
  lastSize = `${reader.clientWidth}x${reader.clientHeight}`;

  // Web fonts or late layout can change page counts; settle once loaded.
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (!geo) return;
      const anchor = holdPlace();
      layout();
      if (anchor) restoreAnchor(anchor);
    });
  }
})();
