import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadInstalledSdkMetadata, verifySdkCoverageGrid } from './lib/demo-coverage-sdk.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_TIMEOUT_MS = 30_000;

function* iterSpecs(suites) {
  for (const suite of suites ?? []) {
    yield* suite.specs ?? [];
    yield* iterSpecs(suite.suites);
  }
}

async function loadJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

function assertCapabilityAllowed(id, capability) {
  assert(capability?.supported && capability.available, `${id} is unavailable in the live manifest`);
  assert(capability.lifecycle === 'implemented' && !id.startsWith('preview.'),
    `${id} is not an implemented non-preview capability (lifecycle=${capability.lifecycle})`);
}

async function verifyJourneyEvidence(options) {
  const { repoRoot, id, demo, journey, reports } = options;
  assert(/^[a-z0-9-]+$/u.test(demo), `Invalid demo ID: ${demo}`);
  if (!reports.has(demo)) {
    const reportPath = path.join(repoRoot, 'results', 'browser-verification', `${demo}.playwright.json`);
    const report = await loadJson(reportPath);
    reports.set(demo, [...iterSpecs(report.suites)]);
  }
  const matches = reports.get(demo).filter((spec) => spec.title === journey);
  assert(matches.length === 1, `${demo}: expected one browser spec named "${journey}"`);
  const runs = matches[0].tests;
  assert(runs?.length && runs.every((run) => {
    const result = run.results?.at(-1);
    return run.expectedStatus === 'passed' && result?.status === 'passed'
      && result.attachments?.some(({ name }) => name === `capability:${id}`);
  }), `${demo}: "${journey}" did not demonstrate ${id}`);
}

export async function verifyServerCoverageGrid(options) {
  const { repoRoot, grid, baseUrl } = options;
  const serverGrid = grid.server;
  assert(serverGrid && Object.keys(serverGrid).length > 0, 'Demo server capability grid is empty');
  const response = await fetch(new URL('/api/v1/capabilities/manifest', baseUrl), {
    signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS),
  });
  assert(response.ok, `Honua capability manifest returned HTTP ${response.status}`);
  const { capabilities } = await response.json();
  assert(Array.isArray(capabilities), 'Honua capability manifest must contain capabilities');
  const advertised = new Map(capabilities.map((capability) => [capability.id, capability]));
  const reports = new Map();

  for (const [id, journeys] of Object.entries(serverGrid)) {
    assertCapabilityAllowed(id, advertised.get(id));
    assert(Array.isArray(journeys) && journeys.length > 0, `${id} has no browser journeys`);
    for (const { demo, journey } of journeys) {
      await verifyJourneyEvidence({ repoRoot, id, demo, journey, reports });
    }
  }
  return {
    capabilitiesChecked: Object.keys(serverGrid).length,
    browserDemosChecked: reports.size,
  };
}

export async function runDemoCoverageCheck(options = {}) {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const mode = options.mode ?? 'all';
  const grid = await loadJson(path.join(repoRoot, 'config', 'demo-coverage.v1.json'));
  const metadata = await loadInstalledSdkMetadata(repoRoot);
  const sdk = await verifySdkCoverageGrid({ repoRoot, grid, metadata });
  if (mode === 'sdk-only') return { sdk, server: null };
  const baseUrl = options.baseUrl ?? process.env.HONUA_BASE_URL ?? 'http://localhost:8080';
  const server = await verifyServerCoverageGrid({ repoRoot, grid, baseUrl });
  return { sdk, server };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv.includes('--sdk-only') ? 'sdk-only' : 'all';
  const summary = await runDemoCoverageCheck({ mode });
  const parts = [
    `SDK: ${summary.sdk.componentsChecked} components, ${summary.sdk.entryPointsChecked} entry points across ${summary.sdk.demosChecked} demos`,
  ];
  if (summary.server) {
    parts.unshift(`Server: ${summary.server.capabilitiesChecked} live capabilities across ${summary.server.browserDemosChecked} browser demos`);
  }
  console.log(`Verified demo coverage grid (${parts.join('; ')})`);
}
