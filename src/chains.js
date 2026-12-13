import { continentForRoute } from "./continents.js";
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
        .filter((type) => ["EUROPE", "FREIGHTER"].includes(type))
    )
  ];
  const text = String(input.text || "").trim().slice(0, 240);
  const open = Boolean(input.open) || (!routes.length && !types.length && !text);
  return { open, routes, types, text };
}

function goalLabel(goal) {
  if (goal.open) return "Open to anything · same dates";
  const parts = [...goal.routes];
  if (goal.types.includes("EUROPE")) parts.push("Europe");
  if (goal.types.includes("FREIGHTER")) parts.push("Freighter");
  if (goal.text) parts.push(goal.text.slice(0, 80));
  return `${parts.join(" / ") || "Any duty"} · same dates`;
}

function goalRowFor(goal, duty) {
  const startParts = isoParts(duty.startDate);
  const endParts = isoParts(duty.endDate);
  const wantedDates = startParts && endParts ? [{ startDate: startParts, endDate: endParts }] : [];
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
  if (goal.open) {
    return {
      status: "open",
      weight: 1,
      reason: "You asked for anything on these same dates."
    };
  }
  const codes = (giver.routeCodes || []).map((code) => String(code).toUpperCase());
  if (goal.routes.length) {
    const wanted = goal.routes.some(
      (route) => codes.includes(route) || String(giver.route || "").toUpperCase().includes(route)
    );
    if (!wanted) return null;
  }
  if (goal.types.includes("EUROPE") && continentForRoute(codes) !== "Europe") return null;
  if (goal.types.includes("FREIGHTER") && !giver.freighter) return null;
  if (goal.routes.length || goal.types.length) {
    return {
      status: "fit",
      weight: 3,
      reason: "The offered duty matches your requested route/type on the same roster dates."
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
  const same = sameDate(outgoingDuty, incomingDuty);
  if (!same) {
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
      pendingReason: null,
      netChange: null
    };
  }

  if (recipient === "A") {
    const preference = assessGoal(evidence.goal, incomingDuty);
    const roster = evidence.roster;
    return {
      recipient,
      preferenceFit: preference?.status || "conflict",
      preferenceReason: preference?.reason || "The offered duty does not match your request.",
      dateFit: "same_roster_dates",
      dateEvidenceLabel: "Same roster dates as the duty you give.",
      rosterFit: roster.status,
      rosterLabel: roster.label,
      rosterReasons: roster.reasons,
      caveats: roster.caveats,
      hardConflict: !preference || roster.status === "conflict",
      pending: roster.status === "unknown" || preference?.status === "ambiguous",
      pendingReason:
        roster.status === "unknown"
          ? roster.reasons[0] || "Your roster needs a check."
          : preference?.status === "ambiguous"
            ? preference.reason
            : null,
      netChange: roster.netChange
    };
  }

  const preference = assessReciprocal(evidence.offer, incomingDuty);
  const date = evidence.date || dateEvidenceFor(evidence.offer);
  return {
    recipient,
    preferenceFit: preference?.status || "conflict",
    preferenceReason: preference?.reason || "The request could not be matched.",
    dateFit: "same_roster_dates",
    dateEvidence: date.dateEvidence,
    dateEvidenceLabel: date.dateEvidenceLabel,
    rosterFit: "external_unchecked",
    rosterLabel: "Same roster dates; adjacent duties are unknown.",
    rosterReasons: [],
    caveats: [`${recipient}’s roster is not available; only the posted duty and request were checked.`],
    hardConflict: !preference,
    pending: preference?.status === "ambiguous",
    pendingReason: preference?.status === "ambiguous" ? "One of the requests could not be interpreted." : null,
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
  const lines = [
    "CrewSouk same-date three-pilot lead",
    `You: give ${route(a)}, get ${route(b)}.`,
    `B (${who(b)}): give ${route(b)}, get ${route(c)}. ${result.assessments.B.dateEvidenceLabel}`,
    `C (${who(c)}): give ${route(c)}, get ${route(a)}. ${result.assessments.C.dateEvidenceLabel}`,
    `You: ${result.assessments.A.rosterLabel}${result.assessments.A.rosterReasons.length ? ` ${result.assessments.A.rosterReasons.join(" ")}` : ""}`,
    "",
    "This is a discovery lead, not an approval. Verify every duty, date and staff number, then request the exchange on the company platform. No execution order is implied."
  ];
  return lines.join("\n");
}

export function buildChains(db, user, { dutyIds = [], goalInput = {}, verified = false, now = new Date() } = {}) {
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
      stats: { selectedDuties: 0, marketOffers: 0, results: 0, pending: 0 },
      freeze: freezeStatus(db, now),
      dateMode: "same",
      note: "Select at least one duty you are willing to offer."
    };
  }

  const placeholders = ids.map(() => "?").join(",");
  const myRows = db
    .prepare(
      `SELECT d.id, d.source_id, d.category, d.duty_code, d.route, d.route_codes_json,
              d.start_date, d.end_date, d.date_precision, d.times_json, d.evidence_json,
              d.uncertain, d.selected,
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
        updatedAt: null,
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
      `SELECT o.id AS offer_id, o.owner_user_id, o.wanted_dates_json, o.wanted_routes_json,
              o.wanted_types_json, o.wanted_text, o.compensation_flag, o.created_at, o.updated_at,
              d.id AS duty_id, d.duty_code, d.route, d.route_codes_json, d.start_date, d.end_date,
              d.date_precision, d.times_json, d.evidence_json,
              src.caption AS source_caption,
              s.normalized_value AS staff_number
       FROM offers o
       JOIN duties d ON d.id = o.duty_id
       JOIN sources src ON src.id = o.source_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND src.archived_at IS NULL
         AND d.category = 'flight' AND d.date_precision = 'full'
         AND d.start_date IS NOT NULL AND d.end_date IS NOT NULL
         AND d.start_date >= ?
         AND o.owner_user_id <> ?
         AND (s.normalized_value IS NULL OR s.normalized_value <> ?)
       ORDER BY o.updated_at DESC, o.id DESC LIMIT 1200`
    )
    .all(minDutyDate, user.id, user.staff_number ?? null);

  const uniqueRows = dedupeMarketRows(marketRows);
  const marketOffers = uniqueRows
    .map((row) => {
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
        wants,
        wantsLabel: requestLabel(wants),
        row
      };
    })
    .filter((offer) => offer.startDate && offer.endDate);

  const offers = [...mine, ...marketOffers];
  const edges = offers.map(() => []);
  for (let i = 0; i < offers.length; i += 1) {
    for (let j = 0; j < offers.length; j += 1) {
      if (i === j) continue;
      const wanter = offers[i];
      const giver = offers[j];
      if (samePilot(wanter, giver)) continue;
      if (!sameDate(wanter, giver)) continue;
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
        if (!sameDate(offers[i], b) || !sameDate(b, c)) continue;
        const key = `${offers[i].key}|${b.key}|${c.key}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const roster = rosterCheck({ ...offers[i], incoming: b });
        const bDate = dateEvidenceFor(b);
        const cDate = dateEvidenceFor(c);
        const aAssessment = assessReceipt({
          recipient: "A",
          outgoingDuty: offers[i],
          incomingDuty: b,
          evidence: { goal: offers[i].goal, roster },
          policy: { mode: "same" }
        });
        const bAssessment = assessReceipt({
          recipient: "B",
          outgoingDuty: b,
          incomingDuty: c,
          evidence: { offer: b, date: bDate },
          policy: { mode: "same" }
        });
        const cAssessment = assessReceipt({
          recipient: "C",
          outgoingDuty: c,
          incomingDuty: offers[i],
          evidence: { offer: c, date: cDate },
          policy: { mode: "same" }
        });
        if (aAssessment.hardConflict || bAssessment.hardConflict || cAssessment.hardConflict) continue;
        const pendingReasons = [
          ...new Set(
            [aAssessment.pendingReason, bAssessment.pendingReason, cAssessment.pendingReason]
              .filter(Boolean)
              .concat(roster.status === "unknown" ? roster.reasons : [])
          )
        ];
        const isPending = Boolean(aAssessment.pending || bAssessment.pending || cAssessment.pending);
        const score =
          e1.weight +
          e2.weight +
          e3.weight +
          (bAssessment.dateEvidence === "requested_dates" ? 1 : 0) +
          (cAssessment.dateEvidence === "requested_dates" ? 1 : 0) +
          (roster.status === "no_visible_clash" ? 1 : 0);
        const result = {
          id: key,
          anchorDutyId: offers[i].dutyId,
          dateMode: "same",
          status: isPending ? "needs_confirmation" : "lead",
          score,
          window: { start: offers[i].startDate, end: offers[i].endDate },
          nodes: [offers[i], b, c].map((offer) => nodeForOffer(offer, { verified })),
          links: [
            { from: b.key, to: offers[i].key, recipient: "A", status: e1.status, reason: e1.reason, speculative: false },
            { from: c.key, to: b.key, recipient: "B", status: e2.status, reason: e2.reason, speculative: false },
            { from: offers[i].key, to: c.key, recipient: "C", status: e3.status, reason: e3.reason, speculative: false }
          ],
          assessments: { A: aAssessment, B: bAssessment, C: cAssessment },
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
  return {
    results,
    pending,
    stats: {
      selectedDuties: mine.length,
      marketOffers: marketOffers.length,
      results: results.length,
      pending: pending.length
    },
    freeze: freezeStatus(db, now),
    dateMode: "same",
    note: "Same roster dates only. Discovery, not approval. Verify on the company platform."
  };
}
