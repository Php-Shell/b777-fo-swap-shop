import crypto from "node:crypto";
import { config } from "../config.js";
import { getDb, nowIso } from "../db.js";
import { log } from "../logger.js";
import { publishEvent } from "../sse.js";
import { runOcrCached } from "../ocr.js";
import {
  applyBlankStripRestDays,
  applyFlightIconTypes,
  attachUlorRestDays,
  attachUlorStandbys,
  extendDutiesWithRestDays,
  pairFlightsWithRestDays,
  parseLayout,
  shiftContextDutiesAfterFlights
} from "./layout.js";
import { applyCalendarBarEnds } from "./barEnds.js";
import { applyTripDetailCard } from "./detailCard.js";
import { allowedRosterMonths, rosterMonthLabel } from "../rosterMonth.js";
import { extractStaffIds } from "./staffIds.js";
import { classifyIntent, detectCompensation, extractWantedDetails, mentionsSingleDuty } from "./intent.js";
import { decideDuplicate, linkOfferSource } from "./dedupe.js";
import { dubaiDateKey, flightDateForDuty } from "../marketTime.js";
import { findFlightCandidates, flightTimesForDuty, loadRouteIndex } from "../airlabs.js";
import { eachIsoDate } from "./matching.js";
import {
  attachStaffCandidates,
  correlateLateStaffId,
  findFollowupStaffIdSource,
  findPreviousStaffIdSource,
  resolveQuotedOffers,
  withdrawOffers,
  withdrawalTargets
} from "./attribution.js";
import { applyFieldOverridesToDuty } from "../overrides.js";
import { applyYearInference } from "./yearInference.js";
import { trimContextDuties } from "./context.js";
import { feedbackSignature, isTrustedSignature } from "../learning.js";

function json(value) {
  return JSON.stringify(value ?? null);
}

export async function processSource(sourceId, { ocrRunner = runOcrCached } = {}) {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(sourceId);
  if (!source) throw Object.assign(new Error("source_not_found"), { code: "source_not_found" });
  db.prepare("UPDATE sources SET status = 'processing', updated_at = ? WHERE id = ?").run(nowIso(), sourceId);
  try {
    if (!source.media_path || source.media_status === "unavailable" || source.media_status === "deleted") {
      return processTextOnly(source);
    }
    return await processImageSource(source, ocrRunner);
  } catch (error) {
    db.prepare("UPDATE sources SET status = 'error', updated_at = ? WHERE id = ?").run(nowIso(), sourceId);
    log.error("source_processing_failed", { sourceId, code: error.code || error.name });
    throw error;
  }
}

function monthKeyFromContext(context) {
  if (!context?.year || !context?.month) return null;
  return `${context.year}-${String(context.month).padStart(2, "0")}`;
}

export function evaluateRosterMonth({ source, parsed, requestedMonth }) {
  const reference = new Date(source.occurred_at || Date.now());
  const allowed = allowedRosterMonths(reference);
  const current = allowed[0];
  const next = allowed[1];
  const context = parsed.context || {};
  const contextMonth = monthKeyFromContext(context);
  const detectedMonth = context.detectedMonth || null;
  const detectedYear = context.detectedYear || null;

  if (requestedMonth) {
    if (!allowed.includes(requestedMonth)) {
      return {
        ok: false,
        monthKey: requestedMonth,
        code: requestedMonth < current ? "past_roster_month" : "future_roster_month",
        message: requestedMonth < current
          ? `This roster is for ${rosterMonthLabel(
              requestedMonth
            )}, which is a past month. CrewSouk only manages current and next month rosters.`
          : `This roster is for ${rosterMonthLabel(
              requestedMonth
            )}, which is not the current or next month. CrewSouk only manages current and next month rosters.`
      };
    }
    const [requestedYear, requestedNumber] = requestedMonth.split("-").map(Number);
    if (detectedMonth && detectedMonth !== requestedNumber) {
      return {
        ok: false,
        monthKey: requestedMonth,
        code: "roster_month_mismatch",
        message: `The screenshot shows ${rosterMonthLabel(
          `${detectedYear || requestedYear}-${String(detectedMonth).padStart(2, "0")}`
        )}, but you selected ${rosterMonthLabel(requestedMonth)}. Upload again with the month shown in the image.`
      };
    }
    if (detectedYear && requestedYear && detectedYear !== requestedYear) {
      return {
        ok: false,
        monthKey: requestedMonth,
        code: "roster_month_mismatch",
        message: `The screenshot shows ${detectedYear}, but you selected ${rosterMonthLabel(
          requestedMonth
        )}. Upload again with the month shown in the image.`
      };
    }
    return { ok: true, monthKey: requestedMonth };
  }

  // Infer the month from the calendar days themselves, restricted to the
  // current or next month. This works even when the month header is cropped,
  // and avoids picking a stale year for a next-month roster.
  const counts = new Map();
  for (const duty of parsed.duties || []) {
    const value = String(duty.startDate || "").slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(value)) counts.set(value, (counts.get(value) || 0) + 1);
  }
  let monthKey = null;
  const allowedHit = [...counts.entries()]
    .filter(([value]) => allowed.includes(value))
    .sort((a, b) => b[1] - a[1])[0];
  if (allowedHit) monthKey = allowedHit[0];

  if (!monthKey) {
    const monthNumber = Number(detectedMonth) || Number(context.month) || null;
    if (monthNumber) {
      const currentNumber = Number(String(current || "").slice(5, 7));
      const nextNumber = Number(String(next || "").slice(5, 7));
      if (next && monthNumber === nextNumber) monthKey = next;
      else if (monthNumber === currentNumber) monthKey = current;
    }
  }

  if (!monthKey && counts.size === 1) monthKey = [...counts.keys()][0];
  if (!monthKey && contextMonth) monthKey = contextMonth;

  if (!monthKey) {
    return {
      ok: false,
      monthKey: null,
      code: "roster_month_unconfirmed",
      message:
        "We couldn't read the month from the calendar. Upload the calendar view with the month header visible."
    };
  }
  if (!allowed.includes(monthKey)) {
    if (monthKey < current) {
      return {
        ok: false,
        monthKey,
        code: "past_roster_month",
        message: `This roster looks like ${rosterMonthLabel(
          monthKey
        )}, which is a past month. CrewSouk only manages current and next month rosters.`
      };
    }
    return {
      ok: false,
      monthKey,
      code: "future_roster_month",
      message: `This roster looks like ${rosterMonthLabel(
        monthKey
      )}, which is not the current or next month. CrewSouk only manages current and next month rosters.`
    };
  }
  return { ok: true, monthKey };
}

async function processImageSource(source, ocrRunner) {
  const db = getDb();
  const rosterRequest =
    source.source_kind === "personal"
      ? db.prepare("SELECT requested_month FROM personal_rosters WHERE source_id = ?").get(source.id)
      : null;
  const requestedMonth = rosterRequest?.requested_month || null;
  const forcedMonth = requestedMonth && requestedMonth !== "auto" ? requestedMonth : null;
  const ocrRun = await ocrRunner({
    sourceId: source.id,
    imagePath: source.media_path,
    sha256: source.media_sha256
  });
  const ocrResult = ocrRun.result;
  if (ocrResult.preview_path) {
    source.media_preview_path = ocrResult.preview_path;
    db.prepare("UPDATE sources SET media_preview_path = ?, updated_at = ? WHERE id = ?").run(
      ocrResult.preview_path,
      nowIso(),
      source.id
    );
  }
  db.prepare(
    "UPDATE sources SET media_width = ?, media_height = ?, updated_at = ? WHERE id = ?"
  ).run(ocrResult.width || source.media_width, ocrResult.height || source.media_height, nowIso(), source.id);
  const parsed = parseLayout(ocrResult, {
    referenceDate: config.inferYearFromMessageDate ? source.occurred_at : null,
    extendRestDays: true,
    forcedMonth,
    caption: source.caption
  });
  applyYearInference(parsed, source.occurred_at, { enabled: config.inferYearFromMessageDate });
  if (parsed.layoutType === "calendar") {
    // Resolve flight numbers and local schedule times first so rest days can be
    // attributed to the correct strip by departure time, then set bar ends,
    // then pair rest days last so an attached rest is not trimmed back off.
    enrichPersonalFlightNumbers(parsed.duties);
    attachDutyFlightTimes(parsed.duties);
    await applyCalendarBarEnds(parsed, source, ocrResult.preview_path || null);
    applyBlankStripRestDays(parsed);
    pairFlightsWithRestDays(parsed);
  } else {
    extendDutiesWithRestDays(parsed);
  }
  shiftContextDutiesAfterFlights(parsed);
  applyTripDetailCard(parsed, ocrResult, source.occurred_at);
  attachUlorStandbys(parsed);
  attachUlorRestDays(parsed);
  applyFlightIconTypes(parsed, ocrResult.flight_icons || []);
  if (source.source_kind === "market" && config.trimContextDays) {
    trimContextDuties(parsed, { keepSim: detectCompensation(source.caption).offered });
  }
  if (source.source_kind === "personal" && parsed.layoutType !== "calendar") {
    parsed.warnings = [
      ...(parsed.warnings || []),
      "Private rosters must be uploaded from the calendar view of your roster app. This screenshot is not a calendar view."
    ];
  }
  const timestamp = nowIso();
  const parseInsert = db
    .prepare(
      `INSERT INTO parses
        (source_id, cache_key, parser_version, ocr_version, layout_type, confidence, width, height, result_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      source.id,
      ocrRun.key,
      config.parserVersion,
      ocrResult.ocr_version || config.modelVersion,
      parsed.layoutType,
      parsed.confidence || 0,
      ocrResult.width || null,
      ocrResult.height || null,
      json({ ...parsed, ocrAttempts: ocrResult.attempts, ocrWarnings: ocrResult.warnings, cpuSeconds: ocrResult.cpu_seconds }),
      timestamp
    );
  const parseId = Number(parseInsert.lastInsertRowid);
  if (source.source_kind === "personal") {
    const monthCheck = evaluateRosterMonth({ source, parsed, requestedMonth });
    return persistPersonalRoster(source, parsed, parseId, { monthCheck, requestedMonth });
  }
  return persistMarketSource(source, parsed, parseId, ocrResult);
}

export function countRosterDuties(duties = []) {
  const attachedStandbyDates = new Set();
  for (const duty of duties) {
    const standby = duty.evidence?.standby;
    if (!standby?.startDate) continue;
    const dates = eachIsoDate(standby.startDate, standby.endDate || standby.startDate);
    for (const iso of dates) attachedStandbyDates.add(iso);
  }
  const countedDays = { sim: new Set(), office: new Set(), training: new Set() };
  let count = 0;
  for (const duty of duties) {
    if (duty.category === "flight") {
      count += 1;
      continue;
    }
    if (duty.category === "sby") {
      if (!duty.startDate || duty.startDate !== duty.endDate) continue;
      if (attachedStandbyDates.has(duty.startDate)) continue;
      count += 1;
      continue;
    }
    if (!["sim", "office", "training"].includes(duty.category)) continue;
    for (const iso of eachIsoDate(duty.startDate, duty.endDate || duty.startDate)) {
      if (countedDays[duty.category].has(iso)) continue;
      countedDays[duty.category].add(iso);
      count += 1;
    }
  }
  return count;
}

function persistPersonalRoster(source, parsed, parseId, { monthCheck = null, requestedMonth = null } = {}) {
  const db = getDb();
  const timestamp = nowIso();
  if (parsed.layoutType !== "calendar") {
    const message =
      "Private rosters must be uploaded from the calendar view of your roster app. This screenshot is not a calendar view.";
    db.transaction(() => {
      db.prepare(
        "UPDATE duties SET removed = 1, selected = 0, updated_at = ? WHERE source_id = ?"
      ).run(timestamp, source.id);
      db.prepare(
        `INSERT INTO personal_rosters
          (source_id, user_id, parse_id, status, roster_month, requested_month, image_hidden,
           coverage_notes, created_at, updated_at)
         VALUES (?, ?, ?, 'needs_review', ?, ?, 0, ?, ?, ?)
         ON CONFLICT(source_id) DO UPDATE SET
           parse_id = excluded.parse_id, status = excluded.status,
           roster_month = excluded.roster_month, requested_month = excluded.requested_month,
           image_hidden = 0, coverage_notes = excluded.coverage_notes,
           updated_at = excluded.updated_at`
      ).run(
        source.id,
        source.owner_user_id,
        parseId,
        monthCheck?.monthKey || null,
        requestedMonth || null,
        message,
        timestamp,
        timestamp
      );
      db.prepare("UPDATE sources SET status = 'needs_review', updated_at = ? WHERE id = ?").run(
        timestamp,
        source.id
      );
    })();
    publishEvent("personal_roster_calendar_required", "source", source.id, {
      layout: parsed.layoutType
    });
    log.warn("personal_roster_calendar_required", {
      sourceId: source.id,
      layout: parsed.layoutType
    });
    return {
      sourceId: source.id,
      layout: parsed.layoutType,
      duties: 0,
      dutyCount: 0,
      offers: 0,
      personal: true,
      needsReview: true,
      calendarRejected: true
    };
  }
  if (monthCheck && !monthCheck.ok) {
    db.transaction(() => {
      db.prepare("UPDATE duties SET removed = 1, selected = 0, updated_at = ? WHERE source_id = ?").run(
        timestamp,
        source.id
      );
      db.prepare(
        `INSERT INTO personal_rosters
          (source_id, user_id, parse_id, status, roster_month, requested_month, coverage_notes, created_at, updated_at)
         VALUES (?, ?, ?, 'needs_review', ?, ?, ?, ?, ?)
         ON CONFLICT(source_id) DO UPDATE SET
           parse_id = excluded.parse_id, status = excluded.status,
           roster_month = excluded.roster_month, requested_month = excluded.requested_month,
           coverage_notes = excluded.coverage_notes, updated_at = excluded.updated_at`
      ).run(
        source.id,
        source.owner_user_id,
        parseId,
        monthCheck.monthKey || null,
        requestedMonth || null,
        monthCheck.message,
        timestamp,
        timestamp
      );
      db.prepare("UPDATE sources SET status = 'needs_review', updated_at = ? WHERE id = ?").run(
        timestamp,
        source.id
      );
    })();
    publishEvent("personal_roster_month_rejected", "source", source.id, {
      code: monthCheck.code,
      month: monthCheck.monthKey
    });
    log.warn("personal_roster_month_rejected", {
      sourceId: source.id,
      code: monthCheck.code,
      month: monthCheck.monthKey
    });
    return {
      sourceId: source.id,
      layout: parsed.layoutType,
      duties: 0,
      offers: 0,
      personal: true,
      needsReview: true,
      monthRejected: true
    };
  }
  enrichPersonalFlightNumbers(parsed.duties);
  let count = 0;
  const dutyCount = countRosterDuties(parsed.duties);
  db.transaction(() => {
    for (let index = 0; index < parsed.duties.length; index += 1) {
      upsertDuty({
        source,
        parseId,
        duty: parsed.duties[index],
        stableKey: `d${index}`,
        kind: "roster_duty",
        ownerUserId: source.owner_user_id,
        offerId: null,
        timestamp
      });
      count += 1;
    }
    if (parsed.duties.length) {
      const placeholders = parsed.duties.map(() => "?").join(", ");
      db.prepare(
        `UPDATE duties SET removed = 1, updated_at = ?
         WHERE source_id = ? AND kind = 'roster_duty' AND stable_key NOT IN (${placeholders})`
      ).run(timestamp, source.id, ...parsed.duties.map((_, index) => `d${index}`));
    }
    const dated = parsed.duties.filter((duty) => duty.startDate && duty.endDate);
    const coverageStart = dated.length
      ? dated.reduce((min, duty) => (duty.startDate < min ? duty.startDate : min), dated[0].startDate)
      : null;
    const coverageEnd = dated.length
      ? dated.reduce((max, duty) => (duty.endDate > max ? duty.endDate : max), dated[0].endDate)
      : null;
    const notes = parsed.warnings?.join(" ") || null;
    const rosterMonth = monthCheck?.monthKey || null;
    if (rosterMonth) {
      const older = db
        .prepare(
          `SELECT source_id FROM personal_rosters
           WHERE user_id = ? AND roster_month = ? AND source_id <> ? AND status <> 'deleted'`
        )
        .all(source.owner_user_id, rosterMonth, source.id);
      for (const row of older) {
        db.prepare("UPDATE personal_rosters SET image_hidden = 1, updated_at = ? WHERE source_id = ?").run(
          timestamp,
          row.source_id
        );
        // Only one roster survives per month: replace the older month's duties
        // instead of adding them alongside the new upload. Kept media is pruned
        // by retention; duty history for past months is preserved separately.
        db.prepare(
          "UPDATE duties SET removed = 1, selected = 0, updated_at = ? WHERE source_id = ? AND kind = 'roster_duty'"
        ).run(timestamp, row.source_id);
      }
      // A roster's duties can slide into the neighbouring month (a late trip
      // that lands after midnight, for example). Retire any active roster_duty
      // from another roster whose dates fall inside this month, otherwise the
      // web calendar shows the same month twice. Duties outside this month are
      // never touched, so previous months remain in the user's records.
      const offenders = db
        .prepare(
          `SELECT DISTINCT pr.source_id AS source_id
           FROM personal_rosters pr
           JOIN duties d ON d.source_id = pr.source_id
           WHERE pr.user_id = ? AND pr.source_id <> ? AND pr.status <> 'deleted'
             AND d.kind = 'roster_duty' AND d.removed = 0
             AND substr(d.start_date, 1, 7) = ?`
        )
        .all(source.owner_user_id, source.id, rosterMonth);
      for (const row of offenders) {
        db.prepare(
          `UPDATE duties SET removed = 1, selected = 0, updated_at = ?
           WHERE source_id = ? AND kind = 'roster_duty' AND removed = 0
             AND substr(start_date, 1, 7) = ?`
        ).run(timestamp, row.source_id, rosterMonth);
        const remaining = db
          .prepare(
            "SELECT COUNT(*) AS c FROM duties WHERE source_id = ? AND kind = 'roster_duty' AND removed = 0"
          )
          .get(row.source_id).c;
        if (!remaining) {
          db.prepare(
            "UPDATE personal_rosters SET image_hidden = 1, updated_at = ? WHERE source_id = ?"
          ).run(timestamp, row.source_id);
        }
      }
    }
    db.prepare(
      `INSERT INTO personal_rosters
        (source_id, user_id, parse_id, status, roster_month, requested_month, image_hidden,
         coverage_start, coverage_end, coverage_notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
       ON CONFLICT(source_id) DO UPDATE SET
         parse_id = excluded.parse_id, status = excluded.status,
         roster_month = excluded.roster_month, requested_month = excluded.requested_month,
         image_hidden = 0, coverage_start = excluded.coverage_start,
         coverage_end = excluded.coverage_end, coverage_notes = excluded.coverage_notes,
         updated_at = excluded.updated_at`
    ).run(
      source.id,
      source.owner_user_id,
      parseId,
      parsed.layoutType === "non_roster"
        ? "needs_review"
        : dutyCount
          ? "parsed"
          : "needs_review",
      rosterMonth,
      requestedMonth || null,
      coverageStart,
      coverageEnd,
      notes,
      timestamp,
      timestamp
    );
    db.prepare("UPDATE sources SET status = ?, updated_at = ? WHERE id = ?").run(
      dutyCount ? "parsed" : "needs_review",
      timestamp,
      source.id
    );
  })();
  publishEvent("personal_roster_parsed", "source", source.id, {
    duties: dutyCount,
    layout: parsed.layoutType
  });
  log.info("personal_roster_parsed", {
    sourceId: source.id,
    duties: count,
    dutyCount,
    layout: parsed.layoutType
  });
  return {
    sourceId: source.id,
    layout: parsed.layoutType,
    duties: count,
    dutyCount,
    offers: 0,
    personal: true
  };
}

function persistMarketSource(source, parsed, parseId, ocrResult) {
  const db = getDb();
  const timestamp = nowIso();
  let staffResult = extractStaffIds({
    caption: source.caption,
    tokens: parsed.tokens || [],
    replyText: "",
    senderTag: source.sender_label
  });
  if (!staffResult.selected) {
    const mapped = db
      .prepare("SELECT staff_number FROM sender_staff_ids WHERE sender_key = ?")
      .get(source.sender_key)?.staff_number;
    if (mapped) {
      staffResult = {
        status: "accepted",
        senderMapped: true,
        selected: {
          rawValue: mapped,
          normalizedValue: mapped,
          origin: "overlay",
          origins: ["overlay"],
          confidence: 1,
          bbox: null
        },
        candidates: [
          {
            rawValue: mapped,
            normalizedValue: mapped,
            origin: "overlay",
            origins: ["overlay"],
            confidence: 1,
            bbox: null,
            accepted: true,
            status: "accepted"
          }
        ]
      };
    }
  }
  if (!staffResult.selected && staffResult.status !== "conflicting" && staffResult.status !== "possible_typo") {
    const followup = findFollowupStaffIdSource(db, source);
    if (followup?.staff) {
      staffResult = {
        status: "accepted",
        selected: { ...followup.staff, origin: "followup", origins: ["followup"] },
        candidates: [
          { ...followup.staff, origin: "followup", origins: ["followup"], status: "accepted" }
        ],
        followupSourceId: followup.source.id
      };
      db.prepare("UPDATE sources SET intent = 'staff_followup', updated_at = ? WHERE id = ?").run(
        timestamp,
        followup.source.id
      );
      log.info("followup_staff_id_found", {
        sourceId: source.id,
        followupSourceId: followup.source.id
      });
    }
  }
  if (!staffResult.selected && staffResult.status !== "conflicting" && staffResult.status !== "possible_typo") {
    const previous = findPreviousStaffIdSource(db, source);
    if (previous?.staff) {
      staffResult = {
        status: "accepted",
        selected: { ...previous.staff, origin: "followup", origins: ["previous"] },
        candidates: [
          { ...previous.staff, origin: "followup", origins: ["previous"], status: "accepted" }
        ],
        followupSourceId: previous.source.id,
        adjacent: "previous"
      };
      log.info("previous_staff_id_found", {
        sourceId: source.id,
        previousSourceId: previous.source.id
      });
    }
  }
  const quoted = resolveQuotedOffers(db, source);
  const intentResult = classifyIntent(source.caption, {
    dutyCount: parsed.duties.length,
    hasImage: Boolean(source.media_path),
    implicitSingleCropOffer: config.implicitSingleCropOffer
  });
  const captionText = String(source.caption || "").trim();
  const staffOnlyCaption = !captionText || /^[\s\p{P}\p{S}]*\d{6}[\s\p{P}\p{S}]*$/u.test(captionText);
  const allFlightDuties =
    parsed.duties.length > 0 &&
    parsed.duties.length <= 24 &&
    parsed.duties.every(
      (duty) => duty.category === "flight" && duty.startDate && duty.endDate && !duty.uncertain
    );
  const allAvailable =
    /\ball (?:available|free|up for (?:swap|grabs))\b/i.test(captionText) &&
    !/\?\s*$/.test(captionText);
  if (allAvailable && intentResult.intent !== "withdrawn") {
    intentResult.intent = "offered";
    intentResult.confidence = Math.max(intentResult.confidence, 0.88);
    intentResult.evidence = "all_available_roster";
    intentResult.multiOffer = true;
    intentResult.flightsOnly = true;
    intentResult.maxOffers = 24;
  }
  const mentionedDuties = mentionsSingleDuty(source.caption, parsed.duties);
  const mentionedFlight =
    mentionedDuties.length === 1 &&
    mentionedDuties[0].category === "flight" &&
    mentionedDuties[0].startDate &&
    mentionedDuties[0].endDate &&
    !mentionedDuties[0].uncertain;
  const allowCompensatedSim = detectCompensation(source.caption).offered;
  const contextCategories = new Set(["off", "training", "sby", "office"]);
  if (!allowCompensatedSim) contextCategories.add("sim");
  const nonContextDuties = parsed.duties.filter(
    (duty) => !contextCategories.has(duty.category)
  );
  // Confident flights drive the multi-offer decision. An unlabeled non-flight
  // row must not block offering the flights that were clearly identified.
  const flightDuties = nonContextDuties.filter((duty) => duty.category === "flight");
  const confidentFlights = flightDuties.filter(
    (duty) =>
      duty.startDate &&
      duty.endDate &&
      !duty.uncertain &&
      (duty.confidence || 0) >= 0.7
  );
  // Parse whole-calendar / multi-flight posts without making the admin pick
  // duties one by one: every flight becomes an offer (confident ones publish,
  // edge cases drop into review on their own).
  const highConfidenceFlights = flightDuties.length > 1 && confidentFlights.length >= 1;
  if (
    config.implicitMultiDutyOffer &&
    !intentResult.multiOffer &&
    highConfidenceFlights &&
    intentResult.intent !== "withdrawn" &&
    intentResult.intent !== "discussion"
  ) {
    if (intentResult.intent !== "offered") {
      intentResult.intent = "offered";
      intentResult.confidence = Math.max(intentResult.confidence, 0.72);
    } else {
      intentResult.confidence = Math.max(intentResult.confidence, 0.8);
    }
    intentResult.evidence = intentResult.evidence || "multi_flight_roster_offer";
    intentResult.multiOffer = true;
    intentResult.flightsOnly = true;
    intentResult.maxOffers = 24;
  }
  if (
    config.implicitStaffAlbumOffer && !staffResult.senderMapped &&
    !intentResult.multiOffer &&
    intentResult.intent === "unclear" &&
    staffResult.selected &&
    mentionedFlight
  ) {
    intentResult.intent = "offered";
    intentResult.confidence = Math.max(intentResult.confidence, 0.7);
    intentResult.evidence = "staff_id_named_flight";
  }
  if (
    config.implicitSingleDutyPostOffer &&
    intentResult.intent === "unclear" &&
    parsed.duties.length === 1 &&
    captionText
  ) {
    intentResult.intent = "offered";
    intentResult.confidence = Math.max(intentResult.confidence, 0.6);
    intentResult.evidence = "group_convention_single_duty";
  }
  if (
    config.implicitStaffAlbumOffer && !staffResult.senderMapped &&
    intentResult.intent === "unclear" &&
    staffResult.selected &&
    staffOnlyCaption &&
    allFlightDuties
  ) {
    intentResult.intent = "offered";
    intentResult.confidence = Math.max(intentResult.confidence, 0.62);
    intentResult.evidence = "staff_id_media_offer";
    intentResult.multiOffer = parsed.duties.length > 1;
  }
  if (
    config.implicitStaffAlbumOffer && !staffResult.senderMapped &&
    intentResult.intent === "offered" &&
    staffResult.selected &&
    allFlightDuties
  ) {
    intentResult.multiOffer = parsed.duties.length > 1;
  }
  if (intentResult.intent === "withdrawn") {
    const target = withdrawalTargets(db, source);
    const withdrawn = target.confident
      ? withdrawOffers(db, target.offers, {
          sourceId: source.id,
          reason: target.reason
        })
      : [];
    const status = target.confident ? "parsed" : "needs_review";
    db.prepare("UPDATE sources SET intent = 'withdrawn', status = ?, updated_at = ? WHERE id = ?").run(
      status,
      timestamp,
      source.id
    );
    if (!withdrawn.length) {
      publishEvent("withdrawal_needs_review", "source", source.id, { reason: target.reason });
    }
    return {
      sourceId: source.id,
      layout: parsed.layoutType,
      duties: parsed.duties.length,
      offers: 0,
      withdrawn,
      needsReview: !target.confident
    };
  }
  const wantedContext = { ...(parsed.context || {}) };
  if (config.inferYearFromMessageDate && (!wantedContext.year || !wantedContext.month)) {
    const reference = new Date(source.occurred_at);
    if (Number.isFinite(reference.getTime())) {
      if (!wantedContext.year) wantedContext.year = reference.getUTCFullYear();
      if (!wantedContext.month) wantedContext.month = reference.getUTCMonth() + 1;
    }
  }
  const wanted = extractWantedDetails(source.caption, { context: wantedContext });
  const compensation = detectCompensation(source.caption);
  wanted.compensation = compensation.offered;
  if (compensation.offered) {
    wanted.conditions = [wanted.conditions, "Compensation offered"]
      .filter(Boolean)
      .join("; ");
  }
  const calendarStripOffer = Boolean(parsed.evidence?.calendarStrip) && parsed.duties.length > 0;
  if (
    calendarStripOffer &&
    intentResult.intent !== "withdrawn" &&
    intentResult.intent !== "discussion"
  ) {
    const priorIntent = intentResult.intent;
    intentResult.intent = "offered";
    intentResult.confidence = Math.max(intentResult.confidence, 0.7);
    intentResult.evidence =
      priorIntent === "wanted"
        ? "roster_strip_offer_with_request"
        : "roster_strip_offer";
    intentResult.multiOffer = parsed.duties.length > 1;
  }
  if (intentResult.intent === "wanted") {
    const hasWantedDetails = Boolean(wanted.dates.length || wanted.routes.length || wanted.text);
    const offerId = createWantedRecord({
      source,
      parseId,
      wanted,
      timestamp
    });
    db.prepare("UPDATE sources SET intent = 'wanted', status = ?, updated_at = ? WHERE id = ?").run(
      hasWantedDetails ? "parsed" : "needs_review",
      timestamp,
      source.id
    );
    attachStaffCandidates(db, { source, staffResult, offerIds: [offerId] });
    publishEvent("wanted_recorded", "offer", offerId, {
      dates: wanted.dates.length,
      routes: wanted.routes.length,
      needsReview: !hasWantedDetails
    });
    return {
      sourceId: source.id,
      layout: parsed.layoutType,
      duties: parsed.duties.length,
      offers: 1,
      needsReview: !hasWantedDetails,
      wanted: true
    };
  }

  if (parsed.layoutType === "non_roster" || parsed.layoutType === "uncertain") {
    db.prepare("UPDATE sources SET intent = ?, status = 'needs_review', updated_at = ? WHERE id = ?").run(
      intentResult.intent,
      timestamp,
      source.id
    );
    attachStaffCandidates(db, { source, staffResult, offerIds: [] });
    publishEvent("source_needs_review", "source", source.id, {
      reason: parsed.layoutType
    });
    return {
      sourceId: source.id,
      layout: parsed.layoutType,
      duties: parsed.duties.length,
      offers: 0,
      needsReview: true
    };
  }

  parsed.duties.forEach((duty, index) => {
    upsertDuty({
      source,
      parseId,
      duty,
      stableKey: `d${index}`,
      kind: "offer_duty",
      ownerUserId: null,
      offerId: null,
      timestamp
    });
  });
  const selected = chooseOfferDuties(source.caption, parsed, intentResult);
  if (
    config.learnFromReviews &&
    intentResult.intent === "unclear" &&
    selected.length === 1
  ) {
    const signature = feedbackSignature({
      layout: parsed.layoutType,
      duty: selected[0],
      caption: source.caption
    });
    if (isTrustedSignature(db, signature)) {
      intentResult.intent = "offered";
      intentResult.confidence = Math.max(intentResult.confidence, 0.7);
      intentResult.evidence = "learned_from_approved_similar";
    }
  }
  const result = createOfferCandidates({
    source,
    parsed,
    parseId,
    intentResult,
    wanted,
    selected,
    staffResult,
    quoted,
    timestamp,
    ocrResult
  });
  const needsReview = result.allPast
    ? false
    : result.needsReview || result.created.length === 0;
  const sourceStatus = needsReview ? "needs_review" : "parsed";
  db.prepare("UPDATE sources SET intent = ?, status = ?, updated_at = ? WHERE id = ?").run(
    intentResult.intent,
    sourceStatus,
    timestamp,
    source.id
  );
  if (sourceStatus === "needs_review" && !result.offersCreatedForReview) {
    publishEvent("source_needs_review", "source", source.id, {
      reason: result.reviewReason || "no_confident_offer"
    });
  }
  return {
    sourceId: source.id,
    layout: parsed.layoutType,
    duties: parsed.duties.length,
    offers: result.created.length,
    needsReview
  };
}

function isConfidentFlightDuty(duty) {
  return (
    duty.category === "flight" &&
    Boolean(duty.startDate) &&
    Boolean(duty.endDate) &&
    !duty.uncertain &&
    (duty.confidence || 0) >= 0.7 &&
    Boolean(duty.dutyCode || duty.route)
  );
}

export function chooseOfferDuties(caption, parsed, intentResult) {
  const duties = parsed.duties || [];
  if (!duties.length) return [];
  const withIndex = duties
    .map((duty, index) => ({ ...duty, sourceIndex: index }))
    .filter((duty) => !duty.evidence?.baseReturnOnly);
  if (intentResult.flightsOnly) {
    const flights = withIndex.filter((duty) => duty.category === "flight");
    const maxOffers = intentResult.maxOffers || 24;
    return flights.slice(0, maxOffers).map((duty) => ({
      ...duty,
      needsAlternativeSelection: false
    }));
  }
  const mentioned = mentionsSingleDuty(caption, withIndex);
  if (mentioned.length === 1) return mentioned;
  const allowCompensatedSim = detectCompensation(caption).offered;
  const contextOnly = (category) =>
    category === "off" ||
    category === "training" ||
    (category === "sim" && !allowCompensatedSim) ||
    category === "sby" ||
    category === "office";
  const nonContext = withIndex.filter((duty) => !contextOnly(duty.category));
  if (nonContext.length === 1) return nonContext;
  if (withIndex.length === 1) return withIndex;
  if (
    intentResult.intent === "offered" &&
    nonContext.length > 0 &&
    (nonContext.length <= (intentResult.multiOffer ? 4 : 3) ||
      nonContext.some(isConfidentFlightDuty))
  ) {
    const cap = intentResult.multiOffer ? intentResult.maxOffers || 24 : 12;
    return nonContext.slice(0, cap).map((duty) => ({
      ...duty,
      needsAlternativeSelection:
        !intentResult.multiOffer &&
        duty.category === "flight" &&
        !isConfidentFlightDuty(duty)
    }));
  }
  return [];
}

function createWantedRecord({ source, parseId, wanted, timestamp }) {
  const db = getDb();
  const offerId = Number(
    db
      .prepare(
        `INSERT INTO offers
          (source_id, owner_user_id, parse_id, duty_id, offer_group_id, sender_key, sender_label,
           intent, status, attribution_status, attribution_evidence_json,
           offered_dates_json, wanted_dates_json, wanted_routes_json, wanted_types_json, wanted_text,
           conditions_text, compensation_flag, confidence, auto_publish_blocked_reason, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, ?, ?, 'wanted', 'needs_review', 'provisional', '{}',
           '[]', ?, ?, ?, ?, ?, ?, 0.35, 'wanted_posts_are_not_offers', ?, ?, ?)`
      )
      .run(
        source.id,
        source.owner_user_id,
        parseId,
        source.sender_key,
        source.sender_label,
        json(wanted.dates),
        json(wanted.routes),
        json(wanted.types || []),
        wanted.text,
        wanted.conditions,
        wanted.compensation ? 1 : 0,
        offerExpiryIso(),
        timestamp,
        timestamp
      ).lastInsertRowid
  );
  linkOfferSource(db, offerId, source.id, "original", timestamp);
  return offerId;
}

function createOfferCandidates({
  source,
  parsed,
  parseId,
  intentResult,
  wanted,
  selected,
  staffResult,
  quoted,
  timestamp,
  ocrResult
}) {
  const db = getDb();
  const created = [];
  const reasons = [];
  const todayKey = dubaiDateKey();
  let pastSkipped = 0;
  let needsReview = false;
  let offersCreatedForReview = false;
  let reviewReason = null;
  const impliedDisabled =
    !String(source.caption || "").trim() &&
    !config.implicitSingleCropOffer &&
    selected.length === 1;
  if (impliedDisabled) {
    reasons.push("captionless_single_crop_requires_review");
    needsReview = true;
  }
  if (!selected.length) {
    const contextOnly = new Set(["off", "training", "sim", "sby", "office"]);
    const hasOfferable = (parsed.duties || []).some((duty) => {
      if (contextOnly.has(duty.category)) return false;
      if (duty.evidence?.baseReturnOnly) return false;
      const start = String(duty.startDate || "");
      if (/^\d{4}-\d{2}-\d{2}$/.test(start) && start < todayKey) return false;
      return true;
    });
    if (!hasOfferable) {
      return {
        created,
        needsReview: false,
        offersCreatedForReview: false,
        reviewReason: null,
        allPast: true
      };
    }
    needsReview = true;
    reviewReason = parsed.layoutType === "calendar" ? "calendar_selection_required" : "no_selected_duty";
    return { created, needsReview: true, offersCreatedForReview, reviewReason };
  }
  const alternatives = selected.some((duty) => {
    if (!duty.needsAlternativeSelection) return false;
    const start = String(duty.startDate || "");
    return !(/^\d{4}-\d{2}-\d{2}$/.test(start) && start < todayKey);
  });
  const groupId = crypto.randomUUID();
  if (alternatives) {
    needsReview = true;
    reviewReason = "multiple_alternative_duties_need_selection";
  }
  db.prepare(
    "INSERT INTO offer_groups (id, source_id, intent, created_at) VALUES (?, ?, ?, ?)"
  ).run(groupId, source.id, intentResult.intent, timestamp);
  if (staffResult.status === "conflicting") {
    reasons.push("conflicting_staff_ids");
    needsReview = true;
  }
  if (staffResult.status === "possible_typo") {
    reasons.push("possible_staff_number_typo");
    needsReview = true;
  }
  for (let index = 0; index < selected.length; index += 1) {
    const duty = { ...selected[index], conditionsText: wanted.conditions };
    const dutyStart = String(duty.startDate || "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(dutyStart) && dutyStart < todayKey) {
      pastSkipped += 1;
      continue;
    }
    const dutyReasons = [...(duty.uncertainReasons || [])];
    if (!duty.startDate || !duty.endDate) dutyReasons.push("confirmed_date_range_missing");
    if (duty.uncertain) dutyReasons.push("uncertain_extraction");
    if (duty.category === "unknown") dutyReasons.push("unknown_duty");
    if (
      duty.category === "off" ||
      duty.category === "training" ||
      (duty.category === "sim" && !wanted.compensation)
    ) {
      dutyReasons.push("context_duty");
    }
    if (intentResult.intent === "unclear") dutyReasons.push("offer_intent_unclear");
    if (intentResult.intent === "discussion") dutyReasons.push("discussion_not_offer");
    if (staffResult.status === "possible_typo") dutyReasons.push("possible_staff_number_typo");
    if (duty.category === "flight" && !duty.dutyCode && !duty.route) {
      dutyReasons.push("flight_details_missing");
    }
    if (source.revoked) dutyReasons.push("source_revoked");
    if (source.adapter === "manual") dutyReasons.push("manual_operator_upload_attribution_unverified");
    if (impliedDisabled) dutyReasons.push("captionless_single_crop_requires_review");
    // When a post is ambiguous between alternative duties, hold every duty for
    // selection so none of them can go live while its sibling is still in review.
    if (alternatives) dutyReasons.push("alternative_duty_needs_selection");
    const attributionStatus =
      staffResult.status === "conflicting"
        ? "conflicting"
        : staffResult.status === "possible_typo" || source.adapter === "manual"
          ? "provisional"
          : "confirmed";
    let status = "needs_review";
    if (
      !alternatives &&
      intentResult.intent === "offered" &&
      attributionStatus === "confirmed" &&
      duty.startDate &&
      duty.endDate &&
      duty.category !== "unknown" &&
      duty.category !== "off" &&
      duty.category !== "training" &&
      (duty.category !== "sim" || wanted.compensation) &&
      !duty.uncertain &&
      !dutyReasons.length
    ) {
      status = config.autoPublish ? "active" : "pending";
    }
    const dedupe = decideDuplicate(db, {
      source,
      duty,
      staffResult,
      quotedOffers: quoted.offers
    });
    if (dedupe.action === "merge") {
      linkOfferSource(db, dedupe.offer.id, source.id, dedupe.relation || "repost", timestamp);
      db.prepare("UPDATE offers SET updated_at = ? WHERE id = ?").run(timestamp, dedupe.offer.id);
      if (dedupe.adoptDates && dedupe.offer.duty_id) {
        db.prepare(
          `UPDATE duties
             SET start_date = ?, end_date = ?, date_precision = ?, year_inferred = ?,
                 weekday = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          duty.startDate,
          duty.endDate || duty.startDate,
          duty.datePrecision || "full",
          duty.yearInferred ? 1 : 0,
          duty.weekday || null,
          timestamp,
          dedupe.offer.duty_id
        );
        db.prepare("UPDATE offers SET offered_dates_json = ? WHERE id = ?").run(
          json(offeredDates(duty)),
          dedupe.offer.id
        );
      }
      if (staffResult.selected) {
        attachStaffCandidates(db, {
          source,
          staffResult,
          offerIds: [dedupe.offer.id]
        });
      }
      if (intentResult.intent === "offered" && dedupe.offer.intent !== "offered") {
        const canAuto =
          config.autoPublish && duty.startDate && duty.endDate && duty.category === "flight";
        db.prepare(
          "UPDATE offers SET intent = 'offered', status = ?, auto_publish_blocked_reason = ?, updated_at = ? WHERE id = ?"
        ).run(
          canAuto ? "active" : "pending",
          canAuto ? null : "automatic_publishing_disabled",
          timestamp,
          dedupe.offer.id
        );
        db.prepare(
          `UPDATE sources SET status = 'parsed', updated_at = ?
           WHERE id = ? AND status = 'needs_review'
             AND NOT EXISTS (
               SELECT 1 FROM offers o WHERE o.source_id = sources.id
                 AND o.status IN ('pending', 'needs_review')
                 AND (o.intent = 'offered' OR (o.intent = 'unclear' AND o.duty_id IS NOT NULL))
             )`
        ).run(timestamp, dedupe.offer.source_id);
      }
      const promoted = intentResult.intent === "offered" && dedupe.offer.intent !== "offered";
      if (!promoted && dedupe.offer.status === "needs_review") {
        needsReview = true;
        reviewReason = reviewReason || "duplicate_offer_needs_review";
      }
      created.push({ offerId: dedupe.offer.id, merged: true });
      publishEvent("offer_repost_merged", "offer", dedupe.offer.id, {
        sourceId: source.id,
        relation: dedupe.relation
      });
      continue;
    }
    if (status === "needs_review") {
      needsReview = true;
      offersCreatedForReview = true;
      reviewReason = dutyReasons[0] || reviewReason;
    }
    if (dedupe.action === "review") {
      status = "needs_review";
      needsReview = true;
      offersCreatedForReview = true;
      dutyReasons.push(dedupe.reason || "possible_duplicate_conflict");
      reviewReason = dedupe.reason || reviewReason;
    }
    const offerInsert = db
      .prepare(
        `INSERT INTO offers
          (source_id, owner_user_id, parse_id, duty_id, offer_group_id, sender_key, sender_label,
           intent, status, attribution_status, attribution_evidence_json,
           offered_dates_json, wanted_dates_json, wanted_routes_json, wanted_types_json, wanted_text,
           conditions_text, compensation_flag, confidence, auto_publish_blocked_reason,
           revision_of_offer_id, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        source.id,
        source.owner_user_id,
        parseId,
        groupId,
        source.sender_key,
        source.sender_label,
        intentResult.intent,
        status,
        attributionStatus,
        json({
          intent: intentResult,
          staffStatus: staffResult.status,
          staffOrigin: staffResult.selected?.origin || null,
          staffAdjacent: staffResult.adjacent || null,
          followupSourceId: staffResult.followupSourceId || null,
          quotedOffers: quoted.offers.map((offer) => offer.id),
          manualOperator: source.adapter === "manual"
        }),
        json(offeredDates(duty)),
        json(wanted.dates),
        json(wanted.routes),
        json(wanted.types || []),
        wanted.text,
        wanted.conditions,
        wanted.compensation ? 1 : 0,
        duty.confidence,
        dutyReasons.join("; ") || (status === "pending" ? "automatic_publishing_disabled" : null),
        dedupe.action === "revision" ? dedupe.offer.id : null,
        offerExpiryIso(),
        timestamp,
        timestamp
      );
    const offerId = Number(offerInsert.lastInsertRowid);
    const dutyId = upsertDuty({
      source,
      parseId,
      duty,
      stableKey: `d${duty.sourceIndex ?? index}`,
      kind: "offer_duty",
      ownerUserId: null,
      offerId,
      timestamp
    });
    db.prepare("UPDATE offers SET duty_id = ? WHERE id = ?").run(dutyId, offerId);
    linkOfferSource(db, offerId, source.id, "original", timestamp);
    created.push({ offerId, dutyId });
    if (staffResult.selected) {
      attachStaffCandidates(db, { source, staffResult, offerIds: [offerId] });
    }
    publishEvent("offer_created", "offer", offerId, {
      status,
      intent: intentResult.intent,
      layout: parsed.layoutType,
      sourceId: source.id
    });
  }
  if (staffResult.status === "conflicting") {
    attachStaffCandidates(db, { source, staffResult, offerIds: [] });
  }
  void ocrResult;
  if (!created.length && pastSkipped > 0) {
    return {
      created,
      needsReview: false,
      offersCreatedForReview: false,
      reviewReason: null,
      allPast: true
    };
  }
  return { created, needsReview, offersCreatedForReview, reviewReason };
}

function offerExpiryIso() {
  return new Date(Date.now() + config.offerExpiryDays * 86_400_000).toISOString();
}

function offeredDates(duty) {
  return [
    {
      start: duty.startDate,
      end: duty.endDate || duty.startDate,
      startIso: duty.startDate,
      endIso: duty.endDate || duty.startDate,
      precision: duty.datePrecision || (duty.startDate ? "full" : "none"),
      parts: duty.dateParts || null,
      yearInferred: Boolean(duty.yearInferred),
      weekday: duty.weekday || null
    }
  ];
}

function enrichPersonalFlightNumbers(duties = []) {
  const db = getDb();
  const routeIndex = loadRouteIndex(db);
  for (const duty of duties) {
    if (duty.category !== "flight") continue;
    const codes = Array.isArray(duty.routeCodes) ? duty.routeCodes : [];
    if (!codes.length) continue;
    if (duty.dutyCode) {
      duty.flightNumber = duty.dutyCode;
      continue;
    }
    const flightDate = flightDateForDuty({
      startDate: duty.startDate,
      endDate: duty.endDate,
      evidence: duty.evidence
    });
    const inferred = findFlightCandidates(db, {
      routeCodes: codes,
      startDate: flightDate,
      tripNumber: "",
      routeIndex,
      lean: true
    });
    const candidates = (inferred.candidates || []).filter((candidate) => candidate.flightNumber);
    if (candidates.length === 1) {
      duty.dutyCode = String(candidates[0].flightNumber);
      duty.flightNumber = duty.dutyCode;
    }
  }
}

function clockMinutes(value) {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

// Attach local scheduled times so rest days can be attributed by departure
// time. Falls back to nothing when the flight has no resolvable schedule.
function attachDutyFlightTimes(duties = []) {
  const db = getDb();
  for (const duty of duties) {
    if (duty.category !== "flight") continue;
    const number = String(duty.flightNumber || duty.dutyCode || "").trim();
    if (!number) continue;
    const arrIata =
      Array.isArray(duty.routeCodes) && duty.routeCodes.length
        ? duty.routeCodes[duty.routeCodes.length - 1]
        : null;
    const numbers = /^[58]9\d{2,4}$/.test(number)
      ? [number.slice(2), number]
      : [number];
    if (!/^[58]9\d{2,4}$/.test(number)) {
      if (/^[58]\d{3,4}$/.test(number)) numbers.push(number.slice(1));
      if (/^[58]\d{4}$/.test(number)) numbers.push(number.slice(2));
    }
    const flightDate = flightDateForDuty({
      startDate: duty.startDate,
      endDate: duty.endDate,
      evidence: duty.evidence
    });
    let times = null;
    for (const candidate of numbers) {
      times = flightTimesForDuty(db, {
        flightNumber: candidate,
        startDate: flightDate,
        arrIata
      });
      if (times) break;
    }
    if (!times) continue;
    const dep = clockMinutes(times.depTime);
    if (dep == null) continue;
    const arr = clockMinutes(times.arrTime);
    duty.departureLocal = times.depTime;
    duty.departureMinutes = dep;
    duty.departsBetweenMidnightAnd8 = dep >= 0 && dep < 8 * 60;
    if (arr != null) {
      duty.arrivalLocal = times.arrTime;
      duty.arrivalMinutes = arr;
      duty.landsAfterMidnight = arr < dep;
    }
    duty.evidence = {
      ...(duty.evidence || {}),
      flightTimes: { departure: times.depTime, arrival: times.arrTime }
    };
  }
}

function upsertDuty({ source, parseId, duty, stableKey, kind, ownerUserId, offerId, timestamp }) {
  const db = getDb();
  // Every flying duty starts as willing to exchange. SIM, SBY, leave, and
  // other context rows start unselected. Re-uploads re-select flights so the
  // default always applies; non-flight choices are kept.
  const defaultSelected = kind === "roster_duty" && duty.category === "flight" ? 1 : 0;
  const insert = db
    .prepare(
      `INSERT INTO duties
        (source_id, parse_id, offer_id, owner_user_id, group_key, stable_key, kind,
         category, duty_code, flight_number, route, route_codes_json, start_date, end_date,
         date_precision, year_inferred, weekday, times_json, confidence, uncertain,
         bbox_json, evidence_json, selected, removed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(source_id, stable_key) DO UPDATE SET
         parse_id = excluded.parse_id, offer_id = excluded.offer_id,
         category = excluded.category,
         duty_code = CASE
           WHEN excluded.kind = 'roster_duty' AND duties.augmenting = 1 THEN duties.duty_code
           WHEN excluded.kind = 'roster_duty' AND excluded.duty_code IS NULL THEN duties.duty_code
           ELSE excluded.duty_code
         END,
         flight_number = COALESCE(excluded.flight_number, duties.flight_number),
         route = excluded.route, route_codes_json = excluded.route_codes_json,
         start_date = excluded.start_date, end_date = excluded.end_date,
         date_precision = excluded.date_precision, year_inferred = excluded.year_inferred,
         weekday = excluded.weekday, times_json = excluded.times_json,
         confidence = excluded.confidence, uncertain = excluded.uncertain,
         bbox_json = excluded.bbox_json, evidence_json = excluded.evidence_json,
         selected = CASE
           WHEN excluded.kind = 'roster_duty' AND excluded.category = 'flight' THEN 1
           ELSE duties.selected
         END,
         removed = 0, updated_at = excluded.updated_at`
    )
    .run(
      source.id,
      parseId,
      offerId,
      ownerUserId || null,
      source.group_key,
      stableKey,
      kind,
      duty.category || "unknown",
      duty.dutyCode || null,
      duty.flightNumber || null,
      duty.route || null,
      json(duty.routeCodes || []),
      duty.startDate || null,
      duty.endDate || duty.startDate || null,
      duty.datePrecision || (duty.startDate ? "full" : "none"),
      duty.yearInferred ? 1 : 0,
      duty.weekday || null,
      json(duty.times || []),
      duty.confidence || 0,
      duty.uncertain ? 1 : 0,
      json(duty.bbox || null),
      json({
        rawText: duty.evidence?.rawText || null,
        dateParts: duty.dateParts || null,
        uncertainReasons: duty.uncertainReasons || [],
        evidence: duty.evidence || null
      }),
      defaultSelected,
      timestamp,
      timestamp
    );
  let dutyId;
  const existing = db
    .prepare("SELECT id FROM duties WHERE source_id = ? AND stable_key = ?")
    .get(source.id, stableKey);
  dutyId = existing ? existing.id : Number(insert.lastInsertRowid);
  applyFieldOverridesToDuty(dutyId);
  return dutyId;
}

function processTextOnly(source) {
  const db = getDb();
  const timestamp = nowIso();
  if (source.media_status === "unavailable") {
    db.prepare("UPDATE sources SET status = 'needs_review', updated_at = ? WHERE id = ?").run(
      timestamp,
      source.id
    );
    publishEvent("source_media_unavailable", "source", source.id, {});
    log.warn("source_media_unavailable", { sourceId: source.id });
    return {
      sourceId: source.id,
      layout: "image_unavailable",
      duties: 0,
      offers: 0,
      needsReview: true,
      mediaUnavailable: true
    };
  }
  const staffResult = extractStaffIds({ caption: source.caption, tokens: [], followupText: "" });
  const intentResult = classifyIntent(source.caption, { dutyCount: 0, hasImage: false });
  if (intentResult.intent === "withdrawn") {
    const target = withdrawalTargets(db, source);
    const withdrawn = target.confident
      ? withdrawOffers(db, target.offers, { sourceId: source.id, reason: target.reason })
      : [];
    db.prepare("UPDATE sources SET intent = 'withdrawn', status = ?, updated_at = ? WHERE id = ?").run(
      target.confident ? "parsed" : "needs_review",
      timestamp,
      source.id
    );
    return {
      sourceId: source.id,
      layout: "text",
      duties: 0,
      offers: 0,
      withdrawn,
      needsReview: !target.confident
    };
  }
  if (staffResult.selected || staffResult.status === "conflicting") {
    const correlation = correlateLateStaffId(db, source, staffResult);
    if (correlation.status === "matched" || correlation.status === "quoted") {
      const offerIds = correlation.offers.map((offer) => offer.id);
      attachStaffCandidates(db, { source, staffResult, offerIds });
      db.prepare(
        "UPDATE sources SET intent = 'staff_followup', status = 'parsed', updated_at = ? WHERE id = ?"
      ).run(timestamp, source.id);
      publishEvent("late_staff_id_attached", "source", source.id, {
        offerIds,
        reason: correlation.reason
      });
      return {
        sourceId: source.id,
        layout: "text",
        duties: 0,
        offers: 0,
        staffAttached: offerIds,
        needsReview: false
      };
    }
    if (staffResult.status === "conflicting" || correlation.status === "ambiguous") {
      attachStaffCandidates(db, { source, staffResult, offerIds: [] });
      db.prepare("UPDATE sources SET status = 'needs_review', updated_at = ? WHERE id = ?").run(
        timestamp,
        source.id
      );
      publishEvent("staff_id_needs_review", "source", source.id, {
        reason: staffResult.status === "conflicting" ? "conflicting_values" : correlation.reason
      });
      return {
        sourceId: source.id,
        layout: "text",
        duties: 0,
        offers: 0,
        needsReview: true
      };
    }
  }
  db.prepare("UPDATE sources SET intent = ?, status = 'parsed', updated_at = ? WHERE id = ?").run(
    intentResult.intent,
    timestamp,
    source.id
  );
  publishEvent("text_source_processed", "source", source.id, { intent: intentResult.intent });
  return {
    sourceId: source.id,
    layout: "text",
    duties: 0,
    offers: 0,
    needsReview: false
  };
}
