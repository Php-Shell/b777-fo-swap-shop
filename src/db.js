import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { config } from "./config.js";

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");
let singleton = null;

export function nowIso() {
  return new Date().toISOString();
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const expected = Buffer.from(parts[2], "hex");
  const actual = crypto.scryptSync(password, parts[1], expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function initializeDatabase(dbPath = config.dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const applied = new Set(db.prepare("SELECT name FROM schema_migrations").all().map((row) => row.name));
  // Table-rebuild migrations drop and rename tables. Disable FK enforcement
  // during the migration run so ON DELETE actions do not fire and referencing
  // rows are preserved; re-enable before the app starts using the database.
  db.pragma("foreign_keys = OFF");
  for (const name of files) {
    if (applied.has(name)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, name), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(name, nowIso());
    })();
  }
  db.pragma("foreign_keys = ON");
  seedBasics(db);
  return db;
}

const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateReferralId(db) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let value = "";
    for (let index = 0; index < 8; index += 1) {
      value += REFERRAL_ALPHABET[crypto.randomInt(0, REFERRAL_ALPHABET.length)];
    }
    if (!db.prepare("SELECT 1 FROM users WHERE referral_id = ? LIMIT 1").get(value)) return value;
  }
  throw new Error("referral_id_generation_failed");
}

function seedBasics(db) {
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  if (count === 0) {
    const insert = db.prepare(
      `INSERT INTO users
        (username, display_name, role, password_hash, active, created_at,
         staff_number, referral_id, referred_by_user_id)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`
    );
    db.transaction(() => {
      const admin = insert.run(
        config.initialAdminUsername,
        "Operations admin",
        "admin",
        hashPassword(config.initialAdminPassword),
        nowIso(),
        config.initialAdminStaffNumber,
        generateReferralId(db),
        null
      );
      if (config.demoMode) {
        insert.run(
          config.initialCrewUsername,
          "Demo first officer",
          "crew",
          hashPassword(config.initialCrewPassword),
          nowIso(),
          config.initialCrewStaffNumber,
          generateReferralId(db),
          Number(admin.lastInsertRowid)
        );
      }
    })();
  }
  db.prepare(
    `INSERT INTO wa_state
      (id, enabled, status, possible_gap, media_unavailable, authorization_ack, notice_ack, updated_at)
     VALUES (1, 0, 'disconnected', 0, 0, 0, 0, ?)
     ON CONFLICT(id) DO NOTHING`
  ).run(nowIso());
}

export function getDb() {
  if (!singleton) singleton = initializeDatabase();
  return singleton;
}

export function closeDb() {
  if (singleton) {
    singleton.close();
    singleton = null;
  }
}
