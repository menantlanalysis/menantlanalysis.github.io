/* ============================================================
   Country page: Industrial Areas (table + per-area detail) and Setting Flares Aside,
   plus the sticky sub-navigation highlight. Data format: tables/zones/README.md
   ============================================================ */
document.addEventListener("DOMContentLoaded", async () => {
    const Z = stae.zones, $ = id => document.getElementById(id);
    const FONT = { family: "Inter, Arial, sans-serif", size: 13, color: "#c7cee3" };
    const isMobile = () => window.innerWidth < 768;
    const params = new URLSearchParams(window.location.search);
    const country = params.get("country");
    const revealObserver = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) e.target.classList.add("visible"); }), { threshold: 0.1 });
    const observeReveal = () => document.querySelectorAll(".reveal:not(.visible)").forEach(el => revealObserver.observe(el));

    // ---- sub-navigation highlight ----
    const links = [...document.querySelectorAll("#subnav a")];
    const targets = links.map(a => document.querySelector(a.getAttribute("href"))).filter(Boolean);
    const spy = () => {
        let cur = null;
        for (const t of targets) { if (t.style.display !== "none" && t.getBoundingClientRect().top < 140) cur = t.id; }
        links.forEach(a => a.classList.toggle("active", a.getAttribute("href") === "#" + cur));
    };
    window.addEventListener("scroll", spy, { passive: true });
    window.addEventListener("load", spy);

    // ---- data ----
    let idx, geo, flares;
    try { [idx, geo, flares] = await Promise.all([Z.loadIndex(), Z.loadGeo(country), Z.loadFlares(country).catch(() => ({ features: [] }))]); }
    catch (e) { links.filter(a => /industrial|flares/.test(a.getAttribute("href"))).forEach(a => { a.style.display = "none"; }); return; }
    const c = idx.countries[country]; if (!c) return;
    const zones = idx.zones.filter(z => z.country === country);
    const [Y0, Y1] = idx.years, byId = Object.fromEntries(zones.map(z => [z.id, z]));
    // last month of the YoY window, from idx.yoy_period ("Jan-Nov 2026 vs 2025"); used for the dotted mean lines
    const LM_ABBR = (/^Jan-(\w{3})/.exec(idx.yoy_period || "") || [0, "Oct"])[1], LM = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].indexOf(LM_ABBR) + 1 || 10;
    const lmEnd = y => `${y}-${String(LM).padStart(2, "0")}-${new Date(y, LM, 0).getDate()}`;
    document.querySelectorAll(".y0").forEach(e => e.textContent = Y0); document.querySelectorAll(".y1").forEach(e => e.textContent = Y1);
    $("industrial").style.display = ""; $("flares").style.display = "";
    Z.fillPrelimNotices();
    const n = c.national;
    $("zones-section-sub").textContent = `${zones.length} industrial areas in ${Z.cap(country)}, oil and gas flares excluded.`;

    // ---- industrial stats ----
    const setStat = (id, txt, cls) => { const e = $(id); e.textContent = txt; e.className = `stat-box__value${cls ? " stat-box__value--" + cls : ""}`; };
    const withY = zones.filter(z => z.yoy_pct != null), sorted = withY.map(z => z.yoy_pct).sort((a, b) => a - b);
    const med = sorted.length ? (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2 : null;
    setStat("zs-count", zones.length); setStat("zs-up", `${withY.filter(z => z.yoy_pct > 0).length} of ${withY.length}`);
    const fm = Z.fmtPct(med); setStat("zs-median", fm.text, fm.cls); setStat("zs-share", `${n.industrial_share_y1.toFixed(1)}%`);

    // ---- flare stats ----
    const f1 = Z.fmtPct(n.yoy_all), f2 = Z.fmtPct(n.yoy_flarefree);
    setStat("fl-all", f1.text, f1.cls); setStat("fl-free", f2.text, f2.cls); setStat("fl-share", `${n.flare_share_y1.toFixed(1)}%`);
    setStat("fl-sites", flares.features.filter(f => f.properties.masked).length.toLocaleString());

    // ---- state + map ----
    const state = { sort: "yoy_pct", dir: -1, zone: byId[params.get("zone")] ? params.get("zone") : "", showFlares: true, showStacks: false };
    function bbox(zs) { const lons = zs.map(z => z.lon), lats = zs.map(z => z.lat); return { minLon: Math.min(...lons), maxLon: Math.max(...lons), minLat: Math.min(...lats), maxLat: Math.max(...lats) }; }
    function flarePts(masked) {
        const o = { lon: [], lat: [] };
        flares.features.forEach(f => { const p = f.properties; if (masked ? p.masked : (!p.masked && p.kind === "stack")) { o.lon.push(f.geometry.coordinates[0]); o.lat.push(f.geometry.coordinates[1]); } });
        return o;
    }
    function renderMap() {
        const el = $("zones-map"); el.innerHTML = "";
        const b = bbox(zones), W = el.clientWidth || 800, H = isMobile() ? 400 : 520, midLat = (b.minLat + b.maxLat) / 2, cosl = Math.cos(midLat * Math.PI / 180);
        const spanLon = Math.max(0.6, b.maxLon - b.minLon + 0.6), spanLat = Math.max(0.6, (b.maxLat - b.minLat + 0.6) / cosl);
        const zoom = Math.max(4, Math.min(11, Math.min(Math.log2(W * 360 / (512 * spanLon)), Math.log2(H * 360 / (512 * spanLat))) - 0.25));
        const fm = flarePts(true), st = flarePts(false);
        Plotly.newPlot(el, [
            { type: "choroplethmap", meta: "poly", geojson: geo, locations: geo.features.map(f => f.properties.id), z: geo.features.map(() => 1), featureidkey: "properties.id",
              colorscale: [[0, Z.ZONE_FILL], [1, Z.ZONE_FILL]], showscale: false, marker: { line: { color: Z.ZONE_LINE, width: 1.4 } }, hoverinfo: "skip" },
            { type: "scattermap", mode: "markers", meta: "flares", lon: fm.lon, lat: fm.lat, marker: { size: 5, color: Z.FLARE_COLOR, opacity: 0.75 }, hovertemplate: "Flare / hot spot excluded<extra></extra>", visible: state.showFlares },
            { type: "scattermap", mode: "markers", meta: "stacks", lon: st.lon, lat: st.lat, marker: { size: 7, color: "#b794f6", opacity: 0.9 }, hovertemplate: "Refinery / LNG stack (not yet masked)<extra></extra>", visible: state.showStacks },
            { type: "scattermap", mode: "markers", lon: zones.map(z => z.lon), lat: zones.map(z => z.lat), marker: { size: isMobile() ? 15 : 19, color: zones.map(Z.yoyMarkerColor), opacity: 0.5 }, hoverinfo: "skip" },
            { type: "scattermap", mode: "markers", meta: "zones", lon: zones.map(z => z.lon), lat: zones.map(z => z.lat), customdata: zones.map(z => z.id), hovertemplate: zones.map(Z.zoneHover), marker: { size: isMobile() ? 8 : 10, color: "#ffb347" } }
        ], { height: H, autosize: true, showlegend: false, map: { style: "dark", center: { lon: (b.minLon + b.maxLon) / 2, lat: midLat }, zoom }, margin: { l: 0, r: 0, t: 0, b: 0 } },
        { responsive: true, displayModeBar: false, scrollZoom: false });
        const ctrl = el.querySelector(".maplibregl-control-container"); if (ctrl) ctrl.style.display = "none";
        el.on("plotly_click", ev => { const p = ev.points && ev.points[0]; if (p && el.data[p.curveNumber].meta === "zones") selectZone(p.customdata, true); });
    }
    const setVis = (meta, v) => { const el = $("zones-map"); if (!el.data) return; const i = el.data.findIndex(t => t.meta === meta); if (i >= 0) Plotly.restyle(el, { visible: v }, [i]); };
    $("tg-flares").addEventListener("change", e => { state.showFlares = e.target.checked; setVis("flares", state.showFlares); });
    $("tg-stacks").addEventListener("change", e => { state.showStacks = e.target.checked; setVis("stacks", state.showStacks); });
    if (idx.status !== "prototype") $("tg-stacks-wrap").style.display = "none";
    stae.lazy.whenVisible("zones-map", renderMap, { margin: "400px 0px" });

    // ---- table ----
    const tbody = document.querySelector("#ztable tbody");
    function renderTable() {
        const zs = zones.slice(), k = state.sort, d = state.dir;
        zs.sort((a, b) => { const av = a[k], bv = b[k]; if (av == null && bv == null) return 0; if (av == null) return 1; if (bv == null) return -1; return (typeof av === "string" ? av.localeCompare(bv) : av - bv) * d; });
        const lp = v => v == null ? "–" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;
        tbody.innerHTML = zs.map(z => { const f = Z.fmtPct(z.yoy_pct);
            return `<tr data-id="${z.id}" class="${z.id === state.zone ? "selected" : ""}"><td><b>${z.name}</b></td><td>${Z.typeLabel(z.type)}</td>
                <td class="num">${z.area_km2 != null ? z.area_km2.toFixed(1) : "–"}</td><td class="num">${z.rad_px_y0 != null ? z.rad_px_y0.toFixed(1) : "–"}</td><td class="num">${z.rad_px_y1 != null ? z.rad_px_y1.toFixed(1) : "–"}</td>
                <td class="num stat-box__value--${f.cls}">${f.text}</td><td class="num">${lp(z.lp_intensity)}</td><td class="num">${lp(z.lp_litshare)}</td></tr>`; }).join("");
        document.querySelectorAll("#ztable th").forEach(th => th.classList.toggle("sorted", th.dataset.sort === k));
    }
    document.querySelectorAll("#ztable th[data-sort]").forEach(th => th.addEventListener("click", () => {
        const k = th.dataset.sort; if (state.sort === k) state.dir *= -1; else { state.sort = k; state.dir = ["name", "type"].includes(k) ? 1 : -1; } renderTable(); }));
    tbody.addEventListener("click", e => { const tr = e.target.closest("tr[data-id]"); if (tr) selectZone(tr.dataset.id, true); });
    renderTable();

    // ---- zone detail ----
    async function renderDetail(z) {
        $("zdetail").style.display = "";
        $("zd-title").textContent = z.name;
        $("zd-sub").textContent = `${Z.typeLabel(z.type)}${z.area_km2 ? ` · ${z.area_km2.toFixed(1)} km² of industrial land` : " · outline is a search box, not mapped industrial land"}`;
        setStat("zd-y0", z.rad_px_y0 != null ? `${z.rad_px_y0.toFixed(1)} nW` : "no signal"); setStat("zd-y1", z.rad_px_y1 != null ? `${z.rad_px_y1.toFixed(1)} nW` : "no signal");
        const f = Z.fmtPct(z.yoy_pct); setStat("zd-yoy", f.text, f.cls); setStat("zd-flare", `${z.flare_px} of ${z.n_px}`);
        const ref = z.reference ? `<a href="${z.reference}" target="_blank" rel="noopener">source</a>` : "";
        const sg = v => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;
        const lpTxt = z.lp_intensity != null ? `${sg(z.lp_intensity)} log points from brighter lights, ${sg(z.lp_litshare)} from more area lit` : "n/a";
        $("zd-facts").innerHTML = `
            <div><dt>Location</dt><dd>${z.lat.toFixed(3)}°N, ${z.lon.toFixed(3)}°E · ${z.n_px} pixels (~0.5 km each)</dd></div>
            <div><dt>Where the change comes from</dt><dd>${lpTxt}</dd></div>
            <div><dt>Nights used</dt><dd>${z.nights_y0} in ${Y0}, ${z.nights_y1} in ${Y1} (clear on at least half the area)</dd></div>
            <div><dt>How we located it</dt><dd>${z.anchor_source || "n/a"} ${ref}</dd></div>
            <div><dt>Outline</dt><dd>${z.polygon_source || "n/a"}</dd></div>
            <div><dt>Data</dt><dd><a href="${z.csv}" download="${z.id}.csv">Download nightly CSV &darr;</a></dd></div>`;
        let rows = []; try { rows = await Z.loadSeries(z); } catch (e) {}
        await stae.lazy.plotly();
        const el = $("zd-chart"); el.innerHTML = "";
        const used = rows.filter(r => r.used_in_yoy === 1), unused = rows.filter(r => r.used_in_yoy !== 1);
        const meanOf = y => { const a = used.filter(r => String(r.date).startsWith(String(y)) && r.rad_per_px != null); return a.length ? a.reduce((s, r) => s + r.rad_per_px, 0) / a.length : null; };
        // thin dotted lines at the two Jan-LM means: they are what the % change in the boxes above is computed from
        const shapes = []; [Y0, Y1].forEach((y, i) => { const m = meanOf(y); if (m != null) shapes.push({ type: "line", xref: "x", yref: "y", x0: `${y}-01-01`, x1: lmEnd(y), y0: m, y1: m, line: { color: i ? "rgba(46,230,166,0.55)" : "rgba(142,203,255,0.55)", width: 1.2, dash: "dot" } }); });
        // LOESS trend of the flare-free nights: precomputed by tools/pack_web_data.py (trend, trend_lo, trend_hi columns); smoothed here only if a CSV lacks them
        let tr = rows.map(r => r.trend == null ? null : r.trend), lo = rows.map(r => r.trend_lo == null ? null : r.trend_lo), hi = rows.map(r => r.trend_hi == null ? null : r.trend_hi);
        if (rows.length && !("trend" in rows[0]) && window.science) {
            try {
                const u = used.filter(r => r.rad_per_px != null), xs = u.map(r => Date.parse(r.date) / 864e5), ys = u.map(r => r.rad_per_px);
                if (u.length >= 12) {
                    const fit = science.stats.loess().bandwidth(Math.min(1, Math.max(0.08, 150 / Math.max(xs[xs.length - 1] - xs[0], 1))))(xs, ys), at = new Map(u.map((r, i) => [r.date, fit[i]]));
                    tr = rows.map(r => { const v = at.get(r.date); return Number.isFinite(v) ? v : null; }); lo = hi = rows.map(() => null);
                }
            } catch (e) {}
        }
        const hasBand = hi.some(v => v != null);
        // flare nights can be 100x brighter than the flare-free signal; keep the trend readable and say how many dots fall above the chart
        const q = (a, p) => { const b = a.filter(v => v != null && Number.isFinite(v)).sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(p * b.length))] : 0; };
        const ytop = 1.15 * Math.max(q(used.map(r => r.rad_per_px), 0.995), q(hi, 1), q(tr, 1)), flareY = rows.map(r => r.luminosity_incl_flares / Math.max(r.n_clear, 1));
        const nAbove = z.flare_px > 0 && ytop > 0 ? flareY.filter(v => v > ytop).length : 0;
        const TREND = "#ffb347";
        Plotly.newPlot(el, [
            { x: rows.map(r => r.date), y: flareY, mode: "markers", name: nAbove ? `With flares (${nAbove} above chart)` : "With flares", marker: { color: "rgba(180,190,215,0.45)", size: 5, symbol: "circle-open" }, visible: z.flare_px > 0 ? true : "legendonly" },
            { x: unused.map(r => r.date), y: unused.map(r => r.rad_per_px), mode: "markers", name: "Mostly cloudy (not used)", marker: { color: "rgba(255,179,71,0.16)", size: 4 } },
            { x: used.map(r => r.date), y: used.map(r => r.rad_per_px), mode: "markers", name: "Each clear night (flares removed)", marker: { color: "rgba(255,179,71,0.42)", size: 4 }, hovertemplate: "%{x|%d %b %Y}: %{y:.1f} nW<extra></extra>" },
            { x: rows.map(r => r.date), y: lo, mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip", visible: hasBand },
            { x: rows.map(r => r.date), y: hi, mode: "lines", line: { width: 0 }, fill: "tonexty", fillcolor: "rgba(255,179,71,0.28)", name: "90% band of the trend", hoverinfo: "skip", visible: hasBand },
            { x: rows.map(r => r.date), y: tr, mode: "lines", name: "LOESS trend (~5-month window)", connectgaps: false, line: { color: TREND, width: 3 }, hovertemplate: "%{x|%b %Y} trend: %{y:.1f} nW<extra></extra>" }
        ], { title: { text: `Light per pixel: ${z.name}`, font: { size: isMobile() ? 14 : 17 }, x: 0.5 }, font: FONT, height: 380, shapes, yaxis: Object.assign({ title: "nW per pixel", rangemode: "tozero" }, nAbove ? { range: [0, ytop] } : {}), xaxis: { type: "date" },
            margin: { l: 55, r: 10, t: 50, b: 70 }, legend: { orientation: "h", y: -0.2, x: 0.5, xanchor: "center", font: { size: 12 } },
            annotations: [{ xref: "paper", yref: "paper", x: 0, y: 1.0, text: isMobile() ? `dotted = Jan\u2013${LM_ABBR} mean` : `dotted = ${Y0}/${Y1} Jan\u2013${LM_ABBR} mean (basis of % change)`, showarrow: false, xanchor: "left", yanchor: "bottom", font: { size: 11, color: "#7581a0" } }] },
            { displayModeBar: false, responsive: true });
        // mini map
        const mm = $("zd-map"); mm.innerHTML = "";
        const g = geo.features.filter(f => f.properties.id === z.id);
        const near = flares.features.filter(f => Math.abs(f.geometry.coordinates[0] - z.lon) < 0.4 && Math.abs(f.geometry.coordinates[1] - z.lat) < 0.4);
        const coords = g.length ? JSON.stringify(g[0].geometry.coordinates).match(/-?\d+\.\d+/g).map(Number) : [];
        const xs = coords.filter((_, i) => i % 2 === 0), ys = coords.filter((_, i) => i % 2 === 1);
        const spanLon = xs.length ? Math.max(...xs) - Math.min(...xs) : 0.1, spanLat = ys.length ? Math.max(...ys) - Math.min(...ys) : 0.1;
        const cosl = Math.cos(z.lat * Math.PI / 180), span = Math.max(spanLon, spanLat / cosl, 0.03) * 1.25;
        const zoom = Math.max(7, Math.min(13, Math.log2((mm.clientWidth || 420) * 360 / (512 * span)) - 0.1));
        const cLon = xs.length ? (Math.max(...xs) + Math.min(...xs)) / 2 : z.lon, cLat = ys.length ? (Math.max(...ys) + Math.min(...ys)) / 2 : z.lat;
        Plotly.newPlot(mm, [
            { type: "choroplethmap", geojson: { type: "FeatureCollection", features: g }, locations: g.map(f => f.properties.id), z: g.map(() => 1), featureidkey: "properties.id", colorscale: [[0, Z.ZONE_FILL], [1, Z.ZONE_FILL]], showscale: false, marker: { line: { color: Z.ZONE_LINE, width: 1.6 } }, hoverinfo: "skip" },
            { type: "scattermap", mode: "markers", lon: near.map(f => f.geometry.coordinates[0]), lat: near.map(f => f.geometry.coordinates[1]), marker: { size: 8, color: near.map(f => f.properties.masked ? Z.FLARE_COLOR : "#b794f6") }, text: near.map(f => f.properties.masked ? "Flare excluded" : "Flare stack"), hoverinfo: "text" }
        ], { height: 300, map: { style: "dark", center: { lon: cLon, lat: cLat }, zoom }, margin: { l: 0, r: 0, t: 0, b: 0 }, showlegend: false }, { responsive: true, displayModeBar: false });
        const ctrl = mm.querySelector(".maplibregl-control-container"); if (ctrl) ctrl.style.display = "none";
        observeReveal();
        if (window.stae && stae.scape) stae.scape.select(null);
    }
    function selectZone(id, scroll) {
        const z = byId[id]; if (!z) return;
        state.zone = id; history.replaceState(null, "", `?country=${country}&zone=${id}#industrial`); renderTable();
        renderDetail(z).then(() => { if (scroll) $("zdetail").scrollIntoView({ behavior: "smooth", block: "start" }); });
    }
    window.addEventListener("zone-select", e => selectZone(e.detail, true));
    if (state.zone) { renderDetail(byId[state.zone]); setTimeout(() => $("industrial").scrollIntoView({ behavior: "smooth", block: "start" }), 1200); }

    // ---- flares section ----
    const items = idx.flare_method.slice();
    if (idx.status === "prototype") items.push("Refinery and LNG flare stacks are not masked in this prototype. The full recompute masks them too; until then they show as purple dots on the industrial map.");
    $("method-list").innerHTML = items.map(t => `<li>${t}</li>`).join("");
    stae.lazy.whenVisible("flare-series", async rows => {
    Plotly.newPlot($("flare-series"), [
        { x: rows.map(r => r.date), y: rows.map(r => r.luminosity), mode: "markers", name: "All light", marker: { color: "rgba(180,190,215,0.7)", size: 6 } },
        { x: rows.map(r => r.date), y: rows.map(r => r.luminosity_flarefree), mode: "markers", name: "Flares removed", marker: { color: "#8ecbff", size: 7 } }
    ], { font: FONT, height: isMobile() ? 360 : 400,
        title: { text: isMobile() ? `${Z.cap(country)} · ${rows.length} clear nights` : `${Z.cap(country)}: nightly light, ${rows.length} nights clear over at least half the country`,
            font: { size: isMobile() ? 13 : 17 }, x: 0.5, xanchor: "center" },
        yaxis: { rangemode: "tozero" }, xaxis: { type: "date" },
        margin: isMobile() ? { l: 42, r: 8, t: 44, b: 96 } : { l: 60, r: 10, t: 50, b: 80 },
        legend: { orientation: "h", y: -0.18, x: 0.5, xanchor: "center" } },
        { displayModeBar: false, responsive: true, displaylogo: false });
    }, { preload: async () => { try { return (await Z.loadNational(country)).filter(r => r.date); } catch (e) { return []; } }, margin: "400px 0px" });
    observeReveal();
});
