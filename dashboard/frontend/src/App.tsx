import { useEffect, useState } from "react";
import { fetchSnapshot, type Snapshot } from "./api";
import USMap, { BINS, NO_DATA_FILL, type BasemapState } from "./views/USMap";

const n = (x: number) => x.toLocaleString("en-US");

function Coverage({ s }: { s: Snapshot }) {
  const sc = s.meta.snapshot_coverage;
  return (
    <section className="panel" aria-labelledby="cov-h">
      <h2 id="cov-h">Data coverage</h2>
      <div className="coverage-summary">
        <p className="stat">
          <strong>{n(sc.with_row)} of {n(sc.county_areas)}</strong> county areas have COVID-19 data for this date.
        </p>
        <p className="muted small">Showing data for <time dateTime={s.meta.date}>{s.meta.date}</time></p>
      </div>
      {sc.without_row > 0 && (
        <details>
          <summary>Which areas are missing data?</summary>
          <ul className="fips-list">
            {sc.without_row_fips.map((county) => (
              <li key={county.fips}>{county.name}, {county.state}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** Counties that have reported data but no boundary to draw it on (only known once boundaries load). */
function unplottedWithData(s: Snapshot): number {
  const missing = s.meta.boundary_coverage.snapshot_fips_without_boundary;
  if (!missing?.length) return 0;
  const reported = new Set(s.features.filter((f) => f.properties.status === "reported").map((f) => f.properties.fips));
  return missing.filter((c) => reported.has(c.fips)).length;
}

function Legend() {
  return (
    <section className="panel" aria-labelledby="leg-h">
      <h2 id="leg-h">Deaths per 100,000</h2>
      <ul className="legend">
        {BINS.map((b) => (
          <li key={b.min}>
            <span className="swatch" style={{ background: b.color }} />
            {b.max === null ? `${b.min}+` : `${b.min}–<${b.max}`}
          </li>
        ))}
        <li>
          <span className="swatch" style={{ background: NO_DATA_FILL }} />
          No data (not zero)
        </li>
      </ul>
      <p className="muted small">
        Cumulative reported deaths ÷ April 2020 population × 100,000. A reported 0 uses the lightest gold.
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
      .then((data) => {
        if (!ctrl.signal.aborted) setSnapshot(data);
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [date]);

  const meta = snapshot?.meta;
  const unplotted = snapshot ? unplottedWithData(snapshot) : 0;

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
          <USMap
            snapshot={snapshot}
            onBasemap={setBasemap}
            notices={
              <>
                {loading && <p className="map-notice" role="status">Loading…</p>}
                {error && (
                  <p className="map-notice warn" role="alert">
                    Could not load the snapshot ({error}).
                    {!/^\d{3}:/.test(error) && " Is the API running on port 8000?"}
                  </p>
                )}
                {unplotted > 0 && (
                  <p className="map-notice warn">
                    {n(unplotted)} {unplotted === 1 ? "county with data has" : "counties with data have"} no map boundary and {unplotted === 1 ? "is" : "are"} not shown.
                  </p>
                )}
                {basemap === "fallback" && (
                  <p className="map-notice warn">Basemap unavailable (offline?). County data is still shown.</p>
                )}
              </>
            }
          />
        </div>
        <aside className="side">
          <Legend />
          {snapshot && <Coverage s={snapshot} />}
        </aside>
      </main>
    </div>
  );
}
