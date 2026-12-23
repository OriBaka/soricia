// 🔍 Tìm kiếm toàn trang (bài hát + anime) và thanh điều hướng gọn cho điện thoại.
// Dùng được ở mọi trang: lấy dữ liệu sống từ app.js nếu có, không thì dùng window.SITE_DATA.
(function () {
  "use strict";

  const MAX_SONGS = 8;
  const MAX_ANIME = 6;
  let overlay = null;
  let input = null;
  let results = null;
  let activeIndex = 0;
  let rows = [];
  let lastFocus = null;

  const fold = (value) => String(value == null ? "" : value)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();

  const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);

  const slug = (value) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  function source() {
    try {
      if (typeof window.SORICIA_SEARCH_SOURCE === "function") {
        const live = window.SORICIA_SEARCH_SOURCE();
        if (live && (Array.isArray(live.songs) || Array.isArray(live.anime))) return live;
      }
    } catch (e) { /* rơi về dữ liệu tĩnh */ }
    return window.SITE_DATA || { songs: [], anime: [] };
  }

  function genresOf(item) {
    const raw = Array.isArray(item.genre) ? item.genre : String(item.genre || "").split(/[,;|]+|\s+\/\s+/);
    return raw.map((g) => String(g).trim()).filter(Boolean);
  }

  function songHref(item) {
    const genre = genresOf(item)[0];
    return "index.html" + (genre ? "?genre=" + encodeURIComponent(genre) : "")
      + "#item=song:" + encodeURIComponent(slug(item.title));
  }

  function animeHref(item) {
    return "anime.html#item=anime:" + encodeURIComponent(slug(item.title));
  }

  function buildRows(query) {
    const data = source();
    const songs = Array.isArray(data.songs) ? data.songs : [];
    const anime = Array.isArray(data.anime) ? data.anime : [];
    const q = fold(query).trim();
    const out = [];
    if (!q) {
      // Chưa gõ gì: gợi ý vài mục điểm cao để bấm cho nhanh.
      [...songs].sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0)).slice(0, 4).forEach((item) => {
        out.push({ kind: "song", item, href: songHref(item) });
      });
      [...anime].sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0)).slice(0, 2).forEach((item) => {
        out.push({ kind: "anime", item, href: animeHref(item) });
      });
      return out;
    }
    const matches = (item) => fold([item.title, item.artist, item.alt, item.genre, item.note].filter(Boolean).join(" ")).includes(q);
    const starts = (item) => fold(item.title).startsWith(q);
    songs.filter(matches)
      .sort((a, b) => (starts(b) - starts(a)) || ((Number(b.score) || 0) - (Number(a.score) || 0)))
      .slice(0, MAX_SONGS)
      .forEach((item) => out.push({ kind: "song", item, href: songHref(item) }));
    anime.filter(matches)
      .sort((a, b) => (starts(b) - starts(a)) || ((Number(b.score) || 0) - (Number(a.score) || 0)))
      .slice(0, MAX_ANIME)
      .forEach((item) => out.push({ kind: "anime", item, href: animeHref(item) }));
    return out;
  }

  function renderRows(query) {
    rows = buildRows(query);
    if (!rows.length) {
      results.innerHTML = `<p class="gs-empty">Không tìm thấy mục nào khớp “${esc(query)}”. Thử tên khác hoặc bỏ dấu nhé.</p>`;
      activeIndex = 0;
      return;
    }
    const groupTitle = (kind) => (kind === "song" ? "🎵 Bài hát" : "🎬 Anime");
    let lastKind = "";
    results.innerHTML = rows.map((row, i) => {
      const head = row.kind !== lastKind ? `<p class="gs-group">${groupTitle(row.kind)}</p>` : "";
      lastKind = row.kind;
      const item = row.item;
      const sub = row.kind === "song"
        ? [item.artist, genresOf(item)[0]].filter(Boolean).join(" · ")
        : [item.alt, genresOf(item)[0]].filter(Boolean).join(" · ");
      const score = item.score != null ? `<span class="gs-score">${esc(String(item.score).replace(".", ","))}</span>` : "";
      return `${head}
        <a class="gs-row" href="${esc(row.href)}" data-gs-row="${i}" role="option" aria-selected="${i === activeIndex}">
          <span class="gs-ico" aria-hidden="true">${row.kind === "song" ? "🎵" : "🎬"}</span>
          <span class="gs-text"><b>${esc(item.title)}</b><small>${esc(sub)}</small></span>
          ${score}
          <span class="gs-go" aria-hidden="true">↵</span>
        </a>`;
    }).join("");
    activeIndex = Math.min(activeIndex, rows.length - 1);
    highlight();
  }

  function highlight() {
    if (!results) return;
    results.querySelectorAll("[data-gs-row]").forEach((el) => {
      const on = Number(el.dataset.gsRow) === activeIndex;
      el.classList.toggle("is-active", on);
      el.setAttribute("aria-selected", String(on));
    });
    const target = results.querySelector('[data-gs-row="' + activeIndex + '"]');
    if (target && target.scrollIntoView) target.scrollIntoView({ block: "nearest" });
  }

  // Không mở chồng lên hộp thoại đang mở (tài khoản, bình luận, chia sẻ…).
  function blocked() {
    return !!document.querySelector(".modal:not([hidden]), .egg-overlay:not([hidden]), .share-card-overlay:not([hidden])");
  }

  function open() {
    if (blocked()) return;
    const box = build();
    if (!overlay.hidden) { if (input) input.focus(); return; }
    lastFocus = document.activeElement;
    box.hidden = false;
    document.body.classList.add("gs-open");
    activeIndex = 0;
    if (input) {
      input.value = "";
      renderRows("");
      input.focus();
      window.setTimeout(() => { if (!overlay.hidden && document.activeElement !== input) input.focus(); }, 40);
    }
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.body.classList.remove("gs-open");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function go() {
    const row = rows[activeIndex];
    if (!row) return;
    close();
    const current = window.location.pathname.split("/").pop() || "index.html";
    const targetPage = row.href.split(/[?#]/)[0];
    const hash = row.href.split("#")[1] || "";
    if (targetPage === current || (current === "" && targetPage === "index.html")) {
      window.location.hash = "#" + hash;
      return;
    }
    window.location.href = row.href;
  }

  function build() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.className = "gs-overlay";
    overlay.id = "gs-overlay";
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="gs-backdrop" data-gs-close="1"></div>
      <div class="gs-panel" role="dialog" aria-modal="true" aria-label="Tìm kiếm Soricia">
        <div class="gs-field">
          <span class="gs-icon" aria-hidden="true">🔍</span>
          <input id="gs-input" type="search" placeholder="Tìm bài hát, anime, nghệ sĩ…" autocomplete="off" spellcheck="false" aria-label="Tìm bài hát, anime, nghệ sĩ">
          <button type="button" class="gs-esc" data-gs-close="1" aria-label="Đóng tìm kiếm">Esc</button>
        </div>
        <div class="gs-results" id="gs-results" role="listbox" aria-label="Kết quả tìm kiếm"></div>
        <p class="gs-foot"><kbd>/</kbd> mở · <kbd>↑</kbd><kbd>↓</kbd> chọn · <kbd>Enter</kbd> mở · <kbd>Esc</kbd> đóng</p>
      </div>`;
    document.body.appendChild(overlay);
    input = overlay.querySelector("#gs-input");
    results = overlay.querySelector("#gs-results");
    overlay.querySelectorAll("[data-gs-close]").forEach((el) => el.addEventListener("click", close));
    input.addEventListener("input", () => { activeIndex = 0; renderRows(input.value); });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") { event.preventDefault(); activeIndex = Math.min(activeIndex + 1, rows.length - 1); highlight(); }
      else if (event.key === "ArrowUp") { event.preventDefault(); activeIndex = Math.max(activeIndex - 1, 0); highlight(); }
      else if (event.key === "Enter") { event.preventDefault(); go(); }
      else if (event.key === "Escape") { close(); }
    });
    results.addEventListener("click", (event) => {
      if (event.target.closest("[data-gs-row]")) close();
    });
    return overlay;
  }

  function isTyping(target) {
    if (!target || !target.tagName) return false;
    const tag = target.tagName.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable === true;
  }

  function signedInUid() {
    for (const key of ["soricia.viewer.auth.v1", "soricia.auth"]) {
      try {
        const raw = JSON.parse(localStorage.getItem(key) || "null");
        if (raw && raw.localId) return raw.localId;
      } catch (e) { /* bỏ qua */ }
    }
    return "";
  }

  function wireMobileNav() {
    const nav = document.querySelector(".mobile-nav");
    if (!nav) return;
    const me = signedInUid();
    nav.querySelectorAll("[data-nav]").forEach((link) => {
      const target = link.dataset.nav;
      if (target === "me" && me) link.setAttribute("href", "profile.html?u=" + encodeURIComponent(me));
      const page = document.body.dataset.page || "";
      const isCurrent = (target === "music" && page === "music")
        || (target === "anime" && page === "anime")
        || (target === "tier" && /tierlist\.html$/.test(window.location.pathname))
        || (target === "me" && page === "profile");
      if (isCurrent) link.setAttribute("aria-current", "page");
    });
  }

  function init() {
    document.querySelectorAll("#search-open, [data-global-search]").forEach((button) => {
      button.addEventListener("click", (event) => { event.preventDefault(); open(); });
    });
    document.addEventListener("keydown", (event) => {
      const key = event.key;
      const typing = isTyping(event.target);
      if (key === "Escape" && overlay && !overlay.hidden) { close(); return; }
      if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === "k") { event.preventDefault(); open(); return; }
      if (key === "/" && !typing) { event.preventDefault(); open(); }
    });
    wireMobileNav();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.SORICIA_SEARCH = { open, close };
})();
