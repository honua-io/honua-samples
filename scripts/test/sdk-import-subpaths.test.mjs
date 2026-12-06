import assert from "node:assert/strict";
import test from "node:test";

import { exportTarget, honuaSpecifiers, splitSpecifier, unresolvedImports } from "../check-sdk-import-subpaths.mjs";

test("splits a specifier into its package and export key", () => {
  assert.deepEqual(splitSpecifier("@honua/sdk-js"), { packageName: "@honua/sdk-js", exportKey: "." });
  assert.deepEqual(splitSpecifier("@honua/sdk-js/cloud-native"), { packageName: "@honua/sdk-js", exportKey: "./cloud-native" });
  assert.deepEqual(splitSpecifier("@honua/sdk-js/geoparquet/node"), { packageName: "@honua/sdk-js", exportKey: "./geoparquet/node" });
});

test("finds static, side-effect, type and dynamic imports of Honua packages only", () => {
  const text = [
    `import { a } from "@honua/sdk-js/runtime";`,
    `import type { B } from '@honua/sdk-js/geometry';`,
    `import "@honua/app-platform/web-components";`,
    `const c = await import("@honua/sdk-js/contract");`,
    `import maplibregl from "maplibre-gl";`,
    `export { d } from "@honua/sdk-js";`,
  ].join("\n");
  assert.deepEqual(honuaSpecifiers(text).sort(), [
    "@honua/app-platform/web-components",
    "@honua/sdk-js",
    "@honua/sdk-js/contract",
    "@honua/sdk-js/geometry",
    "@honua/sdk-js/runtime",
  ]);
});

test("reports imports the export map does not contain", () => {
  const exportMaps = new Map([["@honua/sdk-js", { ".": "./index.js", "./runtime": "./runtime.js" }]]);
  const imports = [
    { file: "a.mjs", specifier: "@honua/sdk-js/runtime" },
    { file: "b.mjs", specifier: "@honua/sdk-js/pmtiles" },
    { file: "c.mjs", specifier: "@honua/sdk-js" },
    { file: "d.mjs", specifier: "@honua/unknown" },
  ];
  assert.deepEqual(unresolvedImports(imports, exportMaps).map(({ file }) => file), ["b.mjs", "d.mjs"]);
});

test("resolves subpath patterns and treats null targets as blocked", () => {
  const exportsMap = { "./features/*": "./dist/features/*.js", "./features/internal/*": null, "./legacy": null };
  assert.equal(exportTarget(exportsMap, "./features/map"), "./dist/features/*.js");
  assert.equal(exportTarget(exportsMap, "./features/internal/x"), null);
  assert.equal(exportTarget(exportsMap, "./legacy"), null);
  assert.equal(exportTarget(exportsMap, "./other"), undefined);
  const imports = [{ file: "a.mjs", specifier: "@honua/sdk-js/features/map" }, { file: "b.mjs", specifier: "@honua/sdk-js/legacy" }];
  assert.deepEqual(unresolvedImports(imports, new Map([["@honua/sdk-js", exportsMap]])).map(({ file }) => file), ["b.mjs"]);
});
