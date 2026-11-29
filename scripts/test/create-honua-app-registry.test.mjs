import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_NPM_REGISTRY,
  matchesRegistryPackageUrl,
  registryReceipt,
  resolveNpmRegistryPrefix,
  resolveSdkVersion,
} from "../browser-verification/registry.mjs";
import { REPO_ROOT } from "../browser-verification/harness.mjs";

const SAMPLE_INTEGRITY = "sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

test("resolveSdkVersion reads the repo root pin and respects HONUA_SDK_JS_VERSION", async () => {
  const fromRoot = await resolveSdkVersion({ repoRoot: REPO_ROOT, env: {} });
  assert.match(fromRoot, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

  assert.equal(
    await resolveSdkVersion({ repoRoot: REPO_ROOT, env: { HONUA_SDK_JS_VERSION: "^0.5.2" } }),
    "0.5.2",
  );
  assert.equal(
    await resolveSdkVersion({ repoRoot: REPO_ROOT, env: { HONUA_SDK_JS_VERSION: "~0.5.2-rc.1" } }),
    "0.5.2-rc.1",
  );
  assert.equal(
    await resolveSdkVersion({ repoRoot: REPO_ROOT, env: { HONUA_SDK_JS_VERSION: "   " } }),
    fromRoot,
  );
});

test("resolveSdkVersion strips range prefixes from dependencies and rejects non-exact versions", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "honua-sdk-pin-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await writeFile(path.join(dir, "package.json"), JSON.stringify({ dependencies: { "@honua/sdk-js": "^0.5.2" } }));
  assert.equal(await resolveSdkVersion({ repoRoot: dir, env: {} }), "0.5.2");

  await writeFile(path.join(dir, "package.json"), JSON.stringify({ dependencies: { "@honua/sdk-js": "latest" } }));
  await assert.rejects(resolveSdkVersion({ repoRoot: dir, env: {} }), /Expected exact @honua\/sdk-js version/);
  await assert.rejects(
    resolveSdkVersion({ repoRoot: dir, env: { HONUA_SDK_JS_VERSION: ">=0.5.0" } }),
    /Expected exact @honua\/sdk-js version/,
  );
});

test("resolveNpmRegistryPrefix normalizes configured registries and strips credentials", () => {
  assert.equal(resolveNpmRegistryPrefix({}), DEFAULT_NPM_REGISTRY);
  assert.equal(
    resolveNpmRegistryPrefix({ npm_config_registry: "http://127.0.0.1:41234/npm" }),
    "http://127.0.0.1:41234/npm/",
  );
  assert.equal(
    resolveNpmRegistryPrefix({ NPM_CONFIG_REGISTRY: "https://user:secret@mirror.example/npm?foo=1#bar" }),
    "https://mirror.example/npm/",
  );
  assert.equal(
    resolveNpmRegistryPrefix({
      npm_config_registry: "http://127.0.0.1:41234/npm/",
      NPM_CONFIG_REGISTRY: "https://mirror.example/npm/",
    }),
    "http://127.0.0.1:41234/npm/",
  );
  assert.throws(() => resolveNpmRegistryPrefix({ npm_config_registry: "file:///tmp/registry" }), /must use http\(s\)/);
  assert.throws(
    () => resolveNpmRegistryPrefix({ npm_config_registry: "not a url secret-token" }),
    (error) => /not a valid URL/.test(error.message) && !error.message.includes("secret-token"),
  );
});

test("registryReceipt enforces configured registry prefix and sha512 integrity", () => {
  const guardEnv = { npm_config_registry: "http://127.0.0.1:41234/npm" };
  const lockWithGuard = {
    packages: {
      "node_modules/@honua/sdk-js": {
        version: "0.5.2",
        resolved: "http://127.0.0.1:41234/npm/@honua/sdk-js/-/sdk-js-0.5.2.tgz",
        integrity: SAMPLE_INTEGRITY,
      },
      "node_modules/create-honua-app": {
        version: "0.2.6",
        resolved: "https://registry.npmjs.org/create-honua-app/-/create-honua-app-0.2.6.tgz",
        integrity: SAMPLE_INTEGRITY,
      },
    },
  };

  assert.equal(registryReceipt(lockWithGuard, "@honua/sdk-js", guardEnv).version, "0.5.2");
  assert.equal(registryReceipt(lockWithGuard, "create-honua-app", guardEnv).version, "0.2.6");
  assert.equal(matchesRegistryPackageUrl(lockWithGuard.packages["node_modules/@honua/sdk-js"].resolved, "@honua/sdk-js", guardEnv), true);
  assert.equal(matchesRegistryPackageUrl(lockWithGuard.packages["node_modules/create-honua-app"].resolved, "create-honua-app", guardEnv), true);
  assert.equal(
    matchesRegistryPackageUrl("https://registry.npmjs.org/@honua/sdk-js/-/../../other/evil.tgz", "@honua/sdk-js", {}),
    false,
  );

  assert.throws(() => registryReceipt(lockWithGuard, "@honua/sdk-js", {}), /did not resolve from the configured npm registry/);
  assert.throws(
    () => registryReceipt({
      packages: {
        "node_modules/@honua/sdk-js": {
          version: "0.5.2",
          resolved: "https://untrusted.example/@honua/sdk-js/-/sdk-js-0.5.2.tgz",
          integrity: SAMPLE_INTEGRITY,
        },
      },
    }, "@honua/sdk-js", guardEnv),
    /did not resolve from the configured npm registry/,
  );
  assert.throws(
    () => registryReceipt({
      packages: {
        "node_modules/@honua/sdk-js": {
          version: "0.5.2",
          resolved: "https://registry.npmjs.org/@honua/sdk-js/-/sdk-js-0.5.2.tgz",
          integrity: "sha1-weakhash",
        },
      },
    }, "@honua/sdk-js", {}),
    /sha512 integrity hash/,
  );
});
