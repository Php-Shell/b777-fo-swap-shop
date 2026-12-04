import { api } from "./api.js";
import { clear, el, errorText, toast } from "./ui.js";

let bound = false;
let pollTimer = null;
let pendingLink = null;
let lastStatus = null;

function nodes() {
  return {
    card: document.getElementById("telegramCard"),
    status: document.getElementById("telegramStatusText"),
    error: document.getElementById("telegramError"),
    connect: document.getElementById("telegramConnectButton"),
    open: document.getElementById("telegramOpenButton"),
    refresh: document.getElementById("telegramRefreshButton"),
    disconnect: document.getElementById("telegramDisconnectButton")
  };
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function startPolling() {
  stopPolling();
  let attempts = 0;
  pollTimer = setInterval(async () => {
    attempts += 1;
    const status = await refreshTelegram();
    if (status?.linked || attempts >= 40) stopPolling();
  }, 3000);
}

export async function refreshTelegram() {
  const ui = nodes();
  if (!ui.card) return null;
  try {
    const status = await api.get("/api/auth/telegram/status");
    lastStatus = status;
    ui.card.hidden = !status.configured;
    if (ui.open) ui.open.hidden = !status.configured;
    if (!status.configured) return status;
    if (status.linked) {
      pendingLink = null;
      stopPolling();
      clear(ui.status);
      ui.status.append("Connected");
      if (status.username) ui.status.append(` as @${status.username}`);
      ui.status.append(". Alerts for your account will arrive here.");
      ui.connect.hidden = true;
      ui.disconnect.hidden = false;
      ui.refresh.hidden = true;
      if (ui.open) ui.open.textContent = "Open Telegram";
      ui.disconnect.disabled = false;
    } else {
      clear(ui.status);
      if (pendingLink) {
        ui.status.append("Finish in Telegram: ");
        ui.status.append(
          el("a", {
            href: pendingLink.url,
            target: "_blank",
            rel: "noopener",
            text: pendingLink.botUsername ? `Open @${pendingLink.botUsername}` : "Open Telegram"
          })
        );
        ui.status.append(". Press Start there. This page will update when connected.");
      } else {
        ui.status.append(
          "Not connected. Use Connect Telegram, then start the bot with the one-time link."
        );
      }
      ui.connect.hidden = false;
      ui.disconnect.hidden = true;
      ui.refresh.hidden = false;
      if (ui.open) ui.open.textContent = "Open Telegram";
      ui.connect.disabled = false;
    }
    if (ui.error) ui.error.textContent = "";
    return status;
  } catch (error) {
    ui.card.hidden = false;
    clear(ui.status);
    ui.status.append("Telegram status unavailable.");
    if (ui.error) ui.error.textContent = errorText(error);
    return null;
  }
}

async function openTelegramChat() {
  const ui = nodes();
  const popup = window.open("", "_blank");
  try {
    let url = null;
    if (lastStatus?.linked && lastStatus.botUsername) {
      url = `https://t.me/${lastStatus.botUsername}`;
    } else if (pendingLink?.url) {
      url = pendingLink.url;
    } else {
      const data = await api.post("/api/auth/telegram/link", {});
      if (data.linked) {
        popup?.close();
        await refreshTelegram();
        return;
      }
      pendingLink = { url: data.url, botUsername: data.botUsername };
      url = data.url;
      await refreshTelegram();
      startPolling();
    }
    if (popup) popup.location.href = url;
    else window.location.href = url;
  } catch (error) {
    popup?.close();
    if (ui.error) ui.error.textContent = errorText(error);
  }
}

export function initTelegram() {
  if (bound) return;
  bound = true;
  const ui = nodes();
  if (!ui.card) return;
  ui.connect.addEventListener("click", async () => {
    const errorNode = ui.error;
    if (errorNode) errorNode.textContent = "";
    ui.connect.disabled = true;
    try {
      const data = await api.post("/api/auth/telegram/link", {});
      if (data.linked) {
        await refreshTelegram();
        return;
      }
      pendingLink = { url: data.url, botUsername: data.botUsername };
      ui.connect.disabled = false;
      clear(ui.status);
      ui.status.append("Finish in Telegram: ");
      ui.status.append(
        el("a", {
          href: data.url,
          target: "_blank",
          rel: "noopener",
          text: data.botUsername ? `Open @${data.botUsername}` : "Open Telegram"
        })
      );
      ui.status.append(". Press Start there. This page will update when connected.");
      ui.refresh.hidden = false;
      startPolling();
    } catch (error) {
      if (errorNode) errorNode.textContent = errorText(error);
      ui.connect.disabled = false;
    }
  });
  if (ui.open) {
    ui.open.addEventListener("click", () => {
      ui.open.disabled = true;
      openTelegramChat().finally(() => {
        ui.open.disabled = false;
      });
    });
  }
  ui.refresh.addEventListener("click", () => refreshTelegram());
  ui.disconnect.addEventListener("click", async () => {
    ui.disconnect.disabled = true;
    try {
      await api.del("/api/auth/telegram/link");
      pendingLink = null;
      stopPolling();
      toast("Telegram disconnected.");
      await refreshTelegram();
    } catch (error) {
      if (ui.error) ui.error.textContent = errorText(error);
      ui.disconnect.disabled = false;
    }
  });
}
