/* Countries dropdown (the hamburger + scroll effects stay in the page controllers). */
(function () {
    const wrap = document.querySelector(".has-menu");
    if (!wrap) return;
    const btn = wrap.querySelector(".menu-btn");
    btn.addEventListener("click", e => { e.stopPropagation(); wrap.classList.toggle("open"); btn.setAttribute("aria-expanded", wrap.classList.contains("open")); });
    document.addEventListener("click", () => { wrap.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); });
    document.addEventListener("keydown", e => { if (e.key === "Escape") wrap.classList.remove("open"); });
})();
