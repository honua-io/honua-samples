import { CAMERA_TOURS, parseBootQueryParams } from "./config.js";
import { loadWaikikiBuildings } from "./buildings.js";
import { loadWaikikiLandscape } from "./landscape.js";
import { applySolarLighting } from "./lighting.js";
import { createCameraTourController } from "./camera-tour.js";
import { createHonuaClient } from "./honua-client.js";
import {
  byId,
  formatCoord,
  renderWaypointPills,
  setBootProgress,
  updateEndpointRow,
  updateSunUi,
  wireBuildingPicker,
  wireHudCollapse,
  wireSourcesDrawer,
} from "./hud.js";

function createBaseViewer() {
  const viewer = new Cesium.Viewer("cesiumContainer", {
    baseLayer: false,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    selectionIndicator: false,
    infoBox: false,
    navigationHelpButton: false,
    timeline: false,
    animation: false,
    fullscreenButton: false,
    vrButton: false,
    shadows: true,
    terrainShadows: Cesium.ShadowMode.ENABLED,
    requestRenderMode: false,
    contextOptions: { webgl: { antialias: true, preserveDrawingBuffer: true } },
  });

  viewer.scene.postProcessStages.fxaa.enabled = true;
  viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 2);
  viewer.scene.globe.depthTestAgainstTerrain = true;
  viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#0e2b3e");
  viewer.scene.globe.maximumScreenSpaceError = 2.0;
  viewer.scene.globe.tileCacheSize = 250;
  viewer.scene.globe.preloadAncestors = false;
  viewer.scene.globe.preloadSiblings = false;
  viewer.scene.screenSpaceCameraController.minimumZoomDistance = 12;
  viewer.scene.screenSpaceCameraController.maximumZoomDistance = 18000;
  viewer.shadowMap.size = 2048;
  viewer.shadowMap.softShadows = true;
  viewer.shadowMap.maximumDistance = 2800;

  viewer.imageryLayers.addImageryProvider(
    new Cesium.UrlTemplateImageryProvider({
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      maximumLevel: 19,
      credit: "Esri, Maxar, Earthstar Geographics, USDA, USGS, AeroGRID, IGN",
    }),
  );
  return viewer;
}

async function mountDefaultTerrain(viewer) {
  const badge = byId("terrainBadge");
  const desc = byId("terrainSourceDesc");
  try {
    viewer.terrainProvider = await Cesium.ArcGISTiledElevationTerrainProvider.fromUrl(
      "https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer",
    );
    if (badge) {
      badge.textContent = "LIVE";
      badge.className = "badge badge-ok";
    }
    if (desc) desc.textContent = "ArcGIS WorldElevation3D (Diamond Head & Koʻolau)";
  } catch {
    viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
    if (badge) {
      badge.textContent = "FLAT";
      badge.className = "badge badge-local";
    }
    if (desc) desc.textContent = "Ellipsoid fallback (terrain service unavailable)";
  }
}

async function applyProviderKeys(viewer, ionToken, googleKey) {
  const feedback = byId("keysFeedback");
  const notes = [];
  try {
    if (googleKey) {
      const url = `https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(googleKey)}`;
      viewer.scene.primitives.add(await Cesium.Cesium3DTileset.fromUrl(url));
      notes.push("Google Photorealistic 3D Tiles mounted.");
    }
    if (ionToken) {
      Cesium.Ion.defaultAccessToken = ionToken;
      viewer.terrainProvider = await Cesium.CesiumTerrainProvider.fromIonAssetId(1);
      notes.push("Cesium World Terrain active.");
    }
    if (feedback) feedback.textContent = notes.length ? notes.join(" ") : "No keys supplied — keeping open defaults.";
  } catch (err) {
    if (feedback) feedback.textContent = `Key error: ${err?.message || "unable to load tiles"}`;
  }
}

function wireTourAndSolarControls(tourCtrl, setHour) {
  byId("playPauseBtn").addEventListener("click", () => tourCtrl.togglePlay());
  for (const btn of document.querySelectorAll(".speed-btn")) {
    btn.addEventListener("click", () => {
      tourCtrl.setSpeed(Number(btn.dataset.speed) || 1);
      for (const el of document.querySelectorAll(".speed-btn")) el.classList.toggle("active", el === btn);
    });
  }
  byId("timeSlider").addEventListener("input", (event) => setHour(Number(event.target.value)));
  for (const btn of document.querySelectorAll("#phasePresets button")) {
    btn.addEventListener("click", () => setHour(Number(btn.dataset.hour)));
  }
}

function wireLayerToggles(viewer, buildings, landscape, setHour) {
  byId("togBuildings").addEventListener("change", (e) => buildings.setVisible(e.target.checked));
  byId("togTrees").addEventListener("change", (e) => landscape.setTreesVisible(e.target.checked));
  byId("togWater").addEventListener("change", (e) => landscape.setWaterVisible(e.target.checked));
  byId("togShadows").addEventListener("change", (e) => {
    viewer.shadows = e.target.checked;
    buildings.setShadows(e.target.checked);
  });
  byId("togLights").addEventListener("change", (e) => {
    landscape.setLightsEnabled(e.target.checked);
    setHour(Number(byId("timeSlider").value));
  });
}

function wireHonuaForm(viewer, honuaClient, params) {
  const statusDot = byId("honuaStatusDot");
  const urlInput = byId("honuaUrlInput");
  const sceneInput = byId("sceneIdInput");
  const dsInput = byId("datasetIdInput");
  urlInput.value = params.honuaUrl;
  sceneInput.value = params.sceneId;
  dsInput.value = params.datasetId;

  const probeHonua = async () => {
    const baseUrl = urlInput.value.trim();
    if (!baseUrl) return;
    statusDot.dataset.state = "partial";
    const { connectedCount } = await honuaClient.connectHonua({
      baseUrl,
      sceneId: sceneInput.value.trim() || "honolulu-waikiki",
      datasetId: dsInput.value.trim() || "oahu-dem",
    });
    statusDot.dataset.state = connectedCount === 4 ? "honua" : connectedCount > 0 ? "partial" : "error";
  };

  byId("honuaConnectBtn").addEventListener("click", probeHonua);
  byId("honuaDisconnectBtn").addEventListener("click", async () => {
    urlInput.value = "";
    await honuaClient.disconnectHonua();
    statusDot.dataset.state = "open";
  });
  byId("applyKeysBtn").addEventListener("click", () => {
    applyProviderKeys(viewer, byId("ionTokenInput").value.trim(), byId("googleKeyInput").value.trim());
  });
  if (params.honuaUrl) probeHonua();
}

function wireKeyboardShortcuts(tourCtrl, toggleCinema) {
  window.addEventListener("keydown", (event) => {
    if (event.target?.tagName === "INPUT" || event.target?.tagName === "TEXTAREA") return;
    if (event.code === "Space") {
      event.preventDefault();
      tourCtrl.togglePlay();
    } else if (event.key.toLowerCase() === "h") {
      toggleCinema();
    } else if (event.key.toLowerCase() === "r") {
      tourCtrl.startTour("overview");
    } else if (/^[1-6]$/.test(event.key)) {
      const target = CAMERA_TOURS[Number(event.key) - 1];
      if (target) tourCtrl.startTour(target.id);
    }
  });
}

function startTelemetryLoop(viewer, honuaClient) {
  let lastElevPoll = 0;
  window.setInterval(async () => {
    const carto = viewer.camera.positionCartographic;
    if (!carto) return;
    const lon = Cesium.Math.toDegrees(carto.longitude);
    const lat = Cesium.Math.toDegrees(carto.latitude);
    byId("telAlt").textContent = `${Math.max(0, carto.height).toFixed(0)} m`;
    byId("telCoords").textContent = `${formatCoord(lat, "N", "S")} · ${formatCoord(lon, "E", "W")}`;

    let ground = viewer.scene.globe.getHeight(carto);
    const now = Date.now();
    if (honuaClient.isConnected() && now - lastElevPoll > 2500) {
      lastElevPoll = now;
      const live = await honuaClient.queryElevationPoint(lon, lat);
      if (live !== null) ground = live;
    }
    if (typeof ground === "number" && Number.isFinite(ground)) {
      byId("telGround").textContent = `${Math.max(0, ground).toFixed(1)} m`;
    }
  }, 400);
}

function registerDebugHandle(viewer, buildings, controls) {
  window.__waikikiDemo = {
    buildingCount: buildings.count,
    setHour: controls.setHour,
    startTour: (id) => controls.tourCtrl.startTour(id),
    previewTour: (id) => controls.tourCtrl.previewTour(id),
    jumpToProgress: (u) => controls.tourCtrl.jumpToProgress(u),
    setDrawerOpen: controls.setDrawerOpen,
    setCinemaMode: controls.setCinema,
    areTilesLoaded: () => viewer.scene.globe.tilesLoaded,
    getLoadQueueLen: () =>
      (viewer.scene.globe._surface?._tileLoadQueueHigh?.length || 0) +
      (viewer.scene.globe._surface?._tileLoadQueueMedium?.length || 0),
    getCameraState: () => {
      const c = viewer.camera.positionCartographic;
      return {
        lon: Cesium.Math.toDegrees(c.longitude),
        lat: Cesium.Math.toDegrees(c.latitude),
        altM: c.height,
        headingDeg: Cesium.Math.toDegrees(viewer.camera.heading),
        pitchDeg: Cesium.Math.toDegrees(viewer.camera.pitch),
      };
    },
  };
}

async function boot() {
  const params = parseBootQueryParams();
  setBootProgress(18, "Initializing CesiumJS globe & solar atmosphere…");
  const viewer = createBaseViewer();

  const terrainPromise = mountDefaultTerrain(viewer);
  setBootProgress(42, "Loading 5,553 Waikīkī building footprints & facade shaders…");
  const [buildings, landscape] = await Promise.all([
    loadWaikikiBuildings(viewer),
    loadWaikikiLandscape(viewer),
    terrainPromise,
  ]);
  setBootProgress(82, "Tuning golden-hour shadows & coastal optics…");

  const honuaClient = createHonuaClient(viewer, updateEndpointRow);
  const setHour = (hour) => {
    applySolarLighting(viewer, hour, (state) => {
      buildings.setLighting(state);
      landscape.setLighting(state);
      updateSunUi(state);
    });
    for (const p of document.querySelectorAll("#phasePresets button")) {
      p.classList.toggle("active", Math.abs(Number(p.dataset.hour) - hour) < 0.4);
    }
  };
  setHour(params.hour);

  const tourCtrl = createCameraTourController(viewer, CAMERA_TOURS, {
    onTourChange(tour) {
      byId("capKicker").textContent = tour.kicker;
      byId("capTitle").textContent = tour.label;
      byId("walkHint").hidden = tour.mode !== "free";
      for (const el of document.querySelectorAll(".wp-btn")) el.classList.toggle("active", el.dataset.tourId === tour.id);
    },
    onPlayStateChange(isPlaying) {
      byId("iconPause").hidden = !isPlaying;
      byId("iconPlay").hidden = isPlaying;
      byId("playPauseBtn").setAttribute("aria-label", isPlaying ? "Pause cinematic tour" : "Play cinematic tour");
    },
  });

  renderWaypointPills(byId("waypointPills"), CAMERA_TOURS, (tourId) => tourCtrl.startTour(tourId));
  tourCtrl.startTour(params.tourId);

  const { setCinema, toggleCinema } = wireHudCollapse();
  const setDrawerOpen = wireSourcesDrawer();
  wireTourAndSolarControls(tourCtrl, setHour);
  wireLayerToggles(viewer, buildings, landscape, setHour);
  wireBuildingPicker(viewer, buildings);
  wireHonuaForm(viewer, honuaClient, params);
  wireKeyboardShortcuts(tourCtrl, toggleCinema);
  startTelemetryLoop(viewer, honuaClient);
  registerDebugHandle(viewer, buildings, { setHour, tourCtrl, setDrawerOpen, setCinema });

  setBootProgress(100, "Ready.");
  window.setTimeout(() => byId("bootOverlay")?.classList.add("done"), 450);
}

boot().catch((err) => {
  console.error("Failed to boot Honolulu 3D demo:", err);
  setBootProgress(100, `Boot error: ${err?.message || "WebGL initialization failed"}`);
});
