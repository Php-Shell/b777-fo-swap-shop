import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-telegram-admin-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "telegram-admin-test-secret";
process.env.TELEGRAM_CHAT_ID = "2010594025";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { isAdminTelegramChat, userForTelegramChat, telegramChatForUser } = await import(
  "../src/telegramLinks.js"
);

initializeDatabase();

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

function addUser(username, role, staffNumber) {
  return Number(
    getDb()
      .prepare(
        "INSERT INTO users (username, display_name, role, staff_number, password_hash, active, created_at) VALUES (?, ?, ?, ?, 'x', 1, ?)"
      )
      .run(username, username, role, staffNumber, nowIso()).lastInsertRowid
  );
}

function link(userId, chatId) {
  getDb()
    .prepare(
      `INSERT INTO telegram_links (user_id, chat_id, telegram_username, linked_at, alerts_mode)
       VALUES (?, ?, ?, ?, 'instant')`
    )
    .run(userId, chatId, "tester", nowIso());
}

test("only the configured admin chat linked to an admin account is recognised", () => {
  const adminId = addUser("bossuser", "admin", "000001");
  const crewId = addUser("crewuser", "crew", "000002");
  link(adminId, "2010594025");
  link(crewId, "999999");

  assert.equal(isAdminTelegramChat("2010594025"), true);
  assert.equal(isAdminTelegramChat("999999"), false);
  assert.equal(isAdminTelegramChat("000000"), false);
});

test("a crew account in the admin chat is not treated as admin", () => {
  const db = getDb();
  db.prepare("DELETE FROM telegram_links WHERE chat_id = ?").run("2010594025");
  const crewId = db.prepare("SELECT id FROM users WHERE username = 'crewuser'").get().id;
  db.prepare("DELETE FROM telegram_links WHERE user_id = ?").run(crewId);
  link(crewId, "2010594025");

  assert.equal(isAdminTelegramChat("2010594025"), false);
});

test("chat lookups resolve the linked account both ways", () => {
  const db = getDb();
  const crewId = db.prepare("SELECT id FROM users WHERE username = 'crewuser'").get().id;
  db.prepare("DELETE FROM telegram_links WHERE user_id = ? OR chat_id = ?").run(crewId, "2010594025");
  link(crewId, "999999");

  const crew = userForTelegramChat("999999");
  assert.equal(crew.username, "crewuser");
  assert.equal(crew.role, "crew");
  assert.equal(telegramChatForUser(crew.id), "999999");
  assert.equal(userForTelegramChat("000000"), null);
  assert.equal(telegramChatForUser(999999), null);
});
