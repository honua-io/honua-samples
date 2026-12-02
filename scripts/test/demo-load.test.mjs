import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runDemoLoad } from '../state-local/demo-load.mjs';
import { fetchMauiRasterSnapshot, readMauiRasterSnapshot } from '../state-local/maui-raster.mjs';
import { fetchMauiSnapshot } from '../state-local/maui-snapshot.mjs';
import { mauiSources, sevenDemoSources } from '../state-local/maui-sources.mjs';
import { fetchSnapshot, readSnapshot } from '../state-local/snapshot.mjs';

const tiffBytes = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]);
const json = (body) => new Response(JSON.stringify(body));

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

test('raster loader verifies public-domain terms, resolution, native CRS, and checksums', async (t) => {
  const dir = await tempDir(t);
  const metadata = {
    name: '3DEPElevation',
    pixelSizeX: 1,
    pixelSizeY: 1,
    extent: { spatialReference: { wkid: 102100, latestWkid: 3857 } },
  };
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/exportImage')) return new Response(tiffBytes);
    if (url.hostname === 'www.sciencebase.gov') return json({ body: 'All 3DEP products are public domain.' });
    return json(metadata);
  });

  const receipt = await fetchSnapshot('maui-elevation-1m', dir);
  assert.equal(receipt.kind, 'raster');
  assert.equal(receipt.outputCrs, 'EPSG:3857');
  assert.equal(receipt.crsPreserved, true);
  assert.equal(receipt.resolutionMeters, 1);
  assert.equal(receipt.bytes, tiffBytes.length);

  const verified = await readSnapshot('maui-elevation-1m', dir);
  assert.equal(verified.receipt.cleanSha256, receipt.cleanSha256);

  const tifPath = path.join(dir, 'maui-elevation-1m.tif');
  await writeFile(tifPath, Buffer.concat([tiffBytes, Buffer.from([1])]));
  await assert.rejects(readSnapshot('maui-elevation-1m', dir), /checksum mismatch/);
});

test('raster loader rejects coarse resolution, unexpected CRS, and non-TIFF payloads', async (t) => {
  const dir = await tempDir(t);
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/exportImage')) return new Response('not-a-tiff');
    if (url.hostname === 'www.sciencebase.gov') return json({ body: 'All 3DEP products are public domain.' });
    return json({ name: '3DEPElevation', pixelSizeX: 30, pixelSizeY: 30, extent: { spatialReference: { wkid: 3857 } } });
  });
  await assert.rejects(
    fetchMauiRasterSnapshot({ name: 'maui-elevation-1m', directory: dir, source: mauiSources['maui-elevation-1m'] }),
    /exceeds 1 m requirement/,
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

test('runDemoLoad stages, activates, verifies counts, and records editable managed copy and raster receipts', async (t) => {
  const dir = await tempDir(t);
  const layers = [];
  const folders = ['Planning', 'Public Works', 'Emergency Management', '311']
    .map((title, index) => ({ metadata: { id: `folder-${index}`, title } }));

  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(input);
    if (url.hostname === 'geodata.hawaii.gov') {
      if (url.pathname.endsWith('/query')) {
        if (url.searchParams.has('returnIdsOnly')) return json({ objectIds: [1, 2] });
        return json({
          type: 'FeatureCollection',
          features: [1, 2].map((id) => ({
            type: 'Feature',
            properties: { objectid: id, county_code_003: '009', structure_number_008: `BR-${id}` },
            geometry: { type: 'Point', coordinates: [-156.48, 20.88] },
          })),
        });
      }
      return json({
        name: 'National Bridge Inventory',
        description: 'NBI as of June 20, 2025',
        fields: [{ name: 'objectid', type: 'esriFieldTypeOID' }],
        extent: { spatialReference: { wkid: 102202, latestWkid: 3750 } },
      });
    }
    if (url.hostname === 'planning.hawaii.gov') return new Response('The contents of this web page are public domain');
    if (url.hostname === 'files.hawaii.gov') return new Response('metadata');
    if (url.hostname === 'elevation.nationalmap.gov') {
      if (url.pathname.endsWith('/exportImage')) return new Response(tiffBytes);
      return json({ name: '3DEPElevation', pixelSizeX: 1, pixelSizeY: 1, extent: { spatialReference: { wkid: 3857 } } });
    }
    if (url.hostname === 'www.sciencebase.gov') return json({ body: 'All 3DEP products are public domain.' });

    if (url.pathname === '/api/v1/admin/folders') return new Response(JSON.stringify({ data: folders }), { headers: { ETag: '"v1"' } });
    if (url.pathname === '/api/v1/admin/connections') return json({ data: [{ connectionId: 'conn-1', name: 'Imported data', storageType: 'managed' }] });
    if (url.pathname === '/api/v1/admin/import/upload') return json({ featureCount: 2, physicalTableName: 'demo_maui_bridges_1', schema: 'honua_data' });
    if (url.pathname === '/api/v1/admin/connections/conn-1/layers' && options.method === 'POST') {
      const body = JSON.parse(options.body);
      const layer = { ...body, layerId: layers.length + 1 };
      layers.push(layer);
      return json({ data: layer });
    }
    if (url.pathname === '/api/v1/admin/connections/conn-1/layers') {
      return json({ data: { items: layers.filter((l) => l.serviceName === url.searchParams.get('serviceName')) } });
    }
    if (url.pathname.endsWith('/enabled') && options.method === 'PUT') {
      const target = layers.find((l) => l.serviceName === url.searchParams.get('serviceName'));
      target.enabled = JSON.parse(options.body).enabled;
      return json({ success: true });
    }
    if (url.pathname === '/api/v1/admin/services/') {
      return json({ data: { items: layers.map((l) => ({ ...l, folderName: 'public-works', publicName: l.serviceName })) } });
    }
    if (url.pathname.endsWith('/settings')) return json({ data: { accessPolicy: { allowAnonymous: true, allowAnonymousWrite: false } } });
    if (url.pathname.endsWith('/FeatureServer')) return json({ layers: [{ id: 0, name: 'maui-bridges' }] });
    if (url.pathname.endsWith('/FeatureServer/0')) return json({ id: 0, name: 'maui-bridges' });
    if (url.pathname.endsWith('/FeatureServer/0/query')) return json({ count: 2 });
    throw new Error(`Unexpected URL ${url.href}`);
  });

  const summary = await runDemoLoad(
    { baseUrl: 'http://localhost:8080', adminApiKey: 'test-key' },
    { directory: dir, layers: ['maui-bridges', 'maui-elevation-1m'] },
  );
  assert.equal(summary.layerCount, 2);
  assert.equal(summary.layers[0].source, 'maui-bridges');
  assert.equal(summary.layers[0].managedCopy, 'editable');
  assert.equal(summary.layers[0].featureCount, 2);
  assert.equal(summary.layers[0].verifiedFeatureCount, 2);
  assert.equal(summary.layers[1].source, 'maui-elevation-1m');
  assert.equal(summary.layers[1].kind, 'raster');
  assert.equal(summary.layers[1].resolutionMeters, 1);

  const written = JSON.parse(await readFile(path.join(dir, 'demo-load-receipt.json'), 'utf8'));
  assert.equal(written.layerCount, 2);
});
