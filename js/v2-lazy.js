/* ============================================================
   stae.lazy: load heavy things only when something needs them.
   - plotly():       loads js/vendor/plotly-site.min.js (scatter, bar, scattermap, choroplethmap) on first use
   - whenVisible():  run a render function once its element is near the viewport (and Plotly is ready).
                     Elements inside a closed fold (clipped to 0 height) wait until the fold is opened.
   - script()/css(): one-shot loaders for third-party files (e.g. Juxtapose)
   ============================================================ */
window.stae = window.stae || {};
stae.lazy = (() => {
    const once = {};
    function script(src) {
        if (!once[src]) once[src] = new Promise((res, rej) => {
            const s = document.createElement("script"); s.src = src; s.async = true;
            s.onload = () => res(); s.onerror = () => { delete once[src]; rej(new Error("Failed to load " + src)); };
            document.head.appendChild(s);
        });
        return once[src];
    }
    function css(href) {
        if (!once[href]) once[href] = new Promise(res => {
            const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; l.onload = l.onerror = () => res();
            document.head.appendChild(l);
        });
        return once[href];
    }
    const plotly = () => window.Plotly && window.Plotly.newPlot ? Promise.resolve(window.Plotly) : script("js/vendor/plotly-site.min.js").then(() => { if (window.stae && stae.applyPlotlyTheme) stae.applyPlotlyTheme(); return window.Plotly; });

    /** opts: { margin: "500px", preload: () => Promise (started as soon as the element is near; its value is passed to fn), plotly: true } */
    function whenVisible(el, fn, opts) {
        opts = opts || {};
        if (typeof el === "string") el = document.getElementById(el);
        if (!el) return Promise.resolve();
        return new Promise(res => {
            const run = async () => {
                try {
                    const pre = opts.preload ? opts.preload() : null;
                    if (opts.plotly !== false) await plotly();
                    res(await fn(pre ? await pre : undefined));
                } catch (e) { console.error(e); res(); }
            };
            if (!("IntersectionObserver" in window)) return run();
            const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); run(); } }, { rootMargin: opts.margin || "500px 0px" });
            io.observe(el);
        });
    }
    return { script, css, plotly, whenVisible };
})();
