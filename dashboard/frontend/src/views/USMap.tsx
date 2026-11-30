import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  AttributionControl,
  Map as MapLibreMap,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type ExpressionSpecification,
  type LngLat,
  type MapMouseEvent,
  type StyleSpecification,
} from "maplibre-gl";
// MapLibre finds its worker relative to its own module URL, which breaks once Vite bundles it.
// Importing the worker with ?url makes Vite serve it in dev and emit it as an asset in the build.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { fetchBoundaries, type Boundaries, type BoundaryProperties, type CountyProperties, type SnapshotStatus } from "../api";
import type { Snapshot } from "../api";

setWorkerUrl(workerUrl);

// Basemap: OpenFreeMap "Positron" (muted, free, no API key, OpenStreetMap data). Needs internet access.
// If it cannot be loaded, the map falls back to a plain background; the county fills still render,
// because the boundaries and values come from the local API.
const BASEMAP_URL = "https://tiles.openfreemap.org/styles/positron";
const LAND = "#f2f2ef";
const plainStyle = (color: string): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": color } }],
});

// Deaths per 100,000 (April 2020 population). Fixed thresholds for every date, pale gold to deep red.
// A reported 0 falls in the first (lightest) bin.
export const BINS: { min: number; max: number | null; color: string }[] = [
  { min: 0, max: 250, color: "#f1d277" },
  { min: 250, max: 400, color: "#eca94f" },
  { min: 400, max: 550, color: "#de7337" },
  { min: 550, max: 700, color: "#bd3a2b" },
  { min: 700, max: null, color: "#86141e" },
];
export const NO_DATA_FILL = "#a6a6a6";

// Each county's value lives in feature state, keyed by its five-digit GEOID (promoteId), so a date
// change only rewrites states: no geometry reload, no camera move.
//   rate = number >= 0  reported value          -> bin colour
//   rate = -1           county joined, no data  -> neutral gray
//   rate unset / null   boundary not joined     -> no fill (uncoloured)
const RATE: ExpressionSpecification = ["feature-state", "rate"];
const FILL: ExpressionSpecification = [
  "case",
  ["!=", ["typeof", RATE], "number"],
  "rgba(0,0,0,0)",
  ["<", ["to-number", RATE], 0],
  NO_DATA_FILL,
  ["step", ["to-number", RATE], BINS[0].color, ...BINS.slice(1).flatMap((b) => [b.min, b.color])],
] as ExpressionSpecification;
const whenState = (key: string, on: number): ExpressionSpecification => ["case", ["boolean", ["feature-state", key], false], on, 0];

const SOURCE = "counties";
const L = { fill: "county-fill", line: "county-line", hover: "county-hover", halo: "county-selected-halo", selected: "county-selected" };

type Bounds = [[number, number], [number, number]];
const CONUS: Bounds = [[-125, 24], [-66.5, 49.5]];
// Alaska longitudes west of -180 are the Aleutians, shifted by the boundary build to keep Alaska whole.
const ALASKA: Bounds = [[-188.5, 51], [-129.5, 71.6]];
const HAWAII: Bounds = [[-160.4, 18.8], [-154.7, 22.3]];
const INSET_PADDING = { top: 20, right: 6, bottom: 6, left: 6 }; // top: room for the inset label

const STATUS_TEXT: Record<SnapshotStatus, string> = {
  reported: "Reported",
  no_row: "No data: no row for this date",
  null_value: "No data: value missing in row",
};

const fmt = (n: number | null | undefined, digits = 0) =>
  n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function popupHTML(b: BoundaryProperties, p: CountyProperties | undefined, hint?: string): string {
  const title = `<div class="tip-title">${esc(p?.name ?? b.name)}, ${esc(p?.state ?? b.usps)} <span class="tip-fips">${esc(b.geoid)}</span></div>`;
  const tail = hint ? `<div class="tip-hint">${hint}</div>` : "";
  if (!p) return `<div class="tip">${title}<div class="tip-status">Not in the snapshot: left uncoloured</div>${tail}</div>`;
  return `<div class="tip">${title}
    <div class="tip-status">${STATUS_TEXT[p.status]}</div>
    <table>
      <tr><th>Deaths per 100k</th><td>${fmt(p.deaths_per_100k, 1)}</td></tr>
      <tr><th>Deaths (cumulative)</th><td>${fmt(p.deaths)}</td></tr>
      <tr><th>Cases (cumulative)</th><td>${fmt(p.cases)}</td></tr>
      <tr><th>Population (Apr 2020)</th><td>${fmt(p.population)}</td></tr>
    </table>${tail}</div>`;
}

export type BasemapState = "loading" | "online" | "fallback";

interface View {
  name: "main" | "alaska" | "hawaii";
  map: MapLibreMap;
  bounds: Bounds;
  padding: () => number | { top: number; right: number; bottom: number; left: number };
  inset: boolean;
  // Insets sit in the lower-left corner, so their popups open upward and toward the main map:
  // Alaska (left inset) to the right of the point, Hawaii (right inset) to the left.
  anchor?: "bottom-left" | "bottom-right";
  fc: Boundaries | null;
  ready: boolean;
  hovered: string | null;
}

interface Props {
  snapshot: Snapshot | null;
  /** False while another tab is shown: the map stays mounted (camera, date and pin are kept) but hidden. */
  active?: boolean;
  /** "View County Trends" in a pinned popup. */
  onViewTrends?: (fips: string) => void;
  onBasemap?: (state: BasemapState) => void;
  /** Short status notices shown in the map's top-left toolbar, after the Reset button. */
  notices?: ReactNode;
}

export default function USMap({ snapshot, active = true, onBasemap, notices, onViewTrends }: Props) {
  const activeRef = useRef(active);
  activeRef.current = active;
  const onViewTrendsRef = useRef(onViewTrends);
  onViewTrendsRef.current = onViewTrends;
  const mainEl = useRef<HTMLDivElement>(null);
  const akEl = useRef<HTMLDivElement>(null);
  const hiEl = useRef<HTMLDivElement>(null);
  const insetsEl = useRef<HTMLDivElement>(null);
  const views = useRef<View[]>([]);
  const byFips = useRef(new globalThis.Map<string, CountyProperties>());
  // body: the part of the pinned popup rewritten on each date; the button below it is never replaced.
  const pinned = useRef<{ popup: Popup; boundary: BoundaryProperties; body: HTMLDivElement } | null>(null);
  const selected = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyRates = (v: View) => {
    for (const f of v.fc!.features) {
      const id = f.properties.geoid;
      const p = byFips.current.get(id);
      v.map.setFeatureState({ source: SOURCE, id }, { rate: p ? (p.deaths_per_100k ?? -1) : null });
    }
  };

  // The selected outline is shared by all three maps (a county appears in exactly one of the insets
  // or the main map's CONUS view, but Alaska and Hawaii are also on the main map when panned there).
  const setSelected = (fips: string | null) => {
    const prev = selected.current;
    selected.current = fips;
    for (const v of views.current) {
      if (!v.ready) continue;
      if (prev) v.map.setFeatureState({ source: SOURCE, id: prev }, { selected: false });
      if (fips) v.map.setFeatureState({ source: SOURCE, id: fips }, { selected: true });
    }
    const main = mainEl.current;
    if (main) main.dataset.pinned = fips ?? "";
  };

  const unpin = () => {
    const p = pinned.current;
    if (!p) return;
    pinned.current = null;
    setSelected(null);
    p.popup.remove();
  };

  const pin = (v: View, boundary: BoundaryProperties, lngLat: LngLat) => {
    unpin();
    const popup = new Popup({
      // focusAfterOpen: MapLibre would otherwise move keyboard focus to the close button on every
      // setHTML, so each timeline frame would pull focus away from the Pause button.
      closeButton: true, closeOnClick: false, focusAfterOpen: false, offset: 10, className: "pinned",
      maxWidth: v.inset ? "220px" : "280px", ...(v.anchor ? { anchor: v.anchor } : {}),
    });
    // Built once. Timeline frames rewrite only `body`: if the button were re-created every 850 ms
    // (setHTML), a tap could press one button and release on its replacement, and no click would fire.
    const body = document.createElement("div");
    body.innerHTML = popupHTML(boundary, byFips.current.get(boundary.geoid));
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tip-action";
    button.dataset.trendsFips = boundary.geoid;
    button.textContent = "View County Trends";
    button.addEventListener("click", () => onViewTrendsRef.current?.(boundary.geoid));
    const content = document.createElement("div");
    content.append(body, button);
    popup.setLngLat(lngLat).setDOMContent(content).addTo(v.map);
    popup.on("close", () => {
      if (pinned.current?.popup === popup) {
        pinned.current = null;
        setSelected(null);
      }
    });
    pinned.current = { popup, boundary, body };
    setSelected(boundary.geoid);
  };

  const addCountyLayers = (v: View, beforeFill?: string, beforeTop?: string) => {
    const m = v.map;
    m.addSource(SOURCE, { type: "geojson", data: v.fc!, promoteId: "geoid" });
    m.addLayer({ id: L.fill, type: "fill", source: SOURCE, paint: { "fill-color": FILL } }, beforeFill);
    m.addLayer({
      id: L.line, type: "line", source: SOURCE,
      paint: { "line-color": "rgba(60,60,60,0.3)", "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.2, 5, 0.5, 8, 1] },
    }, beforeFill);
    m.addLayer({ id: L.hover, type: "line", source: SOURCE, paint: { "line-color": "#191919", "line-width": 1.25, "line-opacity": whenState("hover", 0.9) } }, beforeTop);
    m.addLayer({ id: L.halo, type: "line", source: SOURCE, paint: { "line-color": "#ffffff", "line-width": 5, "line-opacity": whenState("selected", 1) } }, beforeTop);
    m.addLayer({ id: L.selected, type: "line", source: SOURCE, paint: { "line-color": "#191919", "line-width": 2.25, "line-opacity": whenState("selected", 1) } }, beforeTop);

    const countyAt = (e: MapMouseEvent) =>
      m.queryRenderedFeatures(e.point, { layers: [L.fill] })[0]?.properties as BoundaryProperties | undefined;
    const setHover = (fips: string | null) => {
      if (v.hovered === fips) return;
      if (v.hovered) m.setFeatureState({ source: SOURCE, id: v.hovered }, { hover: false });
      v.hovered = fips;
      if (fips) m.setFeatureState({ source: SOURCE, id: fips }, { hover: true });
    };

    // Hover: transient details and a thin outline.
    const hover = new Popup({
      closeButton: false, closeOnClick: false, offset: 10,
      maxWidth: v.inset ? "220px" : "280px", ...(v.anchor ? { anchor: v.anchor } : {}),
    });
    m.on("mousemove", (e: MapMouseEvent) => {
      const b = countyAt(e);
      m.getCanvas().style.cursor = b ? "pointer" : "";
      setHover(b?.geoid ?? null);
      if (!b || b.geoid === pinned.current?.boundary.geoid) {
        hover.remove();
        return;
      }
      hover.setLngLat(e.lngLat).setHTML(popupHTML(b, byFips.current.get(b.geoid), "Click to pin")).addTo(m);
    });
    m.on("mouseout", () => {
      hover.remove();
      setHover(null);
    });

    // Click or tap: pin details and outline the county until closed, Escape, or a click on empty map.
    m.on("click", (e: MapMouseEvent) => {
      const b = countyAt(e);
      hover.remove();
      if (b) pin(v, b, e.lngLat);
      else unpin();
    });
  };

  // Create the three maps once.
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    onBasemap?.("loading");
    const boundaries = fetchBoundaries(ctrl.signal);
    boundaries.catch((e: unknown) => {
      if (cancelled) return;
      console.error("County boundaries could not be loaded:", e);
      setError(e instanceof Error ? e.message : String(e));
    });

    // Start a view once its style is parsed ("style.load"; "load" would also wait for basemap tiles)
    // and the boundaries have arrived.
    const start = (v: View, filter?: (b: BoundaryProperties) => boolean) => {
      views.current.push(v);
      v.map.once("style.load", () => {
        boundaries.then((fc) => {
          if (cancelled) return;
          v.fc = filter ? { ...fc, features: fc.features.filter((f) => filter(f.properties)) } : fc;
          let beforeFill: string | undefined;
          let beforeTop: string | undefined;
          if (!v.inset) {
            const layers = v.map.getStyle().layers;
            beforeTop = layers.find((l) => l.type === "symbol")?.id; // basemap labels stay on top
            beforeFill = layers.some((l) => l.id === "boundary_3") ? "boundary_3" : beforeTop; // state borders too
          }
          addCountyLayers(v, beforeFill, beforeTop);
          v.ready = true;
          applyRates(v);
          if (selected.current) v.map.setFeatureState({ source: SOURCE, id: selected.current }, { selected: true });
          if (!v.inset) setReady(true);
          // Camera on the container, for tests and debugging.
          const markView = () => {
            const el = v.map.getContainer();
            el.dataset.zoom = v.map.getZoom().toFixed(2);
            el.dataset.bounds = JSON.stringify(v.map.getBounds().toArray().map((p) => p.map((x) => +x.toFixed(4))));
          };
          v.map.on("moveend", markView);
          markView();
          v.map.getContainer().dataset.ready = "true";
        }, () => {});
      });
    };

    const insetMap = (el: HTMLDivElement, bounds: Bounds) =>
      new MapLibreMap({
        container: el, style: plainStyle(LAND), bounds, fitBoundsOptions: { padding: INSET_PADDING }, attributionControl: false,
        // Selectable but fixed: hover and click work, the view does not move.
        dragPan: false, scrollZoom: false, boxZoom: false, dragRotate: false, keyboard: false,
        doubleClickZoom: false, touchZoomRotate: false, touchPitch: false,
      });
    start({ name: "alaska", map: insetMap(akEl.current!, ALASKA), bounds: ALASKA, padding: () => INSET_PADDING, inset: true, anchor: "bottom-left", fc: null, ready: false, hovered: null },
      (b) => b.geoid.startsWith("02"));
    start({ name: "hawaii", map: insetMap(hiEl.current!, HAWAII), bounds: HAWAII, padding: () => INSET_PADDING, inset: true, anchor: "bottom-right", fc: null, ready: false, hovered: null },
      (b) => b.geoid.startsWith("15"));

    // Keep the lower 48 clear of the insets in the lower-left corner.
    const mainPadding = () => ({ top: 44, right: 20, left: 20, bottom: (insetsEl.current?.offsetHeight ?? 0) + 24 });

    (async () => {
      let style: StyleSpecification = plainStyle(LAND);
      let state: BasemapState = "fallback";
      try {
        const res = await fetch(BASEMAP_URL, { signal: ctrl.signal });
        if (res.ok) {
          style = (await res.json()) as StyleSpecification;
          state = "online";
        }
      } catch {
        /* offline: keep the fallback style */
      }
      if (cancelled || !mainEl.current) return;
      onBasemap?.(state);

      const map = new MapLibreMap({
        container: mainEl.current, style, bounds: CONUS, fitBoundsOptions: { padding: mainPadding() }, attributionControl: false,
      });
      map.addControl(new NavigationControl({ showCompass: false }), "top-right");
      map.addControl(new AttributionControl({ compact: true, customAttribution: "Counties: U.S. Census Bureau 2023" }));
      // On phones, start with the attribution collapsed to its (i) button so it does not cover the map.
      map.once("load", () => {
        if (map.getContainer().clientWidth < 640) {
          map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
        }
      });
      start({ name: "main", map, bounds: CONUS, padding: mainPadding, inset: false, fc: null, ready: false, hovered: null });
    })();

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && activeRef.current) unpin(); // not while the map tab is hidden
    };
    document.addEventListener("keydown", onKey);

    return () => {
      cancelled = true;
      ctrl.abort();
      document.removeEventListener("keydown", onKey);
      pinned.current = null;
      selected.current = null;
      for (const v of views.current) v.map.remove();
      views.current = [];
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New date: rewrite fills and the pinned details in place. The camera is never touched.
  // A layout effect, so the pinned values change in the same paint as the date label.
  useLayoutEffect(() => {
    if (!snapshot) return;
    byFips.current = new globalThis.Map(snapshot.features.map((f) => [f.properties.fips, f.properties]));
    for (const v of views.current) if (v.ready) applyRates(v);
    const p = pinned.current;
    if (p) p.body.innerHTML = popupHTML(p.boundary, byFips.current.get(p.boundary.geoid));
  }, [snapshot]);

  // Shown again after another tab: the containers were display:none, so let MapLibre re-measure.
  // resize() keeps each map's center and zoom, so the view is the one the user left.
  useEffect(() => {
    if (!active) return;
    for (const v of views.current) v.map.resize();
  }, [active]);

  return (
    <>
      {/* Reset button and notices share one wrapping row, so a notice never covers the button.
          It comes first in the DOM so keyboard focus reaches Reset before the map. */}
      <div className="map-toolbar">
        <button
          type="button"
          className="reset-map"
          disabled={!ready}
          onClick={() => {
            for (const v of views.current) v.map.fitBounds(v.bounds, { padding: v.padding() });
          }}
        >
          Reset map view
        </button>
        {error && (
          <p className="map-notice warn" role="alert">County boundaries could not be loaded, so counties are not shown.</p>
        )}
        {notices}
      </div>
      <div ref={mainEl} className="map" role="region" aria-label="Map of US counties, deaths per 100,000" />
      <div ref={insetsEl} className="insets">
        <div className="inset inset-ak">
          <div ref={akEl} className="inset-map" role="region" aria-label="Alaska inset map" />
          <span className="inset-label">Alaska</span>
        </div>
        <div className="inset inset-hi">
          <div ref={hiEl} className="inset-map" role="region" aria-label="Hawaii inset map" />
          <span className="inset-label">Hawaii</span>
        </div>
      </div>
    </>
  );
}
