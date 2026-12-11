import test from "node:test";
import assert from "node:assert/strict";
import { continentForAirport, continentForRoute, continentsForRoute } from "../src/continents.js";

test("airport continents use the local IATA timezone map", () => {
  assert.equal(continentForAirport("DXB"), "Middle East");
  assert.equal(continentForAirport("ATH"), "Europe");
  assert.equal(continentForAirport("BCN"), "Europe");
  assert.equal(continentForAirport("MEX"), "Americas");
  assert.equal(continentForAirport("GIG"), "Americas");
  assert.equal(continentForAirport("SYD"), "Oceania");
  assert.equal(continentForAirport("MNL"), "Asia");
  assert.equal(continentForAirport("LOS"), "Africa");
  assert.equal(continentForAirport("ZZZ"), null);
});

test("routes use the first non-base destination", () => {
  assert.equal(continentForRoute(["DXB", "ATH", "DXB"]), "Europe");
  assert.equal(continentForRoute(["BCN", "MEX", "BCN"]), "Europe");
  assert.equal(continentForRoute(["PVG", "DWC"]), "Asia");
  assert.equal(continentForRoute(["GIG", "EZE", "GIG"]), "Americas");
  assert.equal(continentForRoute(["DXB", "DWC"]), null);
  assert.equal(continentForRoute([]), null);
});

test("a multi-continent trip belongs to every continent it touches", () => {
  // BCN–MEX–BCN visits both Europe and the Americas, so it must appear when
  // filtering either continent instead of only showing the lone MEX leg.
  assert.deepEqual(continentsForRoute(["BCN", "MEX", "BCN"]).sort(), ["Americas", "Europe"]);
  assert.deepEqual(continentsForRoute(["DXB", "ATH", "DXB"]), ["Europe"]);
  assert.deepEqual(continentsForRoute(["GIG", "EZE", "GIG"]), ["Americas"]);
  assert.deepEqual(continentsForRoute(["DXB", "DWC"]), []);
  assert.deepEqual(continentsForRoute([]), []);
});
