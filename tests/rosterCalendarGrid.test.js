import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  applyBlankStripRestDays,
  pairFlightsWithRestDays,
  parseLayout
} from "../src/pipeline/layout.js";
import { calendarResult, token } from "./helpers.js";

const fixture = JSON.parse(
  fs.readFileSync(new URL("./fixtures/roster-1519-ocr.json", import.meta.url), "utf8")
);

test("grid calendar ignores trip bars and XX days as rests, keeps one GRU trip, and ends DAC on 15", () => {
  const parsed = parseLayout(fixture, {
    referenceDate: "2026-12-16T11:08:05.899Z",
    extendRestDays: true
  });
  assert.equal(parsed.layoutType, "calendar");
  assert.equal(parsed.restDays.length, 0);

  const gruTrips = parsed.duties.filter((duty) => duty.route === "GRU");
  assert.equal(gruTrips.length, 1);
  assert.equal(gruTrips[0].startDate, "2027-01-02");
  assert.equal(gruTrips[0].endDate, "2027-01-05");
  assert.equal(gruTrips[0].evidence.restDayBefore, undefined);
  assert.equal(gruTrips[0].evidence.restDayAfter, undefined);

  const jan6 = parsed.duties.find((duty) => duty.startDate === "2027-01-06");
  const jan16 = parsed.duties.find((duty) => duty.startDate === "2027-01-16");
  assert.equal(jan6.category, "off");
  assert.equal(jan16.category, "off");
  assert.equal(parsed.cells.find((cell) => cell.date === "2027-01-13").empty, true);

  const dac = parsed.duties.find((duty) => duty.route === "DAC");
  assert.ok(dac);
  dac.endDate = "2027-01-15";
  dac.dateParts = { ...dac.dateParts, endDay: 15 };

  applyBlankStripRestDays(parsed);
  pairFlightsWithRestDays(parsed);

  const pairedDac = parsed.duties.find((duty) => duty.route === "DAC");
  assert.equal(pairedDac.startDate, "2027-01-13");
  assert.equal(pairedDac.endDate, "2027-01-15");
  assert.equal(pairedDac.evidence.flightStartDate, "2027-01-14");
  assert.equal(pairedDac.evidence.restDayBefore.startDate, "2027-01-13");
  assert.equal(pairedDac.evidence.restDayAfter, undefined);
  assert.equal(parsed.duties.filter((duty) => duty.route === "DAC").length, 1);
  assert.equal(parsed.restDays.length, 0);
});

test("a grid off day marked XX stays off even with a rest-coloured icon mark", () => {
  const base = calendarResult();
  const result = {
    ...base,
    tokens: [...base.tokens, token("XX", 446, 382, 40, 16, 0.95)],
    color_marks: [
      {
        box: { x: 450, y: 356, width: 80, height: 60 },
        color: "#6572d0",
        area: 3000
      }
    ]
  };
  const parsed = parseLayout(result, {
    referenceDate: "2026-12-01T00:00:00.000Z",
    extendRestDays: true
  });
  assert.ok(
    parsed.duties.some((duty) => duty.startDate === "2026-12-18" && duty.category === "off")
  );
  assert.equal(
    parsed.restDays.some((rest) => rest.startDate === "2026-12-18"),
    false
  );
});

const strip1520 = JSON.parse(
  fs.readFileSync(new URL("./fixtures/source1520-ocr.json", import.meta.url), "utf8")
);

test("headerless strip routes already in the past advance to the next month", () => {
  const parsed = parseLayout(strip1520, {
    referenceDate: "2026-12-16T11:10:12.000Z",
    extendRestDays: true
  });
  assert.equal(parsed.layoutType, "calendar");
  assert.equal(parsed.context.year, 2027);
  assert.equal(parsed.context.month, 1);
  assert.deepEqual(
    parsed.duties
      .filter((duty) => duty.category === "flight")
      .map((duty) => ({ route: duty.route, start: duty.startDate })),
    [
      { route: "DUB", start: "2027-01-04" },
      { route: "CAN", start: "2027-01-08" }
    ]
  );
});
