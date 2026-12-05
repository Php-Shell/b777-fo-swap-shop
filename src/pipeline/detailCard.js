import { isValidDate, monthNumber } from "./dates.js";

function normalizeSpace(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

export function parseTripDetailCard(ocrResult, parsed, referenceDate = null) {
  const lines = Array.isArray(ocrResult?.lines) ? ocrResult.lines : [];
  const tokens = Array.isArray(ocrResult?.tokens) ? ocrResult.tokens : [];
  const text = normalizeSpace(
    (lines.length ? lines : tokens).map((item) => item.text).join(" ")
  );
  if (!text) return null;

  const operating = text.match(/\boperating\s+(?:ek\s*)?0*(\d{2,5})\b/i);
  const codeRoute = text.match(/\b0*(\d{2,5})\s*-\s*([A-Z]{3})\b/);
  const flightNumber = (operating?.[1] || codeRoute?.[1] || "").replace(/^0+(?=\d)/, "") || null;
  const destination = codeRoute?.[2] && !["DXB", "DWC"].includes(codeRoute[2])
    ? codeRoute[2]
    : null;
  const routeLine = lines.find((line) => /^[A-Z]{3}\s+[A-Z]{3}$/.test(normalizeSpace(line.text)));
  const routeCodes = routeLine ? normalizeSpace(routeLine.text).split(" ") : [];
  const routeDestination =
    destination ||
    routeCodes.find((code) => !["DXB", "DWC"].includes(code)) ||
    null;

  const dateMatches = [...text.matchAll(/\b(\d{1,2})\s*([A-Za-z]{3,9})\b/g)];
  const dateMatch = dateMatches.find((match) => monthNumber(match[2]) !== null) || null;
  const month = dateMatch ? monthNumber(dateMatch[2]) : null;
  const day = dateMatch ? Number(dateMatch[1]) : null;
  const context = parsed?.context || {};
  let year = context.year || null;
  if (!year && context.detectedYear) year = context.detectedYear;
  if (!year && referenceDate) {
    const reference = new Date(referenceDate);
    if (Number.isFinite(reference.getTime())) year = reference.getUTCFullYear();
  }
  if (!year) year = new Date().getUTCFullYear();
  if (!month || !day || !isValidDate(year, month, day)) {
    return null;
  }
  const date = { year, month, day };
  const timeMatches = unique(text.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g) || []);
  const reporting = text.match(/\breporting\s+time\b[^.]{0,80}?\b((?:[01]?\d|2[0-3]):[0-5]\d)\b/i);
  const reportingTime = reporting?.[1] || null;
  const operatingTimes = timeMatches.filter((time) => time !== reportingTime).slice(0, 2);

  if (!flightNumber && !routeDestination) return null;
  return {
    flightNumber,
    destination: routeDestination,
    date,
    dateIso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    times: operatingTimes,
    reportingTime,
    evidence: text.slice(0, 500)
  };
}

export function applyTripDetailCard(parsed, ocrResult, referenceDate = null) {
  const detail = parseTripDetailCard(ocrResult, parsed, referenceDate);
  if (!detail) return parsed;
  const duties = (parsed.duties || []).filter((duty) => duty.category === "flight");
  const candidates = duties.filter((duty) => {
    const codes = duty.routeCodes || [];
    if (detail.destination && !codes.includes(detail.destination) && duty.route !== detail.destination) {
      return false;
    }
    return true;
  });
  const duty = candidates.find(
    (item) =>
      item.startDate &&
      item.endDate &&
      detail.dateIso >= item.startDate &&
      detail.dateIso <= item.endDate
  );
  if (!duty) return parsed;
  if (!duty.dutyCode && detail.flightNumber) duty.dutyCode = detail.flightNumber;
  duty.times = unique([...(duty.times || []), ...(detail.times || [])]);
  duty.evidence = {
    ...(duty.evidence || {}),
    detailCard: detail
  };
  duty.confidence = Math.min(0.98, (duty.confidence || 0.5) + 0.04);
  return parsed;
}
