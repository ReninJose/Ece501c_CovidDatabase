"""Build data/county_points.geojson from the U.S. Census Bureau 2023 county Gazetteer file.

Source: https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html
File:   2023_Gaz_counties_national.zip (2023_Gaz_counties_national.txt, tab-separated)

Each point is the Census internal point (INTPTLAT, INTPTLONG) of a county or county
equivalent. GEOID is kept as five-digit text so leading zeros survive ("01001", not 1001).
The 2023 vintage matches the county list in database/covid.db (Census PEP vintage 2023),
including Connecticut's planning regions (09110-09190).

Usage (from the project root, .venv active):
    python dashboard/backend/build_county_points.py            # download from census.gov
    python dashboard/backend/build_county_points.py --source path/to/2023_Gaz_counties_national.txt
"""
import argparse
import csv
import hashlib
import io
import json
import zipfile
from pathlib import Path

import requests

SOURCE_URL = ("https://www2.census.gov/geo/docs/maps-data/data/gazetteer/"
              "2023_Gazetteer/2023_Gaz_counties_national.zip")
TXT_NAME = "2023_Gaz_counties_national.txt"
OUT = Path(__file__).resolve().parent / "data" / "county_points.geojson"


def read_source(path):
    if path:
        raw = Path(path).read_bytes()
        source = str(Path(path).name)
    else:
        response = requests.get(SOURCE_URL, timeout=60)
        response.raise_for_status()
        with zipfile.ZipFile(io.BytesIO(response.content)) as z:
            raw = z.read(TXT_NAME)
        source = SOURCE_URL
    return raw, source


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", help="local copy of 2023_Gaz_counties_national.txt (skips the download)")
    args = parser.parse_args()

    raw, source = read_source(args.source)
    rows = csv.DictReader(io.StringIO(raw.decode("utf-8")), delimiter="\t")
    rows.fieldnames = [f.strip() for f in rows.fieldnames]  # the last header has trailing spaces

    features = []
    for row in rows:
        row = {k: v.strip() for k, v in row.items()}
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point",
                         "coordinates": [round(float(row["INTPTLONG"]), 6), round(float(row["INTPTLAT"]), 6)]},
            "properties": {"geoid": row["GEOID"], "name": row["NAME"], "usps": row["USPS"]},
        })

    collection = {
        "type": "FeatureCollection",
        # Foreign members: provenance of this file (ignored by GeoJSON readers).
        "source": {"publisher": "U.S. Census Bureau", "dataset": "2023 Gazetteer Files, counties",
                   "url": source, "txt_sha256": hashlib.sha256(raw).hexdigest(),
                   "point": "internal point (INTPTLAT, INTPTLONG)"},
        "features": features,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(collection, separators=(",", ":")) + "\n")
    print(f"Wrote {len(features)} points to {OUT}")


if __name__ == "__main__":
    main()
