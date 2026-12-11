import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-notifications-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "notifications-test-secret";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const {
  createNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead
} = await import("../src/notifications.js");
const { dutySatisfiesWanted, evaluateOfferForUser } = await import("../src/pipeline/matching.js");
const { detectMutualMatches } = await import("../src/mutualMatches.js");
const { notifyMatchesForUser } = await import("../src/matchAlerts.js");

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

function createUser(role = "crew") {
  const db = getDb();
  const stamp = nowIso();
  const username = unique(`user-${role}`);
  counter += 1;
  const staffNumber = String(200000 + counter).padStart(6, "0");
  return Number(
    db
      .prepare(
        "INSERT INTO users (username, display_name, role, password_hash, active, staff_number, created_at) VALUES (?, ?, ?, 'x', 1, ?, ?)"
      )
      .run(username, username, role, staffNumber, stamp).lastInsertRowid
  );
}

function createSource({ owner = null, kind = "market" } = {}) {
  const db = getDb();
  const stamp = nowIso();
  return Number(
    db
      .prepare(
        `INSERT INTO sources
          (adapter, group_key, external_message_id, sender_key, occurred_at, caption,
           source_kind, owner_user_id, status, created_at, updated_at)
         VALUES ('manual', ?, ?, ?, ?, '', ?, ?, 'parsed', ?, ?)`
      )
      .run(
        unique("group"),
        unique("ext"),
        unique("sender"),
        stamp,
        kind,
        owner,
        stamp,
        stamp
      ).lastInsertRowid
  );
}

function wantedDate(month, day) {
  return {
    startDate: { year: 2026, month, day },
    endDate: { year: 2026, month, day }
  };
}

function createOffer({
  owner,
  route,
  codes,
  start,
  end,
  wantedCodes = [],
  wantedDates = [],
  category = "flight"
} = {}) {
  const db = getDb();
  const stamp = nowIso();
  const sourceId = createSource({ owner });
  const dutyId = Number(
    db
      .prepare(
        `INSERT INTO duties
          (source_id, group_key, stable_key, kind, category, duty_code, route, route_codes_json,
           start_date, end_date, date_precision, uncertain, created_at, updated_at)
         VALUES (?, ?, ?, 'offer_duty', ?, ?, ?, ?, ?, ?, 'full', 0, ?, ?)`
      )
      .run(
        sourceId,
        unique("duty-group"),
        unique("duty"),
        category,
        route,
        route,
        JSON.stringify(codes || []),
        start,
        end,
        stamp,
        stamp
      ).lastInsertRowid
  );
  const offerId = Number(
    db
      .prepare(
        `INSERT INTO offers
          (source_id, owner_user_id, sender_key, intent, status, attribution_status,
           wanted_dates_json, wanted_routes_json, wanted_text, confidence, created_at, updated_at)
         VALUES (?, ?, ?, 'offered', 'active', 'confirmed', ?, ?, '', 0.9, ?, ?)`
      )
      .run(
        sourceId,
        owner,
        unique("offer-sender"),
        JSON.stringify(wantedDates),
        JSON.stringify(wantedCodes),
        stamp,
        stamp
      ).lastInsertRowid
  );
  db.prepare("UPDATE offers SET duty_id = ? WHERE id = ?").run(dutyId, offerId);
  return offerId;
}

function createRosterDuty(ownerId, { route, codes, start, end, selected = 1 } = {}) {
  const db = getDb();
  const stamp = nowIso();
  const sourceId = createSource({ owner: ownerId, kind: "personal" });
  return Number(
    db
      .prepare(
        `INSERT INTO duties
          (source_id, owner_user_id, group_key, stable_key, kind, category, duty_code, route,
           route_codes_json, start_date, end_date, date_precision, uncertain, selected, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'roster_duty', 'flight', ?, ?, ?, ?, ?, 'full', 0, ?, ?, ?)`
      )
      .run(
        sourceId,
        ownerId,
        unique("roster-group"),
        unique("roster"),
        route,
        route,
        JSON.stringify(codes || []),
        start,
        end,
        selected,
        stamp,
        stamp
      ).lastInsertRowid
  );
}

test("notifications insert once, list newest unread first, and can be marked read", () => {
  const db = getDb();
  const userId = createUser();
  const first = createNotification(db, {
    userId,
    title: "First",
    body: "Body",
    link: "/#market",
    dedupeKey: "same",
    mirror: false
  });
  assert.ok(first?.id);
  const duplicate = createNotification(db, {
    userId,
    title: "First again",
    dedupeKey: "same",
    mirror: false
  });
  assert.equal(duplicate, null);
  createNotification(db, { userId, title: "Second", mirror: false });

  let data = listNotifications(userId);
  assert.equal(data.unread, 2);
  assert.equal(data.notifications.length, 2);
  assert.equal(data.notifications[0].title, "Second");

  markNotificationRead(userId, first.id);
  data = listNotifications(userId);
  assert.equal(data.unread, 1);
  assert.equal(data.notifications.find((item) => item.id === first.id).read, true);

  markAllNotificationsRead(userId);
  data = listNotifications(userId);
  assert.equal(data.unread, 0);
});

test("dutySatisfiesWanted checks dates and routes", () => {
  const duty = {
    start_date: "2026-12-20",
    end_date: "2026-12-22",
    route_codes_json: JSON.stringify(["ATH"])
  };
  assert.equal(
    dutySatisfiesWanted({ duty, wantedDates: [wantedDate(12, 20)], wantedRoutes: ["ATH"] }).status,
    "fit"
  );
  assert.equal(
    dutySatisfiesWanted({ duty, wantedDates: [wantedDate(12, 20)], wantedRoutes: ["CPT"] }).status,
    "conflict"
  );
  assert.equal(
    dutySatisfiesWanted({ duty, wantedDates: [], wantedRoutes: [] }).status,
    "missing"
  );
});

test("mutual matches pair two offers and notify both owners", () => {
  const db = getDb();
  const ownerA = createUser();
  const ownerB = createUser();
  const offerA = createOffer({
    owner: ownerA,
    route: "DXB–CPT–DXB",
    codes: ["CPT"],
    start: "2026-12-10",
    end: "2026-12-12",
    wantedCodes: ["ATH"],
    wantedDates: [wantedDate(12, 20)]
  });
  const offerB = createOffer({
    owner: ownerB,
    route: "DXB–ATH–DXB",
    codes: ["ATH"],
    start: "2026-12-20",
    end: "2026-12-22",
    wantedCodes: ["CPT"],
    wantedDates: [wantedDate(12, 10)]
  });
  const result = detectMutualMatches(db, new Date("2026-12-05T00:00:00Z"));
  assert.ok(result.created >= 1);

  const rows = db
    .prepare("SELECT * FROM mutual_matches WHERE (offer_a_id = ? AND offer_b_id = ?) OR (offer_a_id = ? AND offer_b_id = ?)")
    .all(offerA, offerB, offerB, offerA);
  assert.equal(rows.length, 1);

  const forA = listNotifications(ownerA).notifications;
  const forB = listNotifications(ownerB).notifications;
  assert.ok(forA.some((item) => item.kind === "mutual"));
  assert.ok(forB.some((item) => item.kind === "mutual"));

  const again = detectMutualMatches(db, new Date("2026-12-05T00:00:00Z"));
  assert.equal(again.created, 0);
});

test("swap-fit evaluation exposes structured factors", () => {
  const db = getDb();
  const owner = createUser();
  const crew = createUser();
  createRosterDuty(crew, {
    route: "DXB–CPT–DXB",
    codes: ["CPT"],
    start: "2026-12-10",
    end: "2026-12-12"
  });
  const offerId = createOffer({
    owner,
    route: "DXB–ATH–DXB",
    codes: ["ATH"],
    start: "2026-12-20",
    end: "2026-12-22",
    wantedCodes: ["CPT"],
    wantedDates: [wantedDate(12, 10)]
  });
  const evaluation = evaluateOfferForUser(db, offerId, crew);
  assert.ok(Array.isArray(evaluation.factors));
  assert.deepEqual(
    evaluation.factors.map((factor) => factor.key),
    ["dates", "requested", "off-days"]
  );
  assert.ok(evaluation.factors.every((factor) => typeof factor.detail === "string"));
});

test("wanted TA/NTA/LO matches the selected outgoing flight type", () => {
  const db = getDb();
  const owner = createUser();
  const crew = createUser();
  const outgoingId = createRosterDuty(crew, {
    route: "DXB–MNL–DXB",
    codes: ["MNL"],
    start: "2026-12-19",
    end: "2026-12-19"
  });
  const offerId = createOffer({
    owner,
    route: "DXB–MNL–DXB",
    codes: ["MNL"],
    start: "2026-12-19",
    end: "2026-12-19",
    wantedCodes: ["MNL"],
    wantedDates: []
  });
  db.prepare("UPDATE offers SET wanted_text = ?, wanted_types_json = ? WHERE id = ?").run(
    "Looking for TA",
    '["TA"]',
    offerId
  );
  db.prepare("UPDATE duties SET evidence_json = ? WHERE id = ?").run(
    '{"flightType":"TA"}',
    outgoingId
  );
  let evaluation = evaluateOfferForUser(db, offerId, crew);
  assert.equal(evaluation.verdict, "fit");
  assert.ok(
    evaluation.factors.some(
      (factor) => factor.key === "flight-type" && factor.status === "fit"
    )
  );

  db.prepare("UPDATE duties SET evidence_json = ? WHERE id = ?").run(
    '{"flightType":"LO"}',
    outgoingId
  );
  evaluation = evaluateOfferForUser(db, offerId, crew);
  assert.equal(evaluation.verdict, "conflict");

  db.prepare("UPDATE duties SET evidence_json = ? WHERE id = ?").run(
    '{"flightType":"TA"}',
    outgoingId
  );
  db.prepare("UPDATE offers SET wanted_text = ?, wanted_types_json = ? WHERE id = ?").run(
    "Looking for NTA",
    '["NTA"]',
    offerId
  );
  evaluation = evaluateOfferForUser(db, offerId, crew);
  assert.equal(evaluation.verdict, "possible");
  assert.ok(
    evaluation.factors.some(
      (factor) => factor.key === "flight-type" && /NTA/.test(factor.detail)
    )
  );

  db.prepare("UPDATE offers SET wanted_text = ?, wanted_types_json = ? WHERE id = ?").run(
    "Looking for LO",
    '["LO"]',
    offerId
  );
  evaluation = evaluateOfferForUser(db, offerId, crew);
  assert.equal(evaluation.verdict, "conflict");
});

test("selecting a duty immediately notifies matching market offers", async () => {
  const db = getDb();
  const owner = createUser();
  const crew = createUser();
  createRosterDuty(crew, {
    route: "DXB–MNL–DXB",
    codes: ["MNL"],
    start: "2026-12-19",
    end: "2026-12-19"
  });
  createOffer({
    owner,
    route: "DXB–MNL–DXB",
    codes: ["MNL"],
    start: "2026-12-19",
    end: "2026-12-19",
    wantedCodes: ["MNL"],
    wantedDates: []
  });

  const first = await notifyMatchesForUser(db, crew);
  assert.ok(first.matched >= 1);
  const inbox = listNotifications(crew).notifications;
  assert.ok(
    inbox.some(
      (item) => item.kind === "match" && item.title.includes("fits your duty")
    )
  );
  const alerts = db
    .prepare("SELECT COUNT(*) AS n FROM telegram_match_alerts WHERE user_id = ?")
    .get(crew).n;
  assert.ok(alerts >= 1);

  const second = await notifyMatchesForUser(db, crew);
  assert.equal(second.created, 0);
  const matchesNow = listNotifications(crew).notifications.filter(
    (item) => item.kind === "match"
  ).length;
  assert.equal(matchesNow, inbox.filter((item) => item.kind === "match").length);
});

test("the best-fitting selected outgoing duty is shown when several are selected", () => {
  const db = getDb();
  const owner = createUser();
  const crew = createUser();
  createRosterDuty(crew, {
    route: "DXB–LHE–DXB",
    codes: ["LHE"],
    start: "2026-12-02",
    end: "2026-12-02"
  });
  const khiId = createRosterDuty(crew, {
    route: "DXB–KHI–DXB",
    codes: ["KHI"],
    start: "2026-12-19",
    end: "2026-12-19"
  });
  // A parsed roster covering the month makes free days visible to the matcher.
  const khiSource = db.prepare("SELECT source_id FROM duties WHERE id = ?").get(khiId).source_id;
  db.prepare(
    `INSERT INTO personal_rosters
      (source_id, user_id, status, coverage_start, coverage_end, created_at, updated_at)
     VALUES (?, ?, 'parsed', '2026-12-01', '2026-12-31', ?, ?)`
  ).run(khiSource, crew, nowIso(), nowIso());
  const offerId = createOffer({
    owner,
    route: "DXB–DAC–DXB",
    codes: ["DAC"],
    start: "2026-12-18",
    end: "2026-12-19",
    wantedDates: [wantedDate(12, 17)]
  });
  db.prepare("UPDATE offers SET wanted_text = ? WHERE id = ?").run(
    "For something else on 17th",
    offerId
  );
  const evaluation = evaluateOfferForUser(db, offerId, crew);
  assert.match(evaluation.outgoing.route, /KHI/);
  assert.equal(evaluation.dateFit, true);
  assert.equal(
    evaluation.factors.find((factor) => factor.key === "dates").status,
    "fit"
  );
  const requested = evaluation.factors.find((factor) => factor.key === "requested");
  assert.equal(requested.status, "conflict");
  assert.match(requested.detail, /17\/12\/2026/);
});
