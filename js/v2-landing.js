/* ============================================================
   Overview page: masthead behaviour, status line and the country table.
   Figures come from stae.tiles (same series as the 3D explorer).
   ============================================================ */
document.addEventListener("DOMContentLoaded", async () => {
    const COUNTRY_ORDER = ["syria", "lebanon", "yemen", "libya", "iran", "egypt", "iraq", "jordan", "sudan", "turkey", "saudi_arabia"];
    const cap = c => c.split("_").map(w => w[0].toUpperCase() + w.slice(1)).join(" ");

    const masthead = document.getElementById("masthead");
    window.addEventListener("scroll", () => masthead.classList.toggle("scrolled", window.scrollY > 10), { passive: true });
    const navToggle = document.getElementById("nav-toggle"), mainNav = document.getElementById("main-nav");
    if (navToggle) navToggle.addEventListener("click", () => mainNav.classList.toggle("open"));
    const observer = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) e.target.classList.add("visible"); }), { threshold: 0.1 });
    document.querySelectorAll(".reveal").forEach(el => observer.observe(el));

    let config = null;
    try { config = await stae.data.loadConfig(); } catch (e) { /* the table does not need it */ }
    const footerDate = document.getElementById("footer-last-run");
    if (footerDate && config && config.last_run_date) footerDate.textContent = `Last updated: ${config.last_run_date}`;

    let D;
    try { D = await stae.tiles.load(); } catch (e) { console.warn("figures unavailable", e); return; }
    const status = document.getElementById("hero-status");
    if (status) status.innerHTML = stae.tiles.statusLine(D, config && config.last_run_date);

    // ---- country table ----
    const T = stae.tiles, tbody = document.querySelector("#ctable tbody"); if (!tbody) return;
    const rows = COUNTRY_ORDER.filter(c => D.series[c]).map(c => Object.assign({ c, name: (config && config.countries[c] && config.countries[c].displayName) || cap(c) }, T.figures(D, c)));
    const first = rows[0];
    if (first) {
        document.getElementById("ct-month").textContent = T.monthLabel(first.month);
        document.getElementById("ct-since").textContent = `vs ${first.sinceFrom}`;
    }
    let key = "name", dir = 1;
    function draw() {
        rows.sort((a, b) => key === "name" ? dir * a.name.localeCompare(b.name) : dir * (((a[key] == null ? -Infinity : a[key])) - ((b[key] == null ? -Infinity : b[key]))));
        tbody.innerHTML = rows.map(r => `<tr data-href="country.html?country=${r.c}">
            <td><a href="country.html?country=${r.c}"><b>${r.name}</b></a></td>
            <td class="num">${T.fmtVal(r.latest)}</td>
            <td class="num ct-${T.cls(r.yoy)}">${T.fmtPct(r.yoy)}</td>
            <td class="num ct-${T.cls(r.since)}">${T.fmtPct(r.since)}</td>
            <td class="ct-trend">${T.spark(r.series)}</td></tr>`).join("");
        document.querySelectorAll("#ctable th[data-sort]").forEach(th => { th.classList.toggle("sorted", th.dataset.sort === key); th.dataset.dir = th.dataset.sort === key ? (dir > 0 ? "asc" : "desc") : ""; });
    }
    document.querySelectorAll("#ctable th[data-sort]").forEach(th => th.addEventListener("click", () => {
        const k = th.dataset.sort; if (key === k) dir = -dir; else { key = k; dir = k === "name" ? 1 : -1; } draw();
    }));
    tbody.addEventListener("click", ev => { const tr = ev.target.closest("tr[data-href]"); if (tr && !ev.target.closest("a")) location.href = tr.dataset.href; });
    draw();
});
