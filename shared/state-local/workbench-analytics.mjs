const attribution = '© OpenStreetMap contributors, Overture Maps Foundation; release 2026-05-20.0; ODbL-1.0';
const zoningAttribution = 'County of Maui Planning / Hawaii Statewide GIS; public domain';
const envelope = { xmin: -156.48, ymin: 20.88, xmax: -156.47, ymax: 20.89, spatialReference: { wkid: 4326 } };
const filter = { geometry: envelope, geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects' };
export const ANALYSES = Object.freeze({
  clusters: { label: 'Building clusters', method: 'POST', path: '/maui-buildings/clusters',
    body: { ...filter, algorithm: 'dbscan', eps: 100, minPoints: 3 } },
  join: { label: 'Buildings by zoning overlap', method: 'POST', path: '/maui-buildings/spatial-join',
    body: { ...filter, joinLayerId: 2, predicate: 'intersects', carryFields: 'zone_code,zone_dist,cp_area' } },
  h3: { label: 'H3 building density', method: 'GET', path: '/maui-buildings/h3?resolution=8' },
});

export function analysisRequest({ server, operation }) {
  const spec = ANALYSES[operation];
  if (!spec) throw new Error('Unknown analysis');
  return { url: `${server}/ogc/features/collections${spec.path}`, method: spec.method, body: spec.body };
}

function center(geometry) {
  const points = [];
  const visit = value => {
    if (!Array.isArray(value)) throw new Error('Invalid analysis geometry');
    if (value.length >= 2 && typeof value[0] === 'number') {
      if (!Number.isFinite(value[0]) || !Number.isFinite(value[1])) throw new Error('Invalid analysis coordinate');
      points.push(value);
    } else value.forEach(visit);
  };
  if (!['Polygon', 'MultiPolygon'].includes(geometry?.type)) throw new Error('Expected building footprint geometry');
  visit(geometry.coordinates);
  if (!points.length) throw new Error('Empty analysis geometry');
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

export function normalizeAnalysis({ data, operation, receipt }) {
  if (!['clusters', 'join', 'h3'].includes(operation)) throw new Error('Unknown analysis');
  if (operation === 'h3') throw new Error('H3 response needs a verified collection schema; no result displayed');
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Expected GeoJSON results');
  if (data.metadata?.inputTruncated || data.metadata?.resultTruncated) throw new Error('Server truncated analysis; narrow the area');
  if (data.numberReturned !== data.features.length) throw new Error('Result count does not match returned features');
  const seen = new Set();
  return data.features.map(feature => {
    const p = feature.properties ?? {}, id = p.objectId;
    if (!Number.isSafeInteger(id) || seen.has(id)) throw new Error('Missing or duplicate building ID');
    seen.add(id);
    let group;
    if (operation === 'clusters') {
      if (!Number.isInteger(p.clusterId)) throw new Error('Missing cluster ID');
      group = p.clusterId < 0 ? 'Noise' : `Cluster ${p.clusterId}`;
    } else {
      if (!Number.isInteger(p.matchCount) || p.matchCount < 0 || (p.matchCount > 0 && (!Array.isArray(p.zone_dist) || p.zone_dist.some(value => typeof value !== 'string' || !value.trim())))) throw new Error('Missing zoning matches');
      group = p.matchCount === 0 ? 'No zoning match' : [...new Set(p.zone_dist)].sort().join(' + ');
      if (!group) throw new Error('Missing zoning description');
    }
    return { id, group, data_origin: receipt.mode === 'recorded_real_result' ? 'recorded_real_result' : 'live_server', source_collection: 'maui-buildings', operation,
      attribution: operation === 'join' ? `${attribution}; zoning: ${zoningAttribution}` : attribution,
      ...(operation === 'join' ? { join_source_collection: 'maui-zoning (layer 2)', join_attribution: zoningAttribution, join_source_url: 'https://geoportal.hawaii.gov/', join_license: 'Public domain' } : {}),
      license_url: 'https://opendatacommons.org/licenses/odbl/1-0/',
      retrieved_at: receipt.retrieved_at, result_mode: receipt.mode ?? 'live', request: JSON.stringify(receipt.request),
      c: center(feature.geometry), _geometry: feature.geometry };
  });
}

export async function fetchAnalysis({ server, operation, fetcher = fetch }) {
  const request = analysisRequest({ server, operation });
  const response = await fetcher(request.url, { method: request.method, signal: AbortSignal.timeout(35000),
    ...(request.body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request.body) } : {}) });
  if (!response.ok) throw new Error(`${ANALYSES[operation].label} unavailable (HTTP ${response.status}). No result substituted.`);
  const data = await response.json();
  const receipt = { request, retrieved_at: new Date().toISOString(), mode: 'live' };
  return { rows: normalizeAnalysis({ data, operation, receipt }), receipt };
}

export async function recordedAnalysis(operation) {
  if (!['clusters', 'join'].includes(operation)) throw new Error('No verified H3 recording available');
  const response = await fetch(new URL(`./analytics-recordings/${operation}.json`, import.meta.url));
  if (!response.ok) throw new Error('Recorded analysis unavailable');
  const recording = await response.json();
  const receipt = { request: analysisRequest({ server: 'https://demo.honua.io', operation }),
    retrieved_at: recording.recorded_at, mode: 'recorded_real_result' };
  return { rows: normalizeAnalysis({ data: recording.data, operation, receipt }), receipt };
}

export function analysisGeoJSON(rows) {
  return { type: 'FeatureCollection', features: rows.map(({ c, _geometry, ...properties }) =>
    ({ type: 'Feature', id: properties.id, properties, geometry: _geometry })) };
}

export function mountAnalytics({ server, loaded }) {
  const button = document.getElementById('analysisRun'), status = document.getElementById('analysisStatus');
  button.addEventListener('click', async () => {
    const operation = document.getElementById('analysisOperation').value;
    const mode = document.getElementById('analysisMode').value;
    button.disabled = true;
    status.textContent = mode === 'live' ? 'Running live server analysis…' : 'Loading recorded real result…';
    try {
      const result = mode === 'live' ? await fetchAnalysis({ server, operation }) : await recordedAnalysis(operation);
      loaded({ ...result, operation });
      status.textContent = `${result.receipt.mode === 'live' ? 'LIVE SERVER' : 'RECORDED REAL RESULT'} · ${result.rows.length} building footprints · ${result.receipt.retrieved_at}. Table, map and charts use these same rows. Add a chart by analysis group using the chart controls. Live AI chart generation is unavailable.`;
    } catch (error) {
      status.textContent = `${error.message} Any previous successful result remains labelled with its own retrieval time.`;
    } finally { button.disabled = false; }
  });
}
