import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-chains-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "chains-test-secret";

const { initializeDatabase, getDb, nowIso, hashPassword, closeDb } = await import("../src/db.js");
const { buildChains, datesModeOk } = await import("../src/chains.js");

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

function insertUser(username, role, staffNumber) {
  const db = getDb();
  const info = db
    .prepare(
      "INSERT INTO users (username, display_name, role, password_hash, active, created_at, staff_number) VALUES (?, ?, ?, ?, 1, ?, ?)"
    )
    .run(username, username, role, hashPassword("Testpass123"), nowIso(), staffNumber);
  return Number(info.lastInsertRowid);
}

function insertSource({ key, ownerId = null, kind = "market" }) {
  const db = getDb();
  const ts = nowIso();
  const info = db
    .prepare(
      `INSERT INTO sources
        (adapter, group_key, group_name, external_message_id, sender_key, sender_label,
         occurred_at, caption, source_kind, owner_user_id, status, created_at, updated_at)
       VALUES ('demo', 'chains', 'Chains', ?, ?, ?, ?, ?, ?, ?, 'parsed', ?, ?)`
    )
    .run(`chains-${key}`, `chains-${key}`, `Chains ${key}`, ts, `Chains ${key}`, kind, ownerId, ts, ts);
  return Number(info.lastInsertRowid);
}

function insertDuty({
  sourceId,
  ownerId,
  key,
  kind = "offer_duty",
  route,
  codes,
  start,
  end,
  datePrecision = "full",
  category = "flight",
  selected = 1,
  evidence = null
}) {
  const db = getDb();
  const ts = nowIso();
  const info = db
    .prepare(
      `INSERT INTO duties
        (source_id, owner_user_id, group_key, stable_key, kind, category, duty_code, route,
         route_codes_json, start_date, end_date, date_precision, year_inferred, times_json,
         confidence, uncertain, bbox_json, evidence_json, selected, removed, created_at, updated_at)
       VALUES (?, ?, 'chains', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, 0, NULL, ?, ?, 0, ?, ?)`
    )
    .run(
      sourceId,
      ownerId,
      `duty-${key}`,
      kind,
      category,
      key,
      route,
      JSON.stringify(codes),
      start,
      end,
      datePrecision,
      JSON.stringify(["09:00", "18:00"]),
      JSON.stringify(evidence || { rawText: route, evidence: { tripGroup: { sourceRoutes: [codes] } } }),
      selected,
      ts,
      ts
    );
  return Number(info.lastInsertRowid);
}

function insertOffer({
  sourceId,
  dutyId,
  ownerId,
  staffId,
  key,
  wantedRoutes,
  wantedDates = null
}) {
  const db = getDb();
  const ts = nowIso();
  const info = db
    .prepare(
      `INSERT INTO offers
        (source_id, duty_id, sender_key, sender_label, intent, status, attribution_status,
         offered_dates_json, wanted_dates_json, wanted_routes_json, wanted_types_json,
         wanted_text, conditions_text, staff_id_id, confidence, owner_user_id,
         compensation_flag, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'offered', 'active', 'confirmed', '[]', ?, ?, '[]', '', '',
               ?, 1, ?, 0, ?, ?)`
    )
    .run(
      sourceId,
      dutyId,
      `sender-${key}`,
      `Sender ${key}`,
      JSON.stringify(wantedDates || []),
      JSON.stringify(wantedRoutes || []),
      staffId,
      ownerId,
      ts,
      ts
    );
  return Number(info.lastInsertRowid);
}

function insertStaff(sourceId, staffNumber) {
  const db = getDb();
  return Number(
    db
      .prepare(
        `INSERT INTO staff_ids (source_id, raw_value, normalized_value, confidence, origin, status, created_at)
         VALUES (?, ?, ?, 1, 'caption', 'accepted', ?)`
      )
      .run(sourceId, staffNumber, staffNumber, nowIso()).lastInsertRowid
  );
}

function wantedDates() {
  return [{ startDate: { year: 2026, month: 12, day: 15 }, endDate: { year: 2026, month: 12, day: 17 } }];
}

function seedChain() {
  const db = getDb();
  return db.transaction(() => {
    db.prepare("DELETE FROM chain_confirmations").run();
    db.prepare("DELETE FROM notifications").run();
    db.prepare("DELETE FROM duties").run();
    db.prepare("DELETE FROM offers").run();
    db.prepare("DELETE FROM personal_rosters").run();
    db.prepare("DELETE FROM staff_ids").run();
    db.prepare("DELETE FROM sources").run();
    db.prepare("DELETE FROM users").run();

    const a = insertUser("999999", "admin", "999999");
    const b = insertUser("222222", "crew", "222222");
    const c = insertUser("444444", "crew", "444444");

    const rosterSource = insertSource({ key: "roster", ownerId: a, kind: "personal" });
    db.prepare(
      `INSERT INTO personal_rosters
        (source_id, user_id, status, coverage_start, coverage_end, roster_month, created_at, updated_at)
       VALUES (?, ?, 'parsed', '2026-12-01', '2026-12-31', '2026-12', ?, ?)`
    ).run(rosterSource, a, nowIso(), nowIso());
    insertDuty({
      sourceId: rosterSource,
      ownerId: a,
      key: "a-duty",
      kind: "roster_duty",
      route: "DXB–FRA",
      codes: ["DXB", "FRA"],
      start: "2026-12-15",
      end: "2026-12-17"
    });

    const bSource = insertSource({ key: "b" });
    const bStaff = insertStaff(bSource, "222222");
    const bDuty = insertDuty({
      sourceId: bSource,
      ownerId: b,
      key: "b-duty",
      route: "DXB–HKG",
      codes: ["DXB", "HKG"],
      start: "2026-12-15",
      end: "2026-12-17"
    });
    insertOffer({
      sourceId: bSource,
      dutyId: bDuty,
      ownerId: b,
      staffId: bStaff,
      key: "b",
      wantedRoutes: ["NRT"],
      wantedDates: wantedDates()
    });

    const cSource = insertSource({ key: "c" });
    const cStaff = insertStaff(cSource, "444444");
    const cDuty = insertDuty({
      sourceId: cSource,
      ownerId: c,
      key: "c-duty",
      route: "DXB–NRT",
      codes: ["DXB", "NRT"],
      start: "2026-12-15",
      end: "2026-12-17"
    });
    insertOffer({
      sourceId: cSource,
      dutyId: cDuty,
      ownerId: c,
      staffId: cStaff,
      key: "c",
      wantedRoutes: ["FRA"],
      wantedDates: wantedDates()
    });

    return { a, b, c, rosterSource, bSource, cSource, bDuty, cDuty };
  })();
}

const nearbyNow = new Date("2026-12-02T10:00:00+04:00");
const freezeNow = new Date("2026-12-13T10:00:00+04:00");

test("date modes", () => {
  const same = [
    { startDate: "2026-12-15", endDate: "2026-12-17" },
    { startDate: "2026-12-15", endDate: "2026-12-17" },
    { startDate: "2026-12-15", endDate: "2026-12-17" }
  ];
  assert.equal(datesModeOk(same, "same"), true);
  assert.equal(datesModeOk(same, "nearby"), true);
  const oneDay = [
    { startDate: "2026-12-14", endDate: "2026-12-16" },
    { startDate: "2026-12-15", endDate: "2026-12-17" },
    { startDate: "2026-12-15", endDate: "2026-12-17" }
  ];
  assert.equal(datesModeOk(oneDay, "nearby"), true);
  assert.equal(datesModeOk(oneDay, "same"), false);
  const twoDay = [
    { startDate: "2026-12-14", endDate: "2026-12-16" },
    { startDate: "2026-12-15", endDate: "2026-12-17" },
    { startDate: "2026-12-16", endDate: "2026-12-18" }
  ];
  assert.equal(datesModeOk(twoDay, "nearby"), false);
});

test("anchored nearby chain, freeze, roster subtraction and date ambiguity", () => {
  const db = getDb();
  const { a, b, rosterSource, cDuty, bDuty } = seedChain();
  const admin = db.prepare("SELECT * FROM users WHERE id = ?").get(a);
  const duty = db.prepare("SELECT id FROM duties WHERE kind = 'roster_duty' AND owner_user_id = ?").get(a);

  const nearby = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(nearby.dateMode, "nearby");
  assert.equal(nearby.results.length, 1);
  assert.equal(nearby.results[0].status, "lead");
  assert.equal(nearby.results[0].assessments.A.rosterFit, "no_visible_clash");
  assert.ok(nearby.diagnostics.activeOffers >= 2);

  const frozen = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: freezeNow
  });
  assert.equal(frozen.dateMode, "same");
  assert.equal(frozen.results.length, 1);
  assert.equal(frozen.freeze.active, true);

  // A retained sim blocks the incoming duty, even if all three pilots fit.
  const sim = insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: "sim",
    kind: "roster_duty",
    category: "sim",
    route: null,
    codes: [],
    start: "2026-12-15",
    end: "2026-12-17"
  });
  const blocked = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(blocked.results.length, 0);
  assert.equal(blocked.pending.length, 0);
  db.prepare("DELETE FROM duties WHERE id = ?").run(sim);

  // Coverage that stops before the incoming duty is unknown, not a clear fit.
  db.prepare("UPDATE personal_rosters SET coverage_end = '2026-12-16' WHERE source_id = ?").run(rosterSource);
  const coverage = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(coverage.results.length, 0);
  assert.equal(coverage.pending.length, 1);
  assert.ok(coverage.pending[0].pendingReasons.some((reason) => /outside the dates/.test(reason)));
  db.prepare("UPDATE personal_rosters SET coverage_end = '2026-12-31' WHERE source_id = ?").run(rosterSource);

  // An ownerless offer is usable; the old query excluded it.
  db.prepare("UPDATE offers SET owner_user_id = NULL WHERE duty_id = ?").run(bDuty);
  const ownerless = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.ok(ownerless.stats.marketOffers >= 2);
  assert.equal(ownerless.results.length, 1);
  assert.equal(ownerless.results[0].confirmationPairs.B, null);

  // Month-day date precision is not a normal lead; it needs confirmation.
  db.prepare("UPDATE duties SET date_precision = 'month-day' WHERE id = ?").run(cDuty);
  const ambiguous = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(ambiguous.results.length, 0);
  assert.equal(ambiguous.pending.length, 1);
  assert.ok(ambiguous.diagnostics.datePrecision.ambiguous >= 1);
});
