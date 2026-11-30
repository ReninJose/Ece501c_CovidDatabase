# COVID dashboard

A read-only dashboard for `database/covid.db`. This milestone has one view: a county choropleth of
cumulative reported COVID-19 deaths per 100,000 for each county area in the 50 states and DC, on one date,
with Alaska and Hawaii insets.

- `backend/`: FastAPI API. It opens the database with `mode=ro` and `PRAGMA query_only=ON`, so it cannot write to it.
- `frontend/`: React + TypeScript + Vite, with MapLibre GL JS for the map.

## Requirements

- Python: the project `.venv` (see the root `README.md`). `fastapi` and `uvicorn` are already in the root `requirements.txt`.
- Node **22.12 or later**. `frontend/.nvmrc` pins **22.23.5**, and `frontend/.npmrc` sets `engine-strict=true`, so `npm install` refuses an older Node.
- `database/covid.db`, already loaded (see the root `README.md`).
- Internet access, for the basemap only (see [Basemap](#basemap)).

## Run

Run the two servers in two terminals.

API, from the project root:

```bash
source .venv/bin/activate
uvicorn dashboard.backend.main:app --port 8000
```

On startup it logs snapshot, point and boundary coverage for the last date in the data.

Frontend:

```bash
cd dashboard/frontend
nvm install       # once: installs the version in .nvmrc
nvm use
npm ci            # installs the exact versions in package-lock.json
npm run dev       # http://127.0.0.1:5173, /api is proxied to port 8000
```

Other scripts: `npm run typecheck` and `npm run build` (writes `dist/`).

## API

### `GET /api/snapshot?date=YYYY-MM-DD`

`date` is optional and defaults to the last date in the data (2023-03-23). A malformed date, or one outside the data range (2020-01-21 to 2023-03-23), returns 422.

The response is a GeoJSON `FeatureCollection` with one feature per county area in scope (3,144), plus `meta`. A feature's `geometry` is its point, or `null` if it has no valid point. The map joins these features to `/api/boundaries` by `properties.fips`.

```json
{
  "type": "FeatureCollection",
  "meta": {
    "date": "2023-03-23",
    "date_range": ["2020-01-21", "2023-03-23"],
    "population_date": "2020-04-01",
    "scope": "50 states + DC",
    "snapshot_coverage": {"county_areas": 3144, "with_row": 3124, "without_row": 20,
                          "without_row_fips": [{"fips": "36061", "name": "New York County", "state": "NY", "reason": "..."}]},
    "map_coverage": {"verified": true, "reason": null, "snapshot_areas": 3124, "joined": 3124,
                     "snapshot_fips_without_point": [], "invalid_geoid": [], "invalid_coordinates": [],
                     "duplicate_geoid": [], "points_total": 3222, "points_outside_scope": 78,
                     "points_without_db_county": []},
    "boundary_coverage": {"verified": true, "reason": null, "source": {"...": "..."},
                          "snapshot_areas": 3124, "joined": 3124,
                          "snapshot_fips_without_boundary": [], "boundaries_without_snapshot_county": [],
                          "missing_data_fips": ["02060", "...", "36085"], "boundaries_total": 3144,
                          "duplicate_geoid": [], "invalid_geoid": [], "invalid_geometry": []},
    "sources": {"...": "..."}
  },
  "features": [
    {"type": "Feature", "geometry": {"type": "Point", "coordinates": [-112.49893, 33.345176]},
     "properties": {"fips": "04013", "name": "Maricopa County", "state": "AZ", "status": "reported",
                    "cases": 1533874, "deaths": 18877, "population": 4425102,
                    "deaths_per_100k": 426.589}}
  ]
}
```

### `GET /api/boundaries`

County boundaries for the 50 states and DC, as GeoJSON (`application/geo+json`, gzip-compressed, about 0.3 MB). Each feature has `properties.geoid` (five-digit text), `name` and `usps`. The file is validated at startup; features with an invalid GEOID or geometry, or a duplicate GEOID, are left out and reported in `boundary_coverage`. Returns 503 if the boundary file is missing or unreadable.

### `GET /api/health`

Returns the data's date range and whether the point and boundary files loaded.

## Definitions

- **Deaths per 100,000** = cumulative reported deaths ÷ April 2020 population (`county_demographic.date = '2020-04-01'`) × 100,000. The API returns it unrounded.
- **Missing values are not zero.** `status` is one of:
  - `reported`: a row exists with values.
  - `no_row`: there is no `covid` row for that date.
  - `null_value`: a row exists but `cases` or `deaths` is NULL.

  Missing values are JSON `null`. The map fills those counties neutral gray. A reported 0 is filled with the lightest gold.
- **Snapshot coverage** counts county areas in the 50 states and DC that have a `covid` row on the date.
- **Map coverage** counts those snapshot areas that also join, by five-digit FIPS, to a point with a valid GEOID (exactly five digits, stored as text) and valid coordinates.
  - The API also reports, from the point file: duplicate GEOIDs (dropped rather than guessed), invalid GEOIDs or coordinates, points with no database county, and points outside the scope (Puerto Rico).
  - If the point file is missing or unreadable, `verified` is `false` and the counts are `null`.
- **Boundary coverage** counts snapshot areas that join, by five-digit FIPS text, to a valid county boundary. The map colours a county by this join:
  - joined, with a value: the colour of its range;
  - joined, but no row or a NULL value on the date (`missing_data_fips`): neutral gray;
  - not joined (`snapshot_fips_without_boundary`, `boundaries_without_snapshot_county`): no fill.

FIPS codes are always text: `state_fips || county_fips` in SQL, and GEOID read as a string from the point and boundary files. They are never converted to numbers, so leading zeros are kept (`01001`).

## Using the map

- **Colours:** deaths per 100,000, with the same five ranges on every date. Ranges include the lower bound and exclude the upper bound.

  | Range | 0–<250 | 250–<400 | 400–<550 | 550–<700 | 700+ | Rate unavailable |
  |---|---|---|---|---|---|---|
  | Fill | `#f1d277` | `#eca94f` | `#de7337` | `#bd3a2b` | `#86141e` | `#a6a6a6` |

  Gray (Rate unavailable) indicates a missing record or a missing value needed to calculate the rate. A reported rate of zero appears in the lightest gold.
- **Hover** (mouse) over a county to outline it and show its details.
- **Click or tap** a county to pin its details and outline it in black. The pin stays until you close it (×), press Escape, or click or tap empty map.
- **Changing the date** recolours the counties and updates the pinned details. The map does not move.
- **Zoom and pan** the main map; **Reset map view** returns all three maps to their starting view.
- **Alaska and Hawaii insets** (lower left) are fixed views. Hover, click and tap work in them as on the main map. Alaska and Hawaii are also on the main map if you pan there.

## Timeline

**Play timeline** (next to the date picker) steps through 39 monthly frames: the first date in the data (2020-01-21), then the 23rd of each month through the last date (2023-03-23). A frame is shown every 850 ms, so a run takes about 33 s; the last frame stays on screen and the button becomes **Replay**.

- **Pause** stops on the current frame; **Resume** continues from the next frame after the date on screen, including a date you picked by hand.
- Frames come from `/api/snapshot`, one request at a time: the next frame is fetched while the current one is shown. A slow request holds the current frame (no blank map, no catch-up); a failed one pauses playback with a notice, and Resume retries it.
- Picking a date cancels any pending frame, and Play cancels a pending manual date, so a late response never replaces what you chose.
- The camera, legend and ranges never change; the pinned county's details update with each frame. Fills switch instantly (MapLibre does not animate feature-state colour changes), so reduced-motion settings need no special handling.

## Data sources

- **COVID-19:** New York Times `us-counties`, loaded by `load.py`.
- **Population and land area:** U.S. Census Bureau PEP vintage 2023, loaded by `load.py`.
- **County points** (`backend/data/county_points.geojson`): U.S. Census Bureau 2023 Gazetteer, counties. These are internal points (`INTPTLAT`, `INTPTLONG`), not polygons. It is the same county vintage as the database, including Connecticut's planning regions. To rebuild it:

  ```bash
  python dashboard/backend/build_county_points.py   # downloads from www2.census.gov
  ```

  The file records the source URL and the SHA-256 of the source text in its `source` member.
- **County boundaries** (`backend/data/county_boundaries.geojson`): U.S. Census Bureau, Cartographic Boundary Files, Counties, **2023**, **1:20,000,000** (`cb_2023_us_county_20m`, KML edition), from `https://www2.census.gov/geo/tiger/GENZ2023/kml/cb_2023_us_county_20m.zip` (ZIP SHA-256 `2d98e37f493599c29f0626afef4b1a2cd41b0649f9a330bb5c7dd90320a14394`). It is the same vintage as the database's county list, so Connecticut's nine planning regions (`09110`–`09190`) are present. The build keeps the 50 states and DC (3,144 counties) and drops Puerto Rico. It keeps GEOID as text and rounds coordinates to 4 decimals. It also shifts the Aleutians' positive longitudes by −360 so Alaska is drawn as one shape. To rebuild it:

  ```bash
  python dashboard/backend/build_county_boundaries.py   # downloads from www2.census.gov
  ```

## Basemap

The basemap is OpenFreeMap "Positron" (`https://tiles.openfreemap.org/styles/positron`), built from OpenStreetMap data. It is free and needs no API key, but it **needs internet access**. Without it, the map falls back to a plain background with a notice, and every county fill still renders. The insets never use the basemap. County fills sit under the basemap's state borders and place labels. The API and all the data are local.

## Coverage on 2023-03-23 (verified)

| | Count |
|---|---|
| County areas (database FIPS codes), 50 states + DC | 3,144 |
| Snapshot coverage (database FIPS codes with a row on the date) | **3,124** |
| Unmatched database FIPS codes: no row on the date | 20 |
| Map coverage (snapshot areas joined to a valid point by five-digit FIPS) | **3,124 of 3,124** |
| Unmatched database FIPS codes: snapshot area with no valid point | 0 |
| Unmatched point GEOIDs: no database FIPS code | 0 |
| Duplicate GEOIDs, invalid GEOIDs, invalid coordinates | 0, 0, 0 |

Boundary coverage on the same date: **3,124 of 3,124** snapshot areas join to a county boundary. No snapshot FIPS lacks a boundary, and no boundary lacks a database county (so nothing is left uncoloured). There are no duplicate or invalid GEOIDs and no invalid geometry.

The 20 database FIPS codes with no row never appear in the NYT data. They do have boundaries, so the map fills them gray:

- Alaska: `02060 02063 02066 02105 02164 02282`
- Connecticut planning regions: `09110`–`09190`
- New York City boroughs: `36005 36047 36061 36081 36085`

Aleutians West (`02016`) has a point at longitude +179.62, west of the antimeridian. In the boundary file its longitudes east of 180° are shifted by −360, so it spans −187.5 to −166.1 and sits next to the rest of Alaska.
