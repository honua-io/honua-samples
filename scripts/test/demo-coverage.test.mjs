import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyServerCoverageGrid } from '../check-demo-coverage.mjs';
import { loadInstalledSdkMetadata, verifySdkCoverageGrid } from '../lib/demo-coverage-sdk.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'honua-demo-coverage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function fixtureSdkMetadata(grid) {
  const sdkExports = { '.': './dist/index.js' };
  const appExports = { '.': './index.js' };
  for (const item of grid.sdk.entryPoints) {
    if (item.package === '@honua/sdk-js') sdkExports[item.exportPath] = './dist/entry.js';
    if (item.package === '@honua/app-platform') appExports[item.exportPath] = './entry.js';
  }
  const catalogByTag = new Map();
  for (const item of grid.sdk.components) {
    catalogByTag.set(item.tag, {
      id: `web-components.${item.tag.replace(/^honua-/u, '')}`,
      tag: item.tag,
      supportTier: 'supported',
      canonical: true,
    });
  }
  for (const tag of grid.sdk.excludedComponents ?? []) {
    catalogByTag.set(tag, { id: `web-components.${tag.replace(/^honua-/u, '')}`, tag, supportTier: 'supported', canonical: true });
  }
  return {
    packages: {
      '@honua/sdk-js': { name: '@honua/sdk-js', exports: sdkExports },
      '@honua/app-platform': { name: '@honua/app-platform', exports: appExports },
    },
    supportManifest: { sdk: { package: '@honua/sdk-js', releaseStatus: 'beta' } },
    catalogByTag,
  };
}

async function writePlaywrightReport(repoRoot, demo, options) {
  const dir = path.join(repoRoot, 'results', 'browser-verification');
  await mkdir(dir, { recursive: true });
  const report = {
    suites: [{
      specs: [{
        title: options.journey,
        tests: [{
          expectedStatus: 'passed',
          results: [{
            status: options.status ?? 'passed',
            attachments: options.attachments ?? [],
          }],
        }],
      }],
    }],
  };
  await writeFile(path.join(dir, `${demo}.playwright.json`), JSON.stringify(report));
}

function mockManifest(t, capabilities) {
  t.mock.method(globalThis, 'fetch', async (input) => {
    assert.equal(new URL(input).pathname, '/api/v1/capabilities/manifest');
    return new Response(JSON.stringify({ capabilities }), { status: 200 });
  });
}

test('loadInstalledSdkMetadata reads package exports, support manifest, and component catalog', async (t) => {
  const dir = await tempDir(t);
  const sdkDir = path.join(dir, 'node_modules', '@honua', 'sdk-js');
  const appDir = path.join(dir, 'node_modules', '@honua', 'app-platform');
  await mkdir(path.join(sdkDir, 'config'), { recursive: true });
  await mkdir(path.join(appDir, 'web-components'), { recursive: true });
  await writeFile(path.join(sdkDir, 'package.json'), JSON.stringify({ name: '@honua/sdk-js', exports: { './geometry': './dist/geometry.js' } }));
  await writeFile(path.join(sdkDir, 'config', 'support-manifest.v1.json'), JSON.stringify({ sdk: { releaseStatus: 'beta' } }));
  await writeFile(path.join(appDir, 'package.json'), JSON.stringify({ name: '@honua/app-platform', type: 'module', exports: { './scene-workspace': './scene.js' } }));
  await writeFile(
    path.join(appDir, 'web-components', 'index.js'),
    "export const HONUA_COMPONENT_CATALOG = [{ id: 'web-components.map', tag: 'honua-map', supportTier: 'supported', canonical: true }];\n",
  );

  const metadata = await loadInstalledSdkMetadata(dir);
  assert.equal(metadata.supportManifest.sdk.releaseStatus, 'beta');
  assert.equal(metadata.catalogByTag.get('honua-map')?.supportTier, 'supported');
  assert.ok(Object.hasOwn(metadata.packages['@honua/sdk-js'].exports, './geometry'));
});

test('repository demo-coverage.v1.json matches demo source imports and resolves tiers from metadata', async () => {
  const grid = JSON.parse(await readFile(path.join(REPO_ROOT, 'config', 'demo-coverage.v1.json'), 'utf8'));
  const metadata = fixtureSdkMetadata(grid);
  const result = await verifySdkCoverageGrid({ repoRoot: REPO_ROOT, grid, metadata });
  assert.equal(result.componentsChecked, 19);
  assert.equal(result.entryPointsChecked, 14);
  assert.ok(result.demosChecked >= 4);
  assert.ok(result.tiers.componentTiers.every((entry) => entry.supportTier === 'supported'));
  assert.ok(result.tiers.entryPointTiers.every((entry) => entry.releaseStatus === 'beta'));
});

test('server coverage grid verifies live manifest and Playwright capability attachments', async (t) => {
  const dir = await tempDir(t);
  const journey = 'real-server journey';
  await writePlaywrightReport(dir, 'demo-one', {
    journey,
    attachments: [{ name: 'capability:query.features', contentType: 'text/plain' }],
  });
  mockManifest(t, [{ id: 'query.features', supported: true, available: true, lifecycle: 'implemented' }]);

  const summary = await verifyServerCoverageGrid({
    repoRoot: dir,
    baseUrl: 'http://localhost:8080',
    grid: { server: { 'query.features': [{ demo: 'demo-one', journey }] } },
  });
  assert.deepEqual(summary, { capabilitiesChecked: 1, browserDemosChecked: 1 });
});

test('server coverage grid rejects preview, experimental, unavailable, and unproven capabilities', async (t) => {
  const dir = await tempDir(t);
  const journey = 'real-server journey';
  await writePlaywrightReport(dir, 'demo-one', { journey, attachments: [] });

  mockManifest(t, [{ id: 'query.features', supported: true, available: true, lifecycle: 'implemented' }]);
  await assert.rejects(
    verifyServerCoverageGrid({
      repoRoot: dir,
      baseUrl: 'http://localhost:8080',
      grid: { server: { 'query.features': [{ demo: 'demo-one', journey }] } },
    }),
    /did not demonstrate query\.features/,
  );

  for (const cap of [
    { id: 'serve.wmts', supported: true, available: true, lifecycle: 'preview' },
    { id: 'scene.catalog', supported: true, available: true, lifecycle: 'experimental' },
    { id: 'preview.file-import', supported: true, available: true, lifecycle: 'implemented' },
    { id: 'edit.features', supported: true, available: false, lifecycle: 'implemented' },
  ]) {
    t.mock.restoreAll();
    mockManifest(t, [cap]);
    await assert.rejects(
      verifyServerCoverageGrid({
        repoRoot: dir,
        baseUrl: 'http://localhost:8080',
        grid: { server: { [cap.id]: [{ demo: 'demo-one', journey }] } },
      }),
      /unavailable|not an implemented non-preview/,
    );
  }
});

test('SDK coverage grid rejects unregistered tags, excluded components, bad exports, missing imports, and hand-built controls', async (t) => {
  const dir = await tempDir(t);
  const sampleSrc = path.join(dir, 'samples', 'demo-one', 'src');
  await mkdir(sampleSrc, { recursive: true });
  await writeFile(path.join(sampleSrc, 'main.mjs'), "import '@honua/sdk-js/geometry';\nimport '@honua/app-platform/web-components';\n");
  await writeFile(path.join(dir, 'samples', 'demo-one', 'index.html'), '<honua-feature-table></honua-feature-table>');
  const grid = JSON.parse(await readFile(path.join(REPO_ROOT, 'config', 'demo-coverage.v1.json'), 'utf8'));
  const metadata = fixtureSdkMetadata(grid);

  await assert.rejects(
    verifySdkCoverageGrid({
      repoRoot: dir,
      metadata,
      grid: { sdk: { components: [{ tag: 'honua-nonexistent', package: '@honua/app-platform', demos: [] }], entryPoints: [] } },
    }),
    /not registered/,
  );

  await assert.rejects(
    verifySdkCoverageGrid({
      repoRoot: dir,
      metadata,
      grid: {
        sdk: {
          components: [{ tag: 'honua-directions', package: '@honua/app-platform', demos: [] }],
          excludedComponents: ['honua-directions'],
          entryPoints: [],
        },
      },
    }),
    /Excluded component/,
  );

  await assert.rejects(
    verifySdkCoverageGrid({
      repoRoot: dir,
      metadata,
      grid: {
        sdk: {
          components: [],
          entryPoints: [{ package: '@honua/sdk-js', exportPath: './does-not-exist', demos: [] }],
        },
      },
    }),
    /does not export/,
  );

  await assert.rejects(
    verifySdkCoverageGrid({
      repoRoot: dir,
      metadata,
      grid: {
        sdk: {
          components: [],
          entryPoints: [{ package: '@honua/sdk-js', exportPath: './cloud-native', demos: ['demo-one'] }],
        },
      },
    }),
    /does not import claimed entry point/,
  );

  await writeFile(path.join(sampleSrc, 'custom.mjs'), "customElements.define('honua-map', class extends HTMLElement {});");
  await assert.rejects(
    verifySdkCoverageGrid({
      repoRoot: dir,
      metadata,
      grid: {
        sdk: {
          components: [{ tag: 'honua-feature-table', package: '@honua/app-platform', demos: ['demo-one'] }],
          entryPoints: [{ package: '@honua/sdk-js', exportPath: './geometry', demos: ['demo-one'] }],
        },
      },
    }),
    /hand-builds shipped SDK component <honua-map>/,
  );
});
