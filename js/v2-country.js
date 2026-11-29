/* ============================================================
   stae Country Page Controller
   ============================================================ */
document.addEventListener("DOMContentLoaded", async () => {

    const API = stae.data.API_BASE_URL;

    // --- Get country key from URL ---
    const params = new URLSearchParams(window.location.search);
    const countryKey = params.get("country");
    if (!countryKey) {
        window.location.href = "index.html";
        return;
    }

    // --- Masthead scroll effect ---
    const masthead = document.getElementById("masthead");
    window.addEventListener("scroll", () => {
        masthead.classList.toggle("scrolled", window.scrollY > 10);
    }, { passive: true });

    // --- Mobile nav toggle ---
    const navToggle = document.getElementById("nav-toggle");
    const mainNav = document.getElementById("main-nav");
    if (navToggle) {
        navToggle.addEventListener("click", () => mainNav.classList.toggle("open"));
    }

    // --- Scroll reveal ---
    const revealObserver = new IntersectionObserver((entries) => {
        entries.forEach(e => { if (e.isIntersecting) e.target.classList.add("visible"); });
    }, { threshold: 0.1 });
    document.querySelectorAll(".reveal").forEach(el => revealObserver.observe(el));

    // --- Load config ---
    let config;
    try {
        config = await stae.data.loadConfig();
    } catch (err) {
        console.error("Failed to load config:", err);
        document.getElementById("hero-title").textContent = "Error loading data";
        return;
    }

    const country = config.countries[countryKey];
    if (!country) {
        window.location.href = "index.html";
        return;
    }

    // --- Page title ---
    document.title = `${country.displayName} — Nighttime Lights`;

    // --- Footer ---
    const footerDate = document.getElementById("footer-last-run");
    if (footerDate && config.last_run_date) {
        footerDate.textContent = `Last updated: ${config.last_run_date}`;
    }

    const sanitizeName = name => name.replace(/\//g, "_").replace(/ /g, "_").trim().toLowerCase();

    // --- Hero ---
    const muniCount = Object.keys(country.municipalities).length;
    document.getElementById("hero-title").textContent = country.displayName;
    document.getElementById("hero-subtitle").textContent = "";
    // Faint backdrop (hidden on phones). Fetched after everything else, and not at all on small screens.
    if (country.lightbox && window.innerWidth >= 768) {
        const setBg = () => { document.getElementById("hero-bg").style.backgroundImage = `url('${API}${country.lightbox.latest.path}')`; };
        window.addEventListener("load", () => setTimeout(setBg, 1500), { once: true });
        if (document.readyState === "complete") setTimeout(setBg, 1500);
    }

    // --- Satellite comparison (Juxtapose) ---
    if (country.lightbox) {
        const lb = country.lightbox;
        const datesEl = document.getElementById("comparison-dates");
        datesEl.textContent = `Drag the slider to compare satellite imagery from ${lb.earliest.date} to ${lb.latest.date}.`;

        // Juxtapose (third-party script + stylesheet) and its two plates load when the fold is opened
        stae.lazy.whenVisible("juxtapose-container", async () => {
            await Promise.all([
                stae.lazy.css("https://s3.amazonaws.com/cdn.knightlab.com/libs/juxtapose/latest/css/juxtapose.css"),
                stae.lazy.script("https://s3.amazonaws.com/cdn.knightlab.com/libs/juxtapose/latest/js/juxtapose.js")
            ]);
            new juxtapose.JXSlider("#juxtapose-container", [
                { src: API + lb.earliest.path, label: lb.earliest.date },
                { src: API + lb.latest.path, label: lb.latest.date }
            ], {
                animate: true, showLabels: true, showCredits: false,
                startingPosition: "50%", makeResponsive: true
            });
        }, { plotly: false, margin: "300px 0px" });
    }

    // --- Diff image (countries without satellite plates: hide the "Then and now" fold) ---
    if (country.diff) stae.lazy.whenVisible("diff-image", () => { document.getElementById("diff-image").src = API + country.diff; }, { plotly: false, margin: "300px 0px" });
    if (!country.lightbox && !country.diff) {
        const f = document.getElementById("fold-then-now"); if (f) f.style.display = "none";
        const t = document.querySelector("#more .fold-group__title p"); if (t) t.textContent = "Each region on its own, and how we handle gas flares.";
    }

    // --- Monthly Satellite Slider ---
    if (country.monthly && country.monthly.length > 0) {
        stae.monthlySlider.create({
            images: country.monthly,
            viewportId: "monthly-viewport",
            rangeId: "monthly-range",
            labelsId: "monthly-labels",
            labelId: "monthly-current-label",
            prevId: "monthly-prev",
            nextId: "monthly-next",
            baseUrl: API,
        });
    } else {
        const monthlySection = document.getElementById("monthly-section");
        if (monthlySection) monthlySection.style.display = "none";
        const fm = document.getElementById("fold-monthly"); if (fm) fm.style.display = "none";
    }

    // --- Load municipality data + GeoJSON ---
    let allMuniData, aggregated, countryStats, muniYoY;

    try {
        // the boundary file is big and only the map needs it: it is fetched when the map comes into view
        allMuniData = await stae.data.loadAllMuniData(country, countryKey);
        aggregated = stae.data.aggregateCountryData(allMuniData);
        countryStats = stae.stats.computeCountryStats(aggregated);
        muniYoY = stae.stats.computeMuniYoY(allMuniData);
    } catch (err) {
        console.error("Failed to load country data:", err);
        return;
    }

    // --- Hero: data-through line and neutral figures (same series as the 3D explorer, the trend line and the stat boxes) ---
    let D = null, F = null;
    try {
        D = await stae.tiles.load(); const T = stae.tiles; F = T.figures(D, countryKey);
        document.getElementById("hero-status").innerHTML = T.statusLine(D, config.last_run_date);
        if (F) {
            const set = (id, txt, cls) => { const e = document.getElementById(id); e.textContent = txt; if (cls !== undefined) e.className = cls; };
            set("ht-month", T.monthLabel(F.month)); set("ht-latest", T.fmtVal(F.latest));
            set("ht-yoy", T.fmtPct(F.yoy), T.cls(F.yoy)); set("ht-since", T.fmtPct(F.since), T.cls(F.since));
            document.getElementById("ht-since-l").textContent = `vs ${F.sinceFrom}`;
            document.getElementById("hero-tiles").hidden = false;
        }
    } catch (e) { console.warn("hero figures unavailable", e); }

    // --- Time series chart: nightly totals + the same monthly series as the headline figures ---
    const allEvents = (country.events || []).map(e => ({ ...e, color: "country" }));
    const chartOpts = {};
    if (F) {
        chartOpts.trend = { x: D.months.map(m => m + "-15"), y: F.series, name: "3-month average" };
        const gaps = (D.gaps && D.gaps[countryKey]) || [];
        chartOpts.gapShapes = gaps.map(m => ({ type: "rect", xref: "x", yref: "paper", x0: m + "-01", x1: m + "-28", y0: 0, y1: 1, fillcolor: "rgba(255,179,71,0.16)", line: { width: 0 } }));
        chartOpts.gapNotes = gaps.map(m => ({ x: m + "-15", y: 1, yref: "paper", yanchor: "bottom", text: `No data ${stae.tiles.monthLabel(m)}`, showarrow: false, font: { size: 11, color: "#ffb347" } }));
    }
    stae.lazy.whenVisible("country-chart", () => stae.charts.renderTimeSeries("country-chart", aggregated, allEvents,
        `Night-time light: ${country.displayName}`, chartOpts));

    // --- Methodology / data note ---
    if (country.data_note) {
        const chartEl = document.getElementById("country-chart");
        if (chartEl && !document.getElementById("country-data-note")) {
            const note = document.createElement("details");
            note.id = "country-data-note";
            note.className = "data-note";
            const sum = document.createElement("summary"); sum.textContent = "About this data";
            const body = document.createElement("p"); body.textContent = country.data_note;
            note.append(sum, body);
            chartEl.insertAdjacentElement("afterend", note);
        }
    }

    // --- Stat boxes ---
    function setStat(id, value) {
        const el = document.getElementById(id);
        if (!el) return;
        const f = stae.stats.formatChange(value);
        el.className = `stat-box__value stat-box__value--${f.cls}`;
        el.textContent = f.text;
    }
    if (F) {
        // same monthly series as the tiles: this year so far vs the same months last year (months present in both)
        const s = F.series, n = s.length - 1, yr = D.months[n].slice(0, 4), py = String(+yr - 1);
        let a = 0, b = 0, k = 0;
        D.months.forEach((m, i) => { if (m.startsWith(yr)) { const j = D.months.indexOf(py + m.slice(4)); if (j >= 0 && s[i] != null && s[j] != null) { a += s[i]; b += s[j]; k++; } } });
        setStat("stat-ytd", k && b > 0 ? (a / b - 1) * 100 : null);
        const lbl = document.getElementById("stat-ytd-l"); if (lbl) lbl.textContent = `${stae.tiles.monthLabel(yr + "-01").slice(0, 3)}–${stae.tiles.monthLabel(D.months[n]).slice(0, 3)} ${yr} vs ${py}`;
        let hi = -1, lo = -1;
        s.forEach((v, i) => { if (v == null) return; if (hi < 0 || v > s[hi]) hi = i; if (lo < 0 || v < s[lo]) lo = i; });
        const put = (id, i) => { const e = document.getElementById(id); if (e && i >= 0) { e.textContent = stae.tiles.monthLabel(D.months[i]); e.className = "stat-box__value stat-box__value--neutral"; } };
        put("stat-hi", hi); put("stat-lo", lo);
    } else { const sb = document.getElementById("stat-boxes"); if (sb) sb.style.display = "none"; }

    // --- Country choropleth map ---
    stae.lazy.whenVisible("country-map", geojsonData => stae.map.renderCountryMap("country-map", muniYoY, geojsonData,
        "Change vs a year ago", (muniKey) => {
            const card = document.getElementById(`muni-card-${muniKey}`);
            if (!card) return;
            card.setAttribute("open", "");
            card.scrollIntoView({ behavior: "smooth", block: "start" });
        }), { preload: () => stae.data.fetchJSON(country.map), margin: "400px 0px" });

    // --- Municipality cards ---
    const muniCardsEl = document.getElementById("muni-cards");
    const sanitize = sanitizeName;
    const formatName = key => key.replace(/_\(.*\)|_/g, " ").replace(/\b\w/g, l => l.toUpperCase()).trim();

    // Sort municipalities by |YoY| descending
    const muniEntries = Object.entries(country.municipalities)
        .sort((a, b) => {
            const aYoY = muniYoY[a[0]] != null ? Math.abs(muniYoY[a[0]]) : 0;
            const bYoY = muniYoY[b[0]] != null ? Math.abs(muniYoY[b[0]]) : 0;
            return bYoY - aYoY;
        });

    // Collect all events relevant to each muni (country-wide + muni-specific)
    const countryEvents = (country.events || []).map(e => ({ ...e, scope: "Country-wide" }));

    for (const [muniKey, muni] of muniEntries) {
        const yoy = muniYoY[muniKey];
        const f = stae.stats.formatChange(yoy);
        const cls = f.cls === "positive" ? "stat-box__value--positive"
            : f.cls === "negative" ? "stat-box__value--negative"
            : "stat-box__value--neutral";

        const cardEvents = [
            ...countryEvents,
            ...(muni.events || []).map(e => ({ ...e, scope: formatName(muniKey) }))
        ].sort((a, b) => new Date(a.start_date) - new Date(b.start_date));

        const card = document.createElement("details");
        card.className = "muni-card reveal";
        card.id = `muni-card-${muniKey}`;

        card.innerHTML = `
            <summary>
                <span class="muni-card__sparkline" id="muni-spark-${muniKey}"></span>
                <span class="muni-card__name">${formatName(muniKey)}</span>
                <span class="muni-card__stat ${cls}">${f.text}</span>
            </summary>
            <div class="muni-card__detail">
                <div class="muni-card__chart" id="muni-chart-${muniKey}"></div>
                ${cardEvents.length ? `<div class="muni-card__events"><h4 class="muni-card__events-title">Key Events</h4><div class="timeline" id="muni-timeline-${muniKey}"></div></div>` : ""}
                ${muni.csv ? `<a class="muni-card__download" href="${API}${muni.csv}" download="${muniKey}.csv">Download CSV &darr;</a>` : ""}
            </div>
        `;

        muniCardsEl.appendChild(card);

        // Render sparkline immediately (small, fast)
        const muniData = allMuniData[muniKey] || [];
        if (muniData.length >= 2) {
            stae.lazy.whenVisible(`muni-spark-${muniKey}`, () => stae.charts.renderSparkline(`muni-spark-${muniKey}`, muniData), { margin: "300px 0px" });
        }

        // Lazy render full chart + video player on expand
        let detailRendered = false;
        card.addEventListener("toggle", () => {
            // Close other open cards (accordion behavior)
            if (card.open) {
                muniCardsEl.querySelectorAll("details[open]").forEach(other => {
                    if (other !== card) other.removeAttribute("open");
                });
            }
            if (card.open && !detailRendered) {
                detailRendered = true;
                const data = allMuniData[muniKey] || [];
                if (data.length >= 2) {
                    const chartEvents = [
                        ...(country.events || []).map(e => ({ ...e, color: "country" })),
                        ...(muni.events || []).map(e => ({ ...e, color: "muni" }))
                    ];
                    stae.lazy.plotly().then(() => stae.charts.renderTimeSeries(
                        `muni-chart-${muniKey}`, data, chartEvents,
                        `${formatName(muniKey)}, ${country.displayName}`
                    ));
                }
                // Render event timeline (country-wide + muni-specific)
                const muniTimeline = document.getElementById(`muni-timeline-${muniKey}`);
                if (muniTimeline && cardEvents.length) {
                    const MS_DAY = 86400000;
                    cardEvents.forEach((evt, j) => {
                        const cId = `muni-evt-${muniKey}-${j}`;
                        const item = document.createElement("div");
                        item.className = "timeline__item";
                        item.innerHTML = `
                            <div class="timeline__dot"></div>
                            <div class="timeline__info">
                                <div class="timeline__date">${evt.start_date} &mdash; ${evt.end_date}</div>
                                <div class="timeline__title">${evt.name}</div>
                                <div class="timeline__scope">${evt.scope}</div>
                            </div>
                            <div class="timeline__chart" id="${cId}"></div>
                        `;
                        muniTimeline.appendChild(item);

                        const eStart = new Date(evt.start_date).getTime();
                        const eEnd = new Date(evt.end_date).getTime();
                        const slice = (data.length >= 2 ? data : []).filter(d => {
                            const t = new Date(d.date).getTime();
                            return t >= eStart - 90 * MS_DAY && t <= eEnd + 90 * MS_DAY;
                        });
                        if (slice.length >= 2) {
                            stae.lazy.whenVisible(cId, () => stae.charts.renderSparkline(cId, slice, { eventRange: { start: evt.start_date, end: evt.end_date } }));
                        }
                    });
                }
            }
        });
    }

    // keep the events list short: first five, rest on request
    (function () {
        const tl = document.getElementById("events-timeline"), extra = tl ? tl.querySelectorAll(".is-extra") : [];
        if (!extra.length) return;
        tl.classList.add("is-collapsed");
        const btn = document.createElement("button"); btn.className = "events-more"; btn.textContent = `Show all ${extra.length + 5} events`;
        btn.addEventListener("click", () => { tl.classList.remove("is-collapsed"); btn.remove(); });
        tl.insertAdjacentElement("afterend", btn);
    })();

    // Observe new reveal elements (muni cards added dynamically)
    document.querySelectorAll(".muni-card.reveal").forEach(el => revealObserver.observe(el));

    // --- Events Timeline ---
    const rawEvents = country.events || [];
    if (rawEvents.length > 0) {
        document.getElementById("events-section").style.display = "";
        const evLink = document.getElementById("subnav-events"); if (evLink) evLink.style.display = "";
        const timeline = document.getElementById("events-timeline");

        const allTimelineEvents = rawEvents
            .map(e => ({ ...e, scope: "Country-wide" }))
            .sort((a, b) => new Date(a.start_date) - new Date(b.start_date));

        const MS_PER_DAY = 86400000;

        allTimelineEvents.forEach((evt, i) => {
            const chartId = `event-chart-${i}`;
            const item = document.createElement("div");
            item.className = "timeline__item";
            item.innerHTML = `
                <div class="timeline__dot"></div>
                <div class="timeline__info">
                    <div class="timeline__date">${evt.start_date} &mdash; ${evt.end_date}</div>
                    <div class="timeline__title">${evt.name}</div>
                    <div class="timeline__scope">${evt.scope}</div>
                </div>
                <div class="timeline__chart" id="${chartId}"></div>
            `;
            if (i >= 5) item.classList.add("is-extra");
            timeline.appendChild(item);

            // Slice: 3 months before → 3 months after
            const evtStart = new Date(evt.start_date).getTime();
            const evtEnd = new Date(evt.end_date).getTime();
            const slice = aggregated.filter(d => {
                const t = new Date(d.date).getTime();
                return t >= evtStart - 90 * MS_PER_DAY && t <= evtEnd + 90 * MS_PER_DAY;
            });

            if (slice.length >= 2) {
                stae.lazy.whenVisible(chartId, () => stae.charts.renderSparkline(chartId, slice, { eventRange: { start: evt.start_date, end: evt.end_date } }), { margin: "300px 0px" });
            }
        });
    }
});
