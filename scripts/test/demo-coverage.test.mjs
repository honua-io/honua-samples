import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runDemoCoverageCheck, verifyServerCoverageGrid } from '../check-demo-coverage.mjs';
import { loadInstalledSdkMetadata, verifySdkCoverageGrid } from '../lib/demo-coverage-sdk.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'honua-demo-coverage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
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

test('repository SDK coverage grid passes and reads tiers from installed package metadata', async () => {
  const result = await runDemoCoverageCheck({ repoRoot: REPO_ROOT, mode: 'sdk-only' });
  assert.equal(result.sdk.componentsChecked, 19);
  assert.equal(result.sdk.entryPointsChecked, 14);
  assert.ok(result.sdk.demosChecked >= 4);
  assert.ok(result.sdk.tiers.componentTiers.every((entry) => typeof entry.supportTier === 'string' && entry.supportTier.length > 0));
  assert.ok(result.sdk.tiers.entryPointTiers.every((entry) => typeof entry.releaseStatus === 'string' && entry.releaseStatus.length > 0));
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
  const metadata = await loadInstalledSdkMetadata(REPO_ROOT);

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
          entryPoints: [{ package: '@honua/sdk-js', exportPath: './pmtiles', demos: ['demo-one'] }],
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
