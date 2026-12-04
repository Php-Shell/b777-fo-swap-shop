import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { getTelegramUpdates, sendTelegramMessageTo } from "./telegram.js";
import { isTelegramConfigured, downloadTelegramFile, answerTelegramCallback } from "./telegram.js";
import {
  isAdminTelegramChat,
  linkChatToUser,
  unlinkTelegramChat,
  userForTelegramChat
} from "./telegramLinks.js";
import { getWhatsAppAdminState, runWhatsAppCommand } from "./adapters/whatsapp/connector.js";
import { config } from "./config.js";
import { minimumVisibleDutyDate } from "./marketTime.js";
import { validateAndStoreImage } from "./media.js";
import { createSource, registerPersonalRoster } from "./ingest.js";
import { postPersonalRosterToMarket } from "./telegramPosts.js";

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
    "/preferences show your alert settings",
    "/mute pause alerts",
    "/unmute resume alerts",
    "/mode instant|digest|off choose alert style",
    "/quiet 22:00-07:00 set quiet hours, or /quiet off",
    "/list show this list of commands",
    "/help show this message"
  ];
  if (admin) {
    lines.push("", "Admin commands:", "/status market and connector status", "/review open Review & connection", "/qr request a fresh WhatsApp QR");
  }
  lines.push("", "Send one roster image to add it to your private roster. Only you can see it.");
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


function pickImageFile(message) {
  if (Array.isArray(message.photo) && message.photo.length) {
    const largest = message.photo[message.photo.length - 1];
    return { fileId: largest.file_id, fileSize: largest.file_size || null };
  }
  const doc = message.document;
  if (doc && typeof doc.mime_type === "string" && doc.mime_type.startsWith("image/")) {
    return { fileId: doc.file_id, fileSize: doc.file_size || null };
  }
  return null;
}

function isForwarded(message) {
  return Boolean(
    message.forward_origin ||
      message.forward_from ||
      message.forward_from_chat ||
      message.forward_date ||
      message.via_bot
  );
}

const IMAGE_ERROR_MESSAGES = {
  file_too_large: "That image is too large. Send a smaller screenshot.",
  invalid_file_signature: "That file is not a supported image.",
  unsupported_image_format: "Send a JPEG, PNG, or WebP image.",
  invalid_image: "That image could not be read. Try a clearer screenshot.",
  invalid_image_dimensions: "That image could not be read. Try a clearer screenshot.",
  image_pixel_limit: "That image has too many pixels. Send a smaller screenshot.",
  empty_file: "That image was empty. Please try again."
};

async function handleRosterUpload(message, chatId, isPrivate) {
  if (!isPrivate) {
    await reply(chatId, "Roster uploads are only accepted in a private chat.");
    return;
  }
  const user = userForTelegramChat(chatId);
  if (!user) {
    await reply(
      chatId,
      "Connect this chat to your account first. Open Settings → Telegram alerts in the web app, press Connect Telegram, then send /start <code>."
    );
    return;
  }
  if (isForwarded(message)) {
    await reply(chatId, "Please send the roster image directly from your gallery. Forwarded messages are not accepted.");
    return;
  }
  const media = pickImageFile(message);
  if (!media) {
    await reply(chatId, "Send one roster image as a photo or image file. Other file types are not accepted.");
    return;
  }
  if (media.fileSize && media.fileSize > config.maxUploadBytes) {
    await reply(chatId, "That image is too large. Send a smaller screenshot.");
    return;
  }
  const download = await downloadTelegramFile(media.fileId);
  if (!download.ok) {
    await reply(
      chatId,
      download.reason === "file_too_large"
        ? "That image is too large. Send a smaller screenshot."
        : "I could not download that image. Please try again."
    );
    return;
  }
  let stored;
  try {
    stored = await validateAndStoreImage(download.buffer);
  } catch (error) {
    await reply(chatId, IMAGE_ERROR_MESSAGES[error.code] || "That image could not be read. Try a clearer screenshot.");
    return;
  }
  const caption = String(message.caption || "").slice(0, 1200);
  const occurredAt = message.date ? new Date(message.date * 1000).toISOString() : nowIso();
  const created = createSource({
    adapter: "manual",
    groupKey: `personal:${user.id}`,
    groupName: "Private roster upload",
    externalMessageId: `telegram:${chatId}:${message.message_id}`,
    senderKey: `personal:${user.id}`,
    senderLabel: "Private roster",
    occurredAt,
    caption,
    media: stored,
    sourceKind: "personal",
    ownerUserId: user.id
  });
  if (created.inserted) {
    registerPersonalRoster(created.sourceId, user.id);
    await reply(
      chatId,
      "Roster received. I am reading it now and will reply when it is ready. Only you can see this roster."
    );
    log.info("telegram_roster_queued", { userId: user.id, sourceId: created.sourceId });
  } else {
    await reply(chatId, "I already have that roster image. No need to send it again.");
  }
}

async function handleCallback(query) {
  const callbackId = query?.id;
  const message = query?.message;
  const chatId = String(message?.chat?.id || query?.from?.id || "");
  const isPrivate = message ? message.chat.type === "private" : true;
  const [action, rawId] = String(query?.data || "").split(":");
  if (action !== "post_market") {
    await answerTelegramCallback(callbackId, "Unknown action.");
    return;
  }
  if (!isPrivate) {
    await answerTelegramCallback(callbackId, "This action is only available in a private chat.");
    return;
  }
  const user = userForTelegramChat(chatId);
  if (!user) {
    await answerTelegramCallback(callbackId, "Connect this chat to your account first.");
    return;
  }
  const result = postPersonalRosterToMarket({ userId: user.id, sourceId: rawId });
  if (!result.ok) {
    const messages = {
      source_not_found: "That roster could not be found.",
      not_owner: "That roster is not yours to post.",
      not_personal: "Only a private roster can be posted.",
      media_unavailable: "That image is no longer available. Send it again.",
      caption_required: "Add a caption describing the swap before posting.",
      no_duties: "No duties were found in that roster, so there is nothing to post.",
      already_posted: "Already posted to Market."
    };
    await answerTelegramCallback(callbackId, messages[result.error] || "Could not post that swap.");
    return;
  }
  await answerTelegramCallback(callbackId, "Posted to Market. Checking it now.");
  await reply(
    chatId,
    "Swap post queued. Normal OCR, review, and publish rules apply. I will reply when it is live or needs review."
  );
  log.info("telegram_market_post_queued", { userId: user.id, sourceId: result.marketSourceId });
}

function digestClock() {
  return `${String(config.telegramDigestHour).padStart(2, "0")}:00`;
}

function modeText(mode) {
  if (mode === "digest") {
    return `Alerts: daily digest. Matches are collected and sent at ${digestClock()} Dubai time.`;
  }
  if (mode === "off") {
    return "Alerts: off. Use /unmute to turn them back on.";
  }
  return "Alerts: instant. Matches arrive as they are published, except during quiet hours.";
}

function quietText(link) {
  if (!link.quiet_start || !link.quiet_end) {
    return "Quiet hours: off. Set your own with /quiet 22:00-07:00.";
  }
  return `Quiet hours: ${link.quiet_start}–${link.quiet_end} Dubai time. Change them with /quiet 22:00-07:00 or turn off with /quiet off.`;
}

function preferencesText(link) {
  return [
    "Your alert settings",
    "",
    modeText(link.alerts_mode || "instant"),
    quietText(link),
    "",
    `Digest time: ${digestClock()} Dubai time.`,
    "",
    "Commands: /mute, /unmute, /mode instant|digest|off, /quiet 22:00-07:00, /quiet off"
  ].join("\n");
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
  if (update?.callback_query) {
    await handleCallback(update.callback_query);
    return;
  }
  const message = update?.message;
  if (!message?.chat) return;
  const chatId = String(message.chat.id);
  const isPrivate = message.chat.type === "private";
  const text = String(message.text || "").trim();
  const [rawCommand, ...args] = text ? text.split(/\s+/) : [""];
  const command = String(rawCommand || "").split("@")[0].toLowerCase();
  const username = message.from?.username || "";

  const hasImage = Array.isArray(message.photo) || message.document;
  if (!command.startsWith("/") && (hasImage || isForwarded(message))) {
    await handleRosterUpload(message, chatId, isPrivate);
    return;
  }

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

  if (["/help", "/list", "/start"].includes(command)) {
    if (!isPrivate) {
      await reply(chatId, "Telegram linking is private. Open a private chat with me.");
      return;
    }
    if (command === "/help" || command === "/list") {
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

  if (["/preferences", "/mute", "/unmute", "/mode", "/quiet"].includes(command)) {
    if (!isPrivate) {
      await reply(chatId, "Alert settings are only available in a private chat.");
      return;
    }
    const db = getDb();
    const link = db.prepare("SELECT * FROM telegram_links WHERE chat_id = ?").get(chatId);
    if (!link) {
      await reply(
        chatId,
        "Connect this chat to your account first. Open Settings → Telegram alerts in the web app, press Connect Telegram, then send /start <code>."
      );
      return;
    }
    if (command === "/mute") {
      db.prepare("UPDATE telegram_links SET alerts_mode = 'off' WHERE chat_id = ?").run(chatId);
      await reply(chatId, "Alerts paused. Use /unmute to turn them back on.");
      return;
    }
    if (command === "/unmute") {
      db.prepare("UPDATE telegram_links SET alerts_mode = 'instant' WHERE chat_id = ?").run(chatId);
      await reply(chatId, modeText("instant"));
      return;
    }
    if (command === "/mode") {
      const mode = String(args[0] || "").toLowerCase();
      if (!["instant", "digest", "off"].includes(mode)) {
        await reply(chatId, "Use /mode instant, /mode digest, or /mode off.");
        return;
      }
      db.prepare("UPDATE telegram_links SET alerts_mode = ? WHERE chat_id = ?").run(mode, chatId);
      await reply(chatId, modeText(mode));
      return;
    }
    if (command === "/quiet") {
      const value = String(args[0] || "").toLowerCase();
      if (!value) {
        await reply(chatId, quietText(link));
        return;
      }
      if (value === "off") {
        db.prepare(
          "UPDATE telegram_links SET quiet_start = NULL, quiet_end = NULL WHERE chat_id = ?"
        ).run(chatId);
        await reply(chatId, "Quiet hours off. Alerts will arrive as they are published.");
        return;
      }
      const match = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
      if (!match) {
        await reply(chatId, "Use /quiet 22:00-07:00 or /quiet off.");
        return;
      }
      const start = `${match[1]}:${match[2]}`;
      const end = `${match[3]}:${match[4]}`;
      if (start === end) {
        await reply(chatId, "Quiet hours need a start and end that differ.");
        return;
      }
      db.prepare(
        "UPDATE telegram_links SET quiet_start = ?, quiet_end = ? WHERE chat_id = ?"
      ).run(start, end, chatId);
      await reply(
        chatId,
        `Quiet hours set to ${start}–${end} Dubai time. Fits are collected into the next digest.`
      );
      return;
    }
    await reply(chatId, preferencesText(link));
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
        const chatId = String(
          update?.message?.chat?.id ||
            update?.callback_query?.message?.chat?.id ||
            update?.callback_query?.from?.id ||
            ""
        );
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
