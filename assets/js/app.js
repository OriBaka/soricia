/* Soricia — rendering, in-page manager, filters and local persistence. */
(function () {
  "use strict";

  const SEED = JSON.parse(JSON.stringify(window.SITE_DATA || { profile: {}, songs: [], anime: [] }));
  const SEED_VERSION = SEED.version || "seed";
  let currentVersion = SEED_VERSION;
  let lastSyncAt = null;
  let pendingRemoteVersion = null;
  let dailySong = null;
  const REDUCED_MOTION = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  let animateNextRender = true;
  let statsAnimated = false;
  const STORAGE_KEY = "soricia.collection.v1";
  const VERSION_KEY = "soricia.collection.version";
  const BACKUP_KEY = "soricia.collection.backup.v1";
  const HISTORY_KEY = "soricia.owner.history.v1";

  const CONFIG = window.SITE_CONFIG || {};
  const FIREBASE_URL = String(CONFIG.firebaseUrl || "").replace(/\/+$/, "");
  const VOTES_PATH = String(CONFIG.votesPath || "votes").replace(/^\/+|\/+$/g, "");
  // Bảng xếp hạng tuần/tháng: mỗi phiếu được đóng dấu thời gian ở node riêng
  // (votes/{item}/{uid} chỉ chứa số điểm nên không lưu được thời gian).
  const VOTE_TIMES_PATH = String(CONFIG.voteTimesPath || "voteTimes").replace(/^\/+|\/+$/g, "");
  const RECENCY_MODES = { week: 7, month: 30 };
  const COLLECTION_PATH = String(CONFIG.collectionPath || "collection").replace(/^\/+|\/+$/g, "");
  const AUTH_API_KEY = String(CONFIG.authApiKey || "").trim();
  const AUTH_ENABLED = !!FIREBASE_URL && !!AUTH_API_KEY && !/^THAY_/.test(AUTH_API_KEY);
  const STORAGE_BUCKET = String(CONFIG.storageBucket || "").trim();
  const STORAGE_ENABLED = !!STORAGE_BUCKET;
  const VOTES_ENABLED = !!FIREBASE_URL;
  const VOTER_KEY = "soricia.voter.token";
  const MY_VOTES_KEY = "soricia.my.votes";
  const MY_ANIME_VOTES_KEY = "soricia.my.anime.votes";
  const VOTES_OWNER_KEY = "soricia.my.votes.owner";
  const OWNER_KEY = "soricia.owner.mode";
  const AUTH_KEY = "soricia.auth";
  const VIEWER_AUTH_KEY = "soricia.viewer.auth.v1";
  const COMMENTS_PATH = "comments";
  const USERS_PATH = "users";
  const AUTH_BASE = "https://identitytoolkit.googleapis.com/v1";
  const PLAYER_POS_KEY = "soricia.player.pos";
  const TIE_KEY = "soricia.rank.ties";
  let auth = loadAuth();
  let viewerAuth = loadViewerAuth();
  let commentsByItem = {};
  let activeComment = null;
  let commentLikes = {};
  let commentSort = "new";
  let replyTo = null;
  let OWNER_MODE = initOwnerMode();
  let managerVisible = OWNER_MODE || (new URLSearchParams(window.location.search).get("admin") !== null && new URLSearchParams(window.location.search).get("admin") !== "0");
  let ratings = {};
  let animeRatings = {};
  // Kinh nghiệm: vote +10 EXP/phiếu; bình luận +15 EXP cho bình luận ĐẦU TIÊN
  // trên mỗi mục (bình luận thêm ở cùng mục không tính nữa, tránh cày EXP).
  // EXP được tính thẳng từ dữ liệu phiếu/bình luận sẵn có nên mọi tài khoản cũ
  // (kể cả chủ web) đều được bù cấp tương ứng.
  const EXP_PER_VOTE = 10;
  const EXP_PER_COMMENT_ITEM = 15;
  // Cảnh giới tu tiên: mỗi cảnh giới gồm 5 cấp (tầng 1-5), đủ 5 cấp mới đột phá
  // sang cảnh giới kế. Lên cấp chậm: EXP cần cho mỗi cấp tăng dần khá nhanh.
  const REALMS = [["🌿", "Luyện Khí"], ["🧱", "Trúc Cơ"], ["💊", "Kim Đan"], ["👶", "Nguyên Anh"],
    ["🔥", "Hóa Thần"], ["🌀", "Luyện Hư"], ["💪", "Hợp Thể"], ["🏔️", "Đại Thừa"], ["⚡", "Độ Kiếp"],
    ["🌌", "Chân Tiên"], ["🌠", "Địa Tiên"], ["☁️", "Thiên Tiên"], ["🌟", "Kim Tiên"],
    ["♾️", "Đại La Kim Tiên"], ["🌙", "Chuẩn Thánh"], ["🌞", "Thánh Nhân"]];
  let commentItemCounts = {};
  let commentTotalCounts = {};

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

  function recomputeCommentStats() {
    const items = {};
    const totals = {};
    Object.entries(commentsByItem).forEach(([key, entries]) => {
      (entries || []).forEach((comment) => {
        if (!comment.uid) return;
        totals[comment.uid] = (totals[comment.uid] || 0) + 1;
        (items[comment.uid] || (items[comment.uid] = new Set())).add(key);
      });
    });
    commentTotalCounts = totals;
    commentItemCounts = Object.fromEntries(Object.entries(items).map(([uid, set]) => [uid, set.size]));
  }

  function expOf(uid) {
    return (voterCounts[uid] || 0) * EXP_PER_VOTE
      + (commentItemCounts[uid] || 0) * EXP_PER_COMMENT_ITEM;
  }

  function levelOf(uid) { return levelFromExp(expOf(uid)); }

  let voterCounts = {};
  let voterKindCounts = {};
  let voteHistogram = {};
  const voterNames = {};
  const voterNameAsked = new Set();
  let ratingsStatus = VOTES_ENABLED ? "loading" : "off";
  let voteRecency = {}; // voteId -> { week, month, last }
  let voteTimesAt = 0;  // lần cuối tải được dấu thời gian phiếu
  let myVotes = loadMyVotes();
  let myAnimeVotes = loadMyAnimeVotes();
  let rankTies = loadRankTies();
  const voteDrafts = {};
  const animeVoteDrafts = {};

  // Ảnh do người dùng tải lên được cất trong IndexedDB. localStorage/Firebase
  // chỉ giữ mã tham chiếu idb:<key>, nên không bị vướng hạn mức ~5MB.
  const imageCache = new Map();
  const IDB_NAME = "soricia";
  const IDB_STORE = "images";
  let imageDbPromise = null;
  const isDataImage = (value) => typeof value === "string" && /^data:image\//i.test(value);
  const isIdbImage = (value) => typeof value === "string" && value.startsWith("idb:");

  function openImageDb() {
    if (typeof indexedDB === "undefined") return Promise.reject(new Error("no indexedDB"));
    if (!imageDbPromise) {
      imageDbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }).catch((err) => { imageDbPromise = null; throw err; });
    }
    return imageDbPromise;
  }

  async function uploadToStorage(dataUrl) {
    if (!STORAGE_ENABLED || !AUTH_ENABLED) return null;
    try {
      const token = await ensureAuth();
      const match = String(dataUrl).match(/^data:([^;,]+);base64,(.*)$/s);
      if (!match) return null;
      const mime = match[1];
      const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" })[mime.toLowerCase()] || "jpg";
      const name = "covers/" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8) + "." + ext;
      const binary = atob(match[2]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const res = await fetch("https://firebasestorage.googleapis.com/v0/b/" + encodeURIComponent(STORAGE_BUCKET) + "/o?name=" + encodeURIComponent(name), {
        method: "POST",
        headers: { "Authorization": "Bearer " + token, "Content-Type": mime },
        body: bytes
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const info = await res.json();
      if (!info.name || !info.downloadTokens) throw new Error("phản hồi Storage không hợp lệ");
      return "https://firebasestorage.googleapis.com/v0/b/" + STORAGE_BUCKET + "/o/" + encodeURIComponent(info.name)
        + "?alt=media&token=" + info.downloadTokens;
    } catch (e) {
      console.warn("Không upload được ảnh lên Storage:", e);
      return null;
    }
  }

  async function putImage(dataUrl) {
    let ref = dataUrl;
    let prepared = dataUrl;
    try { prepared = (await compressDataUrl(dataUrl)) || dataUrl; } catch (e) { /* giữ ảnh gốc */ }
    try {
      const key = "img-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
      const db = await openImageDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(prepared, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      ref = "idb:" + key;
      imageCache.set(ref, prepared);
    } catch (e) { /* IndexedDB bị chặn: vẫn giữ data URL */ }
    const uploaded = await uploadToStorage(prepared);
    if (uploaded) {
      imageCache.set(uploaded, prepared);
      return uploaded;
    }
    return ref;
  }

  async function getImage(ref) {
    if (imageCache.has(ref)) return imageCache.get(ref);
    try {
      const db = await openImageDb();
      const value = await new Promise((resolve, reject) => {
        const req = db.transaction(IDB_STORE, "readonly").objectStore(IDB_STORE).get(String(ref).slice(4));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (value) { imageCache.set(ref, value); return value; }
    } catch (e) { /* ignore */ }
    return null;
  }

  async function cleanupUnusedImages() {
    if (!OWNER_MODE) { toast("Chỉ chủ web mới dọn được ảnh."); return; }
    try {
      const used = new Set();
      const scan = (value) => {
        if (typeof value === "string") {
          if (value.startsWith("idb:")) used.add(value.slice(4));
        } else if (Array.isArray(value)) value.forEach(scan);
        else if (value && typeof value === "object") Object.values(value).forEach(scan);
      };
      scan({ songs, anime });
      try { scan(JSON.parse(localStorage.getItem(BACKUP_KEY) || "null")); } catch (e) { /* bỏ qua bản sao hỏng */ }
      imageCache.forEach((_, ref) => { if (ref.startsWith("idb:")) used.add(ref.slice(4)); });
      const db = await openImageDb();
      const keys = await new Promise((resolve, reject) => {
        const req = db.transaction(IDB_STORE, "readonly").objectStore(IDB_STORE).getAllKeys();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      const stale = keys.filter((key) => typeof key === "string" && key.startsWith("img-") && !used.has(key));
      if (!stale.length) { toast("Không có ảnh cũ để dọn."); return; }
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        const store = tx.objectStore(IDB_STORE);
        stale.forEach((key) => store.delete(key));
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      stale.forEach((key) => imageCache.delete("idb:" + key));
      recordHistory("cleanup", "images", stale.length + " ảnh");
      toast("Đã dọn " + stale.length + " ảnh cũ không dùng.");
    } catch (e) {
      toast("Không dọn được ảnh: " + e.message);
    }
  }

  function isNew(item) {
    if (!item || !item.addedAt) return false;
    const added = Date.parse(item.addedAt);
    return Number.isFinite(added) && Date.now() - added < 7 * 24 * 60 * 60 * 1000;
  }

  function displayImage(item) {
    const value = item && item.image;
    if (value) return isIdbImage(value) ? (imageCache.get(value) || null) : value;
    // Chưa có bìa riêng: mượn thumbnail của video YouTube làm bìa tạm (chỉ để hiển thị, không ghi vào dữ liệu).
    const yt = youtubeId(item && item.youtube);
    return yt ? "https://i.ytimg.com/vi/" + yt + "/hqdefault.jpg" : null;
  }

  async function stashDataImages() {
    for (const list of [songs, anime]) {
      for (const item of list) {
        if (isDataImage(item.image)) {
          const original = item.image;
          const ref = await putImage(original);
          if (ref !== original) item.image = ref;
        }
      }
    }
  }

  async function hydrateImageCache() {
    const refs = [...new Set([...songs, ...anime].map((item) => item.image).filter(isIdbImage))];
    await Promise.all(refs.map(getImage));
  }

  function loadRankTies() {
    try {
      const raw = JSON.parse(localStorage.getItem(TIE_KEY) || "{}") || {};
      return Object.fromEntries(Object.entries(raw).filter(([, v]) => Number.isFinite(v)));
    } catch (e) { return {}; }
  }

  // Bài cùng điểm được xếp theo một thứ tự ngẫu nhiên, lưu lại để không đổi liên tục.
  function tieFor(song, kind = "song") {
    const key = voteKey(song, kind);
    if (!Number.isFinite(rankTies[key])) {
      rankTies[key] = Math.random();
      try { localStorage.setItem(TIE_KEY, JSON.stringify(rankTies)); } catch (e) { /* chấp nhận ngẫu nhiên trong phiên này */ }
    }
    return rankTies[key];
  }

  const $ = (selector) => document.querySelector(selector);
  const HAS_MUSIC = !!$("#music-list");
  const HAS_ANIME = !!$("#anime-list");
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const uid = (prefix) => prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
  const fold = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const fmt = (score) => (score == null || score === "" || !Number.isFinite(Number(score)))
    ? "—" : Number(score).toFixed(1);

  // Ảnh bìa có sẵn trong data/data.js — không cần nhét lại vào localStorage (dễ vượt hạn mức ~5MB).
  const SEED_SENTINEL = "__from_data_js__";
  const itemKey = (item, type) => fold(item.title) + "|" + fold(type === "song" ? item.artist : item.alt);
  const seedImageMaps = { song: new Map(), anime: new Map() };
  (SEED.songs || []).forEach((item) => { if (item.image) seedImageMaps.song.set(itemKey(item, "song"), item.image); });
  (SEED.anime || []).forEach((item) => { if (item.image) seedImageMaps.anime.set(itemKey(item, "anime"), item.image); });
  const seedImageSets = {
    song: new Set(seedImageMaps.song.values()),
    anime: new Set(seedImageMaps.anime.values())
  };
  const compactItem = (item, type) =>
    item.image && seedImageSets[type] && seedImageSets[type].has(item.image)
      ? { ...item, image: SEED_SENTINEL, seedKey: itemKey(item, type) }
      : item;
  const expandItem = (item, type) => {
    if (item.image !== SEED_SENTINEL) return item;
    const { seedKey, ...rest } = item;
    return { ...rest, image: seedImageMaps[type].get(seedKey || itemKey(item, type)) || null };
  };
  const compactCollection = (data) => ({
    songs: (data && data.songs ? data.songs : []).map((x) => compactItem(x, "song")),
    anime: (data && data.anime ? data.anime : []).map((x) => compactItem(x, "anime"))
  });
  const expandCollection = (data) => ({
    songs: (data && data.songs ? data.songs : []).map((x) => expandItem(x, "song")),
    anime: (data && data.anime ? data.anime : []).map((x) => expandItem(x, "anime"))
  });
  const normalizeScore = (value) => {
    if (value == null || String(value).trim() === "") return null;
    const number = Number(String(value).replace(",", "."));
    return Number.isFinite(number) ? Math.min(10, Math.max(0, number)) : null;
  };
  const animeStatus = (item) => (item && item.status ? item.status : "Đã xem");
  function youtubeId(value) {
    const text = String(value ?? "").trim();
    if (/^[\w-]{11}$/.test(text)) return text;
    const match = text.match(/(?:v=|youtu\.be\/|youtube\.com\/(?:embed\/|shorts\/|live\/|watch\/))([\w-]{11})/i);
    return match ? match[1] : null;
  }
  const seedYoutube = new Map();
  (SEED.songs || []).forEach((item) => {
    const id = youtubeId(item.youtube);
    if (id) seedYoutube.set(itemKey(item, "song"), id);
  });

  const palettes = [
    ["#6d5dfc", "#1f9c8a"], ["#e0567a", "#7d4bcf"], ["#f0a13c", "#b8465f"],
    ["#2f80ed", "#56ccb0"], ["#8f5bd7", "#ef6b8c"], ["#0e8f7e", "#3d6bd6"],
    ["#c65f3c", "#e9a03a"], ["#4f6bd8", "#9b59b6"]
  ];
  const paletteFor = (text) => {
    let hash = 0;
    for (const ch of String(text)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return palettes[hash % palettes.length];
  };
  const initialsFor = (title) => String(title).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

  function normalize(list, prefix) {
    const items = (Array.isArray(list) ? list : []).map((item, i) => {
      const clean = { ...item };
      clean.id = clean.id || uid(prefix);
      clean.index = i;
      clean.rank = Number(clean.rank) || i + 1;
      clean.score = normalizeScore(clean.score);
      if (!clean.genre) clean.genre = "Khác";
      if (clean.image && !/^(data:image\/|idb:|https?:\/\/|\.{0,2}\/|assets\/)/i.test(clean.image)) clean.image = null;
      clean.youtube = youtubeId(clean.youtube) || null;
      return clean;
    });
    const keys = uniqueKeys(items);
    items.forEach((item) => { item.key = keys.get(item); });
    return items;
  }

  function seedCollection() {
    return { songs: normalize(SEED.songs, "song"), anime: normalize(SEED.anime, "anime") };
  }

  function loadCollection() {
    try {
      const storedVersion = localStorage.getItem(VERSION_KEY);
      const raw = localStorage.getItem(STORAGE_KEY);
      // Old saved data may hold every cover as base64 — shrink it before anything else.
      const oldBackup = localStorage.getItem(BACKUP_KEY);
      if (oldBackup) {
        try {
          const smaller = JSON.stringify(compactCollection(JSON.parse(oldBackup)));
          if (smaller.length < oldBackup.length) localStorage.setItem(BACKUP_KEY, smaller);
        } catch (e) { /* ignore corrupt backup */ }
      }
      if (storedVersion !== currentVersion) {
        // A newer data.js arrived (e.g. synced from Google Drive): the repo wins.
        if (raw) {
          try { localStorage.setItem(BACKUP_KEY, JSON.stringify(compactCollection(JSON.parse(raw)))); }
          catch (e) { /* ignore corrupt data */ }
        }
        localStorage.setItem(VERSION_KEY, currentVersion);
        const fresh = seedCollection();
        // Persist the new seed now — otherwise the next visit re-reads the stale collection.
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(compactCollection(fresh))); }
        catch (e) { /* storage may be full; seed still renders this visit */ }
        return fresh;
      }
      if (raw) {
        const parsed = expandCollection(JSON.parse(raw));
        if (Array.isArray(parsed.songs) || Array.isArray(parsed.anime)) {
          const songs = normalize(parsed.songs, "song");
          songs.forEach((song) => {
            if (!song.youtube) {
              const id = seedYoutube.get(itemKey(song, "song"));
              if (id) song.youtube = id;
            }
          });
          return { songs, anime: normalize(parsed.anime, "anime") };
        }
      }
    } catch (e) { /* ignore unavailable or corrupt storage */ }
    return seedCollection();
  }

  const loaded = loadCollection();
  let songs = loaded.songs;
  let anime = loaded.anime;

  const state = {
    songView: "rank", songGenre: "Tất cả", songQuery: "", songSort: "community", songVoteFilter: "all",
    animeView: "rank", animeGenre: "Tất cả", animeQuery: "", animeSort: "community", animeVoteFilter: "all", animeStatusFilter: "Tất cả"
  };
  let lastRankSort = "community";
  let lastAnimeRankSort = "community";
  // Giữ mục vừa chấm lại trong danh sách "Chưa vote" đến khi đổi bộ lọc,
  // để người xem kịp thấy điểm mình vừa ghi và điểm cộng đồng vừa hiện ra.
  const justVoted = { song: new Set(), anime: new Set() };
  const pendingImages = { song: null, anime: null };
  let lastFocused = null;

  function loadAuth() {
    try {
      const raw = JSON.parse(localStorage.getItem(AUTH_KEY) || "null");
      return raw && raw.idToken ? raw : null;
    } catch (e) { return null; }
  }

  function saveAuth() {
    try {
      if (auth) localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
      else localStorage.removeItem(AUTH_KEY);
    } catch (e) { /* ignore */ }
  }

  function authValid() {
    return !!(auth && auth.idToken && (!auth.expiresAt || auth.expiresAt > Date.now()));
  }

  function initOwnerMode() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("admin") === "0" && AUTH_ENABLED) {
      auth = null;
      saveAuth();
    }
    let enabled;
    if (AUTH_ENABLED) enabled = authValid();
    else {
      if (params.has("admin")) {
        try {
          if (params.get("admin") === "0") localStorage.removeItem(OWNER_KEY);
          else localStorage.setItem(OWNER_KEY, "1");
        } catch (e) { /* ignore */ }
      }
      try { enabled = localStorage.getItem(OWNER_KEY) === "1"; } catch (e) { enabled = false; }
    }
    document.body.classList.toggle("owner-mode", enabled);
    return enabled;
  }

  function baseKeyOf(song) {
    return fold(song.title).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "song-" + (song.index || 0);
  }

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

  function songKey(song) {
    return (song && song.key) || baseKeyOf(song);
  }

  function voteKey(item, kind = "song") {
    return (kind === "anime" ? "anime-" : "") + songKey(item);
  }

  function votesOwnerMatches() {
    try {
      const owner = localStorage.getItem(VOTES_OWNER_KEY);
      return !owner || owner === currentVoteIdentity();
    } catch (e) { return true; }
  }

  function loadMyVotes() {
    if (!votesOwnerMatches()) return {};
    try { return JSON.parse(localStorage.getItem(MY_VOTES_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }

  function loadMyAnimeVotes() {
    if (!votesOwnerMatches()) return {};
    try { return JSON.parse(localStorage.getItem(MY_ANIME_VOTES_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }

  function persistMyVotes(kind = "song") {
    try {
      localStorage.setItem(kind === "anime" ? MY_ANIME_VOTES_KEY : MY_VOTES_KEY,
        JSON.stringify(kind === "anime" ? myAnimeVotes : myVotes));
      localStorage.setItem(VOTES_OWNER_KEY, currentVoteIdentity());
    } catch (e) { /* ignore */ }
  }

  function voterToken() {
    let token = null;
    try { token = localStorage.getItem(VOTER_KEY); } catch (e) { /* ignore */ }
    if (!token) {
      token = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : "v-" + Date.now() + "-" + Math.random().toString(36).slice(2);
      try { localStorage.setItem(VOTER_KEY, token); } catch (e) { /* ignore */ }
    }
    return token;
  }

  function firebaseUrl(path, token) {
    const authParam = token ? "?auth=" + encodeURIComponent(token) : "";
    return FIREBASE_URL + "/" + String(path || "").replace(/^\/+/, "") + ".json" + authParam;
  }

  async function authRequest(endpoint, body) {
    const res = await fetch(AUTH_BASE + "/" + endpoint + "?key=" + encodeURIComponent(AUTH_API_KEY), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error((data.error && data.error.message) || "HTTP " + res.status);
    return data;
  }

  async function ensureAuth() {
    if (!auth || !auth.idToken) throw new Error("Chưa đăng nhập chủ web.");
    if (auth.expiresAt && auth.expiresAt - 60000 <= Date.now()) {
      if (!auth.refreshToken) throw new Error("Phiên đăng nhập hết hạn. Đăng nhập lại nhé.");
      const data = await authRequest("accounts:refreshToken", {
        grant_type: "refresh_token", refresh_token: auth.refreshToken
      });
      auth.idToken = data.id_token || data.idToken;
      auth.expiresAt = Date.now() + (Number(data.expires_in || data.expiresIn) || 3600) * 1000;
      saveAuth();
    }
    return auth.idToken;
  }

  function loadViewerAuth() {
    try {
      const raw = JSON.parse(localStorage.getItem(VIEWER_AUTH_KEY) || "null");
      return raw && raw.idToken ? raw : null;
    } catch (e) { return null; }
  }

  function saveViewerAuth() {
    try {
      if (viewerAuth) localStorage.setItem(VIEWER_AUTH_KEY, JSON.stringify(viewerAuth));
      else localStorage.removeItem(VIEWER_AUTH_KEY);
    } catch (e) { /* ignore */ }
  }

  function viewerSignedIn() { return !!(viewerAuth && viewerAuth.idToken); }

  async function ensureViewerToken() {
    if (!viewerSignedIn()) throw new Error("Chưa đăng nhập tài khoản người xem.");
    if (viewerAuth.expiresAt && viewerAuth.expiresAt - 60000 <= Date.now()) {
      if (!viewerAuth.refreshToken) throw new Error("Phiên đăng nhập hết hạn. Đăng nhập lại nhé.");
      const data = await authRequest("accounts:refreshToken", {
        grant_type: "refresh_token", refresh_token: viewerAuth.refreshToken
      });
      viewerAuth.idToken = data.id_token || data.idToken;
      viewerAuth.expiresAt = Date.now() + (Number(data.expires_in || data.expiresIn) || 3600) * 1000;
      saveViewerAuth();
    }
    return viewerAuth.idToken;
  }

  function currentVoteIdentity() {
    return viewerSignedIn() ? viewerAuth.localId : voterToken();
  }

  async function voteIdentity() {
    return currentVoteIdentity();
  }

  function ownerSignedIn() {
    return OWNER_MODE && isOwnerEmail(auth && auth.email);
  }

  function applyViewerUi() {
    const label = $("#account-label");
    const signout = $("#account-signout");
    const signup = $("#account-signup");
    const signin = $("#account-signin");
    const resync = $("#account-resync");
    const owner = ownerSignedIn();
    if (label) label.textContent = owner ? "Quản lý"
      : viewerSignedIn() ? (viewerAuth.displayName || (viewerAuth.email || "Tài khoản").split("@")[0]) : "Đăng nhập";
    const button = $("#account-btn");
    if (button) button.title = owner ? "Đang ở chế độ quản lý — bấm để xem tài khoản"
      : viewerSignedIn() ? viewerAuth.email : "Đăng nhập / tạo tài khoản để bình luận và giữ phiếu vote";
    if (signout) {
      signout.hidden = !viewerSignedIn() && !owner;
      const sameAccount = viewerSignedIn() && owner && isOwnerEmail(viewerAuth.email);
      signout.textContent = viewerSignedIn() && owner && !sameAccount ? "Đăng xuất tất cả"
        : owner ? "Đăng xuất quản lý" : "Đăng xuất";
    }
    if (signup) signup.hidden = viewerSignedIn();
    if (signin) signin.hidden = viewerSignedIn();
    if (resync) resync.hidden = !viewerSignedIn();
    const forgot = $("#account-forgot");
    if (forgot) forgot.hidden = viewerSignedIn();
    const myBtn = $("#my-btn");
    if (myBtn) myBtn.hidden = !viewerSignedIn();
    const changeWrap = $("#account-change-wrap");
    if (changeWrap) changeWrap.hidden = !viewerSignedIn() && !owner;
    const nameWrap = $("#account-name-wrap");
    if (nameWrap) nameWrap.hidden = !viewerSignedIn() && !owner;
    const mergeWrap = $("#account-merge-wrap");
    if (mergeWrap) mergeWrap.hidden = !viewerSignedIn() && !owner;
    renderNameState();
    const reclaimWrap = $("#account-reclaim-wrap");
    if (reclaimWrap) reclaimWrap.hidden = !owner;
    renderReclaimList();
  }

  async function saveViewerProfile() {
    if (!viewerSignedIn()) return;
    const token = await ensureViewerToken();
    const profile = {
      email: viewerAuth.email || "",
      name: viewerAuth.displayName || "",
      legacyToken: voterToken(),
      createdAt: new Date().toISOString()
    };
    const res = await fetch(firebaseUrl(USERS_PATH + "/" + encodeURIComponent(viewerAuth.localId), token), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile)
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
  }

  async function loadViewerProfile() {
    if (!viewerSignedIn()) return;
    try {
      const token = await ensureViewerToken();
      const res = await fetch(firebaseUrl(USERS_PATH + "/" + encodeURIComponent(viewerAuth.localId), token));
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data.name === "string" && data.name.trim()) {
        viewerAuth.displayName = data.name.trim();
        saveViewerAuth();
        ensureNameClaim(viewerAuth.displayName);
      }
    } catch (e) { /* chưa có hồ sơ hoặc lỗi mạng: bỏ qua */ }
  }

  // Biệt danh chỉ đặt 1 lần và không được trùng: tên được "xí chỗ" trong
  // names/{khoá} = uid. Khoá gập dấu tiếng Việt nên "Minh Nhật" và "Minh Nhat"
  // cũng tính là trùng, tránh giả mạo gây nhầm lẫn.
  function nameKey(name) {
    return fold(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  async function claimDisplayName(name) {
    const key = nameKey(name);
    if (!key) throw new Error("Biệt danh chưa hợp lệ. Dùng chữ, số, khoảng trắng hoặc dấu . _ - nhé.");
    const token = await ensureViewerToken();
    const check = await fetch(firebaseUrl("names/" + encodeURIComponent(key)));
    const holder = check.ok ? await check.json() : null;
    if (holder && holder !== viewerAuth.localId) {
      throw new Error("Biệt danh này đã có người dùng rồi. Chọn tên khác nhé.");
    }
    if (holder !== viewerAuth.localId) {
      const put = await fetch(firebaseUrl("names/" + encodeURIComponent(key), token), {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(viewerAuth.localId)
      });
      if (!put.ok) {
        const again = await fetch(firebaseUrl("names/" + encodeURIComponent(key)));
        const now = again.ok ? await again.json() : null;
        if (now && now !== viewerAuth.localId) {
          throw new Error("Biệt danh này đã có người dùng rồi. Chọn tên khác nhé.");
        }
        throw new Error("HTTP " + put.status);
      }
    }
    viewerAuth.displayName = name;
    saveViewerAuth();
    voterNames[viewerAuth.localId] = name;
    await saveViewerProfile();
  }

  // Người đã có biệt danh từ trước khi có tính năng khoá: tự xí chỗ bổ sung, lỗi thì bỏ qua.
  async function ensureNameClaim(name) {
    try {
      const key = nameKey(name);
      if (!key) return;
      const res = await fetch(firebaseUrl("names/" + encodeURIComponent(key)));
      const holder = res.ok ? await res.json() : null;
      if (holder) return;
      const token = await ensureViewerToken();
      await fetch(firebaseUrl("names/" + encodeURIComponent(key), token), {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(viewerAuth.localId)
      });
    } catch (e) { /* bỏ qua */ }
  }

  function renderNameState() {
    const field = $("#account-name-field");
    const btn = $("#account-save-name");
    const cur = $("#account-name-current");
    const name = viewerSignedIn() ? (viewerAuth.displayName || "") : "";
    if (field) field.hidden = !!name;
    if (btn) btn.hidden = !!name;
    if (cur) {
      cur.hidden = !name;
      cur.innerHTML = name ? "Biệt danh của bạn: <b>" + esc(name) + "</b> 🔒" : "";
    }
  }

  async function migrateAnonymousVotes() {
    if (!viewerSignedIn()) return 0;
    const legacy = voterToken();
    const token = await ensureViewerToken();
    let remote = {};
    try {
      const res = await fetch(firebaseUrl(VOTES_PATH));
      if (res.ok) remote = await res.json() || {};
    } catch (e) { remote = {}; }
    const ids = new Set([...Object.keys(myVotes), ...Object.keys(myAnimeVotes)]);
    Object.keys(remote).forEach((voteId) => {
      if (remote[voteId] && typeof remote[voteId][legacy] === "number") ids.add(voteId);
    });
    let moved = 0;
    for (const voteId of ids) {
      const score = remote[voteId] && remote[voteId][legacy];
      if (typeof score !== "number") continue;
      const base = VOTES_PATH + "/" + encodeURIComponent(voteId) + "/";
      const put = await fetch(firebaseUrl(base + encodeURIComponent(viewerAuth.localId), token), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(score)
      });
      if (!put.ok) throw new Error("HTTP " + put.status + " khi chuyển phiếu " + voteId);
      const del = await fetch(firebaseUrl(base + encodeURIComponent(legacy), token), { method: "DELETE" });
      if (!del.ok) throw new Error("HTTP " + del.status + " khi xoá phiếu ẩn danh " + voteId);
      moved++;
    }
    return moved;
  }

  async function syncMyVotesFromServer() {
    if (!VOTES_ENABLED) return;
    try {
      const res = await fetch(firebaseUrl(VOTES_PATH));
      if (!res.ok) return;
      const data = await res.json() || {};
      const identity = await voteIdentity();
      const songs = {};
      const animeVotes = {};
      Object.keys(data).forEach((voteId) => {
        const value = data[voteId] && data[voteId][identity];
        if (typeof value !== "number") return;
        if (voteId.startsWith("anime-")) animeVotes[voteId] = value;
        else songs[voteId] = value;
      });
      // Giữ lại phiếu đã có trên máy nếu server chưa kịp có phiếu của tài khoản
      // (ví dụ lần chuyển phiếu ẩn danh trước đó bị lỗi quyền). Server ưu tiên hơn.
      myVotes = { ...myVotes, ...songs };
      myAnimeVotes = { ...myAnimeVotes, ...animeVotes };
      persistMyVotes("song");
      persistMyVotes("anime");
      justVoted.song.clear();
      justVoted.anime.clear();
      renderAll();
    } catch (e) { /* giữ phiếu đã có trên máy */ }
  }

  async function finishViewerAuth(isNew) {
    applyViewerUi();
    let moved = 0;
    let problem = "";
    try {
      await loadViewerProfile();
      await saveViewerProfile();
      moved = await migrateAnonymousVotes();
      await syncMyVotesFromServer();
    } catch (e) {
      problem = e.message;
    }
    applyViewerUi();
    return { moved, problem };
  }

  async function createViewerAccount(email, password) {
    const data = await authRequest("accounts:signUp", { email, password, returnSecureToken: true });
    viewerAuth = {
      idToken: data.idToken, refreshToken: data.refreshToken,
      localId: data.localId, email: data.email || email,
      expiresAt: Date.now() + (Number(data.expiresIn) || 3600) * 1000
    };
    saveViewerAuth();
    return finishViewerAuth(true);
  }

  async function signInViewer(email, password) {
    const data = await authRequest("accounts:signInWithPassword", { email, password, returnSecureToken: true });
    viewerAuth = {
      idToken: data.idToken, refreshToken: data.refreshToken,
      localId: data.localId, email: data.email || email,
      expiresAt: Date.now() + (Number(data.expiresIn) || 3600) * 1000
    };
    saveViewerAuth();
    return finishViewerAuth(false);
  }

  function signOutViewer(silent) {
    viewerAuth = null;
    saveViewerAuth();
    applyViewerUi();
    if (!silent) toast("Đã đăng xuất tài khoản người xem.");
  }

  function openAccountModal(hint) {
    const modal = $("#account-modal");
    if (!modal) return;
    const note = $("#account-hint");
    if (note) note.textContent = hint || "Tạo tài khoản để bình luận và gửi điểm. Những phiếu bạn đã vote trước đó sẽ tự động chuyển sang tài khoản — không bị mất. Email quản lý dùng nút Đăng nhập để vào bảng quản lý — tài khoản quản lý cũng vote và bình luận như tài khoản thường.";
    const status = $("#account-status");
    if (status) { status.hidden = true; status.textContent = ""; }
    const nameInput = $("#account-display-name");
    if (nameInput) nameInput.value = viewerSignedIn() ? (viewerAuth.displayName || "") : "";
    renderReclaimList();
    modal.hidden = false;
    applyViewerUi();
  }

  function closeAccountModal() {
    const modal = $("#account-modal");
    if (modal) modal.hidden = true;
  }

  async function loadComments() {
    if (!VOTES_ENABLED) return;
    try {
      const [res, likeRes] = await Promise.all([
        fetch(firebaseUrl(COMMENTS_PATH)),
        fetch(firebaseUrl("commentLikes")).catch(() => null)
      ]);
      if (!res.ok) return;
      const data = await res.json() || {};
      if (likeRes && likeRes.ok) {
        try { commentLikes = (await likeRes.json()) || {}; } catch (e) { /* Rules chưa Publish thì bỏ qua tim */ }
      }
      const next = {};
      Object.keys(data).forEach((key) => {
        const node = data[key];
        if (!node || typeof node !== "object") return;
        next[key] = Object.keys(node).map((id) => ({ ...(node[id] || {}), id }))
          .filter((comment) => comment && typeof comment.text === "string")
          .sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
      });
      commentsByItem = next;
      recomputeCommentStats();
      renderAll();
      if (activeComment) renderComments();
    } catch (e) { /* giữ danh sách đã có nếu lỗi mạng */ }
  }

  function commentStatus(message) {
    const box = $("#comment-status");
    if (!box) return;
    box.textContent = message || "";
    box.hidden = !message;
  }

  function openCommentModal(kind, key, title) {
    if (!VOTES_ENABLED) return;
    activeComment = { kind, key, title };
    replyTo = null;
    const heading = $("#comment-title");
    const sub = $("#comment-sub");
    if (heading) heading.textContent = "Bình luận · " + (title || "");
    if (sub) sub.textContent = kind === "anime" ? "Anime" : "Bài hát";
    commentStatus("");
    const modal = $("#comment-modal");
    if (modal) modal.hidden = false;
    renderComments();
  }

  function closeCommentModal() {
    const modal = $("#comment-modal");
    if (modal) modal.hidden = true;
    activeComment = null;
  }

  function likesOf(key, id) {
    return (commentLikes[key] && commentLikes[key][id]) || {};
  }

  function likeCountOf(key, id) {
    return Object.keys(likesOf(key, id)).length;
  }

  function renderComments() {
    if (!activeComment) return;
    const list = $("#comment-list");
    const form = $("#comment-form");
    const login = $("#comment-login");
    const tools = $("#comment-tools");
    if (!list || !form || !login) return;
    const key = activeComment.key;
    const entries = commentsByItem[key] || [];
    const topLevel = entries.filter((comment) => !comment.parent);
    const repliesOf = (id) => entries
      .filter((comment) => comment.parent === id)
      .sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
    const ordered = commentSort === "top"
      ? [...topLevel].sort((a, b) => likeCountOf(key, b.id) - likeCountOf(key, a.id)
        || String(b.at || "").localeCompare(String(a.at || "")))
      : [...topLevel].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

    const signed = viewerSignedIn();
    const uid = signed ? viewerAuth.localId : "";

    const actions = (comment, isReply) => {
      const likes = likesOf(key, comment.id);
      const mine = !!(uid && likes[uid]);
      const count = Object.keys(likes).length;
      const own = !!uid && comment.uid === uid;
      return `<div class="comment-actions">
        <button type="button" class="comment-like${mine ? " is-liked" : ""}" data-like-comment="${esc(comment.id)}" aria-pressed="${mine}" aria-label="Thả tim bình luận${mine ? " (bỏ tim)" : ""}">❤️ <span>${count || ""}</span></button>
        ${isReply ? "" : `<button type="button" class="comment-reply-btn" data-reply-comment="${esc(comment.id)}">↩ Trả lời</button>`}
        ${own ? `<button type="button" class="comment-del" data-delete-comment="${esc(comment.id)}">Xoá</button>` : ""}
      </div>`;
    };

    const replyForm = (comment, name) => {
      if (replyTo !== comment.id) return "";
      return `<form class="reply-form" data-reply-form="${esc(comment.id)}">
        <textarea id="reply-text-${esc(comment.id)}" rows="2" maxlength="500" placeholder="Trả lời ${esc(name)}…"></textarea>
        <div class="reply-actions">
          <button class="btn btn-primary" type="submit">Gửi trả lời</button>
          <button class="btn btn-ghost" type="button" data-cancel-reply="1">Huỷ</button>
        </div>
      </form>`;
    };

    const authorLine = (comment) => {
      const email = String(comment.email || "Người xem");
      const shownName = String(comment.name || "").trim() || email.split("@")[0];
      const when = new Date(comment.at);
      const time = Number.isFinite(when.getTime()) ? when.toLocaleString("vi-VN") : "";
      return { shownName, time, email };
    };

    const html = ordered.map((comment) => {
      const { shownName, time, email } = authorLine(comment);
      const replies = repliesOf(comment.id);
      const replyHtml = replies.map((reply) => {
        const info = authorLine(reply);
        return `<div class="comment-item is-reply">
          <div class="comment-meta"><span><span class="reply-arrow" aria-hidden="true">↳</span> <a class="comment-author${isOwnerEmail(info.email) ? " is-owner" : ""}" href="profile.html?u=${esc(reply.uid || "")}" title="Xem trang cá nhân">${esc(info.shownName)}</a>${isOwnerEmail(info.email) ? ` <span class="comment-owner-tag">Chủ web</span>` : ""} <span class="lv-chip">Lv.${levelOf(reply.uid).level}</span> · ${esc(info.time)}</span></div>
          <p>${esc(reply.text)}</p>
          ${actions(reply, true)}
        </div>`;
      }).join("");
      return `<div class="comment-item">
        <div class="comment-meta"><span><a class="comment-author${isOwnerEmail(email) ? " is-owner" : ""}" href="profile.html?u=${esc(comment.uid || "")}" title="Xem trang cá nhân">${esc(shownName)}</a>${isOwnerEmail(email) ? ` <span class="comment-owner-tag">Chủ web</span>` : ""} <span class="lv-chip">Lv.${levelOf(comment.uid).level}</span> · ${esc(time)}</span></div>
        <p>${esc(comment.text)}</p>
        ${actions(comment, false)}
        ${replyForm(comment, shownName)}
        ${replyHtml ? `<div class="comment-replies">${replyHtml}</div>` : ""}
      </div>`;
    }).join("");

    list.innerHTML = html || '<p class="comment-sub">Chưa có bình luận nào. Hãy là người đầu tiên!</p>';
    const replyCount = entries.length - topLevel.length;
    if (tools) {
      tools.hidden = !entries.length;
      const total = $("#comment-total");
      if (total) total.textContent = topLevel.length + " bình luận" + (replyCount ? " · " + replyCount + " trả lời" : "");
      tools.querySelectorAll("[data-comment-sort]").forEach((chip) => {
        chip.setAttribute("aria-pressed", String(chip.dataset.commentSort === commentSort));
      });
    }
    form.hidden = !signed;
    login.hidden = signed;
  }

  async function toggleCommentLike(id) {
    if (!activeComment) return;
    if (!viewerSignedIn()) { toast("Đăng nhập để thả tim bình luận nhé."); return; }
    const key = activeComment.key;
    const uid = viewerAuth.localId;
    const bucket = (commentLikes[key] = commentLikes[key] || {});
    const set = (bucket[id] = bucket[id] || {});
    const wasLiked = !!set[uid];
    if (wasLiked) delete set[uid]; else set[uid] = true;
    renderComments();
    try {
      const token = await ensureViewerToken();
      const url = firebaseUrl("commentLikes/" + encodeURIComponent(key) + "/" + encodeURIComponent(id) + "/" + encodeURIComponent(uid), token);
      const res = await fetch(url, wasLiked
        ? { method: "DELETE" }
        : { method: "PUT", headers: { "Content-Type": "application/json" }, body: "true" });
      if (!res.ok) throw new Error("HTTP " + res.status);
    } catch (e) {
      if (wasLiked) set[uid] = true; else delete set[uid];
      renderComments();
      toast("Chưa lưu được tim: " + e.message + ". Thử lại nhé.");
    }
  }

  function setCommentSort(value) {
    if (value !== "new" && value !== "top") return;
    commentSort = value;
    renderComments();
  }

  async function postComment(parentId) {
    if (!activeComment || !viewerSignedIn()) return;
    const isReply = !!parentId;
    commentStatus("");
    const input = isReply ? document.getElementById("reply-text-" + parentId) : $("#comment-text");
    if (!input) return;
    const text = String(input.value || "").trim();
    if (!text) { commentStatus("Nhập nội dung bình luận nhé."); return; }
    if (text.length > 500) { commentStatus("Bình luận tối đa 500 ký tự."); return; }
    const button = isReply
      ? document.querySelector('[data-reply-form="' + parentId + '"] button[type="submit"]')
      : $("#comment-submit");
    if (button) button.disabled = true;
    try {
      const token = await ensureViewerToken();
      const id = "c-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
      const url = firebaseUrl(COMMENTS_PATH + "/" + encodeURIComponent(activeComment.key) + "/" + encodeURIComponent(id), token);
      const payload = {
        uid: viewerAuth.localId,
        email: viewerAuth.email || "",
        name: viewerAuth.displayName || "",
        text,
        at: new Date().toISOString()
      };
      if (isReply) payload.parent = parentId;
      const res = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      input.value = "";
      if (isReply) replyTo = null;
      await loadComments();
      toast(isReply ? "Đã gửi trả lời." : "Đã gửi bình luận.");
    } catch (e) {
      commentStatus("Không gửi được bình luận: " + e.message);
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function deleteComment(id) {
    if (!viewerSignedIn() || !activeComment) return;
    if (!window.confirm("Xoá bình luận này?")) return;
    try {
      const token = await ensureViewerToken();
      const url = firebaseUrl(COMMENTS_PATH + "/" + encodeURIComponent(activeComment.key) + "/" + encodeURIComponent(id), token);
      const res = await fetch(url, { method: "DELETE" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      if (replyTo === id) replyTo = null;
      await loadComments();
      toast("Đã xoá bình luận.");
    } catch (e) {
      toast("Không xoá được bình luận: " + e.message);
    }
  }

  // ---------- Trang "Của tôi": bài đã vote, điểm đã cho, bình luận của mình ----------
  // Gộp toàn bộ phiếu (và quyền sở hữu bình luận) từ một tài khoản khác về
  // tài khoản đang đăng nhập. Điểm đã có ở tài khoản hiện tại được giữ nguyên.
  function renderReclaimList() {
    const box = $("#reclaim-list");
    if (!box) return;
    if (!ownerSignedIn() || !viewerSignedIn()) { box.innerHTML = ""; return; }
    const others = Object.entries(voterCounts)
      .filter(([uid]) => uid !== viewerAuth.localId)
      .sort((a, b) => b[1] - a[1]);
    loadVoterNames(others.map(([uid]) => uid));
    box.innerHTML = others.length
      ? others.map(([uid, count]) => {
        const name = String(voterNames[uid] || "").trim() || "Người chấm";
        const kc = voterKindCounts[uid] || { song: 0, anime: 0 };
        return `<div class="my-row">
          <span class="my-row-title">${esc(name)} <small class="my-row-sub">mã ${esc(uid.slice(0, 5))}…</small></span>
          <span class="my-community">${count} phiếu (nhạc ${kc.song} · anime ${kc.anime})</span>
          <button type="button" class="my-del" data-reclaim="${esc(uid)}" data-count="${count}">Chuyển về tài khoản của tôi</button>
        </div>`;
      }).join("")
      : '<p class="comment-sub">Không có danh tính nào khác. Mọi phiếu đã thuộc tài khoản này.</p>';
  }

  async function mergeVotesFrom(oldEmail, oldPassword) {
    const data = await authRequest("accounts:signInWithPassword", {
      email: oldEmail, password: oldPassword, returnSecureToken: true
    });
    const oldUid = data.localId;
    const oldToken = data.idToken;
    if (!oldUid || !oldToken) throw new Error("Không lấy được thông tin tài khoản cũ.");
    if (oldUid === viewerAuth.localId) throw new Error("Đó chính là tài khoản đang đăng nhập rồi.");
    const myToken = await ensureViewerToken();
    return moveVotesAndComments(oldUid, oldToken, myToken, (done, total) => {
      accountStatus("Đang gộp phiếu… " + done + "/" + total);
    });
  }

  // Chủ web thu hồi phiếu từ một danh tính cũ không còn đăng nhập được nữa
  // (ví dụ tài khoản từng bị xoá/tạo lại nên đổi mã). Xoá được nhờ quyền chủ web trong Rules.
  async function reclaimVotesFrom(oldUid) {
    if (!ownerSignedIn() || !viewerSignedIn()) throw new Error("Cần đăng nhập quản lý trước.");
    if (oldUid === viewerAuth.localId) throw new Error("Đó chính là tài khoản đang đăng nhập rồi.");
    const myToken = await ensureViewerToken();
    return moveVotesAndComments(oldUid, myToken, myToken, (done, total) => {
      accountStatus("Đang chuyển phiếu… " + done + "/" + total);
    });
  }

  async function moveVotesAndComments(oldUid, deleteToken, myToken, onProgress) {
    const myUid = viewerAuth.localId;
    let moved = 0, kept = 0, commentsMoved = 0, deleteFailed = 0, failed = 0;

    const votesRes = await fetch(firebaseUrl(VOTES_PATH));
    const allVotes = (votesRes.ok && await votesRes.json()) || {};
    const work = Object.entries(allVotes)
      .filter(([, votes]) => votes && typeof votes[oldUid] === "number");
    let done = 0;
    // Chạy 5 phiếu một đợt cho nhanh; một phiếu lỗi không dừng cả quá trình,
    // bấm chạy lại sẽ tiếp tục phần còn dở.
    for (let i = 0; i < work.length; i += 5) {
      await Promise.all(work.slice(i, i + 5).map(async ([voteId, votes]) => {
        try {
          if (typeof votes[myUid] !== "number") {
            const put = await fetch(firebaseUrl(VOTES_PATH + "/" + encodeURIComponent(voteId) + "/" + encodeURIComponent(myUid), myToken), {
              method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(votes[oldUid])
            });
            if (!put.ok) throw new Error("HTTP " + put.status);
            moved++;
          } else kept++;
          const del = await fetch(firebaseUrl(VOTES_PATH + "/" + encodeURIComponent(voteId) + "/" + encodeURIComponent(oldUid), deleteToken), { method: "DELETE" });
          if (!del.ok) deleteFailed++;
        } catch (e) { failed++; }
        done++;
        if (onProgress) onProgress(done, work.length);
      }));
    }

    const commentsRes = await fetch(firebaseUrl(COMMENTS_PATH));
    const allComments = (commentsRes.ok && await commentsRes.json()) || {};
    for (const [itemKey, entries] of Object.entries(allComments)) {
      for (const [id, comment] of Object.entries(entries || {})) {
        if (!comment || comment.uid !== oldUid) continue;
        try {
          const put = await fetch(firebaseUrl(COMMENTS_PATH + "/" + encodeURIComponent(itemKey) + "/" + encodeURIComponent(id), myToken), {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...comment, uid: myUid })
          });
          if (put.ok) commentsMoved++;
        } catch (e) { /* bình luận nào lỗi thì bỏ qua, chạy lại sau */ }
      }
    }

    await syncMyVotesFromServer();
    await loadComments();
    await loadRatings();
    renderAll();
    return { moved, kept, commentsMoved, deleteFailed, failed };
  }

  function myEntries(kind) {
    const mine = kind === "anime" ? myAnimeVotes : myVotes;
    const list = kind === "anime" ? anime : songs;
    return Object.entries(mine)
      .map(([key, score]) => {
        const item = list.find((it) => voteKey(it, kind) === key);
        return item ? { key, score: Number(score), item } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score || String(a.item.title).localeCompare(String(b.item.title)));
  }

  function myComments() {
    if (!viewerSignedIn()) return [];
    const out = [];
    Object.entries(commentsByItem).forEach(([key, entries]) => {
      (entries || []).forEach((comment) => {
        if (comment.uid === viewerAuth.localId) {
          out.push({ key, kind: key.startsWith("anime-") ? "anime" : "song", ...comment });
        }
      });
    });
    return out.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
  }

  function gotoItem(kind, key) {
    closeMyModal();
    const here = kind === "song" ? HAS_MUSIC : HAS_ANIME;
    if (here) {
      window.location.hash = "#item=" + kind + ":" + encodeURIComponent(key);
      applyDeepLink();
    } else {
      window.location.href = (kind === "song" ? "index.html" : "anime.html") + "#item=" + kind + ":" + encodeURIComponent(key);
    }
  }

  async function deleteMyComment(key, id) {
    if (!viewerSignedIn()) return;
    if (!window.confirm("Xoá bình luận này?")) return;
    try {
      const token = await ensureViewerToken();
      const url = firebaseUrl(COMMENTS_PATH + "/" + encodeURIComponent(key) + "/" + encodeURIComponent(id), token);
      const res = await fetch(url, { method: "DELETE" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      await loadComments();
      renderMyPage();
      toast("Đã xoá bình luận.");
    } catch (e) { toast("Không xoá được bình luận: " + e.message); }
  }

  async function loadVoterNames(uids) {
    const missing = (uids || []).filter((uid) => !(uid in voterNames) && !voterNameAsked.has(uid));
    if (!missing.length) return;
    missing.forEach((uid) => voterNameAsked.add(uid));
    await Promise.all(missing.map(async (uid) => {
      try {
        const res = await fetch(firebaseUrl(USERS_PATH + "/" + encodeURIComponent(uid) + "/name"));
        voterNames[uid] = res.ok ? String((await res.json()) || "") : "";
      } catch (e) { voterNames[uid] = ""; }
    }));
    const modal = $("#my-modal");
    if (modal && !modal.hidden) renderMyPage();
    renderReclaimList();
  }

  // Số mục trong Tier List của chính mình (đọc công khai, phục vụ huy hiệu).
  let myTierCache = { uid: "", count: 0, loaded: false };
  function loadMyTierItems(uid) {
    if (!FIREBASE_URL || !uid) return;
    if (myTierCache.uid === uid && myTierCache.loaded) return;
    myTierCache = { uid, count: 0, loaded: false };
    fetch(firebaseUrl("users/" + encodeURIComponent(uid) + "/tierlist"))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const tiers = data && Array.isArray(data.tiers) ? data.tiers : [];
        myTierCache = {
          uid,
          count: tiers.reduce((sum, tier) => sum + (Array.isArray(tier.items) ? tier.items.length : 0), 0),
          loaded: true
        };
        renderMyPage();
      })
      .catch(() => {
        myTierCache = { uid, count: 0, loaded: true };
        renderMyPage();
      });
  }

  function renderMyPage() {
    const box = $("#my-content");
    if (!box) return;
    if (!viewerSignedIn()) {
      box.innerHTML = '<p class="comment-sub">Đăng nhập để xem các bài bạn đã vote và bình luận của bạn.</p>';
      return;
    }
    const songEntries = myEntries("song");
    const animeEntries = myEntries("anime");
    const comments = myComments();
    const avgOf = (entries) => entries.length
      ? fmt(entries.reduce((sum, e) => sum + e.score, 0) / entries.length) : "—";
    const rowFor = (kind) => (entry) => {
      const table = kind === "anime" ? animeRatings : ratings;
      const rating = table[entry.key];
      const community = rating && rating.count ? fmt(rating.avg) + " (" + rating.count + " lượt)" : "chưa có";
      const sub = kind === "anime"
        ? [entry.item.alt, animeStatus(entry.item)].filter(Boolean).join(" · ")
        : [entry.item.artist, entry.item.genre].filter(Boolean).join(" · ");
      return `<div class="my-row">
        <button type="button" class="my-goto" data-my-goto="${kind}" data-key="${esc(entry.key)}">
          <span class="my-row-title">${esc(entry.item.title)}</span>
          <span class="my-row-sub">${esc(sub)}</span>
        </button>
        <span class="my-score" title="Điểm của bạn">Bạn: <b>${fmt(entry.score)}</b></span>
        <span class="my-community" title="Điểm trung bình cộng đồng">TB: ${esc(community)}</span>
      </div>`;
    };
    // --- Số liệu vui + người chấm tích cực (tính từ toàn bộ phiếu cộng đồng) ---
    const allEntries = [
      ...Object.entries(ratings).map(([key, v]) => ({ key, ...v, kind: "song" })),
      ...Object.entries(animeRatings).map(([key, v]) => ({ key, ...v, kind: "anime" }))
    ];
    const totalVotes = allEntries.reduce((sum, e) => sum + e.count, 0);
    const communityAvg = totalVotes
      ? fmt(allEntries.reduce((sum, e) => sum + e.avg * e.count, 0) / totalVotes) : "—";
    const totalItems = songs.length + anime.length;
    const votedItems = allEntries.length;
    const mostVoted = allEntries.slice().sort((a, b) => b.count - a.count)[0];
    const mostVotedItem = mostVoted ? findLinkedItem(mostVoted.kind, mostVoted.key) : null;
    const histMax = Math.max(1, ...Object.values(voteHistogram));
    const histRows = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((score) => {
      const count = voteHistogram[score] || 0;
      return `<div class="hist-row"><span class="hist-score">${score}</span><span class="hist-bar"><span style="width:${Math.round(count / histMax * 100)}%"></span></span><span class="hist-count">${count}</span></div>`;
    }).join("");
    loadMyTierItems(viewerAuth.localId);
    if (viewerAuth.displayName) voterNames[viewerAuth.localId] = viewerAuth.displayName;
    const topVoters = Object.entries(voterCounts)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5);
    loadVoterNames(topVoters.map(([uid]) => uid));
    const medals = ["🥇", "🥈", "🥉", "4.", "5."];
    const voterRow = ([uid, count], i) => {
      const isMe = uid === viewerAuth.localId;
      const name = String(voterNames[uid] || "").trim()
        || (isMe ? (viewerAuth.displayName || "Bạn") : "Người chấm " + uid.slice(0, 5));
      return `<div class="my-row${isMe ? " is-me" : ""}">
        <span class="voter-medal">${medals[i]}</span>
        <span class="my-row-title">${esc(name)}${isMe ? " (Bạn)" : ""}</span>
        <span class="lv-chip">Lv.${levelOf(uid).level}</span>
        <span class="my-community">${count} phiếu</span>
      </div>`;
    };
    const commentRow = (comment) => {
      const item = findLinkedItem(comment.kind, comment.key);
      const when = new Date(comment.at);
      const time = Number.isFinite(when.getTime()) ? when.toLocaleString("vi-VN") : "";
      return `<div class="my-row my-comment-row">
        <button type="button" class="my-goto" data-my-goto="${comment.kind}" data-key="${esc(comment.key)}">
          <span class="my-row-title">${esc(item ? item.title : comment.key)}</span>
          <span class="my-row-sub">${esc(time)}</span>
          <span class="my-comment-text">${esc(comment.text)}</span>
        </button>
        <button type="button" class="my-del" data-my-del="${esc(comment.id)}" data-key="${esc(comment.key)}">Xoá</button>
      </div>`;
    };
    const myLevel = levelOf(viewerAuth.localId);
    try {
      const seen = Number(localStorage.getItem("soricia.my.level.seen") || 0);
      if (seen && myLevel.level > seen && Math.floor((seen - 1) / 5) < Math.floor((myLevel.level - 1) / 5)) {
        toast("⚡ ĐỘT PHÁ! Bạn đã tiến vào cảnh giới " + myLevel.emoji + " " + myLevel.realm + "!");
      }
      if (myLevel.level !== seen) localStorage.setItem("soricia.my.level.seen", String(myLevel.level));
    } catch (e) { /* bỏ qua nếu không lưu được */ }
    box.innerHTML = `
      <div class="level-box">
        <div class="level-head"><span class="lv-badge">Lv.${myLevel.level}</span><b>${esc(myLevel.title)}</b><span class="level-exp">${myLevel.exp} EXP</span></div>
        <div class="hist-bar level-bar"><span style="width:${Math.round(myLevel.progress * 100)}%"></span></div>
        <p class="my-row-sub">${myLevel.breakthroughNext
          ? "⚡ Còn " + (myLevel.next - myLevel.exp) + " EXP nữa là <b>ĐỘT PHÁ</b> lên " + esc(myLevel.nextRealmName) + "!"
          : "Còn " + (myLevel.next - myLevel.exp) + " EXP nữa là lên Lv." + (myLevel.level + 1)} · Vote +${EXP_PER_VOTE} EXP/phiếu · Bình luận đầu tiên ở mỗi bài +${EXP_PER_COMMENT_ITEM} EXP</p>
        <div class="my-actions">
          <a class="btn btn-ghost" href="profile.html?u=${esc(viewerAuth.localId)}" target="_blank" rel="noopener">👤 Trang cá nhân của bạn</a>
          <a class="btn btn-ghost" href="tierlist.html" target="_blank" rel="noopener">🏆 Tier List của bạn</a>
          <button type="button" class="btn btn-ghost" data-copy-profile="${esc(viewerAuth.localId)}">🔗 Copy link cá nhân</button>
        </div>
      </div>
      <div class="my-stats">
        <span>🎵 Đã vote <b>${songEntries.length}</b> bài hát (TB ${avgOf(songEntries)})</span>
        <span>🎬 Đã vote <b>${animeEntries.length}</b> anime (TB ${avgOf(animeEntries)})</span>
        <span>💬 <b>${comments.length}</b> bình luận</span>
      </div>
      ${(() => {
        if (!window.SORICIA_BADGES) return "";
        let eggFound = false;
        try { eggFound = !!localStorage.getItem("soricia.egg.v1"); } catch (e) { eggFound = false; }
        return window.SORICIA_BADGES.renderHtml({
          votes: songEntries.length,
          anime: animeEntries.length,
          comments: comments.length,
          level: myLevel.level,
          tierItems: myTierCache.uid === viewerAuth.localId ? myTierCache.count : 0,
          egg: eggFound
        }, { includeLocal: true, title: "Huy hiệu của bạn" });
      })()}
      <h3 class="my-heading">Bài hát tôi đã vote</h3>
      ${songEntries.length ? songEntries.map(rowFor("song")).join("") : '<p class="comment-sub">Bạn chưa vote bài hát nào. Ra danh sách nghe và chấm thử nhé!</p>'}
      <h3 class="my-heading">Anime tôi đã vote</h3>
      ${animeEntries.length ? animeEntries.map(rowFor("anime")).join("") : '<p class="comment-sub">Bạn chưa vote anime nào.</p>'}
      <h3 class="my-heading">Bình luận của tôi</h3>
      ${comments.length ? comments.map(commentRow).join("") : '<p class="comment-sub">Bạn chưa viết bình luận nào.</p>'}
      <h3 class="my-heading">🌐 Số liệu vui của Soricia</h3>
      <div class="my-stats">
        <span>🗳 Tổng <b>${totalVotes}</b> phiếu cộng đồng</span>
        <span>⭐ Điểm TB cộng đồng: <b>${communityAvg}</b></span>
        <span>📚 <b>${votedItems}/${totalItems}</b> mục đã có người chấm</span>
        ${mostVotedItem ? `<span>🔥 Được chấm nhiều nhất: <b>${esc(mostVotedItem.title)}</b> (${mostVoted.count} phiếu)</span>` : ""}
      </div>
      <div class="hist" aria-label="Phân bố điểm cộng đồng">${totalVotes ? histRows : '<p class="comment-sub">Chưa có phiếu nào để thống kê.</p>'}</div>
      <h3 class="my-heading">🏆 Người chấm tích cực</h3>
      ${topVoters.length ? topVoters.map(voterRow).join("") : '<p class="comment-sub">Chưa có ai chấm điểm. Hãy là người đầu tiên!</p>'}
    `;
  }

  function openMyModal() {
    const modal = $("#my-modal");
    if (!modal) return;
    renderMyPage();
    modal.hidden = false;
  }

  function closeMyModal() {
    const modal = $("#my-modal");
    if (modal) modal.hidden = true;
  }

  function isOwnerEmail(email) {
    const owner = String(CONFIG.ownerEmail || "").trim().toLowerCase();
    return !!owner && String(email || "").trim().toLowerCase() === owner;
  }

  function viewerSyncMessage(action, problem) {
    const text = String(problem || "");
    const permissionIssue = /HTTP 401|HTTP 403|permission/i.test(text);
    if (action === "resync") {
      return permissionIssue
        ? "Hiện web chưa lưu được phiếu. Bạn vẫn xem bình thường — thử lại sau hoặc báo chủ web nếu lỗi kéo dài."
        : "Chưa đồng bộ được phiếu. Vui lòng thử lại sau.";
    }
    if (permissionIssue) {
      return action === "signup"
        ? "Tài khoản đã tạo, nhưng hiện web chưa lưu được phiếu và bình luận. Bạn vẫn xem bình thường — thử lại sau, hoặc báo chủ web nếu lỗi kéo dài."
        : "Đăng nhập thành công, nhưng hiện web chưa lưu được phiếu và bình luận. Bạn vẫn xem bình thường — thử lại sau, hoặc báo chủ web nếu lỗi kéo dài.";
    }
    return action === "signup"
      ? "Tài khoản đã tạo nhưng chưa đồng bộ được phiếu cũ. Vui lòng đăng xuất rồi đăng nhập lại."
      : "Đã đăng nhập nhưng chưa đồng bộ được phiếu cũ. Vui lòng đăng xuất rồi đăng nhập lại.";
  }

  function accountStatus(message, kind) {
    const box = $("#account-status");
    if (!box) return;
    box.textContent = message || "";
    box.hidden = !message;
    box.classList.toggle("is-success", kind === "success");
  }

  function passwordProblemMessage(problem) {
    const text = String(problem || "");
    if (/EMAIL_NOT_FOUND/i.test(text)) return "Không tìm thấy tài khoản với email này.";
    if (/WEAK_PASSWORD/i.test(text)) return "Mật khẩu cần ít nhất 6 ký tự.";
    if (/TOKEN_EXPIRED|INVALID_ID_TOKEN|USER_NOT_FOUND/i.test(text)) return "Phiên đăng nhập đã hết hạn. Đăng xuất rồi đăng nhập lại nhé.";
    if (/INVALID_EMAIL/i.test(text)) return "Email chưa đúng định dạng.";
    return text.replace(/^HTTP \d+.*$/, "Có lỗi mạng. Thử lại sau nhé.") || "Có lỗi xảy ra. Thử lại sau nhé.";
  }

  async function sendPasswordReset(email) {
    await authRequest("accounts:sendOobCode", { requestType: "PASSWORD_RESET", email });
  }

  // Đổi mật khẩu cho tài khoản đang đăng nhập: ưu tiên tài khoản người xem, không thì tài khoản quản lý.
  async function changeAccountPassword(newPassword) {
    if (viewerSignedIn()) {
      const token = await ensureViewerToken();
      const data = await authRequest("accounts:update", { idToken: token, password: newPassword, returnSecureToken: true });
      if (data.idToken) {
        viewerAuth.idToken = data.idToken;
        viewerAuth.refreshToken = data.refreshToken || viewerAuth.refreshToken;
        viewerAuth.expiresAt = Date.now() + (Number(data.expiresIn) || 3600) * 1000;
        saveViewerAuth();
      }
      return "viewer";
    }
    if (ownerSignedIn()) {
      const token = await ensureAuth();
      const data = await authRequest("accounts:update", { idToken: token, password: newPassword, returnSecureToken: true });
      if (data.idToken) {
        auth.idToken = data.idToken;
        auth.refreshToken = data.refreshToken || auth.refreshToken;
        auth.expiresAt = Date.now() + (Number(data.expiresIn) || 3600) * 1000;
        saveAuth();
      }
      return "owner";
    }
    throw new Error("Chưa đăng nhập tài khoản nào.");
  }

  // Tài khoản quản lý cũng là một tài khoản Firebase thường: nối phiên quản lý
  // sang phiên người xem (cùng email) để vote, bình luận và đồng bộ phiếu dùng
  // chung mọi tính năng. Nếu đang đăng nhập một tài khoản thường khác thì giữ
  // nguyên tài khoản đó, không ghi đè.
  async function mirrorOwnerToViewer() {
    if (!ownerSignedIn()) return;
    if (viewerSignedIn()) return;
    let localId = auth.localId;
    if (!localId && auth.idToken) {
      try {
        const data = await authRequest("accounts:lookup", { idToken: auth.idToken });
        localId = data.users && data.users[0] && data.users[0].localId;
        if (localId) { auth.localId = localId; saveAuth(); }
      } catch (e) { /* vẫn dùng được tính năng quản trị nếu không lấy được mã tài khoản */ }
    }
    if (!localId) return;
    viewerAuth = {
      idToken: auth.idToken,
      refreshToken: auth.refreshToken,
      email: auth.email,
      localId,
      expiresAt: auth.expiresAt
    };
    saveViewerAuth();
    applyViewerUi();
  }

  async function signInOwner(email, password) {
    const data = await authRequest("accounts:signInWithPassword", {
      email, password, returnSecureToken: true
    });
    if (!isOwnerEmail(data.email || email)) throw new Error("Email này không có quyền quản lý.");
    auth = {
      idToken: data.idToken,
      refreshToken: data.refreshToken,
      email: data.email || email,
      localId: data.localId,
      expiresAt: Date.now() + (Number(data.expiresIn) || 3600) * 1000
    };
    saveAuth();
    OWNER_MODE = true;
    managerVisible = true;
    applyOwnerUi();
    applyViewerUi();
    renderAll();
    await mirrorOwnerToViewer();
    if (viewerSignedIn() && isOwnerEmail(viewerAuth.email)) await finishViewerAuth(false);
    await pullRemoteCollection();
  }

  function signOutOwner(silent) {
    auth = null;
    saveAuth();
    OWNER_MODE = false;
    const params = new URLSearchParams(window.location.search);
    managerVisible = params.has("admin") && params.get("admin") !== "0";
    applyOwnerUi();
    applyViewerUi();
    renderAll();
    if (!silent) toast("Đã đăng xuất chủ web.");
  }

  function applyOwnerUi() {
    document.body.classList.toggle("owner-mode", OWNER_MODE);
    const manage = $("#manage-btn");
    if (manage) manage.hidden = !managerVisible;
    document.querySelectorAll("[data-open-editor]").forEach((btn) => { btn.hidden = !OWNER_MODE; });
    document.querySelectorAll(".owner-only").forEach((el) => { el.hidden = !OWNER_MODE; });
    const box = $("#auth-box");
    if (box) box.hidden = !managerVisible || !AUTH_ENABLED;
    const tabs = document.querySelector(".panel-tabs");
    if (tabs) tabs.hidden = !OWNER_MODE;
    const signin = $("#auth-signin");
    if (signin) signin.hidden = OWNER_MODE;
    const signout = $("#auth-signout");
    if (signout) signout.hidden = !OWNER_MODE;
    const publish = $("#auth-publish");
    if (publish) publish.hidden = !OWNER_MODE;
    const status = $("#auth-status");
    if (status && !OWNER_MODE) { status.hidden = true; status.textContent = ""; }
    renderHistory();
  }

  function findLinkedItem(kind, key) {
    const list = kind === "song" ? songs : anime;
    return list.find((item) => voteKey(item, kind) === key || songKey(item) === key);
  }

  function applyDeepLink() {
    const match = String(window.location.hash || "").match(/^#item=(song|anime):(.+)$/);
    if (!match) return;
    const kind = match[1];
    const key = decodeURIComponent(match[2]);
    const item = findLinkedItem(kind, key);
    if (!item) return;
    const prefix = kind === "song" ? "song" : "anime";
    state[prefix + "VoteFilter"] = "all";
    state[prefix + "Query"] = "";
    if (kind === "song") {
      const genre = genresOf(item)[0] || defaultMusicGenre();
      state.songGenre = genre;
      writeGenreUrl(genre, false, true);
    } else {
      state.animeGenre = "Tất cả";
      state.animeStatusFilter = "Tất cả";
    }
    const input = $("#" + prefix + "-search");
    if (input) input.value = "";
    renderAll();
    const target = [...document.querySelectorAll("[data-item-id]")]
      .find((el) => el.getAttribute("data-item-id") === item.id);
    if (target) {
      target.classList.add("is-linked");
      if (target.scrollIntoView) target.scrollIntoView({ block: "center", behavior: "smooth" });
      window.setTimeout(() => target.classList.remove("is-linked"), 3500);
    }
  }

  // Mở thẻ chia sẻ (ảnh 1080×1080 vẽ trên máy) nếu trang có tải module share-card.js.
  function shareCardPayload(kind, key, item, url) {
    const rating = (kind === "anime" ? animeRatings : ratings)[key];
    const community = rating && rating.count ? fmt(rating.avg) : null;
    const own = item && item.score != null ? fmt(item.score) : null;
    const genre = genresOf(item || {})[0] || (kind === "anime" ? "Anime" : "Phonk");
    return {
      kind,
      title: item ? item.title : "Soricia",
      subtitle: kind === "anime"
        ? [item && (item.alt || item.note), genre].filter(Boolean).join(" · ")
        : [item && item.artist, genre].filter(Boolean).join(" · "),
      badge: genre,
      score: community || own || "",
      scoreLabel: community ? "điểm cộng đồng" : own ? "điểm gốc" : "",
      cover: item ? displayImage(item) : null,
      text: item
        ? kind === "anime"
          ? "“" + item.title + "” — " + (community || own || "—") + " điểm trên Soricia"
          : "“" + item.title + "”" + (item.artist ? " — " + item.artist : "") + " trên Soricia"
        : "Soricia — nhạc và anime do cộng đồng chấm điểm",
      url
    };
  }

  async function copyShareLink(kind, key) {
    const url = window.location.origin + window.location.pathname + "#item=" + kind + ":" + encodeURIComponent(key);
    const item = findLinkedItem(kind, key);
    if (window.SORICIA_SHARE && item) {
      window.SORICIA_SHARE.open(shareCardPayload(kind, key, item, url));
      return;
    }
    // Trên điện thoại ưu tiên hộp chia sẻ có sẵn của máy (Zalo, Messenger…), không thì copy link.
    if (navigator.share) {
      const item = findLinkedItem(kind, key);
      try {
        await navigator.share({ title: item ? item.title : "Soricia", url });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return;
      }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement("textarea");
        input.value = url;
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        input.remove();
      }
      toast("Đã copy link chia sẻ.");
    } catch (e) {
      window.prompt("Copy link này:", url);
    }
  }

  async function copyProfileLink(uid) {
    const url = window.location.origin + window.location.pathname.replace(/[^/]*$/, "")
      + "profile.html?u=" + encodeURIComponent(uid);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement("textarea");
        input.value = url;
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        input.remove();
      }
      toast("Đã copy link trang cá nhân.");
    } catch (e) {
      window.prompt("Copy link này:", url);
    }
  }

  async function checkRemoteUpdates() {
    if (!AUTH_ENABLED || !FIREBASE_URL || !COLLECTION_PATH) return;
    try {
      const res = await fetch(firebaseUrl(COLLECTION_PATH + "/version"));
      if (!res.ok) return;
      const version = await res.json();
      if (!version || version === currentVersion) return;
      if (document.body.classList.contains("panel-open")) {
        pendingRemoteVersion = version;
        const banner = $("#remote-banner");
        if (banner) {
          $("#remote-banner-text").textContent = "Có dữ liệu mới trên Firebase. Tải bản mới để xem.";
          banner.hidden = false;
        }
        return;
      }
      pendingRemoteVersion = null;
      await pullRemoteCollection();
      applyDeepLink();
    } catch (e) { /* bỏ qua lỗi mạng, thử lại lần sau */ }
  }

  async function runHealthCheck() {
    const out = $("#health-result");
    if (!out) return;
    out.hidden = false;
    out.textContent = "Đang kiểm tra…";
    if (!AUTH_ENABLED || !FIREBASE_URL || !COLLECTION_PATH) {
      out.textContent = "Firebase chưa được cấu hình trong data/config.js.";
      return;
    }
    const lines = [];
    let readOk = false;
    let remoteCount = "?";
    try {
      const res = await fetch(firebaseUrl(COLLECTION_PATH));
      readOk = res.ok;
      if (res.ok) {
        const data = await res.json();
        remoteCount = ((data && data.songs) || []).length + ((data && data.anime) || []).length;
      }
    } catch (e) { /* hiển thị lỗi bên dưới */ }
    lines.push((readOk ? "✓" : "✗") + " Đọc dữ liệu công khai: " + (readOk ? "OK" : "thất bại — kiểm tra Rules đã Publish chưa"));
    lines.push("Số mục: trên web " + (songs.length + anime.length) + " · trên Firebase " + remoteCount);
    lines.push("Lần đồng bộ cuối: " + (lastSyncAt ? new Date(lastSyncAt).toLocaleString("vi-VN") : "chưa có trong phiên này"));
    const key = COLLECTION_PATH + "/__healthcheck";
    try {
      const token = await ensureAuth();
      const res = await fetch(firebaseUrl(key, token), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ at: new Date().toISOString() })
      });
      if (res.ok) {
        lines.push("✓ Ghi dữ liệu chủ web: OK — Rules đã đúng.");
        try { await fetch(firebaseUrl(key, token), { method: "DELETE" }); } catch (e) { /* key tạm tự bị ghi đè lần sau */ }
      } else {
        lines.push("✗ Ghi dữ liệu: HTTP " + res.status + " — cần đăng nhập đúng chủ web và Publish Rules.");
      }
    } catch (e) {
      lines.push("✗ Ghi dữ liệu: " + e.message + " — hãy đăng nhập chủ web trước.");
    }
    out.textContent = lines.join("\n");
  }

  async function publicCollection(collection) {
    const source = collection || { songs, anime };
    const clean = async (item) => {
      const { id, index, ...rest } = item;
      if (isIdbImage(rest.image)) rest.image = (await getImage(rest.image)) || null;
      return rest;
    };
    return {
      version: currentVersion,
      profile: SEED.profile || {},
      songs: await Promise.all(source.songs.map(clean)),
      anime: await Promise.all(source.anime.map(clean))
    };
  }

  async function pullRemoteCollection() {
    if (!AUTH_ENABLED || !FIREBASE_URL || !COLLECTION_PATH) return;
    try {
      const res = await fetch(firebaseUrl(COLLECTION_PATH));
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !Array.isArray(data.songs) || !Array.isArray(data.anime)) return;
      if (data.version) currentVersion = data.version;
      lastSyncAt = Date.now();
      songs = normalize(data.songs, "song");
      anime = normalize(data.anime, "anime");
      await stashDataImages();
      await hydrateImageCache();
      save();
      renderAll();
      applyDeepLink();
    } catch (e) {
      console.warn("Không tải được danh sách từ Firebase:", e);
    }
  }

  async function pushRemoteCollection(collection) {
    if (!AUTH_ENABLED || !COLLECTION_PATH) return false;
    const token = await ensureAuth();
    const res = await fetch(firebaseUrl(COLLECTION_PATH, token), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(await publicCollection(collection))
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return true;
  }

  async function loadRatings() {
    if (!VOTES_ENABLED) return;
    ratingsStatus = "loading";
    await loadVoteTimes();
    try {
      const res = await fetch(firebaseUrl(VOTES_PATH));
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const nextSongs = {};
      const nextAnime = {};
      const nextCounts = {};
      const nextKindCounts = {};
      const nextHist = {};
      Object.entries(data && typeof data === "object" ? data : {}).forEach(([voteId, votes]) => {
        const pairs = Object.entries(votes && typeof votes === "object" ? votes : {})
          .map(([voter, raw]) => [voter, Number(raw)])
          .filter(([, n]) => n >= 1 && n <= 10);
        pairs.forEach(([voter, n]) => {
          nextCounts[voter] = (nextCounts[voter] || 0) + 1;
          const kc = nextKindCounts[voter] || (nextKindCounts[voter] = { song: 0, anime: 0 });
          kc[voteId.startsWith("anime-") ? "anime" : "song"]++;
          const bucket = Math.round(n);
          nextHist[bucket] = (nextHist[bucket] || 0) + 1;
        });
        const scores = pairs.map(([, n]) => n);
        if (!scores.length) return;
        const entry = {
          avg: scores.reduce((a, b) => a + b, 0) / scores.length,
          count: scores.length
        };
        if (voteId.startsWith("anime-")) nextAnime[voteId] = entry;
        else nextSongs[voteId] = entry;
      });
      const unchanged = ratingsStatus !== "error"
        && JSON.stringify(nextSongs) === JSON.stringify(ratings)
        && JSON.stringify(nextAnime) === JSON.stringify(animeRatings);
      ratings = nextSongs;
      animeRatings = nextAnime;
      voterCounts = nextCounts;
      voterKindCounts = nextKindCounts;
      voteHistogram = nextHist;
      ratingsStatus = "ready";
      if (unchanged) return; // don't wipe what a visitor is typing
    } catch (e) {
      ratingsStatus = "error";
      console.warn("Không tải được điểm bình chọn:", e);
    }
    renderSongs();
    renderAnime();
  }

  async function submitVote(kind, songId, score) {
    if (!VOTES_ENABLED) return;
    if (!viewerSignedIn()) {
      openAccountModal("Đăng nhập hoặc tạo tài khoản để gửi điểm. Phiếu bạn đã vote trước đó sẽ được giữ lại.");
      return;
    }
    const mine = kind === "anime" ? myAnimeVotes : myVotes;
    const drafts = kind === "anime" ? animeVoteDrafts : voteDrafts;
    const changing = mine[songId] != null;
    const voteId = songId; // voteKey() already namespaces anime entries.
    try {
      const token = await ensureViewerToken();
      const res = await fetch(firebaseUrl(VOTES_PATH + "/" + encodeURIComponent(voteId) + "/" + encodeURIComponent(viewerAuth.localId), token), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(score)
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      // Đóng dấu thời gian để tính bảng xếp hạng tuần/tháng.
      // Lỗi ở bước này (ví dụ Rules chưa mở `voteTimes`) không được làm hỏng phiếu.
      try {
        await fetch(firebaseUrl(VOTE_TIMES_PATH + "/" + encodeURIComponent(voteId) + "/" + encodeURIComponent(viewerAuth.localId), token), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Date.now())
        });
      } catch (e) { /* bỏ qua */ }
      mine[songId] = score;
      persistMyVotes(kind);
      delete drafts[songId];
      justVoted[kind].add(songId);
      toast(changing ? "Đã cập nhật điểm của bạn: " + score + "." : "Đã ghi " + score + " điểm. Cảm ơn!");
      await loadRatings();
      (kind === "anime" ? renderAnime : renderSongs)(false);
    } catch (e) {
      toast("Không gửi được điểm" + (e.message.includes("HTTP") ? " (" + e.message + ")" : "")
        + ". Thử đăng xuất rồi đăng nhập lại, hoặc báo chủ web nếu lỗi kéo dài.");
    }
  }

  function scoreBlock(song, kind = "song") {
    const key = voteKey(song, kind);
    const table = kind === "anime" ? animeRatings : ratings;
    const mine = kind === "anime" ? myAnimeVotes : myVotes;
    const drafts = kind === "anime" ? animeVoteDrafts : voteDrafts;
    const view = kind === "anime" ? state.animeView : state.songView;
    if (!VOTES_ENABLED) {
      return `<div class="song-score"><strong>${fmt(song.score)}</strong><small>điểm gốc</small><span class="vote-note">Bình chọn chưa được bật.</span></div>`;
    }
    const rating = table[key];
    const avg = rating && rating.count ? fmt(rating.avg) : "—";
    const countText = rating && rating.count ? rating.count + " lượt chấm" : "chưa có lượt chấm";
    const existing = mine[key];
    const blind = view === "vote" && existing == null;
    const authorScore = song.score == null ? "—" : fmt(song.score);
    const stars = kind === "anime" && !blind && song.score != null
      ? `<span class="stars" aria-label="${Math.round((song.score || 0) / 2)}/5 sao">${"★".repeat(Math.round((song.score || 0) / 2))}${"☆".repeat(5 - Math.round((song.score || 0) / 2))}</span>`
      : "";
    const scoreInfo = blind
      ? `<span class="vote-note">Chấm điểm để xem điểm cộng đồng và điểm gốc.</span>`
      : `${stars}
         <strong>${avg}</strong>
         <small>điểm trung bình · ${countText}</small>
         <div class="author-score">Điểm gốc: <b>${authorScore}</b></div>`;
    const status = !blind && ratingsStatus === "error" ? `<span class="vote-note">Chưa tải được điểm cộng đồng.</span>` : "";
    return `
      <div class="song-score${kind === "anime" ? " anime-vote" : ""}">
        ${scoreInfo}
        <form class="vote-form" data-kind="${kind}" data-song="${esc(key)}">
          <label class="sr-only" for="vote-${kind}-${esc(key)}">Điểm của bạn cho ${kind === "anime" ? "bộ " : "bài "}${esc(song.title)}</label>
          <input id="vote-${kind}-${esc(key)}" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" name="diem" data-nofill readonly
                 placeholder="1–10" value="${esc(drafts[key] ?? (existing != null ? existing : ""))}">
          <button type="submit">${existing != null ? "Sửa" : "Gửi"}</button>
        </form>
        ${existing != null ? `<span class="my-vote">${justVoted[kind].has(key) ? "Bạn vừa chấm" : "Bạn đã chấm"}: ${esc(existing)} — có thể đổi</span>` : ""}
        ${status}
      </div>
    `;
  }

  const toPublic = (item) => {
    const { id, index, ...rest } = item;
    return rest;
  };

  function save(collection) {
    const source = collection || { songs, anime };
    const json = JSON.stringify(compactCollection({
      songs: source.songs.map(toPublic), anime: source.anime.map(toPublic)
    }));
    try {
      localStorage.setItem(STORAGE_KEY, json);
      localStorage.setItem(VERSION_KEY, currentVersion);
      return true;
    } catch (e) {
      // A stale backup from an older version can alone fill the quota.
      try {
        localStorage.removeItem(BACKUP_KEY);
        localStorage.setItem(STORAGE_KEY, json);
        localStorage.setItem(VERSION_KEY, currentVersion);
        toast("Đã lưu (đã dọn bản sao cũ trong trình duyệt để đủ chỗ).");
        return true;
      } catch (e2) { /* genuinely full or storage disabled */ }
      toast("Không lưu được: bộ nhớ trình duyệt đầy. Hãy tải file JSON rồi xoá bớt ảnh bạn tự thêm.");
      return false;
    }
  }

  function toast(message, actionLabel, onAction) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = "";
    const text = document.createElement("span");
    text.textContent = message;
    el.appendChild(text);
    if (actionLabel && typeof onAction === "function") {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "toast-action";
      button.textContent = actionLabel;
      button.addEventListener("click", () => {
        clearTimeout(toast.timer);
        el.classList.remove("is-visible");
        onAction();
      });
      el.appendChild(button);
    }
    el.classList.add("is-visible");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("is-visible"), actionLabel ? 8000 : 2800);
  }

  const HISTORY_LABELS = {
    add: "Thêm", edit: "Sửa", delete: "Xoá", restore: "Khôi phục", status: "Đổi trạng thái",
    bulk: "Thêm hàng loạt", import: "Nhập dữ liệu", reset: "Về dữ liệu gốc",
    publish: "Đăng lên web", cleanup: "Dọn ảnh"
  };

  function loadHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) { return []; }
  }

  function recordHistory(action, kind, title) {
    if (!OWNER_MODE) return; // nhật ký chỉ dành cho chủ web, không đẩy lên Firebase
    try {
      const entries = loadHistory();
      entries.unshift({ at: new Date().toISOString(), action, kind, title });
      localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, 60)));
    } catch (e) { /* bỏ qua nếu bộ nhớ đầy */ }
    renderHistory();
  }

  function renderHistory() {
    const box = $("#history-box");
    const list = $("#history-list");
    if (!box || !list) return;
    box.hidden = !OWNER_MODE;
    if (!OWNER_MODE) { list.textContent = ""; return; }
    const entries = loadHistory();
    list.innerHTML = entries.length
      ? entries.map((entry) => {
        const when = new Date(entry.at);
        const time = Number.isFinite(when.getTime()) ? when.toLocaleString("vi-VN") : "—";
        return `<p><time>${esc(time)}</time> · ${esc(HISTORY_LABELS[entry.action] || entry.action)} `
          + `${esc(entry.kind || "")} <b>${esc(entry.title || "")}</b></p>`;
      }).join("")
      : "<p>Chưa có thay đổi nào được ghi lại.</p>";
  }

  function loadPlayerPos() {
    try {
      const pos = JSON.parse(localStorage.getItem(PLAYER_POS_KEY) || "null");
      return pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? pos : null;
    } catch (e) { return null; }
  }
  let playerPos = loadPlayerPos();

  function applyPlayerPos(x, y) {
    const box = $("#player-modal .player-box");
    const maxX = Math.max(8, window.innerWidth - box.offsetWidth - 8);
    const maxY = Math.max(8, window.innerHeight - box.offsetHeight - 8);
    const left = Math.min(Math.max(8, x), maxX);
    const top = Math.min(Math.max(8, y), maxY);
    box.style.left = left + "px";
    box.style.top = top + "px";
    box.style.right = "auto";
    box.style.bottom = "auto";
    return { x: left, y: top };
  }

  function setPlayerSize(expanded) {
    const modal = $("#player-modal");
    modal.classList.toggle("is-expanded", expanded);
    modal.classList.toggle("is-mini", !expanded);
    modal.querySelector(".player-backdrop").hidden = !expanded;
    $("#player-expand").textContent = expanded ? "🗕" : "⤢";
    $("#player-expand").setAttribute("aria-label", expanded ? "Thu nhỏ trình phát" : "Phóng to trình phát");
    document.body.classList.toggle("player-expanded", expanded);
    const box = modal.querySelector(".player-box");
    if (expanded) {
      box.style.left = box.style.top = box.style.right = box.style.bottom = "";
    } else if (playerPos) {
      applyPlayerPos(playerPos.x, playerPos.y);
    }
  }

  function openPlayer(id, title) {
    if (!$("#player-modal")) return;
    const video = youtubeId(id);
    if (!video) return;
    $("#player-frame").innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(video)}?autoplay=1&rel=0" title="Nghe bài hát" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    $("#player-title").textContent = title || "Đang nghe";
    $("#player-modal").hidden = false;
    setPlayerSize(false);
  }

  function closePlayer() {
    $("#player-modal").hidden = true;
    $("#player-frame").innerHTML = "";
    document.body.classList.remove("player-expanded");
  }

  function initPlayerDrag() {
    if (!$("#player-modal")) return;
    const handle = $("#player-modal .player-toolbar");
    const box = $("#player-modal .player-box");
    let drag = null;
    handle.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button") || $("#player-modal").classList.contains("is-expanded")) return;
      const rect = box.getBoundingClientRect();
      drag = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, moved: false };
      box.classList.add("is-dragging");
      if (handle.setPointerCapture) handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      drag.last = applyPlayerPos(drag.left + dx, drag.top + dy);
    });
    const finish = () => {
      if (!drag) return;
      if (drag.moved && drag.last) {
        playerPos = drag.last;
        try { localStorage.setItem(PLAYER_POS_KEY, JSON.stringify(playerPos)); }
        catch (err) { /* position simply won't persist */ }
      }
      drag = null;
      box.classList.remove("is-dragging");
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    window.addEventListener("resize", () => {
      if (!$("#player-modal").hidden && playerPos && $("#player-modal").classList.contains("is-mini")) {
        playerPos = applyPlayerPos(playerPos.x, playerPos.y);
      }
    });
  }

  function displayScore(song, mode, kind = "song") {
    if (mode === "community") {
      const r = (kind === "anime" ? animeRatings : ratings)[voteKey(song, kind)];
      return r && r.count ? Number(fmt(r.avg)) : -1;
    }
    return song.score == null ? -1 : (Number(fmt(song.score)) || 0);
  }

  function recencyCount(item, kind, mode) {
    const entry = voteRecency[voteKey(item, kind)];
    return entry ? Number(entry[mode]) || 0 : 0;
  }

  function recencyChip(item, kind, mode) {
    if (mode !== "week" && mode !== "month") return "";
    const count = recencyCount(item, kind, mode);
    const label = mode === "week" ? "phiếu tuần này" : "phiếu tháng này";
    if (!count) return `<span class="recency-badge is-empty">0 ${label}</span>`;
    return `<span class="recency-badge">🔥 ${count} ${label}</span>`;
  }

  function updateRecencyNote(kind) {
    const el = $(kind === "anime" ? "#anime-sort-note" : "#music-sort-note");
    if (!el) return;
    const mode = kind === "anime" ? state.animeSort : state.songSort;
    if (mode !== "week" && mode !== "month") { el.hidden = true; el.textContent = ""; return; }
    const days = RECENCY_MODES[mode];
    const from = new Date(Date.now() - days * 86400000);
    const dd = String(from.getDate()).padStart(2, "0");
    const mm = String(from.getMonth() + 1).padStart(2, "0");
    el.hidden = false;
    el.textContent = Object.keys(voteRecency).length
      ? `Đang xếp theo số phiếu trong ${days} ngày gần nhất (từ ${dd}/${mm}). Số phiếu càng nhiều càng lên cao; hoà thì bài điểm cộng đồng cao hơn đứng trước.`
      : `Chưa có phiếu nào được đóng dấu thời gian. Bảng xếp hạng ${mode === "week" ? "tuần" : "tháng"} sẽ có dữ liệu ngay từ phiếu đầu tiên mọi người gửi hôm nay — các phiếu cũ không có mốc thời gian nên không tính.`;
  }

  async function loadVoteTimes() {
    if (!VOTES_ENABLED) return;
    try {
      const res = await fetch(firebaseUrl(VOTE_TIMES_PATH));
      if (!res.ok) return;
      const data = await res.json();
      const now = Date.now();
      const weekMs = RECENCY_MODES.week * 86400000;
      const monthMs = RECENCY_MODES.month * 86400000;
      const next = {};
      Object.entries(data && typeof data === "object" ? data : {}).forEach(([voteId, voters]) => {
        let week = 0, month = 0, last = 0;
        Object.values(voters && typeof voters === "object" ? voters : {}).forEach((raw) => {
          const ts = Number(raw);
          if (!Number.isFinite(ts) || ts <= 0) return;
          const age = now - ts;
          if (age > monthMs) return;
          month++;
          if (age <= weekMs) week++;
          if (ts > last) last = ts;
        });
        if (month) next[voteId] = { week, month, last };
      });
      voteRecency = next;
      voteTimesAt = now;
    } catch (e) { /* Rules chưa cho đọc voteTimes thì bỏ qua */ }
  }

  function sortItems(items, mode, kind = "song") {
    const copy = [...items];
    if (mode === "rank") return copy.sort((a, b) => a.rank - b.rank);
    if (mode === "title") return copy.sort((a, b) => String(a.title).localeCompare(String(b.title), "vi"));
    if (mode === "year") return copy.sort((a, b) => (b.year || 0) - (a.year || 0));
    if (mode === "new") return copy.sort((a, b) =>
      ((Date.parse(b.addedAt) || 0) - (Date.parse(a.addedAt) || 0)) || ((b.index || 0) - (a.index || 0)));
    if (mode === "week" || mode === "month") {
      return copy.sort((a, b) => recencyCount(b, kind, mode) - recencyCount(a, kind, mode)
        || displayScore(b, "community", kind) - displayScore(a, "community", kind)
        || tieFor(a, kind) - tieFor(b, kind));
    }
    if (mode === "community" || mode === "score") {
      return copy.sort((a, b) => displayScore(b, mode, kind) - displayScore(a, mode, kind) || tieFor(a, kind) - tieFor(b, kind));
    }
    return copy;
  }

  function genresOf(item) {
    const raw = Array.isArray(item.genre) ? item.genre : String(item.genre || "").split(/[,;|]+|\s+\/\s+/);
    return [...new Set(raw.map((g) => String(g).trim()).filter(Boolean))];
  }

  function filterItems(items, genre, query, voteFilter, kind = "song") {
    const q = fold(query).trim();
    const mine = kind === "anime" ? myAnimeVotes : myVotes;
    return items.filter((item) => {
      if (genre !== "Tất cả" && !genresOf(item).includes(genre)) return false;
      const key = voteKey(item, kind);
      if (voteFilter === "voted" && mine[key] == null) return false;
      if (voteFilter === "unvoted" && mine[key] != null && !justVoted[kind].has(key)) return false;
      if (kind === "anime" && state.animeStatusFilter !== "Tất cả"
        && animeStatus(item) !== state.animeStatusFilter) return false;
      if (!q) return true;
      return fold([item.title, item.artist, item.genre, item.alt, item.note].filter(Boolean).join(" ")).includes(q);
    });
  }

  const uniqueGenres = (items) => [...new Set(items.flatMap(genresOf))]
    .sort((a, b) => String(a).localeCompare(String(b), "vi"));

  // ---------- Trang thể loại: Phonk là trang khởi đầu, nút thể loại để qua trang khác ----------
  function defaultMusicGenre() {
    const list = uniqueGenres(songs);
    if (!list.length) return "Tất cả";
    return list.find((genre) => fold(genre) === "phonk") || list[0];
  }

  function genreFromUrl() {
    if (!HAS_MUSIC) return "";
    let raw = "";
    try { raw = new URLSearchParams(window.location.search).get("genre") || ""; } catch (e) { raw = ""; }
    if (!raw) return "";
    const slug = (value) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const want = slug(raw);
    const list = uniqueGenres(songs);
    return list.find((genre) => slug(genre) === want) || "";
  }

  function writeGenreUrl(genre, push, keepHash) {
    if (!HAS_MUSIC || !genre || genre === "Tất cả") return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get("genre") === genre) return;
      url.searchParams.set("genre", genre);
      // Giữ #item=... khi mở link chia sẻ, chỉ bỏ khi người xem tự đổi thể loại.
      if (!keepHash) url.hash = "";
      const target = url.pathname + url.search + (keepHash ? url.hash : "");
      if (push) window.history.pushState({ genre }, "", target);
      else window.history.replaceState({ genre }, "", target);
    } catch (e) { /* trình duyệt cũ thì thôi */ }
  }

  function scrollToMusic() {
    const section = $("#music");
    if (section && section.scrollIntoView) {
      section.scrollIntoView({ block: "start", behavior: REDUCED_MOTION ? "auto" : "smooth" });
    }
  }

  function setMusicGenre(genre, options) {
    const opts = options || {};
    if (!HAS_MUSIC || !genre) return;
    if (genre === state.songGenre) {
      if (opts.scroll) scrollToMusic();
      return;
    }
    state.songGenre = genre;
    state.songQuery = "";
    const input = $("#music-search");
    if (input) input.value = "";
    writeGenreUrl(genre, true);
    renderAll(true);
    flagListSwap("song");
    if (opts.scroll) scrollToMusic();
  }

  function renderGenrePages() {
    const nav = $("#genre-pages");
    if (!nav || !HAS_MUSIC) return;
    const list = uniqueGenres(songs);
    const label = `<span class="genre-pages-label">Chọn dòng nhạc</span>`;
    nav.innerHTML = label + list.map((genre) => {
      const count = songs.filter((song) => genresOf(song).includes(genre)).length;
      const active = genre === state.songGenre;
      return `<button type="button" class="genre-page${active ? " is-active" : ""}" data-genre-page="${esc(genre)}" aria-pressed="${active}"${active ? ' aria-current="page"' : ""}>${esc(genre)}<span>${count}</span></button>`;
    }).join("");
    nav.querySelectorAll("[data-genre-page]").forEach((button) => {
      button.addEventListener("click", () => setMusicGenre(button.dataset.genrePage, { scroll: true }));
    });
  }

  // Bài hát thuộc trang thể loại đang mở (dùng cho danh sách, thống kê, bài nổi bật, bài hôm nay).
  function pageSongs() {
    if (!HAS_MUSIC) return songs;
    const genre = currentMusicGenre();
    if (!genre) return songs;
    const list = songs.filter((song) => genresOf(song).includes(genre));
    return list.length ? list : songs;
  }

  function currentMusicGenre() {
    const list = uniqueGenres(songs);
    if (!list.length) return "";
    return list.includes(state.songGenre) ? state.songGenre : defaultMusicGenre();
  }

  function renderGenreHeading() {
    if (!HAS_MUSIC) return;
    const genre = currentMusicGenre();
    if (!genre) return;
    const kicker = $("#music-kicker");
    if (kicker) kicker.textContent = "01 / " + genre;
    const title = $("#music-title");
    if (title) title.textContent = "Bảng xếp hạng " + genre;
    const desc = $("#music-desc-rank");
    if (desc) desc.innerHTML = `Bảng xếp hạng riêng của <strong>${esc(genre)}</strong> theo điểm vote cộng đồng — bài thể loại khác không bao giờ xếp chung. Muốn vote dòng nhạc khác, bấm nút thể loại ngay bên dưới để qua trang của dòng đó.`;
    const lead = $("#hero-lead");
    if (lead) lead.innerHTML = `Trang <strong>${esc(genre)}</strong> của Soricia — bảng xếp hạng do cộng đồng bình chọn. Nghe thử, gửi điểm của bạn, muốn dòng nhạc khác thì bấm nút thể loại bên dưới.`;
    document.title = "Soricia — Bảng xếp hạng " + genre;
  }

  function initMusicGenre() {
    if (!HAS_MUSIC) return;
    state.songGenre = genreFromUrl() || defaultMusicGenre();
    writeGenreUrl(state.songGenre, false, true);
    window.addEventListener("popstate", () => {
      const genre = genreFromUrl() || defaultMusicGenre();
      if (!genre || genre === state.songGenre) return;
      state.songGenre = genre;
      state.songQuery = "";
      const input = $("#music-search");
      if (input) input.value = "";
      renderAll(true);
      flagListSwap("song");
    });
  }

  function makeChips(container, genres, active, onSelect, counts) {
    container.innerHTML = ["Tất cả", ...genres].map((genre) => {
      const count = counts && counts[genre] != null
        ? ` <small class="chip-count">${counts[genre]}</small>` : "";
      return `<button type="button" class="chip" data-genre="${esc(genre)}" aria-pressed="${genre === active}">${esc(genre)}${count}</button>`;
    }).join("");
    container.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        container.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
        chip.setAttribute("aria-pressed", "true");
        onSelect(chip.dataset.genre);
      });
    });
  }

  const VOTE_FILTERS = [
    { value: "all", label: "Tất cả" },
    { value: "voted", label: "Đã vote" },
    { value: "unvoted", label: "Chưa vote" }
  ];

  function voteContext(kind = "song") {
    return kind === "anime"
      ? { container: $("#anime-vote-filters"), stateKey: "animeVoteFilter", items: anime, mine: myAnimeVotes, render: renderAnime }
      : { container: $("#music-vote-filters"), stateKey: "songVoteFilter", items: songs, mine: myVotes, render: renderSongs };
  }

  function voteFilterCounts(kind = "song") {
    const { items, mine } = voteContext(kind);
    // Trang thể loại chỉ tính bài trong trang đó, để "Đã vote X" khớp với danh sách đang xem.
    const scoped = kind === "song" && state.songGenre && state.songGenre !== "Tất cả"
      ? items.filter((item) => genresOf(item).includes(state.songGenre))
      : items;
    const voted = scoped.filter((item) => mine[voteKey(item, kind)] != null).length;
    return { all: scoped.length, voted, unvoted: scoped.length - voted };
  }

  function updateVoteFilterChips(kind = "song") {
    const { container, stateKey } = voteContext(kind);
    if (!container) return;
    const counts = voteFilterCounts(kind);
    container.querySelectorAll(".chip").forEach((chip) => {
      const value = chip.dataset.voteFilter;
      chip.setAttribute("aria-pressed", String(value === state[stateKey]));
      chip.querySelector(".chip-count").textContent = counts[value];
    });
  }

  function renderVoteFilterChips(kind = "song") {
    const { container, stateKey, render } = voteContext(kind);
    if (!container) return;
    const counts = voteFilterCounts(kind);
    container.innerHTML = VOTE_FILTERS.map(({ value, label }) => `
      <button type="button" class="chip" data-vote-filter="${value}" aria-pressed="${value === state[stateKey]}">
        ${label}<span class="chip-count">${counts[value]}</span>
      </button>
    `).join("");
    container.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        justVoted[kind].clear();
        state[stateKey] = chip.dataset.voteFilter;
        render(true);
        flagListSwap(kind);
      });
    });
  }

  function updateVoteProgress(kind = "song") {
    const prefix = kind === "song" ? "music" : "anime";
    const wrap = $("#" + prefix + "-progress");
    if (!wrap) return;
    const all = kind === "song" ? songs : anime;
    const list = kind === "song" && state.songGenre && state.songGenre !== "Tất cả"
      ? all.filter((item) => genresOf(item).includes(state.songGenre))
      : all;
    const mine = kind === "song" ? myVotes : myAnimeVotes;
    const voted = list.filter((item) => mine[voteKey(item, kind)] != null).length;
    const total = list.length;
    const pct = total ? Math.round((voted / total) * 100) : 0;
    $("#" + prefix + "-progress-label").textContent = voted + " / " + total + " " + (kind === "song" ? "bài" : "anime");
    const bar = $("#" + prefix + "-progress-bar");
    if (bar) {
      bar.style.width = pct + "%";
      const track = bar.parentElement;
      if (track) {
        track.setAttribute("aria-valuemin", "0");
        track.setAttribute("aria-valuemax", String(total));
        track.setAttribute("aria-valuenow", String(voted));
      }
    }
  }

  function actionsFor(type, item) {
    const key = voteKey(item, type);
    const count = (commentsByItem[key] || []).length;
    const commentButton = VOTES_ENABLED
      ? `<button type="button" class="comment-toggle" data-comment-key="${esc(key)}" data-comment-kind="${type}" data-comment-title="${esc(item.title)}" aria-label="Bình luận ${esc(item.title)}">💬 Bình luận<span class="comment-count">${count}</span></button>`
      : "";
    if (!OWNER_MODE) return commentButton ? `<div class="item-actions">${commentButton}</div>` : "";
    return `
      <div class="item-actions">
        <button type="button" data-action="edit" data-type="${type}" data-id="${esc(item.id)}" aria-label="Sửa ${esc(item.title)}">✎ Sửa</button>
        <button type="button" class="is-danger" data-action="delete" data-type="${type}" data-id="${esc(item.id)}" aria-label="Xoá ${esc(item.title)}">✕ Xoá</button>
        ${commentButton}
      </div>
    `;
  }

  function setSongView(view) {
    if (!HAS_MUSIC || (view !== "rank" && view !== "vote")) return;
    state.songView = view;
    document.body.classList.toggle("vote-mode", view === "vote");
    document.querySelectorAll("#music-tabs .view-tab").forEach((tab) => {
      const active = tab.dataset.view === view;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    $("#music-title").textContent = view === "vote" ? "Chấm điểm bài hát" : "Bài hát xếp hạng theo thể loại";
    $("#music-desc-rank").hidden = view === "vote";
    $("#music-desc-vote").hidden = view !== "vote";
    const progress = $("#music-progress");
    if (progress) progress.hidden = view !== "vote";
    if (view === "vote") {
      if (state.songSort === "score" || state.songSort === "community" || state.songSort === "week" || state.songSort === "month") {
        lastRankSort = state.songSort;
        state.songSort = "rank";
      }
    } else if (lastRankSort) {
      state.songSort = lastRankSort;
      lastRankSort = "community";
    }
    $("#music-sort").value = state.songSort;
    renderSongs(true);
    flagListSwap("song");
  }

  // Mỗi thể loại là một bảng xếp hạng riêng: không trộn bài khác thể loại vào chung một thứ hạng.
  function songBoards(items) {
    const active = state.songGenre;
    if (active && active !== "Tất cả") {
      return items.length ? [{ genre: active, items }] : [];
    }
    const order = uniqueGenres(songs);
    const boards = order.map((genre) => ({
      genre,
      items: items.filter((item) => genresOf(item)[0] === genre)
    })).filter((board) => board.items.length);
    const placed = new Set(boards.flatMap((board) => board.items.map((item) => item.id)));
    const rest = items.filter((item) => !placed.has(item.id));
    if (rest.length) boards.push({ genre: "Khác", items: rest });
    return boards;
  }

  function renderSongs(animate) {
    if (!HAS_MUSIC) return;
    const shouldAnimate = animate === true && !REDUCED_MOTION;
    const items = sortItems(filterItems(songs, state.songGenre, state.songQuery, state.songVoteFilter, "song"), state.songSort, "song");
    const boards = songBoards(items);
    let flatIndex = 0;
    updateVoteFilterChips("song");
    updateVoteProgress("song");
    $("#music-list").innerHTML = boards.map((board) => {
      // Mỗi trang chỉ có một thể loại nên không cần tiêu đề lặp lại; chỉ hiện khi có nhiều bảng.
      const head = boards.length > 1 ? `<li class="genre-head" data-genre-head="${esc(board.genre)}">
        <span class="genre-head-name">${esc(board.genre)}</span>
        <span class="genre-head-meta">${board.items.length} bài · bảng xếp hạng riêng</span>
      </li>` : "";
      const rows = board.items.map((song, i) => ({ song, rank: i + 1, cover: displayImage(song) }));
      return head + rows.map(({ song, rank, cover }) => `
      <li class="song${rank === 1 ? " is-top" : ""}${shouldAnimate ? " is-entering" : ""}" style="--i:${flatIndex++}" data-item-id="${esc(song.id)}">
        <span class="song-rank${cover ? " has-image" : ""}" aria-label="Hạng ${rank}" title="Hạng ${rank}">
          ${cover ? `<img src="${esc(cover)}" alt="">` : ""}
          <b>#${String(rank).padStart(2, "0")}</b>
        </span>
        <div class="song-main">
          <div class="song-title-line">
            <h3 class="song-title">${esc(song.title)}</h3>
            ${isNew(song) ? `<span class="new-badge">MỚI</span>` : ""}
            <span class="song-artist">${esc(song.artist)}</span>
          </div>
          ${song.note ? `<p class="song-note">${esc(song.note)}</p>` : ""}
          <div class="song-meta">
            <span class="genre-badge">${esc(song.genre)}</span>
            ${song.year ? `<span>${esc(song.year)}</span>` : ""}
            ${recencyChip(song, "song", state.songSort)}
            <span class="meter" title="${song.score == null ? "Chưa chấm" : "Điểm " + fmt(song.score) + "/10"}"><span style="width:${Math.min(100, Math.max(0, (Number(song.score) || 0) * 10))}%"></span></span>
          </div>
          ${actionsFor("song", song)}
          <div class="listen-row">
            <button type="button" class="share-btn" data-share="song" data-share-key="${esc(voteKey(song, "song"))}" aria-label="Chia sẻ bài ${esc(song.title)}">🔗 Chia sẻ</button>
            ${song.youtube
              ? `<button type="button" class="listen-btn" data-play="${esc(song.youtube)}" data-title="${esc(song.title)}" aria-label="Nghe ${esc(song.title)}">▶ Nghe</button>
                 <a class="listen-link" href="https://www.youtube.com/watch?v=${esc(song.youtube)}" target="_blank" rel="noopener noreferrer">Mở YouTube ↗</a>`
              : `<a class="listen-btn" href="https://www.youtube.com/results?search_query=${encodeURIComponent(song.title + " " + (song.artist || ""))}" target="_blank" rel="noopener noreferrer">🔎 Tìm bài trên YouTube</a>`}
          </div>
        </div>
        ${scoreBlock(song)}
      </li>
    `).join("");
    }).join("");
    wireImageReveal();

    updateRecencyNote("song");
    $("#music-count").textContent = String(items.length);
    const empty = $("#music-empty");
    empty.hidden = items.length > 0;
    empty.textContent = songs.length === 0
      ? "Chưa có bài hát nào để bình chọn."
      : state.songVoteFilter === "voted" && !Object.keys(myVotes).length
        ? "Bạn chưa vote bài nào. Chuyển sang “Chưa vote” để bắt đầu nhé."
        : state.songVoteFilter === "unvoted" && Object.keys(myVotes).length >= songs.length
          ? "Bạn đã vote hết các bài rồi — cảm ơn bạn!"
          : "Không tìm thấy bài hát phù hợp. Thử đổi từ khoá hoặc thể loại nhé.";
  }

  function setAnimeView(view) {
    if (!HAS_ANIME || (view !== "rank" && view !== "vote")) return;
    state.animeView = view;
    document.body.classList.toggle("anime-vote-mode", view === "vote");
    document.querySelectorAll("#anime-tabs .view-tab").forEach((tab) => {
      const active = tab.dataset.view === view;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    $("#anime-section-title").textContent = view === "vote" ? "Chấm điểm anime" : "Những bộ anime được bình chọn";
    $("#anime-desc-rank").hidden = view === "vote";
    $("#anime-desc-vote").hidden = view !== "vote";
    const progress = $("#anime-progress");
    if (progress) progress.hidden = view !== "vote";
    if (view === "vote") {
      if (state.animeSort === "score" || state.animeSort === "community" || state.animeSort === "week" || state.animeSort === "month") {
        lastAnimeRankSort = state.animeSort;
        state.animeSort = "rank";
      }
    } else if (lastAnimeRankSort) {
      state.animeSort = lastAnimeRankSort;
      lastAnimeRankSort = "community";
    }
    $("#anime-sort").value = state.animeSort;
    renderAnime(true);
    flagListSwap("anime");
  }

  function renderAnime(animate) {
    if (!HAS_ANIME) return;
    const shouldAnimate = animate === true && !REDUCED_MOTION;
    const items = sortItems(filterItems(anime, state.animeGenre, state.animeQuery, state.animeVoteFilter, "anime"), state.animeSort, "anime");
    updateVoteFilterChips("anime");
    updateVoteProgress("anime");
    $("#anime-list").innerHTML = items.map((show, i) => {
      const [from, to] = paletteFor(show.title);
      const cover = displayImage(show);
      const status = animeStatus(show);
      const watching = status === "Đang xem";
      const unwatched = status === "Chưa xem";
      const meta = [...genresOf(show), show.year ? String(show.year) : null, show.episodes ? show.episodes + " tập" : null].filter(Boolean);
      return `
        <article class="anime-card${shouldAnimate ? " is-entering" : ""}" style="--i:${i}" data-item-id="${esc(show.id)}">
          <div class="anime-cover" style="--c1:${from};--c2:${to}">
            ${cover ? `<img class="anime-cover-img" src="${esc(cover)}" alt="">` : ""}
            <span class="status-tag${watching ? " is-watching" : ""}${unwatched ? " is-unwatched" : ""}">${esc(status)}</span>
            <span class="anime-cover-rank">#${String(i + 1).padStart(2, "0")}</span>
            <span class="anime-initials">${esc(initialsFor(show.title))}</span>
          </div>
          <div class="anime-body">
            <h3 class="anime-title">${esc(show.title)}</h3>
            ${isNew(show) ? `<span class="new-badge">MỚI</span>` : ""}
            ${show.alt ? `<p class="anime-sub">${esc(show.alt)}</p>` : ""}
            <p class="anime-sub">${esc(meta.join(" · "))}</p>
            ${recencyChip(show, "anime", state.animeSort) ? `<p class="anime-sub">${recencyChip(show, "anime", state.animeSort)}</p>` : ""}
            ${show.note ? `<p class="anime-note">${esc(show.note)}</p>` : ""}
            <button type="button" class="status-toggle" data-status-toggle="${esc(show.id)}">${status === "Chưa xem" ? "▶ Bắt đầu xem" : watching ? "✓ Đã xem xong" : "↺ Chưa xem"}</button>
            <button type="button" class="share-btn" data-share="anime" data-share-key="${esc(voteKey(show, "anime"))}" aria-label="Chia sẻ anime ${esc(show.title)}">🔗 Chia sẻ</button>
            ${actionsFor("anime", show)}
            ${scoreBlock(show, "anime")}
          </div>
        </article>
      `;
    }).join("");
    wireImageReveal();

    updateRecencyNote("anime");
    $("#anime-count").textContent = String(items.length);
    const empty = $("#anime-empty");
    empty.hidden = items.length > 0;
    empty.textContent = anime.length === 0
      ? "Chưa có anime nào để bình chọn."
      : state.animeVoteFilter === "voted" && !Object.keys(myAnimeVotes).length
        ? "Bạn chưa vote anime nào. Chuyển sang “Chưa vote” để bắt đầu nhé."
        : state.animeVoteFilter === "unvoted" && Object.keys(myAnimeVotes).length >= anime.length
          ? "Bạn đã vote hết các anime rồi — cảm ơn bạn!"
          : "Chưa có anime nào khớp với bộ lọc này.";
  }

  function flagListSwap(kind) {
    if (REDUCED_MOTION) return;
    const list = kind === "song" ? $("#music-list") : $("#anime-list");
    if (!list) return;
    list.classList.remove("is-swapping");
    void list.offsetWidth;
    list.classList.add("is-swapping");
    window.setTimeout(() => list.classList.remove("is-swapping"), 260);
  }

  function wireImageReveal() {
    if (REDUCED_MOTION) return;
    document.querySelectorAll(".song-rank img, .anime-cover-img").forEach((img) => {
      if (img.dataset.reveal === "done") return;
      img.dataset.reveal = "done";
      const done = () => img.classList.add("is-loaded");
      if (img.complete) done();
      else {
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
      }
    });
  }

  function animateStats() {
    if (statsAnimated || REDUCED_MOTION || !window.requestAnimationFrame) return;
    statsAnimated = true;
    document.querySelectorAll("[data-stat]").forEach((el) => {
      const raw = el.textContent.trim();
      const target = Number(raw.replace(",", "."));
      if (!Number.isFinite(target)) return;
      const decimal = raw.includes(".");
      const start = performance.now();
      const duration = 650;
      const step = (now) => {
        const progress = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        const value = target * eased;
        el.textContent = decimal ? value.toFixed(1) : String(Math.round(value));
        if (progress < 1) window.requestAnimationFrame(step);
        else el.textContent = raw;
      };
      window.requestAnimationFrame(step);
    });
  }

  function flashStatusToggle(id) {
    if (REDUCED_MOTION) return;
    const button = [...document.querySelectorAll("[data-status-toggle]")]
      .find((el) => el.dataset.statusToggle === id);
    if (!button) return;
    button.classList.add("is-changed");
    window.setTimeout(() => button.classList.remove("is-changed"), 450);
  }

  function setStat(name, value) {
    const el = document.querySelector('[data-stat="' + name + '"]');
    if (el) el.textContent = value;
  }

  function fillHeroAndStats() {
    const bestSong = [...pageSongs()].sort((a, b) => (Number(b.score ?? -1) - Number(a.score ?? -1)))[0];
    const bestAnime = [...anime].sort((a, b) => (Number(b.score ?? -1) - Number(a.score ?? -1)))[0];
    if (HAS_MUSIC && $("#hero-song-title")) {
      if (bestSong) {
        $("#hero-song-title").textContent = bestSong.title;
        $("#hero-song-artist").textContent = bestSong.artist || "";
        $("#hero-song-genre").textContent = bestSong.genre || "";
        $("#hero-song-score").textContent = fmt(bestSong.score);
      } else {
        $("#hero-song-title").textContent = "Chưa có bài hát";
        $("#hero-song-artist").textContent = "Danh sách đang chờ cập nhật";
        $("#hero-song-genre").textContent = "Sắp thêm";
        $("#hero-song-score").textContent = "—";
      }
    }
    if (HAS_ANIME && $("#hero-anime-title")) {
      if (bestAnime) {
        $("#hero-anime-title").textContent = bestAnime.title;
        $("#hero-anime-meta").textContent = [bestAnime.year, bestAnime.episodes ? bestAnime.episodes + " tập" : null].filter(Boolean).join(" · ");
        $("#hero-anime-genre").textContent = bestAnime.genre || "";
        $("#hero-anime-score").textContent = fmt(bestAnime.score);
      } else {
        $("#hero-anime-title").textContent = "Chưa có anime";
        $("#hero-anime-meta").textContent = "Danh sách đang chờ cập nhật";
        $("#hero-anime-genre").textContent = "Sắp thêm";
        $("#hero-anime-score").textContent = "—";
      }
    }
    const shown = HAS_MUSIC && HAS_ANIME ? [...songs, ...anime] : HAS_MUSIC ? songs : anime;
    const allScores = shown.map((item) => normalizeScore(item.score)).filter((score) => score != null);
    const avg = allScores.length ? allScores.reduce((a, b) => a + b, 0) / allScores.length : null;
    setStat("songs", HAS_MUSIC ? pageSongs().length : songs.length);
    setStat("anime", anime.length);
    setStat("genres", new Set(shown.map((item) => item.genre).filter(Boolean)).size);
    setStat("avg", allScores.length ? fmt(avg) : "—");
  }

  function dailySeed() {
    const pinned = new URLSearchParams(window.location.search).get("daily") || "";
    return /^\d{4}-\d{2}-\d{2}$/.test(pinned) ? pinned : new Date().toISOString().slice(0, 10);
  }

  function hashText(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function pickDailySong() {
    const pool = pageSongs();
    if (!pool.length) return null;
    const seed = dailySeed();
    return pool
      .map((song) => ({ song, hash: hashText(seed + "|" + voteKey(song, "song")) }))
      .sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0))[0].song;
  }

  // ---------- Cập nhật trong ngày (bài hát thêm/sửa hôm nay) ----------
  function dayKey(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  }

  function todayItems() {
    const today = dayKey(new Date());
    return songs.map((song) => {
      const added = Date.parse(song.addedAt || "") || 0;
      const edited = Date.parse(song.updatedAt || "") || 0;
      const stamp = Math.max(added, edited);
      if (!stamp || dayKey(stamp) !== today) return null;
      // Lệch vài giây khi vừa thêm xong vẫn tính là "mới thêm", chỉ khi sửa thật mới gắn nhãn "vừa chỉnh sửa".
      return { song, stamp, editedToday: edited - added > 60000 };
    }).filter(Boolean).sort((a, b) => b.stamp - a.stamp);
  }

  function focusSong(id) {
    if (!HAS_MUSIC) return;
    const picked = songs.find((song) => song.id === id);
    state.songGenre = (picked && genresOf(picked)[0]) || defaultMusicGenre();
    writeGenreUrl(state.songGenre, false, true);
    state.songQuery = "";
    state.songVoteFilter = "all";
    const search = $("#music-search");
    if (search) search.value = "";
    renderAll(false);
    const card = [...document.querySelectorAll("#music-list .song")].find((el) => el.dataset.itemId === id);
    if (!card) return;
    if (card.scrollIntoView) card.scrollIntoView({ block: "center", behavior: REDUCED_MOTION ? "auto" : "smooth" });
    card.classList.add("is-linked");
    window.setTimeout(() => card.classList.remove("is-linked"), 2600);
  }

  function renderTodayUpdates() {
    const list = $("#today-list");
    const empty = $("#today-empty");
    if (!list || !HAS_MUSIC) return;
    const today = new Date();
    const dateLabel = $("#today-date");
    if (dateLabel) dateLabel.textContent = "· " + String(today.getDate()).padStart(2, "0") + "/" + String(today.getMonth() + 1).padStart(2, "0");
    const rows = todayItems();
    const count = $("#today-count");
    if (count) count.textContent = rows.length ? rows.length + " bài hát" : "";
    list.innerHTML = rows.slice(0, 8).map(({ song, stamp, editedToday }) => {
      const cover = displayImage(song);
      const time = new Date(stamp);
      const clock = String(time.getHours()).padStart(2, "0") + ":" + String(time.getMinutes()).padStart(2, "0");
      return `<li>
        <button type="button" class="today-item" data-today-id="${esc(song.id)}" aria-label="Xem bài ${esc(song.title)} trong bảng xếp hạng">
          <span class="today-thumb${cover ? " has-image" : ""}">${cover ? `<img src="${esc(cover)}" alt="">` : `<span aria-hidden="true">♪</span>`}</span>
          <span class="today-text">
            <b>${esc(song.title)}</b>
            <small>${esc(song.artist || "Chưa rõ nghệ sĩ")} · ${clock}</small>
          </span>
          <span class="today-tag${editedToday ? " is-edited" : ""}">${editedToday ? "Vừa chỉnh sửa" : "Mới thêm"}</span>
        </button>
      </li>`;
    }).join("");
    if (rows.length > 8) {
      const more = document.createElement("li");
      more.className = "today-more";
      more.textContent = "+" + (rows.length - 8) + " bài khác hôm nay";
      list.appendChild(more);
    }
    list.querySelectorAll("[data-today-id]").forEach((button) => {
      button.addEventListener("click", () => focusSong(button.dataset.todayId));
    });
    const syncedToday = dayKey(currentVersion) === dayKey(today);
    if (empty) {
      empty.hidden = rows.length > 0;
      empty.textContent = rows.length
        ? ""
        : syncedToday
          ? "Hôm nay danh sách vừa được đồng bộ lên web, nhưng chưa có bài nào được thêm hay sửa riêng lẻ — bảng xếp hạng giữ nguyên như hôm qua."
          : "Hôm nay chưa có bài hát nào được thêm hay chỉnh sửa — bảng xếp hạng vẫn như hôm qua. Nghe lại vài bài điểm cao nhé!";
    }
  }

  function renderDailyPick() {
    const box = $("#daily-box");
    if (!box) return;
    dailySong = pickDailySong();
    box.hidden = !dailySong;
    if (!dailySong) return;
    $("#daily-date").textContent = dailySeed();
    $("#daily-title").textContent = dailySong.title;
    $("#daily-artist").textContent = dailySong.artist || "";
  }

  function renderAll(animate) {
    const shouldAnimate = animate === true || (animate !== false && animateNextRender && !REDUCED_MOTION);
    animateNextRender = false;
    if (HAS_MUSIC && !uniqueGenres(songs).includes(state.songGenre)) state.songGenre = defaultMusicGenre();
    if (HAS_ANIME && state.animeGenre !== "Tất cả" && !uniqueGenres(anime).includes(state.animeGenre)) state.animeGenre = "Tất cả";
    if (HAS_ANIME && state.animeStatusFilter !== "Tất cả"
      && !new Set(anime.map(animeStatus)).has(state.animeStatusFilter)) state.animeStatusFilter = "Tất cả";
    renderSongs(shouldAnimate);
    renderAnime(shouldAnimate);
    fillHeroAndStats();
    renderDailyPick();
    renderTodayUpdates();
    const genres = uniqueGenres(HAS_MUSIC && HAS_ANIME ? [...songs, ...anime] : HAS_MUSIC ? songs : anime);
    $("#genre-options").innerHTML = genres.map((g) => `<option value="${esc(g)}"></option>`).join("");
    if (HAS_MUSIC) {
      renderGenrePages();
      renderGenreHeading();
      renderVoteFilterChips("song");
    }
    if (HAS_ANIME) {
      renderVoteFilterChips("anime");
      makeChips($("#anime-filters"), uniqueGenres(anime), state.animeGenre, (g) => { state.animeGenre = g; renderAnime(true); flagListSwap("anime"); });
      const statusLabels = ["Chưa xem", "Đang xem", "Đã xem"];
      const statusCounts = { "Tất cả": anime.length };
      statusLabels.forEach((label) => {
        statusCounts[label] = anime.filter((x) => animeStatus(x) === label).length;
      });
      makeChips($("#anime-status-filters"), statusLabels, state.animeStatusFilter,
        (v) => { state.animeStatusFilter = v; renderAnime(true); flagListSwap("anime"); }, statusCounts);
    }
  }

  /* ---------- image handling ---------- */
  function readImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) return reject(new Error("not an image"));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("read failed"));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const max = 520;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(putImage(canvas.toDataURL("image/jpeg", 0.82)));
        };
        img.onerror = () => resolve(putImage(reader.result));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function updateImagePreview(type) {
    const img = $("#" + type + "-image-preview");
    const placeholder = $("#" + type + "-image-placeholder");
    const remove = $("#" + type + "-remove-image");
    const value = pendingImages[type];
    const resolved = isIdbImage(value) ? (imageCache.get(value) || null) : value;
    if (resolved) {
      img.src = resolved; img.hidden = false;
      placeholder.hidden = true; remove.hidden = false;
    } else {
      img.removeAttribute("src"); img.hidden = true;
      placeholder.hidden = false; remove.hidden = !!value;
    }
  }

  async function findAnimePoster() {
    const input = $("#anime-title");
    const title = input ? input.value.trim() : "";
    if (!title) {
      formError("anime", "Nhập tên anime trước khi tìm poster nhé.", "anime-title");
      return;
    }
    const status = $("#anime-form-status");
    if (status) { status.textContent = "Đang tìm poster…"; status.hidden = false; }
    try {
      const res = await fetch("https://api.jikan.moe/v4/anime?q=" + encodeURIComponent(title) + "&limit=3");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const results = Array.isArray(data.data) ? data.data : [];
      const wanted = fold(title);
      const exact = results.find((a) => fold(a.title || "") === wanted)
        || results.find((a) => fold(a.title || "").includes(wanted) || wanted.includes(fold(a.title || "")));
      const chosen = exact || results[0];
      const images = chosen && chosen.images && chosen.images.jpg;
      const url = images && (images.large_image_url || images.image_url);
      if (!url) throw new Error("Không tìm thấy poster phù hợp.");
      pendingImages.anime = url;
      updateImagePreview("anime");
      if (status) { status.hidden = true; status.textContent = ""; }
      toast("Đã gợi ý poster: " + (chosen.title || title) + ". Có thể đổi ảnh khác.");
    } catch (e) {
      if (status) { status.textContent = "Không tìm được poster: " + e.message; status.hidden = false; }
    }
  }

  let bulkParsed = { rows: [], errors: [] };

  function parseBulk(kind, text) {
    const rows = [];
    const errors = [];
    String(text || "").split(/\r?\n/).forEach((line, i) => {
      const raw = line.trim();
      if (!raw || raw.startsWith("#")) return;
      const parts = raw.split(/\s*\|\s*/).map((s) => s.trim());
      const [title, second, third, fourth, fifth] = parts;
      if (!title || !(kind === "song" ? fourth : third)) {
        errors.push("Dòng " + (i + 1) + ": thiếu tên hoặc thể loại");
        return;
      }
      if (kind === "song") {
        rows.push({ title, artist: second || "Không rõ", youtube: youtubeId(third || ""), genre: fourth, score: 8, year: null, note: null, image: null });
      } else {
        rows.push({
          title, alt: second || null, genre: third,
          year: fourth ? (Number(fourth) || null) : null,
          episodes: fifth ? (Number(fifth) || null) : null,
          status: "Đã xem", score: 8, note: null, image: null
        });
      }
    });
    const list = kind === "song" ? songs : anime;
    const seen = new Set(list.map((x) => fold(x.title) + "|" + fold(kind === "song" ? x.artist : x.alt || "")));
    rows.forEach((row) => {
      const key = fold(row.title) + "|" + fold(kind === "song" ? row.artist : row.alt || "");
      if (seen.has(key)) row.duplicate = true;
      else seen.add(key);
    });
    return { rows, errors };
  }

  function renderBulkPreview() {
    const kind = $("#bulk-kind");
    const box = $("#bulk-result");
    const addBtn = $("#bulk-add");
    if (!kind || !box || !addBtn) return;
    bulkParsed = parseBulk(kind.value, $("#bulk-input").value);
    const usable = bulkParsed.rows.filter((r) => !r.duplicate).length;
    const lines = [
      ...bulkParsed.errors.map((e) => "⚠ " + e),
      ...bulkParsed.rows.map((r) => r.duplicate ? "↷ " + r.title + " (đã có, sẽ bỏ qua)" : "+ " + r.title)
    ];
    box.textContent = "";
    const list = document.createElement("div");
    list.className = "bulk-list";
    (lines.length ? lines : ["Chưa có dòng nào để thêm."]).forEach((text) => {
      const p = document.createElement("p");
      p.textContent = text;
      list.appendChild(p);
    });
    box.appendChild(list);
    addBtn.disabled = usable === 0;
    addBtn.textContent = usable ? "Thêm " + usable + " mục" : "Thêm các mục";
  }

  async function addBulk() {
    if (!OWNER_MODE) { toast("Đăng nhập chủ web để thêm hàng loạt."); return; }
    const kind = $("#bulk-kind").value;
    const rows = bulkParsed.rows.filter((r) => !r.duplicate);
    if (!rows.length) return;
    const list = kind === "song" ? songs : anime;
    const addedAt = new Date().toISOString();
    const items = rows.map((row, i) => ({
      ...row, id: uid(kind), index: list.length + i, rank: list.length + i + 1, addedAt, updatedAt: addedAt
    }));
    const next = [...list, ...items];
    const collection = kind === "song" ? { songs: next, anime } : { songs, anime: next };
    if (AUTH_ENABLED) {
      currentVersion = new Date().toISOString();
      try {
        await pushRemoteCollection(collection);
      } catch (e) {
        toast("Không thêm được lên web: " + e.message);
        return;
      }
      if (kind === "song") songs = next;
      else anime = next;
      save();
    } else {
      if (!save(collection)) return;
      if (kind === "song") songs = next;
      else anime = next;
    }
    const prefix = kind === "song" ? "song" : "anime";
    state[prefix + "VoteFilter"] = "all";
    state[prefix + "Query"] = "";
    state[prefix + "Genre"] = "Tất cả";
    const search = $("#" + prefix + "-search");
    if (search) search.value = "";
    recordHistory("bulk", kind, items.length + (kind === "song" ? " bài hát" : " anime"));
    renderAll();
    $("#bulk-input").value = "";
    renderBulkPreview();
    toast((AUTH_ENABLED ? "Đã đăng " : "Đã thêm ") + items.length + (kind === "song" ? " bài hát." : " anime."));
  }

  /* ---------- manager panel ---------- */
  function setTab(tab) {
    document.querySelectorAll(".panel-tab").forEach((btn) => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    $("#song-form").hidden = tab !== "song";
    $("#anime-form").hidden = tab !== "anime";
    $("#data-tools").hidden = tab !== "data";
    const dash = $("#dash-panel");
    if (dash) dash.hidden = tab !== "dash";
    if (tab === "dash") loadDashboard();
  }

  /* ---------- 📊 Bảng điều khiển cho chủ web ---------- */
  const DASH_DAYS = 14;
  let dashBusy = false;

  function dashFetch(url) {
    return fetch(url)
      .then((res) => (res && res.ok ? res.json() : null))
      .catch(() => null);
  }

  function dashKindMap(kind) {
    const map = new Map();
    (kind === "anime" ? anime : songs).forEach((item) => map.set(voteKey(item, kind), item));
    return map;
  }

  function dashTimeAgo(ts) {
    const diff = Date.now() - Number(ts || 0);
    if (!Number.isFinite(diff) || diff < 0) return "vừa xong";
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "vừa xong";
    if (mins < 60) return mins + " phút trước";
    const hours = Math.floor(mins / 60);
    if (hours < 24) return hours + " giờ trước";
    const days = Math.floor(hours / 24);
    if (days < 30) return days + " ngày trước";
    return new Date(Number(ts)).toLocaleDateString("vi-VN");
  }

  function setDashText(id, value) {
    const el = $("#" + id);
    if (el) el.textContent = String(value);
  }

  function renderDashEmpty(id, html) {
    const el = $("#" + id);
    if (el) el.innerHTML = html;
  }

  async function loadDashboard() {
    const root = $("#dash-panel");
    if (!root) return;
    const status = $("#dash-status");
    const showStatus = (text) => {
      if (!status) return;
      status.hidden = !text;
      status.textContent = text || "";
    };
    if (!VOTES_ENABLED) { showStatus("Bình chọn đang tắt (firebaseUrl trống) nên chưa có số liệu."); return; }
    if (dashBusy) return;
    dashBusy = true;
    showStatus("Đang tải số liệu từ Firebase…");
    try {
      const [votesData, timesData, commentsData] = await Promise.all([
        dashFetch(firebaseUrl(VOTES_PATH)),
        dashFetch(firebaseUrl(VOTE_TIMES_PATH)),
        dashFetch(firebaseUrl(COMMENTS_PATH))
      ]);
      const votes = votesData && typeof votesData === "object" ? votesData : {};
      const times = timesData && typeof timesData === "object" ? timesData : {};
      const comments = commentsData && typeof commentsData === "object" ? commentsData : {};

      // ---- phiếu ----
      let songVotes = 0, animeVotes = 0;
      const voters = new Set();
      Object.entries(votes).forEach(([voteId, bucket]) => {
        Object.entries(bucket && typeof bucket === "object" ? bucket : {}).forEach(([uid, raw]) => {
          const n = Number(raw);
          if (!(n >= 1 && n <= 10)) return;
          voters.add(uid);
          if (voteId.startsWith("anime-")) animeVotes++;
          else songVotes++;
        });
      });
      const totalVotes = songVotes + animeVotes;
      setDashText("dash-items", songs.length + anime.length);
      setDashText("dash-items-sub", `${songs.length} bài hát · ${anime.length} anime`);
      setDashText("dash-votes", totalVotes.toLocaleString("vi-VN"));
      setDashText("dash-votes-sub", `${songVotes.toLocaleString("vi-VN")} phiếu nhạc · ${animeVotes.toLocaleString("vi-VN")} anime`);
      setDashText("dash-voters", voters.size.toLocaleString("vi-VN"));
      setDashText("dash-voters-sub", totalVotes && voters.size ? `trung bình ${(totalVotes / voters.size).toFixed(1)} phiếu/người` : "tài khoản đã chấm");

      // ---- bình luận ----
      let commentCount = 0, replyCount = 0;
      const recent = [];
      Object.entries(comments).forEach(([itemKey, bucket]) => {
        Object.entries(bucket && typeof bucket === "object" ? bucket : {}).forEach(([id, c]) => {
          if (!c || typeof c !== "object" || !String(c.text || "").trim()) return;
          commentCount++;
          if (c.parent) replyCount++;
          recent.push({ itemKey, id, text: String(c.text), uid: c.uid || "", at: Number(c.at) || 0, parent: c.parent || null });
        });
      });
      recent.sort((a, b) => b.at - a.at);
      setDashText("dash-comment-total", commentCount.toLocaleString("vi-VN"));
      setDashText("dash-comments-sub", replyCount ? `gồm ${replyCount} trả lời` : "gồm cả trả lời");

      // ---- phiếu theo ngày (14 ngày) ----
      const now = Date.now();
      const dayMs = 86400000;
      const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
      const days = [];
      for (let i = DASH_DAYS - 1; i >= 0; i--) {
        const day = new Date(startOfToday.getTime() - i * dayMs);
        days.push({ time: day.getTime(), label: `${String(day.getDate()).padStart(2, "0")}/${String(day.getMonth() + 1).padStart(2, "0")}`, count: 0 });
      }
      const weekStart = now - 7 * dayMs;
      const weekByItem = new Map();
      let weekVotes = 0;
      let timesSeen = 0;
      Object.entries(times).forEach(([voteId, bucket]) => {
        Object.values(bucket && typeof bucket === "object" ? bucket : {}).forEach((raw) => {
          const ts = Number(raw);
          if (!Number.isFinite(ts) || ts <= 0) return;
          timesSeen++;
          const slot = days.find((d) => ts >= d.time && ts < d.time + dayMs);
          if (slot) slot.count++;
          if (ts >= weekStart) {
            weekVotes++;
            weekByItem.set(voteId, (weekByItem.get(voteId) || 0) + 1);
          }
        });
      });
      const bars = $("#dash-bars");
      if (bars) {
        const peak = Math.max(1, ...days.map((d) => d.count));
        bars.innerHTML = days.map((d) => `
          <div class="dash-bar${d.count ? " has-votes" : ""}" title="${d.label}: ${d.count} phiếu">
            <span class="dash-bar-fill" style="height:${Math.round((d.count / peak) * 100)}%"></span>
            <small>${d.label.slice(0, 2)}</small>
          </div>`).join("");
      }
      const weekPill = $("#dash-week-total");
      if (weekPill) weekPill.textContent = weekVotes ? `🔥 ${weekVotes} phiếu / 7 ngày` : "0 phiếu / 7 ngày";
      const barsNote = $("#dash-bars-note");
      if (barsNote) {
        barsNote.hidden = !!timesSeen;
        barsNote.textContent = "Chưa có dấu thời gian phiếu nào. Nếu Regina vừa publish Rules, hãy chấm thử một bài — biểu đồ sẽ có cột ngay.";
      }

      // ---- top tăng hạng tuần ----
      const titleOf = new Map([...dashKindMap("song")].map(([k, item]) => [k, { title: item.title, kind: "song", key: k }]));
      [...dashKindMap("anime")].forEach(([k, item]) => titleOf.set(k, { title: item.title, kind: "anime", key: k }));
      const top = [...weekByItem.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([voteId, count]) => {
          const info = titleOf.get(voteId);
          const title = info ? info.title : voteId;
          const href = (info && info.kind === "anime" ? "anime.html" : "index.html")
            + "#item=" + (info && info.kind === "anime" ? "anime:" : "song:") + encodeURIComponent(voteId);
          return `<li><a href="${esc(href)}">${esc(title)}</a><span class="dash-top-count">🔥 ${count}</span></li>`;
        });
      renderDashEmpty("dash-top", top.length
        ? top.join("")
        : `<li class="dash-empty">Tuần này chưa có phiếu nào được đóng dấu thời gian.</li>`);

      // ---- cần chú ý ----
      const flags = [];
      const missingCover = [...songs, ...anime].filter((item) => !item.image);
      if (missingCover.length) flags.push(`🖼️ ${missingCover.length} mục chưa có ảnh bìa: ${missingCover.slice(0, 3).map((i) => i.title).join(", ")}${missingCover.length > 3 ? "…" : ""}`);
      const noYouTube = songs.filter((song) => !song.youtube);
      if (noYouTube.length) flags.push(`▶ ${noYouTube.length} bài chưa có link YouTube: ${noYouTube.slice(0, 3).map((i) => i.title).join(", ")}${noYouTube.length > 3 ? "…" : ""}`);
      const noVotes = [...songs, ...anime].filter((item) => {
        const entry = item.key && ratings[item.key] ? ratings[item.key] : null;
        const entryAnime = animeRatings[voteKey(item, "anime")];
        return !(entry && entry.count) && !(entryAnime && entryAnime.count);
      });
      if (noVotes.length) flags.push(`🗳️ ${noVotes.length} mục chưa có lượt chấm nào: ${noVotes.slice(0, 3).map((i) => i.title).join(", ")}${noVotes.length > 3 ? "…" : ""}`);
      if (!flags.length) flags.push("✅ Không có gì bất thường: mục nào cũng có ảnh, có link nghe và đã có phiếu.");
      renderDashEmpty("dash-flags", flags.map((text) => `<li>${esc(text)}</li>`).join(""));

      // ---- bình luận mới nhất ----
      const recentHtml = recent.slice(0, 5).map((c) => {
        const info = titleOf.get(c.itemKey);
        const where = info ? info.title : (c.itemKey.startsWith("anime-") ? c.itemKey.slice(6) : c.itemKey);
        const href = (c.itemKey.startsWith("anime-") ? "anime.html" : "index.html") + "#item="
          + (c.itemKey.startsWith("anime-") ? "anime:" : "song:") + encodeURIComponent(c.itemKey);
        return `<li><a href="${esc(href)}">${esc(where)}</a>
          ${c.parent ? `<span class="dash-pill">trả lời</span>` : ""}
          <p>${esc(c.text.slice(0, 140))}${c.text.length > 140 ? "…" : ""}</p>
          <small>${esc(dashTimeAgo(c.at))}</small></li>`;
      });
      renderDashEmpty("dash-comments-list", recentHtml.length
        ? recentHtml.join("")
        : `<li class="dash-empty">Chưa có bình luận nào.</li>`);

      showStatus(timesData ? "" : "Node `voteTimes` chưa đọc được — Regina publish Rules bản mới (có `voteTimes`) là biểu đồ tuần/tháng chạy.");
    } catch (e) {
      showStatus("Không tải được số liệu: " + (e && e.message ? e.message : "lỗi mạng"));
    } finally {
      dashBusy = false;
    }
  }

  function clearFormStatus(type) {
    const box = $("#" + type + "-form-status");
    if (box) { box.hidden = true; box.textContent = ""; }
    document.querySelectorAll("#" + type + "-form .is-invalid").forEach((el) => el.classList.remove("is-invalid"));
  }

  function formError(type, message, fieldId) {
    const box = $("#" + type + "-form-status");
    if (box) { box.textContent = message; box.hidden = false; }
    if (fieldId) {
      const el = $("#" + fieldId);
      if (el) {
        el.classList.add("is-invalid");
        el.focus();
        if (el.scrollIntoView) el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }
  }

  function resetForm(type) {
    clearFormStatus(type);
    $("#" + type + "-form").reset();
    $("#" + type + "-edit-id").value = "";
    $("#" + type + "-submit").textContent = type === "song" ? "Thêm bài hát" : "Thêm anime";
    pendingImages[type] = null;
    updateImagePreview(type);
  }

  function openEditor(type, id) {
    const list = type === "song" ? songs : anime;
    const item = id ? list.find((x) => x.id === id) : null;
    setTab(type);
    resetForm(type);
    if (!item) return;
    const fields = type === "song"
      ? { title: "song-title", artist: "song-artist", genre: "song-genre", score: "song-score", year: "song-year", note: "song-note", youtube: "song-youtube" }
      : { title: "anime-title", alt: "anime-alt", genre: "anime-genre", score: "anime-score", year: "anime-year", episodes: "anime-episodes", status: "anime-status", note: "anime-note" };
    Object.entries(fields).forEach(([key, inputId]) => {
      const el = $("#" + inputId);
      if (el) el.value = item[key] ?? "";
    });
    $("#" + type + "-edit-id").value = item.id;
    $("#" + type + "-submit").textContent = "Lưu thay đổi";
    pendingImages[type] = item.image || null;
    updateImagePreview(type);
  }

  function openPanel(tab, id) {
    if (!managerVisible) return;
    lastFocused = document.activeElement;
    $("#panel-backdrop").hidden = false;
    document.body.classList.add("panel-open");
    $("#admin-panel").setAttribute("aria-hidden", "false");
    if (!OWNER_MODE) {
      $("#song-form").hidden = true;
      $("#anime-form").hidden = true;
      $("#data-tools").hidden = true;
    } else if (id) openEditor(tab, id);
    else { setTab(tab); resetForm(tab); }
    setTimeout(() => {
      const first = $("#admin-panel").querySelector(".editor-form:not([hidden]) input:not([type=hidden])");
      if (first) first.focus();
    }, 300);
  }

  function closePanel() {
    document.body.classList.remove("panel-open");
    $("#admin-panel").setAttribute("aria-hidden", "true");
    $("#panel-backdrop").hidden = true;
    if (lastFocused && lastFocused.focus) lastFocused.focus();
  }

  async function submitForm(type) {
    if (!OWNER_MODE) { toast("Đăng nhập chủ web để thay đổi danh sách."); return; }
    const list = type === "song" ? songs : anime;
    const title = $("#" + type + "-title").value.trim();
    const genre = $("#" + type + "-genre").value.trim();
    clearFormStatus(type);
    if (!title || !genre) {
      const missing = [!title && (type === "song" ? "Tên bài" : "Tên anime"), !genre && "Thể loại"].filter(Boolean).join(" và ");
      formError(type, "Nhớ nhập " + missing + " trước khi thêm nhé.", type + "-" + (!title ? "title" : "genre"));
      return;
    }
    const editingId = $("#" + type + "-edit-id").value;
    const pos = list.findIndex((x) => x.id === editingId);
    const old = pos >= 0 ? list[pos] : null;
    const numberOrNull = (id) => {
      const raw = $("#" + id).value.trim();
      return raw === "" ? null : Number(raw);
    };
    const item = {
      id: old ? old.id : uid(type),
      index: old ? old.index : list.length,
      rank: old ? old.rank : list.length + 1,
      addedAt: old ? (old.addedAt || null) : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      title,
      genre,
      score: normalizeScore($("#" + type + "-score").value),
      year: numberOrNull(type + "-year"),
      note: $("#" + type + "-note").value.trim() || null,
      image: pendingImages[type] || null
    };
    if (type === "song") {
      item.artist = $("#song-artist").value.trim() || "Không rõ";
      item.youtube = youtubeId($("#song-youtube").value);
    } else {
      item.alt = $("#anime-alt").value.trim() || null;
      item.episodes = numberOrNull("anime-episodes");
      item.status = $("#anime-status").value;
    }
    const duplicate = list.find((x) => x.id !== editingId && itemKey(x, type) === itemKey(item, type));
    if (duplicate) {
      formError(type, (type === "song" ? "Bài hát" : "Anime") + " này đã có trong danh sách rồi.", type + "-title");
      return;
    }
    const next = pos >= 0 ? list.map((x, i) => i === pos ? item : x) : [...list, item];
    const collection = type === "song" ? { songs: next, anime } : { songs, anime: next };
    if (AUTH_ENABLED) {
      currentVersion = new Date().toISOString();
      try {
        await pushRemoteCollection(collection);
      } catch (e) {
        formError(type, "Không đăng được lên web: " + e.message + ". Kiểm tra đăng nhập và Rules Firebase.");
        toast("Không đăng được lên web.");
        return;
      }
      if (type === "song") songs = next;
      else anime = next;
      if (!save()) toast("Đã đăng lên web, nhưng máy không lưu được bộ nhớ.");
    } else {
      if (!save(collection)) {
        formError(type, "Không lưu được vào trình duyệt. Xoá bớt ảnh đã thêm hoặc tải file JSON dự phòng rồi thử lại.");
        return;
      }
      if (type === "song") songs = next;
      else anime = next;
    }
    // Luôn đưa mục vừa thêm về danh sách mặc định, kể cả khi đang lọc/tìm kiếm.
    const prefix = type === "song" ? "song" : "anime";
    state[prefix + "VoteFilter"] = "all";
    state[prefix + "Query"] = "";
    state[prefix + "Genre"] = "Tất cả";
    const search = $("#" + prefix + "-search");
    if (search) search.value = "";
    justVoted[type].clear();
    recordHistory(pos >= 0 ? "edit" : "add", type, title);
    renderAll();
    resetForm(type);
    toast(AUTH_ENABLED
      ? "Đã đăng lên web — mọi người thấy ngay."
      : (pos >= 0 ? "Đã lưu thay đổi." : "Đã thêm vào danh sách."));
  }

  async function deleteItem(type, id) {
    if (!OWNER_MODE) { toast("Đăng nhập chủ web để xoá."); return; }
    const list = type === "song" ? songs : anime;
    const item = list.find((x) => x.id === id);
    if (!item || !window.confirm('Xoá "' + item.title + '" khỏi danh sách?')) return;
    const previous = list.map((x, i) => ({ ...x, index: i }));
    const next = previous.filter((x) => x.id !== id);
    const collection = type === "song" ? { songs: next, anime } : { songs, anime: next };
    if (AUTH_ENABLED) {
      currentVersion = new Date().toISOString();
      try {
        await pushRemoteCollection(collection);
      } catch (e) {
        toast("Không xoá được trên web: " + e.message);
        return;
      }
      if (type === "song") songs = next;
      else anime = next;
      save();
    } else {
      if (!save(collection)) return;
      if (type === "song") songs = next;
      else anime = next;
    }
    recordHistory("delete", type, item.title);
    renderAll();
    const undo = async () => {
      const restore = type === "song" ? { songs: previous, anime } : { songs, anime: previous };
      if (AUTH_ENABLED) {
        currentVersion = new Date().toISOString();
        try {
          await pushRemoteCollection(restore);
        } catch (e) {
          toast("Không hoàn tác được trên web: " + e.message);
          return;
        }
        if (type === "song") songs = previous;
        else anime = previous;
        save();
      } else {
        if (!save(restore)) return;
        if (type === "song") songs = previous;
        else anime = previous;
      }
      recordHistory("restore", type, item.title);
      renderAll();
      toast(AUTH_ENABLED ? "Đã khôi phục trên web." : "Đã hoàn tác.");
    };
    toast(AUTH_ENABLED ? "Đã xoá trên web." : "Đã xoá khỏi danh sách.", "Hoàn tác", undo);
  }

  async function toggleAnimeStatus(id) {
    if (!OWNER_MODE) { toast("Đăng nhập chủ web để đổi trạng thái."); return; }
    const item = anime.find((x) => x.id === id);
    if (!item) return;
    const previous = anime.map((x) => ({ ...x }));
    const currentStatus = animeStatus(item);
    const nextStatus = currentStatus === "Chưa xem" ? "Đang xem"
      : currentStatus === "Đang xem" ? "Đã xem" : "Chưa xem";
    const now = new Date().toISOString();
    const next = anime.map((x) => x.id === id ? { ...x, status: nextStatus, updatedAt: now } : x);
    const collection = { songs, anime: next };
    if (AUTH_ENABLED) {
      currentVersion = new Date().toISOString();
      try { await pushRemoteCollection(collection); }
      catch (e) { toast("Không đổi được trên web: " + e.message); return; }
      anime = next;
      save();
    } else {
      if (!save(collection)) { toast("Không lưu được thay đổi trong trình duyệt."); return; }
      anime = next;
    }
    recordHistory("status", "anime", item.title + " → " + nextStatus);
    renderAll();
    flashStatusToggle(id);
    const undo = async () => {
      const restore = { songs, anime: previous };
      if (AUTH_ENABLED) {
        currentVersion = new Date().toISOString();
        try { await pushRemoteCollection(restore); }
        catch (e) { toast("Không hoàn tác được trên web: " + e.message); return; }
        anime = previous;
        save();
      } else {
        if (!save(restore)) return;
        anime = previous;
      }
      recordHistory("restore", "anime", item.title);
      renderAll();
      flashStatusToggle(id);
      toast(AUTH_ENABLED ? "Đã khôi phục trên web." : "Đã hoàn tác.");
    };
    const messages = {
      "Chưa xem": "Đã đánh dấu chưa xem.",
      "Đang xem": "Đã chuyển sang Đang xem.",
      "Đã xem": "Đã đánh dấu xem xong."
    };
    toast(messages[nextStatus], "Hoàn tác", undo);
  }

  function slugForFile(text, index) {
    return (fold(text || "item").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "item")
      + "-" + index + ".jpg";
  }

  function dataUrlBytes(dataUrl) {
    const match = String(dataUrl).match(/^data:[^;,]*;base64,(.*)$/s);
    if (!match) return new TextEncoder().encode(String(dataUrl));
    const binary = atob(match[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function compressDataUrl(dataUrl) {
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const maxSide = 1200;
            const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
            canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
            const ctx = canvas.getContext("2d");
            if (!ctx) return resolve(dataUrl);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const out = canvas.toDataURL("image/jpeg", 0.82);
            resolve(out && out.length < dataUrl.length ? out : dataUrl);
          } catch (e) { resolve(dataUrl); }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      } catch (e) { resolve(dataUrl); }
    });
  }

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function createZip(files) {
    const parts = [];
    const central = [];
    const encoder = new TextEncoder();
    let offset = 0;
    files.forEach((file) => {
      const name = encoder.encode(file.name);
      const data = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0, true);
      lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true);
      local.set(name, 30);
      parts.push(local, data);

      const record = new Uint8Array(46 + name.length);
      const cv = new DataView(record.buffer);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      record.set(name, 46);
      central.push(record);
      offset += local.length + data.length;
    });
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(8, central.length, true);
    ev.setUint16(10, central.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: "application/zip" });
  }

  async function exportUpdatePackage() {
    const toastEl = $("#toast");
    try {
      if (toastEl) toast("Đang đóng gói…");
      const payload = await publicCollection();
      payload.version = new Date().toISOString();
      const files = [];
      const used = new Set();
      for (const [kind, list] of [["song", payload.songs], ["anime", payload.anime]]) {
        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          if (!isDataImage(item.image)) continue;
          const small = await compressDataUrl(item.image);
          const base = slugForFile(item.title || kind, i);
          let name = "assets/covers/" + base;
          if (used.has(name)) name = "assets/covers/" + i + "-" + base;
          used.add(name);
          files.push({ name, data: dataUrlBytes(small) });
          item.image = name;
        }
      }
      const code = "/** Dữ liệu xuất từ trang web Soricia. Thay nội dung data/data.js bằng file này. */\n"
        + "window.SITE_DATA = " + JSON.stringify(payload, null, 2) + ";\n";
      files.unshift({ name: "data.js", data: code });
      files.push({
        name: "README.txt",
        data: "Gói cap nhat Soricia\n\n"
          + "1. Thay data/data.js bang file data.js trong goi nay.\n"
          + "2. Chep cac file trong assets/covers/ vao repo (khong can doi ten).\n"
          + "3. Commit va day len main de GitHub Pages tu dong cap nhat.\n\n"
          + "Anh duoc nen JPEG toi da 1200px de giam dung luong.\n"
      });
      const blob = createZip(files);
      const day = new Date().toISOString().slice(0, 10);
      downloadFile(blob, "soricia-update-" + day + ".zip", "application/zip");
      toast("Đã tải gói cập nhật (" + files.length + " file).");
    } catch (e) {
      console.warn("Không đóng gói được:", e);
      toast("Không đóng gói được: " + e.message);
    }
  }

  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function initManager() {
    $("#manage-btn").addEventListener("click", () => openPanel(HAS_ANIME && !HAS_MUSIC ? "anime" : "song"));

    const accountBtn = $("#account-btn");
    if (accountBtn) accountBtn.addEventListener("click", () => openAccountModal());
    const myBtn = $("#my-btn");
    if (myBtn) myBtn.addEventListener("click", openMyModal);
    const myClose = $("#my-close");
    if (myClose) myClose.addEventListener("click", closeMyModal);
    const myBackdrop = document.querySelector("[data-close-my]");
    if (myBackdrop) myBackdrop.addEventListener("click", closeMyModal);
    const myContent = $("#my-content");
    if (myContent) myContent.addEventListener("click", (e) => {
      const cp = e.target.closest("[data-copy-profile]");
      if (cp) { copyProfileLink(cp.dataset.copyProfile); return; }
      const del = e.target.closest("[data-my-del]");
      if (del) { deleteMyComment(del.dataset.key, del.dataset.myDel); return; }
      const go = e.target.closest("[data-my-goto]");
      if (go) gotoItem(go.dataset.myGoto, go.dataset.key);
    });
    $("#account-close").addEventListener("click", closeAccountModal);
    const accountBackdrop = document.querySelector("[data-close-account]");
    if (accountBackdrop) accountBackdrop.addEventListener("click", closeAccountModal);
    $("#account-signup").addEventListener("click", async () => {
      const email = $("#account-email").value.trim();
      const password = $("#account-password").value;
      if (!email || password.length < 6) {
        accountStatus("Nhập email và mật khẩu ít nhất 6 ký tự.");
        return;
      }
      if (isOwnerEmail(email)) {
        accountStatus("Email này dùng cho bảng quản lý. Bấm Đăng nhập để vào chế độ quản lý, hoặc dùng email khác để tạo tài khoản người xem.");
        return;
      }
      accountStatus("");
      try {
        const result = await createViewerAccount(email, password);
        if (result.problem) {
          accountStatus(viewerSyncMessage("signup", result.problem));
          return;
        }
        accountStatus(result.moved
          ? "Tạo tài khoản thành công — bạn đã được đăng nhập và giữ lại " + result.moved + " phiếu trước đó."
          : "Tạo tài khoản thành công — bạn đã được đăng nhập. Giờ có thể bình luận và gửi điểm.", "success");
        if (activeComment) renderComments();
      } catch (e) { accountStatus("Không tạo được tài khoản: " + e.message); }
    });
    $("#account-signin").addEventListener("click", async () => {
      const email = $("#account-email").value.trim();
      const password = $("#account-password").value;
      if (!email || !password) { accountStatus("Nhập cả email và mật khẩu nhé."); return; }
      if (isOwnerEmail(email)) {
        accountStatus("");
        try {
          await signInOwner(email, password);
          applyViewerUi();
          accountStatus("Đăng nhập quản lý thành công! Bạn đang ở chế độ chủ web.", "success");
          if (activeComment) renderComments();
        } catch (e) {
          const reason = /INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS/i.test(e.message)
            ? "Sai email hoặc mật khẩu." : e.message;
          accountStatus("Đăng nhập quản lý không được: " + reason);
        }
        return;
      }
      accountStatus("");
      try {
        const result = await signInViewer(email, password);
        if (result.problem) {
          accountStatus(viewerSyncMessage("signin", result.problem));
          return;
        }
        accountStatus(result.moved
          ? "Đăng nhập thành công! Đã giữ lại " + result.moved + " phiếu trước đó."
          : "Đăng nhập thành công! Bạn có thể bình luận và gửi điểm.", "success");
        if (activeComment) renderComments();
      } catch (e) { accountStatus("Đăng nhập không được: " + e.message); }
    });
    $("#account-signout").addEventListener("click", () => {
      const owner = ownerSignedIn();
      const viewer = viewerSignedIn();
      if (owner) signOutOwner(true);
      if (viewer) signOutViewer(true);
      applyViewerUi();
      closeAccountModal();
      if (activeComment) renderComments();
      toast("Đã đăng xuất.");
    });
    $("#account-resync").addEventListener("click", async () => {
      if (!viewerSignedIn()) return;
      accountStatus("");
      try {
        const result = await finishViewerAuth(false);
        if (result.problem) { accountStatus(viewerSyncMessage("resync", result.problem)); return; }
        accountStatus(result.moved
          ? "Đã đồng bộ lại " + result.moved + " phiếu trước đó cho tài khoản này."
          : "Phiếu của bạn đã được đồng bộ. Những bài đã vote vẫn giữ nguyên.", "success");
        if (activeComment) renderComments();
      } catch (e) { accountStatus(viewerSyncMessage("resync", e.message)); }
    });

    $("#account-forgot").addEventListener("click", async () => {
      const email = $("#account-email").value.trim();
      if (!email) { accountStatus("Nhập email của bạn trước, rồi bấm Quên mật khẩu nhé."); return; }
      accountStatus("");
      try {
        await sendPasswordReset(email);
        accountStatus("Đã gửi email đặt lại mật khẩu tới " + email + ". Kiểm tra hộp thư (cả mục Spam) rồi bấm vào link trong thư nhé.", "success");
      } catch (e) { accountStatus("Chưa gửi được email: " + passwordProblemMessage(e.message)); }
    });
    $("#account-change-password").addEventListener("click", async () => {
      const input = $("#account-new-password");
      const next = input.value;
      if (!next || next.length < 6) { accountStatus("Mật khẩu mới cần ít nhất 6 ký tự."); return; }
      accountStatus("");
      try {
        await changeAccountPassword(next);
        input.value = "";
        accountStatus("Đã đổi mật khẩu thành công. Lần sau đăng nhập bằng mật khẩu mới nhé.", "success");
      } catch (e) { accountStatus("Chưa đổi được mật khẩu: " + passwordProblemMessage(e.message)); }
    });

    $("#account-save-name").addEventListener("click", async () => {
      if (!viewerSignedIn()) return;
      if (viewerAuth.displayName) { renderNameState(); return; }
      const input = $("#account-display-name");
      const name = String(input.value || "").trim().replace(/\s+/g, " ");
      if (!name) { accountStatus("Nhập biệt danh bạn muốn dùng nhé."); return; }
      if (name.length < 2) { accountStatus("Biệt danh cần ít nhất 2 ký tự."); return; }
      if (name.length > 30) { accountStatus("Biệt danh tối đa 30 ký tự."); return; }
      if (!/^[\p{L}\p{N} _.-]+$/u.test(name)) { accountStatus("Biệt danh chỉ dùng chữ, số, khoảng trắng hoặc dấu . _ - nhé."); return; }
      accountStatus("");
      try {
        await claimDisplayName(name);
        applyViewerUi();
        accountStatus("Đã đặt biệt danh \"" + name + "\" — biệt danh đã khoá, hiện chưa đổi được. Bình luận và bảng vinh danh sẽ hiện tên này.", "success");
      } catch (e) {
        applyViewerUi();
        accountStatus(/HTTP 401|HTTP 403/i.test(e.message)
          ? "Tính năng biệt danh chưa sẵn sàng trên máy chủ. Thử lại sau nhé."
          : e.message);
      }
      if (activeComment) renderComments();
    });

    $("#account-merge-run").addEventListener("click", async () => {
      if (!viewerSignedIn()) return;
      const email = $("#merge-email").value.trim();
      const password = $("#merge-password").value;
      if (!email || !password) { accountStatus("Nhập email và mật khẩu của tài khoản cũ nhé."); return; }
      if (isOwnerEmail(email) && ownerSignedIn()) { accountStatus("Đó chính là tài khoản quản lý đang đăng nhập rồi."); return; }
      accountStatus("");
      try {
        const result = await mergeVotesFrom(email, password);
        $("#merge-password").value = "";
        if (result.failed) {
          accountStatus("Đã gộp " + result.moved + " phiếu, còn " + result.failed + " phiếu bị lỗi mạng. Bấm Gộp lại để tiếp tục phần còn lại.", "success");
        } else if (result.deleteFailed) {
          accountStatus("Đã chép " + result.moved + " phiếu sang tài khoản này, nhưng chưa xoá được " + result.deleteFailed + " phiếu ở tài khoản cũ (cần chủ web Publish bản Rules mới nhất). Publish xong bấm Gộp lại lần nữa là sạch.", "success");
        } else {
          accountStatus("Đã gộp xong! Chuyển " + result.moved + " phiếu"
            + (result.kept ? ", giữ nguyên " + result.kept + " phiếu đã có" : "")
            + (result.commentsMoved ? ", chuyển " + result.commentsMoved + " bình luận" : "")
            + " về tài khoản này. Từ giờ chỉ cần đăng nhập tài khoản này.", "success");
        }
      } catch (e) {
        const reason = /INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS/i.test(e.message)
          ? "Sai email hoặc mật khẩu của tài khoản cũ." : passwordProblemMessage(e.message);
        accountStatus("Chưa gộp được: " + reason);
      }
    });

    const reclaimList = $("#reclaim-list");
    if (reclaimList) reclaimList.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-reclaim]");
      if (!btn) return;
      const count = btn.dataset.count || "";
      if (!window.confirm("Chuyển " + count + " phiếu từ danh tính này về tài khoản quản lý? Chỉ làm khi đây là tài khoản cũ của bạn.")) return;
      accountStatus("");
      try {
        const result = await reclaimVotesFrom(btn.dataset.reclaim);
        renderReclaimList();
        if (result.failed) {
          accountStatus("Đã chuyển " + result.moved + " phiếu, còn " + result.failed + " phiếu bị lỗi mạng. Bấm chuyển lại để tiếp tục phần còn lại.", "success");
        } else if (result.deleteFailed) {
          accountStatus("Đã chép " + result.moved + " phiếu về tài khoản quản lý, nhưng chưa xoá được " + result.deleteFailed + " phiếu ở danh tính cũ (cần Publish bản Rules mới nhất). Publish xong bấm chuyển lại là sạch.", "success");
        } else {
          accountStatus("Đã thu hồi xong! Chuyển " + result.moved + " phiếu"
            + (result.kept ? ", giữ nguyên " + result.kept + " phiếu đã có" : "")
            + (result.commentsMoved ? ", chuyển " + result.commentsMoved + " bình luận" : "")
            + " về tài khoản quản lý.", "success");
        }
      } catch (err) { accountStatus("Chưa thu hồi được: " + passwordProblemMessage(err.message)); }
    });

    $("#comment-close").addEventListener("click", closeCommentModal);
    const commentBackdrop = document.querySelector("[data-close-comment]");
    if (commentBackdrop) commentBackdrop.addEventListener("click", closeCommentModal);
    $("#comment-form").addEventListener("submit", (e) => { e.preventDefault(); postComment(); });
    const commentList = $("#comment-list");
    if (commentList) {
      commentList.addEventListener("submit", (e) => {
        const form = e.target.closest("[data-reply-form]");
        if (!form) return;
        e.preventDefault();
        postComment(form.dataset.replyForm);
      });
    }
    $("#comment-account-btn").addEventListener("click", () => openAccountModal("Đăng nhập hoặc tạo tài khoản để bình luận. Phiếu vote trước đó của bạn sẽ được giữ lại."));
    if (AUTH_ENABLED) {
      $("#auth-signin").addEventListener("click", async () => {
        const status = $("#auth-status");
        const email = $("#auth-email").value.trim();
        const password = $("#auth-password").value;
        if (!email || !password) {
          status.textContent = "Nhập cả email và mật khẩu nhé.";
          status.hidden = false;
          return;
        }
        status.hidden = true;
        try {
          await signInOwner(email, password);
          $("#auth-password").value = "";
          toast("Đã đăng nhập chủ web.");
        } catch (e) {
          status.textContent = "Đăng nhập không được: " + e.message;
          status.hidden = false;
        }
      });
      $("#auth-signout").addEventListener("click", signOutOwner);
      $("#auth-publish").addEventListener("click", async () => {
        currentVersion = new Date().toISOString();
        try {
          await pushRemoteCollection();
          save();
          recordHistory("publish", "data", "Firebase");
          toast("Đã đăng danh sách hiện tại lên web.");
        } catch (e) {
          toast("Không đăng được: " + e.message);
        }
      });
    }
    $("#panel-close").addEventListener("click", closePanel);
    $("#panel-backdrop").addEventListener("click", closePanel);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const modal = $("#player-modal");
      if (modal && !modal.hidden) {
        if (modal.classList.contains("is-expanded")) setPlayerSize(false);
        else closePlayer();
      } else if (document.body.classList.contains("panel-open")) closePanel();
    });
    document.querySelectorAll(".panel-tab").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.tab));
    });
    const dashRefresh = $("#dash-refresh");
    if (dashRefresh) dashRefresh.addEventListener("click", () => loadDashboard());

    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-close-player]")) { closePlayer(); return; }
      if (e.target.closest("[data-toggle-player]")) {
        const modal = $("#player-modal");
        if (modal) setPlayerSize(!modal.classList.contains("is-expanded"));
        return;
      }
      const commentButton = e.target.closest("[data-comment-key]");
      if (commentButton) {
        openCommentModal(commentButton.dataset.commentKind, commentButton.dataset.commentKey, commentButton.dataset.commentTitle);
        return;
      }
      const deleteCommentButton = e.target.closest("[data-delete-comment]");
      if (deleteCommentButton) { deleteComment(deleteCommentButton.dataset.deleteComment); return; }
      const likeButton = e.target.closest("[data-like-comment]");
      if (likeButton) { toggleCommentLike(likeButton.dataset.likeComment); return; }
      const replyButton = e.target.closest("[data-reply-comment]");
      if (replyButton) {
        const id = replyButton.dataset.replyComment;
        replyTo = replyTo === id ? null : id;
        renderComments();
        const box = document.getElementById("reply-text-" + id);
        if (box && box.focus) box.focus();
        return;
      }
      const cancelReply = e.target.closest("[data-cancel-reply]");
      if (cancelReply) { replyTo = null; renderComments(); return; }
      const sortChip = e.target.closest("[data-comment-sort]");
      if (sortChip) { setCommentSort(sortChip.dataset.commentSort); return; }
      const statusToggle = e.target.closest("[data-status-toggle]");
      if (statusToggle) { toggleAnimeStatus(statusToggle.dataset.statusToggle); return; }
      const share = e.target.closest("[data-share]");
      if (share) { copyShareLink(share.dataset.share, share.dataset.shareKey); return; }
      const play = e.target.closest("[data-play]");
      if (play) { openPlayer(play.dataset.play, play.dataset.title); return; }
      const opener = e.target.closest("[data-open-editor]");
      if (opener) { openPanel(opener.dataset.openEditor); return; }
      const button = e.target.closest("button[data-action]");
      if (!button) return;
      if (button.dataset.action === "vote") { submitVote("song", button.dataset.id, Number(button.dataset.score)); return; }
      if (button.dataset.action === "edit") openPanel(button.dataset.type, button.dataset.id);
      if (button.dataset.action === "delete") deleteItem(button.dataset.type, button.dataset.id);
    });

    // Chặn trình duyệt tự điền email/mật khẩu đã lưu vào ô tìm kiếm và ô chấm điểm:
    // các ô này để readonly (trình duyệt không tự điền vào ô readonly), chỉ mở khoá
    // khi người dùng thật sự chạm/bấm vào. Ô đăng nhập thật không bị ảnh hưởng.
    const unlockNofill = (e) => {
      const input = e.target.closest ? e.target.closest("input[data-nofill]") : null;
      if (input) input.removeAttribute("readonly");
    };
    document.addEventListener("focusin", unlockNofill);
    document.addEventListener("pointerdown", unlockNofill);

    document.addEventListener("input", (e) => {
      if (!e.target.matches(".vote-form input")) return;
      const form = e.target.closest("form.vote-form");
      const drafts = form.dataset.kind === "anime" ? animeVoteDrafts : voteDrafts;
      drafts[form.dataset.song] = e.target.value;
    });

    document.addEventListener("submit", (e) => {
      const form = e.target.closest("form.vote-form");
      if (!form) return;
      e.preventDefault();
      const input = form.querySelector("input");
      const raw = String(input.value).trim().replace(",", ".");
      const score = Number(raw);
      if (raw === "" || !Number.isFinite(score) || score < 1 || score > 10) {
        toast("Nhập điểm từ 1 đến 10 nhé.");
        input.focus();
        return;
      }
      submitVote(form.dataset.kind || "song", form.dataset.song, score);
    });

    ["song", "anime"].forEach((type) => {
      $("#" + type + "-form").addEventListener("submit", (e) => { e.preventDefault(); submitForm(type); });
      $("#" + type + "-submit").addEventListener("click", (e) => { e.preventDefault(); submitForm(type); });
      $("#" + type + "-form").addEventListener("input", (e) => {
        if (e.target.classList.contains("is-invalid")) e.target.classList.remove("is-invalid");
        const box = $("#" + type + "-form-status");
        if (box && !box.hidden) box.hidden = true;
      });
      $("#" + type + "-image").addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try { pendingImages[type] = await readImage(file); updateImagePreview(type); }
        catch (err) { toast("Không đọc được ảnh. Thử file khác nhé."); }
      });
      $("#" + type + "-remove-image").addEventListener("click", () => {
        pendingImages[type] = null;
        $("#" + type + "-image").value = "";
        updateImagePreview(type);
      });
    });
    const findPoster = $("#anime-find-poster");
    if (findPoster) findPoster.addEventListener("click", findAnimePoster);
    $("#bulk-preview").addEventListener("click", renderBulkPreview);
    $("#bulk-kind").addEventListener("change", renderBulkPreview);
    $("#bulk-add").addEventListener("click", addBulk);

    $("#export-json").addEventListener("click", async () => {
      const payload = await publicCollection();
      downloadFile(JSON.stringify(payload, null, 2), "soricia-data.json", "application/json");
      toast("Đã tải file JSON.");
    });

    $("#export-js").addEventListener("click", async () => {
      const payload = await publicCollection();
      payload.version = new Date().toISOString();
      const code = "/** Dữ liệu xuất từ trang web Soricia. Thay nội dung data/data.js bằng file này. */\nwindow.SITE_DATA = " + JSON.stringify(payload, null, 2) + ";\n";
      downloadFile(code, "data.js", "text/javascript");
      toast("Đã tải data.js.");
    });

    $("#export-package").addEventListener("click", exportUpdatePackage);
    $("#health-check").addEventListener("click", runHealthCheck);
    $("#cleanup-images").addEventListener("click", cleanupUnusedImages);
    $("#history-clear").addEventListener("click", () => {
      if (!OWNER_MODE) return;
      if (!window.confirm("Xoá nhật ký chủ web trên thiết bị này?")) return;
      try { localStorage.removeItem(HISTORY_KEY); } catch (e) { /* ignore */ }
      renderHistory();
      toast("Đã xoá nhật ký.");
    });

    const dailyPick = $("#daily-pick");
    if (dailyPick) dailyPick.addEventListener("click", () => {
      if (!dailySong) return;
      if (dailySong.youtube) {
        openPlayer(dailySong.youtube, dailySong.title);
      } else {
        window.location.hash = "#item=song:" + encodeURIComponent(voteKey(dailySong, "song"));
        applyDeepLink();
      }
    });
    const dailyShare = $("#daily-share");
    if (dailyShare) dailyShare.addEventListener("click", async () => {
      if (!dailySong) return;
      const url = window.location.origin + window.location.pathname
        + "?daily=" + encodeURIComponent(dailySeed())
        + "#item=song:" + encodeURIComponent(voteKey(dailySong, "song"));
      if (window.SORICIA_SHARE) {
        window.SORICIA_SHARE.open(shareCardPayload("song", voteKey(dailySong, "song"), dailySong, url));
        return;
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(url);
        else {
          const input = document.createElement("textarea");
          input.value = url; document.body.appendChild(input); input.select();
          document.execCommand("copy"); input.remove();
        }
        toast("Đã copy link bài hát hôm nay.");
      } catch (e) { window.prompt("Copy link này:", url); }
    });

    const remoteBanner = $("#remote-banner");
    if (remoteBanner) {
      $("#remote-dismiss").addEventListener("click", () => {
        pendingRemoteVersion = null;
        remoteBanner.hidden = true;
      });
      $("#remote-reload").addEventListener("click", async () => {
        if (!window.confirm("Tải bản dữ liệu mới? Mọi thay đổi chưa lưu trong bảng quản lý sẽ mất.")) return;
        remoteBanner.hidden = true;
        pendingRemoteVersion = null;
        await pullRemoteCollection();
        applyDeepLink();
        toast("Đã tải dữ liệu mới.");
      });
    }

    $("#import-json").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = JSON.parse(reader.result);
          currentVersion = parsed.version || new Date().toISOString();
          songs = normalize(parsed.songs, "song");
          anime = normalize(parsed.anime, "anime");
          await stashDataImages();
          await hydrateImageCache();
          save(); renderAll();
          recordHistory("import", "data", "từ file JSON");
          toast("Đã nhập dữ liệu thành công.");
        } catch (err) {
          toast("File JSON không hợp lệ.");
        }
        e.target.value = "";
      };
      reader.readAsText(file);
    });

    $("#restore-backup").addEventListener("click", () => {
      let backup = null;
      try { backup = localStorage.getItem(BACKUP_KEY); } catch (e) { /* ignore */ }
      if (!backup || !window.confirm("Khôi phục bản đã lưu trước đó trong trình duyệt?")) {
        if (!backup) toast("Không có bản sao lưu trong trình duyệt này.");
        return;
      }
      try {
        const parsed = expandCollection(JSON.parse(backup));
        songs = normalize(parsed.songs, "song");
        anime = normalize(parsed.anime, "anime");
        save(); renderAll();
        recordHistory("restore", "data", "bản sao lưu");
        toast("Đã khôi phục bản sao lưu.");
      } catch (e) {
        toast("Bản sao lưu không hợp lệ.");
      }
    });

    $("#reset-data").addEventListener("click", () => {
      if (!window.confirm("Khôi phục dữ liệu gốc từ data.js? Mọi thay đổi trong trình duyệt sẽ mất.")) return;
      currentVersion = SEED_VERSION;
      songs = normalize(SEED.songs, "song");
      anime = normalize(SEED.anime, "anime");
      save(); renderAll();
      recordHistory("reset", "data", "dữ liệu gốc");
      toast("Đã khôi phục dữ liệu gốc.");
    });
  }

  function initTheme() {
    const root = document.documentElement;
    let saved = null;
    try { saved = localStorage.getItem("soricia-theme"); } catch (e) { /* private mode */ }
    if (saved === "light" || saved === "dark") root.dataset.theme = saved;
    $("#theme-toggle").addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try { localStorage.setItem("soricia-theme", next); } catch (e) { /* ignore */ }
    });
  }

  function initReveal() {
    const elements = document.querySelectorAll(".reveal");
    if (!("IntersectionObserver" in window)) {
      elements.forEach((el) => el.classList.add("is-visible"));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    elements.forEach((el) => observer.observe(el));
  }

  let initialized = false;
  async function init() {
    if (initialized) return;
    initialized = true;
    initTheme();
    applyOwnerUi();
    applyViewerUi();
    initManager();
    initPlayerDrag();
    const year = new Date().getFullYear();
    $("#hero-year").textContent = year;
    $("#footer-year").textContent = year;
    if (HAS_MUSIC) {
      document.querySelectorAll("#music-tabs .view-tab").forEach((tab) => {
        tab.addEventListener("click", () => setSongView(tab.dataset.view));
      });
      $("#music-search").addEventListener("input", (e) => { state.songQuery = e.target.value; renderSongs(false); });
      $("#music-sort").addEventListener("change", (e) => { state.songSort = e.target.value; renderSongs(true); flagListSwap("song"); });
    }
    if (HAS_ANIME) {
      document.querySelectorAll("#anime-tabs .view-tab").forEach((tab) => {
        tab.addEventListener("click", () => setAnimeView(tab.dataset.view));
      });
      $("#anime-search").addEventListener("input", (e) => { state.animeQuery = e.target.value; renderAnime(false); });
      $("#anime-sort").addEventListener("change", (e) => { state.animeSort = e.target.value; renderAnime(true); flagListSwap("anime"); });
    }
    await hydrateImageCache();
    initMusicGenre();
    renderAll();
    animateStats();
    loadComments();
    await mirrorOwnerToViewer();
    if (viewerSignedIn()) finishViewerAuth(false);
    applyDeepLink();
    window.addEventListener("hashchange", applyDeepLink);
    loadRatings();
    if (AUTH_ENABLED) {
      pullRemoteCollection();
      window.setInterval(checkRemoteUpdates, 30000);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) checkRemoteUpdates();
      });
    }
    initReveal();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
