import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-wa-gap-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "wa-gap-test-secret";
process.env.WHATSAPP_ENABLED = "true";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { getWhatsAppAdminState } = await import(
  "../src/adapters/whatsapp/connector.js"
);

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

function seedState(fields) {
  const db = getDb();
  const entries = Object.entries(fields);
  const assignments = entries.map(([key]) => `${key} = ?`).join(", ");
  db.prepare(`UPDATE wa_state SET ${assignments}, updated_at = ? WHERE id = 1`).run(
    ...entries.map(([, value]) => value),
    nowIso()
  );
}

test("admin state exposes gap, catch-up, and next-backfill details", async () => {
  const now = Date.now();
  seedState({
    status: "connected",
    possible_gap: 1,
    gap_started_at: new Date(now - 3_600_000).toISOString(),
    disconnected_at: new Date(now - 3_600_000).toISOString(),
    connected_at: new Date(now - 1_800_000).toISOString(),
    gap_resolved_at: null,
    gap_resolved_count: null,
    last_catchup_at: new Date(now - 1_200_000).toISOString(),
    last_catchup_reason: "reconnect",
    last_catchup_ingested: 7,
    next_daily_catchup_at: new Date(now + 86_400_000).toISOString(),
    authorization_ack: 1,
    notice_ack: 1
  });
  const state = await getWhatsAppAdminState();
  assert.equal(state.possibleGap, true);
  assert.equal(state.gapStartedAt, new Date(now - 3_600_000).toISOString());
  assert.equal(state.disconnectedAt, new Date(now - 3_600_000).toISOString());
  assert.equal(state.connectedAt, new Date(now - 1_800_000).toISOString());
  assert.equal(state.lastCatchupReason, "reconnect");
  assert.equal(state.lastCatchupIngested, 7);
  assert.ok(state.nextDailyCatchupAt);
  assert.equal(state.dailyCatchupEnabled, true);
});

test("a gap without its own start falls back to the last disconnect time", async () => {
  const now = Date.now();
  seedState({
    status: "connected",
    possible_gap: 1,
    gap_started_at: null,
    disconnected_at: new Date(now - 3_600_000).toISOString(),
    connected_at: new Date(now - 1_800_000).toISOString(),
    authorization_ack: 1,
    notice_ack: 1
  });
  const state = await getWhatsAppAdminState();
  assert.equal(state.gapStartedAt, new Date(now - 3_600_000).toISOString());
});

test("admin state exposes a resolved gap count for the 24h banner", async () => {
  const now = Date.now();
  seedState({
    status: "connected",
    possible_gap: 0,
    gap_started_at: new Date(now - 7_200_000).toISOString(),
    gap_resolved_at: new Date(now).toISOString(),
    gap_resolved_count: 5,
    last_catchup_at: new Date(now).toISOString(),
    last_catchup_reason: "daily",
    last_catchup_ingested: 5,
    authorization_ack: 1,
    notice_ack: 1
  });
  const state = await getWhatsAppAdminState();
  assert.equal(state.possibleGap, false);
  assert.equal(state.gapResolvedCount, 5);
  assert.ok(state.gapResolvedAt);
  assert.equal(state.lastCatchupIngested, 5);
});
