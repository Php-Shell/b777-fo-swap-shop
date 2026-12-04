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

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { createSource } = await import("../src/ingest.js");
const { processSource } = await import("../src/pipeline/process.js");
const { evaluateOfferForUser } = await import("../src/pipeline/matching.js");
const { ocrResult, singleResult, token } = await import("./helpers.js");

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

test("whole-month screenshots do not create one offer per trip", async () => {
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
  assert.equal(offersForSource(source.sourceId).length, 0);
  const parsedDuties = getDb()
    .prepare("SELECT COUNT(*) AS n FROM duties WHERE source_id = ?")
    .get(source.sourceId).n;
  assert.ok(parsedDuties >= 1);
  const sourceRow = getDb().prepare("SELECT status FROM sources WHERE id = ?").get(source.sourceId);
  assert.equal(sourceRow.status, "needs_review");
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
