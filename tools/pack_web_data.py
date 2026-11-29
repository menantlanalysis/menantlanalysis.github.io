#!/usr/bin/env python3
"""Shrink the data files the site downloads, without changing a single displayed value.
Run it after each monthly update (after build_site_data.py / build_hex_tiles.py), then commit the results:

  python tools/pack_web_data.py            # all three steps
  python tools/pack_web_data.py series     # tables/<country>/series.json      (one file instead of one CSV per governorate)
  python tools/pack_web_data.py maps       # maps/<country>.json                (coordinates rounded to 4 decimals, ~11 m)
  python tools/pack_web_data.py hex        # tables/hex/<country>/r*.bin.gz     (lossless re-pack: month deltas + byte planes)
  python tools/pack_web_data.py --check    # list files that are not packed / are older than their sources (exit 1 if any)

All steps are idempotent. The page scripts fall back to the unpacked files (per-governorate CSVs) if a packed one is missing.

series.json  {"v":1,"epoch":"2020-01-01","munis":{"<gov>":{"d":[day deltas],"l":[luminosity, 5 significant digits],"m":method,"t":in_total}}}
             The page only reads date, luminosity and the first row's method/in_total. The CSVs stay for the download links.
maps         The 14-15 decimal places in the source boundaries are noise; 4 decimals is ~11 m. Repeated points are dropped.
hex          meta.json gets "pack": "dz16-v1". After gunzip a level is:  q int16[n], r int16[n],
             lo uint8[M*n], hi uint8[M*n]  (zig-zag of the month-to-month difference of the uint16 light codes, month-major),
             then flare_pct uint8[n], pad to 4, pop uint32[n], district uint16[n] exactly as before. Lossless, wrap-around mod 65536 (verified here).
"""
import argparse, datetime as dt, gzip, json, os, re, sys
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('steps', nargs='*', default=['series', 'maps', 'hex'])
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


for s in a.steps:
    {'series': series, 'maps': maps, 'hex': hexes}[s]()
if a.check:
    for s in stale: print('NOT PACKED / STALE:', s)
    sys.exit(1 if stale else 0)
