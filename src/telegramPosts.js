import { getDb, nowIso } from "./db.js";
import { createSource } from "./ingest.js";

const ERRORS = new Set([
  "source_not_found",
  "not_owner",
  "not_personal",
  "media_unavailable",
  "caption_required",
  "no_duties"
]);

export function postPersonalRosterToMarket({ userId, sourceId }) {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(sourceId));
  if (!source) return { ok: false, error: "source_not_found" };
  if (source.source_kind !== "personal") return { ok: false, error: "not_personal" };
  if (source.owner_user_id !== userId) return { ok: false, error: "not_owner" };
  if (source.media_status !== "available" || !source.media_path) {
    return { ok: false, error: "media_unavailable" };
  }
  if (!String(source.caption || "").trim()) return { ok: false, error: "caption_required" };
  const duties = db
    .prepare(
      "SELECT COUNT(*) AS n FROM duties WHERE source_id = ? AND kind = 'roster_duty' AND removed = 0"
    )
    .get(source.id).n;
  if (!duties) return { ok: false, error: "no_duties" };
  const existing = db
    .prepare("SELECT market_source_id FROM telegram_market_posts WHERE personal_source_id = ?")
    .get(source.id);
  if (existing) {
    return { ok: false, error: "already_posted", marketSourceId: existing.market_source_id };
  }
  const staff = db.prepare("SELECT staff_number FROM users WHERE id = ?").get(userId)?.staff_number;
  const caption = [String(source.caption || "").trim(), staff ? `Staff ID: ${staff}` : ""]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1200);
  const media = {
    sha256: source.media_sha256,
    path: source.media_path,
    mime: source.media_mime,
    width: source.media_width,
    height: source.media_height,
    phash: source.media_phash
  };
  const created = createSource({
    adapter: "manual",
    groupKey: "manual",
    groupName: "Telegram swap post",
    externalMessageId: `telegram-post:${source.id}`,
    senderKey: `personal:${userId}`,
    senderLabel: "Telegram swap post",
    occurredAt: nowIso(),
    caption,
    media,
    sourceKind: "market",
    ownerUserId: userId
  });
  db.prepare(
    `INSERT OR IGNORE INTO telegram_market_posts
       (personal_source_id, market_source_id, user_id, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(source.id, created.sourceId, userId, nowIso());
  return { ok: true, marketSourceId: created.sourceId, inserted: created.inserted };
}

export function isMarketPostError(error) {
  return ERRORS.has(error);
}
