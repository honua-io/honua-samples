import { isLocalServer, stateLocalServer } from './server.mjs';

// A receipt's public path is `service` or `folder/service`: a recipe import lands in its department folder.
const SERVICE_PATH = /^[a-zA-Z0-9_-]{1,128}(?:\/[a-zA-Z0-9_-]{1,128})?$/;
const COLLECTION_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export function sourceBinding(search) {
  const params = new URLSearchParams(search);
  const serviceId = params.get('service');
  const layer = params.get('layer');
  if (!serviceId && !layer) return null;
  if (!SERVICE_PATH.test(serviceId ?? '') || !/^\d{1,9}$/.test(layer ?? '')) {
    throw new Error('Use the service path and numeric layer from the approved deployment receipt');
  }
  const collection = params.get('collection');
  if (collection !== null && !COLLECTION_ID.test(collection)) {
    throw new Error('Use the OGC collection identifier from the approved deployment receipt');
  }
  const url = new URL(params.get('baseUrl') ?? stateLocalServer);
  if ((!isLocalServer(url) && url.origin !== stateLocalServer) || !['http:', 'https:'].includes(url.protocol)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`Connect to ${new URL(stateLocalServer).host} or a disposable localhost server`);
  }
  return { baseUrl: url.origin, serviceId, layerId: Number(layer), ...(collection ? { collectionId: collection } : {}) };
}

export function namedBindings(search, names) {
  const params = new URLSearchParams(search);
  const entries = names.map((name) => [name, sourceBinding(new URLSearchParams({
    baseUrl: params.get('baseUrl') ?? stateLocalServer,
    ...(params.has(`${name}Service`) ? { service: params.get(`${name}Service`) } : {}),
    ...(params.has(`${name}Layer`) ? { layer: params.get(`${name}Layer`) } : {})
  }))]);
  if (entries.every(([, binding]) => !binding)) return null;
  if (entries.some(([, binding]) => !binding)) throw new Error(`Connect all layers from approved import receipts: ${names.join(', ')}`);
  return Object.fromEntries(entries);
}

