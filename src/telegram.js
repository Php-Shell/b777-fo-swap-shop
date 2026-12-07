import { config } from "./config.js";

export function isTelegramConfigured() {
  return Boolean(config.telegramBotToken && config.telegramChatId);
}

export function buildReviewAlertTelegramText({ sourceId, reason, caption }) {
  const lines = ["Duty needs review", `Source: #${sourceId}`];
  if (reason) lines.push(`Reason: ${reason}`);
  if (caption) lines.push(`Message: ${String(caption).slice(0, 900)}`);
  lines.push("", `${config.appPublicUrl}/#review`);
  return lines.join("\n");
}

export function buildConnectionAlertTelegramText({ status, reason, attempts, disconnectedAt }) {
  const lines = ["WhatsApp connection lost", `Status: ${status || "disconnected"}`];
  if (reason) lines.push(`Reason: ${reason}`);
  if (disconnectedAt) lines.push(`Disconnected: ${disconnectedAt}`);
  if (attempts) lines.push(`Reconnect attempts: ${attempts}`);
  lines.push("", "Open Review & connection:", `${config.appPublicUrl}/#review`);
  return lines.join("\n");
}

function appBaseUrl() {
  return String(config.appPublicUrl || "").replace(/\/+$/, "");
}

export function webAppUrl(hash = "") {
  return `${appBaseUrl()}${hash ? `#${hash}` : ""}`;
}

export function telegramSettingsUrl() {
  return `${appBaseUrl()}/?focus=telegram#settings`;
}

export async function sendTelegramMessageTo(chatId, text, { replyMarkup } = {}) {
  if (!isTelegramConfigured()) return { sent: false, reason: "not_configured" };
  if (!chatId) return { sent: false, reason: "missing_chat_id" };
  try {
    const body = {
      chat_id: chatId,
      text: String(text || "").slice(0, 4000),
      disable_web_page_preview: true
    };
    if (replyMarkup) body.reply_markup = replyMarkup;
    const response = await fetch(
      `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000)
      }
    );
    if (!response.ok) return { sent: false, reason: `telegram_http_${response.status}` };
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error.code || error.name || "telegram_send_failed" };
  }
}

export async function answerTelegramCallback(callbackQueryId, text) {
  if (!isTelegramConfigured()) return { ok: false };
  if (!callbackQueryId) return { ok: false };
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${config.telegramBotToken}/answerCallbackQuery`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          callback_query_id: String(callbackQueryId),
          text: String(text || "").slice(0, 200)
        }),
        signal: AbortSignal.timeout(10_000)
      }
    );
    return { ok: response.ok };
  } catch {
    return { ok: false };
  }
}

export async function editTelegramMessageText(chatId, messageId, text, { replyMarkup } = {}) {
  if (!isTelegramConfigured()) return { ok: false, reason: "not_configured" };
  if (!chatId || !messageId) return { ok: false, reason: "missing_message" };
  try {
    const body = {
      chat_id: chatId,
      message_id: messageId,
      text: String(text || "").slice(0, 4000),
      disable_web_page_preview: true
    };
    if (replyMarkup) body.reply_markup = replyMarkup;
    const response = await fetch(
      `https://api.telegram.org/bot${config.telegramBotToken}/editMessageText`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000)
      }
    );
    if (!response.ok) return { ok: false, reason: `telegram_http_${response.status}` };
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error.code || error.name || "telegram_edit_failed" };
  }
}

export async function sendTelegramMessage(text) {
  return sendTelegramMessageTo(config.telegramChatId, text);
}

let cachedBotUsername = null;

export async function getTelegramBotUsername() {
  if (!isTelegramConfigured()) return null;
  if (cachedBotUsername) return cachedBotUsername;
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${config.telegramBotToken}/getMe`,
      { signal: AbortSignal.timeout(8_000) }
    );
    if (!response.ok) return null;
    const data = await response.json();
    if (data.ok && data.result?.username) {
      cachedBotUsername = data.result.username;
      return cachedBotUsername;
    }
    return null;
  } catch {
    return null;
  }
}

export async function downloadTelegramFile(fileId, maxBytes = config.maxUploadBytes) {
  if (!isTelegramConfigured()) return { ok: false, reason: "not_configured" };
  if (!fileId) return { ok: false, reason: "missing_file_id" };
  let filePath;
  try {
    const infoUrl = new URL(`https://api.telegram.org/bot${config.telegramBotToken}/getFile`);
    infoUrl.searchParams.set("file_id", String(fileId));
    const infoResponse = await fetch(infoUrl, { signal: AbortSignal.timeout(10_000) });
    if (!infoResponse.ok) return { ok: false, reason: `telegram_http_${infoResponse.status}` };
    const info = await infoResponse.json();
    if (!info.ok || !info.result?.file_path) return { ok: false, reason: "file_unavailable" };
    if (info.result.file_size && info.result.file_size > maxBytes) {
      return { ok: false, reason: "file_too_large" };
    }
    filePath = info.result.file_path;
  } catch (error) {
    return { ok: false, reason: error.code || error.name || "telegram_file_info_failed" };
  }
  try {
    const response = await fetch(
      `https://api.telegram.org/file/bot${config.telegramBotToken}/${filePath}`,
      { signal: AbortSignal.timeout(20_000) }
    );
    if (!response.ok) return { ok: false, reason: `telegram_http_${response.status}` };
    const length = Number(response.headers.get("content-length") || 0);
    if (length && length > maxBytes) return { ok: false, reason: "file_too_large" };
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) return { ok: false, reason: "file_too_large" };
    return { ok: true, buffer };
  } catch (error) {
    return { ok: false, reason: error.code || error.name || "telegram_download_failed" };
  }
}

export function buildPersonalRosterCompleteTelegramText({
  duties,
  needsReview,
  calendarRejected = false
}) {
  const lines = ["Private roster processed"];
  if (calendarRejected) {
    lines.push(
      "This screenshot is not a calendar view. Please upload the calendar view from your roster app."
    );
  } else if (needsReview || !duties) {
    lines.push("I could not read the roster confidently. Open My roster to check and correct any duty.");
  } else {
    lines.push(`Found ${duties} ${duties === 1 ? "duty" : "duties"}.`);
    lines.push("Open My roster to select the duties you want to offer.");
  }
  lines.push("Unknown or unpictured days are not treated as free days.");
  lines.push("", `${config.appPublicUrl}/#roster`);
  return lines.join("\n");
}

export function buildMarketPostResultTelegramText({ published, activeOffers, sourceId }) {
  const lines = [];
  if (published) {
    lines.push("Your swap post is live in Market.");
    if (activeOffers) lines.push(`${activeOffers} ${activeOffers === 1 ? "duty is" : "duties are"} visible now.`);
  } else {
    lines.push("Your swap post needs review before it can appear in Market.");
    lines.push("An admin will check the dates, route, and staff number.");
  }
  if (sourceId) lines.push(`Source: #${sourceId}`);
  lines.push("", `${config.appPublicUrl}/#market`);
  return lines.join("\n");
}

export async function getTelegramUpdates(offset) {
  if (!isTelegramConfigured()) return null;
  const url = new URL(`https://api.telegram.org/bot${config.telegramBotToken}/getUpdates`);
  url.searchParams.set("timeout", "25");
  url.searchParams.set("offset", String(offset || 0));
  url.searchParams.set("allowed_updates", JSON.stringify(["message", "callback_query"]));
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return { ok: false };
    return await response.json();
  } catch {
    return null;
  }
}
