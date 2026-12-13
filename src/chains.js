import { createHash } from "node:crypto";

import {
  routeTouchesEast,
  routeTouchesEurope,
  routeTouchesUnitedStates
} from "./continents.js";
import { freezeStatus } from "./freeze.js";
import { isFreighterEvidence } from "./freighters.js";
import { classifyTripKind, loadRouteIndex } from "./airlabs.js";
import { minimumVisibleDutyDate } from "./marketTime.js";
import { maskStaffId } from "./pipeline/staffIds.js";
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
    .update(JSON.stringify({ chainId, mode, a: version(a), b: version(b), c: version(c) }))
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

function rosterCheck(myDuty) {
  const incoming = myDuty.incoming;
  const remaining = (myDuty.remaining || []).filter((duty) => Number(duty.id) !== Number(myDuty.dutyId));
  const reasons = [];
  const caveats = [];
  let conflict = false;
  let unknown = false;
  let offLike = false;

  const coverage = myDuty.coverage || {};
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

  for (const duty of remaining) {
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

  if (myDuty.uncertain) {
    unknown = true;
    reasons.push("The duty you selected has an uncertain date or interpretation.");
  }
  if (myDuty.datePrecision && myDuty.datePrecision !== "full") {
    unknown = true;
    reasons.push("The duty you selected does not have a complete date range.");
  }
  if (!incoming.startDate || !incoming.endDate) {
    unknown = true;
    reasons.push("The incoming duty does not have a complete date range.");
  }

  caveats.push("This checks only the days visible in your uploaded roster.");
  caveats.push("Unpictured or blank days are not treated as free.");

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

  if (conflict) {
    return { status: "conflict", label: "A visible conflict remains.", reasons, caveats, netChange };
  }
  if (unknown) {
    return { status: "unknown", label: "Your roster needs a check.", reasons, caveats, netChange };
  }
  return {
    status: "no_visible_clash",
    label: "No visible clash on your uploaded roster.",
    reasons: ["After removing the duty you give, the incoming duty does not overlap another visible assignment."],
    caveats: offLike ? caveats : [...caveats, "Off/rest/available is not company clearance."],
    netChange
  };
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
    label: offer.staffNumber ? `Staff ${offer.staffNumber}` : "Pilot",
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

function copyText(result) {
  const nodeByKey = new Map(result.nodes.map((node) => [node.key, node]));
  const a = result.nodes.find((node) => node.mine);
  const b = nodeByKey.get(result.links.find((link) => link.recipient === "A")?.from);
  const c = nodeByKey.get(result.links.find((link) => link.recipient === "B")?.from);
  const who = (node) => (node?.staffVisible ? `Staff ${node.staffId}` : node?.staffId || "staff number not linked");
  const route = (node) => `${node?.route || "route needs confirmation"} (${rangeLabel(node?.startDate, node?.endDate)})`;
  const headline =
    result.state === "contactable_lead"
      ? "three-pilot lead"
      : result.state === "needs_pilot_confirmation"
        ? "three-pilot lead (needs a pilot’s confirmation)"
        : result.state === "needs_data_correction"
          ? "three-pilot possibility (needs a data correction)"
          : "three-pilot possibility (not actionable)";
  const openQuestions = [
    ...(result.stateReasons || []),
    ...(result.pendingReasons || []).filter((reason) => !(result.stateReasons || []).includes(reason))
  ];
  const lines = [
    `CrewSouk ${result.dateMode === "same" ? "same-date" : "nearby-date"} ${headline}`,
    `You: give ${route(a)}, get ${route(b)}.`,
    `B (${who(b)}): give ${route(b)}, get ${route(c)}. ${result.assessments.B.dateEvidenceLabel}`,
    `C (${who(c)}): give ${route(c)}, get ${route(a)}. ${result.assessments.C.dateEvidenceLabel}`,
    `You: ${result.assessments.A.rosterLabel}${result.assessments.A.rosterReasons.length ? ` ${result.assessments.A.rosterReasons.join(" ")}` : ""}`,
    ...(result.confirmationStatuses?.B || result.confirmationStatuses?.C
      ? [`Confirmations: B ${result.confirmationStatuses?.B || "not requested"}, C ${result.confirmationStatuses?.C || "not requested"}.`]
      : []),
    ...(openQuestions.length ? [`Open questions: ${[...new Set(openQuestions)].join(" ")}`] : []),
    "",
    "This is a discovery lead, not an approval. Verify every duty, date and staff number, then request the exchange on the company platform. No execution order is implied."
  ];
  return lines.join("\n");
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
      const routeCodes = safeJson(row.route_codes_json, []).map((code) => String(code).toUpperCase());
      const freighter = isFreighterEvidence(row.evidence_json);
      const numeric = (String(row.duty_code || "").match(/^(\d{1,4})/) || [])[1] || "";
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
      const routeCodes = safeJson(row.route_codes_json, []).map((code) => String(code).toUpperCase());
      const freighter = isFreighterEvidence(row.evidence_json);
      const numeric = (String(row.duty_code || "").match(/^(\d{1,4})/) || [])[1] || "";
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
        if (!datesModeOk([offers[i], b, c], effectiveMode)) {
          diagnostics.rejections.dateMode += 1;
          continue;
        }
        const key = `${offers[i].key}|${b.key}|${c.key}`;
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

        const roster = rosterCheck({ ...offers[i], incoming: b });
        const bDate = dateEvidenceFor(b);
        const cDate = dateEvidenceFor(c);
        const aAssessment = assessReceipt({
          recipient: "A",
          outgoingDuty: offers[i],
          incomingDuty: b,
          evidence: { goal: offers[i].goal, roster },
          policy: { mode: effectiveMode }
        });
        const bAssessment = assessReceipt({
          recipient: "B",
          outgoingDuty: b,
          incomingDuty: c,
          evidence: { offer: b, date: bDate },
          policy: { mode: effectiveMode }
        });
        const cAssessment = assessReceipt({
          recipient: "C",
          outgoingDuty: c,
          incomingDuty: offers[i],
          evidence: { offer: c, date: cDate },
          policy: { mode: effectiveMode }
        });
        if (aAssessment.hardConflict || bAssessment.hardConflict || cAssessment.hardConflict) {
          if (roster.status === "conflict") diagnostics.rejections.roster += 1;
          else if (aAssessment.preferenceFit === "conflict") diagnostics.rejections.noMatch += 1;
          else diagnostics.rejections.openLoop += 1;
          continue;
        }

        // Keep "needs a data fix" separate from "needs a pilot's availability".
        const bIdentity = offerIdentity(b);
        const cIdentity = offerIdentity(c);
        const dataIssues = [
          ...new Set(
            [
              ...(roster.status === "unknown" ? roster.reasons : []),
              !bIdentity.identified
                ? "B’s offer has no identified owner or staff number, so it cannot yet count as a third pilot."
                : null,
              !cIdentity.identified
                ? "C’s offer has no identified owner or staff number, so it cannot yet count as a third pilot."
                : null,
              bAssessment.dataIssue,
              cAssessment.dataIssue
            ].filter(Boolean)
          )
        ];
        const availabilityReasons = [
          ...new Set(
            [aAssessment.pendingReason, bAssessment.pendingReason, cAssessment.pendingReason].filter(
              Boolean
            )
          )
        ];
        const declinedRoles = ["B", "C"].filter(
          (role) => confirmationStatuses?.[role] === "declined"
        );
        let state;
        let stateReasons;
        if (declinedRoles.length) {
          state = "not_actionable";
          stateReasons = declinedRoles.map((role) => `${role} declined this replacement.`);
        } else if (dataIssues.length) {
          state = "needs_data_correction";
          stateReasons = dataIssues;
        } else if (availabilityReasons.length) {
          state = "needs_pilot_confirmation";
          stateReasons = availabilityReasons;
        } else {
          state = "contactable_lead";
          stateReasons = [];
        }
        const isPending = state !== "contactable_lead";
        const stateLabel =
          state === "contactable_lead"
            ? "Contactable lead"
            : state === "needs_pilot_confirmation"
              ? "Needs pilot confirmation"
              : state === "needs_data_correction"
                ? "Needs data correction"
                : "Not actionable";
        const canCopy = state === "contactable_lead" || state === "needs_pilot_confirmation";
        const pendingReasons = availabilityReasons;
        const score =
          e1.weight +
          e2.weight +
          e3.weight +
          (bAssessment.dateEvidence === "requested_dates" ? 1 : 0) +
          (cAssessment.dateEvidence === "requested_dates" ? 1 : 0) +
          (roster.status === "no_visible_clash" ? 1 : 0) +
          (sameDate(offers[i], b) ? 1 : 0) +
          (state === "contactable_lead" ? 2 : 0);
        const confirmationPairs = {
          B: b.ownerId
            ? {
                role: "B",
                userId: b.ownerId,
                counterpartUserId: c.ownerId || null,
                give: {
                  offerId: b.offerId,
                  dutyId: b.dutyId,
                  route: b.route,
                  startDate: b.startDate,
                  endDate: b.endDate
                },
                receive: {
                  offerId: c.offerId,
                  dutyId: c.dutyId,
                  route: c.route,
                  startDate: c.startDate,
                  endDate: c.endDate
                }
              }
            : null,
          C: c.ownerId
            ? {
                role: "C",
                userId: c.ownerId,
                counterpartUserId: user.id,
                give: {
                  offerId: c.offerId,
                  dutyId: c.dutyId,
                  route: c.route,
                  startDate: c.startDate,
                  endDate: c.endDate
                },
                receive: {
                  offerId: null,
                  dutyId: offers[i].dutyId,
                  route: offers[i].route,
                  startDate: offers[i].startDate,
                  endDate: offers[i].endDate
                }
              }
            : null
        };
        const result = {
          id: key,
          chainId,
          fingerprint,
          anchorDutyId: offers[i].dutyId,
          dateMode: effectiveMode,
          status: state === "contactable_lead" ? "lead" : state,
          state,
          stateLabel,
          stateReasons,
          canCopy,
          canRequest: canCopy,
          score,
          window: dateWindow([offers[i], b, c], effectiveMode),
          nodes: [offers[i], b, c].map((offer) => nodeForOffer(offer, { verified })),
          links: [
            { from: b.key, to: offers[i].key, recipient: "A", status: e1.status, reason: e1.reason, speculative: false },
            { from: c.key, to: b.key, recipient: "B", status: e2.status, reason: e2.reason, speculative: false },
            { from: offers[i].key, to: c.key, recipient: "C", status: e3.status, reason: e3.reason, speculative: false }
          ],
          assessments: { A: aAssessment, B: bAssessment, C: cAssessment },
          confirmationPairs,
          confirmationStatuses,
          pendingReasons,
          summary: {
            gets: b.key,
            gives: offers[i].key,
            headline: `You get ${b.route || "the offered duty"} (${rangeLabel(b.startDate, b.endDate)}) · You give ${offers[i].route || "your duty"} (${rangeLabel(offers[i].startDate, offers[i].endDate)}).`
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
  const needsConfirmation = pendingByState("needs_pilot_confirmation");
  const needsData = pendingByState("needs_data_correction");
  const notActionable = pendingByState("not_actionable");
  const rejections = diagnostics.rejections;
  const goalWanted = Boolean(goal.routes.length || goal.types.length || goal.text);
  let reason;
  if (!marketOffers.length) {
    reason = "No active offers are visible for the coming dates yet.";
  } else if (results.length) {
    reason = `${results.length} contactable lead${results.length === 1 ? "" : "s"} found${
      pending.length ? `, with ${pending.length} more that need another look` : ""
    }.`;
  } else if (diagnostics.goalMatches === 0 && goalWanted) {
    reason = `No active offers match “${goalLabel(goal)}” yet. Try widening the route or type.`;
  } else {
    const parts = [];
    if (rejections.dateMode) parts.push(`${rejections.dateMode} needed dates outside ±1 day`);
    if (rejections.roster) parts.push(`${rejections.roster} clashed with your remaining roster`);
    if (rejections.noMatch) parts.push(`${rejections.noMatch} didn’t match what you asked for`);
    if (rejections.openLoop) {
      parts.push(`${rejections.openLoop} couldn’t close the loop with another pilot`);
    }
    if (needsConfirmation) {
      parts.push(`${needsConfirmation} need${needsConfirmation === 1 ? "s" : ""} a pilot’s confirmation`);
    }
    if (needsData) {
      parts.push(`${needsData} need${needsData === 1 ? "s" : ""} a corrected owner or date`);
    }
    if (notActionable) {
      parts.push(`${notActionable} ${notActionable === 1 ? "was" : "were"} declined`);
    }
    reason = parts.length
      ? `We found offers that fit, but none complete a three-pilot swap: ${parts.join(", ")}.`
      : "No active offers complete a three-pilot swap yet.";
  }
  diagnostics.reason = reason;
  diagnostics.breakdown = { needsConfirmation, needsData, notActionable };
  return {
    results,
    pending,
    stats: {
      selectedDuties: mine.length,
      marketOffers: marketOffers.length,
      results: results.length,
      pending: pending.length,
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
        ? "Same roster dates only; the freeze requires exact day-for-day replacement. Discovery, not approval."
        : "Nearby dates: start and end dates may vary by at most one day across the three duties. Discovery, not approval."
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
