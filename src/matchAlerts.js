import { config } from "./config.js";
import { isDutyExpiringSoon, isDutyVisible } from "./marketTime.js";
import { evaluateOfferForUser } from "./pipeline/matching.js";
import { log } from "./logger.js";
import { sendTelegramMessageTo } from "./telegram.js";
import { nowIso } from "./db.js";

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

export async function notifyNewMatches(db, sourceId) {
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
    .filter((offer) => isDutyVisible(offer.start_date));
  if (!offers.length) return { sent: 0 };
  const users = db
    .prepare(
      `SELECT l.user_id, l.chat_id, l.alerts_mode
       FROM telegram_links l
       WHERE l.alerts_mode = 'instant'`
    )
    .all();
  let sent = 0;
  for (const user of users) {
    const selected = db
      .prepare(
        "SELECT COUNT(*) AS n FROM duties WHERE owner_user_id = ? AND kind = 'roster_duty' AND selected = 1 AND removed = 0"
      )
      .get(user.user_id).n;
    if (!selected) continue;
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
          isDutyExpiringSoon(offer.start_date) ? timestamp : null
        );
      if (inserted.changes !== 1) continue;
      const outcome = await sendTelegramMessageTo(user.chat_id, buildMatchTelegramText(offer));
      if (!outcome.sent) {
        db.prepare("DELETE FROM telegram_match_alerts WHERE user_id = ? AND offer_id = ?").run(
          user.user_id,
          offer.id
        );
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
  return { sent };
}

export async function notifyExpiringMatches(db) {
  if (!config.telegramBotToken || !config.telegramChatId) return { sent: 0 };
  const rows = db
    .prepare(
      `SELECT a.user_id, a.offer_id, l.chat_id, d.route, d.duty_code, d.start_date, d.end_date
       FROM telegram_match_alerts a
       JOIN telegram_links l ON l.user_id = a.user_id
       JOIN offers o ON o.id = a.offer_id
       JOIN duties d ON d.id = o.duty_id
       WHERE a.expiry_sent_at IS NULL
         AND l.alerts_mode = 'instant'
         AND o.status = 'active'
         AND d.start_date IS NOT NULL`
    )
    .all()
    .filter((row) => isDutyExpiringSoon(row.start_date) && isDutyVisible(row.start_date));
  let sent = 0;
  for (const row of rows) {
    const timestamp = nowIso();
    const marked = db
      .prepare(
        "UPDATE telegram_match_alerts SET expiry_sent_at = ? WHERE user_id = ? AND offer_id = ? AND expiry_sent_at IS NULL"
      )
      .run(timestamp, row.user_id, row.offer_id);
    if (marked.changes !== 1) continue;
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
  return { sent };
}
