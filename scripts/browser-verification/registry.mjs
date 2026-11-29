import { readFile } from "node:fs/promises";
import path from "node:path";

export const DEFAULT_NPM_REGISTRY = "https://registry.npmjs.org/";

const EXACT_SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA512_INTEGRITY = /^sha512-/;

/**
 * Resolves the configured npm registry origin and base path with a trailing
 * slash, stripping credentials, query strings, and fragments.
 */
export function resolveNpmRegistryPrefix(env = process.env) {
  const configured = env.npm_config_registry?.trim() || env.NPM_CONFIG_REGISTRY?.trim() || DEFAULT_NPM_REGISTRY;
  let url;
  try {
    url = new URL(configured);
  } catch {
    throw new Error("Configured npm registry is not a valid URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Configured npm registry must use http(s)");
  }
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;
  return url.toString();
}

/**
 * Registry prefixes accepted for lockfile receipts: the active configured
 * registry plus the public npm registry recorded in committed lockfiles and
 * pass-through proxy packuments.
 */
export function allowedNpmRegistryPrefixes(env = process.env) {
  const configured = resolveNpmRegistryPrefix(env);
  return configured === DEFAULT_NPM_REGISTRY ? [DEFAULT_NPM_REGISTRY] : [configured, DEFAULT_NPM_REGISTRY];
}

export function matchesRegistryPackageUrl(resolved, packageName, env = process.env) {
  if (typeof resolved !== "string") return false;
  let normalized;
  try {
    normalized = new URL(resolved).href;
  } catch {
    return false;
  }
  return allowedNpmRegistryPrefixes(env).some((prefix) => normalized.startsWith(`${prefix}${packageName}/-/`));
}

export function registryReceipt(lock, name, env = process.env) {
  const entry = lock.packages?.[`node_modules/${name}`];
  if (!entry) throw new Error(`${name} is not in the lockfile`);
  if (!matchesRegistryPackageUrl(entry.resolved, name, env) || !SHA512_INTEGRITY.test(entry.integrity ?? "")) {
    throw new Error(
      `${name} did not resolve from the configured npm registry with a sha512 integrity hash (resolved=${entry.resolved})`,
    );
  }
  return { name, version: entry.version, resolved: entry.resolved, integrity: entry.integrity };
}

/**
 * Resolves the exact `@honua/sdk-js` version to pass to `create-honua-app --sdk-version`,
 * preferring `HONUA_SDK_JS_VERSION` and falling back to root `package.json`.
 */
export async function resolveSdkVersion({ repoRoot, env = process.env }) {
  const raw = env.HONUA_SDK_JS_VERSION?.trim() || await readRootSdkPin(repoRoot);
  const version = String(raw ?? "").trim().replace(/^[~^]/, "");
  if (!EXACT_SEMVER.test(version)) {
    throw new Error(`Expected exact @honua/sdk-js version from HONUA_SDK_JS_VERSION or package.json, found ${raw}`);
  }
  return version;
}

async function readRootSdkPin(repoRoot) {
  const rootPackage = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8"));
  return rootPackage.dependencies?.["@honua/sdk-js"] ?? rootPackage.devDependencies?.["@honua/sdk-js"];
}
