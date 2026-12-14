// 🥚 Bí mật nhỏ của Soricia — người xem tự đi tìm.
// Ba cách mở: gõ "soricia", bấm chuỗi ↑ ↑ ↓ ↓ ← → ← → B A, hoặc chạm 7 lần vào logo.
// Tìm được rồi thì máy nhớ (localStorage) và danh hiệu ẩn hiện ở trang cá nhân.
(function () {
  "use strict";

  const KEY = "soricia.egg.v1";
  const TITLE = "Kẻ Dò Đường";
  const SECRET_WORD = "soricia";
  const KONAMI = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
  const REDUCED = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  let overlay = null;
  let lastFocus = null;
  let seq = [];
  let typed = "";
  let taps = [];

  function foundAt() {
    try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; }
  }

  function remember() {
    try { localStorage.setItem(KEY, new Date().toISOString()); } catch (e) { /* trình duyệt chặn thì thôi */ }
  }

  function isTyping(target) {
    if (!target || !target.tagName) return false;
    const tag = target.tagName.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
  }

  function build() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.className = "egg-overlay";
    overlay.id = "egg-overlay";
    overlay.hidden = true;
    document.body.classList.remove("egg-open");
    const sparks = REDUCED ? "" : Array.from({ length: 16 }, (_, i) => {
      const left = Math.round(6 + Math.random() * 88);
      const delay = (Math.random() * 2.4).toFixed(2);
      const dur = (2.6 + Math.random() * 2.4).toFixed(2);
      const size = (0.7 + Math.random() * 0.9).toFixed(2);
      const glyph = ["✦", "✧", "♪", "❋", "·", "🪷", "🌙"][i % 7];
      return `<span class="egg-spark" style="--x:${left}%;--d:${delay}s;--t:${dur}s;--s:${size}">${glyph}</span>`;
    }).join("");
    overlay.innerHTML = `
      <div class="egg-backdrop" data-egg-close="1"></div>
      <div class="egg-sparks" aria-hidden="true">${sparks}</div>
      <div class="egg-card" role="dialog" aria-modal="true" aria-labelledby="egg-title" aria-describedby="egg-text">
        <button class="egg-close" type="button" data-egg-close="1" aria-label="Đóng bí mật">×</button>
        <p class="egg-kicker">✦ BÍ MẬT CỦA SORICIA ✦</p>
        <h2 id="egg-title">🥚 Regina giấu gì ở đây vậy ta…</h2>
        <p class="egg-text" id="egg-text">
          Bạn vừa tìm thấy chỗ mà gần như không ai để ý. Truyền thuyết kể rằng: ai xếp hạng đủ <b>100 bài</b>
          rồi mở bảng này lúc nửa đêm sẽ nghe được tiếng sóng giữa một bài Phonk… <i>(chưa ai kiểm chứng)</i>.
        </p>
        <p class="egg-reward">🌙 Danh hiệu ẩn: <b>${TITLE}</b></p>
        <p class="egg-hint">Lưu trên máy này thôi nhé — mai mở lại vẫn còn, và danh hiệu sẽ hiện ở trang cá nhân của bạn.</p>
        <button class="btn btn-primary egg-ok" type="button" data-egg-close="1">Nhận bí kíp</button>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelectorAll("[data-egg-close]").forEach((el) => {
      el.addEventListener("click", close);
    });
    return overlay;
  }

  function open() {
    const box = build();
    if (!box.hidden) return;
    remember();
    addFoundMark();
    lastFocus = document.activeElement;
    box.hidden = false;
    document.body.classList.add("egg-open");
    box.classList.remove("is-open");
    void box.offsetWidth;
    box.classList.add("is-open");
    const focusTarget = box.querySelector(".egg-ok");
    if (focusTarget && focusTarget.focus) focusTarget.focus();
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.classList.remove("is-open");
    overlay.hidden = true;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function addFoundMark() {
    document.body.classList.add("egg-found");
    const brand = document.querySelector(".brand");
    if (brand && !brand.querySelector(".egg-brand-mark")) {
      const mark = document.createElement("span");
      mark.className = "egg-brand-mark";
      mark.setAttribute("aria-hidden", "true");
      mark.title = "Bạn đã tìm ra bí mật của Soricia";
      mark.textContent = "🌙";
      brand.appendChild(mark);
    }
  }

  function onKey(event) {
    if (event.key === "Escape") { close(); return; }
    if (isTyping(event.target)) return;

    const key = event.key;
    seq.push(key);
    if (seq.length > KONAMI.length) seq = seq.slice(-KONAMI.length);
    if (seq.length === KONAMI.length && seq.every((k, i) => k.toLowerCase() === KONAMI[i].toLowerCase())) {
      seq = [];
      open();
      return;
    }

    if (key.length === 1) {
      typed = (typed + key.toLowerCase()).slice(-SECRET_WORD.length);
      if (typed === SECRET_WORD) { typed = ""; open(); }
    }
  }

  function onTap(event) {
    const brand = event.target.closest && event.target.closest(".brand-mark, .brand-name");
    if (!brand) return;
    const now = Date.now();
    taps = taps.filter((t) => now - t < 2600);
    taps.push(now);
    if (taps.length >= 7) { taps = []; open(); }
  }

  function init() {
    if (foundAt()) addFoundMark();
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onTap);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.SORICIA_EGG = { open, title: TITLE, key: KEY };
})();
