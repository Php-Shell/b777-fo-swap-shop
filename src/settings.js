import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";

const DEFINITIONS = {
  auto_publish: {
    configKey: "autoPublish",
    type: "boolean",
    label: "Auto-publish clear offers",
    help: "Clear, fully attributed offers go live immediately. Uncertain offers still require review.",
    default: config.autoPublish
  },
  implicit_single_crop_offer: {
    configKey: "implicitSingleCropOffer",
    type: "boolean",
    label: "Allow captionless single-crop offers",
    help: "Treat a captionless single-duty crop as an offered duty. Off by default.",
    default: config.implicitSingleCropOffer
  },
  learn_from_reviews: {
    configKey: "learnFromReviews",
    type: "boolean",
    label: "Learn from reviews",
    help: "Approvals and corrections build a trusted signature. After two similar approvals with no conflicting rejections, similar ambiguous intent can auto-publish when other checks pass.",
    default: config.learnFromReviews
  },
  trim_context_days: {
    configKey: "trimContextDays",
    type: "boolean",
    label: "Trim off days from market offers",
    help: "Discard every off/training/sim/standby row from market posts. Only flight (and unidentified) duties are kept, so day-off rows never need manual removal.",
    default: config.trimContextDays
  },
  implicit_single_duty_post_offer: {
    configKey: "implicitSingleDutyPostOffer",
    type: "boolean",
    label: "Treat terse staff-only rosters as offers",
    help: "For a group convention where a staff-only roster or single-duty screenshot is an offer even without the word offering. Multi-flight staff rosters count too. Off until validated; uncertain items still go to review.",
    default: config.implicitSingleDutyPostOffer
  },
  implicit_staff_album_offer: {
    configKey: "implicitStaffAlbumOffer",
    type: "boolean",
    label: "Treat staff-ID flight images as offers",
    help: "When a post or adjacent image carries a staff ID and shows up to twelve clear flight duties, treat each flight as a separate offer. Non-flight or uncertain items still go to review.",
    default: config.implicitStaffAlbumOffer
  },
  implicit_multi_duty_offer: {
    configKey: "implicitMultiDutyOffer",
    type: "boolean",
    label: "Treat unexplained multi-flight rosters as offers",
    help: "When a list screenshot has multiple high-confidence flights and the caption does not name a specific duty, route, or city, treat every flight as a separate offer.",
    default: config.implicitMultiDutyOffer
  },
  infer_year_from_message_date: {
    configKey: "inferYearFromMessageDate",
    type: "boolean",
    label: "Infer missing year from message date",
    help: "When month/day is visible but the year is not, infer the closest year to the message timestamp, check the OCR weekday, and show the inference.",
    default: config.inferYearFromMessageDate
  },
  attribution_window_minutes: {
    configKey: "attributionWindowMinutes",
    type: "integer",
    min: 1,
    max: 120,
    label: "Attribution window (minutes)",
    help: "How far back a late staff-ID message may attach to exactly one pending post.",
    default: config.attributionWindowMinutes
  },
  source_retention_days: {
    configKey: "sourceRetentionDays",
    type: "integer",
    min: 1,
    max: 365,
    label: "Source image retention (days)",
    help: "Source images are removed after this review window. Extracted offer fields remain.",
    default: config.sourceRetentionDays
  },
  offer_expiry_days: {
    configKey: "offerExpiryDays",
    type: "integer",
    min: 1,
    max: 365,
    label: "Offer expiry (days)",
    help: "Active offers stop appearing in the market after this many days.",
    default: config.offerExpiryDays
  },
  billing_enabled: {
    configKey: "billingEnabled",
    type: "boolean",
    label: "Membership paywall enabled",
    help: "When on, new accounts get a free trial and the Market locks after it ends. Existing accounts keep complimentary access.",
    default: config.billingEnabled
  },
  billing_trial_days: {
    configKey: "billingTrialDays",
    type: "integer",
    min: 1,
    max: 90,
    label: "Free trial (days)",
    help: "Trial length for new accounts, measured from the first successful login.",
    default: config.billingTrialDays
  },
  billing_grace_hours: {
    configKey: "billingGraceHours",
    type: "integer",
    min: 0,
    max: 168,
    label: "Failed-payment grace (hours)",
    help: "How long a past-due member keeps Market access before it locks.",
    default: config.billingGraceHours
  },
  whatsapp_enabled: {
    configKey: "whatsappEnabled",
    type: "boolean",
    label: "WhatsApp ingestion enabled",
    help: "Master switch for the optional connector. Authorization and member notice are still required.",
    default: config.whatsappEnabled
  },
  whatsapp_group_name: {
    configKey: "whatsappGroupName",
    type: "string",
    max: 120,
    label: "Expected WhatsApp group name",
    help: "Case-insensitive exact name. Change this if your group has a different title, then refresh matching groups.",
    default: config.whatsappGroupName
  },
  whatsapp_daily_catchup: {
    configKey: "whatsappDailyCatchup",
    type: "boolean",
    label: "Daily WhatsApp backfill",
    help: "Re-read the previous day while connected. Bounded and deduplicated.",
    default: config.whatsappDailyCatchup
  },
  whatsapp_catchup_limit: {
    configKey: "whatsappCatchupLimit",
    type: "integer",
    min: 1,
    max: 500,
    label: "Reconnect catch-up limit",
    help: "Maximum messages fetched after a disconnect or restart.",
    default: config.whatsappCatchupLimit
  },
  whatsapp_daily_lookback_hours: {
    configKey: "whatsappDailyLookbackHours",
    type: "integer",
    min: 1,
    max: 168,
    label: "Daily backfill hours",
    help: "How far back the daily sweep looks. Default 24.",
    default: config.whatsappDailyLookbackHours
  },
  whatsapp_daily_catchup_limit: {
    configKey: "whatsappDailyCatchupLimit",
    type: "integer",
    min: 10,
    max: 1000,
    label: "Daily backfill message cap",
    help: "If this cap is reached before the lookback cutoff, the dashboard marks a possible gap.",
    default: config.whatsappDailyCatchupLimit
  }
};

const DEFAULTS = Object.fromEntries(
  Object.entries(DEFINITIONS).map(([key, definition]) => [key, definition.default])
);

function parseValue(definition, raw) {
  if (definition.type === "boolean") {
    return /^(1|true|yes|on)$/i.test(String(raw));
  }
  if (definition.type === "string") {
    const value = String(raw || "").replace(/\s+/g, " ").trim();
    if (!value || (definition.max && value.length > definition.max)) {
      throw Object.assign(new Error("invalid_setting_value"), { code: "invalid_setting_value" });
    }
    if (definition.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw Object.assign(new Error("invalid_setting_value"), { code: "invalid_setting_value" });
    }
    return value;
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value)) {
    throw Object.assign(new Error("invalid_setting_value"), { code: "invalid_setting_value" });
  }
  if (value < definition.min || value > definition.max) {
    throw Object.assign(new Error("invalid_setting_value"), { code: "invalid_setting_value" });
  }
  return value;
}

function serializeValue(value) {
  return String(value);
}

export function applySettingsFromDb(db = getDb()) {
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  for (const [key, definition] of Object.entries(DEFINITIONS)) {
    if (!stored.has(key)) {
      config[definition.configKey] = DEFAULTS[key];
      continue;
    }
    try {
      config[definition.configKey] = parseValue(definition, stored.get(key));
    } catch {
      config[definition.configKey] = DEFAULTS[key];
    }
  }
  return getSettings(db);
}

export function getSettings(db = getDb()) {
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  return Object.fromEntries(
    Object.entries(DEFINITIONS).map(([key, definition]) => {
      let value = DEFAULTS[key];
      if (stored.has(key)) {
        try {
          value = parseValue(definition, stored.get(key));
        } catch {
          value = DEFAULTS[key];
        }
      }
      return [
        key,
        {
          value,
          type: definition.type,
          label: definition.label,
          help: definition.help,
          min: definition.min ?? null,
          max: definition.max ?? null
        }
      ];
    })
  );
}

export function updateSettings(patch = {}, actorUserId = null) {
  const db = getDb();
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw Object.assign(new Error("invalid_settings"), { code: "invalid_settings" });
  }
  const updates = [];
  for (const [key, raw] of Object.entries(patch)) {
    const definition = DEFINITIONS[key];
    if (!definition) continue;
    const value = parseValue(definition, raw);
    updates.push({ key, value, definition });
  }
  if (!updates.length) {
    return getSettings();
  }
  if (updates.some((item) => item.key === "whatsapp_enabled" && item.value === true)) {
    const state = db.prepare("SELECT authorization_ack, notice_ack FROM wa_state WHERE id = 1").get();
    if (!state?.authorization_ack || !state?.notice_ack) {
      throw Object.assign(new Error("authorization_required"), { code: "authorization_required" });
    }
  }
  const timestamp = nowIso();
  db.transaction(() => {
    for (const item of updates) {
      db.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(item.key, serializeValue(item.value), timestamp);
      db.prepare(
        "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'setting_changed', 'setting', NULL, ?, ?)"
      ).run(actorUserId, JSON.stringify({ key: item.key, value: item.value }), timestamp);
    }
  })();
  return applySettingsFromDb(db);
}

export function runtimeSettingsSnapshot() {
  return Object.fromEntries(
    Object.entries(DEFINITIONS).map(([key, definition]) => [key, config[definition.configKey]])
  );
}
