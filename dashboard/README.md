# COVID dashboard

A read-only dashboard for `database/covid.db`, with four tabs:

- **U.S. Map** (`#/map`): a county choropleth of cumulative reported COVID-19 deaths per 100,000 for each
  county area in the 50 states and DC, on one date, with Alaska and Hawaii insets and timeline playback.
- **County Trends** (`#/trends`): weekly net reported cases per 100,000 residents for up to eight counties,
  as a line chart with a summary table.
- **Arizona Waves** (`#/waves`): the report's four fixed Arizona windows (Analysis 2) as a 15 × 4 heatmap.
- **Population Density** (`#/density`): the report's density comparison, December 31, 2020 to December 26, 2021
  (Analysis 3), as a scatter plot on a log-scale density axis.

- `backend/`: FastAPI API. It opens the database with `mode=ro` and `PRAGMA query_only=ON`, so it cannot write to it.
- `frontend/`: React + TypeScript + Vite, with MapLibre GL JS for the map and Plotly
  (`plotly.js-basic-dist-min` 4.3.0) for the trends and density charts. Plotly is a separate chunk, loaded
  only when one of those charts is opened. The Arizona Waves heatmap is an HTML table of buttons (the basic
  Plotly build has no heatmap trace), so hover, tap and keyboard all select a cell.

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

API tests (standard library only), with the API running, from the project root:

```bash
python -m unittest dashboard.backend.test_trends dashboard.backend.test_analyses -v   # TRENDS_API=http://127.0.0.1:8001 for another port
```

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

### `GET /api/trends?fips=04019&fips=04013&start=YYYY-MM-DD&end=YYYY-MM-DD`

Weekly net reported cases per 100,000 residents (see [Definitions](#definitions)) for every Sunday in
`[start, end]`.

- `fips`: required, 1 to 8 values (repeat the parameter). Each must be a five-digit FIPS code **as text** for
  a county area in the 50 states + DC. Duplicates are dropped; the response keeps the request order.
- `start`, `end`: optional, default to the first and last date in the data (2020-01-21, 2023-03-23). Each
  must be a real calendar date in that range, and `start` must not be after `end`.
- Anything else returns **422** with a `detail` message (malformed or unknown FIPS, more than 8 counties,
  a malformed or impossible date such as 2021-02-30, a date out of range, `start` after `end`).
- A range with no Sunday (for example Monday 2021-06-07 to Saturday 2021-06-12) returns 200 with empty `weeks`.
- All values are bound parameters; the FIPS list is passed as one JSON array parameter (`json_each`).
  The SQL is `backend/sql/trends.sql`.

Example: `/api/trends?fips=04019&start=2021-05-30&end=2021-06-13` (values checked against SQLite; `meta` shortened):

```json
{
  "meta": {"start": "2021-05-30", "end": "2021-06-13", "date_range": ["2020-01-21", "2023-03-23"],
           "population_date": "2020-04-01", "week_end_weekday": "Sunday", "...": "..."},
  "series": [{
    "fips": "04019", "name": "Pima County", "state": "AZ", "population": 1043435,
    "weeks": [
      {"week_end": "2021-05-30", "net_cases": 591, "rate_per_100k": 56.639848193706364, "status": "reported"},
      {"week_end": "2021-06-06", "net_cases": -24, "rate_per_100k": -2.3000953581200556, "status": "reported"},
      {"week_end": "2021-06-13", "net_cases": 130, "rate_per_100k": 12.458849856483633, "status": "reported"}
    ]
  }]
}
```

The 2021-06-06 week is a downward revision: cumulative cases went from 116,874 (2021-05-30) to 116,850.

`status` says why a value is `null`; `net_cases` and `rate_per_100k` are `null` only when they cannot be computed:

| `status` | Meaning | `net_cases` | `rate_per_100k` |
|---|---|---|---|
| `reported` | rows on t and t−7 with cases, and a population | number (may be 0 or negative) | number (may be 0 or negative) |
| `no_end_row` | no `covid` row on the Sunday t | `null` | `null` |
| `no_start_row` | no `covid` row exactly 7 days earlier | `null` | `null` |
| `null_cases` | a row exists but `cases` is NULL | `null` | `null` |
| `no_population` | no April 2020 population (or ≤ 0) | number | `null` |

For example, Pima's first row is 2020-03-09, so the week ending 2020-03-08 is `no_end_row` and the week ending
2020-03-15 is `no_start_row` (there is no row on 2020-03-08). The database has no NULL `cases` and no missing
population, so the last two statuses are covered only by a unit test.

### `GET /api/waves`

Report Analysis 2. Runs `report/sql/a2_windows.sql` and `report/sql/a2_county_ranks.sql` unchanged (read from
`report/sql/`, not copied), once at startup.

- `windows`: the four windows (`label`, `t0`, `t1`, `duration_days`), with Arizona pooled rates.
- `counties`: the 15 Arizona counties, each with one entry per wave: `net_cases`, `rate_per_100k`
  (net reported cases per 100,000 over the **full window**), `avg_weekly_rate` (`rate_per_100k × 7 / days`),
  `rank` (within that wave, 1 = highest) and `rank_change` (previous wave's rank − this rank; `null` for W1).

The windows run 70 to 203 days, so only the weekly rate compares across windows. Within one wave both rates give
the same ranking.

### `GET /api/density`

Report Analysis 3. Runs `report/sql/a3_density.sql` and `report/sql/a3_coverage.sql` unchanged, once at startup.

- `points`: the 3,124 eligible counties (`density` = people per km², April 2020; `rate_per_100k`; `arizona`).
- `coverage`: `{"eligible": 3124, "denominator": 3144}`.
- `excluded`: the 20 county areas without case rows on both dates, with a reason (9 Connecticut planning
  regions, the 5 New York City boroughs, 6 Alaska areas).
- `spearman_rho` and density `quintiles`, computed the same way as `report/analysis/run_analyses.py`
  (average ranks for ties; equal-count quintiles by density).

### `GET /api/counties`

Every county area in the 50 states + DC (3,144), for the County Trends selector: `[{"fips": "01001", "name": "Autauga County", "state": "AL", "population": ...}]`, sorted by state, then name. `population` is April 2020.

### `GET /api/boundaries`

County boundaries for the 50 states and DC, as GeoJSON (`application/geo+json`, gzip-compressed, about 0.3 MB). Each feature has `properties.geoid` (five-digit text), `name` and `usps`. The file is validated at startup; features with an invalid GEOID or geometry, or a duplicate GEOID, are left out and reported in `boundary_coverage`. Returns 503 if the boundary file is missing or unreadable.

### `GET /api/health`

Returns the data's date range and whether the point and boundary files loaded.

## Definitions

- **Deaths per 100,000** = cumulative reported deaths ÷ April 2020 population (`county_demographic.date = '2020-04-01'`) × 100,000. The API returns it unrounded.
- **Weekly net reported cases per 100,000** (County Trends): for each Sunday t, (C(t) − C(t−7)) ÷ April 2020
  population × 100,000, where C is cumulative reported cases and t−7 is exactly seven calendar days earlier.
  The same definition as `report/sql/a1_weekly.sql`. Notes:
  - C(t−7) may fall before the requested start date.
  - No interpolation: if either row is missing, the week has no value (`null`), shown as a break in the line.
  - A reported 0 stays 0, and negative weeks (downward revisions by the source) are kept, not clamped.
  - The API returns it unrounded; the chart and table round to one decimal.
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
- **View County Trends** in pinned details pauses playback and opens County Trends for that county (see [Map ↔ County Trends](#map--county-trends)).
- **Changing the date** recolours the counties and updates the pinned details. The map does not move.
- **Typing a date:** the map loads only once the date is complete and within the data range. While you type a
  year (0002, 0020, 0202…) or the date is out of range, nothing is requested and the field shows a warning
  border; leaving the field then restores the loaded date. Calendar picks and arrow-key steps within the range
  load at once. County Trends' start and end fields work the same way.
- **Zoom and pan** the main map; **Reset map view** returns all three maps to their starting view.
- **Alaska and Hawaii insets** (lower left) are fixed views. Hover, click and tap work in them as on the main map. Alaska and Hawaii are also on the main map if you pan there.

## Timeline

**Play timeline** (next to the date picker) steps through 39 monthly frames: the first date in the data (2020-01-21), then the 23rd of each month through the last date (2023-03-23). A frame is shown every 850 ms, so a run takes about 33 s; the last frame stays on screen and the button becomes **Replay**.

- **Pause** stops on the current frame; **Resume** continues from the next frame after the date on screen, including a date you picked by hand.
- Frames come from `/api/snapshot`, one request at a time: the next frame is fetched while the current one is shown. A slow request holds the current frame (no blank map, no catch-up); a failed one pauses playback with a notice, and Resume retries it.
- Picking a date cancels any pending frame, and Play cancels a pending manual date, so a late response never replaces what you chose.
  A date typed during playback pauses it once the date is complete; a partial year does not pause playback, and frames do not overwrite it.
- The camera, legend and ranges never change; the pinned county's details update with each frame. Fills switch instantly (MapLibre does not animate feature-state colour changes), so reduced-motion settings need no special handling.

## County Trends

- **Open it** from the tab bar, from a link (`#/trends?counties=04019,04013&start=2021-01-03&end=2022-06-26`),
  or from the map: **View County Trends** in a pinned county's details opens the tab with only that county
  selected, over the full date range.
- **Defaults:** Pima, Maricopa and Coconino (AZ), over the whole data range. **Reset filters** returns to them.
- **Counties:** search by county name, state code or FIPS (`king wa`, `pima`, `04019`); arrow keys and Enter
  pick a match, Backspace in the empty box removes the last county. Up to 8 counties. Each county keeps its
  colour while it stays selected.
- **Dates:** start and end are limited to the data range. Weeks end on Sundays.
- **Chart:** weekly net reported cases per 100,000 residents. Hover (or tap) a point for the county, the
  week-ending date and the rate. The zero line is drawn, so negative weeks are visible below it. A missing
  week breaks the line instead of joining or zero-filling it; an isolated week between two gaps is drawn as a dot.
- **Summary table** below the chart, per county: weeks with data, weeks without a rate, peak week ending, peak weekly cases per 100,000, and negative weeks.
- **Empty and error states:**
  - "No county selected".
  - "No weeks in this range" when the range contains no Sunday.
  - "No computable rate" when none of the selected counties has a rate. If only some lack one, they are
    listed under the chart.
  - "Check the dates" for a start after the end, a date out of range or an invalid date in a link.
  - A link with unknown or malformed codes, or more than 8 counties, shows which codes were ignored.
- **The URL** follows the filters (without adding history entries), so a view can be bookmarked or shared.
  The County Trends tab link returns to the last filters used.

### Map ↔ County Trends

- Leaving the map by any route (tab bar, **View County Trends**, Back button, a link) pauses timeline playback;
  the pending frame is dropped, so the date on screen is the one you return to.
- The map stays mounted, off-stage at its normal size, while County Trends is shown. Returning keeps the
  loaded date, the centre and zoom, and the pinned county and its details.
  - It is not hidden with `display: none`: MapLibre would resize a hidden map to 0×0, which changes its zoom.
  - Every element inside the off-stage map is forced hidden. MapLibre's expanded attribution sets
    `visibility: visible`, which would otherwise show through over County Trends.
- Opening `#/trends`, `#/waves` or `#/density` directly does not load the map or its data until the U.S. Map tab is opened.
- The same holds for Arizona Waves and Population Density: the map stays mounted off-stage, and the County
  Trends tab link keeps its last filters. Their data is fetched once per page load.
- Escape unpins a county only while the map is shown.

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

## County Trends verification (2026-11-29)

**API** (`python -m unittest dashboard.backend.test_trends`, 19 tests, all pass):

- **Default series vs the saved report.** For Pima, Maricopa and Coconino over the full range, every week with
  a rate matches `report/results/a1_weekly.csv`: the same week-ending dates, the same net cases, and rates
  within 1e-9 (157, 164 and 156 weeks). Each series has 165 Sundays, 2020-01-26 to 2023-03-19.
  - The other weeks are `null`; they are the weeks before each county's first report.
- **January 2022 peaks vs `report/results/a1_peaks.csv`** (the same population, week count and negative-week count):

  | County | Peak week ending | Net cases | Per 100,000 |
  |---|---|---|---|
  | Coconino (04005) | 2022-01-16 | 3,580 | 2,467.196 |
  | Maricopa (04013) | 2022-01-23 | 88,345 | 1,996.451 |
  | Pima (04019) | 2022-01-23 | 18,308 | 1,754.589 |

- **Week definition and edge cases.** Covered:
  - t−7 before `start`;
  - a range starting mid-week;
  - negative revisions (Coconino 2021-05-23 −12 and 2021-05-30 −8; Pima 2021-06-06 −24 and 2022-05-01 −5);
  - reported zeros (Maricopa, February 2020: rate 0, not null);
  - missing rows (Clark County, ID `16033`, no rows 2020-07-22 to 07-27);
  - a county with no data (`36061`, all null);
  - `null_cases` / `no_population`;
  - a range with no Sunday;
  - duplicate FIPS.
- **Invalid filters.** Each returns 422: malformed or unknown FIPS, Puerto Rico, missing `fips`, 9 counties,
  2021-02-30, malformed dates, start after end, dates out of range, and SQL-injection-shaped input.
- **Read-only.** The SHA-256 of `database/covid.db` is the same before and after the tests and browser checks.

**About gaps in the data:** only 8 counties have missing days after their first report. All are in mid-2020, and
none has a missing week *between* two computable weeks, so in real data every gap sits at the start of a series.
The browser check of the line break therefore uses an injected response (below).

**Browser** (Chrome; desktop 1440×900 window, mobile 390×844 in a same-origin iframe, since the window cannot be
made that narrow):

- **Direct links.** Opening `#/trends` shows the three default series. The plotted data and summary table match
  the report: peaks on hover, e.g. "Coconino County, AZ · Week ending Jan 16, 2022 · 2,467.2 per 100,000".
- **Line break.** With Pima's 2021-06-13 week set to `null` in an injected response, its line has two
  segments, with a break at that week.
- **Negative revision.** The −2.3 week (2021-06-06) plots below the zero line.
- **Reported zero.** Maricopa's zero weeks in February 2020 plot on the zero line.
- **Empty states.** Each was checked: no Sunday in the range, all-null counties (`36061`, `02060`), no county
  selected, start after end, a date out of range, an invalid date in a link, unknown or malformed codes in a
  link, and more than 8 counties.
- **Selector.** Search ("king, wa") and Enter add a county; removing one keeps the other colours. Typing dates
  in the date inputs works.
- **Map to County Trends, desktop:**
  1. Load a date, zoom, pin Pima, and start playback.
  2. **View County Trends**: playback pauses, and only Pima is selected.
  3. Back button or tab: the date, zoom, bounds, pin and popup are identical.
  - Leaving with the tab bar also pauses playback; Resume continues afterwards.
  - The County Trends tab link keeps the last filters.
  - Escape on County Trends does not unpin the map.
  - The inset popups' button works too.
- **Map to County Trends, mobile:**
  - The same flow by tap, during playback.
  - No horizontal scroll on either tab.
  - Tap targets are at least 44 px (tabs, inputs, chip remove buttons, popup button).
  - The chart and its legend fit at 322 px.
  - The summary table scrolls sideways inside its card.
- **Existing behaviour.** Choropleth, hover, pin and Escape, timeline and Reset still work. No console errors.
- **Map attribution.** With the map's attribution expanded, nothing from the off-stage map is visible over
  County Trends (desktop and mobile). Returning to the map restores the date, zoom, bounds, pinned county and
  popup exactly.
- **Dark mode** (desktop and 390 px). The system theme could not be switched from the test browser, so it was
  simulated: the page's `prefers-color-scheme: dark` rules forced on, `matchMedia` reporting dark, and
  `color-scheme: dark`. Results:
  - The chart uses the dark series palette on the dark surface; axis labels, legend and help text are readable.
  - The tooltip has a visible edge in both themes.
  - Contrast against the card (`#191919`): headers, axis ticks and help text 6.4:1; cells, row labels, legend
    and tooltip text 15.3:1.
  - At 390 px the table headers wrap to at most three lines and stay aligned with their values.
- **Not checked:** the tooltip on a real touch screen. On mobile it was checked with mouse hover only.

## Map date input verification (2026-11-29)

Checked on the dev server (5173) against the API on 8000, logging every `/api/` request:

- **Typed year:** 0002, 0020 and 0202 send nothing and stay in the field; 2021 sends one `/api/snapshot`
  request and loads March 23, 2021.
- **Typing over a complete year:** "19" over 2021 shifts the year to 2119. That is held (no request, warning
  border) and restored to 2021 when the field loses focus. Before the fix it requested 2119 and showed a 422 notice.
- **Arrow keys:** month Up loads the next month; a year step past 2023-03-23 is held, steps in range load.
- **Calendar:** a picked date (one complete value, as the native picker sends) loads at once. The native picker
  itself cannot be clicked from the test browser, so its input event was dispatched directly.
- **Playback:** a partial year keeps playing and survives later frames; completing it pauses playback (Resume)
  and loads that date; no frames follow.
- **County Trends:** a partial start year sends no `/api/trends` request; the complete year sends one.

## Arizona Waves and Population Density verification (2026-11-30)

**API** (`python -m unittest dashboard.backend.test_analyses`, 13 tests, all pass; `test_trends` still passes):

- All 60 county-wave cells match `report/results/a2_county_ranks.csv` exactly (population, net cases, full-window
  rate, average weekly rate, rank, rank change); the 4 windows match `a2_windows.csv` and `summary.json`.
- Ranks are 1–15 within each wave, and the weekly rate equals the full-window rate × 7 / days.
- 3,124 density points match `a3_density.csv` exactly; coverage 3,124 of 3,144 matches `a3_coverage.csv`; the
  15 Arizona points match `summary.json`; the excluded set is exactly the 20 FIPS listed in `report/main.tex`;
  Spearman ρ and the quintiles match `summary.json`.

**Browser** (production build, headless Chromium, no console errors):

- Desktop 1440 px: hover, click and keyboard focus fill the details card (Yuma W1: 359 per week, 5,740 over
  112 days, rank 1; Santa Cruz W4: 1,307 per week, rank 1, up 13). The density x axis is log scale (0.01 to
  10,000), with 3,109 + 15 points.
- Mobile 375 px: no horizontal page scroll; cells 57 × 44 px; tabs wrap to two rows with 44 px targets; a tapped
  cell's card stays at the bottom of the screen; the excluded-area list expands.
- Dark mode: the heatmap ramp is reversed so 0 recedes into the surface, cell text switches to the ink with more
  contrast, and the chart uses the theme's surface and text colours.
- Tab state: after a date (2021-06-15), two zoom steps and a pinned county, visiting County Trends (filters
  changed), Arizona Waves and Population Density and returning left the date, `data-zoom`, `data-bounds`,
  `data-pinned` and the popup unchanged, also after Back/Forward. The County Trends link restored its
  filters. Playback paused on leaving the map.
