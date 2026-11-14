import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { startStaticServer } from './lib/browser-lane.mjs';

const server = await startStaticServer({ rootDir: path.resolve('site'), port: 0 });
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const results = [];
const output = 'artifacts/demo-ai-evals';
await mkdir(output, { recursive: true });
async function downloadText(page, id) {
  const pending = page.waitForEvent('download');
  await page.locator(id).click();
  const stream = await (await pending).createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}
async function checkClusters(page) {
  await page.goto(`${server.url}/state-local/workbench/`);
  await expect(page.locator('#nShown')).not.toBeEmpty();
  await page.locator('#liveAnalysis summary').click();
  await page.locator('#analysisMode').selectOption('recorded');
  await page.locator('#spView').click();
  await page.locator('[data-mode=draw]').click();
  await page.locator('#analysisRun').click();
  await expect(page.locator('[data-mode=select]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#hint')).toHaveAttribute('data-on', 'false');
  await expect(page.locator('#analysisStatus')).toContainText('RECORDED REAL RESULT · 948');
  await expect(page.locator('#nShown')).toHaveText('948');
  await page.locator('#cAdd').click();
  assert.deepEqual(await page.locator('.chart .bar title').allTextContents(), ['Cluster 0: 933', 'Cluster 1: 11', 'Cluster 2: 4']);
  const geojson = JSON.parse(await downloadText(page, '#expGj'));
  assert.equal(geojson.features.length, 948);
  assert.ok(geojson.features.every(feature => ['Polygon', 'MultiPolygon'].includes(feature.geometry.type) && feature.properties.result_mode === 'recorded_real_result'));
  const csv = await downloadText(page, '#expCsv');
  assert.equal(csv.trim().split('\n').length, 949);
  assert.ok(csv.includes('recorded_real_result'));
  assert.ok(csv.includes('Overture Maps Foundation'));
  assert.ok(csv.includes('opendatacommons.org/licenses/odbl'));
  await page.locator('.chart .bar').first().click();
  await expect(page.locator('#nShown')).toHaveText('933');
  assert.equal(JSON.parse(await downloadText(page, '#expGj')).features.length, 933);
}
async function checkJoin(page) {
  await page.locator('#selOnly').click();
  await expect(page.locator('#selOnly')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#analysisOperation').selectOption('join');
  await page.locator('#analysisRun').click();
  await expect(page.locator('#nShown')).toHaveText('948');
  await expect(page.locator('#selOnly')).toHaveAttribute('aria-pressed', 'false');
  assert.ok((await downloadText(page, '#expCsv')).includes('County of Maui Planning / Hawaii Statewide GIS'));
  const properties = JSON.parse(await downloadText(page, '#expGj')).features[0].properties;
  assert.equal(properties.join_license, 'Public domain');
  assert.match(properties.join_attribution, /County of Maui Planning/);
  await page.locator('#cAdd').click();
  const titles = await page.locator('.chart .bar title').allTextContents();
  assert.equal(titles.reduce((sum, title) => sum + Number(title.split(': ').at(-1)), 0), 948);
}
async function checkH3Failure(page) {
  await page.route('**/maui-buildings/h3?resolution=8', route => route.fulfill({ status: 501, body: 'Provider unsupported' }));
  await page.locator('#analysisMode').selectOption('live');
  await page.locator('#analysisOperation').selectOption('h3');
  await page.locator('#analysisRun').click();
  await expect(page.locator('#analysisStatus')).toContainText('HTTP 501');
  await expect(page.locator('#nShown')).toHaveText('948');
  assert.ok((await downloadText(page, '#expCsv')).includes('recorded_real_result'));
}
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await checkClusters(page);
      await checkJoin(page);
      await checkH3Failure(page);
      assert.deepEqual(errors, []);
      results.push({ width, signedOut: true, clusterCounts: [933, 11, 4], buildings: 948, h3: '501 shown, prior recorded result retained' });
      await page.screenshot({ path: `${output}/workbench-analytics-${width}.png`, fullPage: true });
    } catch (error) {
      await page.screenshot({ path: `${output}/workbench-analytics-${width}-failure.png`, fullPage: true });
      throw error;
    } finally { await page.close(); }
  }
  console.log('PASS signed-out desktop/mobile recorded analytics, chart/table/export counts, real footprint geometry and explicit H3 failure');
} finally {
  await writeFile(`${output}/workbench-analytics.json`, JSON.stringify(results, null, 2));
  await browser.close();
  await server.close();
}
