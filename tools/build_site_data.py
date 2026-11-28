#!/usr/bin/env python3
"""Refresh the governorate tables, maps and config for the 9-country site from a full flare-mask-v3 run.

Usage: python tools/build_site_data.py --gov /path/gov_nightly.csv [--vec /path/proj/data/vector]

* Existing countries (published bgsub_v1 nights, tables/<c>/<gov>/data.csv): the set of nights is kept
  exactly as published; `luminosity` becomes the flare-free value (published value - flare light sum_fl2, flare mask v3)
  and the all-light value is kept as `luminosity_all`.
* New countries (iraq, jordan, sudan): nights come from the run's governorate sums, keeping nights with
  >= 80% of pixels clear and some light (an approximation of the production cloud_cover < 0.2 rule),
  capped at the last published date of the existing countries.
"""
import argparse, json, os, datetime as dt
import numpy as np, pandas as pd
from shapely.geometry import shape, mapping

OLD = ['syria', 'lebanon', 'egypt', 'iran', 'libya', 'yemen']
NEW = ['iraq', 'jordan', 'sudan']
ap = argparse.ArgumentParser()
ap.add_argument('--gov', required=True)
ap.add_argument('--vec', default='/workspace/viirs_full/proj/data/vector')
ap.add_argument('--site', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
ap.add_argument('--run-date', default=dt.date.today().isoformat())
a = ap.parse_args()
SITE = os.path.abspath(a.site)
san = lambda n: n.replace('/', '_').replace(' ', '_').strip().lower()

g = pd.read_csv(a.gov); g['key'] = g.gov.map(san)
g['date'] = pd.to_datetime(g.date.astype(str)).dt.strftime('%Y-%m-%d')
g['ff'] = g.sum_total - g.sum_fl2
cfg = json.load(open(f'{SITE}/config.json'))

COMMON = ("Values are background-subtracted lit radiance (the night's dark-sky floor removed, cloud-free pixels at least "
          "1 nW above it) with gas flares removed: pixels within 2 km of a VIIRS Nightfire upstream flare site, or 1 km of an "
          "OpenStreetMap flare stack or a persistent hot spot, are excluded (flare mask v3). Monthly values are the mean of the "
          "usable nights in each month. Data from Jan 2020 through Oct 2026, updated monthly.")
last_pub = '0000'
for c in OLD:
    for key, m in cfg['countries'][c]['municipalities'].items():
        p = f"{SITE}/{m['csv']}"
        d = pd.read_csv(p)
        if 'luminosity_all' in d.columns:  # already converted: restore the all-light column first
            d['luminosity'] = d['luminosity_all']; d = d.drop(columns='luminosity_all')
        gg = g[(g.country == c) & (g.key == key)].set_index('date')
        keep = d.date.isin(gg.index)
        d = d[keep].copy()
        allv = gg.loc[d.date, 'sum_total'].values
        rel = np.abs(allv - d.luminosity.values) / np.maximum(1, d.luminosity.values)
        if len(d) and np.nanmedian(rel) > 0.03: print('WARN mismatch', c, key, np.nanmedian(rel))
        # flare light from the run is subtracted from the published value (the run's all-light sums match the
        # published values to within ~2% at boundary pixels)
        d['luminosity_all'] = d.luminosity
        d['luminosity'] = np.maximum(0, d.luminosity.values - gg.loc[d.date, 'sum_fl2'].values)
        d['method'] = 'bgsub_v1'
        cols = ['date', 'luminosity', 'luminosity_all'] + [k for k in d.columns if k not in ('date', 'luminosity', 'luminosity_all')]
        d[cols].to_csv(p, index=False)
        last_pub = max(last_pub, d.date.max())
    cfg['countries'][c]['data_note'] = COMMON + (
        " Libya has no usable nights in July 2026 (the satellite tiles covering most of the country are missing for that month); "
        "that month is left as a gap." if c == 'libya' else '')
print('last published night', last_pub)

def simp(geom, tol):
    s = shape(geom).buffer(0).simplify(tol, preserve_topology=True)
    r = lambda co: [round(co[0], 4), round(co[1], 4)] if isinstance(co[0], float) else [r(x) for x in co]
    m = mapping(s); return {'type': m['type'], 'coordinates': r(m['coordinates'])}

for c in NEW:
    src = json.load(open(f'{a.vec}/{c}/{c}.json'))
    feats, munis = [], {}
    for f in src['features']:
        name = f['properties']['name']; key = san(name)
        feats.append({'type': 'Feature', 'properties': {'source': 'geoBoundaries gbOpen ADM1', 'id': key, 'name': name},
                      'geometry': simp(f['geometry'], 0.005 if c == 'sudan' else 0.002)})
        gg = g[(g.country == c) & (g.key == key)].copy()
        if gg.empty: print('WARN no data', c, name); continue
        gg = gg[(gg.n_clear / gg.n_px >= 0.8) & (gg.sum_total > 0) & (gg.date <= last_pub)].sort_values('date')
        out = pd.DataFrame({'date': gg.date, 'luminosity': gg.ff.round(4), 'luminosity_all': gg.sum_total.round(4),
                            'method': 'bgsub_v1', 'in_total': 1, 'clear_frac': (gg.n_clear / gg.n_px).round(3)})
        os.makedirs(f'{SITE}/tables/{c}/{key}', exist_ok=True)
        out.to_csv(f'{SITE}/tables/{c}/{key}/data.csv', index=False)
        munis[key] = {'csv': f'tables/{c}/{key}/data.csv', 'method': 'bgsub_v1'}
    json.dump({'type': 'FeatureCollection', 'features': feats}, open(f'{SITE}/maps/{c}.json', 'w'), separators=(',', ':'))
    cfg['countries'][c] = {'displayName': c.capitalize(), 'map': f'maps/{c}.json', 'method': 'bgsub_v1', 'municipalities': munis,
        'data_note': COMMON + " Governorate boundaries: geoBoundaries gbOpen ADM1. Nights are kept when at least 80% of a "
                     "governorate's pixels are cloud-free."}

order = ['syria', 'lebanon', 'jordan', 'iraq', 'egypt', 'sudan', 'libya', 'yemen', 'iran']
cfg['countries'] = {c: cfg['countries'][c] for c in order}
cfg['last_run_date'] = a.run_date
cfg['data_through'] = last_pub[:7]
json.dump(cfg, open(f'{SITE}/config.json', 'w'), indent=2)
print('ok')
