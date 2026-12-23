// Hiển thị tagline của web lấy từ data/data.js (chủ web sửa trong bảng Quản lý rồi xuất data.js,
// hoặc sửa tay `profile.tagline`). Không có tagline thì giữ nguyên câu mặc định trong HTML.
(function () {
  "use strict";

  function apply() {
    const data = window.SITE_DATA || {};
    const tagline = String((data.profile && data.profile.tagline) || "").trim();
    if (!tagline) return;
    document.querySelectorAll("[data-site-tagline]").forEach((el) => {
      el.textContent = tagline;
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", apply);
  else apply();
})();
