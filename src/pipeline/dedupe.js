import { phashDistance } from "../media.js";

function normalizeConditions(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.;]+$/g, "")
    .trim();
}

function isoDay(value) {
  const text = String(value || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

// Whole-day difference between two ISO dates, or null when either is missing.
function dayDelta(a, b) {
  const left = isoDay(a);
  const right = isoDay(b);
  if (!left || !right) return null;
  return Math.round(
    (Date.parse(`${left}T00:00:00Z`) - Date.parse(`${right}T00:00:00Z`)) / 86_400_000
  );
}

// The parser only sets these when it resolved the first flight's schedule, so
// the rest-day attribution derived from them is authoritative.
function dutyHasKnownFlightTime(duty) {
  return (
    Number.isFinite(duty?.departureMinutes) ||
    Boolean(duty?.evidence?.flightTimes?.departure)
  );
}

export function dutyFingerprint(duty) {
  return {
    startDate: duty.startDate || null,
    endDate: duty.endDate || duty.startDate || null,
    dutyCode: duty.dutyCode || null,
    route: duty.route || null,
    category: duty.category || null,
    conditions: normalizeConditions(duty.conditionsText)
  };
}

function fingerprintsEqual(a, b) {
  return (
    a.startDate === b.startDate &&
    a.endDate === b.endDate &&
    a.dutyCode === b.dutyCode &&
    a.route === b.route &&
    a.category === b.category &&
    a.conditions === b.conditions
  );
}

export function findDuplicateSuggestion(db, source) {
  if (!source.media_phash) return null;
  const rows = db
    .prepare(
      `SELECT id, media_phash, sender_key, group_key FROM sources
       WHERE media_phash IS NOT NULL AND id <> ? AND group_key = ?
       ORDER BY id DESC LIMIT 200`
    )
    .all(source.id, source.group_key);
  let best = null;
  let bestDistance = 64;
  for (const row of rows) {
    const distance = phashDistance(source.media_phash, row.media_phash);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = row;
    }
  }
  if (best && bestDistance <= 6) {
    return {
      sourceId: best.id,
      senderKey: best.sender_key,
      distance: bestDistance,
      samePoster: best.sender_key === source.sender_key,
      automaticMerge: false
    };
  }
  return null;
}

export function decideDuplicate(db, {
  source,
  duty,
  staffResult,
  quotedOffers = []
}) {
  const fingerprint = dutyFingerprint(duty);
  const sameSenderQuoted = quotedOffers.filter((offer) => offer.sender_key === source.sender_key);
  const rows = db
    .prepare(
      `SELECT o.*, d.start_date, d.end_date, d.duty_code, d.route, d.category
       FROM offers o
       LEFT JOIN duties d ON d.id = o.duty_id
       JOIN sources os ON os.id = o.source_id
       WHERE o.sender_key = ? AND o.source_id <> ?
         AND os.group_key = ?
         AND o.status IN ('pending', 'needs_review', 'active')
       ORDER BY o.created_at DESC LIMIT 200`
    )
    .all(source.sender_key, source.id, source.group_key);
  for (const offer of rows) {
    const existing = {
      startDate: offer.start_date,
      endDate: offer.end_date,
      dutyCode: offer.duty_code,
      route: offer.route,
      category: offer.category,
      conditions: normalizeConditions(offer.conditions_text)
    };
    const coreTermsAgree =
      fingerprint.dutyCode === existing.dutyCode &&
      fingerprint.route === existing.route &&
      fingerprint.category === existing.category &&
      Boolean(fingerprint.route || fingerprint.dutyCode);
    if (!coreTermsAgree) continue;
    const startDelta = dayDelta(fingerprint.startDate, existing.startDate);
    const endDelta = dayDelta(fingerprint.endDate, existing.endDate);
    const exactDates = startDelta === 0 && endDelta === 0;
    // A one-day boundary shift with identical legs is the rest-day lead-in
    // ambiguity: one parse pulled the blank/rest day into the trip, the other
    // left it with the neighbouring trip. Treat it as the same offer instead of
    // publishing a duplicate.
    const restDayShift =
      !exactDates &&
      ((startDelta !== null && endDelta === 0 && Math.abs(startDelta) === 1) ||
        (endDelta !== null && startDelta === 0 && Math.abs(endDelta) === 1));
    if (!exactDates && !restDayShift) continue;
    const currentStaff = staffResult?.selected?.normalizedValue || null;
    const existingStaff = offer.staff_id_id
      ? db.prepare("SELECT normalized_value FROM staff_ids WHERE id = ?").get(offer.staff_id_id)?.normalized_value
      : null;
    // A missing staff on one side is not a conflict; merge and adopt the known
    // staff. Only two different known staff IDs conflict.
    if (currentStaff && existingStaff && currentStaff !== existingStaff) {
      return {
        action: "review",
        offer,
        reason: "same_sender_same_terms_but_staff_id_conflict",
        detection: "terms_and_sender"
      };
    }
    if (restDayShift) {
      if (fingerprint.conditions !== existing.conditions) {
        return {
          action: "revision",
          offer,
          relation: "correction",
          reason: "same_sender_same_duty_changed_conditions",
          detection: "same_duty_changed_conditions"
        };
      }
      // When the new parse resolved the flight time, its date attribution
      // already follows the 00:00–08:00 rule, so let it correct the stored
      // offer. Otherwise keep the existing dates and just link the repost.
      const adoptDates = dutyHasKnownFlightTime(duty)
        ? { startDate: fingerprint.startDate, endDate: fingerprint.endDate }
        : null;
      return {
        action: "merge",
        offer,
        relation: "repost",
        detection: "same_sender_same_legs_rest_day_shift",
        adoptDates
      };
    }
    if (!fingerprintsEqual(fingerprint, existing)) {
      return {
        action: "revision",
        offer,
        relation: "correction",
        reason: "same_sender_same_duty_changed_conditions",
        detection: "same_duty_changed_conditions"
      };
    }
    return {
      action: "merge",
      offer,
      relation: sameSenderQuoted.some((item) => item.id === offer.id) ? "correction" : "repost",
      detection: "sender_duty_terms_and_conditions_agree"
    };
  }
  const quotedBySameSender = sameSenderQuoted.find((offer) =>
    ["pending", "needs_review", "active"].includes(offer.status)
  );
  if (quotedBySameSender) {
    return {
      action: "revision",
      offer: quotedBySameSender,
      relation: "correction",
      reason: "explicit_correction_reference_with_changed_terms"
    };
  }
  return {
    action: "new",
    suggestion: findDuplicateSuggestion(db, source)
  };
}

export function linkOfferSource(db, offerId, sourceId, relation, createdAt) {
  db.prepare(
    `INSERT INTO offer_sources (offer_id, source_id, relation, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(offer_id, source_id, relation) DO NOTHING`
  ).run(offerId, sourceId, relation, createdAt);
}
