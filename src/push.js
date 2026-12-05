import webpush from "web-push";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";

const VAPID_KEY = "vapid_keys";
let cachedKeys = null;
let detailsConfigured = false;

function readStoredKeys(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(VAPID_KEY);
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value);
    if (parsed?.publicKey && parsed?.privateKey) {
      return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
    }
  } catch {
    return null;
  }
  return null;
}

export function ensureVapid(db = getDb()) {
  if (cachedKeys) return cachedKeys;
  const envPublic = String(config.vapidPublicKey || "").trim();
  const envPrivate = String(config.vapidPrivateKey || "").trim();
  if (envPublic && envPrivate) {
    cachedKeys = { publicKey: envPublic, privateKey: envPrivate, subject: config.vapidSubject };
    return cachedKeys;
  }
  let keys = readStoredKeys(db);
  if (!keys) {
    const generated = webpush.generateVAPIDKeys();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(
      VAPID_KEY,
      JSON.stringify(generated),
      nowIso()
    );
    keys = readStoredKeys(db);
  }
  if (!keys) return null;
  cachedKeys = { ...keys, subject: config.vapidSubject };
  return cachedKeys;
}

function configureWebPush(keys) {
  if (detailsConfigured) return;
  webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  detailsConfigured = true;
}

export function savePushSubscription(db, userId, subscription, userAgent = "") {
  const endpoint = String(subscription?.endpoint || "").trim();
  const p256dh = String(subscription?.keys?.p256dh || "").trim();
  const auth = String(subscription?.keys?.auth || "").trim();
  if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) return null;
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent`
  ).run(
    userId,
    endpoint,
    p256dh,
    auth,
    String(userAgent || "").slice(0, 300),
    nowIso()
  );
  return db.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?").get(endpoint);
}

export function removePushSubscription(db, userId, endpoint) {
  return db
    .prepare("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?")
    .run(userId, String(endpoint || "").trim()).changes;
}

export function countPushSubscriptions(db, userId) {
  return db
    .prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?")
    .get(userId).n;
}

export async function sendPushToUser(
  db,
  userId,
  { title, body = "", link = "/#market", kind = "info", tag = "", urgency = "normal" } = {}
) {
  const subscriptions = db
    .prepare("SELECT * FROM push_subscriptions WHERE user_id = ?")
    .all(userId);
  if (!subscriptions.length) return 0;
  const keys = ensureVapid(db);
  if (!keys?.publicKey || !keys?.privateKey) return 0;
  configureWebPush(keys);
  const payload = JSON.stringify({
    title: String(title || "CrewSouk"),
    body: String(body || "").slice(0, 240),
    link: link || "/#market",
    kind,
    tag: tag || `crewsouk-${kind}`
  });
  let sent = 0;
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth }
        },
        payload,
        { TTL: 12 * 60 * 60, urgency }
      );
      db.prepare("UPDATE push_subscriptions SET last_used_at = ? WHERE id = ?").run(
        nowIso(),
        subscription.id
      );
      sent += 1;
    } catch (error) {
      const status = Number(error?.statusCode || 0);
      if (status === 404 || status === 410) {
        db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(subscription.id);
      } else {
        log.warn("push_send_failed", {
          userId,
          status: status || null,
          code: error?.code || error?.name
        });
      }
    }
  }
  return sent;
}
