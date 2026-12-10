import crypto from "node:crypto";
import { canReceiveMarketAlerts } from "./billing.js";
import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { createNotification } from "./notifications.js";
import { sendTelegramMessageTo, webAppUrl } from "./telegram.js";

export const ROSTER_REMINDER_TEXT =
  "It's that time of the month! Upload your roster on the Souk to find matches.";

export function rosterReminderKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "Yes, send", callback_data: "rosterreminder:send" }],
      [
        { text: "No, cancel", callback_data: "rosterreminder:cancel" },
        { text: "Back", callback_data: "menu:main" }
      ]
    ]
  };
}

export function backKeyboard() {
  return {
    inline_keyboard: [[{ text: "Back", callback_data: "menu:main" }]]
  };
}

export function rosterReminderConfirmationText(db = getDb()) {
  const total = db.prepare("SELECT COUNT(*) AS n FROM users WHERE active = 1").get().n;
  const linked = db
    .prepare(
      "SELECT COUNT(*) AS n FROM telegram_links l JOIN users u ON u.id = l.user_id WHERE u.active = 1"
    )
    .get().n;
  return [
    "Send a roster reminder to everyone?",
    "",
    `Active accounts: ${total}`,
    `Linked Telegram chats: ${linked}`,
    "",
    `"${ROSTER_REMINDER_TEXT}"`,
    "",
    "This creates an in-app notification, a browser push, and a Telegram message to every linked chat.",
    "",
    "Yes, send it?"
  ].join("\n");
}

export async function sendRosterReminderToAll({
  actorUserId = null,
  telegramSender = sendTelegramMessageTo
} = {}) {
  const db = getDb();
  const users = db
    .prepare("SELECT id, username FROM users WHERE active = 1 ORDER BY id")
    .all()
    .filter((user) => canReceiveMarketAlerts(db, user.id));
  const linked = db
    .prepare(
      `SELECT l.chat_id, u.id AS user_id
       FROM telegram_links l JOIN users u ON u.id = l.user_id
       WHERE u.active = 1
       ORDER BY u.id`
    )
    .all()
    .filter((link) => canReceiveMarketAlerts(db, link.user_id));
  const reminderId = `rr-${nowIso()}-${crypto.randomBytes(3).toString("hex")}`;
  let appCount = 0;
  for (const user of users) {
    const created = createNotification(db, {
      userId: user.id,
      kind: "roster_reminder",
      title: "Upload your new roster",
      body: ROSTER_REMINDER_TEXT,
      link: "/#roster",
      dedupeKey: `roster-reminder:${reminderId}:${user.id}`,
      mirror: false,
      push: true
    });
    if (created) appCount += 1;
  }

  let telegramCount = 0;
  for (const link of linked) {
    const outcome = await telegramSender(link.chat_id, ROSTER_REMINDER_TEXT, {
      replyMarkup: {
        inline_keyboard: [[{ text: "Open My roster", url: webAppUrl("roster") }]]
      }
    });
    if (outcome.sent) {
      telegramCount += 1;
    } else {
      log.warn("roster_reminder_telegram_failed", {
        userId: link.user_id,
        reason: outcome.reason || null
      });
    }
  }

  log.info("roster_reminder_sent", {
    actorUserId,
    appCount,
    telegramCount,
    totalUsers: users.length
  });
  return { appCount, telegramCount, totalUsers: users.length };
}
