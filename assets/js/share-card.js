// Thẻ chia sẻ của Soricia: vẽ ảnh 1080×1080 ngay trên máy người xem (canvas),
// cho phép gửi kèm ảnh qua hộp chia sẻ của điện thoại, tải ảnh, hoặc copy link.
// Nếu trình duyệt không vẽ được canvas thì vẫn mở khung với ảnh xem trước mặc định + link.
(function () {
  "use strict";

  const OG_IMAGE = "assets/share/og-soricia.jpg";
  const SITE_HOST = "oribaka.github.io/soricia";
  const FONT = '"Be Vietnam Pro", "Space Grotesk", system-ui, -apple-system, "Segoe UI", sans-serif';
  let overlay = null;
  let currentUrl = "";
  let previewObjectUrl = "";
  let cardFile = null;
  let lastFocus = null;
  let busy = false;

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
  }

  function canDrawCanvas() {
    try {
      const test = document.createElement("canvas");
      test.width = 8; test.height = 8;
      return !!(test.getContext && test.getContext("2d"));
    } catch (e) { return false; }
  }

  function loadImage(src) {
    return new Promise((resolve) => {
      if (!src) { resolve(null); return; }
      const img = new Image();
      img.crossOrigin = "anonymous";
      // Ảnh bìa tải chậm hoặc chặn CORS thì vẽ nền gradient thay vì treo cả thẻ.
      const timer = window.setTimeout(() => resolve(null), 4000);
      img.onload = () => { window.clearTimeout(timer); resolve(img); };
      img.onerror = () => { window.clearTimeout(timer); resolve(null); };
      img.src = src;
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, radius); return; }
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    words.forEach((word) => {
      const candidate = line ? line + " " + word : word;
      if (ctx.measureText(candidate).width <= maxWidth || !line) line = candidate;
      else { lines.push(line); line = word; }
    });
    if (line) lines.push(line);
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 3 && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -2);
    kept[maxLines - 1] = last.replace(/[ ,;.]*$/, "") + "…";
    return kept;
  }

  function drawCover(ctx, img, x, y, size) {
    ctx.save();
    roundRect(ctx, x, y, size, size, 36);
    ctx.clip();
    if (img && img.width) {
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, x + (size - w) / 2, y + (size - h) / 2, w, h);
    } else {
      const grad = ctx.createLinearGradient(x, y, x + size, y + size);
      grad.addColorStop(0, "#6b53e8");
      grad.addColorStop(0.5, "#9c8bff");
      grad.addColorStop(1, "#ff7fd4");
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, size, size);
      ctx.fillStyle = "rgba(255,255,255,.92)";
      ctx.font = "700 190px " + FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("♪", x + size / 2, y + size / 2 + 8);
    }
    ctx.restore();
    // Viền mảnh cho ảnh bìa sáng/tối đều đẹp.
    ctx.save();
    roundRect(ctx, x, y, size, size, 36);
    ctx.strokeStyle = "rgba(255,255,255,.16)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  async function renderCard(data) {
    const W = 1080;
    const H = 1080;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Nền tối + hai quầng sáng tím/hồng giống trang web.
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#0b0c12");
    bg.addColorStop(0.55, "#12131a");
    bg.addColorStop(1, "#171326");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const glowA = ctx.createRadialGradient(80, 60, 0, 80, 60, 520);
    glowA.addColorStop(0, "rgba(156,139,255,.42)");
    glowA.addColorStop(1, "rgba(156,139,255,0)");
    ctx.fillStyle = glowA;
    ctx.fillRect(0, 0, W, H);
    const glowB = ctx.createRadialGradient(W - 60, H - 40, 0, W - 60, H - 40, 560);
    glowB.addColorStop(0, "rgba(255,127,212,.34)");
    glowB.addColorStop(1, "rgba(255,127,212,0)");
    ctx.fillStyle = glowB;
    ctx.fillRect(0, 0, W, H);

    // Nhãn thể loại + điểm.
    ctx.textBaseline = "alphabetic";
    if (data.badge) {
      ctx.font = "800 26px " + FONT;
      const label = String(data.badge).toUpperCase();
      const width = ctx.measureText(label).width + 46;
      ctx.fillStyle = "rgba(156,139,255,.18)";
      roundRect(ctx, 90, 86, width, 52, 26);
      ctx.fill();
      ctx.strokeStyle = "rgba(156,139,255,.55)";
      ctx.lineWidth = 2;
      roundRect(ctx, 90, 86, width, 52, 26);
      ctx.stroke();
      ctx.fillStyle = "#cfc4ff";
      ctx.fillText(label, 113, 122);
    }

    if (data.score) {
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 62px " + FONT;
      ctx.fillText(String(data.score), W - 96, 140);
      ctx.font = "600 22px " + FONT;
      ctx.fillStyle = "rgba(220,221,230,.62)";
      ctx.fillText(String(data.scoreLabel || "điểm"), W - 96, 174);
      ctx.textAlign = "left";
    }

    // Ảnh bìa.
    const coverSize = 560;
    const coverTop = 190;
    const coverImg = await loadImage(data.cover);
    drawCover(ctx, coverImg, (W - coverSize) / 2, coverTop, coverSize);

    // Tên bài / bộ phim.
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 60px " + FONT;
    const titleLines = wrapLines(ctx, data.title || "Soricia", W - 200, 2);
    let y = coverTop + coverSize + 86;
    titleLines.forEach((line) => {
      ctx.fillText(line, 100, y);
      y += 66;
    });

    // Nghệ sĩ / ghi chú phụ.
    if (data.subtitle) {
      ctx.fillStyle = "rgba(203,204,214,.78)";
      ctx.font = "500 32px " + FONT;
      const subLines = wrapLines(ctx, data.subtitle, W - 200, 1);
      ctx.fillText(subLines[0] || "", 100, y - 8);
    }

    // Đường kẻ mảnh tách phần chữ ký cho gọn mắt.
    ctx.strokeStyle = "rgba(255,255,255,.10)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(100, H - 118);
    ctx.lineTo(W - 100, H - 118);
    ctx.stroke();

    // Chữ ký thương hiệu + địa chỉ web.
    ctx.fillStyle = "rgba(255,255,255,.94)";
    ctx.font = "800 32px " + FONT;
    ctx.fillText("SORICIA.", 100, H - 64);
    ctx.fillStyle = "rgba(156,139,255,.95)";
    ctx.font = "600 23px " + FONT;
    ctx.textAlign = "right";
    ctx.fillText(SITE_HOST, W - 100, H - 66);
    ctx.textAlign = "left";

    let blob = null;
    try {
      blob = await new Promise((resolve, reject) => {
        if (!canvas.toBlob) { resolve(null); return; }
        canvas.toBlob((value) => resolve(value), "image/jpeg", 0.92);
        window.setTimeout(() => reject(new Error("toBlob timeout")), 4000);
      });
    } catch (e) { blob = null; }
    if (!blob) return null;
    return { blob, url: URL.createObjectURL(blob) };
  }

  function build() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.className = "share-card-overlay";
    overlay.id = "share-card-overlay";
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="share-card-backdrop" data-share-close="1"></div>
      <div class="share-card-dialog" role="dialog" aria-modal="true" aria-labelledby="share-card-title">
        <button class="share-card-close" type="button" data-share-close="1" aria-label="Đóng">×</button>
        <p class="share-card-kicker">✦ CHIA SẺ SORICIA</p>
        <h2 id="share-card-title">Thẻ chia sẻ</h2>
        <div class="share-card-preview">
          <img id="share-card-img" alt="Ảnh xem trước thẻ chia sẻ" src="${OG_IMAGE}">
        </div>
        <p class="share-card-status" id="share-card-status">Đang tạo ảnh thẻ…</p>
        <div class="share-card-actions">
          <button class="btn btn-primary" type="button" data-share-action="share">📤 Chia sẻ</button>
          <button class="btn btn-ghost" type="button" data-share-action="download">⬇️ Tải ảnh</button>
          <button class="btn btn-ghost" type="button" data-share-action="copy">🔗 Copy link</button>
        </div>
        <p class="share-card-hint">Ảnh thẻ được vẽ ngay trên máy bạn — không tải lên máy chủ nào.</p>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelectorAll("[data-share-close]").forEach((el) => el.addEventListener("click", close));
    overlay.querySelectorAll("[data-share-action]").forEach((button) => {
      button.addEventListener("click", () => handleAction(button.dataset.shareAction));
    });
    return overlay;
  }

  function setStatus(text) {
    const box = $("#share-card-status");
    if (box) box.textContent = text || "";
  }

  function $(selector) {
    return overlay ? overlay.querySelector(selector) : null;
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.body.classList.remove("share-card-open");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function copyLink() {
    return new Promise((resolve, reject) => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(currentUrl).then(resolve).catch(reject);
        return;
      }
      try {
        const input = document.createElement("textarea");
        input.value = currentUrl;
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        input.remove();
        resolve();
      } catch (e) { reject(e); }
    });
  }

  async function handleAction(action) {
    if (!currentUrl) return;
    if (action === "copy") {
      try {
        await copyLink();
        setStatus("🔗 Đã copy link. Dán vào Zalo, Messenger hay đâu cũng được nhé!");
      } catch (e) {
        window.prompt("Copy link này nhé:", currentUrl);
      }
      return;
    }
    if (action === "download") {
      if (!previewObjectUrl) { setStatus("Máy này chưa vẽ được ảnh thẻ, Regina dùng ảnh xem trước hoặc copy link nhé."); return; }
      const link = document.createElement("a");
      link.href = previewObjectUrl;
      link.download = "soricia-" + (currentUrl.split("#item=")[1] || "the-chia-se").replace(/[^a-z0-9-]+/gi, "-") + ".jpg";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setStatus("⬇️ Đã tải ảnh thẻ về máy.");
      return;
    }
    if (action === "share") {
      const payload = {
        title: "Soricia — " + (build.lastTitle || ""),
        text: (build.lastText || "") + " " + currentUrl,
        url: currentUrl
      };
      try {
        if (cardFile && navigator.canShare && navigator.canShare({ files: [cardFile] }) && navigator.share) {
          await navigator.share({ files: [cardFile], title: payload.title, text: payload.text });
          setStatus("📤 Đã mở hộp chia sẻ kèm ảnh thẻ.");
          return;
        }
        if (navigator.share) {
          await navigator.share(payload);
          setStatus("📤 Đã mở hộp chia sẻ.");
          return;
        }
        await copyLink();
        setStatus("Máy này không có hộp chia sẻ nhanh — Lucia đã copy link giúp bạn rồi!");
      } catch (e) {
        if (e && e.name === "AbortError") return;
        try {
          await copyLink();
          setStatus("Không mở được hộp chia sẻ — đã copy link giúp bạn.");
        } catch (err) {
          setStatus("Không chia sẻ được trên máy này. Bạn copy link ở nút bên cạnh nhé.");
        }
      }
    }
  }

  async function open(data) {
    if (busy) return;
    busy = true;
    try {
      const box = build();
      currentUrl = String(data.url || window.location.href);
      cardFile = null;
      if (previewObjectUrl) { URL.revokeObjectURL(previewObjectUrl); previewObjectUrl = ""; }
      const img = box.querySelector("#share-card-img");
      if (img) img.src = OG_IMAGE;
      const titleEl = box.querySelector("#share-card-title");
      if (titleEl) titleEl.textContent = data.title ? "Chia sẻ “" + data.title + "”" : "Thẻ chia sẻ";
      setStatus("Đang tạo ảnh thẻ…");
      lastFocus = document.activeElement;
      box.hidden = false;
      document.body.classList.add("share-card-open");
      const closeBtn = box.querySelector(".share-card-ok, .share-card-close");
      if (closeBtn && closeBtn.focus) closeBtn.focus();

      let drawn = null;
      if (canDrawCanvas()) {
        try { drawn = await renderCard(data); }
        catch (e) { drawn = null; } // ảnh bìa lỗi/chặn canvas -> vẫn có ảnh xem trước mặc định
      }
      if (drawn) {
        previewObjectUrl = drawn.url;
        cardFile = new File([drawn.blob], "soricia-share.jpg", { type: "image/jpeg" });
        if (img) img.src = drawn.url;
        setStatus("Ảnh thẻ đã sẵn sàng — gửi kèm ảnh hoặc copy link đều được.");
      } else {
        if (img) img.src = OG_IMAGE;
        setStatus("Máy này chưa vẽ được ảnh thẻ riêng, dùng ảnh xem trước của Soricia + copy link nhé.");
      }
      build.lastTitle = data.title || "";
      build.lastText = data.text || data.subtitle || "";
    } finally {
      busy = false;
    }
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });

  window.SORICIA_SHARE = { open, close };
})();
