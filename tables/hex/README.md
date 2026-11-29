# Fine-resolution light tiles (hex grid)

Used by the 3D night scape (`js/v2-hexlayer.js`, `js/v2-nightscape.js`) and, via `districts.json`, by the district
table on country pages (`js/v2-country-districts.js`). Built by `tools/build_hex_tiles.py`.

**Status:** all nine countries, Jan 2020 – Oct 2026, from the flare-mask-v3 run of the VNP46A1 nightly tiles
(`--source hexexport`: per tile-month sums of background-subtracted radiance and clear-night counts). Values are
flare-free: pixels in flare mask v3 count as 0. Levels r5 and r6 everywhere; r7 everywhere too, but in Iraq, Sudan,
Yemen, Egypt, Iran and Libya the same rule uses 0.8 nW/cm²/sr instead (`--lit-min 7:0.8`), to keep the
files small. `meta.json` lists `gaps`: months with no satellite data for the country, stored as "no light" and drawn
as blank by the page (Libya, Jul 2026: tiles h18v05, h18v06, h19v05, h19v06 are missing for that month).
Population (`pop`) is not supplied in this run (all 0); Libya has no district file (no ADM2 in geoBoundaries).

## Grid
Pointy-top hexagons on a local equirectangular plane — the same plane the 3D scape draws in:
`x = (lon − 36) · 99.1868 km`, `y = (lat − 27) · 110.57 km`. No H3 dependency; radii match H3 edge lengths.

| level | H3 equivalent | hex radius | typical use |
|---|---|---|---|
| r5 | res 5 | 8.54 km | whole-region view (phones) |
| r6 | res 6 | 3.23 km | default region view and country fly-to |
| r7 | res 7 | 1.22 km | city close-ups (camera distance < 9) |

Each level is aggregated **directly from the pixels** (not nested). A cell value is the **area-weighted mean radiance
over the whole hex footprint** (nW/cm²/sr); flare, border-buffer and outside-country pixels count as 0 but stay in the
denominator. Missing months are interpolated (except `gaps`), then a 3-month centred mean is applied. Cells at or above `LIT_MIN = 0.12` in fewer than 30% of
months and fewer than 9 of the last 12 months are dropped (unlit land and transient specks have no column).

## Files
```
tables/hex/index.json                    {countries: [...]} — what the scape loads first
tables/hex/<country>/meta.json           months, levels (cells, bytes), quantisation, baseline, provenance
tables/hex/<country>/r5.bin.gz  r6.bin.gz  r7.bin.gz
tables/<country>/districts.json          ADM2 monthly series (geoBoundaries gbOpen, CC BY 3.0 IGO)
```
Each `.bin.gz` is a gzip'd little-endian binary (read in the browser with `DecompressionStream("gzip")`), n = cells:
```
q  int16[n]            axial column of the hex
r  int16[n]            axial row
v  uint16[months][n]   log-quantised light (0 = none):  v = 0.02 · exp((q−1)/65534 · ln(2000/0.02))
flare_pct uint8[n]     % of the footprint that is masked flare
(pad to 4 bytes)
pop  uint32[n]         people in the footprint (GHS-POP) — 0 if not supplied
district uint16[n]     index into districts.json "districts" (65535 = none)
```
Hex centre: `x = R·√3·(q + r/2)`, `y = 1.5·R·r` (km, on the plane above). Baseline for "since" mode: first 12 months of the
tile (`meta.baseline`) — "since 2020" once the full run covers 2020.

## Build
```
# current site data (flare mask v3, 2020-01..2026-10), one call per country:
/workspace/geo_venv/bin/python tools/build_hex_tiles.py --country syria --source hexexport --src <hex_export>/npz \
    --status final --geob /workspace/hexwork/geob --levels 5,6,7 [--lit-min 7:0.8] [--gaps 2026-07]
# older inputs:
/workspace/geo_venv/bin/python tools/build_hex_tiles.py --country syria --source tif \
    --src /workspace/arab_growth/geo_model/composites --masks /workspace/arab_growth/geo_model/masks \
    --geob /workspace/hexwork/geob --note "EOG SVDNB nightly (monthly composites), 2023-01..2025-11, prototype"
# full run, sparse lit-pixel cache:
python tools/build_hex_tiles.py --country iran --source npz --src /path/to/litpixel_cache --levels 5,6 --status final
```
Needs numpy, pandas, shapely, geopandas, rasterio. `--geob` is a folder with `<ISO3>-ADM2.geojson` (geoBoundaries
simplified). It also (re)writes `tables/hex/index.json`.

## Input contract (what the full recompute should hand over)
Unit everywhere: background-subtracted monthly mean radiance, nW/cm²/sr, per 15″ (~0.46 km) VIIRS pixel; an absent
pixel counts as 0.

* `--source tif` — `<src>/<country>_<YYYY-MM>_mean.tif` (float32, EPSG:4326), plus optional masks:
  `country_<c>.tif` (1 = inside), `strata_<c>.tif` (6 = flare, 7 = border buffer excluded), `pop_<c>.tif` (persons/pixel).
* `--source npz` — `<src>/<country>/<YYYY-MM>.npz` with equal-length arrays `lon`, `lat` (float32, pixel centres),
  `rad` (float32), optional `flare` (uint8, 1 = inside a flare/border mask); optional `<src>/<country>/static.npz`
  with `pop_lon`, `pop_lat`, `pop`. Pixels are snapped to the 15″ grid. Without a country mask raster, pixels are
  clipped to the union of the governorate polygons in `maps/<country>.json`. The npz layout is a proposal: the full-run
  exporter must write it (or just drop the monthly GeoTIFFs and use `--source tif`).

## Size budget (GitHub Pages)
Syria, 35 months: r5 33 KB, r6 187 KB, r7 1.2 MB (gz). Payload grows with area and months, so for 82 months
(2020-01 … 2026-10) expect Syria r7 ≈ 2.7 MB. Iran / Libya / Egypt are 5–9× larger: build them with
`--levels 5,6` (r6 only a few MB) and keep r7 for cities only, or raise `LIT_MIN` for r7. The scape loads one
level per country on demand, never all of them, and falls back to the highest level a country ships.

## Known gaps
* Libya has no ADM2 in geoBoundaries → no district table.
* Months outside a tile's range show governorate prisms (the HUD says so) rather than extrapolating.
* Heights per level (`HMAX` in `v2-hexlayer.js`) were tuned by eye.

## Packed tiles (`"pack": "dz16-v1"` in meta.json)

The `.bin.gz` tiles are re-packed by `python tools/pack_web_data.py hex` (lossless, ~20% smaller after gzip):
after un-gzipping, the month-by-month light codes are stored as zig-zag differences, low bytes then high bytes.
`build_hex_tiles.py` writes the plain layout; run `tools/pack_web_data.py` after each monthly build and commit the result.
The page reads either layout (it checks `meta.pack`), so a missed repack only costs bytes, never correctness.
