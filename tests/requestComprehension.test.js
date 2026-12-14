import test from "node:test";
import assert from "node:assert/strict";
import { extractWantedDetails } from "../src/pipeline/intent.js";
import { evaluateReciprocal } from "../src/pipeline/matching.js";

function offer(overrides = {}) {
  return {
    wanted_text: "",
    wanted_dates_json: "[]",
    wanted_routes_json: "[]",
    wanted_types_json: "[]",
    start_date: "2026-12-22",
    end_date: "2026-12-26",
    ...overrides
  };
}

function outgoing(overrides = {}) {
  return {
    start_date: "2026-12-23",
    end_date: "2026-12-23",
    route: "FRA",
    route_codes_json: '["FRA"]',
    category: "flight",
    ...overrides
  };
}

function wantedDate(day) {
  return {
    start: `2026-12-${String(day).padStart(2, "0")}`,
    end: `2026-12-${String(day).padStart(2, "0")}`,
    startDate: { year: 2026, month: 12, day },
    endDate: { year: 2026, month: 12, day }
  };
}

test("extracts the landing request and dates from a casual caption", () => {
  const details = extractWantedDetails(
    "Fantastic opportunity ✅ 2x cat Bs off your bucket list, after something that lands 23rd or ealry 24th",
    { context: { year: 2026, month: 12 } }
  );
  assert.match(details.text, /lands 23rd/i);
  assert.deepEqual(
    details.dates.map((entry) => entry.start),
    ["2026-12-23", "2026-12-24"]
  );
});

test("captures 'something else' and 'anything' requests", () => {
  assert.match(
    extractWantedDetails("Something else 613929", { context: { year: 2026, month: 12 } }).text,
    /Something else/
  );
  assert.match(
    extractWantedDetails("Cky anything to extend leave 612000", {
      context: { year: 2026, month: 12 }
    }).text,
    /anything to extend leave/
  );
  assert.match(
    extractWantedDetails("457812 - EU/something earlier/freighter.", {
      context: { year: 2026, month: 12 }
    }).text,
    /EU\/something earlier\/freighter/
  );
});

test("an open 'anything' request fits any outgoing duty", () => {
  const result = evaluateReciprocal({
    offer: offer({ wanted_text: "For anything else" }),
    outgoing: outgoing()
  });
  assert.equal(result.status, "fit");
  assert.match(result.reason, /open to any duty/i);
});

test("'anything to extend leave' is open and mentions the leave preference", () => {
  const result = evaluateReciprocal({
    offer: offer({ wanted_text: "anything to extend leave" }),
    outgoing: outgoing()
  });
  assert.equal(result.status, "fit");
  assert.match(result.reason, /extends their leave/i);
});

test("an offer with no stated request fits any outgoing duty", () => {
  const result = evaluateReciprocal({
    offer: offer({ wanted_text: "" }),
    outgoing: outgoing()
  });
  assert.equal(result.status, "fit");
  assert.match(result.reason, /any outgoing duty/i);
});

test("a freighter request matches freighter evidence without DWC in route codes", () => {
  const result = evaluateReciprocal({
    offer: offer({ wanted_text: "for a freighter" }),
    outgoing: outgoing({
      route: "FRA",
      route_codes_json: '["FRA"]',
      evidence_json: JSON.stringify({
        evidence: { tripGroup: { droppedBase: "DWC", sourceRoutes: [["FRA"], ["DWC"]] } }
      })
    })
  });
  assert.equal(result.status, "fit");
  assert.match(result.reason, /freighter/i);
});

test("Europe / earlier / freighter request is an OR of preferences", () => {
  const fit = evaluateReciprocal({
    offer: offer({ wanted_text: "EU/something earlier/freighter" }),
    outgoing: outgoing({ route: "FRA", route_codes_json: '["FRA"]' })
  });
  assert.equal(fit.status, "fit");
  assert.match(fit.reason, /Europe/i);

  const conflict = evaluateReciprocal({
    offer: offer({ wanted_text: "EU/something earlier/freighter" }),
    outgoing: outgoing({
      route: "JED",
      route_codes_json: '["JED"]',
      start_date: "2026-12-27",
      end_date: "2026-12-27"
    })
  });
  assert.equal(conflict.status, "conflict");
});

test("'shorter' compares the outgoing trip length with the offered trip", () => {
  const fit = evaluateReciprocal({
    offer: offer({ wanted_text: "for shorter" }),
    outgoing: outgoing({ start_date: "2026-12-22", end_date: "2026-12-23" })
  });
  assert.equal(fit.status, "fit");

  const conflict = evaluateReciprocal({
    offer: offer({ wanted_text: "for shorter" }),
    outgoing: outgoing({ start_date: "2026-12-22", end_date: "2026-12-26" })
  });
  assert.equal(conflict.status, "conflict");
});

test("a landing request requires the outgoing duty to end on the date", () => {
  const wanted = JSON.stringify([wantedDate(23), wantedDate(24)]);
  const fit = evaluateReciprocal({
    offer: offer({
      wanted_text: "after something that lands 23rd or early 24th",
      wanted_dates_json: wanted
    }),
    outgoing: outgoing({ end_date: "2026-12-23" })
  });
  assert.equal(fit.status, "fit");

  const conflict = evaluateReciprocal({
    offer: offer({
      wanted_text: "after something that lands 23rd or early 24th",
      wanted_dates_json: wanted
    }),
    outgoing: outgoing({ start_date: "2026-12-23", end_date: "2026-12-25" })
  });
  assert.equal(conflict.status, "conflict");
});

test("a date-specific request conflicts when the outgoing is another day", () => {
  const result = evaluateReciprocal({
    offer: offer({
      wanted_text: "For something else on 17th",
      wanted_dates_json: JSON.stringify([wantedDate(17)])
    }),
    outgoing: outgoing({
      route: "KHI",
      route_codes_json: '["KHI"]',
      start_date: "2026-12-19",
      end_date: "2026-12-19"
    })
  });
  assert.equal(result.status, "conflict");
  assert.match(result.reason, /19\/12\/2026/);
  assert.match(result.reason, /requested date/i);
});
