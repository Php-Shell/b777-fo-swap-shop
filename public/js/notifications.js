const STORAGE_KEY = "adminReviewNotifications";

let bound = false;
let isAdmin = false;
const recentSources = new Map();

function notificationsSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

function enabled() {
  return (
    isAdmin &&
    notificationsSupported() &&
    Notification.permission === "granted" &&
    localStorage.getItem(STORAGE_KEY) === "1"
  );
}

function statusNode() {
  return document.getElementById("notificationStatus");
}

function errorNode() {
  return document.getElementById("notificationError");
}

function setStatus(text) {
  const node = statusNode();
  if (node) node.textContent = text;
}

async function ensureServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register("/sw.js"));
  } catch {
    return null;
  }
}

async function showReviewNotification() {
  const title = "New duty needs review";
  const options = {
    body: "A new duty could not be published automatically. Open Review & connection.",
    icon: "/icons/icon-192.png?v=20261204",
    badge: "/icons/icon-192.png?v=20261204",
    tag: "crewsouk-review",
    data: { url: "/#review" }
  };
  const registration = await ensureServiceWorker();
  if (registration?.showNotification) {
    await registration.showNotification(title, options);
    return;
  }
  const notification = new Notification(title, options);
  notification.onclick = () => {
    window.focus();
    window.location.hash = "#review";
    notification.close();
  };
}

export function initAdminNotifications() {
  if (bound) return;
  bound = true;
  const toggle = document.getElementById("reviewNotificationsToggle");
  if (!toggle) return;
  toggle.addEventListener("change", async () => {
    const error = errorNode();
    if (error) error.textContent = "";
    if (!notificationsSupported()) {
      toggle.checked = false;
      if (error) error.textContent = "This browser does not support local notifications.";
      setStatus("Notifications are unavailable in this browser.");
      return;
    }
    if (!toggle.checked) {
      localStorage.removeItem(STORAGE_KEY);
      setStatus("Notifications are off on this device.");
      return;
    }
    let permission = Notification.permission;
    if (permission === "default") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      toggle.checked = false;
      localStorage.removeItem(STORAGE_KEY);
      if (error) error.textContent = "Notifications are blocked in your browser settings.";
      setStatus("Notifications are blocked for this site.");
      return;
    }
    localStorage.setItem(STORAGE_KEY, "1");
    await ensureServiceWorker();
    setStatus("Local alerts are on. The app must be running for local alerts; server emails work when it is closed.");
  });
}

export function syncAdminNotificationSettings(user) {
  isAdmin = user?.role === "admin";
  const card = document.getElementById("notificationCard");
  const toggle = document.getElementById("reviewNotificationsToggle");
  if (!card || !toggle) return;
  card.hidden = !isAdmin;
  if (!isAdmin) return;
  if (!notificationsSupported()) {
    toggle.disabled = true;
    toggle.checked = false;
    setStatus("This browser does not support local notifications.");
    return;
  }
  toggle.disabled = false;
  if (Notification.permission !== "granted") {
    localStorage.removeItem(STORAGE_KEY);
  }
  const on = enabled();
  toggle.checked = on;
  if (on) {
    setStatus("Local alerts are on. The app must be running for local alerts; server emails work when it is closed.");
  } else if (Notification.permission === "denied") {
    setStatus("Notifications are blocked for this site.");
  } else {
    setStatus("Off on this device.");
  }
}

export function handleAdminReviewEvent(data) {
  if (!enabled()) return;
  let sourceKey = null;
  if (data?.type === "source_needs_review" && data.entityType === "source") {
    sourceKey = `source:${data.entityId}`;
  } else if (data?.type === "offer_created" && data.payload?.status === "needs_review") {
    sourceKey = `source:${data.payload.sourceId || `offer:${data.entityId}`}`;
  }
  if (!sourceKey) return;
  const now = Date.now();
  if (recentSources.has(sourceKey) && now - recentSources.get(sourceKey) < 60_000) return;
  recentSources.set(sourceKey, now);
  if (recentSources.size > 200) {
    for (const [key, timestamp] of recentSources) {
      if (now - timestamp > 3_600_000) recentSources.delete(key);
    }
  }
  showReviewNotification().catch(() => {});
}
