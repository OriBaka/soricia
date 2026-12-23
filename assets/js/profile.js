// Trang cá nhân công khai của người dùng Soricia (profile.html?u=<uid>).
// Hiển thị biệt danh, cấp độ/kinh nghiệm, phiếu đã vote và bình luận —
// toàn bộ đọc từ dữ liệu công khai (votes, comments, users/{uid}/name).
(function () {
  const CONFIG = window.SITE_CONFIG || {};
  const FB = String(CONFIG.firebaseUrl || "").replace(/\/+$/, "");
  const OWNER_EMAIL = String(CONFIG.ownerEmail || "").trim().toLowerCase();
  const DATA = window.SITE_DATA || { songs: [], anime: [] };

  // Hằng số EXP/cấp độ — giữ khớp với assets/js/app.js
  const EXP_PER_VOTE = 10;
  const EXP_PER_COMMENT_ITEM = 15;
  const REALMS = [["🌿", "Luyện Khí"], ["🧱", "Trúc Cơ"], ["💊", "Kim Đan"], ["👶", "Nguyên Anh"],
    ["🔥", "Hóa Thần"], ["🌀", "Luyện Hư"], ["💪", "Hợp Thể"], ["🏔️", "Đại Thừa"], ["⚡", "Độ Kiếp"],
    ["🌌", "Chân Tiên"], ["🌠", "Địa Tiên"], ["☁️", "Thiên Tiên"], ["🌟", "Kim Tiên"],
    ["♾️", "Đại La Kim Tiên"], ["🌙", "Chuẩn Thánh"], ["🌞", "Thánh Nhân"]];
  const PALETTES = [
    ["#6d5dfc", "#1f9c8a"], ["#e0567a", "#7d4bcf"], ["#f0a13c", "#b8465f"],
    ["#2f80ed", "#56ccb0"], ["#8f5bd7", "#ef6b8c"], ["#0e8f7e", "#3d6bd6"],
    ["#c65f3c", "#e9a03a"], ["#4f6bd8", "#9b59b6"]
  ];

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
  const fold = (value) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const fmt = (score) => (score == null || score === "" || !Number.isFinite(Number(score)))
    ? "—" : Number(score).toFixed(1);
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

  function levelNeed(level) {
    let need = 0;
    for (let l = 2; l <= level; l++) need += 60 + (l - 2) * 50;
    return need;
  }
  function levelFromExp(exp) {
    let level = 1;
    while (exp >= levelNeed(level + 1)) level++;
    const cur = levelNeed(level);
    const next = levelNeed(level + 1);
    const realmIndex = Math.min(REALMS.length - 1, Math.floor((level - 1) / 5));
    const [emoji, realm] = REALMS[realmIndex];
    const stage = ((level - 1) % 5) + 1;
    const nextRealm = REALMS[Math.min(REALMS.length - 1, realmIndex + 1)];
    return {
      level, exp, cur, next, realm, emoji, stage, realmIndex,
      title: emoji + " " + realm + " · tầng " + stage,
      breakthroughNext: stage === 5,
      nextRealmName: nextRealm[0] + " " + nextRealm[1],
      progress: Math.min(1, Math.max(0, (exp - cur) / (next - cur)))
    };
  }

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

  // Thu ảnh về vuông 128x128 JPEG nhẹ (~10-25KB) để lưu thẳng vào hồ sơ.
  function fileToAvatarDataUrl(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const size = 128;
          const canvas = document.createElement("canvas");
          canvas.width = size; canvas.height = size;
          const ctx = canvas.getContext("2d");
          const scale = Math.max(size / img.width, size / img.height);
          const w = img.width * scale, h = img.height * scale;
          ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL("image/jpeg", 0.85));
        } catch (e) { reject(e); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Không đọc được ảnh này.")); };
      img.src = url;
    });
  }

  async function fetchJson(path) {
    const res = await fetch(FB + "/" + path + ".json");
    if (!res.ok) return null;
    return res.json();
  }

  const byKey = { song: new Map(), anime: new Map() };
  (DATA.songs || []).forEach((item) => byKey.song.set(voteKey(item, "song"), item));
  (DATA.anime || []).forEach((item) => byKey.anime.set(voteKey(item, "anime"), item));

  function paletteFor(text) {
    let hash = 0;
    for (const ch of String(text)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETTES[hash % PALETTES.length];
  }

  async function init() {
    const status = document.querySelector("#profile-status");
    const card = document.querySelector("#profile-card");
    const uid = new URLSearchParams(window.location.search).get("u") || "";
    if (!uid) { status.textContent = "Link thiếu mã người dùng. Quay lại trang chính nhé."; return; }
    if (!FB) { status.textContent = "Trang chưa kết nối được dữ liệu. Thử lại sau nhé."; return; }

    const me = storedAuth();
    const isMine = !!(me && me.localId === uid);
    let eggFound = false;
    try { eggFound = !!localStorage.getItem("soricia.egg.v1"); } catch (e) { eggFound = false; }
    let avatar = await fetchJson("users/" + encodeURIComponent(uid) + "/avatar");
    if (!avatar && isMine) {
      try {
        const token = await freshToken(me);
        const res = await fetch(FB + "/users/" + encodeURIComponent(uid) + "/avatar.json?auth=" + encodeURIComponent(token));
        if (res.ok) avatar = await res.json();
      } catch (e) { /* chưa có avatar thì thôi */ }
    }
    const hasAvatar = typeof avatar === "string" && avatar.startsWith("data:image/");
    const [nameRaw, votes, comments, tierlistRaw] = await Promise.all([
      fetchJson("users/" + encodeURIComponent(uid) + "/name"),
      fetchJson("votes"),
      fetchJson("comments"),
      fetchJson("users/" + encodeURIComponent(uid) + "/tierlist")
    ]);
    const name = String(nameRaw || "").trim() || "Người chấm " + uid.slice(0, 5);

    const songVotes = [];
    const animeVotes = [];
    const expByUid = {};
    Object.entries(votes || {}).forEach(([key, byUser]) => {
      Object.entries(byUser || {}).forEach(([voter, raw]) => {
        const score = Number(raw);
        if (!(score >= 1 && score <= 10)) return;
        expByUid[voter] = (expByUid[voter] || 0) + EXP_PER_VOTE;
        if (voter !== uid) return;
        const kind = key.startsWith("anime-") ? "anime" : "song";
        (kind === "anime" ? animeVotes : songVotes).push({ key, kind, score });
      });
    });

    const myComments = [];
    const commentItemsByUid = {};
    let ownerUid = "";
    Object.entries(comments || {}).forEach(([key, entries]) => {
      Object.values(entries || {}).forEach((comment) => {
        if (!comment || !comment.uid) return;
        (commentItemsByUid[comment.uid] || (commentItemsByUid[comment.uid] = new Set())).add(key);
        if (OWNER_EMAIL && String(comment.email || "").toLowerCase() === OWNER_EMAIL) ownerUid = comment.uid;
        if (comment.uid === uid) {
          myComments.push({ key, kind: key.startsWith("anime-") ? "anime" : "song", ...comment });
        }
      });
    });
    Object.entries(commentItemsByUid).forEach(([voter, set]) => {
      expByUid[voter] = (expByUid[voter] || 0) + set.size * EXP_PER_COMMENT_ITEM;
    });
    myComments.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

    if (!nameRaw && !songVotes.length && !animeVotes.length && !myComments.length) {
      status.textContent = "Không tìm thấy người dùng này.";
      return;
    }

    const commentedItems = (commentItemsByUid[uid] || new Set()).size;
    const tierItems = tierlistRaw && Array.isArray(tierlistRaw.tiers)
      ? tierlistRaw.tiers.reduce((sum, tier) => sum + (Array.isArray(tier.items) ? tier.items.length : 0), 0)
      : 0;
    const exp = (songVotes.length + animeVotes.length) * EXP_PER_VOTE + commentedItems * EXP_PER_COMMENT_ITEM;
    const level = levelFromExp(exp);
    const ranked = Object.entries(expByUid).filter(([, e]) => e > 0).sort((a, b) => b[1] - a[1]);
    const rank = ranked.findIndex(([voter]) => voter === uid) + 1;
    const [c1, c2] = paletteFor(name);
    const initial = (fold(name).replace(/[^a-z0-9]/gi, "").slice(0, 1) || "S").toUpperCase();

    const itemTitle = (entry) => {
      const item = byKey[entry.kind].get(entry.key);
      return item ? item.title : entry.key;
    };
    const itemPage = (entry) => (entry.kind === "anime" ? "anime.html" : "index.html")
      + "#item=" + entry.kind + ":" + encodeURIComponent(entry.key);
    const voteRow = (entry) => `
      <div class="my-row">
        <a class="my-goto" href="${esc(itemPage(entry))}">
          <span class="my-row-title">${esc(itemTitle(entry))}</span>
          <span class="my-row-sub">${entry.kind === "anime" ? "Anime" : "Bài hát"}</span>
        </a>
        <span class="my-score">Điểm: <b>${fmt(entry.score)}</b></span>
      </div>`;
    const byScore = (a, b) => b.score - a.score;
    const commentRow = (comment) => {
      const when = new Date(comment.at);
      const time = Number.isFinite(when.getTime()) ? when.toLocaleString("vi-VN") : "";
      return `
      <div class="my-row">
        <a class="my-goto" href="${esc(itemPage(comment))}">
          <span class="my-row-title">${esc(itemTitle(comment))}</span>
          <span class="my-row-sub">${esc(time)}</span>
          <span class="my-comment-text">${esc(comment.text)}</span>
        </a>
      </div>`;
    };

    status.hidden = true;
    card.hidden = false;
    card.innerHTML = `
      <div class="profile-head">
        <span class="profile-avatar-wrap frame-${Math.min(level.realmIndex, 10)}" title="Khung avatar cảnh giới ${esc(level.realm)}">
          <span class="profile-avatar" style="--c1:${c1};--c2:${c2}">${hasAvatar ? `<img class="profile-avatar-img" src="${esc(avatar)}" alt="Avatar của ${esc(name)}">` : esc(initial)}</span>
        </span>
        <div class="profile-id">
          <h1>${esc(name)}${ownerUid === uid ? ' <span class="comment-owner-tag">Chủ web</span>' : ""}</h1>
          <p><span class="lv-badge">Lv.${level.level}</span> <b>${esc(level.title)}</b> · ${level.exp} EXP</p>
          <div class="hist-bar level-bar"><span style="width:${Math.round(level.progress * 100)}%"></span></div>
          <p class="my-row-sub">${level.breakthroughNext
            ? "⚡ Còn " + (level.next - level.exp) + " EXP nữa là <b>ĐỘT PHÁ</b> lên " + esc(level.nextRealmName) + "!"
            : "Còn " + (level.next - level.exp) + " EXP nữa là lên Lv." + (level.level + 1)}</p>
          ${isMine ? `<div class="avatar-actions">
            <label class="btn btn-ghost" for="avatar-file">🖼 Đổi avatar</label>
            <input id="avatar-file" type="file" accept="image/*" hidden>
            <button type="button" class="btn btn-ghost" id="avatar-remove" ${hasAvatar ? "" : "hidden"}>Xoá avatar</button>
          </div>
          <p class="avatar-status" id="avatar-status"></p>` : ""}
        </div>
      </div>
      ${(() => {
        const tiers = tierlistRaw && Array.isArray(tierlistRaw.tiers) ? tierlistRaw.tiers : [];
        const placed = tiers.reduce((sum, tier) => sum + (Array.isArray(tier.items) ? tier.items.length : 0), 0);
        const tierTitle = String((tierlistRaw && tierlistRaw.title) || "").trim();
        return `<div class="tier-profile-box">
          <h3>🏆 Tier List tự do</h3>
          <p>${placed ? esc(tierTitle || "Tier List tự xếp") + " · đã xếp <b>" + placed + "</b> mục vào " + tiers.length + " hạng" : "Chưa xếp mục nào — bấm Xem để mở bảng Tier List."}</p>
          <div class="my-actions">
            <a class="btn btn-ghost" href="tierlist.html?u=${esc(uid)}">👀 Xem Tier List</a>
            ${isMine ? '<a class="btn btn-ghost" href="tierlist.html">✏️ Tạo / sửa Tier List</a>' : ""}
          </div>
        </div>`;
      })()}
      <div class="my-stats">
        <span>🎵 Đã vote <b>${songVotes.length}</b> bài hát</span>
        <span>🎬 Đã vote <b>${animeVotes.length}</b> anime</span>
        <span>💬 <b>${myComments.length}</b> bình luận (${commentedItems} bài)</span>
        <span>🏆 Hạng EXP: <b>${rank ? "#" + rank : "—"}</b></span>
        <span>🖼 Khung: <b>${esc(level.emoji)} ${esc(level.realm)}</b></span>
        ${isMine && eggFound ? '<span class="egg-secret-chip">🌙 Danh hiệu ẩn: <b>Kẻ Dò Đường</b></span>' : ""}
      </div>
      ${(() => {
        if (!window.SORICIA_BADGES) return "";
        return window.SORICIA_BADGES.renderHtml({
          votes: songVotes.length,
          anime: animeVotes.length,
          comments: commentedItems,
          level: level.level,
          tierItems,
          egg: isMine && eggFound
        }, { includeLocal: isMine, title: "Huy hiệu" });
      })()}
      <h3 class="my-heading">Bài hát đã vote</h3>
      ${songVotes.length ? songVotes.slice().sort(byScore).slice(0, 50).map(voteRow).join("") : '<p class="comment-sub">Chưa vote bài hát nào.</p>'}
      ${songVotes.length > 50 ? `<p class="comment-sub">… và ${songVotes.length - 50} bài nữa.</p>` : ""}
      <h3 class="my-heading">Anime đã vote</h3>
      ${animeVotes.length ? animeVotes.slice().sort(byScore).slice(0, 50).map(voteRow).join("") : '<p class="comment-sub">Chưa vote anime nào.</p>'}
      <h3 class="my-heading">Bình luận gần đây</h3>
      ${myComments.length ? myComments.slice(0, 20).map(commentRow).join("") : '<p class="comment-sub">Chưa có bình luận nào.</p>'}
    `;

    if (isMine) wireAvatarEditor(uid, me, initial);
  }

  function wireAvatarEditor(uid, me, initial) {
    const fileInput = document.querySelector("#avatar-file");
    const removeBtn = document.querySelector("#avatar-remove");
    const note = document.querySelector("#avatar-status");
    const avatarSpan = document.querySelector(".profile-avatar");
    if (!fileInput) return;
    const say = (msg) => { if (note) note.textContent = msg || ""; };

    async function saveAvatar(dataUrl) {
      const token = await freshToken(me);
      const base = FB + "/users/" + encodeURIComponent(uid);
      const curRes = await fetch(base + ".json?auth=" + encodeURIComponent(token));
      const cur = (curRes.ok && await curRes.json()) || {};
      const profile = {
        ...cur,
        email: cur.email || me.email || "",
        name: cur.name || "",
        avatar: dataUrl || null
      };
      const res = await fetch(base + ".json?auth=" + encodeURIComponent(token), {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile)
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
    }

    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (!/^image\//.test(file.type)) { say("Chọn một file ảnh nhé (JPG, PNG, WebP…)."); return; }
      say("Đang xử lý ảnh…");
      try {
        let dataUrl = await fileToAvatarDataUrl(file);
        if (dataUrl.length > 90000) { say("Ảnh hơi nặng, chọn ảnh khác nhẹ hơn nhé."); return; }
        await saveAvatar(dataUrl);
        if (avatarSpan) avatarSpan.innerHTML = `<img class="profile-avatar-img" src="${dataUrl}" alt="Avatar của bạn">`;
        if (removeBtn) removeBtn.hidden = false;
        say("Đã đổi avatar! Mọi người mở trang cá nhân của bạn sẽ thấy ảnh mới.");
      } catch (e) {
        say("Chưa đổi được avatar: " + (e.message || "lỗi mạng") + " — thử lại sau nhé.");
      }
      fileInput.value = "";
    });

    if (removeBtn) removeBtn.addEventListener("click", async () => {
      say("Đang xoá avatar…");
      try {
        await saveAvatar("");
        if (avatarSpan) avatarSpan.textContent = initial;
        removeBtn.hidden = true;
        say("Đã xoá avatar, quay về chữ cái đại diện.");
      } catch (e) {
        say("Chưa xoá được avatar. Thử lại sau nhé.");
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
