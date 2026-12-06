#!/usr/bin/env node
// Fails when a sample, or shared code a sample loads, imports an @honua/*
// subpath that the package's npm `latest` release does not export. Samples pin
// their SDK with a lockfile, so their own builds stay green after a release
// drops a subpath; this check fails when the code readers copy would not
// resolve on a fresh install.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_ROOTS = ["samples", "shared"];
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".jsx", ".html"]);
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "dist", "dist-fixture", "vendor"]);
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](@honua\/[^"']+)["']/g;

/** Split `@honua/name/sub/path` into the package and its export key (`.` or `./sub/path`). */
export function splitSpecifier(specifier) {
  const [scope, name, ...rest] = specifier.split("/");
  return { packageName: `${scope}/${name}`, exportKey: rest.length ? `./${rest.join("/")}` : "." };
}

/** Every `@honua/*` import specifier in a source text. */
export function honuaSpecifiers(text) {
  return [...new Set([...text.matchAll(SPECIFIER)].map((match) => match[1]))];
}

/** The export map's target for a key, matching `*` subpath patterns; null means the key is blocked. */
export function exportTarget(exportsMap, exportKey) {
  if (Object.hasOwn(exportsMap, exportKey)) return exportsMap[exportKey];
  const patterns = Object.keys(exportsMap)
    .filter((key) => key.includes("*"))
    .sort((left, right) => right.indexOf("*") - left.indexOf("*") || right.length - left.length);
  for (const pattern of patterns) {
    const [prefix, suffix] = pattern.split("*");
    if (exportKey.startsWith(prefix) && exportKey.endsWith(suffix) && exportKey.length >= pattern.length - 1) return exportsMap[pattern];
  }
  return undefined;
}

/** Imports the package's export map does not resolve. */
export function unresolvedImports(imports, exportMaps) {
  return imports.filter(({ specifier }) => {
    const { packageName, exportKey } = splitSpecifier(specifier);
    const exportsMap = exportMaps.get(packageName);
    return !exportsMap || exportTarget(exportsMap, exportKey) == null;
  });
}

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(full)));
    else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) files.push(full);
  }
  return files;
}

async function fileImports(file) {
  const specifiers = honuaSpecifiers(await readFile(file, "utf8"));
  return specifiers.map((specifier) => ({ file: path.relative(root, file), specifier }));
}

async function sampleImports() {
  const files = (await Promise.all(SOURCE_ROOTS.map((sourceRoot) => sourceFiles(path.join(root, sourceRoot))))).flat();
  return (await Promise.all(files.map(fileImports))).flat();
}

async function latestExportMap(packageName) {
  const response = await fetch(`https://registry.npmjs.org/${packageName}/latest`);
  if (!response.ok) throw new Error(`${packageName}: npm registry answered HTTP ${response.status}`);
  const manifest = await response.json();
  return { version: manifest.version, exportsMap: manifest.exports ?? { ".": manifest.main ?? "index.js" } };
}

async function main() {
  const imports = await sampleImports();
  const packageNames = [...new Set(imports.map(({ specifier }) => splitSpecifier(specifier).packageName))];
  const exportMaps = new Map();
  for (const packageName of packageNames) {
    const { version, exportsMap } = await latestExportMap(packageName);
    exportMaps.set(packageName, exportsMap);
    console.log(`${packageName}@${version}: ${Object.keys(exportsMap).length} export paths`);
  }
  const misses = unresolvedImports(imports, exportMaps);
  for (const { file, specifier } of misses) console.error(`${file}: ${specifier} is not exported by the latest release`);
  if (misses.length) process.exit(1);
  console.log(`${imports.length} @honua/* imports resolve against the latest releases.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
