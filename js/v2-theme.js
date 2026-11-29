/* ============================================================
   Night theme for Plotly: every chart and map picks up the dark palette unless it sets its own.
   ============================================================ */
(function () {
    /* Plotly is loaded on demand (js/v2-lazy.js), so this runs once it has arrived: stae.applyPlotlyTheme() */
    window.stae = window.stae || {};
    stae.applyPlotlyTheme = apply;
    apply();
    function apply() {
    if (!window.Plotly || Plotly.__nightThemed) return;
    Plotly.__nightThemed = true;
    const FONT = "Inter, 'Helvetica Neue', Arial, sans-serif";
    const template = {
        layout: {
            font: { family: FONT, color: "#c7cee3", size: 13 },
            title: { font: { family: "'Space Grotesk', Inter, sans-serif", color: "#eef1fb" } },
            paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
            colorway: ["#8ecbff", "#2ee6a6", "#ffb347", "#ff4d6d", "#b794f6", "#f6e05e"],
            xaxis: { gridcolor: "rgba(255,255,255,0.07)", linecolor: "rgba(255,255,255,0.2)", zerolinecolor: "rgba(255,255,255,0.25)", tickcolor: "rgba(255,255,255,0.2)" },
            yaxis: { gridcolor: "rgba(255,255,255,0.07)", linecolor: "rgba(255,255,255,0.2)", zerolinecolor: "rgba(255,255,255,0.25)", tickcolor: "rgba(255,255,255,0.2)" },
            legend: { font: { color: "#c7cee3" } },
            hoverlabel: { bgcolor: "#0c1224", bordercolor: "rgba(255,255,255,0.25)", font: { color: "#eef1fb", family: FONT } }
        }
    };
    stae.plotlyTemplate = template;
    const wrap = name => {
        const orig = Plotly[name];
        Plotly[name] = function (gd, data, layout, config) {
            layout = layout || {};
            if (!layout.template) layout.template = template;
            return orig.call(Plotly, gd, data, layout, config);
        };
    };
    wrap("newPlot"); wrap("react");
    }
})();
