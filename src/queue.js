import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { deleteMediaFile } from "./media.js";
import { allowedRosterMonths } from "./rosterMonth.js";

export function recoverStaleJobs() {
  const db = getDb();
  const stale = new Date(Date.now() - 15 * 60_000).toISOString();
  const result = db
    .prepare(
      `UPDATE queue_jobs SET state = 'pending', available_at = ?, locked_at = NULL, updated_at = ?
       WHERE state = 'running' AND locked_at IS NOT NULL AND locked_at < ?`
    )
    .run(nowIso(), nowIso(), stale);
  if (result.changes) log.warn("queue_stale_jobs_recovered", { count: result.changes });
  return result.changes;
}

export function claimJob() {
  const db = getDb();
  const transaction = db.transaction(() => {
    const row = db
      .prepare(
        `SELECT * FROM queue_jobs
         WHERE state = 'pending' AND available_at <= ?
         ORDER BY available_at ASC, id ASC LIMIT 1`
      )
      .get(nowIso());
    if (!row) return null;
    const timestamp = nowIso();
    const update = db
      .prepare(
        `UPDATE queue_jobs SET state = 'running', attempts = attempts + 1, locked_at = ?, updated_at = ?
         WHERE id = ? AND state = 'pending'`
      )
      .run(timestamp, timestamp, row.id);
    if (update.changes !== 1) return null;
    return { ...row, attempts: row.attempts + 1, locked_at: timestamp };
  });
  return transaction.immediate();
}

export function completeJob(jobId) {
  const db = getDb();
  db.prepare("UPDATE queue_jobs SET state = 'done', locked_at = NULL, updated_at = ? WHERE id = ?").run(
    nowIso(),
    jobId
  );
}

export function failJob(job, errorCode) {
  const db = getDb();
  const timestamp = nowIso();
  const attempts = job.attempts;
  if (attempts >= job.max_attempts) {
    db.transaction(() => {
      db.prepare(
        "UPDATE queue_jobs SET state = 'dead', locked_at = NULL, last_error = ?, updated_at = ? WHERE id = ?"
      ).run(String(errorCode).slice(0, 160), timestamp, job.id);
      db.prepare("UPDATE sources SET status = 'error', updated_at = ? WHERE id = ?").run(
        timestamp,
        job.source_id
      );
      db.prepare(
        "INSERT INTO app_events (event_type, entity_type, entity_id, payload_json, created_at) VALUES ('job_dead', 'source', ?, ?, ?)"
      ).run(job.source_id, JSON.stringify({ error: String(errorCode).slice(0, 80) }), timestamp);
    })();
    log.error("queue_job_dead", { sourceId: job.source_id, attempts });
  } else {
    const delaySeconds = Math.min(300, 5 * 2 ** attempts);
    const availableAt = new Date(Date.now() + delaySeconds * 1000).toISOString();
    db.prepare(
      "UPDATE queue_jobs SET state = 'pending', locked_at = NULL, available_at = ?, last_error = ?, updated_at = ? WHERE id = ?"
    ).run(availableAt, String(errorCode).slice(0, 160), timestamp, job.id);
    log.warn("queue_job_retry", { sourceId: job.source_id, attempts, delaySeconds, error: errorCode });
  }
}

export function cleanupRetention({ retentionDays, mediaDir }) {
  const db = getDb();
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
  const [currentMonth, nextMonth] = allowedRosterMonths();
  const rows = db
    .prepare(
      `SELECT s.id, s.media_path, s.media_preview_path FROM sources s
       WHERE s.media_status = 'available' AND s.created_at < ? AND s.status <> 'processing'
         AND NOT EXISTS (
           SELECT 1 FROM personal_rosters pr
           WHERE pr.source_id = s.id AND pr.roster_month IN (?, ?)
         )
       LIMIT 100`
    )
    .all(cutoff, currentMonth, nextMonth);
  const pastRosterRows = db
    .prepare(
      `SELECT s.id, s.media_path, s.media_preview_path
       FROM sources s JOIN personal_rosters pr ON pr.source_id = s.id
       WHERE s.media_status = 'available'
         AND ((pr.roster_month IS NOT NULL AND pr.roster_month < ?) OR pr.image_hidden = 1)
       LIMIT 100`
    )
    .all(currentMonth || "9999-12");
  const mediaRows = [...rows, ...pastRosterRows];
  let removed = 0;
  for (const row of mediaRows) {
    try {
      db.prepare(
        "UPDATE sources SET media_status = 'deleted', media_path = NULL, media_preview_path = NULL, updated_at = ? WHERE id = ?"
      ).run(nowIso(), row.id);
      for (const storedPath of [row.media_path, row.media_preview_path]) {
        if (!storedPath) continue;
        const count = db
          .prepare(
            "SELECT COUNT(*) AS n FROM sources WHERE media_path = ? OR media_preview_path = ?"
          )
          .get(storedPath, storedPath).n;
        if (count === 0) deleteMediaFile(storedPath);
      }
      removed += 1;
    } catch (error) {
      log.warn("retention_delete_failed", { sourceId: row.id, code: error.code || error.name });
    }
  }
  db.prepare("DELETE FROM app_events WHERE created_at < ?").run(
    new Date(Date.now() - 30 * 86_400_000).toISOString()
  );
  db.prepare("DELETE FROM ocr_cache WHERE created_at < ?").run(
    new Date(Date.now() - Math.max(30, retentionDays * 2) * 86_400_000).toISOString()
  );
  db.prepare("DELETE FROM queue_jobs WHERE state IN ('done', 'dead') AND updated_at < ?").run(
    new Date(Date.now() - 30 * 86_400_000).toISOString()
  );
  if (removed) {
    db.prepare(
      "INSERT INTO app_events (event_type, entity_type, entity_id, payload_json, created_at) VALUES ('media_retention_cleanup', NULL, NULL, ?, ?)"
    ).run(JSON.stringify({ removed, personalPast: pastRosterRows.length }), nowIso());
    log.info("retention_cleanup", { removed, personalPast: pastRosterRows.length });
  }
  void mediaDir;
  return removed;
}
