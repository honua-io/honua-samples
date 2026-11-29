const DEFAULT_MAX_RATE_LIMIT_RETRIES = 3;
const DEFAULT_RETRY_AFTER_MS = 2_000;
const MAX_RETRY_AFTER_MS = 65_000;
const RETRY_AFTER_BUFFER_MS = 250;

export function serverEnv() {
  const baseUrl = (process.env.HONUA_BASE_URL ?? "").replace(/\/+$/, "");
  const adminApiKey = process.env.HONUA_ADMIN_API_KEY ?? "";
  if (!baseUrl) throw new Error("HONUA_BASE_URL is not set");
  if (!adminApiKey) throw new Error("HONUA_ADMIN_API_KEY is not set");
  return { baseUrl, adminApiKey };
}

// Read a response body once, keeping the raw text for error messages.
export async function readJsonResponse(response) {
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { text, json };
}

export function parseRetryAfterMs(headers, json) {
  const headerValue = headers?.get?.("retry-after")?.trim();
  if (headerValue) {
    const seconds = Number(headerValue);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return clampRetryDelayMs(seconds * 1_000);
    }
    const targetMs = Date.parse(headerValue);
    if (Number.isFinite(targetMs)) {
      return clampRetryDelayMs(targetMs - Date.now());
    }
  }
  const bodySeconds = Number(json?.retryAfterSeconds);
  if (Number.isFinite(bodySeconds) && bodySeconds >= 0) {
    return clampRetryDelayMs(bodySeconds * 1_000);
  }
  return DEFAULT_RETRY_AFTER_MS;
}

function clampRetryDelayMs(rawMs) {
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, Math.ceil(rawMs)) + RETRY_AFTER_BUFFER_MS);
}

function buildAdminRequest(body, requestHeaders, adminApiKey) {
  const headers = { ...requestHeaders, "X-API-Key": adminApiKey };
  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  return { headers, payload };
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function adminFetchResponse(env, request, options = {}) {
  const { method, apiPath, body, headers: requestHeaders } = request;
  const { fetchFn = fetch, sleepFn = defaultSleep, maxRetries = DEFAULT_MAX_RATE_LIMIT_RETRIES } = options;
  const { headers, payload } = buildAdminRequest(body, requestHeaders, env.adminApiKey);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetchFn(`${env.baseUrl}${apiPath}`, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(60_000),
    });
    const { text, json } = await readJsonResponse(response);
    if (response.status === 429 && attempt < maxRetries) {
      await sleepFn(parseRetryAfterMs(response.headers, json));
      continue;
    }
    if (!response.ok || json?.success === false) {
      throw new Error(`${method} ${apiPath} -> HTTP ${response.status}: ${text.slice(0, 500)}`);
    }
    return { json, headers: response.headers };
  }
}

export async function adminFetch(env, request, options = {}) {
  return (await adminFetchResponse(env, request, options)).json;
}
