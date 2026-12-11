/* ============================================================
   stae.nightscape — 3D "night scape" of the region (three.js, ES module).
   Governorates are extruded from their real outlines; where fine tiles exist (tables/hex) the light is drawn on a hex grid with
   level-of-detail instead (js/v2-hexlayer.js).
     Light mode:  height = light per 1,000 km2, colour = night-lights palette.
     Change mode: height = year-over-year change (rises above / sinks below the map), diverging colour.
     Since mode:  same, against the first year of the series (2020).
   A scrubber morphs the scene month by month; selecting a country flies the camera there.
   Data: tables/lights3d/regions.json (tools/build_lights3d.py). Static, CDN three.js, no build step.
   ============================================================ */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { HexLayer } from "./v2-hexlayer.js";

window.stae = window.stae || {};

const ORDER = ["syria", "lebanon", "yemen", "libya", "iran", "egypt", "iraq", "jordan", "sudan", "turkey", "saudi_arabia"];
const MAGMA = ["#2a1a5e", "#5b1a86", "#b73779", "#fc8961", "#fdf3c4"].map(c => new THREE.Color(c));
const UP = new THREE.Color("#22d3ff"), DOWN = new THREE.Color("#ff6a1f"), NEUTRAL = new THREE.Color("#3b4670");
const AMBER = new THREE.Color("#ffb347");
const cap = s => s.split("_").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = m => { const [y, mo] = m.split("-"); return `${MON[+mo - 1]} ${y}`; };
const clamp01 = x => Math.max(0, Math.min(1, x));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

function magma(t) {
    const x = clamp01(t) * (MAGMA.length - 1), i = Math.min(MAGMA.length - 2, Math.floor(x));
    return MAGMA[i].clone().lerp(MAGMA[i + 1], x - i);
}
function webglOK() {
    try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch (e) { return false; }
}
function labelSprite(text, scale) {
    const c = document.createElement("canvas"); c.width = 512; c.height = 128;
    const g = c.getContext("2d"); g.font = "600 50px 'Space Grotesk', Helvetica, Arial, sans-serif";
    g.fillStyle = "rgba(220,228,255,0.75)"; g.textAlign = "center"; g.textBaseline = "middle";
    g.letterSpacing = "6px"; g.fillText(text.toUpperCase(), 256, 64);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, depthTest: false }));
    sp.scale.set(scale, scale / 4, 1); sp.renderOrder = 10; return sp;
}
function glowTexture() {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,230,170,1)"); gr.addColorStop(0.35, "rgba(255,170,70,0.45)"); gr.addColorStop(1, "rgba(255,150,40,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

function mount(root, opts) {
    const data = opts.data, months = data.months, NM = months.length;
    const focus = opts.focus || null;                     // country key => single-country page
    root.classList.add("scape");
    if (!webglOK()) {
        root.classList.add("scape--fallback");
        root.insertAdjacentHTML("beforeend", '<div class="scape__fallback">3D view unavailable (WebGL is off). The charts and tables on this page show the same data.</div>');
        return null;
    }
    const stage = document.createElement("div"); stage.className = "scape__stage"; root.prepend(stage);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    stage.appendChild(renderer.domElement);
    renderer.domElement.setAttribute("role", "img");
    renderer.domElement.setAttribute("aria-label", "3D map of nighttime light by governorate; height shows light, a slider moves through 2020 to 2026");
    const tip = document.createElement("div"); tip.className = "scape__tip"; stage.appendChild(tip);

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x050813, 200, 520);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 1200);

    // ---------- projection ----------
    const lon0 = 36, lat0 = 27, cosl = Math.cos(lat0 * Math.PI / 180), K = 2.2;
    const P = (lon, lat) => [(lon - lon0) * cosl * K, (lat - lat0) * K];
    const small = () => (stage.clientWidth || window.innerWidth || 800) < 768;
    const lightH = () => small() ? (focus ? 3.4 : 8) : (focus ? 7 : 17);
    const changeH = () => small() ? (focus ? 3.4 : 6.5) : (focus ? 7 : 13);

    // ---------- stats for scales ----------
    const dens = [];
    const govs = [];
    for (const c of ORDER) {
        const cd = data.countries[c]; if (!cd) continue;
        for (const g of cd.govs) {
            g.c = c; g.d = g.v.map(v => v == null ? null : v / Math.max(g.area_km2, 50) * 1000);
            g.d.forEach(x => { if (x != null) dens.push(x); }); govs.push(g);
        }
    }
    dens.sort((a, b) => a - b);
    const d0 = dens[Math.floor(dens.length * 0.5)] || 1, dmax = dens[Math.floor(dens.length * 0.995)] || 1;
    const lNorm = d => clamp01(Math.log1p(d / d0) / Math.log1p(dmax / d0));
    const yoy = (g, m) => { if (m < 12) return null; const a = g.v[m - 12], b = g.v[m]; return a > 1e-6 && b != null ? b / a - 1 : null; };
    // months with no satellite data for a country (regions.json `gaps`): drawn as flat plates, never interpolated
    const GAPS = data.gaps || {}, isGap = (c, m) => !!(GAPS[c] && GAPS[c].includes(months[m]));
    const ratio = (s, m) => m >= 12 && s[m] != null && s[m - 12] ? s[m] / s[m - 12] - 1 : null;
    const cChange = y => y == null ? 0 : Math.sign(y) * clamp01(Math.log1p(Math.abs(y) / 0.1) / Math.log1p(10));
    const sums = {};
    for (const c of ORDER) if (data.countries[c]) sums[c] = months.map((_, i) => data.countries[c].govs.some(g => g.v[i] == null) ? null : data.countries[c].govs.reduce((s, g) => s + g.v[i], 0));
    sums.all = months.map((_, i) => ORDER.some(c => sums[c] && sums[c][i] == null) ? null : ORDER.reduce((s, c) => s + (sums[c] ? sums[c][i] : 0), 0));
    const firstChange = 12;
    // landing page: taps and hover work on whole countries; governorate / neighbourhood cards belong to the country pages (focus)
    const areaOf = {}; for (const c of ORDER) areaOf[c] = (data.countries[c] ? data.countries[c].govs : []).reduce((a, g) => a + Math.max(g.area_km2, 50), 0);
    const cBright = (c, m) => sums[c] && sums[c][m] != null && areaOf[c] ? sums[c][m] / areaOf[c] * 1000 : null;
    const cSince = (c, m) => { const s = sums[c]; if (!s || s[m] == null) return null; const b = s.slice(0, 12).filter(v => v != null); return b.length === 12 && b.reduce((x, y) => x + y, 0) > 1e-6 ? s[m] / (b.reduce((x, y) => x + y, 0) / 12) - 1 : null; };

    // ---------- ground ----------
    const grid = new THREE.GridHelper(260, 52, 0x1a2745, 0x101a31); grid.position.y = -0.04; scene.add(grid);
    const starGeo = new THREE.BufferGeometry(), N = 1400, sp = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
        const u = Math.random(), v = Math.random() * 0.5, th = 2 * Math.PI * u, ph = Math.acos(1 - v);
        const r = 520; sp.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) * 0.9 + 20, r * Math.sin(ph) * Math.sin(th)], i * 3);
    }
    starGeo.setAttribute("position", new THREE.BufferAttribute(sp, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xbcd0ff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.55, fog: false }));
    scene.add(stars);

    // ---------- governorate prisms ----------
    const pickables = [], byCountry = {};
    function makeGeom(poly) {
        const ring = r => r.map(([lo, la]) => { const [x, y] = P(lo, la); return new THREE.Vector2(x, y); });
        const outer = ring(poly[0]);
        const sh = new THREE.Shape(outer);
        for (let i = 1; i < poly.length; i++) sh.holes.push(new THREE.Path(ring(poly[i])));
        const eg = new THREE.ExtrudeGeometry(sh, { depth: 1, bevelEnabled: false });
        eg.rotateX(-Math.PI / 2);
        const pos = eg.attributes.position, col = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); const c = 0.28 + 0.72 * y; col.set([c, c, c], i * 3); }
        eg.setAttribute("color", new THREE.BufferAttribute(col, 3));
        return { eg, outer };
    }
    for (const g of govs) {
        const grp = new THREE.Group(), edges = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({ vertexColors: true, color: MAGMA[0], side: THREE.DoubleSide, fog: true });
        for (const poly of g.polys) {
            const { eg, outer } = makeGeom(poly);
            const m = new THREE.Mesh(eg, mat); m.userData.gov = g; grp.add(m); pickables.push(m);
            const pts = outer.map(v => new THREE.Vector3(v.x, 1, -v.y));
            edges.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xcfe0ff, transparent: true, opacity: 0.28, fog: true })));
        }
        grp.scale.y = 0.05; edges.scale.y = 0.05;
        scene.add(grp); scene.add(edges);
        g.o = { grp, edges, mat, cur: 0.05, tgt: 0.05, col: MAGMA[0].clone(), tcol: MAGMA[0].clone() };
        (byCountry[g.c] = byCountry[g.c] || []).push(g);
    }

    // ---------- country labels (region mode) ----------
    const labels = {};
    if (!focus) for (const c of ORDER) {
        const gs = byCountry[c]; if (!gs) continue;
        const cx = gs.reduce((s, g) => s + g.lon, 0) / gs.length, cy = gs.reduce((s, g) => s + g.lat, 0) / gs.length;
        const off = { lebanon: [-4.5, -1.5], syria: [2, 2.2], egypt: [0, -1.5], jordan: [0.5, -1.2], iraq: [0.5, 0.8] }[c] || [0, 0];
        const [x, y] = P(cx, cy); const s = labelSprite(cap(c), c === "lebanon" || c === "jordan" ? 20 : 28); s.position.set(x + off[0], 0.3, -y - off[1]); scene.add(s); labels[c] = s;
    }

    // ---------- industrial areas layer ----------
    const zoneObjs = []; let zoneGroup = null;
    if (opts.zones && opts.zones.length) {
        zoneGroup = new THREE.Group(); scene.add(zoneGroup);
        const tex = glowTexture(), maxRad = Math.max(...opts.zones.map(z => z.rad_px_y1 || 0)) || 1;
        for (const z of opts.zones) {
            if (focus && z.country !== focus) continue;
            const [x, y] = P(z.lon, z.lat), h = 1.5 + 8 * Math.pow((z.rad_px_y1 || 0) / maxRad, 0.55);
            const cg = new THREE.CylinderGeometry(0.28, 0.4, h, 8); cg.translate(0, h / 2, 0);
            const m = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0.95 }));
            m.position.set(x, 0, -y); m.userData.zone = z; zoneGroup.add(m); pickables.push(m);
            const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
            s.scale.set(5, 5, 1); s.position.set(x, h, -y); zoneGroup.add(s); zoneObjs.push({ m, s });
        }
        zoneGroup.visible = false;
    }

    // ---------- camera / controls ----------
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.485; controls.minDistance = 0.8; controls.maxDistance = 380;
    controls.enablePan = false; controls.autoRotateSpeed = 0.45;
    controls.touches = { ONE: -1, TWO: THREE.TOUCH.DOLLY_ROTATE };      // overridden by explore mode below (touch screens)
    controls.screenSpacePanning = false;                                   // two-finger pan slides along the ground
    renderer.domElement.style.touchAction = "pan-y";                       // OrbitControls forces "none", which trapped the page under the 3D view
    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    controls.autoRotate = false;        // the default view is top-down, north up: a slow spin would turn the map in its own plane
    // default view: looking straight down, north up (a ~4 degree lean keeps the tallest columns readable); drag to tilt
    const TOP = new THREE.Vector3(0, 1, 0.07).normalize();
    function bboxOf(cs) {
        let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
        for (const k of cs) for (const g of byCountry[k] || []) for (const poly of g.polys) for (const [lo, la] of poly[0]) {
            const [x, y] = P(lo, la); a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, -y); d = Math.max(d, -y);
        }
        return { cx: (a + b) / 2, cz: (c + d) / 2, r: Math.max(8, Math.hypot(b - a, d - c) / 2) };
    }
    function viewFor(cs) {
        const bb = bboxOf(cs), aspect = camera.aspect || 1.6, mobile = small();
        const fitV = bb.r / Math.tan(camera.fov * Math.PI / 360), fitH = bb.r / (Math.tan(camera.fov * Math.PI / 360) * aspect);
        const kV = mobile ? (cs.length === 1 ? 1.12 : 1.05) : (focus ? 1.1 : 0.78);
        const kH = mobile ? (cs.length === 1 ? 1.08 : 1.0) : (cs.length === 1 ? (aspect < 1 ? 1.1 : focus ? 1.12 : 0.9) : (aspect < 1 ? 0.95 : 0.7));
        return { target: new THREE.Vector3(bb.cx, mobile ? 1.1 : 2, bb.cz), dist: Math.min(380, Math.max(cs.length === 1 ? (mobile ? 16 : 18) : 40, Math.max(fitV * kV, fitH * kH))) };
    }
    let tween = null, selectedCountry = focus, selectedGov = null, hover = null, hoverC = null;
    function flyTo(cs, instant) {
        const v = viewFor(cs), mobile = small();
        const dir = TOP.clone();
        const toPos = v.target.clone().add(dir.multiplyScalar(v.dist));
        if (instant) { camera.position.copy(toPos); controls.target.copy(v.target); controls.update(); return; }
        tween = { t0: performance.now(), dur: 1400, fp: camera.position.clone(), ft: controls.target.clone(), tp: toPos, tt: v.target };
        controls.autoRotate = false;
    }

    // ---------- state ----------
    let month = NM - 1, mode = "light", dirty = true, visible = true, disposed = false, raf = 0, interacted = false;
    const initialMonth = opts.month != null ? opts.month : NM - 1;

    const PLATE = new THREE.Color("#101830");
    // a country that is not selected goes to a muted grey (same lightness as its colour, so strong spots still read as brighter grey)
    const greyOf = c => { const l = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b, v = 0.05 + 0.4 * l; return new THREE.Color(v * 0.93, v * 0.96, v); };
    const dimmedC = c => !focus && !!selectedCountry && c !== selectedCountry;
    const usesHex = c => detail === "fine" && hexReady.has(c) && hexCovers(c);
    function hexCovers(c) {
        if (isGap(c, Math.round(month))) return false;
        const label = months[Math.round(month)], mi = hex.countries[c] ? hex.countries[c].mi[label] : null;
        return mi != null && (mode === "light" || mode === "since" || mi >= 12);
    }
    const cChangeCap = (y, cap) => y == null ? 0 : Math.sign(y) * clamp01(Math.log1p(Math.abs(y) / 0.1) / Math.log1p(cap / 0.1));
    function targets() {
        const m = Math.round(month); setTimeout(updateNote, 0);
        for (const g of govs) {
            const o = g.o;
            if (isGap(g.c, m)) { o.tgt = 0.05; o.tcol = PLATE.clone().lerp(NEUTRAL, 0.35); continue; }
            if (usesHex(g.c)) { o.tgt = 0.05; o.tcol = PLATE.clone(); continue; }
            const dim = !focus && selectedCountry && g.c !== selectedCountry;
            if (mode === "light") {
                const t = lNorm(g.d[m]); o.tgt = 0.4 + lightH() * t; o.tcol = magma(0.06 + 0.94 * Math.pow(t, 0.9));
            } else {
                let y, cc;
                if (mode === "change") { y = yoy(g, m); cc = cChange(y); }
                else { g.base = g.base != null ? g.base : g.v.slice(0, 12).reduce((a, b) => a + b, 0) / 12; y = g.base > 1e-6 ? g.v[m] / g.base - 1 : null; cc = cChangeCap(y, 4); }
                cc *= clamp01(Math.log1p(g.d[m] / d0) / Math.log1p(2)); o.tgt = Math.abs(cc) * changeH() || 0.05;      // height = size of the change (up for both signs)
                const k = Math.pow(Math.abs(cc), 0.7); o.tcol = NEUTRAL.clone().lerp(cc >= 0 ? UP : DOWN, y == null ? 0 : 0.3 + 0.7 * k).lerp(new THREE.Color(1, 1, 1), 0.22 * k * k);
            }
            if (dim) { o.tgt = o.tgt > 0 ? o.tgt * 0.2 + 0.05 : o.tgt * 0.2; o.tcol = greyOf(o.tcol).lerp(PLATE, 0.2); }
        }
        hexTargets(); dirty = true; updateHUD();
    }
    function visibleCountries() { return focus ? [focus] : ORDER; }
    function applyFocusVisibility() {
        for (const c of ORDER) for (const g of byCountry[c] || []) {
            const vis = !focus || c === focus; g.o.grp.visible = vis; g.o.edges.visible = vis;
        }
        for (const z of zoneObjs) { const vis = !focus || z.m.userData.zone.country === focus; z.m.visible = vis; z.s.visible = vis; }
    }
    applyFocusVisibility();

    // ---------- fine (hex) layer + level of detail ----------
    const hex = new HexLayer(THREE, scene, { base: opts.base || "" });
    const hexReady = new Set(); let detail = opts.detail || "fine", forcedRes = opts.res || 0, wantLabels = false;
    const hexRes = {};                                  // country -> level currently wanted (5 | 6 | 7)
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 6 }, (_, k) => new THREE.Vector3(Math.sin(k * Math.PI / 3), 0, Math.cos(k * Math.PI / 3)))),
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthTest: false }));
    ring.visible = false; ring.renderOrder = 8; scene.add(ring);
    let hoverHex = null, selectedHex = null;
    const SC = 2.2 / 111;
    function placeRing(h) {
        if (!h) { ring.visible = false; return; }
        const t = h.tile, i = h.i; ring.visible = true; ring.scale.setScalar(t.R * SC);
        ring.position.set(t.pos[2 * i], Math.max(0.02, hex.height(t, i)), t.pos[2 * i + 1]);
    }
    const hexCfg = () => opts.hexCountries || (focus ? [focus] : ORDER);      // a country page only draws its own country
    function wantRes(c) {
        if (forcedRes) return forcedRes;
        const bb = bboxOf([c]), d = camera.position.distanceTo(controls.target), cur = hexRes[c] || 5;
        const near = Math.hypot(controls.target.x - bb.cx, controls.target.z - bb.cz) < bb.r * 1.15 + d * 0.3;
        if (!near) return 5;
        let r = cur;
        const lowPower = (stage.clientWidth || 800) < 600 && !focus;       // phones: coarsest level for the region view
        if (cur === 5 && (d < 105 || !lowPower)) r = 6; else if (cur >= 6 && d > 125 && lowPower) r = 5;
        if (r === 6 && d < 9) r = 7; else if (r === 7 && d > 12) r = 6;
        const have = hex.countries[c] ? hex.countries[c].meta.levels.map(l => l.res) : [5, 6, 7];   // a country may ship fewer levels
        while (r > 5 && !have.includes(r)) r--;
        return r;
    }
    function activate(c, res) {
        const m = Math.round(month), tile = hex.meshes[c + ":" + res]; if (!tile) return;
        for (const k in hex.meshes) { const t = hex.meshes[k]; if (t.c === c && t !== tile) t.growTo = 0; }
        hex.setTarget(tile, mode, months[m], true);
        tile.mesh.visible = true; tile.growTo = !focus && selectedCountry && c !== selectedCountry ? 0.2 : 1; tile.mat.uniforms.uGrow.value = tile.grow; dirty = true;
        hexRes[c] = res; updateNote();
    }
    let lodAt = 0;
    function lodTick(now) {
        if (now - lodAt < 220) return; lodAt = now;
        for (const c of hexReady) {
            const show = detail === "fine" && hexCovers(c) && (!focus || c === focus);
            if (!show) { for (const k in hex.meshes) { const t = hex.meshes[k]; if (t.c === c) t.growTo = 0; } continue; }
            if (hexRes[c] === undefined) hexRes[c] = 5;
            const res = wantRes(c), gt = !focus && selectedCountry && c !== selectedCountry ? 0.2 : 1;
            const tile = hex.meshes[c + ":" + res];
            if (tile && tile.growTo === gt) continue;
            if (tile && tile.growTo > 0 && tile.mesh.visible) { tile.growTo = gt; continue; }
            if (tile) { activate(c, res); continue; }
            // show the coarse level first (small file) while the finer one downloads
            if (res > 5 && !hex.meshes[c + ":5"] && !hex.meshes[c + ":" + res]) hex.ensure(c, 5).then(t5 => { const w = hex.meshes[c + ":" + wantRes(c)]; if (t5 && !(w && w.mesh.visible && w.growTo > 0)) activate(c, 5); });
            hex.ensure(c, res).then(t => { if (t && wantRes(c) === res) activate(c, res); else if (t) dirty = true; });
        }
    }
    function hexTargets() {
        const m = Math.round(month);
        for (const k in hex.meshes) { const t = hex.meshes[k]; if (t.growTo > 0 || t.grow > 0) hex.setTarget(t, mode, months[m], false); }
        if (selectedHex) updateHexInfo();
    }
    function setDetail(d) {
        detail = d; hud.querySelectorAll("[data-detail]").forEach(b => b.classList.toggle("active", b.dataset.detail === d));
        hud.querySelectorAll("[data-hexonly]").forEach(e => { e.hidden = !(hexReady.size && d === "fine"); });
        targets(); lodAt = 0; if (d !== "fine") { selectedHex = null; hoverHex = null; placeRing(null); } dirty = true; updateNote();
    }
    hex.init(hexCfg()).then(list => {
        list.forEach(c => hexReady.add(c)); if (!hexReady.size) return;
        hud.querySelectorAll("[data-hexpresent]").forEach(e => { e.hidden = false; });
        setDetail(detail); const f = focus && hexReady.has(focus) ? focus : null;
        updatePlaces(); updateNote();
    });

    // ---------- HUD ----------
    const hud = document.createElement("div"); hud.className = "scape__hud";
    hud.innerHTML = `
        <div class="scape__top">
            <div class="seg" role="group" aria-label="What to show">
                <button data-view="light" class="active">Brightness</button><button data-view="change">Change</button>
            </div>
            <div class="seg seg--sm" role="group" aria-label="Compare with" data-baseline hidden>
                <button data-base="change" class="active">vs last year</button><button data-base="since">vs 2020</button>
            </div>
            <div class="scape__menu">
                <button class="scape__gear" aria-label="Layers" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M2 4h12v1.5H2zm0 3.25h12v1.5H2zm0 3.25h12V12H2z"/></svg><span class="gear-l"> Layers</span></button>
                <div class="scape__pop" hidden role="menu">
                    ${zoneGroup ? '<label><input type="checkbox" data-zones> <span class="sw"></span> Industrial areas</label>' : ""}
                    <label><input type="checkbox" data-labels> Region names</label>
                    <label data-hexpresent hidden><input type="checkbox" data-flares> <span class="sw sw--red"></span> Highlight gas flares</label>
                    <div class="scape__pop-group" data-hexpresent hidden><span>Detail</span>
                        <button data-detail="fine" class="active">Neighbourhood (~3 km)</button><button data-detail="gov">By governorate</button></div>
                    <p class="scape__pop-note" data-detailnote></p>
                </div>
            </div>
        </div>
        <div class="scape__places" hidden role="group" aria-label="Close-ups"><span>Zoom to</span>${[["damascus", "syria", "Damascus"], ["aleppo", "syria", "Aleppo"], ["beirut", "lebanon", "Beirut"], ["amman", "jordan", "Amman"], ["baghdad", "iraq", "Baghdad"], ["basra", "iraq", "Basra"], ["cairo", "egypt", "Cairo"], ["alexandria", "egypt", "Alexandria"], ["khartoum", "sudan", "Khartoum"], ["tripoli", "libya", "Tripoli"], ["benghazi", "libya", "Benghazi"], ["sanaa", "yemen", "Sana'a"], ["aden", "yemen", "Aden"], ["tehran", "iran", "Tehran"], ["mashhad", "iran", "Mashhad"], ["istanbul", "turkey", "Istanbul"], ["ankara", "turkey", "Ankara"], ["riyadh", "saudi_arabia", "Riyadh"], ["jeddah", "saudi_arabia", "Jeddah"], ["dammam", "saudi_arabia", "Dammam"]].map(([k, c, n]) => `<button data-place="${k}" data-country="${c}">${n}</button>`).join("")}</div>
        <div class="scape__note" hidden></div>
        ${focus ? "" : `<div class="scape__chips" role="group" aria-label="Fly to"><button data-fly="" class="active">Whole region</button>${ORDER.map(c => `<button data-fly="${c}">${cap(c)}</button>`).join("")}</div>`}
        <div class="scape__info" hidden></div>
        <div class="scape__legend"></div>
        <div class="scape__bottom">
            <button class="scape__play" aria-label="Play">&#9654;</button>
            <div class="scape__scrub">
                <div class="scape__date"><b></b><span></span></div>
                <input type="range" min="0" max="${NM - 1}" step="1" value="${NM - 1}" aria-label="Month">
                <div class="scape__ticks"></div>
            </div>
        </div>`;
    root.appendChild(hud);
    const $h = s => hud.querySelector(s);

    // ---------- touch: scroll the page by default, "Explore 3D" turns on one-finger rotate / pinch zoom / two-finger pan ----------
    // A full-width 3D view that grabs every touch would trap the page; one that grabs none cannot be navigated. So on touch screens
    // the view starts in scroll mode and a button switches it to explore mode (and back). Mouse input is not affected.
    const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    let engaged = false, exploreBtn = null, exploreHint = null;
    const panBox = bboxOf(ORDER);
    function setEngaged(on) {
        engaged = on; root.classList.toggle("scape--engaged", on);
        controls.touches = on ? { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN } : { ONE: -1, TWO: THREE.TOUCH.DOLLY_ROTATE };
        controls.enablePan = on; controls.rotateSpeed = on ? 0.8 : 1; renderer.domElement.style.touchAction = on ? "none" : "pan-y";
        if (on) { interacted = true; controls.autoRotate = false; tween = null; }
        if (exploreBtn) {
            exploreBtn.setAttribute("aria-pressed", on); exploreBtn.querySelector("b").textContent = on ? "Done" : "Explore 3D";
            clearTimeout(setEngaged.t); exploreHint.hidden = !on; exploreHint.classList.remove("gone");
            if (on) setEngaged.t = setTimeout(() => exploreHint.classList.add("gone"), 2200);      // tiny how-to line, gone after a moment
        }
        dirty = true;
    }
    if (coarse) {
        exploreBtn = document.createElement("button"); exploreBtn.type = "button"; exploreBtn.className = "scape__explore"; exploreBtn.setAttribute("aria-pressed", "false");
        exploreBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2a1.6 1.6 0 0 1 1.6 1.6V11l1.3-.4a1.5 1.5 0 0 1 1.8.9l.2.5 1-.2a1.5 1.5 0 0 1 1.7 1.1l.6 2.4c.6 2.7-.3 5.2-2.4 6.6H11.6c-1.2-1-2.5-2.7-3.6-4.6l-1.6-2.8a1.4 1.4 0 0 1 2.3-1.5l1.3 1.3V3.6A1.6 1.6 0 0 1 12 2z"/></svg><b>Explore 3D</b>';
        exploreHint = document.createElement("div"); exploreHint.className = "scape__explore-hint"; exploreHint.textContent = "drag to tilt \u00b7 pinch to zoom \u00b7 2 fingers to pan"; exploreHint.hidden = true;
        exploreBtn.addEventListener("click", () => setEngaged(!engaged));
        stage.appendChild(exploreBtn); stage.appendChild(exploreHint);      // bottom-right corner of the 3D area: clear of the toolbar (which grows in Change mode), legend and chips
        // leave explore mode when the view scrolls away, so the page is never left in a mode the user cannot see
        new IntersectionObserver(es => { if (!es[0].isIntersecting && engaged) setEngaged(false); }, { threshold: 0 }).observe(root);
    }
    controls.addEventListener("change", () => {          // keep two-finger panning inside the map
        if (!engaged) return; const t = controls.target, m = panBox.r * 0.9;
        const dx = Math.max(panBox.cx - m, Math.min(panBox.cx + m, t.x)) - t.x, dz = Math.max(panBox.cz - m, Math.min(panBox.cz + m, t.z)) - t.z;
        if (dx || dz) { t.x += dx; t.z += dz; camera.position.x += dx; camera.position.z += dz; }
    });
    const range = $h("input[type=range]"), playBtn = $h(".scape__play"), info = $h(".scape__info"), legend = $h(".scape__legend");
    const ticks = $h(".scape__ticks");
    // The track runs from range.min to range.max (Change / since views start at month 12), and the thumb centre travels 9px in from each end
    // (half the 18px thumb). Fill and year ticks use the same mapping, so they always meet the thumb exactly.
    const thumbPos = i => `calc(9px + ${Math.max(0, Math.min(1, (i - +range.min) / ((NM - 1 - +range.min) || 1)))} * (100% - 18px))`;
    function updateTicks() {
        ticks.innerHTML = ""; const min = +range.min, yrs = months.map((m, i) => [m, i]).filter(([m, i]) => m.endsWith("-01") && i >= min);
        yrs.forEach(([m, i]) => { const t = document.createElement("i"); t.style.left = thumbPos(i); t.textContent = m.slice(0, 4); ticks.appendChild(t); });
    }

    function setLegend() {
        const tag = '';
        legend.innerHTML = mode === "light"
            ? '<span class="lg-bar"><span>dim</span><i class="grad grad--magma"></i><span>bright</span></span><em>Taller = brighter. ' + tag + '</em>'
            : '<span class="lg-bar"><span class="lg-dn">dimmer</span><i class="grad grad--div"></i><span class="lg-up">brighter</span></span><em>Height = size of the change. <b class="lg-up">Blue</b> = brighter, <b class="lg-dn">orange</b> = dimmer than ' + (mode === "since" ? "in 2020" : "a year ago") + '. ' + tag + '</em>';
    }
    function pct(v) { return v == null ? "n/a" : `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(0)}%`; }
    function spark(canvas, series, m) {
        const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height; g.clearRect(0, 0, w, h);
        const okv = series.filter(v => v != null), mx = Math.max(...okv), mn = Math.min(...okv), sx = i => i / (series.length - 1) * (w - 4) + 2, sy = v => h - 4 - (v - mn) / ((mx - mn) || 1) * (h - 8);
        g.strokeStyle = "rgba(255,255,255,0.15)"; g.beginPath(); g.moveTo(0, h - 1); g.lineTo(w, h - 1); g.stroke();
        g.strokeStyle = "#8ecbff"; g.lineWidth = 1.6; g.beginPath(); let pen = false; series.forEach((v, i) => { if (v == null) { pen = false; return; } pen ? g.lineTo(sx(i), sy(v)) : g.moveTo(sx(i), sy(v)); pen = true; }); g.stroke();
        if (series[m] != null) { g.fillStyle = "#fff"; g.beginPath(); g.arc(sx(m), sy(series[m]), 3.2, 0, 7); g.fill(); }
    }
    function updatePlaces() {
        const box = $h(".scape__places"), c = focus || selectedCountry; let any = false;
        box.querySelectorAll("[data-place]").forEach(b => { b.hidden = !(hexReady.has(b.dataset.country) && b.dataset.country === c); any = any || !b.hidden; });
        box.hidden = !any;
    }
    // info card: a close button, tap-empty / tap-same-again / Escape dismiss it; phones dock it at the bottom of the 3D area and do not open it for a chip selection
    let infoDismissed = false, cardCountry = null;       // cardCountry: the country whose card a map tap opened (phones do not open it for a chip)
    const compactUI = () => !!(window.matchMedia && window.matchMedia("(max-width: 768px)").matches);
    const CLOSE_X = '<button type="button" class="scape__info-x" aria-label="Close">&times;</button>';
    function infoOpen() { return !info.hidden; }
    function dismissInfo() {
        infoDismissed = true; cardCountry = null; selectedGov = null; selectedHex = null; hover = null; hoverHex = null; hoverC = null; placeRing(null); tip.style.opacity = 0;
        updateHUD(); dirty = true;           // the selected country (focus, greying, its chip) is kept: closing the card is not "zoom out"
    }
    function updateHUD() {
        updatePlaces();
        const m = Math.round(month);
        $h(".scape__date b").textContent = monthLabel(months[m]);
        $h(".scape__date span").textContent = mode === "change" ? (m >= 12 ? `vs ${monthLabel(months[m - 12])}` : "needs 12 months of history") : mode === "since" ? "vs the 2020 average" : "3-month average";
        range.value = m;
        range.style.setProperty("--p", thumbPos(m));
        // info panel
        if (infoDismissed) { info.hidden = true; return; }
        if (selectedHex) { updateHexInfo(); return; }
        let html = "", series = null, link = "";
        if (selectedGov) {
            const g = selectedGov, y = yoy(g, m);
            html = `${CLOSE_X}<h4>${g.name}</h4><p>${cap(g.c)}</p><div class="kv"><span title="Light per 1,000 km²">Brightness</span><b>${g.d[m] == null ? "no data" : Math.round(g.d[m]).toLocaleString()}</b></div><div class="kv"><span>vs a year ago</span><b class="${y == null ? "" : y >= 0 ? "up" : "down"}">${pct(y)}</b></div>`;
            series = g.v; link = opts.linkFor ? opts.linkFor(g.c) : "";
        } else if (selectedCountry && !(focus && selectedCountry === focus) && (!compactUI() || cardCountry === selectedCountry)) {   // on a country page the headline above already says this
            const s = sums[selectedCountry], y = ratio(s, m), b = cBright(selectedCountry, m);
            html = `${CLOSE_X}<h4>${cap(selectedCountry)}</h4><p>Whole country</p><div class="kv"><span title="Light per 1,000 km²">Brightness</span><b>${b == null ? "no data" : Math.round(b).toLocaleString()}</b></div><div class="kv"><span>vs a year ago</span><b class="${y == null ? "" : y >= 0 ? "up" : "down"}">${pct(y)}</b></div>`;
            series = s; link = opts.linkFor && !focus ? opts.linkFor(selectedCountry) : "";
        }
        if (html) {
            info.hidden = false;
            info.innerHTML = html + '<canvas width="240" height="54"></canvas>' + (link ? `<a class="scape__open" href="${link}">Open ${cap(selectedGov ? selectedGov.c : selectedCountry)} deep dive &rarr;</a>` : "");
            spark(info.querySelector("canvas"), series, m);
        } else info.hidden = true;
    }
    const fineOn = () => detail === "fine" && hexReady.size > 0;
    const KM = { 5: "8.5", 6: "3.2", 7: "1.2" };
    function updateNote() {
        const el = $h(".scape__note"), dn = $h("[data-detailnote]"); if (!el) return;
        setLegend();
        if (!hexReady.size) {
            const gl0 = visibleCountries().filter(c => isGap(c, Math.round(month)));
            el.hidden = !gl0.length; if (gl0.length) el.innerHTML = `No published data for ${gl0.map(cap).join(", ")} in ${monthLabel(months[Math.round(month)])}; left blank (see the country notes).`;
            if (dn) dn.textContent = ""; return;
        }
        const list = [...hexReady], cov = hex.coverage(list[0]), fm = x => monthLabel(x);
        const others = [...ORDER].filter(k => !hexReady.has(k) && !(focus && k !== focus));
        const cv = list.some(k => hexCovers(k));
        if (dn) dn.textContent = `Neighbourhood detail: ~3 km cells (~1 km zoomed in), ${fm(cov[0])} – ${fm(cov[1])}.` + (others.length ? ` ${others.map(cap).join(", ")}: shown by governorate.` : "");
        const gl = visibleCountries().filter(c => isGap(c, Math.round(month)));
        el.hidden = !(gl.length || (fineOn() && !cv));
        el.innerHTML = gl.length ? `No published data for ${gl.map(cap).join(", ")} in ${fm(months[Math.round(month)])}; left blank (see the country notes).`
            : `Neighbourhood detail: ${fm(cov[0])} – ${fm(cov[1])}. Other months show governorates.`;
    }
    const distCache = {}, distData = {};       // promise per country / loaded district table (null = none)
    function loadDistricts(c) {
        const hm = hex.countries[c]; if (hm && hm.meta && !hm.meta.districts) { distData[c] = null; return Promise.resolve(null); }
        if (!distCache[c]) distCache[c] = (window.stae && stae.data && (stae.data.API_BASE_URL || "") === (opts.base || "") ? stae.data.fetchJSON(`tables/${c}/districts.json`) : fetch(`${opts.base || ""}tables/${c}/districts.json`).then(r => r.json())).catch(() => null)
            .then(d => { distData[c] = d; if (selectedHex) updateHUD(); return d; });
        return distCache[c];
    }
    function updateHexInfo() {
        const h = selectedHex; if (!h) return;
        const ci = hex.cellInfo(h.tile, h.i), m = Math.round(month);
        let dname = "";
        if (ci.country in distData) { const dj = distData[ci.country], d = dj && dj.districts[ci.district]; if (d) dname = `${d.name}${d.adm1 ? ", " + d.adm1 : ""}`; }
        else loadDistricts(ci.country);
        const mi = ci.mi, yo = ci.yoy, sn = ci.since, f1 = v => v == null ? "n/a" : v < 10 ? v.toFixed(2) : v.toFixed(1);
        info.hidden = false;
        info.innerHTML = `${CLOSE_X}<h4>${dname || "This area"}</h4><p>${cap(ci.country)} · about ${Math.round(ci.R * 1.5)} km across</p>
            <div class="kv"><span title="Average radiance, nW/cm²/sr">Brightness</span><b>${f1(ci.v)}</b></div>
            <div class="kv"><span>vs a year ago</span><b class="${yo == null ? "" : yo >= 0 ? "up" : "down"}">${pct(yo)}</b></div>
            <div class="kv"><span>${ci.baselineLabel}</span><b class="${sn == null ? "" : sn >= 0 ? "up" : "down"}">${pct(sn)}</b></div>
            ${ci.pop ? `<div class="kv"><span title="GHS-POP estimate">People living here</span><b>${ci.pop.toLocaleString()}</b></div>` : ""}
            ${ci.flarePct ? `<div class="kv"><span>Gas-flare area left out</span><b>${ci.flarePct}%</b></div>` : ""}
            <canvas width="240" height="54"></canvas>${!ci.exact ? '<p style="margin:6px 0 0">No detail for this month; showing the closest.</p>' : ""}
            ${!focus ? `<a class="scape__open" href="${opts.linkFor ? opts.linkFor(ci.country) : "#"}">Open ${cap(ci.country)} deep dive &rarr;</a>` : ""}`;
        spark(info.querySelector("canvas"), ci.series, mi);
    }
    function setMode(mm) {
        mode = mm;
        if (mm !== "light") lastBase = mm;
        hud.querySelectorAll("[data-view]").forEach(b => b.classList.toggle("active", (b.dataset.view === "light") === (mm === "light")));
        hud.querySelectorAll("[data-base]").forEach(b => b.classList.toggle("active", b.dataset.base === mm));
        const bs = $h("[data-baseline]"); if (bs) bs.hidden = mm === "light";
        if (mm === "change" && month < firstChange) month = firstChange;
        range.min = mm === "change" ? firstChange : 0; updateTicks();
        setLegend(); targets(); updateNote();
    }
    function setMonth(i) { month = Math.max(+range.min, Math.min(NM - 1, i)); targets(); }
    function stopPlay() { playing = false; playBtn.innerHTML = "&#9654;"; }
    let playing = false, lastStep = 0;
    function play() {
        if (playing) return stopPlay();
        if (month >= NM - 1) month = +range.min;
        playing = true; playBtn.innerHTML = "&#10074;&#10074;"; lastStep = 0; controls.autoRotate = false;
    }
    let lastBase = "change";
    hud.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => setMode(b.dataset.view === "light" ? "light" : lastBase)));
    hud.querySelectorAll("[data-base]").forEach(b => b.addEventListener("click", () => setMode(b.dataset.base)));
    // Layers popover
    const gear = $h(".scape__gear"), pop = $h(".scape__pop");
    gear.addEventListener("click", ev => { ev.stopPropagation(); pop.hidden = !pop.hidden; gear.setAttribute("aria-expanded", String(!pop.hidden)); });
    document.addEventListener("click", ev => { if (!pop.hidden && !ev.target.closest(".scape__menu")) { pop.hidden = true; gear.setAttribute("aria-expanded", "false"); } });
    hud.addEventListener("keydown", ev => { if (ev.key === "Escape" && !pop.hidden) { pop.hidden = true; gear.focus(); } });
    range.addEventListener("input", () => { stopPlay(); setMonth(+range.value); });
    playBtn.addEventListener("click", play);
    const zchk = $h("[data-zones]");
    if (zchk) zchk.addEventListener("change", () => { zoneGroup.visible = zchk.checked; dirty = true; });
    function selectCountry(c) {
        selectedCountry = c || focus; selectedGov = null; selectedHex = null; infoDismissed = false; cardCountry = null; placeRing(null); setTimeout(updateGovLabels, 0);
        if (root.parentElement) root.parentElement.classList.toggle('is-focused', !!c);
        hud.querySelectorAll("[data-fly]").forEach(b => b.classList.toggle("active", b.dataset.fly === (c || "")));
        flyTo(c ? [c] : ORDER); targets(); lodAt = 0; updatePlaces();
        for (const k in labels) { labels[k].visible = !c || k !== c; labels[k].material.opacity = c ? 0.45 : 1; }       // other countries' names recede with their lights
    }
    hud.querySelectorAll("[data-fly]").forEach(b => b.addEventListener("click", () => { interacted = true; selectCountry(b.dataset.fly); }));

    // ---------- close-ups and governorate names ----------
    const PLACES = { damascus: [36.292, 33.513, "syria", 2.1], aleppo: [37.16, 36.2, "syria", 2.3], beirut: [35.502, 33.894, "lebanon", 1.8],
        amman: [35.93, 31.95, "jordan", 2.2], baghdad: [44.37, 33.31, "iraq", 2.6], basra: [47.78, 30.51, "iraq", 2.3], cairo: [31.24, 30.05, "egypt", 2.8],
        alexandria: [29.92, 31.2, "egypt", 2.3], khartoum: [32.53, 15.58, "sudan", 2.6], tripoli: [13.19, 32.88, "libya", 2.2], benghazi: [20.07, 32.11, "libya", 2.0],
        sanaa: [44.21, 15.36, "yemen", 2.0], aden: [45.03, 12.8, "yemen", 2.0], tehran: [51.39, 35.69, "iran", 2.8], mashhad: [59.6, 36.3, "iran", 2.3],
        istanbul: [28.98, 41.04, "turkey", 2.8], ankara: [32.85, 39.93, "turkey", 2.4], riyadh: [46.72, 24.71, "saudi_arabia", 2.8], jeddah: [39.19, 21.54, "saudi_arabia", 2.5], dammam: [50.1, 26.4, "saudi_arabia", 2.4] };
    function flyToPlace(k) {
        const pl = PLACES[k]; if (!pl) return;
        selectedCountry = pl[2]; selectedGov = null; selectedHex = null; infoDismissed = false; cardCountry = null; placeRing(null); targets();
        if (root.parentElement) root.parentElement.classList.add('is-focused');
        const [x, y] = P(pl[0], pl[1]), target = new THREE.Vector3(x, 0.15, -y), dir = TOP.clone();
        tween = { t0: performance.now(), dur: 2000, fp: camera.position.clone(), ft: controls.target.clone(), tp: target.clone().add(dir.multiplyScalar(pl[3])), tt: target };
        controls.autoRotate = false; interacted = true; updateHUD();
        for (const k in labels) { labels[k].visible = k !== pl[2]; labels[k].material.opacity = 0.45; }
    }
    const govLabels = [];
    function updateGovLabels() {
        if (wantLabels && !govLabels.length) for (const g of govs) {
            const [x, y] = P(g.lon, g.lat), s = labelSprite(g.name, clamp(2.6 + Math.sqrt(g.area_km2) / 40, 4, 15));
            s.position.set(x, 0.5, -y); s.visible = false; scene.add(s); govLabels.push([g, s]);
        }
        for (const [g, s] of govLabels) s.visible = wantLabels && (focus ? g.c === focus : selectedCountry === g.c);
        dirty = true;
    }
    hud.querySelectorAll("[data-detail]").forEach(b => b.addEventListener("click", () => setDetail(b.dataset.detail)));
    hud.querySelectorAll("[data-place]").forEach(b => b.addEventListener("click", () => flyToPlace(b.dataset.place)));
    const fchk = $h("[data-flares]"); if (fchk) fchk.addEventListener("change", () => { hex.uni.uShowFl.value = fchk.checked ? 1 : 0; dirty = true; });
    const lchk = $h("[data-labels]"); if (lchk) lchk.addEventListener("change", () => { wantLabels = lchk.checked; updateGovLabels(); });

    // ---------- picking ----------
    const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
    function pick(ev) {
        const r = renderer.domElement.getBoundingClientRect();
        mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(mouse, camera);
        if (fineOn()) { const hh = hex.pick(ray.ray.origin, ray.ray.direction); if (hh) return { hex: hh, x: ev.clientX - r.left, y: ev.clientY - r.top }; }
        const hit = ray.intersectObjects(pickables.filter(o => o.visible && o.parent && o.parent.visible), false)[0];
        return hit ? { obj: hit.object, x: ev.clientX - r.left, y: ev.clientY - r.top } : null;
    }
    renderer.domElement.addEventListener("pointermove", ev => {
        if (ev.buttons) { tip.style.opacity = 0; return; }
        const h = pick(ev), ctry = h ? (h.hex ? h.hex.tile.c : h.obj.userData.gov ? h.obj.userData.gov.c : null) : null;
        if (focus) { hover = h && h.obj && h.obj.userData.gov ? h.obj.userData.gov : null; hoverHex = h && h.hex ? h.hex : null; placeRing(hoverHex || selectedHex); }
        else { hover = null; hoverHex = null; hoverC = ctry; }                       // landing page: the whole country lights up, no cell / governorate ring
        renderer.domElement.style.cursor = h ? "pointer" : "grab";
        if (h) {
            let html;
            if (!focus && ctry) {
                const m = Math.round(month), b = cBright(ctry, m);
                html = `<b>${cap(ctry)}</b><br>${isGap(ctry, m) ? "no data this month" : mode === "change" ? pct(ratio(sums[ctry], m)) + " vs a year ago" : mode === "since" ? pct(cSince(ctry, m)) + " vs the 2020 average" : "Brightness " + (b == null ? "n/a" : Math.round(b).toLocaleString())} · click for the country`;
            } else if (h.hex) {
                const ci = hex.cellInfo(h.hex.tile, h.hex.i);
                html = `<b>${mode === "light" ? "Brightness " + (ci.v < 10 ? ci.v.toFixed(2) : ci.v.toFixed(1)) : mode === "change" ? pct(ci.yoy) + " vs a year ago" : pct(ci.since) + " " + ci.baselineLabel}</b><br>${cap(ci.country)} · click for details`;
            } else {
                const z = h.obj.userData.zone, g = h.obj.userData.gov, m = Math.round(month);
                html = z ? `<b>${z.name}</b><br>${cap(z.country)} · industrial area` : `<b>${g.name}</b><br>${cap(g.c)} · ${isGap(g.c, m) ? "no data this month" : mode === "change" ? pct(yoy(g, m)) + " vs a year ago" : "Brightness " + Math.round(g.d[m]).toLocaleString()}`;
            }
            tip.innerHTML = html;
            tip.style.opacity = 1; tip.style.left = Math.min(h.x + 14, stage.clientWidth - 200) + "px"; tip.style.top = Math.max(h.y - 12, 4) + "px";
        } else tip.style.opacity = 0;
        dirty = true;
    });
    renderer.domElement.addEventListener("pointerleave", () => { tip.style.opacity = 0; hover = null; hoverHex = null; hoverC = null; placeRing(selectedHex); dirty = true; });
    let downAt = null, activePtrs = 0, multiTouch = false;
    renderer.domElement.addEventListener("pointerdown", ev => { activePtrs++; if (activePtrs > 1) multiTouch = true; downAt = [ev.clientX, ev.clientY]; interacted = true; controls.autoRotate = false; tween = null; });
    renderer.domElement.addEventListener("pointercancel", () => { activePtrs = Math.max(0, activePtrs - 1); if (!activePtrs) { multiTouch = false; downAt = null; } });
    renderer.domElement.addEventListener("pointerup", ev => {
        activePtrs = Math.max(0, activePtrs - 1); const wasMulti = multiTouch; if (!activePtrs) multiTouch = false;
        if (wasMulti || !downAt || Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 5) return;      // only a plain tap selects: never at the end of a drag, pinch or pan
        const h = pick(ev);
        if (!h) { if (infoOpen() || selectedGov || selectedHex) dismissInfo(); return; }                        // tap on empty map / sea closes the card
        if (!focus && (h.hex || (h.obj.userData.gov && !h.obj.userData.zone))) {                                // landing page: any tap inside a country selects that country, never a subdivision
            const c = h.hex ? h.hex.tile.c : h.obj.userData.gov.c;
            if (selectedCountry === c && infoOpen() && !infoDismissed) { dismissInfo(); return; }               // same country again closes its card
            if (selectedCountry !== c) selectCountry(c);
            infoDismissed = false; cardCountry = c; selectedGov = null; selectedHex = null; hoverC = c; placeRing(null); updateHUD(); dirty = true; return;
        }
        if (h.hex) {
            if (selectedHex && selectedHex.tile === h.hex.tile && selectedHex.i === h.hex.i && !infoDismissed) { dismissInfo(); return; }
            const c = h.hex.tile.c; if (!focus && selectedCountry !== c) selectCountry(c);
            infoDismissed = false; selectedHex = h.hex; selectedGov = null; selectedCountry = c; placeRing(selectedHex); loadDistricts(c); updateHUD(); dirty = true; return;
        }
        if (h.obj.userData.zone) { if (opts.onZone) opts.onZone(h.obj.userData.zone); return; }
        const g = h.obj.userData.gov;
        if (selectedGov === g && !infoDismissed) { dismissInfo(); return; }                                         // same region again closes it
        if (!focus && selectedCountry !== g.c) { selectCountry(g.c); }
        infoDismissed = false; selectedGov = g; selectedHex = null; placeRing(null); selectedCountry = g.c; updateHUD(); dirty = true;
    });
    info.addEventListener("click", e => { if (e.target.closest(".scape__info-x")) dismissInfo(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && (infoOpen() || selectedGov || selectedHex)) dismissInfo(); });

    // ---------- view offset (keeps the subject clear of the title and the HUD) ----------
    const vo = { x: 0, y: 0, tx: 0, ty: 0 };
    function voTarget() {
        const w = stage.clientWidth || 800;
        if (focus) return [w < 900 ? 0 : -0.12, 0.08]; if (w < 900) return [0, 0];
        return selectedCountry ? [-0.1, 0.06] : [-0.17, -0.02];
    }
    function applyVO(jump) {
        [vo.tx, vo.ty] = voTarget(); if (jump) { vo.x = vo.tx; vo.y = vo.ty; }
        else { vo.x += (vo.tx - vo.x) * 0.09; vo.y += (vo.ty - vo.y) * 0.09; if (Math.abs(vo.tx - vo.x) < 0.0005) vo.x = vo.tx; if (Math.abs(vo.ty - vo.y) < 0.0005) vo.y = vo.ty; }
        const w = stage.clientWidth || 800, h = stage.clientHeight || 500;
        if (vo.x === 0 && vo.y === 0) camera.clearViewOffset(); else camera.setViewOffset(w, h, w * vo.x, h * vo.y, w, h);
        camera.updateProjectionMatrix();
    }
    // ---------- loop ----------
    function resize() {
        const w = stage.clientWidth || 800, h = stage.clientHeight || 500;
        renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < 600 ? (focus ? 44 : 48) : 38;
        applyVO(true); dirty = true;
        if (!resize.done) { resize.done = true; flyTo(focus ? [focus] : ORDER, true); }
    }
    new ResizeObserver(resize).observe(stage);
    const io = new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) dirty = true; }, { threshold: 0.02 }); io.observe(root);
    controls.addEventListener("change", () => { dirty = true; });
    function step(now) {
        if (disposed) return; raf = requestAnimationFrame(step);
        if (!visible || document.hidden) return;
        if (playing) {
            if (now - lastStep > 190) { lastStep = now; if (month >= NM - 1) stopPlay(); else { month += 1; targets(); } }
        }
        if (tween) {
            const t = Math.min(1, (now - tween.t0) / tween.dur), e = ease(t);
            camera.position.lerpVectors(tween.fp, tween.tp, e); controls.target.lerpVectors(tween.ft, tween.tt, e); dirty = true;
            if (t >= 1) { tween = null; }
        }
        let moving = false;
        for (const g of govs) {
            const o = g.o, d = o.tgt - o.cur;
            if (Math.abs(d) > 0.01) { o.cur += d * 0.13; moving = true; } else o.cur = o.tgt;
            const s = Math.abs(o.cur) < 0.05 ? 0.05 * (o.cur < 0 ? -1 : 1) : o.cur;
            o.grp.scale.y = s; o.edges.scale.y = s;
            if (!o.col.equals(o.tcol)) { o.col.lerp(o.tcol, 0.16); if ((Math.abs(o.col.r-o.tcol.r)+Math.abs(o.col.g-o.tcol.g)+Math.abs(o.col.b-o.tcol.b)) < 0.004) o.col.copy(o.tcol); o.mat.color.copy(o.col); moving = true; }
            const hv = focus ? (hover === g || selectedGov === g) : hoverC === g.c; o.mat.opacity = 1;
            const eo = hv ? 0.95 : dimmedC(g.c) ? 0.1 : 0.28;                // borders of greyed countries fade back
            if (eo !== o.eo) { o.eo = eo; o.hv = hv; o.edges.children.forEach(l => { l.material.opacity = eo; }); dirty = true; }
        }
        for (const k in hex.meshes) {
            const t = hex.meshes[k], u = t.mat.uniforms;
            if (u.uT.value < 1) { u.uT.value = u.uT.value > 0.99 ? 1 : u.uT.value + (1 - u.uT.value) * 0.13; moving = true; }
            const gt = dimmedC(t.c) ? 1 : 0; if (u.uGrey.value !== gt) { u.uGrey.value += (gt - u.uGrey.value) * 0.2; if (Math.abs(gt - u.uGrey.value) < 0.01) u.uGrey.value = gt; moving = true; }
            if (t.grow !== t.growTo) { t.grow += (t.growTo - t.grow) * 0.14; if (Math.abs(t.growTo - t.grow) < 0.01) t.grow = t.growTo; u.uGrow.value = t.grow; moving = true; if (t.grow === 0) t.mesh.visible = false; }
        }
        lodTick(now);
        if (vo.x !== voTarget()[0] || vo.y !== voTarget()[1]) { applyVO(false); moving = true; }
        const dd = camera.position.distanceTo(controls.target), nn = Math.max(0.02, Math.min(0.5, dd * 0.02)), ff = Math.max(700, dd * 40);
        if (Math.abs(nn - camera.near) > camera.near * 0.08 || ff > camera.far * 1.2 || ff < camera.far * 0.8) { camera.near = nn; camera.far = ff; camera.updateProjectionMatrix(); }
        const changed = controls.update();
        if (controls.autoRotate || moving || dirty || changed) { renderer.render(scene, camera); dirty = false; }
    }
    resize(); month = initialMonth; range.min = 0; updateTicks(); setLegend(); setMode(opts.mode || "light"); step(performance.now());
    if (focus) { selectedCountry = focus; updateHUD(); }

    const api = {
        setMonth: i => { stopPlay(); setMonth(i); }, setMode, play, flyTo: c => selectCountry(c), months, focus,
        view() { return { p: camera.position.toArray().map(v => +v.toFixed(3)), t: controls.target.toArray().map(v => +v.toFixed(3)), d: +camera.position.distanceTo(controls.target).toFixed(3), engaged }; },
        screenOf(lon, lat) { const [x, y] = P(lon, lat); const v = new THREE.Vector3(x, 0.3, -y).project(camera), r = renderer.domElement.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; },
        setEngaged, setDetail, flyToPlace, setRes(r) { forcedRes = r; lodAt = 0; for (const c of hexReady) { const t = hex.meshes[c + ":" + r]; if (t && t.growTo !== 1) activate(c, r); } }, hexReady: () => [...hexReady],
        showNames(v) { wantLabels = v; if (lchk) lchk.checked = v; updateGovLabels(); },
        selectHexAt(lon, lat) { const res = forcedRes || 6; const t = hex.meshes[(focus || [...hexReady][0]) + ":" + res]; if (!t) return false; const [x, y] = P(lon, lat); const i = hex.cellAt(t, x, -y); if (i < 0) return false; selectedHex = { tile: t, i }; placeRing(selectedHex); updateHUD(); dirty = true; return true; },
        showZones: v => { if (zoneGroup) { zoneGroup.visible = v; if (zchk) zchk.checked = v; dirty = true; } },
        select(gid) { const g = govs.find(x => x.id === gid && (!focus || x.c === focus)); if (g) { selectedGov = g; selectedCountry = g.c; updateHUD(); dirty = true; } },
        settle() { for (const g of govs) { g.o.cur = g.o.tgt; g.o.col.copy(g.o.tcol); g.o.mat.color.copy(g.o.col); } tween = null; dirty = true; },
        dispose() { disposed = true; cancelAnimationFrame(raf); renderer.dispose(); },
        yoyOf(c, m) { return ratio(sums[c || "all"], m); }
    };
    window.stae.scape = api;
    return api;
}

window.stae.nightscape = { mount, supported: webglOK };
window.dispatchEvent(new Event("nightscape-ready"));
