import test from "node:test";
import assert from "node:assert/strict";

const { layoverCitiesForCodes } = await import("../src/layoverLinks.js");

test("maps IATA codes to LayoverLoop city guides", () => {
  const cities = layoverCitiesForCodes(["CPT"]);
  assert.equal(cities.length, 1);
  assert.deepEqual(cities[0], {
    code: "CPT",
    slug: "cape-town",
    name: "Cape Town",
    url: "https://layoverloop.app/destination.html?city=cape-town"
  });
});

test("parses route strings and removes duplicates", () => {
  const cities = layoverCitiesForCodes(["EWR", "JFK"], "DXB-EWR-JFK-DXB");
  assert.deepEqual(
    cities.map((city) => city.slug),
    ["new-york"]
  );
});

test("excludes base airports and unknown codes", () => {
  const cities = layoverCitiesForCodes(["DXB", "DWC", "ZZZ"], "DXB-ATH-DWC");
  assert.deepEqual(
    cities.map((city) => city.code),
    ["ATH"]
  );
});

test("is case-insensitive and handles comma or slash route separators", () => {
  const cities = layoverCitiesForCodes([], "dxb, lhr/ewr");
  assert.deepEqual(
    cities.map((city) => city.code).sort(),
    ["EWR", "LHR"]
  );
});

test("returns an empty list when nothing is resolvable", () => {
  assert.deepEqual(layoverCitiesForCodes([], ""), []);
  assert.deepEqual(layoverCitiesForCodes(["DXB", "DWC"], "DXB-DWC-DXB"), []);
});
