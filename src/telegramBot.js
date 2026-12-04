import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { getTelegramUpdates, sendTelegramMessageTo } from "./telegram.js";
import { isTelegramConfigured } from "./telegram.js";
import { isAdminTelegramChat, linkChatToUser, unlinkTelegramChat } from "./telegramLinks.js";
import { getWhatsAppAdminState, runWhatsAppCommand } from "./adapters/whatsapp/connector.js";
import { config } from "./config.js";
import { minimumVisibleDutyDate } from "./marketTime.js";

const OFFSET_KEY = "update_offset";
const lastCommandAt = new Map();

function reply(chatId, text) {
  return sendTelegramMessageTo(chatId, text);
}

function helpText(admin = false) {
  const lines = [
    "B777 FO Swap Market bot",
    "",
    "/start <code> connect this Telegram chat to your crew account",
    "/stop disconnect this chat",
    "/help show this message"
  ];
  if (admin) {
    lines.push("", "Admin commands:", "/status market and connector status", "/review open Review & connection", "/qr request a fresh WhatsApp QR");
  }
  lines.push("", "Create the link code in Settings → Telegram alerts in the web app.");
  return lines.join("\n");
}

function queueCounts(db) {
  const cutoff = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
  const rows = db
    .prepare(
      "SELECT state, COUNT(*) AS n FROM queue_jobs WHERE updated_at >= ? GROUP BY state"
    )
    .all(cutoff);
  const counts = { pending: 0, running: 0, failed: 0 };
  for (const row of rows) {
    if (row.state === "pending") counts.pending = row.n;
    else if (row.state === "running") counts.running = row.n;
    else if (row.state === "failed" || row.state === "dead") counts.failed += row.n;
  }
  return counts;
}

async function buildStatusText() {
  const db = getDb();
  const whatsapp = await getWhatsAppAdminState();
  const queue = queueCounts(db);
  const minDate = minimumVisibleDutyDate();
  const activeOffers = db
    .prepare(
      `SELECT COUNT(*) AS n FROM offers o
       JOIN sources s ON s.id = o.source_id
       LEFT JOIN duties d ON d.id = o.duty_id
       WHERE o.status = 'active' AND o.intent = 'offered' AND s.archived_at IS NULL
         AND d.start_date IS NOT NULL AND d.start_date >= ?`
    )
    .get(minDate).n;
  const reviewOffers = db
    .prepare(
      `SELECT COUNT(*) AS n FROM offers o JOIN sources s ON s.id = o.source_id
       WHERE o.status IN ('pending', 'needs_review') AND s.archived_at IS NULL
         AND (o.intent = 'offered' OR (o.intent = 'unclear' AND o.duty_id IS NOT NULL))`
    )
    .get().n;
  const reviewSources = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sources s
       WHERE s.source_kind = 'market' AND s.archived_at IS NULL AND s.status IN ('needs_review', 'error')
         AND NOT EXISTS (
           SELECT 1 FROM offers o WHERE o.source_id = s.id AND o.status IN ('pending', 'needs_review')
         )`
    )
    .get().n;
  const lines = [
    "B777 FO Swap Market status",
    "",
    `WhatsApp: ${whatsapp.status}${whatsapp.possibleGap ? " (possible gap)" : ""}`,
    `Queue: ${queue.running} running, ${queue.pending} pending, ${queue.failed} failed`,
    `Active offers: ${activeOffers}`,
    `Awaiting review: ${reviewOffers + reviewSources}`,
    "",
    `Open Review & connection: ${config.appPublicUrl}/#review`
  ];
  if (whatsapp.errorCode) lines.splice(3, 0, `Connector note: ${whatsapp.errorCode}`);
  return lines.join("\n");
}


function readOffset() {
  const row = getDb()
    .prepare("SELECT value FROM telegram_bot_state WHERE key = ?")
    .get(OFFSET_KEY);
  return Number(row?.value || 0);
}

function saveOffset(offset) {
  getDb()
    .prepare(
      `INSERT INTO telegram_bot_state (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(OFFSET_KEY, String(offset));
}

async function handleUpdate(update) {
  const message = update?.message;
  if (!message?.text || !message.chat) return;
  const chatId = String(message.chat.id);
  const isPrivate = message.chat.type === "private";
  const text = String(message.text || "").trim();
  const [rawCommand, ...args] = text.split(/\s+/);
  const command = String(rawCommand || "").split("@")[0].toLowerCase();
  const username = message.from?.username || "";

  if (command === "/stop") {
    if (!isPrivate) {
      await reply(chatId, "Telegram linking is private. Open a private chat with me.");
      return;
    }
    const removed = unlinkTelegramChat(chatId);
    await reply(
      chatId,
      removed ? "This chat is disconnected. You will no longer receive account alerts." : "This chat was not connected."
    );
    return;
  }

  if (command === "/help" || command === "/start") {
    if (!isPrivate) {
      await reply(chatId, "Telegram linking is private. Open a private chat with me.");
      return;
    }
    if (command === "/help") {
      await reply(chatId, helpText(isAdminTelegramChat(chatId)));
      return;
    }
    const code = args[0];
    if (!code) {
      const linked = getDb()
        .prepare("SELECT telegram_username FROM telegram_links WHERE chat_id = ?")
        .get(chatId);
      await reply(
        chatId,
        linked
          ? `This chat is already connected${linked.telegram_username ? ` as @${linked.telegram_username}` : ""}. Use /stop to disconnect.`
          : "Open Settings → Telegram alerts in B777 FO Swap Market, press Connect Telegram, then open the link here."
      );
      return;
    }
    const result = linkChatToUser(chatId, code, username);
    if (result.ok) {
      await reply(
        chatId,
        "Connected to B777 FO Swap Market. This chat will receive the alerts enabled for your account. Use /stop to disconnect."
      );
      log.info("telegram_chat_linked", { userId: result.userId });
      return;
    }
    const messages = {
      invalid_code: "That link code is invalid. Create a new one in Settings → Telegram alerts.",
      code_used: "That link code was already used. Create a new one in Settings → Telegram alerts.",
      code_expired: "That link code expired. Create a new one in Settings → Telegram alerts.",
      chat_already_linked: "This Telegram chat is already linked to another account.",
      admin_chat_mismatch: "Admin account links can only be completed in the configured admin chat.",
      admin_chat_reserved: "This chat is reserved for the admin account."
    };
    await reply(chatId, messages[result.error] || "Could not connect this chat. Create a new link code in Settings.");
    return;
  }

  if (["/status", "/review", "/qr"].includes(command)) {
    if (!isPrivate) {
      await reply(chatId, "Admin commands are only available in a private admin chat.");
      return;
    }
    if (!isAdminTelegramChat(chatId)) {
      await reply(chatId, "That command is only available in the admin chat.");
      return;
    }
    if (command === "/status") {
      await reply(chatId, await buildStatusText());
      return;
    }
    if (command === "/review") {
      await reply(chatId, `Review & connection: ${config.appPublicUrl}/#review`);
      return;
    }
    try {
      await runWhatsAppCommand("restart");
      await reply(
        chatId,
        `WhatsApp connector restart requested. If the saved session cannot reconnect, a fresh QR will appear in Review & connection for 60 seconds:\n${config.appPublicUrl}/#review\n\nThe QR is a login credential. Do not share it.`
      );
    } catch (error) {
      await reply(chatId, `Could not restart the WhatsApp connector: ${error.code || "error"}.`);
    }
    return;
  }

  if (isPrivate) {
    await reply(chatId, "Unknown command. Use /help.");
  }
}

export async function startTelegramBot() {
  if (!isTelegramConfigured()) return;
  let offset = readOffset();
  log.info("telegram_bot_started", { offset });
  while (true) {
    try {
      const data = await getTelegramUpdates(offset);
      if (!data?.ok) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        continue;
      }
      for (const update of data.result || []) {
        offset = Math.max(offset, Number(update.update_id) + 1);
        saveOffset(offset);
        const now = Date.now();
        const chatId = String(update?.message?.chat?.id || "");
        if (chatId) {
          const previous = lastCommandAt.get(chatId) || 0;
          if (now - previous < 500) continue;
          lastCommandAt.set(chatId, now);
        }
        await handleUpdate(update);
      }
    } catch (error) {
      log.warn("telegram_bot_poll_failed", { code: error.code || error.name });
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
}
