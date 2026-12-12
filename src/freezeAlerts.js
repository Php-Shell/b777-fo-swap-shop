import { config } from "./config.js";
import { getDb } from "./db.js";
import { freezeStatus } from "./freeze.js";
import { log } from "./logger.js";
import { createNotification } from "./notifications.js";
import { sendTelegramMessageTo, webAppUrl } from "./telegram.js";

const STATE_PREFIX = "freeze_state:";
const APP_STATE_PREFIX = "freeze_app_state:";

function monthLabel(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}

function dubaiDateTime(iso) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Dubai",
    timeZoneName: "short"
  }).format(new Date(iso));
}

function previousMonthKey(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  if (monthNumber === 1) return `${year - 1}-12`;
  return `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
}

function readState(db, key) {
  return db.prepare("SELECT value FROM telegram_bot_state WHERE key = ?").get(key)?.value ?? null;
}

function writeState(db, key, value) {
  db.prepare(
    `INSERT INTO telegram_bot_state (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));
}

function marketButton() {
  return {
    replyMarkup: {
      inline_keyboard: [[{ text: "Open Market", url: webAppUrl("market") }]]
    }
  };
}

function notifyAllUsers(db, { title, body, link, dedupeKey }) {
  const users = db.prepare("SELECT id FROM users WHERE active = 1").all();
  for (const user of users) {
    createNotification(db, {
      userId: user.id,
      kind: "freeze",
      title,
      body,
      link,
      dedupeKey,
      mirror: false,
      push: false
    });
  }
}

function notifyAppFreezeTransition(db, status) {
  const key = `${APP_STATE_PREFIX}${status.month}`;
  const current = readState(db, key);

  if (status.active) {
    if (current === "active") return;
    notifyAllUsers(db, {
      title: "Roster freeze is active",
      body: `From ${dubaiDateTime(status.startAt)} Dubai, only duties that are exactly identical in days can be swapped until the new roster is published.`,
      link: "/#market",
      dedupeKey: `freeze-active:${status.month}`
    });
    writeState(db, key, "active");
    return;
  }

  const previousMonth = previousMonthKey(status.month);
  const previousKey = `${APP_STATE_PREFIX}${previousMonth}`;
  const previousState = readState(db, previousKey);
  if (!status.inWindow && previousState === "active") {
    notifyAllUsers(db, {
      title: "Freeze window closed",
      body: `The ${monthLabel(previousMonth)} freeze window has ended. Normal swaps can resume.`,
      link: "/#market",
      dedupeKey: `freeze-window-closed:${previousMonth}`
    });
    writeState(db, previousKey, "inactive");
    writeState(db, key, "inactive");
    return;
  }

  if (current === "active") {
    if (status.publication) {
      notifyAllUsers(db, {
        title: "Roster freeze cleared",
        body: `Roster publication detected for ${monthLabel(status.month)}. Normal swaps can resume.`,
        link: "/#market",
        dedupeKey: `freeze-cleared:${status.month}`
      });
    } else {
      notifyAllUsers(db, {
        title: "Freeze window closed",
        body: `The ${monthLabel(status.month)} freeze window has ended. Normal swaps can resume.`,
        link: "/#market",
        dedupeKey: `freeze-window-closed:${status.month}`
      });
    }
    writeState(db, key, "inactive");
    return;
  }

  if (current == null) writeState(db, key, "inactive");
}

export function buildFreezeActiveTelegramText(status) {
  return [
    "❄️ Roster freeze is active",
    "",
    `From ${dubaiDateTime(status.startAt)} Dubai until the roster publication, only duties that are exactly identical in days can be swapped.`,
    "",
    "The Market now shows the freeze warning. It will clear automatically when the roster publication spike is detected."
  ].join("\n");
}

export function buildFreezeClearedTelegramText(status, reason) {
  const month = monthLabel(status.month);
  if (reason === "published") {
    return [
      "✅ Roster freeze cleared",
      "",
      `Roster publication detected for ${month}. Normal swaps can resume.`,
      "",
      "The Market freeze warning has been hidden automatically."
    ].join("\n");
  }
  return [
    "❄️ Freeze window closed",
    "",
    `The ${month} freeze window has ended. Normal swaps can resume.`,
    "",
    "The Market freeze warning has been hidden."
  ].join("\n");
}

export async function notifyFreezeTransition(db = getDb(), now = new Date()) {
  const status = freezeStatus(db, now);
  notifyAppFreezeTransition(db, status);
  if (!config.telegramBotToken || !config.telegramChatId) return { notified: false };
  const key = `${STATE_PREFIX}${status.month}`;
  const current = readState(db, key);

  if (status.active) {
    if (current === "active") return { notified: false };
    const outcome = await sendTelegramMessageTo(
      config.telegramChatId,
      buildFreezeActiveTelegramText(status),
      marketButton()
    );
    if (outcome.sent) {
      writeState(db, key, "active");
      return { notified: true, state: "active" };
    }
    log.warn("freeze_active_telegram_failed", { reason: outcome.reason || null });
    return { notified: false };
  }

  const previousMonth = previousMonthKey(status.month);
  const previousKey = `${STATE_PREFIX}${previousMonth}`;
  const previousState = readState(db, previousKey);
  if (!status.inWindow && previousState === "active") {
    const outcome = await sendTelegramMessageTo(
      config.telegramChatId,
      buildFreezeClearedTelegramText(
        { ...status, month: previousMonth },
        "window_closed"
      ),
      marketButton()
    );
    if (outcome.sent) {
      writeState(db, previousKey, "inactive");
      writeState(db, key, "inactive");
      return { notified: true, state: "window_closed" };
    }
    log.warn("freeze_closed_telegram_failed", { reason: outcome.reason || null });
    return { notified: false };
  }

  if (current === "active") {
    const reason = status.publication ? "published" : "window_closed";
    const outcome = await sendTelegramMessageTo(
      config.telegramChatId,
      buildFreezeClearedTelegramText(status, reason),
      marketButton()
    );
    if (outcome.sent) {
      writeState(db, key, "inactive");
      return { notified: true, state: reason };
    }
    log.warn("freeze_cleared_telegram_failed", { reason: outcome.reason || null });
    return { notified: false };
  }

  if (current == null) writeState(db, key, "inactive");
  return { notified: false };
}
