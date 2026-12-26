function catmullRom(p0, p1, p2, p3, t) {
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
  const t = scaled - i;
  const p0 = keyframes[Math.max(0, i - 1)][field];
  const p1 = keyframes[i][field];
  const p2 = keyframes[Math.min(segCount, i + 1)][field];
  const p3 = keyframes[Math.min(segCount, i + 2)][field];
  return catmullRom(p0, p1, p2, p3, t);
}

function lookFromTo(camera, frame) {
  const from = Cesium.Cartesian3.fromDegrees(frame.lon, frame.lat, frame.altM);
  const target = Cesium.Cartesian3.fromDegrees(frame.tLon, frame.tLat, frame.tAltM);
  const direction = Cesium.Cartesian3.subtract(target, from, new Cesium.Cartesian3());
  Cesium.Cartesian3.normalize(direction, direction);

  const upRef = Cesium.Cartesian3.normalize(from, new Cesium.Cartesian3());
  const right = Cesium.Cartesian3.cross(direction, upRef, new Cesium.Cartesian3());
  Cesium.Cartesian3.normalize(right, right);
  const up = Cesium.Cartesian3.cross(right, direction, new Cesium.Cartesian3());
  Cesium.Cartesian3.normalize(up, up);

  camera.setView({
    destination: from,
    orientation: { direction, up },
  });
}

export function createCameraTourController(viewer, tours, callbacks) {
  let activeTour = tours[0];
  let playing = true;
  let speed = 1.0;
  let elapsedSec = 0;
  let lastTickMs = performance.now();
  let lastAppliedFrame = null;

  const pressedKeys = new Set();

  function evaluateFrame(tour, u) {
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

  function applyWalkKeyboard(dtSec) {
    if (pressedKeys.size === 0) return;
    const camera = viewer.camera;
    const moveStep = Math.min(240, Math.max(25, camera.positionCartographic.height * 0.65)) * dtSec;
    if (pressedKeys.has("KeyW") || pressedKeys.has("ArrowUp")) camera.moveForward(moveStep);
    if (pressedKeys.has("KeyS") || pressedKeys.has("ArrowDown")) camera.moveBackward(moveStep);
    if (pressedKeys.has("KeyA") || pressedKeys.has("ArrowLeft")) camera.moveLeft(moveStep);
    if (pressedKeys.has("KeyD") || pressedKeys.has("ArrowRight")) camera.moveRight(moveStep);
    if (pressedKeys.has("KeyQ")) camera.moveDown(moveStep * 0.6);
    if (pressedKeys.has("KeyE")) camera.moveUp(moveStep * 0.6);
  }

  function tick() {
    const now = performance.now();
    const dtSec = Math.min(0.1, Math.max(0, (now - lastTickMs) / 1000));
    lastTickMs = now;

    if (activeTour.mode === "spline" && playing) {
      elapsedSec = (elapsedSec + dtSec * speed) % activeTour.durationSec;
      const u = elapsedSec / activeTour.durationSec;
      lastAppliedFrame = evaluateFrame(activeTour, u);
      lookFromTo(viewer.camera, lastAppliedFrame);
    } else {
      applyWalkKeyboard(dtSec);
    }
  }

  viewer.scene.preRender.addEventListener(tick);

  // Never fight user drag/wheel — gracefully yield to free look
  const canvas = viewer.scene.canvas;
  const yieldToUser = () => {
    if (playing && activeTour.mode === "spline") {
      playing = false;
      callbacks.onPlayStateChange?.(false);
    }
  };
  canvas.addEventListener("pointerdown", yieldToUser, { passive: true });
  canvas.addEventListener("wheel", yieldToUser, { passive: true });

  window.addEventListener("keydown", (event) => {
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) {
      yieldToUser();
      pressedKeys.add(event.code);
    }
  });
  window.addEventListener("keyup", (event) => {
    pressedKeys.delete(event.code);
  });

  function selectTour(tourId, startPlaying = true) {
    const found = tours.find((t) => t.id === tourId) || tours[0];
    activeTour = found;
    elapsedSec = 0;
    playing = found.mode === "spline" && startPlaying;
    lastTickMs = performance.now();

    const frame = evaluateFrame(found, 0);
    lookFromTo(viewer.camera, frame);
    callbacks.onTourChange?.(found);
    callbacks.onPlayStateChange?.(playing);
  }

  return {
    getActiveTour: () => activeTour,
    isPlaying: () => playing,
    selectTour,
    jumpToProgress(u) {
      if (activeTour.mode !== "spline") return;
      elapsedSec = Math.max(0, Math.min(0.999, u)) * activeTour.durationSec;
      lookFromTo(viewer.camera, evaluateFrame(activeTour, elapsedSec / activeTour.durationSec));
    },
    togglePlay() {
      if (activeTour.mode === "free") {
        selectTour(tours[0].id, true);
        return;
      }
      playing = !playing;
      lastTickMs = performance.now();
      callbacks.onPlayStateChange?.(playing);
    },
    setSpeed(newSpeed) {
      speed = newSpeed;
    },
  };
}
