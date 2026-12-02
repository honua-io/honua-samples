import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { serverEnv } from '../lib/admin-api.mjs';
import { sha256 } from '../lib/checksum.mjs';
import { managedConnections } from '../lib/sample-connection.mjs';
import { ensureDepartments } from './departments.mjs';
import { activateDeployment, readDeployment, receiptPath, saveDeployment } from './deployment.mjs';
import { assertDefaultImportGeometry } from './import-geometry.mjs';
import { sourceLicense, stageVerifiedSnapshot } from './import.mjs';
import { mauiSources, sevenDemoSources } from './maui-sources.mjs';
import { fetchSnapshot, readSnapshot } from './snapshot.mjs';

const execute = promisify(execFile);
const splitter = fileURLToPath(new URL('approved/subdivide.py', import.meta.url));
const receiptName = 'demo-load-receipt.json';
const COUNT_QUERY_TIMEOUT_MS = 30_000;

async function resolveConnection(env, requested) {
  const connections = await managedConnections(env);
  if (requested) {
    const match = connections.find((item) => item.name === requested || item.connectionId === requested);
    if (!match?.connectionId) throw new Error(`Managed connection ${requested} not found`);
    return match.connectionId;
  }
  const managed = connections.find((item) => item.storageType === 'managed' && item.connectionId);
  if (!managed) throw new Error('Server has no managed import connection');
  return managed.connectionId;
}

async function ensureSnapshot(name, directory) {
  const receiptFile = path.join(directory, `${name}.receipt.json`);
  const exists = await stat(receiptFile).catch(() => null);
  if (!exists) await fetchSnapshot(name, directory);
  return readSnapshot(name, directory);
}

async function readPreparedSnapshot(paths, snapshot) {
  const metaExists = await stat(paths.metaPath).catch(() => null);
  const fileExists = await stat(paths.outputPath).catch(() => null);
  if (!metaExists || !fileExists) return null;
  const meta = JSON.parse(await readFile(paths.metaPath, 'utf8'));
  const bytes = await readFile(paths.outputPath);
  if (meta.sourceSha256 !== snapshot.receipt.cleanSha256 || meta.cleanSha256 !== sha256(bytes)) {
    throw new Error(`Existing prepared geometry at ${paths.outputPath} does not match source snapshot; use a clean directory`);
  }
  const geojson = JSON.parse(bytes);
  assertDefaultImportGeometry(geojson);
  return {
    geojson,
    receipt: {
      ...snapshot.receipt,
      cleanSha256: meta.cleanSha256,
      accepted: geojson.features.length,
      rejected: 0,
      sourceFeatureCount: snapshot.receipt.accepted,
      preparation: meta.changes,
    },
  };
}

async function prepareGeometry(options) {
  const { name, directory, snapshot, python } = options;
  try {
    assertDefaultImportGeometry(snapshot.geojson);
    return snapshot;
  } catch (error) {
    if (!python) throw error;
  }
  const preparedDir = path.join(directory, 'prepared');
  await mkdir(preparedDir, { recursive: true });
  const outputPath = path.join(preparedDir, `${name}.geojson`);
  const metaPath = path.join(preparedDir, `${name}.meta.json`);
  const existing = await readPreparedSnapshot({ outputPath, metaPath }, snapshot);
  if (existing) return existing;
  const inputPath = path.join(directory, `${name}.geojson`);
  const { stdout } = await execute(python, [splitter, inputPath, outputPath], { maxBuffer: 8_000_000 });
  const changes = JSON.parse(stdout);
  const bytes = await readFile(outputPath);
  const cleanSha256 = sha256(bytes);
  const geojson = JSON.parse(bytes);
  assertDefaultImportGeometry(geojson);
  await writeFile(metaPath, JSON.stringify({
    sourceSha256: snapshot.receipt.cleanSha256,
    cleanSha256,
    changes,
  }, null, 2), { mode: 0o600 });
  return {
    geojson,
    receipt: {
      ...snapshot.receipt,
      cleanSha256,
      accepted: geojson.features.length,
      rejected: 0,
      sourceFeatureCount: snapshot.receipt.accepted,
      preparation: changes,
    },
  };
}

async function liveFeatureCount(layerUrl) {
  const response = await fetch(`${layerUrl}/query?f=json&where=1%3D1&returnCountOnly=true`, {
    signal: AbortSignal.timeout(COUNT_QUERY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Count query failed for ${layerUrl}: HTTP ${response.status}`);
  const payload = await response.json();
  if (!Number.isInteger(payload?.count)) throw new Error(`Invalid feature count response from ${layerUrl}`);
  return payload.count;
}

function receiptSummary(options) {
  const { name, source, receipt, extras = {} } = options;
  return {
    source: name,
    kind: source.kind ?? 'vector',
    department: source.department,
    sourceUrl: source.url,
    ...sourceLicense(source),
    sourceCrs: receipt.sourceCrs,
    outputCrs: receipt.outputCrs,
    cleanSha256: receipt.cleanSha256,
    ...(source.editableCopy ? { managedCopy: 'editable' } : {}),
    ...extras,
  };
}

async function loadVectorLayer(env, options) {
  const { name, directory, connection, python } = options;
  const source = mauiSources[name];
  const raw = await ensureSnapshot(name, directory);
  const prepared = await prepareGeometry({ name, directory, snapshot: raw, python });
  const existing = await stat(receiptPath(directory, name)).catch(() => null);
  if (!existing) {
    const staged = await stageVerifiedSnapshot(env, {
      name, connection, source, receipt: prepared.receipt, geojson: prepared.geojson,
    });
    await saveDeployment(env, { staged, directory, connection, snapshotReceipt: prepared.receipt });
  } else {
    await readDeployment(env, { name, directory, snapshotReceipt: prepared.receipt });
  }
  const active = await activateDeployment(env, { name, directory, snapshotReceipt: prepared.receipt });
  const verifiedFeatureCount = await liveFeatureCount(active.layerUrl);
  if (verifiedFeatureCount !== prepared.receipt.accepted) {
    throw new Error(`${name}: server count ${verifiedFeatureCount} does not match receipt count ${prepared.receipt.accepted}`);
  }
  return receiptSummary({
    name,
    source,
    receipt: prepared.receipt,
    extras: {
      featureCount: prepared.receipt.accepted,
      sourceFeatureCount: raw.receipt.accepted,
      verifiedFeatureCount,
      serviceName: active.serviceName,
      layerUrl: active.layerUrl,
    },
  });
}

async function loadRasterLayer(name, directory) {
  const source = mauiSources[name];
  const { receipt } = await ensureSnapshot(name, directory);
  return receiptSummary({
    name,
    source,
    receipt,
    extras: {
      resolutionMeters: receipt.resolutionMeters,
      bytes: receipt.bytes,
      crsPreserved: receipt.crsPreserved,
    },
  });
}

export async function runDemoLoad(env, options) {
  const { directory, layers = sevenDemoSources, connection, python } = options;
  await mkdir(directory, { recursive: true });
  const hasVector = layers.some((name) => mauiSources[name]?.kind !== 'raster');
  let connectionId;
  if (hasVector) {
    await ensureDepartments(env);
    connectionId = await resolveConnection(env, connection);
  }
  const entries = [];
  for (const name of layers) {
    const source = mauiSources[name];
    if (!source) throw new Error(`Unknown Maui demo source: ${name}`);
    if (source.kind === 'raster') {
      entries.push(await loadRasterLayer(name, directory));
    } else {
      entries.push(await loadVectorLayer(env, { name, directory, connection: connectionId, python }));
    }
  }
  const summary = {
    format: 'honua.samples.demo-load.v1',
    generatedAt: new Date().toISOString(),
    layerCount: entries.length,
    layers: entries,
  };
  await writeFile(path.join(directory, receiptName), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, ...selected] = process.argv.slice(2);
  if (!directory) {
    process.stderr.write('Usage: node scripts/state-local/demo-load.mjs <directory> [layer ...]\n');
    process.exit(1);
  }
  const layers = selected.length ? selected : sevenDemoSources;
  const result = await runDemoLoad(serverEnv(), {
    directory,
    layers,
    connection: process.env.HONUA_SAMPLE_CONNECTION,
    python: process.env.HONUA_GEOMETRY_PYTHON,
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
