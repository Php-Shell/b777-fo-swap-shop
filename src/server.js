import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import express from "express";
import multer from "multer";
import QRCode from "qrcode";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import {
  changePassword,
  createSessionForUser,
  loadUser,
  login,
  loginRateLimit,
  logout,
  publicUser,
  registerRateLimit,
  requireAdmin,
  requireAuth,
  requireCsrf,
  requireSession,
  resetRateLimit
} from "./auth.js";
import {
  createInvite,
  createPasswordReset,
  findValidPasswordResetCode,
  listInvites,
  listUsers,
  markInviteOpened,
  registerWithInvite,
  resetPasswordWithCode,
  revokeInvite
} from "./accounts.js";
import { applySettingsFromDb, getSettings, updateSettings } from "./settings.js";
import { feedbackSignature, recordReviewFeedback } from "./learning.js";
import {
  buildInvitationLink,
  isMailConfigured,
  isResendConfigured,
  sendInvitationEmail,
  sendPasswordResetEmail,
  sendRosterShareEmail
} from "./mailer.js";
import {
  MAX_ROSTER_SHARE_CONTACTS,
  ROSTER_SHARE_ROLES,
  buildRosterShareEmail,
  getRosterShareSettings,
  normalizeRosterShareContacts,
  saveRosterShareSettings
} from "./rosterShare.js";
import { log } from "./logger.js";
import { withPricing } from "./pricing.js";
import { buildChains, pairFingerprintFor } from "./chains.js";
import {
  findPlan,
  getPlanRow,
  planCopyText,
  presentPlan,
  recordProgress,
  revalidatePlan,
  setBridgeAcceptance,
  setInterest,
  upsertPlanFromChain
} from "./chainPlans.js";
import { notifyAdmins } from "./notifications.js";
import { sendTelegramMessage } from "./telegram.js";
import { publishEvent, sseHandler } from "./sse.js";
import { createSource, registerPersonalRoster, requeueSource } from "./ingest.js";
import {
  canReceiveMarketAlerts,
  createCheckoutSession,
  createPortalSession,
  getBillingAccess,
  handlePolarWebhook,
  mockActivate,
  refreshFromPolar
} from "./billing.js";
import {
  allowedRosterMonths,
  currentRosterMonth,
  monthKeyFromDateKey,
  rosterMonthLabel
} from "./rosterMonth.js";
import { deleteMediaFile, safeMediaPath, validateAndStoreImage } from "./media.js";
import { maskStaffId } from "./pipeline/staffIds.js";
import { fullRouteCodes } from "./pipeline/routes.js";
import { isFreighterDuty } from "./freighters.js";
import { evaluateOfferForUser } from "./pipeline/matching.js";
import { replayDemoEvents } from "./adapters/demo.js";
import { buildDutyEditFields, parseStaffIdInput } from "./validation.js";
import { setDutyOverrides } from "./overrides.js";
import { detectCompensation, extractWantedDetails } from "./pipeline/intent.js";
import { dedupeMarketRows } from "./pipeline/marketDedupe.js";
import { decideDuplicate, linkOfferSource } from "./pipeline/dedupe.js";
import {
  classifyTripKind,
  fetchRoutes,
  findFlightCandidates,
  getAirlabsStatus,
  loadRouteIndex,
  prunePastFlightDates,
  refreshRoutesForMonth,
  resolveTrip,
  seedAirport,
  upsertRoutes
} from "./airlabs.js";
import { buildClientMeta, listUserDevices } from "./device.js";
import {
  createTelegramLinkCode,
  telegramStatus,
  unlinkTelegram
} from "./telegramLinks.js";
import {
  addWatch,
  listWatches,
  notifyWatchMatches,
  removeWatch,
  serializeWatch
} from "./watchlist.js";
import { notifyMatchesForUser, notifyNewMatches } from "./matchAlerts.js";
import { detectFreezePublication } from "./freeze.js";
import {
  addDaysToDateKey,
  dubaiDateKey,
  flightDateForDuty,
  isDutyExpiringSoon,
  isDutyVisible,
  minimumVisibleDutyDate,
  startOfDubaiDay
} from "./marketTime.js";
import { continentForRoute, continentsForRoute } from "./continents.js";
import { dutyShapeInfo, tripShapeLabel } from "./dutyShape.js";
import { layoverCitiesForCodes } from "./layoverLinks.js";
import { detectMutualMatches, mutualMatchesForOffer } from "./mutualMatches.js";
import {
  createNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead
} from "./notifications.js";
import {
  countPushSubscriptions,
  ensureVapid,
  removePushSubscription,
  savePushSubscription,
  sendPushToUser
} from "./push.js";
import { getWhatsAppAdminState, runWhatsAppCommand } from "./adapters/whatsapp/connector.js";
import {
  deleteBiometricCredential,
  listBiometricCredentials,
  webauthnLoginOptions,
  webauthnLoginVerify,
  webauthnRegisterOptions,
  webauthnRegisterVerify,
  webauthnTestOptions,
  webauthnTestVerify
} from "./webauthn.js";

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxUploadBytes,
    files: 1,
    fields: 8,
    fieldSize: 4096
  }
});

app.disable("x-powered-by");
app.set("trust proxy", false);
const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self' https://polar.sh https://sandbox.polar.sh; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const ADMIN_EMBED_CSP = CONTENT_SECURITY_POLICY.replace(
  "frame-ancestors 'none'",
  "frame-ancestors 'self'"
);
app.use((req, res, next) => {
  res.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Permissions-Policy",
    'camera=(), microphone=(), geolocation=(), payment=(self "https://polar.sh" "https://sandbox.polar.sh")'
  );
  if (config.nodeEnv === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(
  express.json({
    limit: "256kb",
    verify: (req, res, buffer) => {
      if (req.path === "/api/polar/webhook") req.rawBody = buffer;
    }
  })
);
app.use(loadUser);

app.get("/api/health", (req, res) => {
  try {
    getDb().prepare("SELECT 1").get();
    res.json({ ok: true, service: "crewsouk", build: process.env.SERVER_BUILD || "dev" });
  } catch {
    res.status(503).json({ ok: false });
  }
});

app.post("/api/auth/login", loginRateLimit, login);
app.post("/api/auth/register", registerRateLimit, async (req, res, next) => {
  try {
    if (req.body?.acceptTerms !== true) {
      return res.status(400).json({ error: "terms_required" });
    }
    const meta = buildClientMeta(req, req.body?.client);
    const user = registerWithInvite({
      inviteCode: req.body?.inviteCode,
      username: req.body?.username,
      displayName: req.body?.displayName,
      password: req.body?.password,
      client: meta,
      termsAcceptedAt: nowIso()
    });
    publishEvent("account_created", "user", user.id, { role: user.role });
    try {
      const db = getDb();
      if (user.referred_by_user_id) {
        createNotification(db, {
          userId: user.referred_by_user_id,
          kind: "referral",
          title: "Your friend joined CrewSouk",
          body: `${user.display_name || user.username} created an account with your invitation.`,
          link: null,
          dedupeKey: `referral-joined:${user.id}`,
          mirror: false,
          push: false
        });
      }
      createNotification(db, {
        userId: user.id,
        kind: "info",
        title: "Welcome to CrewSouk",
        body: "Upload your roster to see which swaps fit your duties.",
        link: "/#roster",
        dedupeKey: `welcome:${user.id}`,
        mirror: false,
        push: false
      });
    } catch {
      // notifications are best-effort
    }
    res.status(201).json(createSessionForUser(res, user, meta));
  } catch (error) {
    next(error);
  }
});
app.post("/api/auth/reset-password", resetRateLimit, async (req, res, next) => {
  try {
    resetPasswordWithCode({
      username: req.body?.username,
      resetCode: req.body?.resetCode,
      newPassword: req.body?.newPassword
    });
    publishEvent("password_reset_completed", "user", null, {});
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});
app.post("/api/auth/request-reset", resetRateLimit, async (req, res, next) => {
  try {
    const staffNumber = String(req.body?.staffNumber || req.body?.username || "").trim();
    if (!/^\d{6}$/.test(staffNumber)) {
      return res.status(400).json({ error: "staff_id_must_be_exactly_six_digits" });
    }
    const db = getDb();
    const user = db
      .prepare(
        `SELECT id, username, staff_number, active FROM users
         WHERE (lower(username) = ? OR staff_number = ?) AND active = 1`
      )
      .get(staffNumber.toLowerCase(), staffNumber);
    // Always respond the same way so the page cannot be used to probe accounts.
    if (user) {
      const reset = createPasswordReset({
        userId: user.id,
        createdBy: user.id,
        expiresMinutes: 30
      });
      const to = `s${staffNumber}@emirates.com`;
      let mailed = false;
      try {
        const mail = await sendPasswordResetEmail({ to, code: reset.code, username: user.username });
        mailed = Boolean(mail?.sent);
      } catch (error) {
        log.warn("reset_request_email_failed", { code: error.code || error.name });
      }
      try {
        const adminCount = notifyAdmins(db, {
          kind: "security",
          title: "Password reset requested",
          body: `Staff ${staffNumber} requested a new password reset code. It was sent to ${to} and expires in 30 minutes.`,
          mirror: false,
          push: true
        });
        if (adminCount) {
          void sendTelegramMessage(
            `🔐 Password reset requested\nStaff ${staffNumber}\nSent to ${to}\nExpires in 30 minutes.`
          ).catch(() => {});
        }
      } catch (error) {
        log.warn("reset_request_admin_notify_failed", { code: error.code || error.name });
      }
      publishEvent("password_reset_requested", "user", user.id, { mailed });
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});
app.post("/api/auth/webauthn/login/options", loginRateLimit, webauthnLoginOptions);
app.post("/api/auth/webauthn/login/verify", loginRateLimit, webauthnLoginVerify);

const visitThrottle = new Map();
app.post("/api/visits", (req, res) => {
  const view = String(req.body?.view || "").slice(0, 24).toLowerCase();
  if (!["login", "onboarding", "market", "roster", "settings", "review"].includes(view)) {
    return res.status(204).end();
  }
  const day = dubaiDateKey();
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || req.socket.remoteAddress || "";
  const userAgent = String(req.headers["user-agent"] || "").slice(0, 300);
  const visitorHash = crypto
    .createHmac("sha256", config.sessionSecret)
    .update(`${day}|${ip}|${userAgent}`)
    .digest("hex");
  const throttleKey = `${visitorHash}:${view}`;
  const now = Date.now();
  if (now - (visitThrottle.get(throttleKey) || 0) < 5000) return res.status(204).end();
  visitThrottle.set(throttleKey, now);
  if (visitThrottle.size > 5000) visitThrottle.clear();
  const timestamp = nowIso();
  const db = getDb();
  db.prepare(
    `INSERT INTO site_page_views (day, view, count, updated_at) VALUES (?, ?, 1, ?)
     ON CONFLICT(day, view) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`
  ).run(day, view, timestamp);
  db.prepare(
    `INSERT OR IGNORE INTO site_visitors (day, visitor_hash, first_seen_at) VALUES (?, ?, ?)`
  ).run(day, visitorHash, timestamp);
  res.status(204).end();
});
app.post("/api/polar/webhook", async (req, res) => {
  const result = await handlePolarWebhook(req);
  res.status(result.status).json(result.body);
});

app.use("/api", requireCsrf);
app.post("/api/auth/webauthn/register/options", requireAuth, webauthnRegisterOptions);
app.post("/api/auth/webauthn/register/verify", requireAuth, webauthnRegisterVerify);
app.post("/api/auth/webauthn/test/options", requireAuth, webauthnTestOptions);
app.post("/api/auth/webauthn/test/verify", requireAuth, webauthnTestVerify);
app.get("/api/auth/webauthn/credentials", requireAuth, listBiometricCredentials);
app.delete("/api/auth/webauthn/credentials/:id", requireAuth, deleteBiometricCredential);

app.get("/api/auth/devices", requireAuth, (req, res) => {
  const devices = listUserDevices(getDb(), req.user.id, req.session?.id);
  res.json({ devices });
});

app.get("/api/auth/telegram/status", requireAuth, async (req, res, next) => {
  try {
    res.json(await telegramStatus(req.user.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/telegram/link", requireAuth, async (req, res, next) => {
  try {
    const status = await telegramStatus(req.user.id);
    if (!status.configured || !status.botUsername) {
      return res.status(503).json({ error: "telegram_not_configured" });
    }
    if (status.linked) {
      return res.json({ ok: true, linked: true, username: status.username });
    }
    const link = createTelegramLinkCode(req.user.id);
    res.status(201).json({
      ok: true,
      linked: false,
      url: `https://t.me/${status.botUsername}?start=${encodeURIComponent(link.code)}`,
      expiresAt: link.expiresAt,
      botUsername: status.botUsername
    });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/auth/telegram/link", requireAuth, (req, res) => {
  unlinkTelegram(req.user.id);
  res.json({ ok: true });
});

app.get("/api/session", async (req, res, next) => {
  try {
    const db = getDb();
    const account = req.user ? getAccountProfile(db, req.user.id) : null;
    const billing = req.user
      ? await withPricing(getBillingAccess(db, req.user, { startTrial: true }), req)
      : null;
    res.json({
      ...sessionInfoResponse(req),
      account,
      billing,
      freeze: req.user ? detectFreezePublication(db).status : null,
      features: {
        demoMode: config.demoMode,
        autoPublish: config.autoPublish,
        implicitSingleCropOffer: config.implicitSingleCropOffer,
        whatsappEnabled: config.whatsappEnabled,
        sourceRetentionDays: config.sourceRetentionDays
      },
      disclaimer:
        "Matches are informational only. This tool never approves a swap and does not assess legality, rest, qualification, or airline approval."
    });
  } catch (error) {
    next(error);
  }
});

function sessionInfoResponse(req) {
  if (!req.user) return { user: null, csrfToken: null };
  return { user: publicUser(req.user), csrfToken: req.session.csrfToken };
}

app.get("/api/billing", requireAuth, async (req, res, next) => {
  try {
    res.json({
      billing: await withPricing(getBillingAccess(getDb(), req.user, { startTrial: true }), req)
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/billing/checkout", requireAuth, async (req, res, next) => {
  try {
    const checkout = await createCheckoutSession(getDb(), req.user, req, {
      interval: req.body?.interval
    });
    res.json(checkout);
  } catch (error) {
    if (
      error.code === "billing_disabled" ||
      error.code === "billing_not_configured" ||
      error.code === "yearly_not_configured"
    ) {
      return res.status(409).json({ error: error.code });
    }
    next(error);
  }
});

app.post("/api/billing/refresh", requireAuth, async (req, res, next) => {
  try {
    const billing = await refreshFromPolar(getDb(), req.user);
    res.json({ billing: await withPricing(billing, req) });
  } catch (error) {
    if (error.code === "billing_not_configured") {
      return res.status(409).json({ error: error.code });
    }
    next(error);
  }
});

app.post("/api/billing/portal", requireAuth, async (req, res, next) => {
  try {
    const portal = await createPortalSession(getDb(), req.user, {
      returnUrl:
        req.body?.intent === "cancel"
          ? `${config.appPublicUrl.replace(/\/$/, "")}/?canceled=1#settings`
          : undefined
    });
    res.json(portal);
  } catch (error) {
    if (error.code === "billing_not_configured") {
      return res.status(409).json({ error: error.code });
    }
    next(error);
  }
});

if (config.billingMock) {
  app.post("/api/billing/mock-activate", requireAuth, async (req, res, next) => {
    try {
      const billing = mockActivate(getDb(), req.user);
      res.json({ billing: await withPricing(billing, req) });
    } catch (error) {
      next(error);
    }
  });
}

app.post("/api/auth/logout", requireSession, logout);
app.post("/api/auth/password", requireSession, changePassword);

app.get("/api/events", requireAuth, sseHandler);

app.get("/api/notifications", requireAuth, (req, res) => {
  res.json(listNotifications(req.user.id));
});

app.post("/api/notifications/read-all", requireAuth, (req, res) => {
  const changed = markAllNotificationsRead(req.user.id);
  res.json({ ok: true, changed });
});

app.post("/api/notifications/:id/read", requireAuth, (req, res) => {
  const changed = markNotificationRead(req.user.id, Number(req.params.id));
  if (!changed) return res.status(404).json({ error: "notification_not_found" });
  res.json({ ok: true });
});

app.get("/api/push/config", requireAuth, (req, res) => {
  const db = getDb();
  const keys = ensureVapid(db);
  res.json({
    enabled: Boolean(keys?.publicKey),
    publicKey: keys?.publicKey || null,
    subscriptions: countPushSubscriptions(db, req.user.id)
  });
});

app.post("/api/push/subscribe", requireAuth, (req, res) => {
  const saved = savePushSubscription(
    getDb(),
    req.user.id,
    req.body?.subscription,
    req.get("user-agent") || ""
  );
  if (!saved) return res.status(400).json({ error: "invalid_push_subscription" });
  res.json({ ok: true });
});

app.post("/api/push/unsubscribe", requireAuth, (req, res) => {
  const endpoint = String(req.body?.endpoint || "").trim();
  if (!endpoint) return res.status(400).json({ error: "invalid_push_subscription" });
  removePushSubscription(getDb(), req.user.id, endpoint);
  res.json({ ok: true });
});

app.post("/api/push/prompt-seen", requireAuth, (req, res) => {
  getDb()
    .prepare("UPDATE users SET push_prompted_at = COALESCE(push_prompted_at, ?) WHERE id = ?")
    .run(nowIso(), req.user.id);
  res.json({ ok: true });
});

app.post("/api/push/test", requireAuth, async (req, res, next) => {
  try {
    const sent = await sendPushToUser(getDb(), req.user.id, {
      title: "CrewSouk test notification",
      body: "Browser notifications are working on this device.",
      link: "/#market",
      kind: "test"
    });
    if (!sent) return res.status(409).json({ error: "push_not_subscribed" });
    res.json({ ok: true, sent });
  } catch (error) {
    next(error);
  }
});

app.get("/api/market/count", (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    const db = getDb();
    const now = new Date();
    const minDutyDate = minimumVisibleDutyDate(now);
    db.prepare(
      "UPDATE offers SET status = 'expired', updated_at = ? WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at < ?"
    ).run(nowIso(), nowIso());
    const userId = req.user?.id ?? null;
    const staffNumber = /^\d{6}$/.test(String(req.user?.staff_number || ""))
      ? req.user.staff_number
      : null;
    const rows = db
      .prepare(
        `SELECT o.id AS offer_id, o.owner_user_id, o.sender_key, o.created_at, o.updated_at,
                d.category, d.duty_code, d.route, d.start_date, d.end_date, d.times_json,
                d.evidence_json,
                COALESCE((
                  SELECT MAX(s2.occurred_at)
                  FROM offer_sources os2 JOIN sources s2 ON s2.id = os2.source_id
                  WHERE os2.offer_id = o.id
                ), src.occurred_at) AS source_occurred_at,
                COALESCE((
                  SELECT MAX(s2.created_at)
                  FROM offer_sources os2 JOIN sources s2 ON s2.id = os2.source_id
                  WHERE os2.offer_id = o.id
                ), src.created_at) AS source_created_at,
                s.id AS staff_id, s.normalized_value AS staff_number
         FROM offers o
         LEFT JOIN duties d ON d.id = o.duty_id
         JOIN sources src ON src.id = o.source_id
         LEFT JOIN staff_ids s ON s.id = o.staff_id_id
         WHERE o.status = 'active' AND o.intent = 'offered' AND src.archived_at IS NULL
           AND d.start_date IS NOT NULL AND (d.start_date >= ? OR o.owner_user_id = ?)
           AND (s.normalized_value IS NULL OR ? IS NULL OR s.normalized_value <> ? OR o.owner_user_id = ?)
         ORDER BY o.updated_at DESC, o.id DESC LIMIT 1000`
      )
      .all(minDutyDate, userId, staffNumber, staffNumber, userId);
    res.json({ count: dedupeMarketRows(rows).length });
  } catch (error) {
    next(error);
  }
});

app.get("/api/market", requireAuth, async (req, res, next) => {
  try {
  res.set("Cache-Control", "no-store");
  const db = getDb();
  const now = new Date();
  const minDutyDate = minimumVisibleDutyDate(now);
  db.prepare("UPDATE offers SET status = 'expired', updated_at = ? WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at < ?").run(nowIso(), nowIso());
  const rows = db
    .prepare(
      `SELECT o.id AS offer_id, o.owner_user_id, o.sender_key, o.intent, o.status, o.attribution_status,
              o.offered_dates_json, o.wanted_dates_json, o.wanted_routes_json, o.wanted_types_json,
              o.wanted_text, o.conditions_text, o.confidence, o.created_at, o.updated_at,
              d.id AS duty_id, d.category, d.duty_code, d.route, d.route_codes_json,
              d.start_date, d.end_date, d.date_precision, d.year_inferred, d.times_json,
              d.confidence AS duty_confidence, d.uncertain, d.evidence_json,
              o.compensation_flag, src.caption AS source_caption,
              COALESCE((
                SELECT MAX(s2.occurred_at)
                FROM offer_sources os2 JOIN sources s2 ON s2.id = os2.source_id
                WHERE os2.offer_id = o.id
              ), src.occurred_at) AS source_occurred_at,
              COALESCE((
                SELECT MAX(s2.created_at)
                FROM offer_sources os2 JOIN sources s2 ON s2.id = os2.source_id
                WHERE os2.offer_id = o.id
              ), src.created_at) AS source_created_at,
              s.id AS staff_id, s.normalized_value AS staff_number
       FROM offers o
       LEFT JOIN duties d ON d.id = o.duty_id
       JOIN sources src ON src.id = o.source_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND src.archived_at IS NULL
         AND d.start_date IS NOT NULL AND (d.start_date >= ? OR o.owner_user_id = ?)
         AND (s.normalized_value IS NULL OR ? IS NULL OR s.normalized_value <> ? OR o.owner_user_id = ?)
       ORDER BY o.updated_at DESC, o.id DESC LIMIT 1000`
    )
    .all(minDutyDate, req.user.id, req.user.staff_number ?? null, req.user.staff_number ?? null, req.user.id);
  const verified = isVerifiedCrew(db, req.user.id);
  const routeIndex = loadRouteIndex(db);
  const uniqueRows = dedupeMarketRows(rows);
  const billing = await withPricing(getBillingAccess(db, req.user, { startTrial: true, now }), req);
  if (billing.marketLocked) {
    return res.json({
      locked: true,
      lockedCount: uniqueRows.length,
      teaser: uniqueRows.slice(0, 4).map((row) => ({
        dutyCode: row.duty_code || null,
        route: row.route || null,
        category: row.category || null,
        startDate: row.start_date,
        endDate: row.end_date
      })),
      billing,
      freeze: detectFreezePublication(db, now).status,
      disclaimer:
        "Activate membership to see current swaps. Matches are informational and never an airline approval."
    });
  }
  let offers = uniqueRows.map((row) =>
    serializeMarketOffer(db, row, req.user.id, { verified, now, role: req.user.role, routeIndex })
  );
  const destination = String(req.query.destination || "").trim().toUpperCase();
  const date = String(req.query.date || "").trim();
  const matchFilter = String(req.query.match || "").trim();
  const compensationFilter = String(req.query.compensation || "").trim();
  if (destination) {
    offers = offers.filter(
      (offer) => offer.routeCodes.includes(destination) || offer.route?.includes(destination)
    );
  }
  if (date) {
    offers = offers.filter((offer) => offer.startDate && offer.endDate && date >= offer.startDate && date <= offer.endDate);
  }
  if (matchFilter) offers = offers.filter((offer) => offer.match?.verdict === matchFilter);
  if (compensationFilter === "1") offers = offers.filter((offer) => offer.compensation);
  res.json({
    offers,
    total: offers.length,
    billing,
    freeze: detectFreezePublication(db, now).status,
    disclaimer:
      "Fits known dates and stated request means only what it says. No legality, rest, qualification, or airline approval is assessed."
  });
  } catch (error) {
    next(error);
  }
});

app.post("/api/chains", requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    const now = new Date();
    const billing = await withPricing(getBillingAccess(db, req.user, { startTrial: true, now }), req);
    if (billing.marketLocked) {
      return res.status(402).json({
        error: "subscription_required",
        billing,
        freeze: detectFreezePublication(db, now).status
      });
    }
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const result = buildChains(db, req.user, {
      dutyIds: Array.isArray(req.body?.dutyIds) ? req.body.dutyIds : [],
      goalInput: req.body?.goal || {},
      mode: req.body?.mode === "same" ? "same" : "nearby",
      verified,
      now
    });
    attachConfirmationAvailability(db, result);
    res.json({ ...result, billing });
  } catch (error) {
    next(error);
  }
});


function appUrl(pathname = "/app/") {
  return `${String(config.appPublicUrl || "https://crewsouk.app").replace(/\/$/, "")}${pathname}`;
}

function pairFingerprintOrNull(db, row) {
  return pairFingerprintFor(db, {
    chainId: row.chain_id,
    role: row.role,
    requestedBy: row.requested_by,
    userId: row.user_id,
    counterpartUserId: row.counterpart_user_id,
    giveOfferId: row.give_offer_id,
    giveDutyId: row.give_duty_id,
    receiveOfferId: row.receive_offer_id,
    receiveDutyId: row.receive_duty_id
  });
}

function confirmationPresentation(db, row, { canSeeStaff = false } = {}) {
  const staff = (value) => (value ? (canSeeStaff ? value : maskStaffId(value)) : null);
  const requester = db
    .prepare("SELECT id, staff_number, display_name FROM users WHERE id = ?")
    .get(row.requested_by);
  const participant = db
    .prepare("SELECT id, staff_number, display_name FROM users WHERE id = ?")
    .get(row.user_id);
  const counterpart = row.counterpart_user_id
    ? db
        .prepare("SELECT id, staff_number, display_name FROM users WHERE id = ?")
        .get(row.counterpart_user_id)
    : null;
  const duty = (id) =>
    id
      ? db
          .prepare(
            "SELECT id, route, start_date, end_date, times_json, duty_code FROM duties WHERE id = ?"
          )
          .get(id)
      : null;
  const give = duty(row.give_duty_id);
  const receive = duty(row.receive_duty_id);
  const currentPair = pairFingerprintOrNull(db, row);
  const stale = !currentPair || currentPair !== row.pair_fingerprint;
  return {
    id: row.id,
    chainId: row.chain_id,
    role: row.role,
    status: stale && row.status === "requested" ? "expired" : row.status,
    stale: Boolean(stale),
    requester: requester
      ? { staffNumber: staff(requester.staff_number), displayName: requester.display_name || null }
      : null,
    participant: participant
      ? {
          staffNumber: staff(participant.staff_number),
          displayName: participant.display_name || null
        }
      : null,
    counterpart: counterpart
      ? {
          staffNumber: staff(counterpart.staff_number),
          displayName: counterpart.display_name || null
        }
      : null,
    give: give
      ? {
          offerId: row.give_offer_id,
          dutyId: give.id,
          route: give.route,
          startDate: give.start_date,
          endDate: give.end_date,
          times: safeJson(give.times_json, []),
          dutyCode: give.duty_code
        }
      : null,
    receive: receive
      ? {
          offerId: row.receive_offer_id,
          dutyId: receive.id,
          route: receive.route,
          startDate: receive.start_date,
          endDate: receive.end_date,
          times: safeJson(receive.times_json, []),
          dutyCode: receive.duty_code
        }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    confirmedAt: row.confirmed_at || null,
    conditional: row.role === "B",
    note:
      row.role === "B"
        ? "This is swap 2. It is conditional: the requester does not hold the bridge duty yet, so swap 2 can only happen after swap 1 succeeds."
        : "This is swap 1. Private duty-specific confirmation. No full roster is shared. Discovery only; verify the exchange on the company platform."
  };
}

function findChainInResult(result, { chainId, fingerprint }) {
  return [...(result?.results || []), ...(result?.pending || [])].find(
    (item) => item.chainId === chainId && (!fingerprint || item.fingerprint === fingerprint)
  );
}

// Tell the UI, truthfully, whether each recipient can receive an in-app
// confirmation, without exposing membership status.
function attachConfirmationAvailability(db, result) {
  for (const item of [...(result?.results || []), ...(result?.pending || [])]) {
    item.confirmationReachable = {};
    for (const role of ["B", "C"]) {
      const pair = item.confirmationPairs?.[role];
      item.confirmationReachable[role] = Boolean(
        pair?.userId && canReceiveMarketAlerts(db, pair.userId)
      );
    }
  }
  return result;
}

// One server-side revalidation path for copy, request and confirm: rebuild the
// chain from current offers/duties, freeze policy and the caller's visibility.
function revalidateChain({ db, user, dutyIds, goal, mode, verified, now }) {
  return buildChains(db, user, {
    dutyIds: Array.isArray(dutyIds) ? dutyIds : [],
    goalInput: goal || {},
    mode: mode === "same" ? "same" : "nearby",
    verified,
    now
  });
}

app.post("/api/chains/request-confirmation", requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    const now = new Date();
    const billing = await withPricing(getBillingAccess(db, req.user, { startTrial: true, now }), req);
    if (billing.marketLocked) return res.status(402).json({ error: "subscription_required" });
    const role = req.body?.role === "C" ? "C" : req.body?.role === "B" ? "B" : null;
    if (!role) return res.status(400).json({ error: "invalid_role" });
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const dutyIds = Array.isArray(req.body?.dutyIds) ? req.body.dutyIds : [];
    const goal = req.body?.goal || {};
    const mode = req.body?.mode === "same" ? "same" : "nearby";
    const result = revalidateChain({ db, user: req.user, dutyIds, goal, mode, verified, now });
    const chain = findChainInResult(result, {
      chainId: req.body?.chainId,
      fingerprint: req.body?.fingerprint
    });
    if (!chain) return res.status(409).json({ error: "chain_changed" });
    if (!chain.canRequest) {
      return res.status(409).json({ error: "not_actionable", state: chain.state });
    }
    const pair = chain.confirmationPairs?.[role];
    if (!pair || !pair.userId) return res.status(409).json({ error: "pilot_not_registered" });
    if (Number(pair.userId) === Number(req.user.id)) {
      return res.status(400).json({ error: "cannot_confirm_self" });
    }
    // Truthful in-app availability: the recipient must be able to receive a
    // market notification, otherwise say so instead of claiming it was sent.
    if (!canReceiveMarketAlerts(db, pair.userId)) {
      return res.status(409).json({ error: "in_app_unavailable" });
    }
    const existing = db
      .prepare(
        `SELECT * FROM chain_confirmations
         WHERE chain_id = ? AND fingerprint = ? AND user_id = ? AND role = ?`
      )
      .get(chain.chainId, chain.fingerprint, pair.userId, role);
    if (existing && (existing.status === "confirmed" || existing.status === "declined")) {
      return res.status(409).json({
        error: "already_answered",
        status: existing.status,
        confirmation: confirmationPresentation(db, existing, { canSeeStaff: verified })
      });
    }
    if (existing && existing.status === "requested") {
      return res.json({
        confirmation: confirmationPresentation(db, existing, { canSeeStaff: verified })
      });
    }
    const pairFingerprint = pairFingerprintOrNull(db, {
      chain_id: chain.chainId,
      role,
      requested_by: req.user.id,
      user_id: pair.userId,
      counterpart_user_id: pair.counterpartUserId,
      give_offer_id: pair.give.offerId,
      give_duty_id: pair.give.dutyId,
      receive_offer_id: pair.receive.offerId,
      receive_duty_id: pair.receive.dutyId
    });
    if (!pairFingerprint) return res.status(409).json({ error: "pair_changed" });
    const timestamp = nowIso();
    db.prepare(
      `INSERT INTO chain_confirmations
        (chain_id, fingerprint, pair_fingerprint, requested_by, user_id, role,
         give_offer_id, give_duty_id, receive_offer_id, receive_duty_id,
         counterpart_user_id, mode, goal_json, duty_ids_json, status, created_at, updated_at, confirmed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, NULL)
       ON CONFLICT(chain_id, fingerprint, user_id, role) DO UPDATE SET
         pair_fingerprint = excluded.pair_fingerprint,
         give_offer_id = excluded.give_offer_id,
         give_duty_id = excluded.give_duty_id,
         receive_offer_id = excluded.receive_offer_id,
         receive_duty_id = excluded.receive_duty_id,
         counterpart_user_id = excluded.counterpart_user_id,
         mode = excluded.mode,
         goal_json = excluded.goal_json,
         duty_ids_json = excluded.duty_ids_json,
         status = 'requested',
         updated_at = excluded.updated_at,
         confirmed_at = NULL`
    ).run(
      chain.chainId,
      chain.fingerprint,
      pairFingerprint,
      req.user.id,
      pair.userId,
      role,
      pair.give.offerId || null,
      pair.give.dutyId || null,
      pair.receive.offerId || null,
      pair.receive.dutyId || null,
      pair.counterpartUserId || null,
      chain.dateMode,
      JSON.stringify(goal || {}),
      JSON.stringify(dutyIds),
      timestamp,
      timestamp
    );
    const row = db
      .prepare(
        `SELECT * FROM chain_confirmations
         WHERE chain_id = ? AND fingerprint = ? AND user_id = ? AND role = ?`
      )
      .get(chain.chainId, chain.fingerprint, pair.userId, role);
    try {
      const plan = findPlan(db, req.user.id, chain.chainId, chain.fingerprint);
      if (plan) setInterest(db, plan.id, req.user.id, role === "C" ? 1 : 2, "request", null);
    } catch {
      // best effort
    }
    const requester = db
      .prepare("SELECT staff_number FROM users WHERE id = ?")
      .get(req.user.id);
    try {
      const conditional = role === "B";
      const requesterLabel = `Staff ${requester?.staff_number || req.user.id}`;
      createNotification(db, {
        userId: pair.userId,
        kind: "chain",
        title: conditional ? "Would you take this duty in a later swap?" : "Would you accept this swap?",
        body: conditional
          ? `${requesterLabel} is interested in your ${pair.give.route || "duty"} (${pair.give.startDate || "?"} → ${pair.give.endDate || "?"}) for their ${pair.receive.route || "duty"} in a later, conditional swap — they don't hold the bridge duty yet.`
          : `${requesterLabel} is interested in your ${pair.give.route || "duty"} (${pair.give.startDate || "?"} → ${pair.give.endDate || "?"}) for their ${pair.receive.route || "duty"} (${pair.receive.startDate || "?"} → ${pair.receive.endDate || "?"}) in exchange.`,
        link: appUrl(`/app/?chainConfirm=${row.id}#chains`),
        dedupeKey: `chain-confirm:${row.id}`,
        action: { type: "chain_confirmation", confirmationId: row.id, step: role === "C" ? 1 : 2 },
        mirror: true,
        push: true
      });
    } catch {
      // best effort
    }
    res.status(201).json({ confirmation: confirmationPresentation(db, row, { canSeeStaff: verified }) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/chains/copy", requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    const now = new Date();
    const billing = await withPricing(getBillingAccess(db, req.user, { startTrial: true, now }), req);
    if (billing.marketLocked) return res.status(402).json({ error: "subscription_required" });
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const result = revalidateChain({
      db,
      user: req.user,
      dutyIds: req.body?.dutyIds,
      goal: req.body?.goal,
      mode: req.body?.mode,
      verified,
      now
    });
    const chain = findChainInResult(result, {
      chainId: req.body?.chainId,
      fingerprint: req.body?.fingerprint
    });
    if (!chain) {
      return res.status(409).json({ error: "chain_changed", diagnostics: result.diagnostics });
    }
    if (!chain.canCopy) {
      return res.status(409).json({ error: "not_actionable", state: chain.state });
    }
    res.json({
      chain: {
        chainId: chain.chainId,
        fingerprint: chain.fingerprint,
        state: chain.state,
        copyText: chain.copyText,
        confirmationStatuses: chain.confirmationStatuses
      }
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/chains/confirmations/:id", requireAuth, (req, res) => {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM chain_confirmations WHERE id = ? AND user_id = ?")
    .get(Number(req.params.id), req.user.id);
  if (!row) return res.status(404).json({ error: "confirmation_not_found" });
  const canSeeStaff = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
  const presentation = confirmationPresentation(db, row, { canSeeStaff });
  if (presentation.status === "expired" && row.status === "requested") {
    db.prepare(
      "UPDATE chain_confirmations SET status = 'expired', updated_at = ? WHERE id = ?"
    ).run(nowIso(), row.id);
  }
  res.json({ confirmation: presentation });
});

// Rebuild the chain the confirmation belongs to, using the stored search
// parameters. If any offer, duty, date or the freeze policy changed so the
// chain no longer exists, the confirmation is dead even if the pair hash holds.
function chainRevalidationFor(db, row, { now }) {
  if (!row.duty_ids_json) return null;
  const requester = db.prepare("SELECT * FROM users WHERE id = ?").get(row.requested_by);
  if (!requester) return { ok: false, chain: null };
  let dutyIds = [];
  let goal = {};
  try {
    dutyIds = JSON.parse(row.duty_ids_json || "[]");
  } catch {
    dutyIds = [];
  }
  try {
    goal = JSON.parse(row.goal_json || "{}");
  } catch {
    goal = {};
  }
  const result = revalidateChain({
    db,
    user: requester,
    dutyIds,
    goal,
    mode: row.mode,
    verified: isVerifiedCrew(db, requester.id) || requester.role === "admin",
    now
  });
  const chain = findChainInResult(result, { chainId: row.chain_id, fingerprint: row.fingerprint });
  return { ok: Boolean(chain), chain };
}

async function applyConfirmationDecision(req, res, next, decision) {
  try {
    const db = getDb();
    const row = db
      .prepare("SELECT * FROM chain_confirmations WHERE id = ? AND user_id = ?")
      .get(Number(req.params.id), req.user.id);
    if (!row) return res.status(404).json({ error: "confirmation_not_found" });
    const canSeeStaff = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const presentation = confirmationPresentation(db, row, { canSeeStaff });
    const chainCheck = chainRevalidationFor(db, row, { now: new Date() });
    const chainInvalid = Boolean(chainCheck && !chainCheck.ok);
    if (presentation.stale || chainInvalid) {
      db.prepare(
        "UPDATE chain_confirmations SET status = 'expired', updated_at = ? WHERE id = ?"
      ).run(nowIso(), row.id);
      const expired = db.prepare("SELECT * FROM chain_confirmations WHERE id = ?").get(row.id);
      return res.status(409).json({
        error: chainInvalid ? "chain_changed" : "confirmation_stale",
        confirmation: confirmationPresentation(db, expired, { canSeeStaff })
      });
    }
    if (row.status !== "requested") {
      return res.json({ confirmation: presentation });
    }
    const status = decision === "confirm" ? "confirmed" : "declined";
    const timestamp = nowIso();
    db.prepare(
      "UPDATE chain_confirmations SET status = ?, updated_at = ?, confirmed_at = ? WHERE id = ?"
    ).run(status, timestamp, decision === "confirm" ? timestamp : null, row.id);
    try {
      const plan = findPlan(db, row.requested_by, row.chain_id, row.fingerprint);
      if (plan) {
        setInterest(
          db,
          plan.id,
          row.requested_by,
          row.role === "C" ? 1 : 2,
          decision === "confirm" ? "interested" : "decline",
          null
        );
      }
    } catch {
      // best effort
    }
    const participant = db
      .prepare("SELECT staff_number FROM users WHERE id = ?")
      .get(row.user_id);
    const requester = db
      .prepare("SELECT role, staff_number FROM users WHERE id = ?")
      .get(row.requested_by);
    const requesterSeesStaff = Boolean(
      requester && (requester.role === "admin" || isVerifiedCrew(db, row.requested_by))
    );
    try {
      createNotification(db, {
        userId: row.requested_by,
        kind: "chain",
        title: `${row.role} ${status} the replacement`,
        body: `${
          participant?.staff_number
            ? `Staff ${requesterSeesStaff ? participant.staff_number : maskStaffId(participant.staff_number)}`
            : "The other pilot"
        } ${status} the three-way replacement for ${row.role}.`,
        link: appUrl("/app/#chains"),
        dedupeKey: `chain-result:${row.id}:${status}`,
        mirror: false,
        push: true
      });
    } catch {
      // best effort
    }
    const updated = db.prepare("SELECT * FROM chain_confirmations WHERE id = ?").get(row.id);
    res.json({ confirmation: confirmationPresentation(db, updated, { canSeeStaff }) });
  } catch (error) {
    next(error);
  }
}

app.post("/api/chains/confirmations/:id/confirm", requireAuth, (req, res, next) =>
  applyConfirmationDecision(req, res, next, "confirm")
);
app.post("/api/chains/confirmations/:id/decline", requireAuth, (req, res, next) =>
  applyConfirmationDecision(req, res, next, "decline")
);

function planRevalidation(db, plan, user, { verified, now }) {
  const revalidation = revalidatePlan(db, plan, user, { verified, now });
  return {
    plan: presentPlan(plan, { verified, revalidation }),
    revalidation: {
      status: revalidation.status,
      blockers: revalidation.blockers || []
    },
    chain: revalidation.chain || null
  };
}

app.post("/api/chains/plans", requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    const now = new Date();
    const billing = await withPricing(getBillingAccess(db, req.user, { startTrial: true, now }), req);
    if (billing.marketLocked) return res.status(402).json({ error: "subscription_required" });
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const mode = req.body?.mode === "same" ? "same" : "nearby";
    const result = revalidateChain({
      db,
      user: req.user,
      dutyIds: req.body?.dutyIds,
      goal: req.body?.goal,
      mode,
      verified,
      now
    });
    const chain = findChainInResult(result, {
      chainId: req.body?.chainId,
      fingerprint: req.body?.fingerprint
    });
    if (!chain) {
      return res.status(409).json({ error: "chain_changed", diagnostics: result.diagnostics });
    }
    let plan = upsertPlanFromChain(db, req.user.id, chain, {
      mode,
      goal: req.body?.goal || {},
      dutyIds: req.body?.dutyIds
    });
    if (req.body?.action === "accept_bridge") {
      const out = setBridgeAcceptance(db, plan.id, req.user.id, "accept", null);
      if (out.plan) plan = out.plan;
    }
    res.status(201).json({ ...planRevalidation(db, plan, req.user, { verified, now }), billing });
  } catch (error) {
    next(error);
  }
});

app.get("/api/chains/plans", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const now = new Date();
    const rows = db
      .prepare(
        "SELECT id FROM chain_plans WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20"
      )
      .all(req.user.id);
    const plans = rows.map((row) => {
      const plan = getPlanRow(db, row.id, req.user.id);
      if (!plan) return null;
      const revalidation = revalidatePlan(db, plan, req.user, { verified, now });
      return presentPlan(plan, { verified, revalidation });
    });
    res.json({ plans: plans.filter(Boolean) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/chains/plans/:id", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const plan = getPlanRow(db, req.params.id, req.user.id);
    if (!plan) return res.status(404).json({ error: "plan_not_found" });
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    res.json(planRevalidation(db, plan, req.user, { verified, now: new Date() }));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/chains/plans/:id", requireAuth, (req, res) => {
  const db = getDb();
  const changed = db
    .prepare("DELETE FROM chain_plans WHERE id = ? AND user_id = ?")
    .run(Number(req.params.id), req.user.id).changes;
  if (!changed) return res.status(404).json({ error: "plan_not_found" });
  res.json({ ok: true });
});

app.post("/api/chains/plans/:id/copy", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const plan = getPlanRow(db, req.params.id, req.user.id);
    if (!plan) return res.status(404).json({ error: "plan_not_found" });
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const revalidation = revalidatePlan(db, plan, req.user, { verified, now: new Date() });
    const presented = presentPlan(plan, { verified, revalidation });
    res.json({ copyText: planCopyText(presented), revalidation: { status: revalidation.status } });
  } catch (error) {
    next(error);
  }
});

app.post("/api/chains/plans/:id/bridge", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const decision =
      req.body?.decision === "accept" ? "accept" : req.body?.decision === "refuse" ? "refuse" : null;
    if (!decision) return res.status(400).json({ error: "invalid_decision" });
    const out = setBridgeAcceptance(db, req.params.id, req.user.id, decision, req.body?.version);
    if (out.error) {
      return res
        .status(out.error === "stale_version" ? 409 : 404)
        .json({
          error: out.error,
          plan: out.plan ? presentPlan(out.plan, { verified }) : undefined
        });
    }
    res.json(planRevalidation(db, out.plan, req.user, { verified, now: new Date() }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/chains/plans/:id/interest", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const step = req.body?.step === 2 ? 2 : 1;
    const action = ["request", "interested", "decline"].includes(req.body?.action)
      ? req.body.action
      : null;
    if (!action) return res.status(400).json({ error: "invalid_action" });
    const out = setInterest(db, req.params.id, req.user.id, step, action, req.body?.version);
    if (out.error) {
      return res
        .status(out.error === "stale_version" ? 409 : 404)
        .json({
          error: out.error,
          plan: out.plan ? presentPlan(out.plan, { verified }) : undefined
        });
    }
    res.json(planRevalidation(db, out.plan, req.user, { verified, now: new Date() }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/chains/plans/:id/progress", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const verified = isVerifiedCrew(db, req.user.id) || req.user.role === "admin";
    const step = req.body?.step === 2 ? 2 : 1;
    const status = ["submitted", "completed", "unavailable"].includes(req.body?.status)
      ? req.body.status
      : null;
    if (!status) return res.status(400).json({ error: "invalid_status" });
    const out = recordProgress(
      db,
      req.params.id,
      req.user.id,
      step,
      status,
      req.body?.source,
      req.body?.version
    );
    if (out.error) {
      return res
        .status(out.error === "stale_version" ? 409 : 404)
        .json({
          error: out.error,
          plan: out.plan ? presentPlan(out.plan, { verified }) : undefined
        });
    }
    res.json(planRevalidation(db, out.plan, req.user, { verified, now: new Date() }));
  } catch (error) {
    next(error);
  }
});

app.get("/api/freeze", requireAuth, (req, res) => {
  const db = getDb();
  res.json({ freeze: detectFreezePublication(db).status });
});

function getAccountProfile(db, userId) {
  const row = db
    .prepare(
      `SELECT u.username, u.display_name, u.role, u.staff_number, u.referral_id,
              r.staff_number AS referrer_staff_number, r.display_name AS referrer_name
       FROM users u LEFT JOIN users r ON r.id = u.referred_by_user_id
       WHERE u.id = ?`
    )
    .get(userId);
  if (!row) return null;
  const staffNumberValid = /^\d{6}$/.test(row.staff_number || "");
  const verified = Boolean(
    staffNumberValid && row.referral_id && /^\d{6}$/.test(row.referrer_staff_number || "")
  );
  return {
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    staffNumber: row.staff_number || null,
    staffNumberRequired: !staffNumberValid,
    referralId: row.referral_id || null,
    referrerStaffNumber: row.referrer_staff_number || null,
    referrerName: row.referrer_name || null,
    verified
  };
}

function isVerifiedCrew(db, userId) {
  return Boolean(getAccountProfile(db, userId)?.verified);
}

function isSafetyPilotDutyCode(value) {
  return /-A$/i.test(String(value || "").trim());
}

function serializeMarketOffer(
  db,
  row,
  userId,
  { verified = false, now = new Date(), role = "crew", routeIndex = null } = {}
) {
  const match = evaluateOfferForUser(db, row.offer_id, userId);
  const canSeeStaff = Boolean(verified || role === "admin");
  const canEdit = role === "admin" || (row.owner_user_id && Number(row.owner_user_id) === Number(userId));
  const isYours = Boolean(row.owner_user_id && userId && Number(row.owner_user_id) === Number(userId));
  let wantedRoutes = [];
  try {
    wantedRoutes = JSON.parse(row.wanted_routes_json || "[]");
  } catch {
    wantedRoutes = [];
  }
  const routeCodes = fullRouteCodes(row.route_codes_json, row.evidence_json);
  const index = routeIndex || loadRouteIndex(db);
  const numericDutyCode = (String(row.duty_code || "").match(/^(\d{1,6})/) || [])[1] || "";
  const shape = dutyShapeInfo(row);
  const flightStartDate =
    shape.flightStartDate ||
    flightDateForDuty({
      startDate: row.start_date,
      endDate: row.end_date || row.start_date,
      evidence_json: row.evidence_json
    });
  const tripKind = classifyTripKind(index, numericDutyCode, routeCodes);
  let flightDisplay = tripKind.flightNumber || null;
  let flightInferred = false;
  let flightCandidates = [];
  let flightNote = null;
  let departure = null;
  const exactDeparture = (candidate) =>
    candidate && candidate.depTime
      ? {
          time: candidate.depTime,
          depIata: candidate.depIata || null,
          arrIata: candidate.arrIata || null,
          flightNumber: candidate.flightNumber || null,
          local: true,
          confidence: "exact"
        }
      : null;
  if (tripKind.flightNumber && tripKind.route) {
    flightCandidates = [
      {
        flightNumber: tripKind.flightNumber,
        depIata: tripKind.route.dep_iata,
        arrIata: tripKind.route.arr_iata,
        depTime: tripKind.route.dep_time,
        arrTime: tripKind.route.arr_time,
        depTimeUtc: tripKind.route.dep_time_utc,
        arrTimeUtc: tripKind.route.arr_time_utc,
        durationMinutes: tripKind.route.duration,
        days: safeJson(tripKind.route.days_json, []),
        aircraft: tripKind.route.aircraft_icao
      }
    ];
    if (!tripKind.ambiguous && flightCandidates.length === 1) {
      departure = exactDeparture(flightCandidates[0]);
    }
  } else {
    const inferred = findFlightCandidates(db, {
      routeCodes,
      startDate: flightStartDate,
      tripNumber: numericDutyCode,
      routeIndex: index,
      lean: true
    });
    const dayCandidates = inferred.candidates || [];
    const candidates = dayCandidates.length
      ? dayCandidates
      : inferred.routeCandidates || [];
    if (candidates.length) {
      flightInferred = true;
      flightDisplay = tripKind.flightNumber
        ? tripKind.flightNumber
        : candidates
            .map((candidate) => candidate.flightNumber)
            .filter(Boolean)
            .join(" or ");
      flightCandidates = candidates.map((candidate) => ({
        flightNumber: candidate.flightNumber,
        depIata: candidate.depIata,
        arrIata: candidate.arrIata,
        depTime: candidate.depTime,
        arrTime: candidate.arrTime,
        depTimeUtc: candidate.depTimeUtc,
        arrTimeUtc: candidate.arrTimeUtc,
        durationMinutes: candidate.durationMinutes,
        days: candidate.days,
        aircraft: candidate.aircraft
      }));
      flightNote = dayCandidates.length
        ? inferred.note ||
          (candidates.length === 1 ? "Inferred from route and weekday." : null)
        : `No cached flight operates on ${(inferred.weekday || "that day").toUpperCase()}; showing all ${
            inferred.destination || "route"
          } flights with their operating days.`;
      if (
        inferred.dateMatched &&
        candidates.length === 1 &&
        (inferred.matchedBy === "flight-number" || inferred.matchedBy === "date")
      ) {
        departure = exactDeparture(candidates[0]);
      }
    }
  }
  return {
    offerId: row.offer_id,
    dutyId: row.duty_id,
    dutyCode: row.duty_code,
    safetyPilot: isSafetyPilotDutyCode(row.duty_code),
    tripKind: tripKind.kind,
    tripKindVerified: Boolean(tripKind.verified),
    flightNumber: tripKind.flightNumber || null,
    flightDisplay,
    flightInferred,
    flightCandidates,
    flightNote,
    departure,
    tripTiming: tripKind.route
      ? {
          depIata: tripKind.route.dep_iata,
          arrIata: tripKind.route.arr_iata,
          depTime: tripKind.route.dep_time,
          depTimeUtc: tripKind.route.dep_time_utc,
          arrTime: tripKind.route.arr_time,
          arrTimeUtc: tripKind.route.arr_time_utc,
          durationMinutes: tripKind.route.duration,
          days: safeJson(tripKind.route.days_json, []),
          aircraft: tripKind.route.aircraft_icao
        }
      : null,
    route: row.route,
    routeCodes,
    freighter: isFreighterDuty(row.evidence_json, routeCodes, row.route),
    layoverCities: layoverCitiesForCodes(routeCodes, row.route),
    layoverDownloadUrl: "https://layoverloop.app/download",
    mutualMatches: mutualMatchesForOffer(db, row.offer_id),
    continent: continentForRoute(routeCodes),
    continents: continentsForRoute(routeCodes),
    category: row.category,
    startDate: row.start_date,
    endDate: row.end_date,
    flightStartDate,
    flightEndDate: shape.flightEndDate || row.end_date,
    leadIn: shape.leadIn,
    leadOut: shape.leadOut,
    tripShape: shape.tripShape,
    tripShapeLabel: tripShapeLabel(shape.tripShape),
    datePrecision: row.date_precision,
    yearInferred: Boolean(row.year_inferred),
    times: safeJson(row.times_json, []),
    wantedRoutes,
    wantedTypes: safeJson(row.wanted_types_json, []),
    wantedDates: safeJson(row.wanted_dates_json, []),
    wantedText: canSeeStaff ? row.wanted_text : redactSixDigit(row.wanted_text),
    conditionsText: canSeeStaff ? row.conditions_text : redactSixDigit(row.conditions_text),
    posterNote: (canSeeStaff ? String(row.source_caption || "") : redactSixDigit(row.source_caption || "")).slice(0, 400),
    postedAt: row.source_occurred_at || row.created_at || null,
    addedAt: [row.created_at, row.source_created_at].filter(Boolean).sort().pop() || row.created_at || null,
    compensation: Boolean(row.compensation_flag),
    expiresSoon: isDutyExpiringSoon(row.start_date, now),
    expiresAt:
      row.start_date && /^\d{4}-\d{2}-\d{2}$/.test(row.start_date)
        ? new Date(startOfDubaiDay(row.start_date).getTime() - 86_400_000).toISOString()
        : null,
    isYours,
    staffIdMasked: (canSeeStaff || isYours) && row.staff_number ? row.staff_number : maskStaffId(row.staff_number),
    staffIdVisible: Boolean((canSeeStaff || isYours) && row.staff_number),
    staffIdKnown: Boolean(row.staff_number),
    attributionStatus: row.attribution_status,
    freshness: row.updated_at || row.created_at,
    confidence: row.confidence,
    canEdit: Boolean(canEdit),
    canDelete: Boolean(canEdit),
    staffId: canEdit ? row.staff_number || null : undefined,
    match,
    matchDisclaimer:
      "Informational only. Verify dates, duty codes, and approvals with the operator and your airline."
  };
}

app.get("/api/offers/:id", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  const db = getDb();
  const access = getBillingAccess(db, req.user, { startTrial: false });
  if (access.marketLocked) {
    return res.status(402).json({ error: "subscription_required", billing: access });
  }
  const row = db
    .prepare(
      `SELECT o.id AS offer_id, o.owner_user_id, o.sender_key, o.intent, o.status, o.attribution_status,
              o.offered_dates_json, o.wanted_dates_json, o.wanted_routes_json, o.wanted_types_json,
              o.wanted_text, o.conditions_text, o.confidence, o.created_at, o.updated_at,
              d.id AS duty_id, d.category, d.duty_code, d.route, d.route_codes_json,
              d.start_date, d.end_date, d.date_precision, d.year_inferred, d.times_json,
              d.confidence AS duty_confidence, d.uncertain, d.evidence_json,
              o.compensation_flag, src.caption AS source_caption,
              COALESCE((
                SELECT MAX(s2.occurred_at)
                FROM offer_sources os2 JOIN sources s2 ON s2.id = os2.source_id
                WHERE os2.offer_id = o.id
              ), src.occurred_at) AS source_occurred_at,
              COALESCE((
                SELECT MAX(s2.created_at)
                FROM offer_sources os2 JOIN sources s2 ON s2.id = os2.source_id
                WHERE os2.offer_id = o.id
              ), src.created_at) AS source_created_at,
              s.id AS staff_id, s.normalized_value AS staff_number
       FROM offers o LEFT JOIN duties d ON d.id = o.duty_id
       JOIN sources src ON src.id = o.source_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id WHERE o.id = ?`
    )
    .get(Number(req.params.id));
  const now = new Date();
  if (!row || row.status !== "active" || !isDutyVisible(row.start_date, now)) {
    return res.status(404).json({ error: "offer_not_found" });
  }
  res.json({
    offer: serializeMarketOffer(db, row, req.user.id, {
      verified: isVerifiedCrew(db, req.user.id),
      now,
      role: req.user.role
    })
  });
});

const WATCH_ERRORS = {
  watch_route_invalid: "Use a short route code such as FRA.",
  watch_dates_invalid: "Use DD/MM/YYYY dates.",
  watch_dates_reversed: "The start date is after the end date.",
  watch_route_or_dates_required:
    "Add a route, a date, safety pilot, compensation, augmenting, or deadheading.",
  watch_limit_reached: "You can keep up to 25 watches. Remove one to add another."
};

app.get("/api/watchlist", requireAuth, (req, res) => {
  res.json({ watches: listWatches(req.user.id).map(serializeWatch) });
});

app.post("/api/watchlist", requireAuth, (req, res, next) => {
  try {
    if (!canReceiveMarketAlerts(getDb(), req.user.id)) {
      return res.status(403).json({ error: "membership_required" });
    }
    const result = addWatch(req.user.id, {
      route: req.body?.route,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      safetyPilot: req.body?.safetyPilot,
      compensation: req.body?.compensation,
      augmenting: req.body?.augmenting,
      deadheading: req.body?.deadheading,
      freighter: req.body?.freighter
    });
    res.status(result.existing ? 200 : 201).json({ watch: serializeWatch(result.watch) });
  } catch (error) {
    if (WATCH_ERRORS[error.code]) return res.status(400).json({ error: error.code });
    next(error);
  }
});

app.delete("/api/watchlist/:id", requireAuth, (req, res) => {
  const removed = removeWatch(req.user.id, req.params.id);
  if (!removed) return res.status(404).json({ error: "watch_not_found" });
  res.json({ ok: true });
});

app.post("/api/referrals/invite", requireAuth, async (req, res, next) => {
  try {
    const target = String(req.body?.target || "").trim();
    let email = null;
    let staffNumber = null;
    if (/^\d{6}$/.test(target)) {
      staffNumber = target;
      email = `s${target}@emirates.com`;
    } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target) && target.length <= 254) {
      email = target;
      const workEmail = target.match(/^s(\d{6})@emirates\.com$/i);
      if (workEmail) staffNumber = workEmail[1];
    } else {
      return res.status(400).json({ error: "staff_number_or_email_required" });
    }
    const created = createInvite({
      createdBy: req.user.id,
      label: "Friend invitation",
      maxUses: 1,
      expiresInDays: 14,
      staffNumber,
      invitedTo: target
    });
    const mail = await sendInvitationEmail({
      to: email,
      code: created.code,
      referralId: created.invite.referralId,
      inviterName: req.user.display_name,
      staffNumber
    });
    publishEvent("referral_invitation_created", "invite", created.invite.id, {
      delivered: mail.sent
    });
    try {
      createNotification(getDb(), {
        userId: req.user.id,
        kind: "referral",
        title: mail.sent ? "Invitation sent" : "Invitation created",
        body: mail.sent
          ? `Your invitation to ${target} was sent.`
          : `Your invitation to ${target} is ready. Share the invitation link privately.`,
        link: null,
        mirror: false,
        push: false
      });
    } catch {
      // notifications are best-effort
    }
    res.status(201).json({
      ok: true,
      code: created.code,
      inviteUrl: buildInvitationLink({ code: created.code, staffNumber }),
      referralId: created.invite.referralId,
      staffNumber,
      emailSent: mail.sent,
      delivery: mail.sent ? "sent" : mail.reason || "not_configured",
      mailConfigured: isMailConfigured()
    });
  } catch (error) {
    next(error);
  }
});

app.put("/api/auth/profile", requireSession, (req, res, next) => {
  try {
    const body = req.body || {};
    const hasStaff = Object.prototype.hasOwnProperty.call(body, "staffNumber");
    const hasName = Object.prototype.hasOwnProperty.call(body, "displayName");
    if (!hasStaff && !hasName) {
      return res.status(400).json({ error: "nothing_to_update" });
    }
    const db = getDb();
    if (hasStaff) {
      const staffNumber = String(body.staffNumber || "").trim();
      if (!/^\d{6}$/.test(staffNumber)) {
        return res.status(400).json({ error: "staff_id_must_be_exactly_six_digits" });
      }
      const taken = db
        .prepare("SELECT id FROM users WHERE staff_number = ? AND id <> ?")
        .get(staffNumber, req.user.id);
      if (taken) return res.status(409).json({ error: "staff_number_taken" });
      db.prepare("UPDATE users SET staff_number = ? WHERE id = ?").run(staffNumber, req.user.id);
    }
    if (hasName) {
      const displayName = String(body.displayName || "").trim().replace(/\s+/g, " ");
      if (!displayName || displayName.length > 80) {
        return res.status(400).json({ error: "invalid_display_name" });
      }
      db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(displayName, req.user.id);
    }
    const row = db
      .prepare("SELECT staff_number, display_name FROM users WHERE id = ?")
      .get(req.user.id);
    res.json({
      ok: true,
      staffNumber: row?.staff_number || null,
      displayName: row?.display_name || null
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/uploads", requireAuth, upload.single("image"), async (req, res, next) => {
  try {
    const kind = req.body.kind === "personal" ? "personal" : "market";
    if (kind === "market" && req.user.role !== "admin") {
      return res.status(403).json({ error: "admin_required_for_market_upload" });
    }
    if (!req.file) return res.status(400).json({ error: "image_required" });
    const caption = String(req.body.caption || "").slice(0, 1200);
    if (caption.length > 1200) return res.status(400).json({ error: "caption_too_long" });
    const requestedRaw = String(req.body?.rosterMonth || "auto").trim();
    const requestedMonth = kind === "personal" && requestedRaw !== "auto" && requestedRaw
      ? requestedRaw
      : null;
    if (requestedMonth && !allowedRosterMonths().includes(requestedMonth)) {
      return res.status(400).json({ error: "roster_month_invalid" });
    }
    const media = await validateAndStoreImage(req.file.buffer);
    const sourceKind = kind;
    const ownerUserId = sourceKind === "personal" ? req.user.id : null;
    const groupKey = sourceKind === "personal" ? `personal:${req.user.id}` : "manual";
    const externalMessageId = `manual:${crypto.randomUUID()}`;
    const created = createSource({
      adapter: "manual",
      groupKey,
      groupName: sourceKind === "personal" ? "Private roster upload" : "Operator manual upload",
      externalMessageId,
      senderKey: sourceKind === "personal" ? `personal:${req.user.id}` : `manual-upload:${externalMessageId}`,
      senderLabel: sourceKind === "personal" ? "Private roster" : "Operator upload",
      occurredAt: nowIso(),
      caption,
      media,
      sourceKind,
      ownerUserId
    });
    if (sourceKind === "personal" && created.inserted) {
      registerPersonalRoster(created.sourceId, req.user.id, { requestedMonth });
    }
    res.status(201).json({
      sourceId: created.sourceId,
      inserted: created.inserted,
      status: "queued",
      message: "Upload queued for local OCR."
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/my-roster", requireAuth, (req, res) => {
  const db = getDb();
  const rosters = db
    .prepare(
      `SELECT pr.*, s.status AS source_status, s.media_status, s.created_at AS uploaded_at,
              s.media_width, s.media_height,
              (SELECT q.state FROM queue_jobs q WHERE q.source_id = s.id
               ORDER BY q.id DESC LIMIT 1) AS queue_state
       FROM personal_rosters pr JOIN sources s ON s.id = pr.source_id
       WHERE pr.user_id = ? AND pr.status <> 'deleted'
       ORDER BY pr.created_at DESC`
    )
    .all(req.user.id);
  const currentMonth = currentRosterMonth();
  const routeIndex = loadRouteIndex(db);
  const result = rosters.map((roster) => {
    const archived = Boolean(roster.roster_month && roster.roster_month < currentMonth);
    const duties = db
      .prepare(
        `SELECT id, category, duty_code, flight_number, augmenting, route, route_codes_json,
                start_date, end_date, date_precision, year_inferred, weekday, times_json,
                confidence, uncertain, bbox_json, evidence_json, selected, card_dismissed
         FROM duties WHERE source_id = ? AND kind = 'roster_duty' AND removed = 0
         ORDER BY COALESCE(start_date, '9999-12-31'), id`
      )
      .all(roster.source_id)
      .map((duty) => {
        const serialized = serializeRosterDuty(duty);
        if (duty.category === "flight") {
          const flightDate = flightDateForDuty({
            startDate: duty.start_date,
            endDate: duty.end_date || duty.start_date,
            evidence_json: duty.evidence_json
          });
          const inferred = findFlightCandidates(db, {
            routeCodes: serialized.routeCodes,
            startDate: flightDate,
            tripNumber: "",
            routeIndex,
            lean: true
          });
          const list = inferred.candidates.length ? inferred.candidates : inferred.routeCandidates;
          serialized.flightDate = flightDate;
          serialized.inferredFlights = list.map((candidate) => ({
            flightNumber: candidate.flightNumber,
            depTime: candidate.depTime,
            arrTime: candidate.arrTime,
            days: candidate.days
          }));
          const numbers = [
            ...new Set(list.map((candidate) => candidate.flightNumber).filter(Boolean))
          ];
          serialized.suggestedFlightNumber = numbers.length === 1 ? numbers[0] : null;
        }
        return {
          ...serialized,
          archived,
          selected: archived ? false : Boolean(duty.selected)
        };
      });
    const parse = db
      .prepare(
        "SELECT layout_type, confidence, result_json FROM parses WHERE source_id = ? ORDER BY id DESC LIMIT 1"
      )
      .get(roster.source_id);
    let warnings = [];
    try {
      warnings = parse ? JSON.parse(parse.result_json).warnings || [] : [];
    } catch {
      warnings = [];
    }
    return {
      id: roster.id,
      sourceId: roster.source_id,
      status: roster.status,
      sourceStatus: roster.source_status,
      queueState: roster.queue_state || null,
      coverageStart: roster.coverage_start,
      coverageEnd: roster.coverage_end,
      coverageNotes: roster.coverage_notes,
      calendarRejected: /calendar view/i.test(String(roster.coverage_notes || "")),
      rosterMonth: roster.roster_month || null,
      requestedMonth: roster.requested_month || null,
      imageHidden: Boolean(roster.image_hidden),
      archived,
      uploadedAt: roster.uploaded_at,
      layoutType: parse?.layout_type || null,
      warnings,
      imageUrl: roster.media_status === "available" ? `/api/sources/${roster.source_id}/image` : null,
      duties
    };
  });
  const selected = result.flatMap((roster) => roster.duties.filter((duty) => duty.selected));
  res.json({
    rosters: result,
    selectedOutgoingCount: selected.length,
    account: getAccountProfile(db, req.user.id),
    share: getRosterShareSettings(db, req.user.id),
    billing: getBillingAccess(db, req.user, { startTrial: false }),
    note: "Unknown or unpictured days are not treated as free days."
  });
});

app.post("/api/onboarding/complete", requireAuth, (req, res) => {
  getDb().prepare("UPDATE users SET preview_onboarding = 0 WHERE id = ?").run(req.user.id);
  res.json({ ok: true });
});

app.post("/api/my-roster/share-settings", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const body = req.body || {};
    const current = getRosterShareSettings(db, req.user.id);
    const genderProvided = Object.prototype.hasOwnProperty.call(body, "gender");
    const contactsProvided = Object.prototype.hasOwnProperty.call(body, "contacts");
    const gender = genderProvided
      ? ["male", "female"].includes(body.gender)
        ? body.gender
        : null
      : current.gender;
    let contacts = current.contacts;
    if (contactsProvided) {
      const raw = Array.isArray(body.contacts) ? body.contacts : [];
      const seen = new Set();
      contacts = raw
        .slice(0, MAX_ROSTER_SHARE_CONTACTS)
        .map((contact) => ({
          email: String(contact?.email || "").trim().toLowerCase().slice(0, 254),
          role: ROSTER_SHARE_ROLES.has(contact?.role) ? contact.role : "family"
        }))
        .filter((contact) => {
          if (!contact.email || seen.has(contact.email)) return false;
          seen.add(contact.email);
          return true;
        });
    }
    saveRosterShareSettings(db, req.user.id, { contacts, gender });
    res.json({ ok: true, gender, contacts });
  } catch (error) {
    next(error);
  }
});

app.post("/api/my-roster/share", requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    if (!canReceiveMarketAlerts(db, req.user.id)) {
      return res.status(403).json({ error: "membership_required" });
    }
    const normalized = normalizeRosterShareContacts(req.body?.contacts);
    if (normalized.error) return res.status(400).json({ error: normalized.error });
    const gender = ["male", "female"].includes(req.body?.gender) ? req.body.gender : null;
    saveRosterShareSettings(db, req.user.id, {
      contacts: normalized.contacts,
      gender
    });

    const sourceId = Number(req.body?.sourceId);
    let roster = null;
    if (Number.isInteger(sourceId) && sourceId > 0) {
      roster = db
        .prepare(
          "SELECT * FROM personal_rosters WHERE source_id = ? AND user_id = ? AND status <> 'deleted'"
        )
        .get(sourceId, req.user.id);
      if (!roster) return res.status(404).json({ error: "roster_not_found" });
    } else {
      roster = db
        .prepare(
          "SELECT * FROM personal_rosters WHERE user_id = ? AND status <> 'deleted' ORDER BY created_at DESC LIMIT 1"
        )
        .get(req.user.id);
    }
    if (!roster) return res.status(400).json({ error: "roster_required" });

    const duties = db
      .prepare(
        `SELECT id, category, duty_code, flight_number, augmenting, route, start_date, end_date,
                times_json, evidence_json
         FROM duties WHERE source_id = ? AND kind = 'roster_duty' AND removed = 0
         ORDER BY COALESCE(start_date, '9999-12-31'), id`
      )
      .all(roster.source_id);
    if (!duties.length) return res.status(400).json({ error: "roster_required" });

    const monthKey =
      roster.roster_month ||
      monthKeyFromDateKey(duties.find((duty) => duty.start_date)?.start_date) ||
      currentRosterMonth();
    const monthLabel = rosterMonthLabel(monthKey);
    if (!isResendConfigured()) {
      return res.status(503).json({ error: "email_not_configured" });
    }

    const results = [];
    for (const contact of normalized.contacts) {
      const payload = buildRosterShareEmail({
        userName: req.user.display_name || req.user.username,
        role: contact.role,
        gender,
        monthKey,
        monthLabel,
        duties
      });
      const sent = await sendRosterShareEmail({
        to: contact.email,
        fromName: payload.fromName,
        subject: payload.subject,
        text: payload.text,
        html: payload.html
      });
      results.push({ email: contact.email, role: contact.role, ...sent });
    }
    const sentCount = results.filter((result) => result.sent).length;
    if (!sentCount) return res.status(502).json({ error: "share_failed", results });
    res.json({
      ok: true,
      sent: sentCount,
      results,
      month: monthKey,
      monthLabel
    });
  } catch (error) {
    next(error);
  }
});

app.put("/api/my-roster/duties/:id", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const duty = db.prepare("SELECT * FROM duties WHERE id = ? AND kind = 'roster_duty'").get(Number(req.params.id));
    if (!duty) return res.status(404).json({ error: "duty_not_found" });
    if (duty.owner_user_id !== req.user.id) return res.status(403).json({ error: "owner_required" });
    if (rejectArchivedRosterDuty(db, duty, req.user.id, res)) return;
    const fields = buildDutyEditFields(req.body || {});
    if (
      Object.prototype.hasOwnProperty.call(fields, "augmenting") &&
      !Object.prototype.hasOwnProperty.call(fields, "duty_code")
    ) {
      fields.duty_code = duty.duty_code;
    }
    if (Object.prototype.hasOwnProperty.call(fields, "duty_code")) {
      const augmenting = Object.prototype.hasOwnProperty.call(fields, "augmenting")
        ? Number(fields.augmenting)
        : duty.augmenting
          ? 1
          : 0;
      const code = String(fields.duty_code || "").trim();
      let base = code;
      if (augmenting && /^5\d{3,4}$/.test(code)) base = code.slice(1);
      fields.flight_number = base || null;
    }
    if (!Object.keys(fields).length) return res.status(400).json({ error: "no_editable_fields" });
    const nextStart = Object.prototype.hasOwnProperty.call(fields, "start_date")
      ? fields.start_date
      : duty.start_date;
    const nextEnd = Object.prototype.hasOwnProperty.call(fields, "end_date")
      ? fields.end_date
      : duty.end_date || duty.start_date;
    const dateChanged =
      String(nextStart || "") !== String(duty.start_date || "") ||
      String(nextEnd || "") !== String(duty.end_date || duty.start_date || "");
    // Saving the editor confirms the duty contents, so extraction uncertainty
    // no longer applies. A changed date also invalidates old OCR lead-in hints.
    fields.uncertain = 0;
    if (dateChanged) {
      let evidence = {};
      try {
        evidence = JSON.parse(duty.evidence_json || "{}") || {};
      } catch {
        evidence = {};
      }
      evidence.manualDates = true;
      fields.evidence_json = JSON.stringify(evidence);
    }
    setDutyOverrides(duty.id, fields, req.user.id);
    if (
      Object.prototype.hasOwnProperty.call(fields, "category") &&
      fields.category !== duty.category
    ) {
      if (fields.category === "flight") {
        db.prepare("UPDATE duties SET selected = 1, updated_at = ? WHERE id = ?").run(
          nowIso(),
          duty.id
        );
      } else {
        db.prepare("UPDATE duties SET selected = 0, updated_at = ? WHERE id = ?").run(
          nowIso(),
          duty.id
        );
        withdrawPersonalDutyOffer(db, duty.id, req.user.id);
      }
    }
    publishEvent("roster_duty_corrected", "duty", duty.id, {});
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post("/api/my-roster/duties", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const sourceId = Number(req.body?.sourceId);
    if (!Number.isInteger(sourceId) || sourceId <= 0) {
      return res.status(400).json({ error: "roster_required" });
    }
    const roster = db
      .prepare(
        "SELECT * FROM personal_rosters WHERE source_id = ? AND user_id = ? AND status <> 'deleted'"
      )
      .get(sourceId, req.user.id);
    if (!roster) return res.status(404).json({ error: "roster_not_found" });
    if (roster.roster_month && roster.roster_month < currentRosterMonth()) {
      return res.status(403).json({ error: "roster_read_only" });
    }
    let fields;
    try {
      fields = buildDutyEditFields(req.body || {});
    } catch (error) {
      return res.status(400).json({ error: error.code || "invalid_duty" });
    }
    if (!fields.start_date) return res.status(400).json({ error: "start_date_required" });
    const category = fields.category || "unknown";
    const source = db.prepare("SELECT group_key FROM sources WHERE id = ?").get(sourceId);
    const timestamp = nowIso();
    const selected = category === "flight" ? 1 : 0;
    const insert = db
      .prepare(
        `INSERT INTO duties
          (source_id, parse_id, offer_id, owner_user_id, group_key, stable_key, kind,
           category, duty_code, flight_number, route, route_codes_json, start_date, end_date,
           date_precision, year_inferred, weekday, times_json, confidence, uncertain, bbox_json,
           evidence_json, selected, removed, created_at, updated_at, card_dismissed, augmenting)
         VALUES (?, ?, NULL, ?, ?, ?, 'roster_duty', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, 0, ?, ?, 0, ?)`
      )
      .run(
        sourceId,
        roster.parse_id || null,
        req.user.id,
        source?.group_key || `personal:${req.user.id}`,
        `manual-${crypto.randomUUID().slice(0, 12)}`,
        category,
        fields.duty_code || null,
        fields.route || null,
        fields.route_codes_json || "[]",
        fields.start_date,
        fields.end_date || fields.start_date,
        fields.date_precision || "full",
        fields.year_inferred || 0,
        fields.weekday || null,
        fields.times_json || "[]",
        1,
        JSON.stringify({ manual: true }),
        selected,
        timestamp,
        timestamp,
        fields.augmenting ? 1 : 0
      );
    publishEvent("roster_duty_created", "duty", Number(insert.lastInsertRowid), {});
    res.status(201).json({ ok: true, id: Number(insert.lastInsertRowid) });
  } catch (error) {
    next(error);
  }
});

function ensurePersonalStaffId(db, duty, user) {
  const normalized = String(user?.staff_number || "").trim();
  if (!normalized) return null;
  const existing = db
    .prepare("SELECT id FROM staff_ids WHERE source_id = ? AND normalized_value = ? ORDER BY id DESC LIMIT 1")
    .get(duty.source_id, normalized);
  if (existing) return existing.id;
  const inserted = db
    .prepare(
      `INSERT INTO staff_ids
        (source_id, offer_id, raw_value, normalized_value, confidence, bbox_json, origin, status, created_at)
       VALUES (?, NULL, ?, ?, 1, NULL, 'caption', 'accepted', ?)`
    )
    .run(duty.source_id, normalized, normalized, nowIso());
  return Number(inserted.lastInsertRowid);
}

function publishPersonalDutyOffer(db, duty, user) {
  const staffId = ensurePersonalStaffId(db, duty, user);
  const timestamp = nowIso();
  const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  const existing = db
    .prepare("SELECT id FROM offers WHERE duty_id = ? AND owner_user_id = ? ORDER BY id DESC LIMIT 1")
    .get(duty.id, user.id);
  if (existing) {
    db.prepare(
      `UPDATE offers SET source_id = ?, staff_id_id = ?, intent = 'offered', status = 'active',
         attribution_status = 'confirmed', offered_dates_json = '[]', updated_at = ?, expires_at = ?,
         withdrawn_at = NULL WHERE id = ?`
    ).run(duty.source_id, staffId, timestamp, expiresAt, existing.id);
    db.prepare("UPDATE duties SET offer_id = ?, selected = 1, updated_at = ? WHERE id = ?").run(
      existing.id,
      timestamp,
      duty.id
    );
    return existing.id;
  }
  const inserted = db
    .prepare(
      `INSERT INTO offers
        (source_id, owner_user_id, parse_id, duty_id, offer_group_id, sender_key, sender_label,
         intent, status, attribution_status, attribution_evidence_json, offered_dates_json,
         wanted_dates_json, wanted_routes_json, wanted_types_json, wanted_text, conditions_text,
         compensation_flag, staff_id_id, confidence, auto_publish_blocked_reason, expires_at,
         created_at, updated_at)
       VALUES (?, ?, NULL, ?, NULL, ?, 'Your roster', 'offered', 'active', 'confirmed', '{}', '[]',
         '[]', '[]', '[]', '', '', 0, ?, 1, NULL, ?, ?, ?)`
    )
    .run(duty.source_id, user.id, duty.id, `personal:${user.id}`, staffId, expiresAt, timestamp, timestamp);
  const offerId = Number(inserted.lastInsertRowid);
  db.prepare("UPDATE duties SET offer_id = ?, selected = 1, updated_at = ? WHERE id = ?").run(
    offerId,
    timestamp,
    duty.id
  );
  return offerId;
}

function withdrawPersonalDutyOffer(db, dutyId, userId) {
  const timestamp = nowIso();
  db.prepare(
    "UPDATE offers SET status = 'withdrawn', withdrawn_at = ?, updated_at = ? WHERE duty_id = ? AND owner_user_id = ? AND status = 'active'"
  ).run(timestamp, timestamp, dutyId, userId);
}

app.post("/api/my-roster/duties/:id/select", requireAuth, (req, res) => {
  const db = getDb();
  const duty = db.prepare("SELECT * FROM duties WHERE id = ? AND kind = 'roster_duty'").get(Number(req.params.id));
  if (!duty) return res.status(404).json({ error: "duty_not_found" });
  if (duty.owner_user_id !== req.user.id) return res.status(403).json({ error: "owner_required" });
  if (rejectArchivedRosterDuty(db, duty, req.user.id, res)) return;
  const selected = Boolean(req.body?.selected);
  db.prepare("UPDATE duties SET selected = ?, updated_at = ? WHERE id = ?").run(
    selected ? 1 : 0,
    nowIso(),
    duty.id
  );
  if (selected) publishPersonalDutyOffer(db, duty, req.user);
  else withdrawPersonalDutyOffer(db, duty.id, req.user.id);
  publishEvent("roster_selection_changed", "duty", duty.id, { selected });
  if (selected) {
    void notifyMatchesForUser(db, req.user.id).catch((error) => {
      log.warn("initial_match_alerts_failed", {
        userId: req.user.id,
        code: error.code || error.name
      });
    });
  }
  res.json({ ok: true, selected });
});

app.post("/api/my-roster/duties/:id/dismiss", requireAuth, (req, res) => {
  const db = getDb();
  const duty = db
    .prepare("SELECT * FROM duties WHERE id = ? AND kind = 'roster_duty'")
    .get(Number(req.params.id));
  if (!duty) return res.status(404).json({ error: "duty_not_found" });
  if (duty.owner_user_id !== req.user.id) return res.status(403).json({ error: "owner_required" });
  if (rejectArchivedRosterDuty(db, duty, req.user.id, res)) return;
  const dismissed = Boolean(req.body?.dismissed);
  db.prepare("UPDATE duties SET card_dismissed = ?, updated_at = ? WHERE id = ?").run(
    dismissed ? 1 : 0,
    nowIso(),
    duty.id
  );
  publishEvent("roster_duty_dismissed", "duty", duty.id, { dismissed });
  res.json({ ok: true, dismissed });
});

app.post("/api/my-roster/duties/:id/split", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const duty = db
      .prepare("SELECT * FROM duties WHERE id = ? AND kind = 'roster_duty'")
      .get(Number(req.params.id));
    if (!duty) return res.status(404).json({ error: "duty_not_found" });
    if (duty.owner_user_id !== req.user.id) return res.status(403).json({ error: "owner_required" });
    if (rejectArchivedRosterDuty(db, duty, req.user.id, res)) return;
    const splitDate = String(req.body?.splitDate || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(splitDate)) {
      return res.status(400).json({ error: "split_date_invalid" });
    }
    const start = duty.start_date;
    const end = duty.end_date || duty.start_date;
    if (!start || !end) return res.status(400).json({ error: "duty_has_no_date" });
    if (!(splitDate > start && splitDate <= end)) {
      return res.status(400).json({ error: "split_date_out_of_range" });
    }
    const previous = new Date(`${splitDate}T00:00:00Z`);
    previous.setUTCDate(previous.getUTCDate() - 1);
    const previousIso = previous.toISOString().slice(0, 10);
    const timestamp = nowIso();
    let originalEvidence = {};
    try {
      originalEvidence = JSON.parse(duty.evidence_json || "{}") || {};
    } catch {
      originalEvidence = {};
    }
    originalEvidence.manualSplit = true;
    originalEvidence.manualDates = true;
    originalEvidence.splitDate = splitDate;
    const childSelected = Boolean(duty.selected && duty.category === "flight") ? 1 : 0;
    const childEvidence = {
      manualSplit: true,
      manualDates: true,
      splitFrom: duty.id,
      splitDate
    };
    let childId = null;
    db.transaction(() => {
      db.prepare(
        "UPDATE duties SET end_date = ?, uncertain = 0, evidence_json = ?, updated_at = ? WHERE id = ?"
      ).run(previousIso, JSON.stringify(originalEvidence), timestamp, duty.id);
      const inserted = db.prepare(
        `INSERT INTO duties
          (source_id, parse_id, offer_id, owner_user_id, group_key, stable_key, kind,
           category, duty_code, flight_number, route, route_codes_json, start_date, end_date,
           date_precision, year_inferred, weekday, times_json, confidence, uncertain, bbox_json,
           evidence_json, selected, removed, created_at, updated_at, card_dismissed, augmenting)
         VALUES (?, ?, NULL, ?, ?, ?, 'roster_duty', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, 0, ?, ?, 0, ?)`
      ).run(
        duty.source_id,
        duty.parse_id,
        duty.owner_user_id,
        duty.group_key,
        `split-${duty.id}-${splitDate}-${crypto.randomUUID().slice(0, 8)}`,
        duty.category,
        duty.duty_code,
        duty.flight_number,
        duty.route,
        duty.route_codes_json,
        splitDate,
        end,
        ["full", "month-day", "day-only", "none"].includes(duty.date_precision)
          ? duty.date_precision
          : "full",
        duty.year_inferred || 0,
        duty.weekday,
        duty.times_json || "[]",
        Math.min(Number(duty.confidence) || 0.5, 0.6),
        JSON.stringify(childEvidence),
        childSelected,
        timestamp,
        timestamp,
        duty.augmenting || 0
      );
      childId = Number(inserted.lastInsertRowid);
    })();
    setDutyOverrides(
      duty.id,
      {
        end_date: previousIso,
        uncertain: 0,
        evidence_json: JSON.stringify(originalEvidence)
      },
      req.user.id
    );
    if (childSelected && duty.offer_id && childId) {
      const child = db.prepare("SELECT * FROM duties WHERE id = ?").get(childId);
      if (child) publishPersonalDutyOffer(db, child, req.user);
    }
    publishEvent("roster_duty_split", "duty", duty.id, { splitDate });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post("/api/my-roster/duties/:id/merge", requireAuth, (req, res, next) => {
  try {
    const db = getDb();
    const duty = db
      .prepare("SELECT * FROM duties WHERE id = ? AND kind = 'roster_duty'")
      .get(Number(req.params.id));
    if (!duty) return res.status(404).json({ error: "duty_not_found" });
    if (duty.owner_user_id !== req.user.id) return res.status(403).json({ error: "owner_required" });
    if (rejectArchivedRosterDuty(db, duty, req.user.id, res)) return;
    const other = db
      .prepare("SELECT * FROM duties WHERE id = ? AND kind = 'roster_duty'")
      .get(Number(req.body?.mergeWithId));
    if (!other) return res.status(404).json({ error: "duty_not_found" });
    if (other.owner_user_id !== req.user.id) return res.status(403).json({ error: "owner_required" });
    if (other.source_id !== duty.source_id) {
      return res.status(400).json({ error: "duties_from_different_rosters" });
    }
    if (duty.category !== "flight" || other.category !== "flight") {
      return res.status(400).json({ error: "merge_requires_flights" });
    }
    if (rejectArchivedRosterDuty(db, other, req.user.id, res)) return;
    const first = String(duty.start_date || "") <= String(other.start_date || "") ? duty : other;
    const last = first.id === duty.id ? other : duty;
    const combinedStart = first.start_date || last.start_date;
    const combinedEnd =
      String(first.end_date || first.start_date || "") >= String(last.end_date || last.start_date || "")
        ? first.end_date || first.start_date
        : last.end_date || last.start_date;
    const parseTimes = (value) => {
      try {
        const parsed = JSON.parse(value || "[]");
        return Array.isArray(parsed) ? parsed.filter(Boolean).map(String) : [];
      } catch {
        return [];
      }
    };
    const times = [...new Set([...parseTimes(first.times_json), ...parseTimes(last.times_json)])];
    let mergedEvidence = {};
    try {
      mergedEvidence = JSON.parse(first.evidence_json || "{}") || {};
    } catch {
      mergedEvidence = {};
    }
    delete mergedEvidence.manualSplit;
    delete mergedEvidence.splitFrom;
    delete mergedEvidence.splitDate;
    mergedEvidence.manualDates = true;
    const firstRoute = first.route || null;
    const lastRoute = last.route || null;
    const mergedRoute = firstRoute || lastRoute || null;
    const firstCodes = parseTimes(first.route_codes_json);
    const lastCodes = parseTimes(last.route_codes_json);
    let mergedCodes = [];
    if (firstRoute && firstCodes.length) mergedCodes = firstCodes;
    else if (lastRoute && firstRoute === lastRoute && lastCodes.length) mergedCodes = lastCodes;
    else if (!firstRoute && lastRoute) mergedCodes = lastCodes;
    if (!mergedCodes.length && mergedRoute) {
      mergedCodes = String(mergedRoute).toUpperCase().match(/\b[A-Z]{3}\b/g) || [];
    }
    const mergedDutyCode = first.duty_code || last.duty_code || null;
    const mergedFlightNumber = first.flight_number || last.flight_number || null;
    const combinedSelected = first.selected || last.selected ? 1 : 0;
    const hadOffer = Boolean(first.offer_id || last.offer_id);
    const timestamp = nowIso();
    db.transaction(() => {
      db.prepare(
        `UPDATE duties SET
           start_date = ?, end_date = ?, date_precision = 'full', year_inferred = 0,
           times_json = ?, uncertain = 0, evidence_json = ?,
           route = ?, route_codes_json = ?, duty_code = ?, flight_number = ?,
           selected = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        combinedStart,
        combinedEnd,
        JSON.stringify(times),
        JSON.stringify(mergedEvidence),
        mergedRoute,
        JSON.stringify(mergedCodes),
        mergedDutyCode,
        mergedFlightNumber,
        combinedSelected,
        timestamp,
        first.id
      );
      if (last.offer_id) {
        db.prepare(
          "UPDATE offers SET status = 'withdrawn', withdrawn_at = ?, updated_at = ? WHERE id = ?"
        ).run(timestamp, timestamp, last.offer_id);
      }
      db.prepare("UPDATE duties SET removed = 1, selected = 0, updated_at = ? WHERE id = ?").run(
        timestamp,
        last.id
      );
    })();
    setDutyOverrides(
      first.id,
      {
        start_date: combinedStart,
        end_date: combinedEnd,
        date_precision: "full",
        year_inferred: 0,
        times_json: JSON.stringify(times),
        uncertain: 0,
        evidence_json: JSON.stringify(mergedEvidence),
        route: mergedRoute,
        route_codes_json: JSON.stringify(mergedCodes),
        duty_code: mergedDutyCode,
        flight_number: mergedFlightNumber
      },
      req.user.id
    );
    if (combinedSelected && hadOffer) {
      const merged = db.prepare("SELECT * FROM duties WHERE id = ?").get(first.id);
      if (merged) publishPersonalDutyOffer(db, merged, req.user);
    }
    publishEvent("roster_duty_merged", "duty", first.id, { mergedWith: last.id });
    res.json({ ok: true, id: first.id });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/my-roster/duties/:id", requireAuth, (req, res) => {
  const db = getDb();
  const duty = db
    .prepare("SELECT * FROM duties WHERE id = ? AND kind = 'roster_duty'")
    .get(Number(req.params.id));
  if (!duty) return res.status(404).json({ error: "duty_not_found" });
  if (duty.owner_user_id !== req.user.id) return res.status(403).json({ error: "owner_required" });
  if (rejectArchivedRosterDuty(db, duty, req.user.id, res)) return;
  withdrawPersonalDutyOffer(db, duty.id, req.user.id);
  db.prepare("UPDATE duties SET removed = 1, selected = 0, updated_at = ? WHERE id = ?").run(
    nowIso(),
    duty.id
  );
  publishEvent("roster_duty_deleted", "duty", duty.id, { sourceId: duty.source_id });
  res.json({ ok: true });
});

app.delete("/api/my-roster/:sourceId", requireAuth, (req, res) => {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(req.params.sourceId));
  if (!source) return res.status(404).json({ error: "source_not_found" });
  if (source.owner_user_id !== req.user.id) return res.status(403).json({ error: "owner_required" });
  const roster = db
    .prepare("SELECT roster_month FROM personal_rosters WHERE source_id = ? AND user_id = ?")
    .get(source.id, req.user.id);
  const monthSources = roster?.roster_month
    ? db
        .prepare(
          `SELECT s.* FROM sources s JOIN personal_rosters pr ON pr.source_id = s.id
           WHERE pr.user_id = ? AND pr.roster_month = ? AND pr.status <> 'deleted'`
        )
        .all(req.user.id, roster.roster_month)
    : [source];
  for (const item of monthSources) deleteSourceAndMedia(db, item);
  publishEvent("personal_roster_deleted", "source", source.id, {
    month: roster?.roster_month || null,
    count: monthSources.length
  });
  res.json({ ok: true, month: roster?.roster_month || null, deleted: monthSources.length });
});

app.get("/api/sources/:id/image", requireAuth, (req, res) => {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(req.params.id));
  if (!source) return res.status(404).json({ error: "source_not_found" });
  const allowed =
    source.owner_user_id === req.user.id ||
    (source.source_kind === "market" && req.user.role === "admin");
  if (!allowed) return res.status(403).json({ error: "forbidden" });
  if (source.media_status === "deleted") return res.status(410).json({ error: "media_deleted" });
  const preview = safeMediaPath(source.media_preview_path);
  const original = safeMediaPath(source.media_path);
  const chosen =
    preview && fs.existsSync(preview)
      ? preview
      : original && fs.existsSync(original)
        ? original
        : null;
  if (!chosen) return res.status(404).json({ error: "media_unavailable" });
  res.setHeader("Cache-Control", "private, max-age=60");
  res.sendFile(chosen);
});

function getQueueStatus() {
  const db = getDb();
  const cutoff = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
  const rows = db
    .prepare(
      "SELECT state, COUNT(*) AS n, MAX(updated_at) AS updated_at FROM queue_jobs WHERE updated_at >= ? GROUP BY state"
    )
    .all(cutoff);
  const counts = { pending: 0, running: 0, done: 0, failed: 0, dead: 0 };
  let lastUpdatedAt = null;
  for (const row of rows) {
    if (Object.hasOwn(counts, row.state)) counts[row.state] = row.n;
    if (!lastUpdatedAt || row.updated_at > lastUpdatedAt) lastUpdatedAt = row.updated_at;
  }
  counts.failed = counts.failed + counts.dead;
  const total = counts.pending + counts.running + counts.done + counts.failed;
  const processed = counts.done + counts.failed;
  let status = "idle";
  if (counts.running > 0) status = "working";
  else if (counts.pending > 0) status = "queued";
  else if (total > 0) status = counts.failed > 0 ? "issues" : "done";
  return {
    status,
    total,
    processed,
    pending: counts.pending,
    running: counts.running,
    done: counts.done,
    failed: counts.failed,
    progress: total ? Math.round((processed / total) * 100) : 0,
    windowHours: 6,
    lastUpdatedAt
  };
}

app.get("/api/admin/queue-status", requireAdmin, (req, res) => {
  res.json({ queue: getQueueStatus() });
});

app.get("/api/admin/review", requireAdmin, (req, res) => {
  const db = getDb();
  const routeIndex = loadRouteIndex(db);
  const minDutyDate = minimumVisibleDutyDate();
  const offers = db
    .prepare(
      `SELECT o.*, d.id AS duty_row_id, d.category, d.duty_code, d.route, d.route_codes_json,
              d.start_date, d.end_date, d.date_precision, d.year_inferred, d.times_json,
              d.confidence AS duty_confidence, d.uncertain, d.evidence_json, d.bbox_json,
              s.id AS staff_row_id, s.normalized_value AS staff_number, s.status AS staff_status
       FROM offers o LEFT JOIN duties d ON d.id = o.duty_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       JOIN sources src ON src.id = o.source_id
       WHERE o.status IN ('pending', 'needs_review') AND src.archived_at IS NULL
         AND src.status <> 'deleted'
         AND (
           o.intent IN ('offered', 'discussion')
           OR (o.intent = 'unclear' AND o.duty_id IS NOT NULL)
         )
         AND (d.id IS NULL OR d.removed = 0)
       ORDER BY o.created_at DESC LIMIT 100`
    )
    .all();
  const items = offers.map((offer) => reviewOffer(db, offer, routeIndex));
  const sources = db
    .prepare(
       `SELECT s.* FROM sources s
       WHERE s.source_kind = 'market' AND s.archived_at IS NULL AND s.status IN ('needs_review', 'error')
         AND NOT EXISTS (
           SELECT 1 FROM offers o
           WHERE o.source_id = s.id AND o.status = 'active'
         )
         AND (
           NOT EXISTS (
             SELECT 1 FROM offers o
             WHERE o.source_id = s.id AND o.status IN ('pending', 'needs_review')
           )
           OR EXISTS (
             SELECT 1 FROM duties d
             WHERE d.source_id = s.id AND d.kind = 'offer_duty' AND d.removed = 0
               AND NOT EXISTS (
                 SELECT 1 FROM offers o
                 WHERE o.duty_id = d.id AND o.status IN ('pending', 'needs_review', 'active')
               )
           )
         )
       ORDER BY s.created_at DESC LIMIT 60`
    )
    .all();
  const seenSourceKeys = new Set();
  const dedupedSources = [];
  for (const source of sources.sort(
    (a, b) =>
      String(b.occurred_at || "").localeCompare(String(a.occurred_at || "")) || b.id - a.id
  )) {
    const key = source.media_phash
      ? `${source.media_phash}:${source.sender_key}`
      : `id:${source.id}`;
    if (seenSourceKeys.has(key)) continue;
    seenSourceKeys.add(key);
    dedupedSources.push(source);
  }
  const sourceItems = dedupedSources.map((source) => reviewSource(db, source, routeIndex));
  const undo = db
    .prepare("SELECT id, action, created_at FROM undo_actions WHERE undone_at IS NULL ORDER BY id DESC LIMIT 1")
    .get();
  res.json({
    offers: items,
    sources: sourceItems,
    queue: getQueueStatus(),
    undo: undo || null,
    freeze: detectFreezePublication(db).status
  });
});

app.get("/api/admin/airlabs/status", requireAdmin, (req, res) => {
  const db = getDb();
  prunePastFlightDates(db);
  res.json({ status: getAirlabsStatus(db) });
});

app.get("/api/admin/airlabs/duties", requireAdmin, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT o.id AS offer_id, d.id AS duty_id, d.duty_code, d.route, d.route_codes_json,
              d.start_date, d.end_date, d.times_json, d.category, d.evidence_json,
              o.compensation_flag, st.normalized_value AS staff_number, o.updated_at
       FROM offers o
       JOIN duties d ON d.id = o.duty_id
       JOIN sources s ON s.id = o.source_id
       LEFT JOIN staff_ids st ON st.id = o.staff_id_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND s.archived_at IS NULL
       ORDER BY o.updated_at DESC, o.id DESC`
    )
    .all();
  const routeIndex = loadRouteIndex(db);
  const missing = [];
  for (const row of rows) {
    const routeCodes = safeJson(row.route_codes_json, []);
    const numeric = (String(row.duty_code || "").match(/^(\d{1,6})/) || [])[1] || "";
    const flightDate = flightDateForDuty({
      startDate: row.start_date,
      endDate: row.end_date || row.start_date,
      evidence_json: row.evidence_json
    });
    const kind = classifyTripKind(routeIndex, numeric, routeCodes);
    if (kind.flightNumber) continue;
    const inferred = findFlightCandidates(db, {
      routeCodes,
      route: row.route,
      startDate: flightDate,
      tripNumber: numeric,
      routeIndex,
      lean: true
    });
    const chosen = inferred.candidates.length ? inferred.candidates : inferred.routeCandidates;
    if (chosen.length) continue;
    missing.push({
      offerId: row.offer_id,
      dutyId: row.duty_id,
      dutyCode: row.duty_code,
      route: row.route,
      routeCodes,
      startDate: row.start_date,
      endDate: row.end_date,
      flightDate,
      times: safeJson(row.times_json, []),
      category: row.category,
      staffNumber: row.staff_number || null,
      compensation: Boolean(row.compensation_flag),
      updatedAt: row.updated_at
    });
  }
  res.json({ duties: missing });
});

app.post("/api/admin/airlabs/seed", requireAdmin, async (req, res) => {
  const airport = String(req.body?.airport || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(airport)) return res.status(400).json({ error: "invalid_airport" });
  const db = getDb();
  const offset = Number.isInteger(req.body?.offset) ? req.body.offset : null;
  const pages = Number.isFinite(Number(req.body?.pages)) ? Number(req.body.pages) : 1;
  try {
    const result = await seedAirport(db, airport, { offset, pages });
    if (result.blocked) {
      return res.status(429).json({ error: result.blocked, budget: result.budget });
    }
    if (result.error) return res.status(502).json({ error: result.error, calls: result.calls });
    res.json({
      ok: true,
      airport,
      complete: Boolean(result.complete),
      calls: result.calls,
      cachedPages: result.cachedPages || 0,
      rows: result.rows || 0,
      stored: result.stored || 0,
      startPage: result.startPage,
      nextPage: result.nextPage,
      nextOffset: result.nextPage,
      totalRows: result.totalRows || 0,
      hasMore: Boolean(result.hasMore),
      status: getAirlabsStatus(db)
    });
  } catch (error) {
    log.warn("airlabs_seed_failed", { code: error.code || error.name });
    res.status(500).json({ error: "airlabs_seed_failed" });
  }
});

app.post("/api/admin/airlabs/refresh-month", requireAdmin, async (req, res) => {
  const db = getDb();
  const month = req.body?.month ? String(req.body.month) : undefined;
  try {
    const result = await refreshRoutesForMonth(db, { month });
    const blocked = result.airports.find((entry) => entry.blocked);
    if (blocked) return res.status(429).json({ error: blocked.blocked, result });
    const failed = result.airports.find((entry) => entry.error);
    if (failed) return res.status(502).json({ error: failed.error, result });
    res.json({ ok: true, result });
  } catch (error) {
    log.warn("airlabs_month_refresh_failed", { code: error.code || error.name });
    res.status(500).json({ error: "airlabs_month_refresh_failed" });
  }
});

app.post("/api/admin/airlabs/resolve", requireAdmin, (req, res) => {
  const tripNumber = String(req.body?.tripNumber || "").trim();
  const routeCodes = Array.isArray(req.body?.routeCodes) ? req.body.routeCodes : [];
  const route = String(req.body?.route || "");
  if (!tripNumber && !routeCodes.length && !route) {
    return res.status(400).json({ error: "trip_number_or_route_required" });
  }
  const result = resolveTrip(getDb(), {
    tripNumber,
    routeCodes,
    route,
    departureCandidates: Array.isArray(req.body?.departureCandidates)
      ? req.body.departureCandidates
      : undefined
  });
  res.json({ result });
});

app.post("/api/admin/airlabs/candidates", requireAdmin, (req, res) => {
  const result = findFlightCandidates(getDb(), {
    routeCodes: Array.isArray(req.body?.routeCodes) ? req.body.routeCodes : [],
    route: String(req.body?.route || ""),
    startDate: String(req.body?.startDate || ""),
    endDate: String(req.body?.endDate || ""),
    tripNumber: String(req.body?.tripNumber || ""),
    departureCandidates: Array.isArray(req.body?.departureCandidates)
      ? req.body.departureCandidates
      : undefined
  });
  res.json({ result });
});

app.post("/api/admin/airlabs/lookup", requireAdmin, async (req, res) => {
  const depIata = String(req.body?.depIata || "").trim().toUpperCase();
  const arrIata = String(req.body?.arrIata || "").trim().toUpperCase();
  const flightNumber = String(req.body?.flightNumber || "").trim();
  if (!depIata && !arrIata) return res.status(400).json({ error: "dep_or_arr_required" });
  if (req.body?.confirmCalls !== true) {
    return res.status(400).json({ error: "confirm_calls_required" });
  }
  const db = getDb();
  try {
    const result = await fetchRoutes(db, {
      depIata,
      arrIata,
      flightNumber,
      limit: config.airlabsPageSize,
      ttlDays: config.airlabsCacheTtlDays
    });
    if (result.blocked) return res.status(429).json({ error: result.blocked, budget: result.budget });
    if (result.error) return res.status(502).json({ error: result.error, calls: result.calls });
    const stored = result.routes?.length ? upsertRoutes(db, result.routes) : 0;
    res.json({
      ok: true,
      calls: result.calls,
      cached: result.cached,
      stored,
      hasMore: Boolean(result.hasMore),
      routes: (result.routes || []).slice(0, 50),
      status: getAirlabsStatus(db)
    });
  } catch (error) {
    log.warn("airlabs_lookup_failed", { code: error.code || error.name });
    res.status(500).json({ error: "airlabs_lookup_failed" });
  }
});

function offersByDutyForSource(db, sourceId) {
  const rows = db
    .prepare(
      `SELECT duty_id, id, status FROM offers
       WHERE source_id = ? AND duty_id IS NOT NULL
         AND status IN ('pending', 'needs_review', 'active')
       ORDER BY id DESC`
    )
    .all(sourceId);
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.duty_id)) map.set(row.duty_id, row);
  }
  return map;
}

function reviewOffer(db, offer, routeIndex = null) {
  const index = routeIndex || loadRouteIndex(db);
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(offer.source_id);
  const parse = db
    .prepare("SELECT * FROM parses WHERE source_id = ? ORDER BY id DESC LIMIT 1")
    .get(offer.source_id);
  let warnings = [];
  let layout = parse?.layout_type || "unknown";
  try {
    warnings = parse ? JSON.parse(parse.result_json).warnings || [] : [];
  } catch {
    warnings = [];
  }
  const offersByDuty = offersByDutyForSource(db, offer.source_id);
  const duties = db
    .prepare(
      `SELECT id, category, duty_code, route, route_codes_json, start_date, end_date, date_precision,
              year_inferred, times_json, confidence, uncertain, evidence_json, bbox_json, selected
       FROM duties WHERE source_id = ? AND kind = 'offer_duty' AND removed = 0 ORDER BY id`
    )
    .all(offer.source_id)
    .map((duty) => {
      const existing = offersByDuty.get(duty.id);
      const evidence = safeJson(duty.evidence_json, {});
      const routeCodes = fullRouteCodes(duty.route_codes_json, duty.evidence_json);
      const numeric = (String(duty.duty_code || "").match(/^(\d{1,6})/) || [])[1] || "";
      const kind = classifyTripKind(index, numeric, routeCodes);
      return {
        id: duty.id,
        category: duty.category,
        dutyCode: duty.duty_code,
        flightNumber: kind.flightNumber || null,
        tripKind: kind.kind,
        freighter: isFreighterDuty(duty.evidence_json, routeCodes, duty.route),
        safetyPilot: isSafetyPilotDutyCode(duty.duty_code),
        route: duty.route,
        routeCodes,
        startDate: duty.start_date,
        endDate: duty.end_date,
        flightDate: flightDateForDuty({
          startDate: duty.start_date,
          endDate: duty.end_date || duty.start_date,
          evidence
        }),
        datePrecision: duty.date_precision,
        yearInferred: Boolean(duty.year_inferred),
        times: safeJson(duty.times_json, []),
        confidence: duty.confidence,
        uncertain: Boolean(duty.uncertain),
        evidence,
        selected: Boolean(duty.selected),
        offerId: existing?.id || null,
        offerStatus: existing?.status || null
      };
    });
  const staffCandidates = db
    .prepare(
      "SELECT id, raw_value, normalized_value, confidence, origin, status FROM staff_ids WHERE source_id = ?"
    )
    .all(offer.source_id)
    .map((row) => ({ ...row, raw_value: row.raw_value }));
  return {
    offerId: offer.id,
    sourceId: source?.id || offer.source_id,
    status: offer.status,
    intent: offer.intent,
    confidence: offer.confidence,
    senderKey: offer.sender_key,
    senderLabel: source?.sender_label || null,
    attributionStatus: offer.attribution_status,
    attributionEvidence: safeJson(offer.attribution_evidence_json, {}),
    wantedText: offer.wanted_text,
    wantedRoutes: safeJson(offer.wanted_routes_json, []),
    wantedTypes: safeJson(offer.wanted_types_json, []),
    wantedDates: safeJson(offer.wanted_dates_json, []),
    conditionsText: offer.conditions_text,
    compensation: Boolean(offer.compensation_flag),
    blockedReason: offer.auto_publish_blocked_reason,
    alternative: String(offer.auto_publish_blocked_reason || "").includes(
      "alternative_duty_needs_selection"
    ),
    revisionOfOfferId: offer.revision_of_offer_id,
    duty: (() => {
      const routeCodes = fullRouteCodes(offer.route_codes_json, offer.evidence_json);
      const numeric = (String(offer.duty_code || "").match(/^(\d{1,6})/) || [])[1] || "";
      const kind = classifyTripKind(index, numeric, routeCodes);
      const evidence = safeJson(offer.evidence_json, {});
      return {
        id: offer.duty_row_id,
        category: offer.category,
        dutyCode: offer.duty_code,
        flightNumber: kind.flightNumber || null,
        tripKind: kind.kind,
        freighter: isFreighterDuty(offer.evidence_json, routeCodes, offer.route),
        safetyPilot: isSafetyPilotDutyCode(offer.duty_code),
        route: offer.route,
        routeCodes,
        startDate: offer.start_date,
        endDate: offer.end_date,
        flightDate: flightDateForDuty({
          startDate: offer.start_date,
          endDate: offer.end_date || offer.start_date,
          evidence
        }),
        datePrecision: offer.date_precision,
        yearInferred: Boolean(offer.year_inferred),
        times: safeJson(offer.times_json, []),
        confidence: offer.duty_confidence,
        uncertain: Boolean(offer.uncertain),
        evidence,
        bbox: safeJson(offer.bbox_json, null)
      };
    })(),
    staff:
      offer.staff_row_id
        ? {
            id: offer.staff_row_id,
            value: offer.staff_number,
            status: offer.staff_status
          }
        : null,
    staffCandidates,
    source: {
      id: source?.id,
      adapter: source?.adapter,
      caption: source?.caption,
      occurredAt: source?.occurred_at,
      status: source?.status,
      mediaStatus: source?.media_status,
      mediaWidth: source?.media_width,
      mediaHeight: source?.media_height,
      layout,
      warnings,
      imageUrl:
        source?.media_status === "available" ? `/api/sources/${source.id}/image` : null
    },
    duties
  };
}

function reviewSource(db, source, routeIndex = null) {
  const index = routeIndex || loadRouteIndex(db);
  const parse = db
    .prepare("SELECT * FROM parses WHERE source_id = ? ORDER BY id DESC LIMIT 1")
    .get(source.id);
  let result = {};
  try {
    result = parse ? JSON.parse(parse.result_json) : {};
  } catch {
    result = {};
  }
  const reviewEvent = db
    .prepare(
      `SELECT payload_json FROM app_events
       WHERE event_type = 'source_needs_review' AND entity_type = 'source' AND entity_id = ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(source.id);
  let reviewReason = null;
  try {
    reviewReason = reviewEvent ? JSON.parse(reviewEvent.payload_json).reason || null : null;
  } catch {
    reviewReason = null;
  }
  const offersByDuty = offersByDutyForSource(db, source.id);
  const duties = db
    .prepare(
      `SELECT id, category, duty_code, route, route_codes_json, start_date, end_date, date_precision,
              times_json, confidence, uncertain, evidence_json, bbox_json
       FROM duties WHERE source_id = ? AND kind = 'offer_duty' AND removed = 0 ORDER BY id`
    )
    .all(source.id)
    .map((duty) => {
      const existing = offersByDuty.get(duty.id);
      const evidence = safeJson(duty.evidence_json, {});
      const routeCodes = fullRouteCodes(duty.route_codes_json, duty.evidence_json);
      const numeric = (String(duty.duty_code || "").match(/^(\d{1,6})/) || [])[1] || "";
      const kind = classifyTripKind(index, numeric, routeCodes);
      return {
        id: duty.id,
        category: duty.category,
        dutyCode: duty.duty_code,
        flightNumber: kind.flightNumber || null,
        tripKind: kind.kind,
        freighter: isFreighterDuty(duty.evidence_json, routeCodes, duty.route),
        safetyPilot: isSafetyPilotDutyCode(duty.duty_code),
        route: duty.route,
        startDate: duty.start_date,
        endDate: duty.end_date,
        flightDate: flightDateForDuty({
          startDate: duty.start_date,
          endDate: duty.end_date || duty.start_date,
          evidence
        }),
        datePrecision: duty.date_precision,
        times: safeJson(duty.times_json, []),
        confidence: duty.confidence,
        uncertain: Boolean(duty.uncertain),
        evidence,
        bbox: safeJson(duty.bbox_json, null),
        offerId: existing?.id || null,
        offerStatus: existing?.status || null
      };
    });
  return {
    sourceId: source.id,
    adapter: source.adapter,
    caption: source.caption,
    occurredAt: source.occurred_at,
    status: source.status,
    layout: parse?.layout_type || "unknown",
    reviewReason,
    warnings: result.warnings || [],
    mediaWidth: source.media_width,
    mediaHeight: source.media_height,
    imageUrl: source.media_status === "available" ? `/api/sources/${source.id}/image` : null,
    duties
  };
}

app.put("/api/admin/duties/:id", requireAdmin, (req, res, next) => {
  try {
    const db = getDb();
    const duty = db.prepare("SELECT * FROM duties WHERE id = ?").get(Number(req.params.id));
    if (!duty) return res.status(404).json({ error: "duty_not_found" });
    if (duty.kind !== "offer_duty") return res.status(403).json({ error: "personal_roster_owner_only" });
    const fields = buildDutyEditFields(req.body || {});
    if (req.body && Object.hasOwn(req.body, "evidence_json")) {
      const raw = req.body.evidence_json;
      try {
        const parsed =
          typeof raw === "string"
            ? raw.trim()
              ? JSON.parse(raw)
              : {}
            : raw && typeof raw === "object"
              ? raw
              : {};
        fields.evidence_json = JSON.stringify(parsed || {});
      } catch {
        return res.status(400).json({ error: "invalid_evidence" });
      }
    }
    if (!Object.keys(fields).length) return res.status(400).json({ error: "no_editable_fields" });
    setDutyOverrides(duty.id, fields, req.user.id);
    publishEvent("duty_corrected", "duty", duty.id, {});
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/admin/duties/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const duty = db
    .prepare("SELECT * FROM duties WHERE id = ? AND kind = 'offer_duty'")
    .get(Number(req.params.id));
  if (!duty) return res.status(404).json({ error: "duty_not_found" });
  const active = db
    .prepare("SELECT id FROM offers WHERE duty_id = ? AND status = 'active' LIMIT 1")
    .get(duty.id);
  if (active) return res.status(409).json({ error: "duty_offer_active" });
  const timestamp = nowIso();
  db.transaction(() => {
    db.prepare(
      "UPDATE offers SET status = 'withdrawn', withdrawn_at = ?, updated_at = ? WHERE duty_id = ? AND status IN ('pending', 'needs_review')"
    ).run(timestamp, timestamp, duty.id);
    db.prepare("UPDATE duties SET removed = 1, selected = 0, updated_at = ? WHERE id = ?").run(
      timestamp,
      duty.id
    );
    refreshSourceReviewStatus(db, duty.source_id);
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'duty_deleted', 'duty', ?, ?, ?)"
    ).run(req.user.id, duty.id, JSON.stringify({ sourceId: duty.source_id }), timestamp);
  })();
  publishEvent("duty_deleted", "duty", duty.id, { sourceId: duty.source_id });
  res.json({ ok: true });
});

app.get("/api/admin/offers/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT o.*, o.id AS offer_id, d.id AS duty_row_id, d.category, d.duty_code, d.route,
              d.route_codes_json, d.start_date, d.end_date, d.date_precision, d.year_inferred,
              d.times_json, d.category, d.evidence_json, d.uncertain,
              s.normalized_value AS staff_number
       FROM offers o LEFT JOIN duties d ON d.id = o.duty_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       WHERE o.id = ?`
    )
    .get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: "offer_not_found" });
  const evidence = safeJson(row.evidence_json, {});
  res.json({
    offer: {
      id: row.offer_id,
      status: row.status,
      intent: row.intent,
      dutyId: row.duty_row_id,
      dutyCode: row.duty_code,
      safetyPilot: isSafetyPilotDutyCode(row.duty_code),
      route: row.route,
      startDate: row.start_date,
      endDate: row.end_date,
      flightDate: flightDateForDuty({
        startDate: row.start_date,
        endDate: row.end_date || row.start_date,
        evidence
      }),
      category: row.category,
      staffId: row.staff_number || "",
      wantedText: row.wanted_text || "",
      wantedTypes: safeJson(row.wanted_types_json, []),
      conditionsText: row.conditions_text || "",
      times: safeJson(row.times_json, []),
      evidence,
      compensation: Boolean(row.compensation_flag)
    }
  });
});

app.get("/api/admin/offers/:id/source", requireAdmin, (req, res) => {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT o.id AS offer_id, o.source_id, o.status, o.intent, o.attribution_status,
              o.auto_publish_blocked_reason,
              d.category, d.duty_code, d.route, d.start_date, d.end_date, d.times_json,
              d.evidence_json, d.bbox_json, d.year_inferred, d.uncertain, d.confidence AS duty_confidence,
              src.caption, src.occurred_at, src.media_status, src.media_width, src.media_height,
              s.normalized_value AS staff_number
       FROM offers o LEFT JOIN duties d ON d.id = o.duty_id
       JOIN sources src ON src.id = o.source_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       WHERE o.id = ?`
    )
    .get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: "offer_not_found" });
  res.json({
    offerId: row.offer_id,
    sourceId: row.source_id,
    status: row.status,
    intent: row.intent,
    attributionStatus: row.attribution_status,
    blockedReason: row.auto_publish_blocked_reason,
    duty: {
      category: row.category,
      dutyCode: row.duty_code,
      route: row.route,
      startDate: row.start_date,
      endDate: row.end_date,
      times: safeJson(row.times_json, []),
      bbox: safeJson(row.bbox_json, null),
      yearInferred: Boolean(row.year_inferred),
      uncertain: Boolean(row.uncertain),
      confidence: row.duty_confidence,
      evidence: safeJson(row.evidence_json, {})
    },
    staff: row.staff_number || null,
    caption: row.caption || null,
    occurredAt: row.occurred_at,
    mediaWidth: row.media_width,
    mediaHeight: row.media_height,
    imageUrl:
      row.media_status === "available" ? `/api/sources/${row.source_id}/image` : null
  });
});

function updateOfferFromBody(req, res, next) {
  try {
    const db = getDb();
    const offer = db.prepare("SELECT * FROM offers WHERE id = ?").get(Number(req.params.id));
    if (!offer) return res.status(404).json({ error: "offer_not_found" });
    const isAdmin = req.user.role === "admin";
    const isOwner = offer.owner_user_id && Number(offer.owner_user_id) === Number(req.user.id);
    if (!isAdmin && !isOwner) return res.status(403).json({ error: "owner_required" });
    if (!isAdmin && offer.status !== "active") {
      return res.status(409).json({ error: "offer_not_active" });
    }
    const duty = offer.duty_id
      ? db.prepare("SELECT * FROM duties WHERE id = ? AND kind = 'offer_duty'").get(offer.duty_id)
      : null;
    if (!duty) return res.status(409).json({ error: "offer_has_no_editable_duty" });
    const dutyFields = buildDutyEditFields(req.body || {});
    if (isAdmin && req.body && Object.hasOwn(req.body, "evidence_json")) {
      const raw = req.body.evidence_json;
      try {
        const parsed =
          typeof raw === "string"
            ? raw.trim()
              ? JSON.parse(raw)
              : {}
            : raw && typeof raw === "object"
              ? raw
              : {};
        dutyFields.evidence_json = JSON.stringify(parsed || {});
      } catch {
        return res.status(400).json({ error: "invalid_evidence" });
      }
    }
    if (Object.keys(dutyFields).length) {
      setDutyOverrides(duty.id, dutyFields, req.user.id);
    }
    const wantedText =
      req.body && Object.hasOwn(req.body, "wantedText")
        ? String(req.body.wantedText || "").slice(0, 1200)
        : offer.wanted_text;
    const conditionsText =
      req.body && Object.hasOwn(req.body, "conditionsText")
        ? String(req.body.conditionsText || "").slice(0, 1200)
        : offer.conditions_text;
    const compensation =
      req.body && Object.hasOwn(req.body, "compensation")
        ? Boolean(req.body.compensation)
        : detectCompensation(`${wantedText} ${conditionsText}`).offered;
    let wantedContext = {};
    if (duty.start_date) {
      wantedContext = {
        year: Number(duty.start_date.slice(0, 4)),
        month: Number(duty.start_date.slice(5, 7))
      };
    }
    const wantedDetails = extractWantedDetails(wantedText, { context: wantedContext });
    let staffIdValue = undefined;
    if (req.body && Object.hasOwn(req.body, "staffId")) {
      staffIdValue = parseStaffIdInput(req.body.staffId);
    }
    const timestamp = nowIso();
    const action = isAdmin ? "market_edit" : "owner_edit";
    db.transaction(() => {
      db.prepare(
        `UPDATE offers SET wanted_text = ?, wanted_dates_json = ?, wanted_routes_json = ?,
           wanted_types_json = ?, conditions_text = ?, compensation_flag = ?, updated_at = ? WHERE id = ?`
      ).run(
        wantedText,
        JSON.stringify(wantedDetails.dates || []),
        JSON.stringify(wantedDetails.routes || []),
        JSON.stringify(wantedDetails.types || []),
        conditionsText,
        compensation ? 1 : 0,
        timestamp,
        offer.id
      );
      if (staffIdValue !== undefined) {
        db.prepare(
          "UPDATE staff_ids SET status = 'rejected' WHERE source_id = ? AND status IN ('candidate', 'conflicting', 'accepted')"
        ).run(offer.source_id);
        if (staffIdValue) {
          const result = db
            .prepare(
              `INSERT INTO staff_ids
                (source_id, offer_id, raw_value, normalized_value, confidence, bbox_json, origin, status, created_at)
               VALUES (?, ?, ?, ?, 1.0, NULL, 'caption', 'accepted', ?)`
            )
            .run(offer.source_id, offer.id, staffIdValue, staffIdValue, timestamp);
          db.prepare(
            "UPDATE offers SET staff_id_id = ?, attribution_status = 'confirmed', updated_at = ? WHERE id = ?"
          ).run(Number(result.lastInsertRowid), timestamp, offer.id);
        } else {
          db.prepare("UPDATE offers SET staff_id_id = NULL, updated_at = ? WHERE id = ?").run(
            timestamp,
            offer.id
          );
        }
      }
      db.prepare(
        "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, ?, 'offer', ?, NULL, ?)"
      ).run(req.user.id, action, offer.id, timestamp);
    })();
    publishEvent("offer_updated", "offer", offer.id, {});
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
}

app.put("/api/admin/offers/:id", requireAdmin, updateOfferFromBody);
app.put("/api/offers/:id", requireAuth, updateOfferFromBody);

app.delete("/api/offers/:id", requireAuth, (req, res) => {
  const db = getDb();
  const offer = db.prepare("SELECT * FROM offers WHERE id = ?").get(Number(req.params.id));
  if (!offer) return res.status(404).json({ error: "offer_not_found" });
  const isAdmin = req.user.role === "admin";
  const isOwner = offer.owner_user_id && Number(offer.owner_user_id) === Number(req.user.id);
  if (!isAdmin && !isOwner) return res.status(403).json({ error: "owner_required" });
  if (offer.status !== "active") return res.status(409).json({ error: "offer_not_active" });
  const timestamp = nowIso();
  db.transaction(() => {
    recordUndo(db, {
      action: isAdmin ? "withdraw" : "owner_delete",
      entityType: "offer",
      entityId: offer.id,
      sourceId: offer.source_id,
      payload: {
        offer: {
          status: offer.status,
          withdrawn_at: offer.withdrawn_at,
          reviewed_by: offer.reviewed_by,
          reviewed_at: offer.reviewed_at,
          auto_publish_blocked_reason: offer.auto_publish_blocked_reason,
          merged_into_offer_id: offer.merged_into_offer_id
        }
      }
    });
    db.prepare(
      "UPDATE offers SET status = 'withdrawn', withdrawn_at = ?, updated_at = ? WHERE id = ?"
    ).run(timestamp, timestamp, offer.id);
    db.prepare(
      "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, ?, 'offer', ?, NULL, ?)"
    ).run(req.user.id, isAdmin ? "withdraw" : "owner_delete", offer.id, timestamp);
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, ?, 'offer', ?, '{}', ?)"
    ).run(req.user.id, isAdmin ? "offer_withdrawn" : "offer_owner_deleted", offer.id, timestamp);
    refreshSourceReviewStatus(db, offer.source_id);
  })();
  publishEvent("offer_withdrawn", "offer", offer.id, {});
  res.json({ ok: true });
});

function recordUndo(db, { action, entityType, entityId, sourceId = null, payload = {} }) {
  db.prepare(
    `INSERT INTO undo_actions (action, entity_type, entity_id, source_id, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(action, entityType, entityId, sourceId, JSON.stringify(payload), nowIso());
}

app.get("/api/admin/undo-status", requireAdmin, (req, res) => {
  const row = getDb()
    .prepare("SELECT id, action, created_at FROM undo_actions WHERE undone_at IS NULL ORDER BY id DESC LIMIT 1")
    .get();
  res.json({ undo: row || null });
});

app.post("/api/admin/undo-last", requireAdmin, (req, res) => {
  const db = getDb();
  const entry = db
    .prepare("SELECT * FROM undo_actions WHERE undone_at IS NULL ORDER BY id DESC LIMIT 1")
    .get();
  if (!entry) return res.status(409).json({ error: "nothing_to_revert" });
  let payload = {};
  try {
    payload = JSON.parse(entry.payload_json || "{}");
  } catch {
    payload = {};
  }
  const timestamp = nowIso();
  db.transaction(() => {
    if (entry.entity_type === "offer" && payload.offer) {
      const o = payload.offer;
      db.prepare(
        `UPDATE offers SET status = ?, withdrawn_at = ?, reviewed_by = ?, reviewed_at = ?,
           auto_publish_blocked_reason = ?, merged_into_offer_id = ?, updated_at = ? WHERE id = ?`
      ).run(
        o.status,
        o.withdrawn_at || null,
        o.reviewed_by || null,
        o.reviewed_at || null,
        o.auto_publish_blocked_reason || null,
        o.merged_into_offer_id || null,
        timestamp,
        entry.entity_id
      );
      if (entry.source_id) refreshSourceReviewStatus(db, entry.source_id);
    } else if (entry.entity_type === "source") {
      db.prepare(
        "UPDATE sources SET archived_at = NULL, status = ?, updated_at = ? WHERE id = ?"
      ).run(payload.status || "needs_review", timestamp, entry.entity_id);
    } else if (entry.entity_type === "split" && entry.source_id) {
      const before = new Set(payload.beforeOfferIds || []);
      const offers = db.prepare("SELECT id FROM offers WHERE source_id = ?").all(entry.source_id);
      for (const offer of offers) {
        if (!before.has(offer.id) && !["active", "withdrawn"].includes(
          db.prepare("SELECT status FROM offers WHERE id = ?").get(offer.id)?.status
        )) {
          db.prepare("DELETE FROM offers WHERE id = ?").run(offer.id);
        }
      }
      db.prepare("UPDATE sources SET status = ?, updated_at = ? WHERE id = ?").run(
        payload.sourceStatus || "needs_review",
        timestamp,
        entry.source_id
      );
    }
    db.prepare("UPDATE undo_actions SET undone_at = ? WHERE id = ?").run(timestamp, entry.id);
  })();
  if (!["split", "source"].includes(entry.entity_type)) refreshSourceReviewStatus(db, entry.source_id);
  publishEvent("action_reverted", "system", null, { action: entry.action });
  res.json({ ok: true, action: entry.action });
});

app.post("/api/admin/offers/:id/approve", requireAdmin, (req, res) => {
  const db = getDb();
  const offer = db
    .prepare(
      `SELECT o.*, d.start_date, d.end_date, d.year_inferred, d.category,
              d.duty_code, d.route, src.group_key, s.normalized_value AS staff_number
       FROM offers o LEFT JOIN duties d ON d.id = o.duty_id
       JOIN sources src ON src.id = o.source_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       WHERE o.id = ?`
    )
    .get(Number(req.params.id));
  if (!offer) return res.status(404).json({ error: "offer_not_found" });
  if (!["pending", "needs_review"].includes(offer.status)) {
    return res.status(409).json({ error: "offer_not_awaiting_review" });
  }
  if (!offer.start_date || !offer.end_date) {
    return res.status(409).json({ error: "confirmed_date_range_required" });
  }
  if (offer.start_date < minimumVisibleDutyDate()) {
    return res.status(409).json({ error: "duty_too_soon_for_market" });
  }
  if (offer.year_inferred) {
    return res.status(409).json({ error: "confirm_year_before_publishing" });
  }
  if (offer.category === "unknown") {
    return res.status(409).json({ error: "unknown_duty_requires_correction" });
  }
  if (offer.category === "flight" && !offer.duty_code && !offer.route) {
    return res.status(409).json({ error: "duty_details_required" });
  }
  const staffConflict = db
    .prepare("SELECT 1 FROM staff_ids WHERE source_id = ? AND status = 'conflicting' LIMIT 1")
    .get(offer.source_id);
  if (staffConflict) return res.status(409).json({ error: "resolve_staff_id_conflict_first" });
  const dedupe = decideDuplicate(db, {
    source: { id: offer.source_id, sender_key: offer.sender_key, group_key: offer.group_key },
    duty: {
      category: offer.category,
      dutyCode: offer.duty_code,
      route: offer.route,
      startDate: offer.start_date,
      endDate: offer.end_date,
      conditionsText: offer.conditions_text
    },
    staffResult: {
      status: "accepted",
      selected: offer.staff_number ? { normalizedValue: offer.staff_number } : null
    },
    quotedOffers: []
  });
  if (dedupe.action === "review") {
    return res.status(409).json({ error: dedupe.reason || "duplicate_staff_conflict" });
  }
  const timestamp = nowIso();
  const previousOffer = db.prepare("SELECT * FROM offers WHERE id = ?").get(offer.id);
  if (dedupe.action === "merge" && dedupe.offer.status === "active") {
    db.transaction(() => {
      recordUndo(db, {
        action: "approve_merge",
        entityType: "offer",
        entityId: offer.id,
        sourceId: offer.source_id,
        payload: {
          offer: {
            status: previousOffer.status,
            withdrawn_at: previousOffer.withdrawn_at,
            reviewed_by: previousOffer.reviewed_by,
            reviewed_at: previousOffer.reviewed_at,
            auto_publish_blocked_reason: previousOffer.auto_publish_blocked_reason,
            merged_into_offer_id: previousOffer.merged_into_offer_id
          }
        }
      });
      db.prepare(
        "UPDATE offers SET status = 'merged', merged_into_offer_id = ?, updated_at = ? WHERE id = ?"
      ).run(dedupe.offer.id, timestamp, offer.id);
      linkOfferSource(db, dedupe.offer.id, offer.source_id, dedupe.relation || "repost", timestamp);
      db.prepare(
        "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, 'merge', 'offer', ?, ?, ?)"
      ).run(
        req.user.id,
        offer.id,
        JSON.stringify({ targetOfferId: dedupe.offer.id, via: "approve" }),
        timestamp
      );
      db.prepare(
        "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'offer_merged_on_approval', 'offer', ?, ?, ?)"
      ).run(req.user.id, offer.id, JSON.stringify({ targetOfferId: dedupe.offer.id }), timestamp);
      refreshSourceReviewStatus(db, offer.source_id);
    })();
    publishEvent("offer_merged_on_approval", "offer", dedupe.offer.id, {
      mergedOfferId: offer.id
    });
    return res.json({ ok: true, status: "merged", offerId: dedupe.offer.id });
  }
  db.transaction(() => {
    recordUndo(db, {
      action: "approve",
      entityType: "offer",
      entityId: offer.id,
      sourceId: offer.source_id,
      payload: {
        offer: {
          status: previousOffer.status,
          withdrawn_at: previousOffer.withdrawn_at,
          reviewed_by: previousOffer.reviewed_by,
          reviewed_at: previousOffer.reviewed_at,
          auto_publish_blocked_reason: previousOffer.auto_publish_blocked_reason,
          merged_into_offer_id: previousOffer.merged_into_offer_id
        }
      }
    });
    db.prepare(
      "UPDATE offers SET status = 'active', intent = 'offered', reviewed_by = ?, reviewed_at = ?, updated_at = ?, auto_publish_blocked_reason = NULL WHERE id = ?"
    ).run(req.user.id, timestamp, timestamp, offer.id);
    recordOfferFeedback(db, offer, "approve");
    db.prepare(
      "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, 'approve', 'offer', ?, NULL, ?)"
    ).run(req.user.id, offer.id, timestamp);
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'offer_approved', 'offer', ?, '{}', ?)"
    ).run(req.user.id, offer.id, timestamp);
    refreshSourceReviewStatus(db, offer.source_id);
  })();
  publishEvent("offer_approved", "offer", offer.id, {});
  void notifyNewMatches(db, offer.source_id).catch((error) => {
    log.warn("match_alerts_failed", { sourceId: offer.source_id, code: error.code || error.name });
  });
  void notifyWatchMatches(db, offer.source_id).catch((error) => {
    log.warn("watch_alerts_failed", { sourceId: offer.source_id, code: error.code || error.name });
  });
  try {
    detectMutualMatches(db);
  } catch (error) {
    log.warn("mutual_match_detection_failed", { code: error.code || error.name });
  }
  res.json({ ok: true, status: "active" });
});

app.post("/api/admin/offers/:id/reject", requireAdmin, (req, res) => {
  setOfferTerminal(req, res, "rejected", "reject");
});
app.post("/api/admin/offers/:id/withdraw", requireAdmin, (req, res) => {
  setOfferTerminal(req, res, "withdrawn", "withdraw");
});

function setOfferTerminal(req, res, status, action) {
  const db = getDb();
  const offer = db.prepare("SELECT * FROM offers WHERE id = ?").get(Number(req.params.id));
  if (!offer) return res.status(404).json({ error: "offer_not_found" });
  const timestamp = nowIso();
  db.transaction(() => {
    recordUndo(db, {
      action,
      entityType: "offer",
      entityId: offer.id,
      sourceId: offer.source_id,
      payload: {
        offer: {
          status: offer.status,
          withdrawn_at: offer.withdrawn_at,
          reviewed_by: offer.reviewed_by,
          reviewed_at: offer.reviewed_at,
          auto_publish_blocked_reason: offer.auto_publish_blocked_reason,
          merged_into_offer_id: offer.merged_into_offer_id
        }
      }
    });
    db.prepare("UPDATE offers SET status = ?, withdrawn_at = ?, updated_at = ? WHERE id = ?").run(
      status,
      status === "withdrawn" ? timestamp : null,
      timestamp,
      offer.id
    );
    if (status === "rejected") recordOfferFeedback(db, offer, "reject");
    db.prepare(
      "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, ?, 'offer', ?, NULL, ?)"
    ).run(req.user.id, action, offer.id, timestamp);
    refreshSourceReviewStatus(db, offer.source_id);
  })();
  publishEvent(`offer_${status}`, "offer", offer.id, {});
  res.json({ ok: true, status });
}

app.post("/api/admin/offers/:id/staff-id", requireAdmin, (req, res, next) => {
  try {
    const db = getDb();
    const offer = db.prepare("SELECT * FROM offers WHERE id = ?").get(Number(req.params.id));
    if (!offer) return res.status(404).json({ error: "offer_not_found" });
    const value = parseStaffIdInput(req.body?.value);
    const timestamp = nowIso();
    db.transaction(() => {
      db.prepare(
        "UPDATE staff_ids SET status = 'rejected' WHERE source_id = ? AND status IN ('candidate', 'conflicting', 'accepted')"
      ).run(offer.source_id);
      if (value) {
        const result = db
          .prepare(
            `INSERT INTO staff_ids
              (source_id, offer_id, raw_value, normalized_value, confidence, bbox_json, origin, status, created_at)
             VALUES (?, ?, ?, ?, 1.0, NULL, 'caption', 'accepted', ?)`
          )
          .run(offer.source_id, offer.id, value, value, timestamp);
        db.prepare("UPDATE offers SET staff_id_id = ?, attribution_status = 'confirmed', updated_at = ? WHERE id = ?").run(
          Number(result.lastInsertRowid),
          timestamp,
          offer.id
        );
      } else {
        db.prepare("UPDATE offers SET staff_id_id = NULL, updated_at = ? WHERE id = ?").run(timestamp, offer.id);
      }
      db.prepare(
        "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, 'staff_id_correction', 'offer', ?, NULL, ?)"
      ).run(req.user.id, offer.id, timestamp);
    })();
    publishEvent("offer_staff_id_corrected", "offer", offer.id, {});
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/offers/:id/merge", requireAdmin, (req, res) => {
  const db = getDb();
  const offer = db.prepare("SELECT * FROM offers WHERE id = ?").get(Number(req.params.id));
  const target = db.prepare("SELECT * FROM offers WHERE id = ?").get(Number(req.body?.targetOfferId));
  if (!offer || !target) return res.status(404).json({ error: "offer_not_found" });
  if (offer.id === target.id) return res.status(400).json({ error: "cannot_merge_into_self" });
  if (offer.sender_key !== target.sender_key) {
    return res.status(409).json({ error: "different_senders_cannot_be_merged" });
  }
  const timestamp = nowIso();
  db.transaction(() => {
    db.prepare("UPDATE offers SET status = 'merged', merged_into_offer_id = ?, updated_at = ? WHERE id = ?").run(
      target.id,
      timestamp,
      offer.id
    );
    const sources = db.prepare("SELECT source_id FROM offer_sources WHERE offer_id = ?").all(offer.id);
    for (const row of sources) {
      db.prepare(
        `INSERT INTO offer_sources (offer_id, source_id, relation, created_at)
         VALUES (?, ?, 'merge', ?) ON CONFLICT DO NOTHING`
      ).run(target.id, row.source_id, timestamp);
    }
    db.prepare(
      "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, 'merge', 'offer', ?, ?, ?)"
    ).run(req.user.id, offer.id, JSON.stringify({ targetOfferId: target.id }), timestamp);
  })();
  publishEvent("offer_merged", "offer", target.id, { mergedOfferId: offer.id });
  res.json({ ok: true });
});

app.post("/api/admin/sources/:id/create-offer", requireAdmin, (req, res) => {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(req.params.id));
  if (!source) return res.status(404).json({ error: "source_not_found" });
  if (source.source_kind !== "market") return res.status(403).json({ error: "personal_roster_owner_only" });
  const parse = db
    .prepare("SELECT id FROM parses WHERE source_id = ? ORDER BY id DESC LIMIT 1")
    .get(source.id);
  const timestamp = nowIso();
  const groupId = crypto.randomUUID();
  const stableKey = `manual-${crypto.randomUUID()}`;
  const compensationOffered = detectCompensation(source.caption).offered;
  const manualConditions = compensationOffered ? "Compensation offered" : "";
  let offerId;
  db.transaction(() => {
    db.prepare("INSERT INTO offer_groups (id, source_id, intent, created_at) VALUES (?, ?, 'offered', ?)").run(
      groupId,
      source.id,
      timestamp
    );
    const dutyResult = db
      .prepare(
        `INSERT INTO duties
          (source_id, parse_id, offer_id, owner_user_id, group_key, stable_key, kind,
           category, duty_code, route, route_codes_json, start_date, end_date,
           date_precision, year_inferred, weekday, times_json, confidence, uncertain,
           bbox_json, evidence_json, selected, removed, created_at, updated_at)
         VALUES (?, ?, NULL, NULL, ?, ?, 'offer_duty',
           'unknown', NULL, NULL, '[]', NULL, NULL, 'none', 0, NULL, '[]', 0.1, 1,
           NULL, ?, 0, 0, ?, ?)`
      )
      .run(source.id, parse?.id || null, source.group_key, stableKey, JSON.stringify({ manualCreate: true }), timestamp, timestamp);
    const dutyId = Number(dutyResult.lastInsertRowid);
    const offerResult = db
      .prepare(
        `INSERT INTO offers
          (source_id, owner_user_id, parse_id, duty_id, offer_group_id, sender_key, sender_label,
           intent, status, attribution_status, attribution_evidence_json,
           offered_dates_json, wanted_dates_json, wanted_routes_json, wanted_text,
           conditions_text, compensation_flag, confidence, auto_publish_blocked_reason,
           expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'unclear', 'needs_review', ?, '{}',
           '[]', '[]', '[]', '', ?, ?, 0.1, 'manual_fields_required', ?, ?, ?)`
      )
      .run(
        source.id,
        source.owner_user_id,
        parse?.id || null,
        dutyId,
        groupId,
        source.sender_key,
        source.sender_label,
        source.adapter === "manual" ? "provisional" : "confirmed",
        manualConditions,
        compensationOffered ? 1 : 0,
        new Date(Date.now() + config.offerExpiryDays * 86_400_000).toISOString(),
        timestamp,
        timestamp
      );
    offerId = Number(offerResult.lastInsertRowid);
    db.prepare("UPDATE duties SET offer_id = ? WHERE id = ?").run(offerId, dutyId);
    db.prepare(
      "INSERT INTO offer_sources (offer_id, source_id, relation, created_at) VALUES (?, ?, 'original', ?)"
    ).run(offerId, source.id, timestamp);
    db.prepare("UPDATE sources SET status = 'needs_review', updated_at = ? WHERE id = ?").run(timestamp, source.id);
    db.prepare(
      "INSERT INTO review_actions (actor_user_id, action, entity_type, entity_id, note, created_at) VALUES (?, 'create_offer', 'offer', ?, NULL, ?)"
    ).run(req.user.id, offerId, timestamp);
  })();
  publishEvent("offer_created_manually", "offer", offerId, { sourceId: source.id });
  res.status(201).json({ ok: true, offerId });
});

app.post("/api/admin/sources/:id/split", requireAdmin, (req, res) => {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(req.params.id));
  if (!source) return res.status(404).json({ error: "source_not_found" });
  if (source.source_kind !== "market") return res.status(403).json({ error: "personal_roster_owner_only" });
  const parse = db
    .prepare("SELECT * FROM parses WHERE source_id = ? ORDER BY id DESC LIMIT 1")
    .get(source.id);
  if (!parse) return res.status(409).json({ error: "no_parse_available" });
  const duties = db
    .prepare("SELECT * FROM duties WHERE source_id = ? AND kind = 'offer_duty' ORDER BY id")
    .all(source.id)
    .filter((duty) => {
      if (duty.category === "unknown") return false;
      let rawText = "";
      try {
        rawText = JSON.parse(duty.evidence_json || "{}").rawText || "";
      } catch {
        rawText = "";
      }
      return !/^\s*flight\s+[A-Z]{3}\s*$/i.test(rawText);
    });
  if (!duties.length) return res.status(409).json({ error: "no_duties_to_split" });
  const groupId = crypto.randomUUID();
  const timestamp = nowIso();
  const beforeOffers = db.prepare("SELECT id FROM offers WHERE source_id = ?").all(source.id).map((row) => row.id);
  const beforeStatus = source.status;
  db.transaction(() => {
    recordUndo(db, {
      action: "split",
      entityType: "split",
      entityId: source.id,
      sourceId: source.id,
      payload: { beforeOfferIds: beforeOffers, sourceStatus: beforeStatus }
    });
    db.prepare("INSERT INTO offer_groups (id, source_id, intent, created_at) VALUES (?, ?, 'offered', ?)").run(
      groupId,
      source.id,
      timestamp
    );
    for (const duty of duties) {
      const existing = db
        .prepare("SELECT id FROM offers WHERE duty_id = ? AND status IN ('pending', 'needs_review')")
        .get(duty.id);
      if (existing) continue;
      const offerId = Number(
        db
          .prepare(
            `INSERT INTO offers
              (source_id, owner_user_id, parse_id, duty_id, offer_group_id, sender_key, sender_label,
               intent, status, attribution_status, attribution_evidence_json,
               offered_dates_json, confidence, auto_publish_blocked_reason, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'offered', 'needs_review', 'provisional', '{}', ?, ?, 'split_requires_selection', ?, ?)`
          )
          .run(
            source.id,
            source.owner_user_id,
            parse.id,
            duty.id,
            groupId,
            source.sender_key,
            source.sender_label,
            JSON.stringify([
              {
                start: duty.start_date,
                end: duty.end_date,
                precision: duty.date_precision,
                yearInferred: Boolean(duty.year_inferred)
              }
            ]),
            duty.confidence,
            timestamp,
            timestamp
          ).lastInsertRowid
      );
      db.prepare("UPDATE duties SET offer_id = ? WHERE id = ?").run(offerId, duty.id);
      db.prepare(
        "INSERT INTO offer_sources (offer_id, source_id, relation, created_at) VALUES (?, ?, 'original', ?)"
      ).run(offerId, source.id, timestamp);
    }
    db.prepare("UPDATE sources SET status = 'needs_review', updated_at = ? WHERE id = ?").run(timestamp, source.id);
  })();
  publishEvent("source_split", "source", source.id, {});
  res.json({ ok: true });
});

app.post("/api/admin/sources/:id/promote", requireAdmin, (req, res) => {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(req.params.id));
  const duty = db
    .prepare("SELECT * FROM duties WHERE id = ? AND source_id = ? AND kind = 'offer_duty'")
    .get(Number(req.body?.dutyId), Number(req.params.id));
  if (!source || !duty) return res.status(404).json({ error: "source_or_duty_not_found" });
  if (source.source_kind !== "market") return res.status(403).json({ error: "personal_roster_owner_only" });
  const existingOffer = db
    .prepare(
      "SELECT id, status FROM offers WHERE duty_id = ? AND status IN ('pending', 'needs_review', 'active') ORDER BY id DESC LIMIT 1"
    )
    .get(duty.id);
  if (existingOffer) {
    return res.status(409).json({
      error: "duty_already_has_offer",
      offerId: existingOffer.id,
      offerStatus: existingOffer.status
    });
  }
  const parse = db
    .prepare("SELECT * FROM parses WHERE source_id = ? ORDER BY id DESC LIMIT 1")
    .get(source.id);
  const timestamp = nowIso();
  const groupId = crypto.randomUUID();
  db.prepare("INSERT INTO offer_groups (id, source_id, intent, created_at) VALUES (?, ?, 'offered', ?)").run(
    groupId,
    source.id,
    timestamp
  );
  const offerId = Number(
    db
      .prepare(
        `INSERT INTO offers
          (source_id, owner_user_id, parse_id, duty_id, offer_group_id, sender_key, sender_label,
           intent, status, attribution_status, attribution_evidence_json,
           offered_dates_json, confidence, auto_publish_blocked_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'offered', 'needs_review', 'provisional', '{}', ?, ?, 'manual_promotion_requires_approval', ?, ?)`
      )
      .run(
        source.id,
        source.owner_user_id,
        parse?.id || null,
        duty.id,
        groupId,
        source.sender_key,
        source.sender_label,
        JSON.stringify([
          {
            start: duty.start_date,
            end: duty.end_date,
            precision: duty.date_precision,
            yearInferred: Boolean(duty.year_inferred)
          }
        ]),
        duty.confidence,
        timestamp,
        timestamp
      ).lastInsertRowid
  );
  db.prepare("UPDATE duties SET offer_id = ? WHERE id = ?").run(offerId, duty.id);
  db.prepare("INSERT INTO offer_sources (offer_id, source_id, relation, created_at) VALUES (?, ?, 'original', ?)").run(
    offerId,
    source.id,
    timestamp
  );
  publishEvent("offer_promoted", "offer", offerId, { sourceId: source.id });
  res.json({ ok: true, offerId });
});

app.post("/api/admin/sources/:id/clear-review", requireAdmin, (req, res) => {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(req.params.id));
  if (!source) return res.status(404).json({ error: "source_not_found" });
  if (source.source_kind !== "market") {
    return res.status(403).json({ error: "personal_roster_owner_only" });
  }
  const timestamp = nowIso();
  let withdrawn = 0;
  db.transaction(() => {
    withdrawn = db
      .prepare(
        `UPDATE offers SET status = 'withdrawn', withdrawn_at = ?, updated_at = ?
         WHERE source_id = ? AND status IN ('pending', 'needs_review')`
      )
      .run(timestamp, timestamp, source.id).changes;
    db.prepare("UPDATE sources SET status = 'parsed', updated_at = ? WHERE id = ?").run(
      timestamp,
      source.id
    );
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, meta_json, created_at) VALUES (?, 'source_review_cleared', 'source', ?, ?, ?)"
    ).run(req.user.id, source.id, JSON.stringify({ withdrawn }), timestamp);
  })();
  publishEvent("source_review_cleared", "source", source.id, { withdrawn });
  res.json({ ok: true, withdrawn });
});

app.post("/api/admin/sources/:id/requeue", requireAdmin, (req, res) => {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(req.params.id));
  if (!source) return res.status(404).json({ error: "source_not_found" });
  if (source.source_kind !== "market") return res.status(403).json({ error: "personal_roster_owner_only" });
  if (source.status !== "error") {
    return res.status(409).json({ error: "source_not_retryable" });
  }
  const existingOffers = db
    .prepare("SELECT COUNT(*) AS n FROM offers WHERE source_id = ?")
    .get(source.id).n;
  if (existingOffers) return res.status(409).json({ error: "source_already_has_offers" });
  requeueSource(source.id);
  res.json({ ok: true });
});

app.delete("/api/admin/sources/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const source = db.prepare("SELECT * FROM sources WHERE id = ?").get(Number(req.params.id));
  if (!source) return res.status(404).json({ error: "source_not_found" });
  if (source.source_kind !== "market") return res.status(403).json({ error: "personal_roster_owner_only" });
  const timestamp = nowIso();
  db.transaction(() => {
    db.prepare("UPDATE sources SET archived_at = ?, status = 'deleted', updated_at = ? WHERE id = ?").run(
      timestamp,
      timestamp,
      source.id
    );
    recordUndo(db, {
      action: "delete_source",
      entityType: "source",
      entityId: source.id,
      sourceId: source.id,
      payload: { status: source.status }
    });
  })();
  publishEvent("source_deleted", "source", source.id, {});
  res.json({ ok: true });
});

app.get("/api/admin/settings", requireAdmin, (req, res) => {
  res.json({ settings: getSettings() });
});

app.put("/api/admin/settings", requireAdmin, (req, res, next) => {
  try {
    const settings = updateSettings(req.body || {}, req.user.id);
    publishEvent("settings_updated", "system", null, {});
    res.json({ settings, applied: "immediately" });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/reprocess", requireAdmin, (req, res) => {
  const db = getDb();
  const sources = db
    .prepare(
      `SELECT s.id FROM sources s
       WHERE s.source_kind = 'market'
         AND s.status IN ('parsed', 'needs_review', 'error')
         AND NOT EXISTS (
           SELECT 1 FROM offers o
           WHERE o.source_id = s.id AND o.status IN ('active', 'withdrawn', 'expired')
         )`
    )
    .all();
  const timestamp = nowIso();
  let requeued = 0;
  db.transaction(() => {
    for (const { id } of sources) {
      db.prepare("DELETE FROM offers WHERE source_id = ?").run(id);
      db.prepare("DELETE FROM duties WHERE source_id = ?").run(id);
      db.prepare("DELETE FROM staff_ids WHERE source_id = ?").run(id);
      db.prepare("DELETE FROM parses WHERE source_id = ?").run(id);
      db.prepare("DELETE FROM offer_groups WHERE source_id = ?").run(id);
      db.prepare("DELETE FROM queue_jobs WHERE source_id = ?").run(id);
      db.prepare(
        "UPDATE sources SET status = 'queued', intent = NULL, updated_at = ? WHERE id = ?"
      ).run(timestamp, id);
      db.prepare(
        `INSERT INTO queue_jobs
          (source_id, job_type, state, attempts, max_attempts, available_at, created_at, updated_at)
         VALUES (?, 'parse', 'pending', 0, ?, ?, ?, ?)`
      ).run(id, config.jobMaxAttempts, timestamp, timestamp, timestamp);
      requeued += 1;
    }
  })();
  publishEvent("sources_reprocessed", "system", null, { requeued });
  res.json({ ok: true, requeued });
});

app.get("/api/admin/stats", requireAdmin, (req, res) => {
  const db = getDb();
  const timestamp = nowIso();
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.active, u.created_at, u.last_login_at,
              u.staff_number, u.referral_id,
              tl.chat_id, tl.telegram_username,
              ref.username AS referrer_username, ref.display_name AS referrer_name,
              ref.staff_number AS referrer_staff_number,
              (SELECT COUNT(*) FROM invites i WHERE i.created_by = u.id) AS invited_sent,
              (SELECT COUNT(*) FROM invite_redemptions r JOIN invites i ON i.id = r.invite_id
               WHERE i.created_by = u.id) AS invited_joined,
              (SELECT COUNT(*) FROM personal_rosters pr WHERE pr.user_id = u.id AND pr.status <> 'deleted') AS roster_count,
              (SELECT MAX(pr.created_at) FROM personal_rosters pr WHERE pr.user_id = u.id AND pr.status <> 'deleted') AS last_roster_at,
              (SELECT pr.coverage_start FROM personal_rosters pr
               WHERE pr.user_id = u.id AND pr.status <> 'deleted' ORDER BY pr.created_at DESC LIMIT 1) AS roster_start,
              (SELECT pr.coverage_end FROM personal_rosters pr
               WHERE pr.user_id = u.id AND pr.status <> 'deleted' ORDER BY pr.created_at DESC LIMIT 1) AS roster_end,
              (SELECT COUNT(*) FROM push_subscriptions ps WHERE ps.user_id = u.id) AS push_subscriptions,
              (SELECT MAX(ps.created_at) FROM push_subscriptions ps WHERE ps.user_id = u.id) AS push_subscribed_at,
              (SELECT MAX(ps.last_used_at) FROM push_subscriptions ps WHERE ps.user_id = u.id) AS push_last_used_at,
              (SELECT COUNT(*) FROM webauthn_credentials wc WHERE wc.user_id = u.id) AS passkey_count,
              (SELECT MAX(wc.created_at) FROM webauthn_credentials wc WHERE wc.user_id = u.id) AS passkey_created_at,
              (SELECT MAX(wc.last_used_at) FROM webauthn_credentials wc WHERE wc.user_id = u.id) AS passkey_last_used_at,
              (SELECT COUNT(*) FROM sessions se WHERE se.user_id = u.id AND se.expires_at > ?) AS active_sessions,
              (SELECT MAX(se.last_seen_at) FROM sessions se WHERE se.user_id = u.id) AS last_seen_at,
              (SELECT COUNT(*) FROM notifications n WHERE n.user_id = u.id) AS notification_count,
              (SELECT COUNT(*) FROM notifications n WHERE n.user_id = u.id AND n.read_at IS NULL) AS unread_notifications
       FROM users u
       LEFT JOIN users ref ON ref.id = u.referred_by_user_id
       LEFT JOIN telegram_links tl ON tl.user_id = u.id
       WHERE lower(u.username) NOT IN ('admin', 'crew')
       ORDER BY u.created_at ASC, u.id ASC`
    )
    .all(timestamp)
    .map((row) => {
      const access = getBillingAccess(db, { id: row.id, role: row.role }, { startTrial: false });
      return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      active: Boolean(row.active),
      staffNumber: row.staff_number,
      referralId: row.referral_id,
      telegramConnected: Boolean(row.chat_id),
      telegramUsername: row.telegram_username || null,
      notificationsActive: Number(row.push_subscriptions || 0) > 0,
      pushSubscriptions: Number(row.push_subscriptions || 0),
      pushSubscribedAt: row.push_subscribed_at || null,
      pushLastUsedAt: row.push_last_used_at || null,
      hasPasskeys: Number(row.passkey_count || 0) > 0,
      passkeyCount: Number(row.passkey_count || 0),
      passkeyCreatedAt: row.passkey_created_at || null,
      passkeyLastUsedAt: row.passkey_last_used_at || null,
      activeSessions: Number(row.active_sessions || 0),
      lastSeenAt: row.last_seen_at || null,
      notificationCount: Number(row.notification_count || 0),
      unreadNotifications: Number(row.unread_notifications || 0),
      referrerName: row.referrer_name,
      referrerUsername: row.referrer_username,
      referrerStaffNumber: row.referrer_staff_number,
      subscribedAt: row.created_at,
      lastLoginAt: row.last_login_at,
      invitedSent: row.invited_sent,
      invitedJoined: row.invited_joined,
      rosterCount: row.roster_count,
      hasRoster: row.roster_count > 0,
      lastRosterAt: row.last_roster_at,
      rosterStart: row.roster_start,
      rosterEnd: row.roster_end,
      verified: Boolean(
        /^\d{6}$/.test(row.staff_number || "") &&
          row.referral_id &&
          /^\d{6}$/.test(row.referrer_staff_number || "")
      ),
      billingState: access.state,
      marketLocked: access.marketLocked
      };
    });
  const invites = db.prepare("SELECT * FROM invites").all();
  const inviteCounts = { total: invites.length, active: 0, revoked: 0, exhausted: 0, expired: 0 };
  for (const invite of invites) {
    if (invite.revoked_at) inviteCounts.revoked += 1;
    else if (invite.uses >= invite.max_uses) inviteCounts.exhausted += 1;
    else if (invite.expires_at <= timestamp) inviteCounts.expired += 1;
    else inviteCounts.active += 1;
  }
  const inviteDetails = listInvites(250);
  const inviteOpenedCount = invites.filter((invite) => Number(invite.open_count || 0) > 0).length;
  const inviteOpenTotal = invites.reduce((total, invite) => total + Number(invite.open_count || 0), 0);
  const inviteLast30 = invites.filter(
    (invite) => Date.parse(invite.created_at || "") >= Date.now() - 30 * 86_400_000
  ).length;
  const redemptionRows = db
    .prepare(
      `SELECT ir.invite_id, ir.user_id, ir.created_at, u.last_login_at
       FROM invite_redemptions ir JOIN users u ON u.id = ir.user_id`
    )
    .all();
  const redeemedInviteIds = new Set(redemptionRows.map((row) => row.invite_id));
  const inviteAccountsCreated = redemptionRows.length;
  const inviteAccountsLoggedIn = redemptionRows.filter((row) => row.last_login_at).length;
  const inviteOpenedNotRedeemed = invites.filter(
    (invite) => Number(invite.open_count || 0) > 0 && !redeemedInviteIds.has(invite.id)
  ).length;
  const inviteByCreator = db
    .prepare(
      `SELECT i.created_by AS user_id, u.display_name, u.username, u.staff_number,
              COUNT(*) AS created,
              SUM(CASE WHEN i.open_count > 0 THEN 1 ELSE 0 END) AS opened,
              SUM(CASE WHEN i.uses > 0 THEN 1 ELSE 0 END) AS redeemed,
              SUM(i.open_count) AS opens,
              COALESCE((
                SELECT COUNT(*) FROM invite_redemptions r
                JOIN invites i2 ON i2.id = r.invite_id
                JOIN users ru ON ru.id = r.user_id
                WHERE i2.created_by = i.created_by
              ), 0) AS accounts_created,
              COALESCE((
                SELECT COUNT(*) FROM invite_redemptions r
                JOIN invites i2 ON i2.id = r.invite_id
                JOIN users ru ON ru.id = r.user_id
                WHERE i2.created_by = i.created_by AND ru.last_login_at IS NOT NULL
              ), 0) AS accounts_logged_in
       FROM invites i
       LEFT JOIN users u ON u.id = i.created_by
       GROUP BY i.created_by
       ORDER BY created DESC, accounts_logged_in DESC`
    )
    .all()
    .map((row) => ({
      userId: row.user_id,
      displayName: row.display_name || "Unknown",
      username: row.username || null,
      staffNumber: row.staff_number || null,
      created: Number(row.created || 0),
      opened: Number(row.opened || 0),
      redeemed: Number(row.redeemed || 0),
      opens: Number(row.opens || 0),
      accountsCreated: Number(row.accounts_created || 0),
      accountsLoggedIn: Number(row.accounts_logged_in || 0)
    }));
  const offerStatusCounts = Object.fromEntries(
    db
      .prepare("SELECT status, COUNT(*) AS n FROM offers GROUP BY status")
      .all()
      .map((row) => [row.status, Number(row.n || 0)])
  );
  const recentActivity = db
    .prepare(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.meta_json, a.created_at,
              u.display_name AS actor_name, u.username AS actor_username
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
       ORDER BY a.id DESC LIMIT 30`
    )
    .all();
  const activeSessionsTotal = db
    .prepare("SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?")
    .get(timestamp).n;
  const totalNotifications = db.prepare("SELECT COUNT(*) AS n FROM notifications").get().n;
  const unreadNotificationsTotal = db
    .prepare("SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL")
    .get().n;
  const signupRows = db
    .prepare(
      `SELECT substr(created_at, 1, 7) AS month, COUNT(*) AS count
       FROM users WHERE lower(username) NOT IN ('admin', 'crew')
       GROUP BY month ORDER BY month DESC LIMIT 12`
    )
    .all()
    .reverse();
  const rosterUploads = db
    .prepare(
      `SELECT COUNT(*) AS n FROM personal_rosters pr
       JOIN users u ON u.id = pr.user_id
       WHERE pr.status <> 'deleted' AND lower(u.username) NOT IN ('admin', 'crew')`
    )
    .get().n;
  const activeOffers = db
    .prepare(
      `SELECT COUNT(*) AS n FROM offers o
       JOIN sources s ON s.id = o.source_id
       LEFT JOIN duties d ON d.id = o.duty_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND s.archived_at IS NULL
         AND d.start_date IS NOT NULL AND d.start_date >= ?`
    )
    .get(minimumVisibleDutyDate()).n;
  const reviewOffers = db
    .prepare(
      `SELECT COUNT(*) AS n FROM offers o JOIN sources s ON s.id = o.source_id
       WHERE o.status IN ('pending', 'needs_review') AND s.archived_at IS NULL
         AND (o.intent = 'offered' OR (o.intent = 'unclear' AND o.duty_id IS NOT NULL))`
    )
    .get().n;
  const today = dubaiDateKey();
  const trafficSince = addDaysToDateKey(today, -13);
  const viewsByDay = new Map(
    db
      .prepare(
        "SELECT day, SUM(count) AS views FROM site_page_views WHERE day >= ? GROUP BY day"
      )
      .all(trafficSince)
      .map((row) => [row.day, row.views])
  );
  const visitorsByDay = new Map(
    db
      .prepare("SELECT day, COUNT(*) AS visitors FROM site_visitors WHERE day >= ? GROUP BY day")
      .all(trafficSince)
      .map((row) => [row.day, row.visitors])
  );
  const trafficDays = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const day = addDaysToDateKey(today, -offset);
    trafficDays.push({
      day,
      views: viewsByDay.get(day) || 0,
      visitors: visitorsByDay.get(day) || 0
    });
  }
  const lastWeek = trafficDays.slice(-7);
  const traffic = {
    todayVisitors: visitorsByDay.get(today) || 0,
    todayViews: viewsByDay.get(today) || 0,
    weekViews: lastWeek.reduce((total, day) => total + day.views, 0),
    weekVisitors: lastWeek.reduce((total, day) => total + day.visitors, 0),
    days: trafficDays
  };
  res.json({
    generatedAt: timestamp,
    summary: {
      totalUsers: users.length,
      admins: users.filter((user) => user.role === "admin").length,
      crew: users.filter((user) => user.role === "crew").length,
      activeUsers: users.filter((user) => user.active).length,
      activeTrials: users.filter((user) => user.billingState === "trialing").length,
      expiredTrials: users.filter((user) => user.billingState === "expired").length,
      activeMemberships: users.filter((user) => user.billingState === "active").length,
      verifiedUsers: users.filter((user) => user.verified).length,
      usersWithRoster: users.filter((user) => user.hasRoster).length,
      usersWithoutRoster: users.filter((user) => !user.hasRoster).length,
      subscribedLast30Days: users.filter(
        (user) => new Date(user.subscribedAt).getTime() >= Date.now() - 30 * 86_400_000
      ).length,
      subscribedLast7Days: users.filter(
        (user) => new Date(user.subscribedAt).getTime() >= Date.now() - 7 * 86_400_000
      ).length,
      usersLoggedInLast7Days: users.filter(
        (user) => user.lastLoginAt && Date.parse(user.lastLoginAt) >= Date.now() - 7 * 86_400_000
      ).length,
      usersLoggedInLast30Days: users.filter(
        (user) => user.lastLoginAt && Date.parse(user.lastLoginAt) >= Date.now() - 30 * 86_400_000
      ).length,
      usersNeverLoggedIn: users.filter((user) => !user.lastLoginAt).length,
      usersWithTelegram: users.filter((user) => user.telegramConnected).length,
      usersWithNotifications: users.filter((user) => user.notificationsActive).length,
      pushSubscriptionsTotal: users.reduce((total, user) => total + user.pushSubscriptions, 0),
      usersWithPasskeys: users.filter((user) => user.hasPasskeys).length,
      passkeysTotal: users.reduce((total, user) => total + user.passkeyCount, 0),
      activeSessions: activeSessionsTotal,
      totalNotifications,
      unreadNotifications: unreadNotificationsTotal,
      totalInvites: inviteCounts.total,
      invitesOpened: inviteOpenedCount,
      inviteOpensTotal: inviteOpenTotal,
      invitesLast30Days: inviteLast30,
      invitesOpenedNotRedeemed: inviteOpenedNotRedeemed,
      inviteAccountsCreated,
      inviteAccountsLoggedIn,
      joinedViaInvite: db
        .prepare(
          `SELECT COUNT(*) AS n FROM invite_redemptions r
           JOIN users u ON u.id = r.user_id
           WHERE lower(u.username) NOT IN ('admin', 'crew')`
        )
        .get().n,
      activeInviteCodes: inviteCounts.active,
      revokedInviteCodes: inviteCounts.revoked,
      exhaustedInviteCodes: inviteCounts.exhausted,
      expiredInviteCodes: inviteCounts.expired,
      rosterUploads,
      activeOffers,
      pendingOffers: offerStatusCounts.pending || 0,
      needsReviewOffers: offerStatusCounts.needs_review || 0,
      totalOffers: Object.values(offerStatusCounts).reduce((total, count) => total + count, 0),
      reviewOffers
    },
    traffic,
    signupsByMonth: signupRows,
    inviteStats: {
      total: inviteCounts.total,
      active: inviteCounts.active,
      revoked: inviteCounts.revoked,
      exhausted: inviteCounts.exhausted,
      expired: inviteCounts.expired,
      opened: inviteOpenedCount,
      neverOpened: inviteCounts.total - inviteOpenedCount,
      opensTotal: inviteOpenTotal,
      openedNotRedeemed: inviteOpenedNotRedeemed,
      accountsCreated: inviteAccountsCreated,
      accountsLoggedIn: inviteAccountsLoggedIn,
      createdLast30Days: inviteLast30,
      openRate: inviteCounts.total
        ? Math.round((inviteOpenedCount / inviteCounts.total) * 100)
        : 0,
      redemptionRate: inviteCounts.total
        ? Math.round((inviteAccountsCreated / inviteCounts.total) * 100)
        : 0,
      loginRate: inviteAccountsCreated
        ? Math.round((inviteAccountsLoggedIn / inviteAccountsCreated) * 100)
        : 0
    },
    invites: inviteDetails,
    inviteByCreator,
    recentActivity,
    users
  });
});

app.get("/api/admin/referral-tree", requireAdmin, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.active, u.staff_number,
              u.referral_id, u.referred_by_user_id, u.created_at,
              ref.display_name AS referrer_name, ref.staff_number AS referrer_staff_number,
              inv.referral_id AS invite_referral_id, inv.code_hint AS invite_code_hint,
              inv.label AS invite_label, inviter.display_name AS inviter_name
       FROM users u
       LEFT JOIN users ref ON ref.id = u.referred_by_user_id
       LEFT JOIN invite_redemptions ir ON ir.id = (
         SELECT r.id FROM invite_redemptions r WHERE r.user_id = u.id
         ORDER BY r.created_at ASC, r.id ASC LIMIT 1
       )
       LEFT JOIN invites inv ON inv.id = ir.invite_id
       LEFT JOIN users inviter ON inviter.id = inv.created_by
       ORDER BY u.created_at ASC, u.id ASC`
    )
    .all();
  const nodes = new Map();
  for (const row of rows) {
    nodes.set(row.id, {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      active: Boolean(row.active),
      staffNumber: row.staff_number || null,
      referralId: row.referral_id || null,
      referredByUserId: row.referred_by_user_id || null,
      referrerName: row.referrer_name || null,
      createdAt: row.created_at,
      verified: Boolean(
        /^\d{6}$/.test(row.staff_number || "") &&
          row.referral_id &&
          /^\d{6}$/.test(row.referrer_staff_number || "")
      ),
      invite:
        row.invite_referral_id || row.invite_code_hint
          ? {
              referralId: row.invite_referral_id || null,
              codeHint: row.invite_code_hint || null,
              label: row.invite_label || "",
              inviterName: row.inviter_name || null
            }
          : null,
      children: []
    });
  }
  const wouldCycle = (node) => {
    const seen = new Set([node.id]);
    let current = node.referredByUserId;
    while (current) {
      if (seen.has(current)) return true;
      seen.add(current);
      current = nodes.get(current)?.referredByUserId || null;
    }
    return false;
  };
  const roots = [];
  for (const node of nodes.values()) {
    const parent = node.referredByUserId ? nodes.get(node.referredByUserId) : null;
    if (parent && !wouldCycle(node)) {
      parent.children.push(node);
    } else {
      node.referredByUserId = null;
      roots.push(node);
    }
  }
  const sortTree = (list) => {
    list.sort(
      (a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id - b.id
    );
    for (const node of list) sortTree(node.children);
  };
  sortTree(roots);
  let maxDepth = 0;
  const walk = (list, depth) => {
    for (const node of list) {
      maxDepth = Math.max(maxDepth, depth);
      walk(node.children, depth + 1);
    }
  };
  walk(roots, 1);
  res.json({
    roots,
    currentUserId: req.user.id,
    stats: {
      total: nodes.size,
      roots: roots.length,
      maxDepth,
      verified: [...nodes.values()].filter((node) => node.verified).length,
      inviteLinked: [...nodes.values()].filter((node) => node.invite).length
    }
  });
});

app.get("/api/admin/users", requireAdmin, (req, res) => {
  res.json({ users: listUsers() });
});

app.get("/api/admin/invites", requireAdmin, (req, res) => {
  res.json({ invites: listInvites() });
});

app.post("/api/admin/invites", requireAdmin, (req, res, next) => {
  try {
    const created = createInvite({
      createdBy: req.user.id,
      label: req.body?.label,
      maxUses: req.body?.maxUses,
      expiresInDays: req.body?.expiresInDays,
      staffNumber: req.body?.staffNumber,
      invitedTo: req.body?.invitedTo
    });
    publishEvent("invite_created", "invite", created.invite.id, {});
    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/invites/:id/revoke", requireAdmin, (req, res, next) => {
  try {
    const invite = revokeInvite(Number(req.params.id), req.user.id);
    publishEvent("invite_revoked", "invite", invite.id, {});
    res.json({ invite });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/users/:id/reset-code", requireAdmin, (req, res, next) => {
  try {
    const reset = createPasswordReset({
      userId: Number(req.params.id),
      createdBy: req.user.id
    });
    publishEvent("password_reset_created", "user", Number(req.params.id), {});
    res.status(201).json(reset);
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/users/:id/reset-code/email", requireAdmin, async (req, res, next) => {
  try {
    const db = getDb();
    const userId = Number(req.params.id);
    const user = db
      .prepare("SELECT id, username, staff_number, active FROM users WHERE id = ?")
      .get(userId);
    if (!user) {
      throw Object.assign(new Error("user_not_found"), { code: "user_not_found" });
    }
    if (!user.active) {
      throw Object.assign(new Error("user_inactive"), { code: "user_inactive" });
    }
    const code = String(req.body?.code || "").trim().toUpperCase();
    if (!findValidPasswordResetCode({ userId, resetCode: code })) {
      throw Object.assign(new Error("invalid_reset_code"), { code: "invalid_reset_code" });
    }
    const staffNumber = /^\d{6}$/.test(user.username) ? user.username : null;
    if (!staffNumber) {
      throw Object.assign(new Error("reset_email_unavailable"), {
        code: "reset_email_unavailable"
      });
    }
    const to = `s${staffNumber}@emirates.com`;
    const mail = await sendPasswordResetEmail({ to, code, username: user.username });
    if (!mail.sent) {
      return res.status(502).json({ error: "reset_email_failed", reason: mail.reason || "send_failed" });
    }
    publishEvent("password_reset_emailed", "user", user.id, {});
    res.json({ ok: true, sent: true, to });
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/connection", requireAdmin, async (req, res, next) => {
  try {
    const state = await getWhatsAppAdminState();
    res.json(state);
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/demo/replay", requireAdmin, async (req, res, next) => {
  try {
    const results = await replayDemoEvents(req.user.id);
    publishEvent("demo_replayed", "system", null, {
      inserted: results.filter((row) => row.inserted).length,
      events: results.length
    });
    res.json({ ok: true, results });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/whatsapp/ack", requireAdmin, (req, res) => {
  const authorization = Boolean(req.body?.authorization);
  const memberNotice = Boolean(req.body?.memberNotice);
  if (!authorization || !memberNotice) {
    return res.status(400).json({ error: "authorization_and_member_notice_required" });
  }
  const db = getDb();
  db.prepare(
    `UPDATE wa_state SET authorization_ack = 1, notice_ack = 1, updated_at = ? WHERE id = 1`
  ).run(nowIso());
  publishEvent("whatsapp_acknowledged", "system", null, {});
  res.json({ ok: true });
});

app.post("/api/admin/whatsapp/command", requireAdmin, async (req, res, next) => {
  try {
    if (!config.whatsappEnabled) return res.status(409).json({ error: "whatsapp_connector_disabled" });
    const command = String(req.body?.command || "");
    if (!["start", "stop", "restart", "catchup", "backfill", "refresh-labels"].includes(command)) {
      return res.status(400).json({ error: "invalid_command" });
    }
    const result = await runWhatsAppCommand(command);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/whatsapp/qr", requireAdmin, async (req, res, next) => {
  try {
    if (!config.whatsappEnabled) return res.status(409).json({ error: "whatsapp_connector_disabled" });
    const file = path.join(config.dataDir, "whatsapp-qr.txt");
    if (!fs.existsSync(file)) return res.status(404).json({ error: "no_qr_available" });
    const stats = fs.statSync(file);
    if (Date.now() - stats.mtimeMs > 60_000) return res.status(410).json({ error: "qr_expired" });
    const text = fs.readFileSync(file, "utf8");
    const dataUrl = await QRCode.toDataURL(text, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 320
    });
    res.json({ dataUrl, expiresInSeconds: 60 });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/whatsapp/group", requireAdmin, (req, res) => {
  if (!config.whatsappEnabled) return res.status(409).json({ error: "whatsapp_connector_disabled" });
  const groupId = String(req.body?.groupId || "");
  if (!groupId) return res.status(400).json({ error: "group_id_required" });
  const db = getDb();
  const group = db.prepare("SELECT * FROM wa_groups WHERE wa_group_id = ?").get(groupId);
  if (!group) return res.status(404).json({ error: "group_not_in_eligible_matches" });
  db.transaction(() => {
    db.prepare("UPDATE wa_groups SET authorized = 0").run();
    db.prepare("UPDATE wa_groups SET authorized = 1, confirmed_at = ? WHERE wa_group_id = ?").run(
      nowIso(),
      groupId
    );
    db.prepare(
      "UPDATE wa_state SET selected_group_id = ?, selected_group_name = ?, updated_at = ? WHERE id = 1"
    ).run(group.wa_group_id, group.display_name, nowIso());
  })();
  const timestamp = nowIso();
  getDb().prepare(
    "INSERT INTO wa_commands (command, state, created_at, updated_at) VALUES ('catchup', 'pending', ?, ?)"
  ).run(timestamp, timestamp);
  publishEvent("whatsapp_group_confirmed", "system", null, { groupId });
  res.json({ ok: true });
});

function recordOfferFeedback(db, offer, decision) {
  if (!config.learnFromReviews) return;
  const source = db.prepare("SELECT caption FROM sources WHERE id = ?").get(offer.source_id);
  const parse = db
    .prepare("SELECT layout_type FROM parses WHERE source_id = ? ORDER BY id DESC LIMIT 1")
    .get(offer.source_id);
  const duty = offer.duty_id
    ? db.prepare("SELECT category, route FROM duties WHERE id = ?").get(offer.duty_id)
    : { category: offer.category, route: offer.route };
  const signature = feedbackSignature({
    layout: parse?.layout_type || "unknown",
    duty: duty || {},
    caption: source?.caption || ""
  });
  recordReviewFeedback(db, {
    signature,
    decision,
    sourceId: offer.source_id,
    offerId: offer.id
  });
}

function refreshSourceReviewStatus(db, sourceId) {
  const remaining = db
    .prepare("SELECT COUNT(*) AS n FROM offers WHERE source_id = ? AND status = 'needs_review'")
    .get(sourceId).n;
  const unofferedDuties = db
    .prepare(
      `SELECT COUNT(*) AS n FROM duties d
       WHERE d.source_id = ? AND d.kind = 'offer_duty' AND d.removed = 0
         AND NOT EXISTS (
           SELECT 1 FROM offers o
           WHERE o.duty_id = d.id AND o.status IN ('active', 'pending', 'needs_review')
         )`
    )
    .get(sourceId).n;
  if (!remaining && !unofferedDuties) {
    const source = db.prepare("SELECT status FROM sources WHERE id = ?").get(sourceId);
    if (source && (source.status === "needs_review" || source.status === "error")) {
      db.prepare("UPDATE sources SET status = 'parsed', updated_at = ? WHERE id = ?").run(nowIso(), sourceId);
    }
  }
}

function deleteSourceAndMedia(db, source) {
  db.transaction(() => {
    db.prepare("DELETE FROM sources WHERE id = ?").run(source.id);
  })();
  deleteMediaIfUnreferenced(db, source.media_path);
  deleteMediaIfUnreferenced(db, source.media_preview_path);
  db.prepare(
    "INSERT INTO app_events (event_type, entity_type, entity_id, payload_json, created_at) VALUES ('source_removed', 'source', ?, '{}', ?)"
  ).run(source.id, nowIso());
}

function deleteMediaIfUnreferenced(db, storedPath) {
  if (!storedPath) return;
  const count = db
    .prepare(
      "SELECT COUNT(*) AS n FROM sources WHERE media_path = ? OR media_preview_path = ?"
    )
    .get(storedPath, storedPath).n;
  if (count === 0) deleteMediaFile(storedPath);
}

function rosterDutyArchived(db, duty, userId) {
  if (!duty?.source_id) return false;
  const roster = db
    .prepare("SELECT roster_month FROM personal_rosters WHERE source_id = ? AND user_id = ?")
    .get(duty.source_id, userId);
  return Boolean(roster?.roster_month && roster.roster_month < currentRosterMonth());
}

function rejectArchivedRosterDuty(db, duty, userId, res) {
  if (!rosterDutyArchived(db, duty, userId)) return false;
  res.status(403).json({ error: "past_roster_read_only" });
  return true;
}

function serializeRosterDuty(duty) {
  return {
    id: duty.id,
    category: duty.category,
    dutyCode: duty.duty_code,
    flightNumber: duty.flight_number || null,
    augmenting: Boolean(duty.augmenting),
    safetyPilot: isSafetyPilotDutyCode(duty.duty_code),
    flightType: (() => {
      const evidence = safeJson(duty.evidence_json, {});
      return evidence.flightType || evidence.evidence?.flightType || null;
    })(),
    route: duty.route,
    routeCodes: safeJson(duty.route_codes_json, []),
    startDate: duty.start_date,
    endDate: duty.end_date,
    datePrecision: duty.date_precision,
    yearInferred: Boolean(duty.year_inferred),
    weekday: duty.weekday,
    times: safeJson(duty.times_json, []),
    confidence: duty.confidence,
    uncertain: Boolean(duty.uncertain),
    bbox: safeJson(duty.bbox_json, null),
    evidence: safeJson(duty.evidence_json, {}),
    selected: Boolean(duty.selected),
    dismissed: Boolean(duty.card_dismissed)
  };
}

function safeJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function redactSixDigit(value) {
  if (!value) return value;
  return String(value).replace(/(?<![\p{L}\p{N}_])(\d{6,})(?![\p{L}\p{N}_])/gu, (match) => maskStaffId(match));
}

const publicDir = path.join(config.rootDir, "public");
app.use(
  express.static(publicDir, {
    index: false,
    etag: false,
    lastModified: false,
    maxAge: 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith("version.json")) {
        res.setHeader("Cache-Control", "no-store");
      } else if (filePath.endsWith(".js") || filePath.endsWith(".css")) {
        res.setHeader("Cache-Control", "no-cache");
      }
    }
  })
);
app.get("/", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(publicDir, "index.html"));
});
app.get("/index.html", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(publicDir, "index.html"));
});
app.get("/invite/:code", (req, res) => {
  try {
    markInviteOpened(decodeURIComponent(String(req.params.code || "")));
  } catch {
    // invalid or encoded invite codes still serve the signup page
  }
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(publicDir, "index.html"));
});
app.get("/reset/:code", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(publicDir, "index.html"));
});
// Styled classic admin tools, embedded by the React app in a same-origin iframe.
app.get("/admin-embed", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy", ADMIN_EMBED_CSP);
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.sendFile(path.join(publicDir, "admin.html"));
});

// Classic app, kept as a backup at "/app/". Its assets stay at the root paths.
app.get(["/app", "/app/"], (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(publicDir, "classic.html"));
});
// Old React asset URLs (from the former "/app/" front-end) now live at the root.
app.get("/app/app.js", (req, res) => {
  res.redirect(301, "/app.js");
});
app.get("/app/app.css", (req, res) => {
  res.redirect(301, "/app.css");
});
app.get("/app/*", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(publicDir, "classic.html"));
});
app.use("/api", (req, res) => res.status(404).json({ error: "not_found" }));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof multer.MulterError) {
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res.status(status).json({ error: error.code === "LIMIT_FILE_SIZE" ? "file_too_large" : "upload_error" });
  }
  const code = error.code || error.name || "server_error";
  const known = new Set([
    "empty_file",
    "file_too_large",
    "invalid_file_signature",
    "invalid_image",
    "unsupported_image_format",
    "invalid_image_dimensions",
    "image_pixel_limit",
    "invalid_route",
    "invalid_duty_code",
    "duty_code_must_be_a_string",
    "invalid_start_date",
    "invalid_end_date",
    "date_range_reversed",
    "invalid_category",
    "invalid_times",
    "caption_too_long",
    "staff_id_must_be_exactly_six_digits",
    "invalid_credentials",
    "password_too_short",
    "password_needs_letter_and_number",
    "roster_month_invalid",
    "past_roster_month",
    "past_roster_read_only",
    "reset_email_unavailable",
    "invalid_current_password",
    "authorization_required",
    "connector_disabled",
    "duty_already_has_offer",
    "personal_roster_owner_only",
    "unknown_duty_requires_correction",
    "duty_details_required",
    "source_not_retryable",
    "source_already_has_offers",
    "invalid_invite_code",
    "invite_expired",
    "invite_exhausted",
    "invite_revoked",
    "username_taken",
    "invalid_username",
    "invalid_display_name",
    "password_too_long",
    "invalid_invite_uses",
    "invalid_invite_expiry",
    "invite_not_found",
    "user_not_found",
    "user_inactive",
    "invalid_reset_code",
    "too_many_attempts",
    "missing_credentials",
    "invalid_setting_value",
    "invalid_settings",
    "staff_number_taken",
    "staff_number_required",
    "invalid_staff_number",
    "invite_staff_number_mismatch",
    "biometric_not_registered",
    "biometric_wrong_origin",
    "invalid_push_subscription",
    "push_not_subscribed",
    "credential_not_found",
    "webauthn_origin_not_allowed",
    "webauthn_challenge_expired",
    "webauthn_verification_failed",
    "webauthn_credential_exists",
    "duplicate_account_detected",
    "telegram_not_configured"
  ]);
  log.error("api_error", { code, method: req.method, path: req.path });
  if (known.has(code)) {
    const statusMap = {
      file_too_large: 413,
      authorization_required: 409,
      connector_disabled: 409,
      duty_already_has_offer: 409,
      personal_roster_owner_only: 403,
      unknown_duty_requires_correction: 409,
      duty_details_required: 409,
      source_not_retryable: 409,
      source_already_has_offers: 409,
      invalid_invite_code: 400,
      invite_expired: 410,
      invite_exhausted: 410,
      invite_revoked: 410,
      username_taken: 409,
      invalid_username: 400,
      invalid_display_name: 400,
      invalid_invite_uses: 400,
      invalid_invite_expiry: 400,
      invite_not_found: 404,
      user_not_found: 404,
      user_inactive: 409,
      invalid_reset_code: 400,
      too_many_attempts: 429,
      missing_credentials: 400,
      invalid_setting_value: 400,
      invalid_settings: 400,
      staff_number_taken: 409,
      staff_number_required: 403,
      invalid_staff_number: 400,
      invite_staff_number_mismatch: 409,
      biometric_not_registered: 404,
      biometric_wrong_origin: 409,
      invalid_push_subscription: 400,
      push_not_subscribed: 409,
      credential_not_found: 404,
      webauthn_origin_not_allowed: 400,
      webauthn_challenge_expired: 400,
      webauthn_verification_failed: 400,
      webauthn_credential_exists: 409,
      duplicate_account_detected: 409,
      telegram_not_configured: 503
    };
    return res.status(statusMap[code] || 400).json({ error: code });
  }
  return res.status(500).json({ error: "server_error" });
});

applySettingsFromDb();
const server = app.listen(config.port, () => {
  log.info("server_started", { port: config.port, demoMode: config.demoMode, autoPublish: config.autoPublish });
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
process.on("SIGINT", () => server.close(() => process.exit(0)));

export { app };
