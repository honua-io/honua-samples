async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    const text = await resp.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: resp.ok, status: resp.status, json };
  } finally {
    window.clearTimeout(timer);
  }
}

function errorDetail(err) {
  return err?.name === "AbortError" ? "Timed out" : "Unreachable / CORS";
}

async function probeTiles3d(viewer, state, target) {
  const tilesetUrl = `${target.baseUrl}/scenes/${encodeURIComponent(target.sceneId)}/tileset.json`;
  try {
    const probe = await fetchJsonWithTimeout(tilesetUrl);
    if (!probe.ok || !probe.json?.asset) {
      state.setStatus("tiles3d", "unavailable", `HTTP ${probe.status} (check sceneId or /api/scenes)`);
      return false;
    }
    if (state.activeTileset) viewer.scene.primitives.remove(state.activeTileset);
    state.activeTileset = await Cesium.Cesium3DTileset.fromUrl(tilesetUrl);
    viewer.scene.primitives.add(state.activeTileset);
    state.setStatus("tiles3d", "ok", `Mounted tileset v${probe.json.asset.version || "1.0"}`);
    return true;
  } catch (err) {
    state.setStatus("tiles3d", "error", errorDetail(err));
    return false;
  }
}

async function probeQuantizedMesh(viewer, state, target) {
  const terrainBase = `${target.baseUrl}/terrain/${encodeURIComponent(target.datasetId)}`;
  try {
    const probe = await fetchJsonWithTimeout(`${terrainBase}/layer.json`);
    if (!probe.ok || !probe.json?.tiles) {
      state.setStatus("quantizedMesh", "unavailable", `HTTP ${probe.status} (keep open terrain)`);
      return false;
    }
    viewer.terrainProvider = await Cesium.CesiumTerrainProvider.fromUrl(terrainBase, { requestVertexNormals: true });
    state.setStatus("quantizedMesh", "ok", `Serving ${probe.json.format || "quantized-mesh-1.0"}`);
    return true;
  } catch (err) {
    state.setStatus("quantizedMesh", "error", errorDetail(err));
    return false;
  }
}

async function probeElevation(state, target) {
  const elevUrl = `${target.baseUrl}/elevation/${encodeURIComponent(target.datasetId)}/value?x=-157.8265&y=21.2755&srid=4326`;
  try {
    const probe = await fetchJsonWithTimeout(elevUrl);
    if (!probe.ok || !probe.json || !("elevation" in probe.json)) {
      state.setStatus("elevation", "unavailable", `HTTP ${probe.status}`);
      return false;
    }
    const val = probe.json.noData ? "noData" : `${Number(probe.json.elevation).toFixed(1)} m`;
    state.setStatus("elevation", "ok", `Live query active (Waikīkī = ${val})`);
    return true;
  } catch (err) {
    state.setStatus("elevation", "error", errorDetail(err));
    return false;
  }
}

async function probeGeoVolumes(state, target) {
  try {
    const probe = await fetchJsonWithTimeout(`${target.baseUrl}/ogc/geovolumes/collections`);
    if (!probe.ok || !Array.isArray(probe.json?.collections)) {
      state.setStatus("geovolumes", "unavailable", `HTTP ${probe.status} (experimental flag may be off)`);
      return false;
    }
    state.setStatus("geovolumes", "ok", `${probe.json.collections.length} draft collection(s) discovered`);
    return true;
  } catch (err) {
    state.setStatus("geovolumes", "error", errorDetail(err));
    return false;
  }
}

async function fetchElevationPoint(state, lon, lat) {
  if (!state.activeBaseUrl || !state.activeDatasetId) return null;
  const url = `${state.activeBaseUrl}/elevation/${encodeURIComponent(state.activeDatasetId)}/value?x=${lon.toFixed(6)}&y=${lat.toFixed(6)}&srid=4326`;
  try {
    const resp = await fetchJsonWithTimeout(url, {}, 2500);
    if (resp.ok && resp.json && !resp.json.noData && !resp.json.outOfBounds) {
      return Number(resp.json.elevation);
    }
  } catch {
    return null;
  }
  return null;
}

async function postSunShadow(state, request) {
  if (!state.activeBaseUrl || !state.activeDatasetId) return null;
  const url = `${state.activeBaseUrl}/elevation/${encodeURIComponent(state.activeDatasetId)}/sun-shadow`;
  try {
    const resp = await fetchJsonWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          observerLon: request.lon,
          observerLat: request.lat,
          observerHeight: 25,
          timestamp: request.isoUtc,
          maxShadowLengthMeters: 2500,
        }),
      },
      3000,
    );
    return resp.ok ? resp.json : null;
  } catch {
    return null;
  }
}

export function createHonuaClient(viewer, onStatusChange) {
  const state = {
    activeBaseUrl: "",
    activeDatasetId: "",
    activeTileset: null,
    defaultTerrainProvider: null,
    setStatus: (key, status, detail) => onStatusChange?.({ key, state: status, detail }),
  };

  async function disconnectHonua() {
    state.activeBaseUrl = "";
    state.activeDatasetId = "";
    if (state.activeTileset) {
      viewer.scene.primitives.remove(state.activeTileset);
      state.activeTileset = null;
    }
    if (state.defaultTerrainProvider) viewer.terrainProvider = state.defaultTerrainProvider;
    for (const key of ["tiles3d", "quantizedMesh", "elevation", "geovolumes"]) {
      state.setStatus(key, "idle", "Using open defaults");
    }
  }

  async function connectHonua({ baseUrl, sceneId, datasetId }) {
    const cleanBase = baseUrl.trim().replace(/\/+$/, "");
    if (!cleanBase) {
      await disconnectHonua();
      return { connectedCount: 0 };
    }
    if (!state.defaultTerrainProvider) state.defaultTerrainProvider = viewer.terrainProvider;
    state.activeBaseUrl = cleanBase;
    state.activeDatasetId = datasetId;
    for (const key of ["tiles3d", "quantizedMesh", "elevation", "geovolumes"]) {
      state.setStatus(key, "probing", "Probing endpoint…");
    }
    const target = { baseUrl: cleanBase, sceneId, datasetId };
    const results = await Promise.all([
      probeTiles3d(viewer, state, target),
      probeQuantizedMesh(viewer, state, target),
      probeElevation(state, target),
      probeGeoVolumes(state, target),
    ]);
    return { connectedCount: results.filter(Boolean).length };
  }

  return {
    connectHonua,
    disconnectHonua,
    queryElevationPoint: (lon, lat) => fetchElevationPoint(state, lon, lat),
    querySunShadow: (lon, lat, isoUtc) => postSunShadow(state, { lon, lat, isoUtc }),
    isConnected: () => Boolean(state.activeBaseUrl),
  };
}
