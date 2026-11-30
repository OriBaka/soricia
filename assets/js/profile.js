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
  const songKey = (item) => fold(item.title).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "item";
  const voteKey = (item, kind) => (kind === "anime" ? "anime-" : "") + songKey(item);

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

    const [nameRaw, votes, comments] = await Promise.all([
      fetchJson("users/" + encodeURIComponent(uid) + "/name"),
      fetchJson("votes"),
      fetchJson("comments")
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
          <span class="profile-avatar" style="--c1:${c1};--c2:${c2}">${esc(initial)}</span>
        </span>
        <div class="profile-id">
          <h1>${esc(name)}${ownerUid === uid ? ' <span class="comment-owner-tag">Chủ web</span>' : ""}</h1>
          <p><span class="lv-badge">Lv.${level.level}</span> <b>${esc(level.title)}</b> · ${level.exp} EXP</p>
          <div class="hist-bar level-bar"><span style="width:${Math.round(level.progress * 100)}%"></span></div>
          <p class="my-row-sub">${level.breakthroughNext
            ? "⚡ Còn " + (level.next - level.exp) + " EXP nữa là <b>ĐỘT PHÁ</b> lên " + esc(level.nextRealmName) + "!"
            : "Còn " + (level.next - level.exp) + " EXP nữa là lên Lv." + (level.level + 1)}</p>
        </div>
      </div>
      <div class="my-stats">
        <span>🎵 Đã vote <b>${songVotes.length}</b> bài hát</span>
        <span>🎬 Đã vote <b>${animeVotes.length}</b> anime</span>
        <span>💬 <b>${myComments.length}</b> bình luận (${commentedItems} bài)</span>
        <span>🏆 Hạng EXP: <b>${rank ? "#" + rank : "—"}</b></span>
        <span>🖼 Khung: <b>${esc(level.emoji)} ${esc(level.realm)}</b></span>
      </div>
      <h3 class="my-heading">Bài hát đã vote</h3>
      ${songVotes.length ? songVotes.slice().sort(byScore).slice(0, 50).map(voteRow).join("") : '<p class="comment-sub">Chưa vote bài hát nào.</p>'}
      ${songVotes.length > 50 ? `<p class="comment-sub">… và ${songVotes.length - 50} bài nữa.</p>` : ""}
      <h3 class="my-heading">Anime đã vote</h3>
      ${animeVotes.length ? animeVotes.slice().sort(byScore).slice(0, 50).map(voteRow).join("") : '<p class="comment-sub">Chưa vote anime nào.</p>'}
      <h3 class="my-heading">Bình luận gần đây</h3>
      ${myComments.length ? myComments.slice(0, 20).map(commentRow).join("") : '<p class="comment-sub">Chưa có bình luận nào.</p>'}
    `;
  }

  document.addEventListener("DOMContentLoaded", init);
})();
