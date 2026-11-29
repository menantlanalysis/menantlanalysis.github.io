/* Mounts the 3D night scape on the overview (#scape-hero) and country pages (#scape-country). */
(function () {
    const el = document.getElementById("scape-hero") || document.getElementById("scape-country");
    if (!el) return;
    const isCountry = el.id === "scape-country";
    const country = new URLSearchParams(window.location.search).get("country");
    const BASE = (window.stae && stae.data && stae.data.API_BASE_URL) || "";
    function ready() {
        return new Promise(res => {
            if (window.stae && stae.nightscape) return res(true);
            const t = setTimeout(() => res(false), 10000);
            window.addEventListener("nightscape-ready", () => { clearTimeout(t); res(true); }, { once: true });
        });
    }
    async function go() {
        const [ok, regions, zidx] = await Promise.all([
            ready(),
            (window.stae && stae.tiles ? stae.tiles.raw() : fetch(BASE + "tables/lights3d/regions.json").then(r => r.json())).catch(() => null),
            (window.stae && stae.zones ? stae.zones.loadIndex() : fetch(BASE + "tables/zones/index.json").then(r => r.json())).catch(() => null)
        ]);
        if (!ok || !regions) { el.classList.add("scape--fallback"); el.innerHTML = '<div class="scape__fallback">The 3D view could not load. Everything below still works.</div>'; return; }
        const scape = stae.nightscape.mount(el, {
            data: regions, base: BASE, detail: new URLSearchParams(location.search).get("detail") || "fine", res: +new URLSearchParams(location.search).get("res") || 0, month: (m => (m && regions.months.indexOf(m) >= 0) ? regions.months.indexOf(m) : null)(new URLSearchParams(location.search).get("m")),
            focus: isCountry ? country : null, zones: zidx ? zidx.zones : null,
            linkFor: c => `country.html?country=${c}`,
            onZone: z => { window.location.href = `country.html?country=${z.country}&zone=${z.id}#industrial`; }
        });
        if (scape && !isCountry && !window.matchMedia("(prefers-reduced-motion: reduce)").matches && !location.search.includes("still")) {
            scape.setMonth(0); setTimeout(() => scape.play(), 1400);
        }
    }
    go();
})();
