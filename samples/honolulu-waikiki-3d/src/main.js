import {
  CAMERA_TOURS,
  STYLE_LABELS,
  parseBootQueryParams,
} from "./config.js";
import { loadWaikikiBuildings } from "./buildings.js";
import { loadWaikikiLandscape } from "./landscape.js";
import { applySolarLighting } from "./lighting.js";
import { createCameraTourController } from "./camera-tour.js";
import { createHonuaClient } from "./honua-client.js";

function byId(id) {
  return document.getElementById(id);
}

function setBootProgress(percent, statusText) {
  const bar = byId("bootProgress");
  const status = byId("bootStatus");
  if (bar) bar.style.width = `${percent}%`;
  if (status && statusText) status.textContent = statusText;
}

function formatCoord(val, posLabel, negLabel) {
  return `${Math.abs(val).toFixed(4)}° ${val >= 0 ? posLabel : negLabel}`;
}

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
    contextOptions: {
      webgl: {
        antialias: true,
        preserveDrawingBuffer: true,
      },
    },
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

  // Soft golden-hour directional shadow map
  viewer.shadowMap.size = 2048;
  viewer.shadowMap.softShadows = true;
  viewer.shadowMap.maximumDistance = 2800;

  // Zero-key open satellite imagery (CORS *)
  const imageryProvider = new Cesium.UrlTemplateImageryProvider({
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    maximumLevel: 19,
    credit: "Esri, Maxar, Earthstar Geographics, USDA, USGS, AeroGRID, IGN",
  });
  viewer.imageryLayers.addImageryProvider(imageryProvider);

  return viewer;
}

async function mountDefaultTerrain(viewer) {
  const badge = byId("terrainBadge");
  const desc = byId("terrainSourceDesc");
  try {
    const provider = await Cesium.ArcGISTiledElevationTerrainProvider.fromUrl(
      "https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer",
    );
    viewer.terrainProvider = provider;
    if (badge) {
      badge.textContent = "LIVE";
      badge.className = "badge badge-ok";
    }
    if (desc) desc.textContent = "ArcGIS WorldElevation3D (Diamond Head & Koʻolau)";
    return true;
  } catch {
    viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
    if (badge) {
      badge.textContent = "FLAT";
      badge.className = "badge badge-local";
    }
    if (desc) desc.textContent = "Ellipsoid fallback (terrain service unavailable)";
    return false;
  }
}

function renderWaypointPills(container, tours, onSelect) {
  container.textContent = "";
  for (const tour of tours) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wp-btn";
    btn.dataset.tourId = tour.id;
    btn.textContent = tour.shortLabel;
    btn.title = tour.label;
    btn.addEventListener("click", () => onSelect(tour.id));
    container.appendChild(btn);
  }
}

function updateEndpointRow({ key, state, detail }) {
  const row = document.querySelector(`#honuaEndpoints li[data-key="${key}"]`);
  if (!row) return;
  const pill = row.querySelector(".ep-pill");
  const note = row.querySelector(".ep-detail");
  if (pill) {
    pill.dataset.state = state;
    pill.textContent = state === "ok" ? "LIVE" : state === "probing" ? "PROBING" : state.toUpperCase();
  }
  if (note) note.textContent = detail;
}

function updateSunUi(state) {
  const clock = byId("solarClock");
  const phase = byId("solarPhase");
  const slider = byId("timeSlider");
  const sunChip = byId("telSun");
  if (clock) clock.textContent = state.clockText;
  if (phase) phase.textContent = state.phaseLabel;
  if (slider && Math.abs(Number(slider.value) - state.hourHst) > 0.01) {
    slider.value = String(state.hourHst);
  }
  if (sunChip) {
    const elev = state.elevationDeg >= 0 ? `${state.elevationDeg.toFixed(0)}°` : `${state.elevationDeg.toFixed(0)}°`;
    sunChip.textContent = `${elev} · ${state.azimuthDeg.toFixed(0)}°`;
  }
}

async function applyProviderKeys(viewer, ionToken, googleKey) {
  const feedback = byId("keysFeedback");
  const notes = [];
  try {
    if (googleKey) {
      const tileset = await Cesium.Cesium3DTileset.fromUrl(
        `https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(googleKey)}`,
      );
      viewer.scene.primitives.add(tileset);
      notes.push("Google Photorealistic 3D Tiles mounted.");
    }
    if (ionToken) {
      Cesium.Ion.defaultAccessToken = ionToken;
      viewer.terrainProvider = await Cesium.CesiumTerrainProvider.fromIonAssetId(1);
      notes.push("Cesium World Terrain active.");
    }
    if (feedback) {
      feedback.textContent = notes.length > 0 ? notes.join(" ") : "No keys supplied — keeping open defaults.";
    }
  } catch (err) {
    if (feedback) {
      feedback.textContent = `Key error: ${err?.message || "unable to load tiles"}`;
    }
  }
}

function wireBuildingPicker(viewer, buildings) {
  const card = byId("landmarkCard");
  const closeBtn = byId("lmClose");
  closeBtn?.addEventListener("click", () => {
    card.hidden = true;
  });

  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  handler.setInputAction((movement) => {
    const picked = viewer.scene.pick(movement.position);
    const meta = buildings.getMetadata(picked);
    if (!meta) return;

    byId("lmDistrict").textContent = meta.type.toUpperCase();
    byId("lmName").textContent = meta.name;
    byId("lmHeight").textContent = `${meta.heightM.toFixed(1)} m`;
    byId("lmElev").textContent = `${meta.groundElevM.toFixed(1)} m`;
    byId("lmStyle").textContent = STYLE_LABELS[meta.style] || meta.style;
    byId("lmSource").textContent = meta.heightSource;
    card.hidden = false;
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
}

function wireHudCollapse() {
  const hideBtn = byId("hudCollapseBtn");
  const restoreBtn = byId("hudRestoreBtn");
  const toggle = (force) => {
    const active = typeof force === "boolean" ? force : !document.body.classList.contains("cinema-mode");
    document.body.classList.toggle("cinema-mode", active);
  };
  hideBtn?.addEventListener("click", () => toggle(true));
  restoreBtn?.addEventListener("click", () => toggle(false));
  return toggle;
}

function wireSourcesDrawer() {
  const btn = byId("sourcesToggle");
  const drawer = byId("sourcesDrawer");
  const close = byId("drawerClose");
  const setOpen = (open) => {
    drawer.classList.toggle("open", open);
    drawer.setAttribute("aria-hidden", String(!open));
    btn.setAttribute("aria-expanded", String(open));
  };
  btn?.addEventListener("click", () => setOpen(!drawer.classList.contains("open")));
  close?.addEventListener("click", () => setOpen(false));
  return setOpen;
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
  const statusDot = byId("honuaStatusDot");

  const setHour = (hour) => {
    applySolarLighting(viewer, hour, (state) => {
      buildings.setLighting(state);
      landscape.setLighting(state);
      updateSunUi(state);
    });
    const presets = document.querySelectorAll("#phasePresets button");
    for (const p of presets) {
      p.classList.toggle("active", Math.abs(Number(p.dataset.hour) - hour) < 0.4);
    }
  };

  setHour(params.hour);

  const tourCtrl = createCameraTourController(viewer, CAMERA_TOURS, {
    onTourChange(tour) {
      byId("capKicker").textContent = tour.kicker;
      byId("capTitle").textContent = tour.label;
      byId("walkHint").hidden = tour.mode !== "free";
      for (const el of document.querySelectorAll(".wp-btn")) {
        el.classList.toggle("active", el.dataset.tourId === tour.id);
      }
    },
    onPlayStateChange(isPlaying) {
      byId("iconPause").hidden = !isPlaying;
      byId("iconPlay").hidden = isPlaying;
      byId("playPauseBtn").setAttribute(
        "aria-label",
        isPlaying ? "Pause cinematic tour" : "Play cinematic tour",
      );
    },
  });

  renderWaypointPills(byId("waypointPills"), CAMERA_TOURS, (tourId) => {
    tourCtrl.selectTour(tourId, true);
  });
  tourCtrl.selectTour(params.tourId, true);

  // Controls wiring
  byId("playPauseBtn").addEventListener("click", () => tourCtrl.togglePlay());
  for (const btn of document.querySelectorAll(".speed-btn")) {
    btn.addEventListener("click", () => {
      const spd = Number(btn.dataset.speed) || 1;
      tourCtrl.setSpeed(spd);
      for (const el of document.querySelectorAll(".speed-btn")) {
        el.classList.toggle("active", el === btn);
      }
    });
  }

  byId("timeSlider").addEventListener("input", (event) => {
    setHour(Number(event.target.value));
  });
  for (const btn of document.querySelectorAll("#phasePresets button")) {
    btn.addEventListener("click", () => setHour(Number(btn.dataset.hour)));
  }

  const toggleCinema = wireHudCollapse();
  const setDrawerOpen = wireSourcesDrawer();
  wireBuildingPicker(viewer, buildings);

  // Layer toggles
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

  // Honua connection form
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
    if (connectedCount === 4) statusDot.dataset.state = "honua";
    else if (connectedCount > 0) statusDot.dataset.state = "partial";
    else statusDot.dataset.state = "error";
  };

  byId("honuaConnectBtn").addEventListener("click", probeHonua);
  byId("honuaDisconnectBtn").addEventListener("click", async () => {
    urlInput.value = "";
    await honuaClient.disconnectHonua();
    statusDot.dataset.state = "open";
  });

  byId("applyKeysBtn").addEventListener("click", () => {
    applyProviderKeys(
      viewer,
      byId("ionTokenInput").value.trim(),
      byId("googleKeyInput").value.trim(),
    );
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (event) => {
    if (event.target?.tagName === "INPUT" || event.target?.tagName === "TEXTAREA") return;
    if (event.code === "Space") {
      event.preventDefault();
      tourCtrl.togglePlay();
    } else if (event.key.toLowerCase() === "h") {
      toggleCinema();
    } else if (event.key.toLowerCase() === "r") {
      tourCtrl.selectTour("overview", true);
    } else if (/^[1-6]$/.test(event.key)) {
      const target = CAMERA_TOURS[Number(event.key) - 1];
      if (target) tourCtrl.selectTour(target.id, true);
    }
  });

  // Live telemetry readout (low overhead 2.5 Hz interval)
  let lastElevPoll = 0;
  window.setInterval(async () => {
    const carto = viewer.camera.positionCartographic;
    if (!carto) return;
    const lon = Cesium.Math.toDegrees(carto.longitude);
    const lat = Cesium.Math.toDegrees(carto.latitude);
    const alt = Math.max(0, carto.height);

    byId("telAlt").textContent = `${alt.toFixed(0)} m`;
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

  if (params.honuaUrl) {
    probeHonua();
  }

  // Expose minimal inspection hook for automated verification
  window.__waikikiDemo = {
    buildingCount: buildings.count,
    setHour,
    selectTour: (id, play = false) => tourCtrl.selectTour(id, play),
    jumpToProgress: (u) => tourCtrl.jumpToProgress(u),
    setDrawerOpen,
    setCinemaMode: toggleCinema,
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

  setBootProgress(100, "Ready.");
  window.setTimeout(() => byId("bootOverlay")?.classList.add("done"), 450);
}

boot().catch((err) => {
  console.error("Failed to boot Honolulu 3D demo:", err);
  setBootProgress(100, `Boot error: ${err?.message || "WebGL initialization failed"}`);
});
