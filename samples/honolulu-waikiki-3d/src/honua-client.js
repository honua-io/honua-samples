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

export function createHonuaClient(viewer, onStatusChange) {
  let activeBaseUrl = "";
  let activeDatasetId = "";
  let activeTileset = null;
  let defaultTerrainProvider = null;

  function setStatus(key, state, detail) {
    onStatusChange?.({ key, state, detail });
  }

  async function disconnectHonua() {
    activeBaseUrl = "";
    activeDatasetId = "";
    if (activeTileset) {
      viewer.scene.primitives.remove(activeTileset);
      activeTileset = null;
    }
    if (defaultTerrainProvider) {
      viewer.terrainProvider = defaultTerrainProvider;
    }
    for (const key of ["tiles3d", "quantizedMesh", "elevation", "geovolumes"]) {
      setStatus(key, "idle", "Using open defaults");
    }
  }

  async function connectHonua({ baseUrl, sceneId, datasetId }) {
    const cleanBase = baseUrl.trim().replace(/\/+$/, "");
    if (!cleanBase) {
      await disconnectHonua();
      return { connectedCount: 0 };
    }

    if (!defaultTerrainProvider) {
      defaultTerrainProvider = viewer.terrainProvider;
    }
    activeBaseUrl = cleanBase;
    activeDatasetId = datasetId;

    for (const key of ["tiles3d", "quantizedMesh", "elevation", "geovolumes"]) {
      setStatus(key, "probing", "Probing endpoint…");
    }

    const encScene = encodeURIComponent(sceneId);
    const encDataset = encodeURIComponent(datasetId);
    let connectedCount = 0;

    // 1. Honua Hosted 3D Tiles (/scenes/{sceneId}/tileset.json)
    try {
      const tilesetUrl = `${cleanBase}/scenes/${encScene}/tileset.json`;
      const probe = await fetchJsonWithTimeout(tilesetUrl);
      if (probe.ok && probe.json?.asset) {
        if (activeTileset) viewer.scene.primitives.remove(activeTileset);
        activeTileset = await Cesium.Cesium3DTileset.fromUrl(tilesetUrl);
        viewer.scene.primitives.add(activeTileset);
        connectedCount += 1;
        setStatus("tiles3d", "ok", `Mounted tileset v${probe.json.asset.version || "1.0"}`);
      } else {
        setStatus("tiles3d", "unavailable", `HTTP ${probe.status} (check sceneId or /api/scenes)`);
      }
    } catch (err) {
      setStatus("tiles3d", "error", err.name === "AbortError" ? "Timed out" : "Unreachable / CORS");
    }

    // 2. Honua Quantized-Mesh Terrain (/terrain/{datasetId}/layer.json)
    try {
      const terrainBase = `${cleanBase}/terrain/${encDataset}`;
      const probe = await fetchJsonWithTimeout(`${terrainBase}/layer.json`);
      if (probe.ok && probe.json?.tiles) {
        const qmProvider = await Cesium.CesiumTerrainProvider.fromUrl(terrainBase, {
          requestVertexNormals: true,
        });
        viewer.terrainProvider = qmProvider;
        connectedCount += 1;
        setStatus("quantizedMesh", "ok", `Serving ${probe.json.format || "quantized-mesh-1.0"}`);
      } else {
        setStatus("quantizedMesh", "unavailable", `HTTP ${probe.status} (keep open terrain)`);
      }
    } catch (err) {
      setStatus("quantizedMesh", "error", err.name === "AbortError" ? "Timed out" : "Unreachable / CORS");
    }

    // 3. Honua Elevation (/elevation/{datasetId}/value)
    try {
      const elevUrl = `${cleanBase}/elevation/${encDataset}/value?x=-157.8265&y=21.2755&srid=4326`;
      const probe = await fetchJsonWithTimeout(elevUrl);
      if (probe.ok && probe.json && "elevation" in probe.json) {
        connectedCount += 1;
        const val = probe.json.noData ? "noData" : `${Number(probe.json.elevation).toFixed(1)} m`;
        setStatus("elevation", "ok", `Live query active (Waikīkī = ${val})`);
      } else {
        setStatus("elevation", "unavailable", `HTTP ${probe.status}`);
      }
    } catch (err) {
      setStatus("elevation", "error", err.name === "AbortError" ? "Timed out" : "Unreachable / CORS");
    }

    // 4. Honua OGC API - 3D GeoVolumes (Experimental / Draft)
    try {
      const gvUrl = `${cleanBase}/ogc/geovolumes/collections`;
      const probe = await fetchJsonWithTimeout(gvUrl);
      if (probe.ok && Array.isArray(probe.json?.collections)) {
        connectedCount += 1;
        setStatus("geovolumes", "ok", `${probe.json.collections.length} draft collection(s) discovered`);
      } else {
        setStatus("geovolumes", "unavailable", `HTTP ${probe.status} (experimental flag may be off)`);
      }
    } catch (err) {
      setStatus("geovolumes", "error", err.name === "AbortError" ? "Timed out" : "Unreachable / CORS");
    }

    return { connectedCount };
  }

  async function queryElevationPoint(lon, lat) {
    if (!activeBaseUrl || !activeDatasetId) return null;
    const url = `${activeBaseUrl}/elevation/${encodeURIComponent(activeDatasetId)}/value?x=${lon.toFixed(6)}&y=${lat.toFixed(6)}&srid=4326`;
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

  async function querySunShadow(lon, lat, isoUtc) {
    if (!activeBaseUrl || !activeDatasetId) return null;
    const url = `${activeBaseUrl}/elevation/${encodeURIComponent(activeDatasetId)}/sun-shadow`;
    try {
      const resp = await fetchJsonWithTimeout(
        url,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            observerLon: lon,
            observerLat: lat,
            observerHeight: 25,
            timestamp: isoUtc,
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

  return {
    connectHonua,
    disconnectHonua,
    queryElevationPoint,
    querySunShadow,
    isConnected: () => Boolean(activeBaseUrl),
  };
}
