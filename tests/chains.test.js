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
const { buildChains, datesModeOk, datesSwapOk, pairFingerprintFor } = await import(
  "../src/chains.js"
);
const {
  getPlanRow,
  planCopyText,
  presentPlan,
  recordProgress,
  revalidatePlan,
  setBridgeAcceptance,
  setInterest,
  upsertPlanFromChain
} = await import("../src/chainPlans.js");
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
      start: "2027-01-12",
      end: "2027-01-12"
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
      start: "2027-01-11",
      end: "2027-01-11"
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

function adminFor(db, id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}

function rosterDutyId(db, a) {
  return db.prepare("SELECT id FROM duties WHERE kind = 'roster_duty' AND owner_user_id = ? LIMIT 1").get(a).id;
}

function pickChain(result) {
  return [...(result.results || []), ...(result.pending || [])].find(
    (item) => Array.isArray(item.swaps) && item.swaps.length === 2
  );
}

test("per-swap date policy", () => {
  const jan = (day) => ({ startDate: `2027-01-${String(day).padStart(2, "0")}`, endDate: `2027-01-${String(day).padStart(2, "0")}` });
  assert.equal(datesSwapOk(jan(10), jan(11), "nearby"), true);
  assert.equal(datesSwapOk(jan(10), jan(12), "nearby"), false);
  assert.equal(datesSwapOk(jan(10), jan(11), "same"), false);
  assert.equal(datesSwapOk(jan(10), jan(10), "same"), true);
});

test("canonical sequence is exactly two bilateral swaps", () => {
  const db = getDb();
  const { a } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const result = buildChains(db, admin, {
    dutyIds: [duty],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  const chain = pickChain(result);
  assert.ok(chain, "expected a two-swap chain");
  assert.equal(chain.swaps.length, 2);
  const [s1, s2] = chain.swaps;
  // Swap 1: you give original, receive bridge. P1 receives original.
  assert.equal(s1.kind, "bridge");
  assert.equal(s1.youGive.route, "DXB–FRA");
  assert.equal(s1.youReceive.route, "DXB–NRT");
  assert.equal(s1.counterpart.label, "Staff 444444");
  // Swap 2: you give bridge, receive target. P2 receives bridge.
  assert.equal(s2.kind, "target");
  assert.equal(s2.youGive.route, "DXB–NRT");
  assert.equal(s2.youReceive.route, "DXB–HKG");
  assert.equal(s2.counterpart.label, "Staff 222222");
  // Nobody gives without receiving: each swap has both sides.
  for (const swap of chain.swaps) {
    assert.ok(swap.youGive && swap.youReceive);
    assert.ok(swap.counterpart);
  }
  assert.equal(chain.original.route, "DXB–FRA");
  assert.equal(chain.bridge.route, "DXB–NRT");
  assert.equal(chain.target.route, "DXB–HKG");
  assert.equal(chain.netEffect, "Your final duty starts on the same day.");
  assert.equal(chain.state, "needs_bridge_acceptance");
});

test("date drift 10/11/12 passes nearby, fails same/freeze/explicit target dates", () => {
  const db = getDb();
  const { a } = seedSingleDayChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);

  const nearby = buildChains(db, admin, {
    dutyIds: [duty],
    goalInput: { open: true },
    mode: "nearby",
    verified: true,
    now: januaryNow
  });
  const chain = pickChain(nearby);
  assert.ok(chain, "10/11/12 should pass as two ±1 swaps");
  assert.equal(chain.swaps[0].youGive.startDate, "2027-01-10");
  assert.equal(chain.swaps[0].youReceive.startDate, "2027-01-11");
  assert.equal(chain.swaps[1].youGive.startDate, "2027-01-11");
  assert.equal(chain.swaps[1].youReceive.startDate, "2027-01-12");

  const same = buildChains(db, admin, {
    dutyIds: [duty],
    goalInput: { open: true },
    mode: "same",
    verified: true,
    now: januaryNow
  });
  assert.equal([...(same.results || []), ...(same.pending || [])].length, 0);

  const frozen = buildChains(db, admin, {
    dutyIds: [duty],
    goalInput: { open: true },
    mode: "nearby",
    verified: true,
    now: new Date("2027-01-08T10:00:00+04:00")
  });
  assert.equal(frozen.dateMode, "same");
  assert.equal([...(frozen.results || []), ...(frozen.pending || [])].length, 0);

  const explicit = buildChains(db, admin, {
    dutyIds: [duty],
    goalInput: { dates: [{ start: "2027-01-10", end: "2027-01-10" }] },
    mode: "nearby",
    verified: true,
    now: januaryNow
  });
  assert.equal(pickChain(explicit), undefined, "explicit target date excludes the 12th");
});

test("date drift across a month boundary respects roster coverage", () => {
  const db = getDb();
  const { a, rosterSource, bDuty, cDuty } = seedSingleDayChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  db.prepare("UPDATE duties SET start_date = ?, end_date = ? WHERE id = ?").run(
    "2027-01-31",
    "2027-01-31",
    duty
  );
  db.prepare("UPDATE duties SET start_date = ?, end_date = ? WHERE id = ?").run(
    "2027-02-01",
    "2027-02-01",
    cDuty
  );
  db.prepare("UPDATE duties SET start_date = ?, end_date = ? WHERE id = ?").run(
    "2027-02-02",
    "2027-02-02",
    bDuty
  );
  const build = (coverageEnd) => {
    db.prepare("UPDATE personal_rosters SET coverage_end = ? WHERE source_id = ?").run(
      coverageEnd,
      rosterSource
    );
    return buildChains(db, admin, {
      dutyIds: [duty],
      goalInput: { open: true },
      mode: "nearby",
      verified: true,
      now: januaryNow
    });
  };
  assert.ok(pickChain(build("2027-02-28")), "covered month boundary should pass");
  const uncovered = build("2027-01-31");
  const pending = pickChain(uncovered);
  assert.ok(pending, "uncovered target should still surface");
  assert.equal(pending.state, "needs_data_correction");
});

test("bridge or target roster clashes are rejected independently", () => {
  const db = getDb();
  const { a, rosterSource, bDuty, cDuty } = seedChain();
  // A 15–17, bridge C 16–18, target B 17–19.
  db.prepare("UPDATE duties SET start_date='2026-12-16', end_date='2026-12-18' WHERE id=?").run(cDuty);
  db.prepare("UPDATE duties SET start_date='2026-12-17', end_date='2026-12-19' WHERE id=?").run(bDuty);
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const build = () =>
    buildChains(db, admin, {
      dutyIds: [duty],
      goalInput: { routes: ["HKG"] },
      mode: "nearby",
      verified: true,
      now: nearbyNow
    });

  assert.ok(pickChain(build()), "baseline chain should exist");
  const bridgeClash = insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: "bridge-clash",
    kind: "roster_duty",
    route: null,
    codes: [],
    start: "2026-12-16",
    end: "2026-12-16"
  });
  assert.equal([...build().results, ...build().pending].length, 0, "bridge clash rejects");
  db.prepare("DELETE FROM duties WHERE id = ?").run(bridgeClash);

  const targetClash = insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: "target-clash",
    kind: "roster_duty",
    route: null,
    codes: [],
    start: "2026-12-19",
    end: "2026-12-19"
  });
  assert.equal([...build().results, ...build().pending].length, 0, "target clash rejects");
  db.prepare("DELETE FROM duties WHERE id = ?").run(targetClash);
});

test("unknown roster coverage becomes a data blocker, not a lead", () => {
  const db = getDb();
  const { a, rosterSource } = seedChain();
  db.prepare("UPDATE personal_rosters SET coverage_end = '2026-12-14' WHERE source_id = ?").run(
    rosterSource
  );
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const result = buildChains(db, admin, {
    dutyIds: [duty],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  const chain = pickChain(result);
  assert.ok(chain);
  assert.equal(chain.state, "needs_data_correction");
  assert.ok(chain.blockers.some((blocker) => blocker.type === "data"));
});

test("bridge unanswered and bridge refused differ", () => {
  const db = getDb();
  const { a } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const result = buildChains(db, admin, {
    dutyIds: [duty],
    goalInput: { routes: ["HKG"] },
    mode: "nearby",
    verified: true,
    now: nearbyNow
  });
  const chain = pickChain(result);
  let plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  let built = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  assert.equal(built.bridgeAcceptance, "unknown");
  assert.ok(built.blockers.some((blocker) => blocker.type === "bridge_acceptance"));
  assert.notEqual(built.state, "not_actionable");

  setBridgeAcceptance(db, plan.id, a, "refuse", null);
  built = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  assert.equal(built.bridgeAcceptance, "refused");
  assert.equal(built.state, "not_actionable");
});

test("interest and submission do not mark you as holding the bridge", () => {
  const db = getDb();
  const { a } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  setBridgeAcceptance(db, plan.id, a, "accept", null);
  setInterest(db, plan.id, a, 2, "request", null);
  let current = getPlanRow(db, plan.id, a);
  assert.equal(current.phase, "planning");
  assert.equal(current.payload.progress?.swap1, undefined);

  recordProgress(db, plan.id, a, 1, "submitted", "pilot_reported", null);
  current = getPlanRow(db, plan.id, a);
  assert.equal(current.phase, "swap1_submitted");
  assert.equal(current.payload.progress.swap1.status, "submitted");
  assert.notEqual(current.phase, "swap1_completed");
});

test("swap 1 completion survives offer loss and binds the acquired bridge", () => {
  const db = getDb();
  const { a, rosterSource, bDuty, cDuty } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const bridge = chain.bridge;
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  recordProgress(db, plan.id, a, 1, "completed", "pilot_reported", null);

  // P1's offer and the original duty disappear after the reported swap.
  db.prepare("UPDATE offers SET status = 'withdrawn' WHERE duty_id = ?").run(cDuty);
  db.prepare("UPDATE duties SET removed = 1 WHERE id = ?").run(duty);

  const beforeBinding = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: nearbyNow
  });
  assert.equal(beforeBinding.status, "ok");
  assert.ok(beforeBinding.blockers.some((blocker) => blocker.type === "bridge_reported"));

  // The acquired bridge arrives as a new roster row.
  insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: bridge.dutyCode,
    kind: "roster_duty",
    route: bridge.route,
    codes: bridge.routeCodes,
    start: bridge.startDate,
    end: bridge.endDate
  });
  const afterBinding = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: nearbyNow
  });
  assert.equal(afterBinding.status, "ok");
  assert.equal(getPlanRow(db, plan.id, a).phase, "swap1_completed");
  assert.ok(bDuty);
});

test("a failed second swap keeps swap 1 and reports the bridge", () => {
  const db = getDb();
  const { a, rosterSource, bDuty, cDuty } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const bridge = chain.bridge;
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  recordProgress(db, plan.id, a, 1, "completed", "pilot_reported", null);
  db.prepare("UPDATE offers SET status = 'withdrawn' WHERE duty_id = ?").run(cDuty);
  db.prepare("UPDATE duties SET removed = 1 WHERE id = ?").run(duty);
  insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: bridge.dutyCode,
    kind: "roster_duty",
    route: bridge.route,
    codes: bridge.routeCodes,
    start: bridge.startDate,
    end: bridge.endDate
  });

  db.prepare("UPDATE offers SET status = 'withdrawn' WHERE duty_id = ?").run(bDuty);
  const revalidation = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: nearbyNow
  });
  assert.equal(revalidation.status, "blocked");
  assert.ok(revalidation.blockers.some((blocker) => blocker.type === "target_withdrawn"));
  assert.equal(getPlanRow(db, plan.id, a).phase, "swap1_completed");
  assert.equal(getPlanRow(db, plan.id, a).payload.bridge.route, "DXB–NRT");
});

test("a freeze after swap 1 blocks the remaining swap", () => {
  const db = getDb();
  const { a, rosterSource, bDuty, cDuty } = seedChain();
  db.prepare("UPDATE duties SET start_date='2026-12-16', end_date='2026-12-18' WHERE id=?").run(cDuty);
  db.prepare("UPDATE duties SET start_date='2026-12-17', end_date='2026-12-19' WHERE id=?").run(bDuty);
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const bridge = chain.bridge;
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  recordProgress(db, plan.id, a, 1, "completed", "pilot_reported", null);
  db.prepare("UPDATE offers SET status = 'withdrawn' WHERE duty_id = ?").run(cDuty);
  db.prepare("UPDATE duties SET removed = 1 WHERE id = ?").run(duty);
  insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: bridge.dutyCode,
    kind: "roster_duty",
    route: bridge.route,
    codes: bridge.routeCodes,
    start: bridge.startDate,
    end: bridge.endDate
  });
  const revalidation = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: freezeNow
  });
  assert.equal(revalidation.status, "changed");
  assert.ok(revalidation.blockers.some((blocker) => blocker.type === "dates"));
});

test("stale bridge identity cannot silently rebind", () => {
  const db = getDb();
  const { a, rosterSource, cDuty } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const bridge = chain.bridge;
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  recordProgress(db, plan.id, a, 1, "completed", "pilot_reported", null);
  db.prepare("UPDATE offers SET status = 'withdrawn' WHERE duty_id = ?").run(cDuty);
  db.prepare("UPDATE duties SET removed = 1 WHERE id = ?").run(duty);

  // Same flight number, different date: cannot stand in for the bridge.
  const otherDate = insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: "bridge-other-date",
    kind: "roster_duty",
    route: bridge.route,
    codes: bridge.routeCodes,
    start: "2026-12-20",
    end: "2026-12-22"
  });
  db.prepare("UPDATE duties SET duty_code = ? WHERE id = ?").run(bridge.dutyCode, otherDate);
  const sameNumberOtherDate = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: nearbyNow
  });
  assert.ok(sameNumberOtherDate.blockers.some((blocker) => blocker.type === "bridge_reported"));

  // Matching row but changed timings: reassess.
  const bound = insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: "bridge-bound",
    kind: "roster_duty",
    route: bridge.route,
    codes: bridge.routeCodes,
    start: bridge.startDate,
    end: bridge.endDate
  });
  db.prepare("UPDATE duties SET duty_code = ? WHERE id = ?").run(bridge.dutyCode, bound);
  db.prepare("UPDATE duties SET times_json = ? WHERE id = ?").run(
    JSON.stringify(["10:00", "19:00"]),
    bound
  );
  const changedTimings = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: nearbyNow
  });
  assert.ok(changedTimings.blockers.some((blocker) => blocker.type === "bridge_changed"));
});

test("plan transitions are idempotent", () => {
  const db = getDb();
  const { a } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  const first = setBridgeAcceptance(db, plan.id, a, "accept", null).plan;
  const second = setBridgeAcceptance(db, plan.id, a, "accept", null).plan;
  assert.equal(first.version, second.version);

  const i1 = setInterest(db, plan.id, a, 1, "interested", null).plan;
  const i2 = setInterest(db, plan.id, a, 1, "interested", null).plan;
  assert.equal(i1.version, i2.version);

  const p1 = recordProgress(db, plan.id, a, 1, "completed", "pilot_reported", null).plan;
  const p2 = recordProgress(db, plan.id, a, 1, "completed", "pilot_reported", null).plan;
  assert.equal(p1.phase, "swap1_completed");
  assert.equal(p2.version, p1.version);
});

function prepareAfterSwap1() {
  const db = getDb();
  const seeded = seedChain();
  const { a, rosterSource, bDuty, cDuty } = seeded;
  // A 15–17, bridge 16–18, target 17–19.
  db.prepare("UPDATE duties SET start_date='2026-12-16', end_date='2026-12-18' WHERE id=?").run(cDuty);
  db.prepare("UPDATE duties SET start_date='2026-12-17', end_date='2026-12-19' WHERE id=?").run(bDuty);
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, {
      dutyIds: [duty],
      goalInput: { routes: ["HKG"] },
      mode: "nearby",
      verified: true,
      now: nearbyNow
    })
  );
  const bridge = chain.bridge;
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  recordProgress(db, plan.id, a, 1, "completed", "pilot_reported", null);
  db.prepare("UPDATE offers SET status='withdrawn' WHERE duty_id=?").run(cDuty);
  db.prepare("UPDATE duties SET removed=1 WHERE id=?").run(duty);
  const acquired = insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: "bridge-acquired",
    kind: "roster_duty",
    route: bridge.route,
    codes: bridge.routeCodes,
    start: bridge.startDate,
    end: bridge.endDate
  });
  db.prepare("UPDATE duties SET duty_code=? WHERE id=?").run(bridge.dutyCode, acquired);
  return { ...seeded, admin, duty, chain, plan, bridge, acquiredId: acquired };
}

test("after swap 1, a new sim that conflicts with the target blocks swap 2", () => {
  const db = getDb();
  const { a, rosterSource, plan, administered } = (() => {
    const ctx = prepareAfterSwap1();
    return { ...ctx, administered: ctx.admin };
  })();
  // Sim on the target (19 Dec) but not the bridge (16–18).
  insertDuty({
    sourceId: rosterSource,
    ownerId: a,
    key: "target-sim",
    kind: "roster_duty",
    category: "sim",
    route: null,
    codes: [],
    start: "2026-12-19",
    end: "2026-12-19"
  });
  const revalidation = revalidatePlan(db, getPlanRow(db, plan.id, a), administered, {
    verified: true,
    now: nearbyNow
  });
  assert.equal(revalidation.status, "changed");
  assert.ok(
    revalidation.blockers.some(
      (blocker) => blocker.type === "roster_conflict" && blocker.step === 2
    )
  );
  assert.equal(getPlanRow(db, plan.id, a).phase, "swap1_completed");
});

test("after swap 1, missing target coverage is unknown, not clear", () => {
  const db = getDb();
  const { a, rosterSource, plan, admin } = prepareAfterSwap1();
  db.prepare("UPDATE personal_rosters SET coverage_end='2026-12-18' WHERE source_id=?").run(
    rosterSource
  );
  const revalidation = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: nearbyNow
  });
  assert.equal(revalidation.status, "changed");
  assert.ok(
    revalidation.blockers.some(
      (blocker) => blocker.type === "roster_coverage_unknown" && blocker.step === 2
    )
  );
});

test("a listing that closes after submission is outcome-unknown, and progress can still be recorded", () => {
  const db = getDb();
  const { a, bDuty, plan, admin } = prepareAfterSwap1();
  recordProgress(db, plan.id, a, 2, "submitted", "pilot_reported", null);
  let current = getPlanRow(db, plan.id, a);
  assert.equal(current.phase, "swap1_completed");
  assert.equal(current.payload.progress.swap2.status, "submitted");

  db.prepare("UPDATE offers SET status='withdrawn' WHERE duty_id=?").run(bDuty);
  const revalidation = revalidatePlan(db, current, admin, { verified: true, now: nearbyNow });
  assert.equal(revalidation.status, "outcome_unknown");
  assert.ok(revalidation.blockers.some((blocker) => blocker.type === "listing_closed"));

  const recorded = recordProgress(db, plan.id, a, 2, "completed", "pilot_reported", null);
  assert.equal(recorded.plan.phase, "swap2_completed");
});

test("a bridge listing that closes after swap 1 submission is outcome-unknown", () => {
  const db = getDb();
  const { a, cDuty } = (() => {
    const ctx = seedChain();
    return { ...ctx };
  })();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  recordProgress(db, plan.id, a, 1, "submitted", "pilot_reported", null);
  db.prepare("UPDATE offers SET status='withdrawn' WHERE duty_id=?").run(cDuty);
  const revalidation = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: nearbyNow
  });
  assert.equal(revalidation.status, "outcome_unknown");
  assert.ok(
    revalidation.blockers.some(
      (blocker) => blocker.type === "listing_closed" && blocker.step === 1
    )
  );
  const recorded = recordProgress(db, plan.id, a, 1, "completed", "pilot_reported", null);
  assert.equal(recorded.plan.phase, "swap1_completed");
});

test("saved-plan validation does not depend on the search result set", () => {
  const db = getDb();
  const { a } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  // Deselect the anchor so a discovery search would no longer return it.
  db.prepare("UPDATE duties SET selected = 0 WHERE id = ?").run(duty);
  const revalidation = revalidatePlan(db, getPlanRow(db, plan.id, a), admin, {
    verified: true,
    now: nearbyNow
  });
  assert.notEqual(revalidation.status, "changed");
  assert.equal(revalidation.blockers.some((blocker) => blocker.type === "plan_stale"), false);
});

test("plan details and copy use current staff visibility, not creation-time visibility", () => {
  const db = getDb();
  const { a } = seedChain();
  const admin = adminFor(db, a);
  const duty = rosterDutyId(db, a);
  const chain = pickChain(
    buildChains(db, admin, { dutyIds: [duty], goalInput: { routes: ["HKG"] }, mode: "nearby", verified: true, now: nearbyNow })
  );
  const plan = upsertPlanFromChain(db, a, chain, {
    mode: "nearby",
    goal: { routes: ["HKG"] },
    dutyIds: [duty]
  });
  const visible = presentPlan(plan, { verified: true });
  assert.ok(visible.swaps[0].counterpart.label.includes("444444"));

  const masked = presentPlan(plan, { verified: false });
  assert.equal(masked.swaps[0].counterpart.label.includes("444444"), false);
  assert.ok(masked.swaps[0].counterpart.label.includes("•"));
  assert.equal(planCopyText(masked).includes("444444"), false);
  assert.ok(plan.history || plan.phase);
});
