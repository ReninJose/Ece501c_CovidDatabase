import { useEffect, useMemo, useRef, useState } from "react";
import { fetchSnapshot, type Snapshot } from "./api";
import USMap, { BINS, NO_DATA_FILL, type BasemapState } from "./views/USMap";
import { buildFrames, useTimeline } from "./useTimeline";
import { formatRoute, useRoute } from "./route";
import CountyTrends from "./views/CountyTrends";
import DateField from "./views/DateField";
import ArizonaWaves from "./views/ArizonaWaves";
import DensityView from "./views/DensityChart";

const n = (x: number) => x.toLocaleString("en-US");

const coverageDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: "UTC",
});
/** "2020-11-11" -> "November 11, 2020", the same wording as the coverage panel, for notices and announcements. */
const longDate = (iso: string) => coverageDate.format(new Date(iso));

const SUBTITLES: Record<"trends" | "waves" | "density", string> = {
  trends: "Weekly net reported cases per 100,000 residents, by county.",
  waves: "Arizona counties across four fixed waves, net reported cases per 100,000.",
  density: "Population density and net reported cases per 100,000, December 31, 2020 to December 26, 2021.",
};

function Coverage({ s }: { s: Snapshot }) {
  const sc = s.meta.snapshot_coverage;
  return (
    <section className="panel" aria-labelledby="cov-h">
      <h2 id="cov-h">Data coverage</h2>
      <div className="coverage-summary">
        <p className="stat">
          <strong>{n(sc.with_row)} of {n(sc.county_areas)}</strong> county areas have COVID-19 data for this date.
        </p>
        <p className="muted small">Showing data for <strong><time dateTime={s.meta.date}>{longDate(s.meta.date)}</time></strong></p>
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
          Rate unavailable
        </li>
      </ul>
      <p className="muted small">
        Total deaths reported through the selected date, per 100,000 residents using April 2020 population.
      </p>
    </section>
  );
}

export default function App() {
  const [route, navigate] = useRoute();
  const onMap = route.tab === "map";
  // The map is created the first time its tab is shown, then kept mounted (hidden) on other tabs,
  // so its date, camera and pinned popup are exactly as the user left them.
  const [mapStarted, setMapStarted] = useState(onMap);
  // The County Trends tab link returns to the last filters used in this session.
  const [trendsHref, setTrendsHref] = useState("#/trends");
  useEffect(() => {
    if (route.tab === "trends") setTrendsHref(formatRoute(route));
  }, [route]);
  useEffect(() => {
    if (onMap) setMapStarted(true);
  }, [onMap]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Date picked by hand whose snapshot is still loading; the map keeps showing `snapshot` meanwhile.
  const [pendingDate, setPendingDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [basemap, setBasemap] = useState<BasemapState>("loading");
  const manual = useRef<AbortController | null>(null);

  const cancelManual = () => {
    manual.current?.abort();
    manual.current = null;
    setPendingDate(null);
    setLoading(false);
  };

  // Manual load (first load, or a picked date). A newer pick or Play aborts it, so it cannot land late.
  const loadDate = (date?: string) => {
    manual.current?.abort();
    const ctrl = new AbortController();
    manual.current = ctrl;
    setPendingDate(date ?? null);
    setLoading(true);
    setError(null);
    fetchSnapshot(date, ctrl.signal)
      .then((data) => {
        if (manual.current === ctrl) setSnapshot(data);
      })
      .catch((e: unknown) => {
        if (manual.current === ctrl) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (manual.current !== ctrl) return;
        manual.current = null;
        setPendingDate(null);
        setLoading(false);
      });
  };

  useEffect(() => {
    if (!mapStarted) return;
    loadDate();
    return () => manual.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapStarted]);

  const [first, last] = snapshot?.meta.date_range ?? [];
  const frames = useMemo(() => (first && last ? buildFrames(first, last) : null), [first, last]);
  const timeline = useTimeline(frames, snapshot?.meta.date, setSnapshot);

  const pickDate = (value: string) => {
    if (!value) return;
    timeline.interrupt();
    loadDate(value);
  };
  // Leaving the map (tab bar, View County Trends, Back button or a link) pauses playback; the pending
  // frame is dropped, so the date on screen is the one the user returns to.
  const { phase, interrupt } = timeline;
  useEffect(() => {
    if (!onMap && phase === "playing") interrupt();
  }, [onMap, phase, interrupt]);
  const viewTrends = (fips: string) => {
    timeline.interrupt(); // pause before navigating, so no frame lands in between
    navigate({ tab: "trends", counties: [fips], start: null, end: null });
  };

  const togglePlayback = () => {
    cancelManual();
    setError(null);
    timeline.toggle();
  };

  const meta = snapshot?.meta;
  const unplotted = snapshot ? unplottedWithData(snapshot) : 0;
  const announce =
    timeline.phase === "paused" && meta ? `Timeline paused on ${longDate(meta.date)}.`
    : timeline.phase === "ended" && meta ? `Timeline ended on ${longDate(meta.date)}.`
    : "";

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>COVID-19 by U.S. county</h1>
          <p className="muted">
            {route.tab === "map"
              ? `Cumulative reported deaths per 100,000, ${meta?.scope ?? "50 states + DC"}.`
              : SUBTITLES[route.tab]}{" "}
            Source: New York Times, U.S. Census Bureau.
          </p>
        </div>
        <div className="header-controls" hidden={!onMap}>
          {/* Commits only complete dates: typing a year one digit at a time sends no request. Clearing
              the field does nothing; it shows the loaded date again on blur. */}
          <DateField
            label="Date"
            value={pendingDate ?? meta?.date ?? ""}
            min={meta?.date_range[0]}
            max={meta?.date_range[1]}
            onCommit={(v) => v && pickDate(v)}
          />
          <button type="button" className="timeline-btn" onClick={togglePlayback} disabled={!frames}>
            {timeline.label}
          </button>
          <span className="sr-only" aria-live="polite">{announce}</span>
        </div>
      </header>
      <nav className="tabs" aria-label="Views">
        <a href="#/map" className="tab" aria-current={onMap ? "page" : undefined}>U.S. Map</a>
        <a href={trendsHref} className="tab" aria-current={route.tab === "trends" ? "page" : undefined}>County Trends</a>
        <a href="#/waves" className="tab" aria-current={route.tab === "waves" ? "page" : undefined}>Arizona Waves</a>
        <a href="#/density" className="tab" aria-current={route.tab === "density" ? "page" : undefined}>Population Density</a>
      </nav>

      <div className="views">
      {route.tab === "trends" && (
        <main className="trends-main">
          <CountyTrends route={route} navigate={navigate} active />
        </main>
      )}
      {route.tab === "waves" && (
        <main className="trends-main">
          <ArizonaWaves />
        </main>
      )}
      {route.tab === "density" && (
        <main className="trends-main">
          <DensityView active />
        </main>
      )}
      {/* Off-stage rather than display:none: a hidden map would be resized to 0x0, and MapLibre
          re-constrains the camera at that size, so the zoom would change. Off-stage it keeps its size. */}
      {mapStarted && (
      <main className={onMap ? "layout" : "layout offstage"} inert={!onMap} aria-hidden={!onMap || undefined}>
        <div className="map-wrap">
          <USMap
            snapshot={snapshot}
            active={onMap}
            onViewTrends={viewTrends}
            onBasemap={setBasemap}
            notices={
              <>
                {loading && (
                  <p className="map-notice" role="status">
                    {pendingDate && meta ? `Loading ${longDate(pendingDate)}. The map currently shows ${longDate(meta.date)}.` : "Loading…"}
                  </p>
                )}
                {timeline.failedDate && (
                  <p className="map-notice warn" role="alert">
                    Playback paused: couldn’t load {longDate(timeline.failedDate)}.{meta && ` The map currently shows ${longDate(meta.date)}.`}
                  </p>
                )}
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
      )}
      </div>
    </div>
  );
}
