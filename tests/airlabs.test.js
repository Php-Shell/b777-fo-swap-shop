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

const { initializeDatabase, getDb } = await import("../src/db.js");
const {
  classifyTripKind,
  expandFlightDates,
  findFlightCandidates,
  monthLabel,
  nextMonthKey,
  prunePastFlightDates
} = await import("../src/airlabs.js");

initializeDatabase();
const db = getDb();

function insertRoute({
  flightNumber,
  depIata,
  arrIata,
  depTime = "10:00",
  arrTime = "12:00",
  days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  duration = 120,
  aircraft = "B777"
}) {
  db.prepare(
    `INSERT OR REPLACE INTO airlabs_routes
       (airline_iata, flight_number, flight_iata, dep_iata, arr_iata, dep_time, dep_time_utc,
        arr_time, arr_time_utc, duration, days_json, aircraft_icao, fetched_at)
     VALUES ('EK', ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?)`
  ).run(
    flightNumber,
    `EK${flightNumber}`,
    depIata,
    arrIata,
    depTime,
    arrTime,
    duration,
    JSON.stringify(days),
    aircraft,
    new Date().toISOString()
  );
}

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

test("a spurious digit between the 5/8 marker and flight number resolves by route", () => {
  const result = classifyTripKind(indexOf([route("209", "DXB", "FRA")]), "58209", ["FRA"]);
  assert.equal(result.kind, "augmenting");
  assert.equal(result.flightNumber, "209");
  assert.equal(result.verified, true);
  const deadhead = classifyTripKind(indexOf([route("231", "DXB", "IAD")]), "86231", ["IAD"]);
  assert.equal(deadhead.kind, "deadheading");
  assert.equal(deadhead.flightNumber, "231");
});

test("5/8 + 9 + 2-4 digit flight numbers always resolve to the suffix", () => {
  const index = indexOf([route("657", "DXB", "FRA"), route("65", "DXB", "FRA"), route("931", "DXB", "FRA")]);
  const augmenting = classifyTripKind(index, "59657", ["FRA"]);
  assert.equal(augmenting.kind, "augmenting");
  assert.equal(augmenting.flightNumber, "657");
  assert.equal(augmenting.verified, true);
  const shortFlight = classifyTripKind(index, "5965", ["FRA"]);
  assert.equal(shortFlight.kind, "augmenting");
  assert.equal(shortFlight.flightNumber, "65");
  const deadheading = classifyTripKind(index, "89931", ["FRA"]);
  assert.equal(deadheading.kind, "deadheading");
  assert.equal(deadheading.flightNumber, "931");
  const heuristic = classifyTripKind(indexOf([]), "59657", ["FRA"]);
  assert.equal(heuristic.kind, "augmenting");
  assert.equal(heuristic.flightNumber, "657");
  assert.equal(heuristic.heuristic, true);
});

test("destination + weekday returns every operating flight for MLE", () => {
  insertRoute({ flightNumber: "652", depIata: "DXB", arrIata: "MLE", depTime: "02:40", days: ["mon", "tue", "wed"] });
  insertRoute({ flightNumber: "654", depIata: "DXB", arrIata: "MLE", depTime: "10:15", days: ["tue", "thu"] });
  insertRoute({ flightNumber: "656", depIata: "DXB", arrIata: "MLE", depTime: "22:00", days: ["mon"] });
  const result = findFlightCandidates(db, { routeCodes: ["MLE"], startDate: "2026-12-15" });
  assert.equal(result.weekday, "tue");
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.flightNumber),
    ["652", "654"]
  );
  assert.equal(result.matchedBy, "destination-weekday");
});

test("a provided trip number narrows candidates to the verified flight", () => {
  insertRoute({ flightNumber: "430", depIata: "DXB", arrIata: "BNE", depTime: "02:50" });
  const result = findFlightCandidates(db, {
    routeCodes: ["BNE"],
    startDate: "2026-12-15",
    tripNumber: "5430"
  });
  assert.equal(result.classification.kind, "augmenting");
  assert.equal(result.matchedBy, "flight-number");
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.flightNumber),
    ["430"]
  );
});

test("multi-sector routes surface the next uncached leg", () => {
  insertRoute({ flightNumber: "795", depIata: "DXB", arrIata: "CKY" });
  const result = findFlightCandidates(db, {
    routeCodes: ["CKY", "DSS"],
    startDate: "2026-12-15",
    tripNumber: "5795"
  });
  assert.equal(result.candidates[0].flightNumber, "795");
  assert.deepEqual(result.nextLeg, {
    depIata: "CKY",
    arrIata: "DSS",
    cached: [],
    remainingAfter: [],
    weekday: "tue"
  });
});

test("no operating day returns the route schedule instead of an empty answer", () => {
  insertRoute({ flightNumber: "900", depIata: "DXB", arrIata: "GVA", depTime: "08:00", days: ["mon"] });
  const result = findFlightCandidates(db, { routeCodes: ["GVA"], startDate: "2026-12-15" });
  assert.equal(result.dayMatched, false);
  assert.equal(result.candidates.length, 0);
  assert.equal(result.routeCandidates.length, 1);
});

test("next month handles the December to January rollover", () => {
  assert.equal(nextMonthKey(new Date(2026, 11, 10)), "2027-01");
  assert.equal(monthLabel("2027-01"), "January 2027");
});

test("monthly expansion stores exact dates and daily pruning removes past ones", () => {
  insertRoute({ flightNumber: "652", depIata: "DXB", arrIata: "MLE", depTime: "02:40", days: ["tue"] });
  const inserted = expandFlightDates(db, "2027-01", { depIata: "DXB" });
  assert.ok(inserted > 0);
  const jan5 = db
    .prepare("SELECT COUNT(*) AS c FROM airlabs_flight_dates WHERE flight_date = '2027-01-05'")
    .get().c;
  assert.ok(jan5 > 0);
  const pruned = prunePastFlightDates(db, { today: "2027-01-15" });
  assert.ok(pruned > 0);
  const expired = db
    .prepare("SELECT COUNT(*) AS c FROM airlabs_flight_dates WHERE flight_date < '2027-01-15'")
    .get().c;
  assert.equal(expired, 0);
  const future = db
    .prepare("SELECT COUNT(*) AS c FROM airlabs_flight_dates WHERE flight_date >= '2027-01-15'")
    .get().c;
  assert.ok(future > 0);
});

test("exact-date cache is preferred over the weekday fallback", () => {
  insertRoute({ flightNumber: "652", depIata: "DXB", arrIata: "MLE", depTime: "02:40", days: ["tue"] });
  expandFlightDates(db, "2027-01", { depIata: "DXB" });
  const result = findFlightCandidates(db, { routeCodes: ["MLE"], startDate: "2027-01-05" });
  assert.equal(result.dateMatched, true);
  assert.equal(result.matchedBy, "date");
  assert.ok(result.candidates.every((candidate) => candidate.days.length === 0));
  assert.ok(result.candidates.some((candidate) => candidate.flightNumber === "652"));
});
