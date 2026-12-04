import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-freeze-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "freeze-test-secret";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { detectFreezePublication, detectSpike, freezeStatus } = await import("../src/freeze.js");

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

let counter = 0;
function insertSource(occurredAt, groupName = "B777 FO swap shop") {
  counter += 1;
  getDb()
    .prepare(
      `INSERT INTO sources (adapter, group_key, group_name, external_message_id, sender_key,
         occurred_at, caption, source_kind, status, created_at, updated_at)
       VALUES ('demo', 'test', ?, ?, 'test', ?, '', 'market', 'parsed', ?, ?)`
    )
    .run(groupName, `ext-${counter}`, occurredAt, nowIso(), nowIso());
}

function clearSources() {
  getDb().prepare("DELETE FROM sources").run();
  getDb().prepare("DELETE FROM freeze_publications").run();
}

test("freeze is not active before the 7th at 12:00 Dubai", () => {
  const before = new Date("2026-12-07T11:00:00+04:00");
  const status = freezeStatus(getDb(), before);
  assert.equal(status.active, false);
  assert.equal(status.inWindow, false);
  assert.equal(status.detector, null);
});

test("a message burst during the freeze marks the roster as published", () => {
  clearSources();
  const now = new Date("2026-12-07T12:30:00+04:00");
  const occurredAt = new Date(now.getTime() - 5 * 60_000).toISOString();
  for (let index = 0; index < 36; index += 1) insertSource(occurredAt);

  const spike = detectSpike(getDb(), now);
  assert.equal(spike.detected, true);
  assert.equal(spike.total, 36);
  assert.ok(spike.maxBucket >= 30);

  const before = freezeStatus(getDb(), now);
  assert.equal(before.active, true);
  assert.equal(before.publication, null);
  assert.equal(before.detector.detected, true);

  const result = detectFreezePublication(getDb(), now);
  assert.equal(result.detected, true);
  const after = freezeStatus(getDb(), now);
  assert.equal(after.active, false);
  assert.ok(after.publication);
  assert.equal(after.publication.messageCount, 36);
});

test("sustained >10 messages per 15 minutes across three windows also detects", () => {
  clearSources();
  const now = new Date("2026-12-07T12:30:00+04:00");
  for (const minutesAgo of [10, 40, 70]) {
    const occurredAt = new Date(now.getTime() - minutesAgo * 60_000).toISOString();
    for (let index = 0; index < 11; index += 1) insertSource(occurredAt);
  }
  const spike = detectSpike(getDb(), now);
  assert.equal(spike.activeBuckets, 3);
  assert.equal(spike.detected, true);
});

test("a normal message rate does not mark the roster as published", () => {
  clearSources();
  const now = new Date("2026-12-07T12:30:00+04:00");
  const occurredAt = new Date(now.getTime() - 5 * 60_000).toISOString();
  for (let index = 0; index < 5; index += 1) insertSource(occurredAt);
  const spike = detectSpike(getDb(), now);
  assert.equal(spike.detected, false);
  assert.equal(freezeStatus(getDb(), now).publication, null);
});

test("the freeze window resets in the following month", () => {
  const nextMonth = new Date("2027-01-02T12:00:00+04:00");
  const status = freezeStatus(getDb(), nextMonth);
  assert.equal(status.active, false);
  assert.equal(status.inWindow, false);
  assert.equal(status.month, "2027-01");
});

test("freeze Telegram alerts explain activation and clearing", async () => {
  const { buildFreezeActiveTelegramText, buildFreezeClearedTelegramText } = await import(
    "../src/freezeAlerts.js"
  );
  const active = buildFreezeActiveTelegramText({
    startAt: "2026-12-07T08:00:00.000Z",
    month: "2026-12"
  });
  assert.match(active, /Roster freeze is active/);
  assert.match(active, /exactly identical in days/);
  const published = buildFreezeClearedTelegramText({ month: "2026-12" }, "published");
  assert.match(published, /Roster publication detected/);
  assert.match(published, /December 2026/);
  const closed = buildFreezeClearedTelegramText({ month: "2026-12" }, "window_closed");
  assert.match(closed, /Freeze window closed/);
});
