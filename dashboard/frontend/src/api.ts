// Types and fetchers for the read-only FastAPI backend (dashboard/backend/main.py).

/** reported: row with values; no_row: no covid row on that date; null_value: row exists but cases or deaths is NULL. */
export type SnapshotStatus = "reported" | "no_row" | "null_value";

export interface CountyProperties {
  fips: string; // five-digit text, leading zeros kept ("01001")
  name: string;
  state: string;
  status: SnapshotStatus;
  cases: number | null; // null = missing, never 0
  deaths: number | null;
  population: number | null; // April 2020
  deaths_per_100k: number | null;
}

export interface CountyRef {
  fips: string;
  name: string;
  state: string;
  reason?: string;
}

export interface SnapshotCoverage {
  county_areas: number;
  with_row: number;
  without_row: number;
  without_row_fips: CountyRef[];
}

export interface MapCoverage {
  verified: boolean;
  reason: string | null;
  snapshot_areas: number;
  joined: number | null;
  snapshot_fips_without_point: CountyRef[] | null;
  invalid_geoid: string[] | null;
  invalid_coordinates: string[] | null;
  duplicate_geoid: string[] | null;
  points_total: number | null;
  points_outside_scope: number | null;
  points_without_db_county: string[] | null;
}

export interface SnapshotMeta {
  date: string;
  date_range: [string, string];
  population_date: string;
  scope: string;
  snapshot_coverage: SnapshotCoverage;
  map_coverage: MapCoverage;
  sources: Record<string, string>;
}

export interface Snapshot extends GeoJSON.FeatureCollection<GeoJSON.Point, CountyProperties> {
  meta: SnapshotMeta;
}

async function getJSON<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { signal });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`${res.status}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

/** Omit `date` to get the last date in the data. */
export function fetchSnapshot(date?: string, signal?: AbortSignal): Promise<Snapshot> {
  const q = date ? `?date=${encodeURIComponent(date)}` : "";
  return getJSON<Snapshot>(`/api/snapshot${q}`, signal);
}
