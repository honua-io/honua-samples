import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE_EXTENSIONS = new Set(['.js', '.mjs', '.ts', '.tsx', '.html']);

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

async function listFiles(directory, extensions) {
  const found = [];
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await listFiles(fullPath, extensions)));
    } else if (extensions.has(path.extname(entry.name))) {
      found.push(fullPath);
    }
  }
  return found;
}

async function collectDemoText(repoRoot, demo) {
  const sampleDir = path.join(repoRoot, 'samples', demo);
  const srcFiles = await listFiles(path.join(sampleDir, 'src'), SOURCE_EXTENSIONS);
  const rootEntries = await readdir(sampleDir, { withFileTypes: true });
  const htmlFiles = rootEntries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.html'))
    .map((entry) => path.join(sampleDir, entry.name));
  const sourceContents = await Promise.all([...srcFiles, ...htmlFiles].map((file) => readFile(file, 'utf8')));
  const distDir = path.join(sampleDir, 'dist');
  const hasDist = Boolean(await stat(distDir).catch(() => null));
  const distFiles = hasDist ? await listFiles(distDir, new Set(['.html', '.js', '.mjs'])) : [];
  const distContents = await Promise.all(distFiles.map((file) => readFile(file, 'utf8')));
  return {
    sourceText: sourceContents.join('\n'),
    distText: hasDist ? distContents.join('\n') : null,
  };
}

export async function loadInstalledSdkMetadata(repoRoot) {
  const sdkRoot = path.join(repoRoot, 'node_modules', '@honua', 'sdk-js');
  const appRoot = path.join(repoRoot, 'node_modules', '@honua', 'app-platform');
  const [sdkPackage, appPackage, supportManifest, webComponents] = await Promise.all([
    readJson(path.join(sdkRoot, 'package.json')),
    readJson(path.join(appRoot, 'package.json')),
    readJson(path.join(sdkRoot, 'config', 'support-manifest.v1.json')),
    import(pathToFileURL(path.join(appRoot, 'web-components', 'index.js')).href),
  ]);
  const catalog = webComponents.HONUA_COMPONENT_CATALOG;
  assert(Array.isArray(catalog) && catalog.length > 0, '@honua/app-platform component catalog is missing');
  const catalogByTag = new Map();
  for (const entry of catalog) {
    if (!catalogByTag.has(entry.tag) || entry.canonical) catalogByTag.set(entry.tag, entry);
  }
  return {
    packages: { '@honua/sdk-js': sdkPackage, '@honua/app-platform': appPackage },
    supportManifest,
    catalogByTag,
  };
}

function assertEntryPointImport(specifier, sourceText, demo) {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`['"]${escaped}['"]`, 'u');
  assert(pattern.test(sourceText), `${demo}: does not import claimed entry point "${specifier}"`);
}

function assertComponentUsage(tag, demoTexts, demo) {
  const tagPattern = new RegExp(`<${tag}(?:\\s|>)|['"]${tag}['"]`, 'u');
  assert(tagPattern.test(demoTexts.sourceText), `${demo}: does not reference claimed SDK component <${tag}>`);
  const packageImport = /['"]@honua\/app-platform\/(?:web-components|controls)['"]/u;
  assert(packageImport.test(demoTexts.sourceText), `${demo}: references <${tag}> without importing @honua/app-platform`);
  if (demoTexts.distText !== null) {
    assert(tagPattern.test(demoTexts.distText), `${demo}: built page does not contain claimed component <${tag}>`);
  }
}

function assertNoHandBuiltSdkControls(demo, sourceText, catalogByTag) {
  const definePattern = /customElements\.define\(\s*['"]([a-z0-9-]+)['"]/gu;
  for (const match of sourceText.matchAll(definePattern)) {
    const tag = match[1];
    assert(!catalogByTag.has(tag), `${demo}: hand-builds shipped SDK component <${tag}> instead of importing @honua/app-platform`);
  }
}

export function resolveSdkCoverageTiers(sdkGrid, metadata) {
  const componentTiers = sdkGrid.components.map((item) => {
    const entry = metadata.catalogByTag.get(item.tag);
    assert(entry, `Component <${item.tag}> is not registered in @honua/app-platform catalog`);
    return { tag: item.tag, id: entry.id, supportTier: entry.supportTier };
  });
  const releaseStatus = metadata.supportManifest?.sdk?.releaseStatus;
  assert(typeof releaseStatus === 'string' && releaseStatus.length > 0, 'SDK support manifest is missing releaseStatus');
  const entryPointTiers = sdkGrid.entryPoints.map((item) => ({
    package: item.package,
    exportPath: item.exportPath,
    releaseStatus,
  }));
  return { componentTiers, entryPointTiers };
}

async function verifyClaimedComponents(sdk, metadata, readDemo) {
  const excluded = new Set(sdk.excludedComponents ?? []);
  for (const item of sdk.components) {
    assert(!excluded.has(item.tag), `Excluded component <${item.tag}> must not appear in sdk.components`);
    assert(metadata.catalogByTag.has(item.tag), `Component <${item.tag}> is not registered by @honua/app-platform`);
    for (const demo of item.demos ?? []) {
      assertComponentUsage(item.tag, await readDemo(demo), demo);
    }
  }
}

async function verifyClaimedEntryPoints(sdk, metadata, readDemo) {
  for (const item of sdk.entryPoints) {
    const pkg = metadata.packages[item.package];
    assert(pkg?.exports && Object.hasOwn(pkg.exports, item.exportPath),
      `${item.package} does not export "${item.exportPath}"`);
    const specifier = item.exportPath === '.' ? item.package : `${item.package}${item.exportPath.slice(1)}`;
    for (const demo of item.demos ?? []) {
      assertEntryPointImport(specifier, (await readDemo(demo)).sourceText, demo);
    }
  }
}

export async function verifySdkCoverageGrid(options) {
  const { repoRoot, grid, metadata } = options;
  const { sdk } = grid;
  assert(sdk && Array.isArray(sdk.components) && Array.isArray(sdk.entryPoints), 'Demo coverage grid requires an sdk section');
  const demoCache = new Map();
  const readDemo = async (demo) => {
    assert(/^[a-z0-9-]+$/u.test(demo), `Invalid demo ID: ${demo}`);
    if (!demoCache.has(demo)) demoCache.set(demo, await collectDemoText(repoRoot, demo));
    return demoCache.get(demo);
  };

  await verifyClaimedComponents(sdk, metadata, readDemo);
  await verifyClaimedEntryPoints(sdk, metadata, readDemo);

  for (const journeys of Object.values(grid.server ?? {})) {
    for (const { demo } of journeys) await readDemo(demo);
  }
  for (const [demo, texts] of demoCache.entries()) {
    assertNoHandBuiltSdkControls(demo, texts.sourceText, metadata.catalogByTag);
  }

  const tiers = resolveSdkCoverageTiers(sdk, metadata);
  return {
    componentsChecked: sdk.components.length,
    entryPointsChecked: sdk.entryPoints.length,
    demosChecked: demoCache.size,
    tiers,
  };
}
