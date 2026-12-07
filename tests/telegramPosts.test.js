import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-telegram-posts-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "telegram-posts-test-secret";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { createSource, registerPersonalRoster } = await import("../src/ingest.js");
const { processSource } = await import("../src/pipeline/process.js");
const { postPersonalRosterToMarket } = await import("../src/telegramPosts.js");
const { calendarResult } = await import("./helpers.js");

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

function addUser(staffNumber) {
  return Number(
    getDb()
      .prepare(
        "INSERT INTO users (username, display_name, role, staff_number, password_hash, active, created_at) VALUES (?, ?, 'crew', ?, 'x', 1, ?)"
      )
      .run(`crew-${staffNumber}`, "Crew", staffNumber, nowIso()).lastInsertRowid
  );
}

async function personalRoster(userId, { caption = "Offering 045 FRA 12-14 Jan", sha = "a".repeat(64) } = {}) {
  const created = createSource({
    adapter: "manual",
    groupKey: `personal:${userId}`,
    groupName: "Private roster upload",
    externalMessageId: `telegram:1:${sha.slice(0, 4)}`,
    senderKey: `personal:${userId}`,
    senderLabel: "Private roster",
    occurredAt: nowIso(),
    caption,
    media: {
      sha256: sha,
      path: path.join(dataDir, "media", `${sha.slice(0, 8)}.png`),
      mime: "image/png",
      width: 1000,
      height: 900,
      phash: "0123456789abcdef"
    },
    sourceKind: "personal",
    ownerUserId: userId
  });
  registerPersonalRoster(created.sourceId, userId);
  await processSource(created.sourceId, {
    ocrRunner: async () => ({ key: `k-${sha.slice(0, 6)}`, result: calendarResult(), cacheHit: false })
  });
  return created.sourceId;
}

test("only the owner can post a personal roster to Market", async () => {
  const owner = addUser("000201");
  const other = addUser("000202");
  const sourceId = await personalRoster(owner);
  const result = postPersonalRosterToMarket({ userId: other, sourceId });
  assert.equal(result.ok, false);
  assert.equal(result.error, "not_owner");
});

test("posting requires a caption and a roster with duties", async () => {
  const owner = addUser("000203");
  const uncaptioned = await personalRoster(owner, { caption: "" , sha: "b".repeat(64) });
  assert.equal(
    postPersonalRosterToMarket({ userId: owner, sourceId: uncaptioned }).error,
    "caption_required"
  );
});

test("posting reuses the image, attaches the staff number, and is idempotent", async () => {
  const owner = addUser("000204");
  const sourceId = await personalRoster(owner, { sha: "c".repeat(64) });
  const first = postPersonalRosterToMarket({ userId: owner, sourceId });
  assert.equal(first.ok, true);
  const market = getDb()
    .prepare("SELECT * FROM sources WHERE id = ?")
    .get(first.marketSourceId);
  assert.equal(market.source_kind, "market");
  assert.match(market.caption, /Offering 045 FRA/);
  assert.match(market.caption, /Staff ID: 000204/);
  assert.equal(market.media_path, getDb().prepare("SELECT media_path FROM sources WHERE id = ?").get(sourceId).media_path);

  const second = postPersonalRosterToMarket({ userId: owner, sourceId });
  assert.equal(second.ok, false);
  assert.equal(second.error, "already_posted");
  assert.equal(second.marketSourceId, first.marketSourceId);
});
