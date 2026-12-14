const STOP_CODES = new Set([
  "OFF",
  "DAY",
  "FLT",
  "FLY",
  "TRG",
  "SIM",
  "SEP",
  "LPC",
  "OPC",
  "CBT",
  "GND",
  "SBY",
  "STBY",
  "RES",
  "RST",
  "DUT",
  "DUTY",
  "REST",
  "LEA",
  "VAC",
  "APT",
  "MED",
  "ADM",
  "MON",
  "TUE",
  "WED",
  "THU",
  "FRI",
  "SAT",
  "SUN",
  "GMT",
  "UTC",
  "TBD",
  "TBA",
  "ANY",
  "THE",
  "AND",
  "FOR",
  "ALL",
  "NEW",
  "DEC",
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "LHR",
  "NOT"
]);

function isCode(value) {
  return /^[A-Z]{3}$/.test(value) && !STOP_CODES.has(value);
}

export function normalizeRoute(route) {
  const codes = routeCodes(route);
  return codes.length ? codes.join("–") : null;
}

export function routeCodes(route) {
  if (!route) return [];
  return String(route)
    .toUpperCase()
    .split(/\s*(?:–|—|−|-|→|>|\/|\\|\bTO\b)\s*/)
    .map((value) => value.trim())
    .filter(isCode);
}

export function extractRoutesFromText(rawText) {
  const text = String(rawText || "")
    .replace(/[–—−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return [];
  const results = [];
  const seen = new Set();
  const chainPattern = /(?<![A-Z0-9])([A-Z]{3})(?:\s*(?:-|>|\/|→|TO)\s*([A-Z]{3})){1,8}(?![A-Z0-9])/g;
  let match;
  while ((match = chainPattern.exec(text))) {
    const raw = match[0];
    const parts = raw.split(/\s*(?:-|>|\/|→|\bTO\b)\s*/).filter(Boolean);
    const codes = parts.filter(isCode);
    if (codes.length >= 2) {
      const key = codes.join("-");
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ route: codes.join("–"), codes, raw, confidence: 0.88, kind: "chain" });
      }
    }
  }
  return results;
}

export function extractRouteNearDuty(rawText, { hasDutyCode = false, hasFlightLabel = false } = {}) {
  const chains = extractRoutesFromText(rawText);
  if (chains.length) return chains[0];
  const text = String(rawText || "").toUpperCase();
  const candidates = [];
  const pattern = /(?<![A-Z0-9])([A-Z]{3})(?![A-Z0-9])/g;
  let match;
  while ((match = pattern.exec(text))) {
    const code = match[1];
    if (!isCode(code)) continue;
    candidates.push({ code, index: match.index });
  }
  if (candidates.length === 1 && (hasDutyCode || hasFlightLabel)) {
    const code = candidates[0].code;
    return { route: code, codes: [code], raw: code, confidence: hasDutyCode ? 0.72 : 0.6, kind: "single" };
  }
  if (candidates.length > 1 && (hasDutyCode || hasFlightLabel)) {
    const meaningful = candidates.filter((candidate) => candidate.code !== "FO");
    if (meaningful.length === 1) {
      const code = meaningful[0].code;
      return { route: code, codes: [code], raw: code, confidence: 0.6, kind: "single" };
    }
  }
  return null;
}

export function extractWantedRoutes(rawText) {
  const text = String(rawText || "");
  const alternatives = text.match(
    /(?:looking for|want(?:ed)?|need|prefer|iso|in search of|seeking|any(?:one|body) (?:have|has|got)|anything to (?:have|get)|to have|for)\s+((?:[A-Z]{3}\b\s*(?:or|and|,|\/)\s*)+[A-Z]{3})/i
  );
  if (alternatives) {
    const codes = [
      ...new Set(
        (alternatives[1].match(/\b[A-Z]{3}\b/gi) || [])
          .map((code) => code.toUpperCase())
          .filter(isCode)
      )
    ];
    if (codes.length > 1) {
      return codes.map((code) => ({
        route: code,
        codes: [code],
        raw: code,
        confidence: 0.66,
        kind: "alternative"
      }));
    }
  }
  const wanted = text.match(
    /(?:looking for|want(?:ed)?|need|prefer|iso|in search of|seeking|any(?:one)? (?:have|has)|for)\s+([A-Z]{3}(?:\s*(?:-|>|TO|\/)\s*[A-Z]{3})*[A-Z]?)/i
  );
  if (!wanted) return [];
  const result = extractRoutesFromText(wanted[1]);
  if (result.length) return result.map((item) => ({ ...item, route: item.codes.join("–") }));
  const single = wanted[1].match(/\b([A-Z]{3})\b/i);
  if (single && isCode(single[1].toUpperCase())) {
    return [
      {
        route: single[1].toUpperCase(),
        codes: [single[1].toUpperCase()],
        raw: single[1],
        confidence: 0.55,
        kind: "single"
      }
    ];
  }
  return [];
}

/**
 * Prefer the complete trip route over a single leg/turnaround. The roster's
 * tripGroup evidence keeps every source route; flatten them and remove the
 * duplicate boundary codes so a trip like DXB-BCN-MEX-BCN-DXB stays whole.
 */
export function fullRouteCodes(rawCodes, rawEvidence) {
  const parse = (value) => {
    if (value == null) return null;
    if (typeof value === "object") return value;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  };
  const clean = (list) =>
    (Array.isArray(list) ? list : [])
      .map((code) => String(code || "").toUpperCase())
      .filter((code) => /^[A-Z]{3}$/.test(code));
  let codes = clean(parse(rawCodes));
  const evidence = parse(rawEvidence) || {};
  const sourceRoutes = evidence?.evidence?.tripGroup?.sourceRoutes;
  if (Array.isArray(sourceRoutes)) {
    const flat = sourceRoutes.flatMap((route) => clean(route));
    const merged = flat.filter((code, index) => index === 0 || code !== flat[index - 1]);
    if (merged.length > codes.length) codes = merged;
  }
  return codes.filter((code, index) => index === 0 || code !== codes[index - 1]);
}
