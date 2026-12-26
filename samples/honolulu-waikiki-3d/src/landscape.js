import { createPalmCanopyTexture, createSoftGlowTexture } from "./textures.js";

const KALAKAUA_LIGHT_POINTS = [
  [-157.8375, 21.2828], [-157.8355, 21.2817], [-157.8336, 21.2806], [-157.8318, 21.2796],
  [-157.8300, 21.2786], [-157.8282, 21.2775], [-157.8264, 21.2764], [-157.8246, 21.2754],
  [-157.8228, 21.2743], [-157.8211, 21.2732], [-157.8195, 21.2720], [-157.8184, 21.2704],
  [-157.8179, 21.2686], [-157.8177, 21.2667],
  // Ala Wai Blvd evening glow
  [-157.8390, 21.2862], [-157.8355, 21.2856], [-157.8322, 21.2845], [-157.8292, 21.2829],
  [-157.8262, 21.2813], [-157.8232, 21.2796], [-157.8202, 21.2779],
  // Kuhio Ave evening glow
  [-157.8342, 21.2830], [-157.8310, 21.2812], [-157.8278, 21.2794], [-157.8246, 21.2776],
  [-157.8215, 21.2758],
];

function buildWaterPrimitive(positions, waterColorHex, heightM, opacity = 0.88) {
  const baseColor = Cesium.Color.fromCssColorString(waterColorHex).withAlpha(opacity);
  const material = new Cesium.Material({
    fabric: {
      type: "Water",
      uniforms: {
        baseWaterColor: baseColor,
        normalMap: Cesium.buildModuleUrl("Assets/Textures/waterNormals.jpg"),
        frequency: 900.0,
        animationSpeed: 0.008,
        amplitude: 6.5,
        specularIntensity: 0.72,
      },
    },
    translucent: true,
  });

  return new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.PolygonGeometry({
        polygonHierarchy: new Cesium.PolygonHierarchy(positions),
        height: heightM,
      }),
    }),
    appearance: new Cesium.EllipsoidSurfaceAppearance({
      aboveGround: true,
      material,
    }),
    asynchronous: true,
  });
}

function addPalmCanopyCluster(viewer, trees) {
  const group = new Cesium.PrimitiveCollection();
  const trunkInstances = [];
  const banyanInstances = [];
  const palmBillboards = new Cesium.BillboardCollection({ scene: viewer.scene });
  const palmTex = createPalmCanopyTexture();

  for (let i = 0; i < trees.length; i += 1) {
    const [lon, lat, kind, rawElev] = trees[i];
    const ground = Math.max(0.5, Number(rawElev) || 1.0);
    const variance = ((i * 37) % 100) / 100;

    if (kind === "palm") {
      const trunkH = 10.5 + variance * 6.5;
      const leanLon = lon + (variance - 0.5) * 0.000018;
      const leanLat = lat + (((i * 19) % 100) / 100 - 0.5) * 0.000018;
      const base = Cesium.Cartesian3.fromDegrees(lon, lat, ground - 0.5);
      const top = Cesium.Cartesian3.fromDegrees(leanLon, leanLat, ground + trunkH);

      trunkInstances.push(
        new Cesium.GeometryInstance({
          geometry: new Cesium.PolylineGeometry({
            positions: [base, top],
            width: 1.8,
            vertexFormat: Cesium.PolylineColorAppearance.VERTEX_FORMAT,
          }),
          attributes: {
            color: Cesium.ColorGeometryInstanceAttribute.fromColor(
              Cesium.Color.fromCssColorString("#6a5642"),
            ),
          },
        }),
      );

      palmBillboards.add({
        position: top,
        image: palmTex,
        width: 11 + variance * 4.5,
        height: 11 + variance * 4.5,
        sizeInMeters: true,
        alignedAxis: Cesium.Cartesian3.normalize(top, new Cesium.Cartesian3()),
        rotation: variance * Math.PI * 2,
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
      });
    } else {
      const radius = 5.2 + variance * 3.8;
      const center = Cesium.Cartesian3.fromDegrees(lon, lat, ground + radius * 0.72);
      const tint = variance > 0.5 ? "#2f572b" : "#3a6633";
      const modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(center);
      Cesium.Matrix4.multiplyByScale(modelMatrix, new Cesium.Cartesian3(1.15, 1.15, 0.72), modelMatrix);

      banyanInstances.push(
        new Cesium.GeometryInstance({
          geometry: new Cesium.EllipsoidGeometry({
            radii: new Cesium.Cartesian3(radius, radius, radius),
            stackPartitions: 8,
            slicePartitions: 10,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          modelMatrix,
          attributes: {
            color: Cesium.ColorGeometryInstanceAttribute.fromColor(
              Cesium.Color.fromCssColorString(tint),
            ),
          },
        }),
      );
    }
  }

  if (trunkInstances.length > 0) {
    group.add(
      new Cesium.Primitive({
        geometryInstances: trunkInstances,
        appearance: new Cesium.PolylineColorAppearance(),
        asynchronous: true,
      }),
    );
  }
  if (banyanInstances.length > 0) {
    group.add(
      new Cesium.Primitive({
        geometryInstances: banyanInstances,
        appearance: new Cesium.PerInstanceColorAppearance({
          flat: false,
          translucent: false,
        }),
        asynchronous: true,
      }),
    );
  }
  group.add(palmBillboards);
  viewer.scene.primitives.add(group);
  return group;
}

function buildAvenueGlowLights(viewer) {
  const tex = createSoftGlowTexture();
  const collection = new Cesium.BillboardCollection({ scene: viewer.scene });
  for (let i = 0; i < KALAKAUA_LIGHT_POINTS.length; i += 1) {
    const [lon, lat] = KALAKAUA_LIGHT_POINTS[i];
    collection.add({
      position: Cesium.Cartesian3.fromDegrees(lon, lat, 10.5),
      image: tex,
      width: 68,
      height: 68,
      sizeInMeters: true,
      color: Cesium.Color.fromCssColorString("#ffc978").withAlpha(0.0),
      disableDepthTestDistance: 1200,
    });
  }
  viewer.scene.primitives.add(collection);
  return collection;
}

export async function loadWaikikiLandscape(viewer) {
  const waterGroup = new Cesium.PrimitiveCollection();

  // Animated water surfaces for Ala Wai Canal & Duke Kahanamoku Lagoon (ArcGIS imagery renders natural reef bathymetry)
  try {
    const waterResp = await fetch("./data/waikiki-water.geojson");
    if (waterResp.ok) {
      const waterGeo = await waterResp.json();
      for (const feat of waterGeo.features) {
        const ring = feat?.geometry?.coordinates?.[0];
        if (!ring || ring.length < 4) continue;
        const flat = [];
        for (const p of ring) flat.push(p[0], p[1]);
        waterGroup.add(
          buildWaterPrimitive(Cesium.Cartesian3.fromDegreesArray(flat), "#0e5d7a", 0.65, 0.78),
        );
      }
    }
  } catch {
    // Graceful fallback keeps canal absent if offline
  }
  viewer.scene.primitives.add(waterGroup);

  let treesGroup = new Cesium.PrimitiveCollection();
  try {
    const treeResp = await fetch("./data/waikiki-trees.json");
    if (treeResp.ok) {
      const trees = await treeResp.json();
      treesGroup = addPalmCanopyCluster(viewer, trees);
    }
  } catch {
    viewer.scene.primitives.add(treesGroup);
  }

  const lightsGroup = buildAvenueGlowLights(viewer);
  let lightsEnabled = true;

  return {
    setWaterVisible(visible) {
      waterGroup.show = visible;
    },
    setTreesVisible(visible) {
      treesGroup.show = visible;
    },
    setLightsEnabled(enabled) {
      lightsEnabled = enabled;
      lightsGroup.show = enabled;
    },
    setLighting({ nightFactor, sunWarmth }) {
      const alpha = lightsEnabled ? Math.min(0.88, nightFactor * 0.92 + sunWarmth * 0.14) : 0;
      const show = lightsEnabled && alpha > 0.03;
      lightsGroup.show = show;
      if (!show) return;
      for (let i = 0; i < lightsGroup.length; i += 1) {
        lightsGroup.get(i).color = Cesium.Color.fromCssColorString("#ffc875").withAlpha(alpha);
      }
    },
  };
}
