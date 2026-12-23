// Tier List tự do của người xem Soricia (tierlist.html).
// - Không có ?u=... : bảng của chính mình (tài khoản đang đăng nhập, hoặc khách lưu trên máy).
// - Có ?u=<uid> khác mình: xem Tier List của người đó (chỉ xem).
// Kéo thả bằng chuột, hoặc chạm chọn mục rồi chạm vào hạng trên điện thoại.
// Tự lưu vào localStorage; khi đã đăng nhập thì đồng bộ lên users/{uid}.tierlist
// (giữ nguyên các trường hồ sơ khác như email/name/avatar).
(function () {
  "use strict";

  const CONFIG = window.SITE_CONFIG || {};
  const FB = String(CONFIG.firebaseUrl || "").replace(/\/+$/, "");
  const DATA = window.SITE_DATA || { songs: [], anime: [] };
  const LOCAL_PREFIX = "soricia.tierlist.v1.";

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
  const fold = (value) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const baseKeyOf = (item) => fold(item.title).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "item";
  // Hai mục trùng tên sẽ trùng khoá vote; tách bằng hậu tố tên nghệ sĩ (mục đầu giữ khoá gốc để không mất phiếu cũ).
  function uniqueKeys(list) {
    const used = new Set();
    const map = new Map();
    (list || []).forEach((item) => {
      let key = baseKeyOf(item);
      if (used.has(key)) {
        const tail = fold(item.artist || "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28);
        let next = key + "--" + (tail || "khac");
        let n = 2;
        while (used.has(next)) next = key + "--" + (tail || "khac") + "-" + n++;
        key = next;
      }
      used.add(key);
      map.set(item, key);
    });
    return map;
  }
  const SONG_KEYS = uniqueKeys(DATA.songs || []);
  const ANIME_KEYS = uniqueKeys(DATA.anime || []);
  const songKey = (item, kind) => (kind === "anime" ? ANIME_KEYS.get(item) : SONG_KEYS.get(item)) || baseKeyOf(item);
  const voteKey = (item, kind) => (kind === "anime" ? "anime-" : "") + songKey(item, kind);

  // ---------- Danh mục có thể xếp ----------
  const catalog = [];
  (DATA.songs || []).forEach((item) => catalog.push({
    key: voteKey(item, "song"), kind: "song", title: item.title || "",
    sub: item.artist || "", image: item.image || null
  }));
  (DATA.anime || []).forEach((item) => catalog.push({
    key: voteKey(item, "anime"), kind: "anime", title: item.title || "",
    sub: item.alt || item.genre || "", image: item.image || null
  }));

  const DEFAULT_TIERS = [
    { id: "s", label: "S", color: "#ff7f7f" },
    { id: "a", label: "A", color: "#ffbf7f" },
    { id: "b", label: "B", color: "#ffdf7f" },
    { id: "c", label: "C", color: "#feff7f" },
    { id: "d", label: "D", color: "#7fff7f" }
  ];
  const EXTRA_COLORS = ["#7fbfff", "#c07fff", "#ff7fd4", "#7fffd4", "#d4ff7f", "#ffb37f"];

  function defaultState() {
    return {
      title: "",
      custom: [],
      tiers: DEFAULT_TIERS.map((tier) => ({ ...tier, items: [] })),
      updatedAt: ""
    };
  }

  function normalizeState(raw) {
    const state = defaultState();
    if (!raw || typeof raw !== "object") return state;
    state.title = String(raw.title || "").slice(0, 60);
    state.updatedAt = String(raw.updatedAt || "");
    const seenCustom = new Set();
    state.custom = (Array.isArray(raw.custom) ? raw.custom : []).map((entry, i) => {
      const title = String((entry && entry.title) || "").trim().slice(0, 60);
      if (!title) return null;
      let key = String((entry && entry.key) || "");
      if (!key.startsWith("custom-") || seenCustom.has(key)) key = "custom-" + Date.now().toString(36) + "-" + i;
      seenCustom.add(key);
      return { key, title };
    }).filter(Boolean).slice(0, 100);

    const known = new Map(catalog.map((item) => [item.key, item]));
    state.custom.forEach((item) => known.set(item.key, { ...item, kind: "custom", sub: "Mục tự do", image: null }));
    const placed = new Set();
    const tiers = (Array.isArray(raw.tiers) ? raw.tiers : []).map((tier, i) => {
      const items = (Array.isArray(tier && tier.items) ? tier.items : []).filter((key) => {
        key = String(key);
        if (!known.has(key) || placed.has(key)) return false;
        placed.add(key);
        return true;
      }).map(String);
      return {
        id: String((tier && tier.id) || "tier-" + i).replace(/[^a-z0-9-]/gi, "") || "tier-" + i,
        label: String((tier && tier.label) || "Hạng " + (i + 1)).slice(0, 24) || "Hạng",
        color: /^#[0-9a-f]{6}$/i.test(String((tier && tier.color) || "")) ? String(tier.color) : DEFAULT_TIERS[i % DEFAULT_TIERS.length].color,
        items
      };
    }).filter((tier) => tier.id).slice(0, 12);
    if (tiers.length) state.tiers = tiers;
    return state;
  }

  function itemsByKey(state) {
    const map = new Map(catalog.map((item) => [item.key, item]));
    state.custom.forEach((item) => map.set(item.key, {
      key: item.key, kind: "custom", title: item.title, sub: "Mục tự do", image: null
    }));
    return map;
  }

  // ---------- Tài khoản (dùng chung khoá đăng nhập với các trang khác) ----------
  function storedAuth() {
    for (const key of ["soricia.viewer.auth.v1", "soricia.auth"]) {
      try {
        const raw = JSON.parse(localStorage.getItem(key) || "null");
        if (raw && raw.idToken && raw.localId) return { key, ...raw };
      } catch (e) { /* bỏ qua */ }
    }
    return null;
  }

  async function freshToken(auth) {
    if (auth.expiresAt && auth.expiresAt - 60000 > Date.now()) return auth.idToken;
    const res = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:refreshToken?key=" + encodeURIComponent(CONFIG.authApiKey || ""), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "refresh_token", refresh_token: auth.refreshToken })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !(data.id_token || data.idToken)) throw new Error("Phiên đăng nhập đã hết hạn. Đăng nhập lại trên trang chính nhé.");
    const updated = {
      ...auth,
      idToken: data.id_token || data.idToken,
      refreshToken: data.refresh_token || data.refreshToken || auth.refreshToken,
      expiresAt: Date.now() + (Number(data.expires_in || data.expiresIn) || 3600) * 1000
    };
    try { localStorage.setItem(auth.key, JSON.stringify(updated)); } catch (e) { /* bỏ qua */ }
    return updated.idToken;
  }

  async function fetchJson(path) {
    try {
      const res = await fetch(FB + "/" + path + ".json");
      if (!res.ok) return null;
      return res.json();
    } catch (e) { return null; }
  }

  // ---------- Trạng thái trang ----------
  const me = storedAuth();
  const viewUid = new URLSearchParams(window.location.search).get("u") || "";
  const targetUid = viewUid || (me && me.localId) || "";
  const editable = !viewUid || (me && viewUid === me.localId);
  const storageOwner = editable ? (targetUid || "guest") : viewUid;
  let state = defaultState();
  let selectedKey = "";
  let draggedKey = "";
  let saveTimer = null;
  let savingChain = Promise.resolve();
  let ownerName = "";

  const $ = (selector) => document.querySelector(selector);

  function loadLocal(owner) {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_PREFIX + owner) || "null");
      return raw ? normalizeState(raw) : null;
    } catch (e) { return null; }
  }

  function saveLocal() {
    try { localStorage.setItem(LOCAL_PREFIX + storageOwner, JSON.stringify(state)); } catch (e) { /* máy đầy bộ nhớ thì thôi */ }
  }

  function setSaveStatus(message) {
    const box = $("#tier-save-status");
    if (box) box.textContent = message || "";
  }

  async function pushRemote() {
    if (!editable || !me || !targetUid || !FB) return;
    const token = await freshToken(me);
    const base = FB + "/users/" + encodeURIComponent(targetUid);
    const curRes = await fetch(base + ".json?auth=" + encodeURIComponent(token));
    const cur = (curRes.ok && await curRes.json()) || {};
    const profile = {
      ...cur,
      email: cur.email || me.email || "",
      name: cur.name || "",
      tierlist: state
    };
    const res = await fetch(base + ".json?auth=" + encodeURIComponent(token), {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile)
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
  }

  function scheduleSave(message) {
    if (!editable) return;
    state.updatedAt = new Date().toISOString();
    saveLocal();
    setSaveStatus(message || "Đã lưu trên máy này…");
    if (!me || !targetUid) {
      setSaveStatus("Đã lưu trên máy này. Đăng nhập ở trang chính để đồng bộ lên tài khoản và chia sẻ được Tier List nhé.");
      return;
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      savingChain = savingChain.then(async () => {
        try {
          await pushRemote();
          setSaveStatus("☁️ Đã đồng bộ lên tài khoản — mọi người xem được ở trang cá nhân của bạn.");
        } catch (e) {
          setSaveStatus("Đã lưu trên máy này; chưa đồng bộ được lên tài khoản (" + (e.message || "lỗi mạng") + "). Kiểm tra mạng rồi xếp tiếp, web sẽ tự thử lại.");
        }
      });
    }, 500);
  }

  function placedCount() {
    return state.tiers.reduce((sum, tier) => sum + tier.items.length, 0);
  }

  function findTierOf(key) {
    return state.tiers.find((tier) => tier.items.includes(key)) || null;
  }

  function removeFromTiers(key) {
    state.tiers.forEach((tier) => { tier.items = tier.items.filter((itemKey) => itemKey !== key); });
  }

  function moveItem(key, tierId, beforeKey) {
    if (!editable) return;
    removeFromTiers(key);
    if (tierId) {
      const tier = state.tiers.find((entry) => entry.id === tierId);
      if (!tier) return;
      const at = beforeKey ? tier.items.indexOf(beforeKey) : -1;
      if (at >= 0) tier.items.splice(at, 0, key); else tier.items.push(key);
    }
    selectedKey = "";
    scheduleSave();
    render();
  }

  // ---------- Hiển thị ----------
  function chipHtml(item) {
    const initial = esc((fold(item.title).replace(/[^a-z0-9]/gi, "").slice(0, 1) || "S").toUpperCase());
    const media = item.image
      ? `<img src="${esc(item.image)}" alt="" loading="lazy">`
      : `<span class="tier-chip-fallback" aria-hidden="true">${initial}</span>`;
    return `<div class="tier-chip${selectedKey === item.key ? " is-selected" : ""}" data-key="${esc(item.key)}"
      ${editable ? 'draggable="true" tabindex="0" role="button" aria-pressed="' + (selectedKey === item.key) + '"' : ""}>
      ${media}
      <span class="tier-chip-text"><b>${esc(item.title)}</b><small>${esc(item.kind === "anime" ? "Anime" : item.kind === "custom" ? "Mục tự do" : item.sub || "Bài hát")}</small></span>
      ${editable && item.kind === "custom" ? `<button type="button" class="tier-chip-del" data-del-custom="${esc(item.key)}" aria-label="Xoá mục tự do ${esc(item.title)}">×</button>` : ""}
    </div>`;
  }

  function render() {
    const board = $("#tier-board");
    const pool = $("#tier-pool");
    if (!board || !pool) return;
    const byKey = itemsByKey(state);

    board.innerHTML = state.tiers.map((tier) => `
      <div class="tier-row">
        <div class="tier-label" style="--tier-color:${esc(tier.color)}">
          ${editable
            ? `<input class="tier-label-input" type="text" maxlength="24" value="${esc(tier.label)}" data-tier-label="${esc(tier.id)}" aria-label="Tên hạng">
               <input class="tier-color-input" type="color" value="${esc(tier.color)}" data-tier-color="${esc(tier.id)}" aria-label="Màu hạng ${esc(tier.label)}">
               <button type="button" class="tier-row-del" data-del-tier="${esc(tier.id)}" aria-label="Xoá hạng ${esc(tier.label)}">×</button>`
            : `<span>${esc(tier.label)}</span>`}
        </div>
        <div class="tier-items" data-tier="${esc(tier.id)}">
          ${tier.items.map((key) => byKey.get(key)).filter(Boolean).map(chipHtml).join("") || '<span class="tier-empty">Thả mục vào đây…</span>'}
        </div>
      </div>`).join("");

    const placed = new Set(state.tiers.flatMap((tier) => tier.items));
    const query = fold(($("#tier-search") && $("#tier-search").value) || "");
    const kind = ($("#tier-kind") && $("#tier-kind").value) || "all";
    const unplaced = [...catalog, ...state.custom.map((item) => byKey.get(item.key))]
      .filter((item) => item && !placed.has(item.key))
      .filter((item) => kind === "all" || item.kind === kind)
      .filter((item) => !query || fold(item.title + " " + (item.sub || "")).includes(query));
    pool.innerHTML = unplaced.map(chipHtml).join("");
    $("#tier-pool-count").textContent = "(" + unplaced.length + " mục)";
    $("#tier-pool-empty").hidden = unplaced.length > 0;
    $("#tier-heading").textContent = state.title || (editable ? "Tier List của bạn" : "Tier List của " + (ownerName || "người dùng Soricia"));
    $("#tier-owner").textContent = editable
      ? (me ? "Đang xếp cho tài khoản của bạn — tự lưu và đồng bộ khi có mạng." : "Bạn đang xếp với tư cách khách: lưu trên máy này. Đăng nhập ở trang chính để đồng bộ và chia sẻ.")
      : "Của " + (ownerName || "người dùng Soricia") + (placedCount() ? " · đã xếp " + placedCount() + " mục vào " + state.tiers.length + " hạng" : "");
    wireBoard();
  }

  function wireBoard() {
    if (!editable) return;
    document.querySelectorAll(".tier-chip[data-key]").forEach((chip) => {
      chip.addEventListener("click", (event) => {
        if (event.target.closest("[data-del-custom]")) return;
        selectedKey = selectedKey === chip.dataset.key ? "" : chip.dataset.key;
        render();
      });
      chip.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); chip.click(); }
      });
      chip.addEventListener("dragstart", (event) => {
        draggedKey = chip.dataset.key;
        selectedKey = draggedKey;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          try { event.dataTransfer.setData("text/plain", draggedKey); } catch (e) { /* jsdom */ }
        }
      });
      chip.addEventListener("dragend", () => { draggedKey = ""; });
    });

    document.querySelectorAll("[data-del-custom]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const key = button.dataset.delCustom;
        removeFromTiers(key);
        state.custom = state.custom.filter((item) => item.key !== key);
        if (selectedKey === key) selectedKey = "";
        scheduleSave("Đã xoá mục tự do.");
        render();
      });
    });

    document.querySelectorAll(".tier-items[data-tier]").forEach((zone) => {
      zone.addEventListener("click", (event) => {
        if (event.target.closest(".tier-chip")) return;
        if (selectedKey) moveItem(selectedKey, zone.dataset.tier || "");
      });
      zone.addEventListener("dragover", (event) => {
        event.preventDefault();
        zone.classList.add("is-over");
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      });
      zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
      zone.addEventListener("drop", (event) => {
        event.preventDefault();
        zone.classList.remove("is-over");
        const key = draggedKey || (event.dataTransfer ? event.dataTransfer.getData("text/plain") : "");
        if (!key) return;
        const chip = event.target.closest(".tier-chip[data-key]");
        moveItem(key, zone.dataset.tier || "", chip && chip.dataset.key !== key ? chip.dataset.key : "");
      });
    });

    document.querySelectorAll(".tier-row").forEach((row) => {
      row.addEventListener("click", (event) => {
        if (event.target.closest(".tier-chip, input, button")) return;
        const zone = row.querySelector(".tier-items[data-tier]");
        if (selectedKey && zone) moveItem(selectedKey, zone.dataset.tier || "");
      });
    });

    document.querySelectorAll("[data-tier-label]").forEach((input) => {
      input.addEventListener("change", () => {
        const tier = state.tiers.find((entry) => entry.id === input.dataset.tierLabel);
        if (!tier) return;
        tier.label = input.value.trim().slice(0, 24) || tier.label;
        scheduleSave();
        render();
      });
    });
    document.querySelectorAll("[data-tier-color]").forEach((input) => {
      input.addEventListener("change", () => {
        const tier = state.tiers.find((entry) => entry.id === input.dataset.tierColor);
        if (!tier) return;
        tier.color = input.value;
        scheduleSave();
        render();
      });
    });
    document.querySelectorAll("[data-del-tier]").forEach((button) => {
      button.addEventListener("click", () => {
        if (state.tiers.length <= 1) { setSaveStatus("Giữ lại ít nhất 1 hạng nhé."); return; }
        state.tiers = state.tiers.filter((tier) => tier.id !== button.dataset.delTier);
        scheduleSave("Đã xoá hạng — các mục trong hạng đó quay về phần Chưa xếp.");
        render();
      });
    });
  }

  function wireTools() {
    const tools = $("#tier-edit-tools");
    if (tools) tools.hidden = !editable;
    $("#tier-view-hint").hidden = editable;
    $("#tier-pool-tools").hidden = !editable;
    $("#tier-custom-form").hidden = !editable;
    if (!editable) return;

    const titleInput = $("#tier-title");
    titleInput.value = state.title || "";
    titleInput.addEventListener("change", () => {
      state.title = titleInput.value.trim().slice(0, 60);
      scheduleSave();
      render();
    });
    $("#tier-search").addEventListener("input", render);
    $("#tier-kind").addEventListener("change", render);

    $("#tier-custom-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const input = $("#tier-custom-title");
      const title = input.value.trim().slice(0, 60);
      if (!title) return;
      state.custom.push({ key: "custom-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6), title });
      input.value = "";
      scheduleSave("Đã thêm mục tự do vào phần Chưa xếp.");
      render();
    });

    $("#tier-add-row").addEventListener("click", () => {
      if (state.tiers.length >= 12) { setSaveStatus("Tối đa 12 hạng thôi nhé."); return; }
      const index = state.tiers.length;
      const letter = String.fromCharCode(64 + index); // hạng thứ 6 là E, rồi F, G...
      state.tiers.push({
        id: "tier-" + Date.now().toString(36),
        label: index < 21 ? letter : "Hạng " + (index + 1),
        color: EXTRA_COLORS[(index - 4) % EXTRA_COLORS.length] || EXTRA_COLORS[0],
        items: []
      });
      scheduleSave();
      render();
    });

    $("#tier-reset").addEventListener("click", () => {
      if (!window.confirm("Xoá toàn bộ xếp hạng và làm lại từ đầu?")) return;
      const title = state.title;
      state = defaultState();
      state.title = title;
      selectedKey = "";
      scheduleSave("Đã làm lại Tier List từ đầu.");
      render();
    });

    $("#tier-autofill").addEventListener("click", autofillFromVotes);

    const copyBtn = $("#tier-copy-link");
    const profileLink = $("#tier-profile-link");
    if (targetUid) {
      profileLink.hidden = false;
      profileLink.href = "profile.html?u=" + encodeURIComponent(targetUid);
    }
    copyBtn.addEventListener("click", async () => {
      if (!targetUid) { setSaveStatus("Đăng nhập ở trang chính trước thì mới có link Tier List để chia sẻ nhé."); return; }
      const link = new URL("tierlist.html?u=" + encodeURIComponent(targetUid), window.location.href).href;
      try {
        await navigator.clipboard.writeText(link);
        setSaveStatus("🔗 Đã copy link Tier List: " + link);
      } catch (e) {
        window.prompt("Copy link Tier List này nhé:", link);
      }
    });
  }

  async function myScores() {
    const scores = {};
    // Phiếu đã lưu trên máy (kể cả khi chưa đăng nhập).
    for (const storageKey of ["soricia.my.votes", "soricia.my.anime.votes"]) {
      try {
        const raw = JSON.parse(localStorage.getItem(storageKey) || "{}") || {};
        Object.entries(raw).forEach(([key, score]) => { if (Number(score) >= 1) scores[key] = Number(score); });
      } catch (e) { /* bỏ qua */ }
    }
    // Điểm trên máy chủ của tài khoản đang đăng nhập được ưu tiên.
    if (me && me.localId && FB) {
      const votes = await fetchJson("votes");
      Object.entries(votes || {}).forEach(([key, byUser]) => {
        const score = Number((byUser || {})[me.localId]);
        if (score >= 1 && score <= 10) scores[key] = score;
      });
    }
    return scores;
  }

  async function autofillFromVotes() {
    setSaveStatus("Đang đọc điểm của bạn…");
    const scores = await myScores();
    const entries = Object.entries(scores).filter(([key]) => itemsByKey(state).has(key));
    if (!entries.length) {
      setSaveStatus("Chưa thấy phiếu nào của bạn. Vote vài bài/anime trước, hoặc tự kéo thả xếp cho vui nhé.");
      return;
    }
    if (!window.confirm("Xếp lại toàn bộ theo điểm bạn đã vote? (S ≥ 9.5 · A ≥ 9 · B ≥ 8 · C ≥ 7 · D < 7) Các xếp hạng hiện tại sẽ bị thay thế.")) return;
    state.tiers = DEFAULT_TIERS.map((tier) => ({ ...tier, items: [] }));
    const tierFor = (score) => score >= 9.5 ? "s" : score >= 9 ? "a" : score >= 8 ? "b" : score >= 7 ? "c" : "d";
    entries.sort((a, b) => b[1] - a[1]).forEach(([key, score]) => {
      state.tiers.find((tier) => tier.id === tierFor(score)).items.push(key);
    });
    scheduleSave("⚡ Đã xếp " + entries.length + " mục theo điểm của bạn — kéo thả chỉnh lại tuỳ gu nhé!");
    render();
  }

  // ---------- Khởi tạo ----------
  let started = false;
  async function init() {
    if (started) return;
    started = true;
    const status = $("#tier-status");
    const app = $("#tier-app");
    if (!FB && editable && !me) { /* vẫn xếp offline được */ }

    let remote = null;
    if (targetUid && FB) {
      remote = await fetchJson("users/" + encodeURIComponent(targetUid) + "/tierlist");
      if (!remote && editable && me && targetUid === me.localId) {
        try {
          const token = await freshToken(me);
          const res = await fetch(FB + "/users/" + encodeURIComponent(targetUid) + "/tierlist.json?auth=" + encodeURIComponent(token));
          if (res.ok) remote = await res.json();
        } catch (e) { /* chưa có Tier List thì thôi */ }
      }
    }
    if (targetUid) ownerName = String(await fetchJson("users/" + encodeURIComponent(targetUid) + "/name") || "").trim();

    const local = loadLocal(storageOwner);
    if (editable) {
      const remoteState = remote ? normalizeState(remote) : null;
      if (remoteState && (!local || String(remoteState.updatedAt) >= String(local.updatedAt || ""))) state = remoteState;
      else if (local) state = local;
      else if (remoteState) state = remoteState;
      if (me && targetUid && !local && !remoteState) {
        const guest = loadLocal("guest");
        const guestPlaced = guest ? guest.tiers.reduce((sum, tier) => sum + tier.items.length, 0) : 0;
        if (guest && (guestPlaced || guest.custom.length || guest.title)) {
          state = guest;
          scheduleSave("Đã chuyển Tier List khách trên máy này lên tài khoản của bạn.");
        }
      }
    } else {
      state = remote ? normalizeState(remote) : defaultState();
    }

    status.hidden = true;
    app.hidden = false;
    wireTools();
    render();

    if (!editable && !remote) {
      setSaveStatus((ownerName || "Người này") + " chưa tạo Tier List, hoặc Tier List chưa được công khai. Quay lại sau nhé!");
    } else if (editable && !me) {
      setSaveStatus("Bạn đang xếp với tư cách khách: Tier List lưu trên máy này. Đăng nhập ở trang chính để đồng bộ lên tài khoản và chia sẻ qua trang cá nhân.");
    } else if (editable) {
      setSaveStatus(placedCount() ? "Đã tải Tier List của bạn. Kéo thả để xếp tiếp nhé!" : "Kéo bài hát/anime từ phần Chưa xếp vào các hạng S–D, hoặc bấm ⚡ Xếp theo điểm của bạn để bắt đầu nhanh.");
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
