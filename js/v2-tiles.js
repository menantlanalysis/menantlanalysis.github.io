/* Neutral per-country figures shared by the overview table and the country page tiles.
   Source: tables/lights3d/regions.json (the same series the 3D explorer draws):
   total lit radiance per country, 3-month centred mean of monthly values. */
window.stae = window.stae || {};
(function () {
    const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthLabel = m => `${MON[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
    let cache = null, rawP = null;
    /** regions.json is fetched once and shared with the 3D scape (js/v2-scape-boot.js) */
    const raw = () => rawP || (rawP = fetch(((stae.data && stae.data.API_BASE_URL) || "") + "tables/lights3d/regions.json").then(r => r.json()));
    function load() {
        if (!cache) cache = raw().then(d => {
            const months = d.months, series = {};
            // a month with no satellite data for a country (d.gaps) stays null
            for (const [c, cd] of Object.entries(d.countries)) series[c] = months.map((_, i) => cd.govs.some(g => g.v[i] == null) ? null : cd.govs.reduce((s, g) => s + g.v[i], 0));
            return { months, series, status: d.status, gaps: d.gaps || {} };
        });
        return cache;
    }
    /** latest value (lastAvailable: skip a trailing gap), change vs the same month a year earlier, change vs the first 12 months (2020) */
    function figures(D, c, lastAvailable) {
        const s = D.series[c]; if (!s) return null;
        let n = s.length - 1; if (lastAvailable) while (n > 0 && s[n] == null) n--;   // a country page shows its own latest month when the newest is a gap
        const base = s.slice(0, 12).reduce((a, b) => a + b, 0) / 12;
        return {
            latest: s[n], month: D.months[n], series: s,
            yoy: n >= 12 && s[n - 12] > 0 && s[n] != null ? s[n] / s[n - 12] - 1 : null,
            since: base > 0 && s[n] != null ? s[n] / base - 1 : null,
            sinceFrom: D.months[0].slice(0, 4)
        };
    }
    const fmtVal = v => v == null ? "–" : v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? (v / 1e3).toFixed(v >= 1e5 ? 0 : 1) + "K" : v.toFixed(0);
    const fmtPct = v => v == null ? "–" : (v >= 0 ? "+" : "\u2212") + Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0) + "%";
    const cls = v => v == null ? "" : v >= 0 ? "up" : "down";
    function spark(s, w = 96, h = 24) {
        const ok = s.filter(v => v != null), mx = Math.max(...ok), mn = Math.min(...ok), sp = Math.max(mx - mn, mx * 0.05) || 1;
        const runs = [[]];                                    // gaps (null) break the line
        s.forEach((y, i) => { if (y == null) { if (runs[runs.length - 1].length) runs.push([]); return; }
            runs[runs.length - 1].push(`${(i / (s.length - 1) * w).toFixed(1)},${(h - 2 - (y - mn) / sp * (h - 4)).toFixed(1)}`); });
        const lines = runs.filter(r => r.length).map(r => `<polyline points="${r.join(" ")}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>`).join("");
        return `<svg class="dt-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${lines}</svg>`;
    }
    /** html: "Data through Oct 2026 · Updated monthly" + "Updated 2 Nov 2026 · next early Dec 2026" */
    function statusLine(D, lastRun) {
        let t = `Data through ${monthLabel(D.months[D.months.length - 1])} \u00B7 Updated monthly`;
        if (lastRun && /^\d{4}-\d{2}-\d{2}/.test(lastRun)) {
            const d = new Date(lastRun + "T12:00:00"), nx = new Date(d.getFullYear(), d.getMonth() + 1, 1);
            t += `<small>Updated ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()} \u00B7 next early ${MON[nx.getMonth()]} ${nx.getFullYear()}</small>`;
        }
        return t;
    }
    stae.tiles = { load, raw, figures, fmtVal, fmtPct, cls, spark, statusLine, monthLabel };
})();
