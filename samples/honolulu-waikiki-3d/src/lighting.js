import { WAIKIKI_ORIGIN, getLightingPhaseLabel } from "./config.js";

function clamp01(val) {
  return Math.max(0, Math.min(1, val));
}

function formatHourClock(hour) {
  const whole = Math.floor(hour) % 24;
  const mins = Math.floor((hour - Math.floor(hour)) * 60);
  return `${String(whole).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/**
 * Computes solar elevation and azimuth for Honolulu (UTC-10) using standard solar declination approximation.
 */
export function computeHonoluluSunAngles(hourHst) {
  const dayOfYear = 166; // mid-June clear trade-wind solstice window
  const latRad = Cesium.Math.toRadians(WAIKIKI_ORIGIN.lat);
  const declRad = Cesium.Math.toRadians(23.44 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81)));
  // Solar noon at -157.8265 deg in HST (UTC-10 => meridian -150 deg) is ~12:31 local
  const hourAngleRad = Cesium.Math.toRadians((hourHst - 12.52) * 15);

  const sinAlt =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad);
  const elevRad = Math.asin(Math.max(-1, Math.min(1, sinAlt)));

  const cosAz =
    (Math.sin(declRad) - Math.sin(elevRad) * Math.sin(latRad)) /
    Math.max(1e-6, Math.cos(elevRad) * Math.cos(latRad));
  let azDeg = Cesium.Math.toDegrees(Math.acos(Math.max(-1, Math.min(1, cosAz))));
  if (hourAngleRad > 0) azDeg = 360 - azDeg;

  return {
    elevationDeg: Cesium.Math.toDegrees(elevRad),
    azimuthDeg: azDeg,
  };
}

function hstHourToJulianDate(hourHst) {
  const wholeHour = Math.floor(hourHst);
  const minutes = Math.round((hourHst - wholeHour) * 60);
  // UTC = HST + 10 hours
  const date = new Date(Date.UTC(2026, 5, 15, wholeHour + 10, minutes, 0));
  return Cesium.JulianDate.fromDate(date);
}

export function applySolarLighting(viewer, hourHst, onSurfaceUpdate) {
  const julian = hstHourToJulianDate(hourHst);
  viewer.clock.currentTime = julian;

  const { elevationDeg, azimuthDeg } = computeHonoluluSunAngles(hourHst);

  // Smooth artistic factors for sky warmth & night city glow
  const nightFactor = clamp01((4.5 - elevationDeg) / 14.0);
  const sunsetWindow = 1 - clamp01(Math.abs(elevationDeg - 7.5) / 16.0);
  const sunWarmth = clamp01(sunsetWindow * (1 - nightFactor * 0.65));

  const scene = viewer.scene;
  scene.globe.enableLighting = true;
  scene.globe.dynamicAtmosphereLighting = true;
  scene.globe.dynamicAtmosphereLightingFromSun = true;
  scene.globe.atmosphereLightIntensity = 18.0 - nightFactor * 12.0;

  if (scene.skyAtmosphere) {
    scene.skyAtmosphere.hueShift = sunWarmth * -0.02 + nightFactor * 0.04;
    scene.skyAtmosphere.saturationShift = sunWarmth * 0.28 - nightFactor * 0.22;
    scene.skyAtmosphere.brightnessShift = sunWarmth * 0.04 - nightFactor * 0.44;
  }

  // Atmospheric aerial perspective tint matching Honolulu sky
  if (scene.fog) {
    scene.fog.enabled = true;
    scene.fog.density = 0.00024 + sunWarmth * 0.00018 + nightFactor * 0.00014;
    scene.fog.minimumBrightness = 0.04;
  }

  // Golden/coral directional sun vs sapphire moonlight
  if (scene.light instanceof Cesium.SunLight) {
    scene.light.intensity = Math.max(0.45, 2.2 - nightFactor * 1.65);
    const sunColor =
      nightFactor > 0.6
        ? Cesium.Color.fromCssColorString("#8ea8d8")
        : Cesium.Color.lerp(
            Cesium.Color.fromCssColorString("#fffaf0"),
            Cesium.Color.fromCssColorString("#ffbb7a"),
            sunWarmth * 0.85,
            new Cesium.Color(),
          );
    scene.light.color = sunColor;
  }

  // Subtle background tint for space/horizon transitions & cleaner night sky
  if (scene.skyBox) {
    scene.skyBox.show = nightFactor < 0.35;
  }
  if (nightFactor > 0.55) {
    scene.backgroundColor = Cesium.Color.fromCssColorString("#0b1629");
  } else if (sunWarmth > 0.45) {
    scene.backgroundColor = Cesium.Color.fromCssColorString("#24202b");
  } else {
    scene.backgroundColor = Cesium.Color.fromCssColorString("#112132");
  }

  if (viewer.shadowMap) {
    viewer.shadowMap.darkness = 0.34 + (1 - nightFactor) * 0.16;
  }

  const state = {
    hourHst,
    azimuthDeg,
    elevationDeg,
    nightFactor,
    sunWarmth,
    clockText: formatHourClock(hourHst),
    phaseLabel: getLightingPhaseLabel(hourHst),
    isoUtc: Cesium.JulianDate.toIso8601(julian),
  };

  if (onSurfaceUpdate) {
    onSurfaceUpdate(state);
  }
  return state;
}
