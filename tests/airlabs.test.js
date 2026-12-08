import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-airlabs-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "airlabs-test-secret";
process.env.AIRLABS_API_KEY = "";

const { classifyTripKind } = await import("../src/airlabs.js");

function route(flightNumber, depIata, arrIata) {
  return { flight_number: flightNumber, dep_iata: depIata, arr_iata: arrIata };
}

function indexOf(routes) {
  const index = new Map();
  for (const routeRow of routes) {
    index.set(`${routeRow.flight_number}|${routeRow.dep_iata}|${routeRow.arr_iata}`, routeRow);
  }
  return index;
}

test("5430 is augmenting when only flight 430 serves BNE", () => {
  const result = classifyTripKind(indexOf([route("430", "DXB", "BNE")]), "5430", ["BNE"]);
  assert.equal(result.kind, "augmenting");
  assert.equal(result.flightNumber, "430");
  assert.equal(result.verified, true);
  assert.equal(result.departure, "DXB");
});

test("5430 stays standard when a real flight 5430 serves the route", () => {
  const result = classifyTripKind(
    indexOf([route("5430", "DXB", "BNE"), route("430", "DXB", "BNE")]),
    "5430",
    ["BNE"]
  );
  assert.equal(result.kind, "ambiguous");
  assert.equal(result.ambiguous, true);
});

test("516 is standard because a three-digit flight number has no prefix", () => {
  const result = classifyTripKind(indexOf([route("516", "DXB", "DEL")]), "516", ["DEL"]);
  assert.equal(result.kind, "standard");
  assert.equal(result.flightNumber, "516");
  assert.equal(result.verified, true);
});

test("5795 resolves to augmenting flight 795 on a CKY multi-sector route", () => {
  const result = classifyTripKind(indexOf([route("795", "DXB", "CKY")]), "5795", ["CKY", "DSS"]);
  assert.equal(result.kind, "augmenting");
  assert.equal(result.flightNumber, "795");
  assert.equal(result.verified, true);
});

test("8430 resolves to deadheading flight 430", () => {
  const result = classifyTripKind(indexOf([route("430", "DXB", "BNE")]), "8430", ["BNE"]);
  assert.equal(result.kind, "deadheading");
  assert.equal(result.flightNumber, "430");
});

test("a route ending in DWC prefers a DWC departure", () => {
  const result = classifyTripKind(
    indexOf([route("795", "DWC", "CKY")]),
    "5795",
    ["CKY", "DSS", "DWC"]
  );
  assert.equal(result.kind, "augmenting");
  assert.equal(result.departure, "DWC");
});

test("without cached routes the trip-number heuristic is unverified", () => {
  const result = classifyTripKind(indexOf([]), "5795", ["CKY"]);
  assert.equal(result.kind, "augmenting");
  assert.equal(result.verified, false);
  assert.equal(result.heuristic, true);
});
