"""Build data/county_boundaries.geojson from the U.S. Census Bureau 2023 county cartographic boundary file.

Source: U.S. Census Bureau, Cartographic Boundary Files, Counties, 2023, 1:20,000,000 (cb_2023_us_county_20m), KML.
        https://www.census.gov/geographies/mapping-files/time-series/geo/carto-boundary-file.html
File:   https://www2.census.gov/geo/tiger/GENZ2023/kml/cb_2023_us_county_20m.zip

It is the same 2023 Census vintage as the county list in database/covid.db, so Connecticut's
planning regions (09110-09190) match. Only the 50 states and DC are kept (Puerto Rico is dropped).

- GEOID is kept as five-digit text, so leading zeros survive ("01001", not 1001).
- Coordinates are rounded to 4 decimal places (about 11 m), far finer than the 1:20M generalisation.
- Alaska's Aleutian Islands cross the 180th meridian. Their positive longitudes are shifted by -360
  so Alaska is one continuous shape instead of wrapping to the far side of the map.

The KML is parsed with the Python standard library, so no GIS packages are needed.

Usage (from the project root, .venv active):
    python dashboard/backend/build_county_boundaries.py               # download from census.gov
    python dashboard/backend/build_county_boundaries.py --source cb_2023_us_county_20m.kml
"""
import argparse
import hashlib
import io
import json
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

import requests

SOURCE_URL = "https://www2.census.gov/geo/tiger/GENZ2023/kml/cb_2023_us_county_20m.zip"
KML_NAME = "cb_2023_us_county_20m.kml"
OUT = Path(__file__).resolve().parent / "data" / "county_boundaries.geojson"
K = "{http://www.opengis.net/kml/2.2}"
EXCLUDED_STATES = {"72"}  # Puerto Rico
ALASKA = "02"


def read_source(path):
    if path:
        return Path(path).read_bytes(), Path(path).name, None
    response = requests.get(SOURCE_URL, timeout=60)
    response.raise_for_status()
    zip_sha = hashlib.sha256(response.content).hexdigest()
    with zipfile.ZipFile(io.BytesIO(response.content)) as z:
        return z.read(KML_NAME), SOURCE_URL, zip_sha


def ring(text, shift_east):
    out = []
    for token in text.split():
        lon, lat = (float(v) for v in token.split(",")[:2])
        if shift_east and lon > 0:
            lon -= 360
        point = [round(lon, 4), round(lat, 4)]
        if not out or out[-1] != point:  # drop repeats created by rounding
            out.append(point)
    if out and out[0] != out[-1]:
        out.append(out[0])
    return out if len(out) >= 4 else None


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", help="local copy of cb_2023_us_county_20m.kml (skips the download)")
    args = parser.parse_args()

    raw, source, zip_sha = read_source(args.source)
    features, dropped_rings = [], 0
    for pm in ET.fromstring(raw).iter(f"{K}Placemark"):
        data = {d.get("name"): (d.text or "").strip() for d in pm.iter(f"{K}SimpleData")}
        geoid = data["GEOID"]
        if geoid[:2] in EXCLUDED_STATES:
            continue
        polygons = []
        for poly in pm.iter(f"{K}Polygon"):
            rings = []
            for tag in ("outerBoundaryIs", "innerBoundaryIs"):
                for coords in poly.findall(f"{K}{tag}/{K}LinearRing/{K}coordinates"):
                    r = ring(coords.text, shift_east=geoid[:2] == ALASKA)
                    if r is None:
                        dropped_rings += 1
                    elif tag == "outerBoundaryIs" or rings:  # a hole needs its outer ring
                        rings.append(r)
            if rings:
                polygons.append(rings)
        geometry = ({"type": "Polygon", "coordinates": polygons[0]} if len(polygons) == 1
                    else {"type": "MultiPolygon", "coordinates": polygons})
        features.append({"type": "Feature",
                         "properties": {"geoid": geoid, "name": data["NAMELSAD"], "usps": data["STUSPS"]},
                         "geometry": geometry})

    features.sort(key=lambda f: f["properties"]["geoid"])
    collection = {
        "type": "FeatureCollection",
        # Foreign member: provenance of this file (ignored by GeoJSON readers).
        "source": {"publisher": "U.S. Census Bureau", "dataset": "Cartographic Boundary Files, Counties",
                   "year": 2023, "scale": "1:20,000,000", "file": "cb_2023_us_county_20m", "url": source,
                   "zip_sha256": zip_sha, "kml_sha256": hashlib.sha256(raw).hexdigest(),
                   "scope": "50 states + DC (Puerto Rico excluded)",
                   "notes": "Coordinates rounded to 4 decimals; Alaska longitudes > 0 shifted by -360."},
        "features": features,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(collection, separators=(",", ":")) + "\n")
    print(f"Wrote {len(features)} county boundaries to {OUT} ({OUT.stat().st_size / 1e6:.2f} MB); "
          f"dropped {dropped_rings} degenerate rings")


if __name__ == "__main__":
    main()
