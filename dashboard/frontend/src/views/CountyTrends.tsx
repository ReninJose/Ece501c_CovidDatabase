import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fetchCounties, fetchHealth, fetchTrends, type CountyOption, type TrendSeries, type Trends } from "../api";
import { FIPS, isISODate, MAX_COUNTIES, type Route } from "../route";
import CountySelect, { countyLabel } from "./CountySelect";
import { SERIES_DARK, SERIES_LIGHT } from "./seriesColors";
import type { ChartSeries } from "./TrendsChart";

// The chart module pulls in Plotly; load it only when this tab renders.
const TrendsChart = lazy(() => import("./TrendsChart"));

export const DEFAULT_COUNTIES = ["04019", "04013", "04005"]; // Pima, Maricopa, Coconino

type TrendsRoute = Extract<Route, { tab: "trends" }>;

interface Props {
  route: TrendsRoute;
  navigate: (r: Route, opts?: { replace?: boolean }) => void;
  active: boolean;
}

const fmtDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const shortDate = (iso: string) => fmtDate.format(new Date(iso));
const num = (x: number | null, digits = 0) =>
  x === null ? "—" : x.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });

/** Stable colour slots: a county keeps its slot while selected; a new county takes the lowest free one. */
function useSlots(selected: string[]) {
  const slots = useRef(new Map<string, number>());
  return useMemo(() => {
    const m = slots.current;
    for (const f of [...m.keys()]) if (!selected.includes(f)) m.delete(f);
    for (const f of selected) {
      if (m.has(f)) continue;
      const used = new Set(m.values());
      let s = 0;
      while (used.has(s)) s++;
      m.set(f, s);
    }
    return new Map(m);
  }, [selected]);
}

const isDarkNow = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

/**
 * A date filter. Chrome reports a value on every keystroke while a year is typed (0002, 0020, 0202,
 * 2021), so the field keeps its own draft and only commits a complete date (four-digit year >= 1000)
 * or an empty field. On blur an incomplete draft reverts to the committed value.
 */
function DateField({ label, value, min, max, disabled, onCommit }: {
  label: string; value: string; min?: string; max?: string; disabled: boolean; onCommit: (v: string | null) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <label className="date">
      {label}
      <input
        type="date" value={draft} min={min} max={max} disabled={disabled}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          if (v === "") onCommit(null);
          else if (isISODate(v) && Number(v.slice(0, 4)) >= 1000) onCommit(v);
        }}
        onBlur={() => setDraft(value)}
      />
    </label>
  );
}

function Summary({ series, labels }: { series: TrendSeries[]; labels: Map<string, string> }) {
  return (
    <div className="table-wrap">
      <table className="summary">
        <caption className="sr-only">Summary of each selected county for the selected weeks</caption>
        <thead>
          <tr>
            <th scope="col">County</th>
            <th scope="col">Weeks with data</th>
            <th scope="col">Weeks without a rate</th>
            <th scope="col">Peak week ending</th>
            <th scope="col">Peak weekly cases per 100,000</th>
            <th scope="col">Negative weeks</th>
          </tr>
        </thead>
        <tbody>
          {series.map((s) => {
            const ok = s.weeks.filter((w) => w.rate_per_100k !== null);
            const peak = ok.reduce<(typeof ok)[number] | null>((p, w) => (p === null || w.rate_per_100k! > p.rate_per_100k! ? w : p), null);
            return (
              <tr key={s.fips}>
                <th scope="row">{labels.get(s.fips)}</th>
                <td>{num(ok.length)}</td>
                <td>{num(s.weeks.length - ok.length)}</td>
                <td>{peak ? shortDate(peak.week_end) : "—"}</td>
                <td>{peak ? num(peak.rate_per_100k, 1) : "—"}</td>
                <td>{num(ok.filter((w) => w.net_cases! < 0).length)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function CountyTrends({ route, navigate, active }: Props) {
  const [counties, setCounties] = useState<CountyOption[] | null>(null);
  const [range, setRange] = useState<[string, string] | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [data, setData] = useState<Trends | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all([fetchCounties(ctrl.signal), fetchHealth(ctrl.signal)]).then(
      ([c, h]) => {
        setCounties(c);
        setRange(h.date_range);
      },
      (e: unknown) => {
        if (!ctrl.signal.aborted) setSetupError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => ctrl.abort();
  }, []);

  const requested = route.counties ?? DEFAULT_COUNTIES;
  const known = useMemo(() => (counties ? new Set(counties.map((c) => c.fips)) : null), [counties]);
  const unknown = known ? requested.filter((f) => !known.has(f)) : [];
  const valid = known ? requested.filter((f) => known.has(f)) : requested.filter((f) => FIPS.test(f));
  const overLimit = valid.slice(MAX_COUNTIES);
  const selectedKey = valid.slice(0, MAX_COUNTIES).join(",");
  const selected = useMemo(() => (selectedKey ? selectedKey.split(",") : []), [selectedKey]);
  const slots = useSlots(selected);
  const nameByFips = useMemo(() => new Map((counties ?? []).map((c) => [c.fips, countyLabel(c)])), [counties]);
  const labels = useMemo(() => new Map(selected.map((f) => [f, nameByFips.get(f) ?? f])), [nameByFips, selected]);

  const start = route.start ?? range?.[0] ?? "";
  const end = route.end ?? range?.[1] ?? "";
  const badDate = [["Start", start], ["End", end]].find(([, v]) => v && !isISODate(v));
  const invalid =
    badDate ? `${badDate[0]} date “${badDate[1]}” is not a valid date (YYYY-MM-DD).`
    : !range ? null
    : start < range[0] || start > range[1] || end < range[0] || end > range[1]
      ? `Dates must be between ${shortDate(range[0])} and ${shortDate(range[1])}.`
    : start > end ? "The start date must be on or before the end date."
    : null;

  // Fetch when the selection or range changes. Wait for the county list, so unknown codes from a
  // hand-edited URL are dropped first; a newer request aborts the older one.
  useEffect(() => {
    if (!counties || !range || invalid || selected.length === 0) {
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchTrends(selected, route.start, route.end, ctrl.signal).then(
      (d) => {
        setData(d);
        setLoading(false);
      },
      (e: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      },
    );
    return () => ctrl.abort();
  }, [counties, range, invalid, selected, route.start, route.end]);

  const update = (patch: Partial<TrendsRoute>) => navigate({ ...route, ...patch }, { replace: true });
  const setDate = (key: "start" | "end", value: string | null) => {
    // Clearing a date returns it to the data range's first or last day.
    let v = value;
    if (v && range && v === range[key === "start" ? 0 : 1]) v = null; // the default: keep the link short
    update(key === "start" ? { start: v } : { end: v });
  };
  const isDefault = route.counties === null && !route.start && !route.end;

  const palette = isDarkNow() ? SERIES_DARK : SERIES_LIGHT;
  const colorOf = (f: string) => palette[slots.get(f) ?? 0];

  // What the chart shows: the latest response, in the current selection order.
  const current = data && data.meta.start === (route.start ?? range?.[0]) && data.meta.end === (route.end ?? range?.[1])
    ? selected.map((f) => data.series.find((s) => s.fips === f)).filter((s): s is TrendSeries => !!s)
    : null;
  const complete = current !== null && current.length === selected.length;
  const noSundays = complete && current.every((s) => s.weeks.length === 0);
  const plotted = complete ? current.filter((s) => s.weeks.some((w) => w.rate_per_100k !== null)) : [];
  const allNull = complete && !noSundays && plotted.length === 0;
  const withoutRate = complete && !noSundays ? current.filter((s) => !plotted.includes(s)) : [];
  const chartSeries = useMemo<ChartSeries[]>(
    () => plotted.map((s) => ({ fips: s.fips, label: labels.get(s.fips)!, slot: slots.get(s.fips) ?? 0, weeks: s.weeks })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, selectedKey, labels, slots],
  );

  let body: ReactNode;
  if (setupError) {
    body = <p className="notice warn" role="alert">Could not load the county list ({setupError}).{!/^\d{3}:/.test(setupError) && " Is the API running on port 8000?"}</p>;
  } else if (invalid) {
    body = <div className="empty" role="alert"><p className="empty-title">Check the dates</p><p>{invalid}</p></div>;
  } else if (selected.length === 0) {
    body = <div className="empty"><p className="empty-title">No county selected</p><p>Search for a county above to see its weekly trend.</p></div>;
  } else if (error) {
    body = <p className="notice warn" role="alert">Could not load the trends ({error}).</p>;
  } else if (!complete) {
    body = <p className="empty" role="status">Loading…</p>;
  } else if (noSundays) {
    body = (
      <div className="empty" role="status">
        <p className="empty-title">No weeks in this range</p>
        <p>Weeks end on Sundays, and {shortDate(start)} to {shortDate(end)} contains no Sunday. Widen the range to include one.</p>
      </div>
    );
  } else if (allNull) {
    body = (
      <div className="empty" role="status">
        <p className="empty-title">No computable rate</p>
        <p>
          {current.length === 1 ? `${labels.get(current[0].fips)} has no` : "None of the selected counties has a"} weekly rate in this range.
          A rate needs reported cumulative cases on a Sunday and exactly seven days earlier.
          {current.some((s) => s.weeks.every((w) => w.status === "no_end_row")) &&
            (current.length === 1 ? " This county has no reports in this range." : " Some of them have no reports in this range.")}
        </p>
      </div>
    );
  } else {
    body = (
      <Suspense fallback={<p className="empty" role="status">Loading chart…</p>}>
        <TrendsChart series={chartSeries} start={data!.meta.start} end={data!.meta.end} active={active} />
      </Suspense>
    );
  }

  return (
    <div className="trends-page">
      <section className="panel filters" aria-label="Filters">
        <CountySelect options={counties} selected={selected} onChange={(c) => update({ counties: c })} max={MAX_COUNTIES} colorOf={colorOf} />
        <div className="filter-dates">
          <DateField label="Start" value={start} min={range?.[0]} max={range?.[1]} disabled={!range} onCommit={(v) => setDate("start", v)} />
          <DateField label="End" value={end} min={range?.[0]} max={range?.[1]} disabled={!range} onCommit={(v) => setDate("end", v)} />
          <button type="button" className="timeline-btn" disabled={isDefault} onClick={() => navigate({ tab: "trends", counties: null, start: null, end: null }, { replace: true })}>
            Reset filters
          </button>
        </div>
        {unknown.length > 0 && (
          <p className="notice warn" role="status">Ignored unknown county {unknown.length === 1 ? "code" : "codes"} in the link: {unknown.join(", ")}.</p>
        )}
        {overLimit.length > 0 && (
          <p className="notice warn" role="status">
            The link lists more than {MAX_COUNTIES} counties; showing the first {MAX_COUNTIES}. Not shown: {overLimit.map((f) => nameByFips.get(f) ?? f).join(", ")}.
          </p>
        )}
      </section>

      <section className="panel chart-panel" aria-labelledby="trends-h" aria-busy={loading}>
        <div className="chart-head">
          <h2 id="trends-h">Weekly net reported cases per 100,000 residents</h2>
          {loading && complete && <span className="muted small" role="status">Updating…</span>}
        </div>
        <p className="muted small">
          Each week ends on a Sunday: cumulative reported cases that Sunday minus seven days earlier, per 100,000 residents (April 2020 population).
          A break in a line is a week without both reports. Values below zero are downward revisions.
        </p>
        <div className="chart-body">{body}</div>
        {withoutRate.length > 0 && (
          <p className="notice" role="status">
            Not plotted, no computable rate in this range: {withoutRate.map((s) => labels.get(s.fips)).join("; ")}.
          </p>
        )}
      </section>

      {complete && !noSundays && current.length > 0 && !invalid && !error && (
        <section className="panel" aria-labelledby="summary-h">
          <h2 id="summary-h">Summary, {shortDate(data!.meta.start)} to {shortDate(data!.meta.end)}</h2>
          <Summary series={current} labels={labels} />
        </section>
      )}
    </div>
  );
}
