# Industrial-area data format

Written by `tools/build_zone_data.py` from an industrial-zone / flare run (`--src <run folder>`).
The pages read these files directly; replacing them with the output of the full 2020-2026 run needs no code change.

`index.json` is the only file the overview page needs.

| File | Content |
|---|---|
| `tables/zones/index.json` | `schema_version`, `status` (`prototype` shows the "Preliminary" notice; use `final` to hide it), `years` [prior, latest], `yoy_period`, `sample` {nights, first, last, description}, `flare_method` [text], `countries.<c>` {displayName, n_zones, zones[], center, national{yoy_all, yoy_flarefree, yoy_industrial_land, yoy_tracked_zones, flare_share_y0, flare_share_y1, industrial_share_y1, nights}}, `zones[]` {id, name, type, country, lat, lon, area_km2, n_px, flare_px, rad_px_y0, rad_px_y1, yoy_pct, lp_litshare, lp_intensity, sum_y0, sum_y1, nights_y0, nights_y1, reference, anchor_source, polygon_source, csv} |
| `tables/zones/outlines.json` | `{country: [ring, ...]}`, simplified country outlines (lon, lat) for the 3D scenes |
| `tables/<country>/zones/zones.geojson` | Zone outlines (simplified OSM polygons). Properties: `id`, `name`, `type`, `country` |
| `tables/<country>/zones/<zone_id>.csv` | One row per night: `date, luminosity` (flares removed, summed nW), `luminosity_incl_flares`, `rad_per_px` (nW per clear pixel, flares removed), `n_px, n_clear, n_lit, n_flare_px, clear_frac, used_in_yoy, trend, trend_lo, trend_hi` |
| `tables/<country>/zones/flares.geojson` | Points the flare mask is built from. `kind`: `vnf` (VIIRS Nightfire upstream catalogue, 2 km), `stack` (OSM man_made=flare, 1 km), `hotspot` (persistent hot spot, 1 km), `buf_km`. Flare mask v3: all are removed (`masked` true) |
| `tables/<country>/zones/national.csv` | One row per night clear over at least half the country: `date, luminosity` (all), `luminosity_flarefree`, `industrial_land` (OSM industrial land, flares removed), `flare_share_pct`, `clear_frac` |

Zone types: `industrial_city`, `industrial_estate`, `refinery_petchem`, `heavy_industry`, `sez`, `free_zone`, `port_industrial`.

`trend`, `trend_lo`, `trend_hi` (nW per clear pixel) are added by `python tools/pack_web_data.py zones`, which must run after this build (the build rewrites the CSVs without them): a robust LOESS curve through the nights with `used_in_yoy = 1` (local-linear, tricube, 75-day half-width) and the 90% band of that curve, evaluated on every row's date; blank where there are too few nights. The zone chart plots them; if a CSV lacks them the page smooths in the browser instead.

Year-over-year rule: nights from January to `--last-month` (default October), kept if at least half of the zone's pixels were clear; `rad_per_px` is averaged per year, change = latest / prior - 1. `lp_intensity` and `lp_litshare` split the change (log points) into brighter lit pixels versus more lit area.
