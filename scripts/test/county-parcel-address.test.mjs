import assert from "node:assert/strict";
import test from "node:test";

import { geocodePlaceKind, matchedPlaceName } from "../../samples/county-parcel-viewer/src/address-precision.mjs";

test("a highway centre line stays a street at a high score", () => {
  assert.equal(geocodePlaceKind({ score: 90, placeClass: "highway", placeType: "primary" }), "street");
});

test("a residential building stays a house", () => {
  assert.equal(geocodePlaceKind({ score: 33, placeClass: "building", placeType: "residential" }), "house");
});

test("a plain building stays a house at a low score", () => {
  assert.equal(geocodePlaceKind({ score: 10, placeClass: "building", placeType: "yes" }), "house");
});

test("a house number stays a house at a low score", () => {
  assert.equal(geocodePlaceKind({ score: 33, placeClass: "place", placeType: "house" }), "house");
});

test("a weak non-building match is not a house", () => {
  assert.equal(geocodePlaceKind({ score: 33, placeClass: "place", placeType: "city" }), "weak");
});

test("a road type with no class is a street", () => {
  assert.equal(geocodePlaceKind({ score: 80, placeClass: "", placeType: "primary" }), "street");
});

test("a strong match with no place class is still looked up", () => {
  assert.equal(geocodePlaceKind({ score: 80, placeClass: "", placeType: "" }), "house");
});

test("the street label is the first address segment", () => {
  assert.equal(matchedPlaceName("South High Street, Wailuku, Hawaii"), "South High Street");
});
