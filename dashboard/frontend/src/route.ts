import { useCallback, useEffect, useState } from "react";

/**
 * Hash routes, so a tab can be opened directly without server configuration:
 *   #/map (or no hash)                                   U.S. Map
 *   #/trends                                             County Trends with the defaults
 *   #/trends?counties=04019,04013&start=2021-01-03&end=2022-06-26
 *   #/waves                                              Arizona Waves
 *   #/density                                            Population Density
 * `counties` absent = the defaults; `counties=` (empty) = nothing selected. Dates absent = data range.
 */
export type Route =
  | { tab: "map" }
  | { tab: "waves" }
  | { tab: "density" }
  | { tab: "trends"; counties: string[] | null; start: string | null; end: string | null };

export const MAX_COUNTIES = 8;
export const FIPS = /^\d{5}$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date written as YYYY-MM-DD (rejects 2021-02-30). */
export const isISODate = (v: string) => ISO.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  if (path === "/waves") return { tab: "waves" };
  if (path === "/density") return { tab: "density" };
  if (path !== "/trends") return { tab: "map" };
  const q = new URLSearchParams(query);
  const raw = q.get("counties");
  const dateParam = (k: string) => q.get(k) || null; // validated by County Trends, which explains a bad one
  return {
    tab: "trends",
    // FIPS stay text. Every code is kept as written (deduplicated); County Trends drops unknown or
    // malformed codes and any beyond MAX_COUNTIES, and says so.
    counties: raw === null ? null : [...new Set(raw.split(",").map((f) => f.trim()).filter(Boolean))],
    start: dateParam("start"),
    end: dateParam("end"),
  };
}

export function formatRoute(r: Route): string {
  if (r.tab !== "trends") return `#/${r.tab}`;
  const q: string[] = [];
  if (r.counties) q.push(`counties=${r.counties.map(encodeURIComponent).join(",")}`);
  if (r.start) q.push(`start=${encodeURIComponent(r.start)}`);
  if (r.end) q.push(`end=${encodeURIComponent(r.end)}`);
  return `#/trends${q.length ? `?${q.join("&")}` : ""}`;
}

/** Current route plus navigate(). `replace` updates the URL without a new history entry (filter edits). */
export function useRoute() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const navigate = useCallback((r: Route, opts?: { replace?: boolean }) => {
    const hash = formatRoute(r);
    if (opts?.replace) {
      window.history.replaceState(window.history.state, "", hash);
      setRoute(parseRoute(hash)); // replaceState fires no hashchange
    } else if (window.location.hash !== hash) {
      window.location.hash = hash; // hashchange updates the route
    }
  }, []);
  return [route, navigate] as const;
}
