import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sha256 } from '../lib/checksum.mjs';
import { runDemoLoad } from '../state-local/demo-load.mjs';
import { fetchMauiRasterSnapshot, parseGeoTiffGeometry, readMauiRasterSnapshot } from '../state-local/maui-raster.mjs';
import { fetchMauiSnapshot } from '../state-local/maui-snapshot.mjs';
import { mauiSources, sevenDemoSources } from '../state-local/maui-sources.mjs';
import { fetchSnapshot, readSnapshot } from '../state-local/snapshot.mjs';

const json = (body) => new Response(JSON.stringify(body));

function createGeoTiff(options) {
  const { width, height, scaleX, scaleY } = options;
  const ifdOffset = 8;
  const entryCount = 3;
  const scaleOffset = ifdOffset + 2 + entryCount * 12 + 4;
  const buf = Buffer.alloc(scaleOffset + 24);
  buf.write('II', 0, 'ascii');
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(ifdOffset, 4);
  buf.writeUInt16LE(entryCount, ifdOffset);
  const writeEntry = ({ idx, tag, type, count, value }) => {
    const off = ifdOffset + 2 + idx * 12;
    buf.writeUInt16LE(tag, off);
    buf.writeUInt16LE(type, off + 2);
    buf.writeUInt32LE(count, off + 4);
    buf.writeUInt32LE(value, off + 8);
  };
  writeEntry({ idx: 0, tag: 256, type: 4, count: 1, value: width });
  writeEntry({ idx: 1, tag: 257, type: 4, count: 1, value: height });
  writeEntry({ idx: 2, tag: 33550, type: 12, count: 3, value: scaleOffset });
  buf.writeDoubleLE(scaleX, scaleOffset);
  buf.writeDoubleLE(scaleY, scaleOffset + 8);
  buf.writeDoubleLE(0, scaleOffset + 16);
  return buf;
}

const demTiff1m = createGeoTiff({ width: 256, height: 256, scaleX: 1, scaleY: 1 });
const demTiffCoarse = createGeoTiff({ width: 256, height: 256, scaleX: 22, scaleY: 22 });

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'honua-demo-load-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('seven-demo dataset catalog covers every required layer with open licenses and no owner fields', () => {
  const required = [
    'maui-state-land-use', 'maui-special-management-area', 'maui-community-plan-areas',
    'maui-island-plan-growth-boundaries', 'maui-tsunami-zones',
    'maui-slr-0-5ft', 'maui-slr-1-1ft', 'maui-slr-2-0ft', 'maui-sea-level-rise',
    'maui-slr-loss-0-5ft', 'maui-slr-loss-1-1ft', 'maui-slr-loss-2-0ft', 'maui-slr-loss-3-2ft',
    'maui-slr-highways-0-5ft', 'maui-slr-highways-1-1ft', 'maui-slr-highways-2-0ft', 'maui-slr-highways-3-2ft',
    'maui-wetlands', 'maui-critical-habitat', 'maui-reserves', 'maui-watershed-partners', 'maui-watersheds',
    'maui-bridges', 'maui-elevation-1m', 'maui-aerial-imagery',
  ];
  for (const name of required) {
    assert.ok(sevenDemoSources.includes(name), `missing ${name} from sevenDemoSources`);
    const entry = mauiSources[name];
    assert.ok(entry, `missing ${name} from mauiSources`);
    assert.equal(entry.license, 'public-domain', `${name} must use a confirmed open/public-domain license`);
    assert.ok(entry.licenseUrl, `${name} must specify licenseUrl`);
    assert.ok(entry.attribution, `${name} must specify attribution`);
    assert.ok(!entry.synthetic, `${name} must not invent synthetic records`);
    for (const field of entry.fields ?? []) {
      assert.doesNotMatch(field, /owner|ownname|taxpayer/i, `${name} must not load owner field ${field}`);
    }
  }
  assert.equal(mauiSources['maui-bridges'].editableCopy, true);
  assert.equal(mauiSources['maui-elevation-1m'].maxResolutionMeters, 1);
  assert.ok(mauiSources['maui-aerial-imagery'].maxResolutionMeters <= 20);
});

test('vector loader refuses missing license metadata and owner-name fields', async (t) => {
  const dir = await tempDir(t);
  await assert.rejects(
    fetchMauiSnapshot({ name: 'unlicensed', directory: dir, source: { ...mauiSources['maui-wetlands'], license: null } }),
    /no confirmed license/,
  );
  await assert.rejects(
    fetchMauiSnapshot({
      name: 'owner-leak',
      directory: dir,
      source: { ...mauiSources['maui-parcels'], fields: ['objectid', 'owner_name'] },
    }),
    /owner names/,
  );
});

test('raster loader verifies actual GeoTIFF pixel scale, dimensions, public-domain terms, native CRS, and checksums', async (t) => {
  const dir = await tempDir(t);
  assert.deepEqual(parseGeoTiffGeometry(demTiff1m), { width: 256, height: 256, pixelSizeX: 1, pixelSizeY: 1 });
  const metadata = {
    name: '3DEPElevation',
    pixelSizeX: 1,
    pixelSizeY: 1,
    extent: { spatialReference: { wkid: 102100, latestWkid: 3857 } },
  };
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/exportImage')) return new Response(demTiff1m);
    if (url.hostname === 'www.sciencebase.gov') return json({ body: 'All 3DEP products are public domain.' });
    return json(metadata);
  });

  const receipt = await fetchSnapshot('maui-elevation-1m', dir);
  assert.equal(receipt.kind, 'raster');
  assert.equal(receipt.outputCrs, 'EPSG:3857');
  assert.equal(receipt.crsPreserved, true);
  assert.equal(receipt.resolutionMeters, 1);
  assert.equal(receipt.width, 256);
  assert.equal(receipt.height, 256);

  const verified = await readSnapshot('maui-elevation-1m', dir);
  assert.equal(verified.receipt.cleanSha256, receipt.cleanSha256);

  const tifPath = path.join(dir, 'maui-elevation-1m.tif');
  await writeFile(tifPath, Buffer.concat([demTiff1m, Buffer.from([1])]));
  await assert.rejects(readSnapshot('maui-elevation-1m', dir), /checksum mismatch/);
});

test('raster loader rejects downsampled GeoTIFF even when service metadata claims 1 m resolution', async (t) => {
  const dir = await tempDir(t);
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/exportImage')) return new Response(demTiffCoarse);
    if (url.hostname === 'www.sciencebase.gov') return json({ body: 'All 3DEP products are public domain.' });
    return json({ name: '3DEPElevation', pixelSizeX: 1, pixelSizeY: 1, extent: { spatialReference: { wkid: 3857 } } });
  });
  await assert.rejects(
    fetchMauiRasterSnapshot({ name: 'maui-elevation-1m', directory: dir, source: mauiSources['maui-elevation-1m'] }),
    /Exported GeoTIFF resolution 22 m exceeds 1 m requirement/,
  );
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/exportImage')) return new Response('<html>error</html>');
    if (url.hostname === 'www.sciencebase.gov') return json({ body: 'All 3DEP products are public domain.' });
    return json({ name: '3DEPElevation', pixelSizeX: 1, pixelSizeY: 1, extent: { spatialReference: { wkid: 3857 } } });
  });
  await assert.rejects(
    fetchMauiRasterSnapshot({ name: 'maui-elevation-1m', directory: dir, source: mauiSources['maui-elevation-1m'] }),
    /valid GeoTIFF/,
  );
  await assert.rejects(
    readMauiRasterSnapshot({ name: 'maui-elevation-1m', directory: dir, source: { ...mauiSources['maui-elevation-1m'], license: null } }),
    /no confirmed license/,
  );
});

function mockUpstreamResponse(url, oversized) {
  if (url.hostname === 'planning.hawaii.gov') return new Response('The contents of this web page are public domain');
  if (url.hostname === 'files.hawaii.gov') return new Response('metadata');
  if (url.hostname === 'www.sciencebase.gov') return json({ body: 'All 3DEP products are public domain.' });
  if (url.hostname === 'elevation.nationalmap.gov') {
    if (url.pathname.endsWith('/exportImage')) return new Response(demTiff1m);
    return json({ name: '3DEPElevation', pixelSizeX: 1, pixelSizeY: 1, extent: { spatialReference: { wkid: 3857 } } });
  }
  if (url.hostname !== 'geodata.hawaii.gov') return null;
  if (!url.pathname.endsWith('/query')) {
    return json({
      name: 'Maui source',
      description: 'NBI as of June 20, 2025',
      fields: [{ name: 'objectid', type: 'esriFieldTypeOID' }],
      extent: { spatialReference: { wkid: 102202, latestWkid: 3750 } },
    });
  }
  if (url.searchParams.has('returnIdsOnly')) return json({ objectIds: [1] });
  if (url.pathname.includes('/Climate/')) {
    return json({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { objectid: 1, id: 1 }, geometry: oversized }],
    });
  }
  return json({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { objectid: 1, county_code_003: '009', structure_number_008: 'BR-1' },
      geometry: { type: 'Point', coordinates: [-156.48, 20.88] },
    }],
  });
}

function mockAdminResponse(url, options, state) {
  const { folders, layers } = state;
  if (url.pathname === '/api/v1/admin/folders') return new Response(JSON.stringify({ data: folders }), { headers: { ETag: '"v1"' } });
  if (url.pathname === '/api/v1/admin/connections') return json({ data: [{ connectionId: 'conn-1', name: 'Imported data', storageType: 'managed' }] });
  if (url.pathname === '/api/v1/admin/import/upload') return json({ featureCount: 1, physicalTableName: 'demo_table_1', schema: 'honua_data' });
  if (url.pathname === '/api/v1/admin/connections/conn-1/layers' && options.method === 'POST') {
    const layer = { ...JSON.parse(options.body), layerId: layers.length + 1 };
    layers.push(layer);
    return json({ data: layer });
  }
  if (url.pathname === '/api/v1/admin/connections/conn-1/layers') {
    return json({ data: { items: layers.filter((item) => item.serviceName === url.searchParams.get('serviceName')) } });
  }
  if (url.pathname.endsWith('/enabled') && options.method === 'PUT') {
    const target = layers.find((item) => item.serviceName === url.searchParams.get('serviceName'));
    target.enabled = JSON.parse(options.body).enabled;
    return json({ success: true });
  }
  if (url.pathname === '/api/v1/admin/services/') {
    return json({ data: { items: layers.map((item) => ({ ...item, folderName: 'public-works', publicName: item.serviceName })) } });
  }
  if (url.pathname.endsWith('/settings')) return json({ data: { accessPolicy: { allowAnonymous: true, allowAnonymousWrite: false } } });
  if (url.pathname.endsWith('/FeatureServer')) return json({ layers: [{ id: 0, name: layers.at(-1).layerName }] });
  if (url.pathname.endsWith('/FeatureServer/0')) return json({ id: 0, name: layers.at(-1).layerName });
  if (url.pathname.endsWith('/FeatureServer/0/query')) return json({ count: 1 });
  throw new Error(`Unexpected URL ${url.href}`);
}

test('runDemoLoad stages, activates, verifies counts, resumes prepared layers, and records raster receipts', async (t) => {
  const dir = await tempDir(t);
  const state = {
    layers: [],
    folders: ['Planning', 'Public Works', 'Emergency Management', '311']
      .map((title, index) => ({ metadata: { id: `folder-${index}`, title } })),
  };
  const polygon = [[[-156.5, 20.8], [-156.49, 20.8], [-156.49, 20.81], [-156.5, 20.8]]];
  const oversized = { type: 'MultiPolygon', coordinates: Array.from({ length: 1001 }, () => polygon) };

  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(input);
    return mockUpstreamResponse(url, oversized) ?? mockAdminResponse(url, options, state);
  });

  const env = { baseUrl: 'http://localhost:8080', adminApiKey: 'test-key' };
  const slrReceipt = await fetchSnapshot('maui-slr-0-5ft', dir);
  const preparedDir = path.join(dir, 'prepared');
  await mkdir(preparedDir, { recursive: true });
  const preparedBytes = Buffer.from(JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', id: '1', properties: { objectid: 1, id: 1 }, geometry: { type: 'Polygon', coordinates: polygon } }],
  }));
  await writeFile(path.join(preparedDir, 'maui-slr-0-5ft.geojson'), preparedBytes);
  await writeFile(path.join(preparedDir, 'maui-slr-0-5ft.meta.json'), JSON.stringify({
    sourceSha256: slrReceipt.cleanSha256,
    cleanSha256: sha256(preparedBytes),
    changes: { sourceFeatures: 1, outputFeatures: 1, repairs: [] },
  }));

  const summary = await runDemoLoad(env, {
    directory: dir,
    layers: ['maui-bridges', 'maui-slr-0-5ft', 'maui-elevation-1m'],
    python: 'nonexistent-python-must-not-run',
  });
  assert.equal(summary.layerCount, 3);
  assert.equal(summary.layers[0].managedCopy, 'editable');
  assert.equal(summary.layers[1].source, 'maui-slr-0-5ft');
  assert.equal(summary.layers[1].verifiedFeatureCount, 1);
  assert.equal(summary.layers[2].resolutionMeters, 1);

  const resumed = await runDemoLoad(env, {
    directory: dir,
    layers: ['maui-slr-0-5ft'],
    python: 'nonexistent-python-must-not-run',
  });
  assert.equal(resumed.layers[0].verifiedFeatureCount, 1);
  const written = JSON.parse(await readFile(path.join(dir, 'demo-load-receipt.json'), 'utf8'));
  assert.equal(written.layerCount, 1);
});
