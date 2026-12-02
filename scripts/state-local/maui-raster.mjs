import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256 } from '../lib/checksum.mjs';
import { download, fetchJson } from './download.mjs';

const defaultPolicyStatement = 'The contents of this web page are public domain';

function isValidTiff(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return false;
  const header = buffer.subarray(0, 4).toString('hex');
  return header === '49492a00' || header === '4d4d002a' || header === '49492b00' || header === '4d4d002b';
}

function assertSourceLicense(source) {
  if (!source.license || !source.licenseUrl) {
    throw new Error('Source has no confirmed license and cannot be loaded');
  }
}

function nativeSpatialReference(metadata, source) {
  const reference = metadata.extent?.spatialReference;
  const expected = source.nativeWkid ?? 3857;
  if ((reference?.latestWkid ?? reference?.wkid) !== expected) {
    throw new Error('Unexpected source CRS; review before downloading');
  }
  return reference;
}

function verifiedResolution(metadata, source) {
  const pixelX = Number(metadata.pixelSizeX);
  const pixelY = Number(metadata.pixelSizeY);
  if (!Number.isFinite(pixelX) || !Number.isFinite(pixelY) || pixelX <= 0 || pixelY <= 0) {
    throw new Error('Raster metadata is missing positive pixel resolution');
  }
  const resolutionMeters = Math.max(pixelX, pixelY);
  if (source.maxResolutionMeters && resolutionMeters > source.maxResolutionMeters) {
    throw new Error(`Raster resolution ${resolutionMeters} m exceeds ${source.maxResolutionMeters} m requirement`);
  }
  return { pixelSizeX: pixelX, pixelSizeY: pixelY, resolutionMeters };
}

function exportImageUrl(source) {
  const url = new URL(`${source.url}/exportImage`);
  const [width, height] = source.exportSize ?? [256, 256];
  const params = {
    bbox: source.bounds.join(','),
    bboxSR: 4326,
    imageSR: source.nativeWkid,
    size: `${width},${height}`,
    format: 'tiff',
    f: 'image',
    ...(source.pixelType ? { pixelType: source.pixelType } : {}),
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  return String(url);
}

function rasterProvenance(source) {
  return {
    kind: 'raster',
    dataset: source.id,
    department: source.department,
    license: source.license,
    licenseUrl: source.licenseUrl,
    metadataUrl: source.metadataUrl,
    sourceUrl: source.url,
    attribution: source.attribution,
    outputCrs: `EPSG:${source.nativeWkid}`,
    crsPreserved: true,
    coverageBounds: source.bounds,
    maxResolutionMeters: source.maxResolutionMeters,
    exportSize: source.exportSize ?? [256, 256],
  };
}

export async function fetchMauiRasterSnapshot(options) {
  const { name, directory, source } = options;
  assertSourceLicense(source);
  const metadata = await fetchJson(`${source.url}?f=json`);
  if (metadata.error) throw new Error(`Source metadata failed: ${metadata.error.message}`);
  const sourceCrs = nativeSpatialReference(metadata, source);
  const resolution = verifiedResolution(metadata, source);
  const policy = await download(source.licenseUrl);
  const expectedStatement = source.licenseStatement ?? defaultPolicyStatement;
  if (!policy.toString().includes(expectedStatement)) {
    throw new Error('Source public-domain terms changed; review before downloading');
  }
  const summary = await download(source.metadataUrl);
  const requestUrl = exportImageUrl(source);
  const raster = await download(requestUrl);
  if (!isValidTiff(raster)) throw new Error('Raster source did not return a valid GeoTIFF');
  const files = { raster, metadata: JSON.stringify(metadata), policy, summary };
  const receipt = {
    source: name,
    ...rasterProvenance(source),
    requests: [requestUrl],
    retrievedAt: new Date().toISOString(),
    sourceCrs,
    ...resolution,
    bytes: raster.length,
    hashes: Object.fromEntries(Object.entries(files).map(([key, value]) => [key, sha256(value)])),
    cleanSha256: sha256(raster),
  };
  await mkdir(directory, { recursive: true });
  for (const [key, value] of Object.entries(files)) {
    const ext = key === 'raster' ? 'tif' : key;
    await writeFile(path.join(directory, `${name}.${ext}`), value, { flag: 'wx', mode: 0o600 });
  }
  await writeFile(path.join(directory, `${name}.receipt.json`), JSON.stringify(receipt, null, 2), { flag: 'wx', mode: 0o600 });
  return receipt;
}

export async function readMauiRasterSnapshot(options) {
  const { name, directory, source } = options;
  assertSourceLicense(source);
  const receipt = JSON.parse(await readFile(path.join(directory, `${name}.receipt.json`), 'utf8'));
  const files = {};
  for (const [key, ext] of [['raster', 'tif'], ['metadata', 'metadata'], ['policy', 'policy'], ['summary', 'summary']]) {
    files[key] = await readFile(path.join(directory, `${name}.${ext}`));
    if (sha256(files[key]) !== receipt.hashes?.[key]) throw new Error('Snapshot checksum mismatch');
  }
  if (receipt.source !== name || Object.entries(rasterProvenance(source))
    .some(([key, value]) => JSON.stringify(receipt[key]) !== JSON.stringify(value))) {
    throw new Error('Snapshot provenance mismatch');
  }
  const metadata = JSON.parse(files.metadata);
  const sourceCrs = nativeSpatialReference(metadata, source);
  const resolution = verifiedResolution(metadata, source);
  const expectedStatement = source.licenseStatement ?? defaultPolicyStatement;
  if (!isValidTiff(files.raster) || files.raster.length !== receipt.bytes
    || sha256(files.raster) !== receipt.cleanSha256
    || JSON.stringify(receipt.requests) !== JSON.stringify([exportImageUrl(source)])
    || JSON.stringify(receipt.sourceCrs) !== JSON.stringify(sourceCrs)
    || receipt.resolutionMeters !== resolution.resolutionMeters
    || !files.policy.toString().includes(expectedStatement)
    || !Number.isFinite(Date.parse(receipt.retrievedAt))) {
    throw new Error('Snapshot provenance mismatch');
  }
  return { receipt, raster: files.raster };
}
