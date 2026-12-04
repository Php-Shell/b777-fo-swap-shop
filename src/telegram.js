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

export async function sendTelegramMessage(text) {
  if (!isTelegramConfigured()) return { sent: false, reason: "not_configured" };
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: config.telegramChatId,
          text: String(text || "").slice(0, 4000),
          disable_web_page_preview: true
        }),
        signal: AbortSignal.timeout(10_000)
      }
    );
    if (!response.ok) return { sent: false, reason: `telegram_http_${response.status}` };
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error.code || error.name || "telegram_send_failed" };
  }
}
