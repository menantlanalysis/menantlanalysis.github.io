#!/usr/bin/env python3
"""Build the website's industrial-zone data files from an industrial-zone/flare run.

Usage:  python tools/build_zone_data.py --src /path/to/iz_flares [--status prototype|final]

Expected input layout (what the iz_flares pipeline writes):
  <src>/geo/zones_<country>.geojson     zone outlines (props: id,name,type,anchor_*,reference,polygon_source,osm_area_km2)
  <src>/geo/flare_points.csv            flare mask v3 points: lat,lon,source(vnf|osm_flare_stack|hotspot),buf_km
  <src>/out_v2/zone_nightly.csv         date,country,zone,n_px,n_clear,n_lit,n_on2,sum_x,sum_x_nofl2,n_px_fl2,n_clear_all,n_lit_all
  <src>/out_v2/gov_nightly.csv          date,country,gov,sum_total,sum_fl2,sum_osm_nofl2,...
Writes (see tables/zones/README.md for the format):
  tables/zones/index.json, tables/zones/outlines.json,
  tables/<country>/zones/{zones.geojson,flares.geojson,national.csv,<zone_id>.csv}
Nothing is committed; swap in a full 2020-2026 run by re-running with its folder.
"""
import argparse, json, os, datetime as dt
import numpy as np, pandas as pd
from shapely.geometry import shape, mapping
from shapely.ops import unary_union

C = ['syria', 'lebanon', 'jordan', 'iraq', 'egypt', 'sudan', 'libya', 'yemen', 'iran', 'turkey', 'saudi_arabia']
NAMES = {c: c.replace('_', ' ').title() for c in C}
ap = argparse.ArgumentParser()
ap.add_argument('--src', default='/workspace/iz_flares')
ap.add_argument('--site', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
ap.add_argument('--status', default='final')
ap.add_argument('--last-month', type=int, default=10, help='YoY compares months 1..N of the last two years')
a = ap.parse_args()
SRC, SITE = a.src, os.path.abspath(a.site)
r4 = lambda x: round(float(x), 4)

def rnd(coords):
    if isinstance(coords[0], (int, float)): return [r4(coords[0]), r4(coords[1])]
    return [rnd(c) for c in coords]
def simp_geom(geom, tol):
    s = shape(geom).simplify(tol, preserve_topology=True)
    m = mapping(s); return {'type': m['type'], 'coordinates': rnd(m['coordinates'])}

def clean(t):
    # drop internal script names from public text
    return t and t.replace('Belal generate_clips.py SITES', 'Project site list')

def pct(a_, b_): return None if not a_ else round(100 * (b_ / a_ - 1), 1)

zn = pd.read_csv(f'{SRC}/out_v2/zone_nightly.csv'); zn['date'] = pd.to_datetime(zn.date.astype(str))
gn = pd.read_csv(f'{SRC}/out_v2/gov_nightly.csv'); gn['date'] = pd.to_datetime(gn.date.astype(str))
zi = pd.read_csv(f'{SRC}/geo/zones_all.csv').set_index('id')
FP = pd.read_csv(f'{SRC}/geo/flare_points.csv')
years = sorted(zn.date.dt.year.unique()); Y0, Y1 = years[-2], years[-1]
LM = a.last_month

index = {'schema_version': 1, 'status': a.status, 'generated': dt.date.today().isoformat(),
         'yoy_period': f'Jan-{["", "Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][LM]} {Y1} vs {Y0}',
         'years': [int(Y0), int(Y1)], 'countries': {}, 'zones': []}
nights = int(zn.date.nunique())
index['sample'] = {'nights': nights, 'first': str(zn.date.min().date()), 'last': str(zn.date.max().date()),
                   'description': a.status == 'prototype' and 'the 3 clearest nights per month, Jan-Oct 2025 and Jan-Oct 2026.' or 'All nights, 2020-2026.'}
index['flare_method'] = ['VIIRS Nightfire (VNF) upstream flare catalogue, 2 km around each site',
                         'OpenStreetMap flare stacks (man_made=flare), 1 km',
                         'persistent hot spots (bright on most nights; not towns or industrial land), 1 km',
                         'zone pixels are removed only if a flare site lies inside the zone']

outl = {}
for c in C:
    os.makedirs(f'{SITE}/tables/{c}/zones', exist_ok=True)
    # ---- zones geojson + per-zone csv
    zg = json.load(open(f'{SRC}/geo/zones_{c}.geojson'))
    feats = []; zrows = []
    for f in zg['features']:
        p = f['properties']; zid = p['id']
        feats.append({'type': 'Feature', 'properties': {'id': zid, 'name': p['name'], 'type': p['type'], 'country': c},
                      'geometry': simp_geom(f['geometry'], 0.0004)})
        d = zn[(zn.country == c) & (zn.zone == zid)].sort_values('date').copy()
        if d.empty: continue
        d['clear_frac'] = d.n_clear_all / d.n_px
        d['rad_per_px'] = np.where(d.n_clear > 0, d.sum_x_nofl2 / d.n_clear.replace(0, np.nan), np.nan)
        d['used'] = ((d.clear_frac >= 0.5) & (d.date.dt.month <= LM)).astype(int)
        out = pd.DataFrame({'date': d.date.dt.strftime('%Y-%m-%d'), 'luminosity': d.sum_x_nofl2.round(2),
                            'luminosity_incl_flares': d.sum_x.round(2), 'rad_per_px': d.rad_per_px.round(3),
                            'n_px': d.n_px, 'n_clear': d.n_clear, 'n_lit': d.n_lit, 'n_flare_px': d.n_px_fl2,
                            'clear_frac': d.clear_frac.round(3), 'used_in_yoy': d.used})
        out.to_csv(f'{SITE}/tables/{c}/zones/{zid}.csv', index=False)
        u = d[d.used == 1].copy(); u['y'] = u.date.dt.year
        u['litshare'] = u.n_lit / u.n_clear.replace(0, np.nan); u['inten'] = u.sum_x_nofl2 / u.n_lit.replace(0, np.nan)
        m = u.groupby('y')[['rad_per_px', 'litshare', 'inten', 'sum_x_nofl2', 'sum_x']].mean(); n = u.groupby('y').size()
        row = {'id': zid, 'name': p['name'], 'type': p['type'], 'country': c, 'lat': r4(zi.loc[zid, 'anchor_lat']), 'lon': r4(zi.loc[zid, 'anchor_lon']),
               'outline': 'box' if str(p.get('polygon_source', '')).startswith('fallback') else 'osm',
               'area_km2': None if str(p.get('polygon_source', '')).startswith('fallback') or pd.isna(zi.loc[zid, 'osm_area_km2']) else float(zi.loc[zid, 'osm_area_km2']),
               'n_px': int(d.n_px.iloc[0]), 'flare_px': int(d.n_px_fl2.max()),
               'reference': p.get('reference'), 'anchor_source': clean(p.get('anchor_source')), 'polygon_source': p.get('polygon_source'),
               'nights_y0': int(n.get(Y0, 0)), 'nights_y1': int(n.get(Y1, 0)),
               'rad_px_y0': None, 'rad_px_y1': None, 'yoy_pct': None, 'lp_litshare': None, 'lp_intensity': None,
               'sum_y0': None, 'sum_y1': None, 'csv': f'tables/{c}/zones/{zid}.csv'}
        if Y0 in m.index and Y1 in m.index and m.loc[Y0, 'rad_per_px'] > 0.05:
            lp = lambda k: None if not (m.loc[Y0, k] > 0 and m.loc[Y1, k] > 0) else round(100 * np.log(m.loc[Y1, k] / m.loc[Y0, k]), 1)
            row.update(rad_px_y0=round(m.loc[Y0, 'rad_per_px'], 2), rad_px_y1=round(m.loc[Y1, 'rad_per_px'], 2),
                       yoy_pct=pct(m.loc[Y0, 'rad_per_px'], m.loc[Y1, 'rad_per_px']), lp_litshare=lp('litshare'), lp_intensity=lp('inten'),
                       sum_y0=round(m.loc[Y0, 'sum_x_nofl2'], 1), sum_y1=round(m.loc[Y1, 'sum_x_nofl2'], 1))
        zrows.append(row)
    json.dump({'type': 'FeatureCollection', 'features': feats}, open(f'{SITE}/tables/{c}/zones/zones.geojson', 'w'), separators=(',', ':'))

    # ---- flares (what is masked) as compact points, flare mask v3
    from shapely.prepared import prep
    from shapely.geometry import Point
    cu = unary_union([shape(f['geometry']).buffer(0) for f in json.load(open(f'{SITE}/maps/{c}.json'))['features']]).buffer(0.03)
    pc = prep(cu); x0, y0, x1, y1 = cu.bounds
    fp_c = FP[(FP.lon >= x0) & (FP.lon <= x1) & (FP.lat >= y0) & (FP.lat <= y1)]
    KIND = {'vnf': 'vnf', 'osm_flare_stack': 'stack', 'hotspot': 'hotspot'}
    pts = [{'type': 'Feature', 'properties': {'kind': KIND.get(r.source, r.source), 'masked': True, 'buf_km': float(r.buf_km)},
            'geometry': {'type': 'Point', 'coordinates': [r4(r.lon), r4(r.lat)]}}
           for r in fp_c.itertuples() if pc.contains(Point(r.lon, r.lat))]
    json.dump({'type': 'FeatureCollection', 'features': pts}, open(f'{SITE}/tables/{c}/zones/flares.geojson', 'w'), separators=(',', ':'))

    # ---- national flare-free series (per night)
    g = gn[gn.country == c]
    nat = g.groupby('date').agg(luminosity=('sum_total', 'sum'), flare=('sum_fl2', 'sum'), industrial_land=('sum_osm_nofl2', 'sum'),
                                n_clear=('n_clear', 'sum'), n_px=('n_px', 'sum')).reset_index()
    nat['clear_frac'] = nat.n_clear / nat.n_px
    nat = nat[nat.clear_frac >= 0.5]                   # nights clear over at least half the country
    nat['luminosity_flarefree'] = nat.luminosity - nat.flare
    nat['flare_share_pct'] = 100 * nat.flare / nat.luminosity
    nat['date'] = nat.date.dt.strftime('%Y-%m-%d')
    nat[['date', 'luminosity', 'luminosity_flarefree', 'industrial_land', 'flare_share_pct', 'clear_frac']].round(3).to_csv(f'{SITE}/tables/{c}/zones/national.csv', index=False)

    # ---- national summary (same rules as analyze.py: gov-level mean nights, Jan..LM)
    g = g[g.date.dt.month <= LM].copy(); g['y'] = g.date.dt.year; g['nofl'] = g.sum_total - g.sum_fl2
    def yoy(col):
        m = g.groupby(['gov', 'y'])[col].mean().unstack().dropna(); return pct(m[Y0].sum(), m[Y1].sum())
    sh = g.groupby('y')[['sum_total', 'sum_fl2', 'sum_osm_nofl2']].sum()
    zs = [r for r in zrows if r['sum_y0']]
    tz = pct(sum(r['sum_y0'] for r in zs), sum(r['sum_y1'] for r in zs)) if zs else None
    index['countries'][c] = {'displayName': NAMES[c], 'n_zones': len(zrows), 'zones': [r['id'] for r in zrows],
        'national': {'yoy_all': yoy('sum_total'), 'yoy_flarefree': yoy('nofl'), 'yoy_industrial_land': yoy('sum_osm_nofl2'), 'yoy_tracked_zones': tz,
                     'flare_share_y0': round(100 * sh.loc[Y0, 'sum_fl2'] / sh.loc[Y0, 'sum_total'], 2), 'flare_share_y1': round(100 * sh.loc[Y1, 'sum_fl2'] / sh.loc[Y1, 'sum_total'], 2),
                     'industrial_share_y1': round(100 * sh.loc[Y1, 'sum_osm_nofl2'] / sh.loc[Y1, 'sum_total'], 2), 'nights': int(g.date.nunique())},
        'center': [r4(np.mean([r['lon'] for r in zrows])), r4(np.mean([r['lat'] for r in zrows]))]}
    index['zones'] += zrows

    # ---- simplified country outline for the 3D/overview scenes
    try:
        mg = json.load(open(f'{SITE}/maps/{c}.json'))
        u = unary_union([shape(f['geometry']).buffer(0) for f in mg['features']]).simplify(0.04, preserve_topology=True)
        geoms = [u] if u.geom_type == 'Polygon' else list(u.geoms)
        outl[c] = [rnd([list(p) for p in gm.exterior.coords]) for gm in geoms if gm.area > 0.05]
    except Exception as e: print('outline', c, e)

os.makedirs(f'{SITE}/tables/zones', exist_ok=True)
json.dump(index, open(f'{SITE}/tables/zones/index.json', 'w'), separators=(',', ':'))
json.dump(outl, open(f'{SITE}/tables/zones/outlines.json', 'w'), separators=(',', ':'))
print('zones', len(index['zones']), 'status', a.status)
