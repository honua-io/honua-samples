import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256 } from '../lib/checksum.mjs';
import { download, fetchJson } from './download.mjs';
import {
  assertConfirmedLicense,
  assertNativeSpatialReference,
  assertPolicyText,
} from './maui-provenance.mjs';

const TIFF_TAG_WIDTH = 256;
const TIFF_TAG_LENGTH = 257;
const TIFF_TAG_PIXEL_SCALE = 33550;
const TIFF_TYPE_SHORT = 3;
const TIFF_TYPE_DOUBLE = 12;

export function parseGeoTiffGeometry(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null;
  const header = buffer.subarray(0, 4).toString('hex');
  if (header !== '49492a00' && header !== '4d4d002a') return null;
  const littleEndian = header === '49492a00';
  const u16 = (offset) => (littleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset));
  const u32 = (offset) => (littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset));
  const f64 = (offset) => (littleEndian ? buffer.readDoubleLE(offset) : buffer.readDoubleBE(offset));
  const ifdOffset = u32(4);
  if (ifdOffset + 2 > buffer.length) return null;
  const entryCount = u16(ifdOffset);
  if (ifdOffset + 2 + entryCount * 12 > buffer.length) return null;
  let width = 0;
  let height = 0;
  let scale = null;
  for (let index = 0; index < entryCount; index += 1) {
    const entry = ifdOffset + 2 + index * 12;
    const tag = u16(entry);
    const type = u16(entry + 2);
    const count = u32(entry + 4);
    if (tag === TIFF_TAG_WIDTH) width = type === TIFF_TYPE_SHORT ? u16(entry + 8) : u32(entry + 8);
    if (tag === TIFF_TAG_LENGTH) height = type === TIFF_TYPE_SHORT ? u16(entry + 8) : u32(entry + 8);
    if (tag === TIFF_TAG_PIXEL_SCALE && type === TIFF_TYPE_DOUBLE && count >= 2) {
      const valueOffset = u32(entry + 8);
      if (valueOffset + 16 <= buffer.length) scale = [f64(valueOffset), f64(valueOffset + 8)];
    }
  }
  return width > 0 && height > 0 && scale ? { width, height, pixelSizeX: scale[0], pixelSizeY: scale[1] } : null;
}

function verifiedGeoTiffResolution(buffer, source) {
  const geometry = parseGeoTiffGeometry(buffer);
  if (!geometry) throw new Error('Raster source did not return a valid GeoTIFF with pixel scale metadata');
  const [expectedWidth, expectedHeight] = source.exportSize ?? [256, 256];
  if (geometry.width !== expectedWidth || geometry.height !== expectedHeight) {
    throw new Error(`GeoTIFF dimensions ${geometry.width}x${geometry.height} do not match requested ${expectedWidth}x${expectedHeight}`);
  }
  const resolutionMeters = Math.max(geometry.pixelSizeX, geometry.pixelSizeY);
  if (!Number.isFinite(resolutionMeters) || resolutionMeters <= 0) {
    throw new Error('GeoTIFF pixel scale is invalid');
  }
  if (source.maxResolutionMeters && resolutionMeters > source.maxResolutionMeters) {
    throw new Error(`Exported GeoTIFF resolution ${resolutionMeters} m exceeds ${source.maxResolutionMeters} m requirement`);
  }
  return { ...geometry, resolutionMeters };
}

function exportImageUrl(source) {
  const url = new URL(`${source.url}/exportImage`);
  const [width, height] = source.exportSize ?? [256, 256];
  const bbox = source.exportBounds ?? source.bounds;
  const bboxSR = source.exportBounds ? source.nativeWkid : 4326;
  const params = {
    bbox: bbox.join(','),
    bboxSR,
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
    ...(source.exportBounds ? { exportBounds: source.exportBounds } : {}),
    maxResolutionMeters: source.maxResolutionMeters,
    exportSize: source.exportSize ?? [256, 256],
  };
}

export async function fetchMauiRasterSnapshot(options) {
  const { name, directory, source } = options;
  assertConfirmedLicense(source);
  const metadata = await fetchJson(`${source.url}?f=json`);
  if (metadata.error) throw new Error(`Source metadata failed: ${metadata.error.message}`);
  const sourceCrs = assertNativeSpatialReference(metadata, source.nativeWkid ?? 3857);
  const policy = await download(source.licenseUrl);
  assertPolicyText(policy, source);
  const summary = await download(source.metadataUrl);
  const requestUrl = exportImageUrl(source);
  const raster = await download(requestUrl);
  const resolution = verifiedGeoTiffResolution(raster, source);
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
    await writeFile(path.join(directory, `${name}.${key === 'raster' ? 'tif' : key}`), value, { flag: 'wx', mode: 0o600 });
  }
  await writeFile(path.join(directory, `${name}.receipt.json`), JSON.stringify(receipt, null, 2), { flag: 'wx', mode: 0o600 });
  return receipt;
}

export async function readMauiRasterSnapshot(options) {
  const { name, directory, source } = options;
  assertConfirmedLicense(source);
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
  const sourceCrs = assertNativeSpatialReference(metadata, source.nativeWkid ?? 3857);
  assertPolicyText(files.policy, source);
  const resolution = verifiedGeoTiffResolution(files.raster, source);
  if (files.raster.length !== receipt.bytes || sha256(files.raster) !== receipt.cleanSha256
    || JSON.stringify(receipt.requests) !== JSON.stringify([exportImageUrl(source)])
    || JSON.stringify(receipt.sourceCrs) !== JSON.stringify(sourceCrs)
    || receipt.resolutionMeters !== resolution.resolutionMeters
    || !Number.isFinite(Date.parse(receipt.retrievedAt))) {
    throw new Error('Snapshot provenance mismatch');
  }
  return { receipt, raster: files.raster };
}
