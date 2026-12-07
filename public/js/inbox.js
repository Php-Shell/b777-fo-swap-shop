import { api } from "./api.js";
import { clear, el, formatDateTime, relativeTime, toast } from "./ui.js";

const H = 64;
const GAP = 10;
const PEEK = 14;
const SHOWN = 3;
const LEAVE_MS = 220;
const OPEN_MS = 200;
const MIN_FRAME = 120;
const FRAME_PAD = 16;

const ICONS = {
  success:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.4 12.4 2.4 2.4 4.8-5.3"/></svg>',
  info:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6h.01"/></svg>',
  warning:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 2.5 17.4A1.8 1.8 0 0 0 4 20h16a1.8 1.8 0 0 0 1.5-2.6L13.7 3.9a1.8 1.8 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 16.5h.01"/></svg>',
  error:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6"/><path d="m15 9-6 6"/></svg>'
};
const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>';

let initialized = false;
let active = false;
let items = [];
let unread = 0;
let pollTimer = null;
let closeTimer = null;
let isOpen = false;
let fanned = false;
let forceFanned = false;
let detailItem = null;
const cards = new Map();
const dismissing = new Set();

function nodes() {
  return {
    button: document.getElementById("notificationButton"),
    count: document.getElementById("notificationCount"),
    stack: document.getElementById("inboxToastStack"),
    scrim: document.getElementById("inboxToastScrim"),
    frame: document.getElementById("inboxToastFrame"),
    headCount: document.getElementById("inboxToastUnread"),
    markAll: document.getElementById("inboxToastMarkAll"),
    close: document.getElementById("inboxToastClose"),
    detail: document.getElementById("inboxDetail"),
    detailBack: document.getElementById("inboxDetailBack"),
    detailKind: document.getElementById("inboxDetailKind"),
    detailTime: document.getElementById("inboxDetailTime"),
    detailTitle: document.getElementById("inboxDetailTitle"),
    detailBody: document.getElementById("inboxDetailBody"),
    detailOpen: document.getElementById("inboxDetailOpen"),
    detailDone: document.getElementById("inboxDetailDone")
  };
}

function touchLike() {
  return Boolean(
    typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches
  );
}

function toastKind(item) {
  if (item.kind === "review") return "warning";
  if (
    item.kind === "match" ||
    item.kind === "mutual" ||
    item.kind === "roster" ||
    item.kind === "post"
  ) {
    return "success";
  }
  return "info";
}

function kindLabel(kind) {
  switch (kind) {
    case "match":
      return "Market match";
    case "mutual":
      return "Mutual match";
    case "roster":
      return "Roster update";
    case "post":
      return "Market update";
    case "review":
      return "Review needed";
    default:
      return "Notification";
  }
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

function updateHead() {
  const { headCount, markAll } = nodes();
  if (headCount) {
    headCount.hidden = unread <= 0;
    headCount.textContent = unread > 99 ? "99+" : String(unread);
  }
  if (markAll) markAll.hidden = unread <= 0;
}

function frameLayout(count, open) {
  const content = count
    ? open
      ? count * H + (count - 1) * GAP
      : H + (count - 1) * PEEK
    : H;
  const height = Math.max(MIN_FRAME, content + FRAME_PAD * 2);
  return { height, offset: (height - content) / 2 };
}

function place(index, count, open, offset) {
  const depth = Math.min(index, Math.max(0, count - 1));
  const y = open ? index * (H + GAP) : depth * PEEK;
  return { y: offset + y, scale: open ? 1 : 1 - depth * 0.05 };
}

function currentItem(item) {
  return items.find((entry) => entry.id === item.id) || item;
}

function createCard(item) {
  const kind = toastKind(item);
  const card = el("article", { class: "inbox-toast-card", dataset: { kind } });
  const icon = el("span", { class: "inbox-toast-icon", attrs: { "aria-hidden": "true" } });
  icon.innerHTML = ICONS[kind];
  const copy = el(
    "span",
    { class: "inbox-toast-copy" },
    el("strong", { class: "inbox-toast-title", text: item.title }),
    item.body ? el("span", { class: "inbox-toast-body", text: item.body }) : null,
    el("span", { class: "inbox-toast-time", text: relativeTime(item.createdAt) })
  );
  const actions = el("span", { class: "inbox-toast-actions" });
  const read = el("button", {
    class: "inbox-toast-open",
    type: "button",
    text: "Read",
    attrs: { "aria-label": `Read ${item.title}` }
  });
  read.addEventListener("click", (event) => {
    event.stopPropagation();
    openDetail(currentItem(item));
  });
  actions.appendChild(read);
  const dismiss = el("button", {
    class: "inbox-toast-x",
    type: "button",
    attrs: { "aria-label": `Dismiss ${item.title}` }
  });
  dismiss.innerHTML = CLOSE_ICON;
  dismiss.addEventListener("click", (event) => {
    event.stopPropagation();
    dismissItem(currentItem(item), card);
  });
  actions.appendChild(dismiss);
  card.append(icon, copy, actions);
  card.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    openDetail(currentItem(item));
  });
  return card;
}

function emptyCard() {
  const card = el("article", {
    class: "inbox-toast-card inbox-toast-empty",
    dataset: { kind: "success", front: "true" }
  });
  const icon = el("span", { class: "inbox-toast-icon", attrs: { "aria-hidden": "true" } });
  icon.innerHTML = ICONS.success;
  const copy = el(
    "span",
    { class: "inbox-toast-copy" },
    el("strong", { class: "inbox-toast-title", text: "You're all caught up" }),
    el("span", {
      class: "inbox-toast-body",
      text: "Matches, mutual swaps, and roster updates land here."
    })
  );
  const actions = el("span", { class: "inbox-toast-actions" });
  const close = el("button", {
    class: "inbox-toast-x",
    type: "button",
    attrs: { "aria-label": "Close notifications" }
  });
  close.innerHTML = CLOSE_ICON;
  close.addEventListener("click", (event) => {
    event.stopPropagation();
    closeStack();
  });
  actions.appendChild(close);
  card.append(icon, copy, actions);
  return card;
}

function visibleItems() {
  return items
    .filter((item) => !item.read && !dismissing.has(item.id))
    .slice(0, SHOWN);
}

function applyPositions() {
  const { stack, frame } = nodes();
  const visible = visibleItems();
  const open = fanned || forceFanned;
  const layout = frameLayout(visible.length, open);
  stack?.classList.toggle("is-fanned", open);
  if (frame) frame.style.height = `${layout.height}px`;
  visible.forEach((item, index) => {
    const card = cards.get(item.id);
    if (!card) return;
    const spot = place(index, visible.length, open, layout.offset);
    card.style.transform = `translateY(${spot.y}px) scale(${spot.scale})`;
    card.style.opacity = "1";
  });
}

function render() {
  const ui = nodes();
  if (!ui.frame) return;
  const visible = visibleItems();
  const visibleIds = new Set(visible.map((item) => item.id));

  for (const [id, card] of cards) {
    if (!visibleIds.has(id) && !dismissing.has(id)) {
      card.remove();
      cards.delete(id);
    }
  }

  ui.frame.querySelectorAll(".inbox-toast-empty").forEach((node) => node.remove());
  const count = visible.length;
  const open = fanned || forceFanned;
  const layout = frameLayout(count, open);
  ui.frame.style.height = `${layout.height}px`;
  ui.frame.classList.toggle("is-empty", count === 0);

  if (!count) {
    for (const [, card] of cards) card.remove();
    cards.clear();
    const empty = emptyCard();
    empty.style.transform = `translateY(${layout.offset}px)`;
    ui.frame.appendChild(empty);
    updateHead();
    setBadge();
    return;
  }

  const fresh = [];
  visible.forEach((item, index) => {
    let card = cards.get(item.id);
    const isNew = !card;
    if (!card) {
      card = createCard(item);
      cards.set(item.id, card);
      fresh.push(card);
    }
    card.dataset.index = String(index);
    if (index === 0) card.dataset.front = "true";
    else delete card.dataset.front;
    card.style.zIndex = String(count - index);
    if (isNew) {
      const spot = place(index, count, open, layout.offset);
      card.style.opacity = "0";
      card.style.transform = `translateY(${spot.y + 24}px) scale(1)`;
    }
  });

  for (const card of fresh) ui.frame.appendChild(card);
  requestAnimationFrame(() => applyPositions());
  updateHead();
  setBadge();
}

function setFanned(value) {
  fanned = value;
  applyPositions();
}

function openStack() {
  const ui = nodes();
  if (!ui.stack) return;
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  hideDetail();
  isOpen = true;
  forceFanned = touchLike();
  fanned = forceFanned;
  ui.stack.hidden = false;
  if (ui.scrim) ui.scrim.hidden = false;
  ui.button?.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => {
    ui.stack.classList.add("is-open");
    ui.scrim?.classList.add("is-open");
    refreshInbox();
  });
}

function closeStack() {
  const ui = nodes();
  if (!ui.stack) return;
  isOpen = false;
  hideDetail();
  ui.button?.setAttribute("aria-expanded", "false");
  ui.stack.classList.remove("is-open");
  ui.scrim?.classList.remove("is-open");
  closeTimer = setTimeout(() => {
    ui.stack.hidden = true;
    if (ui.scrim) ui.scrim.hidden = true;
    closeTimer = null;
  }, OPEN_MS);
}

function toggleStack() {
  const { stack } = nodes();
  if (!stack) return;
  if (stack.hidden || !stack.classList.contains("is-open")) openStack();
  else closeStack();
}

function markRead(item) {
  if (item.read) return;
  item.read = true;
  unread = Math.max(0, unread - 1);
  setBadge();
  updateHead();
  api.post(`/api/notifications/${item.id}/read`, {}).catch(() => {});
}

function openDetail(item) {
  const ui = nodes();
  if (!ui.detail || !ui.frame) return;
  markRead(item);
  detailItem = item;
  ui.frame.hidden = true;
  ui.detail.hidden = false;
  ui.stack?.classList.add("is-detail");
  ui.detailKind.textContent = kindLabel(item.kind);
  ui.detailKind.dataset.kind = toastKind(item);
  ui.detailTime.textContent = item.createdAt
    ? `${relativeTime(item.createdAt)} · ${formatDateTime(item.createdAt)}`
    : "";
  ui.detailTitle.textContent = item.title || "Notification";
  ui.detailBody.textContent = item.body || "";
  ui.detailBody.hidden = !item.body;
  ui.detailOpen.hidden = !item.link;
  ui.detail.scrollTop = 0;
  requestAnimationFrame(() => ui.detailBack?.focus());
}

function hideDetail() {
  const ui = nodes();
  detailItem = null;
  if (!ui.detail || !ui.frame) return;
  const wasOpen = !ui.detail.hidden;
  ui.detail.hidden = true;
  ui.frame.hidden = false;
  ui.stack?.classList.remove("is-detail");
  if (wasOpen) render();
  const { button } = nodes();
  if (isOpen) {
    requestAnimationFrame(() => button?.focus());
  }
}

function navigateToItem(item) {
  markRead(item);
  const link = String(item.link || "");
  closeStack();
  const hashIndex = link.indexOf("#");
  if (hashIndex >= 0) {
    const hash = link.slice(hashIndex);
    if (location.hash !== hash) location.hash = hash;
  } else if (link) {
    window.location.href = link;
  }
}

function dismissItem(item, card) {
  if (dismissing.has(item.id)) return;
  dismissing.add(item.id);
  card.classList.add("is-leaving");
  card.style.transform = "translateX(64px) scale(0.92)";
  card.style.opacity = "0";
  if (!item.read) {
    item.read = true;
    unread = Math.max(0, unread - 1);
    setBadge();
    updateHead();
  }
  api.post(`/api/notifications/${item.id}/read`, {}).catch(() => {});
  window.setTimeout(() => {
    card.remove();
    cards.delete(item.id);
    dismissing.delete(item.id);
    render();
  }, LEAVE_MS);
}

async function markAllRead() {
  try {
    await api.post("/api/notifications/read-all", {});
    items = items.map((item) => ({ ...item, read: true }));
    unread = 0;
    setBadge();
    updateHead();
    for (const [, card] of cards) {
      card.classList.add("is-leaving");
      card.style.transform = "translateX(64px) scale(0.92)";
      card.style.opacity = "0";
      card.style.pointerEvents = "none";
    }
    window.setTimeout(() => {
      for (const [, card] of cards) card.remove();
      cards.clear();
      render();
    }, LEAVE_MS);
  } catch (error) {
    toast(error?.message || "Could not mark notifications read.", "error");
  }
}

export async function refreshInbox() {
  if (!active) return;
  try {
    const data = await api.get("/api/notifications");
    if (!active) return;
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
    toggleStack();
  });
  ui.close?.addEventListener("click", closeStack);
  ui.scrim?.addEventListener("click", closeStack);
  ui.markAll?.addEventListener("click", markAllRead);
  ui.detailBack?.addEventListener("click", hideDetail);
  ui.detailDone?.addEventListener("click", hideDetail);
  ui.detailOpen?.addEventListener("click", () => {
    if (detailItem) navigateToItem(detailItem);
  });
  ui.stack?.addEventListener("pointerenter", () => setFanned(true));
  ui.stack?.addEventListener("pointerleave", () => {
    if (!forceFanned) setFanned(false);
  });
  ui.stack?.addEventListener("focusin", () => setFanned(true));
  ui.stack?.addEventListener("focusout", (event) => {
    if (!ui.stack?.contains(event.relatedTarget)) {
      if (!forceFanned) setFanned(false);
    }
  });
  document.addEventListener("click", (event) => {
    const { stack, button } = nodes();
    if (!stack || stack.hidden) return;
    const path = event.composedPath?.() || [];
    if (path.includes(stack) || (button && path.includes(button))) return;
    closeStack();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const { stack, detail } = nodes();
    if (!stack || stack.hidden) return;
    if (detail && !detail.hidden) hideDetail();
    else closeStack();
  });
}

export function setInboxUser(user) {
  active = Boolean(user);
  const { frame } = nodes();
  if (!active) {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    items = [];
    unread = 0;
    cards.clear();
    dismissing.clear();
    if (frame) clear(frame);
    closeStack();
    updateHead();
    setBadge();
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
