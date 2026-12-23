// 🏅 Huy hiệu của Soricia — tính hoàn toàn từ dữ liệu công khai (phiếu, bình luận, cảnh giới, Tier List).
// Dùng chung cho trang cá nhân (profile.js) và trang "Của tôi" (app.js).
(function () {
  "use strict";

  const BADGES = [
    { id: "first-vote", emoji: "🌱", name: "Nhát chấm đầu tiên", hint: "Chấm điểm bài hát đầu tiên", target: 1, value: (s) => s.votes, unit: "bài" },
    { id: "ten-votes", emoji: "🎧", name: "Thính giả", hint: "Chấm 10 bài hát", target: 10, value: (s) => s.votes, unit: "bài" },
    { id: "thirty-votes", emoji: "🎼", name: "Dân chơi hệ Phonk", hint: "Chấm 30 bài hát", target: 30, value: (s) => s.votes, unit: "bài" },
    { id: "anime-fan", emoji: "🎬", name: "Mọt anime", hint: "Chấm ít nhất 1 bộ anime", target: 1, value: (s) => s.anime, unit: "bộ" },
    { id: "first-comment", emoji: "💬", name: "Mở lời", hint: "Bình luận lần đầu", target: 1, value: (s) => s.comments, unit: "bình luận" },
    { id: "chatty", emoji: "🗣️", name: "Chủ xị bình luận", hint: "Viết 10 bình luận", target: 10, value: (s) => s.comments, unit: "bình luận" },
    { id: "breakthrough", emoji: "⭐", name: "Đột phá", hint: "Đạt cảnh giới Trúc Cơ (Lv.6)", target: 6, value: (s) => s.level, unit: "Lv." },
    { id: "tierlist", emoji: "🏆", name: "Kiến trúc sư Tier List", hint: "Xếp 5 mục vào Tier List", target: 5, value: (s) => s.tierItems, unit: "mục" },
    { id: "explorer", emoji: "🌙", name: "Kẻ Dò Đường", hint: "Tìm ra bí mật của Soricia", target: 1, value: (s) => (s.egg ? 1 : 0), unit: "", local: true }
  ];

  function normalize(stats) {
    const source = stats || {};
    const num = (key) => Number(source[key]) || 0;
    return {
      votes: num("votes"),
      anime: num("anime"),
      comments: num("comments"),
      level: num("level"),
      tierItems: num("tierItems"),
      egg: !!source.egg
    };
  }

  function compute(stats, options) {
    const data = normalize(stats);
    const opts = options || {};
    const hidden = new Set(opts.hide || []);
    return BADGES
      .filter((badge) => !hidden.has(badge.id))
      .filter((badge) => !badge.local || opts.includeLocal)
      .map((badge) => {
        const current = Math.max(0, Math.min(badge.target, Number(badge.value(data)) || 0));
        return {
          id: badge.id,
          emoji: badge.emoji,
          name: badge.name,
          hint: badge.hint,
          unit: badge.unit,
          current,
          target: badge.target,
          unlocked: current >= badge.target
        };
      });
  }

  function progressText(badge) {
    if (badge.unlocked) return "Đã mở khoá";
    if (!badge.target) return "Chưa mở";
    return badge.current + "/" + badge.target + (badge.unit ? " " + badge.unit : "");
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
  }

  // Trả về HTML để nhét vào bất kỳ khối nào (trang cá nhân hoặc Của tôi).
  function renderHtml(stats, options) {
    const opts = options || {};
    const list = compute(stats, opts);
    if (!list.length) return "";
    const unlocked = list.filter((badge) => badge.unlocked).length;
    const cards = list.map((badge) => `
      <div class="badge${badge.unlocked ? " is-unlocked" : " is-locked"}" title="${esc(badge.hint)}${badge.unlocked ? "" : " — " + esc(progressText(badge))}">
        <span class="badge-emoji" aria-hidden="true">${badge.unlocked ? badge.emoji : "🔒"}</span>
        <span class="badge-name">${esc(badge.name)}</span>
        <span class="badge-note">${esc(progressText(badge))}</span>
      </div>`).join("");
    return `<section class="badge-block">
      <div class="badge-head">
        <h3>🏅 ${esc(opts.title || "Huy hiệu")}</h3>
        <span class="badge-count">${unlocked}/${list.length}</span>
      </div>
      <div class="badge-grid">${cards}</div>
    </section>`;
  }

  window.SORICIA_BADGES = { list: BADGES, compute, renderHtml };
})();
