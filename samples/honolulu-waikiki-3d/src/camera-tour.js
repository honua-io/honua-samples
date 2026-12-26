const WALK_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyQ",
  "KeyE",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

function catmullRom(points, t) {
  const [p0, p1, p2, p3] = points;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function sampleKeyframeField(keyframes, field, u) {
  const segCount = keyframes.length - 1;
  const scaled = Math.max(0, Math.min(segCount - 1e-6, u * segCount));
  const i = Math.floor(scaled);
  const points = [
    keyframes[Math.max(0, i - 1)][field],
    keyframes[i][field],
    keyframes[Math.min(segCount, i + 1)][field],
    keyframes[Math.min(segCount, i + 2)][field],
  ];
  return catmullRom(points, scaled - i);
}

function evaluateTourFrame(tour, u) {
  const kfs = tour.keyframes;
  if (kfs.length < 2) return kfs[0];
  return {
    lon: sampleKeyframeField(kfs, "lon", u),
    lat: sampleKeyframeField(kfs, "lat", u),
    altM: Math.max(18, sampleKeyframeField(kfs, "altM", u)),
    tLon: sampleKeyframeField(kfs, "tLon", u),
    tLat: sampleKeyframeField(kfs, "tLat", u),
    tAltM: Math.max(0, sampleKeyframeField(kfs, "tAltM", u)),
  };
}

function lookFromTo(camera, frame) {
  const from = Cesium.Cartesian3.fromDegrees(frame.lon, frame.lat, frame.altM);
  const target = Cesium.Cartesian3.fromDegrees(frame.tLon, frame.tLat, frame.tAltM);
  const direction = Cesium.Cartesian3.normalize(
    Cesium.Cartesian3.subtract(target, from, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  );
  const upRef = Cesium.Cartesian3.normalize(from, new Cesium.Cartesian3());
  const right = Cesium.Cartesian3.normalize(
    Cesium.Cartesian3.cross(direction, upRef, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  );
  const up = Cesium.Cartesian3.normalize(
    Cesium.Cartesian3.cross(right, direction, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  );
  camera.setView({ destination: from, orientation: { direction, up } });
}

function applyKeyboardGlide(camera, pressedKeys, dtSec) {
  if (pressedKeys.size === 0) return;
  const step = Math.min(240, Math.max(25, camera.positionCartographic.height * 0.65)) * dtSec;
  if (pressedKeys.has("KeyW") || pressedKeys.has("ArrowUp")) camera.moveForward(step);
  if (pressedKeys.has("KeyS") || pressedKeys.has("ArrowDown")) camera.moveBackward(step);
  if (pressedKeys.has("KeyA") || pressedKeys.has("ArrowLeft")) camera.moveLeft(step);
  if (pressedKeys.has("KeyD") || pressedKeys.has("ArrowRight")) camera.moveRight(step);
  if (pressedKeys.has("KeyQ")) camera.moveDown(step * 0.6);
  if (pressedKeys.has("KeyE")) camera.moveUp(step * 0.6);
}

function bindUserInterrupts(canvas, pressedKeys, onInterrupt) {
  canvas.addEventListener("pointerdown", onInterrupt, { passive: true });
  canvas.addEventListener("wheel", onInterrupt, { passive: true });
  window.addEventListener("keydown", (event) => {
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (WALK_KEYS.has(event.code)) {
      onInterrupt();
      pressedKeys.add(event.code);
    }
  });
  window.addEventListener("keyup", (event) => {
    pressedKeys.delete(event.code);
  });
}

function createTourState(tours) {
  return { activeTour: tours[0], playing: true, speed: 1.0, elapsedSec: 0, lastTickMs: performance.now(), pressedKeys: new Set() };
}

function advanceTourFrame(viewer, state) {
  const now = performance.now();
  const dtSec = Math.min(0.1, Math.max(0, (now - state.lastTickMs) / 1000));
  state.lastTickMs = now;
  if (state.activeTour.mode === "spline" && state.playing) {
    state.elapsedSec = (state.elapsedSec + dtSec * state.speed) % state.activeTour.durationSec;
    lookFromTo(viewer.camera, evaluateTourFrame(state.activeTour, state.elapsedSec / state.activeTour.durationSec));
    return;
  }
  applyKeyboardGlide(viewer.camera, state.pressedKeys, dtSec);
}

export function createCameraTourController(viewer, tours, callbacks) {
  const state = createTourState(tours);
  const yieldToUser = () => {
    if (state.playing && state.activeTour.mode === "spline") {
      state.playing = false;
      callbacks.onPlayStateChange?.(false);
    }
  };

  bindUserInterrupts(viewer.scene.canvas, state.pressedKeys, yieldToUser);
  viewer.scene.preRender.addEventListener(() => advanceTourFrame(viewer, state));

  function applyTour(tourId, shouldPlay) {
    const found = tours.find((t) => t.id === tourId) || tours[0];
    state.activeTour = found;
    state.elapsedSec = 0;
    state.playing = found.mode === "spline" && shouldPlay;
    state.lastTickMs = performance.now();
    lookFromTo(viewer.camera, evaluateTourFrame(found, 0));
    callbacks.onTourChange?.(found);
    callbacks.onPlayStateChange?.(state.playing);
  }

  return {
    getActiveTour: () => state.activeTour,
    isPlaying: () => state.playing,
    startTour: (tourId) => applyTour(tourId, true),
    previewTour: (tourId) => applyTour(tourId, false),
    jumpToProgress(u) {
      if (state.activeTour.mode !== "spline") return;
      state.elapsedSec = Math.max(0, Math.min(0.999, u)) * state.activeTour.durationSec;
      lookFromTo(viewer.camera, evaluateTourFrame(state.activeTour, state.elapsedSec / state.activeTour.durationSec));
    },
    togglePlay() {
      if (state.activeTour.mode === "free") return applyTour(tours[0].id, true);
      state.playing = !state.playing;
      state.lastTickMs = performance.now();
      callbacks.onPlayStateChange?.(state.playing);
    },
    setSpeed: (newSpeed) => { state.speed = newSpeed; },
  };
}
