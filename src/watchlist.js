import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { deliveryMode } from "./matchAlerts.js";
import { isDutyVisible } from "./marketTime.js";
import { sendTelegramMessageTo } from "./telegram.js";
import { createNotification } from "./notifications.js";
import { canReceiveMarketAlerts } from "./billing.js";
import { classifyTripKind, loadRouteIndex } from "./airlabs.js";
import { isFreighterDuty } from "./freighters.js";

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const ROUTE = /^[A-Z0-9][A-Z0-9 -]{1,15}$/;
const MAX_WATCHES = 25;

function makeError(code) {
  return Object.assign(new Error(code), { code });
}

function cleanRoute(value) {
  const route = String(value || "").trim().toUpperCase();
  return route || null;
}

export function listWatches(userId) {
  return getDb()
    .prepare("SELECT * FROM watchlist WHERE user_id = ? ORDER BY created_at DESC, id DESC")
    .all(userId);
}

export function addWatch(
  userId,
  {
    route,
    startDate,
    endDate,
    safetyPilot = false,
    compensation = false,
    augmenting = false,
    deadheading = false,
    freighter = false
  } = {}
) {
  const db = getDb();
  const clean = cleanRoute(route);
  const start = startDate && DATE_KEY.test(String(startDate)) ? String(startDate) : null;
  const end = endDate && DATE_KEY.test(String(endDate)) ? String(endDate) : null;
  const safety = safetyPilot ? 1 : 0;
  const comp = compensation ? 1 : 0;
  const aug = augmenting ? 1 : 0;
  const dead = deadheading ? 1 : 0;
  const freight = freighter ? 1 : 0;
  if (route && !clean) throw makeError("watch_route_invalid");
  if (clean && !ROUTE.test(clean)) throw makeError("watch_route_invalid");
  if ((startDate && !start) || (endDate && !end)) throw makeError("watch_dates_invalid");
  if (!clean && !start && !end && !safety && !comp && !aug && !dead && !freight) {
    throw makeError("watch_route_or_dates_required");
  }
  if (start && end && start > end) throw makeError("watch_dates_reversed");
  const count = db.prepare("SELECT COUNT(*) AS n FROM watchlist WHERE user_id = ?").get(userId).n;
  const existing = db
    .prepare(
      `SELECT * FROM watchlist
       WHERE user_id = ? AND IFNULL(route, '') = IFNULL(?, '')
         AND IFNULL(start_date, '') = IFNULL(?, '') AND IFNULL(end_date, '') = IFNULL(?, '')
         AND safety_pilot = ? AND compensation = ? AND augmenting = ? AND deadheading = ? AND freighter = ?`
    )
    .get(userId, clean, start, end, safety, comp, aug, dead, freight);
  if (existing) return { watch: existing, existing: true };
  if (count >= MAX_WATCHES) throw makeError("watch_limit_reached");
  const info = db
    .prepare(
      `INSERT INTO watchlist
        (user_id, route, start_date, end_date, safety_pilot, compensation, augmenting, deadheading, freighter, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(userId, clean, start, end, safety, comp, aug, dead, freight, nowIso());
  return {
    watch: db.prepare("SELECT * FROM watchlist WHERE id = ?").get(Number(info.lastInsertRowid)),
    existing: false
  };
}

export function removeWatch(userId, id) {
  return getDb().prepare("DELETE FROM watchlist WHERE id = ? AND user_id = ?").run(Number(id), userId)
    .changes;
}

export function serializeWatch(watch) {
  return {
    id: watch.id,
    route: watch.route || null,
    startDate: watch.start_date || null,
    endDate: watch.end_date || null,
    safetyPilot: Boolean(watch.safety_pilot),
    compensation: Boolean(watch.compensation),
    augmenting: Boolean(watch.augmenting),
    deadheading: Boolean(watch.deadheading),
    freighter: Boolean(watch.freighter),
    createdAt: watch.created_at
  };
}

export function watchMatchesOffer(watch, offer) {
  const route = watch.route ? String(watch.route).toUpperCase() : null;
  if (route) {
    const codes = Array.isArray(offer.routeCodes) ? offer.routeCodes : [];
    const inCodes = codes.some((code) => String(code).toUpperCase() === route);
    const inRoute = String(offer.route || "").toUpperCase().includes(route);
    if (!inCodes && !inRoute) return false;
  }
  const start = watch.start_date || watch.end_date;
  const end = watch.end_date || watch.start_date;
  if (start || end) {
    if (!offer.start_date || !offer.end_date) return false;
    if (offer.start_date > end || offer.end_date < start) return false;
  }
  if (watch.safety_pilot && !/-A$/i.test(String(offer.duty_code || "").trim())) return false;
  if (watch.compensation && !offer.compensation_flag) return false;
  if (watch.freighter && !offer.freighter) return false;
  const wantAugmenting = Boolean(watch.augmenting);
  const wantDeadheading = Boolean(watch.deadheading);
  if (wantAugmenting || wantDeadheading) {
    const kind = offer.tripKind;
    const ok =
      (wantAugmenting && kind === "augmenting") || (wantDeadheading && kind === "deadheading");
    if (!ok) return false;
  }
  return Boolean(
    route || start || end || watch.safety_pilot || watch.compensation || watch.freighter || wantAugmenting || wantDeadheading
  );
}

function formatDate(iso) {
  if (!iso || !DATE_KEY.test(iso)) return "date needs confirmation";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(`${iso}T00:00:00Z`));
}

function dateRangeText(start, end) {
  if (!start && !end) return "";
  if (start && end) {
    return start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
  }
  if (start) return `from ${formatDate(start)}`;
  return `until ${formatDate(end)}`;
}

export function watchLabel(watch) {
  const bits = [];
  if (watch.route) bits.push(String(watch.route).toUpperCase());
  const dates = dateRangeText(watch.start_date, watch.end_date);
  if (dates) bits.push(dates);
  if (watch.safety_pilot) bits.push("Safety pilot");
  if (watch.compensation) bits.push("Compensation");
  if (watch.freighter) bits.push("Freighter (DWC)");
  if (watch.augmenting && watch.deadheading) bits.push("Augmenting or deadheading");
  else if (watch.augmenting) bits.push("Augmenting");
  else if (watch.deadheading) bits.push("Deadheading");
  return bits.join(" · ") || "Watch";
}

export function buildWatchTelegramText({ labels, offer }) {
  const lines = ["New offer matches your watch"];
  if (labels.length === 1) lines.push(`Watch: ${labels[0]}`);
  else lines.push("Watches:", ...labels.map((label) => `• ${label}`));
  const route = offer.route || offer.duty_code || "duty";
  const dates =
    offer.start_date === offer.end_date
      ? formatDate(offer.start_date)
      : `${formatDate(offer.start_date)} – ${formatDate(offer.end_date)}`;
  lines.push(`Route: ${route}`);
  lines.push(`Dates: ${dates}`);
  lines.push("", `Open Market: ${config.appPublicUrl}/#market`);
  return lines.join("\n");
}

export async function notifyWatchMatches(db, sourceId, now = new Date()) {
  const offers = db
    .prepare(
      `SELECT o.id, o.compensation_flag, d.route, d.duty_code, d.route_codes_json,
              d.start_date, d.end_date, d.evidence_json
       FROM offers o JOIN duties d ON d.id = o.duty_id
       WHERE o.source_id = ? AND o.status = 'active' AND o.intent = 'offered'
         AND d.start_date IS NOT NULL`
    )
    .all(sourceId)
    .filter((offer) => isDutyVisible(offer.start_date, now));
  if (!offers.length) return { sent: 0, queued: 0 };
  const watches = db
    .prepare(
      `SELECT w.*, l.chat_id, l.alerts_mode, l.quiet_start, l.quiet_end
       FROM watchlist w LEFT JOIN telegram_links l ON l.user_id = w.user_id`
    )
    .all()
    .filter((watch) => canReceiveMarketAlerts(db, watch.user_id));
  if (!watches.length) return { sent: 0, queued: 0 };

  const groups = new Map();
  const routeIndex = loadRouteIndex(db);
  for (const offer of offers) {
    let routeCodes = [];
    try {
      routeCodes = JSON.parse(offer.route_codes_json || "[]");
    } catch {
      routeCodes = [];
    }
    const numeric = (String(offer.duty_code || "").match(/^(\d{1,6})/) || [])[1] || "";
    const tripKind = classifyTripKind(routeIndex, numeric, routeCodes).kind;
    const normalized = {
      ...offer,
      routeCodes,
      tripKind,
      freighter: isFreighterDuty(offer.evidence_json, routeCodes, offer.route)
    };
    for (const watch of watches) {
      if (!watchMatchesOffer(watch, normalized)) continue;
      const key = `${watch.user_id}:${offer.id}`;
      if (!groups.has(key)) groups.set(key, { watch, offer: normalized, matches: [] });
      groups.get(key).matches.push(watch);
    }
  }

  let sent = 0;
  let queued = 0;
  for (const group of groups.values()) {
    if (!canReceiveMarketAlerts(db, group.watch.user_id)) continue;
    let claimed = false;
    for (const watch of group.matches) {
      const inserted = db
        .prepare(
          "INSERT OR IGNORE INTO watch_alerts (watch_id, offer_id, sent_at) VALUES (?, ?, ?)"
        )
        .run(watch.id, group.offer.id, nowIso());
      if (inserted.changes) claimed = true;
    }
    if (!claimed) continue;
    const labels = group.matches.map((watch) => watchLabel(watch));
    createNotification(db, {
      userId: group.watch.user_id,
      kind: "watch",
      title: "New offer matches your watch",
      body: `${labels.join(", ")} — ${group.offer.route || group.offer.duty_code || "duty"}`,
      link: "/#market",
      dedupeKey: `watch:${group.watch.user_id}:${group.offer.id}`,
      mirror: false
    });
    if (!group.watch.chat_id) continue;
    const mode = deliveryMode(group.watch, now);
    if (mode === "off") continue;
    if (mode === "digest") {
      db.prepare(
        `INSERT OR IGNORE INTO telegram_match_digest (user_id, offer_id, kind, queued_at)
         VALUES (?, ?, 'new', ?)`
      ).run(group.watch.user_id, group.offer.id, nowIso());
      queued += 1;
      continue;
    }
    const outcome = await sendTelegramMessageTo(
      group.watch.chat_id,
      buildWatchTelegramText({ labels, offer: group.offer })
    );
    if (!outcome.sent) {
      for (const watch of group.matches) {
        db.prepare("DELETE FROM watch_alerts WHERE watch_id = ? AND offer_id = ?").run(
          watch.id,
          group.offer.id
        );
      }
      log.warn("watch_telegram_alert_failed", {
        userId: group.watch.user_id,
        offerId: group.offer.id,
        reason: outcome.reason || null
      });
      continue;
    }
    sent += 1;
  }
  return { sent, queued };
}
