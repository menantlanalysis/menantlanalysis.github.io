#!/usr/bin/env python3
"""Build the fine-resolution (hex) light tiles used by the 3D night scape, plus district tables.

Run with a Python that has numpy, pandas, shapely, geopandas, rasterio (e.g. /workspace/geo_venv):
    python tools/build_hex_tiles.py --country syria --source tif \
        --src /workspace/arab_growth/geo_model/composites --masks /workspace/arab_growth/geo_model/masks
    python tools/build_hex_tiles.py --country iran  --source npz --src /path/to/litpixel_cache

Outputs (committed to the site, served as static files; see tables/hex/README.md):
    tables/hex/<country>/meta.json              months, levels, scales, provenance  (human readable)
    tables/hex/<country>/r{5,6,7}.bin.gz         one gzip'd binary tile per hex level (layout in meta.json)
    tables/<country>/districts.json              ADM2 (geoBoundaries) monthly series, for the district table

INPUT CONTRACT (what the full recompute must provide)  ------------------------------------------------
Unit of light everywhere: background-subtracted monthly mean radiance, nW/cm2/sr (bgsub_v1), per 15 arc-second
(~0.46 km) VIIRS pixel. "Lit pixels only": a pixel that is absent counts as 0.

  --source tif   (already produced by laptop/monthly_composites.py)
      <src>/<country>_<YYYY-MM>_mean.tif     float32 GeoTIFF, EPSG:4326, nodata=NaN or 0; all months of the run
      <masks>/country_<country>.tif          uint8, same grid, 1 = inside the country (0 = outside)           [optional]
      <masks>/strata_<country>.tif           uint8, same grid, codes of build_masks.py; 6 = gas flare and
                                             7 = border buffer are excluded from the "flare-free" light       [optional]
      <masks>/pop_<country>.tif              float32, same grid, persons per pixel (GHS-POP)                  [optional]

  --source npz   (sparse lit-pixel cache, one file per country-month)
      <src>/<country>/<YYYY-MM>.npz with arrays, all length n (lit pixels only):
          lon  float32   pixel-centre longitude         lat  float32   pixel-centre latitude
          rad  float32   monthly mean radiance          flare uint8 (optional) 1 = pixel inside a flare/border mask
      <src>/<country>/static.npz (optional): pop_lon, pop_lat, pop (persons per pixel) for the population layer
      Pixels are snapped to the global 15" grid (res 1/240 deg), so lon/lat need only be accurate to ~0.1 pixel.
      If no country mask raster is available, pixels are clipped to the union of the governorate polygons in
      maps/<country>.json.

HEX GRID  --------------------------------------------------------------------------------------------
Pointy-top hexagons on a local equirectangular plane (x = (lon-36)*111.32*cos(27 deg) km, y = (lat-27)*110.57 km),
the same plane the 3D view draws in. Three levels roughly matching H3 resolutions 5/6/7 (edge 8.54/3.23/1.22 km).
Every level is aggregated straight from pixels, so levels need not nest. A cell stores the AREA-WEIGHTED MEAN radiance
over its whole footprint (flare/border/outside-country pixels count as 0 but stay in the denominator).
Cells lit (>= LIT_MIN) in fewer than 30% of months and fewer than 9 of the last 12 are dropped (unlit land/sea simply has no column).
"""
import os, sys, re, json, glob, gzip, math, argparse
import numpy as np, pandas as pd

SITE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
LON0, LAT0 = 36.0, 27.0
KX, KY = 111.32 * math.cos(math.radians(LAT0)), 110.57          # km per degree at the scape origin
LEVELS = [(5, 8.54), (6, 3.23), (7, 1.22)]                       # (h3-equivalent resolution, hex radius km)
RES = 1.0 / 240.0                                                 # 15 arc-seconds
LIT_MIN_LEVEL = {}                                                # per-level override (--lit-min)
LIT_MIN = 0.12                                                    # nW/cm2/sr (hex mean) below which a cell is not stored
V0, VMAX = 0.02, 2000.0                                           # log-quantisation range of stored values
QMAX = 65535

def quant(v):
    q = np.zeros(v.shape, np.uint16)
    m = v >= V0
    q[m] = np.clip(1 + np.round(np.log(v[m] / V0) / math.log(VMAX / V0) * (QMAX - 1)), 1, QMAX).astype(np.uint16)
    return q

def to_xy(lon, lat):
    return (np.asarray(lon, np.float64) - LON0) * KX, (np.asarray(lat, np.float64) - LAT0) * KY

def hex_key(x, y, R):
    """pointy-top axial (q, r) for plane coordinates in km"""
    qf = (math.sqrt(3) / 3 * x - y / 3) / R
    rf = (2 / 3 * y) / R
    sf = -qf - rf
    q, r, s = np.round(qf), np.round(rf), np.round(sf)
    dq, dr, ds = np.abs(q - qf), np.abs(r - rf), np.abs(s - sf)
    fixq = (dq > dr) & (dq > ds)
    fixr = ~fixq & (dr > ds)
    q = np.where(fixq, -r - s, q); r = np.where(fixr, -q - s, r)
    return q.astype(np.int32), r.astype(np.int32)

def hex_center(q, r, R):
    return R * math.sqrt(3) * (q + r / 2.0), R * 1.5 * r

def px_area_km2(lat):
    return (RES * KY) * (RES * 111.32 * np.cos(np.radians(lat)))

# ----------------------------------------------------------------------------- sources
class TifSource:
    def __init__(self, country, src, masks):
        import rasterio
        self.rio = rasterio; self.c = country
        self.files = {re.search(r'_(\d{4}-\d{2})_mean', f).group(1): f for f in glob.glob(f'{src}/{country}_????-??_mean.tif')}
        if not self.files: sys.exit(f'no composites for {country} in {src}')
        f0 = next(iter(self.files.values()))
        with rasterio.open(f0) as s:
            self.tf, self.shape = s.transform, s.shape
        H, W = self.shape
        cols, rows = np.meshgrid(np.arange(W), np.arange(H))
        self.lon = (self.tf.c + (cols + 0.5) * self.tf.a).astype(np.float64).ravel()
        self.lat = (self.tf.f + (rows + 0.5) * self.tf.e).astype(np.float64).ravel()
        def load(name, dtype):
            p = f'{masks}/{name}_{country}.tif'
            if masks and os.path.exists(p):
                with rasterio.open(p) as s:
                    a = s.read(1)
                    if a.shape != self.shape: sys.exit(f'{p}: grid differs from composites')
                    return a.ravel().astype(dtype)
            return None
        self.inside = load('country', np.uint8); self.strata = load('strata', np.uint8); self.pop = load('pop', np.float32)
        self.pop = None if self.pop is None else self.pop
        self.months = sorted(self.files)
        self.has_flare_mask = self.strata is not None
        self.static_flare = (np.isin(self.strata, [6, 7]) if self.strata is not None else None)
    def month(self, ym):
        with self.rio.open(self.files[ym]) as s: a = s.read(1).astype(np.float32).ravel()
        a = np.nan_to_num(a, nan=0.0)
        if self.inside is not None: a[self.inside == 0] = 0
        return a                                               # dense over the grid; flare handled by caller
    def pixels(self):                                          # lon/lat of every grid cell
        return self.lon, self.lat

class NpzSource:
    """Sparse cache; pixels are snapped to the global grid and indexed by integer id."""
    def __init__(self, country, src, polys):
        self.c = country; d = f'{src}/{country}'
        self.files = {re.search(r'(\d{4}-\d{2})\.npz$', f).group(1): f for f in glob.glob(f'{d}/????-??.npz')}
        if not self.files: sys.exit(f'no <YYYY-MM>.npz in {d}')
        self.months = sorted(self.files)
        ids = []
        for ym in self.months:
            z = np.load(self.files[ym]); ids.append(self.pid(z['lon'], z['lat']))
        self.uid = np.unique(np.concatenate(ids))              # every pixel ever lit
        self.lon, self.lat = self.centre(self.uid)
        from shapely import points, contains_xy
        ins = np.zeros(len(self.uid), bool)
        for p in polys: ins |= contains_xy(p, self.lon, self.lat)
        self.inside = ins.astype(np.uint8); self.strata = None; self.has_flare_mask = True; self.static_flare = None
        self.pop = None
        sp = f'{d}/static.npz'
        if os.path.exists(sp):
            z = np.load(sp); self.pop_lon, self.pop_lat, self.pop_val = z['pop_lon'], z['pop_lat'], z['pop']
        else: self.pop_lon = None
    @staticmethod
    def pid(lon, lat):
        col = np.floor((np.asarray(lon, np.float64) + 180.0) / RES).astype(np.int64)
        row = np.floor((90.0 - np.asarray(lat, np.float64)) / RES).astype(np.int64)
        return row * 86400 + col
    @staticmethod
    def centre(pid):
        row, col = pid // 86400, pid % 86400
        return -180.0 + (col + 0.5) * RES, 90.0 - (row + 0.5) * RES
    def month(self, ym):
        z = np.load(self.files[ym]); a = np.zeros(len(self.uid), np.float32)
        k = np.searchsorted(self.uid, self.pid(z['lon'], z['lat']))
        rad = z['rad'].astype(np.float32)
        if 'flare' in z.files: rad = np.where(z['flare'] > 0, 0, rad)
        np.add.at(a, k, rad); a[self.inside == 0] = 0
        return a
    def pixels(self): return self.lon, self.lat


class HexExportSource:
    """Tile-month export of the flare-mask-v3 run (final/scripts/export_hex.py): <src>/<tile>_<YYYYMM>.npz with
    idx (flat index in the 2400x2400 tile, lit pixels), sum_x (sum over clear nights of radiance above background),
    flare (bool, flare mask v3), country (int8, 1-based index into `countries`, 0 = none), n_clear (2400x2400 clear nights), transform.
    Monthly mean radiance per pixel = sum_x / n_clear; flare pixels count as 0 (flare-free light)."""
    def __init__(self, country, srcs):
        self.c = country; self.files = {}
        for src in srcs.split(','):
            for f in glob.glob(f'{src}/h??v??_??????.npz'):
                t, ym = re.search(r'(h\d\dv\d\d)_(\d{6})\.npz$', f).groups()
                self.files.setdefault(f'{ym[:4]}-{ym[4:]}', {})[t] = f
        tiles = sorted({t for d in self.files.values() for t in d})
        self.tid = {t: i for i, t in enumerate(tiles)}
        self.months = sorted(self.files)
        ids = []; self.tf = {}
        for ym in self.months:
            for t, f in self.files[ym].items():
                z = np.load(f); ci = list(z['countries']).index(country) + 1 if country in list(z['countries']) else 0   # 1-based, 0 = none
                if ci == 0: continue
                self.tf[t] = z['transform']
                ids.append(self.tid[t] * 5760000 + z['idx'][z['country'] == ci].astype(np.int64))
        self.uid = np.unique(np.concatenate(ids))
        t_i, k = self.uid // 5760000, self.uid % 5760000
        rows, cols = k // 2400, k % 2400
        tfs = np.array([self.tf.get(t, np.zeros(6)) for t in tiles])
        T = tfs[t_i]
        self.lon = T[:, 2] + (cols + 0.5) * T[:, 0]; self.lat = T[:, 5] + (rows + 0.5) * T[:, 4]
        self.inside = np.ones(len(self.uid), np.uint8); self.strata = None; self.has_flare_mask = True
        self.static_flare = None; self.pop = None; self.pop_lon = None
        self.tiles_by_month = {ym: sorted(d) for ym, d in self.files.items()}
        # tiles that hold some of this country's pixels
        self.ctiles = sorted(set(tiles[i] for i in np.unique(t_i)))
    def month(self, ym):
        a = np.zeros(len(self.uid), np.float32)
        for t, f in self.files[ym].items():
            z = np.load(f); cl = list(z['countries'])
            if self.c not in cl: continue
            m = z['country'] == cl.index(self.c) + 1
            idx = z['idx'][m].astype(np.int64); nc = z['n_clear'].ravel()[idx].astype(np.float32)
            v = np.where(nc > 0, z['sum_x'][m] / np.maximum(nc, 1), 0).astype(np.float32)
            v[z['flare'][m]] = 0
            k = np.searchsorted(self.uid, self.tid[t] * 5760000 + idx)
            a[k] = v
        return a
    def pixels(self): return self.lon, self.lat

# ----------------------------------------------------------------------------- build
GAPS = []   # months with no data for the country (set from --gaps): stored as 'no light', listed in meta.json

def smooth_series(M, months):
    """M: (n_months_present, n_cells) -> fill missing calendar months by interpolation, 3-month centred mean.
    Gap months (GAPS) are left out of the smoothing and come back as NaN (written as q=0, flagged in meta)."""
    present = pd.PeriodIndex(months, freq='M')
    full = pd.period_range(present.min(), present.max(), freq='M')
    df = pd.DataFrame(M, index=present).reindex(full)
    gp = [pd.Period(g, freq='M') for g in GAPS if pd.Period(g, freq='M') in full]
    df.loc[gp] = np.nan
    df = df.interpolate(limit_direction='both')
    df.loc[gp] = np.nan
    df = df.rolling(3, center=True, min_periods=2).mean()
    df.loc[gp] = np.nan
    return [str(p) for p in full], df.values.astype(np.float32)

def load_polys(country):
    from shapely.geometry import shape
    g = json.load(open(f'{SITE}/maps/{country}.json'))
    return [shape(f['geometry']).buffer(0) for f in g['features']]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--country', required=True); ap.add_argument('--source', choices=['tif', 'npz', 'hexexport'], required=True)
    ap.add_argument('--src', required=True); ap.add_argument('--masks', default='')
    ap.add_argument('--out', default=f'{SITE}/tables'); ap.add_argument('--status', default='prototype')
    ap.add_argument('--note', default=''); ap.add_argument('--geob', default='', help='dir with <ISO>-ADM2.geojson (geoBoundaries simplified)')
    ap.add_argument('--iso', default=''); ap.add_argument('--levels', default='5,6,7', help='hex levels to write; big countries: use 5,6 to keep the payload small'); ap.add_argument('--max-months', type=int, default=0)
    ap.add_argument('--gaps', default='', help='comma list of YYYY-MM with no satellite data for this country (left as gaps)')
    ap.add_argument('--lit-min', default='', help='override LIT_MIN per level, e.g. 7:0.5,6:0.2')
    a = ap.parse_args(); c = a.country
    GAPS[:] = [g for g in a.gaps.split(',') if g]
    for kv in filter(None, a.lit_min.split(',')): LIT_MIN_LEVEL[int(kv.split(':')[0])] = float(kv.split(':')[1])
    src = (TifSource(c, a.src, a.masks) if a.source == 'tif' else NpzSource(c, a.src, load_polys(c)) if a.source == 'npz'
           else HexExportSource(c, a.src))
    months = src.months[-a.max_months:] if a.max_months else src.months
    months = [m for m in months if m not in GAPS]
    lon, lat = src.pixels(); n_px = len(lon)
    x, y = to_xy(lon, lat); pxa = px_area_km2(lat)
    flare_static = getattr(src, 'static_flare', None)
    print(f'{c}: {len(months)} months {months[0]}..{months[-1]}, {n_px:,} grid pixels', flush=True)

    # ever-lit pixel set (inside country, flare-free) -> everything below works on this subset
    ever = np.zeros(n_px, bool); V = np.empty((len(months), n_px), np.float32)
    for k, ym in enumerate(months):
        v = src.month(ym)
        if flare_static is not None: v[flare_static] = 0
        V[k] = v; ever |= v > 0
    idx = np.nonzero(ever)[0]
    if len(idx) < n_px: V = V[:, idx]                                        # (months, lit pixels)
    X, Y, A = x[idx], y[idx], pxa[idx]
    print(f'  lit pixels {len(idx):,}', flush=True)

    # static layers: flare fraction and population per cell
    fl_idx = np.nonzero(flare_static & (src.inside > 0))[0] if flare_static is not None else np.array([], int)
    pop_idx = None; pop_val = None
    if getattr(src, 'pop', None) is not None:
        pop_idx = np.nonzero(src.pop > 0)[0]; pop_val = src.pop[pop_idx]
    elif getattr(src, 'pop_lon', None) is not None:
        pop_idx = np.arange(len(src.pop_lon)); pop_val = src.pop_val
    districts = None
    if a.geob:
        districts = build_districts(c, a, src, months, idx, V, A)

    outdir = f'{a.out}/hex/{c}'; os.makedirs(outdir, exist_ok=True)
    meta_levels = []; cmon = None
    for res, R in [l for l in LEVELS if str(l[0]) in a.levels.split(',')]:
        q, r = hex_key(X, Y, R)
        key = (q.astype(np.int64) + 40000) * 100000 + (r.astype(np.int64) + 40000)
        uk, inv = np.unique(key, return_inverse=True)
        cell_area = 1.5 * math.sqrt(3) * R * R                                         # hexagon area km2
        S = np.zeros((len(months), len(uk)), np.float64)
        for m in range(len(months)): S[m] = np.bincount(inv, weights=V[m].astype(np.float64) * A, minlength=len(uk))
        S /= cell_area                                                                  # area-weighted mean radiance
        cmon, Sm = smooth_series(S, months)
        # keep cells lit in at least 30% of months (70th percentile over time >= threshold) or in 9 of the last 12
        # months: drops transient specks (fires, noise in dark desert) but keeps newly lit and recently darkened places
        T = LIT_MIN_LEVEL.get(res, LIT_MIN)
        keep = (np.nanpercentile(Sm, 70, axis=0) >= T) | ((np.nan_to_num(Sm[-12:]) >= T).sum(0) >= 9)
        uk, Sm = uk[keep], Sm[:, keep]
        cq = (uk // 100000 - 40000).astype(np.int16); cr = (uk % 100000 - 40000).astype(np.int16)
        # static: flare % of footprint, population
        flare_pct = np.zeros(len(uk), np.uint8); pop_cell = np.zeros(len(uk), np.uint32)
        lookup = {int(k): i for i, k in enumerate(uk)}
        def accumulate(pidx, vals, plon, plat):
            xx, yy = to_xy(plon[pidx] if len(plon) == n_px else plon, plat[pidx] if len(plat) == n_px else plat)
            qq, rr = hex_key(xx, yy, R); kk = (qq.astype(np.int64) + 40000) * 100000 + (rr.astype(np.int64) + 40000)
            pos = np.searchsorted(uk, kk); pos[pos >= len(uk)] = 0; ok = uk[pos] == kk
            return pos[ok], ok
        if len(fl_idx):
            pos, ok = accumulate(fl_idx, None, lon, lat)
            area = np.bincount(pos, weights=pxa[fl_idx][ok], minlength=len(uk))
            flare_pct = np.clip(np.round(100 * area / cell_area), 0, 100).astype(np.uint8)
        if pop_idx is not None and len(pop_idx):
            if getattr(src, 'pop', None) is not None: plon, plat = lon[pop_idx], lat[pop_idx]
            else: plon, plat = src.pop_lon, src.pop_lat
            xx, yy = to_xy(plon, plat); qq, rr = hex_key(xx, yy, R); kk = (qq.astype(np.int64) + 40000) * 100000 + (rr.astype(np.int64) + 40000)
            pos = np.searchsorted(uk, kk); pos[pos >= len(uk)] = 0; ok = uk[pos] == kk
            pop_cell = np.round(np.bincount(pos[ok], weights=pop_val[ok], minlength=len(uk))).astype(np.uint32)
        # district id per cell (centre in polygon)
        did = np.full(len(uk), 65535, np.uint16)
        if districts is not None:
            did = districts['assign'](*hex_center(cq.astype(np.float64), cr.astype(np.float64), R))
        qv = np.stack([quant(np.nan_to_num(Sm[m], nan=0.0)) for m in range(len(cmon))])                         # (months, cells) uint16
        # binary layout: q int16[n] | r int16[n] | vals uint16[months][n] | flare uint8[n] | pad | pop uint32[n] | district uint16[n]
        buf = bytearray()
        buf += cq.tobytes() + cr.tobytes() + qv.tobytes() + flare_pct.tobytes()
        buf += b'\0' * ((-len(buf)) % 4) + pop_cell.tobytes() + did.tobytes()
        fn = f'r{res}.bin.gz'
        with gzip.GzipFile(f'{outdir}/{fn}', 'wb', compresslevel=9, mtime=0) as g: g.write(bytes(buf))
        sz = os.path.getsize(f'{outdir}/{fn}')
        meta_levels.append({'res': res, 'R_km': R, 'cells': int(len(uk)), 'file': fn, 'bytes': sz})
        print(f'  r{res}: R={R} km, {len(uk):,} cells, {sz/1024:.0f} KB gz', flush=True)

    meta = {'schema_version': 1, 'status': a.status, 'country': c, 'grid': 'pointy-top hex, plane x=(lon-36)*%.4f km, y=(lat-27)*%.4f km' % (KX, KY),
            'origin': [LON0, LAT0], 'kx': KX, 'ky': KY, 'months': cmon, 'levels': meta_levels,
            'quant': {'v0': V0, 'vmax': VMAX, 'qmax': QMAX, 'formula': 'v = v0 * exp((q-1)/(qmax-1) * ln(vmax/v0)); q = 0 means no light'},
            'unit': 'nW/cm2/sr, area-weighted mean over the hex footprint, flare/border excluded, 3-month centred mean',
            'baseline': {'from': cmon[0], 'to': cmon[min(11, len(cmon) - 1)], 'label': 'since ' + cmon[0][:4]},
            'layout': ['q:int16[n]', 'r:int16[n]', 'v:uint16[months][n]', 'flare_pct:uint8[n]', 'pad to 4', 'pop:uint32[n]', 'district:uint16[n] (65535=none)'],
            'source': a.note or f'{a.source}: {a.src}', 'min_lit': LIT_MIN, 'gaps': list(GAPS)}
    if districts is not None: meta['districts'] = f'tables/{c}/districts.json'
    json.dump(meta, open(f'{outdir}/meta.json', 'w'), indent=1)
    # index of available countries (lets the page skip countries without tiles without 404s)
    idx = {}
    for mp in sorted(glob.glob(f'{a.out}/hex/*/meta.json')):
        mm = json.load(open(mp)); idx[mm['country']] = {'status': mm['status'], 'first': mm['months'][0], 'last': mm['months'][-1], 'levels': [l['res'] for l in mm['levels']], 'gaps': mm.get('gaps', [])}
    json.dump({'schema_version': 1, 'countries': idx}, open(f'{a.out}/hex/index.json', 'w'), indent=1)
    print('wrote', outdir)

def build_districts(c, a, src, months, idx, V, A):
    """ADM2 polygons (geoBoundaries) -> pixel->district assignment, monthly series, table JSON."""
    import geopandas as gpd
    from shapely import contains_xy
    iso = a.iso or {'syria': 'SYR', 'lebanon': 'LBN', 'yemen': 'YEM', 'libya': 'LBY', 'iran': 'IRN', 'egypt': 'EGY', 'iraq': 'IRQ', 'jordan': 'JOR', 'sudan': 'SDN', 'turkey': 'TUR', 'saudi_arabia': 'SAU'}[c]
    gdf = gpd.read_file(f'{a.geob}/{iso}-ADM2.geojson')
    gov = load_gov(c)
    lon, lat = src.pixels(); n_px = len(lon)
    plon, plat = lon[idx], lat[idx]
    did_px = np.full(len(idx), -1, np.int32)
    areas = []; names = []; adm1 = []
    for i, row in enumerate(gdf.itertuples()):
        g = row.geometry.buffer(0)
        pt = g.representative_point()
        areas.append(g.area * KY * 111.32 * math.cos(math.radians(pt.y)))
        names.append(row.shapeName)
        adm1.append(next((n for n, p in gov if p.contains(pt)), ''))
        minx, miny, maxx, maxy = g.bounds
        cand = np.nonzero((plon >= minx) & (plon <= maxx) & (plat >= miny) & (plat <= maxy) & (did_px < 0))[0]
        if len(cand): did_px[cand[contains_xy(g, plon[cand], plat[cand])]] = i
    # monthly mean radiance per district (area-weighted, nominal district area incl. unlit pixels)
    nd = len(gdf); S = np.zeros((len(months), nd))
    ok = did_px >= 0
    for m in range(len(months)): S[m] = np.bincount(did_px[ok], weights=(V[m].astype(np.float64) * A)[ok], minlength=nd)
    S = S / np.maximum(np.array(areas), 1e-6)[None, :]
    cmon, Sm = smooth_series(S, months)
    # population per district
    pop = np.zeros(nd)
    if getattr(src, 'pop', None) is not None:
        pi = np.nonzero(src.pop > 0)[0]; pxl, pyl = lon[pi], lat[pi]; pd_ = np.full(len(pi), -1)
        for i, row in enumerate(gdf.itertuples()):
            g = row.geometry.buffer(0); minx, miny, maxx, maxy = g.bounds
            cand = np.nonzero((pxl >= minx) & (pxl <= maxx) & (pyl >= miny) & (pyl <= maxy) & (pd_ < 0))[0]
            if len(cand): pd_[cand[contains_xy(g, pxl[cand], pyl[cand])]] = i
        okp = pd_ >= 0; pop = np.bincount(pd_[okp], weights=src.pop[pi][okp], minlength=nd)
    # strictly-inside-country share (districts partly outside the lit grid are flagged)
    rows = [{'id': f'{c}-{i}', 'name': names[i], 'adm1': adm1[i], 'area_km2': round(areas[i], 1), 'pop': int(round(pop[i])),
             'v': [None if np.isnan(v) else round(float(v), 3) for v in Sm[:, i]]} for i in range(nd)]
    out = {'schema_version': 1, 'status': a.status, 'country': c, 'source': 'geoBoundaries gbOpen ADM2 (CC BY 3.0 IGO), simplified',
           'unit': 'nW/cm2/sr, area-weighted mean radiance over the district, flare/border excluded, 3-month centred mean',
           'months': cmon, 'districts': rows}
    os.makedirs(f'{a.out}/{c}', exist_ok=True)
    json.dump(out, open(f'{a.out}/{c}/districts.json', 'w'), separators=(',', ':'))
    print(f'  districts: {nd}, {os.path.getsize(f"{a.out}/{c}/districts.json")/1024:.0f} KB')
    polys = [(i, row.geometry.buffer(0)) for i, row in enumerate(gdf.itertuples())]
    from shapely import STRtree
    tree = STRtree([p for _, p in polys])
    def assign(cx_km, cy_km):
        lo = LON0 + np.asarray(cx_km) / KX; la = LAT0 + np.asarray(cy_km) / KY
        from shapely import points
        pts = points(lo, la); res = np.full(len(lo), 65535, np.uint16)
        hit = tree.query(pts, predicate='within')                  # (2, k): [point idx, polygon idx]
        res[hit[0]] = hit[1].astype(np.uint16)
        return res
    return {'assign': assign}

def load_gov(c):
    from shapely.geometry import shape
    g = json.load(open(f'{SITE}/maps/{c}.json'))
    return [(f['properties']['name'], shape(f['geometry']).buffer(0)) for f in g['features']]

if __name__ == '__main__':
    main()
