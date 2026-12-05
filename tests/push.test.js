import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-push-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "push-test-secret";
delete process.env.VAPID_PUBLIC_KEY;
delete process.env.VAPID_PRIVATE_KEY;

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const {
  countPushSubscriptions,
  ensureVapid,
  removePushSubscription,
  savePushSubscription,
  sendPushToUser
} = await import("../src/push.js");

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

let counter = 0;
function createUser() {
  const db = getDb();
  counter += 1;
  const username = `push-user-${counter}`;
  const staffNumber = String(300000 + counter).padStart(6, "0");
  return Number(
    db
      .prepare(
        "INSERT INTO users (username, display_name, role, password_hash, active, staff_number, created_at) VALUES (?, ?, 'crew', 'x', 1, ?, ?)"
      )
      .run(username, username, staffNumber, nowIso()).lastInsertRowid
  );
}

function subscription(endpoint) {
  return {
    endpoint,
    keys: {
      p256dh: "BOr7b2k2C2h0d3JrZXlwdWJsaWM=",
      auth: "YXV0aHNlY3JldA=="
    }
  };
}

test("VAPID keys are generated once and reused from the database", () => {
  const db = getDb();
  const first = ensureVapid(db);
  assert.ok(first.publicKey);
  assert.ok(first.privateKey);
  const second = ensureVapid(db);
  assert.equal(second.publicKey, first.publicKey);
  assert.equal(second.privateKey, first.privateKey);
});

test("push subscriptions save, rebind, and remove per device", () => {
  const db = getDb();
  const userA = createUser();
  const userB = createUser();
  const endpoint = "https://push.example.test/device-1";

  assert.ok(savePushSubscription(db, userA, subscription(endpoint), "test-agent"));
  assert.equal(countPushSubscriptions(db, userA), 1);
  assert.equal(countPushSubscriptions(db, userB), 0);

  assert.ok(savePushSubscription(db, userB, subscription(endpoint), "test-agent"));
  assert.equal(countPushSubscriptions(db, userA), 0);
  assert.equal(countPushSubscriptions(db, userB), 1);

  assert.equal(removePushSubscription(db, userA, endpoint), 0);
  assert.equal(removePushSubscription(db, userB, endpoint), 1);
  assert.equal(countPushSubscriptions(db, userB), 0);
});

test("invalid subscriptions are rejected", () => {
  const db = getDb();
  const userId = createUser();
  assert.equal(savePushSubscription(db, userId, { endpoint: "http://insecure", keys: {} }), null);
  assert.equal(savePushSubscription(db, userId, { endpoint: "https://x", keys: {} }), null);
});

test("sending to a user with no device subscriptions is a no-op", async () => {
  const db = getDb();
  const userId = createUser();
  const sent = await sendPushToUser(db, userId, {
    title: "Test",
    body: "No devices",
    link: "/#market",
    kind: "test"
  });
  assert.equal(sent, 0);
});
