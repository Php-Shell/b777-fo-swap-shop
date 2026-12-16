import { config } from "./config.js";
import {
  dubaiDateKey,
  dubaiHour,
  inQuietHours,
  isDutyExpiringSoon,
  isDutyVisible
} from "./marketTime.js";
import { evaluateOfferForUser } from "./pipeline/matching.js";
import { log } from "./logger.js";
import { sendTelegramMessageTo } from "./telegram.js";
import { getDb, nowIso } from "./db.js";
import { createNotification } from "./notifications.js";
import { canReceiveMarketAlerts } from "./billing.js";

const DIGEST_STATE_KEY = "telegram_digest_date";
const MAX_DIGEST_ITEMS = 15;

function formatDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "date needs confirmation";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(`${iso}T00:00:00Z`));
}

function offerSummary(offer) {
  return {
    route: offer.route || offer.duty_code || "duty",
    dates:
      offer.start_date === offer.end_date
        ? formatDate(offer.start_date)
        : `${formatDate(offer.start_date)} – ${formatDate(offer.end_date)}`
  };
}

export function buildMatchTelegramText(offer) {
  const summary = offerSummary(offer);
  const expiring = isDutyExpiringSoon(offer.start_date);
  return [
    expiring ? "Expiring swap fits your duty" : "New swap fits your duty",
    `Route: ${summary.route}`,
    `Dates: ${summary.dates}`,
    "",
    `Open Market: ${config.appPublicUrl}/#market`
  ].join("\n");
}

export function buildExpiryTelegramText(offer) {
  const summary = offerSummary(offer);
  return [
    "Matched swap expires soon",
    `Route: ${summary.route}`,
    `Dates: ${summary.dates}`,
    "",
    "This offer leaves the Market 24 hours before the duty.",
    `Open Market: ${config.appPublicUrl}/#market`
  ].join("\n");
}

export function buildDigestTelegramText(items) {
  const lines = ["Your swap matches"];
  for (const item of items.slice(0, MAX_DIGEST_ITEMS)) {
    const summary = offerSummary(item);
    const expiring = item.kind === "expiry" || isDutyExpiringSoon(item.start_date);
    lines.push(`• ${expiring ? "Expiring · " : ""}${summary.route} · ${summary.dates}`);
  }
  if (items.length > MAX_DIGEST_ITEMS) {
    lines.push(`…and ${items.length - MAX_DIGEST_ITEMS} more`);
  }
  lines.push("", `Open Market: ${config.appPublicUrl}/#market`);
  return lines.join("\n");
}

export function deliveryMode(link, now = new Date()) {
  if (link.alerts_mode === "off") return "off";
  if (link.alerts_mode === "digest") return "digest";
  if (inQuietHours(link.quiet_start, link.quiet_end, now)) return "digest";
  return "instant";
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

function queueDigest(db, userId, offerId, kind, timestamp) {
  db.prepare(
    `INSERT OR IGNORE INTO telegram_match_digest (user_id, offer_id, kind, queued_at)
     VALUES (?, ?, ?, ?)`
  ).run(userId, offerId, kind, timestamp);
}

function dropDigest(db, userId, offerId, kind) {
  db.prepare(
    "DELETE FROM telegram_match_digest WHERE user_id = ? AND offer_id = ? AND kind = ?"
  ).run(userId, offerId, kind);
}

export async function notifyNewMatches(db, sourceId, now = new Date()) {
  const source = db.prepare("SELECT source_kind FROM sources WHERE id = ?").get(sourceId);
  if (source?.source_kind !== "market") return { sent: 0 };
  const offers = db
    .prepare(
      `SELECT o.id, d.route, d.duty_code, d.start_date, d.end_date, d.category
       FROM offers o JOIN duties d ON d.id = o.duty_id
       WHERE o.source_id = ? AND o.status = 'active' AND o.intent = 'offered'
         AND d.start_date IS NOT NULL`
    )
    .all(sourceId)
    .filter((offer) => isDutyVisible(offer.start_date, now));
  if (!offers.length) return { sent: 0 };
  const users = db
    .prepare(
      `SELECT DISTINCT u.id AS user_id, l.chat_id, l.alerts_mode, l.quiet_start, l.quiet_end
       FROM users u
       LEFT JOIN telegram_links l ON l.user_id = u.id
       JOIN duties d ON d.owner_user_id = u.id
       WHERE d.kind = 'roster_duty' AND d.selected = 1 AND d.removed = 0`
    )
    .all()
    .filter((user) => canReceiveMarketAlerts(db, user.user_id));
  let sent = 0;
  let queued = 0;
  for (const user of users) {
    for (const offer of offers) {
      let evaluation;
      try {
        evaluation = evaluateOfferForUser(db, offer.id, user.user_id);
      } catch {
        continue;
      }
      if (evaluation?.verdict !== "fit") continue;
      const timestamp = nowIso();
      const inserted = db
        .prepare(
          `INSERT OR IGNORE INTO telegram_match_alerts
            (user_id, offer_id, sent_at, expiry_sent_at)
           VALUES (?, ?, ?, ?)`
        )
        .run(
          user.user_id,
          offer.id,
          timestamp,
          isDutyExpiringSoon(offer.start_date, now) ? timestamp : null
        );
      if (inserted.changes !== 1) continue;
      const summary = offerSummary(offer);
      createNotification(db, {
        userId: user.user_id,
        kind: "match",
        title: isDutyExpiringSoon(offer.start_date, now)
          ? "Expiring swap fits your duty"
          : "New swap fits your duty",
        body: `${summary.route} · ${summary.dates}`,
        link: `/?notifOffer=${offer.id}#market`,
        dedupeKey: `match:${user.user_id}:${offer.id}`,
        mirror: false
      });
      if (!user.chat_id) continue;
      const mode = deliveryMode(user, now);
      if (mode === "off") continue;
      if (mode === "digest") {
        queueDigest(db, user.user_id, offer.id, "new", timestamp);
        queued += 1;
        continue;
      }
      const outcome = await sendTelegramMessageTo(user.chat_id, buildMatchTelegramText(offer));
      if (!outcome.sent) {
        log.warn("telegram_match_alert_failed", {
          userId: user.user_id,
          offerId: offer.id,
          reason: outcome.reason || null
        });
        continue;
      }
      sent += 1;
    }
  }
  return { sent, queued };
}

export async function notifyExpiringMatches(db, now = new Date()) {
  if (!config.telegramBotToken || !config.telegramChatId) return { sent: 0, queued: 0 };
  const rows = db
    .prepare(
      `SELECT a.user_id, a.offer_id, l.chat_id, l.alerts_mode, l.quiet_start, l.quiet_end,
              d.route, d.duty_code, d.start_date, d.end_date
       FROM telegram_match_alerts a
       JOIN telegram_links l ON l.user_id = a.user_id
       JOIN offers o ON o.id = a.offer_id
       JOIN duties d ON d.id = o.duty_id
       WHERE a.expiry_sent_at IS NULL
         AND o.status = 'active'
         AND d.start_date IS NOT NULL`
    )
    .all()
    .filter(
      (row) =>
        isDutyExpiringSoon(row.start_date, now) &&
        isDutyVisible(row.start_date, now) &&
        canReceiveMarketAlerts(db, row.user_id)
    );
  let sent = 0;
  let queued = 0;
  for (const row of rows) {
    const mode = deliveryMode(row, now);
    if (mode === "off") continue;
    const timestamp = nowIso();
    const marked = db
      .prepare(
        "UPDATE telegram_match_alerts SET expiry_sent_at = ? WHERE user_id = ? AND offer_id = ? AND expiry_sent_at IS NULL"
      )
      .run(timestamp, row.user_id, row.offer_id);
    if (marked.changes !== 1) continue;
    if (mode === "digest") {
      queueDigest(db, row.user_id, row.offer_id, "expiry", timestamp);
      queued += 1;
      continue;
    }
    const outcome = await sendTelegramMessageTo(row.chat_id, buildExpiryTelegramText(row));
    if (!outcome.sent) {
      db.prepare(
        "UPDATE telegram_match_alerts SET expiry_sent_at = NULL WHERE user_id = ? AND offer_id = ?"
      ).run(row.user_id, row.offer_id);
      log.warn("telegram_expiry_alert_failed", {
        userId: row.user_id,
        offerId: row.offer_id,
        reason: outcome.reason || null
      });
      continue;
    }
    sent += 1;
  }
  return { sent, queued };
}

export async function sendPendingDigests(db = getDb(), now = new Date()) {
  if (!config.telegramBotToken || !config.telegramChatId) return { sent: 0 };
  if (dubaiHour(now) < config.telegramDigestHour) return { sent: 0 };
  const today = dubaiDateKey(now);
  if (readState(db, DIGEST_STATE_KEY) === today) return { sent: 0 };

  db.prepare(
    "DELETE FROM telegram_match_digest WHERE offer_id IN (SELECT id FROM offers WHERE status <> 'active')"
  ).run();
  const rows = db
    .prepare(
      `SELECT g.user_id, g.offer_id, g.kind, l.chat_id, l.alerts_mode,
              d.route, d.duty_code, d.start_date, d.end_date
       FROM telegram_match_digest g
       JOIN telegram_links l ON l.user_id = g.user_id
       JOIN offers o ON o.id = g.offer_id
       JOIN duties d ON d.id = o.duty_id
       ORDER BY g.user_id, g.queued_at`
    )
    .all();

  const byUser = new Map();
  for (const row of rows) {
    if (!isDutyVisible(row.start_date, now)) {
      dropDigest(db, row.user_id, row.offer_id, row.kind);
      continue;
    }
    if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
    byUser.get(row.user_id).push(row);
  }

  let sent = 0;
  for (const [userId, items] of byUser) {
    const link = items[0];
    if (!canReceiveMarketAlerts(db, userId)) {
      for (const item of items) dropDigest(db, userId, item.offer_id, item.kind);
      continue;
    }
    if (link.alerts_mode === "off") {
      for (const item of items) dropDigest(db, userId, item.offer_id, item.kind);
      continue;
    }
    const outcome = await sendTelegramMessageTo(link.chat_id, buildDigestTelegramText(items));
    if (!outcome.sent) {
      log.warn("telegram_digest_failed", {
        userId,
        reason: outcome.reason || null
      });
      continue;
    }
    for (const item of items) dropDigest(db, userId, item.offer_id, item.kind);
    sent += 1;
  }
  writeState(db, DIGEST_STATE_KEY, today);
  return { sent };
}

export async function notifyMatchesForUser(db, userId, now = new Date()) {
  const user = db.prepare("SELECT id, active FROM users WHERE id = ?").get(userId);
  if (!user?.active) return { matched: 0, created: 0, telegram: "skipped" };
  if (!canReceiveMarketAlerts(db, userId)) return { matched: 0, created: 0, telegram: "skipped" };
  const link = db
    .prepare("SELECT * FROM telegram_links WHERE user_id = ?")
    .get(userId);
  const offers = db
    .prepare(
      `SELECT o.id, d.route, d.duty_code, d.start_date, d.end_date, d.category
       FROM offers o JOIN duties d ON d.id = o.duty_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND d.start_date IS NOT NULL`
    )
    .all()
    .filter((offer) => isDutyVisible(offer.start_date, now));
  const matches = [];
  const possible = [];
  let createdCount = 0;
  for (const offer of offers) {
    let evaluation;
    try {
      evaluation = evaluateOfferForUser(db, offer.id, userId);
    } catch {
      continue;
    }
    if (evaluation?.verdict === "possible") {
      possible.push(offer);
      continue;
    }
    if (evaluation?.verdict !== "fit") continue;
    matches.push(offer);
    const timestamp = nowIso();
    const inserted = db
      .prepare(
        `INSERT OR IGNORE INTO telegram_match_alerts
          (user_id, offer_id, sent_at, expiry_sent_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(
        userId,
        offer.id,
        timestamp,
        isDutyExpiringSoon(offer.start_date, now) ? timestamp : null
      );
    if (inserted.changes === 1) createdCount += 1;
    const summary = offerSummary(offer);
    createNotification(db, {
      userId,
      kind: "match",
      title: "New swap fits your duty",
      body: `${summary.route} · ${summary.dates}`,
      link: `/?notifOffer=${offer.id}#market`,
      dedupeKey: `match:${userId}:${offer.id}`,
      mirror: false
    });
  }

  if (!matches.length && possible.length) {
    createNotification(db, {
      userId,
      kind: "match",
      title: "Possible swaps to check",
      body: `${possible.length} active duties may fit your selected roster. Open the Market to compare.`,
      link: "/#market",
      dedupeKey: `possible:${userId}:${dubaiDateKey(now)}`,
      mirror: false
    });
    let possibleTelegram = "skipped";
    if (link?.chat_id) {
      const mode = deliveryMode(link, now);
      if (mode === "instant") {
        const outcome = await sendTelegramMessageTo(
          link.chat_id,
          [
            "No perfect fits right now",
            `${possible.length} active duties may fit your selected roster.`,
            "",
            "Use Market recap for the list, or open the Market to compare.",
            `Open Market: ${config.appPublicUrl}/#market`
          ].join("\n")
        );
        possibleTelegram = outcome.sent ? "sent" : "failed";
      } else {
        possibleTelegram = mode;
      }
    }
    return {
      matched: 0,
      possible: possible.length,
      created: 0,
      telegram: possibleTelegram
    };
  }

  let telegram = "skipped";
  if (createdCount > 0 && link?.chat_id) {
    const mode = deliveryMode(link, now);
    if (mode === "instant") {
      const lines = [
        createdCount === 1
          ? "A swap fits your selected duty"
          : `${createdCount} swaps fit your selected duty`,
        ""
      ];
      for (const offer of matches.slice(0, 5)) {
        const summary = offerSummary(offer);
        lines.push(`• ${summary.route} · ${summary.dates}`);
      }
      if (matches.length > 5) lines.push(`…and ${matches.length - 5} more`);
      lines.push("", `Open Market: ${config.appPublicUrl}/#market`);
      const outcome = await sendTelegramMessageTo(link.chat_id, lines.join("\n"));
      telegram = outcome.sent ? "sent" : "failed";
      if (!outcome.sent) {
        log.warn("initial_match_telegram_failed", {
          userId,
          reason: outcome.reason || null
        });
      }
    } else if (mode === "digest") {
      const timestamp = nowIso();
      for (const offer of matches) {
        queueDigest(db, userId, offer.id, "new", timestamp);
      }
      telegram = "queued";
    } else {
      telegram = "off";
    }
  }
  return {
    matched: matches.length,
    possible: possible.length,
    created: createdCount,
    telegram
  };
}
