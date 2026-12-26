import { createFacadeTextureLibrary } from "./textures.js";

const BUILDING_GLSL = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  // Camera-relative float64-safe world-space UV mapping (avoids 6.37e6 m float32 cancellation).
  vec3 rayWC = mat3(czm_inverseView) * (-materialInput.positionToEyeEC);
  vec3 localPos = camFromOriginWC + rayWC;
  vec3 nrmWC = normalize(mat3(czm_inverseView) * materialInput.normalEC);
  vec3 wallRight = cross(waikikiUpWC, nrmWC);
  float rightLen = length(wallRight);
  wallRight = rightLen > 0.001 ? wallRight / rightLen : vec3(1.0, 0.0, 0.0);

  float horizM = dot(localPos, wallRight);
  float zM = dot(localPos, waikikiUpWC);

  vec2 uv = vec2(horizM / tileWidthM, zM / tileHeightM);
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  vec2 fuv = fract(uv);

  vec4 albedo = textureGrad(albedoTex, fuv, dx, dy);
  vec4 glow = textureGrad(emissiveTex, fuv, dx, dy);

  float heightAO = clamp(0.76 + 0.24 * clamp(zM / 36.0, 0.0, 1.0), 0.72, 1.0);
  vec3 warmTint = mix(vec3(1.0), vec3(1.14, 0.92, 0.74), sunWarmth * 0.58);
  float ambientDim = mix(1.0, 0.42, nightFactor);

  vec3 litWindows = glow.rgb * (1.24 * nightFactor + 0.08 * sunWarmth);
  material.diffuse = albedo.rgb * warmTint * ambientDim * heightAO;
  material.emission = litWindows;
  material.specular = mix(0.24, 0.52, gloss);
  material.shininess = mix(0.32, 0.68, gloss);
  material.alpha = 1.0;
  return material;
}
`;

const WAIKIKI_ORIGIN_WC = Cesium.Cartesian3.fromDegrees(-157.8265, 21.2755, 0);
const WAIKIKI_UP_WC = Cesium.Cartesian3.normalize(WAIKIKI_ORIGIN_WC, new Cesium.Cartesian3());

function ringToFlatDegrees(ring) {
  const flat = [];
  for (let i = 0; i < ring.length; i += 1) {
    flat.push(ring[i][0], ring[i][1]);
  }
  return flat;
}

function computeCentroid(ring) {
  const count = Math.max(1, ring.length - 1);
  let lon = 0;
  let lat = 0;
  for (let i = 0; i < count; i += 1) {
    lon += ring[i][0];
    lat += ring[i][1];
  }
  return [lon / count, lat / count];
}

function createBuildingMaterial(texSet, tileWidthM, tileHeightM, gloss) {
  return new Cesium.Material({
    fabric: {
      type: `HonuaFacade_${Math.random().toString(36).slice(2, 8)}`,
      uniforms: {
        albedoTex: texSet.albedoUrl,
        emissiveTex: texSet.emissiveUrl,
        camFromOriginWC: new Cesium.Cartesian3(),
        waikikiUpWC: WAIKIKI_UP_WC,
        tileWidthM,
        tileHeightM,
        nightFactor: 0.0,
        sunWarmth: 0.5,
        gloss,
      },
      source: BUILDING_GLSL,
    },
    translucent: false,
  });
}

function inferTileMeters(style) {
  if (style === "rainbow_tower") return { w: 46.0, h: 64.0 };
  if (style.includes("glass")) return { w: 42.0, h: 62.0 };
  if (style === "royal_pink") return { w: 38.0, h: 32.0 };
  if (style === "stucco_palm" || style === "coral_white") return { w: 30.0, h: 26.0 };
  return { w: 38.0, h: 48.0 };
}

function buildRoofPenthouseInstance(ring, topHeight, idKey) {
  const [cLon, cLat] = computeCentroid(ring);
  const scale = 0.42;
  const inner = [];
  for (let i = 0; i < ring.length; i += 1) {
    inner.push(cLon + (ring[i][0] - cLon) * scale, cLat + (ring[i][1] - cLat) * scale);
  }
  return new Cesium.GeometryInstance({
    id: idKey,
    geometry: new Cesium.PolygonGeometry({
      polygonHierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(inner)),
      height: topHeight,
      extrudedHeight: topHeight + 3.4,
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(
        Cesium.Color.fromCssColorString("#aba69c"),
      ),
    },
  });
}

export async function loadWaikikiBuildings(viewer, dataUrl = "./data/waikiki-buildings.geojson") {
  const response = await fetch(dataUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch buildings (${response.status})`);
  }
  const geojson = await response.json();
  const textureLib = createFacadeTextureLibrary();
  const metaById = new Map();

  const wallBuckets = new Map();
  const roofInstances = [];
  const penthouseInstances = [];

  for (let i = 0; i < geojson.features.length; i += 1) {
    const feat = geojson.features[i];
    const ring = feat?.geometry?.coordinates?.[0];
    if (!ring || ring.length < 4) continue;

    const props = feat.properties || {};
    const height = Math.max(3.5, Number(props.h) || 8.0);
    const groundElev = Math.max(0, Number(props.e) || 0);
    const minHeight = Math.max(-2, groundElev - 1.5 + (Number(props.mh) || 0));
    const maxHeight = groundElev + height;
    const style = textureLib[props.s] ? props.s : "warm_limestone";
    const bucketKey = style;
    const idKey = `bldg:${i}`;

    metaById.set(idKey, {
      name: props.n || (props.t ? `${props.t[0].toUpperCase()}${props.t.slice(1)} Building` : "Waikīkī Structure"),
      heightM: height,
      groundElevM: groundElev,
      style,
      type: props.t || "building",
      heightSource: props.hs || "zoning-envelope",
    });

    if (!wallBuckets.has(bucketKey)) {
      const isGlass = style.includes("glass");
      const tileM = inferTileMeters(style);
      wallBuckets.set(bucketKey, {
        style,
        tileWidthM: tileM.w,
        tileHeightM: tileM.h,
        gloss: isGlass ? 0.85 : 0.28,
        instances: [],
      });
    }

    const flat = ringToFlatDegrees(ring);
    const positions = Cesium.Cartesian3.fromDegreesArray(flat);
    const minHeights = new Array(ring.length).fill(minHeight);
    const maxHeights = new Array(ring.length).fill(maxHeight);

    wallBuckets.get(bucketKey).instances.push(
      new Cesium.GeometryInstance({
        id: idKey,
        geometry: new Cesium.WallGeometry({
          positions,
          minimumHeights: minHeights,
          maximumHeights: maxHeights,
          vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
        }),
      }),
    );

    const roofHex = textureLib[style].roofColor;
    roofInstances.push(
      new Cesium.GeometryInstance({
        id: idKey,
        geometry: new Cesium.PolygonGeometry({
          polygonHierarchy: new Cesium.PolygonHierarchy(positions),
          height: maxHeight,
          vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
        }),
        attributes: {
          color: Cesium.ColorGeometryInstanceAttribute.fromColor(
            Cesium.Color.fromCssColorString(roofHex).brighten(0.06, new Cesium.Color()),
          ),
        },
      }),
    );

    if (height >= 42 && ring.length <= 24) {
      penthouseInstances.push(buildRoofPenthouseInstance(ring, maxHeight, idKey));
    }
  }

  const group = new Cesium.PrimitiveCollection();
  const materials = [];

  for (const bucket of wallBuckets.values()) {
    if (bucket.instances.length === 0) continue;
    const material = createBuildingMaterial(
      textureLib[bucket.style],
      bucket.tileWidthM,
      bucket.tileHeightM,
      bucket.gloss,
    );
    materials.push(material);

    const primitive = new Cesium.Primitive({
      geometryInstances: bucket.instances,
      appearance: new Cesium.MaterialAppearance({
        material,
        faceForward: false,
        closed: false,
        translucent: false,
      }),
      asynchronous: true,
      shadows: Cesium.ShadowMode.ENABLED,
    });
    group.add(primitive);
  }

  if (roofInstances.length > 0) {
    group.add(
      new Cesium.Primitive({
        geometryInstances: roofInstances,
        appearance: new Cesium.PerInstanceColorAppearance({
          flat: false,
          translucent: false,
          closed: false,
        }),
        asynchronous: true,
        shadows: Cesium.ShadowMode.ENABLED,
      }),
    );
  }

  if (penthouseInstances.length > 0) {
    group.add(
      new Cesium.Primitive({
        geometryInstances: penthouseInstances,
        appearance: new Cesium.PerInstanceColorAppearance({
          flat: false,
          translucent: false,
          closed: true,
        }),
        asynchronous: true,
        shadows: Cesium.ShadowMode.ENABLED,
      }),
    );
  }

  viewer.scene.primitives.add(group);

  // Keep camera-relative offset computed in JS float64 for razor-sharp close-up windows
  const camOffsetScratch = new Cesium.Cartesian3();
  viewer.scene.preRender.addEventListener(() => {
    Cesium.Cartesian3.subtract(viewer.camera.positionWC, WAIKIKI_ORIGIN_WC, camOffsetScratch);
    for (let i = 0; i < materials.length; i += 1) {
      Cesium.Cartesian3.clone(camOffsetScratch, materials[i].uniforms.camFromOriginWC);
    }
  });

  return {
    collection: group,
    count: metaById.size,
    getMetadata(pickedObject) {
      const id = pickedObject?.id;
      return typeof id === "string" ? metaById.get(id) || null : null;
    },
    setLighting({ nightFactor, sunWarmth }) {
      for (const mat of materials) {
        mat.uniforms.nightFactor = nightFactor;
        mat.uniforms.sunWarmth = sunWarmth;
      }
    },
    setVisible(visible) {
      group.show = visible;
    },
    setShadows(enabled) {
      const mode = enabled ? Cesium.ShadowMode.ENABLED : Cesium.ShadowMode.DISABLED;
      for (let i = 0; i < group.length; i += 1) {
        group.get(i).shadows = mode;
      }
    },
  };
}
