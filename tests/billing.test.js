import test, { after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-billing-test-"));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "test-secret";

const { initializeDatabase, getDb, closeDb, nowIso } = await import("../src/db.js");
const { config } = await import("../src/config.js");
const {
  canReceiveMarketAlerts,
  createCheckoutSession,
  ensureBillingAccount,
  getBillingAccess,
  handlePolarEvent,
  trialEmailAddress,
  verifyPolarSignature
} = await import("../src/billing.js");
const {
  ROSTER_REMINDER_TEXT,
  sendRosterReminderToAll
} = await import("../src/rosterReminders.js");

initializeDatabase();
config.billingEnabled = true;
config.billingTrialDays = 7;
config.billingGraceHours = 24;

after(() => {
  try {
    closeDb();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

function createUser({ role = "crew", staff = "123456", username = null } = {}) {
  const db = getDb();
  const value = username || `u${crypto.randomBytes(4).toString("hex")}`;
  return Number(
    db
      .prepare(
        `INSERT INTO users
          (username, display_name, role, password_hash, active, staff_number, referral_id, created_at)
         VALUES (?, ?, ?, 'x', 1, ?, ?, ?)`
      )
      .run(value, value, role, staff, value, nowIso()).lastInsertRowid
  );
}

function insertSubscription(userId, { status = "active", end, cancel = 0 } = {}) {
  const db = getDb();
  const id = `sub_${crypto.randomBytes(6).toString("hex")}`;
  db.prepare(
    `INSERT INTO billing_subscriptions
      (user_id, polar_subscription_id, polar_customer_id, product_id, status,
       current_period_start, current_period_end, cancel_at_period_end, updated_at)
     VALUES (?, ?, 'cust_test', 'prod_test', ?, ?, ?, ?, ?)`
  ).run(userId, id, status, nowIso(), end, cancel, nowIso());
  db.prepare("UPDATE billing_accounts SET trial_ends_at = NULL WHERE user_id = ?").run(userId);
  return id;
}

test("admins bypass the paywall", () => {
  const userId = createUser({ role: "admin", staff: "200000" });
  const user = getDb().prepare("SELECT * FROM users WHERE id = ?").get(userId);
  const access = getBillingAccess(getDb(), user);
  assert.equal(access.state, "admin");
  assert.equal(access.marketLocked, false);
});

test("a new account starts a trial on first access", () => {
  const userId = createUser({ staff: "200001" });
  const user = getDb().prepare("SELECT * FROM users WHERE id = ?").get(userId);
  const access = getBillingAccess(getDb(), user, { startTrial: true });
  assert.equal(access.state, "trialing");
  assert.equal(access.marketLocked, false);
  assert.ok(access.trialEndsAt);
  const row = getDb().prepare("SELECT * FROM billing_accounts WHERE user_id = ?").get(userId);
  assert.ok(row.trial_started_at);
  assert.ok(row.trial_ends_at);
});

test("an expired trial locks the market and pauses market alerts", () => {
  const userId = createUser({ staff: "200002" });
  ensureBillingAccount(getDb(), userId, { startTrial: true });
  const past = new Date(Date.now() - 3_600_000).toISOString();
  getDb()
    .prepare("UPDATE billing_accounts SET trial_started_at = ?, trial_ends_at = ? WHERE user_id = ?")
    .run(past, past, userId);
  const user = getDb().prepare("SELECT * FROM users WHERE id = ?").get(userId);
  const access = getBillingAccess(getDb(), user);
  assert.equal(access.state, "expired");
  assert.equal(access.marketLocked, true);
  assert.equal(canReceiveMarketAlerts(getDb(), userId), false);
});

test("an active subscription unlocks the market", () => {
  const userId = createUser({ staff: "200003" });
  ensureBillingAccount(getDb(), userId, { startTrial: true });
  insertSubscription(userId, {
    status: "active",
    end: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    cancel: 1
  });
  const user = getDb().prepare("SELECT * FROM users WHERE id = ?").get(userId);
  const access = getBillingAccess(getDb(), user);
  assert.equal(access.state, "active");
  assert.equal(access.marketLocked, false);
  assert.equal(access.subscription.cancelAtPeriodEnd, true);
  assert.equal(canReceiveMarketAlerts(getDb(), userId), true);
});

test("past-due keeps access for the grace window and then locks", () => {
  const userId = createUser({ staff: "200004" });
  ensureBillingAccount(getDb(), userId, { startTrial: true });
  insertSubscription(userId, {
    status: "past_due",
    end: new Date(Date.now() - 60 * 60 * 1000).toISOString()
  });
  const user = getDb().prepare("SELECT * FROM users WHERE id = ?").get(userId);
  const withinGrace = getBillingAccess(getDb(), user);
  assert.equal(withinGrace.state, "past_due");
  assert.equal(withinGrace.marketLocked, false);
  assert.equal(withinGrace.paymentIssue, true);

  getDb()
    .prepare("UPDATE billing_subscriptions SET current_period_end = ? WHERE user_id = ?")
    .run(new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(), userId);
  const afterGrace = getBillingAccess(getDb(), user);
  assert.equal(afterGrace.marketLocked, true);
});

test("complimentary accounts keep access", () => {
  const userId = createUser({ staff: "200005" });
  const db = getDb();
  db.prepare(
    `INSERT INTO billing_accounts (user_id, comped_until, created_at, updated_at)
     VALUES (?, '9999-12-31T23:59:59.999Z', ?, ?)`
  ).run(userId, nowIso(), nowIso());
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  const access = getBillingAccess(db, user);
  assert.equal(access.state, "comped");
  assert.equal(access.marketLocked, false);
});

test("trial email addresses are derived from six-digit staff numbers", () => {
  assert.equal(trialEmailAddress("607781"), "s607781@emirates.com");
  assert.equal(trialEmailAddress("12345"), null);
  assert.equal(trialEmailAddress(""), null);
});

test("Polar Standard Webhooks signatures verify", () => {
  const secret = `whsec_${Buffer.from("polar-test-secret").toString("base64")}`;
  const body = JSON.stringify({ type: "customer.state_changed", data: { external_id: "x" } });
  const id = "msg_1";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const expected = crypto
    .createHmac("sha256", Buffer.from("polar-test-secret"))
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  assert.equal(
    verifyPolarSignature(
      body,
      {
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${expected}`
      },
      secret
    ),
    true
  );
  assert.equal(
    verifyPolarSignature(
      body,
      {
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": "v1,not-the-signature"
      },
      secret
    ),
    false
  );
});

test("legacy Polar signatures verify", () => {
  const secret = "legacy-secret";
  const body = JSON.stringify({ type: "subscription.active", data: {} });
  const signature = crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(
    verifyPolarSignature(body, { "polar-signature": signature }, secret),
    true
  );
  assert.equal(
    verifyPolarSignature(body, { "polar-signature": "00" }, secret),
    false
  );
});


test("checkout sessions carry the account, email, IP, and no Polar trial", async () => {
  const userId = createUser({ staff: "200006" });
  const user = getDb().prepare("SELECT * FROM users WHERE id = ?").get(userId);
  const previous = {
    token: config.polarAccessToken,
    product: config.polarProductId,
    mock: config.billingMock
  };
  config.polarAccessToken = "test-token";
  config.polarProductId = "test-product";
  config.billingMock = false;
  const originalFetch = global.fetch;
  let captured = null;
  global.fetch = async (url, options) => {
    captured = { url, options };
    return new Response(
      JSON.stringify({ id: "co_test", url: "https://polar.test/checkout" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };
  try {
    const result = await createCheckoutSession(getDb(), user, {
      headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
      ip: "127.0.0.1"
    });
    assert.equal(result.url, "https://polar.test/checkout");
    assert.ok(captured.url.endsWith("/v1/checkouts/"));
    const body = JSON.parse(captured.options.body);
    assert.deepEqual(body.products, ["test-product"]);
    assert.equal(body.external_customer_id, `crewsouk:user:${userId}`);
    assert.equal(body.customer_email, "s200006@emirates.com");
    assert.equal(body.customer_ip_address, "203.0.113.7");
    assert.equal(body.allow_trial, false);
    assert.equal(body.metadata.user_id, String(userId));
    assert.equal(body.metadata.app, "crewsouk");
    assert.equal(body.embed_origin, "https://crewsouk.app");
  } finally {
    global.fetch = originalFetch;
    config.polarAccessToken = previous.token;
    config.polarProductId = previous.product;
    config.billingMock = previous.mock;
  }
});


test("membership activation and reactivation create notifications once", () => {
  const userId = createUser({ staff: "200007" });
  const db = getDb();
  const periodStart = nowIso();
  const future = new Date(Date.now() + 20 * 86_400_000).toISOString();
  const sub = {
    id: "sub_notify_test",
    product_id: "prod_test",
    status: "active",
    current_period_start: periodStart,
    current_period_end: future,
    cancel_at_period_end: false,
    metadata: { user_id: String(userId) }
  };
  handlePolarEvent(db, { type: "subscription.active", data: sub }, { eventId: "evt_notify_1" });
  let rows = db
    .prepare("SELECT title FROM notifications WHERE user_id = ? AND kind = 'membership' ORDER BY id")
    .all(userId);
  assert.deepEqual(rows.map((row) => row.title), ["Membership activated"]);

  handlePolarEvent(
    db,
    {
      type: "customer.state_changed",
      data: {
        external_id: `crewsouk:user:${userId}`,
        active_subscriptions: [sub]
      }
    },
    { eventId: "evt_notify_2" }
  );
  rows = db
    .prepare("SELECT title FROM notifications WHERE user_id = ? AND kind = 'membership' ORDER BY id")
    .all(userId);
  assert.equal(rows.length, 1);

  handlePolarEvent(
    db,
    { type: "subscription.canceled", data: { ...sub, cancel_at_period_end: true } },
    { eventId: "evt_notify_3" }
  );
  handlePolarEvent(
    db,
    { type: "subscription.uncanceled", data: { ...sub, cancel_at_period_end: false } },
    { eventId: "evt_notify_4" }
  );
  rows = db
    .prepare("SELECT title FROM notifications WHERE user_id = ? AND kind = 'membership' ORDER BY id")
    .all(userId);
  assert.deepEqual(rows.map((row) => row.title), [
    "Membership activated",
    "Membership reactivated"
  ]);
});

test("a revoked subscription locks the market", () => {
  const userId = createUser({ staff: "200008" });
  ensureBillingAccount(getDb(), userId, { startTrial: true });
  insertSubscription(userId, {
    status: "revoked",
    end: new Date(Date.now() - 86_400_000).toISOString()
  });
  const user = getDb().prepare("SELECT * FROM users WHERE id = ?").get(userId);
  const access = getBillingAccess(getDb(), user);
  assert.equal(access.marketLocked, true);
});


test("roster reminder broadcasts to active users and linked Telegram chats", async () => {
  const db = getDb();
  const first = createUser({ staff: "200009" });
  const second = createUser({ staff: "200010" });
  // Reminders (and notifications in general) are only sent to accounts with
  // active access, so give both users a running trial.
  ensureBillingAccount(db, first, { startTrial: true });
  ensureBillingAccount(db, second, { startTrial: true });
  db.prepare(
    `INSERT OR REPLACE INTO telegram_links
      (user_id, chat_id, telegram_username, linked_at, last_seen_at, alerts_mode)
     VALUES (?, 'chat_roster_test', NULL, ?, ?, 'instant')`
  ).run(first, nowIso(), nowIso());
  const sent = [];
  const result = await sendRosterReminderToAll({
    telegramSender: async (chatId, text, options) => {
      sent.push({ chatId, text, options });
      return { sent: true };
    }
  });
  assert.ok(result.appCount >= 2);
  assert.equal(result.telegramCount, 1);
  const notifications = db
    .prepare(
      "SELECT user_id, title, body, link FROM notifications WHERE kind = 'roster_reminder' AND user_id IN (?, ?) ORDER BY user_id"
    )
    .all(first, second);
  assert.equal(notifications.length, 2);
  for (const row of notifications) {
    assert.equal(row.title, "Upload your new roster");
    assert.equal(row.body, ROSTER_REMINDER_TEXT);
    assert.equal(row.link, "/#roster");
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chatId, "chat_roster_test");
  assert.equal(sent[0].text, ROSTER_REMINDER_TEXT);
  const button = sent[0].options.replyMarkup.inline_keyboard[0][0];
  assert.equal(button.text, "Open My roster");
  assert.ok(button.url.endsWith("#roster"));
});
