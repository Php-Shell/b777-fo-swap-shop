import { createHash } from "node:crypto";

import {
  routeTouchesEast,
  routeTouchesEurope,
  routeTouchesUnitedStates
} from "./continents.js";
import { freezeStatus } from "./freeze.js";
import { isFreighterDuty } from "./freighters.js";
import { classifyTripKind, loadRouteIndex } from "./airlabs.js";
import { minimumVisibleDutyDate } from "./marketTime.js";
import { maskStaffId } from "./pipeline/staffIds.js";
import { fullRouteCodes } from "./pipeline/routes.js";
import { dedupeMarketRows } from "./pipeline/marketDedupe.js";
import { evaluateReciprocal } from "./pipeline/matching.js";
import { currentRosterMonth } from "./rosterMonth.js";

const MAX_MY_DUTIES = 8;
const MAX_RESULTS = 12;
const MAX_PENDING = 8;
const ROUTE = /^[A-Z]{3}$/;

function safeJson(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function toIso(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
  }
  if (typeof value === "object") {
    if (value.iso) return toIso(value.iso);
    if (value.year && value.month && value.day) {
      return `${value.year}-${pad(value.month)}-${pad(value.day)}`;
    }
  }
  return null;
}

function isoParts(iso) {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function monthBounds(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ""))) return null;
  const start = `${month}-01`;
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);
  return { start, end };
}

function wantedDateRanges(row) {
  const entries = safeJson(row?.wanted_dates_json, []);
  const out = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const start = toIso(entry?.start) || toIso(entry?.startDate) || toIso(entry);
    const end = toIso(entry?.end) || toIso(entry?.endDate) || start;
    if (start) out.push({ start, end: end || start });
  }
  return out;
}

function hasWantedRequest(row) {
  return Boolean(
    String(row?.wanted_text || "").trim() ||
      safeJson(row?.wanted_dates_json, []).length ||
      safeJson(row?.wanted_routes_json, []).length ||
      safeJson(row?.wanted_types_json, []).length
  );
}

function isOpenText(value) {
  return /\b(anything|whatever|any duty|any trip|any offer|open to anything|flexible|no preference)\b/i.test(
    String(value || "")
  );
}

function parseGoal(input = {}) {
  const routes = [
    ...new Set(
      (Array.isArray(input.routes) ? input.routes : [])
        .map((route) => String(route || "").trim().toUpperCase())
        .filter((route) => ROUTE.test(route))
    )
  ];
  const types = [
    ...new Set(
      (Array.isArray(input.types) ? input.types : [])
        .map((type) => String(type || "").trim().toUpperCase())
        .filter((type) => ["EUROPE", "FREIGHTER", "UNITED_STATES", "EAST"].includes(type))
    )
  ];
  const dates = (Array.isArray(input.dates) ? input.dates : [])
    .map((range) => {
      const start = toIso(range?.start) || toIso(range?.startDate);
      const end = toIso(range?.end) || toIso(range?.endDate) || start;
      return start ? { start, end: end || start } : null;
    })
    .filter(Boolean);
  const text = String(input.text || "").trim().slice(0, 240);
  const open = Boolean(input.open) || (!routes.length && !types.length && !text);
  return { open, routes, types, text, dates, mode: "nearby" };
}

function goalLabel(goal) {
  const modeLabel = goal.mode === "same" ? "same dates" : "nearby dates";
  if (goal.open) {
    return `Open to anything · ${goal.dates.length ? `${goal.dates[0].start} → ${goal.dates[0].end}` : modeLabel}`;
  }
  const parts = [...goal.routes];
  if (goal.types.includes("EUROPE")) parts.push("Europe");
  if (goal.types.includes("FREIGHTER")) parts.push("Freighter");
  if (goal.types.includes("UNITED_STATES")) parts.push("United States");
  if (goal.types.includes("EAST")) parts.push("East (Asia + Oceania)");
  if (goal.text) parts.push(goal.text.slice(0, 80));
  if (goal.dates.length) parts.push(rangeLabel(goal.dates[0].start, goal.dates[0].end));
  return `${parts.join(" / ") || "Any duty"} · ${modeLabel}`;
}

function goalRowFor(goal, duty) {
  // Blank wanted dates must not be turned into an implicit "must fall inside my
  // outgoing dates" request: the selected date mode alone governs blank dates.
  const wantedDates = goal.dates
    .map((range) => {
      const start = isoParts(range.start);
      const end = isoParts(range.end);
      return start && end ? { startDate: start, endDate: end } : null;
    })
    .filter(Boolean);
  const text = goal.open
    ? "open to anything"
    : [goal.types.map((type) => type.toLowerCase()).join(" "), goal.text]
        .filter(Boolean)
        .join(" ")
        .trim();
  return {
    wanted_dates_json: JSON.stringify(wantedDates),
    wanted_routes_json: JSON.stringify(goal.open ? [] : goal.routes),
    wanted_types_json: "[]",
    wanted_text: text,
    start_date: duty.startDate,
    end_date: duty.endDate,
    route: duty.route,
    route_codes_json: JSON.stringify(duty.routeCodes),
    evidence_json: duty.evidenceJson,
    duty_code: duty.dutyCode
  };
}

function dayNumber(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return null;
  const time = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(time) ? Math.round(time / 86_400_000) : null;
}

function spreadWithin(dates, maxDays) {
  const values = dates.map(dayNumber);
  if (values.some((value) => value === null)) return false;
  return Math.max(...values) - Math.min(...values) <= maxDays;
}

export function datesModeOk(duties, mode) {
  const starts = duties.map((duty) => duty.startDate);
  const ends = duties.map((duty) => duty.endDate);
  if (mode === "same") {
    return starts.every((start) => start === starts[0]) && ends.every((end) => end === ends[0]);
  }
  return spreadWithin(starts, 1) && spreadWithin(ends, 1);
}

/**
 * CrewSouk policy for ONE bilateral swap: in nearby mode the two duties may
 * differ by at most one roster-calendar day on start and on end; in same mode
 * they must match exactly. This is applied per swap, not across the chain, so
 * A→M→T may legitimately drift two days in total.
 */
export function datesSwapOk(a, b, mode) {
  if (!a?.startDate || !a?.endDate || !b?.startDate || !b?.endDate) return false;
  if (mode === "same") {
    return a.startDate === b.startDate && a.endDate === b.endDate;
  }
  return spreadWithin([a.startDate, b.startDate], 1) && spreadWithin([a.endDate, b.endDate], 1);
}

function dayGap(fromIso, toIso) {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

function netDateEffect(original, final) {
  const gap = dayGap(original?.startDate, final?.startDate);
  if (gap == null) return null;
  if (gap === 0) return "Your final duty starts on the same day.";
  return `Your final duty starts ${Math.abs(gap)} day${Math.abs(gap) === 1 ? "" : "s"} ${gap > 0 ? "later" : "earlier"}.`;
}

function dateWindow(duties, mode) {
  const starts = duties.map((duty) => duty.startDate).filter(Boolean).sort();
  const ends = duties.map((duty) => duty.endDate).filter(Boolean).sort();
  if (mode === "same") {
    return { start: starts[0] || null, end: ends[ends.length - 1] || null };
  }
  return { start: starts[0] || null, end: ends[ends.length - 1] || null };
}

function fingerprintFor({ chainId, mode, a, b, c }) {
  const version = (offer) => ({
    key: offer.key,
    offerId: offer.offerId || null,
    dutyId: offer.dutyId || null,
    updatedAt: offer.updatedAt || null,
    dutyUpdatedAt: offer.dutyUpdatedAt || null,
    status: offer.status || null,
    startDate: offer.startDate || null,
    endDate: offer.endDate || null,
    route: offer.route || null,
    routeCodes: offer.routeCodes || [],
    times: offer.times || [],
    datePrecision: offer.datePrecision || null
  });
  return createHash("sha256")
    .update(
      JSON.stringify({
        // Semantics version: two bilateral swaps with a pivot. Bumping this
        // intentionally invalidates confirmations obtained under the old
        // three-way presentation.
        semantics: "two-swap-v1",
        chainId,
        mode,
        a: version(a),
        b: version(b),
        c: version(c)
      })
    )
    .digest("hex");
}

function shortIso(iso) {
  if (!iso) return "?";
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return String(iso).slice(0, 10);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  }).format(date);
}

function rangeLabel(start, end) {
  const from = shortIso(start);
  const to = shortIso(end || start);
  return from && to && from !== to ? `${from} → ${to}` : from || to;
}

function requestLabel(wants) {
  if (wants.open) return "Open to anything";
  const parts = [];
  if (wants.routes.length) parts.push(wants.routes.join(" / "));
  if (wants.dates.length) {
    parts.push(wants.dates.map((range) => rangeLabel(range.start, range.end)).join(", "));
  }
  if (wants.types.length) parts.push(wants.types.join(" / "));
  if (!parts.length && wants.text) parts.push(wants.text.slice(0, 90));
  return parts.join(" · ") || "Open to anything";
}

function sameDate(a, b) {
  return Boolean(
    a &&
      b &&
      a.startDate &&
      a.endDate &&
      a.startDate === b.startDate &&
      a.endDate === b.endDate
  );
}

function outgoingFromDuty(duty) {
  let codes = Array.isArray(duty.routeCodes) ? [...duty.routeCodes] : [];
  if (duty.freighter && !codes.map((code) => String(code).toUpperCase()).includes("DWC")) {
    codes = [...codes, "DWC"];
  }
  return {
    start_date: duty.startDate,
    end_date: duty.endDate,
    route: duty.route,
    route_codes_json: JSON.stringify(codes),
    evidence_json: duty.evidenceJson,
    duty_code: duty.dutyCode
  };
}

function samePilot(a, b) {
  if (!a || !b) return false;
  if (a.ownerId && b.ownerId && Number(a.ownerId) === Number(b.ownerId)) return true;
  if (a.staffNumber && b.staffNumber && String(a.staffNumber) === String(b.staffNumber)) return true;
  return false;
}

/**
 * A pilot is identified when we have an account or a staff number. Offers with
 * neither can be fetched and inspected, but they cannot establish a third
 * distinct pilot for a contactable lead.
 */
function offerIdentity(offer) {
  const staff = String(offer?.staffNumber || "");
  const hasStaff = Boolean(staff) && !staff.includes("•");
  const hasAccount = offer?.ownerId != null;
  return {
    hasAccount,
    hasStaff,
    identified: hasAccount || hasStaff,
    inAppReachable: hasAccount
  };
}

function precisionProblem(duty) {
  if (!duty?.datePrecision || duty.datePrecision === "full") return null;
  return duty.datePrecision === "month-day"
    ? "The offered duty is missing its year; fix the date before relying on this link."
    : "The offered duty does not have a complete date range; fix it before relying on this link.";
}

function redact(value, canSeeStaff) {
  const text = String(value || "");
  if (canSeeStaff) return text;
  return text.replace(/\b\d{6,}\b/g, (match) => maskStaffId(match));
}

function assessReciprocal(wanter, giver) {
  if (wanter.wants.open) {
    return {
      status: "open",
      weight: 1,
      reason: "This pilot is open to anything on these dates."
    };
  }
  try {
    const reciprocal = evaluateReciprocal({
      offer: wanter.row,
      outgoing: outgoingFromDuty(giver)
    });
    if (reciprocal?.status === "fit" || reciprocal?.status === "possible") {
      return {
        status: reciprocal.status,
        weight: reciprocal.status === "fit" ? 3 : 2,
        reason: String(reciprocal.reason || "").replace(/\bYour outgoing duty\b/gi, "The offered duty")
      };
    }
    if (
      reciprocal?.status === "missing" &&
      hasWantedRequest(wanter.row) &&
      !isOpenText(wanter.row.wanted_text)
    ) {
      return {
        status: "ambiguous",
        weight: 0.5,
        reason: String(reciprocal.reason || "The request could not be interpreted.")
      };
    }
  } catch {
    // ignore malformed offers
  }
  return null;
}

function assessGoal(goal, giver) {
  if (goal.dates.length) {
    const within = goal.dates.some(
      (range) => giver.startDate >= range.start && giver.endDate <= range.end
    );
    if (!within) return null;
  }
  if (goal.open) {
    return {
      status: "open",
      weight: 1,
      reason: goal.dates.length
        ? "You asked for anything that fits your wanted dates."
        : "You asked for anything on these dates."
    };
  }
  const codes = (giver.routeCodes || []).map((code) => String(code).toUpperCase());
  if (goal.routes.length) {
    const wanted = goal.routes.some(
      (route) => codes.includes(route) || String(giver.route || "").toUpperCase().includes(route)
    );
    if (!wanted) return null;
  }
  if (goal.types.includes("EUROPE") && !routeTouchesEurope(codes)) return null;
  if (goal.types.includes("UNITED_STATES") && !routeTouchesUnitedStates(codes)) return null;
  if (goal.types.includes("EAST") && !routeTouchesEast(codes)) return null;
  if (goal.types.includes("FREIGHTER") && !giver.freighter) return null;
  if (goal.routes.length || goal.types.length) {
    return {
      status: "fit",
      weight: 3,
      reason: "The offered duty matches your requested route or type."
    };
  }
  if (goal.text) {
    try {
      const reciprocal = evaluateReciprocal({
        offer: {
          wanted_dates_json: "[]",
          wanted_routes_json: "[]",
          wanted_types_json: "[]",
          wanted_text: goal.text
        },
        outgoing: outgoingFromDuty(giver)
      });
      if (reciprocal?.status === "fit" || reciprocal?.status === "possible") {
        return {
          status: reciprocal.status,
          weight: reciprocal.status === "fit" ? 3 : 2,
          reason: "The offered duty matches your stated request."
        };
      }
      if (reciprocal?.status === "missing") {
        return {
          status: "ambiguous",
          weight: 0.5,
          reason: "Your request could not be interpreted against this duty."
        };
      }
    } catch {
      // ignore
    }
    return null;
  }
  return {
    status: "open",
    weight: 1,
    reason: "No route or type preference was set."
  };
}

function categoryConflicts(category) {
  const value = String(category || "unknown");
  if (["off", "rest", "avail"].includes(value)) return "off";
  if (value === "unknown") return "unknown";
  return "conflict";
}

function isProtectedDuty(duty) {
  const evidence = safeJson(duty.evidence_json, {});
  return Boolean(
    evidence.protected ||
      evidence.protectedBlock ||
      evidence.evidence?.protected ||
      evidence.evidence?.protectedBlock
  );
}

export function assessIncomingAgainstRoster({
  remaining,
  removeId,
  incoming,
  coverage = {},
  selectedUncertain = false,
  selectedPrecision = null
}) {
  const retained = (remaining || []).filter((duty) => Number(duty.id) !== Number(removeId));
  const reasons = [];
  const caveats = [];
  let conflict = false;
  let unknown = false;
  let offLike = false;

  const month = monthBounds(coverage.rosterMonth);
  const coveredStart = coverage.coverageStart || month?.start || null;
  const coveredEnd = coverage.coverageEnd || month?.end || null;
  if (!coveredStart || !coveredEnd) {
    unknown = true;
    reasons.push("The uploaded roster does not state which dates it covers.");
  } else if (incoming.startDate < coveredStart || incoming.endDate > coveredEnd) {
    unknown = true;
    reasons.push("The incoming duty reaches outside the dates covered by your uploaded roster.");
  }

  for (const duty of retained) {
    if (!duty.start_date || !duty.end_date) {
      if (duty.category && !["off", "rest", "avail"].includes(duty.category)) {
        unknown = true;
        reasons.push("A retained roster item has no readable date.");
      }
      continue;
    }
    if (incoming.startDate > duty.end_date || incoming.endDate < duty.start_date) continue;
    if (isProtectedDuty(duty)) {
      conflict = true;
      reasons.push("A protected block overlaps the incoming duty.");
      continue;
    }
    if (duty.date_precision && duty.date_precision !== "full") {
      unknown = true;
      reasons.push("A retained roster item overlaps with an unconfirmed date.");
      continue;
    }
    const kind = categoryConflicts(duty.category);
    if (kind === "off") {
      offLike = true;
      caveats.push("Off, rest, or available on these dates is not company clearance.");
    } else if (kind === "unknown" || duty.uncertain) {
      unknown = true;
      reasons.push("A retained roster item overlaps and its interpretation is uncertain.");
    } else {
      conflict = true;
      reasons.push("A retained flight, training, sim, standby, reserve, or office duty overlaps the incoming duty.");
    }
  }

  if (selectedUncertain) {
    unknown = true;
    reasons.push("The duty you selected has an uncertain date or interpretation.");
  }
  if (selectedPrecision && selectedPrecision !== "full") {
    unknown = true;
    reasons.push("The duty you selected does not have a complete date range.");
  }
  if (!incoming.startDate || !incoming.endDate) {
    unknown = true;
    reasons.push("The incoming duty does not have a complete date range.");
  }

  caveats.push("This checks only the days visible in your uploaded roster.");
  caveats.push("Unpictured or blank days are not treated as free.");

  if (conflict) {
    return { status: "conflict", label: "A visible conflict remains.", reasons, caveats, offLike };
  }
  if (unknown) {
    return { status: "unknown", label: "Your roster needs a check.", reasons, caveats, offLike };
  }
  return {
    status: "no_visible_clash",
    label: "No visible clash on your uploaded roster.",
    reasons: ["After removing the duty you give, the incoming duty does not overlap another visible assignment."],
    caveats: offLike ? caveats : [...caveats, "Off/rest/available is not company clearance."],
    offLike
  };
}

function rosterCheck(myDuty) {
  const incoming = myDuty.incoming;
  const result = assessIncomingAgainstRoster({
    remaining: myDuty.remaining,
    removeId: myDuty.dutyId,
    incoming,
    coverage: myDuty.coverage || {},
    selectedUncertain: Boolean(myDuty.uncertain),
    selectedPrecision: myDuty.datePrecision || null
  });
  const netChange = {
    removed: {
      dutyId: myDuty.dutyId,
      route: myDuty.route,
      startDate: myDuty.startDate,
      endDate: myDuty.endDate,
      times: myDuty.times,
      dutyCode: myDuty.dutyCode
    },
    added: {
      offerId: incoming.offerId,
      route: incoming.route,
      startDate: incoming.startDate,
      endDate: incoming.endDate,
      times: incoming.times,
      dutyCode: incoming.dutyCode
    },
    dates: { start: incoming.startDate, end: incoming.endDate }
  };
  return { ...result, netChange };
}

function dateEvidenceFor(node) {
  const ranges = wantedDateRanges(node.row);
  if (ranges.length) {
    return {
      dateEvidence: "requested_dates",
      dateEvidenceLabel: "Requested these dates; availability is not confirmed."
    };
  }
  return {
    dateEvidence: "same_roster_dates",
    dateEvidenceLabel: "No dates were requested; this is a same-roster-days replacement."
  };
}

/**
 * One pure receipt assessment, called once for A, B and C.
 * The caller supplies the recipient-specific evidence (goal/roster for A,
 * offer/request for B and C). No match percentage is produced: preference,
 * date and roster are separate fields.
 */
function assessReceipt({ recipient, outgoingDuty, incomingDuty, evidence = {}, policy = {} }) {
  const mode = policy.mode === "same" ? "same" : "nearby";
  const same = sameDate(outgoingDuty, incomingDuty);
  const dateFit = same ? "same_roster_dates" : "nearby_dates";

  if (mode === "same" && !same) {
    return {
      recipient,
      preferenceFit: "conflict",
      preferenceReason: "The duties do not occupy the same roster dates.",
      dateFit: "conflict",
      dateEvidenceLabel: "Different roster dates.",
      rosterFit: "unknown",
      rosterLabel: "Different roster dates.",
      rosterReasons: ["Same-date mode requires both duties to occupy exactly the same roster dates."],
      caveats: [],
      hardConflict: true,
      pending: false,
      dataIssue: null,
      pendingReason: null,
      netChange: null
    };
  }

  if (recipient === "A") {
    const preference = assessGoal(evidence.goal, incomingDuty);
    const roster = evidence.roster;
    // A data correction (roster coverage) must be fixed by A, not asked of a
    // colleague; keep it separate from a pilot-availability question.
    const dataIssue =
      roster.status === "unknown" ? roster.reasons[0] || "Your roster needs a check." : null;
    const pendingReason =
      preference?.status === "ambiguous" ? preference.reason : null;
    return {
      recipient,
      preferenceFit: preference?.status || "conflict",
      preferenceReason: preference?.reason || "The offered duty does not match your request.",
      dateFit,
      dateEvidenceLabel: same
        ? "Same roster dates as the duty you give."
        : "Nearby dates; the incoming duty is checked against your remaining roster.",
      rosterFit: roster.status,
      rosterLabel: roster.label,
      rosterReasons: roster.reasons,
      caveats: roster.caveats,
      hardConflict: !preference || roster.status === "conflict",
      pending: Boolean(dataIssue || pendingReason),
      dataIssue,
      pendingReason,
      netChange: roster.netChange
    };
  }

  const preference = assessReciprocal(evidence.offer, incomingDuty);
  const date = evidence.date || dateEvidenceFor(evidence.offer);
  const dataIssue = precisionProblem(incomingDuty);
  const differentDatesWithoutEvidence =
    mode === "nearby" && !same && date.dateEvidence !== "requested_dates";
  const pendingReason = differentDatesWithoutEvidence
    ? `${recipient}’s availability for these different dates needs private confirmation.`
    : preference?.status === "ambiguous"
      ? "One of the requests could not be interpreted."
      : null;
  return {
    recipient,
    preferenceFit: preference?.status || "conflict",
    preferenceReason: preference?.reason || "The request could not be matched.",
    dateFit,
    dateEvidence: date.dateEvidence,
    dateEvidenceLabel: dataIssue
      ? "Date needs correction before this link can be relied on."
      : differentDatesWithoutEvidence
        ? "No date evidence for the different dates; private confirmation is needed."
        : date.dateEvidenceLabel,
    rosterFit: "external_unchecked",
    rosterLabel: same
      ? "Same roster dates; adjacent duties are unknown."
      : "Nearby dates; adjacent duties are unknown.",
    rosterReasons: [],
    caveats: [`${recipient}’s roster is not available; only the posted duty and request were checked.`],
    hardConflict: !preference,
    pending: Boolean(dataIssue || pendingReason),
    dataIssue,
    pendingReason,
    netChange: null
  };
}

function nodeForOffer(offer, { verified }) {
  const canSee = Boolean(verified || offer.isYours || offer.mine);
  return {
    key: offer.key,
    kind: offer.mine ? "mine" : "market",
    mine: Boolean(offer.mine),
    isYours: Boolean(offer.isYours || offer.mine),
    offerId: offer.offerId || null,
    dutyId: offer.dutyId || null,
    ownerId: offer.ownerId || null,
    staffId: canSee && offer.staffNumber ? offer.staffNumber : maskStaffId(offer.staffNumber),
    staffVisible: Boolean(canSee && offer.staffNumber),
    staffKnown: Boolean(offer.staffNumber),
    label: offer.staffNumber
      ? `Staff ${canSee ? offer.staffNumber : maskStaffId(offer.staffNumber)}`
      : "Pilot",
    route: offer.route,
    routeCodes: offer.routeCodes,
    freighter: offer.freighter,
    startDate: offer.startDate,
    endDate: offer.endDate,
    times: offer.times,
    dutyCode: offer.dutyCode,
    flightNumber: offer.flightNumber,
    tripKind: offer.tripKind,
    datePrecision: offer.datePrecision || null,
    compensation: Boolean(offer.compensation),
    wantsLabel: offer.mine ? offer.goalLabel : offer.wantsLabel,
    wantedRoutes: offer.wants.routes,
    wantedTypes: offer.wants.types,
    wantedRanges: offer.wants.dates,
    wantedText: redact(offer.wantedText, canSee),
    posterNote: redact(offer.posterNote, canSee).slice(0, 240),
    updatedAt: offer.updatedAt || null
  };
}

/**
 * Versioned snapshot of a duty instance. Plans persist these so a bridge duty
 * can be rebound to the acquired roster row without trusting route text alone.
 */
function dutySnapshot(offer, { verified, role }) {
  const staffKnown = Boolean(offer?.staffNumber);
  const visible = Boolean(verified || offer?.mine);
  return {
    role,
    dutyId: offer?.dutyId || null,
    offerId: offer?.offerId || null,
    ownerId: offer?.ownerId || null,
    staffNumber: staffKnown ? (visible ? offer.staffNumber : maskStaffId(offer.staffNumber)) : null,
    staffKnown,
    staffVisible: Boolean(staffKnown && visible),
    label: !offer
      ? "Duty"
      : offer.mine
        ? "You"
        : staffKnown
          ? `Staff ${visible ? offer.staffNumber : maskStaffId(offer.staffNumber)}`
          : "Another pilot",
    route: offer?.route || null,
    routeCodes: offer?.routeCodes || [],
    freighter: Boolean(offer?.freighter),
    startDate: offer?.startDate || null,
    endDate: offer?.endDate || null,
    times: offer?.times || [],
    dutyCode: offer?.dutyCode || null,
    datePrecision: offer?.datePrecision || null,
    updatedAt: offer?.updatedAt || null
  };
}

function snapshotIdentity(snapshot) {
  return {
    dutyId: snapshot?.dutyId ?? null,
    route: snapshot?.route || null,
    startDate: snapshot?.startDate || null,
    endDate: snapshot?.endDate || null,
    dutyCode: snapshot?.dutyCode || null,
    times: snapshot?.times || []
  };
}

function sameSnapshotIdentity(a, b) {
  return JSON.stringify(snapshotIdentity(a)) === JSON.stringify(snapshotIdentity(b));
}

function counterpartInfo(offer, role, verified) {
  const staffKnown = Boolean(offer?.staffNumber);
  const visible = Boolean(verified);
  return {
    role,
    userId: offer?.ownerId || null,
    dutyId: offer?.dutyId || null,
    offerId: offer?.offerId || null,
    staffKnown,
    staffVisible: Boolean(staffKnown && visible),
    staffNumber: staffKnown ? (visible ? offer.staffNumber : maskStaffId(offer.staffNumber)) : null,
    label: offer?.mine
      ? "You"
      : staffKnown
        ? `Staff ${visible ? offer.staffNumber : maskStaffId(offer.staffNumber)}`
        : "Another pilot"
  };
}

function normalizeInterest(status) {
  if (status === "confirmed") return "interested";
  if (status === "declined") return "declined";
  if (status === "requested") return "requested";
  if (status === "expired") return "expired";
  return "none";
}

function loadPlanState(db, userId, chainId, fingerprint) {
  try {
    const row = db
      .prepare(
        `SELECT id, bridge_acceptance, phase, version, payload_json FROM chain_plans
         WHERE user_id = ? AND chain_id = ? AND fingerprint = ?`
      )
      .get(userId, chainId, fingerprint);
    if (!row) {
      return {
        planId: null,
        planPhase: null,
        planVersion: null,
        bridgeAcceptance: "unknown",
        interests: {},
        progress: {}
      };
    }
    const payload = safeJson(row.payload_json, {});
    return {
      planId: row.id,
      planPhase: row.phase || "planning",
      planVersion: row.version,
      bridgeAcceptance: row.bridge_acceptance || "unknown",
      interests: payload?.interests || {},
      progress: payload?.progress || {}
    };
  } catch {
    return {
      planId: null,
      planPhase: null,
      planVersion: null,
      bridgeAcceptance: "unknown",
      interests: {},
      progress: {}
    };
  }
}

function swapDetail(swap) {
  if (!swap) return "";
  const cp = swap.counterpart || {};
  const give = swap.youGive || {};
  const get = swap.youReceive || {};
  const range = (duty) => rangeLabel(duty?.startDate, duty?.endDate);
  const heading =
    swap.step === 1
      ? "Step 1 (swap 1 — bridge)"
      : "Step 2 (swap 2 — target, after swap 1 succeeds)";
  const interest = swap.interest?.status || "not asked";
  const conditional = swap.interest?.conditional ? " (conditional)" : "";
  const staff = (duty) => duty?.staffNumber || "unknown";
  return [
    heading,
    `  You (staff ${staff(give)}) give out your ${give.route || "duty"} (${range(give)}${give.dutyCode ? `, duty ${give.dutyCode}` : ""}) in exchange for ${cp.label || "the other pilot"} (staff ${staff(get)})'s ${get.route || "duty"} (${range(get)}${get.dutyCode ? `, duty ${get.dutyCode}` : ""}).`,
    `  Roster: ${swap.roster?.label || "not checked"}`,
    `  Interest: ${interest}${conditional}`
  ].join("\n");
}

function copyText(result) {
  const original = result.original || {};
  const bridge = result.bridge || {};
  const target = result.target || {};
  const range = (duty) => rangeLabel(duty?.startDate, duty?.endDate);
  const staff = (duty) => duty?.staffNumber || "unknown";
  return [
    "CrewSouk — two-swap plan",
    `Your target: ${target.route || "target"} (${range(target)}, staff ${staff(target)}).`,
    `Your bridge: ${bridge.route || "bridge"} (${range(bridge)}, staff ${staff(bridge)}).`,
    `Your original duty: ${original.route || "your duty"} (${range(original)}, staff ${staff(original)}).`,
    "",
    ...(result.swaps || []).map(swapDetail),
    "",
    `If swap 2 fails, you keep ${bridge.route || "the bridge"}. ${result.netEffect || ""}`.trim(),
    ...(result.blockers?.length
      ? ["", "Open items:", ...result.blockers.map((blocker) => `- ${blocker.message}`)]
      : []),
    "",
    "Discovery only. Each swap is a separate bilateral exchange on the company platform. CrewSouk does not approve either swap, reserve the target, or guarantee the second swap."
  ].join("\n");
}

export function buildChains(
  db,
  user,
  { dutyIds = [], goalInput = {}, verified = false, now = new Date(), mode = "nearby" } = {}
) {
  const freeze = freezeStatus(db, now);
  const effectiveMode = freeze.active ? "same" : mode === "same" ? "same" : "nearby";
  const ids = [
    ...new Set(
      (Array.isArray(dutyIds) ? dutyIds : [])
        .map((id) => Number(id))
        .filter(Number.isInteger)
    )
  ].slice(0, MAX_MY_DUTIES);
  if (!ids.length) {
    return {
      results: [],
      pending: [],
      stats: { selectedDuties: 0, marketOffers: 0, results: 0, pending: 0, mode: effectiveMode },
      diagnostics: null,
      freeze,
      dateMode: effectiveMode,
      note: "Select at least one duty you are willing to offer."
    };
  }

  const placeholders = ids.map(() => "?").join(",");
  const myRows = db
    .prepare(
      `SELECT d.id, d.source_id, d.category, d.duty_code, d.route, d.route_codes_json,
              d.start_date, d.end_date, d.date_precision, d.times_json, d.evidence_json,
              d.uncertain, d.selected, d.updated_at,
              pr.roster_month, pr.coverage_start, pr.coverage_end, pr.status AS roster_status
       FROM duties d
       JOIN personal_rosters pr ON pr.source_id = d.source_id
       WHERE d.id IN (${placeholders}) AND d.kind = 'roster_duty' AND d.owner_user_id = ?
         AND d.removed = 0 AND d.selected = 1 AND d.category = 'flight'
         AND pr.user_id = ? AND pr.status <> 'deleted'
         AND (pr.roster_month IS NULL OR pr.roster_month >= ?)`
    )
    .all(...ids, user.id, user.id, currentRosterMonth(now));

  const remainingBySource = new Map();
  for (const row of myRows) {
    if (remainingBySource.has(row.source_id)) continue;
    remainingBySource.set(
      row.source_id,
      db
        .prepare(
          `SELECT id, category, start_date, end_date, date_precision, uncertain, evidence_json
           FROM duties WHERE source_id = ? AND kind = 'roster_duty' AND removed = 0`
        )
        .all(row.source_id)
    );
  }

  const routeIndex = loadRouteIndex(db);
  const goal = parseGoal(goalInput);
  goal.mode = effectiveMode;
  const mine = myRows
    .map((row) => {
      const routeCodes = fullRouteCodes(row.route_codes_json, row.evidence_json);
      const freighter = isFreighterDuty(row.evidence_json, routeCodes, row.route);
      const numeric = (String(row.duty_code || "").match(/^(\d{1,6})/) || [])[1] || "";
      const tripKind = classifyTripKind(routeIndex, numeric, routeCodes);
      const rowDuty = {
        startDate: row.start_date,
        endDate: row.end_date,
        route: row.route,
        routeCodes,
        evidenceJson: row.evidence_json,
        dutyCode: row.duty_code
      };
      const goalRow = goalRowFor(goal, rowDuty);
      const wants = {
        dates: wantedDateRanges(goalRow),
        routes: goal.open ? [] : goal.routes,
        types: goal.open ? [] : goal.types,
        text: goal.open ? "" : goal.text,
        open: goal.open
      };
      return {
        key: `mine:${row.id}`,
        mine: true,
        isYours: true,
        dutyId: row.id,
        sourceId: row.source_id,
        ownerId: user.id,
        staffNumber: user.staff_number || null,
        route: row.route,
        routeCodes,
        freighter,
        startDate: row.start_date,
        endDate: row.end_date,
        times: safeJson(row.times_json, []),
        dutyCode: row.duty_code,
        flightNumber: tripKind.flightNumber || null,
        tripKind: tripKind.kind,
        compensation: false,
        evidenceJson: row.evidence_json,
        wantedText: goal.text,
        posterNote: null,
        updatedAt: row.updated_at || null,
        status: "roster",
        uncertain: Boolean(row.uncertain),
        datePrecision: row.date_precision,
        goal,
        goalLabel: goalLabel(goal),
        wants,
        wantsLabel: goalLabel(goal),
        row: goalRow,
        remaining: remainingBySource.get(row.source_id) || [],
        coverage: {
          rosterMonth: row.roster_month || null,
          coverageStart: row.coverage_start || null,
          coverageEnd: row.coverage_end || null
        }
      };
    })
    .filter((duty) => duty.startDate && duty.endDate && duty.startDate <= duty.endDate)
    .filter((duty) => String(duty.dutyCode || "") !== "" || duty.route);

  const minDutyDate = minimumVisibleDutyDate(now);
  const marketRows = db
    .prepare(
      `SELECT o.id AS offer_id, o.owner_user_id, o.status, o.wanted_dates_json, o.wanted_routes_json,
              o.wanted_types_json, o.wanted_text, o.compensation_flag, o.created_at, o.updated_at,
              d.id AS duty_id, d.duty_code, d.route, d.route_codes_json, d.start_date, d.end_date,
              d.date_precision, d.times_json, d.evidence_json, d.updated_at AS duty_updated_at,
              src.caption AS source_caption,
              s.normalized_value AS staff_number
       FROM offers o
       JOIN duties d ON d.id = o.duty_id
       JOIN sources src ON src.id = o.source_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND src.archived_at IS NULL
         AND d.category = 'flight'
         AND d.start_date IS NOT NULL AND d.end_date IS NOT NULL
       ORDER BY o.updated_at DESC, o.id DESC LIMIT 1200`
    )
    .all();

  const allRows = dedupeMarketRows(marketRows);
  const ownerKind = (row) =>
    row.owner_user_id == null
      ? "unknown"
      : Number(row.owner_user_id) === Number(user.id)
        ? "yours"
        : "others";
  const staffIsMine = (row) =>
    Boolean(
      user.staff_number &&
        row.staff_number &&
        String(row.staff_number) === String(user.staff_number)
    );
  const dateKind = (row) => (row.date_precision === "full" ? "full" : "ambiguous");
  const usableRows = allRows.filter(
    (row) => ownerKind(row) !== "yours" && !staffIsMine(row)
  );
  const candidateRows = usableRows.filter((row) => row.start_date >= minDutyDate);
  const beforeMinimum = usableRows.length - candidateRows.length;
  const marketOffers = candidateRows.map((row) => {
      const routeCodes = fullRouteCodes(row.route_codes_json, row.evidence_json);
      const freighter = isFreighterDuty(row.evidence_json, routeCodes, row.route);
      const numeric = (String(row.duty_code || "").match(/^(\d{1,6})/) || [])[1] || "";
      const tripKind = classifyTripKind(routeIndex, numeric, routeCodes);
      const wants = {
        dates: wantedDateRanges(row),
        routes: safeJson(row.wanted_routes_json, []).map(String).filter(Boolean),
        types: safeJson(row.wanted_types_json, [])
          .map((type) => String(type).toUpperCase())
          .filter(Boolean),
        text: String(row.wanted_text || "").trim()
      };
      wants.open = Boolean(
        (!wants.dates.length && !wants.routes.length && !wants.types.length && !wants.text) ||
          isOpenText(wants.text)
      );
      return {
        key: `offer:${row.offer_id}`,
        mine: false,
        isYours: false,
        offerId: row.offer_id,
        dutyId: row.duty_id,
        ownerId: row.owner_user_id,
        staffNumber: row.staff_number || null,
        route: row.route,
        routeCodes,
        freighter,
        startDate: row.start_date,
        endDate: row.end_date,
        times: safeJson(row.times_json, []),
        dutyCode: row.duty_code,
        flightNumber: tripKind.flightNumber || null,
        tripKind: tripKind.kind,
        compensation: Boolean(row.compensation_flag),
        evidenceJson: row.evidence_json,
        wantedText: wants.text,
        posterNote: row.source_caption || "",
        updatedAt: row.updated_at || row.created_at,
        dutyUpdatedAt: row.duty_updated_at || null,
        status: row.status || "active",
        datePrecision: row.date_precision,
        wants,
        wantsLabel: requestLabel(wants),
        row
      };
    })
    .filter((offer) => offer.startDate && offer.endDate);

  const anchors = mine.map((duty) => {
    const others = marketOffers.filter((offer) => !samePilot(duty, offer));
    return {
      dutyId: duty.dutyId,
      route: duty.route,
      startDate: duty.startDate,
      endDate: duty.endDate,
      sameDateOffers: others.filter((offer) => sameDate(duty, offer)).length,
      nearbyOffers: others.filter(
        (offer) =>
          spreadWithin([duty.startDate, offer.startDate], 1) &&
          spreadWithin([duty.endDate, offer.endDate], 1)
      ).length,
      goalMatches: others.filter((offer) => Boolean(assessGoal(goal, offer))).length
    };
  });
  const goalMatchesTotal = anchors.reduce((sum, anchor) => sum + (anchor.goalMatches || 0), 0);
  const diagnostics = {
    activeOffers: allRows.length,
    usableOffers: usableRows.length,
    candidateOffers: candidateRows.length,
    uniqueOffers: marketOffers.length,
    beforeMinimum,
    goalMatches: goalMatchesTotal,
    datePrecision: {
      full: allRows.filter((row) => dateKind(row) === "full").length,
      ambiguous: allRows.filter((row) => dateKind(row) === "ambiguous").length
    },
    owner: {
      yours: allRows.filter((row) => ownerKind(row) === "yours").length,
      unknown: allRows.filter((row) => ownerKind(row) === "unknown").length,
      others: allRows.filter((row) => ownerKind(row) === "others").length
    },
    anchors,
    rejections: { dateMode: 0, roster: 0, noMatch: 0, openLoop: 0 }
  };
  const dateRejectedOffers = new Set();

  const offers = [...mine, ...marketOffers];
  const edges = offers.map(() => []);
  for (let i = 0; i < offers.length; i += 1) {
    for (let j = 0; j < offers.length; j += 1) {
      if (i === j) continue;
      const wanter = offers[i];
      const giver = offers[j];
      if (samePilot(wanter, giver)) continue;
      const result = wanter.mine ? assessGoal(wanter.goal, giver) : assessReciprocal(wanter, giver);
      if (!result) continue;
      edges[i].push({ to: j, ...result });
    }
  }

  const seen = new Set();
  const results = [];
  const pending = [];

  for (let i = 0; i < offers.length; i += 1) {
    if (!offers[i].mine) continue;
    for (const e1 of edges[i]) {
      const b = offers[e1.to];
      if (!b || b.mine) continue;
      for (const e2 of edges[e1.to]) {
        const c = offers[e2.to];
        if (!c || c.mine || c.key === b.key) continue;
        const e3 = edges[e2.to].find((edge) => edge.to === i);
        if (!e3) continue;
        const original = offers[i];
        const targetHolder = b; // P2 — holds the target T
        const bridgeHolder = c; // P1 — holds the bridge M
        // Two independent bilateral date policies: A↔M and M↔T.
        const swap1DatesOk = datesSwapOk(original, bridgeHolder, effectiveMode);
        const swap2DatesOk = datesSwapOk(bridgeHolder, targetHolder, effectiveMode);
        if (!swap1DatesOk || !swap2DatesOk) {
          diagnostics.rejections.dateMode += 1;
          dateRejectedOffers.add(targetHolder.key);
          dateRejectedOffers.add(bridgeHolder.key);
          continue;
        }
        const key = `${original.key}|${targetHolder.key}|${bridgeHolder.key}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const chainId = key;
        const fingerprint = fingerprintFor({
          chainId,
          mode: effectiveMode,
          a: offers[i],
          b,
          c
        });
        let confirmationStatuses = {};
        try {
          const rows = db
            .prepare(
              "SELECT role, status FROM chain_confirmations WHERE chain_id = ? AND fingerprint = ?"
            )
            .all(chainId, fingerprint);
          confirmationStatuses = Object.fromEntries(rows.map((row) => [row.role, row.status]));
        } catch {
          confirmationStatuses = {};
        }

        // Swap 1: remove the original A, then assess the bridge M.
        const swap1Roster = assessIncomingAgainstRoster({
          remaining: original.remaining,
          removeId: original.dutyId,
          incoming: bridgeHolder,
          coverage: original.coverage || {},
          selectedUncertain: Boolean(original.uncertain),
          selectedPrecision: original.datePrecision || null
        });
        // Swap 2: model the intermediate roster explicitly (A gone, M held),
        // then remove M and assess the target T.
        const intermediateRemaining = (original.remaining || [])
          .filter((duty) => Number(duty.id) !== Number(original.dutyId))
          .concat([
            {
              id: -1,
              start_date: bridgeHolder.startDate,
              end_date: bridgeHolder.endDate,
              category: "flight",
              date_precision: "full",
              uncertain: false
            }
          ]);
        const swap2Roster = assessIncomingAgainstRoster({
          remaining: intermediateRemaining,
          removeId: -1,
          incoming: targetHolder,
          coverage: original.coverage || {},
          selectedUncertain: false,
          selectedPrecision: null
        });

        if (swap1Roster.status === "conflict" || swap2Roster.status === "conflict") {
          diagnostics.rejections.roster += 1;
          continue;
        }

        const bridgeIdentity = offerIdentity(bridgeHolder);
        const targetIdentity = offerIdentity(targetHolder);
        const dataReasons = [
          ...new Set(
            [
              ...(swap1Roster.status === "unknown" ? swap1Roster.reasons : []),
              ...(swap2Roster.status === "unknown" ? swap2Roster.reasons : []),
              !bridgeIdentity.identified
                ? "The bridge offer has no identified owner or staff number."
                : null,
              !targetIdentity.identified
                ? "The target offer has no identified owner or staff number."
                : null,
              precisionProblem(bridgeHolder),
              precisionProblem(targetHolder),
              precisionProblem(original)
            ].filter(Boolean)
          )
        ];

        const planState = loadPlanState(db, user.id, chainId, fingerprint);
        const bridgeAcceptance = planState.bridgeAcceptance;
        const effectiveBridgeAcceptance =
          bridgeAcceptance === "unknown" && original.goal?.open ? "accepted" : bridgeAcceptance;
        // C = bridge pilot (swap 1); B = target pilot (swap 2). Plan interest wins.
        const interest1 =
          planState.interests?.swap1?.status || normalizeInterest(confirmationStatuses.C);
        const interest2 =
          planState.interests?.swap2?.status || normalizeInterest(confirmationStatuses.B);

        const blockers = [];
        for (const message of dataReasons) {
          blockers.push({ type: "data", message, action: "fix_data" });
        }
        if (interest1 === "declined") {
          blockers.push({
            type: "declined",
            step: 1,
            message: "The bridge pilot declined this swap.",
            action: "none"
          });
        }
        if (interest2 === "declined") {
          blockers.push({
            type: "declined",
            step: 2,
            message: "The target pilot declined this swap.",
            action: "none"
          });
        }
        if (interest1 !== "interested" && interest1 !== "requested" && interest1 !== "declined") {
          blockers.push({
            type: "interest",
            step: 1,
            status: interest1,
            conditional: false,
            message: "Ask the bridge pilot whether they accept swap 1.",
            action: "ask_swap1"
          });
        }
        if (interest2 !== "interested" && interest2 !== "requested" && interest2 !== "declined") {
          blockers.push({
            type: "interest",
            step: 2,
            status: interest2,
            conditional: true,
            message: "Ask the target pilot about swap 2. You do not hold the bridge yet.",
            action: "ask_swap2"
          });
        }

        const declined = blockers.some((blocker) => blocker.type === "declined");
        const hasData = blockers.some((blocker) => blocker.type === "data");
        const waiting =
          (interest1 === "requested" || interest2 === "requested") &&
          !blockers.some((blocker) => blocker.type === "interest");
        let state;
        if (declined) state = "not_actionable";
        else if (hasData) state = "needs_data_correction";
        else if (blockers.some((blocker) => blocker.type === "interest")) state = "needs_your_action";
        else if (waiting) state = "needs_pilot_confirmation";
        else state = "contactable_lead";
        const stateLabel =
          state === "contactable_lead"
            ? "Ready — both pilots interested"
            : state === "needs_pilot_confirmation"
              ? "Waiting on a pilot"
              : state === "needs_bridge_acceptance"
                ? "Accept the bridge risk"
                : state === "needs_your_action"
                  ? "Ask the pilots"
                  : state === "needs_data_correction"
                    ? "Needs data correction"
                    : "Not actionable";
        const isPending = state !== "contactable_lead";
        const canCopy = !declined && !hasData;
        const canRequest = canCopy;
        const originalSnap = dutySnapshot(original, { verified, role: "original" });
        const bridgeSnap = dutySnapshot(bridgeHolder, { verified, role: "bridge" });
        const targetSnap = dutySnapshot(targetHolder, { verified, role: "target" });
        const swap1 = {
          step: 1,
          kind: "bridge",
          counterpart: counterpartInfo(bridgeHolder, "bridge", verified),
          youGive: originalSnap,
          youReceive: bridgeSnap,
          preference: { status: e3.status, reason: e3.reason },
          dates: { ok: swap1DatesOk, mode: effectiveMode },
          roster: {
            status: swap1Roster.status,
            label: swap1Roster.label,
            reasons: swap1Roster.reasons
          },
          interest: { status: interest1, conditional: false },
          blockers: blockers.filter((blocker) => blocker.step === 1)
        };
        const swap2 = {
          step: 2,
          kind: "target",
          counterpart: counterpartInfo(targetHolder, "target", verified),
          youGive: bridgeSnap,
          youReceive: targetSnap,
          preference: { status: e2.status, reason: e2.reason },
          dates: { ok: swap2DatesOk, mode: effectiveMode },
          roster: {
            status: swap2Roster.status,
            label: swap2Roster.label,
            reasons: swap2Roster.reasons
          },
          interest: { status: interest2, conditional: true },
          blockers: blockers.filter((blocker) => blocker.step === 2)
        };
        const netEffect = netDateEffect(original, targetHolder);
        const score =
          e1.weight +
          e2.weight +
          e3.weight +
          (swap1Roster.status === "no_visible_clash" ? 1 : 0) +
          (swap2Roster.status === "no_visible_clash" ? 1 : 0) +
          (interest1 === "interested" ? 1 : 0) +
          (interest2 === "interested" ? 1 : 0) +
          (state === "contactable_lead" ? 2 : 0);
        const confirmationPairs = {
          B: targetHolder.ownerId
            ? {
                role: "B",
                userId: targetHolder.ownerId,
                counterpartUserId: bridgeHolder.ownerId || null,
                give: {
                  offerId: targetHolder.offerId,
                  dutyId: targetHolder.dutyId,
                  route: targetHolder.route,
                  startDate: targetHolder.startDate,
                  endDate: targetHolder.endDate
                },
                receive: {
                  offerId: bridgeHolder.offerId,
                  dutyId: bridgeHolder.dutyId,
                  route: bridgeHolder.route,
                  startDate: bridgeHolder.startDate,
                  endDate: bridgeHolder.endDate
                }
              }
            : null,
          C: bridgeHolder.ownerId
            ? {
                role: "C",
                userId: bridgeHolder.ownerId,
                counterpartUserId: user.id,
                give: {
                  offerId: bridgeHolder.offerId,
                  dutyId: bridgeHolder.dutyId,
                  route: bridgeHolder.route,
                  startDate: bridgeHolder.startDate,
                  endDate: bridgeHolder.endDate
                },
                receive: {
                  offerId: null,
                  dutyId: original.dutyId,
                  route: original.route,
                  startDate: original.startDate,
                  endDate: original.endDate
                }
              }
            : null
        };
        const result = {
          id: key,
          chainId,
          fingerprint,
          planId: planState.planId || null,
          planPhase: planState.planPhase || null,
          planVersion: planState.planVersion || null,
          progress: planState.progress || {},
          anchorDutyId: original.dutyId,
          dateMode: effectiveMode,
          status: state === "contactable_lead" ? "lead" : state,
          state,
          stateLabel,
          canCopy,
          canRequest,
          blockers,
          bridgeAcceptance: effectiveBridgeAcceptance,
          original: originalSnap,
          bridge: bridgeSnap,
          target: targetSnap,
          swaps: [swap1, swap2],
          netEffect,
          score,
          window: dateWindow([original, bridgeHolder, targetHolder], effectiveMode),
          nodes: [original, targetHolder, bridgeHolder].map((offer) =>
            nodeForOffer(offer, { verified })
          ),
          confirmationPairs,
          confirmationStatuses,
          pendingReasons: blockers.map((blocker) => blocker.message),
          summary: {
            gets: targetHolder.key,
            gives: original.key,
            headline: `Target ${targetHolder.route || "?"} (${rangeLabel(targetHolder.startDate, targetHolder.endDate)}) via bridge ${bridgeHolder.route || "?"} (${rangeLabel(bridgeHolder.startDate, bridgeHolder.endDate)}).`
          }
        };
        result.copyText = copyText(result);
        if (isPending) {
          if (pending.length < MAX_PENDING) pending.push(result);
        } else if (results.length < MAX_RESULTS) {
          results.push(result);
        }
      }
      if (results.length >= MAX_RESULTS && pending.length >= MAX_PENDING) break;
    }
    if (results.length >= MAX_RESULTS && pending.length >= MAX_PENDING) break;
  }

  results.sort((a, b) => b.score - a.score);
  pending.sort((a, b) => b.score - a.score);
  const pendingByState = (state) => pending.filter((item) => item.state === state).length;
  const needsBridge = pendingByState("needs_bridge_acceptance");
  const needsYourAction = pendingByState("needs_your_action");
  const needsConfirmation = pendingByState("needs_pilot_confirmation");
  const needsData = pendingByState("needs_data_correction");
  const notActionable = pendingByState("not_actionable");
  const rejections = diagnostics.rejections;
  const goalWanted = Boolean(goal.routes.length || goal.types.length || goal.text);
  let reason;
  if (!marketOffers.length) {
    reason = "No active offers are visible for the coming dates yet.";
  } else if (results.length) {
    reason = `${results.length} ready two-swap plan${results.length === 1 ? "" : "s"} found${
      pending.length ? `, with ${pending.length} more needing action` : ""
    }.`;
  } else if (diagnostics.goalMatches === 0 && goalWanted) {
    reason = `No active offers match “${goalLabel(goal)}” yet. Try widening the route or type.`;
  } else if (pending.length) {
    const needs = [];
    if (needsYourAction) {
      needs.push(`${needsYourAction} need${needsYourAction === 1 ? "s" : ""} you to ask the pilot${needsYourAction === 1 ? "" : "s"}`);
    }
    if (needsConfirmation) {
      needs.push(`${needsConfirmation} ${needsConfirmation === 1 ? "is" : "are"} waiting on a pilot`);
    }
    if (needsData) {
      needs.push(`${needsData} need${needsData === 1 ? "s" : ""} corrected data`);
    }
    if (notActionable) {
      needs.push(`${notActionable} ${notActionable === 1 ? "was" : "were"} declined`);
    }
    reason = `${pending.length} bridge plan${pending.length === 1 ? "" : "s"} found${needs.length ? ` — ${needs.join(", ")}` : ""}.`;
  } else {
    const parts = [];
    const dateOffers = dateRejectedOffers.size;
    if (dateOffers) {
      parts.push(`${dateOffers} offer${dateOffers === 1 ? "" : "s"} needed dates outside the per-swap tolerance`);
    }
    if (rejections.roster) parts.push(`${rejections.roster} clashed with your roster`);
    if (rejections.noMatch) parts.push(`${rejections.noMatch} didn’t match what you asked for`);
    if (rejections.openLoop) parts.push(`${rejections.openLoop} couldn’t close with a bridge pilot`);
    if (needsBridge) parts.push(`${needsBridge} need your bridge-risk acceptance`);
    if (needsYourAction) parts.push(`${needsYourAction} need you to ask the pilots`);
    if (needsConfirmation) parts.push(`${needsConfirmation} are waiting on a pilot`);
    if (needsData) parts.push(`${needsData} need corrected owner/date/roster data`);
    if (notActionable) parts.push(`${notActionable} ${notActionable === 1 ? "was" : "were"} declined`);
    reason = parts.length
      ? `We found bridge options but none are ready yet: ${parts.join(", ")}.`
      : "No bridge options are available yet.";
  }
  diagnostics.rejections.dateModeOffers = dateRejectedOffers.size;
  diagnostics.reason = reason;
  diagnostics.breakdown = { needsBridge, needsYourAction, needsConfirmation, needsData, notActionable };
  return {
    results,
    pending,
    stats: {
      selectedDuties: mine.length,
      marketOffers: marketOffers.length,
      results: results.length,
      pending: pending.length,
      needsBridge,
      needsYourAction,
      needsConfirmation,
      needsData,
      notActionable,
      mode: effectiveMode
    },
    diagnostics,
    freeze,
    dateMode: effectiveMode,
    note:
      effectiveMode === "same"
        ? "A freeze is active: each bilateral swap must match start and end dates exactly. Two swaps, not a three-way exchange."
        : "Two bilateral swaps through you as pivot. Each swap may differ by at most one day on start and end. If swap 2 fails, you keep the bridge."
  };
}

function dutyVersion(db, dutyId) {
  if (!dutyId) return null;
  return (
    db
      .prepare(
        `SELECT id, updated_at, route, route_codes_json, start_date, end_date,
                times_json, date_precision
         FROM duties WHERE id = ?`
      )
      .get(dutyId) || null
  );
}

function offerVersion(db, offerId) {
  if (!offerId) return null;
  return (
    db
      .prepare("SELECT id, status, updated_at FROM offers WHERE id = ?")
      .get(offerId) || null
  );
}

/** Fingerprint of the specific B/C pair, used to invalidate confirmations. */
export function pairFingerprintFor(db, confirmation) {
  const giveDuty = dutyVersion(db, confirmation.giveDutyId ?? confirmation.give_duty_id);
  const receiveDuty = dutyVersion(db, confirmation.receiveDutyId ?? confirmation.receive_duty_id);
  if (!giveDuty || !receiveDuty) return null;
  return createHash("sha256")
    .update(
      JSON.stringify({
        chainId: confirmation.chainId ?? confirmation.chain_id,
        role: confirmation.role,
        requesterId: confirmation.requestedBy ?? confirmation.requested_by,
        userId: confirmation.userId ?? confirmation.user_id,
        counterpartUserId:
          confirmation.counterpartUserId ?? confirmation.counterpart_user_id ?? null,
        give: {
          offer: offerVersion(db, confirmation.giveOfferId ?? confirmation.give_offer_id),
          duty: giveDuty
        },
        receive: {
          offer: offerVersion(db, confirmation.receiveOfferId ?? confirmation.receive_offer_id),
          duty: receiveDuty
        }
      })
    )
    .digest("hex");
}
