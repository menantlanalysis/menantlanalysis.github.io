/* Expandable panels ("folds"): <div class="fold"><button class="fold__head">…</button><div class="fold__body">…</div></div>
   The body stays laid out (just clipped) while closed, so charts and sliders inside it measure correctly.
   A fold hides itself when the page script hides the section inside it (e.g. no data for this country). */
(function () {
    function setOpen(f, open) {
        f.classList.toggle("open", open);
        const b = f.querySelector(":scope > .fold__head"); if (b) b.setAttribute("aria-expanded", String(open));
        if (open) setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
    }
    function sync(f) { const inner = f.querySelector(":scope > .fold__body > [id]"); f.hidden = !!inner && inner.style.display === "none"; }
    function init() {
        document.querySelectorAll(".fold").forEach(f => {
            const head = f.querySelector(":scope > .fold__head");
            head.addEventListener("click", () => setOpen(f, !f.classList.contains("open")));
            sync(f);
            new MutationObserver(() => sync(f)).observe(f, { attributes: true, subtree: true, attributeFilter: ["style"] });
        });
        const open = () => { const id = location.hash.slice(1), t = id && document.getElementById(id), f = t && t.closest(".fold"); if (f) { setOpen(f, true); setTimeout(() => t.scrollIntoView(), 100); } };
        window.addEventListener("hashchange", open); open();
        document.querySelectorAll('a[href^="#"]').forEach(a => a.addEventListener("click", () => setTimeout(open, 0)));
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
