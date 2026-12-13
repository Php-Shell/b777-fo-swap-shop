import crypto from "node:crypto";
import { isIP } from "node:net";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { createNotification } from "./notifications.js";
import { localPrice, toMinorUnits } from "./pricing.js";

const DAY_MS = 86_400_000;
const PRODUCT_EXTERNAL_PREFIX = "crewsouk:user:";

function addDaysIso(date, days) {
  return new Date(date.getTime() + days * DAY_MS).toISOString();
}

function addHoursIso(date, hours) {
  return new Date(date.getTime() + hours * 3_600_000).toISOString();
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function externalCustomerId(user) {
  return `${PRODUCT_EXTERNAL_PREFIX}${Number(user.id)}`;
}

export function userIdFromExternalId(value) {
  const text = String(value || "");
  const match = text.match(/^crewsouk:user:(\d+)$/);
  if (match) return Number(match[1]);
  if (/^\d+$/.test(text)) return Number(text);
  return null;
}

export function trialEmailAddress(staffNumber) {
  const normalized = String(staffNumber || "").trim();
  if (!/^\d{6}$/.test(normalized)) return null;
  return `s${normalized}@emirates.com`;
}

export function billingConfigured() {
  return Boolean(
    config.polarAccessToken && (config.polarProductIdMonthly || config.polarProductId)
  );
}

export function polarProductForInterval(interval) {
  if (interval === "year") return config.polarProductIdYearly;
  return config.polarProductIdMonthly || config.polarProductId;
}

function polarHeaders() {
  return {
    Authorization: `Bearer ${config.polarAccessToken}`,
    "Content-Type": "application/json",
    "Polar-Version": "2026-10"
  };
}

async function polarRequest(path, options = {}) {
  if (!billingConfigured()) {
    throw Object.assign(new Error("billing_not_configured"), { code: "billing_not_configured" });
  }
  const response = await fetch(`${config.polarApiBase}${path}`, {
    ...options,
    headers: {
      ...polarHeaders(),
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail =
      data?.detail ||
      data?.error ||
      data?.message ||
      `Polar request failed (${response.status})`;
    const error = new Error(typeof detail === "string" ? detail : "polar_request_failed");
    error.code = "polar_request_failed";
    error.status = response.status;
    throw error;
  }
  return data;
}

export function ensureBillingAccount(db, userId, { startTrial = false } = {}) {
  const timestamp = nowIso();
  let row = db.prepare("SELECT * FROM billing_accounts WHERE user_id = ?").get(userId);
  if (!row) {
    const trialEnds = startTrial && config.billingEnabled
      ? addDaysIso(new Date(), config.billingTrialDays)
      : null;
    db.prepare(
      `INSERT INTO billing_accounts
        (user_id, trial_started_at, trial_ends_at, comped_until, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?)`
    ).run(
      userId,
      trialEnds ? timestamp : null,
      trialEnds,
      timestamp,
      timestamp
    );
    row = db.prepare("SELECT * FROM billing_accounts WHERE user_id = ?").get(userId);
  } else if (
    startTrial &&
    config.billingEnabled &&
    !row.trial_started_at &&
    !row.comped_until
  ) {
    const trialEnds = addDaysIso(new Date(), config.billingTrialDays);
    db.prepare(
      `UPDATE billing_accounts
       SET trial_started_at = ?, trial_ends_at = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(timestamp, trialEnds, timestamp, userId);
    row = db.prepare("SELECT * FROM billing_accounts WHERE user_id = ?").get(userId);
  }
  return row;
}

function latestSubscription(db, userId) {
  return db
    .prepare(
      `SELECT * FROM billing_subscriptions
       WHERE user_id = ?
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`
    )
    .get(userId);
}

export function getBillingAccess(db, user, { startTrial = false, now = new Date() } = {}) {
  if (!user) {
    return {
      enabled: config.billingEnabled,
      configured: billingConfigured(),
      state: "anonymous",
      marketLocked: true,
      subscription: null
    };
  }
  if (user.role === "admin") {
    return {
      enabled: config.billingEnabled,
      configured: billingConfigured(),
      state: "admin",
      marketLocked: false,
      memberSince: user.created_at || null,
      activeUntil: null,
      subscription: null
    };
  }
  if (!config.billingEnabled) {
    return {
      enabled: false,
      configured: billingConfigured(),
      state: "disabled",
      marketLocked: false,
      subscription: null
    };
  }

  const account = ensureBillingAccount(db, user.id, { startTrial });
  const subscription = latestSubscription(db, user.id);
  const compedUntil = parseDate(account?.comped_until);
  const trialEnds = parseDate(account?.trial_ends_at);
  const periodEnd = parseDate(subscription?.current_period_end);
  const graceUntil =
    subscription?.status === "past_due"
      ? addHoursIso(periodEnd || now, config.billingGraceHours)
      : null;

  const base = {
    enabled: true,
    configured: billingConfigured(),
    trialStartedAt: account?.trial_started_at || null,
    trialEndsAt: account?.trial_ends_at || null,
    compedUntil: account?.comped_until || null,
    memberSince:
      subscription?.started_at ||
      subscription?.current_period_start ||
      account?.created_at ||
      null,
    activeUntil: subscription?.current_period_end || account?.comped_until || null,
    graceUntil,
    prices: {
      eur: config.billingPriceEurCents / 100,
      aed: config.billingPriceMonthlyAedCents / 100,
      monthlyAed: config.billingPriceMonthlyAedCents / 100,
      yearlyAed: config.billingPriceYearlyAedCents / 100
    },
    intervals: {
      month: { configured: Boolean(config.polarProductIdMonthly) },
      year: { configured: Boolean(config.polarProductIdYearly) }
    },
    trialDays: config.billingTrialDays,
    subscription: subscription
      ? {
          status: subscription.status,
          productId: subscription.product_id,
          currentPeriodStart: subscription.current_period_start,
          currentPeriodEnd: subscription.current_period_end,
          cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end)
        }
      : null
  };

  if (compedUntil && compedUntil > now) {
    return { ...base, state: "comped", marketLocked: false, daysLeft: null };
  }

  if (subscription) {
    const status = String(subscription.status || "");
    const hasPeriod = Boolean(periodEnd);
    const periodActive = !hasPeriod || periodEnd > now;
    if ((status === "active" || status === "trialing") && periodActive) {
      return {
        ...base,
        state: status === "trialing" ? "trialing_subscription" : "active",
        marketLocked: false
      };
    }
    if (status === "past_due" && graceUntil && new Date(graceUntil) > now) {
      return {
        ...base,
        state: "past_due",
        marketLocked: false,
        paymentIssue: true
      };
    }
  }

  if (trialEnds && trialEnds > now) {
    const msLeft = trialEnds.getTime() - now.getTime();
    const hoursLeft = Math.max(0, Math.ceil(msLeft / 3_600_000));
    const daysLeft = Math.max(0, Math.ceil(msLeft / DAY_MS));
    return {
      ...base,
      state: "trialing",
      marketLocked: false,
      trialEndsAt: trialEnds.toISOString(),
      trialDaysLeft: daysLeft,
      trialHoursLeft: hoursLeft
    };
  }

  return {
    ...base,
    state: "expired",
    marketLocked: true,
    trialEndsAt: account?.trial_ends_at || null
  };
}

export function canReceiveMarketAlerts(db, userId) {
  const user = db
    .prepare("SELECT id, role, staff_number FROM users WHERE id = ? AND active = 1")
    .get(userId);
  if (!user) return false;
  const access = getBillingAccess(db, user, { startTrial: false });
  return !access.marketLocked;
}

function userForBilling(db, userId) {
  return db
    .prepare("SELECT id, username, display_name, role, staff_number FROM users WHERE id = ?")
    .get(userId);
}

export async function createCheckoutSession(db, user, req, { interval = "month" } = {}) {
  if (!config.billingEnabled) {
    throw Object.assign(new Error("billing_disabled"), { code: "billing_disabled" });
  }
  if (config.billingMock) {
    return { mock: true };
  }
  if (!billingConfigured()) {
    throw Object.assign(new Error("billing_not_configured"), { code: "billing_not_configured" });
  }
  ensureBillingAccount(db, user.id, { startTrial: true });
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const edgeClient = String(req.headers["x-crewsouk-client-ip"] || "").trim();
  const customerIp =
    (isIP(edgeClient) ? edgeClient : null) ||
    (isIP(forwarded) ? forwarded : null) ||
    (isIP(req.ip || "") ? req.ip : null);
  const email = trialEmailAddress(user.staff_number);
  const appUrl = new URL(config.appPublicUrl);
  const billingInterval = interval === "year" ? "year" : "month";
  const productId = polarProductForInterval(billingInterval);
  if (!productId) {
    throw Object.assign(new Error("yearly_not_configured"), { code: "yearly_not_configured" });
  }
  const pricing = await localPrice(req, billingInterval);
  const currency = pricing.currency.toLowerCase();
  const body = {
    products: [productId],
    external_customer_id: externalCustomerId(user),
    allow_trial: false,
    metadata: {
      app: "crewsouk",
      plan: "membership",
      interval: billingInterval,
      user_id: String(user.id),
      username: user.username || "",
      staff_number: user.staff_number || ""
    },
    customer_metadata: {
      app: "crewsouk",
      user_id: String(user.id)
    }
  };
  body.currency = currency;
  body.prices = {
    [productId]: [
      {
        amount_type: "fixed",
        price_amount: toMinorUnits(pricing.amount, pricing.currency),
        price_currency: currency
      }
    ]
  };
  if (email) body.customer_email = email;
  if (customerIp) body.customer_ip_address = customerIp;
  body.embed_origin = appUrl.origin;
  body.success_url = `${config.appPublicUrl.replace(/\/$/, "")}/?checkout=success#membership`;
  let session;
  try {
    session = await polarRequest("/checkouts/", {
      method: "POST",
      body: JSON.stringify(body)
    });
  } catch (error) {
    // Ad-hoc local-currency prices are the preferred path. If Polar rejects the
    // price (for example a currency it cannot charge yet), fall back to the
    // product's own prices rather than blocking the checkout entirely.
    if (body.prices) {
      const fallback = { ...body };
      delete fallback.prices;
      try {
        session = await polarRequest("/checkouts/", {
          method: "POST",
          body: JSON.stringify(fallback)
        });
      } catch (fallbackError) {
        delete fallback.currency;
        session = await polarRequest("/checkouts/", {
          method: "POST",
          body: JSON.stringify(fallback)
        });
      }
    } else if (body.currency) {
      const fallback = { ...body };
      delete fallback.currency;
      session = await polarRequest("/checkouts/", {
        method: "POST",
        body: JSON.stringify(fallback)
      });
    } else {
      throw error;
    }
  }
  if (!session?.url) {
    throw Object.assign(new Error("checkout_creation_failed"), {
      code: "checkout_creation_failed"
    });
  }
  return {
    url: session.url,
    id: session.id,
    currency: session.currency || null,
    amount: session.amount ?? null,
    interval: billingInterval
  };
}

function subscriptionPayload(subscription) {
  return {
    polarSubscriptionId: subscription.id,
    polarCustomerId: subscription.customer_id || subscription.customer?.id || null,
    productId: subscription.product_id,
    priceId: subscription.price_id || null,
    status: subscription.status || "active",
    currentPeriodStart: subscription.current_period_start || null,
    currentPeriodEnd: subscription.current_period_end || null,
    cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
    startedAt: subscription.started_at || null,
    endedAt: subscription.ended_at || null,
    raw: subscription
  };
}

function billingDateLabel(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "your next billing date";
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function notifyMembership(db, userId, payload, { reactivated = false } = {}) {
  if (!config.billingEnabled || !userId) return;
  const periodStart = payload.currentPeriodStart || payload.startedAt || payload.currentPeriodEnd || "start";
  const dedupeKey = reactivated
    ? `membership-reactivated:${payload.polarSubscriptionId}:${periodStart}`
    : `membership-activated:${payload.polarSubscriptionId}:${periodStart}`;
  const until = billingDateLabel(payload.currentPeriodEnd);
  createNotification(db, {
    userId,
    kind: "membership",
    title: reactivated ? "Membership reactivated" : "Membership activated",
    body: reactivated
      ? `Welcome back. The Market is unlocked. Access until ${until}.`
      : `Your CrewSouk membership is active. The Market is unlocked. Access until ${until}.`,
    link: "/#market",
    dedupeKey,
    mirror: false,
    push: true
  });
}

function upsertSubscription(db, userId, subscription, { eventType = null } = {}) {
  if (!subscription?.id) return null;
  const previous = db
    .prepare("SELECT * FROM billing_subscriptions WHERE polar_subscription_id = ?")
    .get(subscription.id);
  const payload = subscriptionPayload(subscription);
  const timestamp = nowIso();
  db.prepare(
    `INSERT INTO billing_subscriptions
      (user_id, polar_subscription_id, polar_customer_id, product_id, price_id, status,
       current_period_start, current_period_end, cancel_at_period_end, started_at, ended_at,
       updated_at, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(polar_subscription_id) DO UPDATE SET
       user_id = excluded.user_id,
       polar_customer_id = excluded.polar_customer_id,
       product_id = excluded.product_id,
       price_id = excluded.price_id,
       status = excluded.status,
       current_period_start = excluded.current_period_start,
       current_period_end = excluded.current_period_end,
       cancel_at_period_end = excluded.cancel_at_period_end,
       started_at = excluded.started_at,
       ended_at = excluded.ended_at,
       updated_at = excluded.updated_at,
       raw_json = excluded.raw_json`
  ).run(
    userId,
    payload.polarSubscriptionId,
    payload.polarCustomerId,
    payload.productId,
    payload.priceId,
    payload.status,
    payload.currentPeriodStart,
    payload.currentPeriodEnd,
    payload.cancelAtPeriodEnd ? 1 : 0,
    payload.startedAt,
    payload.endedAt,
    timestamp,
    JSON.stringify(payload.raw)
  );
  if (payload.polarCustomerId) {
    db.prepare(
      "UPDATE billing_accounts SET polar_customer_id = ?, updated_at = ? WHERE user_id = ?"
    ).run(payload.polarCustomerId, timestamp, userId);
  }
  // A subscription consumes the trial. If it later lapses, the user should not
  // fall back to trial access.
  db.prepare(
    "UPDATE billing_accounts SET trial_ends_at = NULL, updated_at = ? WHERE user_id = ? AND trial_ends_at IS NOT NULL"
  ).run(timestamp, userId);

  const end = payload.currentPeriodEnd ? new Date(payload.currentPeriodEnd) : null;
  const isActive =
    ["active", "trialing"].includes(String(payload.status || "")) &&
    (!end || end > new Date());
  const previousActive =
    previous && ["active", "trialing"].includes(String(previous.status || ""));
  const previousCanceled = Boolean(previous && Number(previous.cancel_at_period_end) === 1);
  const reactivated =
    isActive &&
    Boolean(previous) &&
    (!previousActive ||
      (previousCanceled && !payload.cancelAtPeriodEnd) ||
      ["paused", "past_due", "revoked", "canceled"].includes(String(previous.status || "")) ||
      eventType === "subscription.resumed" ||
      eventType === "subscription.uncanceled");
  if (isActive && (!previous || reactivated)) {
    notifyMembership(db, userId, payload, { reactivated: Boolean(reactivated) });
  }
  return payload;
}

function subscriptionUser(db, subscription, eventData) {
  const metadata = subscription?.metadata || eventData?.metadata || {};
  if (metadata.user_id) return Number(metadata.user_id);
  const external =
    subscription?.customer?.external_id ||
    eventData?.customer?.external_id ||
    eventData?.external_id ||
    null;
  const fromExternal = userIdFromExternalId(external);
  if (fromExternal) return fromExternal;
  if (metadata.external_customer_id) {
    const fromMeta = userIdFromExternalId(metadata.external_customer_id);
    if (fromMeta) return fromMeta;
  }
  const customerId = subscription?.customer_id || eventData?.customer_id || null;
  if (customerId) {
    const row = db
      .prepare("SELECT user_id FROM billing_accounts WHERE polar_customer_id = ? LIMIT 1")
      .get(customerId);
    if (row?.user_id) return row.user_id;
  }
  return null;
}

function revokeMissingSubscriptions(db, userId, activeIds) {
  const timestamp = nowIso();
  const rows = db
    .prepare(
      `SELECT polar_subscription_id FROM billing_subscriptions
       WHERE user_id = ? AND status IN ('active', 'trialing', 'past_due', 'paused')`
    )
    .all(userId);
  for (const row of rows) {
    if (activeIds.has(row.polar_subscription_id)) continue;
    db.prepare(
      `UPDATE billing_subscriptions
       SET status = 'revoked', ended_at = COALESCE(ended_at, ?), updated_at = ?
       WHERE polar_subscription_id = ?`
    ).run(timestamp, timestamp, row.polar_subscription_id);
  }
}

export async function refreshFromPolar(db, user) {
  if (!billingConfigured()) {
    throw Object.assign(new Error("billing_not_configured"), { code: "billing_not_configured" });
  }
  ensureBillingAccount(db, user.id, { startTrial: false });
  let state;
  try {
    state = await polarRequest(
      `/customers/external/${encodeURIComponent(externalCustomerId(user))}/state`
    );
  } catch (error) {
    if (error.status === 404) {
      return getBillingAccess(db, user, { startTrial: false });
    }
    throw error;
  }
  const active = Array.isArray(state?.active_subscriptions)
    ? state.active_subscriptions
    : [];
  const matching = active.filter(
    (subscription) => !config.polarProductId || subscription.product_id === config.polarProductId
  );
  const activeIds = new Set();
  for (const subscription of matching) {
    const payload = upsertSubscription(db, user.id, subscription, { eventType: "refresh" });
    if (payload?.polarSubscriptionId) activeIds.add(payload.polarSubscriptionId);
  }
  if (state?.id) {
    db.prepare(
      "UPDATE billing_accounts SET polar_customer_id = ?, updated_at = ? WHERE user_id = ?"
    ).run(state.id, nowIso(), user.id);
  }
  if (!matching.length) {
    revokeMissingSubscriptions(db, user.id, activeIds);
  }
  return getBillingAccess(db, user, { startTrial: false });
}

export async function createPortalSession(db, user, { returnUrl } = {}) {
  if (!billingConfigured()) {
    throw Object.assign(new Error("billing_not_configured"), { code: "billing_not_configured" });
  }
  ensureBillingAccount(db, user.id, { startTrial: false });
  const session = await polarRequest("/customer-sessions/", {
    method: "POST",
    body: JSON.stringify({
      external_customer_id: externalCustomerId(user),
      return_url:
        returnUrl || `${config.appPublicUrl.replace(/\/$/, "")}/#membership`
    })
  });
  if (!session?.customer_portal_url) {
    throw Object.assign(new Error("portal_creation_failed"), {
      code: "portal_creation_failed"
    });
  }
  return { url: session.customer_portal_url };
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function verifyPolarSignature(rawBody, headers, secret = config.polarWebhookSecret) {
  if (!secret) return false;
  const body = String(rawBody || "");
  const standardId = headers["webhook-id"];
  const standardTimestamp = headers["webhook-timestamp"];
  const standardSignature = headers["webhook-signature"];
  if (standardId && standardTimestamp && standardSignature) {
    try {
      const payload = `${standardId}.${standardTimestamp}.${body}`;
      const key = Buffer.from(String(secret).replace(/^whsec_/, ""), "base64");
      const expected = crypto.createHmac("sha256", key).update(payload).digest("base64");
      return String(standardSignature)
        .split(" ")
        .some((part) => {
          const [version, signature] = part.split(",");
          return version === "v1" && safeEqual(signature, expected);
        });
    } catch {
      return false;
    }
  }
  const legacy = headers["polar-signature"];
  if (legacy) {
    const expected = crypto
      .createHmac("sha256", String(secret))
      .update(body)
      .digest("hex");
    return safeEqual(legacy, expected);
  }
  return false;
}

function storeBillingEvent(db, eventId, eventType, payload) {
  if (!eventId) return true;
  const result = db
    .prepare(
      "INSERT OR IGNORE INTO billing_events (polar_event_id, event_type, received_at, payload_json) VALUES (?, ?, ?, ?)"
    )
    .run(eventId, eventType, nowIso(), JSON.stringify(payload));
  return result.changes === 1;
}

export function handlePolarEvent(db, event, { eventId = null } = {}) {
  if (!event?.type) return { ok: true, ignored: true };
  if (eventId && !storeBillingEvent(db, eventId, event.type, event)) {
    return { ok: true, duplicate: true };
  }
  const data = event.data || {};
  const type = String(event.type);

  if (type === "customer.state_changed") {
    const userId =
      userIdFromExternalId(data.external_id) ||
      userIdFromExternalId(data.metadata?.user_id) ||
      userIdFromExternalId(data.metadata?.external_customer_id);
    if (!userId) return { ok: true, ignored: true };
    const active = Array.isArray(data.active_subscriptions) ? data.active_subscriptions : [];
    const matching = active.filter(
      (subscription) => !config.polarProductId || subscription.product_id === config.polarProductId
    );
    const activeIds = new Set();
    for (const subscription of matching) {
      const payload = upsertSubscription(db, userId, subscription, { eventType: "customer.state_changed" });
      if (payload?.polarSubscriptionId) activeIds.add(payload.polarSubscriptionId);
    }
    if (data.id) {
      db.prepare(
        "UPDATE billing_accounts SET polar_customer_id = ?, updated_at = ? WHERE user_id = ?"
      ).run(data.id, nowIso(), userId);
    }
    if (!matching.length) revokeMissingSubscriptions(db, userId, activeIds);
    return { ok: true, userId };
  }

  const subscription = data.subscription || (type.startsWith("subscription.") ? data : null);
  if (subscription && type.startsWith("subscription.")) {
    const userId = subscriptionUser(db, subscription, data);
    if (!userId) return { ok: true, ignored: true };
    const next = { ...subscription };
    if (type === "subscription.canceled") {
      next.status = "active";
      next.cancel_at_period_end = true;
    }
    if (type === "subscription.uncanceled") {
      next.status = "active";
      next.cancel_at_period_end = false;
    }
    if (type === "subscription.revoked") {
      next.status = "revoked";
      next.ended_at = subscription.ended_at || nowIso();
    }
    if (type === "subscription.paused") next.status = "paused";
    if (type === "subscription.resumed") next.status = "active";
    upsertSubscription(db, userId, next, { eventType: type });
    return { ok: true, userId };
  }

  if (type === "order.paid") {
    const subscriptionId = data.subscription_id;
    if (subscriptionId) {
      const userId = subscriptionUser(db, null, data);
      if (userId) {
        db.prepare(
          `UPDATE billing_subscriptions SET status = 'active', updated_at = ?
           WHERE polar_subscription_id = ?`
        ).run(nowIso(), subscriptionId);
      }
    }
    return { ok: true };
  }

  return { ok: true, ignored: true };
}

export async function handlePolarWebhook(req) {
  const rawBody = req.rawBody ? req.rawBody.toString("utf8") : "";
  if (!config.polarWebhookSecret) {
    return { status: 500, body: { error: "webhook_not_configured" } };
  }
  if (!verifyPolarSignature(rawBody, req.headers)) {
    return { status: 403, body: { error: "invalid_signature" } };
  }
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { error: "invalid_json" } };
  }
  const eventId =
    req.headers["webhook-id"] ||
    event.id ||
    crypto.createHash("sha256").update(rawBody).digest("hex");
  try {
    const result = handlePolarEvent(getDb(), event, { eventId });
    if (result.userId) {
      log.info("polar_webhook_applied", { type: event.type, userId: result.userId });
    }
    return { status: 202, body: { received: true } };
  } catch (error) {
    log.warn("polar_webhook_failed", {
      type: event.type,
      code: error.code || error.name
    });
    return { status: 500, body: { error: "webhook_failed" } };
  }
}

export function mockActivate(db, user) {
  if (!config.billingMock) {
    throw Object.assign(new Error("billing_mock_disabled"), { code: "billing_mock_disabled" });
  }
  ensureBillingAccount(db, user.id, { startTrial: false });
  const timestamp = nowIso();
  const subscriptionId = `mock_${user.id}`;
  upsertSubscription(db, user.id, {
    id: subscriptionId,
    customer_id: `mock_customer_${user.id}`,
    product_id: config.polarProductId || "mock_product",
    price_id: "mock_price",
    status: "active",
    current_period_start: timestamp,
    current_period_end: addDaysIso(new Date(), 30),
    cancel_at_period_end: false,
    started_at: timestamp,
    ended_at: null,
    metadata: { app: "crewsouk", user_id: String(user.id) }
  }, { eventType: "mock" });
  return getBillingAccess(db, user, { startTrial: false });
}

export function markTrialNotified(db, userId) {
  const timestamp = nowIso();
  db.prepare(
    "UPDATE billing_accounts SET trial_notified_at = ?, updated_at = ? WHERE user_id = ?"
  ).run(timestamp, timestamp, userId);
}

export function markTrialEmailAttempted(db, userId) {
  const timestamp = nowIso();
  db.prepare(
    "UPDATE billing_accounts SET trial_email_attempted_at = ?, updated_at = ? WHERE user_id = ?"
  ).run(timestamp, timestamp, userId);
}

export function markTrialEmailSent(db, userId) {
  const timestamp = nowIso();
  db.prepare(
    "UPDATE billing_accounts SET trial_email_sent_at = ?, updated_at = ? WHERE user_id = ?"
  ).run(timestamp, timestamp, userId);
}

export function userForTrialEmail(db, userId) {
  return userForBilling(db, userId);
}
