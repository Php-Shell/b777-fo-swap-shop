import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "../../config.js";
import { getDb, nowIso } from "../../db.js";
import { log } from "../../logger.js";
import { publishEvent } from "../../sse.js";
import { createSource } from "../../ingest.js";
import { validateAndStoreImage } from "../../media.js";
import { withdrawOffers } from "../../pipeline/attribution.js";
import { applySettingsFromDb } from "../../settings.js";
import {
  buildConnectionAlertTelegramText,
  sendTelegramMessage,
  sendTelegramMessageTo,
  webAppUrl
} from "../../telegram.js";

const qrFile = path.join(config.dataDir, "whatsapp-qr.txt");
let controller = null;
let catchupRunning = false;
let sweepRunning = false;

function normalizeGroupName(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function isEligibleGroupName(value) {
  return normalizeGroupName(value) === normalizeGroupName(config.whatsappGroupName);
}

function senderPseudonym(groupId, senderId) {
  return crypto
    .createHmac("sha256", config.sessionSecret)
    .update(`${groupId}:${senderId}`)
    .digest("hex")
    .slice(0, 20);
}

function setState(fields) {
  const db = getDb();
  const allowed = new Set([
    "enabled",
    "status",
    "selected_group_id",
    "selected_group_name",
    "qr_available",
    "qr_updated_at",
    "disconnected_at",
    "connected_at",
    "last_seen_at",
    "last_message_at",
    "possible_gap",
    "gap_started_at",
    "gap_resolved_at",
    "gap_resolved_count",
    "last_catchup_at",
    "last_catchup_reason",
    "last_catchup_ingested",
    "next_daily_catchup_at",
    "media_unavailable",
    "error_code"
  ]);
  const updates = { ...fields };
  if (updates.possible_gap === 1) {
    const current = db
      .prepare("SELECT possible_gap, gap_started_at FROM wa_state WHERE id = 1")
      .get();
    if (!current?.possible_gap || !current?.gap_started_at) {
      updates.gap_started_at =
        updates.gap_started_at ??
        updates.disconnected_at ??
        (current?.possible_gap ? current?.gap_started_at : null) ??
        nowIso();
      updates.gap_resolved_at = null;
      updates.gap_resolved_count = null;
    }
  }
  const entries = Object.entries(updates).filter(([key]) => allowed.has(key));
  if (!entries.length) return;
  const assignments = entries.map(([key]) => `${key} = ?`).join(", ");
  db.prepare(`UPDATE wa_state SET ${assignments}, updated_at = ? WHERE id = 1`).run(
    ...entries.map(([, value]) => value),
    nowIso()
  );
  publishEvent("whatsapp_state_changed", "system", null, {
    status: updates.status || undefined
  });
}

function clearStaleChromiumLocks() {
  const profileDir = path.join(config.waSessionDir, "session-b777-fo-swap-shop");
  for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
    try {
      fs.rmSync(path.join(profileDir, name), { force: true });
    } catch {
      // ignore stale or missing lock files
    }
  }
}

function deleteQrFile() {
  try {
    fs.unlinkSync(qrFile);
  } catch {
    // ignore
  }
}

function writeQrFile(qr) {
  fs.mkdirSync(path.dirname(qrFile), { recursive: true, mode: 0o700 });
  fs.writeFileSync(qrFile, qr, { mode: 0o600 });
  setState({ qr_available: 1, qr_updated_at: nowIso() });
  setTimeout(() => {
    deleteQrFile();
    setState({ qr_available: 0 });
  }, 55_000).unref?.();
}

const RECONNECT_BASE_MS = 15_000;
const RECONNECT_MAX_MS = 5 * 60_000;
const RECONNECT_MAX_ATTEMPTS = 10;

function clearReconnectTimer() {
  if (controller?.reconnectTimer) {
    clearTimeout(controller.reconnectTimer);
    controller.reconnectTimer = null;
  }
}

function wasPreviouslyConnected() {
  if (controller?.everConnected) return true;
  const state = getDb().prepare("SELECT connected_at FROM wa_state WHERE id = 1").get();
  return Boolean(state?.connected_at);
}

function notifyConnectionFailure({ status, reason, attempts = null }) {
  if (!controller || controller.alertSent || !wasPreviouslyConnected()) return;
  controller.alertSent = true;
  const state = getDb()
    .prepare("SELECT connected_at, disconnected_at FROM wa_state WHERE id = 1")
    .get();
  const alert = {
    status,
    reason,
    attempts,
    disconnectedAt: state?.disconnected_at || null
  };
  sendTelegramMessage(buildConnectionAlertTelegramText(alert))
    .then((result) => {
      log.info("whatsapp_alert_telegram", { sent: result.sent, reason: result.reason || null });
    })
    .catch((error) => {
      log.warn("whatsapp_alert_telegram_failed", { code: error.code || error.name });
    });
}

function scheduleWhatsAppReconnect() {
  if (!controller || controller.manualStop || controller.reconnectTimer) return;
  if (!config.whatsappEnabled) return;
  const state = getDb()
    .prepare("SELECT authorization_ack, notice_ack FROM wa_state WHERE id = 1")
    .get();
  if (!state?.authorization_ack || !state?.notice_ack) return;
  if (controller.reconnectAttempts >= RECONNECT_MAX_ATTEMPTS) {
    setState({ status: "disconnected", error_code: "reconnect_exhausted" });
    log.warn("whatsapp_reconnect_exhausted", { attempts: controller.reconnectAttempts });
    notifyConnectionFailure({
      status: "reconnect_exhausted",
      reason: "Automatic reconnect attempts were exhausted",
      attempts: controller.reconnectAttempts
    });
    return;
  }
  const attempt = controller.reconnectAttempts + 1;
  const delayMs = Math.min(
    RECONNECT_BASE_MS * 2 ** controller.reconnectAttempts,
    RECONNECT_MAX_MS
  );
  controller.reconnectAttempts = attempt;
  controller.reconnectTimer = setTimeout(async () => {
    controller.reconnectTimer = null;
    if (controller.manualStop || controller.ready || controller.starting || !config.whatsappEnabled) {
      return;
    }
    try {
      await controller.start();
    } catch (error) {
      log.warn("whatsapp_reconnect_failed", { code: error.code || error.name });
      scheduleWhatsAppReconnect();
    }
  }, delayMs);
  controller.reconnectTimer.unref?.();
  log.info("whatsapp_reconnect_scheduled", { attempt, delayMs });
}

function createController() {
  if (controller) return controller;
  controller = {
    client: null,
    starting: false,
    ready: false,
    stopped: false,
    manualStop: false,
    reconnectTimer: null,
    reconnectAttempts: 0,
    everConnected: false,
    alertSent: false,
    commandTimer: null,
    restart: async () => {
      await controller.stop();
      await controller.start();
    },
    stop: async () => {
      controller.manualStop = true;
      controller.reconnectAttempts = 0;
      clearReconnectTimer();
      if (!controller.client) {
        setState({ status: "disconnected", disconnected_at: nowIso() });
        return;
      }
      try {
        await controller.client.destroy();
      } catch {
        // ignore
      }
      controller.client = null;
      controller.ready = false;
      controller.starting = false;
      deleteQrFile();
      setState({
        status: "disconnected",
        disconnected_at: nowIso(),
        qr_available: 0,
        possible_gap: 1
      });
    },
    start: async () => {
      controller.manualStop = false;
      clearReconnectTimer();
      if (controller.starting || controller.ready) return;
      if (!config.whatsappEnabled) {
        setState({ status: "disconnected", error_code: "connector_disabled" });
        return;
      }
      const state = getDb().prepare("SELECT * FROM wa_state WHERE id = 1").get();
      if (!state?.authorization_ack || !state?.notice_ack) {
        setState({ status: "disconnected", error_code: "authorization_acknowledgement_required" });
        throw Object.assign(new Error("authorization_required"), { code: "authorization_required" });
      }
      controller.starting = true;
      if (controller.client) {
        try {
          await controller.client.destroy();
        } catch {
          // ignore
        }
        controller.client = null;
      }
      setState({ status: "starting", error_code: null });
      fs.mkdirSync(config.waSessionDir, { recursive: true, mode: 0o700 });
      try {
        fs.chmodSync(config.waSessionDir, 0o700);
      } catch {
        // best effort
      }
      clearStaleChromiumLocks();
      let whatsapp;
      try {
        whatsapp = await import("whatsapp-web.js");
      } catch {
        controller.starting = false;
        setState({
          status: "error",
          error_code: "whatsapp_dependency_missing",
          disconnected_at: nowIso()
        });
        throw Object.assign(new Error("whatsapp_dependency_missing"), { code: "whatsapp_dependency_missing" });
      }
      const { Client, LocalAuth } = whatsapp.default || whatsapp;
      const puppeteer = {
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
      };
      if (config.whatsappChromiumExecutable) puppeteer.executablePath = config.whatsappChromiumExecutable;
      const client = new Client({
        authStrategy: new LocalAuth({
          clientId: "b777-fo-swap-shop",
          dataPath: config.waSessionDir
        }),
        puppeteer
      });
      controller.client = client;
      client.on("qr", (qr) => {
        writeQrFile(qr);
        setState({ status: "qr", qr_available: 1, error_code: null });
        log.info("whatsapp_qr_ready");
        notifyConnectionFailure({
          status: "qr_required",
          reason: "A QR scan is required to link the device again"
        });
      });
      client.on("authenticated", () => {
        deleteQrFile();
        setState({ status: "starting", qr_available: 0, error_code: null });
      });
      client.on("auth_failure", () => {
        setState({
          status: "error",
          error_code: "authentication_failed",
          disconnected_at: nowIso(),
          possible_gap: 1
        });
        notifyConnectionFailure({
          status: "authentication_failed",
          reason: "WhatsApp rejected the saved session"
        });
      });
      client.on("ready", async () => {
        controller.starting = false;
        controller.ready = true;
        controller.everConnected = true;
        controller.alertSent = false;
        controller.reconnectAttempts = 0;
        clearReconnectTimer();
        deleteQrFile();
        setState({
          status: "connected",
          connected_at: nowIso(),
          qr_available: 0,
          error_code: null
        });
        log.info("whatsapp_connected");
        try {
          await discoverMatchingGroups(client);
          await catchUp(client, {
            lookbackHours: gapLookbackHours(config.whatsappDailyLookbackHours),
            reason: "reconnect"
          });
        } catch (error) {
          log.warn("whatsapp_catchup_failed", { code: error.code || error.name });
          setState({ status: "connected", possible_gap: 1 });
        }
      });
      client.on("disconnected", (reason) => {
        controller.ready = false;
        setState({
          status: "disconnected",
          disconnected_at: nowIso(),
          possible_gap: 1
        });
        log.warn("whatsapp_disconnected", {
          reason: String(reason || "unknown"),
          manual: Boolean(controller.manualStop)
        });
        if (!controller.manualStop && !controller.starting) {
          scheduleWhatsAppReconnect();
        }
      });
      client.on("message", (message) => {
        ingestWhatsAppMessage(client, message).catch((error) => {
          log.warn("whatsapp_message_ingest_failed", { code: error.code || error.name });
        });
      });
      client.on("message_revoke_everyone", (message) => {
        handleRevokedMessage(message).catch(() => {});
      });
      client.on("message_revoke_me", (message) => {
        handleRevokedMessage(message).catch(() => {});
      });
      if (typeof client.on === "function") {
        client.on("message_edit", (message, newBody) => {
          handleEditedMessage(message, newBody).catch(() => {});
        });
      }
      try {
        await client.initialize();
      } catch (error) {
        controller.starting = false;
        controller.client = null;
        setState({
          status: "error",
          error_code: "whatsapp_start_failed",
          disconnected_at: nowIso()
        });
        throw error;
      }
    }
  };
  return controller;
}

async function discoverMatchingGroups(client) {
  const chats = await client.getChats();
  const db = getDb();
  const timestamp = nowIso();
  for (const chat of chats) {
    if (!chat.isGroup) continue;
    if (!isEligibleGroupName(chat.name)) continue;
    const groupId = chat.id?._serialized;
    if (!groupId) continue;
    db.prepare(
      `INSERT INTO wa_groups (wa_group_id, display_name, authorized, discovered_at)
       VALUES (?, ?, 0, ?)
       ON CONFLICT(wa_group_id) DO UPDATE SET display_name = excluded.display_name, discovered_at = excluded.discovered_at`
    ).run(groupId, chat.name, timestamp);
  }
  publishEvent("whatsapp_groups_discovered", "system", null, {});
}

async function selectedGroupId() {
  return getDb().prepare("SELECT selected_group_id FROM wa_state WHERE id = 1").get()?.selected_group_id || null;
}

function gapLookbackHours(baseHours) {
  const state = getDb()
    .prepare("SELECT gap_started_at, disconnected_at FROM wa_state WHERE id = 1")
    .get();
  const started = state?.gap_started_at || state?.disconnected_at;
  if (!started) return baseHours;
  const startedMs = new Date(started).getTime();
  if (!Number.isFinite(startedMs)) return baseHours;
  return Math.max(baseHours, Math.ceil((Date.now() - startedMs) / 3_600_000) + 1);
}

async function catchUp(client, { lookbackHours = null, reason = "reconnect", limit = null } = {}) {
  if (catchupRunning) return;
  catchupRunning = true;
  try {
    const groupId = await selectedGroupId();
    if (!groupId) return;
    const state = getDb().prepare("SELECT * FROM wa_state WHERE id = 1").get();
    setState({ status: "catching_up" });
    let chat;
    try {
      chat = await client.getChatById(groupId);
    } catch {
      setState({ status: "connected", possible_gap: 1, error_code: "selected_group_unavailable" });
      return;
    }
    if (!chat || !chat.isGroup || !isEligibleGroupName(chat.name)) {
      setState({ status: "connected", possible_gap: 1, error_code: "selected_group_unavailable" });
      return;
    }
    const baseLimit = lookbackHours ? config.whatsappDailyCatchupLimit : config.whatsappCatchupLimit;
    const requested = Number(limit) || 0;
    const hardCap = Math.max(requested, config.whatsappBackfillLimit, baseLimit);
    let pageLimit = Math.min(hardCap, Math.max(requested || baseLimit, 200));
    const cutoff = lookbackHours ? Date.now() - lookbackHours * 3_600_000 : null;
    let messages = [];
    try {
      messages = await chat.fetchMessages({ limit: pageLimit });
    } catch {
      setState({ status: "connected", possible_gap: 1, error_code: "catchup_unavailable" });
      return;
    }
    // If the fetched window still does not reach the cutoff, page further back
    // so a burst or an outage cannot leave a hole between the last 24h and now.
    while (
      cutoff &&
      messages.length >= pageLimit &&
      pageLimit < hardCap &&
      (!messages[0] || messages[0].timestamp * 1000 > cutoff)
    ) {
      pageLimit = Math.min(hardCap, pageLimit * 2);
      try {
        messages = await chat.fetchMessages({ limit: pageLimit });
      } catch {
        break;
      }
    }
    messages.sort((a, b) => a.timestamp - b.timestamp);
    // Ingest every fetched message. Message-ID deduplication skips the ones we
    // already have, so nothing fetched outside the lookback filter is lost.
    const candidates = messages;
    const reachedLimit = messages.length >= pageLimit;
    const oldest = messages[0];
    const windowIncomplete =
      Boolean(cutoff) && reachedLimit && oldest && oldest.timestamp * 1000 > cutoff;
    const gapStarted = state?.gap_started_at || state?.disconnected_at || null;
    const gapStartedMs = gapStarted ? new Date(gapStarted).getTime() : null;
    const hadGap = Boolean(state?.possible_gap) || gapStartedMs !== null;
    let inserted = 0;
    for (const message of candidates) {
      try {
        const created = await ingestWhatsAppMessage(client, message);
        if (created?.inserted) inserted += 1;
      } catch (error) {
        log.warn("whatsapp_catchup_message_failed", { code: error.code || error.name });
      }
    }
    const fullyFetched = !reachedLimit;
    const coveredGap = gapStartedMs
      ? cutoff
        ? !windowIncomplete && gapStartedMs >= cutoff
        : fullyFetched && (!oldest || oldest.timestamp * 1000 <= gapStartedMs)
      : !windowIncomplete;
    const resolved = hadGap && coveredGap;
    const nextGap = windowIncomplete || (hadGap && !coveredGap);
    const timestamp = nowIso();
    const last = messages[messages.length - 1];
    const updates = {
      status: "connected",
      last_seen_at: last ? new Date(last.timestamp * 1000).toISOString() : state?.last_seen_at || null,
      possible_gap: nextGap ? 1 : 0,
      gap_started_at: nextGap
        ? gapStarted || (cutoff ? new Date(cutoff).toISOString() : timestamp)
        : gapStarted || null,
      last_catchup_at: timestamp,
      last_catchup_reason: reason,
      last_catchup_ingested: inserted
    };
    if (resolved) {
      updates.gap_resolved_at = timestamp;
      updates.gap_resolved_count = inserted;
    }
    setState(updates);
    log.info("whatsapp_catchup_complete", {
      reason,
      fetched: messages.length,
      candidate: candidates.length,
      inserted,
      possibleGap: nextGap,
      gapResolved: resolved
    });
  } finally {
    catchupRunning = false;
  }
}

async function notifyAdminsSweep(summary, details) {
  const db = getDb();
  const adminChats = [
    ...new Set(
      db
        .prepare(
          `SELECT l.chat_id FROM telegram_links l
           JOIN users u ON u.id = l.user_id
           WHERE u.role = 'admin' AND u.active = 1 AND l.chat_id IS NOT NULL`
        )
        .all()
        .map((row) => row.chat_id)
        .filter(Boolean)
    )
  ];
  if (!adminChats.length && config.telegramChatId) adminChats.push(config.telegramChatId);
  if (!adminChats.length) return;
  const lines = [
    `WhatsApp sweep found ${summary.missing} missed message${summary.missing === 1 ? "" : "s"} in the last ${summary.lookbackHours}h.`,
    `Checked ${summary.checked}; processed ${summary.inserted}; media unavailable ${summary.mediaUnavailable}.`
  ];
  if (summary.windowIncomplete) {
    lines.push(
      "The fetch window did not reach the cutoff. Raise WHATSAPP_SWEEP_LIMIT for a complete scan."
    );
  }
  if (details.length) {
    lines.push("", "Message IDs:");
    for (const detail of details.slice(0, 10)) {
      lines.push(
        `• ${detail.messageId} → source #${detail.sourceId}${
          detail.mediaStatus ? ` (${detail.mediaStatus})` : ""
        }`
      );
    }
    if (details.length > 10) lines.push(`…and ${details.length - 10} more`);
  }
  lines.push("", `Review: ${webAppUrl("review")}`);
  const text = lines.join("\n");
  for (const chatId of adminChats) {
    const outcome = await sendTelegramMessageTo(chatId, text);
    if (!outcome.sent) {
      log.warn("whatsapp_sweep_telegram_failed", { reason: outcome.reason || null });
    }
  }
}

export async function sweepMissedOffers({
  notify = true,
  reason = "scheduled",
  lookbackHours = config.whatsappSweepLookbackHours,
  limit = config.whatsappSweepLimit
} = {}) {
  if (!config.whatsappSweepEnabled) return null;
  if (sweepRunning || catchupRunning) return null;
  if (!controller?.client || !controller.ready) return null;
  const groupId = await selectedGroupId();
  if (!groupId) return null;
  sweepRunning = true;
  try {
    const socket = controller.client;
    let chat;
    try {
      chat = await socket.getChatById(groupId);
    } catch {
      return null;
    }
    if (!chat || !chat.isGroup || !isEligibleGroupName(chat.name)) return null;
    const cutoff = Date.now() - lookbackHours * 3_600_000;
    const hardCap = Math.max(100, Number(limit) || config.whatsappSweepLimit);
    let pageLimit = Math.min(hardCap, 500);
    let messages = [];
    try {
      messages = await chat.fetchMessages({ limit: pageLimit });
    } catch {
      return null;
    }
    while (
      messages.length >= pageLimit &&
      pageLimit < hardCap &&
      (!messages[0] || messages[0].timestamp * 1000 > cutoff)
    ) {
      pageLimit = Math.min(hardCap, pageLimit * 2);
      try {
        messages = await chat.fetchMessages({ limit: pageLimit });
      } catch {
        break;
      }
    }
    messages.sort((a, b) => a.timestamp - b.timestamp);
    const candidates = messages.filter(
      (message) =>
        !message.isStatus &&
        message.id?._serialized &&
        Number(message.timestamp || 0) * 1000 >= cutoff
    );
    const existing = new Set();
    for (let index = 0; index < candidates.length; index += 400) {
      const chunk = candidates
        .slice(index, index + 400)
        .map((message) => message.id._serialized);
      if (!chunk.length) continue;
      const placeholders = chunk.map(() => "?").join(",");
      const rows = getDb()
        .prepare(
          `SELECT external_message_id FROM sources
           WHERE adapter = 'whatsapp' AND external_message_id IN (${placeholders})`
        )
        .all(...chunk);
      for (const row of rows) existing.add(row.external_message_id);
    }
    const missing = candidates.filter((message) => !existing.has(message.id._serialized));
    const details = [];
    let inserted = 0;
    let mediaUnavailable = 0;
    for (const message of missing) {
      try {
        const created = await ingestWhatsAppMessage(socket, message);
        if (!created?.inserted) continue;
        inserted += 1;
        const source = getDb()
          .prepare("SELECT id, media_status FROM sources WHERE id = ?")
          .get(created.sourceId);
        if (source?.media_status === "unavailable") mediaUnavailable += 1;
        details.push({
          messageId: message.id._serialized,
          sourceId: created.sourceId,
          hasMedia: Boolean(message.hasMedia),
          mediaStatus: source?.media_status || null
        });
      } catch (error) {
        log.warn("whatsapp_sweep_message_failed", {
          messageId: message.id?._serialized || null,
          code: error.code || error.name
        });
      }
    }
    const summary = {
      reason,
      checked: candidates.length,
      missing: missing.length,
      inserted,
      mediaUnavailable,
      fetched: messages.length,
      lookbackHours,
      windowIncomplete: Boolean(messages[0] && messages[0].timestamp * 1000 > cutoff)
    };
    log.info("whatsapp_sweep_complete", summary);
    if (notify && missing.length) await notifyAdminsSweep(summary, details);
    return summary;
  } catch (error) {
    log.warn("whatsapp_sweep_failed", { code: error.code || error.name });
    return null;
  } finally {
    sweepRunning = false;
  }
}

async function runDailyCatchup() {
  if (!config.whatsappDailyCatchup) return;
  if (!config.whatsappEnabled) return;
  if (!controller?.client || !controller.ready) return;
  if (!(await selectedGroupId())) return;
  try {
    await catchUp(controller.client, {
      lookbackHours: gapLookbackHours(config.whatsappDailyLookbackHours),
      reason: "daily"
    });
  } catch (error) {
    log.warn("whatsapp_daily_catchup_failed", { code: error.code || error.name });
  }
}

function messageChatId(message) {
  if (!message) return null;
  return message.fromMe ? message.to : message.from;
}

async function ingestWhatsAppMessage(client, message) {
  const groupId = await selectedGroupId();
  if (!groupId || messageChatId(message) !== groupId) return;
  if (message.isStatus) return;
  const messageId = message.id?._serialized;
  if (!messageId) return;
  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM sources WHERE adapter = 'whatsapp' AND external_message_id = ?")
    .get(messageId);
  if (existing) return;

  const senderId =
    message.author ||
    (message.fromMe ? client.info?.wid?._serialized : null) ||
    message.from ||
    "unknown";
  const senderKey = `wa:${senderPseudonym(groupId, senderId)}`;
  let quotedExternalId = null;
  if (message.hasQuotedMsg) {
    try {
      const quoted = await message.getQuotedMessage();
      quotedExternalId = quoted?.id?._serialized || null;
    } catch {
      quotedExternalId = null;
    }
  }
  let media = null;
  let mediaStatus = "none";
  if (message.hasMedia) {
    mediaStatus = "unavailable";
    try {
      const downloaded = await message.downloadMedia();
      if (downloaded?.data) {
        const buffer = Buffer.from(downloaded.data, "base64");
        if (buffer.length > config.maxMediaBytes) {
          throw Object.assign(new Error("media_too_large"), { code: "media_too_large" });
        }
        media = await validateAndStoreImage(buffer, config.maxMediaBytes);
        mediaStatus = "available";
      }
    } catch (error) {
      setState({ media_unavailable: 1 });
      log.warn("whatsapp_media_unavailable", { code: error.code || error.name });
    }
  }
  let senderLabel = "Group member";
  try {
    const contact = await message.getContact();
    const parts = [
      contact?.name,
      contact?.pushname,
      contact?.shortName,
      contact?.verifiedName,
      contact?.sectionHeader,
      contact?._data?.status,
      contact?._data?.about,
      message?._data?.notifyName
    ];
    if (Array.isArray(contact?.labels)) {
      for (const label of contact.labels) {
        parts.push(typeof label === "string" ? label : label?.name || label?.id || "");
      }
    }
    const unique = [
      ...new Set(parts.map((part) => (typeof part === "string" ? part.trim() : "")).filter(Boolean))
    ];
    if (unique.length) senderLabel = unique.join(" · ").slice(0, 240);
  } catch (error) {
    log.warn("whatsapp_contact_lookup_failed", { code: error.code || error.name });
  }
  const created = createSource({
    adapter: "whatsapp",
    groupKey: groupId,
    groupName: getDb().prepare("SELECT display_name FROM wa_groups WHERE wa_group_id = ?").get(groupId)?.display_name || null,
    externalMessageId: messageId,
    senderKey,
    senderLabel,
    occurredAt: new Date((message.timestamp || Date.now() / 1000) * 1000).toISOString(),
    quotedExternalId,
    caption: String(message.body || ""),
    media,
    mediaStatus,
    possibleGap: Boolean(getDb().prepare("SELECT possible_gap FROM wa_state WHERE id = 1").get()?.possible_gap)
  });
  if (created.inserted) {
    setState({
      last_message_at: new Date((message.timestamp || Date.now() / 1000) * 1000).toISOString(),
      last_seen_at: new Date((message.timestamp || Date.now() / 1000) * 1000).toISOString()
    });
  }
  return created;
}

async function handleRevokedMessage(message) {
  const groupId = await selectedGroupId();
  if (!groupId || messageChatId(message) !== groupId) return;
  const messageId = message.id?._serialized;
  if (!messageId) return;
  const db = getDb();
  const source = db
    .prepare("SELECT * FROM sources WHERE adapter = 'whatsapp' AND external_message_id = ?")
    .get(messageId);
  if (!source) return;
  db.prepare("UPDATE sources SET revoked = 1, status = 'parsed', updated_at = ? WHERE id = ?").run(
    nowIso(),
    source.id
  );
  const offers = db
    .prepare("SELECT * FROM offers WHERE source_id = ? AND status IN ('pending', 'needs_review', 'active')")
    .all(source.id);
  if (offers.length) withdrawOffers(db, offers, { sourceId: source.id, reason: "whatsapp_message_revoked" });
  publishEvent("whatsapp_message_revoked", "source", source.id, {});
}

async function handleEditedMessage(message, newBody) {
  const groupId = await selectedGroupId();
  if (!groupId || messageChatId(message) !== groupId) return;
  const messageId = message.id?._serialized;
  if (!messageId) return;
  const db = getDb();
  const source = db
    .prepare("SELECT * FROM sources WHERE adapter = 'whatsapp' AND external_message_id = ?")
    .get(messageId);
  if (!source) return;
  db.prepare("UPDATE sources SET caption = ?, edited = 1, status = 'needs_review', updated_at = ? WHERE id = ?").run(
    String(newBody || message.body || ""),
    nowIso(),
    source.id
  );
  db.prepare("UPDATE offers SET status = 'needs_review', auto_publish_blocked_reason = 'source_message_edited', updated_at = ? WHERE source_id = ? AND status IN ('pending', 'active')").run(
    nowIso(),
    source.id
  );
  publishEvent("whatsapp_message_edited", "source", source.id, {});
}

function authorJidFromMessageId(messageId) {
  const match = String(messageId || "").match(/_([^_]+@(?:lid|c\.us))$/);
  return match ? match[1] : null;
}

async function contactLabel(client, authorJid) {
  const ids = [authorJid];
  let contact = null;
  try {
    contact = await client.getContactById(authorJid);
  } catch {
    contact = null;
  }
  const alternate = contact?.id?._serialized;
  if (alternate && alternate !== authorJid) ids.push(alternate);
  const parts = [];
  for (const id of ids) {
    let candidate = id === authorJid ? contact : null;
    if (!candidate) {
      try {
        candidate = await client.getContactById(id);
      } catch {
        continue;
      }
    }
    parts.push(
      candidate?.name,
      candidate?.pushname,
      candidate?.shortName,
      candidate?.verifiedName,
      candidate?.sectionHeader,
      candidate?._data?.status,
      candidate?._data?.about
    );
  }
  return [
    ...new Set(
      parts.map((part) => (typeof part === "string" ? part.trim() : "")).filter(Boolean)
    )
  ]
    .join(" · ")
    .slice(0, 240);
}

async function refreshSenderLabels(client) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT DISTINCT sender_key, external_message_id FROM sources
       WHERE adapter = 'whatsapp' AND sender_label = 'Group member'`
    )
    .all();
  const updated = [];
  for (const row of rows) {
    const author = authorJidFromMessageId(row.external_message_id);
    if (!author) continue;
    let label = "";
    try {
      label = await contactLabel(client, author);
    } catch {
      label = "";
    }
    if (!label || /^group member$/i.test(label)) continue;
    const timestamp = nowIso();
    const result = db
      .prepare(
        `UPDATE sources SET sender_label = ?, updated_at = ?
         WHERE adapter = 'whatsapp' AND sender_key = ? AND sender_label = 'Group member'`
      )
      .run(label, timestamp, row.sender_key);
    if (!result.changes) continue;
    const sourceIds = db
      .prepare(
        `SELECT id FROM sources WHERE sender_key = ? AND sender_label = ?
         AND source_kind = 'market' AND status IN ('parsed', 'needs_review')`
      )
      .all(row.sender_key, label)
      .map((item) => item.id);
    for (const id of sourceIds) {
      db.prepare("DELETE FROM queue_jobs WHERE source_id = ?").run(id);
      db.prepare("UPDATE sources SET status = 'queued', updated_at = ? WHERE id = ?").run(
        timestamp,
        id
      );
      db.prepare(
        `INSERT INTO queue_jobs (source_id, job_type, state, attempts, max_attempts, available_at, created_at, updated_at)
         VALUES (?, 'parse', 'pending', 0, 3, ?, ?, ?)`
      ).run(id, timestamp, timestamp, timestamp);
    }
    updated.push({ senderKey: row.sender_key, label, sources: sourceIds.length });
    log.info("whatsapp_sender_label_refreshed", {
      senderKey: row.sender_key,
      label,
      sources: sourceIds.length
    });
  }
  return { scanned: rows.length, updated: updated.length, details: updated };
}

async function executeCommand(command) {
  const instance = createController();
  if (command === "start") return instance.start();
  if (command === "stop") return instance.stop();
  if (command === "restart") return instance.restart();
  if (command === "catchup") {
    if (!instance.client || !instance.ready) return instance.start();
    await discoverMatchingGroups(instance.client);
    return catchUp(instance.client, {
      lookbackHours: gapLookbackHours(config.whatsappDailyLookbackHours),
      reason: "manual"
    });
  }
  if (command === "backfill") {
    if (!instance.client || !instance.ready) return instance.start();
    await discoverMatchingGroups(instance.client);
    return catchUp(instance.client, {
      reason: "backfill",
      limit: config.whatsappBackfillLimit
    });
  }
  if (command === "refresh-labels") {
    if (!instance.client || !instance.ready) return instance.start();
    await discoverMatchingGroups(instance.client);
    return refreshSenderLabels(instance.client);
  }
  return null;
}

async function pollCommands() {
  const db = getDb();
  const transaction = db.transaction(() => {
    const command = db
      .prepare("SELECT * FROM wa_commands WHERE state = 'pending' ORDER BY id ASC LIMIT 1")
      .get();
    if (!command) return null;
    db.prepare("UPDATE wa_commands SET state = 'running', updated_at = ? WHERE id = ?").run(nowIso(), command.id);
    return command;
  });
  const command = transaction.immediate();
  if (!command) return;
  try {
    await executeCommand(command.command);
    db.prepare("UPDATE wa_commands SET state = 'done', updated_at = ? WHERE id = ?").run(nowIso(), command.id);
  } catch (error) {
    db.prepare("UPDATE wa_commands SET state = 'error', updated_at = ? WHERE id = ?").run(
      nowIso(),
      command.id
    );
    log.error("whatsapp_command_failed", { command: command.command, code: error.code || error.name });
  }
}

function ensureGapStart() {
  try {
    const db = getDb();
    const state = db
      .prepare(
        "SELECT possible_gap, gap_started_at, disconnected_at FROM wa_state WHERE id = 1"
      )
      .get();
    if (state?.possible_gap && !state.gap_started_at) {
      db.prepare(
        "UPDATE wa_state SET gap_started_at = ?, updated_at = ? WHERE id = 1"
      ).run(state.disconnected_at || nowIso(), nowIso());
    }
  } catch {
    // ignore transient database lock
  }
}

export async function startWhatsAppIfEnabled() {
  ensureGapStart();
  const instance = createController();
  const interval = setInterval(() => {
    pollCommands().catch(() => {});
  }, 1500);
  interval.unref?.();
  const heartbeat = setInterval(() => {
    try {
      getDb().prepare("UPDATE wa_state SET updated_at = ? WHERE id = 1").run(nowIso());
    } catch {
      // ignore transient database lock
    }
  }, 15_000);
  heartbeat.unref?.();
  instance.commandTimer = interval;
  instance.heartbeat = heartbeat;
  const setNextDailyCatchup = () => {
    try {
      setState({
        next_daily_catchup_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      });
    } catch {
      // ignore transient database lock
    }
  };
  setNextDailyCatchup();
  const dailyTimer = setInterval(() => {
    runDailyCatchup().catch(() => {});
    setNextDailyCatchup();
  }, 24 * 60 * 60 * 1000);
  dailyTimer.unref?.();
  instance.dailyTimer = dailyTimer;
  const sweepTimer = setInterval(() => {
    sweepMissedOffers({ notify: true, reason: "scheduled" }).catch(() => {});
  }, config.whatsappSweepIntervalMinutes * 60 * 1000);
  sweepTimer.unref?.();
  instance.sweepTimer = sweepTimer;
  const settingsWatch = setInterval(() => {
    try {
      applySettingsFromDb();
      if (!config.whatsappEnabled && instance.client) {
        instance.stop().catch(() => {});
      }
    } catch {
      // transient SQLite lock; retry next tick
    }
  }, 3000);
  settingsWatch.unref?.();
  instance.settingsWatch = settingsWatch;
  const state = getDb().prepare("SELECT * FROM wa_state WHERE id = 1").get();
  if (config.whatsappEnabled && state?.authorization_ack && state?.notice_ack) {
    instance.start().catch((error) => {
      log.warn("whatsapp_autostart_failed", { code: error.code || error.name });
    });
  }
  pollCommands().catch(() => {});
  return {
    stop: async () => {
      if (interval) clearInterval(interval);
      if (heartbeat) clearInterval(heartbeat);
      if (dailyTimer) clearInterval(dailyTimer);
      if (instance.sweepTimer) clearInterval(instance.sweepTimer);
      if (instance.settingsWatch) clearInterval(instance.settingsWatch);
      deleteQrFile();
      await instance.stop();
    }
  };
}

export async function getWhatsAppAdminState() {
  const db = getDb();
  if (!config.whatsappEnabled) {
    return {
      enabled: false,
      status: "disabled",
      message: "WhatsApp ingestion is disabled. Set WHATSAPP_ENABLED=true only after authorization and member notice."
    };
  }
  const state = db.prepare("SELECT * FROM wa_state WHERE id = 1").get();
  const stale =
    state &&
    ["connected", "catching_up", "qr", "starting"].includes(state.status) &&
    Date.now() - new Date(state.updated_at).getTime() > 90_000;
  const effectiveStatus = stale ? "disconnected" : state?.status || "disconnected";
  const groups = db
    .prepare("SELECT wa_group_id, display_name, authorized, discovered_at, confirmed_at FROM wa_groups ORDER BY display_name")
    .all();
  let qrAvailable = false;
  try {
    const stats = fs.statSync(qrFile);
    qrAvailable = Date.now() - stats.mtimeMs <= 60_000;
  } catch {
    qrAvailable = false;
  }
  return {
    enabled: true,
    status: effectiveStatus,
    connectedAt: state?.connected_at || null,
    disconnectedAt: stale ? state.updated_at : state?.disconnected_at || null,
    lastSeenAt: state?.last_seen_at || null,
    lastMessageAt: state?.last_message_at || null,
    possibleGap: Boolean(state?.possible_gap) || Boolean(stale),
    gapStartedAt:
      state?.gap_started_at ||
      state?.disconnected_at ||
      (stale ? state.updated_at : null) ||
      null,
    gapResolvedAt: state?.gap_resolved_at || null,
    gapResolvedCount: state?.gap_resolved_count ?? null,
    lastCatchupAt: state?.last_catchup_at || null,
    lastCatchupReason: state?.last_catchup_reason || null,
    lastCatchupIngested: state?.last_catchup_ingested ?? null,
    nextDailyCatchupAt: state?.next_daily_catchup_at || null,
    dailyCatchupEnabled: Boolean(config.whatsappDailyCatchup),
    mediaUnavailable: Boolean(state?.media_unavailable),
    authorizationAck: Boolean(state?.authorization_ack),
    noticeAck: Boolean(state?.notice_ack),
    selectedGroupId: state?.selected_group_id || null,
    selectedGroupName: state?.selected_group_name || null,
    qrAvailable,
    errorCode: stale ? "worker_heartbeat_stale" : state?.error_code || null,
    matchingGroups: groups.map((group) => ({
      groupId: group.wa_group_id,
      name: group.display_name,
      authorized: Boolean(group.authorized),
      discoveredAt: group.discovered_at,
      confirmedAt: group.confirmed_at
    })),
    groupNameExpected: config.whatsappGroupName,
    coverage:
      "Catch-up is bounded and best-effort. A daily backfill re-reads the previous day while connected, but the dashboard never claims gap-free coverage. Message-ID deduplication prevents repeat OCR/media work."
  };
}

export async function runWhatsAppCommand(command) {
  if (!config.whatsappEnabled) {
    throw Object.assign(new Error("connector_disabled"), { code: "connector_disabled" });
  }
  if (command === "start" || command === "catchup") {
    const state = getDb().prepare("SELECT * FROM wa_state WHERE id = 1").get();
    if (!state?.authorization_ack || !state?.notice_ack) {
      throw Object.assign(new Error("authorization_required"), { code: "authorization_required" });
    }
  }
  const timestamp = nowIso();
  const result = getDb()
    .prepare("INSERT INTO wa_commands (command, state, created_at, updated_at) VALUES (?, 'pending', ?, ?)")
    .run(command, timestamp, timestamp);
  publishEvent("whatsapp_command_queued", "system", null, { command });
  return { ok: true, queued: true, commandId: Number(result.lastInsertRowid) };
}
