const DAY_MS = 86_400_000;
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

function referenceNow() {
  const raw = process.env.MARKET_NOW_ISO || process.env.TEST_NOW_ISO || "";
  if (raw) {
    const date = new Date(raw);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return new Date();
}

export function dubaiDateKey(date = referenceNow()) {
  return new Date(date.getTime() + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
}

function addDateKey(dateKey, days) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function addDaysToDateKey(dateKey, days) {
  return addDateKey(dateKey, Number(days) || 0);
}

/**
 * The duty start date may include a rest or standby lead-in so swaps match the
 * full trip. Airlabs schedules must use the first actual flight day instead.
 */
export function flightDateForDuty({
  startDate,
  start_date,
  endDate,
  end_date,
  evidence,
  evidence_json
} = {}) {
  const baseSource = String(startDate || start_date || "");
  const base = DATE_KEY.test(baseSource) ? baseSource : null;
  const endSource = String(endDate || end_date || "");
  const end = DATE_KEY.test(endSource) ? endSource : null;
  let parsedEvidence = evidence;
  if (!parsedEvidence && evidence_json) {
    try {
      parsedEvidence = JSON.parse(evidence_json);
    } catch {
      parsedEvidence = null;
    }
  }
  const iso = (value) => (DATE_KEY.test(String(value || "")) ? String(value) : null);
  const resolve = (value) => {
    if (!base) return value;
    if (!value) return base;
    if (value < base) return base;
    if (end && value > end) return base;
    return value;
  };

  // Layout evidence sits at the top level, while parser evidence (tripGroup,
  // standby) is nested under `evidence`. Read both shapes.
  const layers = [];
  if (parsedEvidence && typeof parsedEvidence === "object") {
    layers.push(parsedEvidence);
    if (parsedEvidence.evidence && typeof parsedEvidence.evidence === "object") {
      layers.push(parsedEvidence.evidence);
    }
  }

  // A manually edited or split duty has user-confirmed dates. Stale OCR
  // lead-in hints must not move its flight date outside the edited range.
  if (layers.some((layer) => layer.manualDates || layer.manualSplit)) return resolve(base);

  for (const layer of layers) {
    const explicit = iso(layer.flightStartDate);
    if (explicit) return resolve(explicit);
  }

  for (const layer of layers) {
    const parts = layer.tripGroup?.sourceParts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      if (Array.isArray(part?.routes) && part.routes.length && iso(part.date)) {
        return resolve(part.date);
      }
    }
  }

  for (const layer of layers) {
    const standbyEnd = iso(layer.standby?.endDate) || iso(layer.standby?.startDate);
    if (standbyEnd) return resolve(addDateKey(standbyEnd, 1));
  }

  for (const layer of layers) {
    const restEnd = iso(layer.restDayBefore?.endDate) || iso(layer.restDayBefore?.startDate);
    if (restEnd) return resolve(addDateKey(restEnd, 1));
  }

  return resolve(base);
}

export function startOfDubaiDay(dateKey) {
  return new Date(`${dateKey}T00:00:00+04:00`);
}

export function minimumVisibleDutyDate(now = referenceNow()) {
  const cutoff = new Date(now.getTime() + DAY_MS);
  let dateKey = dubaiDateKey(cutoff);
  if (startOfDubaiDay(dateKey).getTime() < cutoff.getTime()) {
    dateKey = addDateKey(dateKey, 1);
  }
  return dateKey;
}

export function isDutyVisible(startDate, now = referenceNow()) {
  if (!DATE_KEY.test(String(startDate || ""))) return false;
  return startDate >= minimumVisibleDutyDate(now);
}

export function isDutyExpiringSoon(startDate, now = referenceNow()) {
  if (!isDutyVisible(startDate, now)) return false;
  return startOfDubaiDay(startDate).getTime() <= now.getTime() + 2 * DAY_MS;
}

export function dubaiHour(date = new Date()) {
  return new Date(date.getTime() + DUBAI_OFFSET_MS).getUTCHours();
}

export function dubaiMinutes(date = new Date()) {
  const shifted = new Date(date.getTime() + DUBAI_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

export function parseClock(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || "").trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function inQuietHours(quietStart, quietEnd, now = new Date()) {
  const start = parseClock(quietStart);
  const end = parseClock(quietEnd);
  if (start === null || end === null || start === end) return false;
  const minutes = dubaiMinutes(now);
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}
