/* ============================================================
   stae.data — Data fetching, caching, CSV parsing, aggregation
   ============================================================ */
window.stae = window.stae || {};

stae.data = (() => {
    // Local preview (localhost) reads files from the same folder; the live site uses the absolute URL.
    const API_BASE_URL = ["localhost", "127.0.0.1"].includes(window.location.hostname)
        ? "" : "https://menantlanalysis.github.io/";
    const _cache = {};

    async function fetchJSON(path) {
        const url = API_BASE_URL + path;
        if (!_cache[url]) {
            _cache[url] = fetch(url).then(r => {
                if (!r.ok) throw new Error(`Failed to fetch ${path}`);
                return r.json();
            });
        }
        return _cache[url];
    }

    async function fetchCSV(path) {
        const url = API_BASE_URL + path;
        if (!_cache[url]) {
            _cache[url] = fetch(url)
                .then(r => {
                    if (!r.ok) throw new Error(`Failed to fetch ${path}`);
                    return r.text();
                })
                .then(text => new Promise((resolve, reject) => {
                    Papa.parse(text, {
                        header: true,
                        dynamicTyping: true,
                        skipEmptyLines: true,
                        complete: res => resolve(
                            res.data.filter(d => d.date && d.luminosity !== undefined)
                        ),
                        error: err => reject(new Error(`CSV parse error: ${err.message}`))
                    });
                }));
        }
        return _cache[url];
    }

    async function loadConfig() {
        const [config, events] = await Promise.all([
            fetchJSON("config.json"),
            fetchJSON("events.json")
        ]);
        // Merge events into config
        for (const cKey in events) {
            if (config.countries[cKey]) {
                config.countries[cKey].events = events[cKey].events || [];
                for (const mKey in events[cKey].municipalities || {}) {
                    if (config.countries[cKey].municipalities[mKey]) {
                        config.countries[cKey].municipalities[mKey].events =
                            events[cKey].municipalities[mKey].events || [];
                    }
                }
            }
        }
        return config;
    }

    /** Compact nightly series for a whole country (one request, see tools/build_compact_series.py); null if unavailable. */
    async function fetchCompactSeries(countryKey) {
        try {
            const j = await fetchJSON(`tables/${countryKey}/series.json`);
            if (!j || j.v !== 1 || !j.munis) return null;
            const t0 = Date.UTC(+j.epoch.slice(0, 4), +j.epoch.slice(5, 7) - 1, +j.epoch.slice(8, 10));
            const out = {};
            for (const [key, m] of Object.entries(j.munis)) {
                let day = 0;
                out[key] = m.d.map((dd, i) => {
                    day += dd;
                    const row = { date: new Date(t0 + day * 86400000).toISOString().slice(0, 10), luminosity: m.l[i] };
                    if (m.m !== undefined) row.method = m.m;
                    if (m.t !== undefined) row.in_total = m.t;
                    return row;
                });
            }
            return out;
        } catch (e) { return null; }
    }

    async function loadAllMuniData(country, countryKey) {
        if (countryKey) {
            const compact = await fetchCompactSeries(countryKey);
            // use it only when it covers every governorate that has a CSV; otherwise fall back to the CSVs
            if (compact && Object.entries(country.municipalities).every(([k, m]) => !m.csv || compact[k])) {
                return Object.fromEntries(Object.keys(country.municipalities).map(k => [k, compact[k] || []]));
            }
        }
        const entries = Object.entries(country.municipalities);
        const results = await Promise.allSettled(
            entries.map(async ([key, muni]) => {
                if (!muni.csv) return [key, []];
                try {
                    return [key, await fetchCSV(muni.csv)];
                } catch {
                    return [key, []];
                }
            })
        );
        return Object.fromEntries(
            results
                .filter(r => r.status === "fulfilled")
                .map(r => r.value)
        );
    }

    function aggregateCountryData(allMuniData) {
        // Governorates flagged in_total = 0 (not yet reprocessed with the
        // background-subtracted method) are shown on their own but kept out
        // of the national total so the total uses one consistent method.
        const muniArrays = Object.values(allMuniData)
            .filter(m => m.length > 0 && m[0].in_total !== 0);
        let allDates = [
            ...new Set(muniArrays.flat().map(d => d.date))
        ].sort();
        // For background-subtracted series, start the total once every included
        // governorate has data, so early partial sums don't look like a drop.
        if (muniArrays.some(m => m[0].method === "bgsub_v1")) {
            const start = muniArrays.map(m => m[0].date).sort().pop();
            allDates = allDates.filter(d => d >= start);
        }

        const aggregated = allDates.map(date => ({ date, luminosity: 0 }));

        for (const muniData of muniArrays) {
            if (muniData.length === 0) continue;

            for (const agg of aggregated) {
                // Binary search for closest point <= agg.date
                let low = 0, high = muniData.length - 1, nearestIdx = -1;
                const targetTime = new Date(agg.date).getTime();
                while (low <= high) {
                    const mid = (low + high) >> 1;
                    if (new Date(muniData[mid].date).getTime() <= targetTime) {
                        nearestIdx = mid;
                        low = mid + 1;
                    } else {
                        high = mid - 1;
                    }
                }
                if (nearestIdx === -1) continue;

                if (muniData[nearestIdx].date === agg.date) {
                    agg.luminosity += muniData[nearestIdx].luminosity;
                } else {
                    const start = Math.max(0, nearestIdx - 3);
                    const window = muniData.slice(start, nearestIdx + 1);
                    const avg = window.reduce((s, p) => s + p.luminosity, 0) / window.length;
                    agg.luminosity += avg;
                }
            }
        }

        return aggregated;
    }

    return {
        API_BASE_URL,
        fetchJSON,
        fetchCSV,
        loadConfig,
        loadAllMuniData,
        aggregateCountryData
    };
})();
