import { canReceiveMarketAlerts } from "./billing.js";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { sendPushToUser } from "./push.js";
import { publishEvent } from "./sse.js";
import { sendTelegramMessageTo } from "./telegram.js";

const MAX_LIST = 60;

function serialize(row) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body || "",
    link: row.link || null,
    action: row.action_json ? (() => { try { return JSON.parse(row.action_json); } catch { return null; } })() : null,
    read: Boolean(row.read_at),
    createdAt: row.created_at
  };
}

export function listNotifications(userId, { limit = MAX_LIST } = {}) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, kind, title, body, link, action_json, read_at, created_at
       FROM notifications
       WHERE user_id = ? AND kind <> 'review'
       ORDER BY (read_at IS NULL) DESC, created_at DESC, id DESC
       LIMIT ?`
    )
    .all(userId, Math.max(1, Math.min(200, Number(limit) || MAX_LIST)));
  const unread = db
    .prepare(
      "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL AND kind <> 'review'"
    )
    .get(userId).n;
  return { notifications: rows.map(serialize), unread };
}

export function markNotificationRead(userId, id) {
  return getDb()
    .prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL")
    .run(nowIso(), Number(id), userId).changes;
}

export function markAllNotificationsRead(userId) {
  return getDb()
    .prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL")
    .run(nowIso(), userId).changes;
}

function publicLink(link) {
  if (!link) return "";
  if (/^https?:\/\//i.test(link)) return link;
  const base = String(config.appPublicUrl || "").replace(/\/$/, "");
  const path = String(link).startsWith("/") ? link : `/${link}`;
  return `${base}${path}`;
}

async function mirrorToTelegram(db, userId, { title, body, link }) {
  const row = db
    .prepare("SELECT chat_id, alerts_mode FROM telegram_links WHERE user_id = ?")
    .get(userId);
  if (!row?.chat_id) return;
  if (row.alerts_mode === "off") return;
  const lines = [title];
  if (body) lines.push(body);
  const url = publicLink(link);
  if (url) lines.push("", `Open: ${url}`);
  const outcome = await sendTelegramMessageTo(row.chat_id, lines.join("\n"));
  if (!outcome.sent) {
    log.warn("notification_telegram_failed", {
      userId,
      reason: outcome.reason || null
    });
  }
}

export function createNotification(
  db = getDb(),
  {
    userId,
    kind = "info",
    title,
    body = "",
    link = null,
    dedupeKey = null,
    action = null,
    mirror = true,
    push = true
  } = {}
) {
  if (!userId || !title) return null;
  // Suspend operational notifications for lapsed memberships; billing prompts
  // and admin/security notices still go through.
  if (!["billing", "membership", "security"].includes(kind) && !canReceiveMarketAlerts(db, userId)) {
    return null;
  }
  let inserted;
  try {
    inserted = db
      .prepare(
        `INSERT OR IGNORE INTO notifications
          (user_id, kind, title, body, link, dedupe_key, action_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        kind,
        title,
        body,
        link,
        dedupeKey,
        action ? JSON.stringify(action) : null,
        nowIso()
      );
  } catch (error) {
    log.warn("notification_insert_failed", { userId, code: error.code || error.name });
    return null;
  }
  if (inserted.changes !== 1) return null;
  const id = Number(inserted.lastInsertRowid);
  publishEvent("notification", "user", userId, {
    notificationId: id,
    kind,
    title,
    body,
    link,
    action
  });
  if (mirror) {
    void mirrorToTelegram(db, userId, { title, body, link }).catch((error) => {
      log.warn("notification_telegram_failed", {
        userId,
        code: error.code || error.name
      });
    });
  }
  if (push && kind !== "review") {
    void sendPushToUser(db, userId, {
      title,
      body,
      link: link || "/#market",
      kind,
      urgency: kind === "match" || kind === "mutual" ? "high" : "normal"
    }).catch((error) => {
      log.warn("notification_push_failed", { userId, code: error.code || error.name });
    });
  }
  return { id };
}

export function notifyAdmins(
  db = getDb(),
  {
    kind = "review",
    title,
    body = "",
    link = null,
    dedupeKey = null,
    mirror = false,
    push = false
  } = {}
) {
  const admins = db
    .prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1")
    .all();
  let created = 0;
  for (const admin of admins) {
    const result = createNotification(db, {
      userId: admin.id,
      kind,
      title,
      body,
      link,
      dedupeKey: dedupeKey ? `${dedupeKey}:${admin.id}` : null,
      mirror,
      push
    });
    if (result) created += 1;
  }
  return created;
}
