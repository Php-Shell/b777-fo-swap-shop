import { api, setCsrfToken } from "./api.js";
import { initSectionAccordions } from "./accordion.js";
import { initReview, refreshReview } from "./review.js";
import { initReferralTree } from "./referralTree.js";
import { initStats } from "./stats.js";
import { initAccounts } from "./accounts.js";
import { initSettings } from "./settings.js";
import { initConnection } from "./connection.js";
import { initAirlabs, refreshAirlabs } from "./airlabs.js";

const view = new URLSearchParams(location.search).get("view") === "airlabs" ? "airlabs" : "review";
const reviewView = document.getElementById("view-review");
const airlabsView = document.getElementById("view-airlabs");
if (reviewView) reviewView.hidden = view !== "review";
if (airlabsView) airlabsView.hidden = view !== "airlabs";
document.title = view === "airlabs" ? "CrewSouk — Airlabs" : "CrewSouk — Review";

window.addEventListener("storage", (event) => {
  if (event.key !== "swap_theme") return;
  if (event.newValue !== "light" && event.newValue !== "dark") return;
  document.documentElement.dataset.theme = event.newValue;
  document.documentElement.style.colorScheme = event.newValue;
});

window.addEventListener("session-expired", () => {
  try {
    parent.postMessage({ type: "cs-admin-session-expired" }, location.origin);
  } catch {
    // ignore
  }
});

function showMessage(text) {
  const main = document.querySelector("main");
  if (!main) return;
  main.innerHTML = "";
  const card = document.createElement("div");
  card.className = "admin-block";
  card.textContent = text;
  main.appendChild(card);
}

function safe(fn) {
  try {
    fn();
  } catch (error) {
    console.error("CrewSouk admin init failed", error);
  }
}

try {
  const session = await api.get("/api/session");
  if (!session?.user || session.user.role !== "admin") {
    showMessage("Admin only. Sign in again to use these tools.");
  } else {
    setCsrfToken(session.csrfToken);
    window.__swapUser = session.user;
    if (view === "review") {
      safe(initReview);
      safe(initReferralTree);
      safe(initStats);
      safe(initAccounts);
      safe(initSettings);
      safe(initConnection);
      safe(() => initSectionAccordions("#view-review > .admin-block"));
      refreshReview();
    } else {
      safe(initAirlabs);
      safe(() => initSectionAccordions("#view-airlabs > .admin-block"));
      refreshAirlabs();
    }
  }
} catch (error) {
  showMessage(`Could not load the admin tools. ${error?.message || ""}`);
}
