const DAY_MS = 86_400_000;
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function dubaiDateKey(date = new Date()) {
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
export function flightDateForDuty({ startDate, start_date, evidence, evidence_json } = {}) {
  const baseSource = String(startDate || start_date || "");
  const base = DATE_KEY.test(baseSource) ? baseSource : null;
  let parsedEvidence = evidence;
  if (!parsedEvidence && evidence_json) {
    try {
      parsedEvidence = JSON.parse(evidence_json);
    } catch {
      parsedEvidence = null;
    }
  }
  const iso = (value) => (DATE_KEY.test(String(value || "")) ? String(value) : null);

  const explicit = iso(parsedEvidence?.flightStartDate);
  if (explicit) return explicit;

  const parts = parsedEvidence?.tripGroup?.sourceParts;
  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (Array.isArray(part?.routes) && part.routes.length && iso(part.date)) {
        return part.date;
      }
    }
  }

  const standbyEnd =
    iso(parsedEvidence?.standby?.endDate) || iso(parsedEvidence?.standby?.startDate);
  if (standbyEnd) return addDateKey(standbyEnd, 1);

  const restEnd =
    iso(parsedEvidence?.restDayBefore?.endDate) || iso(parsedEvidence?.restDayBefore?.startDate);
  if (restEnd) return addDateKey(restEnd, 1);

  return base;
}

export function startOfDubaiDay(dateKey) {
  return new Date(`${dateKey}T00:00:00+04:00`);
}

export function minimumVisibleDutyDate(now = new Date()) {
  const cutoff = new Date(now.getTime() + DAY_MS);
  let dateKey = dubaiDateKey(cutoff);
  if (startOfDubaiDay(dateKey).getTime() < cutoff.getTime()) {
    dateKey = addDateKey(dateKey, 1);
  }
  return dateKey;
}

export function isDutyVisible(startDate, now = new Date()) {
  if (!DATE_KEY.test(String(startDate || ""))) return false;
  return startDate >= minimumVisibleDutyDate(now);
}

export function isDutyExpiringSoon(startDate, now = new Date()) {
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
