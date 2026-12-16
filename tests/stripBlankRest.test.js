import test from "node:test";
import assert from "node:assert/strict";
import {
  applyBlankStripRestDays,
  pairFlightsWithRestDays
} from "../src/pipeline/layout.js";

test("a blank strip cell before a trip becomes a rest lead-in but bar cells do not", () => {
  const parsed = {
    layoutType: "calendar",
    evidence: { calendarStrip: true },
    cells: [
      { date: "2026-12-18", x: 0, right: 100, y: 0, bottom: 100, empty: true },
      { date: "2026-12-19", x: 100, right: 200, y: 0, bottom: 100, empty: false },
      { date: "2026-12-20", x: 200, right: 300, y: 0, bottom: 100, empty: true },
      { date: "2026-12-21", x: 300, right: 400, y: 0, bottom: 100, empty: true }
    ],
    duties: [
      {
        category: "flight",
        route: "IAD",
        routeCodes: ["IAD"],
        startDate: "2026-12-19",
        endDate: "2026-12-21",
        bbox: { x: 100, y: 0, width: 300, height: 100 },
        evidence: {}
      }
    ],
    restDays: []
  };
  applyBlankStripRestDays(parsed);
  assert.equal(parsed.restDays.length, 1);
  assert.equal(parsed.restDays[0].startDate, "2026-12-18");
  pairFlightsWithRestDays(parsed);
  const duty = parsed.duties.find((item) => item.category === "flight");
  assert.equal(duty.startDate, "2026-12-18");
  assert.equal(duty.endDate, "2026-12-21");
  assert.equal(duty.evidence.flightStartDate, "2026-12-19");
  assert.equal(duty.evidence.restDayBefore.startDate, "2026-12-18");
});
