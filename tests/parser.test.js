import test from "node:test";
import assert from "node:assert/strict";
import {
  applyFlightIconTypes,
  groupCalendarTrips,
  iconKindForMark,
  pairFlightsWithRestDays,
  parseLayout,
  parseDutyFromText,
  shiftContextDutiesAfterFlights
} from "../src/pipeline/layout.js";
import { parseDateText, extractContext, weekdayFor } from "../src/pipeline/dates.js";
import {
  extractStaffIds,
  longDigitValues,
  standaloneSixDigitValues
} from "../src/pipeline/staffIds.js";
import { classifyIntent, mentionsSingleDuty } from "../src/pipeline/intent.js";
import { parseRouteInput } from "../src/validation.js";
import { dedupeMarketRows } from "../src/pipeline/marketDedupe.js";
import { applyYearInference } from "../src/pipeline/yearInference.js";
import { trimContextDuties } from "../src/pipeline/context.js";
import { calendarResult, listResult, ocrResult, singleResult, token } from "./helpers.js";

function tripDuty(date, codes, category = "flight") {
  const [year, month, day] = date.split("-").map(Number);
  return {
    category,
    dutyCode: null,
    route: codes.join("–"),
    routeCodes: codes,
    times: [],
    startDate: date,
    endDate: date,
    dateParts: { year, month, day },
    datePrecision: "full",
    yearInferred: false,
    weekday: null,
    confidence: 0.9,
    uncertain: false,
    uncertainReasons: [],
    bbox: { x: day, y: month, width: 10, height: 10 },
    evidence: { rawText: `${day} ${codes.join(" ")}` }
  };
}

function rest(date) {
  return { startDate: date, endDate: date, explicitRest: true, evidence: { rawText: "REST" } };
}

test("parses a light list and preserves duty code strings", () => {
  const parsed = parseLayout(listResult());
  assert.equal(parsed.layoutType, "list");
  const duty = parsed.duties.find((item) => item.dutyCode === "045");
  assert.ok(duty);
  assert.equal(duty.dutyCode, "045");
  assert.equal(duty.route, "FRA");
  assert.equal(duty.startDate, "2026-12-17");
  assert.equal(duty.category, "flight");
});

test("parses a dark list with the same semantic contract", () => {
  const result = listResult();
  result.variant = "inverted";
  const parsed = parseLayout(result);
  assert.equal(parsed.layoutType, "list");
  assert.equal(parsed.duties.length, 4);
});

test("keeps GIG-EZE-GIG ordered including the final GIG", () => {
  const parsed = parseLayout(listResult());
  const duty = parsed.duties.find((item) => item.dutyCode === "112");
  assert.ok(duty);
  assert.equal(duty.route, "GIG–EZE–GIG");
  assert.deepEqual(duty.routeCodes, ["GIG", "EZE", "GIG"]);
});

test("parses standalone 045 - FRA as a flight duty", () => {
  const details = parseDutyFromText("045 - FRA");
  assert.equal(details.dutyCode, "045");
  assert.equal(details.route, "FRA");
  assert.equal(details.category, "flight");
});

test("a photographed/deskewed screen uses the same parser path", () => {
  const result = singleResult();
  result.deskewed = true;
  result.variant = "deskewed";
  const parsed = parseLayout(result);
  assert.equal(parsed.layoutType, "list");
  const duty = parsed.duties[0];
  assert.equal(duty.dutyCode, "045");
  assert.equal(duty.route, "FRA");
});

test("training and SIM are distinct categories", () => {
  const parsed = parseLayout(listResult());
  const duty = parsed.duties.find((item) => /TRAINING/.test(item.evidence.rawText));
  assert.ok(duty);
  assert.equal(duty.category, "sim");
  assert.equal(duty.uncertain, false);
});

test("an unlabeled coloured dot is unknown, never off", () => {
  const result = ocrResult(
    [token("FRI 18 DEC 2026", 50, 130, 250, 26)],
    {
      colorMarks: [
        { box: { x: 420, y: 120, width: 34, height: 34 }, color: "#e45757" }
      ]
    }
  );
  const parsed = parseLayout(result);
  assert.equal(parsed.layoutType, "list");
  assert.equal(parsed.duties.length, 1);
  assert.equal(parsed.duties[0].category, "unknown");
  assert.notEqual(parsed.duties[0].category, "off");
  assert.match(parsed.duties[0].evidence.rawText, /FRI 18 DEC 2026/);
});

test("an off duty is shifted after the flight when they overlap on the last day", () => {
  const parsed = {
    duties: [
      {
        category: "flight",
        route: "BOS",
        startDate: "2026-12-05",
        endDate: "2026-12-08",
        dateParts: { year: 2026, month: 12, day: 5, endYear: 2026, endMonth: 12, endDay: 8 },
        evidence: { tripGroup: { lastRouteDate: "2026-12-07" } }
      },
      {
        category: "off",
        startDate: "2026-12-08",
        endDate: "2026-12-09",
        dateParts: { year: 2026, month: 12, day: 8, endYear: 2026, endMonth: 12, endDay: 9 }
      }
    ]
  };
  shiftContextDutiesAfterFlights(parsed);
  assert.equal(parsed.duties[0].endDate, "2026-12-08");
  assert.equal(parsed.duties[1].startDate, "2026-12-09");
  assert.equal(parsed.duties[1].endDate, "2026-12-09");
});

test("flight icons classify short turnarounds and long layovers", () => {
  const makeDuty = (start, end, parts, y) => ({
    category: "flight",
    routeCodes: ["FRA"],
    startDate: start,
    endDate: end,
    bbox: { x: 0, y, width: 100, height: 100 },
    evidence: { tripGroup: { sourceParts: parts.map((date) => ({ date, routes: ["FRA"] })) } }
  });
  const icon = (x, y, type) => ({ type, box: { x, y, width: 10, height: 10 } });
  const parsed = {
    duties: [
      makeDuty("2026-12-01", "2026-12-01", ["2026-12-01"], 0),
      makeDuty("2026-12-02", "2026-12-05", ["2026-12-02", "2026-12-05"], 200),
      makeDuty("2026-12-06", "2026-12-08", ["2026-12-06", "2026-12-08"], 400)
    ]
  };
  applyFlightIconTypes(parsed, [
    icon(10, 10, "turnaround"),
    icon(10, 210, "turnaround"),
    icon(10, 410, "turnaround"),
    icon(50, 410, "layover")
  ]);
  assert.equal(parsed.duties[0].flightType, "TA");
  assert.equal(parsed.duties[1].flightType, "LO");
  assert.equal(parsed.duties[2].flightType, "LO");
});

test("headerless calendar crops keep partial evidence and no confirmed dates", () => {
  const parsed = parseLayout(calendarResult({ includeHeader: false }));
  assert.equal(parsed.layoutType, "calendar");
  assert.ok(parsed.duties.length > 0);
  assert.equal(parsed.duties.some((duty) => duty.startDate), false);
  assert.equal(parsed.evidence.monthYearVisible, false);
  assert.ok(parsed.warnings.some((warning) => /month\/year/i.test(warning)));
});

test("tiny full-month calendars still identify a calendar layout", () => {
  const result = calendarResult({ includeHeader: true });
  result.width = 760;
  result.height = 650;
  for (const token of result.tokens) {
    token.confidence = Math.min(token.confidence, 0.32);
  }
  const parsed = parseLayout(result);
  assert.equal(parsed.layoutType, "calendar");
  const duty = parsed.duties.find((item) => item.dutyCode === "045");
  assert.ok(duty);
  assert.equal(duty.startDate, "2026-12-17");
});

test("headerless calendar can infer month and year from a message date with grid validation", () => {
  const result = calendarResult({ includeHeader: false });
  const parsed = parseLayout(result, { referenceDate: "2026-12-03T12:00:00.000Z" });
  assert.equal(parsed.layoutType, "calendar");
  const duty = parsed.duties.find((item) => item.dutyCode === "045");
  assert.ok(duty);
  assert.equal(duty.startDate, "2026-12-17");
  assert.equal(duty.yearInferred, true);
  assert.equal(parsed.evidence.monthYearInferred, true);
});

test("calendar with month context maps day 1 and adjacent month cells", () => {
  const parsed = parseLayout(calendarResult({ includeHeader: true }));
  assert.equal(parsed.layoutType, "calendar");
  assert.equal(parsed.duties.length, 2);
  const duty = parsed.duties.find((item) => item.dutyCode === "045");
  assert.ok(duty);
  assert.equal(duty.startDate, "2026-12-17");
  assert.equal(duty.route, "FRA");
});

test("icon colours map off, leave, available, reserve, standby, sim, rest, and flight", () => {
  const mark = (color, width, height, area) => ({
    color,
    area,
    box: { width, height }
  });
  assert.equal(iconKindForMark(mark("#138e13", 60, 58, 2052)), "off");
  assert.equal(iconKindForMark(mark("#207d1d", 62, 65, 1124)), "leave");
  assert.equal(iconKindForMark(mark("#1583f9", 54, 51, 1218)), "ad");
  assert.equal(iconKindForMark(mark("#3fecfb", 57, 61, 1891)), "sby");
  assert.equal(iconKindForMark(mark("#e7a521", 37, 66, 1282)), "sim");
  assert.equal(iconKindForMark(mark("#6572d0", 122, 123, 11464)), "rest");
  assert.equal(iconKindForMark(mark("#6e7bd4", 288, 173, 48975.5)), null);
  assert.equal(iconKindForMark(mark("#6e7bd4", 144, 174, 24528)), null);
  assert.equal(iconKindForMark(mark("#c676e8", 40, 60, 2205)), "us_visa");
  assert.equal(iconKindForMark(mark("#c0332e", 122, 123, 10513)), "flight");
});

test("SBY and Office are separate duty categories", () => {
  assert.equal(parseDutyFromText("SBY").category, "sby");
  assert.equal(parseDutyFromText("Standby").category, "sby");
  assert.equal(parseDutyFromText("Office duty").category, "office");
});

test("calendar trips ending at base become one duty with the final DXB dropped", () => {
  const grouped = groupCalendarTrips([
    tripDuty("2026-12-22", ["ATH"]),
    tripDuty("2026-12-23", ["EWR"]),
    tripDuty("2026-12-24", ["ATH"]),
    tripDuty("2026-12-26", ["DXB"])
  ]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].route, "ATH–EWR–ATH");
  assert.deepEqual(grouped[0].routeCodes, ["ATH", "EWR", "ATH"]);
  assert.equal(grouped[0].startDate, "2026-12-22");
  assert.equal(grouped[0].endDate, "2026-12-27");
  assert.equal(grouped[0].category, "flight");
});

test("calendar trips split correctly at each DXB or DWC terminator", () => {
  const grouped = groupCalendarTrips([
    tripDuty("2026-12-13", ["BOS"]),
    tripDuty("2026-12-14", ["DXB"]),
    tripDuty("2026-12-22", ["ATH"]),
    tripDuty("2026-12-23", ["DXB"]),
    tripDuty("2026-12-25", ["EWR"]),
    tripDuty("2026-12-26", ["DWC"])
  ]);
  assert.equal(grouped.length, 3);
  assert.deepEqual(
    grouped.map((duty) => duty.route),
    ["BOS", "ATH", "EWR"]
  );
});

test("calendar flights separated by a long gap do not merge", () => {
  const grouped = groupCalendarTrips([
    tripDuty("2026-12-26", ["KHI"]),
    tripDuty("2026-12-31", ["DAC"]),
    tripDuty("2027-01-01", ["DXB"])
  ]);
  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped.map((duty) => duty.route), ["KHI", "DAC"]);
  assert.equal(grouped[0].startDate, "2026-12-26");
  assert.equal(grouped[0].endDate, "2026-12-26");
});

test("a rest day between two route cells splits them into separate trips", () => {
  const grouped = groupCalendarTrips(
    [tripDuty("2026-12-02", ["JED"]), tripDuty("2026-12-04", ["DPS"])],
    ["2026-12-03"]
  );
  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped.map((duty) => duty.route), ["JED", "DPS"]);
  assert.equal(grouped[0].startDate, "2026-12-02");
  assert.equal(grouped[1].startDate, "2026-12-04");
});

test("rest pairs with the following flight (rest-flight)", () => {
  const parsed = { duties: [tripDuty("2026-12-02", ["JED"])], restDays: [rest("2026-12-01")] };
  pairFlightsWithRestDays(parsed);
  assert.equal(parsed.duties.length, 1);
  assert.equal(parsed.duties[0].startDate, "2026-12-01");
  assert.equal(parsed.duties[0].endDate, "2026-12-02");
  assert.equal(parsed.restDays.length, 0);
});

test("flight-rest-flight splits into flight-rest and flight", () => {
  const parsed = {
    duties: [tripDuty("2026-12-02", ["JED"]), tripDuty("2026-12-04", ["DPS"])],
    restDays: [rest("2026-12-03")]
  };
  pairFlightsWithRestDays(parsed);
  assert.equal(parsed.duties.length, 2);
  assert.equal(parsed.duties[0].endDate, "2026-12-03");
  assert.equal(parsed.duties[1].startDate, "2026-12-04");
});

test("rest-flight-rest stays a single duty", () => {
  const parsed = {
    duties: [tripDuty("2026-12-02", ["JED"])],
    restDays: [rest("2026-12-01"), rest("2026-12-03")]
  };
  pairFlightsWithRestDays(parsed);
  assert.equal(parsed.duties.length, 1);
  assert.equal(parsed.duties[0].startDate, "2026-12-01");
  assert.equal(parsed.duties[0].endDate, "2026-12-03");
});

test("an early-morning departure claims the rest before it (BOM/rest/ISB)", () => {
  const isb = tripDuty("2026-12-24", ["ISB"]);
  isb.departsBetweenMidnightAnd8 = true;
  const parsed = {
    duties: [tripDuty("2026-12-22", ["BOM"]), isb],
    restDays: [rest("2026-12-23")]
  };
  pairFlightsWithRestDays(parsed);
  const bom = parsed.duties.find((duty) => duty.route === "BOM");
  const isbDuty = parsed.duties.find((duty) => duty.route === "ISB");
  assert.equal(bom.endDate, "2026-12-22");
  assert.equal(isbDuty.startDate, "2026-12-23");
  assert.equal(isbDuty.endDate, "2026-12-24");
});

test("a merged flight spanning a rest is split then paired", () => {
  const merged = tripDuty("2026-12-02", ["JED"]);
  merged.endDate = "2026-12-04";
  const parsed = { duties: [merged], restDays: [rest("2026-12-03")] };
  pairFlightsWithRestDays(parsed);
  assert.equal(parsed.duties.length, 2);
  assert.equal(parsed.duties[0].endDate, "2026-12-03");
  assert.equal(parsed.duties[1].startDate, "2026-12-04");
});

test("a blank-cell rest before the next trip leads that trip instead of trailing the previous one", () => {
  const previous = tripDuty("2027-01-10", ["DUS"]);
  previous.endDate = "2027-01-12";
  const next = tripDuty("2027-01-14", ["DAC"]);
  const parsed = {
    duties: [previous, next],
    restDays: [
      {
        startDate: "2027-01-13",
        endDate: "2027-01-13",
        explicitRest: true,
        source: "blank_cell",
        evidence: { rawText: "REST (blank cell)" }
      }
    ]
  };
  pairFlightsWithRestDays(parsed);
  const dac = parsed.duties.find((duty) => duty.route === "DAC");
  assert.equal(parsed.duties.find((duty) => duty.route === "DUS").endDate, "2027-01-12");
  assert.equal(dac.startDate, "2027-01-13");
  assert.equal(dac.endDate, "2027-01-14");
  assert.equal(dac.evidence.flightStartDate, "2027-01-14");
  assert.equal(dac.evidence.restDayBefore.startDate, "2027-01-13");
});

test("alternating rest/flight segments pair from the left", () => {
  const a = {
    duties: [tripDuty("2026-12-02", ["JED"]), tripDuty("2026-12-04", ["DPS"])],
    restDays: [rest("2026-12-03"), rest("2026-12-05")]
  };
  pairFlightsWithRestDays(a);
  assert.deepEqual(a.duties.map((duty) => duty.endDate), ["2026-12-03", "2026-12-05"]);

  const b = {
    duties: [tripDuty("2026-12-02", ["JED"]), tripDuty("2026-12-04", ["DPS"])],
    restDays: [rest("2026-12-01"), rest("2026-12-03")]
  };
  pairFlightsWithRestDays(b);
  assert.deepEqual(b.duties.map((duty) => duty.startDate), ["2026-12-01", "2026-12-03"]);
});

test("calendar duties without a base terminator stay separate", () => {
  const grouped = groupCalendarTrips([
    tripDuty("2026-12-17", ["FRA"]),
    tripDuty("2026-12-19", ["GIG", "EZE", "GIG"])
  ]);
  assert.equal(grouped.length, 2);
  assert.deepEqual(
    grouped.map((duty) => duty.route),
    ["FRA", "GIG–EZE–GIG"]
  );
});

test("a lone DXB or DWC is no longer treated as a flight destination", () => {
  const grouped = groupCalendarTrips([tripDuty("2026-12-07", ["DWC"])]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].category, "unknown");
  assert.equal(grouped[0].route, null);
  assert.deepEqual(grouped[0].routeCodes, []);
  assert.equal(grouped[0].uncertain, true);
});

test("a leading base is kept when it is part of a complete trip", () => {
  const grouped = groupCalendarTrips([tripDuty("2026-12-22", ["DXB", "ATH", "DXB"])]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].route, "DXB–ATH");
  assert.deepEqual(grouped[0].routeCodes, ["DXB", "ATH"]);
});

test("calendar duty codes below a day row stay in that week and use the bar end", () => {
  const tokens = [
    token("DECEMBER 2026", 40, 40, 280, 30),
    token("MON TUE WED THU FRI SAT SUN", 40, 100, 700, 24)
  ];
  const cols = [40, 140, 240, 340, 440, 540, 640];
  const rows = [
    [30, 1, 2, 3, 4, 5, 6],
    [7, 8, 9, 10, 11, 12, 13],
    [14, 15, 16, 17, 18, 19, 20],
    [21, 22, 23, 24, 25, 26, 27],
    [28, 29, 30, 31]
  ];
  rows.forEach((days, row) => {
    const y = 150 + row * 100;
    days.forEach((day, col) => {
      tokens.push(token(String(day), cols[col] + 6, y, 24, 20, 0.72));
    });
    const codeY = y + 80;
    if (row === 0) {
      tokens.push(token("DWC", cols[0] + 6, codeY, 60, 24, 0.8));
      tokens.push(token("BOS", cols[6] + 6, codeY, 60, 24, 0.8));
    }
    if (row === 1) tokens.push(token("DXB", cols[0] + 6, codeY, 60, 24, 0.8));
    if (row === 2) {
      tokens.push(token("ATH", cols[1] + 6, codeY, 60, 24, 0.8));
      tokens.push(token("EWR", cols[2] + 6, codeY, 60, 24, 0.8));
      tokens.push(token("ATH", cols[3] + 6, codeY, 60, 24, 0.8));
      tokens.push(token("DXB", cols[5] + 6, codeY, 60, 24, 0.8));
    }
    if (row === 3) {
      tokens.push(token("ORD", cols[3] + 6, codeY, 60, 24, 0.8));
      tokens.push(token("DXB", cols[5] + 6, codeY, 60, 24, 0.8));
    }
  });
  const parsed = parseLayout(ocrResult(tokens, { width: 760, height: 700 }));
  assert.equal(parsed.layoutType, "calendar");
  const bos = parsed.duties.find((duty) => duty.route === "BOS");
  assert.ok(bos);
  assert.equal(bos.startDate, "2026-12-06");
  assert.equal(bos.endDate, "2026-12-08");
  const athens = parsed.duties.find((duty) => duty.route === "ATH–EWR–ATH");
  assert.ok(athens);
  assert.equal(athens.startDate, "2026-12-15");
  assert.equal(athens.endDate, "2026-12-20");
  const ord = parsed.duties.find((duty) => duty.route === "ORD");
  assert.ok(ord);
  assert.equal(ord.startDate, "2026-12-24");
  assert.equal(ord.endDate, "2026-12-27");
});

test("wanted routes do not compete with the offered duty during caption selection", () => {
  const duties = [
    { dutyCode: "045", route: "FRA", routeCodes: ["FRA"], startDate: "2026-12-17" },
    { dutyCode: "045", route: "MNL", routeCodes: ["MNL"], startDate: "2026-12-22" }
  ];
  const selected = mentionsSingleDuty("Offering 045 FRA on 17 Dec, looking for MNL.", duties);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].route, "FRA");
  const selected2 = mentionsSingleDuty("Want to swap my 045 FRA on 17 Dec, looking for MNL.", duties);
  assert.equal(selected2.length, 1);
  assert.equal(selected2[0].route, "FRA");
});

test("multi-day date text creates one duty and message-date inference fills the year", () => {
  const result = ocrResult([
    token("Sun 06 Dec-Tue 08 Dec", 50, 100, 330, 26),
    token("308-PEK", 500, 100, 180, 26)
  ]);
  const parsed = parseLayout(result);
  assert.equal(parsed.duties.length, 1);
  assert.equal(parsed.duties[0].startDate, null);
  applyYearInference(parsed, "2026-12-03T12:00:00.000Z");
  assert.equal(parsed.duties[0].startDate, "2026-12-06");
  assert.equal(parsed.duties[0].endDate, "2026-12-08");
  assert.equal(parsed.duties[0].yearInferred, true);
  assert.equal(parsed.duties[0].uncertain, false);
  assert.equal(parsed.duties[0].route, "PEK");
});

test("year inference refuses a weekday mismatch and handles New Year dates", () => {
  const mismatch = ocrResult([
    token("Mon 06 Dec", 50, 100, 240, 26),
    token("045-FRA", 400, 100, 160, 26)
  ]);
  const parsedMismatch = parseLayout(mismatch);
  applyYearInference(parsedMismatch, "2026-12-03T12:00:00.000Z");
  assert.equal(parsedMismatch.duties[0].startDate, null);

  const newYear = ocrResult([
    token("Fri 01 Jan", 50, 100, 240, 26),
    token("045-FRA", 400, 100, 160, 26)
  ]);
  const parsedNewYear = parseLayout(newYear);
  applyYearInference(parsedNewYear, "2026-12-03T12:00:00.000Z");
  assert.equal(parsedNewYear.duties[0].startDate, "2027-01-01");
});

test("weekday inference also works when OCR omits spaces", () => {
  const result = ocrResult([
    token("Sun06Dec-Tue 08 Dec", 50, 100, 330, 26),
    token("783-LOS", 500, 100, 160, 26)
  ]);
  const parsed = parseLayout(result);
  applyYearInference(parsed, "2026-12-02T19:16:48.000Z");
  assert.equal(parsed.duties[0].startDate, "2026-12-06");
  assert.equal(parsed.duties[0].endDate, "2026-12-08");

  const mismatch = ocrResult([
    token("Mon06Dec-Tue 08 Dec", 50, 100, 330, 26),
    token("783-LOS", 500, 100, 160, 26)
  ]);
  const parsedMismatch = parseLayout(mismatch);
  applyYearInference(parsedMismatch, "2026-12-02T19:16:48.000Z");
  assert.equal(parsedMismatch.duties[0].startDate, null);
});

test("all off and context days are discarded from market offer duties", () => {
  const rotation = {
    duties: [
      { category: "off" },
      { category: "flight" },
      { category: "off" },
      { category: "sim" },
      { category: "flight" },
      { category: "sby" },
      { category: "off" }
    ]
  };
  trimContextDuties(rotation);
  assert.deepEqual(rotation.duties.map((duty) => duty.category), ["flight", "flight"]);
});

test("unrelated six-digit content is not roster evidence", () => {
  const result = ocrResult([
    token("CREW CAFE RECEIPT", 40, 30, 400, 32),
    token("TOTAL 12.50", 40, 120, 260, 28),
    token("ORDER 123456", 40, 210, 300, 32)
  ]);
  const parsed = parseLayout(result);
  assert.equal(parsed.layoutType, "non_roster");
  assert.equal(parsed.duties.length, 0);
  const staff = extractStaffIds({ caption: "ORDER 123456", tokens: result.tokens });
  assert.equal(staff.selected?.normalizedValue, "123456");
});

test("staff ID overlay is found anywhere in the original image", () => {
  const result = singleResult();
  const staff = extractStaffIds({ caption: "", tokens: result.tokens });
  assert.equal(staff.status, "accepted");
  assert.equal(staff.selected.normalizedValue, "004521");
  assert.equal(staff.candidates[0].origin, "overlay");
});

test("a six-digit run is a staff ID even with adjacent letters or punctuation", () => {
  assert.deepEqual(standaloneSixDigitValues("004521"), ["004521"]);
  assert.deepEqual(standaloneSixDigitValues("A004521B"), ["004521"]);
  assert.deepEqual(standaloneSixDigitValues("#004521"), ["004521"]);
  assert.deepEqual(standaloneSixDigitValues("A787657"), ["787657"]);
  assert.deepEqual(standaloneSixDigitValues("987623R"), ["987623"]);
  assert.deepEqual(standaloneSixDigitValues(":879382"), ["879382"]);
  assert.deepEqual(standaloneSixDigitValues("1234567"), []);
  assert.deepEqual(standaloneSixDigitValues("12345"), []);
  const conflict = extractStaffIds({ caption: "004521 and 998877", tokens: [] });
  assert.equal(conflict.status, "conflicting");
  assert.equal(conflict.selected, null);
});

test("a seven-digit staff number is flagged as a possible typo", () => {
  assert.deepEqual(longDigitValues("1234567"), ["1234567"]);
  const staff = extractStaffIds({ caption: "For anything 6075581", tokens: [] });
  assert.equal(staff.status, "possible_typo");
  assert.equal(staff.selected, null);
  assert.ok(staff.candidates.some((candidate) => candidate.normalizedValue === "6075581"));
});

test("clock and timestamp digits are not mistaken for staff IDs", () => {
  assert.deepEqual(standaloneSixDigitValues("Updated at 07 Dec 202603:00:34"), []);
  assert.deepEqual(standaloneSixDigitValues("03:123456"), []);
  assert.deepEqual(standaloneSixDigitValues("FLT 123456: FRA"), ["123456"]);
  const staff = extractStaffIds({
    caption: "468432 any flight not ulr will be highly appreciated",
    tokens: [token("Updated at 07 Dec 202603:00:34", 42, 479, 402, 26)]
  });
  assert.equal(staff.status, "accepted");
  assert.equal(staff.selected.normalizedValue, "468432");
  const overlayOnly = extractStaffIds({
    tokens: [token("Updated at16Nov 202613-36:08 C", 13, 851, 156, 13)]
  });
  assert.equal(overlayOnly.status, "none");
});

test("an Updated-at timestamp without a space cannot override the roster month header", () => {
  const context = extractContext([
    token("Updated at15 Dec 2026 12:56:12", 47, 551, 446, 29),
    token("January", 397, 671, 145, 45)
  ]);
  assert.equal(context.month, 1);
  assert.equal(context.year, null);
  assert.equal(context.monthOnly, true);
  assert.equal(context.evidence, "January");
});

test("a missing year is inferred only from document context and the weekday is checked", () => {
  const tokens = [token("DECEMBER 2026", 10, 10), token("THU 17 DEC", 10, 80)];
  const context = extractContext(tokens);
  const ranges = parseDateText("THU 17 DEC", context);
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].start.year, 2026);
  assert.equal(ranges[0].start.yearInferred, true);
  assert.equal(ranges[0].start.weekdayCheck, "match");
  const noContext = parseDateText("17 DEC", {});
  assert.equal(noContext[0].start.year, null);
});

test("date ranges are inclusive and distinct from offered routes", () => {
  const ranges = parseDateText("17-19 Dec 2026", {});
  assert.equal(ranges[0].start.day, 17);
  assert.equal(ranges[0].end.day, 19);
  assert.equal(weekdayFor({ year: 2026, month: 12, day: 17 }), "Thu");
});

test("Looking for FRA is wanted, not offered", () => {
  const intent = classifyIntent("Looking for FRA next week", { dutyCount: 0, hasImage: false });
  assert.equal(intent.intent, "wanted");
});

test("a trip number on a route line is not a staff ID", () => {
  const staff = extractStaffIds({
    caption: "Anyone interested in Christmas in Zaragoza 483099",
    tokens: [
      token("Wed 23 Dec - Thu 31 Dec 899191 - ZAZ - NLU - IAH - ORD - DWC", 50, 100, 700, 30)
    ]
  });
  assert.equal(staff.status, "accepted");
  assert.equal(staff.selected.normalizedValue, "483099");
});

test("a region followed by LO is offer language", () => {
  assert.equal(
    classifyIntent("23rd 24th OFF, 25th rest, 26th HKG layover. For South east asia LO.", {})
      .intent,
    "offered"
  );
  assert.equal(
    classifyIntent("Trying to move this NCL to the left a day for another layover", {}).intent,
    "unclear"
  );
});

test("for grabs and offers? are offer language", () => {
  assert.equal(
    classifyIntent(
      "All for grabs will highly appreciate it if I can have rest or night departures",
      {}
    ).intent,
    "offered"
  );
  assert.equal(classifyIntent("495104. offers?", {}).intent, "offered");
  assert.equal(
    classifyIntent("December! Is anyone interested in these? Thanks 613235", {}).intent,
    "offered"
  );
});

test("a route followed by for something is an offer", () => {
  assert.equal(
    classifyIntent("NCL for something that gets back on the 23rd or 24th", {}).intent,
    "offered"
  );
  assert.equal(classifyIntent("Looking for something to GIG", {}).intent, "wanted");
});

test("taken is a withdrawal only when it is an unambiguous statement", () => {
  assert.equal(classifyIntent("Taken, no longer available.", {}).intent, "withdrawn");
  assert.equal(classifyIntent("Not taken yet, still offering 045 FRA.", {}).intent, "offered");
  assert.equal(classifyIntent("Is this taken?", {}).intent, "discussion");
});

test("whole-month or multi-duty captionless images are not offered for every trip", () => {
  const intent = classifyIntent("", { dutyCount: 12, hasImage: true });
  assert.equal(intent.intent, "unclear");
  assert.equal(intent.evidence, "multi_duty_image_without_caption");
});

test("route validation preserves ordered repeats", () => {
  const route = parseRouteInput("GIG - EZE - GIG");
  assert.equal(route.route, "GIG–EZE–GIG");
  assert.deepEqual(route.codes, ["GIG", "EZE", "GIG"]);
});

test("market dedupe keeps only the freshest identical trip for the same staff number", () => {
  const base = {
    staff_number: "123456",
    duty_code: "045",
    route: "FRA",
    start_date: "2026-12-17",
    end_date: "2026-12-19"
  };
  const rows = dedupeMarketRows([
    { ...base, id: 1, source_occurred_at: "2026-12-02T10:00:00Z" },
    { ...base, id: 2, source_occurred_at: "2026-12-03T10:00:00Z" },
    { ...base, id: 3, route: "MNL", source_occurred_at: "2026-12-03T11:00:00Z" },
    { ...base, id: 4, staff_number: null, source_occurred_at: "2026-12-03T12:00:00Z" }
  ]);
  assert.equal(rows.filter((row) => row.staff_number === "123456" && row.route === "FRA").length, 1);
  assert.equal(rows.find((row) => row.staff_number === "123456" && row.route === "FRA").id, 2);
  assert.equal(rows.filter((row) => row.route === "MNL").length, 1);
  assert.equal(rows.filter((row) => row.staff_number === null).length, 1);

  const withMissingCode = dedupeMarketRows([
    { ...base, id: 5, duty_code: "045", source_occurred_at: "2026-12-02T10:00:00Z" },
    { ...base, id: 6, duty_code: null, source_occurred_at: "2026-12-03T10:00:00Z" }
  ]);
  assert.equal(withMissingCode.length, 1);
  assert.equal(withMissingCode[0].id, 6);
});

test("solo MEX, EWR, KTI, and CRK trips are flagged for review", () => {
  const expected = {
    MEX: "BCN–MEX–BCN–DXB",
    EWR: "ATH–EWR–ATH–DXB",
    KTI: "SIN–KTI–SIN–DXB",
    CRK: "CEB–CRK–CEB–DXB"
  };
  for (const [code, fullRoute] of Object.entries(expected)) {
    const [grouped] = groupCalendarTrips([tripDuty("2026-12-20", [code])]);
    assert.equal(grouped.uncertain, true);
    assert.match(grouped.uncertainReasons.join(" "), new RegExp(`${code}.*${fullRoute}`));
  }
  const full = groupCalendarTrips([
    tripDuty("2026-12-20", ["BCN", "MEX", "BCN"]),
    tripDuty("2026-12-21", ["DXB"])
  ]);
  assert.equal(full[0].uncertain, false);
  assert.equal(full[0].route, "BCN–MEX–BCN");
});

test("a parse producing a lone MEX duty adds a review warning", () => {
  const tokens = [
    token("B777 FO ROSTER - DECEMBER 2026", 50, 40, 500, 34),
    token("THU 17 DEC 2026", 50, 130),
    token("045", 420, 130),
    token("MEX", 620, 130),
    token("07:30 - 18:45", 900, 130),
    token("FRI 18 DEC 2026", 50, 220),
    token("255", 420, 220),
    token("BCN-MEX-BCN", 620, 220)
  ];
  const parsed = parseLayout(ocrResult(tokens));
  assert.equal(parsed.layoutType, "list");
  const sole = parsed.duties.find((duty) => duty.route === "MEX");
  assert.ok(sole);
  assert.equal(sole.uncertain, true);
  assert.ok(parsed.warnings.some((warning) => /MEX.*BCN–MEX–BCN–DXB/.test(warning)));
  const complete = parsed.duties.find((duty) => duty.route === "BCN–MEX–BCN");
  assert.ok(complete);
  assert.equal(complete.uncertain, false);
});
