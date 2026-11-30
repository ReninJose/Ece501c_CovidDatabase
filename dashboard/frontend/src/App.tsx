import { useEffect, useState } from "react";
import { fetchSnapshot, type CountyRef, type Snapshot } from "./api";
import USMap, { BINS, NO_DATA_STROKE, type BasemapState } from "./views/USMap";

const n = (x: number) => x.toLocaleString("en-US");

function FipsList({ items }: { items: CountyRef[] }) {
  if (items.length === 0) return <p className="muted">None</p>;
  return (
    <ul className="fips-list">
      {items.map((c) => (
        <li key={c.fips}>
          <code>{c.fips}</code> {c.name}, {c.state}
        </li>
      ))}
    </ul>
  );
}

function Coverage({ s }: { s: Snapshot }) {
  const sc = s.meta.snapshot_coverage;
  const mc = s.meta.map_coverage;
  return (
    <section className="panel" aria-labelledby="cov-h">
      <h2 id="cov-h">Coverage on {s.meta.date}</h2>

      <h3>Snapshot coverage</h3>
      <p className="stat">
        <strong>{n(sc.with_row)}</strong> of {n(sc.county_areas)} county areas have a database row
      </p>
      <details>
        <summary>
          {sc.without_row} unmatched database FIPS {sc.without_row === 1 ? "code" : "codes"}: no row on this date
        </summary>
        <FipsList items={sc.without_row_fips} />
      </details>

      <h3>Map coverage</h3>
      {mc.verified ? (
        <>
          <p className="stat">
            <strong>{n(mc.joined!)}</strong> of {n(mc.snapshot_areas)} snapshot areas join to a valid point by five-digit FIPS
          </p>
          <details>
            <summary>
              {mc.snapshot_fips_without_point!.length} unmatched database FIPS{" "}
              {mc.snapshot_fips_without_point!.length === 1 ? "code" : "codes"}: no valid point
            </summary>
            <FipsList items={mc.snapshot_fips_without_point!} />
          </details>
          <p className="muted small">
            Point file: {n(mc.points_total!)} points; {mc.duplicate_geoid!.length} duplicate GEOIDs,{" "}
            {mc.invalid_geoid!.length} invalid GEOIDs, {mc.invalid_coordinates!.length} invalid coordinates,{" "}
            {mc.points_without_db_county!.length} unmatched point GEOIDs (no database FIPS),{" "}
            {mc.points_outside_scope} outside scope (Puerto Rico).
          </p>
        </>
      ) : (
        <p className="warn">
          Map coverage unverified: {mc.reason}. Unmatched database FIPS codes cannot be listed until the point file loads.
        </p>
      )}
    </section>
  );
}

function Legend() {
  return (
    <section className="panel" aria-labelledby="leg-h">
      <h2 id="leg-h">Deaths per 100,000</h2>
      <ul className="legend">
        {BINS.map((b) => (
          <li key={b.min}>
            <span className="swatch" style={{ background: b.color }} />
            {b.max === null ? `${b.min}+` : `${b.min}–${b.max}`}
          </li>
        ))}
        <li>
          <span className="swatch ring" style={{ borderColor: NO_DATA_STROKE }} />
          No data (not zero)
        </li>
        <li>
          <span className="swatch cluster-swatch" aria-hidden="true">12</span>
          Group of counties (count only); click to zoom in
        </li>
      </ul>
      <p className="muted small">
        Cumulative reported deaths ÷ April 2020 population × 100,000. A reported 0 is a filled circle in the first bin.
      </p>
    </section>
  );
}

export default function App() {
  const [date, setDate] = useState<string | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [basemap, setBasemap] = useState<BasemapState>("loading");

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchSnapshot(date, ctrl.signal)
      .then(setSnapshot)
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [date]);

  const meta = snapshot?.meta;

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>COVID-19 by U.S. county</h1>
          <p className="muted">
            Cumulative reported deaths per 100,000, {meta?.scope ?? "50 states + DC"}. Source: New York Times, U.S. Census Bureau.
          </p>
        </div>
        <label className="date">
          Date
          <input
            type="date"
            value={date ?? meta?.date ?? ""}
            min={meta?.date_range[0]}
            max={meta?.date_range[1]}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
        </label>
      </header>

      <main className="layout">
        <div className="map-wrap">
          <USMap snapshot={snapshot} onBasemap={setBasemap} />
          {loading && <div className="overlay">Loading…</div>}
          {error && (
            <div className="overlay error" role="alert">
              Could not load the snapshot ({error}).
              {!/^\d{3}:/.test(error) && " Is the API running on port 8000?"}
            </div>
          )}
          {basemap === "fallback" && (
            <div className="badge">Basemap unavailable (offline?). County points are still shown.</div>
          )}
        </div>
        <aside className="side">
          <Legend />
          {snapshot && <Coverage s={snapshot} />}
        </aside>
      </main>
    </div>
  );
}
