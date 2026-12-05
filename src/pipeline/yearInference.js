import {
  addDays,
  dayDiff,
  formatDate,
  isValidDate,
  weekdayFor
} from "./dates.js";

const WEEKDAY_RE = /\b(Mon(?:day)?|Tue(?:sday|s)?|Wed(?:nesday)?|Thu(?:rsday|rs)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)(?=\s|\d|$)/gi;
const WEEKDAY_NUMBERS = {
  mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5,
  sat: 6, saturday: 6, sun: 0, sunday: 0
};

function nearestYear(parts, reference) {
  if (!parts || !parts.month || !parts.day) return null;
  const refYear = reference.getUTCFullYear();
  const refDate = {
    year: refYear,
    month: reference.getUTCMonth() + 1,
    day: reference.getUTCDate()
  };
  const candidates = [];
  for (const year of [refYear - 1, refYear, refYear + 1]) {
    if (!isValidDate(year, parts.month, parts.day)) continue;
    const date = { year, month: parts.month, day: parts.day };
    const diff = Math.abs(dayDiff(refDate, date));
    if (diff <= 183) candidates.push({ date, diff });
  }
  candidates.sort((a, b) => a.diff - b.diff);
  return candidates[0]?.date || null;
}

function weekdayNumbersFromText(text) {
  const values = [];
  for (const match of String(text || "").matchAll(WEEKDAY_RE)) {
    const value = WEEKDAY_NUMBERS[match[0].toLowerCase()];
    if (value !== undefined) values.push(value);
  }
  return values;
}

function matchesWeekday(date, expected) {
  if (expected === undefined || expected === null) return true;
  const label = weekdayFor(date);
  if (!label) return false;
  return WEEKDAY_NUMBERS[label.toLowerCase()] === expected;
}

export function applyYearInference(parsed, occurredAt, { enabled = true } = {}) {
  if (!enabled) return parsed;
  const reference = new Date(occurredAt);
  if (!Number.isFinite(reference.getTime())) return parsed;
  for (const duty of parsed.duties || []) {
    if (duty.startDate) continue;
    const parts = duty.dateParts;
    if (!parts?.month || !parts?.day) continue;
    const start = nearestYear(parts, reference);
    if (!start) continue;
    const weekdayValues = weekdayNumbersFromText(duty.evidence?.dateText || duty.evidence?.rawText);
    if (weekdayValues.length && !matchesWeekday(start, weekdayValues[0])) continue;
    let end = { ...start };
    if (parts.endMonth && parts.endDay) {
      let endYear = start.year + (parts.endMonth < start.month ? 1 : 0);
      if (parts.endMonth === start.month && parts.endDay < start.day) {
        endYear += 1;
      }
      if (!isValidDate(endYear, parts.endMonth, parts.endDay)) continue;
      end = { year: endYear, month: parts.endMonth, day: parts.endDay };
      if (weekdayValues.length > 1 && !matchesWeekday(end, weekdayValues[1])) continue;
    }
    const startIso = formatDate(start);
    const endIso = formatDate(end);
    if (!startIso || !endIso) continue;
    duty.startDate = startIso;
    duty.endDate = endIso;
    duty.datePrecision = "full";
    duty.yearInferred = true;
    duty.weekday = weekdayFor(start);
    duty.dateParts = {
      ...parts,
      year: start.year,
      endYear: end.year,
      startYear: start.year
    };
    duty.confidence = Math.min(0.98, (duty.confidence || 0.5) + 0.05);
    duty.uncertainReasons = (duty.uncertainReasons || []).filter(
      (reason) => reason !== "year is not visible"
    );
    duty.uncertain = duty.uncertainReasons.length > 0;
    duty.evidence = {
      ...(duty.evidence || {}),
      yearInference: {
        source: "message_timestamp",
        reference: reference.toISOString(),
        inferredStart: startIso,
        inferredEnd: endIso,
        weekdayChecks: weekdayValues
      }
    };
    duty.dateParts.yearInferred = true;
  }
  for (const rest of parsed.restDays || []) {
    if (rest.startDate) continue;
    const parts = rest.dateParts;
    if (!parts?.month || !parts?.day) continue;
    const start = nearestYear(parts, reference);
    if (!start) continue;
    const weekdayValues = weekdayNumbersFromText(rest.evidence?.dateText || rest.evidence?.rawText);
    if (weekdayValues.length && !matchesWeekday(start, weekdayValues[0])) continue;
    let end = { ...start };
    if (parts.endMonth && parts.endDay) {
      let endYear = start.year + (parts.endMonth < start.month ? 1 : 0);
      if (!isValidDate(endYear, parts.endMonth, parts.endDay)) continue;
      end = { year: endYear, month: parts.endMonth, day: parts.endDay };
    }
    const startIso = formatDate(start);
    const endIso = formatDate(end);
    if (!startIso || !endIso) continue;
    rest.startDate = startIso;
    rest.endDate = endIso;
    rest.datePrecision = "full";
    rest.yearInferred = true;
    rest.weekday = weekdayFor(start);
    rest.dateParts = {
      ...parts,
      year: start.year,
      endYear: end.year,
      startYear: start.year
    };
    rest.confidence = Math.min(0.98, (rest.confidence || 0.5) + 0.05);
    rest.evidence = {
      ...(rest.evidence || {}),
      yearInference: {
        source: "message_timestamp",
        reference: reference.toISOString(),
        inferredStart: startIso,
        inferredEnd: endIso,
        weekdayChecks: weekdayValues
      }
    };
  }
  return parsed;
}
