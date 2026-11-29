/* ============================================================
   Overview page: "Breaking Down the Light" + "Industrial Areas"
   ============================================================ */
(function () {
    const ORDER = ["syria", "lebanon", "yemen", "libya", "iran", "egypt", "iraq", "jordan", "sudan"];
    const FONT = { family: "Inter, Arial, sans-serif", size: 13, color: "#c7cee3" };

    function renderBreakdown(idx) {
        const names = ORDER.map(c => stae.zones.cap(c));
        const n = c => idx.countries[c].national;
        const flare = ORDER.map(c => n(c).flare_share_y1);
        const ind = ORDER.map(c => n(c).industrial_share_y1);
        const other = ORDER.map((c, i) => Math.max(0, 100 - flare[i] - ind[i]));
        const isMobile = window.innerWidth < 768;
        const el1 = document.getElementById("breakdown-share");
        el1.innerHTML = "";
        Plotly.newPlot(el1, [
            { type: "bar", orientation: "h", name: "Everything else (cities, roads, ports)", y: names, x: other, marker: { color: "rgba(142,203,255,0.35)" },
              text: other.map(v => v.toFixed(0) + "%"), textposition: "inside", hovertemplate: "%{y}: %{x:.1f}% everything else<extra></extra>" },
            { type: "bar", orientation: "h", name: "Industrial land (flare-free)", y: names, x: ind, marker: { color: "#ffb347" },
              text: ind.map(v => v >= 6 ? v.toFixed(1) + "%" : ""), textposition: "inside", hovertemplate: "%{y}: %{x:.1f}% industrial land<extra></extra>" },
            { type: "bar", orientation: "h", name: "Oil & gas flares (excluded)", y: names, x: flare, marker: { color: "#ff4d6d" },
              text: flare.map(v => v >= 6 ? v.toFixed(1) + "%" : ""), textposition: "inside", hovertemplate: "%{y}: %{x:.1f}% flares<extra></extra>" }
        ], {
            barmode: "stack", font: FONT, height: isMobile ? 380 : 400,
            title: { text: "Share of each country's light, 2026", font: { family: "Space Grotesk, Inter, sans-serif", size: isMobile ? 14 : 18 }, x: 0.5 },
            xaxis: { ticksuffix: "%", range: [0, 100], showgrid: false }, yaxis: { autorange: "reversed" },
            margin: { l: 70, r: 10, t: 50, b: isMobile ? 130 : 90 },
            legend: { orientation: "h", y: -0.18, x: 0.5, xanchor: "center", font: { size: 12 } },
            paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)"
        }, { displayModeBar: false, responsive: true });

        const el2 = document.getElementById("breakdown-yoy");
        el2.innerHTML = "";
        const series = [
            ["All light", "yoy_all", "rgba(142,203,255,0.35)"],
            ["Flares removed", "yoy_flarefree", "#8ecbff"],
            ["Industrial land only", "yoy_industrial_land", "#ffb347"]
        ];
        Plotly.newPlot(el2, series.map(([name, k, color]) => ({
            type: "bar", name, x: names, y: ORDER.map(c => n(c)[k]), marker: { color },
            hovertemplate: "%{x}: %{y:+.1f}%<extra>" + name + "</extra>"
        })), {
            barmode: "group", font: FONT, height: isMobile ? 380 : 400,
            title: { text: `Year-over-year change, ${idx.yoy_period}`, font: { family: "Space Grotesk, Inter, sans-serif", size: isMobile ? 14 : 18 }, x: 0.5 },
            yaxis: { ticksuffix: "%", zeroline: true, zerolinecolor: "#999", gridcolor: "#eee" },
            margin: { l: 50, r: 10, t: 50, b: isMobile ? 130 : 90 },
            legend: { orientation: "h", y: -0.18, x: 0.5, xanchor: "center", font: { size: 12 } },
            paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)"
        }, { displayModeBar: false, responsive: true });
    }

    function renderMovers(idx) {
        const withYoy = idx.zones.filter(z => z.yoy_pct != null);
        const up = [...withYoy].sort((a, b) => b.yoy_pct - a.yoy_pct).slice(0, 5);
        const down = [...withYoy].sort((a, b) => a.yoy_pct - b.yoy_pct).slice(0, 5);
        const row = z => `<a class="zone-row" href="country.html?country=${z.country}&zone=${z.id}#industrial">
            <span class="zone-row__name">${z.name}<small>${stae.zones.cap(z.country)} \u00B7 ${stae.zones.typeLabel(z.type)}</small></span>
            <span class="zone-row__yoy stat-box__value--${z.yoy_pct >= 0 ? "positive" : "negative"}">${stae.zones.fmtPct(z.yoy_pct).text}</span></a>`;
        const mu = document.getElementById("movers-up"), md = document.getElementById("movers-down");
        if (mu) mu.innerHTML = up.map(row).join(""); if (md) md.innerHTML = down.map(row).join("");
        document.getElementById("zones-overview-sub").textContent =
            `${idx.zones.length} industrial cities, refineries, ports and free zones in ${Object.keys(idx.countries).length} countries, tracked on their own with gas flares excluded. Change is ${idx.yoy_period}.`;
    }

    function renderCountryLinks(idx) {
        const el = document.getElementById("zone-country-links"); if (!el) return;
        el.innerHTML = ORDER.map(c => {
            const n = idx.countries[c].national, f = stae.zones.fmtPct(n.yoy_tracked_zones);
            return `<a class="zone-country" href="country.html?country=${c}#industrial"><b>${stae.zones.cap(c)}</b><span>${idx.countries[c].n_zones} areas</span><em class="stat-box__value--${f.cls}">${f.text}</em></a>`;
        }).join("");
    }

    async function init() {
        const sec = document.getElementById("industrial");
        if (!sec) return;
        let idx;
        try { idx = await stae.zones.loadIndex(); }
        catch (e) { document.getElementById("breakdown-section").style.display = "none"; sec.style.display = "none"; return; }
        stae.zones.fillPrelimNotices();
        stae.lazy.whenVisible("breakdown-share", () => renderBreakdown(idx), { margin: "500px 0px" }); renderMovers(idx);

        renderCountryLinks(idx);
    }
    document.addEventListener("DOMContentLoaded", init);
})();
