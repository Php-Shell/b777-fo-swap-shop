import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-share-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "share-test-secret";
process.env.MARKET_NOW_ISO = "2026-12-09T06:00:00.000Z";

const { initializeDatabase, getDb } = await import("../src/db.js");
const {
  buildRosterShareEmail,
  getRosterShareSettings,
  normalizeRosterShareContacts,
  saveRosterShareSettings
} = await import("../src/rosterShare.js");
initializeDatabase();

const duties = [
  {
    id: 1,
    category: "flight",
    duty_code: "5237",
    flight_number: "237",
    route: "BOS",
    start_date: "2026-12-04",
    end_date: "2026-12-08",
    times_json: '["14:04","08:49"]',
    evidence_json: JSON.stringify({
      evidence: {
        standby: { startDate: "2026-12-04", endDate: "2026-12-04" },
        tripGroup: {
          sourceParts: [
            { date: "2026-12-04", routes: [] },
            { date: "2026-12-05", routes: ["BOS"] }
          ]
        }
      }
    })
  },
  {
    id: 2,
    category: "sim",
    duty_code: null,
    flight_number: null,
    route: null,
    start_date: "2026-12-11",
    end_date: "2026-12-11",
    times_json: "[]",
    evidence_json: "{}"
  }
];

test("share contacts validate roles, dedupe emails and enforce the limit", () => {
  const result = normalizeRosterShareContacts([
    { email: "A@Example.com", role: "partner" },
    { email: "a@example.com", role: "friend" },
    { email: "b@example.com", role: "family" },
    { email: "c@example.com", role: "children" },
    { email: "d@example.com", role: "friend" },
    { email: "e@example.com", role: "family" },
    { email: "f@example.com", role: "partner" }
  ]);
  assert.equal(result.error, undefined);
  assert.equal(result.contacts.length, 5);
  assert.equal(result.contacts[0].email, "a@example.com");
  assert.equal(result.contacts[0].role, "partner");
  assert.equal(normalizeRosterShareContacts([{ email: "bad", role: "friend" }]).error, "invalid_email");
  assert.equal(
    normalizeRosterShareContacts([{ email: "a@b.com", role: "boss" }]).error,
    "invalid_role"
  );
  assert.equal(normalizeRosterShareContacts([]).error, "no_recipients");
});

test("children email uses dad/mom and includes the calendar and duties", () => {
  const result = buildRosterShareEmail({
    userName: "Alain H",
    role: "children",
    gender: "male",
    monthKey: "2026-12",
    monthLabel: "December 2026",
    duties
  });
  assert.equal(result.fromName, "Dad");
  assert.match(result.subject, /Dad/);
  assert.match(result.subject, /December 2026/);
  assert.match(result.html, /A roster from Dad/);
  assert.match(result.text, /Alain H's December 2026 schedule/);
  assert.match(result.html, /237 BOS/);
  assert.doesNotMatch(result.html, /5237 BOS/);
  assert.match(result.html, /SIM/);
  assert.match(result.html, /14:04–08:49/);
  assert.match(result.html, /Flight date: 05\/12\/2026/);
  assert.doesNotMatch(result.html, /Airlabs/i);
  assert.match(result.html, /SBY 04\/12\/2026/);
  assert.match(result.html, /table-layout:fixed/);
  assert.match(result.html, /height:74px/);
  assert.match(result.text, /December 2026 calendar/);
  assert.match(result.text, /Lots of love,\nDad/);
});

test("calendar shows destination codes (one per line) and strips 5/8 prefixes", () => {
  const result = buildRosterShareEmail({
    role: "family",
    gender: "male",
    monthKey: "2026-12",
    monthLabel: "December 2026",
    duties: [
      {
        id: 10,
        category: "flight",
        duty_code: "5237",
        flight_number: "237",
        route: "ATH-EWR-ATH",
        start_date: "2026-12-10",
        end_date: "2026-12-12",
        times_json: "[]",
        evidence_json: "{}"
      },
      {
        id: 11,
        category: "flight",
        duty_code: "8238",
        flight_number: "238",
        route: "DXB-ATH-DWC",
        start_date: "2026-12-15",
        end_date: "2026-12-16",
        times_json: "[]",
        evidence_json: "{}"
      }
    ]
  });
  assert.match(result.html, /237 ATH-EWR-ATH/);
  assert.match(result.html, /238 DXB-ATH-DWC/);
  assert.doesNotMatch(result.html, />5237</);
  assert.doesNotMatch(result.html, />8238</);
  assert.match(result.html, />EWR</);
  assert.match(result.html, />ATH</);
  assert.match(result.html, />DWC</);
});

test("non-children emails sign as Your favorite pilot", () => {
  const result = buildRosterShareEmail({
    userName: "Alain H",
    role: "friend",
    gender: "male",
    monthKey: "2026-12",
    monthLabel: "December 2026",
    duties
  });
  assert.equal(result.fromName, "Your favorite pilot");
  assert.match(result.subject, /Your favorite pilot/);
  assert.match(result.html, /A roster from Your favorite pilot/);
  assert.match(result.text, /See you soon,\nYour favorite pilot/);
});

test("numeric usernames are not shown as a sender name", () => {
  const result = buildRosterShareEmail({
    userName: "607781",
    role: "friend",
    gender: "male",
    monthKey: "2026-12",
    monthLabel: "December 2026",
    duties
  });
  assert.doesNotMatch(result.html, /607781/);
  assert.match(result.text, /I'm sharing my December 2026 roster/);
});

test("share settings persist contacts and gender", () => {
  const contacts = [{ email: "family@example.com", role: "family" }];
  saveRosterShareSettings(getDb(), 1, { contacts, gender: "female" });
  const settings = getRosterShareSettings(getDb(), 1);
  assert.deepEqual(settings.contacts, contacts);
  assert.equal(settings.gender, "female");
});

test("female children email uses mom", () => {
  const result = buildRosterShareEmail({
    userName: "Alain H",
    role: "children",
    gender: "female",
    monthKey: "2026-12",
    monthLabel: "December 2026",
    duties
  });
  assert.equal(result.fromName, "Mom");
  assert.match(result.html, /A roster from Mom/);
});
