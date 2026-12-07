import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import {
  claimJob,
  cleanupRetention,
  completeJob,
  failJob,
  recoverStaleJobs
} from "./queue.js";
import { processSource } from "./pipeline/process.js";
import { publishEvent } from "./sse.js";
import { startWhatsAppIfEnabled } from "./adapters/whatsapp/connector.js";
import { applySettingsFromDb } from "./settings.js";
import { addDaysToDateKey, dubaiDateKey, minimumVisibleDutyDate } from "./marketTime.js";
import { startTelegramBot } from "./telegramBot.js";
import { notifyExpiringMatches, notifyNewMatches, sendPendingDigests } from "./matchAlerts.js";
import { notifyWatchMatches } from "./watchlist.js";
import { detectFreezePublication } from "./freeze.js";
import { notifyFreezeTransition } from "./freezeAlerts.js";
import { telegramChatForUser } from "./telegramLinks.js";
import { createNotification } from "./notifications.js";
import { detectMutualMatches } from "./mutualMatches.js";
import {
  buildMarketPostResultTelegramText,
  buildPersonalRosterCompleteTelegramText,
  buildReviewAlertTelegramText,
  sendTelegramMessage,
  sendTelegramMessageTo
} from "./telegram.js";

let stopping = false;
const active = new Set();
const reviewAlertsSent = new Map();

function notifyReviewNeeded(db, sourceId, result) {
  if (!result?.needsReview) return;
  const source = db
    .prepare("SELECT source_kind, caption FROM sources WHERE id = ?")
    .get(sourceId);
  if (source?.source_kind !== "market") return;
  const sentAt = reviewAlertsSent.get(sourceId);
  if (sentAt && Date.now() - sentAt < 24 * 60 * 60 * 1000) return;
  reviewAlertsSent.set(sourceId, Date.now());
  if (reviewAlertsSent.size > 500) {
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    for (const [id, timestamp] of reviewAlertsSent) {
      if (timestamp < cutoff) reviewAlertsSent.delete(id);
    }
  }
  const reason =
    result.reviewReason ||
    (result.offersCreatedForReview ? "offer_needs_manual_review" : "duty_needs_review");
  const alert = {
    sourceId,
    reason,
    caption: source?.caption || ""
  };
  sendTelegramMessage(buildReviewAlertTelegramText(alert))
    .then((outcome) => {
      log.info("review_alert_telegram", {
        sourceId,
        sent: outcome.sent,
        reason: outcome.reason || null
      });
    })
    .catch((error) => {
      log.warn("review_alert_telegram_failed", { sourceId, code: error.code || error.name });
    });
}

function notifyPersonalRosterComplete(db, sourceId, result) {
  if (!result?.personal) return;
  const source = db
    .prepare("SELECT owner_user_id, caption FROM sources WHERE id = ?")
    .get(sourceId);
  if (!source?.owner_user_id) return;
  const dutyCount = Number(result.dutyCount || 0);
  const calendarRejected = Boolean(result.calendarRejected);
  const needsReview =
    calendarRejected ||
    ["non_roster", "uncertain"].includes(result.layout) ||
    !dutyCount;
  const title = calendarRejected
    ? "Upload the calendar view"
    : needsReview
      ? "Roster needs a check"
      : "Roster processed";
  const body = calendarRejected
    ? "This screenshot is not a calendar view. Please upload the calendar view from your roster app."
    : needsReview
      ? "Your roster was read, but some days need a quick check in My roster."
      : `${dutyCount} duties were read into your private roster.`;
  const timestamp = nowIso();
  const dedupeKey = `roster:${sourceId}`;
  const existing = db
    .prepare("SELECT id FROM notifications WHERE user_id = ? AND dedupe_key = ?")
    .get(source.owner_user_id, dedupeKey);
  if (existing) {
    db.prepare(
      "UPDATE notifications SET title = ?, body = ?, link = ?, read_at = NULL, created_at = ? WHERE id = ?"
    ).run(title, body, "/#roster", timestamp, existing.id);
    publishEvent("notification", "user", source.owner_user_id, {
      notificationId: existing.id,
      kind: "roster",
      title,
      body,
      link: "/#roster"
    });
  } else {
    createNotification(db, {
      userId: source.owner_user_id,
      kind: "roster",
      title,
      body,
      link: "/#roster",
      dedupeKey,
      mirror: false
    });
  }
  const chatId = telegramChatForUser(source.owner_user_id);
  if (!chatId) return;
  if (existing) {
    db.prepare("DELETE FROM telegram_roster_notices WHERE source_id = ?").run(sourceId);
  }
  const inserted = db
    .prepare(
      `INSERT INTO telegram_roster_notices (source_id, chat_id, notified_at)
       VALUES (?, ?, ?) ON CONFLICT(source_id, chat_id) DO NOTHING`
    )
    .run(sourceId, chatId, timestamp);
  if (!inserted.changes) return;
  const canPost =
    dutyCount > 0 && !needsReview && String(source.caption || "").trim();
  const text = buildPersonalRosterCompleteTelegramText({
    duties: dutyCount,
    needsReview,
    calendarRejected
  });
  const options = canPost
    ? {
        replyMarkup: {
          inline_keyboard: [
            [{ text: "Post to Market", callback_data: `post_market:${sourceId}` }]
          ]
        }
      }
    : {};
  sendTelegramMessageTo(chatId, text, options)
    .then((outcome) => {
      log.info("personal_roster_telegram", {
        sourceId,
        sent: outcome.sent,
        reason: outcome.reason || null,
        canPost
      });
    })
    .catch((error) => {
      log.warn("personal_roster_telegram_failed", { sourceId, code: error.code || error.name });
    });
}

function notifyTelegramMarketPost(db, sourceId, result) {
  const post = db
    .prepare("SELECT user_id, notified_at FROM telegram_market_posts WHERE market_source_id = ?")
    .get(sourceId);
  if (!post || post.notified_at) return;
  const chatId = telegramChatForUser(post.user_id);
  if (!chatId) return;
  const updated = db
    .prepare(
      "UPDATE telegram_market_posts SET notified_at = ? WHERE market_source_id = ? AND notified_at IS NULL"
    )
    .run(nowIso(), sourceId);
  if (!updated.changes) return;
  const statuses = db
    .prepare("SELECT status, COUNT(*) AS n FROM offers WHERE source_id = ? GROUP BY status")
    .all(sourceId);
  const activeOffers = statuses.find((row) => row.status === "active")?.n || 0;
  const published = !result?.needsReview && activeOffers > 0;
  void result;
  createNotification(db, {
    userId: post.user_id,
    kind: "post",
    title: published ? "Swap posted to Market" : "Swap needs review",
    body: published
      ? `${activeOffers} offer${activeOffers === 1 ? "" : "s"} from your post are live in the Market.`
      : "Your post could not be published automatically and needs an admin check.",
    link: "/#market",
    dedupeKey: `market-post:${sourceId}`,
    mirror: false
  });
  const text = buildMarketPostResultTelegramText({ published, activeOffers, sourceId });
  sendTelegramMessageTo(chatId, text)
    .then((outcome) => {
      log.info("telegram_market_post_result", {
        sourceId,
        sent: outcome.sent,
        reason: outcome.reason || null,
        published
      });
    })
    .catch((error) => {
      log.warn("telegram_market_post_result_failed", {
        sourceId,
        code: error.code || error.name
      });
    });
}

async function runWorker(slot) {
  while (!stopping) {
    const job = claimJob();
    if (!job) {
      await new Promise((resolve) => setTimeout(resolve, 900));
      continue;
    }
    active.add(job.id);
    try {
      applySettingsFromDb();
      const result = await processSource(job.source_id);
      completeJob(job.id);
      notifyReviewNeeded(getDb(), job.source_id, result);
      notifyPersonalRosterComplete(getDb(), job.source_id, result);
      notifyTelegramMarketPost(getDb(), job.source_id, result);
      try {
        const freeze = detectFreezePublication(getDb());
        if (freeze.detected) {
          log.info("freeze_publication_detected", {
            month: freeze.status.month,
            messages: freeze.status.publication?.messageCount || 0
          });
        }
      } catch (error) {
        log.warn("freeze_detection_failed", { code: error.code || error.name });
      }
      void notifyNewMatches(getDb(), job.source_id).catch((error) => {
        log.warn("match_alerts_failed", { sourceId: job.source_id, code: error.code || error.name });
      });
      void notifyWatchMatches(getDb(), job.source_id).catch((error) => {
        log.warn("watch_alerts_failed", { sourceId: job.source_id, code: error.code || error.name });
      });
      try {
        detectMutualMatches(getDb());
      } catch (error) {
        log.warn("mutual_match_detection_failed", { code: error.code || error.name });
      }
      publishEvent("source_processed", "source", job.source_id, {
        layout: result.layout,
        duties: result.duties,
        offers: result.offers,
        needsReview: Boolean(result.needsReview)
      });
    } catch (error) {
      const code = error.code || error.name || "processing_failed";
      failJob(job, code);
    } finally {
      active.delete(job.id);
    }
    void slot;
  }
}

function clearPastReviewWork() {
  const db = getDb();
  const today = dubaiDateKey();
  const timestamp = nowIso();
  const expired = db
    .prepare(
      `UPDATE offers SET status = 'expired', updated_at = ?
       WHERE status IN ('pending', 'needs_review')
         AND duty_id IS NOT NULL
         AND COALESCE(auto_publish_blocked_reason, '') <> 'split_requires_selection'
         AND EXISTS (
           SELECT 1 FROM duties d
           WHERE d.id = offers.duty_id AND d.start_date IS NOT NULL AND d.start_date < ?
         )`
    )
    .run(timestamp, today);
  const cleared = db
    .prepare(
      `UPDATE sources SET status = 'parsed', updated_at = ?
       WHERE source_kind = 'market' AND status = 'needs_review' AND archived_at IS NULL
         AND EXISTS (
           SELECT 1 FROM duties d
           WHERE d.source_id = sources.id AND d.removed = 0 AND d.start_date IS NOT NULL
         )
         AND NOT EXISTS (
           SELECT 1 FROM duties d
           WHERE d.source_id = sources.id AND d.removed = 0
             AND d.start_date IS NOT NULL AND d.start_date >= ?
         )`
    )
    .run(timestamp, today);
  if (expired.changes || cleared.changes) {
    log.info("past_review_work_cleared", {
      offers: expired.changes,
      sources: cleared.changes
    });
  }
}

function expireOutdatedOffers() {
  const db = getDb();
  const timestamp = nowIso();
  const minDutyDate = minimumVisibleDutyDate();
  const result = db
    .prepare(
      `UPDATE offers SET status = 'expired', updated_at = ?
       WHERE status = 'active' AND (
         duty_id IS NULL OR NOT EXISTS (
           SELECT 1 FROM duties d
           WHERE d.id = offers.duty_id AND d.start_date IS NOT NULL AND d.start_date >= ?
         )
       )`
    )
    .run(timestamp, minDutyDate);
  if (result.changes) {
    log.info("outdated_offers_expired", { count: result.changes, minDutyDate });
    publishEvent("outdated_offers_expired", "system", null, { count: result.changes });
  }
}

async function retentionLoop() {
  while (!stopping) {
    try {
      expireOutdatedOffers();
      clearPastReviewWork();
      void notifyExpiringMatches(getDb()).catch((error) => {
        log.warn("expiry_alerts_failed", { code: error.code || error.name });
      });
      void sendPendingDigests(getDb()).catch((error) => {
        log.warn("digest_alerts_failed", { code: error.code || error.name });
      });
      cleanupRetention({
        retentionDays: config.sourceRetentionDays,
        mediaDir: config.mediaDir
      });
      const visitorCutoff = addDaysToDateKey(dubaiDateKey(), -90);
      getDb().prepare("DELETE FROM site_visitors WHERE day < ?").run(visitorCutoff);
      detectFreezePublication(getDb());
    } catch (error) {
      log.warn("retention_loop_error", { code: error.code || error.name });
    }
    await new Promise((resolve) => setTimeout(resolve, 60 * 60 * 1000));
  }
}

async function freezeLoop() {
  while (!stopping) {
    try {
      detectFreezePublication(getDb());
      await notifyFreezeTransition(getDb());
    } catch (error) {
      log.warn("freeze_loop_error", { code: error.code || error.name });
    }
    await new Promise((resolve) => setTimeout(resolve, 5 * 60 * 1000));
  }
}

async function main() {
  const db = getDb();
  applySettingsFromDb();
  const settingsTimer = setInterval(() => {
    try {
      applySettingsFromDb();
    } catch {
      // transient SQLite lock; retry next tick
    }
  }, 3000);
  settingsTimer.unref?.();
  recoverStaleJobs();
  const recoveryTimer = setInterval(() => {
    try {
      const recovered = recoverStaleJobs();
      if (recovered) log.info("stale_jobs_recovered_periodic", { count: recovered });
    } catch {
      // transient SQLite lock; retry next tick
    }
  }, 5 * 60 * 1000);
  recoveryTimer.unref?.();
  db.prepare("UPDATE wa_state SET status = 'disconnected', updated_at = ? WHERE id = 1").run(nowIso());
  log.info("worker_started", { concurrency: config.workerConcurrency, parser: config.parserVersion });
  const loops = [];
  for (let slot = 0; slot < config.workerConcurrency; slot += 1) {
    loops.push(runWorker(slot));
  }
  loops.push(retentionLoop());
  loops.push(freezeLoop());
  const whatsapp = await startWhatsAppIfEnabled();
  void whatsapp;
  void startTelegramBot();

  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    log.info("worker_stopping", { signal });
    clearInterval(recoveryTimer);
    await whatsapp?.stop?.();
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  await Promise.allSettled(loops);
}

main().catch((error) => {
  log.error("worker_fatal", { code: error.code || error.name });
  process.exit(1);
});
