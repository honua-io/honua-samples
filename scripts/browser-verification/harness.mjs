// Shared harness for the Playwright verifications of browser samples
// (samples/<id>/verify/*.spec.mjs, run by playwright.config.ts and by
// scripts/run-samples.mjs's browser lane). See docs/browser-verification/.
//
// Everything a spec needs that is not the sample itself lives here:
//   - the runner's environment (base URL + admin API key, never hard-coded),
//   - seeding the committed fixture into the composed server through the
//     same admin API a user would call (import -> publish -> protocols ->
//     access policy), so every oracle is computed from the fixture, not from
//     the server's answer,
//   - scaffolding create-honua-app from the published package at the
//     sample-pinned version and building it,
//   - starting/stopping the origin the browser loads the sample from,
//   - projecting fixture coordinates onto the rendered map and reading pixels.
//
// Waiting is always on a condition (an HTTP answer, a DOM state, a rendered
// pixel), never a fixed sleep.

import { adminFetch, serverEnv } from "../lib/admin-api.mjs";
import { publicLayerIndex } from "../lib/public-layer.mjs";
import { ensureConnection } from "../lib/sample-connection.mjs";
import { departments, ensureDepartments } from "../state-local/departments.mjs";
import { registryReceipt, resolveSdkVersion } from "./registry.mjs";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "..", "..");
export const FIXTURE_PATH = path.join(HERE, "fixtures", "honolulu-operations-areas.geojson");

/**
 * The browser origin every sample is served from. docker/compose.yml pins the
 * server's Cors:AllowedOrigins to exactly "http://localhost:3000", so a
 * cross-origin fetch from the page only succeeds from this origin.
 */
export const BROWSER_ORIGIN_PORT = Number(process.env.HONUA_BROWSER_STATIC_PORT ?? 3000);
export const BROWSER_ORIGIN = `http://localhost:${BROWSER_ORIGIN_PORT}`;

const CONVERGENCE_TIMEOUT_MS = 30_000;
const CONVERGENCE_POLL_MS = 500;

export { serverEnv } from "../lib/admin-api.mjs";


/**
 * Loads the committed fixture and derives everything a spec asserts on:
 * feature count, fixture ids, names, rings, and an interior point per polygon.
 */
export async function loadFixture() {
  const geojson = JSON.parse(await readFile(FIXTURE_PATH, "utf8"));
  const features = geojson.features.map((feature) => {
    const ring = feature.geometry.coordinates[0];
    const interior = bboxCenter(ring);
    if (!pointInRing(interior, ring)) {
      throw new Error(`fixture feature ${feature.properties.fixtureId} has no interior bbox centre; pick another oracle point`);
    }
    return {
      fixtureId: feature.properties.fixtureId,
      name: feature.properties.name,
      ring,
      interior,
    };
  });
  return { geojson, features, count: features.length };
}

/**
 * The fixture's GeoJSON properties as a published feature carries them. The
 * rc.2 server (honua-server 532565b) imports each property as its own column,
 * so the attributes are the properties. Older candidates kept them in one
 * `properties` field, returned as an object (2026-09) or as JSON text (2026-10);
 * accept those too so the oracle compares fixture values, not the encoding.
 */
export function importedProperties(attributes) {
  const value = attributes?.properties;
  if (typeof value === "string") return JSON.parse(value);
  if (value && typeof value === "object") return value;
  if (typeof attributes?.fixtureId === "string") return attributes;
  throw new Error(`feature has no imported fixture properties: ${JSON.stringify(attributes).slice(0, 200)}`);
}

function bboxCenter(ring) {
  const xs = ring.map(([x]) => x);
  const ys = ring.map(([, y]) => y);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** A lon/lat point outside every fixture polygon, used as the background control pixel. */
export function outsidePoint(fixture, view) {
  const candidate = [view.center[0] - 0.02, view.center[1] + 0.02];
  for (const feature of fixture.features) {
    if (pointInRing(candidate, feature.ring)) throw new Error("background control point falls inside a fixture polygon");
  }
  return candidate;
}


export function uploadFixture(options) {
  return importFixture(options);
}

export function replaceFixture(options) {
  return importFixture({ ...options, importFields: { LoadMode: 'Replace' } });
}

async function importFixture({ fixture, tableName, importFields = {} }) {
  const env = serverEnv();
  const form = new FormData();
  form.set("file", new Blob([JSON.stringify(fixture.geojson)], { type: "application/geo+json" }), "operations-areas.geojson");
  form.set("TableName", tableName);
  for (const [name, value] of Object.entries(importFields)) form.set(name, value);
  const upload = await adminFetch(env, { method: "POST", apiPath: "/api/v1/admin/import/upload", body: form });
  if (upload.featureCount !== fixture.count) {
    throw new Error(`import reported ${upload.featureCount} feature(s); the fixture has ${fixture.count}`);
  }

  return upload;
}

/**
 * Imports the fixture into a fresh table and publishes it as a FeatureServer
 * service. Unique names keep every spec independent of run order and of
 * whatever an earlier run left on the server.
 *
 * FeatureServer is always enabled (the harness proves convergence through its
 * query endpoint); `protocols` adds more service protocols by their server
 * identifiers, e.g. "OgcFeatures" or "OGC-API-Tiles".
 *
 * @param {{ prefix: string, allowAnonymous: boolean, protocols?: string[], fixture?: {geojson: object, count: number} }} opts
 */
export async function seedFeatureService({ prefix, allowAnonymous, protocols = [], fixture: suppliedFixture, description, department }) {
  const env = serverEnv();
  const fixture = suppliedFixture ?? await loadFixture();
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const serviceName = `${prefix}-${suffix}`;
  const tableName = `${prefix.replace(/-/g, "_")}_${suffix}`;
  const layerName = "operations-areas";

  const upload = await uploadFixture({ fixture, tableName });

  const connectionName = process.env.HONUA_SAMPLE_CONNECTION ?? "local";
  await ensureConnection(env, connectionName);
  const folderId = await departmentFolderId(env, department);
  const published = await adminFetch(env, { method: "POST", apiPath: `/api/v1/admin/connections/${connectionName}/layers`, body: {
    schema: upload.schema ?? "honua_data",
    table: upload.physicalTableName,
    layerName,
    ...(description ? { description } : {}),
    srid: 4326,
    serviceName,
    ...(folderId ? { folderId } : {}),
    enabled: true,
  } });
  if (published.data?.enabled !== true) {
    throw new Error(`layer publish did not confirm serving enablement: ${JSON.stringify(published).slice(0, 300)}`);
  }

  await adminFetch(env, { method: "PUT", apiPath: `/api/v1/admin/services/${serviceName}/protocols`, body: {
    enabledProtocols: ["FeatureServer", ...protocols.filter((protocol) => protocol !== "FeatureServer")],
  } });
  if (allowAnonymous) {
    await adminFetch(env, { method: "PUT", apiPath: `/api/v1/admin/services/${serviceName}/access-policy`, body: { allowAnonymous: true, allowAnonymousWrite: false } });
  }

  const servicePath = await publicServicePath(env, serviceName, folderId);
  const serviceUrl = `${env.baseUrl}/rest/services/${servicePath}/FeatureServer`;
  const headers = allowAnonymous ? undefined : { "X-API-Key": env.adminApiKey };
  const layerId = await waitForLayerIndex(serviceUrl, published.data, headers);
  const storageLayerId = published.data.storageLayerId ?? layerId;
  const layerUrl = `${serviceUrl}/${layerId}`;
  await waitForFeatureServer({ env, layerUrl, allowAnonymous, expectedCount: fixture.count });
  return { serviceName, servicePath, layerId, storageLayerId, layerName, serviceUrl, layerUrl, allowAnonymous, tableName };
}

/** Resolve a department folder the way the state-local recipe does: by its exact Console title. */
async function departmentFolderId(env, title) {
  if (title === undefined) return undefined;
  if (!departments.some((entry) => entry.title === title)) throw new Error(`unknown state-local department: ${title}`);
  await ensureDepartments(env);
  const folders = await adminFetch(env, { method: "GET", apiPath: "/api/v1/admin/folders" });
  const matches = folders?.data?.filter((folder) => !folder.deleted && folder.metadata?.title === title && folder.metadata?.id);
  if (matches?.length !== 1) throw new Error(`expected exactly one ${title} department folder, found ${matches?.length ?? 0}`);
  return matches[0].metadata.id;
}

/** A foldered service is public at `folder/service`, as the activated deployment receipt's layerUrl records. */
async function publicServicePath(env, serviceName, folderId) {
  if (folderId === undefined) return serviceName;
  const services = await adminFetch(env, { method: "GET", apiPath: `/api/v1/admin/services/?q=${encodeURIComponent(serviceName)}` });
  const service = services?.data?.items?.find((entry) => entry.serviceName === serviceName);
  if (service?.folderId !== folderId || !service.folderName || !service.publicName) {
    throw new Error(`service ${serviceName} has no public path in department folder ${folderId}`);
  }
  return `${encodeURIComponent(service.folderName)}/${encodeURIComponent(service.publicName)}`;
}

async function waitForLayerIndex(serviceUrl, layer, headers) {
  const deadline = Date.now() + CONVERGENCE_TIMEOUT_MS;
  for (;;) {
    try {
      return await publicLayerIndex(serviceUrl, layer, headers);
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(CONVERGENCE_POLL_MS);
    }
  }
}

/**
 * Publishing invalidates metadata asynchronously, so poll the real query
 * until it answers with the fixture. For a service that must refuse
 * anonymous callers, also prove the refusal before any spec relies on it.
 */
async function waitForFeatureServer({ env, layerUrl, allowAnonymous, expectedCount }) {
  const query = `${layerUrl}/query?where=1%3D1&outFields=*&returnGeometry=false&f=json`;
  const headers = allowAnonymous ? {} : { "X-API-Key": env.adminApiKey };
  const deadline = Date.now() + CONVERGENCE_TIMEOUT_MS;
  let last = "no response";
  for (;;) {
    const body = await fetch(query, { headers })
      .then((response) => response.json())
      .catch((error) => ({ error: { message: error.message } }));
    if (body.features?.length === expectedCount) break;
    last = JSON.stringify(body).slice(0, 300);
    if (Date.now() >= deadline) throw new Error(`${layerUrl} did not serve the fixture within ${CONVERGENCE_TIMEOUT_MS} ms: ${last}`);
    await delay(CONVERGENCE_POLL_MS);
  }
  if (!allowAnonymous) {
    const anonymous = await fetch(query).then((response) => response.json());
    if (!anonymous.error) throw new Error(`${layerUrl} answered an anonymous query; the refusal precondition does not hold`);
  }
}


/** Runs a command to completion; rejects with the output tail on failure. */
export function runCommand(command, args, { cwd, env = process.env, label = command } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const collect = (chunk) => {
      output = (output + chunk.toString()).slice(-20_000);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(`${label} exited ${code} in ${cwd}:\n${output.slice(-4_000)}`));
    });
  });
}

/**
 * Serves a built Vite app with `vite preview` on the browser origin port and
 * resolves once the origin answers.
 */
export async function startVitePreview({ appDir, outDir }) {
  const vite = path.join(appDir, "node_modules", ".bin", "vite");
  const child = spawn(
    vite,
    ["preview", "--port", String(BROWSER_ORIGIN_PORT), "--strictPort", "--host", "localhost", "--outDir", outDir],
    { cwd: appDir, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));

  const deadline = Date.now() + 60_000;
  for (;;) {
    const ready = await fetch(`${BROWSER_ORIGIN}/`).then((response) => response.ok).catch(() => false);
    if (ready) break;
    const code = await Promise.race([exited, delay(250).then(() => undefined)]);
    if (code !== undefined) throw new Error(`vite preview exited ${code} before serving:\n${output}`);
    if (Date.now() >= deadline) {
      process.kill(-child.pid, "SIGTERM");
      throw new Error(`vite preview did not answer on ${BROWSER_ORIGIN} within 60 s:\n${output}`);
    }
  }
  return {
    url: `${BROWSER_ORIGIN}/`,
    async close() {
      if (child.exitCode !== null) return;
      process.kill(-child.pid, "SIGTERM");
      await exited;
    },
  };
}


/**
 * Scaffolds a create-honua-app template from the PUBLISHED package at the
 * version the sample's package.json pins (installed with `npm ci`, so the
 * lockfile's registry integrity is enforced), installs the generated app from
 * the registry, typechecks it, and builds it once per endpoint.
 *
 * @param {{ sampleDir: string, templateId: string, builds: Record<string, string> }} opts
 *   builds: outDir suffix -> VITE_HONUA_ENDPOINT baked into that build.
 */
const VERIFICATION_BASEMAP_FILE = "honua-verification-basemap.json";

export async function prepareTemplateApp({ sampleDir, templateId, builds }) {
  const { scaffolder, scaffolderBin } = await installPinnedScaffolder(sampleDir);
  const { appDir, sdk, maplibre } = await scaffoldAndInstallApp({ sampleDir, scaffolderBin, templateId });
  await runCommand("npm", ["run", "typecheck"], { cwd: appDir, label: "npm run typecheck" });
  const outDirs = await buildTemplateVariants(appDir, builds);
  return {
    appDir,
    outDirs,
    receipt: { templateId, createHonuaApp: scaffolder, sdk, maplibre },
  };
}

async function installPinnedScaffolder(sampleDir) {
  const samplePackage = JSON.parse(await readFile(path.join(sampleDir, "package.json"), "utf8"));
  const pinned = samplePackage.devDependencies?.["create-honua-app"];
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(pinned ?? "")) {
    throw new Error(`samples/${path.basename(sampleDir)}/package.json must pin create-honua-app to an exact version, found ${pinned}`);
  }
  await runCommand("npm", ["ci", "--no-audit", "--no-fund", "--ignore-scripts"], { cwd: sampleDir, label: "npm ci" });
  const sampleLock = JSON.parse(await readFile(path.join(sampleDir, "package-lock.json"), "utf8"));
  const scaffolder = registryReceipt(sampleLock, "create-honua-app");
  if (scaffolder.version !== pinned) {
    throw new Error(`package-lock.json resolves create-honua-app ${scaffolder.version}, package.json pins ${pinned}`);
  }
  const scaffolderRoot = path.join(sampleDir, "node_modules", "create-honua-app");
  const scaffolderPackage = JSON.parse(await readFile(path.join(scaffolderRoot, "package.json"), "utf8"));
  if (scaffolderPackage.version !== pinned) {
    throw new Error(`installed create-honua-app is ${scaffolderPackage.version}, expected ${pinned}`);
  }
  return { scaffolder, scaffolderBin: path.join(scaffolderRoot, scaffolderPackage.bin["create-honua-app"]) };
}

async function scaffoldAndInstallApp({ sampleDir, scaffolderBin, templateId }) {
  const sdkVersion = await resolveSdkVersion({ repoRoot: REPO_ROOT });
  const appDir = path.join(sampleDir, "app");
  await rm(appDir, { recursive: true, force: true });
  await runCommand(
    process.execPath,
    [scaffolderBin, "app", "--template", templateId, "--sdk-version", sdkVersion],
    { cwd: sampleDir, label: `create-honua-app --template ${templateId}` },
  );
  const appPackage = JSON.parse(await readFile(path.join(appDir, "package.json"), "utf8"));
  const sdkPin = appPackage.dependencies?.["@honua/sdk-js"];
  if (sdkPin !== sdkVersion) {
    throw new Error(`generated app pinned @honua/sdk-js ${sdkPin}, expected ${sdkVersion}`);
  }
  await runCommand("npm", ["install", "--no-audit", "--no-fund"], { cwd: appDir, label: "npm install (generated app)" });
  const appLock = JSON.parse(await readFile(path.join(appDir, "package-lock.json"), "utf8"));
  const sdk = registryReceipt(appLock, "@honua/sdk-js");
  if (sdk.version !== sdkPin) {
    throw new Error(`generated app pins @honua/sdk-js ${sdkPin} but installed ${sdk.version}`);
  }
  return { appDir, sdk, maplibre: registryReceipt(appLock, "maplibre-gl") };
}

async function buildTemplateVariants(appDir, builds) {
  // Point the live lane at a self-hosted solid-background style so the pixel
  // oracle's control pixel is independent of third-party basemap tiles.
  const background = await readScaffoldBackground(appDir);
  await mkdir(path.join(appDir, "public"), { recursive: true });
  await writeFile(
    path.join(appDir, "public", VERIFICATION_BASEMAP_FILE),
    `${JSON.stringify({
      version: 8,
      name: "honua-samples verification basemap",
      sources: {},
      layers: [{ id: "background", type: "background", paint: { "background-color": background } }],
    })}\n`,
  );
  const outDirs = {};
  for (const [name, endpoint] of Object.entries(builds)) {
    const outDir = `dist-${name}`;
    const env = { ...process.env, VITE_HONUA_ENDPOINT: endpoint, VITE_HONUA_BASEMAP_STYLE: `./${VERIFICATION_BASEMAP_FILE}` };
    delete env.VITE_HONUA_PROTOCOL;
    await runCommand("npm", ["run", "build", "--", "--outDir", outDir, "--emptyOutDir"], {
      cwd: appDir,
      env,
      label: `npm run build (${name})`,
    });
    outDirs[name] = outDir;
  }
  return outDirs;
}

const BACKGROUND_COLOUR = /"background-color":\s*"(#[0-9a-fA-F]{6})"/;

/**
 * The scaffolded template's offline background colour. The verification basemap
 * repeats it so a live-lane style override and the pixel oracle name one colour.
 */
async function readScaffoldBackground(appDir) {
  for (const relative of ["src/main.ts", "src/App.tsx"]) {
    let source;
    try {
      source = await readFile(path.join(appDir, relative), "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    const background = BACKGROUND_COLOUR.exec(source);
    if (background) return background[1];
  }
  throw new Error(`could not read the template background colour from ${appDir}`);
}

/**
 * Reads the initial map view and the basemap background colour out of the
 * scaffolded source, so the pixel oracle follows the template bytes instead
 * of a copy of them.
 */
export async function readTemplateView(sourceFile) {
  const source = await readFile(sourceFile, "utf8");
  const view = /center:\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\][^}]*?zoom:\s*([\d.]+)/.exec(source);
  const background = BACKGROUND_COLOUR.exec(source);
  if (!view || !background) throw new Error(`could not read the initial view and background colour from ${sourceFile}`);
  return {
    center: [Number(view[1]), Number(view[2])],
    zoom: Number(view[3]),
    background: hexToRgb(background[1]),
  };
}


/**
 * Web Mercator projection of a lon/lat onto a MapLibre map of the given CSS
 * size showing `view` (MapLibre's world is 512 px wide at zoom 0).
 */
export function projectToMapPixel([lng, lat], view, size) {
  return mapPixel(toMercator([lng, lat]), toMercator(view.center), 512 * 2 ** view.zoom, size);
}

/** Sample fixture interiors at the camera framed by the starter's live data fit. */
export function fittedFixturePixels(fixture, size) {
  const padding = 32;
  const maximumZoom = 16;
  const corners = fixture.features.flatMap(({ ring }) => ring.map(toMercator));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const west = Math.min(...xs);
  const east = Math.max(...xs);
  const north = Math.min(...ys);
  const south = Math.max(...ys);
  const center = [(west + east) / 2, (north + south) / 2];
  const world = Math.min(
    512 * 2 ** maximumZoom,
    (size.width - 2 * padding) / (east - west),
    (size.height - 2 * padding) / (south - north),
  );
  const polygonPixels = fixture.features.map(({ interior }) => mapPixel(toMercator(interior), center, world, size));
  // Sample the padding to the left of the full fixture extent.
  const [left, middle] = mapPixel([west, center[1]], center, world, size);
  return { polygonPixels, controlPixel: [left - padding / 2, middle] };
}

function toMercator([lng, lat]) {
  const phi = (lat * Math.PI) / 180;
  return [(lng + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2];
}

function mapPixel([x, y], center, world, size) {
  return [
    Math.round(size.width / 2 + (x - center[0]) * world),
    Math.round(size.height / 2 + (y - center[1]) * world),
  ];
}

export async function settleMapCanvas(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#map canvas');
    return canvas && Math.abs(canvas.width / devicePixelRatio - canvas.clientWidth) < 1
      && Math.abs(canvas.height / devicePixelRatio - canvas.clientHeight) < 1;
  });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** Screenshots `locator` and returns the RGB value at each CSS-pixel point. */
export async function readPixels(page, locator, points) {
  const png = await locator.screenshot({ animations: "disabled" });
  return page.evaluate(
    async ({ b64, points }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      return points.map(([x, y]) => {
        const [r, g, b] = context.getImageData(x, y, 1, 1).data;
        return { r, g, b };
      });
    },
    { b64: png.toString("base64"), points },
  );
}

export function hexToRgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

export function colourDistance(a, b) {
  return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
