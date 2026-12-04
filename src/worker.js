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
import { minimumVisibleDutyDate } from "./marketTime.js";
import { sendReviewAlertEmail } from "./mailer.js";
import { startTelegramBot } from "./telegramBot.js";
import { notifyExpiringMatches, notifyNewMatches } from "./matchAlerts.js";
import { buildReviewAlertTelegramText, sendTelegramMessage } from "./telegram.js";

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
  sendReviewAlertEmail(alert)
    .then((outcome) => {
      log.info("review_alert_email", {
        sourceId,
        sent: outcome.sent,
        reason: outcome.reason || null
      });
    })
    .catch((error) => {
      log.warn("review_alert_email_failed", { sourceId, code: error.code || error.name });
    });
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
      void notifyNewMatches(getDb(), job.source_id).catch((error) => {
        log.warn("match_alerts_failed", { sourceId: job.source_id, code: error.code || error.name });
      });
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
      void notifyExpiringMatches(getDb()).catch((error) => {
        log.warn("expiry_alerts_failed", { code: error.code || error.name });
      });
      cleanupRetention({
        retentionDays: config.sourceRetentionDays,
        mediaDir: config.mediaDir
      });
    } catch (error) {
      log.warn("retention_loop_error", { code: error.code || error.name });
    }
    await new Promise((resolve) => setTimeout(resolve, 60 * 60 * 1000));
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
  db.prepare("UPDATE wa_state SET status = 'disconnected', updated_at = ? WHERE id = 1").run(nowIso());
  log.info("worker_started", { concurrency: config.workerConcurrency, parser: config.parserVersion });
  const loops = [];
  for (let slot = 0; slot < config.workerConcurrency; slot += 1) {
    loops.push(runWorker(slot));
  }
  loops.push(retentionLoop());
  const whatsapp = await startWhatsAppIfEnabled();
  void whatsapp;
  void startTelegramBot();

  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    log.info("worker_stopping", { signal });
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
