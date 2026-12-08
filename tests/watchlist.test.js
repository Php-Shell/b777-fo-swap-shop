import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-watchlist-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "watchlist-test-secret";
process.env.TELEGRAM_BOT_TOKEN = "watchlist-test-token";
process.env.TELEGRAM_CHAT_ID = "watchlist-admin-chat";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { addDaysToDateKey, dubaiDateKey } = await import("../src/marketTime.js");
const {
  addWatch,
  buildWatchTelegramText,
  listWatches,
  notifyWatchMatches,
  removeWatch,
  serializeWatch,
  watchLabel,
  watchMatchesOffer
} = await import("../src/watchlist.js");

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

let staffSeq = 810001;
function addUser() {
  const staff = String(staffSeq++);
  return Number(
    getDb()
      .prepare(
        "INSERT INTO users (username, display_name, role, staff_number, password_hash, active, created_at) VALUES (?, 'Watch tester', 'crew', ?, 'x', 1, ?)"
      )
      .run(staff, staff, nowIso()).lastInsertRowid
  );
}

test("a watch needs a route, a date, or both and dates cannot be reversed", () => {
  const user = addUser();
  assert.throws(() => addWatch(user, {}), /watch_route_or_dates_required/);
  assert.throws(() => addWatch(user, { route: "??" }), /watch_route_invalid/);
  assert.throws(
    () => addWatch(user, { startDate: "2026-12-20", endDate: "2026-12-10" }),
    /watch_dates_reversed/
  );
  assert.throws(() => addWatch(user, { startDate: "20/12/2026" }), /watch_dates_invalid/);
});

test("route and date watches match overlapping offers", () => {
  const offer = {
    route: "GIG-EZE-GIG",
    routeCodes: ["GIG", "EZE"],
    start_date: "2026-12-20",
    end_date: "2026-12-22"
  };
  assert.equal(watchMatchesOffer({ route: "EZE" }, offer), true);
  assert.equal(watchMatchesOffer({ route: "FRA" }, offer), false);
  assert.equal(watchMatchesOffer({ start_date: "2026-12-21", end_date: "2026-12-21" }, offer), true);
  assert.equal(watchMatchesOffer({ start_date: "2026-12-23" }, offer), false);
  assert.equal(
    watchMatchesOffer({ route: "EZE", start_date: "2026-12-23", end_date: "2026-12-24" }, offer),
    false
  );
  assert.equal(watchMatchesOffer({}, offer), false);
  assert.equal(watchMatchesOffer({ safety_pilot: 1 }, { ...offer, duty_code: "508-A" }), true);
  assert.equal(watchMatchesOffer({ safety_pilot: 1 }, { ...offer, duty_code: "508" }), false);
  assert.equal(watchMatchesOffer({ compensation: 1 }, { ...offer, compensation_flag: 1 }), true);
  assert.equal(watchMatchesOffer({ compensation: 1 }, { ...offer, compensation_flag: 0 }), false);
  assert.equal(watchMatchesOffer({ augmenting: 1 }, { ...offer, tripKind: "augmenting" }), true);
  assert.equal(watchMatchesOffer({ augmenting: 1 }, { ...offer, tripKind: "deadheading" }), false);
  assert.equal(watchMatchesOffer({ deadheading: 1 }, { ...offer, tripKind: "deadheading" }), true);
  assert.equal(
    watchMatchesOffer({ augmenting: 1, deadheading: 1 }, { ...offer, tripKind: "augmenting" }),
    true
  );
  assert.equal(
    watchMatchesOffer({ augmenting: 1, deadheading: 1 }, { ...offer, tripKind: "standard" }),
    false
  );
});

test("watches can target augmenting and deadheading offers", () => {
  const user = addUser();
  const augmenting = addWatch(user, { augmenting: true });
  assert.equal(serializeWatch(augmenting.watch).augmenting, true);
  assert.equal(watchLabel(augmenting.watch), "Augmenting");
  const deadheading = addWatch(user, { deadheading: true });
  assert.equal(serializeWatch(deadheading.watch).deadheading, true);
  assert.equal(watchLabel(deadheading.watch), "Deadheading");
  const both = addWatch(user, { augmenting: true, deadheading: true });
  assert.equal(watchLabel(both.watch), "Augmenting or deadheading");
});

test("watches can target safety pilot and compensation offers", () => {
  const user = addUser();
  const safety = addWatch(user, { safetyPilot: true });
  assert.equal(safety.watch.safety_pilot, 1);
  assert.equal(serializeWatch(safety.watch).safetyPilot, true);
  assert.equal(watchLabel(safety.watch), "Safety pilot");
  const compensation = addWatch(user, { compensation: true });
  assert.equal(compensation.watch.compensation, 1);
  assert.equal(serializeWatch(compensation.watch).compensation, true);
  assert.equal(watchLabel(compensation.watch), "Compensation");
  addWatch(user, { safetyPilot: true, compensation: true });
  assert.equal(listWatches(user).length, 3);
  assert.throws(() => addWatch(user, {}), /watch_route_or_dates_required/);
});

test("adding the same watch twice returns the existing row", () => {
  const user = addUser();
  const first = addWatch(user, { route: "fra" });
  assert.equal(first.existing, false);
  assert.equal(first.watch.route, "FRA");
  const second = addWatch(user, { route: "FRA" });
  assert.equal(second.existing, true);
  assert.equal(second.watch.id, first.watch.id);
  assert.equal(listWatches(user).length, 1);
});

test("watches are private to their owner and removable", () => {
  const owner = addUser();
  const other = addUser();
  const { watch } = addWatch(owner, { route: "SIN" });
  assert.equal(removeWatch(other, watch.id), 0);
  assert.equal(listWatches(owner).length, 1);
  assert.equal(removeWatch(owner, watch.id), 1);
  assert.equal(listWatches(owner).length, 0);
});

test("watch alerts are privacy safe and name the watch", () => {
  const text = buildWatchTelegramText({
    labels: ["FRA · 20 Dec 2026 – 22 Dec 2026"],
    offer: { route: "FRA", duty_code: "045", start_date: "2026-12-20", end_date: "2026-12-22" }
  });
  assert.match(text, /New offer matches your watch/);
  assert.match(text, /Watch: FRA/);
  assert.match(text, /#market/);
  assert.equal(text.includes("123456"), false);
});

test("a user can keep up to 25 watches", () => {
  const user = addUser();
  for (let index = 0; index < 25; index += 1) {
    addWatch(user, { route: "FRA", startDate: `2027-01-${String(index + 1).padStart(2, "0")}` });
  }
  assert.throws(() => addWatch(user, { route: "SIN" }), /watch_limit_reached/);
});

test("digest watch alerts are queued once and deduplicated", async () => {
  const db = getDb();
  const user = addUser();
  const timestamp = nowIso();
  db.prepare(
    "INSERT INTO telegram_links (user_id, chat_id, telegram_username, linked_at, alerts_mode) VALUES (?, ?, 'watchtest', ?, 'digest')"
  ).run(user, `chat-${user}`, timestamp);
  const start = addDaysToDateKey(dubaiDateKey(), 5);
  const source = db
    .prepare(
      `INSERT INTO sources (adapter, group_key, group_name, external_message_id, sender_key,
         sender_label, occurred_at, caption, source_kind, status, created_at, updated_at)
       VALUES ('demo', 'test', 'Test group', ?, 'test', 'Test', ?, '', 'market', 'parsed', ?, ?)`
    )
    .run(`watch-source-${user}`, timestamp, timestamp, timestamp);
  const sourceId = Number(source.lastInsertRowid);
  const duty = db
    .prepare(
      `INSERT INTO duties (source_id, group_key, stable_key, kind, category, duty_code, route,
         route_codes_json, start_date, end_date, date_precision, year_inferred, confidence,
         uncertain, selected, removed, created_at, updated_at)
       VALUES (?, 'test', 'd0', 'offer_duty', 'flight', '045', 'FRA', '["FRA"]', ?, ?, 'full', 1, 0.9, 0, 1, 0, ?, ?)`
    )
    .run(sourceId, start, start, timestamp, timestamp);
  const dutyId = Number(duty.lastInsertRowid);
  db.prepare(
    `INSERT INTO offers (source_id, duty_id, sender_key, sender_label, intent, status,
       attribution_status, wanted_dates_json, wanted_routes_json, wanted_text, conditions_text,
       compensation_flag, confidence, created_at, updated_at)
     VALUES (?, ?, 'test', 'Test', 'offered', 'active', 'provisional', '[]', '[]', '', '', 0, 0.9, ?, ?)`
  ).run(sourceId, dutyId, timestamp, timestamp);
  const { watch } = addWatch(user, { route: "FRA", startDate: start, endDate: start });

  const first = await notifyWatchMatches(db, sourceId);
  assert.equal(first.queued, 1);
  const second = await notifyWatchMatches(db, sourceId);
  assert.equal(second.queued, 0);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM telegram_match_digest WHERE user_id = ?").get(user).n,
    1
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM watch_alerts WHERE watch_id = ?").get(watch.id).n,
    1
  );
});
