import { STYLE_LABELS } from "./config.js";

export function byId(id) {
  return document.getElementById(id);
}

export function setBootProgress(percent, statusText) {
  const bar = byId("bootProgress");
  const status = byId("bootStatus");
  if (bar) bar.style.width = `${percent}%`;
  if (status && statusText) status.textContent = statusText;
}

export function formatCoord(val, posLabel, negLabel) {
  return `${Math.abs(val).toFixed(4)}° ${val >= 0 ? posLabel : negLabel}`;
}

export function renderWaypointPills(container, tours, onSelect) {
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

export function updateEndpointRow({ key, state, detail }) {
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

export function updateSunUi(state) {
  const clock = byId("solarClock");
  const phase = byId("solarPhase");
  const slider = byId("timeSlider");
  const sunChip = byId("telSun");
  if (clock) clock.textContent = state.clockText;
  if (phase) phase.textContent = state.phaseLabel;
  if (slider && Math.abs(Number(slider.value) - state.hourHst) > 0.01) {
    slider.value = String(state.hourHst);
  }
  if (sunChip) sunChip.textContent = `${state.elevationDeg.toFixed(0)}° · ${state.azimuthDeg.toFixed(0)}°`;
}

export function wireBuildingPicker(viewer, buildings) {
  const card = byId("landmarkCard");
  byId("lmClose")?.addEventListener("click", () => {
    card.hidden = true;
  });
  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  handler.setInputAction((movement) => {
    const meta = buildings.getMetadata(viewer.scene.pick(movement.position));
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

export function wireHudCollapse() {
  const setCinema = (active) => document.body.classList.toggle("cinema-mode", active);
  const toggleCinema = () => document.body.classList.toggle("cinema-mode");
  byId("hudCollapseBtn")?.addEventListener("click", () => setCinema(true));
  byId("hudRestoreBtn")?.addEventListener("click", () => setCinema(false));
  return { setCinema, toggleCinema };
}

export function wireSourcesDrawer() {
  const btn = byId("sourcesToggle");
  const drawer = byId("sourcesDrawer");
  const setOpen = (open) => {
    drawer.classList.toggle("open", open);
    drawer.setAttribute("aria-hidden", String(!open));
    btn.setAttribute("aria-expanded", String(open));
  };
  btn?.addEventListener("click", () => setOpen(!drawer.classList.contains("open")));
  byId("drawerClose")?.addEventListener("click", () => setOpen(false));
  return setOpen;
}
