import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { normalizeAnalysis, analysisGeoJSON, fetchAnalysis } from '../../shared/state-local/workbench-analytics.mjs';

const recording = async name => JSON.parse(await readFile(new URL(`../../shared/state-local/analytics-recordings/${name}.json`, import.meta.url)));
const receipt = { retrieved_at: '2026-11-14T20:09:00Z', mode: 'recorded_real_result', request: { method: 'POST', url: 'https://demo.honua.io' } };
test('recorded clusters preserve all 948 real footprints and exact chart groups in export', async () => {
  const { data } = await recording('clusters');
  const rows = normalizeAnalysis({ data, operation: 'clusters', receipt });
  const counts = Object.fromEntries([...new Set(rows.map(row => row.group))].map(group => [group, rows.filter(row => row.group === group).length]));
  assert.deepEqual(counts, { 'Cluster 0': 933, 'Cluster 1': 11, 'Cluster 2': 4 });
  const exported = analysisGeoJSON(rows);
  assert.equal(exported.features.length, 948);
  assert.deepEqual(exported.features[0].geometry, data.features[0].geometry);
  assert.equal(exported.features[0].properties.data_origin, 'recorded_real_result');
  assert.equal(exported.features[0].properties.retrieved_at, receipt.retrieved_at);
  assert.equal(exported.features[0].properties.c, undefined);
});
test('zoning groups count buildings once, independently of join match order', async () => {
  const { data } = await recording('join');
  const rows = normalizeAnalysis({ data, operation: 'join', receipt });
  assert.equal(rows.length, 948);
  const properties = analysisGeoJSON(rows).features[0].properties;
  assert.match(properties.attribution, /County of Maui Planning/);
  assert.match(properties.join_attribution, /Hawaii Statewide GIS/);
  assert.equal(properties.join_license, 'Public domain');
  assert.equal(properties.join_source_collection, 'maui-zoning (layer 2)');
  const positive = data.features.find(feature => feature.properties.matchCount > 0);
  positive.properties.zone_dist = ['Zoning B', 'Zoning A', 'Zoning B'];
  assert.equal(normalizeAnalysis({ data: { ...data, features: [positive], numberReturned: 1 }, operation: 'join', receipt })[0].group, 'Zoning A + Zoning B');
});
test('incomplete, duplicate and invalid geometry responses are rejected', async () => {
  const { data } = await recording('clusters');
  for (const invalid of [
    { ...data, metadata: { inputTruncated: true } },
    { ...data, numberReturned: 0 },
    { ...data, features: [data.features[0], data.features[0]], numberReturned: 2 },
    { ...data, features: [{ ...data.features[0], geometry: { type: 'Point', coordinates: [0, 0] } }], numberReturned: 1 },
  ]) assert.throws(() => normalizeAnalysis({ data: invalid, operation: 'clusters', receipt }));
});
test('live H3 provider failure stays a failure and cannot become recorded or invented data', async () => {
  await assert.rejects(fetchAnalysis({ server: 'https://demo.honua.io', operation: 'h3', fetcher: async () => ({ ok: false, status: 501 }) }), /HTTP 501.*No result substituted/);
});
