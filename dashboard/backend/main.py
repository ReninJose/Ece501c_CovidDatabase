"""Read-only API for the COVID dashboard.

Run from the project root, with .venv active:
    uvicorn dashboard.backend.main:app --port 8000

The database is opened with mode=ro and PRAGMA query_only=ON, so the API cannot write to it.
database/connector.py is deliberately not used: it opens the database read-write, and
connector.init() / `import load` run the DDL.
"""
import json
import logging
import math
import re
import sqlite3
from contextlib import asynccontextmanager, closing
from datetime import date
from functools import lru_cache
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Response
from starlette.middleware.gzip import GZipMiddleware

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "database" / "covid.db"
BACKEND = Path(__file__).resolve().parent
SQL_DIR = BACKEND / "sql"
REPORT_SQL_DIR = ROOT / "report" / "sql"  # Analyses 2-3 run the report's own queries, read-only
POINTS_PATH = BACKEND / "data" / "county_points.geojson"
BOUNDARIES_PATH = BACKEND / "data" / "county_boundaries.geojson"

POPULATION_DATE = "2020-04-01"
SCOPE = "50 states + DC"
FIPS_RE = re.compile(r"^\d{5}$")

log = logging.getLogger("uvicorn.error")

# Explanations for county areas that never appear in the NYT data (checked in report/sql/coverage.sql).
NO_ROW_REASONS = {
    "02": "NYT combines or uses pre-2019 codes for some Alaska areas",
    "09": "NYT uses Connecticut's old county FIPS; the Census list uses the 2022 planning regions",
    "36": "NYT reports New York City as one series without county FIPS",
}


def connect():
    if not DB_PATH.exists():  # mode=ro never creates a file, but give a clear message
        raise RuntimeError(f"Database not found: {DB_PATH}")
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    conn.execute("PRAGMA query_only = ON")
    conn.row_factory = sqlite3.Row
    return conn


def sql(name):
    return (SQL_DIR / name).read_text()


def report_sql(name):
    return (REPORT_SQL_DIR / name).read_text()


# --------------------------------------------------------------------------- points
def valid_coordinates(geometry):
    if not isinstance(geometry, dict) or geometry.get("type") != "Point":
        return False
    coords = geometry.get("coordinates")
    if not isinstance(coords, list) or len(coords) != 2:
        return False
    lon, lat = coords
    if not all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) for x in coords):
        return False
    return -180 <= lon <= 180 and -90 <= lat <= 90


def load_points(db_fips):
    """Validate the point file. Returns usable points keyed by FIPS plus a report of every problem."""
    report = {"file": str(POINTS_PATH.relative_to(ROOT)), "loaded": False, "reason": None,
              "points_total": 0, "invalid_geoid": [], "invalid_coordinates": [], "duplicate_geoid": [],
              "points_without_db_county": []}
    if not POINTS_PATH.exists():
        report["reason"] = "point file not found"
        return {}, report
    try:
        features = json.loads(POINTS_PATH.read_text())["features"]
    except (OSError, ValueError, KeyError, TypeError) as e:
        report["reason"] = f"point file unreadable: {e}"
        return {}, report

    report["loaded"] = True
    report["points_total"] = len(features)
    seen = {}
    for f in features:
        props = f.get("properties") or {}
        geoid = props.get("geoid")
        if not isinstance(geoid, str) or not FIPS_RE.match(geoid):
            report["invalid_geoid"].append(repr(geoid))
            continue
        if not valid_coordinates(f.get("geometry")):
            report["invalid_coordinates"].append(geoid)
            continue
        seen.setdefault(geoid, []).append(f["geometry"]["coordinates"])

    points = {}
    for geoid, coords in seen.items():
        if len(coords) > 1:  # ambiguous: do not guess which point is right
            report["duplicate_geoid"].append(geoid)
        else:
            points[geoid] = coords[0]
    report["points_without_db_county"] = sorted(g for g in points if g not in db_fips)
    return points, report


# --------------------------------------------------------------------------- boundaries
def valid_ring(ring):
    """Closed ring of at least 4 finite [lon, lat] pairs. Longitudes down to -360 are allowed because
    the build script shifts Alaska's Aleutian Islands west of -180 to keep Alaska continuous."""
    if not isinstance(ring, list) or len(ring) < 4 or ring[0] != ring[-1]:
        return False
    for pt in ring:
        if not (isinstance(pt, list) and len(pt) == 2
                and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in pt)):
            return False
        if not (-360 <= pt[0] <= 180 and -90 <= pt[1] <= 90):
            return False
    return True


def valid_polygon_geometry(geometry):
    if not isinstance(geometry, dict):
        return False
    coords = geometry.get("coordinates")
    if geometry.get("type") == "Polygon":
        polygons = [coords]
    elif geometry.get("type") == "MultiPolygon":
        polygons = coords
    else:
        return False
    return (isinstance(polygons, list) and len(polygons) > 0
            and all(isinstance(p, list) and len(p) > 0 and all(valid_ring(r) for r in p) for p in polygons))


def load_boundaries(db_fips):
    """Validate the county boundary file. Returns the GeoJSON to serve (valid, unambiguous features only),
    the set of usable GEOIDs, and a report of every problem."""
    report = {"file": str(BOUNDARIES_PATH.relative_to(ROOT)), "loaded": False, "reason": None, "source": None,
              "boundaries_total": 0, "invalid_geoid": [], "invalid_geometry": [], "duplicate_geoid": [],
              "boundaries_without_db_county": []}
    if not BOUNDARIES_PATH.exists():
        report["reason"] = "boundary file not found"
        return None, set(), report
    try:
        collection = json.loads(BOUNDARIES_PATH.read_text())
        features = collection["features"]
    except (OSError, ValueError, KeyError, TypeError) as e:
        report["reason"] = f"boundary file unreadable: {e}"
        return None, set(), report

    report["loaded"] = True
    report["source"] = collection.get("source")
    report["boundaries_total"] = len(features)
    seen = {}
    for f in features:
        geoid = (f.get("properties") or {}).get("geoid")
        if not isinstance(geoid, str) or not FIPS_RE.match(geoid):
            report["invalid_geoid"].append(repr(geoid))
        elif not valid_polygon_geometry(f.get("geometry")):
            report["invalid_geometry"].append(geoid)
        else:
            seen.setdefault(geoid, []).append(f)
    usable = []
    for geoid, fs in seen.items():
        if len(fs) > 1:  # ambiguous: do not guess which shape is right
            report["duplicate_geoid"].append(geoid)
        else:
            usable.append(fs[0])
    geoids = {f["properties"]["geoid"] for f in usable}
    report["boundaries_without_db_county"] = sorted(g for g in geoids if g not in db_fips)
    body = json.dumps({"type": "FeatureCollection", "source": report["source"], "features": usable},
                      separators=(",", ":")).encode()
    return body, geoids, report


# --------------------------------------------------------------------------- startup
STATE = {}


@asynccontextmanager
async def lifespan(_app):
    with closing(connect()) as conn:
        lo, hi = conn.execute("SELECT MIN(date), MAX(date) FROM covid").fetchone()
        db_fips = {r[0] for r in conn.execute("SELECT state_fips || county_fips FROM counties")}
    STATE["date_min"], STATE["date_max"] = lo, hi
    with closing(connect()) as conn:
        STATE["counties"] = [dict(r) for r in conn.execute(sql("counties.sql"), {"population_date": POPULATION_DATE})]
    STATE["county_fips"] = {c["fips"] for c in STATE["counties"]}
    STATE["points"], STATE["points_report"] = load_points(db_fips)
    STATE["boundaries"], STATE["boundary_geoids"], STATE["boundaries_report"] = load_boundaries(db_fips)

    meta = build_snapshot(hi)["meta"]
    s, m = meta["snapshot_coverage"], meta["map_coverage"]
    codes = lambda items: " ".join(c["fips"] for c in items) or "none"  # noqa: E731
    log.info("Snapshot coverage %s: %d of %d county areas have a row; unmatched database FIPS (no row): %s",
             hi, s["with_row"], s["county_areas"], codes(s["without_row_fips"]))
    if m["verified"]:
        log.info("Map coverage: %d of %d snapshot areas join to a valid point; "
                 "unmatched database FIPS (no valid point): %s; unmatched point GEOIDs (no database FIPS): %s; "
                 "duplicate GEOIDs: %d; invalid GEOIDs: %d; invalid coordinates: %d",
                 m["joined"], m["snapshot_areas"], codes(m["snapshot_fips_without_point"]),
                 " ".join(m["points_without_db_county"]) or "none", len(m["duplicate_geoid"]),
                 len(m["invalid_geoid"]), len(m["invalid_coordinates"]))
    else:
        log.warning("Map coverage unverified (%s): unmatched database FIPS codes cannot be listed", m["reason"])
    b = meta["boundary_coverage"]
    if b["verified"]:
        log.info("Boundary coverage: %d of %d snapshot areas join to a county boundary; "
                 "unmatched snapshot FIPS (uncoloured): %s; boundaries without a snapshot county (uncoloured): %s; "
                 "boundaries with no COVID row (gray): %s; duplicate GEOIDs: %d; invalid GEOIDs: %d; invalid geometry: %d",
                 b["joined"], b["snapshot_areas"], codes(b["snapshot_fips_without_boundary"]),
                 " ".join(b["boundaries_without_snapshot_county"]) or "none",
                 " ".join(b["missing_data_fips"]) or "none", len(b["duplicate_geoid"]),
                 len(b["invalid_geoid"]), len(b["invalid_geometry"]))
    else:
        log.warning("Boundary coverage unverified (%s): the map cannot colour counties", b["reason"])

    STATE["waves"] = build_waves()
    STATE["density"] = build_density()
    d = STATE["density"]
    log.info("Arizona waves: %d windows, %d counties. Density: %d of %d county areas, Spearman rho %.6f",
             len(STATE["waves"]["windows"]), len(STATE["waves"]["counties"]),
             d["coverage"]["eligible"], d["coverage"]["denominator"], d["spearman_rho"])
    yield
    STATE.clear()


app = FastAPI(title="COVID dashboard API (read-only)", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1000)  # county boundaries: ~1.5 MB -> ~0.3 MB


# --------------------------------------------------------------------------- snapshot
def status_of(row):
    if not row["has_row"]:
        return "no_row"
    if row["cases"] is None or row["deaths"] is None:
        return "null_value"
    return "reported"


def deaths_per_100k(row):
    pop = row["population"]
    if row["deaths"] is None or pop is None or pop <= 0:
        return None
    return row["deaths"] * 100000.0 / pop


@lru_cache(maxsize=64)  # the database is read-only, so a date's snapshot never changes
def build_snapshot(day):
    with closing(connect()) as conn:
        rows = conn.execute(sql("snapshot.sql"), {"date": day, "population_date": POPULATION_DATE}).fetchall()

    points, pr = STATE["points"], STATE["points_report"]
    features, no_row, without_point = [], [], []
    for r in rows:
        status = status_of(r)
        if status == "no_row":
            no_row.append({"fips": r["fips"], "name": r["name"], "state": r["state"],
                           "reason": NO_ROW_REASONS.get(r["fips"][:2], "no covid row on this date")})
        coords = points.get(r["fips"])
        if coords is None and status != "no_row":
            without_point.append({"fips": r["fips"], "name": r["name"], "state": r["state"]})
        # Every in-scope county gets a feature, so the choropleth can join on properties alone.
        # geometry is null when the county has no valid point.
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": coords} if coords is not None else None,
            "properties": {"fips": r["fips"], "name": r["name"], "state": r["state"], "status": status,
                           "cases": r["cases"], "deaths": r["deaths"], "population": r["population"],
                           "deaths_per_100k": deaths_per_100k(r)},
        })

    snapshot_areas = len(rows) - len(no_row)
    in_scope = {r["fips"] for r in rows}
    if pr["loaded"]:
        map_coverage = {
            "verified": True, "reason": None,
            "snapshot_areas": snapshot_areas,
            "joined": snapshot_areas - len(without_point),
            "snapshot_fips_without_point": without_point,
            "invalid_geoid": pr["invalid_geoid"],
            "invalid_coordinates": pr["invalid_coordinates"],
            "duplicate_geoid": pr["duplicate_geoid"],
            "points_total": pr["points_total"],
            "points_outside_scope": sum(1 for g in points if g not in in_scope and g not in pr["points_without_db_county"]),
            "points_without_db_county": pr["points_without_db_county"],
        }
    else:
        map_coverage = {"verified": False, "reason": pr["reason"], "snapshot_areas": snapshot_areas,
                        "joined": None, "snapshot_fips_without_point": None, "invalid_geoid": None,
                        "invalid_coordinates": None, "duplicate_geoid": None, "points_total": None,
                        "points_outside_scope": None, "points_without_db_county": None}

    br, bgeoids = STATE["boundaries_report"], STATE["boundary_geoids"]
    if br["loaded"]:
        no_row_fips = {c["fips"] for c in no_row}
        boundary_coverage = {
            "verified": True, "reason": None, "source": br["source"],
            "snapshot_areas": snapshot_areas,
            "joined": sum(1 for r in rows if r["fips"] in bgeoids and r["fips"] not in no_row_fips),
            # Uncoloured on the map: no join between a snapshot county and a boundary.
            "snapshot_fips_without_boundary": [{"fips": r["fips"], "name": r["name"], "state": r["state"]}
                                               for r in rows if r["fips"] not in bgeoids],
            "boundaries_without_snapshot_county": sorted(g for g in bgeoids if g not in in_scope),
            # Gray on the map: joined to a boundary, but no COVID row or a NULL value on this date.
            "missing_data_fips": sorted(f["properties"]["fips"] for f in features
                                        if f["properties"]["deaths_per_100k"] is None and f["properties"]["fips"] in bgeoids),
            "boundaries_total": br["boundaries_total"],
            "duplicate_geoid": br["duplicate_geoid"],
            "invalid_geoid": br["invalid_geoid"],
            "invalid_geometry": br["invalid_geometry"],
        }
    else:
        boundary_coverage = {"verified": False, "reason": br["reason"], "source": None,
                             "snapshot_areas": snapshot_areas, "joined": None,
                             "snapshot_fips_without_boundary": None, "boundaries_without_snapshot_county": None,
                             "missing_data_fips": None, "boundaries_total": None, "duplicate_geoid": None,
                             "invalid_geoid": None, "invalid_geometry": None}

    return {
        "type": "FeatureCollection",
        "meta": {
            "date": day,
            "date_range": [STATE["date_min"], STATE["date_max"]],
            "population_date": POPULATION_DATE,
            "scope": SCOPE,
            "snapshot_coverage": {"county_areas": len(rows), "with_row": snapshot_areas,
                                  "without_row": len(no_row), "without_row_fips": no_row},
            "map_coverage": map_coverage,
            "boundary_coverage": boundary_coverage,
            "sources": {"covid": "New York Times us-counties (cumulative)",
                        "population": f"Census PEP vintage 2023, {POPULATION_DATE}",
                        "points": "Census 2023 Gazetteer, county internal points",
                        "boundaries": "Census 2023 cartographic boundary file, counties, 1:20,000,000"},
        },
        "features": features,
    }


@app.get("/api/health")
def health():
    return {"status": "ok", "read_only": True, "date_range": [STATE["date_min"], STATE["date_max"]],
            "points_loaded": STATE["points_report"]["loaded"],
            "boundaries_loaded": STATE["boundaries_report"]["loaded"]}


@app.get("/api/boundaries")
def boundaries():
    """County boundaries (50 states + DC), validated at startup. Join to /api/snapshot by `geoid` = `fips`."""
    if STATE["boundaries"] is None:
        raise HTTPException(503, f"County boundaries unavailable: {STATE['boundaries_report']['reason']}")
    return Response(STATE["boundaries"], media_type="application/geo+json",
                     headers={"Cache-Control": "public, max-age=3600"})


@app.get("/api/snapshot")
def snapshot(day: str | None = Query(None, alias="date", pattern=r"^\d{4}-\d{2}-\d{2}$",
                                     description="YYYY-MM-DD; defaults to the last date in the data")):
    if day is None:
        day = STATE["date_max"]
    try:
        date.fromisoformat(day)
    except ValueError:
        raise HTTPException(422, f"Not a calendar date: {day}")
    if not STATE["date_min"] <= day <= STATE["date_max"]:
        raise HTTPException(422, f"Date must be between {STATE['date_min']} and {STATE['date_max']}")
    return build_snapshot(day)


# --------------------------------------------------------------------------- county trends
MAX_TREND_COUNTIES = 8
TREND_DEFINITION = "(C(t) - C(t-7)) * 100000 / population, t = each Sunday in [start, end]"


@app.get("/api/counties")
def counties():
    """Every county area in the 50 states + DC (fips, name, state, April 2020 population), for the
    County Trends selector."""
    return STATE["counties"]


def checked_date(value, name):
    try:
        date.fromisoformat(value)
    except ValueError:
        raise HTTPException(422, f"{name} is not a calendar date: {value}")
    if not STATE["date_min"] <= value <= STATE["date_max"]:
        raise HTTPException(422, f"{name} must be between {STATE['date_min']} and {STATE['date_max']}")
    return value


def week_of(r):
    """One week's status, net cases and rate. A value is null only when it cannot be computed:
    a reported 0 stays 0 and a negative revision stays negative."""
    if not r["has_end"]:
        status = "no_end_row"
    elif not r["has_start"]:
        status = "no_start_row"
    elif r["end_cases"] is None or r["start_cases"] is None:
        status = "null_cases"
    elif r["population"] is None or r["population"] <= 0:
        status = "no_population"
    else:
        status = "reported"
    net = r["end_cases"] - r["start_cases"] if status in ("reported", "no_population") else None
    # Same operation order as report/sql/a1_weekly.sql, so the floats match exactly.
    rate = net * 100000.0 / r["population"] if status == "reported" else None
    return {"week_end": r["week_end"], "net_cases": net, "rate_per_100k": rate, "status": status}


@app.get("/api/trends")
def trends(
    fips: list[str] = Query(..., description="Five-digit county FIPS as text; repeat for up to 8 counties"),
    start: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$", description="YYYY-MM-DD; defaults to the first date"),
    end: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$", description="YYYY-MM-DD; defaults to the last date"),
):
    """Weekly net reported cases per 100,000 (April 2020 population) for each Sunday in [start, end]."""
    codes = list(dict.fromkeys(fips))  # drop duplicates, keep request order
    bad = [f for f in codes if not FIPS_RE.match(f)]
    if bad:
        raise HTTPException(422, f"FIPS codes must be five digits as text: {', '.join(bad)}")
    if not 1 <= len(codes) <= MAX_TREND_COUNTIES:
        raise HTTPException(422, f"Select between 1 and {MAX_TREND_COUNTIES} counties (got {len(codes)})")
    unknown = [f for f in codes if f not in STATE["county_fips"]]
    if unknown:
        raise HTTPException(422, f"Unknown county FIPS (50 states + DC): {', '.join(unknown)}")
    start = checked_date(start or STATE["date_min"], "start")
    end = checked_date(end or STATE["date_max"], "end")
    if start > end:
        raise HTTPException(422, f"start ({start}) must be on or before end ({end})")

    with closing(connect()) as conn:
        rows = conn.execute(sql("trends.sql"), {"fips": json.dumps(codes), "start": start, "end": end,
                                               "population_date": POPULATION_DATE}).fetchall()
    info = {c["fips"]: c for c in STATE["counties"]}
    series = {f: {"fips": f, "name": info[f]["name"], "state": info[f]["state"],
                  "population": info[f]["population"], "weeks": []} for f in codes}
    for r in rows:
        series[r["fips"]]["weeks"].append(week_of(r))
    return {
        "meta": {"start": start, "end": end, "date_range": [STATE["date_min"], STATE["date_max"]],
                 "population_date": POPULATION_DATE, "week_end_weekday": "Sunday",
                 "definition": TREND_DEFINITION, "max_counties": MAX_TREND_COUNTIES},
        "series": list(series.values()),
    }


# --------------------------------------------------------------------------- Analyses 2 and 3
# Both run the report's SQL files unchanged (report/sql/), so the dashboard and report cannot drift.
# The database is read-only, so the results are computed once at startup.
def query_report(name):
    with closing(connect()) as conn:
        return [dict(r) for r in conn.execute(report_sql(name))]


def build_waves():
    """Analysis 2: four fixed Arizona windows; county rates and ranks (a2_windows.sql, a2_county_ranks.sql)."""
    windows = query_report("a2_windows.sql")
    counties = {}
    for r in query_report("a2_county_ranks.sql"):
        c = counties.setdefault(r["county_fips"], {"fips": "04" + r["county_fips"], "name": r["county_name"],
                                                  "population": r["population"], "waves": []})
        c["waves"].append({k: r[k] for k in ("wave", "label", "net_cases", "rate_per_100k",
                                             "avg_weekly_rate", "rank", "rank_change")})
    for c in counties.values():
        c["waves"].sort(key=lambda w: w["wave"])
    return {
        "windows": windows,
        "counties": sorted(counties.values(), key=lambda c: c["name"]),
        "meta": {
            "population_date": POPULATION_DATE,
            "definitions": {
                "rate_per_100k": "(C(t1) - C(t0)) * 100000 / population: net reported cases over the full window",
                "avg_weekly_rate": "rate_per_100k * 7 / window length in days",
                "rank": "Within one window: 1 = highest full-window rate among the 15 Arizona counties",
            },
            "sql": ["report/sql/a2_windows.sql", "report/sql/a2_county_ranks.sql"],
        },
    }


def rankdata(x):
    """Average ranks for ties; the same method as report/analysis/run_analyses.py."""
    order = np.argsort(x, kind="mergesort")
    ranks = np.empty(len(x))
    ranks[order] = np.arange(1, len(x) + 1)
    for v in np.unique(x):
        m = x == v
        if m.sum() > 1:
            ranks[m] = ranks[m].mean()
    return ranks


def build_density():
    """Analysis 3: density vs net reported cases per 100,000, 2020-12-31 to 2021-12-26 (a3_density.sql)."""
    rows = query_report("a3_density.sql")
    coverage = query_report("a3_coverage.sql")[0]
    points = [{"fips": r["state_fips"] + r["county_fips"], "name": r["county_name"], "state": r["state_name"],
               "population": r["population"], "density": r["population_density"], "net_cases": r["net_cases"],
               "rate_per_100k": r["rate_per_100k"], "arizona": r["state_fips"] == "04"} for r in rows]
    dens = np.array([p["density"] for p in points], dtype=float)
    rate = np.array([p["rate_per_100k"] for p in points], dtype=float)
    rho = float(np.corrcoef(rankdata(dens), rankdata(rate))[0, 1])
    quintiles = []
    for q, g in enumerate(np.array_split(np.argsort(dens, kind="mergesort"), 5), 1):
        quintiles.append({"q": q, "n": len(g), "density_min": float(dens[g].min()),
                          "density_max": float(dens[g].max()), "median_rate": float(np.median(rate[g]))})
    eligible = {p["fips"] for p in points}
    excluded = [{"fips": c["fips"], "name": c["name"], "state": c["state"],
                 "reason": NO_ROW_REASONS.get(c["fips"][:2], "No case data on both endpoint dates")}
                for c in STATE["counties"] if c["fips"] not in eligible]
    return {
        "points": points,
        "coverage": {"eligible": coverage["eligible"], "denominator": coverage["denominator"]},
        "excluded": sorted(excluded, key=lambda c: c["fips"]),
        "spearman_rho": rho,
        "quintiles": quintiles,
        "meta": {"start": "2020-12-31", "end": "2021-12-26", "population_date": POPULATION_DATE,
                 "scope": SCOPE, "sql": ["report/sql/a3_density.sql", "report/sql/a3_coverage.sql"]},
    }


@app.get("/api/waves")
def waves():
    """Arizona waves (report Analysis 2): 4 fixed windows x 15 counties."""
    return STATE["waves"]


@app.get("/api/density")
def density():
    """Population density comparison (report Analysis 3)."""
    return STATE["density"]
