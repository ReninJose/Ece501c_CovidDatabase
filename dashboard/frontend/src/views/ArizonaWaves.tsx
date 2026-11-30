import { useEffect, useMemo, useState } from "react";
import { fetchWaves, type WaveCell, type WaveCounty, type WaveWindow, type Waves } from "../api";
import { css, useDarkMode } from "./chartUtils";

const n0 = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });
const short = (name: string) => name.replace(/ County$/, "");

const md = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const mdy = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "May 24 – Sep 13, 2020", or both years when the window crosses one. */
export function windowDates(w: Pick<WaveWindow, "t0" | "t1">) {
  const a = new Date(w.t0), b = new Date(w.t1);
  return a.getUTCFullYear() === b.getUTCFullYear() ? `${md.format(a)} – ${mdy.format(b)}` : `${mdy.format(a)} – ${mdy.format(b)}`;
}

// ---- Colour: one shared sequential scale for all four waves, on the average weekly rate.
const STEPS = 7; // --heat-1 .. --heat-7 in styles.css (light: pale -> dark blue; dark: recedes into the surface at 0)
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (rgb: number[]) => {
  const [r, g, b] = rgb.map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const INK_DARK = "#191919", INK_LIGHT = "#ffffff";

function makeScale(ramp: number[][], max: number) {
  return (v: number) => {
    const t = Math.min(Math.max(v / max, 0), 1) * (ramp.length - 1);
    const i = Math.min(Math.floor(t), ramp.length - 2), f = t - i;
    const rgb = ramp[i].map((c, k) => Math.round(c + (ramp[i + 1][k] - c) * f));
    const L = lum(rgb);
    // Whichever ink contrasts more with this fill.
    const ink = contrast(L, lum(hex(INK_DARK))) >= contrast(L, lum(hex(INK_LIGHT))) ? INK_DARK : INK_LIGHT;
    return { fill: `rgb(${rgb.join(",")})`, ink };
  };
}

interface Selected { fips: string; wave: number }

function DetailsCard({ county, cell, window, pinned }: { county: WaveCounty; cell: WaveCell; window: WaveWindow; pinned: boolean }) {
  const move = cell.rank_change;
  return (
    <section className={pinned ? "panel waves-card is-pinned" : "panel waves-card"} aria-labelledby="waves-card-h">
      <h2 id="waves-card-h">{county.name}</h2>
      <p className="muted small waves-card-when">
        <strong>{window.label}</strong> · {windowDates(window)} · {window.duration_days} days
      </p>
      <dl className="waves-dl">
        <div>
          <dt>Average weekly rate per 100,000</dt>
          <dd className="waves-big">{n0(cell.avg_weekly_rate)}</dd>
          <dd className="muted small">Net reported cases per 100,000 per 7 days, averaged over the window.</dd>
        </div>
        <div>
          <dt>Full-window rate per 100,000 ({window.duration_days} days)</dt>
          <dd>{n0(cell.rate_per_100k)}</dd>
          <dd className="muted small">{n0(cell.net_cases)} net reported cases over the whole window.</dd>
        </div>
        <div>
          <dt>Rank within this wave</dt>
          <dd>
            {cell.rank} of 15
            {move !== null && (
              <span className="muted small"> ({move === 0 ? "same as" : move > 0 ? `up ${move} from` : `down ${-move} from`} the previous wave)</span>
            )}
          </dd>
          <dd className="muted small">1 = highest rate among Arizona's 15 counties in {window.label}.</dd>
        </div>
      </dl>
      <p className="muted small waves-card-note">
        Arizona overall in {window.label}: {n0(window.az_avg_weekly_rate)} per week, {n0(window.az_rate_per_100k)} over the window.
        {!pinned && " Tap or click a cell to keep it here."}
      </p>
    </section>
  );
}

function Legend({ max, isDark }: { max: number; isDark: boolean }) {
  const [stops, setStops] = useState("");
  useEffect(() => {
    setStops(Array.from({ length: STEPS }, (_, i) => css(`--heat-${i + 1}`)).join(", "));
  }, [isDark]);
  return (
    <div className="waves-legend">
      <p className="field-label" id="waves-legend-h">Cell colour and number: average weekly net reported cases per 100,000</p>
      <div className="waves-ramp" style={{ background: `linear-gradient(to right, ${stops})` }} aria-hidden="true" />
      <div className="waves-ticks" aria-hidden="true">
        <span>0</span><span>{n0(max / 2)}</span><span>{n0(max)}</span>
      </div>
    </div>
  );
}

export default function ArizonaWaves() {
  const [data, setData] = useState<Waves | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [hover, setHover] = useState<Selected | null>(null);
  const isDark = useDarkMode();
  const [ramp, setRamp] = useState<number[][] | null>(null);

  useEffect(() => {
    fetchWaves().then(setData, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    setRamp(Array.from({ length: STEPS }, (_, i) => hex(css(`--heat-${i + 1}`))));
  }, [isDark]);

  // Rows in the report figure's order: mean rank across the four waves, then name.
  const rows = useMemo(() => {
    if (!data) return [];
    const mean = (c: WaveCounty) => c.waves.reduce((s, w) => s + w.rank, 0) / c.waves.length;
    return [...data.counties].sort((a, b) => mean(a) - mean(b) || a.name.localeCompare(b.name));
  }, [data]);
  const max = useMemo(() => {
    const m = Math.max(0, ...rows.flatMap((c) => c.waves.map((w) => w.avg_weekly_rate)));
    return Math.ceil(m / 200) * 200 || 1; // shared across all four waves
  }, [rows]);
  const scale = useMemo(() => (ramp ? makeScale(ramp, max) : null), [ramp, max]);

  if (error) {
    return (
      <div className="trends-page">
        <p className="notice warn" role="alert">Could not load the Arizona waves ({error}).{!/^\d{3}:/.test(error) && " Is the API running on port 8000?"}</p>
      </div>
    );
  }
  if (!data || !scale) return <div className="trends-page"><p className="muted" role="status">Loading…</p></div>;

  const active = hover ?? selected ?? { fips: rows[0].fips, wave: 1 };
  const county = rows.find((c) => c.fips === active.fips)!;
  const cell = county.waves.find((w) => w.wave === active.wave)!;
  const win = data.windows.find((w) => w.wave === active.wave)!;
  const isSel = (fips: string, wave: number) => selected?.fips === fips && selected.wave === wave;

  return (
    <div className="trends-page">
      <section className="panel" aria-labelledby="waves-h">
        <div className="chart-head">
          <h2 id="waves-h">Arizona waves, 15 counties</h2>
        </div>
        <p className="muted">
          Each box shows a county’s <strong>average weekly change in reported cases per 100,000 residents</strong>.
          The weekly average lets you compare waves of different lengths. Colors mean the same thing in every wave,
          and rates use April 2020 population. Select a box to see the full-wave rate and the county’s rank.
        </p>
        <Legend max={max} isDark={isDark} />
      </section>

      <div className="waves-layout">
        <section className="panel waves-grid-panel" aria-label="Heatmap">
          <div className="table-wrap">
            <table className="waves-grid" onMouseLeave={() => setHover(null)}>
              <caption className="sr-only">
                Average weekly net reported cases per 100,000 by Arizona county and wave. Rows ordered by mean rank across the waves.
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="waves-corner">County</th>
                  {data.windows.map((w) => (
                    <th scope="col" key={w.wave}>
                      <span className="waves-wlabel">{w.label}</span>
                      <span className="waves-wdates">{windowDates(w)}</span>
                      <span className="waves-wdays">{w.duration_days} days</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.fips}>
                    <th scope="row">{short(c.name)}</th>
                    {c.waves.map((w) => {
                      const { fill, ink } = scale(w.avg_weekly_rate);
                      const here = { fips: c.fips, wave: w.wave };
                      return (
                        <td key={w.wave}>
                          <button
                            type="button"
                            className="waves-cell"
                            style={{ background: fill, color: ink }}
                            aria-pressed={isSel(c.fips, w.wave)}
                            aria-label={`${c.name}, ${w.label}: ${n0(w.avg_weekly_rate)} per 100,000 per week; ${n0(w.rate_per_100k)} over the full window; rank ${w.rank} of 15 in this wave`}
                            onMouseEnter={() => setHover(here)}
                            onFocus={() => setHover(here)}
                            onBlur={() => setHover(null)}
                            onClick={() => setSelected(isSel(c.fips, w.wave) ? null : here)}
                          >
                            {n0(w.avg_weekly_rate)}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <DetailsCard county={county} cell={cell} window={win} pinned={!!selected} />
      </div>
      <p className="muted small">
        Source: report Analysis 2 ({data.meta.sql.join(", ")}), New York Times cumulative cases and U.S. Census Bureau April 2020 population.
        Net reported cases in a window = cumulative cases on the last day minus the first day.
      </p>
    </div>
  );
}
