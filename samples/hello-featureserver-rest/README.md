# Query a public FeatureServer

Start application development with the [native application path](../../docs/native-applications.md):
authenticated gRPC and browser gRPC-Web, public PMTiles/GeoParquet/COG via CDN
range reads, and private signed files regenerated when their data changes.
The FeatureServer requests below demonstrate **compatibility** for existing clients.

Read three real Maui building features with plain `fetch()`. No account, API
key, database, import, or SDK is required.

## Run

You need Node.js 20+. The script reads two optional variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `HONUA_BASE_URL` | `https://demo.honua.io` | Honua server to query. |
| `HONUA_SAMPLE_SERVICE` | `maui-buildings` | An anonymous FeatureServer service on that server. The script reads its first layer, which needs at least one feature with geometry. |

Leave both unset to query the public demo, or export both to point the same
code at your own server, for example:

```bash
export HONUA_BASE_URL=http://localhost:8080
export HONUA_SAMPLE_SERVICE=your-feature-service
```

Then run:

```bash
node src/run.mjs
```

Expected result, with your service name, its first layer ID and up to three
features:

```text
PASS: .../FeatureServer/... returned 3 feature(s) with geometry
```

Against the public demo it prints
`PASS: maui-buildings/FeatureServer/<index> returned 3 feature(s) with geometry`,
where `<index>` is the layer's id within its own service, read from the
service's layer list (0 for a service's first layer).

## What the code does

1. Reads the service metadata and discovers its first layer ID.
2. Sends one FeatureServer query for up to three records.
3. Checks that real geometries came back.
