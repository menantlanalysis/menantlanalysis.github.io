/* ============================================================
   Country page: district (ADM2) breakdown table with sparklines.
   Data: tables/<country>/districts.json (built by tools/build_hex_tiles.py)
   Districts: geoBoundaries gbOpen ADM2, CC BY 3.0 IGO (https://www.geoboundaries.org).
   Shows a short note when a country has no district file (Libya has no ADM2 in geoBoundaries).
   ============================================================ */
document.addEventListener("DOMContentLoaded", async () => {
    const country = new URLSearchParams(location.search).get("country");
    const sec = document.getElementById("districts");
    if (!sec || !country) return;
    const $ = id => document.getElementById(id);
    let D;
    try {
        // the hex tile metadata says whether a district file exists (avoids a 404 for countries without one)
        const meta = await fetch(`tables/hex/${country}/meta.json`).then(x => x.ok ? x.json() : {}).catch(() => ({}));
        if (!meta.districts) throw new Error("no districts");
        const r = await fetch(`tables/${country}/districts.json`);
        if (!r.ok) throw new Error(r.status);
        D = await r.json();
    } catch (e) {
        // no district data yet: show the placeholder so the gap is explicit rather than silent
        sec.style.display = "";
        $("dt-wrap").hidden = true; $("dt-pending").hidden = false;
        $("dt-pending").textContent = country === "libya"
            ? "District boundaries are not available for Libya in geoBoundaries (ADM2), so only governorate-level figures are shown."
            : "District-level figures are not available for this country.";
        return;
    }
    const M = D.months, nM = M.length, last = nM - 1;
    const fmtM = m => { const [y, mo] = m.split("-"); return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+mo - 1] + " " + y; };
    const mean = (a, i, j) => { let s = 0, n = 0; for (let k = i; k < j; k++) if (Number.isFinite(a[k])) { s += a[k]; n++; } return n ? s / n : null; };
    const rows = D.districts.map(d => {
        const v = d.v, now = v[last];
        const yoy = last >= 12 && v[last - 12] > 0.02 ? (now / v[last - 12] - 1) * 100 : null;
        const base = mean(v, 0, Math.min(12, nM));
        const since = base > 0.02 ? (mean(v, last - 2, nM) / base - 1) * 100 : null;
        return { d, name: d.name, adm1: d.adm1 || "", area: d.area_km2, pop: d.pop || 0, now, yoy, since, v };
    });
    $("districts-sub").textContent = `${rows.length} districts (ADM2). Mean light per district, ${fmtM(M[0])} – ${fmtM(M[last])}.`;
    $("dt-year-head").textContent = `vs ${fmtM(M[last - 12] || M[0])}`;
    $("dt-since-head").textContent = `Since ${M[0].slice(0, 4)}`;
    const gapTxt = (D.gaps || []).length ? ` No data for ${D.gaps.map(fmtM).join(", ")}.` : "";
    $("districts-note").innerHTML = `Monthly mean of background-subtracted light per district (3-month average), ${fmtM(M[0])} – ${fmtM(M[last])}, gas flares excluded (flare mask v3).${gapTxt} "Since ${M[0].slice(0, 4)}" compares the last 3 months with the first 12. District boundaries: <a href="https://www.geoboundaries.org" target="_blank" rel="noopener">geoBoundaries</a> gbOpen ADM2 (CC BY 3.0 IGO).`;

    const sel = $("dt-adm1");
    [...new Set(rows.map(r => r.adm1).filter(Boolean))].sort().forEach(a => { const o = document.createElement("option"); o.value = a; o.textContent = a; sel.appendChild(o); });
    if (sel.options.length < 3) sel.hidden = true;
    let sortKey = "now", dir = -1;
    const pct = v => v == null ? `<span class="dt-na">–</span>` : `<span class="dt-${v >= 0 ? "up" : "down"}">${v >= 0 ? "+" : ""}${v.toFixed(Math.abs(v) < 10 ? 1 : 0)}%</span>`;
    const spark = v => {
        const ok = v.filter(Number.isFinite), w = 96, h = 24, mx = Math.max(...ok, 1e-6), mn = Math.min(...ok), sp = Math.max(mx - mn, mx * 0.05);
        const pts = v.map((y, i) => !Number.isFinite(y) ? null : `${(i / (v.length - 1) * w).toFixed(1)},${(h - 2 - (y - mn) / sp * (h - 4)).toFixed(1)}`).filter(Boolean).join(" ");
        return `<svg class="dt-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
    };
    const tbody = document.querySelector("#dtable tbody");
    function draw() {
        const q = $("dt-search").value.trim().toLowerCase(), g = sel.value;
        const list = rows.filter(r => (!g || r.adm1 === g) && (!q || r.name.toLowerCase().includes(q)));
        list.sort((a, b) => {
            const x = a[sortKey], y = b[sortKey];
            if (typeof x === "string") return dir * x.localeCompare(y);
            return dir * ((x == null ? -Infinity : x) - (y == null ? -Infinity : y));
        });
        tbody.innerHTML = list.map(r => `<tr><td><b>${r.name}</b></td><td>${r.adm1}</td>
            <td class="num">${r.area ? r.area.toLocaleString(undefined, { maximumFractionDigits: 0 }) : "–"}</td>
            <td class="num">${r.pop ? r.pop.toLocaleString() : "–"}</td>
            <td class="num">${r.now.toFixed(r.now < 10 ? 2 : 1)}</td><td class="num">${pct(r.yoy)}</td><td class="num">${pct(r.since)}</td>
            <td class="dt-trend">${spark(r.v)}</td></tr>`).join("") || `<tr><td colspan="8" class="dt-na">No district matches.</td></tr>`;
        document.querySelectorAll("#dtable th[data-sort]").forEach(th => {
            th.classList.toggle("sorted", th.dataset.sort === sortKey);
            th.dataset.dir = th.dataset.sort === sortKey ? (dir > 0 ? "asc" : "desc") : "";
        });
    }
    document.querySelectorAll("#dtable th[data-sort]").forEach(th => th.addEventListener("click", () => {
        const k = th.dataset.sort; if (sortKey === k) dir = -dir; else { sortKey = k; dir = k === "name" || k === "adm1" ? 1 : -1; } draw();
    }));
    $("dt-search").addEventListener("input", draw); sel.addEventListener("change", draw);
    if (rows.every(r => !r.pop)) document.getElementById("dtable").classList.add("dt-nopop");
    sec.style.display = ""; draw();
    document.querySelectorAll("#subnav a[href='#districts']").forEach(a => { a.style.display = ""; });
});
