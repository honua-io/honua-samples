#!/usr/bin/env bash
set -euo pipefail

# Optional helper to publish Honolulu/Waikiki DEM & buildings to a running Honua Server
# so samples/honolulu-waikiki-3d streams live Honua 3D Tiles, Quantized-Mesh Terrain,
# Elevation, and experimental OGC API - 3D GeoVolumes directly.

HONUA_URL="${HONUA_URL:-http://localhost:8080}"
HONUA_ADMIN_API_KEY="${HONUA_ADMIN_API_KEY:-}"
SCENE_ID="${SCENE_ID:-honolulu-waikiki}"
DATASET_ID="${DATASET_ID:-oahu-dem}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SAMPLE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BUILDINGS_GEOJSON="${SAMPLE_DIR}/data/waikiki-buildings.geojson"

echo "Target Honua Server : ${HONUA_URL}"
echo "Scene ID (3D Tiles) : ${SCENE_ID}"
echo "DEM Dataset ID      : ${DATASET_ID}"
echo "Buildings fixture   : ${BUILDINGS_GEOJSON}"

if [[ -z "${HONUA_ADMIN_API_KEY}" ]]; then
  echo ""
  echo "Set HONUA_ADMIN_API_KEY and re-run to execute authenticated admin steps."
  echo ""
  echo "1. Register an O'ahu COG/DEM raster (e.g. USGS 1/3 arc-second DEM covering 21.24..-157.78):"
  echo "   POST ${HONUA_URL}/api/v1/admin/cogs"
  echo "   -> serves Quantized-Mesh: ${HONUA_URL}/terrain/${DATASET_ID}/layer.json"
  echo "   -> serves Terrain-RGB:    ${HONUA_URL}/terrain/${DATASET_ID}/tile.json"
  echo "   -> serves Elevation:      ${HONUA_URL}/elevation/${DATASET_ID}/value?x=-157.8265&y=21.2755&srid=4326"
  echo "   -> serves Sun/Shadow:     ${HONUA_URL}/elevation/${DATASET_ID}/sun-shadow"
  echo ""
  echo "2. Publish a 3D Tiles scene archive (from waikiki-buildings.geojson extruded via py3dtiles / Blender / CityGML):"
  echo "   POST ${HONUA_URL}/scenes/import  (multipart tileset archive -> sceneId=${SCENE_ID})"
  echo "   -> serves 3D Tiles:       ${HONUA_URL}/scenes/${SCENE_ID}/tileset.json"
  echo "   -> scene catalog:         ${HONUA_URL}/api/scenes"
  echo ""
  echo "3. Optional (Experimental / Draft) OGC API - 3D GeoVolumes:"
  echo "   Enable the server experimental GeoVolumes flag to expose:"
  echo "   -> GET ${HONUA_URL}/ogc/geovolumes/collections"
  echo ""
  echo "4. Launch the demo wired to this server:"
  echo "   Open http://localhost:4173/?honuaUrl=${HONUA_URL}&sceneId=${SCENE_ID}&datasetId=${DATASET_ID}"
  exit 0
fi

AUTH_HEADER=(-H "X-API-Key: ${HONUA_ADMIN_API_KEY}")

echo ""
echo "Probing live Honua 3D surfaces..."
curl -fsS "${AUTH_HEADER[@]}" "${HONUA_URL}/api/scenes" | head -c 400 && echo "" || echo "  (scene catalog unavailable)"
curl -fsS "${HONUA_URL}/terrain/${DATASET_ID}/layer.json" | head -c 400 && echo "" || echo "  (quantized-mesh not seeded yet)"
curl -fsS "${HONUA_URL}/elevation/${DATASET_ID}/value?x=-157.8265&y=21.2755&srid=4326" && echo "" || echo "  (elevation not seeded yet)"
curl -fsS "${HONUA_URL}/ogc/geovolumes/collections" | head -c 400 && echo "" || echo "  (experimental geovolumes off or empty)"

echo ""
echo "Open: http://localhost:4173/?honuaUrl=${HONUA_URL}&sceneId=${SCENE_ID}&datasetId=${DATASET_ID}"
