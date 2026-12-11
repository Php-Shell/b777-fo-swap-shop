import { api } from "./api.js";
import { setButtonBusy } from "./busy.js";
import { setFormError, toast } from "./ui.js";

let initialized = false;
let publicKey = null;
let busy = false;

function supported() {
  return Boolean(
    typeof window !== "undefined" &&
      "Notification" in window &&
      "serviceWorker" in navigator &&
      "PushManager" in window
  );
}

function nodes() {
  return {
    card: document.getElementById("browserNotificationsCard"),
    toggle: document.getElementById("browserNotificationsToggle"),
    test: document.getElementById("browserNotificationsTest"),
    status: document.getElementById("browserNotificationsStatus"),
    error: document.getElementById("browserNotificationsError")
  };
}

function setStatus(text) {
  const { status } = nodes();
  if (status) status.textContent = text;
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
}

async function ensureRegistration() {
  const existing = await navigator.serviceWorker.getRegistration();
  const registration =
    existing ||
    (await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }));
  try {
    await registration.update();
  } catch {
    // updates are best-effort
  }
  await navigator.serviceWorker.ready;
  return registration;
}

async function currentSubscription() {
  if (!supported()) return null;
  try {
    const registration = await ensureRegistration();
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export function initPushNotifications() {
  if (initialized) return;
  initialized = true;
  const { toggle, test } = nodes();
  if (!toggle) return;
  toggle.addEventListener("change", () => {
    if (busy) return;
    if (toggle.checked) void enablePush();
    else void disablePush();
  });
  test?.addEventListener("click", () => void sendTestPush());
}

export async function refreshPushSettings() {
  if (!initialized) initPushNotifications();
  const { toggle, test, error } = nodes();
  if (!toggle) return;
  setFormError(error, null);
  if (!supported()) {
    toggle.checked = false;
    toggle.disabled = true;
    if (test) test.hidden = true;
    setStatus("This browser does not support browser notifications.");
    return;
  }
  try {
    const config = await api.get("/api/push/config");
    publicKey = config.publicKey || null;
    if (!config.enabled || !publicKey) {
      toggle.checked = false;
      toggle.disabled = true;
      if (test) test.hidden = true;
      setStatus("Browser notifications are not available on this deployment.");
      return;
    }
    const subscription = await currentSubscription();
    const on = Boolean(subscription);
    toggle.disabled = false;
    toggle.checked = on;
    if (test) test.hidden = !on;
    if (on) setStatus("On for this device. Works even when CrewSouk is closed.");
    else if (Notification.permission === "denied") {
      setStatus("Notifications are blocked in your browser settings.");
    } else {
      setStatus("Off for this device.");
    }
  } catch {
    toggle.checked = false;
    toggle.disabled = false;
    setStatus("Could not check notification settings.");
  }
}

async function enablePush() {
  const { toggle, test, error } = nodes();
  if (!toggle) return;
  busy = true;
  toggle.disabled = true;
  setFormError(error, null);
  try {
    const config = await api.get("/api/push/config");
    publicKey = config.publicKey || null;
    if (!config.enabled || !publicKey) throw new Error("unavailable");
    if (Notification.permission === "default") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("blocked");
    }
    if (Notification.permission !== "granted") throw new Error("blocked");
    const registration = await ensureRegistration();
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
    }
    await api.post("/api/push/subscribe", { subscription: subscription.toJSON() });
    toggle.checked = true;
    if (test) test.hidden = false;
    setStatus("On for this device. Works even when CrewSouk is closed.");
    toast("Browser notifications are on for this device.");
  } catch (err) {
    toggle.checked = false;
    if (err?.message === "blocked") {
      setStatus("Notifications are blocked in your browser settings.");
      if (error) {
        error.textContent =
          "Allow notifications for CrewSouk in your browser settings, then try again.";
      }
    } else if (err?.message === "unavailable") {
      setStatus("Browser notifications are not available on this deployment.");
    } else {
      setStatus("Could not turn on browser notifications.");
      setFormError(error, err);
    }
  } finally {
    busy = false;
    toggle.disabled = false;
  }
}

async function disablePush() {
  const { toggle, test, error } = nodes();
  busy = true;
  toggle.disabled = true;
  setFormError(error, null);
  try {
    const registration = await ensureRegistration();
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await api
        .post("/api/push/unsubscribe", { endpoint: subscription.endpoint })
        .catch(() => {});
      await subscription.unsubscribe().catch(() => {});
    }
    toggle.checked = false;
    if (test) test.hidden = true;
    setStatus("Off for this device.");
  } catch (err) {
    toggle.checked = true;
    setFormError(error, err);
  } finally {
    busy = false;
    toggle.disabled = false;
  }
}

async function sendTestPush() {
  const { test, error } = nodes();
  setFormError(error, null);
  if (test) setButtonBusy(test, true, "Sending…");
  try {
    await api.post("/api/push/test", {});
    toast("Test notification sent. Check your notification tray.");
  } catch (err) {
    setFormError(error, err);
  } finally {
    if (test) setButtonBusy(test, false);
  }
}

// Turn notifications on after a user action that makes alerts useful (a roster
// is processed, a watchlist item is created). Best-effort: if the browser
// blocks the permission prompt this resolves false and the settings toggle
// keeps its real state.
export async function autoEnableNotifications() {
  if (!supported()) return false;
  if (!initialized) initPushNotifications();
  try {
    if (Notification.permission === "denied") return false;
    const existing = await currentSubscription();
    if (existing) {
      const { toggle, test } = nodes();
      if (toggle) toggle.checked = true;
      if (test) test.hidden = false;
      return true;
    }
    await enablePush();
    return Notification.permission === "granted" && Boolean(await currentSubscription());
  } catch {
    return false;
  }
}

export async function detachPushForLogout() {
  if (!supported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    await api
      .post("/api/push/unsubscribe", { endpoint: subscription.endpoint })
      .catch(() => {});
    await subscription.unsubscribe().catch(() => {});
  } catch {
    // Logging out must never be blocked by push cleanup.
  }
}
