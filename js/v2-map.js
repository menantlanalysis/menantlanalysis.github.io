/* ============================================================
   stae.map — Plotly choropleth map rendering
   ============================================================ */
window.stae = window.stae || {};

stae.map = (() => {

    const COUNTRY_KEYS = ["syria", "lebanon", "yemen", "libya", "iran", "egypt", "iraq", "jordan", "sudan", "turkey", "saudi_arabia"];

    /**
     * Render the MENA region map on the landing page.
     * Shows all 6 countries as choropleth traces, colored by YoY change.
     *
     * @param {string} containerId
     * @param {Object} geojsonByCountry - { countryKey: geojsonFeatureCollection }
     * @param {Object} yoyByCountry - { countryKey: number|null }
     * @param {Function} onCountryClick - callback(countryKey)
     */
    function clearSkeleton(el) {
        el.querySelectorAll(".skeleton").forEach(s => s.remove());
    }

    function renderRegionMap(containerId, geojsonByCountry, _unused, onCountryClick) {
        const el = document.getElementById(containerId);
        if (!el) return;
        clearSkeleton(el);

        const traces = [];
        const countryOrder = []; // track which trace index = which country

        for (const key of COUNTRY_KEYS) {
            const geojson = geojsonByCountry[key];
            if (!geojson) continue;

            const locations = geojson.features.map(f => f.properties.name);
            const zValues = locations.map(() => 1);
            const label = key.split("_").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
            const hoverTexts = locations.map(name => `<b>${label}</b><br>${name}`);

            const fillColor = "rgba(98, 150, 230, 0.30)";

            traces.push({
                type: "choroplethmap",
                geojson: geojson,
                locations: locations,
                z: zValues,
                featureidkey: "properties.name",
                colorscale: [[0, fillColor], [1, fillColor]],
                showscale: false,
                hoverinfo: "text",
                hovertext: hoverTexts,
                marker: { line: { color: "rgba(190,210,255,0.75)", width: 1.2 } },
                name: key
            });
            countryOrder.push(key);
        }

        // Compute bounds for MENA region
        const layout = {
            height: 550,
            autosize: true,
            map: {
                style: "dark",
                center: { lon: 40, lat: 27 },
                zoom: 3.2
            },
            margin: { l: 0, r: 0, t: 0, b: 0 },
            paper_bgcolor: "rgba(0,0,0,0)",
            showlegend: false
        };

        const isMobile = window.innerWidth < 768;
        if (isMobile) {
            layout.height = 400;
            layout.map.zoom = 2.2;
        }

        const regionSeq = (el._zoneSeq = (el._zoneSeq || 0) + 1);
        const regionDone = Plotly.newPlot(el, traces, layout, {
            responsive: true,
            displayModeBar: false,
            scrollZoom: false
        });

        // Industrial-area overlay (js/v2-zones.js), if loaded; skipped if the map was redrawn meanwhile
        if (stae.zones && stae.zones.decorateRegionMap) {
            regionDone.then(() => { if (el._zoneSeq === regionSeq) stae.zones.decorateRegionMap(el, () => el._zoneSeq === regionSeq); }).catch(() => {});
        }

        // --- Pointer cursor on the map canvas ---
        const mapCanvas = el.querySelector(".maplibregl-canvas");
        if (mapCanvas) mapCanvas.style.cursor = "pointer";

        // --- Hover highlight: thicken border on hover ---
        let hoveredIdx = -1;

        el.on("plotly_hover", (eventData) => {
            if (!eventData.points || !eventData.points.length) return;
            const idx = eventData.points[0].curveNumber;
            if (idx >= countryOrder.length || idx === hoveredIdx) return;

            // Restore previous if any
            if (hoveredIdx >= 0 && hoveredIdx < countryOrder.length) {
                Plotly.restyle(el, { "marker.line.width": 1.2, "marker.line.color": "rgba(190,210,255,0.75)" }, [hoveredIdx]);
            }
            hoveredIdx = idx;
            Plotly.restyle(el, { "marker.line.width": 2.5, "marker.line.color": "#8ecbff" }, [idx]);
        });

        el.on("plotly_unhover", (eventData) => {
            if (!eventData.points || !eventData.points.length) return;
            const idx = eventData.points[0].curveNumber;
            if (idx < countryOrder.length) {
                Plotly.restyle(el, { "marker.line.width": 1.2, "marker.line.color": "rgba(190,210,255,0.75)" }, [idx]);
            }
            if (idx === hoveredIdx) hoveredIdx = -1;
        });

        // Click handler
        el.on("plotly_click", (eventData) => {
            if (eventData.points && eventData.points.length > 0) {
                const traceIdx = eventData.points[0].curveNumber;
                if (traceIdx < countryOrder.length && onCountryClick) {
                    onCountryClick(countryOrder[traceIdx]);
                }
            }
        });
    }

    /**
     * Render per-municipality choropleth for the country page.
     * Ported from v1 drawMap.
     *
     * @param {string} containerId
     * @param {Object} muniYoY - { muniKey: number }
     * @param {Object} geojson - GeoJSON FeatureCollection
     * @param {string} title
     * @param {Function} [onMuniClick] - callback(muniKey) when a municipality is clicked
     */
    function renderCountryMap(containerId, muniYoY, geojson, title, onMuniClick) {
        const el = document.getElementById(containerId);
        if (!el) return;
        clearSkeleton(el);

        const sanitize = name => name.replace(/\//g, "_").replace(/ /g, "_").trim().toLowerCase();

        const locations = [];
        const zValues = [];
        const hoverTexts = [];

        geojson.features.forEach(feature => {
            const name = feature.properties.name;
            const id = sanitize(name);
            locations.push(name);

            const yoy = muniYoY[id];
            if (yoy != null) {
                zValues.push(yoy);
                const f = stae.stats.formatChange(yoy);
                hoverTexts.push(`${name}<br>vs last year: ${f.text}`);
            } else {
                zValues.push(0);
                hoverTexts.push(`${name}<br>vs last year: n/a`);
            }
        });

        const maxAbs = Math.max(...zValues.filter(v => v != null).map(v => Math.abs(v)), 1);

        // Compute center
        let minLon = 180, maxLon = -180, minLat = 90, maxLat = -90;
        geojson.features.forEach(feature => {
            if (!feature.geometry || !feature.geometry.coordinates) return;
            // Use proper traversal for nested geometry
            const walkCoords = (c) => {
                if (typeof c[0] === "number") {
                    if (Number.isFinite(c[0]) && Number.isFinite(c[1])) {
                        minLon = Math.min(minLon, c[0]); maxLon = Math.max(maxLon, c[0]);
                        minLat = Math.min(minLat, c[1]); maxLat = Math.max(maxLat, c[1]);
                    }
                } else {
                    c.forEach(walkCoords);
                }
            };
            walkCoords(feature.geometry.coordinates);
        });

        const isMobile = window.innerWidth < 768;
        const plotH = isMobile ? 440 : 550;
        const titleH = title ? (isMobile ? 36 : 60) : 0;
        const barH = isMobile ? 64 : 0;
        const centerLon = (minLon + maxLon) / 2;
        const centerLat = (Math.atan(Math.sinh((Math.log(Math.tan(Math.PI / 4 + maxLat * Math.PI / 360)) + Math.log(Math.tan(Math.PI / 4 + minLat * Math.PI / 360))) / 2)) * 180) / Math.PI;
        const span = Math.max(maxLon - minLon, maxLat - minLat);
        // Fit the selected country to the visible map pane (web-mercator: 512 px tiles)
        const mapW = Math.max(el.clientWidth || 0, 280), mapH = Math.max(plotH - titleH - barH, 200);
        const lonSpan = Math.max(maxLon - minLon, 0.2), latSpan = Math.max(maxLat - minLat, 0.2);
        const mercY = lat => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
        const latFrac = Math.max((mercY(maxLat) - mercY(minLat)) / (2 * Math.PI), 1e-4);
        const pad = isMobile ? 0.15 : 0.25;   // less padding on a narrow phone, so the country fills the frame
        const zoom = Math.max(1.5, Math.min(9, Math.min(
            Math.log2(mapW / 512 / (lonSpan / 360)),
            Math.log2(mapH / 512 / latFrac)) - pad));
        const choropleth = {
            type: "choroplethmap",
            geojson: geojson,
            locations: locations,
            z: zValues,
            zmin: -maxAbs,
            zmax: maxAbs,
            featureidkey: "properties.name",
            colorscale: [[0, "#ff4d6d"], [0.5, "#2a3350"], [1, "#2ee6a6"]],
            autocolorscale: false,
            colorbar: {
                title: { text: "Change vs last year (%)" },
                titleside: "right"
            },
            hoverinfo: "text",
            hovertext: hoverTexts,
            marker: { line: { color: "rgba(255,255,255,0.35)", width: 0.8 } },
            name: "Change vs last year"
        };

        if (isMobile) {
            choropleth.colorbar = {
                orientation: "h",
                thickness: 12,
                thicknessmode: "pixels",
                len: 0.78,
                lenmode: "fraction",
                x: 0.5, xanchor: "center",
                y: -0.02, yanchor: "top",
                title: { text: "Change vs last year (%)", side: "bottom", font: { size: 11, family: "Space Grotesk, Inter, sans-serif" } },
                tickfont: { size: 10 },
                tickangle: 0,
                outlinewidth: 0
            };
        }

        const countryDone = Plotly.newPlot(el, [choropleth], {
            title: title ? { text: title, font: { family: "Space Grotesk, Inter, sans-serif", size: isMobile ? 14 : 18 }, x: 0.5, xanchor: "center" } : undefined,
            height: plotH,
            autosize: true,
            map: {
                style: "dark",
                center: { lon: centerLon, lat: centerLat },
                zoom: zoom
            },
            margin: isMobile ? { l: 8, r: 8, t: title ? 40 : 8, b: 72 } : { l: 0, r: 0, t: title ? 60 : 0, b: 0 },
            paper_bgcolor: "rgba(0,0,0,0)"
        }, { responsive: true, displayModeBar: false });

        const fitCountry = () => {
            try {
                const sub = el._fullLayout && (el._fullLayout.map || el._fullLayout.mapbox);
                const ml = sub && sub._subplot && (sub._subplot.map || sub._subplot.mapgl || sub._subplot.view);
                if (ml && typeof ml.fitBounds === "function") {
                    ml.fitBounds([[minLon, minLat], [maxLon, maxLat]], { padding: isMobile ? 36 : 48, duration: 0, maxZoom: 8 });
                }
            } catch (e) { /* keep computed center/zoom */ }
        };
        countryDone.then(fitCountry).catch(() => {});

        // Industrial-area overlay (js/v2-zones.js), if loaded
        if (stae.zones && stae.zones.decorateCountryMap) {
            countryDone.then(() => stae.zones.decorateCountryMap(el)).then(fitCountry).catch(() => {});
        }

        // Hide maplibre controls
        const ctrl = el.querySelector(".maplibregl-control-container");
        if (ctrl) ctrl.style.display = "none";

        // Pointer cursor + click handler
        if (onMuniClick) {
            const mapCanvas = el.querySelector(".maplibregl-canvas");
            if (mapCanvas) mapCanvas.style.cursor = "pointer";

            el.on("plotly_click", (eventData) => {
                if (!eventData.points || !eventData.points.length) return;
                const name = eventData.points[0].location;
                if (name) onMuniClick(sanitize(name));
            });
        }
    }

    return { renderRegionMap, renderCountryMap };
})();
