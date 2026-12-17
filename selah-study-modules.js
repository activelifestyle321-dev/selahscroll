/* SelahScroll study add-ons: notebook, timeline, character explorer.
   Loaded beside index.html. Does not call Gemini. */
(function () {
  const NOTE_KINDS = [
    { id: "note", label: "Note" },
    { id: "verse", label: "Saved verse" },
    { id: "observation", label: "Observation" },
    { id: "question", label: "Question" },
    { id: "reflection", label: "Reflection" }
  ];

  const DRAFT_KEY = "selah_nb_draft_v1";
  const TOMBSTONE_KEY = "selah_nb_deleted_v1";
  const STATE_KEY = "selahscroll_state_v2";
  const DRAWER_IDS = ["study-notebook-drawer", "bible-timeline-drawer", "character-explorer-drawer"];
  const TIMELINE_FILTERS = [
    ["all", "All"],
    ["OT", "Old Testament"],
    ["NT", "New Testament"],
    ["person", "People"],
    ["event", "Major events"],
    ["period", "Periods"]
  ];
  const CHARACTER_FILTERS = [
    ["all", "All"],
    ["OT", "Old Testament"],
    ["NT", "New Testament"]
  ];

  let editingId = null;
  let pendingDeleteId = "";
  let pendingDeleteTimer = null;
  let draftSaveTimer = null;
  let notebookQuery = "";
  let notebookKind = "all";
  let savingNotebook = false;

  const verseCountCache = new Map();

  let timelineCache = null;
  let timelineFilter = "all";
  let timelineQuery = "";
  let timelineOpenId = "";
  let timelineRenderGen = 0;

  let characterCache = null;
  let characterQuery = "";
  let characterTestament = "all";
  let characterOpenId = "";
  let characterRenderGen = 0;

  let scrollLockActive = false;
  let savedScrollY = 0;
  let prevBodyOverflow = "";
  let prevHtmlOverflow = "";
  let lastFocusedDrawerTrigger = null;
  let lastFocusedCharacterTrigger = null;

  function esc(value) {
    const raw = value == null ? "" : String(value);
    if (typeof escapeHtml === "function") return escapeHtml(raw);
    return raw
      .replace(/\u0026/g, "&amp;")
      .replace(/\u003c/g, "&lt;")
      .replace(/\u003e/g, "&gt;")
      .replace(/\u0022/g, "&quot;")
      .replace(/\u0027/g, "&#39;");
  }

  function toast(msg) {
    if (typeof showToast === "function") showToast(msg);
  }

  function resetScrollTop(el) {
    if (!el) return;
    el.scrollTop = 0;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        el.scrollTop = 0;
      });
    }
  }

  function books() {
    return (typeof BIBLE_BOOKS !== "undefined" && Array.isArray(BIBLE_BOOKS)) ? BIBLE_BOOKS : [];
  }

  function bookById(id) {
    const num = Number(id);
    if (!Number.isInteger(num) || num < 1) return null;
    return books().find(b => b && Number(b.id) === num) || null;
  }

  function currentUid() {
    return (typeof firebaseUser !== "undefined" && firebaseUser && firebaseUser.uid) ? String(firebaseUser.uid) : "";
  }

  function signedIn() {
    return Boolean(currentUid());
  }

  function parsePositiveInt(value) {
    if (value == null || String(value).trim() === "") return null;
    const raw = String(value).trim();
    if (!/^\d+$/.test(raw)) return NaN;
    const num = Number(raw);
    return Number.isInteger(num) && num >= 1 ? num : NaN;
  }

  function cachedVerseCountFor(book, chapter) {
    if (!book || !book.code || !Number.isInteger(chapter) || chapter < 1) return null;
    const key = `${book.code}_${chapter}`;
    if (verseCountCache.has(key)) return verseCountCache.get(key);
    try {
      const cache = window.__chapterCache;
      if (cache && typeof cache === "object") {
        const activeSlug = (typeof state !== "undefined" && state && state.translation) ? String(state.translation).toLowerCase() : "";
        const preferred = activeSlug ? `${activeSlug}_${book.code}_${chapter}` : "";
        if (preferred && Array.isArray(cache[preferred]) && cache[preferred].length > 0) {
          verseCountCache.set(key, cache[preferred].length);
          return cache[preferred].length;
        }
        const suffix = `_${book.code}_${chapter}`;
        const cacheKeys = Object.keys(cache);
        for (let i = 0; i < cacheKeys.length; i++) {
          const ck = cacheKeys[i];
          if (ck.endsWith(suffix) && Array.isArray(cache[ck]) && cache[ck].length > 0) {
            verseCountCache.set(key, cache[ck].length);
            return cache[ck].length;
          }
        }
      }
    } catch (err) {}
    return null;
  }

  async function resolveChapterVerseCount(book, chapter) {
    const cached = cachedVerseCountFor(book, chapter);
    if (cached) return cached;
    if (!book || !book.code) return null;
    const slug = (typeof state !== "undefined" && state && state.translation) ? String(state.translation).toLowerCase() : "kjv";
    try {
      if (typeof fetchChapterVersesFor === "function") {
        const verses = await Promise.race([
          fetchChapterVersesFor(slug, book, chapter),
          new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4500))
        ]);
        if (Array.isArray(verses) && verses.length > 0) {
          verseCountCache.set(`${book.code}_${chapter}`, verses.length);
          return verses.length;
        }
      } else if (typeof fetch === "function") {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 4500) : null;
        try {
          const url = `https://bible-api.com/data/${encodeURIComponent(slug)}/${encodeURIComponent(book.code)}/${chapter}`;
          const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
          if (res && res.ok) {
            const data = await res.json();
            const verses = data && Array.isArray(data.verses) ? data.verses : [];
            if (verses.length > 0) {
              verseCountCache.set(`${book.code}_${chapter}`, verses.length);
              return verses.length;
            }
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
    } catch (err) {}
    return null;
  }

  function validateReference(bookRaw, chapterRaw, verseRaw, knownVerseCount) {
    const hasBook = bookRaw != null && String(bookRaw).trim() !== "";
    const hasChapter = chapterRaw != null && String(chapterRaw).trim() !== "";
    const hasVerse = verseRaw != null && String(verseRaw).trim() !== "";

    if (!hasBook) {
      if (hasChapter || hasVerse) {
        return { ok: false, field: "nb-book", error: "Select a Bible book before adding a chapter or verse." };
      }
      return { ok: true, bookId: null, chapter: null, verse: null };
    }

    const bookId = parsePositiveInt(bookRaw);
    const list = books();
    const book = list.length ? bookById(bookId) : null;
    if (!Number.isInteger(bookId) || bookId < 1 || bookId > 66 || (list.length && !book)) {
      return { ok: false, field: "nb-book", error: "Please choose a valid Bible book." };
    }

    let chapter = null;
    if (hasChapter) {
      chapter = parsePositiveInt(chapterRaw);
      const maxChapter = book && Number(book.chapters) > 0 ? Number(book.chapters) : 150;
      if (!Number.isInteger(chapter) || chapter < 1 || chapter > maxChapter) {
        const name = book && book.name ? book.name : "That book";
        return { ok: false, field: "nb-chapter", error: `${name} has ${maxChapter} chapter${maxChapter === 1 ? "" : "s"}. Enter 1-${maxChapter}.` };
      }
    }

    let verse = null;
    if (hasVerse) {
      if (!hasChapter) {
        return { ok: false, field: "nb-chapter", error: "Enter a chapter number before a verse number." };
      }
      verse = parsePositiveInt(verseRaw);
      const maxVerse = Number.isInteger(knownVerseCount) && knownVerseCount > 0 ? knownVerseCount : 200;
      if (!Number.isInteger(verse) || verse < 1 || verse > maxVerse) {
        if (Number.isInteger(knownVerseCount) && knownVerseCount > 0) {
          const name = book && book.name ? book.name : "That chapter";
          return { ok: false, field: "nb-verse", error: `${name} ${chapter} has ${knownVerseCount} verse${knownVerseCount === 1 ? "" : "s"}. Enter 1-${knownVerseCount}.` };
        }
        return { ok: false, field: "nb-verse", error: "Please enter a valid verse number (1-200)." };
      }
    }

    return { ok: true, bookId, chapter, verse, book };
  }

  function sanitizeRefList(rawRefs) {
    if (!Array.isArray(rawRefs)) return [];
    const list = books();
    return rawRefs.filter(ref => {
      if (!ref || typeof ref !== "object") return false;
      const bookId = Number(ref.bookId);
      if (!Number.isInteger(bookId) || bookId < 1 || bookId > 66) return false;
      if (list.length && !bookById(bookId)) return false;
      const label = String(ref.label || "").trim();
      return label.length > 0;
    }).map(ref => {
      const bookId = Number(ref.bookId);
      const book = bookById(bookId);
      const maxCh = book && Number(book.chapters) > 0 ? Number(book.chapters) : 150;
      const rawCh = Number(ref.chapter);
      const chapter = Number.isInteger(rawCh) && rawCh >= 1 ? Math.min(rawCh, maxCh) : 1;
      return {
        bookId,
        chapter,
        label: String(ref.label).trim().slice(0, 80)
      };
    });
  }

  function notebookRaw() {
    if (!state.studyNotebook || !Array.isArray(state.studyNotebook)) state.studyNotebook = [];
    return state.studyNotebook;
  }

  function notebook() {
    return notebookRaw().filter(n => n && !n.deleted);
  }

  function readTombstones() {
    const uid = currentUid();
    if (!uid) return {};
    try {
      const raw = window.localStorage.getItem(TOMBSTONE_KEY);
      if (!raw) return {};
      const all = JSON.parse(raw);
      const map = all && typeof all === "object" && all[uid] && typeof all[uid] === "object" ? all[uid] : {};
      return map;
    } catch (err) {
      return {};
    }
  }

  function writeTombstone(noteId, deletedAt) {
    const uid = currentUid();
    if (!uid || !noteId) return;
    try {
      const raw = window.localStorage.getItem(TOMBSTONE_KEY);
      const all = raw ? JSON.parse(raw) : {};
      const nextAll = (all && typeof all === "object") ? all : {};
      const userMap = (nextAll[uid] && typeof nextAll[uid] === "object") ? nextAll[uid] : {};
      userMap[noteId] = deletedAt;
      const entries = Object.entries(userMap)
        .filter(([, ts]) => typeof ts === "number" && Number.isFinite(ts))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 200);
      nextAll[uid] = Object.fromEntries(entries);
      window.localStorage.setItem(TOMBSTONE_KEY, JSON.stringify(nextAll));
    } catch (err) {}
  }

  function clearTombstone(noteId) {
    const uid = currentUid();
    if (!uid || !noteId) return;
    try {
      const raw = window.localStorage.getItem(TOMBSTONE_KEY);
      if (!raw) return;
      const all = JSON.parse(raw);
      if (!all || typeof all !== "object" || !all[uid] || typeof all[uid] !== "object") return;
      if (!(noteId in all[uid])) return;
      delete all[uid][noteId];
      window.localStorage.setItem(TOMBSTONE_KEY, JSON.stringify(all));
    } catch (err) {}
  }

  function persist(expectation) {
    try {
      if (typeof saveState !== "function") return false;
      saveState();
    } catch (err) {
      return false;
    }
    if (!signedIn()) return true;
    try {
      const raw = window.localStorage.getItem(STATE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.studyNotebook)) return false;
      if (expectation && expectation.id) {
        const match = parsed.studyNotebook.find(n => n && n.id === expectation.id);
        if (expectation.deleted) {
          return Boolean(match && match.deleted === true && (match.updatedAt || 0) >= (expectation.updatedAt || 0));
        }
        return Boolean(match && !match.deleted && (match.updatedAt || 0) >= (expectation.updatedAt || 0));
      }
      return true;
    } catch (err) {
      return false;
    }
  }

  function readAllDrafts() {
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      if (!raw) return { new: null, edits: {} };
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object") return { new: null, edits: {} };
      // Support older single-draft shape cleanly
      if ("text" in data || "title" in data) {
        return { new: sanitizeDraftEntry(data), edits: {} };
      }
      const edits = {};
      if (data.edits && typeof data.edits === "object") {
        Object.keys(data.edits).forEach(id => {
          const clean = sanitizeDraftEntry(data.edits[id]);
          if (clean) edits[id] = clean;
        });
      }
      return {
        new: data.new ? sanitizeDraftEntry(data.new) : null,
        edits
      };
    } catch (err) {
      return { new: null, edits: {} };
    }
  }

  function sanitizeDraftEntry(data) {
    if (!data || typeof data !== "object") return null;
    const entry = {
      kind: NOTE_KINDS.some(k => k.id === data.kind) ? data.kind : "note",
      title: String(data.title || "").slice(0, 120),
      text: String(data.text || "").slice(0, 4000),
      bookId: String(data.bookId || ""),
      chapter: String(data.chapter || ""),
      verse: String(data.verse || "")
    };
    const hasContent = entry.title.trim() || entry.text.trim() || entry.bookId || entry.chapter.trim() || entry.verse.trim();
    return hasContent ? entry : null;
  }

  function writeAllDrafts(store) {
    try {
      const hasNew = Boolean(store && store.new);
      const hasEdits = Boolean(store && store.edits && Object.keys(store.edits).length);
      if (!hasNew && !hasEdits) {
        window.localStorage.removeItem(DRAFT_KEY);
        return true;
      }
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify({
        new: hasNew ? store.new : null,
        edits: hasEdits ? store.edits : {}
      }));
      return true;
    } catch (err) {
      return false;
    }
  }

  function readDraft(targetEditId) {
    const store = readAllDrafts();
    return targetEditId ? (store.edits[targetEditId] || null) : store.new;
  }

  function writeDraft(draft, targetEditId) {
    const store = readAllDrafts();
    const clean = sanitizeDraftEntry(draft);
    if (targetEditId) {
      if (clean) store.edits[targetEditId] = clean;
      else delete store.edits[targetEditId];
    } else {
      store.new = clean;
    }
    return writeAllDrafts(store);
  }

  function clearDraft(targetEditId) {
    if (draftSaveTimer) {
      clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
    }
    const store = readAllDrafts();
    if (targetEditId) {
      if (targetEditId in store.edits) {
        delete store.edits[targetEditId];
        writeAllDrafts(store);
      }
    } else {
      store.new = null;
      writeAllDrafts(store);
    }
  }

  function flushDraftSave() {
    if (draftSaveTimer) {
      clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
    }
    const form = document.getElementById("nb-form");
    if (!form) return;
    const kindEl = document.getElementById("nb-kind");
    const titleEl = document.getElementById("nb-title");
    const bookEl = document.getElementById("nb-book");
    const chapterEl = document.getElementById("nb-chapter");
    const verseEl = document.getElementById("nb-verse");
    const textEl = document.getElementById("nb-text");
    if (!textEl) return;
    const draft = {
      kind: kindEl ? kindEl.value : "note",
      title: titleEl ? titleEl.value : "",
      bookId: bookEl ? bookEl.value : "",
      chapter: chapterEl ? chapterEl.value : "",
      verse: verseEl ? verseEl.value : "",
      text: textEl.value
    };
    if (editingId) {
      const original = notebook().find(n => n.id === editingId);
      if (original) {
        const unchanged =
          draft.kind === (original.kind || "note") &&
          draft.title === (original.title || "") &&
          draft.bookId === (original.bookId ? String(original.bookId) : "") &&
          draft.chapter === (original.chapter != null ? String(original.chapter) : "") &&
          draft.verse === (original.verse != null ? String(original.verse) : "") &&
          draft.text === (original.text || "");
        if (unchanged) {
          clearDraft(editingId);
          return;
        }
      }
      writeDraft(draft, editingId);
    } else {
      writeDraft(draft, null);
    }
  }

  window.mergeSelahNotebook = function mergeSelahNotebook(cloudList, localList) {
    const map = new Map();
    function add(list) {
      if (!Array.isArray(list)) return;
      list.forEach(note => {
        if (!note || typeof note.id !== "string" || !note.id) return;
        const prev = map.get(note.id);
        const next = sanitizeNote(note);
        if (!next) return;
        if (!prev || (next.updatedAt || 0) >= (prev.updatedAt || 0)) map.set(next.id, next);
      });
    }
    add(cloudList);
    add(localList);

    const localTombstones = readTombstones();
    Object.keys(localTombstones).forEach(id => {
      const deletedAt = localTombstones[id];
      if (typeof deletedAt !== "number" || !Number.isFinite(deletedAt)) return;
      const prev = map.get(id);
      if (!prev || deletedAt >= (prev.updatedAt || 0)) {
        map.set(id, { id, deleted: true, updatedAt: deletedAt });
      }
    });

    const all = Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const active = all.filter(n => !n.deleted).slice(0, 200);
    const tombstones = all.filter(n => n.deleted).slice(0, 100);
    return active.concat(tombstones);
  };

  function sanitizeNote(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(raw.id || "").trim();
    const updatedAt = typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now();
    if (raw.deleted === true) {
      if (!id) return null;
      return { id, deleted: true, updatedAt };
    }
    const kind = NOTE_KINDS.some(k => k.id === raw.kind) ? raw.kind : "note";
    const text = String(raw.text || "").trim().slice(0, 4000);
    if (!text) return null;

    let bookId = null;
    let chapter = null;
    let verse = null;
    const rawBook = Number(raw.bookId);
    const list = books();
    if (Number.isInteger(rawBook) && rawBook >= 1 && rawBook <= 66 && (!list.length || bookById(rawBook))) {
      bookId = rawBook;
      const book = bookById(bookId);
      const maxChapter = book && Number(book.chapters) > 0 ? Number(book.chapters) : 150;
      const rawCh = Number(raw.chapter);
      if (Number.isInteger(rawCh) && rawCh >= 1 && rawCh <= maxChapter) {
        chapter = rawCh;
        const rawV = Number(raw.verse);
        const knownMaxV = cachedVerseCountFor(book, chapter);
        const maxVerse = Number.isInteger(knownMaxV) && knownMaxV > 0 ? knownMaxV : 200;
        if (Number.isInteger(rawV) && rawV >= 1 && rawV <= maxVerse) {
          verse = rawV;
        }
      }
    }

    return {
      id: id || newId(),
      kind,
      title: String(raw.title || "").trim().slice(0, 120),
      text,
      bookId,
      chapter,
      verse,
      updatedAt
    };
  }

  function newId() {
    return "nb_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function anyAddonOpen() {
    const modal = document.getElementById("character-detail-modal");
    if (modal && !modal.classList.contains("hidden")) return true;
    return DRAWER_IDS.some(id => {
      const el = document.getElementById(id);
      return el && !el.classList.contains("hidden");
    });
  }

  function lockBackgroundScroll() {
    if (scrollLockActive) return;
    scrollLockActive = true;
    savedScrollY = window.scrollY || window.pageYOffset || 0;
    prevBodyOverflow = document.body ? document.body.style.overflow : "";
    prevHtmlOverflow = document.documentElement ? document.documentElement.style.overflow : "";
    if (document.body) document.body.style.overflow = "hidden";
    if (document.documentElement) document.documentElement.style.overflow = "hidden";
  }

  function unlockBackgroundScroll() {
    if (!scrollLockActive || anyAddonOpen()) return;
    scrollLockActive = false;
    if (document.body) document.body.style.overflow = prevBodyOverflow;
    if (document.documentElement) document.documentElement.style.overflow = prevHtmlOverflow;
    if (typeof window.scrollTo === "function") {
      try { window.scrollTo(0, savedScrollY); } catch (err) {}
    }
  }

  function focusSafe(el) {
    if (!el || typeof el.focus !== "function") return;
    try { el.focus({ preventScroll: true }); } catch (err) {
      try { el.focus(); } catch (err2) {}
    }
  }

  function getFocusable(container) {
    if (!container) return [];
    const selector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(container.querySelectorAll(selector)).filter(el => el.offsetParent !== null);
  }

  function activeOverlay() {
    const modal = document.getElementById("character-detail-modal");
    if (modal && !modal.classList.contains("hidden")) return modal;
    for (let i = DRAWER_IDS.length - 1; i >= 0; i--) {
      const el = document.getElementById(DRAWER_IDS[i]);
      if (el && !el.classList.contains("hidden")) return el;
    }
    return null;
  }

  function shell(id, title, subtitle) {
    return `
      <div id="${id}" role="dialog" aria-modal="true" aria-labelledby="${id}-title" class="hidden absolute inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center">
        <div class="selah-anim-in w-full sm:w-[390px] h-[92%] sm:h-[86%] sm:rounded-3xl bg-zinc-950 border border-white/15 flex flex-col shadow-2xl overflow-hidden">
          <div class="flex items-center justify-between gap-2 px-4 pt-4 pb-3 border-b border-white/10">
            <div class="min-w-0">
              <h2 id="${id}-title" class="text-base font-extrabold text-white truncate">${title}</h2>
              <p class="text-[11px] text-zinc-400">${subtitle}</p>
            </div>
            <button type="button" class="w-8 h-8 rounded-full shrink-0 text-white selah-addon-close" data-close="${id}" aria-label="Close ${title}">✕</button>
          </div>
          <div id="${id}-body" class="flex-1 min-h-0 overflow-y-auto drawer-scroll p-3.5 space-y-3"></div>
        </div>
      </div>`;
  }

  function ensureAddonStyles() {
    if (document.getElementById("selah-study-addons-style")) return;
    const style = document.createElement("style");
    style.id = "selah-study-addons-style";
    style.textContent = `
      .selah-addon-close {
        color: #f4f4f5;
        background: rgba(255, 255, 255, 0.14);
        border: 1px solid rgba(255, 255, 255, 0.22);
        font-weight: 700;
        font-size: 14px;
        line-height: 1;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .selah-addon-close:hover {
        background: rgba(255, 255, 255, 0.26);
      }
      body.light-mode .selah-addon-close {
        color: #18181b;
        background: rgba(24, 24, 27, 0.08);
        border: 1px solid rgba(24, 24, 27, 0.18);
      }
      body.light-mode .selah-addon-close:hover {
        background: rgba(24, 24, 27, 0.16);
      }
      .nb-ref-num-btn {
        padding: 6px 0;
        border-radius: 8px;
        font-size: 11px;
        font-weight: 600;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(255, 255, 255, 0.07);
        color: #f4f4f5;
      }
      .nb-ref-num-btn:hover {
        background: rgba(255, 255, 255, 0.16);
      }
      .nb-ref-num-btn.is-selected {
        font-weight: 700;
        border-color: #fcd34d;
        background: #fbbf24;
        color: #09090b;
      }
      body.light-mode .nb-ref-num-btn {
        border: 1px solid #cbd5e1;
        background: #f1f5f9;
        color: #0f172a;
      }
      body.light-mode .nb-ref-num-btn:hover {
        background: #e2e8f0;
      }
      body.light-mode .nb-ref-num-btn.is-selected {
        border-color: #d97706;
        background: #fbbf24;
        color: #09090b;
      }
      .nb-ref-trigger {
        color: #e4e4e7;
      }
      body.light-mode .nb-ref-trigger {
        color: #18181b;
        background: #ffffff;
        border-color: #cbd5e1;
      }
    `;
    document.head.appendChild(style);
  }

  function ensureDrawers() {
    ensureAddonStyles();
    const host = document.getElementById("app-shell");
    if (!host || document.getElementById("study-notebook-drawer")) return;
    const wrap = document.createElement("div");
    wrap.innerHTML =
      shell("study-notebook-drawer", "Study Notebook", "Your notes, verses, and questions") +
      shell("bible-timeline-drawer", "Bible Timeline", "Events, people, journeys, and periods") +
      shell("character-explorer-drawer", "Character Explorer", "People of the biblical story") +
      `
      <div id="character-detail-modal" role="dialog" aria-modal="true" aria-labelledby="character-detail-modal-title" class="hidden absolute inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="selah-anim-in w-full max-w-sm max-h-[85%] rounded-3xl bg-zinc-950 border border-sky-400/35 flex flex-col shadow-2xl overflow-hidden">
          <div id="character-detail-modal-header" class="flex items-start justify-between gap-2 px-4 pt-4 pb-3 border-b border-white/10 shrink-0"></div>
          <div id="character-detail-modal-body" class="flex-1 min-h-0 overflow-y-auto drawer-scroll p-4 space-y-3"></div>
        </div>
      </div>`;
    while (wrap.firstChild) host.appendChild(wrap.firstChild);
    host.addEventListener("click", (event) => {
      const modal = document.getElementById("character-detail-modal");
      if (modal && event.target === modal) {
        closeCharacterModal();
        return;
      }
      const btn = event.target.closest("[data-close]");
      if (!btn) return;
      const targetId = btn.getAttribute("data-close");
      if (targetId === "character-detail-modal") {
        closeCharacterModal();
        return;
      }
      if (targetId === "study-notebook-drawer") flushDraftSave();
      const el = document.getElementById(targetId);
      if (el) el.classList.add("hidden");
      if (targetId === "character-explorer-drawer") closeCharacterModal(true);
      unlockBackgroundScroll();
      if (lastFocusedDrawerTrigger) {
        focusSafe(lastFocusedDrawerTrigger);
        lastFocusedDrawerTrigger = null;
      }
    });
  }

  function openDrawer(id) {
    ensureDrawers();
    lastFocusedDrawerTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (typeof closeAllOverlays === "function") closeAllOverlays(id);
    const el = document.getElementById(id);
    if (el) {
      el.classList.remove("hidden");
      lockBackgroundScroll();
      resetScrollTop(document.getElementById(id + "-body"));
      const closeBtn = el.querySelector("[data-close]");
      if (closeBtn) focusSafe(closeBtn);
    }
  }

  function closeCharacterModal(skipFocusRestore) {
    const modal = document.getElementById("character-detail-modal");
    const body = document.getElementById("character-detail-modal-body");
    if (body) body.scrollTop = 0;
    if (modal) modal.classList.add("hidden");
    characterOpenId = "";
    unlockBackgroundScroll();
    if (!skipFocusRestore && lastFocusedCharacterTrigger) {
      focusSafe(lastFocusedCharacterTrigger);
      lastFocusedCharacterTrigger = null;
    }
  }

  function closeDrawers(skipFocusRestore) {
    flushDraftSave();
    closeCharacterModal(true);
    DRAWER_IDS.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add("hidden");
    });
    unlockBackgroundScroll();
    if (!skipFocusRestore && lastFocusedDrawerTrigger) {
      focusSafe(lastFocusedDrawerTrigger);
      lastFocusedDrawerTrigger = null;
    }
  }

  window.openStudyNotebook = function openStudyNotebook() {
    openDrawer("study-notebook-drawer");
    renderNotebook(true);
  };
  window.openBibleTimeline = function openBibleTimeline() {
    openDrawer("bible-timeline-drawer");
    renderTimeline(true);
  };
  window.openCharacterExplorer = function openCharacterExplorer() {
    openDrawer("character-explorer-drawer");
    renderCharacters(true);
  };
  window.closeStudyAddons = closeDrawers;

  window.openSelahPassage = function openSelahPassage(bookId, chapter) {
    const list = books();
    const id = Number(bookId);
    const book = list.length ? bookById(id) : null;
    if (!list.length || !book || typeof openStudyDrawer !== "function") {
      toast("That passage is not available in the reader right now.");
      return;
    }
    const maxCh = Number(book.chapters) > 0 ? Number(book.chapters) : 1;
    const rawCh = Number(chapter);
    const safeCh = Number.isInteger(rawCh) && rawCh >= 1 ? Math.min(rawCh, maxCh) : 1;
    closeDrawers(true);
    if (typeof closeAllOverlays === "function") closeAllOverlays("study-drawer");
    openStudyDrawer(book.id, "reader");
    setTimeout(() => {
      if (typeof loadChapter === "function") loadChapter(book.id, safeCh);
    }, 80);
  };

  function refLabel(note) {
    const book = note.bookId ? bookById(note.bookId) : null;
    if (!book) return "";
    let label = book.name;
    if (note.chapter) label += " " + note.chapter;
    if (note.verse) label += ":" + note.verse;
    return label;
  }

  function updateFilterPills(container, attr, activeValue) {
    if (!container) return;
    container.querySelectorAll(`[${attr}]`).forEach(btn => {
      const isActive = btn.getAttribute(attr) === activeValue;
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      btn.className = btn.className
        .replace(/bg-amber-400|text-zinc-950|border-amber-300|bg-white\/5|text-zinc-300|border-white\/10/g, "")
        .trim()
        .replace(/\s+/g, " ") + (isActive
          ? " bg-amber-400 text-zinc-950 border-amber-300"
          : " bg-white/5 text-zinc-300 border-white/10");
    });
  }

  function clearPendingDelete() {
    pendingDeleteId = "";
    if (pendingDeleteTimer) {
      clearTimeout(pendingDeleteTimer);
      pendingDeleteTimer = null;
    }
  }

  function renderNotebook(scrollToTop) {
    const body = document.getElementById("study-notebook-drawer-body");
    if (!body) return;
    try {
      const editing = editingId ? notebook().find(n => n.id === editingId) : null;
      const savedDraft = editing ? readDraft(editing.id) : readDraft(null);
      const active = savedDraft || editing || {};
      const selectedBookId = savedDraft
        ? String(savedDraft.bookId || "")
        : (editing && editing.bookId ? String(editing.bookId) : "");
      const bookOptions = books().map(b =>
        `<option value="${b.id}" ${selectedBookId === String(b.id) ? "selected" : ""}>${esc(b.name)}</option>`
      ).join("");
      const syncLine = signedIn()
        ? "Saved with your account and included in cloud sync."
        : "Kept for this visit only. Notes you write after signing in are saved with your account.";
      const booksWarning = !books().length
        ? `<p class="text-[11px] text-amber-200 leading-relaxed">Bible book list is unavailable right now. You can still save notes without a passage reference.</p>`
        : "";
      const draftBadge = savedDraft
        ? `<span class="text-[10px] font-semibold text-amber-300">${editing ? "Unsaved edit restored" : "Draft restored"}</span>`
        : "";

      body.innerHTML = `
        <p class="text-[11px] text-zinc-400 leading-relaxed">${syncLine}</p>
        ${booksWarning}
        <form id="nb-form" class="space-y-2 rounded-2xl bg-zinc-900/80 border border-white/10 p-3" novalidate>
          <div class="flex items-center justify-between gap-2">
            <div class="text-xs font-bold text-white">${editing ? "Edit note" : "New note"}</div>
            ${draftBadge}
          </div>
          <input id="nb-title" maxlength="120" aria-label="Note title" placeholder="Title (optional)" value="${esc(active.title || "")}" class="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white placeholder-zinc-500" />
          <select id="nb-kind" aria-label="Note category" class="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white">
            ${NOTE_KINDS.map(k => `<option value="${k.id}" ${(active.kind || "note") === k.id ? "selected" : ""}>${k.label}</option>`).join("")}
          </select>
          <div class="space-y-2">
            <select id="nb-book" aria-label="Bible book" class="w-full px-2 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white">
              <option value="">No passage</option>${bookOptions}
            </select>
            <div class="grid grid-cols-2 gap-2">
              <input id="nb-chapter" type="hidden" value="${esc(active.chapter != null ? active.chapter : "")}" />
              <input id="nb-verse" type="hidden" value="${esc(active.verse != null ? active.verse : "")}" />
              <button type="button" id="nb-ch-btn" aria-expanded="false" aria-controls="nb-ref-picker" class="nb-ref-trigger w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-left flex items-center justify-between gap-1">
                <span id="nb-ch-label">${active.chapter ? "Ch " + esc(active.chapter) : "Chapter"}</span>
                <span class="text-[10px] text-zinc-400">▾</span>
              </button>
              <button type="button" id="nb-v-btn" aria-expanded="false" aria-controls="nb-ref-picker" class="nb-ref-trigger w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-left flex items-center justify-between gap-1">
                <span id="nb-v-label">${active.verse ? "Verse " + esc(active.verse) : "Verse"}</span>
                <span class="text-[10px] text-zinc-400">▾</span>
              </button>
            </div>
            <div id="nb-ref-picker" class="hidden rounded-xl bg-zinc-950 border border-white/15 p-2.5 space-y-2"></div>
          </div>
          <textarea id="nb-text" required maxlength="4000" rows="4" aria-label="Note content" placeholder="Write a note, observation, question, or reflection..." class="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white placeholder-zinc-500 resize-none">${esc(active.text || "")}</textarea>
          <div class="flex gap-2">
            <button type="submit" id="nb-submit" class="flex-1 py-2 rounded-xl bg-amber-400 text-zinc-950 text-xs font-bold">${editing ? "Update" : "Save note"}</button>
            ${editing ? `<button type="button" id="nb-cancel" class="px-3 py-2 rounded-xl bg-white/10 text-xs text-white">Cancel</button>` : ""}
          </div>
        </form>
        <input id="nb-search" aria-label="Search notes" value="${esc(notebookQuery)}" placeholder="Search notes" class="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white placeholder-zinc-500" />
        <div id="nb-filters" role="group" aria-label="Filter notes by type" class="flex gap-1.5 overflow-x-auto no-scrollbar">
          ${[["all", "All"]].concat(NOTE_KINDS.map(k => [k.id, k.label])).map(([id, label]) =>
            `<button type="button" data-nb-filter="${id}" aria-pressed="${notebookKind === id ? "true" : "false"}" class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${notebookKind === id ? "bg-amber-400 text-zinc-950 border-amber-300" : "bg-white/5 text-zinc-300 border-white/10"}">${label}</button>`
          ).join("")}
        </div>
        <div id="nb-list" class="space-y-3"></div>
      `;

      const form = document.getElementById("nb-form");
      const titleEl = document.getElementById("nb-title");
      const kindEl = document.getElementById("nb-kind");
      const bookEl = document.getElementById("nb-book");
      const chapterEl = document.getElementById("nb-chapter");
      const verseEl = document.getElementById("nb-verse");
      const textEl = document.getElementById("nb-text");
      const submitBtn = document.getElementById("nb-submit");

      function scheduleDraftSave() {
        if (draftSaveTimer) clearTimeout(draftSaveTimer);
        draftSaveTimer = setTimeout(flushDraftSave, 200);
      }

      const chBtn = document.getElementById("nb-ch-btn");
      const vBtn = document.getElementById("nb-v-btn");
      const chLabel = document.getElementById("nb-ch-label");
      const vLabel = document.getElementById("nb-v-label");
      const pickerEl = document.getElementById("nb-ref-picker");
      let activePicker = "";
      let pickerGen = 0;

      function syncRefButtons() {
        const hasBook = Boolean(bookEl && bookEl.value);
        const hasCh = Boolean(chapterEl && chapterEl.value);
        if (chLabel) chLabel.textContent = hasCh ? `Ch ${chapterEl.value}` : "Chapter";
        if (vLabel) vLabel.textContent = (verseEl && verseEl.value) ? `Verse ${verseEl.value}` : "Verse";
        if (chBtn) {
          chBtn.disabled = !hasBook;
          chBtn.style.opacity = hasBook ? "1" : "0.45";
          chBtn.setAttribute("aria-expanded", activePicker === "chapter" ? "true" : "false");
        }
        if (vBtn) {
          vBtn.disabled = !hasBook || !hasCh;
          vBtn.style.opacity = (hasBook && hasCh) ? "1" : "0.45";
          vBtn.setAttribute("aria-expanded", activePicker === "verse" ? "true" : "false");
        }
      }

      function closeRefPicker() {
        activePicker = "";
        pickerGen++;
        if (pickerEl) {
          pickerEl.classList.add("hidden");
          pickerEl.innerHTML = "";
        }
        syncRefButtons();
      }

      function renderNumberGrid(mode, titleText, maxCount, currentVal, hintText) {
        if (!pickerEl) return;
        const selected = Number(currentVal) || 0;
        const showJump = maxCount > 25;
        let buttonsHtml = "";
        for (let i = 1; i <= maxCount; i++) {
          const isSel = i === selected;
          buttonsHtml += `<button type="button" data-ref-pick="${i}" class="nb-ref-num-btn${isSel ? " is-selected" : ""}">${i}</button>`;
        }
        pickerEl.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span class="text-[11px] font-semibold text-zinc-200 truncate">${esc(titleText)}</span>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              ${currentVal ? `<button type="button" data-ref-clear="1" class="text-[10px] font-semibold text-amber-300">Clear</button>` : ""}
              <button type="button" data-ref-close="1" aria-label="Close selector" class="text-[11px] text-zinc-400 px-1">✕</button>
            </div>
          </div>
          ${showJump ? `<input id="nb-ref-jump" inputmode="numeric" aria-label="Jump to ${mode} number" placeholder="Jump to # (1-${maxCount})" class="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-white/15 text-[11px] text-white placeholder-zinc-500" />` : ""}
          ${hintText ? `<p class="text-[10px] text-zinc-400">${esc(hintText)}</p>` : ""}
          <div id="nb-ref-grid" style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;max-height:148px;overflow-y:auto;padding-right:2px;">${buttonsHtml}</div>
        `;
        pickerEl.classList.remove("hidden");

        function applyChoice(num) {
          if (mode === "chapter") {
            const changed = String(num) !== String(chapterEl.value || "");
            chapterEl.value = String(num);
            if (changed) verseEl.value = "";
          } else {
            verseEl.value = String(num);
          }
          scheduleDraftSave();
          closeRefPicker();
        }

        const closeX = pickerEl.querySelector("[data-ref-close]");
        if (closeX) closeX.addEventListener("click", closeRefPicker);

        const clearBtn = pickerEl.querySelector("[data-ref-clear]");
        if (clearBtn) {
          clearBtn.addEventListener("click", () => {
            if (mode === "chapter") {
              chapterEl.value = "";
              verseEl.value = "";
            } else {
              verseEl.value = "";
            }
            scheduleDraftSave();
            closeRefPicker();
          });
        }

        pickerEl.querySelectorAll("[data-ref-pick]").forEach(btn => {
          btn.addEventListener("click", () => {
            applyChoice(Number(btn.getAttribute("data-ref-pick")));
          });
        });

        const jumpInput = document.getElementById("nb-ref-jump");
        if (jumpInput) {
          jumpInput.addEventListener("input", () => {
            const q = jumpInput.value.trim();
            pickerEl.querySelectorAll("[data-ref-pick]").forEach(btn => {
              const val = btn.getAttribute("data-ref-pick");
              btn.style.display = (!q || val.startsWith(q)) ? "" : "none";
            });
          });
          jumpInput.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") {
              ev.preventDefault();
              const num = parsePositiveInt(jumpInput.value);
              if (Number.isInteger(num) && num >= 1 && num <= maxCount) {
                applyChoice(num);
              } else {
                toast(`Enter a number between 1 and ${maxCount}.`);
              }
            }
          });
        }
      }

      if (chBtn) {
        chBtn.addEventListener("click", () => {
          if (!bookEl.value) {
            toast("Select a Bible book first.");
            return;
          }
          if (activePicker === "chapter") {
            closeRefPicker();
            return;
          }
          const book = bookById(bookEl.value);
          const maxCh = book && Number(book.chapters) > 0 ? Number(book.chapters) : 150;
          activePicker = "chapter";
          pickerGen++;
          syncRefButtons();
          renderNumberGrid("chapter", `${book ? book.name : "Book"} · ${maxCh} ch`, maxCh, chapterEl.value, "");
        });
      }

      if (vBtn) {
        vBtn.addEventListener("click", async () => {
          if (!bookEl.value || !chapterEl.value) {
            toast("Select a book and chapter first.");
            return;
          }
          if (activePicker === "verse") {
            closeRefPicker();
            return;
          }
          const book = bookById(bookEl.value);
          const chNum = Number(chapterEl.value);
          activePicker = "verse";
          const gen = ++pickerGen;
          syncRefButtons();
          const cached = cachedVerseCountFor(book, chNum);
          if (cached) {
            renderNumberGrid("verse", `${book ? book.name : "Book"} ${chNum} · ${cached} v`, cached, verseEl.value, "");
            return;
          }
          if (pickerEl) {
            pickerEl.innerHTML = `<p class="text-[11px] text-zinc-300 py-2 text-center">Loading verses for ${esc(book ? book.name : "")} ${chNum}…</p>`;
            pickerEl.classList.remove("hidden");
          }
          const count = await resolveChapterVerseCount(book, chNum);
          if (gen !== pickerGen || activePicker !== "verse") return;
          if (count) {
            renderNumberGrid("verse", `${book ? book.name : "Book"} ${chNum} · ${count} v`, count, verseEl.value, "");
          } else {
            renderNumberGrid("verse", `${book ? book.name : "Book"} ${chNum} · verses`, 200, verseEl.value, "Offline: showing 1-200 fallback.");
          }
        });
      }

      if (bookEl) {
        bookEl.addEventListener("change", () => {
          chapterEl.value = "";
          verseEl.value = "";
          closeRefPicker();
          scheduleDraftSave();
        });
      }

      syncRefButtons();

      [titleEl, kindEl, bookEl, chapterEl, verseEl, textEl].forEach(el => {
        if (!el) return;
        el.addEventListener("input", scheduleDraftSave);
        el.addEventListener("change", scheduleDraftSave);
      });

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (savingNotebook) return;
        const text = textEl.value.trim();
        if (!text) {
          toast("Write a note before saving.");
          focusSafe(textEl);
          return;
        }
        const basicCheck = validateReference(bookEl.value, chapterEl.value, verseEl.value, null);
        if (!basicCheck.ok) {
          toast(basicCheck.error);
          focusSafe(document.getElementById(basicCheck.field));
          return;
        }

        let verifiedVerseCount = null;
        if (basicCheck.book && basicCheck.chapter && basicCheck.verse) {
          savingNotebook = true;
          if (submitBtn) submitBtn.disabled = true;
          try {
            verifiedVerseCount = await resolveChapterVerseCount(basicCheck.book, basicCheck.chapter);
          } finally {
            savingNotebook = false;
            if (submitBtn) submitBtn.disabled = false;
          }
          const exactCheck = validateReference(bookEl.value, chapterEl.value, verseEl.value, verifiedVerseCount);
          if (!exactCheck.ok) {
            toast(exactCheck.error);
            focusSafe(document.getElementById(exactCheck.field));
            return;
          }
        }

        const now = Date.now();
        const savedId = editingId || newId();
        const note = sanitizeNote({
          id: savedId,
          kind: kindEl.value,
          title: titleEl.value,
          text,
          bookId: basicCheck.bookId,
          chapter: basicCheck.chapter,
          verse: basicCheck.verse,
          updatedAt: now
        });
        if (!note) {
          toast("Could not save that note. Please check your text.");
          return;
        }
        clearTombstone(note.id);
        const rest = notebookRaw().filter(n => n && n.id !== note.id);
        state.studyNotebook = [note, ...rest];
        const prevEditId = editingId;
        editingId = null;
        clearPendingDelete();
        clearDraft(prevEditId);
        const saved = persist({ id: note.id, deleted: false, updatedAt: note.updatedAt });
        if (saved) {
          if (signedIn()) {
            toast("Note saved");
          } else {
            toast("Note saved for this visit. Sign in to keep it.");
          }
        } else {
          toast("Could not confirm save to device storage. Your note is kept for this session.");
        }
        renderNotebook(true);
      });

      const cancel = document.getElementById("nb-cancel");
      if (cancel) {
        cancel.addEventListener("click", () => {
          clearDraft(editingId);
          editingId = null;
          clearPendingDelete();
          renderNotebook(true);
        });
      }

      const search = document.getElementById("nb-search");
      search.addEventListener("input", () => {
        notebookQuery = search.value;
        renderNotebookList();
      });

      body.querySelectorAll("[data-nb-filter]").forEach(btn => {
        btn.addEventListener("click", () => {
          notebookKind = btn.getAttribute("data-nb-filter");
          updateFilterPills(document.getElementById("nb-filters"), "data-nb-filter", notebookKind);
          renderNotebookList();
        });
      });

      renderNotebookList();
      if (scrollToTop) resetScrollTop(body);
    } catch (err) {
      body.innerHTML = `<p class="text-xs text-rose-200 leading-relaxed">Study Notebook hit an unexpected issue. Please close and reopen this panel.</p>`;
    }
  }

  function renderNotebookList() {
    const listEl = document.getElementById("nb-list");
    if (!listEl) return;
    const q = notebookQuery.trim().toLowerCase();
    const items = notebook().filter(note => {
      if (notebookKind !== "all" && note.kind !== notebookKind) return false;
      if (!q) return true;
      const blob = [note.title, note.text, refLabel(note), note.kind].join(" ").toLowerCase();
      return blob.includes(q);
    });

    listEl.innerHTML = items.length ? items.map(note => {
      const kindLabel = (NOTE_KINDS.find(k => k.id === note.kind) || NOTE_KINDS[0]).label;
      const ref = refLabel(note);
      const isConfirming = pendingDeleteId === note.id;
      return `
        <article class="rounded-2xl bg-zinc-900/70 border border-white/10 p-3 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-bold uppercase tracking-wider text-amber-300">${esc(kindLabel)}</span>
            ${ref ? `<button type="button" class="text-[11px] font-semibold text-sky-300" data-open-ref="${note.bookId}:${note.chapter || 1}">${esc(ref)}</button>` : ""}
          </div>
          ${note.title ? `<div class="text-xs font-bold text-white">${esc(note.title)}</div>` : ""}
          <p class="text-[12px] text-zinc-200 leading-relaxed whitespace-pre-wrap">${esc(note.text)}</p>
          <div class="flex gap-2 pt-1">
            <button type="button" data-nb-edit="${esc(note.id)}" class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] text-white">Edit</button>
            <button type="button" data-nb-delete="${esc(note.id)}" class="px-2.5 py-1 rounded-lg ${isConfirming ? "bg-rose-500/30 text-rose-100 border border-rose-400/40" : "bg-rose-500/15 text-rose-200"} text-[11px]">${isConfirming ? "Tap again to delete" : "Delete"}</button>
          </div>
        </article>`;
    }).join("") : `<p class="text-xs text-zinc-400 text-center py-4">${q || notebookKind !== "all" ? "No matching notes." : "No notes yet."}</p>`;

    listEl.querySelectorAll("[data-nb-edit]").forEach(btn => {
      btn.addEventListener("click", () => {
        flushDraftSave();
        editingId = btn.getAttribute("data-nb-edit");
        clearPendingDelete();
        renderNotebook(true);
      });
    });

    listEl.querySelectorAll("[data-nb-delete]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-nb-delete");
        if (pendingDeleteId !== id) {
          clearPendingDelete();
          pendingDeleteId = id;
          pendingDeleteTimer = setTimeout(() => {
            pendingDeleteId = "";
            renderNotebookList();
          }, 4000);
          renderNotebookList();
          return;
        }
        clearPendingDelete();
        const deletedAt = Date.now();
        writeTombstone(id, deletedAt);
        clearDraft(id);
        const rest = notebookRaw().filter(n => n && n.id !== id);
        state.studyNotebook = [{ id, deleted: true, updatedAt: deletedAt }, ...rest];
        if (editingId === id) {
          editingId = null;
          renderNotebook(true);
        } else {
          renderNotebookList();
        }
        const saved = persist({ id, deleted: true, updatedAt: deletedAt });
        toast(saved ? "Note deleted" : "Deleted for this session. Could not confirm device storage update.");
      });
    });

    listEl.querySelectorAll("[data-open-ref]").forEach(btn => {
      btn.addEventListener("click", () => {
        const [bookId, chapter] = btn.getAttribute("data-open-ref").split(":");
        window.openSelahPassage(bookId, chapter);
      });
    });
  }

  window.saveSelectedVerseToNotebook = function saveSelectedVerseToNotebook() {
    if (typeof selectedVerseCtx === "undefined" || !selectedVerseCtx) return;
    const ctx = selectedVerseCtx;
    const now = Date.now();
    const note = sanitizeNote({
      id: newId(),
      kind: "verse",
      title: ctx.ref || "",
      text: ctx.text || "",
      bookId: ctx.bookId,
      chapter: ctx.ch,
      verse: ctx.verse,
      updatedAt: now
    });
    if (!note) {
      toast("Could not save that verse.");
      return;
    }
    const existing = notebook().find(n => n.kind === "verse" && n.bookId === note.bookId && n.chapter === note.chapter && n.verse === note.verse && n.text === note.text);
    const savedId = existing ? existing.id : note.id;
    const finalNote = existing ? { ...existing, updatedAt: now } : note;
    clearTombstone(savedId);
    state.studyNotebook = [finalNote, ...notebookRaw().filter(n => n && n.id !== savedId)];
    const saved = persist({ id: savedId, deleted: false, updatedAt: now });
    toast(saved ? "Verse saved to your notebook" : "Verse kept for this session. Could not confirm storage.");
    if (typeof closeVerseActionSheet === "function") closeVerseActionSheet();
  };

  function certaintyLabel(value) {
    if (value === "established") return "Established date";
    if (value === "approximate") return "Approximate date";
    if (value === "debated") return "Debated date";
    return "Undated";
  }

  function normalizeTimelineData(raw) {
    const rawEvents = raw && Array.isArray(raw.events) ? raw.events : [];
    const seen = new Set();
    const events = rawEvents.filter(ev => {
      if (!ev || typeof ev !== "object") return false;
      const id = String(ev.id || "").trim();
      const title = String(ev.title || "").trim();
      if (!id || !title || seen.has(id)) return false;
      seen.add(id);
      return true;
    }).map(ev => ({
      id: String(ev.id).trim(),
      title: String(ev.title).trim(),
      testament: ev.testament === "OT" || ev.testament === "NT" ? ev.testament : "",
      kind: String(ev.kind || "event").trim(),
      dateLabel: String(ev.dateLabel || "").trim(),
      dateCertainty: String(ev.dateCertainty || "").trim(),
      dateNote: String(ev.dateNote || "").trim(),
      period: String(ev.period || "").trim(),
      summary: String(ev.summary || "").trim(),
      people: Array.isArray(ev.people) ? ev.people.map(p => String(p || "").trim()).filter(Boolean) : [],
      refs: sanitizeRefList(ev.refs),
      related: Array.isArray(ev.related) ? ev.related.map(r => String(r || "").trim()).filter(Boolean) : []
    }));
    return { events };
  }

  async function renderTimeline(scrollToTop) {
    const body = document.getElementById("bible-timeline-drawer-body");
    if (!body) return;
    const gen = ++timelineRenderGen;
    try {
      if (!timelineCache) {
        body.innerHTML = `<p class="text-xs text-zinc-300">Loading timeline...</p>`;
        const res = await fetch("bible-timeline.json", { cache: "no-cache" });
        if (!res.ok) throw new Error("missing");
        const data = await res.json();
        if (gen !== timelineRenderGen) return;
        timelineCache = normalizeTimelineData(data);
      }
      if (gen !== timelineRenderGen) return;

      body.innerHTML = `
        <input id="tl-search" aria-label="Search timeline events" value="${esc(timelineQuery)}" placeholder="Search events, people, periods" class="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white placeholder-zinc-500" />
        <div id="tl-filters" role="group" aria-label="Filter timeline" class="flex gap-1.5 overflow-x-auto no-scrollbar">
          ${TIMELINE_FILTERS.map(([id, label]) =>
            `<button type="button" data-tl-filter="${id}" aria-pressed="${timelineFilter === id ? "true" : "false"}" class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${timelineFilter === id ? "bg-amber-400 text-zinc-950 border-amber-300" : "bg-white/5 text-zinc-300 border-white/10"}">${label}</button>`
          ).join("")}
        </div>
        <p class="text-[11px] text-zinc-400">Dates marked approximate or debated are not presented as certain.</p>
        <div id="tl-detail-host"></div>
        <div id="tl-list" class="space-y-3"></div>
      `;

      document.getElementById("tl-search").addEventListener("input", (event) => {
        timelineQuery = event.target.value;
        renderTimelineList(false);
      });
      body.querySelectorAll("[data-tl-filter]").forEach(btn => {
        btn.addEventListener("click", () => {
          timelineFilter = btn.getAttribute("data-tl-filter");
          updateFilterPills(document.getElementById("tl-filters"), "data-tl-filter", timelineFilter);
          renderTimelineList(true);
        });
      });

      renderTimelineList(scrollToTop);
    } catch (e) {
      if (gen !== timelineRenderGen) return;
      timelineCache = null;
      body.innerHTML = `<p class="text-xs text-rose-200 leading-relaxed">Could not load bible-timeline.json. Keep that file in the same folder as this page.</p>`;
    }
  }

  function renderTimelineList(scrollToTop) {
    const body = document.getElementById("bible-timeline-drawer-body");
    const detailHost = document.getElementById("tl-detail-host");
    const listEl = document.getElementById("tl-list");
    if (!detailHost || !listEl || !timelineCache) return;

    const events = timelineCache.events;
    const q = timelineQuery.trim().toLowerCase();
    const visible = events.filter(ev => {
      if (timelineFilter === "OT" || timelineFilter === "NT") {
        if (ev.testament !== timelineFilter) return false;
      } else if (timelineFilter === "person" && ev.kind !== "person") return false;
      else if (timelineFilter === "event" && ev.kind !== "event" && ev.kind !== "journey") return false;
      else if (timelineFilter === "period" && ev.kind !== "period") return false;
      if (!q) return true;
      return [ev.title, ev.summary, ev.period, ev.dateLabel, ...ev.people].join(" ").toLowerCase().includes(q);
    });

    const open = events.find(ev => ev.id === timelineOpenId);
    detailHost.innerHTML = open ? timelineDetail(open, events) : "";
    listEl.innerHTML = visible.map(ev => {
      const isExpanded = timelineOpenId === ev.id;
      return `
        <button type="button" data-tl-open="${esc(ev.id)}" aria-expanded="${isExpanded ? "true" : "false"}" class="w-full text-left rounded-2xl bg-zinc-900/70 border ${isExpanded ? "border-amber-400/40" : "border-white/10"} p-3 space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-white">${esc(ev.title)}</span>
            <span class="text-[10px] text-amber-300 shrink-0">${esc(ev.testament || "")}</span>
          </div>
          ${(ev.dateLabel || ev.period) ? `<div class="text-[11px] text-zinc-400">${esc([ev.dateLabel, ev.period].filter(Boolean).join(" · "))}</div>` : ""}
          ${ev.summary ? `<p class="text-[12px] text-zinc-200 leading-relaxed">${esc(ev.summary)}</p>` : ""}
        </button>`;
    }).join("") || `<p class="text-xs text-zinc-400 text-center py-4">Nothing matches that filter.</p>`;

    listEl.querySelectorAll("[data-tl-open]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-tl-open");
        timelineOpenId = timelineOpenId === id ? "" : id;
        renderTimelineList(true);
      });
    });
    detailHost.querySelectorAll("[data-passage]").forEach(btn => {
      btn.addEventListener("click", () => {
        window.openSelahPassage(btn.getAttribute("data-book"), btn.getAttribute("data-chapter"));
      });
    });
    detailHost.querySelectorAll("[data-related]").forEach(btn => {
      btn.addEventListener("click", () => {
        timelineOpenId = btn.getAttribute("data-related");
        renderTimelineList(true);
      });
    });
    if (scrollToTop) resetScrollTop(body);
  }

  function timelineDetail(ev, events) {
    const related = ev.related.map(id => events.find(item => item.id === id)).filter(Boolean);
    return `
      <section class="rounded-2xl bg-amber-500/10 border border-amber-400/30 p-3 space-y-2">
        <div class="text-[10px] font-bold uppercase tracking-wider text-amber-300">${esc(certaintyLabel(ev.dateCertainty))}</div>
        ${ev.dateNote ? `<p class="text-[12px] text-zinc-100 leading-relaxed">${esc(ev.dateNote)}</p>` : ""}
        ${ev.people.length ? `<p class="text-[11px] text-zinc-300"><span class="font-bold text-white">People:</span> ${esc(ev.people.join(", "))}</p>` : ""}
        ${ev.refs.length ? `
        <div class="flex flex-wrap gap-1.5">
          ${ev.refs.map(ref =>
            `<button type="button" data-passage="1" data-book="${Number(ref.bookId)}" data-chapter="${Number(ref.chapter) || 1}" class="px-2.5 py-1 rounded-lg bg-sky-500/20 border border-sky-400/30 text-[11px] font-semibold text-sky-100">${esc(ref.label)}</button>`
          ).join("")}
        </div>` : ""}
        ${related.length ? `<div class="text-[11px] text-zinc-300">Related: ${related.map(item =>
          `<button type="button" data-related="${esc(item.id)}" class="underline text-amber-200">${esc(item.title)}</button>`
        ).join(", ")}</div>` : ""}
      </section>`;
  }

  function normalizeCharacterData(raw) {
    const rawPeople = raw && Array.isArray(raw.characters) ? raw.characters : [];
    const seen = new Set();
    const characters = rawPeople.filter(p => {
      if (!p || typeof p !== "object") return false;
      const id = String(p.id || "").trim();
      const name = String(p.name || "").trim();
      if (!id || !name || seen.has(id)) return false;
      seen.add(id);
      return true;
    }).map(p => ({
      id: String(p.id).trim(),
      name: String(p.name).trim(),
      testament: p.testament === "OT" || p.testament === "NT" ? p.testament : "",
      role: String(p.role || "").trim(),
      bio: String(p.bio || "").trim() || "Biography not available yet.",
      family: String(p.family || "").trim(),
      events: Array.isArray(p.events) ? p.events.map(item => String(item || "").trim()).filter(Boolean) : [],
      roleInHistory: String(p.roleInHistory || "").trim(),
      lessons: Array.isArray(p.lessons) ? p.lessons.map(item => String(item || "").trim()).filter(Boolean) : [],
      passages: sanitizeRefList(p.passages),
      related: Array.isArray(p.related) ? p.related.map(r => String(r || "").trim()).filter(Boolean) : []
    }));
    return { characters };
  }

  async function renderCharacters(scrollToTop) {
    const body = document.getElementById("character-explorer-drawer-body");
    if (!body) return;
    const gen = ++characterRenderGen;
    try {
      if (!characterCache) {
        body.innerHTML = `<p class="text-xs text-zinc-300">Loading characters...</p>`;
        const res = await fetch("bible-characters.json", { cache: "no-cache" });
        if (!res.ok) throw new Error("missing");
        const data = await res.json();
        if (gen !== characterRenderGen) return;
        characterCache = normalizeCharacterData(data);
      }
      if (gen !== characterRenderGen) return;

      body.innerHTML = `
        <input id="ch-search" aria-label="Search Bible characters" value="${esc(characterQuery)}" placeholder="Search characters" class="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white placeholder-zinc-500" />
        <div id="ch-filters" role="group" aria-label="Filter characters by testament" class="flex gap-1.5">
          ${CHARACTER_FILTERS.map(([id, label]) =>
            `<button type="button" data-ch-filter="${id}" aria-pressed="${characterTestament === id ? "true" : "false"}" class="px-2.5 py-1 rounded-full text-[11px] font-semibold border ${characterTestament === id ? "bg-amber-400 text-zinc-950 border-amber-300" : "bg-white/5 text-zinc-300 border-white/10"}">${label}</button>`
          ).join("")}
        </div>
        <p class="text-[11px] text-zinc-400">Tap any character to open their full profile.</p>
        <div id="ch-list" class="space-y-3"></div>
      `;

      document.getElementById("ch-search").addEventListener("input", (event) => {
        characterQuery = event.target.value;
        renderCharacterList(false);
      });
      body.querySelectorAll("[data-ch-filter]").forEach(btn => {
        btn.addEventListener("click", () => {
          characterTestament = btn.getAttribute("data-ch-filter");
          updateFilterPills(document.getElementById("ch-filters"), "data-ch-filter", characterTestament);
          renderCharacterList(true);
        });
      });

      renderCharacterList(scrollToTop);
    } catch (e) {
      if (gen !== characterRenderGen) return;
      characterCache = null;
      body.innerHTML = `<p class="text-xs text-rose-200 leading-relaxed">Could not load bible-characters.json. Keep that file in the same folder as this page.</p>`;
    }
  }

  function renderCharacterList(scrollToTop) {
    const body = document.getElementById("character-explorer-drawer-body");
    const listEl = document.getElementById("ch-list");
    if (!listEl || !characterCache) return;

    const people = characterCache.characters;
    const q = characterQuery.trim().toLowerCase();
    const visible = people.filter(person => {
      if (characterTestament !== "all" && person.testament !== characterTestament) return false;
      if (!q) return true;
      return [person.name, person.role, person.bio, person.family, person.roleInHistory, ...person.events].join(" ").toLowerCase().includes(q);
    });

    listEl.innerHTML = visible.map(person => `
      <button type="button" data-ch-open="${esc(person.id)}" class="w-full text-left rounded-2xl bg-zinc-900/70 hover:bg-zinc-800 border border-white/10 hover:border-sky-400/40 p-3 space-y-1 transition">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold text-white">${esc(person.name)}</span>
          <span class="text-[10px] font-semibold text-amber-300">${esc(person.testament || "")}</span>
        </div>
        ${person.role ? `<div class="text-[11px] text-sky-200">${esc(person.role)}</div>` : ""}
        <p class="text-[12px] text-zinc-200 leading-relaxed line-clamp-2">${esc(person.bio)}</p>
      </button>
    `).join("") || `<p class="text-xs text-zinc-400 text-center py-4">No character matches.</p>`;

    listEl.querySelectorAll("[data-ch-open]").forEach(btn => {
      btn.addEventListener("click", () => {
        lastFocusedCharacterTrigger = btn;
        const id = btn.getAttribute("data-ch-open");
        const person = people.find(item => item.id === id);
        if (person) openCharacterModal(person, people);
      });
    });

    if (scrollToTop) resetScrollTop(body);
  }

  function openCharacterModal(person, people) {
    ensureDrawers();
    const modal = document.getElementById("character-detail-modal");
    const header = document.getElementById("character-detail-modal-header");
    const body = document.getElementById("character-detail-modal-body");
    if (!modal || !header || !body) return;
    characterOpenId = person.id || "";
    const testamentLabel = person.testament === "OT" ? "Old Testament" : person.testament === "NT" ? "New Testament" : (person.testament || "");
    header.innerHTML = `
      <div class="min-w-0 space-y-1">
        <div class="flex items-center gap-2 flex-wrap">
          <h3 id="character-detail-modal-title" class="text-base font-extrabold text-white">${esc(person.name)}</h3>
          ${testamentLabel ? `<span class="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-[10px] font-bold text-amber-300">${esc(testamentLabel)}</span>` : ""}
        </div>
        ${person.role ? `<p class="text-[11px] font-semibold text-sky-200">${esc(person.role)}</p>` : ""}
      </div>
      <button type="button" data-close="character-detail-modal" class="w-8 h-8 rounded-full text-white shrink-0 selah-addon-close" aria-label="Close ${esc(person.name)}">✕</button>
    `;
    body.innerHTML = characterDetail(person, people);
    body.querySelectorAll("[data-passage]").forEach(btn => {
      btn.addEventListener("click", () => {
        closeCharacterModal(true);
        window.openSelahPassage(btn.getAttribute("data-book"), btn.getAttribute("data-chapter"));
      });
    });
    body.querySelectorAll("[data-ch-related]").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextId = btn.getAttribute("data-ch-related");
        const next = people.find(item => item.id === nextId);
        if (next) openCharacterModal(next, people);
      });
    });
    modal.classList.remove("hidden");
    lockBackgroundScroll();
    resetScrollTop(body);
    const closeBtn = header.querySelector("[data-close]");
    if (closeBtn) focusSafe(closeBtn);
  }

  function characterDetail(person, people) {
    const related = person.related.map(id => people.find(item => item.id === id)).filter(Boolean);
    return `
      <div class="space-y-3">
        <p class="text-[12px] text-zinc-100 leading-relaxed">${esc(person.bio)}</p>
        <div class="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Family</div>
          <p class="text-[12px] text-zinc-100 leading-relaxed">${esc(person.family || "Not stated in the passages listed here.")}</p>
        </div>
        ${person.events.length ? `
        <div class="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Important events</div>
          <ul class="list-disc list-inside text-[12px] text-zinc-100 space-y-1">${person.events.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
        </div>` : ""}
        ${person.roleInHistory ? `
        <div class="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Place in the story</div>
          <p class="text-[12px] text-zinc-100 leading-relaxed">${esc(person.roleInHistory)}</p>
        </div>` : ""}
        ${person.lessons.length ? `
        <div class="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Themes</div>
          <ul class="list-disc list-inside text-[12px] text-zinc-100 space-y-1">${person.lessons.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
        </div>` : ""}
        ${person.passages.length ? `
        <div class="space-y-1.5">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Key passages</div>
          <div class="flex flex-wrap gap-1.5">
            ${person.passages.map(ref =>
              `<button type="button" data-passage="1" data-book="${Number(ref.bookId)}" data-chapter="${Number(ref.chapter) || 1}" class="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-[11px] font-semibold text-sky-100 transition">${esc(ref.label)}</button>`
            ).join("")}
          </div>
        </div>` : `<p class="text-[11px] text-zinc-400">No linked passages listed yet.</p>`}
        ${related.length ? `
        <div class="space-y-1.5 pt-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Related characters</div>
          <div class="flex flex-wrap gap-1.5">
            ${related.map(item =>
              `<button type="button" data-ch-related="${esc(item.id)}" class="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-semibold text-sky-200 transition">${esc(item.name)}</button>`
            ).join("")}
          </div>
        </div>` : ""}
      </div>`;
  }

  document.addEventListener("keydown", (event) => {
    const overlay = activeOverlay();
    if (!overlay) return;

    if (event.key === "Escape") {
      const target = event.target;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (overlay.id === "character-detail-modal") {
        closeCharacterModal();
        return;
      }
      closeDrawers();
      return;
    }

    if (event.key === "Tab") {
      const items = getFocusable(overlay);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) {
        event.preventDefault();
        focusSafe(last);
      } else if (!event.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) {
        event.preventDefault();
        focusSafe(first);
      }
    }
  });

  function syncNotebookFromStorage() {
    if (!signedIn()) return false;
    try {
      const raw = window.localStorage.getItem(STATE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.studyNotebook)) return false;
      if (parsed.ownerUid && parsed.ownerUid !== currentUid()) return false;
      const prevSig = JSON.stringify(notebookRaw());
      const merged = window.mergeSelahNotebook(parsed.studyNotebook, notebookRaw());
      if (JSON.stringify(merged) !== prevSig) {
        state.studyNotebook = merged;
        const listEl = document.getElementById("nb-list");
        const drawer = document.getElementById("study-notebook-drawer");
        if (listEl && drawer && !drawer.classList.contains("hidden")) {
          renderNotebookList();
        }
        return true;
      }
    } catch (err) {}
    return false;
  }

  window.refreshSelahNotebookList = function refreshSelahNotebookList() {
    const listEl = document.getElementById("nb-list");
    if (listEl) renderNotebookList();
  };

  window.addEventListener("storage", (event) => {
    if (event && event.key === STATE_KEY) syncNotebookFromStorage();
  });
  window.addEventListener("focus", syncNotebookFromStorage);
  window.addEventListener("pagehide", flushDraftSave);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushDraftSave();
    } else if (document.visibilityState === "visible") {
      syncNotebookFromStorage();
    }
  });
})();