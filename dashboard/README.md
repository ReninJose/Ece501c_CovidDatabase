# COVID dashboard

A read-only dashboard for `database/covid.db`. This milestone has one view: a US map of cumulative
reported COVID-19 deaths per 100,000 for each county area in the 50 states and DC, on one date.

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

On startup it logs snapshot coverage and map coverage for the last date in the data.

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

The response is a GeoJSON `FeatureCollection` with one point per county area that has a valid point, plus `meta`:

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

### `GET /api/health`

Returns the data's date range and whether the point file loaded.

## Definitions

- **Deaths per 100,000** = cumulative reported deaths ÷ April 2020 population (`county_demographic.date = '2020-04-01'`) × 100,000. The API returns it unrounded.
- **Missing values are not zero.** `status` is one of:
  - `reported`: a row exists with values.
  - `no_row`: there is no `covid` row for that date.
  - `null_value`: a row exists but `cases` or `deaths` is NULL.

  Missing values are JSON `null`. The map draws them as hollow gray rings. A reported 0 is a filled circle in the first colour bin.
- **Snapshot coverage** counts county areas in the 50 states and DC that have a `covid` row on the date.
- **Map coverage** counts those snapshot areas that also join, by five-digit FIPS, to a point with a valid GEOID (exactly five digits, stored as text) and valid coordinates.
  - The API also reports, from the point file: duplicate GEOIDs (dropped rather than guessed), invalid GEOIDs or coordinates, points with no database county, and points outside the scope (Puerto Rico).
  - If the point file is missing or unreadable, `verified` is `false` and the counts are `null`.

FIPS codes are always text: `state_fips || county_fips` in SQL, and GEOID read as a string from the point file. They are never converted to numbers, so leading zeros are kept (`01001`).

## Using the map

- **Hover** (mouse) over a county to show its details.
- **Click or tap** a county to pin its details. A pinned popup stays open until you close it (×), press Escape, or click or tap empty map. If you change the date, it shows the new date's values.
- **Clusters:** at zoom 5 and below, nearby county points are grouped into gray circles that show only how many counties they hold, not a rate. Click or tap a cluster to zoom to level 6. Points are never clustered above zoom 5, so at level 6 each county in the cluster is its own point, with its colour or no-data ring, tooltip and pinning.

## Data sources

- **COVID-19:** New York Times `us-counties`, loaded by `load.py`.
- **Population and land area:** U.S. Census Bureau PEP vintage 2023, loaded by `load.py`.
- **County points** (`backend/data/county_points.geojson`): U.S. Census Bureau 2023 Gazetteer, counties. These are internal points (`INTPTLAT`, `INTPTLONG`), not polygons. It is the same county vintage as the database, including Connecticut's planning regions. To rebuild it:

  ```bash
  python dashboard/backend/build_county_points.py   # downloads from www2.census.gov
  ```

  The file records the source URL and the SHA-256 of the source text in its `source` member.

## Basemap

The basemap is OpenFreeMap "Positron" (`https://tiles.openfreemap.org/styles/positron`), built from OpenStreetMap data. It is free and needs no API key, but it **needs internet access**. Without it, the map falls back to a plain background with a notice, and every county point still renders. The API and all the data are local.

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

The 20 database FIPS codes with no row never appear in the NYT data. They do have points, so the map draws them as hollow rings:

- Alaska: `02060 02063 02066 02105 02164 02282`
- Connecticut planning regions: `09110`–`09190`
- New York City boroughs: `36005 36047 36061 36081 36085`

Aleutians West (`02016`) has a valid longitude of +179.62, west of the antimeridian, so it is drawn at the far edge of the map.
