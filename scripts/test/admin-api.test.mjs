import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { adminFetch, adminFetchResponse, parseRetryAfterMs } from "../lib/admin-api.mjs";

const ENV = { baseUrl: "http://127.0.0.1:8080", adminApiKey: "test-key" };

test("parseRetryAfterMs honors Retry-After seconds, HTTP-date, and retryAfterSeconds fallback", () => {
  assert.equal(parseRetryAfterMs(new Headers({ "Retry-After": "12" }), undefined), 12_250);
  assert.equal(parseRetryAfterMs(new Headers(), { retryAfterSeconds: 7 }), 7_250);
  assert.equal(parseRetryAfterMs(new Headers({ "Retry-After": "999" }), undefined), 65_000);
  assert.equal(parseRetryAfterMs(new Headers(), undefined), 2_000);

  const futureDate = new Date(Date.now() + 5_000).toUTCString();
  const parsedDateMs = parseRetryAfterMs(new Headers({ "Retry-After": futureDate }), undefined);
  assert.ok(parsedDateMs >= 3_000 && parsedDateMs <= 6_500, `unexpected parsedDateMs=${parsedDateMs}`);
});

test("adminFetchResponse retries HTTP 429 honoring Retry-After and succeeds", async () => {
  const sleeps = [];
  let calls = 0;
  const fetchFn = async () => {
    calls++;
    if (calls === 1) {
      return new Response(JSON.stringify({ code: "rate_limit_exceeded", retryAfterSeconds: 3 }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "3" },
      });
    }
    return new Response(JSON.stringify({ success: true, featureCount: 5 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await adminFetch(
    ENV,
    { method: "POST", apiPath: "/api/v1/admin/import/upload", body: { table: "demo" } },
    { fetchFn, sleepFn: async (ms) => sleeps.push(ms) },
  );

  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [3_250]);
  assert.equal(result.featureCount, 5);
});

test("adminFetchResponse fails after exhausting 429 retries and does not retry non-429 errors", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      adminFetchResponse(
        ENV,
        { method: "POST", apiPath: "/api/v1/admin/import/upload" },
        {
          maxRetries: 2,
          sleepFn: async () => {},
          fetchFn: async () => {
            calls++;
            return new Response(JSON.stringify({ code: "rate_limit_exceeded", retryAfterSeconds: 1 }), { status: 429 });
          },
        },
      ),
    /HTTP 429/,
  );
  assert.equal(calls, 3);

  let nonRetryCalls = 0;
  await assert.rejects(
    () =>
      adminFetchResponse(
        ENV,
        { method: "POST", apiPath: "/api/v1/admin/import/upload" },
        {
          sleepFn: async () => {},
          fetchFn: async () => {
            nonRetryCalls++;
            return new Response("bad request", { status: 400 });
          },
        },
      ),
    /HTTP 400/,
  );
  assert.equal(nonRetryCalls, 1);
});

test("adminFetchResponse resends multipart FormData cleanly across real HTTP 429 retry", async () => {
  const receivedBodies = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      receivedBodies.push(Buffer.concat(chunks).toString("utf8"));
      if (receivedBodies.length === 1) {
        res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "0" });
        res.end(JSON.stringify({ code: "rate_limit_exceeded", retryAfterSeconds: 0 }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ featureCount: 1 }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const form = new FormData();
    form.set("TableName", "retry_test_table");
    form.set("file", new Blob([JSON.stringify({ type: "FeatureCollection", features: [] })], { type: "application/geo+json" }), "fixture.geojson");

    const result = await adminFetch(
      { baseUrl: `http://127.0.0.1:${port}`, adminApiKey: "secret" },
      { method: "POST", apiPath: "/api/v1/admin/import/upload", body: form },
      { sleepFn: async () => {} },
    );

    assert.equal(result.featureCount, 1);
    assert.equal(receivedBodies.length, 2);
    assert.match(receivedBodies[1], /retry_test_table/);
    assert.match(receivedBodies[1], /FeatureCollection/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
