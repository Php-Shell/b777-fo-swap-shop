import { addDays, dayDiff, formatDate, isValidDate } from "./dates.js";
import { continentForRoute } from "../continents.js";
import { isFreighterEvidence } from "../freighters.js";
import { dutyDayLeadKind, dutyShapeInfo, dutyTripBounds, tripShapeLabel } from "../dutyShape.js";
import { currentRosterMonth } from "../rosterMonth.js";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function isoToDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = { year: +iso.slice(0, 4), month: +iso.slice(5, 7), day: +iso.slice(8, 10) };
  return isValidDate(date.year, date.month, date.day) ? date : null;
}

export function eachIsoDate(startIso, endIso) {
  const start = isoToDate(startIso);
  const end = isoToDate(endIso || startIso);
  if (!start || !end) return [];
  const diff = dayDiff(start, end);
  if (diff === null || diff < 0 || diff > 45) return [];
  const dates = [];
  for (let index = 0; index <= diff; index += 1) {
    const date = addDays(start, index);
    dates.push(formatDate(date));
  }
  return dates;
}

function dutyCoversIso(duty, iso) {
  if (!duty.start_date || !duty.end_date) return false;
  return iso >= duty.start_date && iso <= duty.end_date;
}

function userHasRoster(db, userId) {
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM duties WHERE owner_user_id = ? AND kind = 'roster_duty' AND removed = 0 LIMIT 1"
      )
      .get(userId)
  );
}

function isoShift(iso, days) {
  const date = isoToDate(iso);
  if (!date) return null;
  const shifted = addDays(date, days);
  return shifted ? formatDate(shifted) : null;
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function dutyRouteParts(duty) {
  try {
    const evidence = JSON.parse(duty.evidence_json || "{}");
    return evidence?.evidence?.tripGroup?.sourceParts || [];
  } catch {
    return [];
  }
}

const BASE_AIRPORTS = new Set(["DXB", "DWC"]);

// The ordered destinations a trip actually visits, without the home base and
// without consecutive duplicates, so SYD/SYD/SYD stays "SYD" and GIG-EZE-GIG
// stays "GIG, EZE, GIG".
function dutyDestinationCodes(duty) {
  let codes = parseJsonArray(duty.route_codes_json)
    .filter(Boolean)
    .map((code) => String(code).toUpperCase());
  if (!codes.length) {
    for (const part of dutyRouteParts(duty)) {
      for (const code of part.routes || []) {
        if (code) codes.push(String(code).toUpperCase());
      }
    }
  }
  const collapse = (list) => {
    const out = [];
    for (const code of list) {
      if (out[out.length - 1] !== code) out.push(code);
    }
    return out;
  };
  const collapsed = collapse(codes);
  const nonBase = collapse(collapsed.filter((code) => !BASE_AIRPORTS.has(code)));
  return nonBase.length ? nonBase : collapsed;
}

function dutyCodesForDate(duty, iso, index, total) {
  if (!duty) return [];
  const sequence = dutyDestinationCodes(duty);
  if (!sequence.length) return duty.duty_code ? [String(duty.duty_code)] : [];
  if (sequence.length === 1) return [sequence[0]];
  const dayCount = Math.max(total, 1);
  const offset = index >= 0 ? index : 0;
  const codeIndex = Math.min(
    sequence.length - 1,
    Math.floor((offset * sequence.length) / dayCount)
  );
  return [sequence[codeIndex]];
}

function rosterCellLabel(duty) {
  if (!duty) return "Free";
  if (duty.category === "flight") return "Flight";
  if (duty.category === "sim") return "SIM";
  if (duty.category === "sby") return "SBY";
  if (duty.category === "off") return "Off";
  if (duty.category === "training") return "Training";
  if (duty.category === "office") return "Office";
  if (duty.category === "unknown") return "?";
  return "Other";
}

export function buildCalendarPreview(incoming, knownDuties, outgoing) {
  const incomingInfo = dutyShapeInfo(incoming);
  const outgoingInfo = dutyShapeInfo(outgoing);
  const incomingBounds = dutyTripBounds(incoming, incomingInfo);
  const outgoingBounds = dutyTripBounds(outgoing, outgoingInfo);
  const from = isoShift(incomingBounds.start, -1);
  const to = isoShift(incomingBounds.end, 1);
  if (!from || !to) return null;
  const incomingDates = eachIsoDate(incomingBounds.start, incomingBounds.end);
  const outgoingDates = eachIsoDate(outgoingBounds.start, outgoingBounds.end);
  const leadCodes = (kind) => [kind === "sby" ? "SBY" : "REST"];
  const days = [];
  let cursor = from;
  for (let index = 0; index < 60; index += 1) {
    const iso = cursor;
    if (!iso) break;
    const incomingDay = iso >= incomingBounds.start && iso <= incomingBounds.end;
    const incomingLeadKind = incomingDay ? dutyDayLeadKind(incomingInfo, iso) : "flight";
    const incomingCodes = incomingDay
      ? incomingLeadKind !== "flight"
        ? leadCodes(incomingLeadKind)
        : dutyCodesForDate(
            incoming,
            iso,
            incomingDates.indexOf(iso),
            incomingDates.length
          )
      : [];
    const outgoingDay = Boolean(
      outgoingBounds.start &&
        outgoingBounds.end &&
        iso >= outgoingBounds.start &&
        iso <= outgoingBounds.end
    );
    let roster = { category: "free", label: "Free", codes: [], leadKind: null };
    if (outgoingDay) {
      const outgoingLeadKind = dutyDayLeadKind(outgoingInfo, iso);
      roster = {
        category: "outgoing",
        label: "Swap",
        leadKind: outgoingLeadKind !== "flight" ? outgoingLeadKind : null,
        codes:
          outgoingLeadKind !== "flight"
            ? leadCodes(outgoingLeadKind)
            : dutyCodesForDate(
                outgoing,
                iso,
                outgoingDates.indexOf(iso),
                outgoingDates.length
              )
      };
    } else {
      const covering = knownDuties.filter(
        (duty) => Number(duty.id) !== Number(outgoing.id) && dutyCoversIso(duty, iso)
      );
      const nonOff = covering.find(
        (duty) => duty.category !== "off" && duty.category !== "unknown"
      );
      const unknown = covering.find((duty) => duty.category === "unknown");
      const off = covering.find((duty) => duty.category === "off");
      const rosterDuty = nonOff || unknown || off || null;
      if (rosterDuty) {
        const rosterDates = eachIsoDate(rosterDuty.start_date, rosterDuty.end_date);
        const rosterInfo = dutyShapeInfo(rosterDuty);
        const rosterLeadKind = dutyDayLeadKind(rosterInfo, iso);
        roster = {
          category: nonOff ? nonOff.category : rosterDuty.category === "unknown" ? "unknown" : "off",
          label: rosterCellLabel(rosterDuty),
          leadKind: rosterLeadKind !== "flight" ? rosterLeadKind : null,
          codes:
            rosterLeadKind !== "flight"
              ? leadCodes(rosterLeadKind)
              : dutyCodesForDate(
                  rosterDuty,
                  iso,
                  rosterDates.indexOf(iso),
                  rosterDates.length
                )
        };
      }
    }
    days.push({
      date: iso,
      incoming: incomingDay,
      incomingKind: incomingDay ? incomingLeadKind : null,
      incomingCodes,
      roster
    });
    if (iso === to) break;
    cursor = isoShift(iso, 1);
  }
  return {
    days,
    startDate: from,
    endDate: to,
    incomingShape: incomingInfo.tripShape,
    outgoingShape: outgoingInfo.tripShape,
    incomingShapeLabel: tripShapeLabel(incomingInfo.tripShape),
    outgoingShapeLabel: tripShapeLabel(outgoingInfo.tripShape),
    incomingLeadIn: incomingInfo.leadIn,
    outgoingLeadIn: outgoingInfo.leadIn
  };
}

function displayDate(iso) {
  const date = isoToDate(iso);
  if (!date) return iso;
  return `${date.day} ${MONTH_NAMES[date.month - 1]}`;
}

function describeDuty(duty) {
  if (!duty) return "duty";
  const bits = [];
  if (duty.duty_code) bits.push(duty.duty_code);
  if (duty.route) bits.push(duty.route);
  return bits.length ? bits.join(" ") : duty.category || "duty";
}

function rangeIntersects(isoStart, isoEnd, wanted) {
  const wantedStart = wanted.startDate;
  const wantedEnd = wanted.endDate || wanted.startDate;
  if (!wantedStart || !wantedEnd) return null;
  if (!wantedStart.year || !wantedEnd.year) return "missing_year";
  const wantedStartIso = formatDate(wantedStart);
  const wantedEndIso = formatDate(wantedEnd);
  if (!wantedStartIso || !wantedEndIso) return null;
  return isoStart <= wantedEndIso && isoEnd >= wantedStartIso;
}

function wantedRouteMatches(duty, wantedRoutes) {
  if (!wantedRoutes?.length) return null;
  const codes = new Set(
    (() => {
      try {
        return JSON.parse(duty.route_codes_json || "[]");
      } catch {
        return [];
      }
    })()
  );
  if (!codes.size) return null;
  return wantedRoutes.some((route) => {
    const wantedCodes = String(route)
      .toUpperCase()
      .split(/\s*(?:–|—|-|→|>|\/)\s*/)
      .filter(Boolean);
    return wantedCodes.some((code) => codes.has(code));
  });
}

function parseWantedTypes(offer) {
  try {
    const types = JSON.parse(offer?.wanted_types_json || "[]");
    return Array.isArray(types)
      ? types.map((type) => String(type).toUpperCase()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function dutyFlightType(duty) {
  try {
    const evidence = JSON.parse(duty?.evidence_json || "{}");
    return evidence.flightType || evidence.evidence?.flightType || null;
  } catch {
    return null;
  }
}

function evaluateWantedTypes({ offer, outgoing }) {
  const wantedTypes = parseWantedTypes(offer);
  if (!wantedTypes.length) return null;
  const label = wantedTypes.join("/");
  const outgoingType = dutyFlightType(outgoing);
  if (!outgoingType) {
    return {
      status: "missing",
      reason: `The poster wants ${label}. Your selected duty's TA/LO type is not confirmed; check it in My roster.`,
      wantedTypes
    };
  }
  const normalized = new Set(
    wantedTypes.map((type) => (type === "NTA" ? "TA" : type))
  );
  if (!normalized.has(outgoingType)) {
    return {
      status: "conflict",
      reason: `The poster wants ${label}, but your selected duty is ${outgoingType}.`,
      wantedTypes
    };
  }
  if (wantedTypes.every((type) => type === "NTA")) {
    return {
      status: "possible",
      reason:
        "The poster wants NTA (night turnaround). Night timings are not confirmed yet, so check the official times.",
      wantedTypes
    };
  }
  return {
    status: "fit",
    reason: `Your selected duty is ${outgoingType}, matching the requested ${label}.`,
    wantedTypes
  };
}

function monthDayKey(date) {
  if (!date) return null;
  return `${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

export function dutySatisfiesWanted({
  duty,
  wantedDates = [],
  wantedRoutes = [],
  wantedTypes = []
} = {}) {
  if (!duty) return { status: "missing", reason: "No duty to compare." };
  const dates = Array.isArray(wantedDates) ? wantedDates : [];
  const routes = Array.isArray(wantedRoutes) ? wantedRoutes : [];
  const types = Array.isArray(wantedTypes)
    ? wantedTypes.map((type) => String(type).toUpperCase()).filter(Boolean)
    : [];
  if (!dates.length && !routes.length && !types.length) {
    return {
      status: "missing",
      reason: "The poster did not state a structured date, route, or flight type request."
    };
  }
  if (!duty.start_date || !duty.end_date) {
    return { status: "missing", reason: "The offered duty dates are incomplete." };
  }
  if (dates.length) {
    let matched = false;
    let conflicted = false;
    for (const wanted of dates) {
      const result = rangeIntersects(duty.start_date, duty.end_date, wanted);
      if (result === "missing_year") {
        const startKey = monthDayKey(wanted.startDate);
        const endKey = monthDayKey(wanted.endDate || wanted.startDate);
        if (startKey && endKey) {
          const dutyStart = duty.start_date.slice(5);
          const dutyEnd = duty.end_date.slice(5);
          if (dutyStart <= endKey && dutyEnd >= startKey) matched = true;
          else conflicted = true;
        }
      } else if (result === true) {
        matched = true;
      } else if (result === false) {
        conflicted = true;
      }
    }
    if (!matched) {
      return {
        status: conflicted ? "conflict" : "missing",
        reason: "The offered dates do not match the requested dates."
      };
    }
  }
  if (routes.length) {
    const routeMatch = wantedRouteMatches(duty, routes);
    if (routeMatch === null) {
      return { status: "missing", reason: "The offered duty has no readable route to compare." };
    }
    if (!routeMatch) {
      return {
        status: "conflict",
        reason: `The offered route does not match the requested ${routes.join(" or ")}.`
      };
    }
  }
  if (types.length) {
    const offeredType = dutyFlightType(duty);
    const label = types.join("/");
    if (!offeredType) {
      return {
        status: "missing",
        reason: `The offered duty's TA/LO type is not confirmed for the requested ${label}.`
      };
    }
    const normalized = new Set(types.map((type) => (type === "NTA" ? "TA" : type)));
    if (!normalized.has(offeredType)) {
      return {
        status: "conflict",
        reason: `The offered duty is ${offeredType}, but the poster wants ${label}.`
      };
    }
    if (types.every((type) => type === "NTA")) {
      return {
        status: "possible",
        reason:
          "The poster wants NTA (night turnaround); night timings are not confirmed, so check the official times."
      };
    }
  }
  return {
    status: "fit",
    reason: "The offered duty matches the requested dates, route, and flight type."
  };
}

export function evaluateIncomingAgainstRoster({ incoming, knownDuties, outgoing, coverage = null }) {
  const dates = eachIsoDate(incoming.start_date, incoming.end_date);
  if (!dates.length) {
    return { status: "missing", dates: [], reason: "Incoming dates are incomplete." };
  }
  const removedRanges = outgoing
    ? new Set(eachIsoDate(outgoing.start_date, outgoing.end_date))
    : new Set();
  const incomingSet = new Set(dates);
  const outgoingWithinIncoming = Boolean(
    outgoing && removedRanges.size && [...removedRanges].every((iso) => incomingSet.has(iso))
  );
  const incomingWithinOutgoing = Boolean(
    outgoing && dates.length && dates.every((iso) => removedRanges.has(iso))
  );
  const conflicts = [];
  const missing = [];
  const unknown = [];
  let visibility = 0;
  let offCoverage = 0;
  for (const iso of dates) {
    const covering = knownDuties.filter((duty) => duty.id !== outgoing?.id && dutyCoversIso(duty, iso));
    if (covering.length) {
      const unknownDuty = covering.find((duty) => duty.category === "unknown");
      const nonOff = covering.filter((duty) => duty.category !== "off" && duty.category !== "unknown");
      if (nonOff.length) {
        const duty = nonOff[0];
        conflicts.push(
          `This duty would replace your ${duty.category === "sim" ? "SIM" : describeDuty(duty)} on ${displayDate(iso)}`
        );
      } else if (unknownDuty) {
        unknown.push(`${displayDate(iso)} is marked with an unclear duty`);
      } else {
        offCoverage += 1;
        visibility += 1;
      }
    } else if (removedRanges.has(iso)) {
      visibility += 1;
    } else if (
      coverage?.start &&
      coverage?.end &&
      iso >= coverage.start &&
      iso <= coverage.end
    ) {
      visibility += 1;
    } else {
      missing.push(displayDate(iso));
    }
  }
  if (conflicts.length) {
    return {
      status: "conflict",
      dates,
      visibility,
      reason: conflicts[0],
      details: conflicts
    };
  }
  if (offCoverage && offCoverage === dates.length) {
    return {
      status: "conflict",
      dates,
      visibility,
      reason: "This duty would eat your days off.",
      details: ["This duty would eat your days off."]
    };
  }
  if (missing.length) {
    return {
      status: "missing",
      dates,
      visibility,
      reason: `${missing.slice(0, 2).join(", ")} ${missing.length === 1 ? "is" : "are"} not visible on your roster`,
      details: missing
    };
  }
  if (unknown.length) {
    return {
      status: "missing",
      dates,
      visibility,
      reason: unknown[0],
      details: unknown
    };
  }
  if (outgoing) {
    if (outgoingWithinIncoming) {
      if (offCoverage > 0) {
        return {
          status: "possible",
          dates,
          visibility,
          reason: "This fits only by using your days off, so it is a possible fit.",
          details: ["This duty would use your days off."]
        };
      }
      return {
        status: "fit",
        dates,
        visibility,
        reason:
          removedRanges.size === dates.length
            ? "Your outgoing duty matches the incoming duty dates."
            : "Your outgoing duty fits inside the incoming trip."
      };
    }
    if (incomingWithinOutgoing) {
      return {
        status: "possible",
        dates,
        visibility,
        reason: "The incoming duty fits inside your outgoing duty, so it is a possible fit."
      };
    }
    if (offCoverage > 0) {
      return {
        status: "possible",
        dates,
        visibility,
        reason: "This fits only by using your days off, so it is a possible fit.",
        details: ["This duty would use your days off."]
      };
    }
    return {
      status: "possible",
      dates,
      visibility,
      reason: "This is not a day-for-day containment fit."
    };
  }
  return {
    status: "fit",
    dates,
    visibility,
    reason: "The incoming dates are free of known conflicting duties after removing your selected outgoing duty."
  };
}

function requestedDayLabel(value) {
  if (value && typeof value === "object") {
    const month = Number(value.month);
    const day = Number(value.day);
    if (!month || !day) return "";
    const label = `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}`;
    return value.year ? `${label}/${value.year}` : label;
  }
  const text = String(value || "");
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const short = text.match(/^(\d{2})-(\d{2})$/);
  return short ? `${short[2]}/${short[1]}` : text;
}

function wantedPreferencesFromText(text) {
  const value = String(text || "").toLowerCase();
  if (!value) return [];
  const prefs = new Set();
  if (/\b(anything|whatever)\b|\bsomething else\b|\bany duty\b|\bany trip\b|\bany offer\b/.test(value)) {
    prefs.add("any");
  }
  if (/(?:^|[^a-z])(?:eu|europe|european)(?:[^a-z]|$)/.test(value)) prefs.add("europe");
  if (/\bfreight(?:er)?\b/.test(value)) prefs.add("freighter");
  if (/\bearlier\b|\bbefore\b/.test(value)) prefs.add("earlier");
  if (/\bshorter\b|\bfewer\b/.test(value)) prefs.add("shorter");
  if (/\bextend\b[^.]{0,24}\bleave\b|\bleave\b[^.]{0,24}\bextend\b/.test(value)) {
    prefs.add("extend_leave");
  }
  return [...prefs];
}

function wantedSummary(offer) {
  const parts = [];
  const raw = String(offer?.wanted_text || "").replace(/\s+/g, " ").trim();
  if (raw) {
    const quote = raw.length > 120 ? `${raw.slice(0, 117)}…` : raw;
    parts.push(`Poster wrote “${quote}”`);
  }
  const dates = parseJsonArray(offer?.wanted_dates_json).filter(Boolean);
  const labels = dates
    .map((entry) => {
      const start = requestedDayLabel(entry.start || entry.startDate);
      const end = requestedDayLabel(entry.end || entry.endDate || entry.start || entry.startDate);
      return start && end && start !== end ? `${start}–${end}` : start || end;
    })
    .filter(Boolean);
  if (labels.length) parts.push(`dates ${labels.join(", ")}`);
  const routes = parseJsonArray(offer?.wanted_routes_json).filter(Boolean).map(String);
  if (routes.length) parts.push(`routes ${routes.join("/")}`);
  const types = parseWantedTypes(offer);
  if (types.length) parts.push(`type ${types.join("/")}`);
  const prefs = wantedPreferencesFromText(raw);
  if (prefs.includes("europe") && !routes.length) parts.push("Europe");
  if (prefs.includes("freighter")) parts.push("freighter");
  if (prefs.includes("earlier")) parts.push("earlier");
  if (prefs.includes("shorter")) parts.push("shorter");
  if (prefs.includes("extend_leave")) parts.push("extend leave");
  return parts.join(" · ");
}

function hasWantedRequest(offer) {
  return Boolean(
    String(offer?.wanted_text || "").trim() ||
      parseJsonArray(offer?.wanted_dates_json).length ||
      parseJsonArray(offer?.wanted_routes_json).length ||
      parseWantedTypes(offer).length
  );
}

function outgoingLabel(outgoing) {
  if (!outgoing) return "your outgoing duty";
  const route = outgoing.route ? ` ${outgoing.route}` : "";
  const start = requestedDayLabel(outgoing.start_date);
  const end = requestedDayLabel(outgoing.end_date || outgoing.start_date);
  const range = start && end && start !== end ? `${start}–${end}` : start || end;
  return `your outgoing duty${route}${range ? ` (${range})` : ""}`;
}

export function evaluateReciprocal({ offer, outgoing }) {
  const wantedDates = parseJsonArray(offer.wanted_dates_json).filter(Boolean);
  const wantedRoutes = parseJsonArray(offer.wanted_routes_json).filter(Boolean).map(String);
  const wantedTypes = parseWantedTypes(offer);
  const rawText = String(offer.wanted_text || "").trim();
  const prefs = wantedPreferencesFromText(rawText);
  const hasWanted = Boolean(rawText || wantedDates.length || wantedRoutes.length || wantedTypes.length);
  if (!hasWanted) {
    return {
      status: "fit",
      reason: "The poster did not state a specific request, so any outgoing duty matches."
    };
  }
  if (!outgoing.start_date || !outgoing.end_date) {
    return { status: "missing", reason: "Your outgoing duty date is incomplete." };
  }
  const landsOnly = /\blands?\b|\blanding\b/i.test(rawText);
  if (wantedDates.length) {
    if (landsOnly) {
      const endsOn = wantedDates.some((wanted) => {
        const start = wanted.start;
        const end = wanted.end || wanted.start;
        return outgoing.end_date === start || outgoing.end_date === end;
      });
      return endsOn
        ? {
            status: "fit",
            reason: `The poster wants a trip that lands on the requested date, and ${outgoingLabel(outgoing)} does.`
          }
        : {
            status: "conflict",
            reason: `The poster wants a trip that lands on the requested date, but ${outgoingLabel(outgoing)} does not.`
          };
    }
    let anyMissingYear = false;
    let matched = false;
    let conflict = false;
    for (const wanted of wantedDates) {
      const result = rangeIntersects(outgoing.start_date, outgoing.end_date, wanted);
      if (result === "missing_year") {
        anyMissingYear = true;
        const wantedStart = wanted.startDate;
        const wantedEnd = wanted.endDate || wanted.startDate;
        if (wantedStart && wantedEnd) {
          const outgoingStart = outgoing.start_date.slice(5);
          const outgoingEnd = outgoing.end_date.slice(5);
          const startKey = `${String(wantedStart.month).padStart(2, "0")}-${String(wantedStart.day).padStart(2, "0")}`;
          const endKey = `${String(wantedEnd.month).padStart(2, "0")}-${String(wantedEnd.day).padStart(2, "0")}`;
          if (outgoingStart <= endKey && outgoingEnd >= startKey) matched = true;
        }
      } else if (result === true) {
        matched = true;
      } else if (result === false) {
        conflict = true;
      }
    }
    if (anyMissingYear) {
      return {
        status: "missing",
        reason: matched
          ? "Your duty matches the requested month/day, but the poster did not state a year."
          : "The requested year is not stated, so the reciprocal date cannot be confirmed."
      };
    }
    if (!matched && conflict) {
      return {
        status: "conflict",
        reason: `${outgoingLabel(outgoing)} does not fall on the requested date.`
      };
    }
    if (!matched) {
      return { status: "missing", reason: "The requested dates could not be interpreted." };
    }
  }
  if (wantedRoutes.length) {
    const routeMatch = wantedRouteMatches(outgoing, wantedRoutes);
    if (routeMatch === null) {
      return { status: "missing", reason: "Your outgoing duty has no readable route to compare." };
    }
    if (!routeMatch) {
      return {
        status: "conflict",
        reason: `${outgoingLabel(outgoing)} is not the requested ${wantedRoutes.join(" or ")}.`
      };
    }
  }
  const typeResult = evaluateWantedTypes({ offer, outgoing });
  if (typeResult?.status === "conflict" || typeResult?.status === "missing") {
    return {
      status: typeResult.status,
      reason: typeResult.reason,
      typeStatus: typeResult.status,
      typeReason: typeResult.reason,
      wantedTypes
    };
  }
  if (typeResult?.status === "possible") {
    return {
      status: "possible",
      reason: typeResult.reason,
      typeStatus: "possible",
      typeReason: typeResult.reason,
      wantedTypes
    };
  }
  if (!wantedDates.length && !wantedRoutes.length && !wantedTypes.length && prefs.length) {
    if (prefs.includes("any") || prefs.includes("extend_leave")) {
      return {
        status: "fit",
        reason: prefs.includes("extend_leave")
          ? "The poster is open to anything that extends their leave."
          : "The poster is open to any duty."
      };
    }
    const matched = [];
    const unmatched = [];
    const routeCodes = parseJsonArray(outgoing.route_codes_json).map((code) =>
      String(code).toUpperCase()
    );
    if (prefs.includes("europe")) {
      (continentForRoute(routeCodes) === "Europe" ? matched : unmatched).push("a Europe flight");
    }
    if (prefs.includes("freighter")) {
      const isFreighter =
        routeCodes.includes("DWC") || isFreighterEvidence(outgoing.evidence_json);
      (isFreighter ? matched : unmatched).push("a freighter (DWC)");
    }
    if (prefs.includes("earlier")) {
      (offer.start_date && outgoing.start_date < offer.start_date ? matched : unmatched).push(
        "something earlier"
      );
    }
    if (prefs.includes("shorter")) {
      const outgoingDays = eachIsoDate(outgoing.start_date, outgoing.end_date).length;
      const wantedDays = eachIsoDate(offer.start_date, offer.end_date).length;
      (outgoingDays && wantedDays && outgoingDays < wantedDays ? matched : unmatched).push(
        "a shorter trip"
      );
    }
    if (matched.length) {
      return {
        status: "fit",
        reason: `The poster asked for ${matched.join(" or ")}, and ${outgoingLabel(outgoing)} matches.`
      };
    }
    if (unmatched.length) {
      return {
        status: "conflict",
        reason: `The poster asked for ${unmatched.join(" or ")}, but ${outgoingLabel(outgoing)} does not match.`
      };
    }
  }
  if (!wantedDates.length && !wantedRoutes.length && !wantedTypes.length && rawText) {
    return {
      status: "missing",
      reason: `The poster wrote “${rawText.slice(0, 140)}”; we could not map it to specific dates, routes, or a flight type.`
    };
  }
  return {
    status: "fit",
    reason: wantedTypes.length
      ? wantedDates.length || wantedRoutes.length
        ? "Your outgoing duty fits the poster's stated dates, route, and flight type request."
        : "Your outgoing duty matches the poster's requested flight type."
      : wantedDates.length || wantedRoutes.length
        ? "Your outgoing duty fits the poster's stated dates and route request."
        : "Your outgoing duty matches the poster's request.",
    typeStatus: typeResult?.status || null,
    typeReason: typeResult?.reason || null,
    wantedTypes
  };
}

function rosterDayKind(knownDuties, outgoing, iso) {
  if (!iso) return "free";
  const covering = knownDuties.filter(
    (duty) => Number(duty.id) !== Number(outgoing?.id) && dutyCoversIso(duty, iso)
  );
  if (!covering.length) return "free";
  if (covering.some((duty) => duty.category !== "off" && duty.category !== "unknown")) return "duty";
  if (covering.some((duty) => duty.category === "unknown")) return "unknown";
  return "off";
}

function factorStatus(status) {
  if (status === "fit") return "fit";
  if (status === "conflict") return "conflict";
  return "possible";
}

function buildSwapFactors({ offer, outgoing, incoming, reciprocal, knownDuties }) {
  const factors = [
    {
      key: "dates",
      label: "Date containment",
      status: factorStatus(incoming.status),
      detail:
        incoming.status === "fit"
          ? "The incoming dates clear once your selected outgoing duty is removed."
          : incoming.reason
    },
    {
      key: "requested",
      label: "Requested duty",
      status: factorStatus(reciprocal.status),
      detail: (() => {
        if (!hasWantedRequest(offer)) {
          return "No specific request was stated, so any outgoing duty fits.";
        }
        const summary = wantedSummary(offer);
        const conclusion =
          reciprocal.status === "fit"
            ? reciprocal.reason || "your outgoing duty matches."
            : reciprocal.reason || "no specific match could be confirmed.";
        return summary ? `${summary} — ${conclusion}` : conclusion;
      })()
    }
  ];
  if (reciprocal.wantedTypes?.length) {
    factors.splice(2, 0, {
      key: "flight-type",
      label: "Flight type",
      status: factorStatus(reciprocal.typeStatus || "missing"),
      detail:
        reciprocal.typeReason ||
        `The poster requested ${reciprocal.wantedTypes.join("/")}.`
    });
  }
  const offDays = eachIsoDate(offer.start_date, offer.end_date).filter(
    (iso) => rosterDayKind(knownDuties, outgoing, iso) === "off"
  ).length;
  const before = rosterDayKind(knownDuties, outgoing, isoShift(offer.start_date, -1));
  const after = rosterDayKind(knownDuties, outgoing, isoShift(offer.end_date, 1));
  const phrases = { free: "free", off: "an off day", duty: "a duty", unknown: "an unclear duty" };
  const adjacency = `The day before is ${phrases[before]}; the day after is ${phrases[after]}.`;
  factors.push({
    key: "off-days",
    label: "Days off",
    status: offDays > 0 ? "possible" : "fit",
    detail:
      offDays > 0
        ? `${offDays} day${offDays === 1 ? "" : "s"} of this swap fall on days off. ${adjacency}`
        : `No days off are used by this swap. ${adjacency}`
  });
  return factors;
}

function sentence(text) {
  const value = String(text || "").trim();
  if (!value) return "";
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

export function evaluateOfferForUser(db, offerId, userId) {
  const hasRoster = userHasRoster(db, userId);
  const offer = db
    .prepare(
      `SELECT o.*, d.*, o.id AS offer_id, d.id AS duty_row_id
       FROM offers o LEFT JOIN duties d ON d.id = o.duty_id
       WHERE o.id = ?`
    )
    .get(offerId);
  if (!offer) {
    return {
      verdict: "possible",
      label: "Possible — missing information",
      reason: "Offer not found.",
      hasRoster
    };
  }
  if (!offer.duty_row_id) {
    return {
      verdict: "possible",
      label: "Possible — missing information",
      reason: "The offer has no selected duty.",
      dateFit: false,
      reciprocalFit: false,
      hasRoster
    };
  }
  if (!offer.start_date || !offer.end_date) {
    return {
      verdict: "possible",
      label: "Possible — missing information",
      reason: "The offered dates are not confirmed, so a fit cannot be claimed.",
      dateFit: false,
      reciprocalFit: false,
      hasRoster
    };
  }
  const currentMonthStart = `${currentRosterMonth()}-01`;
  const outgoingDuties = db
    .prepare(
      `SELECT * FROM duties WHERE owner_user_id = ? AND kind = 'roster_duty'
       AND selected = 1 AND removed = 0 AND start_date >= ? ORDER BY start_date, id`
    )
    .all(userId, currentMonthStart);
  if (!outgoingDuties.length) {
    return {
      verdict: "possible",
      label: "Possible — missing information",
      reason: hasRoster
        ? "Select an outgoing duty in My roster to check this offer."
        : "Upload your roster to see which duties would potentially fit.",
      dateFit: false,
      reciprocalFit: false,
      hasRoster
    };
  }
  const knownDuties = db
    .prepare(
      `SELECT * FROM duties WHERE owner_user_id = ? AND kind = 'roster_duty' AND removed = 0`
    )
    .all(userId);
  const coverage = db
    .prepare(
      `SELECT MIN(coverage_start) AS start, MAX(coverage_end) AS end
       FROM personal_rosters WHERE user_id = ? AND status = 'parsed'`
    )
    .get(userId);
  const evaluations = [];
  for (const outgoing of outgoingDuties) {
    const incoming = evaluateIncomingAgainstRoster({
      incoming: offer,
      knownDuties,
      outgoing,
      coverage
    });
    const reciprocal = evaluateReciprocal({ offer, outgoing });
    let verdict = "possible";
    if (incoming.status === "conflict" || reciprocal.status === "conflict") verdict = "conflict";
    else if (incoming.status === "fit" && reciprocal.status === "fit") verdict = "fit";
    const reasons = [];
    if (incoming.status === "fit") reasons.push("Your outgoing duty is removed before checking the incoming dates.");
    else reasons.push(incoming.reason);
    if (reciprocal.status === "fit") reasons.push(reciprocal.reason);
    else reasons.push(reciprocal.reason);
    evaluations.push({
      outgoingDutyId: outgoing.id,
      outgoing: {
        id: outgoing.id,
        dutyCode: outgoing.duty_code,
        route: outgoing.route,
        startDate: outgoing.start_date,
        endDate: outgoing.end_date,
        category: outgoing.category
      },
      dateFit: incoming.status === "fit",
      dateFitStatus: incoming.status,
      reciprocalFit: reciprocal.status === "fit",
      reciprocalFitStatus: reciprocal.status,
      verdict,
      label:
        verdict === "fit"
          ? "Fits known dates and stated request"
          : verdict === "conflict"
            ? "Conflict"
            : "Possible — missing information",
      reason: reasons.filter(Boolean).map(sentence).join(" "),
      reasons,
      factors: buildSwapFactors({ offer, outgoing, incoming, reciprocal, knownDuties }),
      hasRoster: true,
      calendarPreview: buildCalendarPreview(offer, knownDuties, outgoing)
    });
  }
  const rank = { fit: 3, possible: 2, conflict: 1 };
  // When several selected outgoing duties tie on verdict, show the one whose
  // dates actually fit (and whose request matches) instead of the oldest duty.
  evaluations.sort(
    (a, b) =>
      rank[b.verdict] - rank[a.verdict] ||
      Number(b.dateFit) - Number(a.dateFit) ||
      Number(b.reciprocalFit) - Number(a.reciprocalFit) ||
      a.outgoingDutyId - b.outgoingDutyId
  );
  return evaluations[0];
}

export function evaluateOfferAllOutgoing(db, offerId, userId) {
  const offer = db.prepare("SELECT id FROM offers WHERE id = ?").get(offerId);
  if (!offer) return [];
  const outgoing = db
    .prepare(
      "SELECT id FROM duties WHERE owner_user_id = ? AND kind = 'roster_duty' AND selected = 1 AND removed = 0"
    )
    .all(userId);
  const results = [];
  for (const duty of outgoing) {
    const result = evaluateOfferForUser(db, offerId, userId);
    if (result.outgoingDutyId === duty.id) results.push(result);
  }
  return results;
}
