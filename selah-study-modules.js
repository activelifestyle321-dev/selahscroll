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

  function books() {
    return (typeof BIBLE_BOOKS !== "undefined" && Array.isArray(BIBLE_BOOKS)) ? BIBLE_BOOKS : [];
  }

  function bookById(id) {
    return books().find(b => b.id === Number(id)) || null;
  }

  function notebook() {
    if (!state.studyNotebook || !Array.isArray(state.studyNotebook)) state.studyNotebook = [];
    return state.studyNotebook;
  }

  function signedIn() {
    return typeof firebaseUser !== "undefined" && firebaseUser && firebaseUser.uid;
  }

  function persist() {
    if (typeof saveState === "function") saveState();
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
    return Array.from(map.values())
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 200);
  };

  function sanitizeNote(raw) {
    if (!raw || typeof raw !== "object") return null;
    const kind = NOTE_KINDS.some(k => k.id === raw.kind) ? raw.kind : "note";
    const text = String(raw.text || "").trim().slice(0, 4000);
    if (!text) return null;
    const bookId = Number(raw.bookId);
    const chapter = Number(raw.chapter);
    const verse = Number(raw.verse);
    return {
      id: String(raw.id || newId()),
      kind,
      title: String(raw.title || "").trim().slice(0, 120),
      text,
      bookId: bookId >= 1 && bookId <= 66 ? bookId : null,
      chapter: chapter >= 1 && chapter <= 200 ? chapter : null,
      verse: verse >= 1 && verse <= 200 ? verse : null,
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now()
    };
  }

  function newId() {
    return "nb_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function shell(id, title, subtitle) {
    return `
      <div id="${id}" class="hidden absolute inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center">
        <div class="selah-anim-in w-full sm:w-[390px] h-[92%] sm:h-[86%] sm:rounded-3xl bg-zinc-950 border border-white/15 flex flex-col shadow-2xl overflow-hidden">
          <div class="flex items-center justify-between gap-2 px-4 pt-4 pb-3 border-b border-white/10">
            <div class="min-w-0">
              <h2 class="text-base font-extrabold text-white truncate">${title}</h2>
              <p class="text-[11px] text-zinc-400">${subtitle}</p>
            </div>
            <button type="button" class="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 shrink-0" data-close="${id}" aria-label="Close">✕</button>
          </div>
          <div id="${id}-body" class="flex-1 min-h-0 overflow-y-auto drawer-scroll p-3.5 space-y-3"></div>
        </div>
      </div>`;
  }

  function ensureDrawers() {
    const host = document.getElementById("app-shell");
    if (!host || document.getElementById("study-notebook-drawer")) return;
    const wrap = document.createElement("div");
    wrap.innerHTML =
      shell("study-notebook-drawer", "Study Notebook", "Your notes, verses, and questions") +
      shell("bible-timeline-drawer", "Bible Timeline", "Events, people, journeys, and periods") +
      shell("character-explorer-drawer", "Character Explorer", "People of the biblical story") +
      `
      <div id="character-detail-modal" class="hidden absolute inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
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
      const el = document.getElementById(targetId);
      if (el) el.classList.add("hidden");
      if (targetId === "character-explorer-drawer") closeCharacterModal();
    });
  }

  function openDrawer(id) {
    ensureDrawers();
    if (typeof closeAllOverlays === "function") closeAllOverlays(id);
    const el = document.getElementById(id);
    if (el) el.classList.remove("hidden");
  }

  function closeCharacterModal() {
    const modal = document.getElementById("character-detail-modal");
    if (modal) modal.classList.add("hidden");
    characterOpenId = "";
  }

  function closeDrawers() {
    closeCharacterModal();
    ["study-notebook-drawer", "bible-timeline-drawer", "character-explorer-drawer"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add("hidden");
    });
  }

  window.openStudyNotebook = function openStudyNotebook() {
    openDrawer("study-notebook-drawer");
    renderNotebook();
  };
  window.openBibleTimeline = function openBibleTimeline() {
    openDrawer("bible-timeline-drawer");
    renderTimeline();
  };
  window.openCharacterExplorer = function openCharacterExplorer() {
    openDrawer("character-explorer-drawer");
    renderCharacters();
  };
  window.closeStudyAddons = closeDrawers;

  window.openSelahPassage = function openSelahPassage(bookId, chapter) {
    const id = Number(bookId);
    const ch = Number(chapter) || 1;
    const book = bookById(id);
    if (!book || typeof openStudyDrawer !== "function") {
      toast("That passage is not available in the reader.");
      return;
    }
    closeDrawers();
    if (typeof closeAllOverlays === "function") closeAllOverlays("study-drawer");
    openStudyDrawer(book.id, "reader");
    setTimeout(() => {
      if (typeof loadChapter === "function") loadChapter(book.id, Math.min(ch, book.chapters || ch));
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

  let editingId = null;

  function renderNotebook() {
    const body = document.getElementById("study-notebook-drawer-body");
    if (!body) return;
    const q = (body.dataset.query || "").toLowerCase();
    const kind = body.dataset.kind || "all";
    const items = notebook().filter(note => {
      if (kind !== "all" && note.kind !== kind) return false;
      if (!q) return true;
      const blob = [note.title, note.text, refLabel(note), note.kind].join(" ").toLowerCase();
      return blob.includes(q);
    });
    const editing = editingId ? notebook().find(n => n.id === editingId) : null;
    const bookOptions = books().map(b =>
      `<option value="${b.id}" ${editing && editing.bookId === b.id ? "selected" : ""}>${esc(b.name)}</option>`
    ).join("");
    const syncLine = signedIn()
      ? "Saved with your account and included in cloud sync."
      : "Kept for this visit only. Notes you write after signing in are saved with your account.";
    body.innerHTML = `
      <p class="text-[11px] text-zinc-400 leading-relaxed">${syncLine}</p>
      <form id="nb-form" class="space-y-2 rounded-2xl bg-zinc-900/80 border border-white/10 p-3">
        <div class="text-xs font-bold text-white">${editing ? "Edit note" : "New note"}</div>
        <input id="nb-title" maxlength="120" placeholder="Title (optional)" value="${esc(editing ? editing.title : "")}" class="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white placeholder-zinc-500" />
        <select id="nb-kind" class="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white">
          ${NOTE_KINDS.map(k => `<option value="${k.id}" ${editing && editing.kind === k.id ? "selected" : ""}>${k.label}</option>`).join("")}
        </select>
        <div class="grid grid-cols-3 gap-2">
          <select id="nb-book" class="col-span-3 px-2 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white">
            <option value="">No passage</option>${bookOptions}
          </select>
          <input id="nb-chapter" inputmode="numeric" placeholder="Ch" value="${editing && editing.chapter ? editing.chapter : ""}" class="px-2 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white" />
          <input id="nb-verse" inputmode="numeric" placeholder="Verse" value="${editing && editing.verse ? editing.verse : ""}" class="px-2 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white" />
        </div>
        <textarea id="nb-text" required maxlength="4000" rows="4" placeholder="Write a note, observation, question, or reflection..." class="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-white placeholder-zinc-500 resize-none">${esc(editing ? editing.text : "")}</textarea>
        <div class="flex gap-2">
          <button type="submit" class="flex-1 py-2 rounded-xl bg-amber-400 text-zinc-950 text-xs font-bold">${editing ? "Update" : "Save note"}</button>
          ${editing ? `<button type="button" id="nb-cancel" class="px-3 py-2 rounded-xl bg-white/10 text-xs text-white">Cancel</button>` : ""}
        </div>
      </form>
      <input id="nb-search" value="${esc(body.dataset.query || "")}" placeholder="Search notes" class="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white placeholder-zinc-500" />
      <div class="flex gap-1.5 overflow-x-auto no-scrollbar">
        ${[["all", "All"]].concat(NOTE_KINDS.map(k => [k.id, k.label])).map(([id, label]) =>
          `<button type="button" data-nb-filter="${id}" class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${kind === id ? "bg-amber-400 text-zinc-950 border-amber-300" : "bg-white/5 text-zinc-300 border-white/10"}">${label}</button>`
        ).join("")}
      </div>
      ${items.length ? items.map(note => {
        const kindLabel = (NOTE_KINDS.find(k => k.id === note.kind) || NOTE_KINDS[0]).label;
        const ref = refLabel(note);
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
              <button type="button" data-nb-delete="${esc(note.id)}" class="px-2.5 py-1 rounded-lg bg-rose-500/15 text-[11px] text-rose-200">Delete</button>
            </div>
          </article>`;
      }).join("") : `<p class="text-xs text-zinc-400 text-center py-4">No notes yet.</p>`}
    `;
    const form = document.getElementById("nb-form");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = document.getElementById("nb-text").value.trim();
      if (!text) return;
      const note = sanitizeNote({
        id: editingId || newId(),
        kind: document.getElementById("nb-kind").value,
        title: document.getElementById("nb-title").value,
        text,
        bookId: document.getElementById("nb-book").value,
        chapter: document.getElementById("nb-chapter").value,
        verse: document.getElementById("nb-verse").value,
        updatedAt: Date.now()
      });
      if (!note) return;
      const rest = notebook().filter(n => n.id !== note.id);
      state.studyNotebook = [note, ...rest].slice(0, 200);
      editingId = null;
      persist();
      toast(signedIn() ? "Note saved" : "Note saved for this visit. Sign in to keep it.");
      renderNotebook();
    });
    const cancel = document.getElementById("nb-cancel");
    if (cancel) cancel.addEventListener("click", () => { editingId = null; renderNotebook(); });
    const search = document.getElementById("nb-search");
    search.addEventListener("input", () => {
      body.dataset.query = search.value;
      renderNotebook();
      const again = document.getElementById("nb-search");
      if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
    });
    body.querySelectorAll("[data-nb-filter]").forEach(btn => {
      btn.addEventListener("click", () => {
        body.dataset.kind = btn.getAttribute("data-nb-filter");
        renderNotebook();
      });
    });
    body.querySelectorAll("[data-nb-edit]").forEach(btn => {
      btn.addEventListener("click", () => {
        editingId = btn.getAttribute("data-nb-edit");
        renderNotebook();
      });
    });
    body.querySelectorAll("[data-nb-delete]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-nb-delete");
        state.studyNotebook = notebook().filter(n => n.id !== id);
        if (editingId === id) editingId = null;
        persist();
        toast("Note deleted");
        renderNotebook();
      });
    });
    body.querySelectorAll("[data-open-ref]").forEach(btn => {
      btn.addEventListener("click", () => {
        const [bookId, chapter] = btn.getAttribute("data-open-ref").split(":");
        window.openSelahPassage(bookId, chapter);
      });
    });
  }

  window.saveSelectedVerseToNotebook = function saveSelectedVerseToNotebook() {
    if (typeof selectedVerseCtx === "undefined" || !selectedVerseCtx) return;
    const ctx = selectedVerseCtx;
    const note = sanitizeNote({
      id: newId(),
      kind: "verse",
      title: ctx.ref || "",
      text: ctx.text || "",
      bookId: ctx.bookId,
      chapter: ctx.ch,
      verse: ctx.verse,
      updatedAt: Date.now()
    });
    if (!note) return;
    state.studyNotebook = [note, ...notebook().filter(n => !(n.kind === "verse" && n.bookId === note.bookId && n.chapter === note.chapter && n.verse === note.verse && n.text === note.text))].slice(0, 200);
    persist();
    toast("Verse saved to your notebook");
    if (typeof closeVerseActionSheet === "function") closeVerseActionSheet();
  };

  let timelineCache = null;
  let timelineFilter = "all";
  let timelineQuery = "";
  let timelineOpenId = "";
  let timelineRenderGen = 0;

  const TIMELINE_FILTERS = [
    ["all", "All"],
    ["OT", "Old Testament"],
    ["NT", "New Testament"],
    ["person", "People"],
    ["event", "Major events"],
    ["period", "Periods"]
  ];

  function certaintyLabel(value) {
    if (value === "established") return "Established date";
    if (value === "approximate") return "Approximate date";
    if (value === "debated") return "Debated date";
    return "Undated";
  }

  async function renderTimeline() {
    const body = document.getElementById("bible-timeline-drawer-body");
    if (!body) return;
    const gen = ++timelineRenderGen;
    if (!timelineCache) {
      body.innerHTML = `<p class="text-xs text-zinc-300">Loading timeline...</p>`;
      try {
        const res = await fetch("bible-timeline.json", { cache: "force-cache" });
        if (!res.ok) throw new Error("missing");
        const data = await res.json();
        if (gen !== timelineRenderGen) return;
        timelineCache = data;
      } catch (e) {
        if (gen !== timelineRenderGen) return;
        body.innerHTML = `<p class="text-xs text-rose-200 leading-relaxed">Could not load bible-timeline.json. Keep that file in the same folder as this page.</p>`;
        return;
      }
    }
    if (gen !== timelineRenderGen) return;
    const events = Array.isArray(timelineCache.events) ? timelineCache.events : [];
    const q = timelineQuery.toLowerCase();
    const visible = events.filter(ev => {
      if (timelineFilter === "OT" || timelineFilter === "NT") {
        if (ev.testament !== timelineFilter) return false;
      } else if (timelineFilter === "person" && ev.kind !== "person") return false;
      else if (timelineFilter === "event" && ev.kind !== "event" && ev.kind !== "journey") return false;
      else if (timelineFilter === "period" && ev.kind !== "period") return false;
      if (!q) return true;
      return [ev.title, ev.summary, ev.period, ev.dateLabel, ...(ev.people || [])].join(" ").toLowerCase().includes(q);
    });
    const open = events.find(ev => ev.id === timelineOpenId);
    body.innerHTML = `
      <input id="tl-search" value="${esc(timelineQuery)}" placeholder="Search events, people, periods" class="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white placeholder-zinc-500" />
      <div class="flex gap-1.5 overflow-x-auto no-scrollbar">
        ${TIMELINE_FILTERS.map(([id, label]) =>
          `<button type="button" data-tl-filter="${id}" class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${timelineFilter === id ? "bg-amber-400 text-zinc-950 border-amber-300" : "bg-white/5 text-zinc-300 border-white/10"}">${label}</button>`
        ).join("")}
      </div>
      <p class="text-[11px] text-zinc-400">Dates marked approximate or debated are not presented as certain.</p>
      ${open ? timelineDetail(open, events) : ""}
      ${visible.map(ev => `
        <button type="button" data-tl-open="${esc(ev.id)}" class="w-full text-left rounded-2xl bg-zinc-900/70 border border-white/10 p-3 space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-white">${esc(ev.title)}</span>
            <span class="text-[10px] text-amber-300 shrink-0">${esc(ev.testament || "")}</span>
          </div>
          <div class="text-[11px] text-zinc-400">${esc(ev.dateLabel || "")} · ${esc(ev.period || "")}</div>
          <p class="text-[12px] text-zinc-200 leading-relaxed">${esc(ev.summary || "")}</p>
        </button>
      `).join("") || `<p class="text-xs text-zinc-400 text-center py-4">Nothing matches that filter.</p>`}
    `;
    document.getElementById("tl-search").addEventListener("input", (event) => {
      timelineQuery = event.target.value;
      const caret = event.target.selectionStart;
      renderTimeline().then(() => focusField("tl-search", caret));
    });
    body.querySelectorAll("[data-tl-filter]").forEach(btn => {
      btn.addEventListener("click", () => {
        timelineFilter = btn.getAttribute("data-tl-filter");
        renderTimeline();
      });
    });
    body.querySelectorAll("[data-tl-open]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-tl-open");
        timelineOpenId = timelineOpenId === id ? "" : id;
        renderTimeline();
      });
    });
    body.querySelectorAll("[data-passage]").forEach(btn => {
      btn.addEventListener("click", () => {
        window.openSelahPassage(btn.getAttribute("data-book"), btn.getAttribute("data-chapter"));
      });
    });
    body.querySelectorAll("[data-related]").forEach(btn => {
      btn.addEventListener("click", () => {
        timelineOpenId = btn.getAttribute("data-related");
        renderTimeline();
      });
    });
  }

  function timelineDetail(ev, events) {
    const related = (ev.related || []).map(id => events.find(item => item.id === id)).filter(Boolean);
    return `
      <section class="rounded-2xl bg-amber-500/10 border border-amber-400/30 p-3 space-y-2">
        <div class="text-[10px] font-bold uppercase tracking-wider text-amber-300">${esc(certaintyLabel(ev.dateCertainty))}</div>
        <p class="text-[12px] text-zinc-100 leading-relaxed">${esc(ev.dateNote || "")}</p>
        ${(ev.people || []).length ? `<p class="text-[11px] text-zinc-300"><span class="font-bold text-white">People:</span> ${esc(ev.people.join(", "))}</p>` : ""}
        <div class="flex flex-wrap gap-1.5">
          ${(ev.refs || []).map(ref =>
            `<button type="button" data-passage="1" data-book="${Number(ref.bookId)}" data-chapter="${Number(ref.chapter) || 1}" class="px-2.5 py-1 rounded-lg bg-sky-500/20 border border-sky-400/30 text-[11px] font-semibold text-sky-100">${esc(ref.label)}</button>`
          ).join("")}
        </div>
        ${related.length ? `<div class="text-[11px] text-zinc-300">Related: ${related.map(item =>
          `<button type="button" data-related="${esc(item.id)}" class="underline text-amber-200">${esc(item.title)}</button>`
        ).join(", ")}</div>` : ""}
      </section>`;
  }

  let characterCache = null;
  let characterQuery = "";
  let characterTestament = "all";
  let characterOpenId = "";
  let characterRenderGen = 0;

  function focusField(id, caret) {
    const field = document.getElementById(id);
    if (!field) return;
    field.focus();
    if (typeof caret === "number" && typeof field.setSelectionRange === "function") {
      const end = field.value.length;
      const pos = Math.min(caret, end);
      field.setSelectionRange(pos, pos);
    }
  }

  async function renderCharacters() {
    const body = document.getElementById("character-explorer-drawer-body");
    if (!body) return;
    const gen = ++characterRenderGen;
    if (!characterCache) {
      body.innerHTML = `<p class="text-xs text-zinc-300">Loading characters...</p>`;
      try {
        const res = await fetch("bible-characters.json", { cache: "force-cache" });
        if (!res.ok) throw new Error("missing");
        const data = await res.json();
        if (gen !== characterRenderGen) return;
        characterCache = data;
      } catch (e) {
        if (gen !== characterRenderGen) return;
        body.innerHTML = `<p class="text-xs text-rose-200 leading-relaxed">Could not load bible-characters.json. Keep that file in the same folder as this page.</p>`;
        return;
      }
    }
    if (gen !== characterRenderGen) return;
    const people = Array.isArray(characterCache.characters) ? characterCache.characters : [];
    const q = characterQuery.toLowerCase();
    const visible = people.filter(person => {
      if (characterTestament !== "all" && person.testament !== characterTestament) return false;
      if (!q) return true;
      return [person.name, person.role, person.bio, person.family].join(" ").toLowerCase().includes(q);
    });
    body.innerHTML = `
      <input id="ch-search" value="${esc(characterQuery)}" placeholder="Search characters" class="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white placeholder-zinc-500" />
      <div class="flex gap-1.5">
        ${[["all", "All"], ["OT", "Old Testament"], ["NT", "New Testament"]].map(([id, label]) =>
          `<button type="button" data-ch-filter="${id}" class="px-2.5 py-1 rounded-full text-[11px] font-semibold border ${characterTestament === id ? "bg-amber-400 text-zinc-950 border-amber-300" : "bg-white/5 text-zinc-300 border-white/10"}">${label}</button>`
        ).join("")}
      </div>
      <p class="text-[11px] text-zinc-400">Tap any character to open their full profile.</p>
      ${visible.map(person => `
        <button type="button" data-ch-open="${esc(person.id)}" class="w-full text-left rounded-2xl bg-zinc-900/70 hover:bg-zinc-800 border border-white/10 hover:border-sky-400/40 p-3 space-y-1 transition">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-white">${esc(person.name)}</span>
            <span class="text-[10px] font-semibold text-amber-300">${esc(person.testament || "")}</span>
          </div>
          <div class="text-[11px] text-sky-200">${esc(person.role || "")}</div>
          <p class="text-[12px] text-zinc-200 leading-relaxed line-clamp-2">${esc(person.bio || "")}</p>
        </button>
      `).join("") || `<p class="text-xs text-zinc-400 text-center py-4">No character matches.</p>`}
    `;
    document.getElementById("ch-search").addEventListener("input", (event) => {
      characterQuery = event.target.value;
      const caret = event.target.selectionStart;
      renderCharacters().then(() => focusField("ch-search", caret));
    });
    body.querySelectorAll("[data-ch-filter]").forEach(btn => {
      btn.addEventListener("click", () => {
        characterTestament = btn.getAttribute("data-ch-filter");
        renderCharacters();
      });
    });
    body.querySelectorAll("[data-ch-open]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-ch-open");
        const person = people.find(item => item.id === id);
        if (person) openCharacterModal(person, people);
      });
    });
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
          <h3 class="text-base font-extrabold text-white">${esc(person.name)}</h3>
          ${testamentLabel ? `<span class="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-[10px] font-bold text-amber-300">${esc(testamentLabel)}</span>` : ""}
        </div>
        ${person.role ? `<p class="text-[11px] font-semibold text-sky-200">${esc(person.role)}</p>` : ""}
      </div>
      <button type="button" data-close="character-detail-modal" class="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white shrink-0" aria-label="Close">✕</button>
    `;
    body.innerHTML = characterDetail(person, people);
    body.scrollTop = 0;
    body.querySelectorAll("[data-passage]").forEach(btn => {
      btn.addEventListener("click", () => {
        closeCharacterModal();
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
  }

  function characterDetail(person, people) {
    const related = (person.related || []).map(id => people.find(item => item.id === id)).filter(Boolean);
    return `
      <div class="space-y-3">
        ${person.bio ? `<p class="text-[12px] text-zinc-100 leading-relaxed">${esc(person.bio)}</p>` : ""}
        <div class="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Family</div>
          <p class="text-[12px] text-zinc-100 leading-relaxed">${esc(person.family || "Not stated in the passages listed here.")}</p>
        </div>
        ${(person.events || []).length ? `
        <div class="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Important events</div>
          <ul class="list-disc list-inside text-[12px] text-zinc-100 space-y-1">${person.events.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
        </div>` : ""}
        ${person.roleInHistory ? `
        <div class="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Place in the story</div>
          <p class="text-[12px] text-zinc-100 leading-relaxed">${esc(person.roleInHistory)}</p>
        </div>` : ""}
        ${(person.lessons || []).length ? `
        <div class="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Themes</div>
          <ul class="list-disc list-inside text-[12px] text-zinc-100 space-y-1">${person.lessons.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
        </div>` : ""}
        ${(person.passages || []).length ? `
        <div class="space-y-1.5">
          <div class="text-[10px] font-bold uppercase tracking-wider text-sky-200">Key passages</div>
          <div class="flex flex-wrap gap-1.5">
            ${person.passages.map(ref =>
              `<button type="button" data-passage="1" data-book="${Number(ref.bookId)}" data-chapter="${Number(ref.chapter) || 1}" class="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-[11px] font-semibold text-sky-100 transition">${esc(ref.label)}</button>`
            ).join("")}
          </div>
        </div>` : ""}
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
    if (event.key !== "Escape") return;
    const target = event.target;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
    const modal = document.getElementById("character-detail-modal");
    if (modal && !modal.classList.contains("hidden")) {
      closeCharacterModal();
      return;
    }
    closeDrawers();
  });
})();
