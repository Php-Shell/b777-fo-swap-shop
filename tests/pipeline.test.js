import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-swap-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.AUTO_PUBLISH = "false";
process.env.IMPLICIT_SINGLE_CROP_OFFER = "false";
process.env.SESSION_SECRET = "test-secret";
// Keep date-sensitive pipeline fixtures stable as real time passes.
process.env.MARKET_NOW_ISO = "2026-12-09T06:00:00.000Z";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { createSource } = await import("../src/ingest.js");
const { chooseOfferDuties, countRosterDuties, evaluateRosterMonth, processSource } = await import(
  "../src/pipeline/process.js"
);
const {
  applyFlightIconTypes,
  attachUlorRestDays,
  attachUlorStandbys,
  groupCalendarTrips,
  numericDayTokens,
  parseLayout
} = await import("../src/pipeline/layout.js");
const { dateToIso, parseDateText } = await import("../src/pipeline/dates.js");
const { detectCompensation } = await import("../src/pipeline/intent.js");
const { parseDutyCodeInput } = await import("../src/validation.js");
const { extractStaffIds } = await import("../src/pipeline/staffIds.js");
const { evaluateIncomingAgainstRoster, evaluateOfferForUser } = await import("../src/pipeline/matching.js");
const { applyTripDetailCard } = await import("../src/pipeline/detailCard.js");
const { trimContextDuties } = await import("../src/pipeline/context.js");
const { dedupeMarketRows } = await import("../src/pipeline/marketDedupe.js");
const { classifyIntent, extractWantedDetails } = await import("../src/pipeline/intent.js");
const { calendarResult, listResult, ocrResult, singleResult, token } = await import("./helpers.js");

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

let counter = 0;
function unique(prefix) {
  counter += 1;
  return `${prefix}-${counter}`;
}

function fakeMedia(id, sha = null) {
  return {
    sha256: sha || `sha-${id}`.padEnd(64, "0").slice(0, 64),
    path: path.join(dataDir, "media", `fake-${id}.png`),
    mime: "image/png",
    width: 1000,
    height: 800,
    phash: "0123456789abcdef"
  };
}

function createImageSource({ senderKey, caption, result, id = unique("img"), adapter = "demo", sha = null }) {
  const externalMessageId = id;
  const created = createSource({
    adapter,
    groupKey: "test-group",
    groupName: "B777 FO swap shop",
    externalMessageId,
    senderKey,
    senderLabel: "Test member",
    occurredAt: nowIso(),
    caption,
    media: fakeMedia(externalMessageId, sha),
    sourceKind: "market"
  });
  return { sourceId: created.sourceId, externalMessageId, media: fakeMedia(externalMessageId, sha) };
}

function runner(result) {
  return async () => ({ key: unique("cache"), result, cacheHit: false });
}

function noStaffSingle() {
  return ocrResult([
    token("THU 17 DEC 2026", 100, 100, 400, 32),
    token("045 - FRA", 100, 210, 300, 44),
    token("07:30 - 18:45", 100, 300, 300, 28)
  ]);
}

async function processImage(source, result) {
  return processSource(source.sourceId, { ocrRunner: runner(result) });
}

function offersForSource(sourceId) {
  return getDb().prepare("SELECT * FROM offers WHERE source_id = ? ORDER BY id").all(sourceId);
}

function offersForSender(senderKey) {
  return getDb().prepare("SELECT * FROM offers WHERE sender_key = ? ORDER BY id").all(senderKey);
}

test("late staff ID attaches to exactly one pending post despite another sender intervening", async () => {
  const sender = unique("sender");
  const first = createImageSource({
    senderKey: sender,
    caption: "Offering my 045 FRA on Thu 17 Dec 2026.",
    result: noStaffSingle()
  });
  await processImage(first, noStaffSingle());
  const before = offersForSource(first.sourceId);
  assert.equal(before.length, 1);
  assert.equal(before[0].staff_id_id, null);

  const other = createImageSource({
    senderKey: unique("other-sender"),
    caption: "Offering my 333 MNL on Sun 20 Dec 2026.",
    result: ocrResult([
      token("SUN 20 DEC 2026", 100, 100, 400, 32),
      token("333 - MNL", 100, 210, 300, 44)
    ])
  });
  await processImage(other, ocrResult([
    token("SUN 20 DEC 2026", 100, 100, 400, 32),
    token("333 - MNL", 100, 210, 300, 44)
  ]));

  const followup = createSource({
    adapter: "demo",
    groupKey: "test-group",
    groupName: "B777 FO swap shop",
    externalMessageId: unique("late-id"),
    senderKey: sender,
    senderLabel: "Test member",
    occurredAt: nowIso(),
    caption: "Staff ID follow-up 004521.",
    sourceKind: "market"
  });
  await processSource(followup.sourceId);
  const after = offersForSource(first.sourceId);
  assert.notEqual(after[0].staff_id_id, null);
  const staff = getDb().prepare("SELECT * FROM staff_ids WHERE id = ?").get(after[0].staff_id_id);
  assert.equal(staff.normalized_value, "004521");
  assert.equal(offersForSource(other.sourceId)[0].staff_id_id, null);
});

test("follow-up staff text processed before the image still completes the offer", async () => {
  const sender = unique("early-followup");
  const image = createImageSource({
    senderKey: sender,
    caption: "Weekend in Shanghai",
    result: noStaffSingle()
  });
  const followup = createSource({
    adapter: "demo",
    groupKey: "test-group",
    groupName: "B777 FO swap shop",
    externalMessageId: unique("early-followup-id"),
    senderKey: sender,
    senderLabel: "Test member",
    occurredAt: nowIso(),
    caption: "458475",
    sourceKind: "market"
  });
  await processSource(followup.sourceId);
  assert.equal(offersForSource(followup.sourceId).length, 0);
  await processImage(image, noStaffSingle());
  const offer = offersForSource(image.sourceId)[0];
  assert.ok(offer);
  assert.notEqual(offer.staff_id_id, null);
  const staff = getDb().prepare("SELECT * FROM staff_ids WHERE id = ?").get(offer.staff_id_id);
  assert.equal(staff.normalized_value, "458475");
  assert.equal(staff.origin, "followup");
  const followupSource = getDb().prepare("SELECT intent FROM sources WHERE id = ?").get(followup.sourceId);
  assert.equal(followupSource.intent, "staff_followup");
});

test("late staff ID also completes an already-active post", async () => {
  const sender = unique("active-followup");
  const first = createImageSource({
    senderKey: sender,
    caption: "Offering my 045 FRA on Thu 17 Dec 2026.",
    result: noStaffSingle()
  });
  await processImage(first, noStaffSingle());
  getDb().prepare("UPDATE offers SET status = 'active' WHERE source_id = ?").run(first.sourceId);
  const followup = createSource({
    adapter: "demo",
    groupKey: "test-group",
    groupName: "B777 FO swap shop",
    externalMessageId: unique("active-followup-id"),
    senderKey: sender,
    senderLabel: "Test member",
    occurredAt: nowIso(),
    caption: "004521",
    sourceKind: "market"
  });
  await processSource(followup.sourceId);
  const offer = offersForSource(first.sourceId)[0];
  assert.notEqual(offer.staff_id_id, null);
  const staff = getDb().prepare("SELECT * FROM staff_ids WHERE id = ?").get(offer.staff_id_id);
  assert.equal(staff.normalized_value, "004521");
});

test("two ambiguous pending posts from one sender do not receive a guessed staff ID", async () => {
  const sender = unique("ambiguous");
  const first = createImageSource({
    senderKey: sender,
    caption: "Offering 045 FRA 17 Dec 2026.",
    result: noStaffSingle()
  });
  await processImage(first, noStaffSingle());
  const second = createImageSource({
    senderKey: sender,
    caption: "Offering 333 MNL 20 Dec 2026.",
    result: ocrResult([
      token("SUN 20 DEC 2026", 100, 100, 400, 32),
      token("333 - MNL", 100, 210, 300, 44)
    ])
  });
  await processImage(second, ocrResult([
    token("SUN 20 DEC 2026", 100, 100, 400, 32),
    token("333 - MNL", 100, 210, 300, 44)
  ]));
  const followup = createSource({
    adapter: "demo",
    groupKey: "test-group",
    externalMessageId: unique("ambiguous-follow"),
    senderKey: sender,
    occurredAt: nowIso(),
    caption: "004521",
    sourceKind: "market"
  });
  await processSource(followup.sourceId);
  const rows = offersForSender(sender);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((offer) => offer.staff_id_id === null));
  const source = getDb().prepare("SELECT status FROM sources WHERE id = ?").get(followup.sourceId);
  assert.equal(source.status, "needs_review");
});

test("date fit distinguishes containment direction", () => {
  const outgoing = {
    id: 10,
    category: "flight",
    start_date: "2026-12-21",
    end_date: "2026-12-21"
  };
  const inside = evaluateIncomingAgainstRoster({
    incoming: { start_date: "2026-12-20", end_date: "2026-12-22" },
    knownDuties: [outgoing],
    outgoing,
    coverage: { start: "2026-12-20", end: "2026-12-22" }
  });
  assert.equal(inside.status, "fit");

  const contained = evaluateIncomingAgainstRoster({
    incoming: { start_date: "2026-12-21", end_date: "2026-12-21" },
    knownDuties: [
      {
        id: 11,
        category: "flight",
        start_date: "2026-12-20",
        end_date: "2026-12-22"
      }
    ],
    outgoing: {
      id: 11,
      category: "flight",
      start_date: "2026-12-20",
      end_date: "2026-12-22"
    }
  });
  assert.equal(contained.status, "possible");

  const usesDayOff = evaluateIncomingAgainstRoster({
    incoming: { start_date: "2026-12-20", end_date: "2026-12-22" },
    knownDuties: [
      outgoing,
      {
        id: 12,
        category: "off",
        start_date: "2026-12-20",
        end_date: "2026-12-20"
      }
    ],
    outgoing,
    coverage: { start: "2026-12-20", end: "2026-12-22" }
  });
  assert.equal(usesDayOff.status, "possible");
  assert.match(usesDayOff.reason, /possible fit/i);
});

test("a market duty entirely inside days off is a conflict, not a fit", () => {
  const result = evaluateIncomingAgainstRoster({
    incoming: { start_date: "2026-12-09", end_date: "2026-12-09" },
    knownDuties: [
      {
        id: 1,
        category: "off",
        start_date: "2026-12-09",
        end_date: "2026-12-09"
      }
    ],
    outgoing: null
  });
  assert.equal(result.status, "conflict");
  assert.equal(result.reason, "This duty would eat your days off.");
});

test("a market duty overlapping a SIM is a clear conflict", () => {
  const result = evaluateIncomingAgainstRoster({
    incoming: { start_date: "2026-12-11", end_date: "2026-12-11" },
    knownDuties: [
      {
        id: 2,
        category: "sim",
        start_date: "2026-12-11",
        end_date: "2026-12-11"
      }
    ],
    outgoing: null
  });
  assert.equal(result.status, "conflict");
  assert.match(result.reason, /replace your SIM/);
});

test("multiple high-confidence flights without a specific mention become separate offers", async () => {
  const result = ocrResult([
    token("Sun 13 Dec - Sun 13 Dec", 50, 60, 500, 30),
    token("618-A-SKT", 50, 120, 260, 30),
    token("Mon 14 Dec", 50, 260, 260, 30),
    token("Tue 15 Dec - Thu 17 Dec", 50, 420, 500, 30),
    token("304 -PVG", 50, 480, 260, 30)
  ]);
  const source = createImageSource({
    senderKey: unique("multi-flight"),
    caption: "For anything else. 457021",
    result
  });
  await processImage(source, result);
  const offers = offersForSource(source.sourceId);
  assert.equal(offers.length, 2);
  assert.ok(offers.every((offer) => offer.status === "pending"));
  assert.ok(
    offers.every((offer) => offer.auto_publish_blocked_reason === "automatic_publishing_disabled")
  );
  const staffValues = offers.map((offer) =>
    getDb().prepare("SELECT normalized_value FROM staff_ids WHERE id = ?").get(offer.staff_id_id).normalized_value
  );
  assert.deepEqual([...new Set(staffValues)], ["457021"]);
  const sourceRow = getDb().prepare("SELECT status, intent FROM sources WHERE id = ?").get(source.sourceId);
  assert.equal(sourceRow.status, "parsed");
  assert.equal(sourceRow.intent, "offered");
});

test("changed conditions are a revision, not a duplicate discard", async () => {
  const sender = unique("revision");
  const first = createImageSource({
    senderKey: sender,
    caption: "Offering 045 FRA 17 Dec 2026. Looking for GIG.",
    result: noStaffSingle()
  });
  await processImage(first, noStaffSingle());
  const firstOffer = offersForSource(first.sourceId)[0];
  const second = createImageSource({
    senderKey: sender,
    caption: "Offering 045 FRA 17 Dec 2026. Looking for MNL. Ideally 18-19 Dec only.",
    result: noStaffSingle()
  });
  await processImage(second, noStaffSingle());
  const both = offersForSender(sender);
  assert.equal(both.length, 2);
  const revision = both.find((offer) => offer.id !== firstOffer.id);
  assert.equal(revision.revision_of_offer_id, firstOffer.id);
});

test("a repost with a staff ID merges into a staff-less unclear offer and upgrades it", async () => {
  const sender = unique("staff-less-merge");
  const durOnly = ocrResult([
    token("B777 FO ROSTER - DECEMBER 2026", 50, 40, 500, 34),
    token("TUE 15 DEC 2026", 50, 130, 300, 30),
    token("775", 420, 130, 60, 26),
    token("DUR", 620, 130, 60, 26),
    token("FRI 18 DEC 2026", 50, 220, 300, 30),
    token("OFF", 420, 220, 60, 26)
  ]);
  const twoFlights = ocrResult([
    token("B777 FO ROSTER - DECEMBER 2026", 50, 40, 500, 34),
    token("FRI 11 DEC 2026", 50, 130, 300, 30),
    token("065", 420, 130, 60, 26),
    token("STN", 620, 130, 60, 26),
    token("TUE 15 DEC 2026", 50, 220, 300, 30),
    token("775", 420, 220, 60, 26),
    token("DUR", 620, 220, 60, 26),
    token("FRI 18 DEC 2026", 50, 310, 300, 30),
    token("OFF", 420, 310, 60, 26)
  ]);
  const first = createImageSource({ senderKey: sender, caption: "DUR", result: durOnly });
  await processImage(first, durOnly);
  const firstOffer = offersForSource(first.sourceId)[0];
  assert.ok(firstOffer);
  assert.equal(firstOffer.status, "needs_review");
  const second = createImageSource({ senderKey: sender, caption: "For TA 607558", result: twoFlights });
  await processImage(second, twoFlights);
  const offers = offersForSender(sender);
  const merged = offers.find((offer) => offer.id === firstOffer.id);
  assert.ok(merged);
  assert.notEqual(merged.status, "needs_review");
  assert.ok(!String(merged.auto_publish_blocked_reason || "").includes("staff_id_conflict"));
  const staff = getDb()
    .prepare("SELECT normalized_value FROM staff_ids WHERE id = ?")
    .get(merged.staff_id_id);
  assert.equal(staff?.normalized_value, "607558");
  assert.ok(offers.some((offer) => offer.status !== "needs_review"));
});

test("a rest-day lead-in difference is the same offer, not a duplicate", async () => {
  const sender = unique("rest-day-merge");
  const withRest = ocrResult([
    token("Sun 13 Dec - Tue 15 Dec", 50, 60, 430, 30),
    token("772 - CPT", 50, 130, 300, 30)
  ]);
  const withoutRest = ocrResult([
    token("Mon 14 Dec - Tue 15 Dec", 50, 60, 430, 30),
    token("772 - CPT", 50, 130, 300, 30)
  ]);
  const first = createImageSource({
    senderKey: sender,
    caption: "Offering my 772 CPT swap.",
    result: withRest
  });
  await processImage(first, withRest);
  const before = offersForSource(first.sourceId);
  assert.equal(before.length, 1);

  const second = createImageSource({
    senderKey: sender,
    caption: "Offering my 772 CPT swap.",
    result: withoutRest
  });
  await processImage(second, withoutRest);
  // The second post links to the first offer instead of publishing a duplicate.
  assert.equal(offersForSource(second.sourceId).length, 0);
  const links = getDb()
    .prepare("SELECT relation FROM offer_sources WHERE offer_id = ? AND source_id = ?")
    .all(before[0].id, second.sourceId);
  assert.equal(links.length, 1);
  assert.equal(links[0].relation, "repost");
});

test("identical image bytes from different posters never auto-merge", async () => {
  const sharedSha = "a".repeat(64);
  const first = createImageSource({
    senderKey: unique("poster-a"),
    caption: "Offering 045 FRA 17 Dec 2026.",
    result: noStaffSingle(),
    sha: sharedSha
  });
  await processImage(first, noStaffSingle());
  const second = createImageSource({
    senderKey: unique("poster-b"),
    caption: "Offering 045 FRA 17 Dec 2026.",
    result: noStaffSingle(),
    sha: sharedSha
  });
  await processImage(second, noStaffSingle());
  assert.equal(offersForSource(first.sourceId).length, 1);
  assert.equal(offersForSource(second.sourceId).length, 1);
});

test("unambiguous quoted withdrawal closes the offer", async () => {
  const sender = unique("withdraw");
  const first = createImageSource({
    senderKey: sender,
    caption: "Offering 045 FRA 17 Dec 2026.",
    result: noStaffSingle()
  });
  await processImage(first, noStaffSingle());
  const offer = offersForSource(first.sourceId)[0];
  const withdrawal = createSource({
    adapter: "demo",
    groupKey: "test-group",
    externalMessageId: unique("withdraw-msg"),
    senderKey: sender,
    occurredAt: nowIso(),
    quotedExternalId: first.externalMessageId,
    caption: "Taken, no longer available.",
    sourceKind: "market"
  });
  await processSource(withdrawal.sourceId);
  const after = getDb().prepare("SELECT status, withdrawn_at FROM offers WHERE id = ?").get(offer.id);
  assert.equal(after.status, "withdrawn");
  assert.ok(after.withdrawn_at);
});

test("message IDs prevent replay and duplicate queue jobs", () => {
  const id = unique("replay");
  const input = {
    adapter: "demo",
    groupKey: "replay-group",
    externalMessageId: id,
    senderKey: "demo:replay",
    occurredAt: nowIso(),
    caption: "Offering 045 FRA 17 Dec.",
    media: fakeMedia(id),
    sourceKind: "market"
  };
  const first = createSource(input);
  const second = createSource(input);
  assert.equal(first.inserted, true);
  assert.equal(second.inserted, false);
  const count = getDb().prepare("SELECT COUNT(*) AS n FROM sources WHERE external_message_id = ?").get(id).n;
  assert.equal(count, 1);
  const jobs = getDb().prepare("SELECT COUNT(*) AS n FROM queue_jobs WHERE source_id = ?").get(first.sourceId).n;
  assert.equal(jobs, 1);
});

test("conflicting staff IDs block confidence and require review", async () => {
  const source = createImageSource({
    senderKey: unique("conflict"),
    caption: "Offering my 045 FRA 17 Dec 2026. Staff 998877.",
    result: singleResult()
  });
  await processImage(source, singleResult());
  const offer = offersForSource(source.sourceId)[0];
  assert.equal(offer.status, "needs_review");
  assert.equal(offer.attribution_status, "conflicting");
  assert.equal(offer.staff_id_id, null);
  const conflicts = getDb()
    .prepare("SELECT COUNT(*) AS n FROM staff_ids WHERE source_id = ? AND status = 'conflicting'")
    .get(source.sourceId).n;
  assert.equal(conflicts, 2);
});

test("captionless single crop stays in review while the implied-offer rule is off", async () => {
  const source = createImageSource({
    senderKey: unique("captionless"),
    caption: "",
    result: singleResult()
  });
  await processImage(source, singleResult());
  const offer = offersForSource(source.sourceId)[0];
  assert.equal(offer.status, "needs_review");
  assert.match(offer.auto_publish_blocked_reason, /captionless_single_crop/);
  const sourceRow = getDb().prepare("SELECT status FROM sources WHERE id = ?").get(source.sourceId);
  assert.equal(sourceRow.status, "needs_review");
});

test("a captionless multi-flight roster creates one offer per identified flight", async () => {
  const tokens = [token("DECEMBER 2026", 40, 40, 260, 30)];
  const dates = [
    ["THU 17 DEC 2026", "045", "FRA"],
    ["FRI 18 DEC 2026", "OFF", ""],
    ["SAT 19 DEC 2026", "112", "GIG-EZE-GIG"],
    ["SUN 20 DEC 2026", "333", "MNL"],
    ["MON 21 DEC 2026", "TRAINING", "SIM"]
  ];
  dates.forEach((row, index) => {
    const y = 130 + index * 100;
    tokens.push(token(row[0], 40, y, 260, 24));
    tokens.push(token(row[1], 400, y, 90, 24));
    if (row[2]) tokens.push(token(row[2], 560, y, 220, 24));
  });
  const result = ocrResult(tokens);
  const source = createImageSource({ senderKey: unique("month"), caption: "", result });
  await processImage(source, result);
  const offers = offersForSource(source.sourceId);
  assert.equal(offers.length, 3);
  assert.ok(offers.every((offer) => offer.status !== "needs_review"));
  const sourceRow = getDb().prepare("SELECT status FROM sources WHERE id = ?").get(source.sourceId);
  assert.equal(sourceRow.status, "parsed");
});

test("a staff number in the WhatsApp member tag is used", () => {
  const tagged = extractStaffIds({ senderTag: "John Smith · Sn: 453685" });
  assert.equal(tagged.status, "accepted");
  assert.equal(tagged.selected.normalizedValue, "453685");
  const conflicting = extractStaffIds({ caption: "LED 123456", senderTag: "Sn: 654321" });
  assert.equal(conflicting.status, "conflicting");
});

test("private roster month validation accepts current and next, rejects past", () => {
  const source = { occurred_at: "2026-12-05T10:00:00.000Z" };
  const current = evaluateRosterMonth({
    source,
    parsed: {
      context: {
        month: 12,
        year: 2026,
        detectedMonth: 12,
        detectedYear: 2026
      },
      duties: [{ startDate: "2026-12-05", endDate: "2026-12-08" }]
    },
    requestedMonth: null
  });
  assert.equal(current.ok, true);
  assert.equal(current.monthKey, "2026-12");

  const past = evaluateRosterMonth({
    source,
    parsed: {
      context: {
        month: 11,
        year: 2026,
        detectedMonth: 11,
        detectedYear: 2026
      },
      duties: [{ startDate: "2026-11-05", endDate: "2026-11-08" }]
    },
    requestedMonth: null
  });
  assert.equal(past.ok, false);
  assert.equal(past.code, "past_roster_month");

  const next = evaluateRosterMonth({
    source,
    parsed: {
      context: { month: 1, year: 2027, detectedMonth: 1, detectedYear: 2027 },
      duties: [{ startDate: "2027-01-02", endDate: "2027-01-03" }]
    },
    requestedMonth: "2027-01"
  });
  assert.equal(next.ok, true);
  assert.equal(next.monthKey, "2027-01");

  const mismatch = evaluateRosterMonth({
    source,
    parsed: {
      context: { month: 12, year: 2026, detectedMonth: 12, detectedYear: 2026 },
      duties: [{ startDate: "2026-12-05", endDate: "2026-12-08" }]
    },
    requestedMonth: "2027-01"
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, "roster_month_mismatch");

  const croppedStrip = evaluateRosterMonth({
    source,
    parsed: {
      context: { month: 12, year: 2026, inferredFromReference: true },
      evidence: { calendarStrip: true },
      duties: [{ startDate: "2026-12-05", endDate: "2026-12-08" }]
    },
    requestedMonth: null
  });
  // The month is inferred from the calendar days even when the header is
  // cropped, as long as it resolves to the current or next month.
  assert.equal(croppedStrip.ok, true);
  assert.equal(croppedStrip.monthKey, "2026-12");
});

test("a next-month roster is inferred even when the year looks stale", () => {
  const result = evaluateRosterMonth({
    source: { occurred_at: "2026-12-15T10:00:00.000Z" },
    parsed: {
      context: { month: 1, year: 2026, detectedMonth: 1, detectedYear: null },
      duties: [{ startDate: "2026-01-04", endDate: "2026-01-05" }]
    },
    requestedMonth: null
  });
  assert.equal(result.ok, true);
  assert.equal(result.monthKey, "2027-01");
});

test("five-digit flight codes keep the trip on its first flight day", async () => {
  const result = ocrResult([
    token("Tue 22 Dec", 50, 60, 220, 30),
    token("Wed 23 Dec - Thu 24 Dec", 50, 180, 430, 30),
    token("81451- AMS", 50, 250, 300, 30)
  ]);
  const source = createImageSource({
    senderKey: unique("rest-day"),
    caption: "435309",
    result
  });
  await processImage(source, result);
  const offers = offersForSource(source.sourceId);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].status, "pending");
  assert.doesNotMatch(
    offers[0].auto_publish_blocked_reason || "",
    /duty not identifiable|unknown|uncertain/
  );
  const duty = getDb()
    .prepare("SELECT * FROM duties WHERE source_id = ? AND kind = 'offer_duty'")
    .get(source.sourceId);
  assert.equal(duty.duty_code, "81451");
  assert.equal(duty.route, "AMS");
  assert.equal(duty.category, "flight");
  assert.equal(duty.start_date, "2026-12-23");
  assert.equal(duty.end_date, "2026-12-24");
});

test("safety pilot suffix stays in the flight number", async () => {
  const result = ocrResult([
    token("Sun 27 Dec - Mon 28 Dec", 50, 60, 430, 30),
    token("508-A -BOM", 50, 180, 300, 30)
  ]);
  const source = createImageSource({
    senderKey: unique("safety-pilot"),
    caption: "Offering my 508-A BOM",
    result
  });
  await processImage(source, result);
  const duty = getDb()
    .prepare("SELECT * FROM duties WHERE source_id = ? AND kind = 'offer_duty'")
    .get(source.sourceId);
  assert.equal(duty.duty_code, "508-A");
  assert.equal(duty.route, "BOM");
  assert.equal(parseDutyCodeInput("508-a"), "508-A");
  assert.throws(() => parseDutyCodeInput("1234567"), /invalid_duty_code/);
});

test("a four-row headerless calendar is read as a calendar grid", () => {
  const tokens = [];
  const rows = [
    { y: 60, cells: [["8", 1], ["9", 2], ["10", 3], ["11", 4], ["12", 5], ["13", 6]] },
    { y: 220, cells: [["14", 0], ["15", 1], ["16", 2], ["17", 3], ["18", 4], ["19", 5], ["20", 6]] },
    { y: 380, cells: [["21", 0], ["22", 1], ["23", 2], ["24", 3], ["25", 4], ["26", 5], ["27", 6]] },
    { y: 540, cells: [["28", 0], ["29", 1], ["30", 2], ["31", 3], ["2", 5], ["3", 6]] }
  ];
  for (const row of rows) {
    for (const [day, col] of row.cells) {
      tokens.push(token(day, 100 + col * 140, row.y, 32, 26));
    }
  }
  tokens.push(token("CPT", 100, 300, 60, 26));
  tokens.push(token("DXB", 240, 300, 60, 26));
  const layout = parseLayout(
    ocrResult(tokens, {
      width: 1100,
      height: 650,
      colorMarks: [
        { box: { x: 940, y: 100, width: 30, height: 30 }, color: "#138e13", area: 900 }
      ]
    }),
    { referenceDate: "2026-12-05T00:00:00.000Z" }
  );
  assert.equal(layout.layoutType, "calendar");
  assert.equal(layout.context.year, 2026);
  assert.equal(layout.context.month, 12);
  assert.equal(layout.context.patternConfirmed, true);
  const cpt = layout.duties.find((duty) => duty.route === "CPT");
  assert.ok(cpt);
  assert.equal(cpt.startDate, "2026-12-14");
  assert.equal(cpt.endDate, "2026-12-16");
});

test("a matching trip detail card supplies flight number and times", () => {
  const ocr = ocrResult([
    token("770-CPT", 50, 60, 200, 30),
    token("Operating EK 0770", 50, 100, 300, 30),
    token("DXB CPT", 50, 140, 300, 30),
    token("14DeC-09:10 14Dec-16:45", 50, 180, 500, 30),
    token("Reporting time 14DeC-07:45", 50, 220, 500, 30)
  ]);
  const parsed = {
    context: { year: 2026, month: 12 },
    duties: [
      {
        category: "flight",
        dutyCode: null,
        route: "CPT",
        routeCodes: ["CPT"],
        startDate: "2026-12-14",
        endDate: "2026-12-16",
        times: [],
        confidence: 0.7,
        evidence: {}
      }
    ]
  };
  applyTripDetailCard(parsed, ocr, "2026-12-05T00:00:00.000Z");
  assert.equal(parsed.duties[0].dutyCode, "770");
  assert.deepEqual(parsed.duties[0].times, ["09:10", "16:45"]);
  assert.equal(parsed.duties[0].evidence.detailCard.reportingTime, "07:45");
});

test("for anything is offered language", () => {
  const intent = classifyIntent(
    "770 Cape Town for anything - can use off days either side. 492379",
    { dutyCount: 5, hasImage: true }
  );
  assert.equal(intent.intent, "offered");
});

test("a headerless calendar strip becomes one ordered trip", () => {
  const tokens = [];
  for (let day = 21; day <= 27; day += 1) {
    tokens.push(token(String(day), 40 + (day - 21) * 160, 60, 32, 26));
  }
  tokens.push(token("GIG", 205, 250, 60, 26));
  tokens.push(token("EZE", 365, 250, 60, 26));
  tokens.push(token("GIG", 525, 250, 60, 26));
  tokens.push(token("DXB", 845, 250, 60, 26));
  const result = ocrResult(tokens, {
    width: 1200,
    height: 400,
    colorMarks: [
      { box: { x: 40, y: 100, width: 30, height: 30 }, color: "#28686f", area: 900 }
    ]
  });
  const layout = parseLayout(result, { referenceDate: "2026-12-05T00:00:00.000Z" });
  assert.equal(layout.layoutType, "calendar");
  assert.equal(layout.duties.length, 1);
  const trip = layout.duties[0];
  assert.equal(trip.startDate, "2026-12-22");
  assert.equal(trip.endDate, "2026-12-27");
  assert.equal(trip.dutyCode, null);
  assert.equal(trip.route, "GIG–EZE–GIG");
  assert.deepEqual(trip.routeCodes, ["GIG", "EZE", "GIG"]);
  assert.equal(trip.category, "flight");
  assert.equal(trip.uncertain, false);
  assert.equal(trip.evidence.stripGroup.droppedBase, "DXB");
});

test("a strip across two calendar rows still reads as one trip", () => {
  const tokens = [];
  [24, 25, 26, 27, 28, 29, 30].forEach((day, index) => {
    tokens.push(token(String(day), 40 + index * 150, 60, 32, 26));
  });
  [31, 1, 2, 3].forEach((day, index) => {
    tokens.push(token(String(day), 40 + index * 150, 260, 32, 26));
  });
  tokens.push(token("GIG", 190, 160, 60, 26));
  tokens.push(token("EZE", 340, 160, 60, 26));
  tokens.push(token("DXB", 640, 160, 60, 26));
  const layout = parseLayout(ocrResult(tokens, { width: 1100, height: 500 }), {
    referenceDate: "2026-12-20T00:00:00.000Z"
  });
  assert.equal(layout.layoutType, "calendar");
  assert.equal(layout.duties.length, 1);
  const trip = layout.duties[0];
  assert.equal(trip.startDate, "2026-12-25");
  assert.equal(trip.endDate, "2026-12-29");
  assert.equal(trip.route, "GIG–EZE");
});

test("a redacted strip keeps only the visible trips", () => {
  const ocr = JSON.parse(
    fs.readFileSync(new URL("./fixtures/offer97-ocr.json", import.meta.url), "utf8")
  );
  const layout = parseLayout(ocr, {
    referenceDate: "2026-12-05T10:17:32.000Z",
    extendRestDays: true
  });
  assert.equal(layout.layoutType, "calendar");
  assert.deepEqual(
    layout.duties.map((duty) => ({
      route: duty.route,
      start: duty.startDate,
      end: duty.endDate
    })),
    [
      { route: "SZX", start: "2026-12-15", end: "2026-12-17" },
      { route: "GVA", start: "2026-12-31", end: "2027-01-02" }
    ]
  );
});

test("an SBY before a ULR trip becomes the trip's first day", () => {
  const parsed = {
    duties: [
      {
        category: "sby",
        startDate: "2026-12-05",
        endDate: "2026-12-05",
        weekday: "Sat",
        dateParts: { year: 2026, month: 12, day: 5 },
        bbox: { x: 0, y: 0, width: 100, height: 100 },
        evidence: { rawText: "5 SBY" }
      },
      {
        category: "flight",
        routeCodes: ["BOS"],
        startDate: "2026-12-06",
        endDate: "2026-12-08",
        weekday: "Sun",
        dateParts: { year: 2026, month: 12, day: 6, endYear: 2026, endMonth: 12, endDay: 8 },
        bbox: { x: 100, y: 0, width: 300, height: 100 },
        evidence: {
          tripGroup: {
            sourceParts: [
              { date: "2026-12-06", routes: ["BOS"] },
              { date: "2026-12-07", routes: ["DXB"] }
            ]
          }
        }
      }
    ]
  };
  attachUlorStandbys(parsed);
  const flight = parsed.duties.find((duty) => duty.category === "flight");
  assert.ok(flight);
  assert.equal(flight.startDate, "2026-12-05");
  assert.equal(flight.endDate, "2026-12-08");
  assert.ok(flight.evidence.tripGroup.sourceParts.some((part) => part.date === "2026-12-05"));
  assert.equal(flight.evidence.standby.startDate, "2026-12-05");
});

test("UI labels are not mistaken for calendar day numbers", () => {
  const mk = (text, x, y) => ({ text, cx: x, cy: y, box: { x, y, width: 20, height: 20 } });
  const tokens = [
    mk("Request(1)", 500, 1800),
    mk("13Dec", 100, 200),
    mk("15", 200, 200),
    mk("3:00", 300, 200),
    mk("1 1", 400, 200),
    mk("07", 500, 200)
  ];
  assert.deepEqual(
    numericDayTokens(tokens, null).map((token) => token.day),
    [15, 11, 7]
  );
});

test("a calendar without a visible day 1 still anchors to the detected month", () => {
  const base = calendarResult();
  const tokens = base.tokens.filter((item) => !/^[12]$/.test(item.text));
  tokens.push(token("Request(1)", 500, 690, 90, 24));
  const parsed = parseLayout(
    { ...base, tokens },
    { referenceDate: "2026-12-15T00:00:00.000Z", extendRestDays: true }
  );
  const flights = parsed.duties.filter((duty) => duty.category === "flight");
  assert.ok(flights.length > 0);
  assert.ok(
    flights.every((duty) => duty.startDate && duty.startDate.startsWith("2026-12-")),
    JSON.stringify(flights.map((duty) => `${duty.route}@${duty.startDate}`))
  );
});

test("a calendar grid never pulls the blank day before a trip into the trip", () => {
  const parsed = parseLayout(calendarResult(), {
    referenceDate: "2026-12-01T00:00:00.000Z",
    extendRestDays: true
  });
  const byRoute = Object.fromEntries(
    parsed.duties
      .filter((duty) => duty.category === "flight")
      .map((duty) => [duty.route, duty.startDate])
  );
  assert.equal(byRoute.FRA, "2026-12-17");
  assert.equal(byRoute["GIG–EZE–GIG"], "2026-12-19");
});

test("XXM and XXC are off-day codes, not flight routes", () => {
  const base = calendarResult();
  const tokens = base.tokens.filter((item) => !/045 FRA/.test(item.text));
  tokens.push(token("XXM", 346, 382, 60, 18));
  const parsed = parseLayout(
    { ...base, tokens },
    { referenceDate: "2026-12-01T00:00:00.000Z" }
  );
  assert.ok(
    !parsed.duties.some(
      (duty) => duty.category === "flight" && /FRA/.test(String(duty.route || ""))
    )
  );
});

test("a marked rest cell before a calendar ULR trip is included", () => {
  const base = calendarResult();
  const restMark = {
    box: { x: 446, y: 356, width: 80, height: 60 },
    color: "#8888ff",
    area: 3000
  };
  const parsed = parseLayout(
    { ...base, color_marks: [restMark] },
    { referenceDate: "2026-12-01T00:00:00.000Z", extendRestDays: true }
  );
  const rest = parsed.restDays.find((item) => item.startDate === "2026-12-18");
  assert.ok(rest);
  assert.equal(rest.explicitRest, true);
  attachUlorRestDays(parsed);
  const gig = parsed.duties.find((duty) => duty.route === "GIG–EZE–GIG");
  assert.equal(gig.startDate, "2026-12-18");
  assert.equal(gig.evidence.restDayBefore.startDate, "2026-12-18");
});

test("a calendar ULR trip includes a rest day and standby but not the day off before them", () => {
  const base = calendarResult();
  const tokens = base.tokens.filter(
    (item) => !/045 FRA/.test(item.text) && !/112 GIG-EZE-GIG/.test(item.text)
  );
  // Dec 16 has a marked rest, Dec 17 is standby, Dec 18 is the ULR flight.
  tokens.push(token("STANDBY FOR ULR1", 346, 382, 90, 18));
  tokens.push(token("112 GIG-EZE-GIG", 446, 382, 92, 16));
  const restMark = {
    box: { x: 246, y: 356, width: 80, height: 60 },
    color: "#8888ff",
    area: 3000
  };
  const parsed = parseLayout(
    { ...base, tokens, color_marks: [restMark] },
    { referenceDate: "2026-12-01T00:00:00.000Z", extendRestDays: true }
  );
  attachUlorStandbys(parsed);
  attachUlorRestDays(parsed);
  const gig = parsed.duties.find((duty) => duty.route === "GIG–EZE–GIG");
  assert.equal(gig.startDate, "2026-12-16");
  assert.equal(gig.evidence.standby.startDate, "2026-12-17");
  assert.equal(gig.evidence.restDayBefore.startDate, "2026-12-16");
});

test("compact list dates with a space before the day are parsed", () => {
  const context = { year: 2026, month: 12 };
  assert.equal(parseDateText("Sun 13Dec", context)[0]?.start.day, 13);
  assert.equal(parseDateText("Fri 11Dec", context)[0]?.start.day, 11);
  assert.equal(parseDateText("Sat12 Dec", context)[0]?.start.day, 12);
});

test("a date-only line before a ULR is not treated as a rest day", () => {
  const parsed = {
    context: { year: 2026, month: 12 },
    restDays: [],
    duties: [
      {
        category: "flight",
        routeCodes: ["BNE"],
        startDate: "2026-12-14",
        endDate: "2026-12-16",
        weekday: "Mon",
        dateParts: { year: 2026, month: 12, day: 14, endYear: 2026, endMonth: 12, endDay: 16 },
        bbox: { x: 160, y: 985, width: 389, height: 220 },
        evidence: {
          rawText: "Sun 13Dec Mon14 Dec-Wed16 Dec 430-BNE",
          dateText: "Mon14 Dec-Wed16 Dec",
          sourceLine: ["Sun 13Dec", "Mon14 Dec-Wed16 Dec", "430-BNE"]
        }
      }
    ]
  };
  attachUlorRestDays(parsed);
  const flight = parsed.duties[0];
  assert.equal(flight.startDate, "2026-12-14");
  assert.equal(flight.endDate, "2026-12-16");
  assert.equal(flight.evidence.restDayBefore, undefined);
  assert.equal(flight.weekday, "Mon");
});

test("the rest day lead-in only extends ULR trips", () => {
  const parsed = {
    context: { year: 2026, month: 12 },
    restDays: [],
    duties: [
      {
        category: "flight",
        routeCodes: ["FRA"],
        startDate: "2026-12-14",
        endDate: "2026-12-16",
        bbox: { x: 0, y: 0, width: 10, height: 10 },
        evidence: {
          dateText: "Mon14 Dec-Wed16 Dec",
          sourceLine: ["Sun 13Dec", "Mon14 Dec-Wed16 Dec"]
        }
      }
    ]
  };
  attachUlorRestDays(parsed);
  assert.equal(parsed.duties[0].startDate, "2026-12-14");
  assert.equal(parsed.duties[0].evidence.restDayBefore, undefined);
});

test("a plain day off before a ULR is not pulled into the trip", () => {
  const parsed = {
    context: { year: 2026, month: 12 },
    restDays: [],
    duties: [
      {
        category: "off",
        startDate: "2026-12-13",
        endDate: "2026-12-13",
        bbox: { x: 0, y: 0, width: 100, height: 40 },
        evidence: { rawText: "Sun 13Dec Day Off" }
      },
      {
        category: "flight",
        routeCodes: ["BNE"],
        startDate: "2026-12-14",
        endDate: "2026-12-16",
        bbox: { x: 0, y: 60, width: 300, height: 100 },
        evidence: { rawText: "430-BNE" }
      }
    ]
  };
  attachUlorRestDays(parsed);
  const flight = parsed.duties.find((duty) => duty.category === "flight");
  assert.equal(flight.startDate, "2026-12-14");
  assert.equal(flight.evidence.restDayBefore, undefined);
});

test("a marked rest day immediately before a ULR trip is included", () => {
  const box = (y) => ({ x: 0, y, width: 10, height: 10 });
  const parsed = {
    context: { year: 2026, month: 12 },
    restDays: [
      {
        startDate: "2026-12-13",
        endDate: "2026-12-13",
        explicitRest: true,
        evidence: { rawText: "REST" }
      }
    ],
    duties: [
      {
        category: "off",
        startDate: "2026-12-12",
        endDate: "2026-12-12",
        bbox: box(0),
        evidence: { rawText: "Day Off" }
      },
      {
        category: "flight",
        routeCodes: ["BNE"],
        startDate: "2026-12-14",
        endDate: "2026-12-16",
        bbox: box(20),
        dateParts: {},
        evidence: { sourceLine: [], dateText: "" }
      }
    ]
  };
  attachUlorRestDays(parsed);
  const flight = parsed.duties.find((duty) => duty.category === "flight");
  assert.equal(flight.startDate, "2026-12-13");
  assert.equal(flight.evidence.restDayBefore.startDate, "2026-12-13");
});

test("only flight duties with a destination and a plane icon get TA/LO", () => {
  const parsed = {
    duties: [
      {
        category: "sim",
        routeCodes: [],
        bbox: { x: 0, y: 0, width: 100, height: 100 },
        evidence: {}
      },
      {
        category: "flight",
        routeCodes: ["DXB"],
        bbox: { x: 0, y: 0, width: 100, height: 100 },
        evidence: {}
      },
      {
        category: "flight",
        routeCodes: ["BOS"],
        startDate: "2026-12-06",
        endDate: "2026-12-08",
        bbox: { x: 100, y: 100, width: 100, height: 100 },
        evidence: {
          tripGroup: { sourceParts: [{ date: "2026-12-06", routes: ["BOS"] }] }
        }
      }
    ]
  };
  applyFlightIconTypes(parsed, [
    { type: "layover", box: { x: 140, y: 140, width: 20, height: 20 } }
  ]);
  assert.equal(parsed.duties[0].flightType, null);
  assert.equal(parsed.duties[1].flightType, null);
  assert.equal(parsed.duties[2].flightType, "LO");
});

test("a standby-for-ULR day becomes the first day of the following flight", () => {
  const ocr = JSON.parse(
    fs.readFileSync(
      new URL("./fixtures/sea-standby-ocr.json", import.meta.url),
      "utf8"
    )
  );
  const layout = parseLayout(ocr, {
    referenceDate: "2026-12-05T09:08:42.000Z",
    extendRestDays: true
  });
  const sea = layout.duties.find(
    (duty) => duty.category === "flight" && duty.route === "SEA"
  );
  assert.ok(sea);
  assert.equal(sea.startDate, "2026-12-09");
  assert.equal(sea.endDate, "2026-12-13");
  assert.equal(sea.dutyCode, "5229");
  assert.equal(sea.evidence.standby.times[0], "07:00");
});

test("wanted alternatives accept BKK or HKT", () => {
  const wanted = extractWantedDetails("Looking for bkk or hkt 463429");
  assert.deepEqual(wanted.routes, ["BKK", "HKT"]);
});

test("wanted TA/NTA/LO flight types are extracted", () => {
  assert.deepEqual(
    extractWantedDetails("Looking for TA/NTA, can use off days").types,
    ["TA", "NTA"]
  );
  assert.deepEqual(
    extractWantedDetails("Looking for LO or a shorter trip").types,
    ["LO"]
  );
});

test("roster duty counting ignores rest, visa, and attached standby", () => {
  const duties = [
    {
      category: "flight",
      startDate: "2026-12-06",
      endDate: "2026-12-08",
      evidence: { standby: { startDate: "2026-12-05", endDate: "2026-12-05" } }
    },
    { category: "sby", startDate: "2026-12-05", endDate: "2026-12-05" },
    { category: "sim", startDate: "2026-12-11", endDate: "2026-12-11" },
    { category: "sim", startDate: "2026-12-12", endDate: "2026-12-12" },
    { category: "office", startDate: "2026-12-13", endDate: "2026-12-13" },
    { category: "off", startDate: "2026-12-14", endDate: "2026-12-14" },
    { category: "sby", startDate: "2026-12-20", endDate: "2026-12-20" }
  ];
  assert.equal(countRosterDuties(duties), 5);
});

test("past duties are skipped and never create offers", async () => {
  const sender = unique("past-mixed");
  const result = ocrResult([
    token("MON 05 JAN 2026", 100, 100, 350, 30),
    token("045", 420, 100, 60, 26),
    token("FRA", 500, 100, 60, 26),
    token("FRI 18 JUN 2027", 100, 220, 350, 30),
    token("112", 420, 220, 60, 26),
    token("GIG", 500, 220, 60, 26)
  ]);
  const source = createImageSource({ senderKey: sender, caption: "Offering both 045 FRA and 112 GIG", result });
  await processImage(source, result);
  const offers = offersForSource(source.sourceId);
  assert.equal(offers.length, 1);
  const duty = getDb().prepare("SELECT start_date FROM duties WHERE id = ?").get(offers[0].duty_id);
  assert.equal(duty.start_date, "2027-06-18");
});

test("a date range that crosses New Year gets the next year", () => {
  const ranges = parseDateText("Wed 30Dec-Fri 01Jan", {
    year: 2026,
    month: 12,
    calendarSpan: true
  });
  const full = ranges.find((range) => range.start.day === 30 && range.end.day === 1);
  assert.ok(full);
  assert.equal(dateToIso(full.start), "2026-12-30");
  assert.equal(dateToIso(full.end), "2027-01-01");
});

test("an overnight return detail card extends the trip to the arrival day", () => {
  const ocr = ocrResult([
    token("Updated at 16 Nov 2026 13:10:20", 50, 20, 400, 30),
    token("89935-FRA", 50, 60, 200, 30),
    token("30DeC-19:20 31DeC-05:20", 50, 100, 500, 30),
    token("Reporting time 30Dec-18:15", 50, 140, 500, 30)
  ]);
  const parsed = {
    context: { year: 2026, month: 12 },
    duties: [
      {
        category: "flight",
        dutyCode: null,
        route: "FRA",
        routeCodes: ["FRA"],
        startDate: "2026-12-27",
        endDate: "2026-12-30",
        times: [],
        confidence: 0.7,
        evidence: {},
        dateParts: { year: 2026, month: 12, day: 27, endYear: 2026, endMonth: 12, endDay: 30 }
      }
    ]
  };
  applyTripDetailCard(parsed, ocr, "2026-11-16T00:00:00.000Z");
  assert.equal(parsed.duties[0].endDate, "2026-12-31");
  assert.equal(parsed.duties[0].dateParts.endDay, 31);
});

test("a named city selects its trip from a multi-trip roster", () => {
  const duties = [
    {
      category: "flight",
      route: "HKG",
      routeCodes: ["HKG"],
      startDate: "2026-12-22",
      endDate: "2026-12-25",
      confidence: 0.8,
      uncertain: false,
      evidence: {}
    },
    {
      category: "flight",
      route: "FRA",
      routeCodes: ["FRA"],
      startDate: "2026-12-28",
      endDate: "2026-12-30",
      confidence: 0.8,
      uncertain: false,
      evidence: {}
    }
  ];
  const hkg = chooseOfferDuties(
    "Christmas in Hongkong for anything shorter",
    { duties, evidence: {} },
    { intent: "offered", multiOffer: true }
  );
  assert.deepEqual(
    hkg.map((duty) => duty.route),
    ["HKG"]
  );
  const fra = chooseOfferDuties(
    "3 days Frankfurt For anything shorter, but lands on 31st",
    { duties, evidence: {} },
    { intent: "offered", multiOffer: true }
  );
  assert.deepEqual(
    fra.map((duty) => duty.route),
    ["FRA"]
  );
});

test("ordinary emojis are not compensation", () => {
  assert.equal(
    detectCompensation("Christmas in Hongkong for anything shorter 🥹🙏🏼 610500").offered,
    false
  );
  assert.equal(detectCompensation("Compensation offered").offered, true);
  assert.equal(detectCompensation("💰💰").offered, true);
  assert.equal(detectCompensation("Please pay attention to the report").offered, false);
});

test("compensation covers willing to pay and common payment expressions", () => {
  for (const sample of [
    "Willing to pay for this swap",
    "Happy to pay extra",
    "I will pay 500 AED",
    "Payment offered",
    "Paid swap available",
    "Cash for the right duty",
    "Comp offered",
    "Reimburse your cost",
    "Expenses covered",
    "Cash incentive for the trip",
    "Will compensate the difference",
    "500 USD on top",
    "$$ for the swap"
  ]) {
    assert.equal(detectCompensation(sample).offered, true, sample);
  }
});

test("an off day splits two flight duties into separate trips", () => {
  const mk = (category, routeCodes, startDate, endDate, x) => ({
    category,
    routeCodes,
    startDate,
    endDate,
    bbox: { x, y: 0, width: 10, height: 10 },
    confidence: 0.8,
    uncertain: false,
    uncertainReasons: [],
    times: [],
    dateParts: {
      year: 2026,
      month: 12,
      day: Number(startDate.slice(8)),
      endYear: 2026,
      endMonth: 12,
      endDay: Number((endDate || startDate).slice(8))
    },
    evidence: { rawText: routeCodes.join(" ") }
  });
  const duties = [
    mk("flight", ["MLE"], "2026-12-25", "2026-12-25", 0),
    mk("off", [], "2026-12-26", "2026-12-26", 1),
    mk("flight", ["FRA"], "2026-12-27", "2026-12-27", 2),
    mk("flight", ["DWC"], "2026-12-30", "2026-12-30", 3)
  ];
  const trips = groupCalendarTrips(duties).filter((trip) => trip.category === "flight");
  const mle = trips.find((trip) => trip.route === "MLE");
  const fra = trips.find((trip) => trip.route === "FRA");
  assert.ok(mle);
  assert.equal(mle.startDate, "2026-12-25");
  assert.equal(mle.endDate, "2026-12-25");
  assert.ok(fra);
  assert.equal(fra.startDate, "2026-12-27");
});

test("a later return to base attaches to the trip when no off day intervenes", () => {
  const mk = (routeCodes, startDate, x) => ({
    category: "flight",
    routeCodes,
    startDate,
    endDate: startDate,
    bbox: { x, y: 0, width: 10, height: 10 },
    confidence: 0.8,
    uncertain: false,
    uncertainReasons: [],
    times: [],
    dateParts: {
      year: 2026,
      month: 12,
      day: Number(startDate.slice(8)),
      endYear: 2026,
      endMonth: 12,
      endDay: Number(startDate.slice(8))
    },
    evidence: { rawText: routeCodes.join(" ") }
  });
  const trips = groupCalendarTrips([
    mk(["HKG"], "2026-12-22", 0),
    mk(["DWC"], "2026-12-25", 2)
  ]).filter((trip) => trip.category === "flight");
  assert.equal(trips.length, 1);
  assert.equal(trips[0].route, "HKG");
  assert.equal(trips[0].startDate, "2026-12-22");
  assert.ok(trips[0].endDate >= "2026-12-25");
});

test("cross-year ranges keep the trip number instead of the end day", () => {
  const tokens = [
    token("B777 FO ROSTER - DECEMBER 2026", 50, 20, 520, 34),
    token("Wed 30 Dec - Sat 02 Jan", 50, 120, 320, 28),
    token("5229 - SEA", 400, 120, 240, 28),
    token("Tue 22 Dec - Fri 01 Jan", 50, 220, 320, 28),
    token("4047 - FRA - NLU - UIO - BQN - AMS - DWC", 400, 220, 520, 28),
    token("Wed 30 Dec-Tue 05 Jan", 50, 320, 320, 28),
    token("255-BCN-MEX-BCN", 400, 320, 300, 28)
  ];
  const parsed = parseLayout(
    { width: 1200, height: 500, tokens, color_marks: [], warnings: [] },
    { referenceDate: "2026-12-01T00:00:00.000Z" }
  );
  const codes = parsed.duties
    .filter((duty) => duty.category === "flight")
    .map((duty) => duty.dutyCode);
  assert.deepEqual(codes, ["5229", "4047", "255"]);
});

test("OCR letter/zero confusions in cross-year dates still parse", () => {
  const context = { year: 2026, month: 12, calendarSpan: true };
  const range = parseDateText("Thu 31 Dec - Tue O5 Jan", context).find(
    (item) => item.end.month === 1
  );
  assert.ok(range);
  assert.equal(dateToIso(range.start), "2026-12-31");
  assert.equal(dateToIso(range.end), "2027-01-05");
});

test("merged STANDBYFORULR and OCR'd SIM are classified and SBY extends the ULR trip", () => {
  const tokens = [
    token("B777 FO ROSTER - DECEMBER 2026", 50, 20, 520, 34),
    token("Fri 18 Dec 12:00 - 17:30", 50, 120, 360, 28),
    token("B777 SlM 5 SESS|ON 5 - BLDG C - C755", 50, 160, 620, 28),
    token("Thu 10Dec", 50, 240, 200, 28),
    token("Day Off", 260, 240, 140, 28),
    token("Fri11Dec06:00-12:00", 50, 300, 320, 28),
    token("STANDBYFORULR", 400, 300, 220, 28),
    token("Sat 12Dec-Thu17Dec", 50, 400, 320, 28),
    token("5247-GIG-EZE-GIG", 400, 400, 300, 28),
    token("Wed 30Dec-Fri 01Jan", 50, 520, 320, 28),
    token("522-TRV", 400, 520, 160, 28)
  ];
  const parsed = parseLayout(
    { width: 1000, height: 900, tokens, color_marks: [], warnings: [] },
    { referenceDate: "2026-12-01T00:00:00.000Z", extendRestDays: true }
  );
  const sim = parsed.duties.find((duty) => duty.category === "sim");
  const sby = parsed.duties.find((duty) => duty.category === "sby");
  const gig = parsed.duties.find((duty) => duty.route === "GIG–EZE–GIG");
  const trv = parsed.duties.find((duty) => duty.route === "TRV");
  assert.ok(sim);
  assert.equal(sim.startDate, "2026-12-18");
  assert.ok(sby);
  assert.equal(sby.startDate, "2026-12-11");
  assert.ok(gig);
  assert.equal(gig.startDate, "2026-12-12");
  assert.ok(trv);
  assert.equal(trv.startDate, "2026-12-30");
  assert.equal(trv.endDate, "2027-01-01");
  attachUlorStandbys(parsed);
  attachUlorRestDays(parsed);
  assert.equal(gig.startDate, "2026-12-11");
  assert.equal(gig.evidence.standby.startDate, "2026-12-11");
  // The day off before the standby is not pulled into the trip.
  assert.equal(gig.evidence.restDayBefore, undefined);
});

test("a multi-day standby before a ULR sets the trip start", () => {
  const box = (y) => ({ x: 0, y, width: 10, height: 10 });
  const parsed = {
    context: { year: 2026, month: 12 },
    restDays: [],
    duties: [
      { category: "off", startDate: "2026-12-13", endDate: "2026-12-13", bbox: box(0), evidence: {} },
      {
        category: "sby",
        startDate: "2026-12-14",
        endDate: "2026-12-15",
        bbox: box(20),
        dateParts: {},
        evidence: {}
      },
      {
        category: "flight",
        route: "BNE",
        routeCodes: ["BNE"],
        startDate: "2026-12-16",
        endDate: "2026-12-18",
        bbox: box(40),
        dateParts: {},
        evidence: { sourceLine: [], dateText: "" }
      }
    ]
  };
  attachUlorStandbys(parsed);
  attachUlorRestDays(parsed);
  const bne = parsed.duties.find((duty) => duty.route === "BNE");
  assert.equal(bne.startDate, "2026-12-14");
  assert.equal(bne.evidence.standby.startDate, "2026-12-14");
  assert.equal(bne.evidence.restDayBefore, undefined);
});

test("a rest day and standby before a ULR are both included, but a day off is not", () => {
  const box = (y) => ({ x: 0, y, width: 10, height: 10 });
  const parsed = {
    context: { year: 2026, month: 12 },
    restDays: [
      {
        startDate: "2026-12-14",
        endDate: "2026-12-14",
        explicitRest: true,
        evidence: { rawText: "14" }
      }
    ],
    duties: [
      { category: "off", startDate: "2026-12-13", endDate: "2026-12-13", bbox: box(0), evidence: {} },
      {
        category: "sby",
        startDate: "2026-12-15",
        endDate: "2026-12-15",
        bbox: box(20),
        dateParts: {},
        evidence: {}
      },
      {
        category: "flight",
        route: "BNE",
        routeCodes: ["BNE"],
        startDate: "2026-12-16",
        endDate: "2026-12-18",
        bbox: box(40),
        dateParts: {},
        evidence: { sourceLine: [], dateText: "" }
      }
    ]
  };
  attachUlorStandbys(parsed);
  attachUlorRestDays(parsed);
  const bne = parsed.duties.find((duty) => duty.route === "BNE");
  assert.equal(bne.startDate, "2026-12-14");
  assert.equal(bne.evidence.restDayBefore.startDate, "2026-12-14");
});

test("market default order uses the WhatsApp message time", () => {
  const newlyAddedOldPost = {
    offer_id: 2,
    staff_number: "111111",
    start_date: "2026-12-20",
    end_date: "2026-12-20",
    route: "FRA",
    updated_at: "2026-12-07T10:00:00.000Z",
    source_occurred_at: "2026-11-16T00:00:00.000Z"
  };
  const olderAddedNewPost = {
    offer_id: 1,
    staff_number: "222222",
    start_date: "2026-12-21",
    end_date: "2026-12-21",
    route: "LIS",
    updated_at: "2026-12-06T10:00:00.000Z",
    source_occurred_at: "2026-12-05T00:00:00.000Z"
  };
  const sorted = dedupeMarketRows([olderAddedNewPost, newlyAddedOldPost]);
  assert.equal(sorted[0].offer_id, 1);
});

test("a narrow two-day strip with a month header is parsed", () => {
  const tokens = [
    token("December", 406, 72, 450, 82),
    token("Tue", 105, 287, 118, 71),
    token("Wed", 383, 290, 133, 62),
    token("Thu", 673, 291, 115, 64),
    token("Fri", 975, 290, 78, 63),
    token("Sat", 1246, 290, 105, 66),
    token("5", 1179, 452, 39, 56),
    token("2", 627, 467, 13, 8),
    token("ISB", 1244, 668, 95, 59),
    token("XX", 120, 672, 78, 49),
    token("XX", 405, 674, 73, 44)
  ];
  const parsed = parseLayout(ocrResult(tokens, { width: 1430, height: 772 }), {
    referenceDate: "2026-11-16T00:00:00.000Z",
    caption: "For something else, can use days off"
  });
  const isb = parsed.duties.find((duty) => duty.route === "ISB");
  assert.ok(isb);
  assert.equal(isb.startDate, "2026-12-05");
});

test("month validity picks December when the crop shows the 31st", () => {
  const tokens = [
    token("28", 100, 100, 32, 26),
    token("29", 300, 100, 32, 26),
    token("30", 500, 100, 32, 26),
    token("31", 700, 100, 32, 26),
    token("MXP", 720, 200, 60, 26)
  ];
  const parsed = parseLayout(ocrResult(tokens, { width: 1000, height: 400 }), {
    referenceDate: "2026-11-16T00:00:00.000Z",
    caption: "Any takers for an evening departure on the 28th"
  });
  assert.equal(parsed.context.month, 12);
  const mxp = parsed.duties.find((duty) => duty.route === "MXP");
  assert.ok(mxp);
  assert.match(mxp.startDate, /^2026-12-/);
});

test("a captionless multi-flight roster becomes offers without review", async () => {
  const sender = unique("captionless-multi");
  const result = listResult();
  const source = createImageSource({ senderKey: sender, caption: "", result });
  await processImage(source, result);
  const offers = offersForSource(source.sourceId);
  assert.equal(offers.length, 2);
  for (const offer of offers) {
    assert.notEqual(offer.status, "needs_review");
  }
});

test("a confident multi-trip calendar strip auto-offers without forced review", () => {
  const parsed = {
    evidence: { calendarStrip: true },
    duties: [
      {
        category: "flight",
        route: "DPS",
        routeCodes: ["DPS"],
        startDate: "2026-12-17",
        endDate: "2026-12-19",
        confidence: 0.86,
        uncertain: false
      },
      {
        category: "flight",
        route: "CMB",
        routeCodes: ["CMB"],
        startDate: "2026-12-26",
        endDate: "2026-12-28",
        confidence: 0.86,
        uncertain: false
      }
    ]
  };
  const selected = chooseOfferDuties("Any turnaround", parsed, {
    intent: "offered",
    multiOffer: true
  });
  assert.equal(selected.length, 2);
  assert.ok(selected.every((duty) => !duty.needsAlternativeSelection));
});

test("a strip that starts on the previous month's last day uses the right month", () => {
  const T = (text, cx, cy, w = 40, h = 28) => token(text, cx - w / 2, cy - h / 2, w, h);
  const tokens = [
    T("December", 600, 870, 200, 40),
    T("Mon", 102, 978),
    T("Tue", 272, 978),
    T("Wed", 415, 978),
    T("Thu", 572, 978),
    T("Fri", 730, 978),
    T("Sat", 875, 978),
    T("Sun", 1021, 978),
    T("30", 105, 1057),
    T("2", 402, 1057),
    T("3", 545, 1057),
    T("4", 691, 1057),
    T("5", 845, 1057),
    T("6", 998, 1057),
    T("DWC", 149, 1164),
    T("XXR", 302, 1164),
    T("TRV", 456, 1164),
    T("DXB", 744, 1164)
  ];
  const parsed = parseLayout(
    { width: 1200, height: 1300, tokens, color_marks: [], warnings: [] },
    { referenceDate: "2026-11-30T00:00:00.000Z", extendRestDays: true }
  );
  const trv = parsed.duties.find((duty) => duty.route === "TRV");
  assert.ok(trv);
  assert.equal(trv.startDate, "2026-12-02");
  const baseOnly = parsed.duties.find((duty) => duty.evidence?.baseReturnOnly);
  assert.ok(baseOnly);
  const selected = chooseOfferDuties("TRV early dep", parsed, {
    intent: "offered",
    multiOffer: parsed.duties.length > 1
  });
  assert.deepEqual(
    selected.map((duty) => duty.route),
    ["TRV"]
  );
});

test("a single-trip calendar strip is offered without review", () => {
  const parsed = {
    evidence: { calendarStrip: true },
    duties: [
      {
        category: "flight",
        route: "DAC",
        routeCodes: ["DAC"],
        startDate: "2026-12-29",
        endDate: "2026-12-30",
        confidence: 0.86,
        uncertain: false
      }
    ]
  };
  const selected = chooseOfferDuties("Trying to get the 30th off", parsed, {
    intent: "offered",
    multiOffer: false
  });
  assert.equal(selected.length, 1);
  assert.ok(!selected[0].needsAlternativeSelection);
});

test("a confident flight is offered even when an unlabeled row sits beside it", () => {
  const duties = [
    {
      category: "unknown",
      dutyCode: "00",
      route: null,
      startDate: "2026-12-11",
      endDate: "2026-12-11",
      confidence: 0.4,
      uncertain: true
    },
    {
      category: "flight",
      dutyCode: "5247",
      route: "GIG–EZE–GIG",
      startDate: "2026-12-12",
      endDate: "2026-12-17",
      confidence: 0.785,
      uncertain: false
    },
    {
      category: "off",
      startDate: "2026-12-18",
      endDate: "2026-12-18",
      confidence: 0.6
    }
  ];
  const selected = chooseOfferDuties(
    "Up for grabs. 478064.",
    { duties },
    { intent: "offered", multiOffer: false }
  );
  assert.equal(selected.length, 2);
  const flight = selected.find((duty) => duty.category === "flight");
  const unknown = selected.find((duty) => duty.category === "unknown");
  assert.ok(flight);
  assert.ok(unknown);
  assert.equal(flight.needsAlternativeSelection, false);
});

test("market trimming removes every off, sim, and base-return row", () => {
  const parsed = {
    duties: [
      { category: "unknown", evidence: { baseReturnOnly: true } },
      { category: "off", evidence: {} },
      { category: "flight", evidence: {} },
      { category: "sby", evidence: {} },
      { category: "sim", evidence: {} },
      { category: "flight", evidence: {} }
    ]
  };
  trimContextDuties(parsed);
  assert.deepEqual(
    parsed.duties.map((duty) => duty.category),
    ["flight", "flight"]
  );
});

test("app chrome and Updated-at rows are not parsed as duties", () => {
  const tokens = [
    token("B777 FO ROSTER - DECEMBER 2026", 50, 40, 500, 34),
    token("Updated at 29 Nov 2026 16:59:27", 50, 120, 500, 28),
    token("Thu 03 Dec. Day Off", 50, 200, 300, 28),
    token("Fri 04 Dec - Sun 06 Dec", 50, 280, 300, 28),
    token("8795-CKY-DSS", 400, 280, 300, 28),
    token("Mon07Dec09:00-17:00 Roster Search OpsFlash Favourites Newsfeed", 50, 360, 700, 28),
    token("Updated at21 Nov2026 12:04:39", 50, 440, 500, 28),
    token("Wed 23 Dec", 50, 520, 300, 28),
    token("AVAILABLE DUTY DAY", 400, 520, 300, 28)
  ];
  const parsed = parseLayout(
    { width: 1000, height: 600, tokens, color_marks: [], warnings: [] },
    { referenceDate: "2026-11-29T00:00:00.000Z" }
  );
  const raw = (parsed.duties || []).map((duty) => String(duty.evidence?.rawText || ""));
  assert.ok(
    raw.every((text) => !/updated at|roster|opsflash/i.test(text)),
    JSON.stringify(raw)
  );
  assert.ok((parsed.duties || []).some((duty) => duty.route === "CKY–DSS"));
  // Available duty days are context, never a flight with no route.
  assert.ok(
    !(parsed.duties || []).some(
      (duty) =>
        duty.category === "flight" &&
        !duty.route &&
        duty.startDate === "2026-12-23"
    ),
    JSON.stringify((parsed.duties || []).map((duty) => [duty.category, duty.route, duty.startDate]))
  );
  const available = (parsed.duties || []).find((duty) =>
    /available/i.test(String(duty.evidence?.rawText || ""))
  );
  assert.ok(!available || available.category === "off");
});

test("clear calendar flights at 0.70 confidence are offered, not held as alternatives", () => {
  const parsed = {
    evidence: {},
    duties: [
      {
        category: "flight",
        route: "MLE",
        routeCodes: ["MLE"],
        startDate: "2026-11-30",
        endDate: "2026-12-01",
        confidence: 0.7,
        uncertain: false,
        evidence: {}
      },
      {
        category: "flight",
        route: "SEA",
        routeCodes: ["SEA"],
        startDate: "2026-12-09",
        endDate: "2026-12-13",
        confidence: 0.7,
        uncertain: false,
        evidence: {}
      }
    ]
  };
  const selected = chooseOfferDuties("For anything shorter 607964", parsed, {
    intent: "offered",
    multiOffer: false
  });
  assert.equal(selected.length, 2);
  assert.ok(selected.every((duty) => !duty.needsAlternativeSelection));
});

test("an offered list with multiple flights becomes independent offers without review", async () => {
  const sender = unique("multi-offer");
  const result = listResult();
  const source = createImageSource({ senderKey: sender, caption: "For anything 123456", result });
  await processImage(source, result);
  const offers = offersForSource(source.sourceId);
  assert.equal(offers.length, 2);
  for (const offer of offers) {
    assert.notEqual(offer.status, "needs_review");
    assert.ok(
      !String(offer.auto_publish_blocked_reason || "").includes("alternative_duty_needs_selection")
    );
  }
  const row = getDb().prepare("SELECT status FROM sources WHERE id = ?").get(source.sourceId);
  assert.equal(row.status, "parsed");
});

test("a source whose only duties are past does not enter review", async () => {
  const sender = unique("past-only");
  const result = ocrResult([
    token("MON 05 JAN 2026", 100, 100, 350, 30),
    token("045", 420, 100, 60, 26),
    token("FRA", 500, 100, 60, 26)
  ]);
  const source = createImageSource({ senderKey: sender, caption: "Offering 045 FRA", result });
  const processed = await processImage(source, result);
  assert.equal(offersForSource(source.sourceId).length, 0);
  assert.equal(processed.needsReview, false);
  const row = getDb().prepare("SELECT status FROM sources WHERE id = ?").get(source.sourceId);
  assert.equal(row.status, "parsed");
});

test("a non-calendar private roster is rejected with a calendar-view reason", async () => {
  const db = getDb();
  const crew = db.prepare("SELECT * FROM users WHERE username = 'crew'").get();
  const id = unique("list-roster");
  const sha = unique("list-sha").padEnd(64, "0").slice(0, 64);
  const source = createSource({
    adapter: "manual",
    groupKey: `personal:${crew.id}`,
    externalMessageId: id,
    senderKey: `personal:${crew.id}`,
    occurredAt: nowIso(),
    caption: "",
    media: fakeMedia(id, sha),
    sourceKind: "personal",
    ownerUserId: crew.id
  });
  const result = await processSource(source.sourceId, {
    ocrRunner: runner(listResult())
  });
  assert.equal(result.calendarRejected, true);
  const roster = db
    .prepare("SELECT status, coverage_notes FROM personal_rosters WHERE source_id = ?")
    .get(source.sourceId);
  assert.equal(roster.status, "needs_review");
  assert.match(roster.coverage_notes, /calendar view/i);
  assert.equal(
    db.prepare("SELECT status FROM sources WHERE id = ?").get(source.sourceId).status,
    "needs_review"
  );
});

test("a private calendar roster selects every flying duty for exchange by default", async () => {
  const db = getDb();
  const crew = db.prepare("SELECT * FROM users WHERE username = 'crew'").get();
  const id = unique("calendar-roster");
  const sha = unique("calendar-sha").padEnd(64, "0").slice(0, 64);
  const source = createSource({
    adapter: "manual",
    groupKey: `personal:${crew.id}`,
    externalMessageId: id,
    senderKey: `personal:${crew.id}`,
    occurredAt: nowIso(),
    caption: "",
    media: fakeMedia(id, sha),
    sourceKind: "personal",
    ownerUserId: crew.id
  });
  try {
    const result = await processSource(source.sourceId, {
      ocrRunner: runner(calendarResult())
    });
    assert.equal(result.calendarRejected, undefined);
    const duties = db
      .prepare(
        "SELECT category, selected FROM duties WHERE source_id = ? AND kind = 'roster_duty' AND removed = 0"
      )
      .all(source.sourceId);
    const flights = duties.filter((duty) => duty.category === "flight");
    assert.ok(flights.length >= 2);
    assert.ok(flights.every((duty) => duty.selected === 1));
    assert.ok(
      duties.filter((duty) => duty.category !== "flight").every((duty) => duty.selected === 0)
    );
  } finally {
    db.prepare("DELETE FROM sources WHERE id = ?").run(source.sourceId);
  }
});

test("a leading empty strip cell does not extend the trip start", () => {
  const tokens = [];
  for (let day = 21; day <= 27; day += 1) {
    tokens.push(token(String(day), 40 + (day - 21) * 160, 60, 32, 26));
  }
  tokens.push(token("GIG", 365, 250, 60, 26));
  tokens.push(token("EZE", 525, 250, 60, 26));
  const layout = parseLayout(ocrResult(tokens, { width: 1200, height: 400 }), {
    referenceDate: "2026-12-05T00:00:00.000Z"
  });
  assert.equal(layout.duties[0].startDate, "2026-12-23");
  assert.equal(layout.duties[0].endDate, "2026-12-24");
});

test("adjacent staff-ID images attribute and split multiple flights into offers", async () => {
  const sender = unique("staff-album");
  const firstResult = ocrResult([
    token("Thu 17 Dec 2026", 50, 60, 320, 30),
    token("045 - FRA", 50, 180, 300, 30)
  ]);
  const first = createImageSource({
    senderKey: sender,
    caption: "435309",
    result: firstResult
  });
  await processImage(first, firstResult);

  const secondResult = ocrResult([
    token("Sun 20 Dec 2026", 50, 60, 320, 30),
    token("333 - MNL", 50, 180, 300, 30),
    token("Tue 22 Dec 2026", 50, 500, 320, 30),
    token("045 - FRA", 50, 620, 300, 30)
  ]);
  const second = createImageSource({
    senderKey: sender,
    caption: "",
    result: secondResult
  });
  await processImage(second, secondResult);

  const offers = offersForSource(second.sourceId);
  assert.equal(offers.length, 2);
  assert.ok(offers.every((offer) => offer.status === "pending"));
  assert.ok(offers.every((offer) => offer.staff_id_id));
  const staffValues = offers.map((offer) =>
    getDb().prepare("SELECT normalized_value FROM staff_ids WHERE id = ?").get(offer.staff_id_id).normalized_value
  );
  assert.deepEqual([...new Set(staffValues)], ["435309"]);
  assert.ok(
    offers.every(
      (offer) => offer.auto_publish_blocked_reason === "automatic_publishing_disabled"
    )
  );
  const source = getDb().prepare("SELECT status FROM sources WHERE id = ?").get(second.sourceId);
  assert.equal(source.status, "parsed");
});

test("a named flight in a staff-ID roster publishes only that flight", async () => {
  const result = ocrResult([
    token("Sun 06 Dec", 50, 60, 260, 30),
    token("Day Off", 50, 120, 160, 30),
    token("Mon 07 Dec", 50, 260, 260, 30),
    token("Day Off", 50, 320, 160, 30),
    token("Wed 09 Dec - Thu 10 Dec", 50, 500, 430, 30),
    token("175-LED", 50, 560, 280, 30),
    token("Fri11Dec18:00-00:00", 50, 700, 430, 30),
    token("B777 SIM 5 SESSION 7 - BLDG C - C757", 50, 760, 600, 30),
    token("Sat12 Dec18:00-00:00", 50, 900, 430, 30),
    token("B777 SIM 5 SESSION 7 - BLDG C - C757", 50, 960, 600, 30),
    token("Sun 13 Dec", 50, 1100, 260, 30)
  ]);
  const source = createImageSource({
    senderKey: unique("named-flight"),
    caption: "LED for something else 453685",
    result
  });
  await processImage(source, result);
  const offers = offersForSource(source.sourceId);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].status, "pending");
  assert.equal(offers[0].auto_publish_blocked_reason, "automatic_publishing_disabled");
  const duty = getDb().prepare("SELECT * FROM duties WHERE id = ?").get(offers[0].duty_id);
  assert.equal(duty.category, "flight");
  assert.equal(duty.duty_code, "175");
  assert.equal(duty.route, "LED");
  assert.equal(duty.start_date, "2026-12-09");
  assert.equal(duty.end_date, "2026-12-10");
});

test("All Available makes every calendar flight a separate offer", async () => {
  const result = calendarResult({ includeHeader: true });
  const source = createImageSource({
    senderKey: unique("all-available"),
    caption: "All Available! 606519",
    result
  });
  await processImage(source, result);
  const offers = offersForSource(source.sourceId);
  assert.equal(offers.length, 2);
  assert.ok(offers.every((offer) => offer.status === "pending"));
  const codes = offers
    .map((offer) => getDb().prepare("SELECT duty_code FROM duties WHERE id = ?").get(offer.duty_id).duty_code)
    .sort();
  assert.deepEqual(codes, ["045", "112"]);
  const sourceRow = getDb().prepare("SELECT status FROM sources WHERE id = ?").get(source.sourceId);
  assert.equal(sourceRow.status, "parsed");
});

test("a calendar strip with a wanted caption publishes the trip and keeps the request", async () => {
  const tokens = [];
  for (let day = 21; day <= 27; day += 1) {
    tokens.push(token(String(day), 40 + (day - 21) * 160, 60, 32, 26));
  }
  tokens.push(token("GIG", 205, 250, 60, 26));
  tokens.push(token("EZE", 365, 250, 60, 26));
  tokens.push(token("GIG", 525, 250, 60, 26));
  tokens.push(token("DXB", 845, 250, 60, 26));
  const result = ocrResult(tokens, {
    width: 1200,
    height: 400,
    colorMarks: [
      { box: { x: 40, y: 100, width: 30, height: 30 }, color: "#28686f", area: 900 }
    ]
  });
  const source = createImageSource({
    senderKey: unique("wanted-strip"),
    caption: "Anything to have 25th off, will accept multiple trips.",
    result
  });
  await processImage(source, result);
  const rows = offersForSource(source.sourceId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].intent, "offered");
  assert.notEqual(rows[0].duty_id, null);
  const dates = JSON.parse(rows[0].wanted_dates_json);
  assert.equal(dates.length, 1);
  assert.equal(dates[0].startDate.year, 2026);
  assert.equal(dates[0].startDate.month, 12);
  assert.equal(dates[0].startDate.day, 25);
  const duty = getDb().prepare("SELECT * FROM duties WHERE id = ?").get(rows[0].duty_id);
  assert.equal(duty.route, "GIG–EZE–GIG");
  assert.equal(duty.start_date, "2026-12-22");
  assert.equal(duty.end_date, "2026-12-27");
  const sourceRow = getDb().prepare("SELECT status, intent FROM sources WHERE id = ?").get(source.sourceId);
  assert.equal(sourceRow.status, "parsed");
  assert.equal(sourceRow.intent, "offered");
});

test("Looking for FRA creates wanted context, not an offered duty", async () => {
  const source = createImageSource({
    senderKey: unique("wanted"),
    caption: "Looking for FRA next week.",
    result: noStaffSingle()
  });
  await processImage(source, noStaffSingle());
  const rows = offersForSource(source.sourceId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].intent, "wanted");
  assert.equal(rows[0].status, "needs_review");
  assert.equal(rows[0].duty_id, null);
});

test("same-date reciprocal swap removes the outgoing duty before checking the incoming date", () => {
  const db = getDb();
  const crew = db.prepare("SELECT * FROM users WHERE username = 'crew'").get();
  const seed = createSource({
    adapter: "demo",
    groupKey: "match-group",
    externalMessageId: unique("match-seed"),
    senderKey: "demo:poster",
    occurredAt: nowIso(),
    caption: "seed",
    mediaStatus: "none",
    sourceKind: "market"
  });
  const timestamp = nowIso();
  const duty = db
    .prepare(
      `INSERT INTO duties
        (source_id, parse_id, offer_id, owner_user_id, group_key, stable_key, kind,
         category, duty_code, route, route_codes_json, start_date, end_date, date_precision,
         year_inferred, weekday, times_json, confidence, uncertain, bbox_json, evidence_json,
         selected, removed, created_at, updated_at)
       VALUES (?, NULL, NULL, NULL, 'match-group', 'offer-1', 'offer_duty',
         'flight', '210', 'GIG–EZE–GIG', '["GIG","EZE","GIG"]', '2026-12-19', '2026-12-19', 'full',
         0, 'Sat', '[]', 0.9, 0, NULL, '{}', 0, 0, ?, ?)`
    )
    .run(seed.sourceId, timestamp, timestamp);
  const offerId = Number(
    db
      .prepare(
        `INSERT INTO offers
          (source_id, parse_id, duty_id, offer_group_id, sender_key, sender_label,
           intent, status, attribution_status, attribution_evidence_json,
           offered_dates_json, wanted_dates_json, wanted_routes_json, wanted_text,
           conditions_text, confidence, created_at, updated_at)
         VALUES (?, NULL, ?, NULL, 'demo:poster', 'Poster', 'offered', 'active', 'confirmed', '{}',
           '[]', '[]', '["MNL"]', 'MNL', '', 0.9, ?, ?)`
      )
      .run(seed.sourceId, Number(duty.lastInsertRowid), timestamp, timestamp).lastInsertRowid
  );
  db.prepare("UPDATE duties SET offer_id = ? WHERE id = ?").run(offerId, Number(duty.lastInsertRowid));

  const rosterSource = createSource({
    adapter: "manual",
    groupKey: `personal:${crew.id}`,
    externalMessageId: unique("roster-seed"),
    senderKey: `personal:${crew.id}`,
    occurredAt: nowIso(),
    caption: "private",
    mediaStatus: "none",
    sourceKind: "personal",
    ownerUserId: crew.id
  });
  const outgoing = db
    .prepare(
      `INSERT INTO duties
        (source_id, parse_id, offer_id, owner_user_id, group_key, stable_key, kind,
         category, duty_code, route, route_codes_json, start_date, end_date, date_precision,
         year_inferred, weekday, times_json, confidence, uncertain, bbox_json, evidence_json,
         selected, removed, created_at, updated_at)
       VALUES (?, NULL, NULL, ?, 'personal', 'roster-1', 'roster_duty',
         'flight', '078', 'MNL', '["MNL"]', '2026-12-19', '2026-12-19', 'full',
         0, 'Sat', '[]', 0.9, 0, NULL, '{}', 1, 0, ?, ?)`
    )
    .run(rosterSource.sourceId, crew.id, timestamp, timestamp);
  const evaluation = evaluateOfferForUser(db, offerId, crew.id);
  assert.equal(evaluation.verdict, "fit");
  assert.equal(evaluation.dateFit, true);
  assert.equal(evaluation.reciprocalFit, true);
  assert.equal(evaluation.label, "Fits known dates and stated request");

  db.prepare(
    `INSERT INTO duties
      (source_id, parse_id, offer_id, owner_user_id, group_key, stable_key, kind,
       category, duty_code, route, route_codes_json, start_date, end_date, date_precision,
       year_inferred, weekday, times_json, confidence, uncertain, bbox_json, evidence_json,
       selected, removed, created_at, updated_at)
     VALUES (?, NULL, NULL, ?, 'personal', 'roster-2', 'roster_duty',
       'unknown', NULL, NULL, '[]', '2026-12-19', '2026-12-19', 'full',
       0, 'Sat', '[]', 0.4, 1, NULL, '{}', 0, 0, ?, ?)`
  ).run(rosterSource.sourceId, crew.id, timestamp, timestamp);
  const unknownEvaluation = evaluateOfferForUser(db, offerId, crew.id);
  assert.notEqual(unknownEvaluation.verdict, "fit");
  assert.equal(unknownEvaluation.label, "Possible — missing information");
  assert.equal(unknownEvaluation.dateFit, false);
  void outgoing;
});
