export const WAIKIKI_ORIGIN = Object.freeze({
  lon: -157.8265,
  lat: 21.2755,
});

export const HONUA_DEFAULTS = Object.freeze({
  sceneId: "honolulu-waikiki",
  datasetId: "oahu-dem",
});

export const STYLE_LABELS = Object.freeze({
  royal_pink: "Royal Hawaiian Coral",
  banyan_cream: "Historic Cream Stucco",
  rainbow_tower: "Rainbow Mosaic Tower",
  coastal_glass: "Pacific Curtain Glass",
  ivory_glass: "Ivory Resort Tower",
  warm_limestone: "Oʻahu Warm Limestone",
  terracotta_sand: "Coral Terracotta",
  stucco_palm: "Island Stucco",
  coral_white: "Coastal Whitewash",
});

/**
 * Curated cinematic tours with real Honolulu/Waikiki WGS84 coordinates.
 * Each keyframe defines camera position (lon, lat, altM) and look-at target (tLon, tLat, tAltM)
 * so Catmull-Rom interpolation glides smoothly without clipping towers or terrain.
 */
export const CAMERA_TOURS = Object.freeze([
  {
    id: "overview",
    kicker: "TOUR 01",
    label: "Diamond Head → Waikīkī",
    shortLabel: "Overview",
    durationSec: 34,
    mode: "spline",
    keyframes: [
      { lon: -157.8415, lat: 21.2642, altM: 340, tLon: -157.8178, tLat: 21.2712, tAltM: 38 },
      { lon: -157.8352, lat: 21.2652, altM: 280, tLon: -157.8145, tLat: 21.2695, tAltM: 42 },
      { lon: -157.8286, lat: 21.2636, altM: 245, tLon: -157.8120, tLat: 21.2672, tAltM: 52 },
      { lon: -157.8205, lat: 21.2578, altM: 295, tLon: -157.8232, tLat: 21.2752, tAltM: 26 },
      { lon: -157.8315, lat: 21.2598, altM: 360, tLon: -157.8205, tLat: 21.2725, tAltM: 30 },
      { lon: -157.8415, lat: 21.2642, altM: 340, tLon: -157.8178, tLat: 21.2712, tAltM: 38 },
    ],
  },
  {
    id: "kalakaua",
    kicker: "TOUR 02",
    label: "Kalākaua Ave Street Glide",
    shortLabel: "Kalākaua Ave",
    durationSec: 28,
    mode: "spline",
    keyframes: [
      { lon: -157.8322, lat: 21.2812, altM: 34, tLon: -157.8273, tLat: 21.2776, tAltM: 18 },
      { lon: -157.82964, lat: 21.27987, altM: 28, tLon: -157.82495, tLat: 21.27536, tAltM: 16 },
      { lon: -157.82733, lat: 21.27766, altM: 26, tLon: -157.82263, tLat: 21.27123, tAltM: 18 },
      { lon: -157.82495, lat: 21.27536, altM: 32, tLon: -157.8165, tLat: 21.2672, tAltM: 32 },
      { lon: -157.82263, lat: 21.27123, altM: 48, tLon: -157.8082, tLat: 21.2618, tAltM: 68 },
    ],
  },
  {
    id: "beachfront",
    kicker: "TOUR 03",
    label: "Waikīkī Beachfront Golden Hour",
    shortLabel: "Beachfront",
    durationSec: 26,
    mode: "spline",
    keyframes: [
      { lon: -157.8395, lat: 21.2765, altM: 88, tLon: -157.8268, tLat: 21.2772, tAltM: 38 },
      { lon: -157.8336, lat: 21.2742, altM: 74, tLon: -157.8245, tLat: 21.2764, tAltM: 34 },
      { lon: -157.8278, lat: 21.2714, altM: 72, tLon: -157.8222, tLat: 21.2752, tAltM: 36 },
      { lon: -157.8235, lat: 21.2672, altM: 86, tLon: -157.8185, tLat: 21.2738, tAltM: 32 },
      { lon: -157.8218, lat: 21.2618, altM: 118, tLon: -157.8112, tLat: 21.2645, tAltM: 58 },
    ],
  },
  {
    id: "alawai",
    kicker: "TOUR 04",
    label: "Ala Wai Canal Dusk Cruise",
    shortLabel: "Ala Wai Canal",
    durationSec: 28,
    mode: "spline",
    keyframes: [
      { lon: -157.8415, lat: 21.2872, altM: 78, tLon: -157.8318, tLat: 21.2842, tAltM: 28 },
      { lon: -157.8358, lat: 21.2874, altM: 64, tLon: -157.8262, tLat: 21.2816, tAltM: 26 },
      { lon: -157.8305, lat: 21.2848, altM: 56, tLon: -157.8215, tLat: 21.2788, tAltM: 22 },
      { lon: -157.8242, lat: 21.2811, altM: 62, tLon: -157.8168, tLat: 21.2756, tAltM: 20 },
      { lon: -157.8178, lat: 21.2775, altM: 94, tLon: -157.8285, tLat: 21.2782, tAltM: 28 },
    ],
  },
  {
    id: "diamondhead",
    kicker: "TOUR 05",
    label: "Lēʻahi (Diamond Head) Crater Rim",
    shortLabel: "Diamond Head",
    durationSec: 26,
    mode: "spline",
    keyframes: [
      { lon: -157.8168, lat: 21.2535, altM: 315, tLon: -157.8065, tLat: 21.2618, tAltM: 95 },
      { lon: -157.8092, lat: 21.2512, altM: 360, tLon: -157.8058, tLat: 21.2625, tAltM: 110 },
      { lon: -157.7985, lat: 21.2545, altM: 375, tLon: -157.8115, tLat: 21.2672, tAltM: 65 },
      { lon: -157.7995, lat: 21.2668, altM: 345, tLon: -157.8235, tLat: 21.2758, tAltM: 28 },
      { lon: -157.8142, lat: 21.2682, altM: 280, tLon: -157.8288, tLat: 21.2782, tAltM: 30 },
    ],
  },
  {
    id: "free",
    kicker: "FREE CAMERA",
    label: "Orbit / Walk-Look",
    shortLabel: "Free Orbit",
    durationSec: 0,
    mode: "free",
    keyframes: [
      { lon: -157.8342, lat: 21.2718, altM: 185, tLon: -157.8215, tLat: 21.2738, tAltM: 26 },
    ],
  },
]);

export function parseBootQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const honuaUrl = (params.get("honuaUrl") || "").trim().replace(/\/+$/, "");
  const sceneId = (params.get("sceneId") || HONUA_DEFAULTS.sceneId).trim();
  const datasetId = (params.get("datasetId") || HONUA_DEFAULTS.datasetId).trim();
  const rawHour = Number.parseFloat(params.get("hour") || "");
  const hour = Number.isFinite(rawHour) ? Math.min(23.5, Math.max(5, rawHour)) : 17.63;
  const tourId = (params.get("tour") || "overview").trim();
  return { honuaUrl, sceneId, datasetId, hour, tourId };
}

export function getLightingPhaseLabel(hour) {
  if (hour < 6.0) return "Pre-Dawn";
  if (hour < 7.8) return "Sunrise";
  if (hour < 10.5) return "Morning Trade";
  if (hour < 15.8) return "Midday Sun";
  if (hour < 18.25) return "Golden Hour";
  if (hour < 19.35) return "Sunset Glow";
  if (hour < 20.1) return "Blue Hour";
  return "Night Lights";
}
