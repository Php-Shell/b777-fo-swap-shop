export const MONTHS = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12
};

export const WEEKDAYS = {
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
  sun: 0,
  sunday: 0
};

const MONTH_PATTERN = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const WEEKDAY_PATTERN = "(Mon(?:day)?|Tue(?:sday|s)?|Wed(?:nesday)?|Thu(?:rsday|rs)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)";

export function monthNumber(value) {
  return MONTHS[String(value || "").toLowerCase().replace(/\.$/, "")] || null;
}

export function weekdayNumber(value) {
  return WEEKDAYS[String(value || "").toLowerCase().replace(/\.$/, "")] ?? null;
}

export function formatDate(date) {
  if (!date || !date.year) return null;
  return `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}-${String(
    date.day
  ).padStart(2, "0")}`;
}

export function isValidDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function weekdayFor(date) {
  if (!date?.year) return null;
  const dt = new Date(Date.UTC(date.year, date.month - 1, date.day));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()];
}

export function addDays(date, amount) {
  if (!date?.year) return null;
  const dt = new Date(Date.UTC(date.year, date.month - 1, date.day + amount));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
}

export function dayDiff(a, b) {
  if (!a?.year || !b?.year) return null;
  const left = Date.UTC(a.year, a.month - 1, a.day);
  const right = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((right - left) / 86_400_000);
}

export function compareDate(a, b) {
  if (!a?.year || !b?.year) return null;
  const left = a.year * 10000 + a.month * 100 + a.day;
  const right = b.year * 10000 + b.month * 100 + b.day;
  return left === right ? 0 : left < right ? -1 : 1;
}

export function dateToIso(date) {
  return formatDate(date);
}

function normalizedText(text) {
  const compactDate = new RegExp(
    `(?<![A-Za-z])${WEEKDAY_PATTERN}\\s*(\\d{1,2})\\s*${MONTH_PATTERN}(?=\\d{1,2}:|\\b)`,
    "gi"
  );
  return String(text || "")
    .replace(/[–—−]/g, "-")
    .replace(/\bSum\b/gi, "Sun")
    // Common OCR digit confusions inside date-like tokens.
    .replace(/\b([Oo])(\d{1,2})\b/g, "0$2")
    .replace(/\b(\d{1,2})([Oo])\b/g, "$10")
    .replace(/\b([Nn])(\d{1,2})\b/g, "0$2")
    .replace(compactDate, "$1 $2 $3 ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanToken(token) {
  return token.replace(/^[,;:()\[\]]+|[,;:()\[\]]+$/g, "");
}

function makeCandidate(year, month, day, extras = {}) {
  const yearKnown = Number.isInteger(year);
  if (yearKnown && !isValidDate(year, month, day)) return null;
  if (!yearKnown && (month < 1 || month > 12 || day < 1 || day > 31)) return null;
  return {
    year: yearKnown ? year : null,
    month,
    day,
    yearInferred: Boolean(extras.yearInferred),
    precision: yearKnown ? "full" : "month-day",
    weekday: extras.weekday || null,
    weekdayCheck: extras.weekdayCheck || null,
    confidence: extras.confidence ?? 0.7,
    evidence: extras.evidence || null
  };
}

function applyContext(candidate, context = {}) {
  if (!candidate) return candidate;
  let year = candidate.year;
  let inferred = candidate.yearInferred;
  if (!year && context?.year && context?.month === candidate.month) {
    year = context.year;
    inferred = true;
  }
  if (!year && context?.year && context?.calendarSpan) {
    const targetMonth = candidate.month;
    const baseMonth = context.month || 1;
    const delta = targetMonth - baseMonth;
    if (delta >= -1 && delta <= 1) {
      year = delta < 0 ? context.year - 1 : context.year;
      inferred = true;
    }
  }
  if (!year) return candidate;
  const resolved = { ...candidate, year, yearInferred: inferred };
  if (!isValidDate(resolved.year, resolved.month, resolved.day)) return candidate;
  const actual = weekdayFor(resolved);
  if (candidate.weekday) {
    const expected = weekdayNumber(candidate.weekday);
    if (expected !== null) {
      const match = expected === new Date(Date.UTC(resolved.year, resolved.month - 1, resolved.day)).getUTCDay();
      resolved.weekdayCheck = match ? "match" : "mismatch";
      resolved.confidence = Math.max(0.2, resolved.confidence + (match ? 0.12 : -0.28));
      if (!match) resolved.uncertain = true;
    }
  }
  if (inferred) {
    resolved.confidence = Math.max(0.2, resolved.confidence - 0.1);
    resolved.uncertain = true;
  }
  return resolved;
}

export function parseDateText(rawText, context = {}) {
  const text = normalizedText(rawText);
  if (!text) return [];
  const results = [];
  const seen = new Set();
  const pushRange = (value) => {
    if (!value) return;
    const key = `${value.start.year || "?"}-${value.start.month}-${value.start.day}:${value.end.year || "?"}-${value.end.month}-${value.end.day}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(value);
  };

  const rangePatterns = [
    {
      re: new RegExp(`(?<![\\d/.-])(\\d{1,2})\\s*${MONTH_PATTERN}\\s*[-]\\s*(?:${WEEKDAY_PATTERN}\\s*)?(\\d{1,2})\\s*${MONTH_PATTERN}(?:\\s*,?\\s*(20\\d{2}))?(?![\\d])`, "i"),
      build: (m) => ({
        d1: +m[1],
        month: monthNumber(m[2]),
        d2: +m[4],
        month2: monthNumber(m[5]),
        year: m[6] ? +m[6] : null
      })
    },
    {
      re: new RegExp(`(?<![\\d/.-])(\\d{1,2})\\s*[-]\\s*(\\d{1,2})\\s+${MONTH_PATTERN}(?:\\s*,?\\s*(20\\d{2}))?(?![\\d])`, "i"),
      build: (m) => ({ d1: +m[1], d2: +m[2], month: monthNumber(m[3]), year: m[4] ? +m[4] : null })
    },
    {
      re: new RegExp(`(?<![\\d/.-])(\\d{1,2})\\s+${MONTH_PATTERN}\\s*[-]\\s*(\\d{1,2})\\s+${MONTH_PATTERN}(?:\\s*,?\\s*(20\\d{2}))?(?![\\d])`, "i"),
      build: (m) => ({
        d1: +m[1],
        month: monthNumber(m[2]),
        d2: +m[3],
        month2: monthNumber(m[4]),
        year: m[5] ? +m[5] : null
      })
    },
    {
      re: new RegExp(`${MONTH_PATTERN}\\s+(\\d{1,2})\\s*[-]\\s*(\\d{1,2})(?:\\s*,?\\s*(20\\d{2}))?(?![\\d])`, "i"),
      build: (m) => ({ d1: +m[2], d2: +m[3], month: monthNumber(m[1]), year: m[4] ? +m[4] : null })
    },
    {
      re: new RegExp(`(?<![\\d/.-])(\\d{1,2})\\s+${MONTH_PATTERN}\\s*[-]\\s*(\\d{1,2})\\s+${MONTH_PATTERN}\\s+(20\\d{2})(?![\\d])`, "i"),
      build: (m) => ({
        d1: +m[1],
        month: monthNumber(m[2]),
        d2: +m[3],
        month2: monthNumber(m[4]),
        year: +m[5]
      })
    }
  ];

  for (const pattern of rangePatterns) {
    let match;
    const regex = new RegExp(pattern.re.source, "gi");
    while ((match = regex.exec(text))) {
      const built = pattern.build(match);
      if (!built.month) continue;
      const month2 = built.month2 || built.month;
      let startYear = built.year;
      let endYear = built.year;
      if (startYear && month2 < built.month) endYear = startYear + 1;
      const start = makeCandidate(startYear, built.month, built.d1, {
        confidence: 0.82,
        evidence: `range:${match[0]}`
      });
      const end = makeCandidate(endYear, month2, built.d2, {
        confidence: 0.82,
        evidence: `range:${match[0]}`
      });
      if (!start || !end) continue;
      const resolvedStart = applyContext(start, context);
      const resolvedEnd = applyContext(end, context);
      if (!resolvedEnd.year && resolvedStart.year) {
        resolvedEnd.year = resolvedStart.year + (month2 < built.month ? 1 : 0);
        resolvedEnd.yearInferred = true;
      }
      const diff = dayDiff(resolvedStart, resolvedEnd);
      if (diff !== null && (diff < 0 || diff > 60)) continue;
      pushRange({
        start: resolvedStart,
        end: resolvedEnd,
        inclusive: true,
        confidence: Math.min(resolvedStart.confidence, resolvedEnd.confidence),
        evidence: match[0]
      });
    }
  }

  const singlePatterns = [
    {
      re: /(?<![\d/.-])(\d{1,2})(?:st|nd|rd|th)\b/i,
      build: (m) => ({
        day: +m[1],
        month: context.month || null,
        year: context.year || null
      })
    },
    {
      re: new RegExp(`(?<![\\d/.-])(\\d{1,2})\\s+${MONTH_PATTERN}(?:\\s*,?\\s*(20\\d{2}))?(?![\\d:])`, "i"),
      build: (m) => ({ day: +m[1], month: monthNumber(m[2]), year: m[3] ? +m[3] : null })
    },
    {
      re: new RegExp(`${MONTH_PATTERN}\\s+(\\d{1,2})(?:\\s*,?\\s*(20\\d{2}))?(?![\\d:])`, "i"),
      build: (m) => ({ day: +m[2], month: monthNumber(m[1]), year: m[3] ? +m[3] : null })
    },
    {
      re: /(?<![\d/.-])(20\d{2})-(\d{1,2})-(\d{1,2})(?![\d])/,
      build: (m) => ({ year: +m[1], month: +m[2], day: +m[3] })
    },
    {
      re: /(?<![\d/.-])(\d{1,2})[./](\d{1,2})[./](\d{2,4})(?![\d])/,
      build: (m) => {
        let year = +m[3];
        if (year < 100) year += 2000;
        return { year, month: +m[2], day: +m[1], numericAmbiguous: false };
      }
    }
  ];

  for (const pattern of singlePatterns) {
    let match;
    const regex = new RegExp(pattern.re.source, "gi");
    while ((match = regex.exec(text))) {
      const built = pattern.build(match);
      let candidate;
      if (built.numericAmbiguous) candidate = null;
      else candidate = makeCandidate(built.year, built.month, built.day, { confidence: 0.76, evidence: match[0] });
      if (!candidate) continue;
      const resolved = applyContext(candidate, context);
      pushRange({
        start: resolved,
        end: resolved,
        inclusive: true,
        confidence: resolved.confidence,
        evidence: match[0]
      });
    }
  }

  const weekday = text.match(new RegExp(`\\b${WEEKDAY_PATTERN}\\b`, "i"));
  const weekdayValue = weekday ? weekday[1] : null;
  for (const result of results) {
    if (!result.start.weekday && weekdayValue) {
      result.start.weekday = weekdayValue;
      result.end.weekday = weekdayValue;
      const checked = applyContext(result.start, context);
      Object.assign(result.start, checked);
      result.end = result.end === result.start ? result.start : { ...result.end, weekday: weekdayValue };
      if (result.start.weekdayCheck === "mismatch") {
        result.confidence = Math.min(result.confidence, 0.35);
        result.uncertain = true;
      }
    }
  }
  return results;
}

export function extractContext(tokens) {
  const context = { year: null, month: null, calendarSpan: false, evidence: null };
  const candidates = tokens.filter((token) => !/\bupdated\s+at\b/i.test(token.text));
  for (const token of candidates) {
    const text = normalizedText(token.text);
    const monthMatch = text.match(new RegExp(`\\b${MONTH_PATTERN}\\b`, "i"));
    const yearMatch = text.match(/\b(20\d{2})\b/);
    if (monthMatch && yearMatch) {
      context.month = monthNumber(monthMatch[1]);
      context.year = +yearMatch[1];
      context.calendarSpan = true;
      context.evidence = text;
      return context;
    }
  }
  for (const token of candidates) {
    const text = normalizedText(token.text);
    const monthMatch = text.match(new RegExp(`\\b${MONTH_PATTERN}\\b`, "i"));
    if (monthMatch) {
      context.month = monthNumber(monthMatch[1]);
      context.monthOnly = true;
      context.calendarSpan = true;
      context.evidence = text;
      break;
    }
  }
  if (!context.year) {
    for (const token of candidates) {
      const text = normalizedText(token.text);
      const yearMatch = text.match(/\b(20\d{2})\b/);
      if (yearMatch && /calendar|roster|month|year|bids?|schedule/i.test(text)) {
        context.year = +yearMatch[1];
        context.evidence = text;
        break;
      }
    }
  }
  return context;
}

export function explicitYearTokens(tokens) {
  return tokens
    .map((token) => ({ token, match: normalizedText(token.text).match(/\b(20\d{2})\b/) }))
    .filter((item) => item.match)
    .map((item) => ({
      year: +item.match[1],
      token: item.token,
      text: item.token.text
    }));
}

export function dateKey(date) {
  if (!date?.year) return null;
  return formatDate(date);
}

export function compareIso(a, b) {
  if (!a || !b) return null;
  return a === b ? 0 : a < b ? -1 : 1;
}

export function isoAddDays(iso, amount) {
  if (!iso) return null;
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const next = addDays({ year: +match[1], month: +match[2], day: +match[3] }, amount);
  return next ? formatDate(next) : null;
}
