#!/usr/bin/env python3
"""Shrink the data files the site downloads, without changing a single displayed value.
Run it after each monthly update (after build_site_data.py / build_hex_tiles.py), then commit the results:

  python tools/pack_web_data.py            # all steps
  python tools/pack_web_data.py series     # tables/<country>/series.json      (one file instead of one CSV per governorate)
  python tools/pack_web_data.py maps       # maps/<country>.json                (coordinates rounded to 4 decimals, ~11 m)
  python tools/pack_web_data.py hex        # tables/hex/<country>/r*.bin.gz     (lossless re-pack: month deltas + byte planes)
  python tools/pack_web_data.py zones      # tables/<country>/zones/<zone>.csv  (adds the LOESS trend columns trend, trend_lo, trend_hi)
  python tools/pack_web_data.py --check    # list files that are not packed / are older than their sources (exit 1 if any)

All steps are idempotent. The page scripts fall back to the unpacked files (per-governorate CSVs) if a packed one is missing.

series.json  {"v":1,"epoch":"2020-01-01","munis":{"<gov>":{"d":[day deltas],"l":[luminosity, 5 significant digits],"m":method,"t":in_total}}}
             The page only reads date, luminosity and the first row's method/in_total. The CSVs stay for the download links.
maps         The 14-15 decimal places in the source boundaries are noise; 4 decimals is ~11 m. Repeated points are dropped.
zones        Industrial-zone charts show every night as a faint dot plus a LOESS trend line of rad_per_px (nW per clear pixel, flares removed).
             The curve is computed here, once per update, so the browser does no smoothing: local-linear fit, tricube weights, half-width 75 days (~5-month window),
             2 bisquare robustness passes, fitted only on nights that count (used_in_yoy = 1) and evaluated on every row's date.
             trend_lo/trend_hi = 90% band of the fitted curve (not of single nights). Blank where fewer than 6 usable nights sit within the window
             (where nights sit mostly on one side of the date, e.g. next to a cloudy gap, a local mean replaces the local slope so the curve cannot shoot off; the chart then shows a gap instead of a made-up line). Recomputed from scratch on every run, so it is idempotent; it must run AFTER
             build_zone_data.py (which rewrites the zone CSVs without these columns). The page falls back to smoothing in the browser if they are missing.
hex          meta.json gets "pack": "dz16-v1". After gunzip a level is:  q int16[n], r int16[n],
             lo uint8[M*n], hi uint8[M*n]  (zig-zag of the month-to-month difference of the uint16 light codes, month-major),
             then flare_pct uint8[n], pad to 4, pop uint32[n], district uint16[n] exactly as before. Lossless, wrap-around mod 65536 (verified here).
"""
import argparse, datetime as dt, gzip, json, os, re, sys
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('steps', nargs='*', default=['series', 'maps', 'hex', 'zones'])
ap.add_argument('--site', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
ap.add_argument('--check', action='store_true')
a = ap.parse_args()
SITE = os.path.abspath(a.site)
cfg = json.load(open(f'{SITE}/config.json'))
stale = []


def series():
    import pandas as pd
    EPOCH = dt.date(2020, 1, 1)
    for c, v in cfg['countries'].items():
        out = f'{SITE}/tables/{c}/series.json'
        csvs = {k: f"{SITE}/{m['csv']}" for k, m in v['municipalities'].items() if m.get('csv')}
        if a.check:
            if not os.path.exists(out) or os.path.getmtime(out) < max(os.path.getmtime(p) for p in csvs.values()) - 1: stale.append(out)
            continue
        munis = {}
        for k, p in csvs.items():
            d = pd.read_csv(p)
            d = d[d.date.notna() & d.luminosity.notna()]
            prev, deltas = 0, []
            for s in d.date:
                x = (dt.date.fromisoformat(s) - EPOCH).days; deltas.append(x - prev); prev = x
            e = {'d': deltas, 'l': [float(f'{x:.5g}') for x in d.luminosity]}
            if len(d):
                if 'method' in d.columns and isinstance(d.method.iloc[0], str): e['m'] = d.method.iloc[0]
                if 'in_total' in d.columns and pd.notna(d.in_total.iloc[0]): e['t'] = int(d.in_total.iloc[0])
            munis[k] = e
        with open(out, 'w') as f: json.dump({'v': 1, 'epoch': EPOCH.isoformat(), 'munis': munis}, f, separators=(',', ':'))
        print('series', c, len(munis), 'governorates', os.path.getsize(out), 'bytes')


def maps():
    def rnd(x, nd=4):
        if isinstance(x[0], (int, float)): return [round(x[0], nd), round(x[1], nd)] + [round(z, nd) for z in x[2:]]
        out = [rnd(y, nd) for y in x]
        if isinstance(out[0][0], (int, float)):               # a ring / line: drop consecutive duplicates
            ded = [out[0]]
            for pt in out[1:]:
                if pt != ded[-1]: ded.append(pt)
            return ded
        return out
    for c, v in cfg['countries'].items():
        p = f"{SITE}/{v['map']}"
        raw = open(p).read(); g = json.loads(raw)
        if g.get('_packed') or not re.search(r'\.\d{6,}', raw):      # already rounded (or never had long decimals)
            continue
        if a.check: stale.append(p); continue
        for f in g['features']: f['geometry']['coordinates'] = rnd(f['geometry']['coordinates'])
        g['_packed'] = 'coordinates rounded to 4 decimals by tools/pack_web_data.py'
        txt = json.dumps(g, separators=(',', ':'))
        if len(txt) >= len(raw): print('maps', c, 'already compact'); continue
        open(p, 'w').write(txt)
        print('maps', c, len(raw), '->', len(txt))


def hexes():
    for c in sorted(os.listdir(f'{SITE}/tables/hex')):
        mp = f'{SITE}/tables/hex/{c}/meta.json'
        if not os.path.exists(mp): continue
        meta = json.load(open(mp))
        if meta.get('pack'): continue
        if a.check: stale.append(mp); continue
        M = len(meta['months'])
        for L in meta['levels']:
            fp = f"{SITE}/tables/hex/{c}/{L['file']}"
            old = gzip.decompress(open(fp, 'rb').read()); n = L['cells']
            q_r = old[:4 * n]
            v = np.frombuffer(old, np.uint16, M * n, 4 * n).reshape(M, n).astype(np.int32)
            tail = old[4 * n + 2 * M * n:]
            prev = np.vstack([np.zeros((1, n), np.int32), v[:-1]])
            d = ((v - prev + 32768) & 65535) - 32768                # month-to-month difference, wrapped into [-32768, 32767]
            z = (((d << 1) ^ (d >> 31)) & 65535).astype(np.uint16)  # zig-zag: 0,-1,1,-2,... -> 0,1,2,3,...
            new = q_r + (z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes() + tail
            # verify: decode exactly like the browser does
            lo = np.frombuffer(new, np.uint8, M * n, 4 * n); hi = np.frombuffer(new, np.uint8, M * n, 4 * n + M * n)
            zz = (lo.astype(np.int32) | (hi.astype(np.int32) << 8)).reshape(M, n)
            dd = (zz >> 1) ^ -(zz & 1)
            assert np.array_equal(np.cumsum(dd, axis=0) & 65535, v), 'round trip mismatch'
            assert new[4 * n + 2 * M * n:] == old[4 * n + 2 * M * n:]
            blob = gzip.compress(new, 9, mtime=0)
            open(fp, 'wb').write(blob)
            print('hex', c, L['file'], L['bytes'], '->', len(blob)); L['bytes'] = len(blob)
        meta['pack'] = 'dz16-v1'
        json.dump(meta, open(mp, 'w'), indent=1)

LOESS_HALF_DAYS = 75       # tricube half-width: a ~5-month window of nights in total
LOESS_MIN_PTS = 6
TREND_COLS = ['trend', 'trend_lo', 'trend_hi']


def loess_trend(t, y, xe, half=LOESS_HALF_DAYS, min_pts=LOESS_MIN_PTS, iters=2):
    """Robust local-linear LOESS. t,y: observations (days, value). xe: evaluation days.
    Returns fit, lo, hi (90% band of the curve); NaN where fewer than min_pts observations fall inside the window."""
    t = np.asarray(t, float); y = np.asarray(y, float); xe = np.asarray(xe, float)
    rw = np.ones(len(t))                                           # bisquare robustness weights, refreshed each pass

    def local(x0):
        d = np.abs(t - x0) / half; m = d < 1
        if m.sum() < min_pts: return None
        w = (1 - d[m] ** 3) ** 3 * rw[m]
        if w.sum() <= 1e-9: return None
        X = np.column_stack([np.ones(m.sum()), t[m] - x0])
        if abs((w * X[:, 1]).sum() / w.sum()) > 0.5 * half:           # nights lopsided (edge of a gap / of the series): a slope would extrapolate, use a local mean
            X = X[:, :1]
        XtWX = X.T @ (w[:, None] * X)
        if abs(np.linalg.det(XtWX)) < 1e-9: return None
        L = np.linalg.solve(XtWX, (X * w[:, None]).T)[0]            # equivalent-kernel weights: fit = L @ y
        return m, w, X, L

    for _ in range(iters):
        res = np.full(len(t), np.nan)
        for j in range(len(t)):
            r = local(t[j])
            if r: res[j] = y[j] - r[3] @ y[r[0]]
        ok = ~np.isnan(res); s_ = 6 * np.median(np.abs(res[ok])) if ok.any() else 0
        rw = np.where(ok, (1 - np.clip(res / s_, -1, 1) ** 2) ** 2, 1.0) if s_ > 0 else np.ones(len(t))
    fit = np.full(len(xe), np.nan); se = np.full(len(xe), np.nan)
    for j, x0 in enumerate(xe):
        r = local(x0)
        if not r: continue
        m, w, X, L = r; ym = y[m]
        f = L @ ym; fit[j] = f
        beta = np.linalg.solve(X.T @ (w[:, None] * X), X.T @ (w * ym))
        resid = ym - X @ beta
        s2 = (w * resid ** 2).sum() / max(m.sum() - X.shape[1], 1.0)
        pos = w > 1e-9
        se[j] = np.sqrt(s2 * (L[pos] ** 2 / w[pos]).sum())
    return fit, fit - 1.645 * se, fit + 1.645 * se


def zones():
    import glob
    import pandas as pd
    EPOCH = dt.date(2020, 1, 1)
    files = sorted(f for f in glob.glob(f'{SITE}/tables/*/zones/*.csv') if not f.endswith('national.csv'))
    if a.check:
        for f in files:
            if 'trend' not in pd.read_csv(f, nrows=1).columns: stale.append(f)
        return
    done = 0
    for f in files:
        d = pd.read_csv(f).drop(columns=[c for c in TREND_COLS if c in pd.read_csv(f, nrows=0).columns])
        t = (pd.to_datetime(d.date) - pd.Timestamp(EPOCH)).dt.days.to_numpy()
        ok = ((d.used_in_yoy == 1) & d.rad_per_px.notna()).to_numpy()
        if ok.sum() >= LOESS_MIN_PTS:
            fit, lo, hi = loess_trend(t[ok], d.rad_per_px.to_numpy()[ok], t)
            lo = np.maximum(lo, 0)                                     # light cannot go below zero
        else:
            fit = lo = hi = np.full(len(d), np.nan)
        for k, v in zip(TREND_COLS, (fit, lo, hi)): d[k] = np.round(v, 3)
        d.to_csv(f, index=False, na_rep=''); done += 1
    print('zones', done, 'zone csv files got trend columns')


for s in a.steps:
    {'series': series, 'maps': maps, 'hex': hexes, 'zones': zones}[s]()
if a.check:
    for s in stale: print('NOT PACKED / STALE:', s)
    sys.exit(1 if stale else 0)
