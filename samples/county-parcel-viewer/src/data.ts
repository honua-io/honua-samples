// Live service queries use the published SDK; static publication reads verified display snapshots.

import {
  type HonuaClient,
  HonuaGeocodingClient,
  connect,
  geoServicesGeometryToGeoJSON,
  point,
  polygon,
} from "@honua/sdk-js/honua";
import type { GeoJsonGeometry } from "@honua/sdk-js/geometry";

import { addressPrecision, type AddressPrecision } from "./address-precision.js";
import { DISPLAY_SNAPSHOT, OFFLINE_FIXTURE, type ViewerConfig } from "./config.js";
import { displayCandidates, displayParcelAtPoint, displayParcelById, displayParcelByTmk } from "./display-data.js";
import type { OverlapCandidate } from "./overlap.js";
import { isAbort, loggedFetch } from "./request-log.js";
import { tmkWhere } from "./tmk.js";

export interface Parcel {
  readonly id?: string | number;
  readonly tmk: string;
  readonly gisAcres: number | null;
  readonly taxAcres: number | null;
  /** The assessor link exactly as the layer stores it (checked before use). */
  readonly qpubLink: unknown;
  /** WGS84 GeoJSON for overlap math and fitting the map. */
  readonly geometry: GeoJsonGeometry;
  /** The GeoServices JSON rings, sent back as the candidate-query polygon. */
  readonly rings: number[][][];
}

interface LayerHandle {
  readonly source: import("@honua/sdk-js/contract").CapabilityAwareSource<Record<string, unknown>>;
  readonly client: HonuaClient;
  readonly serviceId: string;
  readonly layerId: number;
  readonly idField: string;
  readonly fields: ReadonlySet<string>;
}

const handles = new Map<string, Promise<LayerHandle>>();

function parseLayerUrl(url: string): { serviceId: string; layerId?: number } {
  const match = /\/rest\/services\/(.+?)\/FeatureServer(?:\/(\d+))?$/u.exec(new URL(url).pathname);
  if (!match) throw new Error(`${url} is not a FeatureServer URL (…/rest/services/<service>/FeatureServer[/<layer>])`);
  const serviceId = decodeURIComponent(match[1]);
  return match[2] === undefined ? { serviceId } : { serviceId, layerId: Number(match[2]) };
}

/** Layer indexes are per service, so a service URL resolves its layer from the service's own list. */
async function resolveLayer(url: string): Promise<{ endpoint: string; serviceId: string; layerId: number }> {
  const { serviceId, layerId } = parseLayerUrl(url);
  if (layerId !== undefined) return { endpoint: url, serviceId, layerId };
  const response = await loggedFetch(`${url}?f=json`);
  if (!response.ok) throw new Error(`${serviceId} layer list: HTTP ${response.status}`);
  const { layers = [] } = await response.json() as { layers?: { id: number; name: string }[] };
  const name = serviceId.split("/").pop();
  const match = layers.find((entry) => entry.name === name) ?? (layers.length === 1 ? layers[0] : undefined);
  if (!match) throw new Error(`${serviceId} has no layer named ${name}; add the layer index to the URL.`);
  return { endpoint: `${url}/${match.id}`, serviceId, layerId: match.id };
}

/** connect() once per layer; the connection's client runs every query. */
export function layer(url: string): Promise<LayerHandle> {
  let handle = handles.get(url);
  if (!handle) {
    handle = (async () => {
      const { endpoint, serviceId, layerId } = await resolveLayer(url);
      const connection = await connect({
        endpoint,
        protocol: "geoservices-feature-service",
        authorizationScopeFingerprint: "anonymous-public",
        clientOptions: { fetchFn: loggedFetch, timeoutMs: 30_000 },
      });
      const client = connection.dataset.client;
      const metadata = await client.getLayerMetadata(serviceId, layerId);
      const idField = metadata.objectIdField;
      if (!idField || !/^[a-zA-Z_][a-zA-Z0-9_]*$/u.test(idField)) throw new Error("Layer has no valid object ID field.");
      return { source: connection.source(), client, serviceId, layerId, idField, fields: new Set(metadata.fields?.map((field) => field.name)) };
    })();
    // A failed discovery is retried on the next call, not cached.
    handle.catch(() => handles.delete(url));
    handles.set(url, handle);
  }
  return handle;
}

function toParcel(feature: { attributes: Record<string, unknown>; geometry?: unknown }, idField: string): Parcel {
  const attributes = feature.attributes;
  const source = feature.geometry as { rings?: number[][][] } | null | undefined;
  const geometry = geoServicesGeometryToGeoJSON(source as Record<string, unknown> | null);
  if (!source?.rings?.length || !geometry) throw new Error("The parcel layer returned a parcel without a polygon.");
  const tmk = attributes["tmk_txt"];
  if (typeof tmk !== "string" || !tmk.trim()) throw new Error("The parcel has no source TMK; County permit lookup is unavailable.");
  const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  return {
    id: typeof attributes[idField] === "number" || typeof attributes[idField] === "string" ? attributes[idField] as string | number : undefined,
    tmk,
    gisAcres: number(attributes["gisacres"]),
    taxAcres: number(attributes["taxacres"]),
    qpubLink: attributes["qpub_link"],
    geometry,
    rings: source.rings,
  };
}

const OPTIONAL_PARCEL_FIELDS = ["gisacres", "taxacres", "qpub_link"];

function parcelFields(fields: ReadonlySet<string>): string[] {
  if (!fields.has("tmk_txt")) throw new Error("The parcel layer has no source TMK field.");
  return ["tmk_txt", ...OPTIONAL_PARCEL_FIELDS.filter((field) => fields.has(field))];
}

/** The parcel with this TMK, or null. `digits` must already be validated. */
export async function parcelByTmk(config: ViewerConfig, digits: string, signal: AbortSignal): Promise<Parcel | null> {
  const where = tmkWhere(digits);
  if (DISPLAY_SNAPSHOT) return displayParcelByTmk(config.parcelsUrl, digits, signal);
  const { client, serviceId, layerId, fields, idField } = await layer(config.parcelsUrl);
  const response = await client.queryFeatures({
    serviceId, layerId, where,
    outFields: [idField, ...parcelFields(fields)],
    returnGeometry: true, resultRecordCount: 2, extraParams: { outSR: 4326 }, signal,
  });
  const feature = response.features?.[0];
  return feature ? toParcel(feature, idField) : null;
}

/** Resolve a table selection by its source object ID, never its row position. */
export async function parcelById(config: ViewerConfig, id: string | number, signal: AbortSignal): Promise<Parcel | null> {
  if (DISPLAY_SNAPSHOT) return displayParcelById(config.parcelsUrl, id, signal);
  const { client, serviceId, layerId, fields, idField } = await layer(config.parcelsUrl);
  const response = await client.queryFeatures({
    serviceId, layerId, objectIds: String(id),
    outFields: [idField, ...parcelFields(fields)],
    returnGeometry: true, resultRecordCount: 1, extraParams: { outSR: 4326 }, signal,
  });
  const feature = response.features?.[0];
  return feature ? toParcel(feature, idField) : null;
}

/** The parcel under a WGS84 point (map click or geocoded address), or null. */
export async function parcelAtPoint(config: ViewerConfig, lngLat: readonly [number, number], signal: AbortSignal): Promise<Parcel | null> {
  if (DISPLAY_SNAPSHOT) return displayParcelAtPoint(config.parcelsUrl, lngLat, signal);
  const { client, serviceId, layerId, fields, idField } = await layer(config.parcelsUrl);
  const filter = point(lngLat[0], lngLat[1], { wkid: 4326 });
  const response = await client.queryFeatures({
    serviceId, layerId, where: "1=1",
    geometry: filter.geometry, geometryType: filter.geometryType, spatialRel: "esriSpatialRelIntersects",
    outFields: [idField, ...parcelFields(fields)],
    returnGeometry: true, resultRecordCount: 1, extraParams: { outSR: 4326 }, signal,
  });
  const feature = response.features?.[0];
  return feature ? toParcel(feature, idField) : null;
}

/**
 * Zoning or flood polygons that intersect the parcel, fetched by POST with the
 * parcel polygon itself (design R8): long rings never hit URL limits, and the
 * server returns only polygons that truly touch the parcel.
 */
export async function candidatesFor(
  layerUrl: string,
  parcel: Parcel,
  options: { code: string; label?: string; signal: AbortSignal },
): Promise<OverlapCandidate[]> {
  if (DISPLAY_SNAPSHOT) return displayCandidates(layerUrl, parcel, options);
  const { client, serviceId, layerId, idField } = await layer(layerUrl);
  const filter = polygon(parcel.rings, { wkid: 4326 });
  const outFields = [...new Set([options.code, ...(options.label ? [options.label] : []), idField])];
  const candidates: OverlapCandidate[] = [];
  const pageSize = 2000;
  // Advance by what the server returned: a layer capped below pageSize still
  // pages through every candidate instead of skipping the gap.
  for (let offset = 0, pages = 0; ; pages += 1) {
    const response = await client.queryFeatures({
      serviceId, layerId, where: "1=1",
      geometry: filter.geometry, geometryType: filter.geometryType, spatialRel: "esriSpatialRelIntersects",
      outFields, returnGeometry: true, resultOffset: offset, resultRecordCount: pageSize,
      extraParams: { outSR: 4326 }, method: "POST", signal: options.signal,
    });
    for (const feature of response.features ?? []) {
      const geometry = geoServicesGeometryToGeoJSON(feature.geometry ?? null);
      const code = feature.attributes[options.code];
      if (!geometry || code === null || code === undefined || code === "") throw new Error("Layer returned an incomplete polygon; applicability is unknown.");
      const label = options.label ? feature.attributes[options.label] : undefined;
      candidates.push({ code: String(code), label: String(label ?? code), geometry, sourceId: feature.attributes[idField] ?? null, sourceIdField: idField });
    }
    if (!response.exceededTransferLimit) return candidates;
    if (!response.features?.length) throw new Error("Layer pagination stopped before all polygons were returned; applicability is unknown.");
    offset += response.features.length;
    if (pages >= 20) throw new Error(`${layerUrl} returned more than ${offset} polygons over 20 pages for one parcel`);
  }
}

export interface AddressMatch {
  readonly address: string;
  readonly lngLat: readonly [number, number];
  readonly precision: AddressPrecision;
  readonly shortLabel: string;
}

export class GeocoderUnavailableError extends Error {}

let providerCheck: Promise<string> | undefined;

// The approved geocoder is OpenStreetMap data through Nominatim, credited on
// the page (design R17). The server reports its provider; any other provider
// (for example a commercial geocoder) is refused before an address is sent.
const OSM_PROVIDER = /nominatim|openstreetmap|\bosm\b/iu;

function fetchWithSignal(signal?: AbortSignal): typeof fetch {
  if (!signal) return loggedFetch;
  return (input, init) => {
    const combined = init?.signal ? AbortSignal.any([init.signal, signal]) : signal;
    return loggedFetch(input, { ...init, signal: combined });
  };
}

async function checkGeocoderProvider(config: ViewerConfig, signal?: AbortSignal): Promise<string> {
  const url = `${config.baseUrl}/rest/services/${encodeURIComponent(config.geocoderLocator)}/GeocodeServer?f=json`;
  const response = await loggedFetch(url, signal ? { signal } : undefined);
  if (!response.ok) throw new GeocoderUnavailableError(`GeocodeServer metadata answered HTTP ${response.status}`);
  const body = (await response.json()) as { locatorProperties?: { Provider?: string } };
  const provider = String(body.locatorProperties?.Provider ?? "unknown");
  if (!OSM_PROVIDER.test(provider)) {
    throw new GeocoderUnavailableError(`the GeocodeServer provider is "${provider}", not the OpenStreetMap (Nominatim) geocoder this page credits`);
  }
  return provider;
}

/** Up to five address matches. Throws GeocoderUnavailableError when address search cannot run. */
export async function geocode(config: ViewerConfig, text: string, signal?: AbortSignal): Promise<AddressMatch[]> {
  if (OFFLINE_FIXTURE) throw new GeocoderUnavailableError("Address search is unavailable in the synthetic fixture. Use one of the three sample TMKs.");
  if (DISPLAY_SNAPSHOT) throw new GeocoderUnavailableError("Live data coming. Search by TMK or click a parcel in this snapshot.");
  providerCheck ??= checkGeocoderProvider(config, signal);
  providerCheck.catch(() => (providerCheck = undefined));
  try {
    await providerCheck;
    signal?.throwIfAborted();
    const geocoder = new HonuaGeocodingClient({ baseUrl: config.baseUrl, locatorName: config.geocoderLocator, fetchFn: fetchWithSignal(signal), timeoutMs: 20_000 });
    const results = await geocoder.forwardGeocode(text, { maxResults: 5, spatialReferenceWkid: 4326 });
    const seen = new Set<string>();
    const matches: AddressMatch[] = [];
    for (const result of results) {
      if (!OSM_PROVIDER.test(String(result.attributes["Provider"] ?? "nominatim"))) continue;
      if (!Number.isFinite(result.longitude) || !Number.isFinite(result.latitude) || seen.has(result.address)) continue;
      seen.add(result.address);
      matches.push({
        address: result.address,
        lngLat: [result.longitude, result.latitude],
        precision: addressPrecision(result.attributes),
        shortLabel: result.attributes.ShortLabel ?? result.attributes.Address ?? "",
      });
    }
    return matches.slice(0, 5);
  } catch (error) {
    if (isAbort(error, signal)) throw error;
    if (error instanceof GeocoderUnavailableError) throw error;
    throw new GeocoderUnavailableError(error instanceof Error ? error.message : String(error));
  }
}
