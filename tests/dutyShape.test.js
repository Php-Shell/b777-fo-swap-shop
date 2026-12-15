import test from "node:test";
import assert from "node:assert/strict";
import { dutyDayLeadKind, dutyShapeInfo, tripShapeLabel } from "../src/dutyShape.js";

test("rest lead-in keeps the flight date and labels the trip rest+flight", () => {
  const duty = {
    start_date: "2026-12-24",
    end_date: "2026-12-29",
    evidence_json: JSON.stringify({
      flightStartDate: "2026-12-25",
      restDayBefore: { startDate: "2026-12-24", endDate: "2026-12-24" }
    })
  };
  const info = dutyShapeInfo(duty);
  assert.equal(info.flightStartDate, "2026-12-25");
  assert.equal(info.leadIn, "rest");
  assert.equal(info.tripShape, "rest+flight");
  assert.equal(tripShapeLabel(info.tripShape), "Rest + flight");
  assert.equal(dutyDayLeadKind(info, "2026-12-24"), "rest");
  assert.equal(dutyDayLeadKind(info, "2026-12-25"), "flight");
});

test("sby lead-in and lead-out are named separately from flight days", () => {
  const duty = {
    start_date: "2026-12-23",
    end_date: "2026-12-30",
    evidence_json: JSON.stringify({
      evidence: {
        flightStartDate: "2026-12-24",
        standby: { startDate: "2026-12-23", endDate: "2026-12-23" },
        restDayAfter: { startDate: "2026-12-30", endDate: "2026-12-30" }
      }
    })
  };
  const info = dutyShapeInfo(duty);
  assert.equal(info.flightStartDate, "2026-12-24");
  assert.equal(info.flightEndDate, "2026-12-29");
  assert.equal(info.leadIn, "sby");
  assert.equal(info.leadOut, "rest");
  assert.equal(info.tripShape, "sby+flight+rest");
  assert.equal(dutyDayLeadKind(info, "2026-12-23"), "sby");
  assert.equal(dutyDayLeadKind(info, "2026-12-28"), "flight");
  assert.equal(dutyDayLeadKind(info, "2026-12-30"), "rest");
});

test("DWC route endings are freighters even without evidence markers", async () => {
  const { isFreighterDuty } = await import("../src/freighters.js");
  assert.equal(isFreighterDuty({}, ["DXB", "FRA", "DWC"], "DXB–FRA–DWC"), true);
  assert.equal(isFreighterDuty({}, '["DXB","FRA","DWC"]', "DXB–FRA–DWC"), true);
  assert.equal(isFreighterDuty({}, ["DXB", "FRA"], "DXB–FRA"), false);
});
