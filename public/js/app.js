import { api, setCsrfToken } from "./api.js";
import { setFormError, toast } from "./ui.js";
import { initMarket, refreshMarket } from "./market.js";
import { initRoster, refreshRoster } from "./roster.js";
import { initReview, refreshReview } from "./review.js";
import { initConnection, refreshConnection } from "./connection.js";

let currentUser = null;
let currentView = "market";
let eventSource = null;
let refreshTimer = null;
let modulesInitialized = false;

const VIEW_LOADERS = {
  market: () => refreshMarket(),
  roster: () => refreshRoster(),
  review: () => {
    refreshReview();
    refreshConnection();
  }
};

const allowedViews = () => {
  if (currentUser?.role === "admin") return new Set(["market", "roster", "review"]);
  return new Set(["market", "roster"]);
};

boot();

async function boot() {
  bindLogin();
  document.getElementById("logoutButton").addEventListener("click", logout);
  window.addEventListener("session-expired", handleSessionExpired);
  window.addEventListener("roster-selection-changed", () => {
    refreshMarket();
    refreshRoster();
  });
  window.addEventListener("data-changed", () => {
    scheduleRefresh(80);
    if (currentView === "review" && currentUser?.role === "admin") {
      refreshReview();
      refreshConnection(true);
    }
  });
  window.addEventListener("hashchange", () => {
    const hash = location.hash.replace(/^#/, "");
    if (allowedViews().has(hash)) setView(hash);
  });
  try {
    const session = await api.get("/api/session");
    setCsrfToken(session.csrfToken);
    if (session.user) {
      currentUser = session.user;
      enterApp(session);
    } else {
      showLogin();
    }
  } catch (error) {
    showLogin();
    setFormError(document.getElementById("loginError"), error);
  }
}

function bindLogin() {
  document.getElementById("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorNode = document.getElementById("loginError");
    setFormError(errorNode, null);
    const button = event.currentTarget.querySelector("button[type='submit']");
    button.disabled = true;
    try {
      const session = await api.login(
        document.getElementById("loginUsername").value.trim(),
        document.getElementById("loginPassword").value
      );
      setCsrfToken(session.csrfToken);
      currentUser = session.user;
      const fullSession = await api.get("/api/session");
      enterApp({ ...fullSession, user: session.user });
    } catch (error) {
      setFormError(errorNode, error);
    } finally {
      button.disabled = false;
    }
  });
}

function enterApp(session) {
  document.getElementById("loginShell").hidden = true;
  document.getElementById("appShell").hidden = false;
  document.getElementById("headerActions").hidden = false;
  document.getElementById("userChip").textContent = `${session.user.displayName} · ${session.user.role}`;
  const adminTab = document.querySelector(".tab.admin-only");
  adminTab.hidden = session.user.role !== "admin";
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.onclick = () => setView(tab.dataset.view);
  });
  startPolling();
  if (!modulesInitialized) {
    initMarket();
    initRoster();
    if (session.user.role === "admin") {
      initReview();
      initConnection();
    }
    modulesInitialized = true;
  }
  const requested = location.hash.replace(/^#/, "");
  const initial = allowedViews().has(requested) ? requested : "market";
  setView(initial);
  connectEvents();
  window.__swapFeatures = session.features || {};
}

function showLogin() {
  document.getElementById("appShell").hidden = true;
  document.getElementById("headerActions").hidden = true;
  document.getElementById("loginShell").hidden = false;
  closeEvents();
}

function setView(view) {
  if (!allowedViews().has(view)) view = "market";
  currentView = view;
  for (const section of document.querySelectorAll(".view")) section.hidden = true;
  const target = document.getElementById(`view-${view}`);
  if (target) target.hidden = false;
  for (const tab of document.querySelectorAll(".tab")) {
    if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  VIEW_LOADERS[view]?.();
}

let pollingTimer = null;

function startPolling() {
  if (pollingTimer) return;
  pollingTimer = setInterval(() => {
    if (!currentUser || document.hidden) return;
    VIEW_LOADERS[currentView]?.();
  }, 15000);
}

function scheduleRefresh(delay = 600) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    VIEW_LOADERS[currentView]?.();
    if (currentUser?.role === "admin" && currentView === "review") refreshConnection(true);
  }, delay);
}

function connectEvents() {
  closeEvents();
  if (!currentUser) return;
  eventSource = new EventSource("/api/events");
  eventSource.addEventListener("update", (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (data.type === "offer_approved") toast("An offer was approved and published.");
    if (data.type === "job_dead") toast("An OCR job failed after bounded retries.", "error");
    if (data.type === "source_processed" && data.payload?.needsReview) {
      toast("New upload processed and added to the review queue.");
    }
    scheduleRefresh();
  });
  eventSource.onerror = () => {
    scheduleRefresh(1800);
  };
}

function closeEvents() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

async function logout() {
  try {
    await api.post("/api/auth/logout", {});
  } catch {
    // ignore
  }
  currentUser = null;
  closeEvents();
  window.location.reload();
}

function handleSessionExpired() {
  if (!currentUser) return;
  currentUser = null;
  closeEvents();
  setCsrfToken(null);
  showLogin();
  toast("Session expired. Sign in again.", "error");
  const errorNode = document.getElementById("loginError");
  if (errorNode) errorNode.textContent = "Session expired. Sign in again.";
  const header = document.getElementById("userChip");
  if (header) header.textContent = "";
}

