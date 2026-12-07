import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { isDutyVisible } from "./marketTime.js";
import { createNotification } from "./notifications.js";
import { canReceiveMarketAlerts } from "./billing.js";
import { dutySatisfiesWanted } from "./pipeline/matching.js";

function parseArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function formatDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "date needs confirmation";
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

function dateRange(start, end) {
  if (!start) return "date needs confirmation";
  if (!end || start === end) return formatDate(start);
  return `${formatDate(start)}–${formatDate(end)}`;
}

function offerLabel(offer) {
  const code = offer.duty_code || offer.route || "Duty";
  return `${code} · ${dateRange(offer.start_date, offer.end_date)}`;
}

export function mutualMatchesForOffer(db, offerId) {
  return db
    .prepare(
      `SELECT o.id AS offer_id, d.duty_code, d.route, d.start_date, d.end_date
       FROM mutual_matches mm
       JOIN offers o ON o.id = CASE WHEN mm.offer_a_id = ? THEN mm.offer_b_id ELSE mm.offer_a_id END
       JOIN duties d ON d.id = o.duty_id
       WHERE (mm.offer_a_id = ? OR mm.offer_b_id = ?) AND o.status = 'active'`
    )
    .all(offerId, offerId, offerId)
    .map((row) => ({
      offerId: row.offer_id,
      dutyCode: row.duty_code,
      route: row.route,
      startDate: row.start_date,
      endDate: row.end_date,
      label: offerLabel(row)
    }));
}

export function detectMutualMatches(db = getDb(), now = new Date()) {
  const offers = db
    .prepare(
      `SELECT o.id AS offer_id, o.owner_user_id, o.wanted_dates_json, o.wanted_routes_json,
              o.wanted_types_json, d.duty_code, d.route, d.route_codes_json,
              d.start_date, d.end_date, d.evidence_json
       FROM offers o
       JOIN duties d ON d.id = o.duty_id
       WHERE o.status = 'active' AND o.intent = 'offered'
         AND o.owner_user_id IS NOT NULL AND d.start_date IS NOT NULL`
    )
    .all()
    .filter((offer) => isDutyVisible(offer.start_date, now));

  let created = 0;
  for (let i = 0; i < offers.length; i += 1) {
    for (let j = i + 1; j < offers.length; j += 1) {
      const a = offers[i];
      const b = offers[j];
      if (Number(a.owner_user_id) === Number(b.owner_user_id)) continue;
      const aWants = dutySatisfiesWanted({
        duty: b,
        wantedDates: parseArray(a.wanted_dates_json),
        wantedRoutes: parseArray(a.wanted_routes_json),
        wantedTypes: parseArray(a.wanted_types_json)
      });
      if (aWants.status !== "fit") continue;
      const bWants = dutySatisfiesWanted({
        duty: a,
        wantedDates: parseArray(b.wanted_dates_json),
        wantedRoutes: parseArray(b.wanted_routes_json),
        wantedTypes: parseArray(b.wanted_types_json)
      });
      if (bWants.status !== "fit") continue;

      const [low, high] = a.offer_id < b.offer_id ? [a, b] : [b, a];
      const inserted = db
        .prepare(
          `INSERT OR IGNORE INTO mutual_matches (offer_a_id, offer_b_id, created_at)
           VALUES (?, ?, ?)`
        )
        .run(low.offer_id, high.offer_id, nowIso());
      if (inserted.changes !== 1) continue;
      created += 1;
      const key = `mutual:${low.offer_id}:${high.offer_id}`;
      if (canReceiveMarketAlerts(db, low.owner_user_id)) {
        createNotification(db, {
          userId: low.owner_user_id,
          kind: "mutual",
          title: "Possible mutual swap",
          body: `Your duty could pair with ${offerLabel(high)}. Both offers match what the other is asking for.`,
          link: `/#market`,
          dedupeKey: `${key}:${low.owner_user_id}`
        });
      }
      if (canReceiveMarketAlerts(db, high.owner_user_id)) {
        createNotification(db, {
          userId: high.owner_user_id,
          kind: "mutual",
          title: "Possible mutual swap",
          body: `Your duty could pair with ${offerLabel(low)}. Both offers match what the other is asking for.`,
          link: `/#market`,
          dedupeKey: `${key}:${high.owner_user_id}`
        });
      }
    }
  }
  if (created) log.info("mutual_matches_created", { count: created });
  return { created };
}
