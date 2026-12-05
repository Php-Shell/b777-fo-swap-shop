import { getDb, nowIso } from "./db.js";
import { config } from "./config.js";
import { publishEvent } from "./sse.js";
import { log } from "./logger.js";

export function createSource(input) {
  const db = getDb();
  const timestamp = nowIso();
  const occurredAt = input.occurredAt || timestamp;
  const sourceKind = input.sourceKind || "market";
  const adapter = input.adapter;
  const externalMessageId = String(input.externalMessageId || "");
  if (!adapter || !externalMessageId || !input.senderKey || !input.groupKey) {
    throw Object.assign(new Error("invalid_source"), { code: "invalid_source" });
  }
  let inserted = false;
  let sourceId;
  db.transaction(() => {
    const result = db
      .prepare(
        `INSERT INTO sources
          (adapter, group_key, group_name, external_message_id, sender_key, sender_label,
           occurred_at, quoted_external_id, caption, media_sha256, media_path, media_mime,
           media_width, media_height, media_phash, media_status, source_kind, owner_user_id,
           status, possible_gap, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)
         ON CONFLICT(adapter, external_message_id) DO NOTHING`
      )
      .run(
        adapter,
        input.groupKey,
        input.groupName || null,
        externalMessageId,
        input.senderKey,
        input.senderLabel || null,
        occurredAt,
        input.quotedExternalId || null,
        String(input.caption || ""),
        input.media?.sha256 || null,
        input.media?.path || null,
        input.media?.mime || null,
        input.media?.width || null,
        input.media?.height || null,
        input.media?.phash || null,
        input.media ? "available" : input.mediaStatus || "none",
        sourceKind,
        input.ownerUserId || null,
        input.possibleGap ? 1 : 0,
        timestamp,
        timestamp
      );
    inserted = result.changes === 1;
    if (!inserted) {
      sourceId = db
        .prepare("SELECT id FROM sources WHERE adapter = ? AND external_message_id = ?")
        .get(adapter, externalMessageId)?.id;
      return;
    }
    sourceId = Number(result.lastInsertRowid);
    const mediaMissing = input.mediaStatus === "unavailable";
    if (mediaMissing) {
      db.prepare(
        "UPDATE sources SET status = 'needs_review', updated_at = ? WHERE id = ?"
      ).run(timestamp, sourceId);
    } else {
      db.prepare(
        `INSERT INTO queue_jobs
          (source_id, job_type, state, attempts, max_attempts, available_at, created_at, updated_at)
         VALUES (?, 'parse', 'pending', 0, ?, ?, ?, ?)`
      ).run(sourceId, config.jobMaxAttempts, timestamp, timestamp, timestamp);
    }
    db.prepare(
      "INSERT INTO app_events (event_type, entity_type, entity_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?)"
    ).run(
      "source_created",
      "source",
      sourceId,
      JSON.stringify({ adapter, sourceKind, status: mediaMissing ? "needs_review" : "queued" }),
      timestamp
    );
  })();
  if (inserted) {
    log.info("source_created", { sourceId, adapter, sourceKind });
    publishEvent("source_created", "source", sourceId, { adapter, sourceKind });
  }
  return { sourceId, inserted };
}

export function registerPersonalRoster(sourceId, userId, { requestedMonth = null } = {}) {
  const db = getDb();
  const timestamp = nowIso();
  db.prepare(
    `INSERT INTO personal_rosters
      (source_id, user_id, status, requested_month, created_at, updated_at)
     VALUES (?, ?, 'queued', ?, ?, ?)
     ON CONFLICT(source_id) DO NOTHING`
  ).run(sourceId, userId, requestedMonth || null, timestamp, timestamp);
}

export function requeueSource(sourceId) {
  const db = getDb();
  const timestamp = nowIso();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO queue_jobs
        (source_id, job_type, state, attempts, max_attempts, available_at, created_at, updated_at)
       VALUES (?, 'parse', 'pending', 0, ?, ?, ?, ?)
       ON CONFLICT(source_id, job_type) DO UPDATE SET
         state = 'pending', attempts = 0, available_at = excluded.available_at,
         locked_at = NULL, last_error = NULL, updated_at = excluded.updated_at`
    ).run(sourceId, config.jobMaxAttempts, timestamp, timestamp, timestamp);
    db.prepare("UPDATE sources SET status = 'queued', updated_at = ? WHERE id = ?").run(
      timestamp,
      sourceId
    );
  })();
  publishEvent("source_requeued", "source", sourceId, {});
}
