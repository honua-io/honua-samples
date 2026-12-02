export const mauiBounds = [-157.4, 20.45, -155.95, 21.25];
const hawaiiBounds = [-161, 18, -154, 23];
const wailukuDemBounds3857 = [-17420517, 2378922, -17420261, 2379178];
const wailukuImageryBounds3857 = [-17420901, 2378538, -17419877, 2379562];
const wailukuRasterBounds = [-156.51, 20.87, -156.46, 20.91];
const portal = 'https://geodata.hawaii.gov/arcgis/rest/services/';
const licenseUrl = 'https://planning.hawaii.gov/gis/download-gis-data-expanded/';
const metadata = (file) => `https://files.hawaii.gov/dbedt/op/gis/data/${file}`;
const state = 'Hawaii Statewide GIS Program';
const slrExposureAttribution = `University of Hawaii Coastal Geology Group; PacIOOS; Tetra Tech, Inc.; ${state}`;
const slrImpactAttribution = `University of Hawaii Coastal Geology Group; PacIOOS; ${state}`;
const slrHighwayFields = ['objectid', 'segmentid', 'st_fullnm', 'route_num', 'route_type', 'name'];

function source(endpoint, department, details) {
  return {
    id: endpoint, url: `${portal}${endpoint}`, department,
    license: 'public-domain', licenseUrl, bounds: mauiBounds, geometryBounds: hawaiiBounds,
    geometry: { field: 'the_geom' },
    displayGeometry: { maxAllowableOffset: 0.00002, geometryPrecision: 15 },
    ...details,
  };
}

function rasterSource(id, department, details) {
  return {
    id, kind: 'raster', department, fields: [], license: 'public-domain',
    bounds: wailukuRasterBounds, exportSize: [256, 256], ...details,
  };
}

function slrExposure(endpoint, file) {
  return source(endpoint, 'Emergency Management', {
    fields: ['objectid', 'id'], metadataUrl: metadata(file), attribution: slrExposureAttribution,
  });
}

function slrLoss(endpoint, file) {
  return source(endpoint, 'Emergency Management', {
    fields: ['objectid', 'totloss'], metadataUrl: metadata(file), attribution: slrImpactAttribution,
  });
}

function slrHighways(endpoint, file, fields = slrHighwayFields) {
  return source(endpoint, 'Emergency Management', {
    fields, metadataUrl: metadata(file), attribution: slrImpactAttribution,
  });
}

export const mauiSources = {
  'maui-parcels': source('ParcelsZoning/MapServer/30', 'Planning', {
    fields: ['objectid', 'tmk', 'tmk_txt', 'cty_tmk', 'gisacres'],
    metadataUrl: metadata('niparcels.pdf'), attribution: `County of Maui; ${state}`,
  }),
  'maui-zoning': source('ParcelsZoning/MapServer/33', 'Planning', {
    fields: ['objectid', 'zone_code', 'zone_dist', 'cp_area', 'island'],
    metadataUrl: metadata('cty_zoning_mau.pdf'), attribution: `County of Maui Department of Planning; ${state}`,
  }),
  'maui-state-land-use': source('ParcelsZoning/MapServer/20', 'Planning', {
    fields: ['objectid', 'ludcode', 'island', 'acres'],
    metadataUrl: metadata('slud.pdf'), attribution: `Hawaii State Land Use Commission; ${state}`,
  }),
  'maui-special-management-area': source('ParcelsZoning/MapServer/21', 'Planning', {
    fields: ['objectid', 'smarea', 'acres'],
    metadataUrl: metadata('sma.pdf'), attribution: `County of Maui Department of Planning; ${state}`,
  }),
  'maui-community-plan-areas': source('ParcelsZoning/MapServer/10', 'Planning', {
    fields: ['objectid', 'cp_year', 'designations', 'acres'],
    metadataUrl: metadata('CommPlanBndries_MauCty.pdf'), attribution: `County of Maui Department of Planning; ${state}`,
  }),
  'maui-island-plan-growth-boundaries': source('ParcelsZoning/MapServer/15', 'Planning', {
    fields: ['objectid', 'status', 'type'], metadataUrl: metadata('maui_island_plan.pdf'),
    attribution: `County of Maui Department of Planning; ${state}`,
  }),
  'maui-island-plan-growth-areas': source('ParcelsZoning/MapServer/16', 'Planning', {
    fields: ['objectid', 'name', 'status', 'type'], metadataUrl: metadata('maui_island_plan.pdf'),
    attribution: `County of Maui Department of Planning; ${state}`,
  }),
  'maui-roads': source('Transportation/MapServer/5', 'Public Works', {
    fields: ['objectid', 'fullname', 'roadclass', 'centerlineid', 'maintby', 'town_name'],
    metadataUrl: metadata('roads_mau.pdf'), attribution: `County of Maui Enterprise GIS Department; ${state}`,
  }),
  'maui-bridges': source('Infrastructure/MapServer/9', 'Public Works', {
    fields: ['objectid', 'structure_number_008', 'county_code_003', 'facility_carried_007',
      'features_desc_006a', 'year_built_027', 'deck_cond_058', 'superstructure_cond_059',
      'substructure_cond_060', 'culvert_cond_062', 'date_of_inspect_090', 'bridge_condition'],
    where: "county_code_003 = '009'", dataVintage: '2025-06-20',
    vintageStatement: 'as of June 20, 2025', editableCopy: true,
    metadataUrl: metadata('bridges_nbi.html'),
    attribution: `Federal Highway Administration; Bureau of Transportation Statistics (distributor); ${state}`,
  }),
  'maui-flood-hazard': source('Hazards/MapServer/4', 'Emergency Management', {
    fields: ['objectid', 'dfirm_id', 'fld_zone', 'zone_subty', 'sfha_tf', 'source_cit', 'static_bfe', 'v_datum', 'depth', 'len_unit'],
    metadataUrl: metadata('s_fld_haz_ar_state.pdf'), attribution: `Federal Emergency Management Agency; ${state}`,
  }),
  'maui-slr-0-5ft': slrExposure('Climate/MapServer/42', 'slr_exposure_area_0_pt_5_ft.html'),
  'maui-slr-1-1ft': slrExposure('Climate/MapServer/43', 'slr_exposure_area_1_pt_1_ft.html'),
  'maui-slr-2-0ft': slrExposure('Climate/MapServer/44', 'slr_exposure_area_2_pt_0_ft.html'),
  'maui-sea-level-rise': slrExposure('Climate/MapServer/45', 'slr_exposure_area_3_pt_2_ft.html'),
  'maui-slr-loss-0-5ft': slrLoss('Climate/MapServer/64', 'slr_potent_econ_loss_0_pt_5_ft.html'),
  'maui-slr-loss-1-1ft': slrLoss('Climate/MapServer/65', 'slr_potent_econ_loss_1_pt_1_ft.html'),
  'maui-slr-loss-2-0ft': slrLoss('Climate/MapServer/66', 'slr_potent_econ_loss_2_pt_0_ft.html'),
  'maui-slr-loss-3-2ft': slrLoss('Climate/MapServer/67', 'slr_potent_econ_loss_3_pt_2_ft.html'),
  'maui-slr-highways-0-5ft': slrHighways('Climate/MapServer/68', 'slr_potent_fld_hwys_0_pt_5_ft.html'),
  'maui-slr-highways-1-1ft': slrHighways('Climate/MapServer/69', 'slr_potent_fld_hwys_1_pt_1_ft.html'),
  'maui-slr-highways-2-0ft': slrHighways('Climate/MapServer/70', 'slr_potent_fld_hwys_2_pt_0_ft.html'),
  'maui-slr-highways-3-2ft': slrHighways('Climate/MapServer/71', 'slr_potent_fld_hwys_3_pt_2_ft.html',
    ['objectid', 'fename', 'highway', 'name']),
  'maui-wetlands': source('Terrestrial/MapServer/39', 'Planning', {
    fields: ['objectid', 'attribute', 'acres', 'wetland_type'],
    metadataUrl: metadata('wetlands.pdf'),
    attribution: `U.S. Fish and Wildlife Service National Wetlands Inventory; ${state}`,
  }),
  'maui-critical-habitat': source('Terrestrial/MapServer/61', 'Planning', {
    fields: ['objectid', 'island', 'unit', 'unitid', 'acres', 'hectares', 'category', 'status', 'fedreg', 'pubdate', 'effectdate'],
    metadataUrl: metadata('criticalhab.pdf'),
    attribution: `U.S. Fish and Wildlife Service Pacific Islands Fish and Wildlife Office; ${state}`,
  }),
  'maui-reserves': source('Terrestrial/MapServer/1', 'Planning', {
    fields: ['objectid', 'type', 'type_defin', 'name', 'managedby', 'island', 'gis_acre'],
    metadataUrl: metadata('reserves.html'),
    attribution: `Hawaii Department of Land and Natural Resources DOFAW; ${state}`,
  }),
  'maui-watershed-partners': source('Terrestrial/MapServer/38', 'Planning', {
    fields: ['objectid', 'unitname', 'gisacres'],
    metadataUrl: metadata('watershed_partnerships.html'),
    attribution: `Hawaii Department of Land and Natural Resources DOFAW; ${state}`,
  }),
  'maui-watersheds': source('FreshWater/MapServer/8', 'Planning', {
    fields: ['objectid', 'wuname', 'wuc', 'huc', 'swma', 'area_sqmi', 'area_m2', 'name_hwn'],
    metadataUrl: metadata('watersheds_cwrm.pdf'),
    attribution: `Hawaii Commission on Water Resource Management; Natural Resources Conservation Service; ${state}`,
  }),
  'maui-place-names': source('HistoricCultural/MapServer/2', 'Planning', {
    fields: ['objectid', 'feature_id', 'feature_name', 'feature_class', 'county_name'],
    metadataUrl: metadata('geonames.pdf'), attribution: `US Geographic Names Information System; ${state}`,
  }),
  'maui-fire-stations': source('EmergMgmtPubSafety/MapServer/7', 'Emergency Management', {
    fields: ['objectid', 'name', 'alt_name', 'island', 'status'],
    metadataUrl: metadata('Fire_Stations_All.pdf'),
    attribution: `Hawaii Department of Health EMS and Injury Prevention Systems Branch; ${state}`,
  }),
  'maui-tsunami-zones': source('Hazards/MapServer/2', 'Emergency Management', {
    fields: ['objectid', 'island', 'mapname', 'zone_type', 'zone_desc', 'tsu_evac', 'evac_zone'],
    metadataUrl: metadata('tsunevac.pdf'), attribution: `County of Maui; ${state}`,
  }),
  'maui-public-schools': source('Infrastructure/MapServer/7', 'Emergency Management', {
    fields: ['objectid', 'address', 'city', 'zip', 'website', 'island', 'sch_code', 'sch_name', 'sch_type'],
    metadataUrl: metadata('public_schools.pdf'), attribution: `Hawaii Department of Education; ${state}`,
  }),
  'maui-elevation-1m': rasterSource('3DEPElevation/ImageServer', 'Planning', {
    url: 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer',
    nativeWkid: 3857, pixelType: 'F32', maxResolutionMeters: 1,
    exportBounds: wailukuDemBounds3857, exportSize: [256, 256],
    licenseRef: 'LicenseRef-USGS-3DEP-Public-Domain',
    licenseUrl: 'https://www.sciencebase.gov/catalog/item/684a37e8d4be026f96d9e079?format=json',
    licenseStatement: 'All 3DEP products are public domain.',
    metadataUrl: 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer?f=json',
    attribution: 'U.S. Geological Survey 3D Elevation Program (3DEP)',
  }),
  'maui-aerial-imagery': rasterSource('USGSNAIPPlus/ImageServer', 'Planning', {
    url: 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer',
    nativeWkid: 3857, pixelType: 'U8', maxResolutionMeters: 20,
    exportBounds: wailukuImageryBounds3857, exportSize: [512, 512],
    licenseRef: 'LicenseRef-USGS-NAIP-Public-Domain',
    licenseUrl: 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer?f=json',
    licenseStatement: 'public domain, 1-meter resolution orthoimagery',
    metadataUrl: 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer?f=json',
    attribution: 'U.S. Geological Survey and USDA National Agriculture Imagery Program (NAIP Plus)',
  }),
};

export const sevenDemoSources = [
  'maui-parcels',
  'maui-zoning',
  'maui-state-land-use',
  'maui-special-management-area',
  'maui-community-plan-areas',
  'maui-island-plan-growth-boundaries',
  'maui-island-plan-growth-areas',
  'maui-flood-hazard',
  'maui-tsunami-zones',
  'maui-slr-0-5ft',
  'maui-slr-1-1ft',
  'maui-slr-2-0ft',
  'maui-sea-level-rise',
  'maui-slr-loss-0-5ft',
  'maui-slr-loss-1-1ft',
  'maui-slr-loss-2-0ft',
  'maui-slr-loss-3-2ft',
  'maui-slr-highways-0-5ft',
  'maui-slr-highways-1-1ft',
  'maui-slr-highways-2-0ft',
  'maui-slr-highways-3-2ft',
  'maui-wetlands',
  'maui-critical-habitat',
  'maui-reserves',
  'maui-watershed-partners',
  'maui-watersheds',
  'maui-bridges',
  'maui-place-names',
  'maui-elevation-1m',
  'maui-aerial-imagery',
];
