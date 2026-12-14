import test from "node:test";
import assert from "node:assert/strict";
import {
  minimumVisibleDutyDate,
  isDutyVisible,
  isDutyExpiringSoon,
  inQuietHours,
  parseClock,
  addDaysToDateKey,
  flightDateForDuty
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

test("quiet hours are evaluated in Dubai time and can cross midnight", () => {
  const lateDubai = new Date("2026-12-04T19:00:00.000Z"); // 23:00 Dubai
  const earlyDubai = new Date("2026-12-04T02:30:00.000Z"); // 06:30 Dubai
  const middayDubai = new Date("2026-12-04T08:00:00.000Z"); // 12:00 Dubai
  assert.equal(inQuietHours("22:00", "07:00", lateDubai), true);
  assert.equal(inQuietHours("22:00", "07:00", earlyDubai), true);
  assert.equal(inQuietHours("22:00", "07:00", middayDubai), false);
  assert.equal(inQuietHours(null, null, lateDubai), false);
  assert.equal(inQuietHours("13:00", "15:00", middayDubai), false);
  assert.equal(inQuietHours("13:00", "15:00", new Date("2026-12-04T09:30:00.000Z")), true);
});

test("quiet clock parsing rejects invalid times", () => {
  assert.equal(parseClock("22:00"), 22 * 60);
  assert.equal(parseClock("07:05"), 7 * 60 + 5);
  assert.equal(parseClock("24:00"), null);
  assert.equal(parseClock("7:00"), null);
});

test("date-key arithmetic handles month and year rollover", () => {
  assert.equal(addDaysToDateKey("2026-12-01", -1), "2026-11-30");
  assert.equal(addDaysToDateKey("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysToDateKey("2026-03-01", -1), "2026-02-28");
});

test("flight date isolates a standby lead-in but the trip still starts earlier", () => {
  const duty = {
    startDate: "2026-12-21",
    evidence: {
      standby: { startDate: "2026-12-21", endDate: "2026-12-21" },
      tripGroup: {
        sourceParts: [
          { date: "2026-12-21", routes: [] },
          { date: "2026-12-22", routes: ["SEA"] },
          { date: "2026-12-24", routes: ["DXB"] }
        ]
      }
    }
  };
  assert.equal(flightDateForDuty(duty), "2026-12-22");
});

test("flight date reads the nested parser evidence used in production", () => {
  assert.equal(
    flightDateForDuty({
      startDate: "2026-12-21",
      evidence: {
        evidence: {
          standby: { startDate: "2026-12-21", endDate: "2026-12-21" },
          tripGroup: {
            sourceParts: [
              { date: "2026-12-21", routes: [] },
              { date: "2026-12-22", routes: ["SEA"] }
            ]
          }
        }
      }
    }),
    "2026-12-22"
  );
});

test("flight date isolates a rest-day lead-in and handles year rollover", () => {
  assert.equal(
    flightDateForDuty({
      startDate: "2026-12-31",
      evidence: { restDayBefore: { startDate: "2026-12-31", endDate: "2026-12-31" } }
    }),
    "2027-01-01"
  );
});

test("flight date prefers an explicit parser field and falls back to the trip start", () => {
  assert.equal(
    flightDateForDuty({
      startDate: "2026-12-21",
      evidence: { flightStartDate: "2026-12-23" }
    }),
    "2026-12-23"
  );
  assert.equal(flightDateForDuty({ startDate: "2026-12-21" }), "2026-12-21");
  assert.equal(
    flightDateForDuty({
      start_date: "2026-12-21",
      evidence_json: JSON.stringify({ standby: { endDate: "2026-12-21" } })
    }),
    "2026-12-22"
  );
});

test("manual date edits and splits ignore stale OCR lead-in hints", () => {
  assert.equal(
    flightDateForDuty({
      startDate: "2026-12-21",
      endDate: "2026-12-24",
      evidence: {
        manualDates: true,
        flightStartDate: "2026-12-18",
        tripGroup: { sourceParts: [{ date: "2026-12-18", routes: ["DXB"] }] }
      }
    }),
    "2026-12-21"
  );
  assert.equal(
    flightDateForDuty({
      startDate: "2026-12-23",
      endDate: "2026-12-24",
      evidence_json: JSON.stringify({
        manualSplit: true,
        evidence: { tripGroup: { sourceParts: [{ date: "2026-12-18", routes: ["DXB"] }] } }
      })
    }),
    "2026-12-23"
  );
});

test("flight date never sits outside the duty date range", () => {
  assert.equal(
    flightDateForDuty({
      startDate: "2026-12-21",
      endDate: "2026-12-22",
      evidence: { flightStartDate: "2026-12-18" }
    }),
    "2026-12-21"
  );
  assert.equal(
    flightDateForDuty({
      startDate: "2026-12-21",
      endDate: "2026-12-22",
      evidence: { flightStartDate: "2026-12-28" }
    }),
    "2026-12-21"
  );
});
