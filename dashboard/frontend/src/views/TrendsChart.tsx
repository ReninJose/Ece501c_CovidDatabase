import { useEffect, useRef, useState } from "react";
import type { TrendWeek } from "../api";
import { SERIES_DARK, SERIES_LIGHT } from "./seriesColors";

export interface ChartSeries {
  fips: string;
  label: string; // "Pima County, AZ"
  slot: number; // 0-7
  weeks: TrendWeek[];
}

type Plotly = (typeof import("plotly.js-basic-dist-min"))["default"];
let plotlyPromise: Promise<Plotly> | null = null;
// Loaded on first use, so the map tab's bundle does not include Plotly.
const loadPlotly = () => (plotlyPromise ??= import("plotly.js-basic-dist-min").then((m) => m.default));

const dark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

function useDarkMode() {
  const [isDark, setDark] = useState(dark);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return isDark;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

interface Props {
  series: ChartSeries[];
  start: string;
  end: string;
  /** False while the tab is hidden; the chart is resized when it becomes visible again. */
  active: boolean;
}

export default function TrendsChart({ series, start, end, active }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const isDark = useDarkMode();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadPlotly().then((Plotly) => {
      if (cancelled || !el.current) return;
      const palette = isDark ? SERIES_DARK : SERIES_LIGHT;
      const text = css("--text"), text2 = css("--text-2"), border = css("--border"), surface = css("--surface");
      const narrow = el.current.clientWidth < 560;
      const data = series.map((s) => {
        const y = s.weeks.map((w) => w.rate_per_100k);
        // A week between two gaps would be invisible as a line, so it gets a dot.
        const size = y.map((v, i) => (v !== null && (i === 0 || y[i - 1] === null) && (i === y.length - 1 || y[i + 1] === null) ? 8 : 0));
        return {
          type: "scatter",
          mode: "lines+markers",
          name: s.label,
          x: s.weeks.map((w) => w.week_end),
          y,
          connectgaps: false, // null = not computable: break the line, never bridge or zero-fill
          line: { color: palette[s.slot], width: 2 },
          marker: { color: palette[s.slot], size },
          hovertemplate: "<b>%{fullData.name}</b><br>Week ending %{x|%b %-d, %Y}<br>%{y:,.1f} per 100,000<extra></extra>",
        };
      });
      const layout = {
        font: { family: "Roboto, system-ui, sans-serif", size: 13, color: text2 },
        paper_bgcolor: surface,
        plot_bgcolor: surface,
        margin: { t: 8, r: 12, b: 8, l: 8 },
        height: narrow ? 340 : 420,
        showlegend: true,
        legend: { orientation: "h", x: 0, xanchor: "left", y: -0.12, yanchor: "top", font: { color: text, size: 13 } },
        hovermode: "closest",
        // The tooltip shares the chart's surface colour, so its edge uses the secondary text ink (a
        // hairline border colour is nearly invisible against the surface, in dark mode especially).
        hoverlabel: { bgcolor: surface, bordercolor: text2, font: { family: "Roboto, system-ui, sans-serif", color: text, size: 13 } },
        xaxis: {
          type: "date", range: [start, end], fixedrange: true, automargin: true,
          showgrid: false, linecolor: border, ticks: "outside", tickcolor: border, nticks: narrow ? 4 : 8,
        },
        yaxis: {
          title: { text: "Cases per 100,000", font: { color: text2, size: 13 } },
          fixedrange: true, automargin: true, tickformat: ",~r", separatethousands: true,
          gridcolor: border, zeroline: true, zerolinecolor: text2, zerolinewidth: 1, // negative revisions dip below this
        },
      };
      // fixedrange: no drag-zoom, so touch scrolling over the chart still scrolls the page; the date filters set the range.
      const config = { responsive: true, displayModeBar: false, displaylogo: false };
      Plotly.react(el.current, data, layout, config).then(() => {
        if (!cancelled && el.current) el.current.dataset.ready = "true";
      });
    }, (e: unknown) => {
      console.error("Plotly could not be loaded:", e);
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [series, start, end, isDark]);

  // Resize when the tab is shown again (a hidden chart cannot measure its width).
  useEffect(() => {
    if (!active) return;
    loadPlotly().then((Plotly) => el.current?.dataset.ready && Plotly.Plots.resize(el.current), () => {});
  }, [active]);

  useEffect(() => () => {
    const node = el.current;
    if (node) loadPlotly().then((Plotly) => Plotly.purge(node), () => {});
  }, []);

  if (failed) return <p className="notice warn" role="alert">The chart library could not be loaded. The table below still lists each county.</p>;
  return <div ref={el} className="trends-chart" role="img" aria-label="Line chart of weekly net reported cases per 100,000 residents for the selected counties; values are in the table below" />;
}
