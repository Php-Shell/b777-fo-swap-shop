import { nowIso } from "../db.js";
import { config } from "../config.js";
import { publishEvent } from "../sse.js";
import { log } from "../logger.js";
import { extractStaffIds } from "./staffIds.js";

export function sourceByExternalId(db, groupKey, externalMessageId) {
  if (!externalMessageId) return null;
  return db
    .prepare("SELECT * FROM sources WHERE group_key = ? AND external_message_id = ?")
    .get(groupKey, externalMessageId);
}

export function offersForSource(db, sourceId) {
  return db
    .prepare("SELECT * FROM offers WHERE source_id = ? ORDER BY id")
    .all(sourceId);
}

export function resolveQuotedOffers(db, source) {
  const quotedSource = sourceByExternalId(db, source.group_key, source.quoted_external_id);
  if (!quotedSource) return { quotedSource: null, offers: [] };
  return { quotedSource, offers: offersForSource(db, quotedSource.id) };
}

export function findFollowupStaffIdSource(db, source) {
  if (!source?.sender_key || !source?.occurred_at) return null;
  const start = new Date(source.occurred_at).getTime();
  if (!Number.isFinite(start)) return null;
  const windowMs = config.attributionWindowMinutes * 60_000;
  const windowStart = new Date(start - windowMs).toISOString();
  const windowEnd = new Date(start + windowMs).toISOString();
  const rows = db
    .prepare(
      `SELECT * FROM sources
       WHERE id <> ?
         AND source_kind = 'market'
         AND sender_key = ?
         AND group_key = ?
         AND media_path IS NULL
         AND caption IS NOT NULL AND trim(caption) <> ''
         AND occurred_at >= ? AND occurred_at <= ?
         AND status <> 'deleted'
         AND archived_at IS NULL
         AND (intent IS NULL OR intent <> 'staff_followup')
       ORDER BY occurred_at ASC, id ASC`
    )
    .all(source.id, source.sender_key, source.group_key, source.occurred_at, windowEnd);
  const candidates = [];
  for (const row of rows) {
    const caption = String(row.caption || "").trim();
    if (caption.length > 160) continue;
    const staff = extractStaffIds({ caption });
    if (staff.status !== "accepted" || !staff.selected) continue;
    const standalone = /^[\s\p{P}\p{S}]*\d{6}[\s\p{P}\p{S}]*$/u.test(caption);
    const mentionsStaff = /\b(staff|id|number|badge|emp(?:loyee)?)\b/i.test(caption);
    if (!standalone && !mentionsStaff) continue;
    candidates.push({ source: row, staff: staff.selected });
  }
  if (!candidates.length) return null;
  const values = new Set(candidates.map((candidate) => candidate.staff.normalizedValue));
  if (values.size !== 1) {
    log.warn("followup_staff_ambiguous", { sourceId: source.id, candidates: candidates.length });
    return null;
  }
  const followup = candidates[0];
  const latestImage = db
    .prepare(
      `SELECT id FROM sources
       WHERE source_kind = 'market'
         AND sender_key = ?
         AND group_key = ?
         AND media_path IS NOT NULL
         AND occurred_at >= ? AND occurred_at <= ?
         AND status <> 'deleted'
         AND archived_at IS NULL
       ORDER BY occurred_at DESC, id DESC
       LIMIT 1`
    )
    .get(source.sender_key, source.group_key, windowStart, followup.source.occurred_at);
  if (!latestImage || latestImage.id !== source.id) return null;
  return followup;
}

export function findPreviousStaffIdSource(db, source) {
  if (!source?.sender_key || !source?.occurred_at) return null;
  const start = new Date(source.occurred_at).getTime();
  if (!Number.isFinite(start)) return null;
  if (String(source.caption || "").trim()) return null;
  const windowMs = Math.min(2, config.attributionWindowMinutes) * 60_000;
  const windowStart = new Date(start - windowMs).toISOString();
  const rows = db
    .prepare(
      `SELECT * FROM sources
       WHERE id <> ?
         AND source_kind = 'market'
         AND sender_key = ?
         AND group_key = ?
         AND caption IS NOT NULL AND trim(caption) <> ''
         AND occurred_at >= ? AND occurred_at <= ?
         AND status <> 'deleted'
         AND archived_at IS NULL
         AND (intent IS NULL OR intent NOT IN ('staff_followup', 'withdrawn'))
       ORDER BY occurred_at DESC, id DESC`
    )
    .all(source.id, source.sender_key, source.group_key, windowStart, source.occurred_at);
  const candidates = [];
  for (const row of rows) {
    const caption = String(row.caption || "").trim();
    if (caption.length > 160) continue;
    const staff = extractStaffIds({ caption });
    if (staff.status !== "accepted" || !staff.selected) continue;
    const standalone = /^[\s\p{P}\p{S}]*\d{6}[\s\p{P}\p{S}]*$/u.test(caption);
    const mentionsStaff = /\b(staff|id|number|badge|emp(?:loyee)?)\b/i.test(caption);
    if (!standalone && !mentionsStaff) continue;
    candidates.push({ source: row, staff: staff.selected });
  }
  if (!candidates.length) return null;
  const values = new Set(candidates.map((candidate) => candidate.staff.normalizedValue));
  if (values.size !== 1) {
    log.warn("previous_staff_ambiguous", { sourceId: source.id, candidates: candidates.length });
    return null;
  }
  return candidates[0];
}

export function correlateLateStaffId(db, source, staffResult) {
  if (!staffResult?.selected) return { status: "none", offers: [], reason: "no_staff_id" };
  const windowStart = new Date(
    new Date(source.occurred_at).getTime() - config.attributionWindowMinutes * 60_000
  ).toISOString();
  const windowEnd = new Date(
    new Date(source.occurred_at).getTime() + config.attributionWindowMinutes * 60_000
  ).toISOString();
  const quoted = resolveQuotedOffers(db, source);
  if (quoted.offers.length) {
    const sameSender = quoted.offers.filter((offer) => offer.sender_key === source.sender_key);
    if (sameSender.length === 1) {
      return {
        status: "quoted",
        offers: sameSender,
        reason: "explicit_quote",
        quotedSource: quoted.quotedSource
      };
    }
    if (quoted.offers.length > 1) {
      return { status: "ambiguous", offers: quoted.offers, reason: "quoted_multiple_offers" };
    }
    return { status: "rejected", offers: quoted.offers, reason: "quoted_sender_mismatch" };
  }
  const rows = db
    .prepare(
      `SELECT o.*, s.source_kind, s.sender_key AS source_sender
       FROM offers o JOIN sources s ON s.id = o.source_id
       WHERE o.sender_key = ?
         AND s.group_key = ?
         AND s.archived_at IS NULL
         AND o.status IN ('active', 'pending', 'needs_review')
         AND o.staff_id_id IS NULL
         AND (o.expires_at IS NULL OR o.expires_at > ?)
         AND o.created_at >= ? AND o.created_at <= ?
       ORDER BY o.created_at DESC`
    )
    .all(source.sender_key, source.group_key, nowIso(), windowStart, windowEnd);
  if (!rows.length) return { status: "none", offers: [], reason: "no_pending_post" };
  const groups = new Map();
  for (const offer of rows) {
    const key = offer.offer_group_id || `offer:${offer.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(offer);
  }
  if (groups.size > 1) {
    return {
      status: "ambiguous",
      offers: rows,
      reason: "two_pending_posts_from_sender"
    };
  }
  return {
    status: "matched",
    offers: [...groups.values()][0],
    reason: "unique_pending_post_from_sender"
  };
}

export function attachStaffCandidates(db, { source, staffResult, offerIds, actor = null }) {
  if (!staffResult?.candidates?.length) return { staffRowIds: [], conflict: false };
  if (staffResult.status === "conflicting") {
    const ids = [];
    for (const candidate of staffResult.candidates) {
      const result = db
        .prepare(
          `INSERT INTO staff_ids
            (source_id, offer_id, raw_value, normalized_value, confidence, bbox_json, origin, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'conflicting', ?)`
        )
        .run(
          source.id,
          null,
          candidate.rawValue,
          candidate.normalizedValue,
          candidate.confidence,
          JSON.stringify(candidate.bbox || null),
          candidate.origin,
          nowIso()
        );
      ids.push(Number(result.lastInsertRowid));
    }
    log.warn("staff_id_conflict", { sourceId: source.id });
    return { staffRowIds: ids, conflict: true };
  }
  if (staffResult.status === "possible_typo") {
    const ids = [];
    for (const candidate of staffResult.candidates) {
      if (!/^\d{7,}$/.test(String(candidate.normalizedValue || ""))) continue;
      const result = db
        .prepare(
          `INSERT INTO staff_ids
            (source_id, offer_id, raw_value, normalized_value, confidence, bbox_json, origin, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'candidate', ?)`
        )
        .run(
          source.id,
          null,
          candidate.rawValue,
          candidate.normalizedValue,
          candidate.confidence,
          JSON.stringify(candidate.bbox || null),
          candidate.origin,
          nowIso()
        );
      ids.push(Number(result.lastInsertRowid));
    }
    return { staffRowIds: ids, conflict: false };
  }
  if (!staffResult.selected) return { staffRowIds: [], conflict: false };
  const ids = [];
  for (const offerId of offerIds) {
    const result = db
      .prepare(
        `INSERT INTO staff_ids
          (source_id, offer_id, raw_value, normalized_value, confidence, bbox_json, origin, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'accepted', ?)`
      )
      .run(
        source.id,
        offerId,
        staffResult.selected.rawValue,
        staffResult.selected.normalizedValue,
        staffResult.selected.confidence,
        JSON.stringify(staffResult.selected.bbox || null),
        staffResult.selected.origin,
        nowIso()
      );
    ids.push(Number(result.lastInsertRowid));
    db.prepare("UPDATE offers SET staff_id_id = ?, updated_at = ? WHERE id = ?").run(
      Number(result.lastInsertRowid),
      nowIso(),
      offerId
    );
  }
  if (actor) {
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(actor, "staff_id_attached", "staff_id", ids[0] || null, JSON.stringify({ count: ids.length }), nowIso());
  }
  if (ids.length) {
    publishEvent("staff_id_attached", "source", source.id, { offerIds, count: ids.length });
  }
  return { staffRowIds: ids, conflict: false };
}

export function withdrawalTargets(db, source) {
  const quoted = resolveQuotedOffers(db, source);
  const candidates = quoted.offers.filter((offer) =>
    ["active", "pending", "needs_review"].includes(offer.status)
  );
  if (candidates.length === 1) {
    return { offers: candidates, reason: "explicit_quote", confident: true };
  }
  if (candidates.length > 1) {
    return { offers: candidates, reason: "quoted_multiple_offers", confident: false };
  }
  const recentStart = new Date(new Date(source.occurred_at).getTime() - 24 * 60 * 60 * 1000).toISOString();
  const recent = db
    .prepare(
      `SELECT * FROM offers WHERE sender_key = ? AND status IN ('active', 'pending', 'needs_review')
       AND created_at >= ? ORDER BY created_at DESC LIMIT 5`
    )
    .all(source.sender_key, recentStart);
  if (recent.length === 1) {
    return { offers: recent, reason: "unique_recent_offer_from_sender", confident: true };
  }
  return {
    offers: recent,
    reason: recent.length ? "multiple_recent_offers_from_sender" : "no_matching_offer",
    confident: false
  };
}

export function withdrawOffers(db, offers, { sourceId = null, actor = null, reason = "withdrawal" } = {}) {
  const timestamp = nowIso();
  const ids = [];
  db.transaction(() => {
    for (const offer of offers) {
      if (!["active", "pending", "needs_review"].includes(offer.status)) continue;
      db.prepare(
        "UPDATE offers SET status = 'withdrawn', withdrawn_at = ?, updated_at = ? WHERE id = ?"
      ).run(timestamp, timestamp, offer.id);
      db.prepare(
        "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, 'withdraw', 'offer', ?, ?, ?)"
      ).run(actor, offer.id, reason, timestamp);
      ids.push(offer.id);
    }
    if (sourceId) db.prepare("UPDATE sources SET status = 'parsed', updated_at = ? WHERE id = ?").run(timestamp, sourceId);
  })();
  for (const id of ids) publishEvent("offer_withdrawn", "offer", id, { reason });
  return ids;
}
