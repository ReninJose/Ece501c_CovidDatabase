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

/** Join between /api/snapshot counties and /api/boundaries polygons, by five-digit FIPS text. */
export interface BoundaryCoverage {
  verified: boolean;
  reason: string | null;
  source: Record<string, unknown> | null;
  snapshot_areas: number;
  joined: number | null;
  snapshot_fips_without_boundary: CountyRef[] | null; // uncoloured on the map
  boundaries_without_snapshot_county: string[] | null; // uncoloured on the map
  missing_data_fips: string[] | null; // gray on the map
  boundaries_total: number | null;
  duplicate_geoid: string[] | null;
  invalid_geoid: string[] | null;
  invalid_geometry: string[] | null;
}

export interface SnapshotMeta {
  date: string;
  date_range: [string, string];
  population_date: string;
  scope: string;
  snapshot_coverage: SnapshotCoverage;
  map_coverage: MapCoverage;
  boundary_coverage: BoundaryCoverage;
  sources: Record<string, string>;
}

/** One feature per county in scope; geometry is null when the county has no valid point. */
export interface Snapshot extends GeoJSON.FeatureCollection<GeoJSON.Point | null, CountyProperties> {
  meta: SnapshotMeta;
}

export interface BoundaryProperties {
  geoid: string; // five-digit text, joins to CountyProperties.fips
  name: string;
  usps: string;
}

export type Boundaries = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, BoundaryProperties>;

async function getJSON<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { signal });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
      // FastAPI's own validation errors: [{loc: ["query", "start"], msg: "..."}]
      else if (Array.isArray(body?.detail) && body.detail[0]?.msg) {
        const d = body.detail[0];
        detail = `${Array.isArray(d.loc) ? `${d.loc[d.loc.length - 1]}: ` : ""}${d.msg}`;
      }
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`${res.status}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

/** County boundaries (Census 2023, 1:20,000,000), 50 states + DC. Fetched once. */
export function fetchBoundaries(signal?: AbortSignal): Promise<Boundaries> {
  return getJSON<Boundaries>("/api/boundaries", signal);
}

export interface Health {
  status: string;
  read_only: boolean;
  date_range: [string, string];
}

export function fetchHealth(signal?: AbortSignal): Promise<Health> {
  return getJSON<Health>("/api/health", signal);
}

/** A county area in the 50 states + DC, for the County Trends selector. */
export interface CountyOption {
  fips: string; // five-digit text
  name: string;
  state: string; // USPS code
  population: number | null; // April 2020
}

export function fetchCounties(signal?: AbortSignal): Promise<CountyOption[]> {
  return getJSON<CountyOption[]>("/api/counties", signal);
}

/**
 * reported: both observations exist, so the rate is computed (0 and negative values included).
 * no_end_row / no_start_row: no covid row on the Sunday / exactly 7 days earlier.
 * null_cases: a row exists but cases is NULL. no_population: no April 2020 population.
 */
export type WeekStatus = "reported" | "no_end_row" | "no_start_row" | "null_cases" | "no_population";

export interface TrendWeek {
  week_end: string; // a Sunday, YYYY-MM-DD
  net_cases: number | null; // C(t) - C(t-7); may be 0 or negative
  rate_per_100k: number | null; // null = not computable (a gap), never a stand-in for 0
  status: WeekStatus;
}

export interface TrendSeries {
  fips: string;
  name: string;
  state: string;
  population: number | null;
  weeks: TrendWeek[];
}

export interface Trends {
  meta: {
    start: string;
    end: string;
    date_range: [string, string];
    population_date: string;
    week_end_weekday: string;
    definition: string;
    max_counties: number;
  };
  series: TrendSeries[];
}

/** Omit start or end for the first or last date in the data. */
export function fetchTrends(fips: string[], start: string | null, end: string | null, signal?: AbortSignal): Promise<Trends> {
  const q = new URLSearchParams();
  for (const f of fips) q.append("fips", f);
  if (start) q.set("start", start);
  if (end) q.set("end", end);
  return getJSON<Trends>(`/api/trends?${q}`, signal);
}

/** Omit `date` to get the last date in the data. */
export function fetchSnapshot(date?: string, signal?: AbortSignal): Promise<Snapshot> {
  const q = date ? `?date=${encodeURIComponent(date)}` : "";
  return getJSON<Snapshot>(`/api/snapshot${q}`, signal);
}

// ---- Report analyses 2 and 3 (computed once by the API from report/sql/; the database is read-only)

export interface WaveWindow {
  wave: number;
  label: string; // "W1"
  t0: string;
  t1: string;
  duration_days: number;
  counties_eligible: number;
  counties_denominator: number;
  net_cases: number;
  az_rate_per_100k: number; // Arizona pooled, full window
  az_avg_weekly_rate: number;
  counties_negative_net: number;
}

export interface WaveCell {
  wave: number;
  label: string;
  net_cases: number;
  rate_per_100k: number; // net reported cases per 100,000 over the full window
  avg_weekly_rate: number; // rate_per_100k * 7 / window days
  rank: number; // within this wave, 1 = highest
  rank_change: number | null; // previous wave's rank - this rank (null for W1)
}

export interface WaveCounty {
  fips: string;
  name: string;
  population: number;
  waves: WaveCell[];
}

export interface Waves {
  windows: WaveWindow[];
  counties: WaveCounty[];
  meta: { population_date: string; definitions: Record<string, string>; sql: string[] };
}

export interface DensityPoint {
  fips: string;
  name: string;
  state: string;
  population: number;
  density: number; // people per km2, April 2020
  net_cases: number;
  rate_per_100k: number;
  arizona: boolean;
}

export interface Density {
  points: DensityPoint[];
  coverage: { eligible: number; denominator: number };
  excluded: CountyRef[];
  spearman_rho: number;
  quintiles: { q: number; n: number; density_min: number; density_max: number; median_rate: number }[];
  meta: { start: string; end: string; population_date: string; scope: string; sql: string[] };
}

// The results never change while the API runs, so each is fetched once per page load (a failed
// request is dropped from the cache, so revisiting the tab retries).
const once = <T,>(path: string) => {
  let p: Promise<T> | null = null;
  return () => (p ??= getJSON<T>(path).catch((e) => { p = null; throw e; }));
};
export const fetchWaves = once<Waves>("/api/waves");
export const fetchDensity = once<Density>("/api/density");
