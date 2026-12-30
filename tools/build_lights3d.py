#!/usr/bin/env python3
"""Build tables/lights3d/regions.json for the 3D "night scape" views.

For every governorate in maps/<country>.json: simplified outline, area, and the monthly mean of the
published nightly luminosity (tables/<country>/<gov>/data.csv, bgsub_v1, flare-free) from the first full month to the last.
Run from anywhere:  python tools/build_lights3d.py
"""
import json, os, math
import numpy as np, pandas as pd
from shapely.geometry import shape, mapping

SITE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
C = ['syria', 'lebanon', 'jordan', 'iraq', 'egypt', 'sudan', 'libya', 'yemen', 'iran', 'turkey', 'saudi_arabia']
cfg = json.load(open(f'{SITE}/config.json'))
san = lambda n: n.replace('/', '_').replace(' ', '_').strip().lower()
rnd = lambda x: round(float(x), 3)

def rings(g, tol):
    s = shape(g).buffer(0).simplify(tol, preserve_topology=True)
    polys = [s] if s.geom_type == 'Polygon' else list(s.geoms)
    out = []
    for p in polys:
        if p.area < 0.0004: continue
        out.append([[[rnd(x), rnd(y)] for x, y in p.exterior.coords]] +
                   [[[rnd(x), rnd(y)] for x, y in h.coords] for h in p.interiors if h.area > 0.0004])
    return out

months = None; data = {}
series = {}
for c in C:
    for key, m in cfg['countries'][c]['municipalities'].items():
        df = pd.read_csv(f"{SITE}/{m['csv']}", usecols=['date', 'luminosity'])
        df['date'] = pd.to_datetime(df.date)
        s = df.set_index('date').luminosity.resample('MS').mean()
        series[(c, key)] = s
allm = sorted(set().union(*[set(s.index) for s in series.values()]))
# first month with data from (almost) all areas, last month present everywhere
cnt = pd.Series({m: sum(m in s.index and not np.isnan(s[m]) for s in series.values()) for m in allm})
ok = cnt[cnt >= 0.9 * len(series)].index
last = ok.max()
if cfg.get('data_through'):   # the published month stays on the axis even if < 90% of areas have a usable night (e.g. cloudy Dec 2026)
    thru = pd.Timestamp(cfg['data_through'] + '-01')
    if thru in allm: last = max(last, thru)
months = [m for m in allm if ok.min() <= m <= last]
# Jan 2020 is partial (starts 20 Jan): keep as is, flagged by first month label
out = {'schema_version': 1, 'status': 'final', 'unit': 'bgsub_v1 flare-free luminosity (sum of lit radiance, flare mask v3), 3-month centred mean of the monthly mean of nightly values',
       'months': [m.strftime('%Y-%m') for m in months], 'countries': {}, 'gaps': {}}
# Months with no satellite data for a country (missing VNP46A1 tiles, not just cloudy or filtered nights) are a
# gap (null), never interpolated. Jul 2026: tiles h18v05/h18v06/h19v05/h19v06 are missing, so Libya has no night.
# Months that only lack usable nights (e.g. Lebanon after the contamination filter) are interpolated as before.
GAPS = {'libya': ['2026-07']}
# Months held back for a country (e.g. Sudan, Nov 2026: NOAA-20 scaling unstable) are listed in config.json lights3d_gaps.
for _c, _ms in cfg.get('lights3d_gaps', {}).items(): GAPS[_c] = sorted(set(GAPS.get(_c, [])) | set(_ms))
gaps = {c: [pd.Timestamp(m + '-01') for m in GAPS.get(c, [])] for c in C}
for c in C:
    have = set().union(*[set(s.dropna().index) for (cc, k), s in series.items() if cc == c])
    assert all(m not in have for m in gaps[c]), c
    if gaps[c]: out['gaps'][c] = GAPS[c]
print('gaps', out['gaps'])
for c in C:
    g = json.load(open(f"{SITE}/maps/{c}.json"))
    govs = []
    for f in g['features']:
        key = san(f['properties']['name'])
        if (c, key) not in series:
            print('no series for', c, f['properties']['name']); continue
        s = series[(c, key)].reindex(months).interpolate(limit_direction='both')
        s[gaps[c]] = np.nan  # gap months stay out of the smoothing too
        s = s.rolling(3, center=True, min_periods=2).mean()
        geom = shape(f['geometry']).buffer(0)
        cx, cy = geom.representative_point().x, geom.representative_point().y
        area = geom.area * (111.32 ** 2) * math.cos(math.radians(cy))
        tol = 0.012 if area > 20000 else 0.008
        govs.append({'id': key, 'name': f['properties']['name'], 'area_km2': round(area, 1), 'lon': rnd(cx), 'lat': rnd(cy),
                     'polys': rings(f['geometry'], tol),
                     'v': [None if (m in gaps[c] or np.isnan(v)) else round(float(v), 1) for m, v in zip(months, s.values)]})
    out['countries'][c] = {'displayName': c.capitalize(), 'govs': govs}
json.dump(out, open(os.path.join(SITE, 'tables/lights3d/regions.json') if os.makedirs(f'{SITE}/tables/lights3d', exist_ok=True) is None else '', 'w'), separators=(',', ':'))
print('months', out['months'][0], out['months'][-1], len(months), 'govs', sum(len(v['govs']) for v in out['countries'].values()))
