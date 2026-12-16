import { flightDateForDuty } from "./marketTime.js";

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

function parseEvidence(evidence) {
  if (!evidence) return {};
  if (typeof evidence === "string") {
    try {
      const parsed = JSON.parse(evidence || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof evidence === "object" ? evidence : {};
}

function evidenceLayers(evidence) {
  const parsed = parseEvidence(evidence);
  const layers = [];
  if (parsed && typeof parsed === "object") {
    layers.push(parsed);
    if (parsed.evidence && typeof parsed.evidence === "object") {
      layers.push(parsed.evidence);
      if (parsed.evidence.evidence && typeof parsed.evidence.evidence === "object") {
        layers.push(parsed.evidence.evidence);
      }
    }
  }
  return layers;
}

function shiftIso(iso, days) {
  if (!DATE_KEY.test(String(iso || ""))) return "";
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function isoDates(startIso, endIso) {
  const out = [];
  if (!DATE_KEY.test(String(startIso || "")) || !DATE_KEY.test(String(endIso || "")) || startIso > endIso) {
    return out;
  }
  let cursor = startIso;
  for (let index = 0; index < 60 && cursor <= endIso; index += 1) {
    out.push(cursor);
    cursor = shiftIso(cursor, 1);
  }
  return out;
}

function markerDates(marker) {
  if (!marker) return [];
  const start = DATE_KEY.test(String(marker.startDate || "")) ? String(marker.startDate) : "";
  const end = DATE_KEY.test(String(marker.endDate || "")) ? String(marker.endDate) : start;
  return start ? isoDates(start, end) : [];
}

export function dutyMarkers(duty) {
  const layers = evidenceLayers(duty?.evidence_json ?? duty?.evidence);
  const before = new Map();
  const after = new Map();
  const explicitFlightEnd = layers
    .map((layer) => String(layer.flightEndDate || ""))
    .find((value) => DATE_KEY.test(value));
  for (const layer of layers) {
    for (const [key, kind] of [
      ["restDayBefore", "rest"],
      ["standby", "sby"]
    ]) {
      for (const date of markerDates(layer[key])) {
        if (!before.has(date)) before.set(date, kind);
      }
    }
    for (const [key, kind] of [
      ["restDayAfter", "rest"],
      ["standbyAfter", "sby"]
    ]) {
      for (const date of markerDates(layer[key])) {
        if (!after.has(date)) after.set(date, kind);
      }
    }
  }
  return { before, after, explicitFlightEnd: explicitFlightEnd || null };
}

export function dutyShapeInfo(duty) {
  const startDate = duty?.start_date || duty?.startDate || null;
  const endDate = duty?.end_date || duty?.endDate || null;
  if (!DATE_KEY.test(String(startDate || ""))) {
    return {
      flightStartDate: null,
      flightEndDate: null,
      leadIn: null,
      leadOut: null,
      leadInTypes: [],
      leadOutTypes: [],
      tripShape: "flight",
      markerMap: { before: new Map(), after: new Map() }
    };
  }
  const evidence = duty?.evidence_json ?? duty?.evidence;
  const flightStartDate = flightDateForDuty({
    startDate,
    endDate: endDate || startDate,
    evidence_json: typeof evidence === "string" ? evidence : undefined,
    evidence: typeof evidence === "string" ? undefined : evidence
  });
  const { before, after, explicitFlightEnd } = dutyMarkers({ ...duty, evidence_json: evidence, evidence });
  const beforeDates = [...before.keys()].filter((date) => date < flightStartDate).sort();
  const afterDatesRaw = [...after.keys()].filter((date) => date > flightStartDate).sort();
  const markerFlightEnd = afterDatesRaw.length
    ? shiftIso(afterDatesRaw[0], -1)
    : endDate && endDate >= flightStartDate
      ? endDate
      : flightStartDate;
  const flightEndDate =
    explicitFlightEnd && explicitFlightEnd >= flightStartDate ? explicitFlightEnd : markerFlightEnd;
  const afterDates = [...after.keys()].filter((date) => date > flightEndDate).sort();

  const orderedTypes = (dates, map) => {
    const types = [];
    for (const date of dates) {
      const kind = map.get(date);
      if (kind && !types.includes(kind)) types.push(kind);
    }
    return types;
  };
  const leadInTypes = orderedTypes(beforeDates, before);
  if (!leadInTypes.length && startDate < flightStartDate) leadInTypes.push("rest");
  const leadOutTypes = orderedTypes(afterDates, after);
  if (!leadOutTypes.length && endDate && endDate > flightEndDate) leadOutTypes.push("rest");
  const leadIn = leadInTypes.length ? leadInTypes.join("+") : null;
  const leadOut = leadOutTypes.length ? leadOutTypes.join("+") : null;
  return {
    flightStartDate,
    flightEndDate,
    leadIn,
    leadOut,
    leadInTypes,
    leadOutTypes,
    tripShape: [...leadInTypes, "flight", ...leadOutTypes].join("+"),
    markerMap: { before, after }
  };
}

export function dutyTripBounds(duty, info = dutyShapeInfo(duty)) {
  const dates = [];
  const push = (value) => {
    const text = String(value || "");
    if (DATE_KEY.test(text) && !dates.includes(text)) dates.push(text);
  };
  push(duty?.start_date || duty?.startDate);
  push(duty?.end_date || duty?.endDate);
  push(info?.flightStartDate);
  push(info?.flightEndDate);
  for (const date of info?.markerMap?.before?.keys?.() || []) push(date);
  for (const date of info?.markerMap?.after?.keys?.() || []) push(date);
  if (!dates.length) return { start: null, end: null };
  dates.sort();
  return { start: dates[0], end: dates[dates.length - 1] };
}

export function dutyDayLeadKind(info, iso) {
  if (!info || !iso) return "flight";
  if (info.markerMap?.before?.has(iso)) {
    return info.markerMap.before.get(iso) === "sby" ? "sby" : "rest";
  }
  if (info.markerMap?.after?.has(iso)) {
    return info.markerMap.after.get(iso) === "sby" ? "sby" : "rest";
  }
  if (info.flightStartDate && iso < info.flightStartDate) return "rest";
  if (info.flightEndDate && iso > info.flightEndDate) return "rest";
  return "flight";
}

export function tripShapeLabel(shape) {
  const value = String(shape || "flight");
  return value
    .split("+")
    .map((part) => {
      if (part === "sby") return "SBY";
      if (part === "rest") return "Rest";
      if (part === "flight") return "flight";
      return part;
    })
    .join(" + ")
    .replace(/^./, (character) => character.toUpperCase());
}
