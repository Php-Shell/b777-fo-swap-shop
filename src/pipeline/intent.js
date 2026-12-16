import { parseDateText, formatDate } from "./dates.js";
import { extractWantedRoutes } from "./routes.js";
import { LAYOVER_CITIES } from "../layoverCities.js";

const WITHDRAW_PATTERNS = [
  /^(taken|filled|covered|gone|withdrawn|swapped)\b/i,
  /\b(no longer (?:available|offered|needed)|(?:is|has been|now|already|it'?s|that'?s|this is) taken|is filled|is covered|withdraw(?:n|ing)?|cancelled?|canceled|swap(?:ped)? (?:is )?(?:done|complete))\b/i
];
const NEGATED_WITHDRAWAL = /\b(?:not|isn'?t|still|not yet)\b[^.]{0,18}\b(?:taken|filled|covered|gone|swapped)\b/i;
const STRONG_OFFER_PATTERNS = [
  /\b(offering|i offer|offer(?:ing)? my|giving away|giving up|swap(?:ping)? away|available (?:to swap|for swap)|up for grabs|happy to give|can give|can swap|for anything|trade away|looking to swap my|want to swap my|my (?:duty|trip|flight|rotation) .{0,30}(?:available|for swap)|i can swap)\b/i,
  /\bfor\s+[a-z0-9 &,\-]{3,40}\b(?:lo|ta|nta)\b/i,
  /\b(?:all\s+)?for grabs\b|\bany offers?\b|\boffers\?\s*$/i,
  /\bany(?:one|body)\s+(?:here\s+)?interested\b|\bwho(?:'s| is)\s+interested\b|\binterested in (?:these|this|any)\b/i
];
const WANTED_PATTERNS = [
  /\b(looking for|iso|in search of|seeking|wanted|want cover|need cover|want to pick up|any(?:one|body) (?:have|has|got)|does anyone have|anything to (?:have|get)|to have .* off|lf)\b/i
];
const DISCUSSION_PATTERNS = [
  /\?$/,
  /\b(thanks|thank you|how does|is this|any advice|where is|what time|which one|good morning|hello|hi all)\b/i
];

export function classifyIntent(caption, { dutyCount = 0, hasImage = false, implicitSingleCropOffer = false } = {}) {
  const text = String(caption || "").trim();
  const lower = text.toLowerCase();
  if (!text) {
    if (hasImage && dutyCount === 1 && implicitSingleCropOffer) {
      return { intent: "offered", confidence: 0.55, evidence: "implicit_single_crop" };
    }
    if (hasImage && dutyCount > 1) {
      return { intent: "unclear", confidence: 0.35, evidence: "multi_duty_image_without_caption" };
    }
    return { intent: "unclear", confidence: 0.2, evidence: "no_caption" };
  }
  const isQuestion = /\?\s*$/.test(lower);
  const withdrawal =
    !NEGATED_WITHDRAWAL.test(lower) &&
    !isQuestion &&
    WITHDRAW_PATTERNS.some((pattern) => pattern.test(lower));
  if (withdrawal) {
    return { intent: "withdrawn", confidence: 0.85, evidence: "withdrawal_language" };
  }
  const routeForSomething = [
    ...String(caption || "").matchAll(/\b([A-Za-z]{3})\s+for\s+(?:something|anything)\b/gi)
  ].some((match) => Boolean(LAYOVER_CITIES[match[1].toUpperCase()]));
  const strongOffer =
    routeForSomething || STRONG_OFFER_PATTERNS.some((pattern) => pattern.test(lower));
  const wanted = WANTED_PATTERNS.some((pattern) => pattern.test(lower));
  if (strongOffer) {
    return {
      intent: "offered",
      confidence: wanted ? 0.82 : 0.88,
      evidence: wanted ? "offer_with_request" : "offer_language"
    };
  }
  if (wanted) {
    return { intent: "wanted", confidence: 0.8, evidence: "wanted_language" };
  }
  if (DISCUSSION_PATTERNS.some((pattern) => pattern.test(lower))) {
    return { intent: "discussion", confidence: 0.55, evidence: "discussion_language" };
  }
  if (dutyCount > 2) {
    return { intent: "unclear", confidence: 0.3, evidence: "whole_month_or_many_duties" };
  }
  return { intent: "unclear", confidence: 0.3, evidence: "no_intent_marker" };
}

export function extractWantedDetails(caption, { context = {} } = {}) {
  const text = String(caption || "").replace(/\s+/g, " ").trim();
  if (!text) return { text: "", dates: [], routes: [], types: [], conditions: "" };
  const marker = text.match(
    /(?:looking for|wanted|want(?:ed)?|need|prefer|iso|in search of|seeking|any(?:one|body) (?:have|has|got)|anything|something(?: else)?|whatever|to have|for|after|europe|\beu\b|freighter|earlier|shorter|extend (?:my )?leave|lands?|landing)\b/i
  );
  let wantedText = "";
  if (marker) {
    wantedText = text
      .slice(marker.index)
      .split(/(?:\.\s|;|\bthanks\b|\bplease\b)/i)[0]
      .trim()
      .slice(0, 300);
  }
  const dates = wantedText ? parseDateText(wantedText, context) : [];
  const routes = wantedText ? extractWantedRoutes(wantedText) : [];
  const types = wantedText
    ? [
        ...new Set(
          (wantedText.match(/\b(TA|NTA|LO)\b/gi) || []).map((type) => type.toUpperCase())
        )
      ]
    : [];
  const conditions = (text.match(/\b(?:only|must|prefer|ideally|no|not|except|unless)\b[^.;]{0,140}/gi) || [])
    .join("; ")
    .slice(0, 260);
  return {
    text: wantedText,
    dates: dates.map((range) => ({
      start: formatDate(range.start) || `${String(range.start.month).padStart(2, "0")}-${String(range.start.day).padStart(2, "0")}`,
      end: formatDate(range.end) || `${String(range.end.month).padStart(2, "0")}-${String(range.end.day).padStart(2, "0")}`,
      startDate: range.start,
      endDate: range.end,
      yearKnown: Boolean(range.start.year && range.end.year),
      confidence: range.confidence,
      evidence: range.evidence
    })),
    routes: routes.map((route) => route.route),
    types,
    conditions
  };
}

export function offerSelectionText(caption) {
  const text = String(caption || "");
  const markerPattern =
    /\b(?:looking for|wanted|want(?:ed)?|need(?:ed)?|prefer|iso|in search of|seeking|any(?:one|body) (?:have|has|got))\b/gi;
  const markers = [...text.matchAll(markerPattern)].map((match) => match.index).filter((index) => index > 0);
  return (markers.length ? text.slice(0, markers[0]) : text).trim();
}

function normalizeCityName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

const CITY_PATTERNS = Object.entries(LAYOVER_CITIES)
  .map(([code, info]) => {
    const name = normalizeCityName(info?.name);
    const words = name.split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    return {
      code,
      pattern: new RegExp(
        `\\b${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*[- ]?\\s*")}\\b`,
        "i"
      )
    };
  })
  .filter(Boolean);

export function mentionsSingleDuty(caption, duties) {
  const selection = offerSelectionText(caption);
  const text = selection.toUpperCase();
  if (!text) return [];
  const normalizedSelection = normalizeCityName(selection);
  const scored = duties
    .map((duty) => {
      let score = 0;
      if (duty.dutyCode && new RegExp(`(^|\\D)${duty.dutyCode}(\\D|$)`).test(text)) score += 4;
      for (const code of duty.routeCodes || []) {
        if (new RegExp(`\\b${code}\\b`).test(text)) score += 2;
        const city = CITY_PATTERNS.find((entry) => entry.code === code);
        if (city && city.pattern.test(normalizedSelection)) score += 2;
      }
      if (duty.startDate) {
        const date = new Date(`${duty.startDate}T00:00:00Z`);
        if (Number.isFinite(date.getTime())) {
          const short = `${date.getUTCDate()} ${["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][date.getUTCMonth()]}`;
          if (text.includes(short)) score += 2;
        }
      }
      return { duty, score };
    })
    .filter((item) => item.score > 0);
  if (!scored.length) return [];
  const bestScore = Math.max(...scored.map((item) => item.score));
  const best = scored.filter((item) => item.score === bestScore).map((item) => item.duty);
  return best.length === 1 ? best : [];
}

const COMPENSATION_PATTERN = new RegExp(
  [
    "[💰💵💶💷💸🤑💲🪙]",
    "[$€£¥₹₽₩]",
    "\\bcompensat(?:e|ed|es|ion|ions|ing|ory)\\b",
    "\\bcomp\\b",
    "\\b(?:willing|happy|glad|ready|prepared|open)\\s+(?:to\\s+)?(?:pay|compensate)\\b",
    "\\b(?:will|would|can|could|may|might)\\s+(?:to\\s+)?pay\\b",
    "\\b(?:will|would|can|could|happy|willing)\\s+(?:to\\s+)?compensate\\b",
    "\\b(?:i|we)(?:'ll|'d|\\s+will|\\s+would|\\s+can|\\s+am|\\s+are)?\\s+(?:happy\\s+|willing\\s+)?(?:to\\s+)?pay\\b",
    "\\bpay(?:ing|s)?\\b",
    "\\bpaid\\b",
    "\\bpayment(?:s)?\\b",
    "\\bpayout(?:s)?\\b",
    "\\bprepay(?:ment)?\\b",
    "\\b(?:cash|money|monetary|remuneration|incentive(?:s)?|bonus(?:es)?|reward(?:s)?|gratuity|stipend|allowance|reimburse(?:d|ment|s)?)\\b",
    "\\b(?:tips?)\\b(?=\\s*(?:in\\s+cash|cash|aed|usd|\\d))",
    "\\b(?:cover|covering|covers)\\s+(?:the\\s+)?(?:cost|costs|expense|expenses)\\b",
    "\\bexpenses?\\s+covered\\b",
    "\\b(?:aed|usd|eur|gbp|dhs?|dirhams?|dollars?|euros?|pounds?|bucks?)\\s*[\\d,]+",
    "\\b[\\d,]+\\s*(?:aed|usd|eur|gbp|dhs?|dirhams?|dollars?|euros?|pounds?|bucks?)\\b"
  ].join("|"),
  "giu"
);

export function detectCompensation(text) {
  const value = String(text || "").replace(/\bpay(?:ing)?\s+attention\b/gi, " ");
  const matched = value.match(COMPENSATION_PATTERN) || [];
  return {
    offered: matched.length > 0,
    terms: [...new Set(matched.map((item) => item.toLowerCase()))]
  };
}
