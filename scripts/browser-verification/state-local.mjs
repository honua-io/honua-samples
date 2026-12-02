import { cp, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROWSER_ORIGIN_PORT, runCommand, seedFeatureService, serverEnv } from './harness.mjs';
import { startStaticServer } from '../lib/browser-lane.mjs';
import { buildStateLocalSite } from '../state-local/build-site.mjs';

export async function ensureOperationsDependencies(sample) {
  if (!await stat(path.join(sample, 'node_modules/.bin/vite')).catch(() => null)) {
    await runCommand('npm', ['ci', '--no-audit', '--no-fund'], { cwd: sample, label: 'install operations app' });
  }
}

async function buildSample(sample, scenario) {
  await ensureOperationsDependencies(sample);
  await runCommand('npm', ['test'], { cwd: sample, label: 'operations unit tests' });
  if (scenario) await runCommand('node', ['scripts/state-local/sdk/verify.mjs', scenario], { cwd: path.resolve(sample, '../..'), label: 'three published SDK contracts' });
  // The live API contract harness remains separate from the approved public snapshot UI.
  const build = scenario === 'emergency' ? 'build:contract' : 'build';
  await runCommand('npm', ['run', build], { cwd: sample, label: 'build operations app' });
}

export async function prepareOperationsBrowser({ sampleUrl, scenario, seeds }) {
  const env = serverEnv();
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.baseUrl).hostname)) throw new Error('Browser fixture imports require a disposable localhost server');
  const sample = fileURLToPath(sampleUrl);
  await buildSample(sample, scenario);
  const bindings = {};
  for (const [name, options] of Object.entries(seeds)) bindings[name] = await seedFeatureService(options);
  const root = await mkdtemp(path.join(tmpdir(), `${path.basename(sample)}-`));
  try {
    await cp(path.join(sample, 'dist'), path.join(root, path.basename(sample), 'app'), { recursive: true });
    await buildStateLocalSite({ repoRoot: path.resolve(sample, '../..'), siteDir: root });
    const server = await startStaticServer({ rootDir: root, port: BROWSER_ORIGIN_PORT });
    return { root, server, bindings };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

export async function closeOperationsBrowser(browser) {
  await browser?.server.close();
  if (browser?.root) await rm(browser.root, { recursive: true, force: true });
}

export async function waitForLiveFeatureQuery(page, binding) {
  const base = new URL(serverEnv().baseUrl);
  const queryPath = new URL(`${binding.layerUrl}/query`).pathname;
  const response = await page.waitForResponse((candidate) => {
    const target = new URL(candidate.url());
    return target.origin === base.origin && target.pathname === queryPath && candidate.ok();
  });
  return new URL(response.url());
}
