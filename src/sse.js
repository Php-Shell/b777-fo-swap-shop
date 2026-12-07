import { getDb, nowIso } from "./db.js";
import { getBillingAccess } from "./billing.js";

const clients = new Set();
let lastEventId = 0;
let timer = null;

const PUBLIC_EVENT_TYPES = new Set([
  "offer_approved",
  "offer_updated",
  "offer_merged",
  "offer_repost_merged",
  "offer_promoted",
  "offer_staff_id_corrected",
  "offer_active",
  "offer_withdrawn",
  "offer_expired",
  "late_staff_id_attached",
  "outdated_offers_expired"
]);

export function isPublicEvent(data) {
  if (!data?.type) return false;
  if (PUBLIC_EVENT_TYPES.has(data.type)) return true;
  if (data.type === "offer_created" && data.payload?.status === "active") return true;
  return false;
}

function visibleTo(client, data) {
  if (data.type === "notification") {
    return (
      data.entityType === "user" &&
      client.userId !== undefined &&
      client.userId !== null &&
      Number(client.userId) === Number(data.entityId)
    );
  }
  if (client.role === "admin") return true;
  if (client.marketLocked) return false;
  return isPublicEvent(data);
}

function send(client, event, data, id) {
  if (id) client.res.write(`id: ${id}\n`);
  client.res.write(`event: ${event}\n`);
  client.res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function poll() {
  const db = getDb();
  const rows = db
    .prepare("SELECT id, event_type, entity_type, entity_id, payload_json, created_at FROM app_events WHERE id > ? ORDER BY id ASC LIMIT 100")
    .all(lastEventId);
  if (!rows.length) {
    for (const client of clients) client.res.write(": keepalive\n\n");
    return;
  }
  for (const row of rows) {
    lastEventId = Math.max(lastEventId, row.id);
    let payload = {};
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = {};
    }
    const data = {
      id: row.id,
      type: row.event_type,
      entityType: row.entity_type,
      entityId: row.entity_id,
      createdAt: row.created_at,
      payload
    };
    for (const client of clients) {
      if (!visibleTo(client, data)) continue;
      try {
        send(client, "update", data, row.id);
      } catch {
        clients.delete(client);
      }
    }
  }
}

function ensureTimer() {
  if (timer) return;
  const row = getDb().prepare("SELECT COALESCE(MAX(id), 0) AS id FROM app_events").get();
  lastEventId = row.id;
  timer = setInterval(poll, 900);
  timer.unref?.();
}

export function publishEvent(eventType, entityType = null, entityId = null, payload = {}) {
  const db = getDb();
  db.prepare(
    "INSERT INTO app_events (event_type, entity_type, entity_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(eventType, entityType, entityId, JSON.stringify(payload), nowIso());
  if (clients.size === 0) {
    const latest = db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM app_events").get();
    lastEventId = Math.max(lastEventId, latest.id);
  }
}

export function sseHandler(req, res) {
  req.socket.setTimeout(0);
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
  ensureTimer();
  const client = {
    res,
    role: req.user?.role === "admin" ? "admin" : "crew",
    userId: req.user?.id ?? null,
    marketLocked: req.user
      ? getBillingAccess(getDb(), req.user, { startTrial: false }).marketLocked
      : true
  };
  clients.add(client);
  res.write(": connected\n\n");
  send(client, "hello", { now: nowIso() });
  req.on("close", () => {
    clients.delete(client);
  });
}

export function closeSse() {
  if (timer) clearInterval(timer);
  timer = null;
  for (const client of clients) {
    try {
      client.res.end();
    } catch {
      // ignore
    }
  }
  clients.clear();
}
