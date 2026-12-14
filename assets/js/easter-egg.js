// 🥚 Bí mật nhỏ của Soricia — người xem tự đi tìm.
// Cách mở: chạm 3 lần vào logo, giữ logo ~0,8 giây, gõ "soricia" (kể cả trong ô tìm kiếm),
// hoặc bấm chuỗi ↑ ↑ ↓ ↓ ← → ← → B A. Có dòng gợi ý nhỏ ở cuối trang cho ai muốn xin gợi ý.
// Tìm được rồi thì máy nhớ (localStorage) và danh hiệu ẩn hiện ở trang cá nhân.
(function () {
  "use strict";

  const KEY = "soricia.egg.v1";
  const TITLE = "Kẻ Dò Đường";
  const SECRET_WORD = "soricia";
  const KONAMI = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
  const TAPS_TO_OPEN = 3;
  const HOLD_MS = 800;
  const REDUCED = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  const HINTS = [
    "Thử chạm 3 lần vào logo SORICIA ở góc trên nhé.",
    "Hoặc giữ logo SORICIA một chút (khoảng 1 giây) — đừng nhấc tay vội.",
    "Hoặc gõ chữ “soricia” vào ô tìm kiếm bài hát.",
    "Cao thủ thì bấm ↑ ↑ ↓ ↓ ← → ← → B A. Hết gợi ý rồi, đi tìm đi!"
  ];

  let overlay = null;
  let hintBar = null;
  let hintIndex = 0;
  let lastFocus = null;
  let seq = [];
  let typed = "";
  let taps = [];
  let holdTimer = null;

  function foundAt() {
    try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; }
  }

  function remember() {
    try { localStorage.setItem(KEY, new Date().toISOString()); } catch (e) { /* trình duyệt chặn thì thôi */ }
  }

  // Chỉ bỏ qua khi đang viết bình luận dài; ô tìm kiếm vẫn gõ bí mật được.
  function isBlocked(target) {
    if (!target || !target.tagName) return false;
    const tag = target.tagName.toLowerCase();
    if (tag === "textarea" || tag === "select") return true;
    return target.isContentEditable === true;
  }

  function build() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.className = "egg-overlay";
    overlay.id = "egg-overlay";
    overlay.hidden = true;
    const sparks = REDUCED ? "" : Array.from({ length: 16 }, (_, i) => {
      const left = Math.round(6 + Math.random() * 88);
      const delay = (Math.random() * 2.4).toFixed(2);
      const dur = (2.6 + Math.random() * 2.4).toFixed(2);
      const size = (0.7 + Math.random() * 0.9).toFixed(2);
      const glyph = ["✦", "✧", "♪", "❋", "·", "🪷", "🌙"][i % 7];
      return `<span class="egg-spark" style="--x:${left}%;--d:${delay}s;--t:${dur}s;--s:${size}">${glyph}</span>`;
    }).join("");
    const firstTime = !foundAt();
    overlay.innerHTML = `
      <div class="egg-backdrop" data-egg-close="1"></div>
      <div class="egg-sparks" aria-hidden="true">${sparks}</div>
      <div class="egg-card" role="dialog" aria-modal="true" aria-labelledby="egg-title" aria-describedby="egg-text">
        <button class="egg-close" type="button" data-egg-close="1" aria-label="Đóng bí mật">×</button>
        <p class="egg-kicker">✦ BÍ MẬT CỦA SORICIA ✦</p>
        <h2 id="egg-title">🥚 ${firstTime ? "Bạn tìm ra rồi!" : "Chào lại nhà dò đường!"}</h2>
        <p class="egg-text" id="egg-text">
          Bạn vừa chạm tới chỗ mà gần như không ai để ý. Truyền thuyết kể rằng: ai xếp hạng đủ <b>100 bài</b>
          rồi mở bảng này lúc nửa đêm sẽ nghe được tiếng sóng giữa một bài Phonk… <i>(chưa ai kiểm chứng)</i>.
        </p>
        <p class="egg-reward">🌙 Danh hiệu ẩn: <b>${TITLE}</b></p>
        <ul class="egg-ways">
          <li>Chạm 3 lần vào logo SORICIA</li>
          <li>Giữ logo khoảng 1 giây</li>
          <li>Gõ “soricia” — kể cả trong ô tìm kiếm</li>
          <li>↑ ↑ ↓ ↓ ← → ← → B A</li>
        </ul>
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
    const repeat = !!foundAt();
    remember();
    addFoundMark();
    lastFocus = document.activeElement;
    box.hidden = false;
    document.body.classList.add("egg-open");
    box.classList.remove("is-open");
    void box.offsetWidth;
    box.classList.add("is-open");
    // Câu chào đổi theo lần đầu / lần quay lại, để mở lại vẫn thấy khác nhau.
    const titleEl = box.querySelector("#egg-title");
    if (titleEl) titleEl.textContent = repeat ? "🥚 Chào lại nhà dò đường!" : "🥚 Bạn tìm ra rồi!";
    const focusTarget = box.querySelector(".egg-ok");
    if (focusTarget && focusTarget.focus) focusTarget.focus();
    if (hintBar) renderHintBar();
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.classList.remove("is-open");
    overlay.hidden = true;
    document.body.classList.remove("egg-open");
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

  // Phản hồi nhỏ sau mỗi lần chạm logo để người xem biết mình đang đi đúng đường.
  function nudgeBrand(brand) {
    if (!brand || REDUCED) return;
    brand.classList.remove("is-egg-tapped");
    void brand.offsetWidth;
    brand.classList.add("is-egg-tapped");
    window.setTimeout(() => brand.classList.remove("is-egg-tapped"), 420);
  }

  function onKey(event) {
    if (event.key === "Escape") { close(); return; }
    if (isBlocked(event.target)) return;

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

  function brandOf(target) {
    if (!target || !target.closest) return null;
    return target.closest(".brand");
  }

  function onTap(event) {
    const brand = brandOf(event.target);
    if (!brand) return;
    const now = Date.now();
    taps = taps.filter((t) => now - t < 4000);
    taps.push(now);
    nudgeBrand(brand);
    if (taps.length >= TAPS_TO_OPEN) { taps = []; open(); }
  }

  function onHoldStart(event) {
    const brand = brandOf(event.target);
    if (!brand) return;
    clearTimeout(holdTimer);
    holdTimer = window.setTimeout(() => { holdTimer = null; nudgeBrand(brand); open(); }, HOLD_MS);
  }

  function onHoldEnd() {
    clearTimeout(holdTimer);
    holdTimer = null;
  }

  function renderHintBar() {
    if (!hintBar) return;
    const found = !!foundAt();
    hintBar.innerHTML = found
      ? `<button type="button" class="egg-hint-btn is-found">🌙 Bí mật đã mở — xem lại</button>`
      : `<button type="button" class="egg-hint-btn">🥚 Có một bí mật nhỏ trốn trong trang này<span>Xin gợi ý</span></button>
         <p class="egg-hint-text" hidden></p>`;
    const button = hintBar.querySelector(".egg-hint-btn");
    const text = hintBar.querySelector(".egg-hint-text");
    button.addEventListener("click", () => {
      if (found) { open(); return; }
      text.hidden = false;
      text.textContent = HINTS[hintIndex % HINTS.length];
      hintIndex += 1;
      button.querySelector("span").textContent = hintIndex >= HINTS.length ? "Hết gợi ý" : "Gợi ý tiếp";
    });
  }

  function buildHintBar() {
    if (hintBar) return;
    hintBar = document.createElement("div");
    hintBar.className = "egg-hint-bar";
    hintBar.setAttribute("aria-live", "polite");
    document.body.appendChild(hintBar);
    renderHintBar();
  }

  function init() {
    if (foundAt()) addFoundMark();
    buildHintBar();
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onTap);
    document.addEventListener("pointerdown", onHoldStart);
    document.addEventListener("pointerup", onHoldEnd);
    document.addEventListener("pointercancel", onHoldEnd);
    document.addEventListener("pointerleave", onHoldEnd);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.SORICIA_EGG = { open, title: TITLE, key: KEY };
})();
