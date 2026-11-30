import { useEffect, useRef, useState } from "react";
import {
  AttributionControl,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapMouseEvent,
  type StyleSpecification,
} from "maplibre-gl";
// MapLibre finds its worker relative to its own module URL, which breaks once Vite bundles it.
// Importing the worker with ?url makes Vite serve it in dev and emit it as an asset in the build.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { CountyProperties, Snapshot, SnapshotStatus } from "../api";

setWorkerUrl(workerUrl);

// Basemap: OpenFreeMap "Positron" (free, no API key, OpenStreetMap data). Needs internet access.
// If it cannot be loaded, the map falls back to a plain background; the county points still render.
const BASEMAP_URL = "https://tiles.openfreemap.org/styles/positron";
const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#f2f2ef" } }],
};

// Deaths per 100,000 (April 2020 population). Ordinal blue ramp, validated with the dataviz
// skill's validate_palette.js --ordinal (light end clears 2:1 on the light surface).
export const BINS: { min: number; max: number | null; color: string }[] = [
  { min: 0, max: 250, color: "#84b9f3" },
  { min: 250, max: 400, color: "#519ced" },
  { min: 400, max: 550, color: "#257de0" },
  { min: 550, max: 700, color: "#1b64be" },
  { min: 700, max: null, color: "#0e3d7e" },
];
export const NO_DATA_STROKE = "#7a7a7a";

const colorExpr: ExpressionSpecification = [
  "step",
  ["get", "deaths_per_100k"],
  BINS[0].color,
  ...BINS.slice(1).flatMap((b) => [b.min, b.color]),
] as ExpressionSpecification;

const radiusExpr: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 2, 2.5, 4, 4, 7, 8];

const CONUS: [[number, number], [number, number]] = [[-125, 24], [-66.5, 49.5]];

// Count-only clustering when zoomed out. Clusters show how many county points they hold, never a
// rate. Above CLUSTER_MAX_ZOOM every county is its own point, so clicking a cluster zooms to
// CLUSTER_MAX_ZOOM + 1, where all of its counties are guaranteed to be separate points.
const CLUSTER_MAX_ZOOM = 5;
const CLUSTER_RADIUS = 25;
const SEPARATE_ZOOM = CLUSTER_MAX_ZOOM + 1;
const IS_POINT: ExpressionSpecification = ["!", ["has", "point_count"]];

function clusterButton(count: number, onClick: () => void): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "cluster";
  const size = Math.round(Math.min(46, 20 + Math.sqrt(count) * 2.2));
  el.style.width = el.style.height = `${size}px`;
  el.textContent = count.toLocaleString("en-US");
  el.setAttribute("aria-label", `${count} counties. Zoom in to see them.`);
  el.title = `${count} counties. Click to zoom in.`;
  el.addEventListener("click", (ev) => {
    ev.stopPropagation(); // not a map click: do not unpin or pick a county underneath
    onClick();
  });
  return el;
}

const STATUS_TEXT: Record<SnapshotStatus, string> = {
  reported: "Reported",
  no_row: "No data: no row for this date",
  null_value: "No data: value missing in row",
};

// MapLibre drops null properties when it tiles GeoJSON, so a missing value arrives as undefined here.
const fmt = (n: number | null | undefined, digits = 0) =>
  n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });

function popupHTML(p: CountyProperties, hint?: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<div class="tip">
    <div class="tip-title">${esc(p.name)}, ${esc(p.state)} <span class="tip-fips">${p.fips}</span></div>
    <div class="tip-status">${STATUS_TEXT[p.status]}</div>
    <table>
      <tr><th>Deaths per 100k</th><td>${fmt(p.deaths_per_100k, 1)}</td></tr>
      <tr><th>Deaths (cumulative)</th><td>${fmt(p.deaths)}</td></tr>
      <tr><th>Cases (cumulative)</th><td>${fmt(p.cases)}</td></tr>
      <tr><th>Population (Apr 2020)</th><td>${fmt(p.population)}</td></tr>
    </table>${hint ? `<div class="tip-hint">${hint}</div>` : ""}</div>`;
}

export type BasemapState = "loading" | "online" | "fallback";

interface Props {
  snapshot: Snapshot | null;
  onBasemap?: (state: BasemapState) => void;
}

export default function USMap({ snapshot, onBasemap }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const pinnedRef = useRef<{ popup: Popup | null; fips: string | null }>({ popup: null, fips: null });
  const byFips = useRef(new globalThis.Map<string, CountyProperties>());
  const clusterMarkers = useRef(new globalThis.Map<number, Marker>());

  // Properties straight from the API (tiled features lose null-valued properties).
  const propsFor = (fips: string, fallback: CountyProperties) => byFips.current.get(fips) ?? fallback;
  const unpin = () => {
    const p = pinnedRef.current.popup;
    pinnedRef.current = { popup: null, fips: null };
    p?.remove();
  };

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let map: MapLibreMap | null = null;
    onBasemap?.("loading");

    (async () => {
      let style: StyleSpecification | string = FALLBACK_STYLE;
      let state: BasemapState = "fallback";
      try {
        const res = await fetch(BASEMAP_URL);
        if (res.ok) {
          style = (await res.json()) as StyleSpecification;
          state = "online";
        }
      } catch {
        /* offline: keep the fallback style */
      }
      if (cancelled || !container.current) return;
      onBasemap?.(state);

      map = new MapLibreMap({
        container: container.current,
        style,
        bounds: CONUS,
        fitBoundsOptions: { padding: 20 },
        attributionControl: false,
      });
      map.addControl(new NavigationControl({ showCompass: false }), "top-right");
      map.addControl(new AttributionControl({ compact: true, customAttribution: "County points: U.S. Census Bureau 2023 Gazetteer" }));
      mapRef.current = map;

      // "style.load" fires once the style is parsed; "load" would also wait for every basemap tile,
      // so a slow tile server would hold back the county data.
      map.once("style.load", () => {
        const m = map!;
        m.addSource("counties", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
          cluster: true,
          clusterMaxZoom: CLUSTER_MAX_ZOOM,
          clusterRadius: CLUSTER_RADIUS,
        });
        // Individual points only (clusters are drawn as HTML buttons below).
        // Reported value (including a true 0): filled circle with a 1px surface ring.
        m.addLayer({
          id: "county-value",
          type: "circle",
          source: "counties",
          filter: ["all", IS_POINT, ["!=", ["get", "deaths_per_100k"], null]],
          paint: { "circle-color": colorExpr, "circle-radius": radiusExpr, "circle-stroke-color": "#ffffff", "circle-stroke-width": 0.75 },
        });
        // Missing value (no row, NULL value, or no population): hollow gray ring, drawn on top.
        m.addLayer({
          id: "county-missing",
          type: "circle",
          source: "counties",
          filter: ["all", IS_POINT, ["==", ["get", "deaths_per_100k"], null]],
          paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": radiusExpr, "circle-stroke-color": NO_DATA_STROKE, "circle-stroke-width": 1.5 },
        });

        // Clusters as HTML buttons: the count needs no map fonts (the offline style has none),
        // and a button is clickable, tappable and keyboard-focusable.
        const updateClusters = () => {
          if (!m.getSource("counties") || !m.isSourceLoaded("counties")) return;
          const seen = new Set<number>();
          for (const f of m.querySourceFeatures("counties", { filter: ["has", "point_count"] })) {
            const props = f.properties as { cluster_id: number; point_count: number };
            const id = props.cluster_id;
            if (seen.has(id)) continue; // a cluster can appear in several tiles
            seen.add(id);
            if (clusterMarkers.current.has(id)) continue;
            const lngLat = (f.geometry as GeoJSON.Point).coordinates as [number, number];
            const el = clusterButton(props.point_count, () => {
              m.easeTo({ center: lngLat, zoom: Math.max(m.getZoom(), SEPARATE_ZOOM) });
            });
            clusterMarkers.current.set(id, new Marker({ element: el }).setLngLat(lngLat).addTo(m));
          }
          for (const [id, marker] of clusterMarkers.current) {
            if (!seen.has(id)) {
              marker.remove();
              clusterMarkers.current.delete(id);
            }
          }
          m.getContainer().dataset.clusters = String(clusterMarkers.current.size);
        };
        m.on("render", updateClusters);
        // Current zoom on the container, for tests and debugging.
        const markZoom = () => (m.getContainer().dataset.zoom = m.getZoom().toFixed(2));
        m.on("moveend", markZoom);
        markZoom();

        // Nearest county under a point; the hit box is larger than the mark (bigger still for touch).
        const countyAt = (e: MapMouseEvent, pad: number) => {
          const { x, y } = e.point;
          return m.queryRenderedFeatures([[x - pad, y - pad], [x + pad, y + pad]], {
            layers: ["county-missing", "county-value"],
          })[0];
        };

        // Hover: transient popup. One handler for both layers, because per-layer mouseleave
        // handlers would remove each other's popup.
        const hover = new Popup({ closeButton: false, closeOnClick: false, offset: 8, maxWidth: "280px" });
        m.on("mousemove", (e: MapMouseEvent) => {
          const f = countyAt(e, 3);
          const fips = (f?.properties as CountyProperties | undefined)?.fips;
          m.getCanvas().style.cursor = f ? "pointer" : "";
          if (!f || fips === pinnedRef.current.fips) {
            hover.remove();
            return;
          }
          hover.setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
            .setHTML(popupHTML(propsFor(fips!, f.properties as unknown as CountyProperties), "Click to pin")).addTo(m);
        });
        m.on("mouseout", () => hover.remove());

        // Click or tap: pin the county's details until closed, Escape, or a click on empty map.
        m.on("click", (e: MapMouseEvent) => {
          const pad = (e.originalEvent as PointerEvent).pointerType === "touch" ? 10 : 4;
          const f = countyAt(e, pad);
          unpin();
          if (!f) return;
          hover.remove();
          const fips = (f.properties as CountyProperties).fips;
          const popup = new Popup({ closeButton: true, closeOnClick: false, offset: 8, maxWidth: "280px", className: "pinned" })
            .setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
            .setHTML(popupHTML(propsFor(fips, f.properties as unknown as CountyProperties)))
            .addTo(m);
          popup.on("close", () => {
            if (pinnedRef.current.popup === popup) pinnedRef.current = { popup: null, fips: null };
          });
          pinnedRef.current = { popup, fips };
        });
        m.getContainer().addEventListener("keydown", (ev) => {
          if (ev.key === "Escape") unpin();
        });
        setReady(true);
      });
    })();

    return () => {
      cancelled = true;
      clusterMarkers.current.clear();
      map?.remove();
      mapRef.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push new snapshot data into the existing source.
  useEffect(() => {
    if (!ready || !snapshot) return;
    byFips.current = new globalThis.Map(snapshot.features.map((f) => [f.properties.fips, f.properties]));
    const src = mapRef.current?.getSource("counties") as GeoJSONSource | undefined;
    // New data means new cluster ids: drop the old buttons; the next render rebuilds them.
    for (const marker of clusterMarkers.current.values()) marker.remove();
    clusterMarkers.current.clear();
    src?.setData(snapshot);
    // Keep a pinned county open across date changes, showing the new date's values.
    const { popup, fips } = pinnedRef.current;
    if (popup && fips) {
      const p = byFips.current.get(fips);
      if (p) popup.setHTML(popupHTML(p));
      else unpin();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, snapshot]);

  return <div ref={container} className="map" role="region" aria-label="Map of US counties, deaths per 100,000" />;
}
