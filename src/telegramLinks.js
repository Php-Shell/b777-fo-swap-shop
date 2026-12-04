import crypto from "node:crypto";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { getTelegramBotUsername, isTelegramConfigured } from "./telegram.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_TTL_MS = 10 * 60 * 1000;

function normalizeCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function codeHash(value) {
  return crypto.createHash("sha256").update(normalizeCode(value)).digest("hex");
}

function generateCode() {
  let code = "";
  for (let index = 0; index < 8; index += 1) {
    code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return code;
}

export async function telegramStatus(userId) {
  const db = getDb();
  const configured = isTelegramConfigured();
  const botUsername = configured ? await getTelegramBotUsername() : null;
  const link = db
    .prepare("SELECT chat_id, telegram_username, linked_at, alerts_mode FROM telegram_links WHERE user_id = ?")
    .get(userId);
  return {
    configured: Boolean(configured && botUsername),
    botUsername,
    linked: Boolean(link),
    username: link?.telegram_username || null,
    linkedAt: link?.linked_at || null,
    alertsMode: link?.alerts_mode || null
  };
}

export function createTelegramLinkCode(userId) {
  const db = getDb();
  const code = generateCode();
  const timestamp = nowIso();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  db.transaction(() => {
    db.prepare("DELETE FROM telegram_link_codes WHERE expires_at <= ? OR used_at IS NOT NULL").run(timestamp);
    db.prepare(
      `INSERT INTO telegram_link_codes (code_hash, user_id, code_hint, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(codeHash(code), userId, code.slice(-2), expiresAt, timestamp);
  })();
  return { code, expiresAt };
}

export function unlinkTelegram(userId) {
  return getDb().prepare("DELETE FROM telegram_links WHERE user_id = ?").run(userId).changes;
}

export function unlinkTelegramChat(chatId) {
  return getDb().prepare("DELETE FROM telegram_links WHERE chat_id = ?").run(chatId).changes;
}

export function isAdminTelegramChat(chatId) {
  const configChatId = String(config.telegramChatId || "");
  if (!configChatId || String(chatId) !== configChatId) return false;
  const link = getDb()
    .prepare(
      `SELECT u.role FROM telegram_links l JOIN users u ON u.id = l.user_id
       WHERE l.chat_id = ?`
    )
    .get(String(chatId));
  return link?.role === "admin";
}

export function userForTelegramChat(chatId) {
  return (
    getDb()
      .prepare(
        `SELECT u.id, u.username, u.role, u.display_name
         FROM telegram_links l JOIN users u ON u.id = l.user_id
         WHERE l.chat_id = ?`
      )
      .get(String(chatId)) || null
  );
}

export function telegramChatForUser(userId) {
  return (
    getDb().prepare("SELECT chat_id FROM telegram_links WHERE user_id = ?").get(userId)?.chat_id || null
  );
}

export function linkChatToUser(chatId, code, telegramUsername) {
  const db = getDb();
  const timestamp = nowIso();
  const hash = codeHash(code);
  const transaction = db.transaction(() => {
    const row = db.prepare("SELECT * FROM telegram_link_codes WHERE code_hash = ?").get(hash);
    if (!row) return { ok: false, error: "invalid_code" };
    if (row.used_at) return { ok: false, error: "code_used" };
    if (row.expires_at <= timestamp) return { ok: false, error: "code_expired" };
    const user = db.prepare("SELECT role FROM users WHERE id = ?").get(row.user_id);
    const configChatId = String(config.telegramChatId || "");
    if (user?.role === "admin" && String(chatId) !== configChatId) {
      return { ok: false, error: "admin_chat_mismatch" };
    }
    if (configChatId && String(chatId) === configChatId && user?.role !== "admin") {
      return { ok: false, error: "admin_chat_reserved" };
    }
    const existingChat = db.prepare("SELECT user_id FROM telegram_links WHERE chat_id = ?").get(chatId);
    if (existingChat && existingChat.user_id !== row.user_id) {
      return { ok: false, error: "chat_already_linked" };
    }
    db.prepare("DELETE FROM telegram_links WHERE user_id = ? OR chat_id = ?").run(row.user_id, chatId);
    db.prepare(
      `INSERT INTO telegram_links
        (user_id, chat_id, telegram_username, linked_at, last_seen_at, alerts_mode)
       VALUES (?, ?, ?, ?, ?, 'instant')`
    ).run(row.user_id, chatId, String(telegramUsername || "").slice(0, 64), timestamp, timestamp);
    db.prepare("UPDATE telegram_link_codes SET used_at = ? WHERE code_hash = ?").run(timestamp, hash);
    return { ok: true, userId: row.user_id };
  });
  return transaction.immediate();
}
