import { api } from "./api.js";
import { clear, el, relativeTime, toast } from "./ui.js";

let initialized = false;
let active = false;
let items = [];
let unread = 0;
let pollTimer = null;
let closeTimer = null;

function nodes() {
  return {
    button: document.getElementById("notificationButton"),
    count: document.getElementById("notificationCount"),
    panel: document.getElementById("notificationPanel"),
    list: document.getElementById("notificationList"),
    markAll: document.getElementById("notificationMarkAll"),
    close: document.getElementById("notificationClose")
  };
}

function setBadge() {
  const { button, count } = nodes();
  if (!button || !count) return;
  count.hidden = unread <= 0;
  count.textContent = unread > 99 ? "99+" : String(unread);
  button.classList.toggle("has-unread", unread > 0);
  button.setAttribute(
    "aria-label",
    unread > 0 ? `Notifications, ${unread} unread` : "Notifications"
  );
}

function openPanel() {
  const { button, panel } = nodes();
  if (!panel || !button) return;
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  panel.hidden = false;
  button.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => panel.classList.add("is-open"));
  refreshInbox();
}

function closePanel() {
  const { button, panel } = nodes();
  if (!panel || !button) return;
  button.setAttribute("aria-expanded", "false");
  panel.classList.remove("is-open");
  closeTimer = setTimeout(() => {
    panel.hidden = true;
    closeTimer = null;
  }, 180);
}

function togglePanel() {
  const { panel } = nodes();
  if (!panel) return;
  if (panel.hidden || !panel.classList.contains("is-open")) openPanel();
  else closePanel();
}

function render() {
  const { list } = nodes();
  if (!list) return;
  clear(list);
  if (!items.length) {
    list.appendChild(
      el("p", {
        class: "empty-state",
        text: "You're all caught up. Matches, mutual swaps, and roster updates land here."
      })
    );
  } else {
    for (const item of items) {
      list.appendChild(
        el(
          "button",
          {
            class: `notification-item${item.read ? " is-read" : ""}`,
            type: "button",
            onclick: () => openItem(item)
          },
          el("span", { class: "notification-item-title", text: item.title }),
          item.body ? el("span", { class: "notification-item-body", text: item.body }) : null,
          el("span", { class: "notification-item-time", text: relativeTime(item.createdAt) })
        )
      );
    }
  }
  setBadge();
}

async function openItem(item) {
  if (!item.read) {
    item.read = true;
    unread = Math.max(0, unread - 1);
    render();
    api.post(`/api/notifications/${item.id}/read`, {}).catch(() => {});
  }
  const link = String(item.link || "");
  const hashIndex = link.indexOf("#");
  if (hashIndex >= 0) {
    const hash = link.slice(hashIndex);
    if (location.hash !== hash) location.hash = hash;
  } else if (link) {
    window.location.href = link;
  }
  closePanel();
}

export async function refreshInbox() {
  if (!active) return;
  try {
    const data = await api.get("/api/notifications");
    items = data.notifications || [];
    unread = Number(data.unread || 0);
    render();
  } catch {
    // Keep the last known list; a transient failure should not blank the inbox.
  }
}

export function handleNotificationEvent() {
  if (!active) return;
  refreshInbox();
}

export function initInbox() {
  if (initialized) return;
  initialized = true;
  const ui = nodes();
  if (!ui.button) return;
  ui.button.addEventListener("click", (event) => {
    event.stopPropagation();
    togglePanel();
  });
  ui.close?.addEventListener("click", closePanel);
  ui.markAll?.addEventListener("click", async () => {
    try {
      await api.post("/api/notifications/read-all", {});
      items = items.map((item) => ({ ...item, read: true }));
      unread = 0;
      render();
    } catch (error) {
      toast(error?.message || "Could not mark notifications read.", "error");
    }
  });
  document.addEventListener("click", (event) => {
    const { panel, button } = nodes();
    if (!panel || panel.hidden) return;
    if (panel.contains(event.target) || button?.contains(event.target)) return;
    closePanel();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const { panel } = nodes();
    if (panel && !panel.hidden) closePanel();
  });
}

export function setInboxUser(user) {
  active = Boolean(user);
  if (!active) {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    items = [];
    unread = 0;
    render();
    closePanel();
    return;
  }
  refreshInbox();
  if (!pollTimer) {
    pollTimer = setInterval(() => {
      if (document.hidden) return;
      refreshInbox();
    }, 30000);
  }
}
