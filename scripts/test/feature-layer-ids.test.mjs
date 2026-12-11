import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

// FeatureServer layer ids are per service: a service's first layer is 0. A
// demo service URL ending in any other index is a global id that a current
// server answers with 404, so samples name the service and read the index from
// the service's own layer list.
const GLOBAL_DEMO_LAYER_ID = /\bmaui-[a-z0-9-]+\/FeatureServer\/(?!0\b)\d+/gu;
const SCANNED = /\.(?:[cm]?js|ts|tsx|json|md|ya?ml|html)$/u;
const SNAPSHOTS = /^config\/[^/]+\.snapshot\.json$/u;
// Files that name a global id on purpose, to prove it is refused, and the
// explorer catalogue, which mirrors READMEs that are checked where they live.
const EXEMPT = new Set([
  "scripts/test/feature-layer-ids.test.mjs",
  "samples/county-parcel-viewer/fixture/service.test.mjs",
  "scripts/state-local/site/sdk-explorer/catalog.json",
]);

export function globalDemoLayerIds(text) {
  return [...text.matchAll(GLOBAL_DEMO_LAYER_ID)].map((match) => match[0]);
}

function trackedFiles() {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n")
    .filter((file) => SCANNED.test(file) && !SNAPSHOTS.test(file) && !EXEMPT.has(file) && !file.endsWith("package-lock.json"));
}

test("the guard flags a global demo layer id and accepts a service-local one", () => {
  assert.deepEqual(globalDemoLayerIds("https://demo.honua.io/rest/services/maui-parcels/FeatureServer/1/query"),
    ["maui-parcels/FeatureServer/1"]);
  assert.deepEqual(globalDemoLayerIds("PASS: maui-buildings/FeatureServer/13 returned"), ["maui-buildings/FeatureServer/13"]);
  assert.deepEqual(globalDemoLayerIds("/rest/services/maui-parcels/FeatureServer/0/query"), []);
  assert.deepEqual(globalDemoLayerIds("/rest/services/maui-parcels/FeatureServer?f=json"), []);
});

test("no tracked sample, workflow or doc addresses a demo layer by a global id", () => {
  const offenders = trackedFiles().flatMap((file) =>
    globalDemoLayerIds(readFileSync(file, "utf8")).map((match) => `${file}: ${match}`));
  assert.deepEqual(offenders, []);
});
