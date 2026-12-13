import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

dotenv.config();

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(rootDir, process.env.DATA_DIR || "data");
const appPublicUrl = process.env.APP_PUBLIC_URL || "https://crewsouk.app";
let defaultWebauthnRpId = "crewsouk.app";
try {
  defaultWebauthnRpId = new URL(appPublicUrl).hostname.replace(/^www\./, "");
} catch {
  defaultWebauthnRpId = "crewsouk.app";
}

function bool(value, fallback = false) {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes|on)$/i.test(value);
}

function int(value, fallback, min, max) {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function staffNumber(value, fallback) {
  const normalized = String(value ?? "").trim();
  return /^\d{6}$/.test(normalized) ? normalized : fallback;
}

const polarSandbox = bool(process.env.POLAR_SANDBOX, false);

export const config = {
  rootDir,
  dataDir,
  mediaDir: path.join(dataDir, "media"),
  waSessionDir: process.env.WHATSAPP_SESSION_DIR
    ? path.resolve(process.env.WHATSAPP_SESSION_DIR)
    : path.join(dataDir, "whatsapp-session"),
  dbPath: path.join(dataDir, "swapmarket.sqlite"),
  port: int(process.env.PORT, 3000, 1, 65535),
  nodeEnv: process.env.NODE_ENV || "development",
  demoMode: bool(process.env.DEMO_MODE, true),
  sessionSecret: process.env.SESSION_SECRET || "local-demo-only-change-this-secret",
  initialAdminUsername: process.env.INITIAL_ADMIN_USERNAME || "admin",
  initialAdminStaffNumber: staffNumber(process.env.INITIAL_ADMIN_STAFF_NUMBER, "000000"),
  appPublicUrl,
  webauthnRpId: process.env.WEBAUTHN_RP_ID || defaultWebauthnRpId,
  webauthnOrigins: process.env.WEBAUTHN_ORIGINS || "",
  smtpHost: process.env.SMTP_HOST || "smtp.gmail.com",
  smtpPort: int(process.env.SMTP_PORT, 587, 1, 65535),
  smtpSecure: bool(process.env.SMTP_SECURE, false),
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
  mailFrom: process.env.MAIL_FROM || process.env.SMTP_USER || "CrewSouk <no-reply@example.com>",
  mailReplyTo: process.env.MAIL_REPLY_TO || "",
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || "",
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || "",
  vapidSubject: process.env.VAPID_SUBJECT || "mailto:invites@crewsouk.app",
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || "",
  telegramChatId: process.env.TELEGRAM_CHAT_ID || "",
  telegramDigestHour: int(process.env.TELEGRAM_DIGEST_HOUR, 8, 0, 23),
  freezeSpikeMessages: int(process.env.FREEZE_SPIKE_MESSAGES, 10, 1, 1000),
  freezeSpikeBuckets: int(process.env.FREEZE_SPIKE_BUCKETS, 3, 1, 12),
  freezeSpikeBurst: int(process.env.FREEZE_SPIKE_BURST, 30, 1, 10000),
  freezeSpikeLookbackHours: int(process.env.FREEZE_SPIKE_LOOKBACK_HOURS, 3, 1, 24),
  initialAdminPassword: process.env.INITIAL_ADMIN_PASSWORD || "local-admin-change-me",
  initialCrewUsername: process.env.INITIAL_CREW_USERNAME || "crew",
  initialCrewPassword: process.env.INITIAL_CREW_PASSWORD || "local-crew-change-me",
  initialCrewStaffNumber: staffNumber(process.env.INITIAL_CREW_STAFF_NUMBER, "123456"),
  autoPublish: bool(process.env.AUTO_PUBLISH, false),
  implicitSingleCropOffer: bool(process.env.IMPLICIT_SINGLE_CROP_OFFER, false),
  implicitSingleDutyPostOffer: bool(process.env.IMPLICIT_SINGLE_DUTY_POST_OFFER, false),
  implicitStaffAlbumOffer: bool(process.env.IMPLICIT_STAFF_ALBUM_OFFER, true),
  implicitMultiDutyOffer: bool(process.env.IMPLICIT_MULTI_DUTY_OFFER, true),
  trimContextDays: bool(process.env.TRIM_CONTEXT_DAYS, true),
  learnFromReviews: bool(process.env.LEARN_FROM_REVIEWS, true),
  inferYearFromMessageDate: bool(process.env.INFER_YEAR_FROM_MESSAGE_DATE, true),
  attributionWindowMinutes: int(process.env.ATTRIBUTION_WINDOW_MINUTES, 5, 1, 120),
  duplicateSignupStaffAllowlist: String(process.env.DUPLICATE_SIGNUP_STAFF_ALLOWLIST || "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => /^\d{6}$/.test(value)),
  sourceRetentionDays: int(process.env.SOURCE_RETENTION_DAYS, 3, 1, 365),
  offerExpiryDays: int(process.env.OFFER_EXPIRY_DAYS, 30, 1, 365),
  maxUploadBytes: int(process.env.MAX_UPLOAD_BYTES, 15 * 1024 * 1024, 1024, 100 * 1024 * 1024),
  maxImagePixels: int(process.env.MAX_IMAGE_PIXELS, 20_000_000, 100_000, 100_000_000),
  maxMediaBytes: int(process.env.MAX_MEDIA_BYTES, 20 * 1024 * 1024, 1024, 100 * 1024 * 1024),
  workerConcurrency: int(process.env.WORKER_CONCURRENCY, 1, 1, 2),
  jobMaxAttempts: int(process.env.JOB_MAX_ATTEMPTS, 3, 1, 10),
  parserVersion: process.env.OCR_PARSER_VERSION || "2026-12-03.1",
  modelVersion:
    process.env.OCR_MODEL_VERSION || "paddleocr-3.3.2+ppocrv4-hf-3cc09f3-f97b62f",
  whatsappEnabled: bool(process.env.WHATSAPP_ENABLED, false),
  whatsappCatchupLimit: int(process.env.WHATSAPP_CATCHUP_LIMIT, 50, 1, 500),
  whatsappDailyCatchup: bool(process.env.WHATSAPP_DAILY_CATCHUP, true),
  whatsappDailyLookbackHours: int(process.env.WHATSAPP_DAILY_LOOKBACK_HOURS, 24, 1, 168),
  whatsappDailyCatchupLimit: int(process.env.WHATSAPP_DAILY_CATCHUP_LIMIT, 300, 10, 1000),
  whatsappBackfillLimit: int(process.env.WHATSAPP_BACKFILL_LIMIT, 1000, 100, 5000),
  whatsappSweepEnabled: bool(process.env.WHATSAPP_SWEEP, true),
  whatsappSweepIntervalMinutes: int(process.env.WHATSAPP_SWEEP_INTERVAL_MINUTES, 1440, 5, 1440),
  whatsappSweepLookbackHours: int(process.env.WHATSAPP_SWEEP_LOOKBACK_HOURS, 72, 1, 168),
  whatsappSweepLimit: int(process.env.WHATSAPP_SWEEP_LIMIT, 1200, 100, 5000),
  whatsappGroupName: process.env.WHATSAPP_GROUP_NAME || "B777 FO swap shop",
  whatsappChromiumExecutable: process.env.WHATSAPP_CHROMIUM_EXECUTABLE || "",
  maxOcrMs: int(process.env.MAX_OCR_MS, 90_000, 5_000, 300_000),
  pythonBin: process.env.PYTHON_BIN || (process.env.NODE_ENV === "production" ? "/opt/venv/bin/python" : "python3"),
  ocrScript: path.join(rootDir, "worker", "ocr_worker.py"),
  billingEnabled: bool(process.env.BILLING_ENABLED, false),
  billingTrialDays: int(process.env.BILLING_TRIAL_DAYS, 7, 1, 90),
  billingGraceHours: int(process.env.BILLING_GRACE_HOURS, 24, 0, 168),
  billingPriceEurCents: int(process.env.BILLING_PRICE_EUR_CENTS, 149, 50, 100000),
  billingPriceAedCents: int(process.env.BILLING_PRICE_AED_CENTS, 999, 200, 100000),
  billingPriceMonthlyAedCents: int(process.env.BILLING_PRICE_MONTHLY_AED_CENTS, 999, 200, 100000),
  billingPriceYearlyAedCents: int(process.env.BILLING_PRICE_YEARLY_AED_CENTS, 7999, 1000, 1000000),
  polarAccessToken: process.env.POLAR_ACCESS_TOKEN || "",
  polarWebhookSecret: process.env.POLAR_WEBHOOK_SECRET || "",
  polarProductId: process.env.POLAR_PRODUCT_ID || "",
  polarProductIdMonthly: process.env.POLAR_PRODUCT_ID_MONTHLY || process.env.POLAR_PRODUCT_ID || "",
  polarProductIdYearly: process.env.POLAR_PRODUCT_ID_YEARLY || "1c43a85b-345f-47d8-92a9-5beb0eef6239",
  polarSandbox,
  polarApiBase: polarSandbox
    ? "https://sandbox-api.polar.sh/v1"
    : "https://api.polar.sh/v1",
  resendApiKey: process.env.RESEND_API_KEY || "",
  resendFrom: process.env.RESEND_FROM || "CrewSouk <hello@crewsouk.app>",
  billingMock: bool(process.env.BILLING_MOCK, false),
  airlabsApiKey: process.env.AIRLABS_API_KEY || "",
  airlabsAirlineIata: process.env.AIRLABS_AIRLINE_IATA || "EK",
  airlabsMonthlyLimit: int(process.env.AIRLABS_MONTHLY_LIMIT, 1000, 1, 100000),
  // Keep this many calls untouched before the 15th so later-month work is safe.
  airlabsPrePublishLimit: int(process.env.AIRLABS_PRE_PUBLISH_LIMIT, 500, 0, 100000),
  airlabsPageSize: int(process.env.AIRLABS_PAGE_SIZE, 50, 1, 500),
  airlabsCacheTtlDays: int(process.env.AIRLABS_CACHE_TTL_DAYS, 30, 1, 365),
  airlabsRequestTimeoutMs: int(process.env.AIRLABS_REQUEST_TIMEOUT_MS, 15000, 1000, 60000),
  cookieName: "swap_session"
};

export function ensureDataDirs() {
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(config.mediaDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(config.dataDir, 0o700);
    fs.chmodSync(config.mediaDir, 0o700);
  } catch {
    // Windows and some mounted volumes do not support POSIX modes.
  }
}

ensureDataDirs();
