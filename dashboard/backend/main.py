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

from fastapi import FastAPI, HTTPException, Query

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "database" / "covid.db"
BACKEND = Path(__file__).resolve().parent
SQL_DIR = BACKEND / "sql"
POINTS_PATH = BACKEND / "data" / "county_points.geojson"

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


# --------------------------------------------------------------------------- startup
STATE = {}


@asynccontextmanager
async def lifespan(_app):
    with closing(connect()) as conn:
        lo, hi = conn.execute("SELECT MIN(date), MAX(date) FROM covid").fetchone()
        db_fips = {r[0] for r in conn.execute("SELECT state_fips || county_fips FROM counties")}
    STATE["date_min"], STATE["date_max"] = lo, hi
    STATE["points"], STATE["points_report"] = load_points(db_fips)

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
    yield
    STATE.clear()


app = FastAPI(title="COVID dashboard API (read-only)", lifespan=lifespan)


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
        if coords is None:
            if status != "no_row":
                without_point.append({"fips": r["fips"], "name": r["name"], "state": r["state"]})
            continue
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": coords},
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
            "sources": {"covid": "New York Times us-counties (cumulative)",
                        "population": f"Census PEP vintage 2023, {POPULATION_DATE}",
                        "points": "Census 2023 Gazetteer, county internal points"},
        },
        "features": features,
    }


@app.get("/api/health")
def health():
    return {"status": "ok", "read_only": True, "date_range": [STATE["date_min"], STATE["date_max"]],
            "points_loaded": STATE["points_report"]["loaded"]}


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
