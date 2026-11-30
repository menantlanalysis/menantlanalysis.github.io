/* ============================================================
   stae.zones — Industrial-area data loading, map overlays and
   the country-page "Industrial Areas" section.
   Data format: tables/zones/README.md
   ============================================================ */
window.stae = window.stae || {};

stae.zones = (() => {
    const BASE = (stae.data && stae.data.API_BASE_URL) || "";
    const COUNTRIES = ["syria", "lebanon", "yemen", "libya", "iran", "egypt", "iraq", "jordan", "sudan", "turkey", "saudi_arabia"];
    const TYPE_LABEL = {
        industrial_city: "Industrial city",
        industrial_estate: "Industrial estate",
        refinery_petchem: "Refinery / petrochemical",
        heavy_industry: "Heavy industry",
        sez: "Special economic zone",
        free_zone: "Free zone",
        port_industrial: "Port & industrial"
    };
    const ZONE_FILL = "rgba(255, 179, 71, 0.55)";
    const ZONE_LINE = "#ffcf8a";
    const FLARE_COLOR = "#ff4d6d";
    const _cache = {};
    const state = { showZones: true, showFlares: false };

    const cap = s => s.split("_").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    const typeLabel = t => TYPE_LABEL[t] || t;

    function getJSON(path) {
        if (!_cache[path]) {
            _cache[path] = fetch(BASE + path).then(r => {
                if (!r.ok) throw new Error("Failed to fetch " + path);
                return r.json();
            });
        }
        return _cache[path];
    }
    function getCSV(path) {
        if (!_cache[path]) {
            _cache[path] = fetch(BASE + path).then(r => {
                if (!r.ok) throw new Error("Failed to fetch " + path);
                return r.text();
            }).then(t => new Promise(res => Papa.parse(t, {
                header: true, dynamicTyping: true, skipEmptyLines: true,
                complete: x => res(x.data)
            })));
        }
        return _cache[path];
    }

    const loadIndex = () => getJSON("tables/zones/index.json");
    const loadOutlines = () => getJSON("tables/zones/outlines.json");
    const loadGeo = c => getJSON(`tables/${c}/zones/zones.geojson`);
    const loadFlares = c => getJSON(`tables/${c}/zones/flares.geojson`);
    const loadNational = c => getCSV(`tables/${c}/zones/national.csv`);
    const loadSeries = z => getCSV(z.csv);
    async function loadAllGeo(countries) {
        const parts = await Promise.all((countries || COUNTRIES).map(c => loadGeo(c).catch(() => null)));
        return { type: "FeatureCollection", features: parts.filter(Boolean).flatMap(p => p.features) };
    }

    function fmtPct(v, digits = 1) {
        if (v === null || v === undefined || Number.isNaN(v)) return { text: "N/A", cls: "neutral" };
        return { text: `${v >= 0 ? "\u25B2" : "\u25BC"} ${Math.abs(v).toFixed(digits)}%`, cls: v >= 0 ? "positive" : "negative" };
    }
    function pctSpan(v, digits = 1) {
        const f = fmtPct(v, digits);
        return `<span class="stat-box__value--${f.cls}">${f.text}</span>`;
    }
    const prelimText = idx => idx && idx.status === "prototype"
        ? `Built on a ${idx.sample.nights}-night sample, not every night (${idx.sample.description.replace(/\.$/, "")}), while the full 2020\u20132026 recompute runs. Changes are ${idx.yoy_period}.`
        : "";

    /** Standard "preliminary" notice, injected into any element with data-zones-prelim. */
    async function fillPrelimNotices() {
        const els = document.querySelectorAll("[data-zones-prelim]");
        if (!els.length) return;
        try {
            const idx = await loadIndex();
            const t = prelimText(idx);
            els.forEach(el => { if (t) { el.innerHTML = `<strong>Preliminary.</strong> ${t}`; el.hidden = false; } });
        } catch (e) { /* data not published yet */ }
    }

    // ---------- Plotly map overlays ----------
    function zoneHover(z) {
        const f = fmtPct(z.yoy_pct);
        return `<b>${z.name}</b><br>${cap(z.country)} \u00B7 ${typeLabel(z.type)}` +
               `<br>vs last year: ${f.text}<br><span style="color:#9aa4c0">Click for the deep dive</span><extra></extra>`;
    }
    function yoyMarkerColor(z) {
        const v = z.yoy_pct;
        if (v === null || v === undefined) return "#999";
        return v >= 0 ? "#2ee6a6" : "#ff4d6d";
    }
    function zoneMarkerTrace(zones, size) {
        return {
            type: "scattermap", mode: "markers", meta: "zones", name: "Industrial areas",
            lon: zones.map(z => z.lon), lat: zones.map(z => z.lat),
            customdata: zones.map(z => [z.country, z.id]),
            hovertemplate: zones.map(zoneHover),
            marker: { size, color: "#ffb347", opacity: 0.95 },
            showlegend: false
        };
    }
    function zoneRingTrace(zones, size) {
        return {
            type: "scattermap", mode: "markers", meta: "zones-ring", name: "Industrial areas (ring)",
            lon: zones.map(z => z.lon), lat: zones.map(z => z.lat),
            marker: { size: size + 7, color: zones.map(yoyMarkerColor), opacity: 0.55 },
            hoverinfo: "skip", showlegend: false
        };
    }
    function hasMeta(el, m) { return (el.data || []).some(t => t.meta === m); }
    function metaIdx(el, ms) { return (el.data || []).map((t, i) => ms.includes(t.meta) ? i : -1).filter(i => i >= 0); }
    function bindZoneClick(el) {
        el.on("plotly_click", ev => {
            const p = ev.points && ev.points[0];
            if (!p) return;
            const tr = el.data[p.curveNumber];
            if (tr && tr.meta === "zones" && p.customdata) {
                if (/country\.html$/.test(window.location.pathname) && document.getElementById("ztable")) {
                    window.dispatchEvent(new CustomEvent("zone-select", { detail: p.customdata[1] }));
                } else window.location.href = `country.html?country=${p.customdata[0]}&zone=${p.customdata[1]}#industrial`;
            }
        });
    }
    function setVisible(el, metas, vis) {
        const idx = metaIdx(el, metas);
        if (idx.length) Plotly.restyle(el, { visible: vis }, idx);
    }

    function addToolbar(el, opts) {
        const id = el.id + "-zone-toolbar";
        let bar = document.getElementById(id);
        if (bar) return bar;
        bar = document.createElement("div");
        bar.id = id; bar.className = "zone-toolbar";
        bar.innerHTML = `
            <label class="zone-toolbar__toggle"><input type="checkbox" data-t="zones" ${state.showZones ? "checked" : ""}> <span class="zone-swatch"></span> Industrial areas</label>
            ${opts.flares ? `<label class="zone-toolbar__toggle"><input type="checkbox" data-t="flares" ${state.showFlares ? "checked" : ""}> <span class="zone-swatch zone-swatch--flare"></span> Flares we exclude</label>` : ""}
            <a class="zone-toolbar__link" href="${opts.link}">${opts.linkText || "Industrial areas"} &darr;</a>
            <span class="zone-toolbar__note" data-zones-prelim hidden></span>`;
        el.insertAdjacentElement("afterend", bar);
        bar.querySelector('[data-t="zones"]').addEventListener("change", e => {
            state.showZones = e.target.checked;
            setVisible(el, ["zones", "zones-ring", "zones-poly"], state.showZones);
        });
        const fl = bar.querySelector('[data-t="flares"]');
        if (fl) fl.addEventListener("change", e => {
            state.showFlares = e.target.checked;
            setVisible(el, ["flares"], state.showFlares);
        });
        fillPrelimNotices();
        return bar;
    }

    /** Called by stae.map.renderRegionMap after each (re)draw. */
    async function decorateRegionMap(el, stillCurrent) {
        let idx;
        try { idx = await loadIndex(); } catch (e) { return; }
        if (!el.data || hasMeta(el, "zones") || (stillCurrent && !stillCurrent())) return;
        const zones = idx.zones;
        const sz = window.innerWidth < 768 ? 7 : 9;
        await Plotly.addTraces(el, [zoneRingTrace(zones, sz), zoneMarkerTrace(zones, sz)]);
        setVisible(el, ["zones", "zones-ring"], state.showZones);
        bindZoneClick(el);
        addToolbar(el, { link: "#industrial", linkText: "Industrial areas" });
    }

    /** Called by stae.map.renderCountryMap after each draw. */
    async function decorateCountryMap(el) {
        const country = new URLSearchParams(window.location.search).get("country");
        if (!country) return;
        let idx, geo, flares;
        try {
            [idx, geo, flares] = await Promise.all([loadIndex(), loadGeo(country), loadFlares(country).catch(() => null)]);
        } catch (e) { return; }
        if (!el.data || hasMeta(el, "zones")) return;
        const zones = idx.zones.filter(z => z.country === country);
        if (!zones.length) return;
        const sz = window.innerWidth < 768 ? 8 : 11;
        const traces = [
            {
                type: "choroplethmap", meta: "zones-poly", name: "Industrial areas (outline)",
                geojson: geo, locations: geo.features.map(f => f.properties.id), z: geo.features.map(() => 1),
                featureidkey: "properties.id",
                colorscale: [[0, ZONE_FILL], [1, ZONE_FILL]], showscale: false,
                marker: { line: { color: ZONE_LINE, width: 1.6 } },
                hovertext: geo.features.map(f => { const z = zones.find(q => q.id === f.properties.id); return z ? z.name : f.properties.name; }),
                hoverinfo: "text", showlegend: false
            },
            zoneRingTrace(zones, sz), zoneMarkerTrace(zones, sz)
        ];
        if (flares && flares.features.length) {
            const pts = flares.features.filter(f => f.properties.masked);
            traces.push({
                type: "scattermap", mode: "markers", meta: "flares", name: "Flares we exclude",
                lon: pts.map(f => f.geometry.coordinates[0]), lat: pts.map(f => f.geometry.coordinates[1]),
                marker: { size: 5, color: FLARE_COLOR, opacity: 0.75 },
                hovertemplate: "Flare / hot spot excluded from the totals<extra></extra>",
                visible: state.showFlares, showlegend: false
            });
        }
        await Plotly.addTraces(el, traces);
        setVisible(el, ["zones", "zones-ring", "zones-poly"], state.showZones);
        bindZoneClick(el);
        addToolbar(el, { flares: !!flares, link: "#industrial", linkText: "Industrial areas in " + cap(country) });
    }

    document.addEventListener("DOMContentLoaded", () => { fillPrelimNotices(); });

    return {
        COUNTRIES, TYPE_LABEL, ZONE_FILL, ZONE_LINE, FLARE_COLOR, state,
        cap, typeLabel, fmtPct, pctSpan, prelimText, fillPrelimNotices,
        loadIndex, loadOutlines, loadGeo, loadAllGeo, loadFlares, loadNational, loadSeries,
        decorateRegionMap, decorateCountryMap, zoneHover, yoyMarkerColor
    };
})();
