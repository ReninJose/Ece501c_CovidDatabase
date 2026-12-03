import { useEffect, useRef, useState } from "react";
import { fetchDensity, type Density, type DensityPoint } from "../api";
import { css, loadPlotly, useDarkMode } from "./chartUtils";
import { SERIES_DARK, SERIES_LIGHT } from "./seriesColors";

const n0 = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });
const dens = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 2 : 1 });
const longDate = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });
const fmtDate = (iso: string) => longDate.format(new Date(iso));
const short = (name: string) => name.replace(/ County$/, "");
const LABELLED = new Set(["04013", "04019"]); // Maricopa and Pima, labelled as in the report figure

const EXCLUSIONS: { state: string; title: string; why: string }[] = [
  { state: "09", title: "Connecticut", why: "The Census county list uses Connecticut's nine planning regions (2022); the NYT reports by the eight former counties, so no case rows match." },
  { state: "36", title: "New York City", why: "The NYT reports the five boroughs as one New York City series without county FIPS codes, which the loader skips." },
  { state: "02", title: "Alaska", why: "The NYT combines some areas and still uses a former code (Valdez-Cordova, 02261), so these six have no rows." },
];

function Chart({ data, active }: { data: Density; active: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const isDark = useDarkMode();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadPlotly().then((Plotly) => {
      if (cancelled || !el.current) return;
      const text = css("--text"), text2 = css("--text-2"), border = css("--border"), surface = css("--surface");
      const highlight = (isDark ? SERIES_DARK : SERIES_LIGHT)[0];
      const narrow = el.current.clientWidth < 560;
      const trace = (pts: DensityPoint[], name: string, marker: Record<string, unknown>) => ({
        type: "scatter", mode: "markers", name,
        x: pts.map((p) => p.density), y: pts.map((p) => p.rate_per_100k),
        customdata: pts.map((p) => [`${p.name}, ${p.state}`, n0(p.population), n0(p.net_cases)]),
        marker,
        hovertemplate:
          "<b>%{customdata[0]}</b><br>Density %{x:,.2f} per km²<br>%{y:,.0f} net reported cases per 100,000" +
          "<br>%{customdata[2]} net cases · pop. %{customdata[1]}<extra></extra>",
      });
      const others = data.points.filter((p) => !p.arizona);
      const az = data.points.filter((p) => p.arizona);
      const traces = [
        trace(others, `Other U.S. counties (${n0(others.length)})`, { color: text2, opacity: 0.35, size: narrow ? 4 : 5 }),
        // Surface ring so overlapping Arizona dots stay separate and stand off the gray cloud.
        trace(az, `Arizona counties (${az.length})`, { color: highlight, size: 9, line: { color: surface, width: 1.5 } }),
      ];
      const annotations = az.filter((p) => LABELLED.has(p.fips)).map((p) => ({
        x: Math.log10(p.density), y: p.rate_per_100k, text: short(p.name), showarrow: false,
        xanchor: "left", xshift: 8, yshift: -8, font: { color: text, size: 12 },
      }));
      const layout = {
        font: { family: "Roboto, system-ui, sans-serif", size: 13, color: text2 },
        paper_bgcolor: surface, plot_bgcolor: surface,
        margin: { t: 8, r: 12, b: 8, l: 8 },
        height: narrow ? 380 : 460,
        showlegend: true,
        legend: { orientation: "h", x: 0, xanchor: "left", y: 1.02, yanchor: "bottom", font: { color: text, size: 13 } },
        hovermode: "closest",
        hoverlabel: { bgcolor: surface, bordercolor: text2, font: { family: "Roboto, system-ui, sans-serif", color: text, size: 13 } },
        annotations,
        xaxis: {
          type: "log", fixedrange: true, automargin: true,
          title: { text: narrow ? "People per km² (April 2020, log scale)" : "Population density, April 2020 (people per km², log scale)", font: { color: text2, size: 13 } },
          tickvals: [0.01, 0.1, 1, 10, 100, 1000, 10000], ticktext: ["0.01", "0.1", "1", "10", "100", "1,000", "10,000"],
          showgrid: true, gridcolor: border, zeroline: false, linecolor: border, ticks: "outside", tickcolor: border,
        },
        yaxis: {
          title: { text: narrow ? "Cases per 100,000" : "Net reported cases per 100,000", font: { color: text2, size: 13 } },
          fixedrange: true, automargin: true, tickformat: ",~r", separatethousands: true, rangemode: "tozero",
          gridcolor: border, zeroline: true, zerolinecolor: border,
        },
      };
      Plotly.react(el.current, traces, layout, { responsive: true, displayModeBar: false, displaylogo: false }).then(() => {
        if (!cancelled && el.current) el.current.dataset.ready = "true";
      });
    }, (e: unknown) => {
      console.error("Plotly could not be loaded:", e);
      if (!cancelled) setFailed(true);
    });
    return () => { cancelled = true; };
  }, [data, isDark]);

  useEffect(() => {
    if (!active) return;
    loadPlotly().then((Plotly) => el.current?.dataset.ready && Plotly.Plots.resize(el.current), () => {});
  }, [active]);
  useEffect(() => () => {
    const node = el.current;
    if (node) loadPlotly().then((Plotly) => Plotly.purge(node), () => {});
  }, []);

  if (failed) return <p className="notice warn" role="alert">The chart library could not be loaded. The Arizona table below still lists each county.</p>;
  return (
    <div ref={el} className="trends-chart density-chart" role="img"
      aria-label={`Scatter plot of ${n0(data.points.length)} counties: population density on a log scale against net reported cases per 100,000. Arizona counties are highlighted; their values are in the table below.`} />
  );
}

export default function DensityView({ active }: { active: boolean }) {
  const [data, setData] = useState<Density | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetchDensity().then(setData, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) {
    return (
      <div className="trends-page">
        <p className="notice warn" role="alert">Could not load the density comparison ({error}).{!/^\d{3}:/.test(error) && " Is the API running on port 8000?"}</p>
      </div>
    );
  }
  if (!data) return <div className="trends-page"><p className="muted" role="status">Loading…</p></div>;

  const { coverage, quintiles } = data;
  const az = data.points.filter((p) => p.arizona).sort((a, b) => b.density - a.density);
  const byState = (s: string) => data.excluded.filter((c) => c.fips.startsWith(s));
  const q = (i: number) => n0(quintiles[i].median_rate);
  const peak = quintiles.reduce((best, x) => (x.median_rate > best.median_rate ? x : best));

  return (
    <div className="trends-page">
      <section className="panel chart-panel" aria-labelledby="density-h">
        <div className="chart-head">
          <h2 id="density-h">Population density and reported cases</h2>
        </div>
        <p className="muted small">
          Net reported cases per 100,000 from {fmtDate(data.meta.start)} to {fmtDate(data.meta.end)}, April 2020 population
          and land area. {data.meta.scope}.
        </p>
        <div className="chart-body"><Chart data={data} active={active} /></div>
      </section>

      <div className="density-cards">
        <section className="panel" aria-labelledby="density-assoc-h">
          <h2 id="density-assoc-h">What the comparison shows</h2>
          <p>
            A <strong>weak association</strong> between density and reported case rate (Spearman ρ = {data.spearman_rho.toFixed(3)}).
            The median rate rises from {q(0)} per 100,000 in the lowest-density fifth of counties to {n0(peak.median_rate)} in
            the {["lowest", "second", "middle", "fourth", "highest"][peak.q - 1]} fifth, then falls to {q(4)} in the densest fifth, so
            rates do not rise steadily with density, and they vary widely within every density group.
          </p>
          <p className="muted small">
            These are associations between reported counts and density. They do not show that density causes higher or lower
            rates, and they do not account for differences in testing, age structure or other factors.
          </p>
        </section>

        <section className="panel" aria-labelledby="density-cov-h">
          <h2 id="density-cov-h">Data coverage</h2>
          <p className="stat">
            <strong>{n0(coverage.eligible)} of {n0(coverage.denominator)}</strong> county areas are compared.
          </p>
          <p className="muted small">
            A county needs April 2020 population, land area and case rows on both dates. The {n0(coverage.denominator - coverage.eligible)} left
            out have no case rows, because the NYT and the Census use different geographic units:
          </p>
          <ul className="density-excl">
            {EXCLUSIONS.map((x) => (
              <li key={x.state}><strong>{x.title} ({byState(x.state).length}).</strong> {x.why}</li>
            ))}
          </ul>
          <details>
            <summary>List the {data.excluded.length} excluded areas</summary>
            <ul className="fips-list">
              {data.excluded.map((c) => <li key={c.fips}>{c.name}, {c.state} <span className="muted">({c.fips})</span></li>)}
            </ul>
          </details>
        </section>
      </div>

      <section className="panel" aria-labelledby="density-az-h">
        <h2 id="density-az-h">Arizona counties</h2>
        <div className="table-wrap">
          <table className="summary">
            <thead>
              <tr>
                <th scope="col">County</th>
                <th scope="col">People per km²</th>
                <th scope="col">Net reported cases per 100,000</th>
                <th scope="col">Net reported cases</th>
              </tr>
            </thead>
            <tbody>
              {az.map((p) => (
                <tr key={p.fips}>
                  <th scope="row">{short(p.name)}</th>
                  <td>{dens(p.density)}</td>
                  <td>{n0(p.rate_per_100k)}</td>
                  <td>{n0(p.net_cases)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">Sorted by density. Source: report Analysis 3 ({data.meta.sql.join(", ")}).</p>
      </section>
    </div>
  );
}
