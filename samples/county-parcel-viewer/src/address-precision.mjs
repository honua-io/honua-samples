// A Nominatim road centre line is not a house. Looking it up against parcels
// reports "no parcel" for a real street address. A building stays a house even
// when its type name also appears on roads, such as "residential".

const WEAK_MATCH_SCORE = 40;

const ROAD_TYPES = new Set([
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "road",
  "pedestrian",
  "path",
  "footway",
]);

export function geocodePlaceKind(place) {
  const placeClass = String(place.placeClass ?? "").trim().toLowerCase();
  const placeType = String(place.placeType ?? "").trim().toLowerCase();
  if (placeClass === "building" || placeType === "house" || placeType === "building") return "house";
  if (placeClass === "highway") return "street";
  if (placeClass === "" && ROAD_TYPES.has(placeType)) return "street";
  if (!Number.isFinite(place.score) || place.score < WEAK_MATCH_SCORE) return "weak";
  return "house";
}

export function matchedPlaceName(address) {
  return String(address ?? "").split(",")[0]?.trim() ?? "";
}
