const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES = new Set([
  "flight",
  "off",
  "training",
  "office",
  "sim",
  "sby",
  "rsv",
  "avbl",
  "rest",
  "other",
  "unknown"
]);

export function validIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export function parseRouteInput(value) {
  if (value === null || value === undefined || value === "") {
    return { route: null, codes: [] };
  }
  if (typeof value !== "string" || value.length > 80) {
    throw Object.assign(new Error("invalid_route"), { code: "invalid_route" });
  }
  const codes = value
    .toUpperCase()
    .split(/\s*(?:–|—|−|-|→|>|\/|,|\bTO\b)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!codes.length || codes.some((code) => !/^[A-Z]{3}$/.test(code))) {
    throw Object.assign(new Error("invalid_route"), { code: "invalid_route" });
  }
  return { route: codes.join("–"), codes };
}

export function parseDutyCodeInput(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") {
    throw Object.assign(new Error("duty_code_must_be_a_string"), { code: "duty_code_must_be_a_string" });
  }
  const code = value.trim().toUpperCase();
  if (!/^\d{2,6}(?:-[A-Z])?$/.test(code)) {
    throw Object.assign(new Error("invalid_duty_code"), { code: "invalid_duty_code" });
  }
  return code;
}

export function parseStaffIdInput(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{6}$/.test(value)) {
    throw Object.assign(new Error("staff_id_must_be_exactly_six_digits"), {
      code: "staff_id_must_be_exactly_six_digits"
    });
  }
  return value;
}

export function buildDutyEditFields(body) {
  const fields = {};
  if (Object.prototype.hasOwnProperty.call(body, "start_date")) {
    if (body.start_date !== null && body.start_date !== "" && !validIsoDate(body.start_date)) {
      throw Object.assign(new Error("invalid_start_date"), { code: "invalid_start_date" });
    }
    fields.start_date = body.start_date || null;
  }
  if (Object.prototype.hasOwnProperty.call(body, "end_date")) {
    if (body.end_date !== null && body.end_date !== "" && !validIsoDate(body.end_date)) {
      throw Object.assign(new Error("invalid_end_date"), { code: "invalid_end_date" });
    }
    fields.end_date = body.end_date || null;
  }
  if (fields.start_date && fields.end_date && fields.start_date > fields.end_date) {
    throw Object.assign(new Error("date_range_reversed"), { code: "date_range_reversed" });
  }
  if (fields.start_date && !fields.end_date) fields.end_date = fields.start_date;
  if (fields.start_date) {
    fields.date_precision = "full";
    fields.year_inferred = 0;
  }
  if (Object.prototype.hasOwnProperty.call(body, "duty_code")) {
    fields.duty_code = parseDutyCodeInput(body.duty_code);
  }
  if (Object.prototype.hasOwnProperty.call(body, "route")) {
    const route = parseRouteInput(body.route);
    fields.route = route.route;
    fields.route_codes_json = JSON.stringify(route.codes);
  }
  if (Object.prototype.hasOwnProperty.call(body, "category")) {
    if (!CATEGORIES.has(body.category)) {
      throw Object.assign(new Error("invalid_category"), { code: "invalid_category" });
    }
    fields.category = body.category;
  }
  if (Object.prototype.hasOwnProperty.call(body, "times")) {
    if (!Array.isArray(body.times) || body.times.length > 12) {
      throw Object.assign(new Error("invalid_times"), { code: "invalid_times" });
    }
    const times = body.times.map((value) => String(value));
    if (times.some((value) => !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(value))) {
      throw Object.assign(new Error("invalid_times"), { code: "invalid_times" });
    }
    fields.times_json = JSON.stringify(times);
  }
  if (Object.prototype.hasOwnProperty.call(body, "uncertain")) {
    fields.uncertain = body.uncertain ? 1 : 0;
  }
  if (Object.prototype.hasOwnProperty.call(body, "augmenting")) {
    fields.augmenting = body.augmenting ? 1 : 0;
  }
  return fields;
}

export function validateUserCaption(value, max = 1200) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (text.length > max) {
    throw Object.assign(new Error("caption_too_long"), { code: "caption_too_long" });
  }
  return text;
}
