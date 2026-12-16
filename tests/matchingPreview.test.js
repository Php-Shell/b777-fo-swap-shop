import test from "node:test";
import assert from "node:assert/strict";
import { buildCalendarPreview } from "../src/pipeline/matching.js";

function parts(list) {
  return JSON.stringify({
    evidence: {
      tripGroup: {
        sourceParts: list.map(([date, routes]) => ({ date, routes }))
      }
    }
  });
}

function incomingCodes(preview) {
  return preview.days.filter((day) => day.incoming).map((day) => day.incomingCodes.join(" "));
}

test("a single-destination trip repeats the destination and hides the base return", () => {
  const preview = buildCalendarPreview(
    {
      start_date: "2026-12-25",
      end_date: "2026-12-29",
      route_codes_json: '["SYD"]',
      evidence_json: parts([
        ["2026-12-25", []],
        ["2026-12-26", ["SYD"]],
        ["2026-12-28", ["DXB"]]
      ])
    },
    [],
    {}
  );
  assert.deepEqual(incomingCodes(preview), ["REST", "SYD", "SYD", "SYD", "SYD"]);
});

test("ORD trip repeats ORD instead of showing DXB on the return day", () => {
  const preview = buildCalendarPreview(
    {
      start_date: "2026-12-24",
      end_date: "2026-12-27",
      route_codes_json: '["ORD"]',
      evidence_json: parts([
        ["2026-12-24", ["ORD"]],
        ["2026-12-26", ["DXB"]]
      ])
    },
    [],
    {}
  );
  assert.deepEqual(incomingCodes(preview), ["ORD", "ORD", "ORD", "ORD"]);
});

test("multi-leg trip distributes destinations in contiguous blocks", () => {
  const preview = buildCalendarPreview(
    {
      start_date: "2026-12-01",
      end_date: "2026-12-06",
      route_codes_json: '["GIG","EZE","GIG"]',
      evidence_json: parts([
        ["2026-12-01", ["GIG"]],
        ["2026-12-03", ["EZE"]],
        ["2026-12-05", ["GIG"]],
        ["2026-12-06", ["DXB"]]
      ])
    },
    [],
    {}
  );
  assert.deepEqual(incomingCodes(preview), ["GIG", "GIG", "EZE", "EZE", "GIG", "GIG"]);
});

test("two-destination trip splits the days between them", () => {
  const preview = buildCalendarPreview(
    {
      start_date: "2026-12-04",
      end_date: "2026-12-07",
      route_codes_json: '["GRU","GIG"]',
      evidence_json: parts([
        ["2026-12-04", ["GRU"]],
        ["2026-12-05", ["GIG"]]
      ])
    },
    [],
    {}
  );
  assert.deepEqual(incomingCodes(preview), ["GRU", "GRU", "GIG", "GIG"]);
});

test("rest and sby lead-in days appear in the comparison preview with their kind", () => {
  const preview = buildCalendarPreview(
    {
      start_date: "2026-12-30",
      end_date: "2027-01-01",
      route_codes_json: '["LIS"]',
      evidence_json: JSON.stringify({
        flightStartDate: "2026-12-30",
        restDayBefore: { startDate: "2026-12-29", endDate: "2026-12-29" }
      })
    },
    [],
    {}
  );
  assert.equal(preview.days[0].date, "2026-12-28");
  const restDay = preview.days.find((day) => day.date === "2026-12-29");
  assert.equal(restDay.incoming, true);
  assert.equal(restDay.incomingKind, "rest");
  assert.deepEqual(restDay.incomingCodes, ["REST"]);
  assert.equal(preview.incomingShape, "rest+flight");

  const sbyPreview = buildCalendarPreview(
    {
      start_date: "2026-12-30",
      end_date: "2027-01-01",
      route_codes_json: '["LIS"]',
      evidence_json: JSON.stringify({
        flightStartDate: "2026-12-30",
        standby: { startDate: "2026-12-29", endDate: "2026-12-29" }
      })
    },
    [],
    {}
  );
  const sbyDay = sbyPreview.days.find((day) => day.date === "2026-12-29");
  assert.equal(sbyDay.incomingKind, "sby");
  assert.deepEqual(sbyDay.incomingCodes, ["SBY"]);
});
