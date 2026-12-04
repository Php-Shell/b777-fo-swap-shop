import { config } from "./config.js";
import { getDb } from "./db.js";
import { dubaiDateKey } from "./marketTime.js";

function pad(value) {
  return String(value).padStart(2, "0");
}

function nextMonthKey(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  if (monthNumber === 12) return `${year + 1}-01`;
  return `${year}-${pad(monthNumber + 1)}`;
}

function freezeStartForMonth(month) {
  return new Date(`${month}-07T12:00:00+04:00`);
}

function freezeEndForMonth(month) {
  return new Date(`${nextMonthKey(month)}-01T00:00:00+04:00`);
}

function safeJson(value, fallback = null) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function detectSpike(db, now = new Date()) {
  const cutoff = new Date(now.getTime() - config.freezeSpikeLookbackHours * 3_600_000);
  const rows = db
    .prepare(
      `SELECT occurred_at FROM sources
       WHERE source_kind = 'market' AND archived_at IS NULL
         AND adapter IN ('whatsapp', 'demo')
         AND occurred_at >= ?
         AND (
           LOWER(COALESCE(group_name, '')) LIKE '%swap shop%'
           OR LOWER(COALESCE(group_name, '')) = LOWER(?)
         )`
    )
    .all(cutoff.toISOString(), config.whatsappGroupName);
  const bucketMs = 15 * 60_000;
  const buckets = new Map();
  let total = 0;
  for (const row of rows) {
    const timestamp = Date.parse(row.occurred_at);
    if (!Number.isFinite(timestamp)) continue;
    const bucket = Math.floor(timestamp / bucketMs);
    buckets.set(bucket, (buckets.get(bucket) || 0) + 1);
    total += 1;
  }
  const counts = [...buckets.values()];
  const maxBucket = counts.length ? Math.max(...counts) : 0;
  const activeBuckets = counts.filter((count) => count > config.freezeSpikeMessages).length;
  const detected =
    maxBucket >= config.freezeSpikeBurst || activeBuckets >= config.freezeSpikeBuckets;
  return {
    detected,
    total,
    maxBucket,
    activeBuckets,
    lookbackHours: config.freezeSpikeLookbackHours,
    windowMinutes: 15,
    thresholds: {
      messagesPerWindow: config.freezeSpikeMessages,
      windows: config.freezeSpikeBuckets,
      burst: config.freezeSpikeBurst
    }
  };
}

export function freezeStatus(db = getDb(), now = new Date()) {
  const month = dubaiDateKey(now).slice(0, 7);
  const startAt = freezeStartForMonth(month);
  const endAt = freezeEndForMonth(month);
  const inWindow = now >= startAt && now < endAt;
  const publication = db
    .prepare("SELECT * FROM freeze_publications WHERE month = ?")
    .get(month);
  const active = inWindow && !publication;
  const detector = inWindow && !publication ? detectSpike(db, now) : null;
  const nextStartAt =
    now < startAt
      ? startAt
      : now >= endAt
        ? freezeStartForMonth(nextMonthKey(month))
        : startAt;
  return {
    active,
    inWindow,
    month,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    nextStartAt: nextStartAt.toISOString(),
    publication: publication
      ? {
          detectedAt: publication.detected_at,
          messageCount: publication.message_count,
          details: safeJson(publication.details_json, {})
        }
      : null,
    detector,
    rule: "Only duties that are exactly identical in days can be swapped."
  };
}

export function detectFreezePublication(db = getDb(), now = new Date()) {
  const status = freezeStatus(db, now);
  if (!status.inWindow || status.publication || !status.detector?.detected) {
    return { status, detected: false };
  }
  const inserted = db
    .prepare(
      `INSERT OR IGNORE INTO freeze_publications (month, detected_at, message_count, details_json)
       VALUES (?, ?, ?, ?)`
    )
    .run(status.month, new Date(now).toISOString(), status.detector.total, JSON.stringify(status.detector));
  return { status: freezeStatus(db, now), detected: inserted.changes > 0 };
}
