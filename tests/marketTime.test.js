import test from "node:test";
import assert from "node:assert/strict";
import {
  minimumVisibleDutyDate,
  isDutyVisible,
  isDutyExpiringSoon
} from "../src/marketTime.js";

const now = new Date("2026-12-04T06:00:00.000Z"); // 10:00 in Dubai

test("market hides duties less than 24 hours away using Dubai time", () => {
  assert.equal(minimumVisibleDutyDate(now), "2026-12-06");
  assert.equal(isDutyVisible("2026-12-04", now), false);
  assert.equal(isDutyVisible("2026-12-05", now), false);
  assert.equal(isDutyVisible("2026-12-06", now), true);
});

test("market cutoff follows Dubai midnight, not the browser time", () => {
  const lateDubai = new Date("2026-12-04T19:30:00.000Z"); // 23:30 Dubai
  assert.equal(minimumVisibleDutyDate(lateDubai), "2026-12-06");
  const justAfterMidnight = new Date("2026-12-04T20:00:01.000Z"); // 00:00:01 Dubai on 5 Dec
  assert.equal(minimumVisibleDutyDate(justAfterMidnight), "2026-12-07");
});

test("duties within 48 hours are marked as expiring soon", () => {
  assert.equal(isDutyExpiringSoon("2026-12-05", now), false);
  assert.equal(isDutyExpiringSoon("2026-12-06", now), true);
  assert.equal(isDutyExpiringSoon("2026-12-07", now), false);
});
