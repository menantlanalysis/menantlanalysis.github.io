/* ============================================================
   Fine-resolution hex layer for the night scape (three.js, ES module).
   Tiles: tables/hex/<country>/{meta.json, r5|r6|r7.bin.gz}  (built by tools/build_hex_tiles.py, format in tables/hex/README.md)
   - one instanced draw call per (country, level); per-cell data is two attribute sets (current / target month) morphed in the shader
   - LOD: coarse hexes (~8.5 km) for the whole region, ~3 km when flying to a country, ~1.2 km for close-ups.
     Levels are loaded on demand and cross-fade by growing/shrinking the columns.
   ============================================================ */
const SC = 2.2 / 111.0;                         // scape units per km (the scape draws 2.2 units per degree)
const LAT0 = 27, LON0 = 36;
const clamp01 = x => Math.max(0, Math.min(1, x));
const HMAX = { light: { 5: 6, 6: 3.4, 7: 0.34 }, change: { 5: 4.5, 6: 2.6, 7: 0.26 } };     // vertical exaggeration per level (scape units)
const D_REF = 0.5, V_TOP = 40;                  // light normalisation: log1p(v/D_REF) / log1p(V_TOP/D_REF)
const lightNorm = v => clamp01(Math.log1p(v / D_REF) / Math.log1p(V_TOP / D_REF));
const damp = v => clamp01(Math.log1p(v / D_REF) / Math.log1p(2));
const chg = (y, cap) => Math.sign(y) * clamp01(Math.log1p(Math.abs(y) / 0.1) / Math.log1p(cap / 0.1));

// JSON files are shared with the page scripts through stae.data's cache (one request per file)
const getJSON = (base, path) => (window.stae && stae.data && (stae.data.API_BASE_URL || "") === (base || ""))
    ? stae.data.fetchJSON(path) : fetch(base + path).then(r => { if (!r.ok) throw new Error(path + " " + r.status); return r.json(); });

async function gunzip(url) {
    const r = await fetch(url); if (!r.ok) throw new Error(url + " " + r.status);
    const ds = new DecompressionStream("gzip");
    return new Response(r.body.pipeThrough(ds)).arrayBuffer();
}

export class HexLayer {
    constructor(THREE, scene, opts) {
        this.T = THREE; this.scene = scene; this.base = opts.base || ""; this.countries = {}; this.meshes = {};
        this.group = new THREE.Group(); scene.add(this.group); this.enabled = true;
        this.mode = "light"; this.monthLabel = null; this.showFlares = false; this.dirty = () => {};
        const T = THREE, col = h => new T.Color(h);
        this.uni = {
            uMode: { value: 0 }, uShowFl: { value: 0 },
            uFogColor: { value: scene.fog.color.clone() }, uFogNear: { value: scene.fog.near }, uFogFar: { value: scene.fog.far },
            uP0: { value: col("#2a1a5e") }, uP1: { value: col("#5b1a86") }, uP2: { value: col("#b73779") }, uP3: { value: col("#fc8961") }, uP4: { value: col("#fdf3c4") },
            uUp: { value: col("#22d3ff") }, uDown: { value: col("#ff6a1f") }, uNeutral: { value: col("#3b4670") }, uFlare: { value: col("#ff4d6d") }
        };
        const cyl = new T.CylinderGeometry(1, 1, 1, 6, 1, false); cyl.translate(0, 0.5, 0);
        this.proto = cyl;
    }
    async init(list) {
        let avail = null;
        try { avail = (await getJSON(this.base, "tables/hex/index.json")).countries; } catch (e) { return []; }
        for (const c of list) {
            if (!avail[c]) continue;
            try {
                const meta = await getJSON(this.base, `tables/hex/${c}/meta.json`);
                this.countries[c] = { meta, levels: {}, loading: {}, bbox: null, mi: Object.fromEntries(meta.months.map((m, i) => [m, i])) };
            } catch (e) { /* no tiles for this country yet */ }
        }
        return Object.keys(this.countries);
    }
    has(c) { return !!this.countries[c]; }
    coverage(c) { const m = this.countries[c].meta.months; return [m[0], m[m.length - 1]]; }
    // ------------------------------------------------------------------ tiles
    ensure(c, res) {
        const C = this.countries[c]; if (!C) return Promise.resolve(null);
        if (C.levels[res]) return Promise.resolve(C.levels[res]);
        if (C.loading[res]) return C.loading[res];
        const L = C.meta.levels.find(l => l.res === res); if (!L) return Promise.resolve(null);
        return C.loading[res] = gunzip(`${this.base}tables/hex/${c}/${L.file}`).then(buf => {
            const n = L.cells, M = C.meta.months.length; let o = 0;
            const q = new Int16Array(buf, o, n); o += 2 * n; const r = new Int16Array(buf, o, n); o += 2 * n;
            let v;
            if (C.meta.pack === "dz16-v1") {
                // packed (tools/pack_web_data.py): month-to-month differences, zig-zag coded, stored as a low-byte plane then a high-byte plane
                const lo = new Uint8Array(buf, o, M * n), hi = new Uint8Array(buf, o + M * n, M * n); v = new Uint16Array(M * n);
                for (let m = 0; m < M; m++) {
                    const b = m * n, pb = b - n;
                    for (let i = 0; i < n; i++) { const z = lo[b + i] | (hi[b + i] << 8); v[b + i] = (m ? v[pb + i] : 0) + ((z >>> 1) ^ -(z & 1)); }
                }
            } else v = new Uint16Array(buf, o, M * n);
            o += 2 * M * n;
            const fl = new Uint8Array(buf, o, n); o += n; o += (4 - o % 4) % 4;
            const pop = new Uint32Array(buf, o, n); o += 4 * n; const did = new Uint16Array(buf, o, n);
            const tile = this.build(c, L, { q, r, v, fl, pop, did, n, M });
            C.levels[res] = tile; delete C.loading[res]; return tile;
        });
    }
    build(c, L, d) {
        const T = this.T, C = this.countries[c], R = L.R_km, n = d.n;
        const sq3 = Math.sqrt(3), pos = new Float32Array(n * 2), map = new Map();
        let a = 1e9, b = -1e9, e = 1e9, f = -1e9;
        for (let i = 0; i < n; i++) {
            const x = R * sq3 * (d.q[i] + d.r[i] / 2), y = R * 1.5 * d.r[i];
            pos[2 * i] = x * SC; pos[2 * i + 1] = -y * SC;                      // scape: +x east, -z north
            map.set((d.q[i] + 32768) * 65536 + (d.r[i] + 32768), i);
            if (x < a) a = x; if (x > b) b = x; if (y < e) e = y; if (y > f) f = y;
        }
        const lut = new Float32Array(65536), qm = C.meta.quant;
        for (let k = 1; k < 65536; k++) lut[k] = qm.v0 * Math.exp((k - 1) / (qm.qmax - 1) * Math.log(qm.vmax / qm.v0));
        const g = new T.InstancedBufferGeometry(); g.index = this.proto.index;
        g.setAttribute("position", this.proto.attributes.position); g.setAttribute("normal", this.proto.attributes.normal);
        g.instanceCount = n;
        const mk = (name, size) => { const at = new T.InstancedBufferAttribute(new Float32Array(n * size), size); at.setUsage(T.DynamicDrawUsage); g.setAttribute(name, at); return at; };
        const aPos = mk("aPos", 2); aPos.array.set(pos); aPos.setUsage(T.StaticDrawUsage);
        const aH0 = mk("aH0", 1), aH1 = mk("aH1", 1), aC0 = mk("aC0", 1), aC1 = mk("aC1", 1);
        const aFl = mk("aFl", 1); for (let i = 0; i < n; i++) aFl.array[i] = d.fl[i] / 100; aFl.setUsage(T.StaticDrawUsage);
        const mat = new T.ShaderMaterial({
            uniforms: Object.assign({ uT: { value: 1 }, uHmax: { value: 5 }, uGrow: { value: 0 }, uGrey: { value: 0 }, uR: { value: R * SC * (res => res === 7 ? 0.95 : 1)(L.res) } }, this.uni),
            vertexShader: VS, fragmentShader: FS, side: T.DoubleSide, transparent: false
        });
        const mesh = new T.Mesh(g, mat); mesh.frustumCulled = false; mesh.visible = false; this.group.add(mesh);
        const tile = { c, res: L.res, R, n, d, pos, map, lut, mesh, mat, aH0, aH1, aC0, aC1, hNow: new Float32Array(n), cNow: new Float32Array(n), grow: 0, growTo: 0, midx: -1,
            bbox: { x0: a * SC, x1: b * SC, z0: -f * SC, z1: -e * SC } };
        const C0 = this.countries[c]; C0.bbox = C0.bbox || tile.bbox;
        this.meshes[c + ":" + L.res] = tile;
        return tile;
    }
    // ------------------------------------------------------------------ values
    value(tile, mi, i) { return tile.lut[tile.d.v[mi * tile.n + i]]; }
    series(tile, i) { const o = []; for (let m = 0; m < tile.d.M; m++) o.push(tile.lut[tile.d.v[m * tile.n + i]]); return o; }
    baseline(tile, i) {
        const meta = this.countries[tile.c].meta, to = meta.months.indexOf(meta.baseline.to); let s = 0;
        for (let m = 0; m <= to; m++) s += this.value(tile, m, i); return s / (to + 1);
    }
    /** month index of the scape (global months array) -> hex month index, clamped; flag whether it is genuinely covered */
    mapMonth(c, label) {
        const C = this.countries[c], idx = C.mi[label];
        if (idx != null) return { i: idx, exact: true };
        return { i: label < C.meta.months[0] ? 0 : C.meta.months.length - 1, exact: false };
    }
    /** compute target attributes of a tile for (mode, month label), start the morph from what is shown now */
    setTarget(tile, mode, label, instant) {
        const { n } = tile, { i: mi, exact } = this.mapMonth(tile.c, label), M = tile.d.M;
        // current = what is on screen now
        const t = tile.mat.uniforms.uT.value;
        for (let i = 0; i < n; i++) {
            tile.aH0.array[i] = tile.aH0.array[i] + (tile.aH1.array[i] - tile.aH0.array[i]) * t;
            tile.aC0.array[i] = tile.aC0.array[i] + (tile.aC1.array[i] - tile.aC0.array[i]) * t;
        }
        const baseCache = mode === "since" ? tile.base || (tile.base = this.computeBase(tile)) : null;
        for (let i = 0; i < n; i++) {
            const v = this.value(tile, mi, i); let h, cc;
            if (mode === "light") { h = lightNorm(v); cc = h; }
            else if (mode === "yoy" || mode === "change") {
                if (!exact || mi < 12) { h = 0; cc = 0; }
                else { const p = this.value(tile, mi - 12, i); const y = p > 1e-4 ? v / p - 1 : (v > 0.3 ? 4 : 0); cc = chg(y, 1) * damp(Math.max(v, p)); h = Math.abs(cc); }   // height = size of the change (up for both signs), colour = sign
            } else {
                const b = baseCache[i]; const y = b > 1e-4 ? v / b - 1 : (v > 0.3 ? 5 : 0);
                cc = chg(y, 4) * damp(Math.max(v, b)); h = Math.abs(cc);
            }
            tile.hNow[i] = h; tile.cNow[i] = cc; tile.aH1.array[i] = h; tile.aC1.array[i] = cc;
        }
        tile.midx = mi; tile.exact = exact; tile.mode = mode;
        tile.aH0.needsUpdate = tile.aH1.needsUpdate = tile.aC0.needsUpdate = tile.aC1.needsUpdate = true;
        tile.mat.uniforms.uT.value = instant ? 1 : 0; if (instant) { tile.aH0.array.set(tile.aH1.array); tile.aC0.array.set(tile.aC1.array); }
        this.uni.uMode.value = mode === "light" ? 0 : 1;
        const hs = (typeof window !== "undefined" && window.innerWidth < 768) ? 0.58 : 1;
        tile.mat.uniforms.uHmax.value = (mode === "light" ? HMAX.light : HMAX.change)[tile.res] * hs;
    }
    computeBase(tile) { const b = new Float32Array(tile.n); for (let i = 0; i < tile.n; i++) b[i] = this.baseline(tile, i); return b; }
    // ------------------------------------------------------------------ picking
    cellAt(tile, x, z) {                                   // scape plane coords -> cell index or -1
        const R = tile.R * SC, X = x, Y = -z;
        const qf = (Math.sqrt(3) / 3 * X - Y / 3) / R, rf = (2 / 3 * Y) / R, sf = -qf - rf;
        let q = Math.round(qf), r = Math.round(rf), s = Math.round(sf);
        const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s - sf);
        if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
        const i = tile.map.get((q + 32768) * 65536 + (r + 32768)); return i == null ? -1 : i;
    }
    height(tile, i) {
        const mode = tile.mode || "light", hs = (typeof window !== "undefined" && window.innerWidth < 768) ? 0.58 : 1, hm = (mode === "light" ? HMAX.light : HMAX.change)[tile.res] * hs;
        return (mode === "light" ? 0.015 : 0.02) + tile.hNow[i] * hm;
    }
    pick(origin, dir) {
        let best = null;
        for (const k in this.meshes) {
            const tile = this.meshes[k]; if (!tile.mesh.visible || tile.grow < 0.5) continue;
            const hm = Math.max(0.1, (tile.mode === "light" ? HMAX.light : HMAX.change)[tile.res] * 1.05);
            if (Math.abs(dir.y) < 1e-6) continue;
            const t0 = (hm - origin.y) / dir.y, t1 = (-hm - origin.y) / dir.y;
            let a = Math.min(t0, t1), b = Math.max(t0, t1); if (b < 0) continue; a = Math.max(a, 0);
            const steps = 96;
            for (let s = 0; s <= steps; s++) {
                const t = a + (b - a) * s / steps, px = origin.x + dir.x * t, py = origin.y + dir.y * t, pz = origin.z + dir.z * t;
                const bb = tile.bbox; if (px < bb.x0 - 1 || px > bb.x1 + 1 || pz < bb.z0 - 1 || pz > bb.z1 + 1) continue;
                const i = this.cellAt(tile, px, pz); if (i < 0) continue;
                const h = this.height(tile, i), lo = Math.min(0, h), hi = Math.max(0.02, h);
                if (py >= lo - 0.01 && py <= hi + 0.01 * (1 + t * 0.01)) {
                    if (!best || t < best.t) best = { tile, i, t, h };
                    break;
                }
            }
        }
        return best;
    }
    cellInfo(tile, i) {
        const meta = this.countries[tile.c].meta, ser = this.series(tile, i), mi = Math.max(0, tile.midx);
        const x = (tile.d.q[i] + tile.d.r[i] / 2) * Math.sqrt(3) * tile.R, y = tile.d.r[i] * 1.5 * tile.R;
        return { country: tile.c, res: tile.res, R: tile.R, series: ser, months: meta.months, mi, exact: tile.exact, v: ser[mi],
            yoy: mi >= 12 && ser[mi - 12] > 1e-4 ? ser[mi] / ser[mi - 12] - 1 : null,
            since: (b => b > 1e-4 ? ser[mi] / b - 1 : null)(this.baseline(tile, i)), baselineLabel: meta.baseline.label,
            pop: tile.d.pop[i], flarePct: tile.d.fl[i], district: tile.d.did[i] === 65535 ? null : tile.d.did[i],
            lon: LON0 + x / meta.kx, lat: LAT0 + y / meta.ky, cells: tile.n };
    }
}

const VS = /* glsl */`
attribute vec2 aPos; attribute float aH0, aH1, aC0, aC1, aFl;
uniform float uT, uHmax, uGrow, uR, uMode;
varying float vC, vShade, vDepth, vFl;
void main() {
    float h = mix(aH0, aH1, uT);
    float H = (uMode < 0.5 ? (0.015 + h * uHmax) : (0.02 + abs(h) * uHmax)) * uGrow;
    vec3 p = vec3(aPos.x + position.x * uR, position.y * H, aPos.y + position.z * uR);
    vC = mix(aC0, aC1, uT); vFl = aFl; vShade = normal.y > 0.5 ? 1.0 : (0.5 + 0.18 * position.y);
    vec4 mv = modelViewMatrix * vec4(p, 1.0); vDepth = -mv.z; gl_Position = projectionMatrix * mv;
}`;
const FS = /* glsl */`
uniform vec3 uP0, uP1, uP2, uP3, uP4, uUp, uDown, uNeutral, uFlare, uFogColor;
uniform float uMode, uFogNear, uFogFar, uShowFl, uGrey;
varying float vC, vShade, vDepth, vFl;
vec3 magma(float t) {
    t = clamp(t, 0.0, 1.0) * 4.0;
    if (t < 1.0) return mix(uP0, uP1, t);
    if (t < 2.0) return mix(uP1, uP2, t - 1.0);
    if (t < 3.0) return mix(uP2, uP3, t - 2.0);
    return mix(uP3, uP4, t - 3.0);
}
void main() {
    vec3 c;
    if (uMode < 0.5) c = magma(0.06 + 0.94 * pow(clamp(vC, 0.0, 1.0), 0.9));
    else { float k = pow(abs(vC), 0.7); c = mix(uNeutral, vC >= 0.0 ? uUp : uDown, abs(vC) < 0.002 ? 0.0 : 0.3 + 0.7 * k); c = mix(c, vec3(1.0), 0.22 * k * k); }   // strong changes glow
    if (uShowFl > 0.5 && vFl > 0.03) c = mix(c, uFlare, 0.55);
    if (uGrey > 0.001) { float l = dot(c, vec3(0.299, 0.587, 0.114)); c = mix(c, vec3(0.05 + 0.4 * l) * vec3(0.93, 0.96, 1.0), 0.92 * uGrey); }     // another country is selected: this one goes muted grey
    c *= vShade;
    float f = clamp((vDepth - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
    c = mix(c, uFogColor, f);
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
}`;
