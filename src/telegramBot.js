import { getDb, nowIso } from "./db.js";
import { log } from "./logger.js";
import { getTelegramUpdates, sendTelegramMessageTo } from "./telegram.js";
import { isTelegramConfigured } from "./telegram.js";
import { linkChatToUser, unlinkTelegramChat } from "./telegramLinks.js";

const OFFSET_KEY = "update_offset";
const lastCommandAt = new Map();

function reply(chatId, text) {
  return sendTelegramMessageTo(chatId, text);
}

function helpText() {
  return [
    "B777 FO Swap Market bot",
    "",
    "/start <code> connect this Telegram chat to your crew account",
    "/stop disconnect this chat",
    "/help show this message",
    "",
    "Create the link code in Settings → Telegram alerts in the web app."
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
      await reply(chatId, helpText());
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
