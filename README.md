# honua-samples

**Runnable samples as executable evidence.**

Build customer applications with **authenticated gRPC for live data and edits**,
and **PMTiles, GeoParquet and COG over CDN HTTP range reads for public and read-heavy
data**. Start with the [native application guide](docs/native-applications.md):
browser gRPC-Web setup, private signed files, regeneration and the current Maui
migration gaps.

The repository also retains OGC API and GeoServices REST samples as **compatibility**
examples for third-party tools and existing clients during coexistence. Their
passing results do not certify the native path. Active gallery samples use the
canonical capability vocabulary and run headless in CI against a real composed
[Honua Server](https://github.com/honua-io/honua-server). Active results feed the
[honua-evidence](https://github.com/honua-io/honua-evidence) capability matrix.

## Layout

```
samples/<sample-id>/
  sample.json      manifest: id, title, capability keys, SDKs used, edition required, protocols
  README.md        what it shows, how to run it locally
  src/             the sample itself (JS/TS, Python, .NET, or raw REST)
```

Rules:

- **Manifests are validated in CI** against the canonical capability key list published by honua-server — unknown keys fail the build.
- **Active samples run headless in CI** against the composed 2026.1 candidate with licensing disabled. Run results are published as evidence. Draft authoring and operator samples have the separate checks listed below.
- **Active gallery samples consume published packages** (npm/NuGet/PyPI). Draft extension examples may consume the exact public SDK source revision in `config/server-sdk.v1.json` until those contracts are published; the checkout stays under ignored `artifacts/`. Product source is not vendored into samples. Getting-started blocks do not use a shell HTTP client or a dev-edition grant. The separately tested local GP walkthrough documents its Development-only configuration.
- Samples that demonstrate GeoServices REST compatibility use the same endpoints that existing GeoServices clients use, unchanged.
- **Capabilities are never padded with zero-sample entries** in the coverage snapshot (below) — a capability with no covering sample is simply absent, so the honua-evidence matrix renders that honestly as a gap.

## Standalone and authoring samples

These draft samples have their own `Standalone samples` CI workflow. They do
not claim active-gallery or release certification coverage.

| Sample | Runnable behavior | CI validation |
| --- | --- | --- |
| [STAC operations](samples/stac-ops/README.md) | Independently hosted Blazor dashboard targeting a selected STAC server | Dashboard regression tests, published WebAssembly build, Chromium loading and source switching |
| [Local GP](samples/gp-local-dev/README.md) | Published Python SDK submits a metric buffer to the pinned local server | Real PostgreSQL/server execution with polygon bounds and area assertions |
| [Plugin endpoint](samples/plugin-endpoint/README.md) | Executes the public custom-endpoint contract | Compiles against the pinned SDK and validates the response |
| [GP process templates](samples/gp-process-templates/README.md) | Custom Python and .NET summary tools | Golden, invalid-input, missing-input and output-cap tests against the pinned harness |

## Manifest schema

Every `samples/<sample-id>/sample.json` is validated against
[`schemas/sample.v1.schema.json`](schemas/sample.v1.schema.json). Fields:

| Field | Type | Notes |
|---|---|---|
| `id` | string | Kebab-case; must match the containing directory name. |
| `title` | string | Short human-readable title. |
| `description` | string | One or two sentences. |
| `capabilities` | string[] | Dot-namespaced keys (e.g. `serve.feature-service`), min 1. Every key must exist in the canonical capability key list (see below). |
| `sdks` | string[] | `js` \| `python` \| `dotnet` \| `rest`, min 1. |
| `protocols` | string[] | Wire protocols exercised, min 1. |
| `edition` | string | `community` \| `pro` \| `enterprise`; defaults to `community`. The runner may skip a higher edition. 2026.1 does not grant an edition — see [Licensing](#licensing). |
| `entrypoint` | object | `{ "type": "node" \| "python" \| "dotnet" \| "script" \| "browser", "command": "..." }` -- how the headless runner executes the sample. For `browser`, `command` is the HTML file (relative to the sample dir) to serve and open, not a shell command -- see [Browser lane](#browser-lane). |
| `status` | string | `active` (executed by the gallery runner) or `draft` (excluded from that runner and its coverage snapshot). |

### Capability key list

Manifests are validated against the canonical capability key list published
with honua-server at `docs/gis/data/capability-keys.v1.json`
([honua-server#2893](https://github.com/honua-io/honua-server/issues/2893),
closed 2026-07-17). CI fetches the copy at the pinned candidate server commit
`532565bc7215d4b9ce9657bc110cbd0366076e31`, the same commit as the `nightly-aot-532565b` image
`docker/compose.yml` runs.

`scripts/validate-manifests.mjs` reads the `KEY_LIST_URL` environment
variable first; when it is set to an `http(s)` URL, that is fetched instead
of the offline fixture
[`schemas/fixtures/capability-keys.fixture.json`](schemas/fixtures/capability-keys.fixture.json).
The workflows set `KEY_LIST_URL` to the pinned server file. The same loader
(`scripts/lib/capability-keys.mjs`) backs `scripts/generate-samples-coverage.mjs`
below.

## Samples coverage snapshot

`scripts/generate-samples-coverage.mjs` joins every non-draft
`samples/<id>/sample.json` manifest with the latest
[`results/run-results.v1.json`](schemas/run-results.v1.schema.json) envelope
(written by `scripts/run-samples.mjs`) into
[`samples-coverage.v1.json`](schemas/samples-coverage.v1.schema.json): the
producer snapshot [honua-evidence](https://github.com/honua-io/honua-evidence)'s
capability matrix ingests, keyed by capability key → the sample(s) that
demonstrate it.

```json
{
  "schemaVersion": "samples-coverage.v1",
  "generatedAt": "2026-07-17T20:17:30.531Z",
  "capabilities": {
    "import.file": [
      {
        "id": "hello-featureserver-rest",
        "title": "Hello FeatureServer (plain REST)",
        "url": "https://samples.honua.io/hello-featureserver-rest",
        "sdks": ["rest"],
        "edition": "community",
        "lastRun": { "outcome": "pass", "serverVersion": "1.2.3", "at": "2026-07-17T05:12:47.127Z" }
      }
    ]
  }
}
```

Rules:

- **Only capability keys with ≥1 covering sample appear.** Nothing is padded
  with an empty array — a missing key means zero coverage, not a schema quirk.
- **`lastRun` is present only when the sample has actually been executed** —
  i.e. it's `status: "active"` and has a matching entry in the latest
  `run-results.v1.json`. Active samples that have not run yet omit it. Draft
  samples are excluded from the snapshot entirely.
- **Capability keys are validated the same way `validate-manifests.mjs` does**
  (`KEY_LIST_URL` env var, falling back to the pinned fixture) — this is
  defense in depth so a typo'd key can never reach the published snapshot,
  even on a run where `validate.yml` hasn't gated the manifest first (e.g. the
  nightly `run-samples` schedule). Unknown keys are dropped with a warning,
  not a hard failure, since `validate-manifests.mjs` is the authoritative gate
  for that.
- The generator self-checks its own output against
  [`schemas/samples-coverage.v1.schema.json`](schemas/samples-coverage.v1.schema.json)
  before writing it.

Published as a CI artifact (`samples-coverage`) by the `run-samples` workflow
on every trunk push, PR touching relevant paths, and nightly run — see
[`.github/workflows/run-samples.yml`](.github/workflows/run-samples.yml).
**Deferred:** honua-evidence dispatch/pull integration
([honua-io/honua-evidence#3](https://github.com/honua-io/honua-evidence/issues/3))
— that repo's ingest pipeline doesn't exist yet, so for now the artifact is
published here for honua-evidence to pull once its side lands.

### Generate it locally

```bash
node scripts/generate-samples-coverage.mjs
```

Reads `samples/*/sample.json` and `results/run-results.v1.json` by default,
writes `coverage/samples-coverage.v1.json` (gitignored, like `results/` — it's
a generated CI artifact, not a committed file). Override any of the three
with env vars for local testing without touching real files, e.g. against the
committed fabricated fixture:

```bash
RUN_RESULTS_PATH=schemas/fixtures/run-results.fixture.json \
OUT_PATH=/tmp/samples-coverage.v1.json \
node scripts/generate-samples-coverage.mjs
```

## Local dev

### Validate manifests

```bash
node scripts/validate-manifests.mjs
```

Exits non-zero with a per-file, per-error report on any schema violation,
directory-name/`id` mismatch, or unknown capability key. To see it catch a
deliberately broken manifest:

```bash
node scripts/validate-manifests.mjs schemas/fixtures/invalid-samples
```

### Run the headless sample runner locally

The runner (`scripts/run-samples.mjs`, built out for
[honua-samples#2](https://github.com/honua-io/honua-samples/issues/2)) composes
honua-server + PostGIS, waits for `/healthz/ready`, executes every `active`
sample's `entrypoint.command`, and writes
[`results/run-results.v1.json`](schemas/run-results.v1.schema.json).

You need, from a clone of this repository:

- Docker with Compose v2 (`docker compose`), and ports `8080` and `5432` free.
- Node.js 22+ with `npm` (`wms-getmap-check` needs 22; the `honua` CLI from
  `@honua/sdk-js` needs 20.19 or later).
- Port `3000` free as well: the browser lane serves its pages from
  `http://localhost:3000`, the one origin `docker/compose.yml` allows through
  CORS.
- Python 3 with `venv` (`ogc-features-python` runs `python src/run.py`). The
  activated environment below provides `python` and the Python SDK.
- The .NET 11 SDK: the state/local samples verify their JS, Python and .NET
  snippets against the published SDKs.
- Internet access: the `public-live` samples query `https://demo.honua.io`.
- Chromium for the [browser lane](#browser-lane). Playwright is locked in
  `package.json`; `--with-deps` also installs Chromium's system libraries
  (it uses `sudo` on Linux).

Install the browser lane and the published state/local SDKs once:

```bash
npm ci
npx playwright install --with-deps chromium
npm ci --prefix scripts/state-local/sdk
python3 -m venv artifacts/runner-python
. artifacts/runner-python/bin/activate
python -m pip install -r scripts/state-local/sdk/requirements.txt
dotnet restore scripts/state-local/sdk/StateLocal.csproj
```

Then, in the same shell (the environment stays activated), start the 2026.1
candidate, run every sample, and stop the stack. Licensing is disabled. The
admin password is passed to Compose and to the browser fixture harness:

```bash
export HONUA_SERVER_IMAGE="${HONUA_SERVER_IMAGE:-ghcr.io/honua-io/honua-server:nightly-aot-532565b@sha256:d56e88152d3ca17f963542a3ecc6b0b28c355f3173a734bc69a8396331c6c9a9}"
export HONUA_ADMIN_PASSWORD="${HONUA_ADMIN_PASSWORD:-quickstart-admin-password}"
export HONUA_ADMIN_API_KEY="$HONUA_ADMIN_PASSWORD"
docker compose -f docker/compose.yml up -d --wait
node scripts/run-samples.mjs
```

Stop the stack and remove its local data after inspecting the results:

```bash
docker compose -f docker/compose.yml down -v
```

`docker/compose.yml` defaults to that same candidate image and sets
`Licensing__Mode=Disabled`. It also sets the server's `PUBLIC_BASE_URL` to
`http://localhost:<HONUA_HTTP_PORT>` (unrelated to the runner's
`HONUA_PUBLIC_BASE_URL` below): without it the server, which does not trust
request `Host` headers, builds catalog and self links from the container's own
address. An exported `HONUA_SERVER_IMAGE` overrides the image (the block above keeps it).
The default image is a multi-arch index (amd64 and arm64), so Docker pulls the
native server on either host. The
floating `:trunk` tag is not the 2026.1 candidate. `HONUA_ADMIN_API_KEY`
must match the composed server's admin password; browser specs use it when
they create fixtures. PostGIS auto-starts via `docker/init-db.sql` (a vendored
copy of honua-server's own init script); the server's readiness probe is
`GET /healthz/ready`, which `--wait` and the runner both wait for. The server
image has no shell or HTTP client, so the Compose healthcheck runs the image's
compiled probe, `/app/honua-healthcheck --ready`, which passes only on a `200`.
An image older than honua-server 532565b may lack that probe and never turn healthy.

Additional optional environment variables: `HONUA_BASE_URL` (default `http://localhost:8080`),
`HONUA_READY_TIMEOUT_MS` (default `120000`), `HONUA_SAMPLE_MAX_ATTEMPTS`
(default `2`, see [Retry and flaky samples](#retry-and-flaky-samples)),
`HONUA_PUBLIC_BASE_URL` (default `https://demo.honua.io`) and `HONUA_BROWSER_STATIC_PORT` (see
[Browser lane](#browser-lane) below).

### Nightly public gallery health

[Latest health result](https://github.com/honua-io/honua-samples/actions/workflows/gallery-health.yml)
 · [Failure tracking issue](https://github.com/honua-io/honua-samples/issues?q=label%3Agallery-health)

`gallery-health.yml` runs daily at 08:37 UTC and on manual dispatch on existing
GitHub Actions runners. Each listed demo opens in a fresh signed-out context in
Chromium and Firefox at desktop and mobile widths. Checks require rendered
application features on maps, reject console/page errors and dead HTTP links,
and record first contentful paint. A loaded basemap alone cannot pass. PMTiles
decoding failures fail even when Chromium renders the same page successfully.

The gallery generator publishes `gallery-health.v1.json` from the same admitted
cards it renders. The source manifest `config/gallery-health.v1.json` follows
that inventory plus the website's deployed route cards and state/local
navigation, including embedded frames. Adding a card needs no workflow edit.
A missing or empty inventory fails visibly; other inventories still run.

Every run has a readable Actions summary and a 14-day artifact containing JSON,
Markdown and screenshots of failed pages. Failures open or update one issue
labelled `gallery-health`; a passing run updates and closes it. Runner failures
also update that issue. No maintainer needs to open CI logs to see the result.

This optional diagnostic runs from this repository's root with Node.js 22+,
`npm` and internet access to the public gallery and its linked services. It
runs independently of the local Compose stack and needs no admin credentials.
Install dependencies with `npm ci` and Playwright's locked Chromium and Firefox
with `npx playwright install --with-deps chromium firefox`; the latter installs
system libraries and uses `sudo` on Linux.

On Linux, install Xvfb and `xauth` (Debian/Ubuntu packages `xvfb` and `xauth`)
and run both commands under `xvfb-run`, as the gallery workflow does. This gives
Firefox a display for its WebGL checks. Other platforms can run each `node`
command directly using their installed browsers.

```sh
npm ci
npx playwright install --with-deps chromium firefox
xvfb-run -a node scripts/smoke-gallery-health-controls.mjs
xvfb-run -a node scripts/check-gallery-health.mjs
```

The first command starts its own local fixture server and writes results to
`.artifacts/gallery-health-controls/`. The second checks the deployed public
pages and writes `.artifacts/gallery-health/`; upstream availability can fail
that check. A passing PR controls run proves the injected failure checks, while
a scheduled or manually dispatched live run checks the published gallery.

The controls run on relevant PRs and deliberately introduce a blank map, console
error, dead link and broken inventory in both browsers and viewports. They verify
failures have screenshots, healthy pages pass and new cards are discovered.
`GALLERY_HEALTH_MANIFEST` and `GALLERY_HEALTH_OUTPUT` override input and output
paths for a local check. These page checks complement the demo API canary and
exact-head gallery tests; they do not qualify a native SDK data path.

## Browser lane

`entrypoint.type: "browser"` samples run headless in a real browser instead
of a Node/Python/.NET child process -- needed for anything that actually
exercises DOM/`fetch()` behavior rather than just calling an SDK from a
script. Every browser sample is proven by its own Playwright specs, and a
browser sample needs both of these to run:

1. `entrypoint.command`: the sample's static HTML page (relative to the
   sample dir, e.g. `src/index.html`), not a shell command.
2. `samples/<id>/verify/*.spec.mjs`: Playwright specs that serve the page,
   drive it against the composed server and assert on what it renders. The
   specs are the sample's **only** pass/fail signal; a browser sample without
   a `verify/` spec fails. Pages conventionally set
   `document.body.dataset.sampleStatus = "pass" | "fail"` for the specs to
   assert on.

`scripts/lib/browser-lane.mjs` runs each sample's specs through
`playwright.config.ts` (Chromium, no retries). Playwright is locked in
`package.json` (`PLAYWRIGHT_VERSION` in `scripts/lib/browser-lane.mjs` must
match), so install it with `npm ci && npx playwright install chromium`
first. Pages are served from `http://localhost:3000`
(`HONUA_BROWSER_STATIC_PORT`), the origin `docker/compose.yml`'s
`Cors:AllowedOrigins` allows, so that port must be free. Specs get
`HONUA_BASE_URL` (the composed server they seed fixtures into),
`HONUA_SAMPLE_TARGET_BASE_URL` (the server the manifest's `dataMode`
selects: `HONUA_PUBLIC_BASE_URL` for `public-live`) and
`HONUA_SAMPLE_DATA_MODE`. See
[docs/browser-verification](docs/browser-verification/README.md) for the
harness, the fixture and the evidence files.

Run it exactly like any other sample -- `node scripts/run-samples.mjs`
detects the `browser` entrypoint type automatically.

### Licensing

2026.1 ships with licensing disabled. `docker/compose.yml` sets
`Licensing__Mode=Disabled`. There is no license file, no edition step, and no
`Licensing__DevGrantEdition` grant. Do not point this stack at `:trunk`.

`scripts/run-samples.mjs --edition <community|pro|enterprise>` (default
`community`) only chooses which samples to execute. A sample whose manifest
`edition` is higher is recorded with `"outcome": "skipped"` and does not fail
the run. That flag is not a server license. CI does not install a dev grant.

### Retry and flaky samples

Every sample gets up to `HONUA_SAMPLE_MAX_ATTEMPTS` attempts (default `2`,
i.e. one retry) before being recorded as failed. Every attempt -- pass or
fail -- is recorded in the result envelope's `attempts[]`
(`schemas/run-results.v1.schema.json`); a sample that failed at least once
but ultimately passed is additionally flagged `"flaky": true` so it can be
told apart from a clean pass. `.github/workflows/run-samples.yml`'s nightly
run (`schedule:` trigger only) appends a "Flaky samples" table to the job
summary listing any sample that only passed on retry.

## Gallery

This is the exhaustive developer code catalog, not the product demo center.
Curated end-to-end evaluation stories live at
[honua.io/demos.html](https://honua.io/demos.html). The cross-repository
ownership and quality contract is documented in
[the documentation, demo, and samples architecture](https://github.com/honua-io/honua-site/blob/trunk/docs/demo-samples-architecture.md).
Repository-owned manifests declare a learning goal, level, estimated time, and
prerequisites so the catalog can lead with developer intent instead of only
internal capability metadata.

Published at [samples.honua.io](https://samples.honua.io) -- **the single canonical Honua
sample gallery** (decided on [honua-io/honua-samples#3](https://github.com/honua-io/honua-samples/issues/3)).
The gallery and SDK Explorer use `shared/design-system/tokens.css`, pinned to
the approved Honua design source identified in that file. Update that shared
file when advancing the design revision; both builds consume it directly.
Product pages default to light and share the `honua-theme` browser preference.
After building the gallery, `npm run test:gallery:themes` checks desktop/mobile
light and dark views, text contrast, route persistence, and unavailable storage.
The nightly sample workflow uploads the screenshots and contrast results as
`gallery-theme-journeys`. The marketing-side rollout is tracked in
[honua-site#402](https://github.com/honua-io/honua-site/issues/402).

Every deploy runs `node scripts/build-gallery.mjs`, which renders `site/` fresh
from **two inputs**:

1. **This repo's own samples** -- every `samples/<id>/sample.json` manifest,
   its `README.md`, and (when available) the matching entry in the latest
   `results/run-results.v1.json` for an honest run badge. A badge only ever
   says "runs green" when there's an actual passing run behind it, and links
   to the CI run that produced it; a `draft` sample says so, and an `active`
   sample with no recorded run shows no run badge at all.
2. **honua-sdk-js's versioned site-consumer handoff** -- the AUTHORITATIVE
   SDK projection since
   [honua-io/honua-samples#16](https://github.com/honua-io/honua-samples/issues/16),
   fetched at the locked producer revision from
   [`samples/dist/honua-site-consumer-handoff.v2.json`](https://raw.githubusercontent.com/honua-io/honua-sdk-js/fcecc81ac298316bace51502272e75609a10190a/samples/dist/honua-site-consumer-handoff.v2.json)
   together with its v4 consumer fixture, which content-binds the handoff by
   exact bytes + sha256. `scripts/lib/sdkjs-handoff.mjs` admits the pair
   through a fail-closed gate (schema/version compatibility, fixture digest
   binding, duplicate-stable-identity, referential-integrity, and
   evidence-freshness checks) before a single card renders: **tampered,
   stale, schema-incompatible, or locally reconstructed handoffs fail the
   gallery build** -- no hand-authored SDK inventory is ever substituted.
   Exactly one public card is rendered per stable sample identity (producer
   repository + catalog sample id); lifecycle notices, legacy routes,
   qualified-journey evidence, and explicit coverage gaps survive the merge
   as card/detail metadata, never as cloned cards. Nothing is vendored:
   every card links out to its GitHub source and docs in honua-sdk-js.
   [`samples/catalog.v2.json`](https://raw.githubusercontent.com/honua-io/honua-sdk-js/fcecc81ac298316bace51502272e75609a10190a/samples/catalog.v2.json)
   is still consumed, but only to enrich each admitted card with its
   materialized canonical `capabilityKeys`
   ([honua-io/honua-sdk-js#635](https://github.com/honua-io/honua-sdk-js/issues/635));
   its immutable identity fields must agree with the handoff or generation
   fails.

Pages downloads the latest successful trunk `run-samples.yml` artifact and builds
with `REQUIRE_RUN_RESULTS=1`. Missing or unreadable results stop publication.
Local builds may omit that flag to preview cards without run badges.

Both inputs are validated against the same canonical capability key list
`scripts/validate-manifests.mjs` uses (`scripts/lib/capability-keys.mjs`) --
an sdk-js card referencing an unrecognized key fails the gallery
build exactly like an own-sample manifest would.

**Evidence boundary (no double-count).** SDK-projected cards are
gallery-only: display, provenance, and evidence links. They are excluded
from `coverage/samples-coverage.v1.json` by
`scripts/generate-samples-coverage.mjs`, which stays reserved for samples
this repo executes in its own run-samples workflow -- sdk-js qualification
claims already reach honua-evidence through sdk-js's own
`config/sdk-coverage.v1.json`, and counting them here too would double-count
one qualified artifact as two receipts per capability.

### Resilience: upstream fetches degrade to committed snapshots

Resolution is additive and deterministic: next v2/v4 live pair, next v2/v4
snapshot, legacy v1/v3 live pair, then legacy v1/v3 snapshot. A next pair that
is present but invalid fails closed instead of silently downgrading. The
preferred byte-exact snapshots are
[`config/sdkjs-handoff.v2.snapshot.json`](config/sdkjs-handoff.v2.snapshot.json) +
[`config/sdkjs-handoff-fixture.v4.snapshot.json`](config/sdkjs-handoff-fixture.v4.snapshot.json),
with provenance in `config/sdkjs-handoff.v2.snapshot.meta.json`. The existing
v1/v3 snapshots remain unchanged as the final compatibility fallback. Never
hand-edit or reformat any pair: the fixture digest binding rejects local
mutation.
Likewise, if the live fetch of `catalog.v2.json` fails,
`scripts/lib/sdkjs-catalog.mjs` falls back to
[`config/sdkjs-catalog.snapshot.json`](config/sdkjs-catalog.snapshot.json).
When live fetches succeed, the snapshots are rewritten in place with the
fresh payloads -- run `node scripts/build-gallery.mjs` locally and commit the
refreshed files occasionally so the offline fallbacks don't drift far behind
honua-sdk-js's trunk (the handoff snapshot in particular carries
evidence-freshness windows and goes stale if left unrefreshed).

### Embeds: the actual running sample on the detail page

A detail page doesn't just describe an honua-sdk-js sample -- when a verified
build exists, it runs it live in an iframe (honua-io/honua-samples#11).
The bundles come from `vendor/sdk-producer/<revision>/`: a
`sample-bundles.v2.json` manifest and a content-addressed `sample-bundles.tar.gz`
(stored as ordered parts under 50 MiB) packed from the exact honua-sdk-js
revision that `scripts/lib/sdk-producer-lock.mjs` pins, with both digests
recorded in the lock. `scripts/lib/sample-bundles.mjs` reassembles and
digest-checks the archive, extracts it, and stages verified files under a
gitignored scratch root (`.sample-bundles-staging/`), never inside `site/`
directly, so `scripts/build-gallery.mjs`'s own `site/sdk/` cleanup can never
race the staged files.

**Integrity.** Every file the manifest declares is re-hashed (SHA-256) against
the bytes actually extracted from the tarball before anything is staged. Any
mismatch -- wrong hash, wrong size, a file the manifest declares but the
tarball doesn't contain -- throws immediately and stages nothing for that
sample; this is a hard failure, not a warning, and is what fails the `pages.yml`
staging step. A card only ever gets an `<iframe>` when this build actually
staged sha256-verified files for it; the provenance line under the embed
("Built from honua-sdk-js @`<commit>`, fixture mode") is read straight from
the manifest's `builtFrom`, never guessed.

**Honesty rules.** An sdk-js entry the manifest doesn't cover (or that didn't
verify this run) renders an explicit "No runnable build published yet" panel
-- never a broken or empty iframe. This repo's own headless/CLI samples (like
`hello-featureserver-rest`) get a distinct "Headless sample -- run it locally"
panel with the run command and a link to CI run receipts, never a fake embed
either.

**This repo's own browser samples.** A published sample whose
`entrypoint.type` is `browser` (for example `maplibre-featureserver-layer`)
runs in the same kind of iframe from `site/<id>/app/`.
`scripts/lib/own-sample-apps.mjs` reads the entrypoint's directory (`src/`)
from git at the gallery's source commit, not from the working tree, and
refuses uncommitted edits, symlinks and paths outside the sample. It writes
a SHA-256 for every staged file to `site/<id>/app.manifest.v1.json`. The
provenance line ("Built from honua-samples @`<commit>`, public-live mode
against demo.honua.io") comes from that manifest: the commit it was read at,
the manifest's `dataMode`, and the one non-library origin the staged source
references. If a published browser sample cannot be staged, its page shows
the no-bundle panel with the reason. In that case `build-gallery.mjs --check`
fails, and so does `npm run test:gallery:browser`. The browser smoke also
re-hashes every published file and waits for the sample to report
`data-sample-status="pass"` with rendered features. The only degraded
response it accepts is the documented PMTiles basemap probe.

**Fallback.** With `SDK_PRODUCER_ENFORCE_LOCK=1` (pages.yml and the
exact-head browser job in validate.yml), a missing or mismatched vendored asset
fails the step. Without the lock, local builds that cannot read the bundles
degrade to the committed manifest-only snapshot
[`config/sample-bundles.snapshot.json`](config/sample-bundles.snapshot.json):
every sdk-js card shows the no-bundle panel and the page footer says why.
Nothing ever serves a stale or unverified embed.

**Deploy-time overrides.** `pages.yml` also builds a few sdk-js examples from
the same pinned checkout. `SAMPLE_BUNDLES_LOCAL_OVERRIDE_IDS` names the ones
that replace a vendored bundle; today that is `maplibre-quickstart`, rebuilt
against the public demo's `maui-parcels` layer, its index read from the
service's layer list, when that endpoint answers at deploy time, and left as the vendored fixture build when it does
not.

### The gallery index: categories, filters, and the `?caps=` contract

The index groups sample cards by capability **category** (from the canonical
key list's `category` field, e.g. "Serve", "Editing", "AI"); a card appears
under every category at least one of its capabilities belongs to. Cards with
no canonical capability yet (a handful of honua-sdk-js's client-only/dev-tool
entries -- React/Node/web-components framework bindings, migration tooling,
etc., per that repo's crosswalk) are listed honestly under "Other", never
silently dropped.

Filtering is dependency-free client-side JS
(`scripts/gallery-assets/gallery-filter.js`, copied into `site/assets/` at
build time) across four facets: **capability**, **SDK**, **edition**, and
**source repo**. With JavaScript absent, every card stays visible -- filtering
is progressive enhancement, not a requirement to browse the gallery.

`?caps=key1,key2` deep-links pre-check the matching capability filters (OR
semantics: a card matching *any* listed key is shown) and interoperate with
[honua.io/capabilities.html](https://honua.io/capabilities.html)'s own
`?caps=` filter and share-link picker -- a link generated by that page, or by
[honua-migrate](https://github.com/honua-io/honua-migrate)'s
migration footprint scanner, lands here pre-filtered to the matching samples.

### Validate it locally

The build fetches honua-sdk-js's handoff and catalog, so it needs internet
access, and it reads the vendored sample-bundle archive for producer pin
`fcecc81ac298316bace51502272e75609a10190a`. `validate.yml` runs daily, and its
`producer evidence horizon` job (`node scripts/check-producer-evidence-horizon.mjs`)
checks the earliest `visualEvidence.expiresAt` across qualified journeys for
SDK samples published in the public portfolio
([honua-io/honua-samples#57](https://github.com/honua-io/honua-samples/issues/57)),
failing when that window is less than three days away (and passing when the
public portfolio publishes no SDK sample with a qualified journey).

```bash
python3 -m venv artifacts/catalog-python   # once: the display build reads the catalog with pyarrow
artifacts/catalog-python/bin/pip install -r scripts/state-local/approved/catalog-requirements.txt
node scripts/state-local/build-display-site.mjs # fetches verified snapshots and builds
                                                # the three state/local demo routes first
node scripts/build-gallery.mjs          # builds site/ (index + one page per sample/entry);
                                         # also fetches + integrity-verifies + stages sdk-js
                                         # sample bundles inline (see the Embeds section above)
node scripts/build-gallery.mjs --check  # same build, but exits non-zero on any
                                         # cross-repo/data problem (unknown
                                         # capability key, missing sourcePath, ...) --
                                         # this is what validate.yml's
                                         # gallery-build-check job runs on every PR
node scripts/lib/sample-bundles.mjs     # staging only, standalone (what pages.yml's
                                         # dedicated staging step runs) -- exits 1 on an
                                         # integrity mismatch, 0 (with a warning) on a
                                         # plain fetch failure
```

`site/*.html` and `site/{assets,sdk,<sample-id>}/` are build output
(gitignored, like `results/` and `coverage/`) -- only `site/CNAME` and
`site/.nojekyll` are committed.

## Status

Bootstrap. Coordination: [honua-server#2892](https://github.com/honua-io/honua-server/issues/2892).
Manifest schema + validation CI: [#1](https://github.com/honua-io/honua-samples/issues/1).
Headless runner: [#2](https://github.com/honua-io/honua-samples/issues/2) (browser lane,
runner edition filter, and retry/flaky handling all landed; licensing stays
disabled, see [Licensing](#licensing); still deferred: honua-evidence dispatch,
see below).
Samples coverage snapshot: [#5](https://github.com/honua-io/honua-samples/issues/5)
(producer snapshot published; honua-evidence-side dispatch/pull integration
deferred to [honua-evidence#3](https://github.com/honua-io/honua-evidence/issues/3)).
Gallery: [#3](https://github.com/honua-io/honua-samples/issues/3) (this PR; left
open until samples.honua.io is deployed and verified live with both inputs
rendering).
Gallery embeds: [#11](https://github.com/honua-io/honua-samples/issues/11)
(vendored, content-addressed producer bundles; see [Embeds](#embeds-the-actual-running-sample-on-the-detail-page)).

## License

Apache-2.0 — copy anything here into your own projects.
