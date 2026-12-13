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
const { buildChains, datesModeOk, pairFingerprintFor } = await import("../src/chains.js");
const {
  routeTouchesEast,
  routeTouchesEurope,
  routeTouchesUnitedStates
} = await import("../src/continents.js");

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

function wipeChains() {
  const db = getDb();
  db.prepare("DELETE FROM chain_confirmations").run();
  db.prepare("DELETE FROM notifications").run();
  db.prepare("DELETE FROM duties").run();
  db.prepare("DELETE FROM offers").run();
  db.prepare("DELETE FROM personal_rosters").run();
  db.prepare("DELETE FROM staff_ids").run();
  db.prepare("DELETE FROM sources").run();
  db.prepare("DELETE FROM users").run();
}

// Three single-day duties one day apart: the closing link (C←A) is outside the
// ±1 day window even though A←B and B←C individually are within it.
function seedSingleDayChain() {
  const db = getDb();
  return db.transaction(() => {
    wipeChains();
    const a = insertUser("999999", "admin", "999999");
    const b = insertUser("222222", "crew", "222222");
    const c = insertUser("444444", "crew", "444444");

    const rosterSource = insertSource({ key: "roster-jan", ownerId: a, kind: "personal" });
    db.prepare(
      `INSERT INTO personal_rosters
        (source_id, user_id, status, coverage_start, coverage_end, roster_month, created_at, updated_at)
       VALUES (?, ?, 'parsed', '2027-01-01', '2027-01-31', '2027-01', ?, ?)`
    ).run(rosterSource, a, nowIso(), nowIso());
    insertDuty({
      sourceId: rosterSource,
      ownerId: a,
      key: "a-jan",
      kind: "roster_duty",
      route: "DXB–FRA",
      codes: ["DXB", "FRA"],
      start: "2027-01-10",
      end: "2027-01-10"
    });

    const bSource = insertSource({ key: "b-jan" });
    const bStaff = insertStaff(bSource, "222222");
    const bDuty = insertDuty({
      sourceId: bSource,
      ownerId: b,
      key: "b-jan",
      route: "DXB–HKG",
      codes: ["DXB", "HKG"],
      start: "2027-01-11",
      end: "2027-01-11"
    });
    insertOffer({
      sourceId: bSource,
      dutyId: bDuty,
      ownerId: b,
      staffId: bStaff,
      key: "b-jan",
      wantedRoutes: []
    });

    const cSource = insertSource({ key: "c-jan" });
    const cStaff = insertStaff(cSource, "444444");
    const cDuty = insertDuty({
      sourceId: cSource,
      ownerId: c,
      key: "c-jan",
      route: "DXB–NRT",
      codes: ["DXB", "NRT"],
      start: "2027-01-12",
      end: "2027-01-12"
    });
    insertOffer({
      sourceId: cSource,
      dutyId: cDuty,
      ownerId: c,
      staffId: cStaff,
      key: "c-jan",
      wantedRoutes: []
    });

    return { a, b, c, rosterSource, bSource, cSource, bDuty, cDuty };
  })();
}

const nearbyNow = new Date("2026-12-02T10:00:00+04:00");
const freezeNow = new Date("2026-12-13T10:00:00+04:00");
const januaryNow = new Date("2027-01-02T10:00:00+04:00");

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
  assert.equal(coverage.pending[0].state, "needs_data_correction");
  assert.ok(coverage.pending[0].stateReasons.some((reason) => /outside the dates/.test(reason)));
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

test("the closing link must also be within ±1 day", () => {
  const db = getDb();
  const { a } = seedSingleDayChain();
  const admin = db.prepare("SELECT * FROM users WHERE id = ?").get(a);
  const duty = db
    .prepare("SELECT id FROM duties WHERE kind = 'roster_duty' AND owner_user_id = ?")
    .get(a);

  assert.equal(
    datesModeOk(
      [
        { startDate: "2027-01-10", endDate: "2027-01-10" },
        { startDate: "2027-01-11", endDate: "2027-01-11" },
        { startDate: "2027-01-12", endDate: "2027-01-12" }
      ],
      "nearby"
    ),
    false
  );

  const result = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { open: true },
    mode: "nearby",
    verified: true,
    now: januaryNow
  });
  // A←B is +1 day and B←C is +1 day, but C←A is −2 days: not a nearby chain.
  assert.equal(result.dateMode, "nearby");
  assert.equal(result.results.length, 0);
  assert.equal(result.pending.length, 0);
  assert.ok(result.diagnostics.rejections.dateMode >= 1);
});

test("blank wanted dates do not force A's outgoing dates", () => {
  const db = getDb();
  const { a, bDuty, cDuty } = seedChain();
  // B and C end one day after A's duty; blank dates must still consider them.
  db.prepare(
    "UPDATE duties SET start_date = '2026-12-16', end_date = '2026-12-18' WHERE id IN (?, ?)"
  ).run(bDuty, cDuty);
  const admin = db.prepare("SELECT * FROM users WHERE id = ?").get(a);
  const duty = db
    .prepare("SELECT id FROM duties WHERE kind = 'roster_duty' AND owner_user_id = ?")
    .get(a);

  const result = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(result.dateMode, "nearby");
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].state, "contactable_lead");
  assert.notEqual(result.results[0].assessments.A.preferenceFit, "conflict");
});

test("ownerless offers need an owner or staff number to be a lead", () => {
  const db = getDb();
  const { a, bDuty } = seedChain();
  const admin = db.prepare("SELECT * FROM users WHERE id = ?").get(a);
  const duty = db
    .prepare("SELECT id FROM duties WHERE kind = 'roster_duty' AND owner_user_id = ?")
    .get(a);

  // Known staff number, no CrewSouk account: still a contactable lead.
  db.prepare("UPDATE offers SET owner_user_id = NULL WHERE duty_id = ?").run(bDuty);
  const unregistered = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(unregistered.results.length, 1);
  assert.equal(unregistered.results[0].state, "contactable_lead");
  assert.equal(unregistered.results[0].confirmationPairs.B, null);
  assert.equal(unregistered.results[0].canCopy, true);

  // No owner and no staff number: cannot establish a third pilot.
  db.prepare("UPDATE offers SET owner_user_id = NULL, staff_id_id = NULL WHERE duty_id = ?").run(
    bDuty
  );
  const ownerless = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(ownerless.results.length, 0);
  const corrected = ownerless.pending.find((item) => item.state === "needs_data_correction");
  assert.ok(corrected);
  assert.equal(corrected.canCopy, false);
  assert.ok(corrected.stateReasons.some((reason) => /no identified owner/i.test(reason)));
});

test("a decline makes the unchanged chain not actionable", () => {
  const db = getDb();
  const { a, b } = seedChain();
  const admin = db.prepare("SELECT * FROM users WHERE id = ?").get(a);
  const duty = db
    .prepare("SELECT id FROM duties WHERE kind = 'roster_duty' AND owner_user_id = ?")
    .get(a);
  const first = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  const chain = first.results[0];
  db.prepare(
    `INSERT INTO chain_confirmations
       (chain_id, fingerprint, pair_fingerprint, requested_by, user_id, role, status, created_at, updated_at)
     VALUES (?, ?, 'manual', ?, ?, 'B', 'declined', ?, ?)`
  ).run(chain.chainId, chain.fingerprint, a, b, nowIso(), nowIso());

  const second = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  const updated = second.pending.find((item) => item.chainId === chain.chainId);
  assert.ok(updated);
  assert.equal(updated.state, "not_actionable");
  assert.equal(updated.canCopy, false);
  assert.ok(updated.stateReasons.some((reason) => /B declined/.test(reason)));
});

test("a changed release time expires the pair even with the same IDs", () => {
  const db = getDb();
  const { a, b, bDuty, cDuty } = seedChain();
  const confirmation = {
    chainId: "chain-x",
    role: "B",
    requestedBy: a,
    userId: b,
    counterpartUserId: null,
    giveOfferId: null,
    giveDutyId: bDuty,
    receiveOfferId: null,
    receiveDutyId: cDuty
  };
  const before = pairFingerprintFor(db, confirmation);
  db.prepare("UPDATE duties SET times_json = ?, updated_at = ? WHERE id = ?").run(
    JSON.stringify(["10:30", "19:30"]),
    nowIso(),
    bDuty
  );
  const after = pairFingerprintFor(db, confirmation);
  assert.ok(before);
  assert.ok(after);
  assert.equal(before === after, false);
});

test("withdrawal or a freeze between render and copy drops the chain", () => {
  const db = getDb();
  const { a, bDuty, cDuty } = seedChain();
  db.prepare(
    "UPDATE duties SET start_date = '2026-12-16', end_date = '2026-12-18' WHERE id IN (?, ?)"
  ).run(bDuty, cDuty);
  const admin = db.prepare("SELECT * FROM users WHERE id = ?").get(a);
  const duty = db
    .prepare("SELECT id FROM duties WHERE kind = 'roster_duty' AND owner_user_id = ?")
    .get(a);

  const before = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(before.results.length, 1);
  const chainId = before.results[0].chainId;

  // A freeze forces same dates, so the shifted duties no longer qualify.
  const frozen = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: freezeNow
  });
  assert.equal(frozen.dateMode, "same");
  assert.equal(
    [...frozen.results, ...frozen.pending].some((item) => item.chainId === chainId),
    false
  );

  // A withdrawal removes B's offer entirely.
  db.prepare("UPDATE offers SET status = 'withdrawn' WHERE duty_id = ?").run(bDuty);
  const withdrawn = buildChains(db, admin, {
    dutyIds: [duty.id],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  assert.equal(
    [...withdrawn.results, ...withdrawn.pending].some((item) => item.chainId === chainId),
    false
  );
});

test("US and East presets identify destinations distinctly", () => {
  assert.equal(routeTouchesUnitedStates(["DXB", "JFK"]), true);
  assert.equal(routeTouchesUnitedStates(["DXB", "NRT"]), false);
  assert.equal(routeTouchesEast(["DXB", "NRT"]), true);
  assert.equal(routeTouchesEast(["DXB", "SYD"]), true);
  assert.equal(routeTouchesEast(["DXB", "HKG"]), true);
  assert.equal(routeTouchesEast(["DXB", "DOH"]), false);
  assert.equal(routeTouchesEurope(["DXB", "FRA"]), true);
  assert.equal(routeTouchesEurope(["DXB", "JFK"]), false);
  assert.equal(routeTouchesUnitedStates(["DXB", "DWC"]), false);
});
