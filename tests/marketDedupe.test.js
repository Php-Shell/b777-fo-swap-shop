import test from "node:test";
import assert from "node:assert/strict";
import { dedupeMarketRows } from "../src/pipeline/marketDedupe.js";

function row(overrides = {}) {
  return {
    offer_id: 1,
    staff_number: "435309",
    duty_code: "772",
    route: "CPT",
    start_date: "2026-12-15",
    end_date: "2026-12-17",
    times_json: "[]",
    evidence_json: "{}",
    source_occurred_at: "2026-12-05T10:00:00.000Z",
    updated_at: "2026-12-05T10:00:00.000Z",
    ...overrides
  };
}

test("the same legs one day apart (rest-day shift) collapse to one offer", () => {
  const withRest = row({
    offer_id: 99,
    start_date: "2026-12-14",
    end_date: "2026-12-17",
    times_json: JSON.stringify(["09:10", "16:45"])
  });
  const withoutRest = row({
    offer_id: 1106,
    start_date: "2026-12-15",
    end_date: "2026-12-17",
    times_json: JSON.stringify(["09:10", "16:45"])
  });
  const result = dedupeMarketRows([withRest, withoutRest]);
  assert.equal(result.length, 1);
  // The flight departs after 08:00, so the rest day belongs to the previous
  // trip and the later start (without the blank day) is the correct one.
  assert.equal(result[0].offer_id, 1106);
  assert.equal(result[0].start_date, "2026-12-15");
});

test("an early-morning departure keeps the rest day in the trip", () => {
  const withRest = row({
    offer_id: 99,
    start_date: "2026-12-14",
    end_date: "2026-12-17",
    times_json: JSON.stringify(["02:00", "08:30"])
  });
  const withoutRest = row({
    offer_id: 1106,
    start_date: "2026-12-15",
    end_date: "2026-12-17",
    times_json: JSON.stringify(["02:00", "08:30"])
  });
  const result = dedupeMarketRows([withRest, withoutRest]);
  assert.equal(result.length, 1);
  assert.equal(result[0].offer_id, 99);
  assert.equal(result[0].start_date, "2026-12-14");
});

test("different legs are never merged", () => {
  const a = row({ offer_id: 1, route: "CPT", duty_code: "772" });
  const b = row({ offer_id: 2, route: "DEL", duty_code: "516", start_date: "2026-12-14", end_date: "2026-12-14" });
  assert.equal(dedupeMarketRows([a, b]).length, 2);
});

test("a two-day gap is not a rest-day shift", () => {
  const a = row({ offer_id: 1, start_date: "2026-12-13" });
  const b = row({ offer_id: 2, start_date: "2026-12-15" });
  assert.equal(dedupeMarketRows([a, b]).length, 2);
});
