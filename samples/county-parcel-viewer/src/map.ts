import { DISPLAY_SNAPSHOT, OFFLINE_FIXTURE } from "./config.js";
// The map: MapLibre GL JS with every tile read from the one Honua server.
//   - basemap: the server's Protomaps archive (maui-basemap), or a plain
//     background when it is unavailable. No SDK or third-party default basemap.
//   - parcel outlines: the static PMTiles archive maui-parcels-static, mounted
//     through @honua/sdk-js/cloud-native registerPmtilesSource (source-layer
//     "layer"). Parcels are drawn only from these tiles, never from REST.
//   - the selected parcel: a filter on those same tiles.
//   - flood zones near the parcel: the REST candidates from the flood check.
// Each PMTiles byte-range read is recorded in the request log.

import "./maplibre-worker.js";
import "maplibre-gl/dist/maplibre-gl.css";

import { registerPmtilesSource } from "@honua/sdk-js/cloud-native";
import type { GeoJsonGeometry } from "@honua/sdk-js/geometry";
import * as maplibregl from "maplibre-gl";
import { FetchSource, PMTiles, Protocol, type RangeResponse, type Source } from "pmtiles";

import type { ViewerConfig } from "./config.js";
import { installBuildingControl } from "./buildings.js";
import { token, reducedMotion } from "./dom.js";
import { isAbort, logRequest, settle } from "./request-log.js";

/** Below this zoom a click would pick a parcel too small to see, so it only hints. */
export const CLICK_MIN_ZOOM = 15;
const OUTLINE_MIN_ZOOM = 12;
const PARCEL_TILES_MIN_ZOOM = 10;
const PARCEL_SOURCE_LAYER = "layer";
const MAUI_VIEW = { center: [-156.33, 20.8] as [number, number], zoom: 8.6 };
const BASEMAP_SOURCE = "basemap";
const FILL_LAYER = "fill";
const WATER_LAYER = "water";
const ROAD_WIDTH: maplibregl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 10, 0.5, 16, 4];
const PARCEL_WIDTH: maplibregl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 12, 0.4, 16, 1.2, 19, 2];

/** A PMTiles source that records each byte range it reads. */
class LoggedSource implements Source {
  constructor(private readonly inner: FetchSource) {}
  getKey(): string {
    return this.inner.getKey();
  }
  async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    const entry = logRequest({ method: "GET", url: this.inner.getKey(), note: `PMTiles range bytes=${offset}-${offset + length - 1}` });
    try {
      const response = await this.inner.getBytes(offset, length, signal, etag);
      settle(entry, 206);
      return response;
    } catch (error) {
      // MapLibre cancels tile reads it no longer needs while the map moves.
      settle(entry, isAbort(error, signal) ? "cancelled" : "failed");
      throw error;
    }
  }
}

let protocol: Protocol | undefined;

function pmtilesArchive(archiveUrl: string): PMTiles {
  if (!protocol) {
    protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
  }
  const existing = protocol.get(archiveUrl);
  if (existing) return existing;
  const archive = new PMTiles(new LoggedSource(new FetchSource(archiveUrl)));
  protocol.add(archive);
  return archive;
}

export interface ParcelMap {
  readonly map: maplibregl.Map;
  readonly ready: Promise<void>;
  /** Highlight the parcel (from the tiles) and fit the map to its bounds. */
  select(tmk: string, geometry: GeoJsonGeometry): void;
  clearSelection(): void;
  showFlood(geometries: readonly GeoJsonGeometry[]): void;
  showZoning(geometries: readonly GeoJsonGeometry[]): void;
  /** True when the selected parcel's outline is in the loaded tiles. */
  selectedOutlineRendered(): boolean;
  /**
   * Resolves once the map has finished drawing (the next idle, or now if it is
   * already idle), after body[data-rendered-features] is updated; at most
   * timeoutMs.
   */
  whenDrawn(timeoutMs: number): Promise<void>;
}

export interface MapEvents {
  onPick(lngLat: [number, number]): void;
  onNote(text: string | null, kind?: "info" | "error"): void;
  onBasemap(state: string): void;
}

function boundsOf(geometry: GeoJsonGeometry): [[number, number], [number, number]] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const visit = (coords: unknown): void => {
    if (Array.isArray(coords) && typeof coords[0] === "number") {
      const [x, y] = coords as [number, number];
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    } else if (Array.isArray(coords)) coords.forEach(visit);
  };
  visit((geometry as { coordinates?: unknown }).coordinates);
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}

async function addBasemap(map: maplibregl.Map, config: ViewerConfig, signal: AbortSignal): Promise<string> {
  if (!config.basemapUrl) return "off (basemap=none)";
  try {
    const archive = pmtilesArchive(config.basemapUrl);
    await archive.getHeader();
    if (signal.aborted || !map.style) return "off (map removed)";
    map.addSource("basemap", { type: "vector", url: `pmtiles://${config.basemapUrl}` });
    const before = map.getStyle().layers.find((layer) => layer.id !== "background")?.id;
    map.addLayer({ id: "basemap-earth", type: FILL_LAYER, source: BASEMAP_SOURCE, "source-layer": "earth", paint: { "fill-color": token("--map-land") } }, before);
    map.addLayer({ id: "basemap-water", type: FILL_LAYER, source: BASEMAP_SOURCE, "source-layer": WATER_LAYER, paint: { "fill-color": token("--map-water") } }, before);
    map.addLayer(
      {
        id: "basemap-roads",
        type: "line",
        source: BASEMAP_SOURCE,
        "source-layer": "roads",
        paint: { "line-color": token("--map-road"), "line-width": ROAD_WIDTH },
      },
      before,
    );
    map.setPaintProperty("background", "background-color", token("--map-water"));
    return "Protomaps PMTiles from the same server";
  } catch (error) {
    return `not available (${error instanceof Error ? error.message : String(error)}), plain background`;
  }
}

function addParcelOutlines(map: maplibregl.Map, config: ViewerConfig): void {
  if (DISPLAY_SNAPSHOT || OFFLINE_FIXTURE) map.addSource("parcels", { type: "geojson",
    data: OFFLINE_FIXTURE ? `${config.baseUrl}/fixture/parcels.geojson` : config.parcelsUrl });
  else addParcelTileSource(map, config);
  if (!map.getSource("parcels")) return;
  addParcelLayers(map);
}

function addParcelTileSource(map: maplibregl.Map, config: ViewerConfig): void {
  if (!config.parcelTilesUrl) return;
  const descriptor = registerPmtilesSource({
    directArchiveUrl: config.parcelTilesUrl,
    directTileKind: "mvt",
    directMinZoom: PARCEL_TILES_MIN_ZOOM,
    directMaxZoom: 13,
    honuaBaseUrl: config.baseUrl,
  });
  pmtilesArchive(descriptor.archiveUrl);
  map.addSource("parcels", { ...descriptor.maplibreSource } as maplibregl.VectorSourceSpecification);
}

function addParcelLayers(map: maplibregl.Map): void {
  const sourceLayer = DISPLAY_SNAPSHOT || OFFLINE_FIXTURE ? {} : { "source-layer": PARCEL_SOURCE_LAYER };
  map.addLayer({
    id: "parcel-outlines",
    type: "line",
    source: "parcels",
    ...sourceLayer,
    minzoom: OUTLINE_MIN_ZOOM,
    paint: { "line-color": token("--map-parcel"), "line-width": PARCEL_WIDTH },
  });
  map.addLayer({
    id: "parcel-selected-fill",
    type: FILL_LAYER,
    source: "parcels",
    ...sourceLayer,
    filter: ["==", ["get", "tmk_txt"], ""],
    paint: { "fill-color": token("--map-select"), "fill-opacity": 0.45 },
  });
  map.addLayer({
    id: "parcel-selected-line",
    type: "line",
    source: "parcels",
    ...sourceLayer,
    filter: ["==", ["get", "tmk_txt"], ""],
    paint: { "line-color": token("--map-select-line"), "line-width": 3 },
  });
}

function addSelectedGeoLayers(map: maplibregl.Map): void {
  map.addSource("selected-parcel-geo", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "parcel-selected-geo-fill",
    type: FILL_LAYER,
    source: "selected-parcel-geo",
    paint: { "fill-color": token("--map-select"), "fill-opacity": 0.45 },
  });
  map.addLayer({
    id: "parcel-selected-geo-line",
    type: "line",
    source: "selected-parcel-geo",
    paint: { "line-color": token("--map-select-line"), "line-width": 3 },
  });
}

function watchTheme(map: maplibregl.Map): void {
  const restyle = () => {
    const paints = [
      ["background", "background-color", map.getLayer("basemap-water") ? "--map-water" : "--map-land"],
      ["basemap-earth", "fill-color", "--map-land"], ["basemap-water", "fill-color", "--map-water"],
      ["basemap-roads", "line-color", "--map-road"], ["parcel-outlines", "line-color", "--map-parcel"],
      ["parcel-selected-fill", "fill-color", "--map-select"], ["parcel-selected-line", "line-color", "--map-select-line"],
      ["parcel-selected-geo-fill", "fill-color", "--map-select"], ["parcel-selected-geo-line", "line-color", "--map-select-line"],
      ["overture-buildings", "fill-extrusion-color", "--map-select"],
      ["zoning-fill", "fill-color", "--map-select"],
      ["flood-fill", "fill-color", "--hz-flood"], ["flood-line", "line-color", "--hz-flood"],
    ] as const;
    for (const [layer, paint, color] of paints) if (map.getLayer(layer)) map.setPaintProperty(layer, paint, token(color));
  };
  document.addEventListener("honua:theme", restyle);
  map.on("remove", () => document.removeEventListener("honua:theme", restyle));
}

function setOverlay(map: maplibregl.Map, source: string, geometries: readonly GeoJsonGeometry[]): void {
  const data = { type: "FeatureCollection", features: geometries.map((geometry) => ({ type: "Feature", properties: {}, geometry })) };
  (map.getSource(source) as maplibregl.GeoJSONSource | undefined)?.setData(data as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);
}

function connectOverlayControls(map: maplibregl.Map): void {
  const lifetime = new AbortController();
  for (const name of ["zoning", "flood"]) {
    const control = document.getElementById(`overlay-${name}`) as HTMLInputElement;
    const update = () => {
      for (const suffix of ["fill", "line"]) {
        const id = `${name}-${suffix}`;
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", control.checked ? "visible" : "none");
      }
    };
    control.addEventListener("change", update, { signal: lifetime.signal });
    update();
  }
  map.on("remove", () => lifetime.abort());
}

export function createParcelMap(container: HTMLElement, config: ViewerConfig, events: MapEvents): ParcelMap {
  const lifetime = new AbortController();
  const map = new maplibregl.Map({
    container,
    style: { version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": token("--map-land") } }] },
    center: MAUI_VIEW.center,
    zoom: MAUI_VIEW.zoom,
    attributionControl: { compact: true, customAttribution: OFFLINE_FIXTURE ? "Synthetic demonstration data · not county records" : "Basemap © OpenStreetMap contributors (Protomaps) · Parcels, zoning: County of Maui · Flood zones: FEMA" },
    cooperativeGestures: false,
  });
  map.on("remove", () => lifetime.abort());
  watchTheme(map);
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  // On a phone the expanded credit line covers a third of the 38vh map; it
  // starts collapsed there behind MapLibre's (i) button.
  if (window.matchMedia("(max-width: 640px)").matches) {
    map.once("load", () => container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
  }
  (window as unknown as { sampleMap: maplibregl.Map }).sampleMap = map;
  // body[data-rendered-features]: parcel outlines the map has drawn in view,
  // the rendered-result proof the gallery smoke reads for every own sample.
  const recordRendered = () => {
    const count = map.getLayer("parcel-outlines") ? map.queryRenderedFeatures({ layers: ["parcel-outlines"] }).length : 0;
    document.body.dataset.renderedFeatures = String(count);
  };
  map.on("idle", recordRendered);

  let selectedTmk: string | null = null;

  const ready = new Promise<void>((resolve) => {
    map.once("load", () => {
      try {
        addParcelOutlines(map, config);
      } catch (error) {
        events.onNote(`Parcel outlines are unavailable (${error instanceof Error ? error.message : String(error)}). Search still works.`, "error");
      }
      addSelectedGeoLayers(map);
      const underOutline = map.getLayer("parcel-selected-line") ? "parcel-selected-line" : "parcel-selected-geo-line";
      map.addSource("zoning", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "zoning-fill", type: FILL_LAYER, source: "zoning", paint: { "fill-color": token("--map-select"), "fill-opacity": 0.12 } }, underOutline);
      map.addSource("flood", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "flood-fill", type: FILL_LAYER, source: "flood", paint: { "fill-color": token("--hz-flood"), "fill-opacity": 0.18 } }, underOutline);
      map.addLayer({ id: "flood-line", type: "line", source: "flood", paint: { "line-color": token("--hz-flood"), "line-opacity": 0.6, "line-width": 1, "line-dasharray": [3, 2] } }, underOutline);
      connectOverlayControls(map);
      installBuildingControl(map, { archiveUrl: config.buildingsUrl, archiveFor: pmtilesArchive });
      resolve();
      void addBasemap(map, config, lifetime.signal).then((basemap) => {
        if (!lifetime.signal.aborted) events.onBasemap(basemap);
      });
    });
  });

  map.on("error", (event) => {
    const message = event.error instanceof Error ? event.error.message : "a map resource failed to load";
    events.onNote(`Part of the map did not load (${message}). The results panel keeps working.`, "error");
  });

  map.on("click", (event) => {
    if (map.getZoom() < CLICK_MIN_ZOOM) {
      events.onNote("Zoom in to pick a parcel on the map, or search above.");
      return;
    }
    events.onPick([event.lngLat.lng, event.lngLat.lat]);
  });

  const setSelection = (tmk: string, geometry?: GeoJsonGeometry) => {
    for (const id of ["parcel-selected-fill", "parcel-selected-line"]) {
      if (map.getLayer(id)) map.setFilter(id, ["==", ["get", "tmk_txt"], tmk]);
    }
    const useGeoFallback = Boolean(geometry) && !map.getLayer("parcel-selected-line");
    setOverlay(map, "selected-parcel-geo", useGeoFallback && geometry ? [geometry] : []);
  };

  return {
    map,
    ready,
    select(tmk, geometry) {
      selectedTmk = tmk;
      void ready.then(() => {
        if (selectedTmk !== tmk || lifetime.signal.aborted) return;
        setSelection(tmk, geometry);
        map.fitBounds(boundsOf(geometry), { padding: 48, maxZoom: 18, duration: reducedMotion() ? 0 : 600 });
        map.once("idle", () => {
          if (selectedTmk !== tmk || !config.parcelTilesUrl) return;
          const drawn = map.queryRenderedFeatures({ layers: ["parcel-selected-line"] }).length > 0;
          container.dataset.outlineRendered = String(drawn);
          if (drawn) return;
          events.onNote(
            map.getZoom() < PARCEL_TILES_MIN_ZOOM
              ? "This parcel is too large to outline at this zoom. Zoom in to see its lot lines."
              : "This parcel's outline is not in the map tiles. The results above come from the county parcel layer.",
          );
        });
      });
    },
    clearSelection() {
      selectedTmk = null;
      void ready.then(() => {
        if (lifetime.signal.aborted) return;
        setSelection("");
        for (const source of ["flood", "zoning"]) setOverlay(map, source, []);
      });
    },
    showFlood(geometries) { void ready.then(() => setOverlay(map, "flood", geometries)); },
    showZoning(geometries) { void ready.then(() => setOverlay(map, "zoning", geometries)); },
    whenDrawn(timeoutMs) {
      return ready.then(
        () =>
          new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer);
              map.off("idle", done);
              recordRendered();
              resolve();
            };
            const timer = setTimeout(done, timeoutMs);
            if (map.loaded() && map.areTilesLoaded() && !map.isMoving()) done();
            else map.on("idle", done);
          }),
      );
    },
    selectedOutlineRendered() {
      if (!selectedTmk || !map.getLayer("parcel-selected-line")) return false;
      return map.queryRenderedFeatures({ layers: ["parcel-selected-line"] }).length > 0;
    },
  };
}
