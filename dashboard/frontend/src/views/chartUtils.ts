// Shared by the chart views (County Trends, Population Density, Arizona Waves).
import { useEffect, useState } from "react";

type Plotly = (typeof import("plotly.js-basic-dist-min"))["default"];
let plotlyPromise: Promise<Plotly> | null = null;
// Loaded on first use, so the map tab's bundle does not include Plotly.
export const loadPlotly = () => (plotlyPromise ??= import("plotly.js-basic-dist-min").then((m) => m.default));

const dark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

export function useDarkMode() {
  const [isDark, setDark] = useState(dark);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return isDark;
}

export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

