# Honolulu & Waikīkī — Cinematic 3D Realism Demo

A browser-native **CesiumJS** architectural visualization of Honolulu, Waikīkī Beach, Ala Wai Canal, Kapiʻolani Park, and Diamond Head (Lēʻahi), wired to Honua Server's 3D stack.

Built for smooth street-to-skyline spatial immersion — real terrain, real OpenStreetMap architecture, real solar shadows, coastal reef optics, and warm nighttime skyline glow. Zero API keys or secrets required for the default experience.

## Quick start (zero build step)

```bash
cd samples/honolulu-waikiki-3d
python3 -m http.server 4173
```

Open `http://localhost:4173/`.

Optional query parameters:
- `?honuaUrl=https://your-honua-server.example` — auto-probes and mounts live Honua 3D endpoints
- `?sceneId=honolulu-waikiki` — Honua 3D Tiles scene id
- `?datasetId=oahu-dem` — Honua DEM dataset id for Quantized-Mesh & Elevation
- `?tour=overview|kalakaua|beachfront|alawai|diamondhead|free` — starting camera tour
- `?hour=17.63` — starting local time in HST (`5`–`23.5`)

## Curated Camera Tours & Controls

- **Tours**: *Overview (Diamond Head → Waikīkī)*, *Kalākaua Ave Street Glide*, *Waikīkī Beachfront Golden Hour*, *Ala Wai Canal Dusk Cruise*, *Lēʻahi Crater Rim*, and *Free Orbit / Walk-Look*
- **Time-of-Day**: continuous HST solar slider (`05:00`–`23:30`) with *Dawn*, *Midday*, *Golden*, *Sunset*, and *Night* presets driving real solar elevation/azimuth, shadow maps, atmospheric scattering, warm hotel window illumination, and avenue glow pools
- **Inspect**: click any of the **5,553** buildings to inspect its name, height, base ground elevation, facade palette, and height provenance
- **Keyboard**: `Space` pause/play · `1`–`6` switch tour · `WASD`/`QE` glide in free-look · `H` collapse HUD (cinema mode) · `R` reset overview

## Honua 3D Stack Wiring

Open **Data Stack** in the top-right bar (or pass `?honuaUrl=...`) to probe and mount live Honua endpoints:

| Surface | Endpoint | Status |
| --- | --- | --- |
| Hosted **3D Tiles** | `GET /scenes/{sceneId}/tileset.json` (`GET /api/scenes`) | GA / Community |
| **Quantized-Mesh Terrain** | `GET /terrain/{datasetId}/layer.json` & `/{z}/{x}/{y}.terrain` | GA |
| **Elevation & Sun/Shadow** | `GET /elevation/{datasetId}/value`, `/profile`, `POST /sun-shadow` | GA |
| **OGC API - 3D GeoVolumes** | `GET /ogc/geovolumes/collections` | **Experimental / Draft** |

Optional client-only inputs are provided for a **Cesium ion token** or **Google Photorealistic 3D Tiles API key**. Neither is hardcoded or required.

See [`scripts/seed-honua-honolulu.sh`](./scripts/seed-honua-honolulu.sh) for seeding a real Oʻahu DEM + building archive into Honua Server.

## Open Default Data Sources & Attribution

- **Buildings (`data/waikiki-buildings.geojson`)**: 5,553 real OpenStreetMap building footprints (108 towers ≥ 60 m, 652 named landmarks) with baked ground elevations from AWS/USGS Terrarium DEM (`z=14`) — © OpenStreetMap contributors (ODbL).
- **Water (`data/waikiki-water.geojson`)**: Ala Wai Canal & Duke Kahanamoku Lagoon — © OpenStreetMap contributors (ODbL).
- **Trees (`data/waikiki-trees.json`)**: 800 real OSM palm & banyan canopy locations — © OpenStreetMap contributors (ODbL).
- **Satellite Imagery**: ArcGIS World Imagery (zero-key CORS open) — Esri, Maxar, Earthstar Geographics, USDA, USGS, AeroGRID, IGN.
- **3D Terrain Relief**: ArcGIS WorldElevation3D (`Terrain3D/ImageServer`, zero-key CORS open) — Esri, USGS, NOAA, NGA, CGIAR, GEBCO.
