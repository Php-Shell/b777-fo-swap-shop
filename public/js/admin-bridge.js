import { setCsrfToken } from "./api.js";
import { initReview, refreshReview } from "./review.js";
import { initAirlabs, refreshAirlabs } from "./airlabs.js";
import { initReferralTree } from "./referralTree.js";
import { initStats } from "./stats.js";
import { initAccounts } from "./accounts.js";
import { initSettings } from "./settings.js";
import { initConnection } from "./connection.js";

const started = { review: false, airlabs: false };

function safely(fn) {
  try {
    fn();
  } catch (error) {
    console.error("CrewSouk admin init failed", error);
  }
}

function init(view, token, user) {
  setCsrfToken(token || null);
  if (user) window.__swapUser = user;
  if (view === "review" && !started.review) {
    started.review = true;
    safely(initReview);
    safely(initReferralTree);
    safely(initStats);
    safely(initAccounts);
    safely(initSettings);
    safely(initConnection);
    refreshReview();
  }
  if (view === "airlabs" && !started.airlabs) {
    started.airlabs = true;
    safely(initAirlabs);
    refreshAirlabs();
  }
}

window.CrewSoukAdmin = {
  init,
  setToken(token) {
    setCsrfToken(token || null);
  },
  refresh(view) {
    if (view === "airlabs") refreshAirlabs();
    else refreshReview();
  }
};
