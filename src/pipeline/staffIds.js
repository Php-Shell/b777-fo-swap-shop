const SIX_DIGITS = /(?<!\d)(\d{6})(?!\d)/gu;
const LONG_DIGITS = /(?<!\d)(\d{7,})(?!\d)/gu;
const CLOCK_AFTER = /^:\d{2}/;
const CLOCK_BEFORE = /\d{1,2}:$/;

export function extractStaffIds({ caption = "", tokens = [], followupText = "", replyText = "", senderTag = "" } = {}) {
  const candidates = [];
  const typoCandidates = [];
  const collectLong = (text, origin, bbox, confidence) => {
    for (const value of longDigitValues(String(text || ""))) {
      typoCandidates.push({
        rawValue: value,
        normalizedValue: value,
        origin,
        bbox,
        confidence,
        accepted: false,
        status: "candidate"
      });
    }
  };
  collect(caption, "caption", null, 0.95, candidates);
  collect(followupText, "followup", null, 0.85, candidates);
  collect(replyText, "reply", null, 0.85, candidates);
  collect(senderTag, "overlay", null, 0.9, candidates);
  collectLong(caption, "caption", null, 0.95);
  collectLong(followupText, "followup", null, 0.85);
  collectLong(replyText, "reply", null, 0.85);
  collectLong(senderTag, "overlay", null, 0.9);
  for (const token of tokens) {
    const text = String(token.text || "");
    if (/updated\s*at/i.test(text)) continue;
    // A trip number sits on the route line ("899191 - ZAZ - ..."); it is not
    // a staff ID.
    if (/\b\d{2,6}\s*-\s*[A-Z]{3}\b/.test(text)) continue;
    const confidence = Number(token.confidence || 0);
    for (const value of standaloneSixDigitValues(text)) {
      candidates.push({
        rawValue: value,
        normalizedValue: value,
        origin: "overlay",
        bbox: token.box || null,
        confidence,
        accepted: confidence >= 0.6
      });
    }
    collectLong(text, "overlay", token.box || null, confidence);
  }
  if (typoCandidates.length) {
    return {
      status: "possible_typo",
      selected: null,
      typo: true,
      candidates: [...candidates, ...typoCandidates]
    };
  }
  if (!candidates.length) {
    return { status: "none", selected: null, candidates: [] };
  }
  const byValue = new Map();
  for (const candidate of candidates) {
    if (!byValue.has(candidate.normalizedValue)) byValue.set(candidate.normalizedValue, []);
    byValue.get(candidate.normalizedValue).push(candidate);
  }
  if (byValue.size > 1) {
    for (const list of byValue.values()) {
      for (const candidate of list) candidate.status = "conflicting";
    }
    return {
      status: "conflicting",
      selected: null,
      candidates: candidates.map((candidate) => ({ ...candidate, status: "conflicting" }))
    };
  }
  const [value, list] = [...byValue.entries()][0];
  const allAccepted = list.every((candidate) => candidate.accepted);
  const best = [...list].sort((a, b) => b.confidence - a.confidence)[0];
  return {
    status: allAccepted ? "accepted" : "low_confidence",
    selected: allAccepted
      ? {
          rawValue: value,
          normalizedValue: value,
          origin: best.origin,
          bbox: best.bbox,
          confidence: best.confidence,
          origins: list.map((candidate) => candidate.origin)
        }
      : null,
    candidates: list.map((candidate) => ({
      ...candidate,
      status: allAccepted ? "accepted" : "low_confidence"
    }))
  };
}

function collect(text, origin, bbox, confidence, out) {
  for (const value of standaloneSixDigitValues(String(text || ""))) {
    out.push({
      rawValue: value,
      normalizedValue: value,
      origin,
      bbox,
      confidence,
      accepted: true
    });
  }
}

export function standaloneSixDigitValues(text) {
  if (!text) return [];
  const values = [];
  SIX_DIGITS.lastIndex = 0;
  let match;
  while ((match = SIX_DIGITS.exec(text))) {
    const start = match.index;
    const end = start + match[0].length;
    const after = text.slice(end, end + 3);
    const before = text.slice(0, start);
    if (CLOCK_AFTER.test(after) || CLOCK_BEFORE.test(before)) continue;
    values.push(match[1]);
  }
  return values;
}

export function longDigitValues(text) {
  if (!text) return [];
  const values = [];
  LONG_DIGITS.lastIndex = 0;
  let match;
  while ((match = LONG_DIGITS.exec(text))) {
    const end = match.index + match[0].length;
    const after = text.slice(end, end + 3);
    const before = text.slice(0, match.index);
    if (CLOCK_AFTER.test(after) || CLOCK_BEFORE.test(before)) continue;
    values.push(match[1]);
  }
  return values;
}

export function maskStaffId(value) {
  if (!value) return null;
  const text = String(value);
  if (text.length <= 2) return "•".repeat(text.length);
  return `${text.slice(0, 1)}${"•".repeat(Math.max(0, text.length - 2))}${text.slice(-1)}`;
}
