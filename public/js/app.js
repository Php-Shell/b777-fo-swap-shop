import { api, setCsrfToken } from "./api.js";
import {
  biometricAutofillAvailable,
  biometricLabel,
  biometricPlatformAvailable,
  biometricsSupported,
  cancelBiometricPrompt,
  conditionalBiometricLogin,
  loginWithBiometric
} from "./webauthn.js";
import { initInstallBanner } from "./install.js";
import { initLayoverLoopPromo } from "./promo.js";
import { clientMetadata } from "./client.js";
import { refreshDevices } from "./devices.js";
import { initTelegram, refreshTelegram } from "./telegram.js";
import { handleNotificationEvent, initInbox, setInboxUser } from "./inbox.js";
import {
  detachPushForLogout,
  initPushNotifications,
  refreshPushSettings
} from "./push.js";
import { setFormError, toast, userChipLabel } from "./ui.js";
import { initMarket, refreshMarket } from "./market.js";
import { initRoster, refreshRoster } from "./roster.js";
import { initReview, refreshReview } from "./review.js";
import { initConnection, refreshConnection } from "./connection.js";
import { initAccounts, refreshAccounts } from "./accounts.js";
import { initSettings, refreshSettings } from "./settings.js";
import { initStats, refreshStats } from "./stats.js";
import { initReferralTree, refreshReferralTree } from "./referralTree.js";
import { initAirlabs, refreshAirlabs } from "./airlabs.js";
import { initChains, refreshChains, resetChains } from "./chains.js";
import { initSectionAccordions } from "./accordion.js";
import { enhancePasswordFields, passwordProblem } from "./passwords.js";
import { initReferral, setReferralAccount } from "./referral.js";
import { initInfoBubbles } from "./info.js";
import { renderFreezeCard } from "./freeze.js";
import { initDatePickers } from "./datepicker.js";
import { initRosterDrops } from "./rosterDrop.js";
import { initOnboarding } from "./onboarding.js";
import { applyBillingState, initBilling } from "./billing.js";
import { setButtonBusy } from "./busy.js";
import { showBiometricSignup } from "./biometricSignup.js";
import { initTheme } from "./theme.js";
import { animateNavIn, animateNavOut, animateView, initMotion } from "./motion.js";

const canonicalHost = "crewsouk.app";
const hostname = location.hostname.toLowerCase();
if (
  hostname === "www.crewsouk.app" ||
  hostname === "b777-fo-swap-shop.netlify.app"
) {
  location.replace(
    `https://${canonicalHost}${location.pathname}${location.search}${location.hash}`
  );
}

let currentUser = null;
let staffGateBound = false;
let currentView = "market";
let eventSource = null;
let refreshTimer = null;
let modulesInitialized = false;
let billingRefreshBound = false;

const VIEW_LOADERS = {
  market: () => refreshMarket(),
  roster: () => refreshRoster(),
  settings: () => {
    refreshRoster();
    refreshDevices();
    refreshTelegram();
    refreshPushSettings();
  },
  review: () => {
    refreshReview();
    refreshReferralTree();
    refreshStats(true);
    refreshAccounts();
    refreshSettings(true);
    refreshConnection();
  },
  airlabs: () => refreshAirlabs(),
  chains: () => refreshChains()
};

const allowedViews = () => {
  if (currentUser?.role === "admin") {
    return new Set(["market", "roster", "chains", "settings", "review", "airlabs"]);
  }
  return new Set(["market", "roster", "chains", "settings"]);
};

boot();

function focusTelegramCard() {
  setView("settings");
  setTimeout(() => {
    const card = document.getElementById("telegramCard");
    if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.add("is-highlighted");
    setTimeout(() => card.classList.remove("is-highlighted"), 2800);
  }, 160);
}

function initConnectionStatus() {
  const banner = document.getElementById("offlineBanner");
  if (!banner) return;
  const sync = () => {
    banner.hidden = navigator.onLine;
  };
  window.addEventListener("online", () => {
    sync();
    if (!currentUser) return;
    toast("Back online. Refreshing the current view.");
    VIEW_LOADERS[currentView]?.();
  });
  window.addEventListener("offline", sync);
  sync();
}

function initFloatingNav() {
  const tabs = document.querySelector(".tabs");
  const sentinel = document.getElementById("tabsSentinel");
  if (!tabs || !sentinel) return;
  const measure = () => {
    const wasBottom = document.body.classList.contains("nav-bottom");
    if (wasBottom) tabs.style.visibility = "hidden";
    if (wasBottom) document.body.classList.remove("nav-bottom");
    const style = getComputedStyle(tabs);
    const flow = tabs.offsetHeight + (parseFloat(style.marginBottom) || 0);
    document.documentElement.style.setProperty("--tabs-flow", `${Math.round(flow)}px`);
    if (wasBottom) {
      document.body.classList.add("nav-bottom");
      tabs.style.visibility = "";
    }
    updateTabIndicator(true);
  };
  window.__measureTabsFlow = measure;
  measure();
  window.addEventListener("resize", measure);
  window.addEventListener("resize", () => updateTabIndicator(true));

  let targetBottom = document.body.classList.contains("nav-bottom");
  let animating = false;
  const run = () => {
    const isBottom = document.body.classList.contains("nav-bottom");
    if (targetBottom === isBottom) {
      animating = false;
      return;
    }
    animating = true;
    if (targetBottom) {
      animateNavOut(tabs, () => {
        document.body.classList.add("nav-bottom");
        updateTabIndicator();
        animateNavIn(tabs, {
          centered: true,
          onComplete: () => {
            animating = false;
            run();
          }
        });
      });
    } else {
      animateNavOut(tabs, () => {
        document.body.classList.remove("nav-bottom");
        updateTabIndicator();
        animateNavIn(tabs, {
          centered: false,
          onComplete: () => {
            animating = false;
            run();
          }
        });
      });
    }
  };
  const setBottom = (bottom) => {
    if (bottom === targetBottom) return;
    targetBottom = bottom;
    if (!animating) run();
  };
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      ([entry]) => {
        // The first callback can fire before layout settles (scrollY 0). Never
        // collapse the bar while the page is at the top.
        setBottom(!entry.isIntersecting && window.scrollY > 0);
      },
      { rootMargin: "-1px 0px 0px 0px", threshold: 0 }
    );
    observer.observe(sentinel);
  }
}

function updateTabIndicator(snap = false) {
  const tabs = document.querySelector(".tabs");
  if (!tabs) return;
  let indicator = tabs.querySelector(".tab-indicator");
  const created = !indicator;
  if (created) {
    indicator = document.createElement("span");
    indicator.className = "tab-indicator";
    indicator.setAttribute("aria-hidden", "true");
    tabs.prepend(indicator);
  }
  const active = tabs.querySelector('.tab[aria-current="page"]');
  if (!active || active.hidden) {
    indicator.style.opacity = "0";
    return;
  }
  if (created || snap) indicator.style.transition = "none";
  indicator.style.opacity = "1";
  indicator.style.width = `${active.offsetWidth}px`;
  indicator.style.height = `${active.offsetHeight}px`;
  indicator.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  if (created || snap) {
    void indicator.offsetWidth;
    requestAnimationFrame(() => {
      indicator.style.transition = "";
    });
  }
}

async function boot() {
  initMotion();
  initTheme();
  initDatePickers();
  initFloatingNav();
  initInstallBanner();
  initLayoverLoopPromo();
  initConnectionStatus();
  initInbox();
  initPushNotifications();
  initTelegram();
  enhancePasswordFields();
  initInfoBubbles();
  bindLogin();
  initRosterDrops();
  bindStaffGate();
  bindStaffNumberInputs();
  document.getElementById("logoutButton").addEventListener("click", logout);
  document.getElementById("settingsButton").addEventListener("click", () => setView("settings"));
  document.getElementById("backToRosterFromSettings").addEventListener("click", () => setView("roster"));
  window.addEventListener("session-expired", handleSessionExpired);
  window.addEventListener("api-mutation-busy", (event) => {
    const bar = document.getElementById("globalActivity");
    if (!bar) return;
    const active = Number(event.detail?.count || 0) > 0;
    bar.classList.toggle("is-active", active);
    bar.setAttribute("aria-hidden", active ? "false" : "true");
  });
  window.addEventListener("roster-selection-changed", () => {
    refreshMarket();
    refreshRoster();
  });
  window.addEventListener("roster-duty-saved", () => {
    refreshMarket();
  });
  window.addEventListener("data-changed", () => {
    scheduleRefresh(80);
    if (currentView === "review" && currentUser?.role === "admin") {
      refreshReview();
      refreshReferralTree();
      refreshStats(true);
      refreshAccounts(true);
      refreshSettings(true);
      refreshConnection(true);
    }
  });
  window.addEventListener("hashchange", () => {
    const hash = location.hash.replace(/^#/, "");
    if (allowedViews().has(hash)) setView(hash);
  });
  window.addEventListener("crewsouk:navigate", (event) => {
    const view = event.detail?.view;
    if (allowedViews().has(view)) setView(view);
  });
  window.addEventListener("crewsouk:billing-updated", () => {
    refreshMarket();
    refreshRoster();
    connectEvents();
  });
  window.addEventListener("open-telegram-settings", focusTelegramCard);
  const invite = readInviteLink();
  const reset = readResetLink();
  try {
    const session = await api.get("/api/session");
    setCsrfToken(session.csrfToken);
    if (reset) {
      showLogin();
      applyResetLink(reset);
    } else if (session.user) {
      currentUser = session.user;
      enterApp(session);
    } else {
      showLogin();
      if (invite) applyInvite(invite);
    }
  } catch (error) {
    showLogin();
    if (reset) applyResetLink(reset);
    else if (invite) applyInvite(invite);
    setFormError(document.getElementById("loginError"), error);
  }
}

function readResetLink() {
  const url = new URL(location.href);
  const pathMatch = url.pathname.match(/^\/reset\/([^/]+)\/?$/i);
  let rawCode = pathMatch ? pathMatch[1] : url.searchParams.get("reset") || "";
  try {
    rawCode = decodeURIComponent(rawCode);
  } catch {
    return null;
  }
  const code = rawCode.trim().toUpperCase();
  if (!/^RST-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return null;
  const username = (url.searchParams.get("u") || url.searchParams.get("username") || "")
    .trim()
    .slice(0, 64);
  return { code, username };
}

function applyResetLink({ code, username }) {
  const codeInput = document.getElementById("resetCode");
  const usernameInput = document.getElementById("resetUsername");
  if (!codeInput || !usernameInput) return;
  usernameInput.value = username;
  codeInput.value = code;
  setAuthMode("reset");
  const intro = document.getElementById("loginIntro");
  if (intro) {
    intro.textContent = username
      ? `Reset link ready for ${username}. Choose a new password — the reset code from the email is already filled in.`
      : "Reset link ready. Choose a new password — the reset code from the email is already filled in.";
  }
  const cleanPath = location.pathname.startsWith("/reset/") ? "/" : location.pathname;
  const clean = new URL(location.href);
  clean.pathname = cleanPath;
  clean.searchParams.delete("reset");
  clean.searchParams.delete("u");
  clean.searchParams.delete("username");
  clean.hash = "";
  history.replaceState(null, "", `${clean.pathname}${clean.search}${clean.hash}`);
  requestAnimationFrame(() => {
    (username ? document.getElementById("resetPassword") : usernameInput).focus();
  });
}

function syncPasswordRequirements(inputId, listId) {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  if (!input || !list) return;
  const value = input.value || "";
  const mark = (key, ok) => {
    const item = list.querySelector(`[data-req="${key}"]`);
    if (item) item.classList.toggle("ok", ok);
  };
  mark("length", value.length >= 8);
  mark("letter", /[A-Za-z]/.test(value));
  mark("number", /[0-9]/.test(value));
}

function resetRequirements() {
  syncPasswordRequirements("resetPassword", "resetPasswordRequirements");
}

function registerRequirements() {
  syncPasswordRequirements("registerPassword", "registerPasswordRequirements");
}

let resetSuccessBound = false;
function showResetSuccess() {
  const modal = document.getElementById("resetSuccessModal");
  if (!modal) {
    setAuthMode("login");
    return;
  }
  modal.hidden = false;
  for (const node of modal.querySelectorAll(
    ".reset-success-mark, .reset-success-ring, .reset-success-tick"
  )) {
    node.style.animation = "none";
    void node.getBoundingClientRect();
    node.style.animation = "";
  }
  if (!resetSuccessBound) {
    resetSuccessBound = true;
    document.getElementById("resetSuccessContinue")?.addEventListener("click", () => {
      modal.hidden = true;
      setAuthMode("login");
    });
    modal.addEventListener("click", (event) => {
      if (event.target === modal) {
        modal.hidden = true;
        setAuthMode("login");
      }
    });
  }
}

function readInviteLink() {
  const url = new URL(location.href);
  const pathMatch = url.pathname.match(/^\/invite\/([^/]+)\/?$/i);
  let rawCode = pathMatch ? pathMatch[1] : url.searchParams.get("invite") || "";
  try {
    rawCode = decodeURIComponent(rawCode);
  } catch {
    return null;
  }
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(code)) return null;
  const staff = (url.searchParams.get("staff") || "").trim();
  return { code, staff: /^\d{6}$/.test(staff) ? staff : "" };
}

function applyInvite({ code, staff }) {
  const codeInput = document.getElementById("registerInviteCode");
  const staffInput = document.getElementById("registerUsername");
  if (!codeInput || !staffInput) return;
  codeInput.value = code;
  if (staff) staffInput.value = staff;
  setAuthMode("register");
  const intro = document.getElementById("loginIntro");
  if (intro) {
    intro.textContent = staff
      ? "You're invited. Choose a password to set up your account — your invitation code and staff number from the email are already filled in."
      : "You're invited. Choose a password to set up your account — your invitation code from the email is already filled in.";
  }
  const notice = document.getElementById("registerInviteNotice");
  if (notice) notice.hidden = false;
  const cleanPath = location.pathname.startsWith("/invite/") ? "/" : location.pathname;
  const clean = new URL(location.href);
  clean.pathname = cleanPath;
  clean.searchParams.delete("invite");
  clean.searchParams.delete("staff");
  clean.hash = "";
  history.replaceState(null, "", `${clean.pathname}${clean.search}${clean.hash}`);
  requestAnimationFrame(() => {
    (staff ? document.getElementById("registerPassword") : staffInput).focus();
  });
}

function setAuthMode(mode) {
  if (mode !== "login") cancelBiometricPrompt();
  const title = document.getElementById("loginTitle");
  const intro = document.getElementById("loginIntro");
  const authLinks = document.getElementById("authLinks");
  const loginForm = document.getElementById("loginForm");
  const registerForm = document.getElementById("registerForm");
  const resetForm = document.getElementById("resetForm");
  loginForm.hidden = mode !== "login";
  registerForm.hidden = mode !== "register";
  resetForm.hidden = mode !== "reset";
  if (authLinks) authLinks.hidden = mode !== "login";
  if (mode === "register") {
    title.textContent = "Create crew account";
    intro.textContent =
      "Registration is invitation-only. Enter your invitation code and six-digit staff number to create your account.";
  } else if (mode === "reset") {
    title.textContent = "Reset password";
    intro.textContent =
      "Use the one-time reset code from your admin to set a new password. Reset codes expire after 30 minutes.";
  } else {
    title.textContent = "Sign in";
    intro.textContent =
      "Invitation-only market for B777 first officers. Sign in, or redeem an invitation to join. We’re between us.";
  }
  for (const node of [document.getElementById("loginError"), document.getElementById("registerError"), document.getElementById("resetError")]) {
    if (node) node.textContent = "";
  }
}

function bindLogin() {
  const usernameInput = document.getElementById("loginUsername");
  const remembered = localStorage.getItem("lastUsername");
  if (usernameInput && remembered && /^\d{6}$/.test(remembered) && !usernameInput.value) {
    usernameInput.value = remembered;
  }
  const biometricButton = document.getElementById("biometricLoginButton");
  const biometricHint = document.getElementById("biometricLoginHint");

  const finishLogin = async (session, usedUsername = "") => {
    setCsrfToken(session.csrfToken);
    currentUser = session.user;
    const saved =
      usedUsername || session.user?.staffNumber || session.user?.username || "";
    if (saved) localStorage.setItem("lastUsername", saved);
    const fullSession = await api.get("/api/session");
    enterApp({ ...fullSession, user: session.user });
  };

  const startConditionalBiometric = async () => {
    if (!(await biometricAutofillAvailable())) return;
    if (currentUser || document.getElementById("loginForm").hidden) return;
    try {
      const session = await conditionalBiometricLogin();
      if (currentUser || document.getElementById("loginForm").hidden) return;
      await finishLogin(session);
    } catch {
      // Passkey autofill is an enhancement; the explicit button remains.
    }
  };

  if (biometricsSupported()) {
    const label = biometricLabel();
    biometricHint.textContent = `Enter your staff number, then use ${label}. Password sign-in stays available.`;
    void biometricPlatformAvailable()
      .then((available) => {
        if (!available) return;
        biometricButton.hidden = false;
        biometricHint.hidden = false;
        biometricButton.textContent = `Use ${label}`;
        void startConditionalBiometric();
      })
      .catch(() => {});
  }

  biometricButton.addEventListener("click", async () => {
    const errorNode = document.getElementById("loginError");
    setFormError(errorNode, null);
    const username = document.getElementById("loginUsername").value.trim();
    if (!username) {
      errorNode.textContent = "Enter your staff number first.";
      document.getElementById("loginUsername").focus();
      return;
    }
    cancelBiometricPrompt();
    setButtonBusy(biometricButton, true, "Waiting for biometrics…");
    try {
      const session = await loginWithBiometric(username);
      await finishLogin(session, username);
    } catch (error) {
      setFormError(errorNode, error);
    } finally {
      setButtonBusy(biometricButton, false);
    }
  });
  document.getElementById("showRegisterButton").addEventListener("click", () => setAuthMode("register"));
  document.getElementById("showResetButton").addEventListener("click", () => setAuthMode("reset"));
  document.getElementById("backToLoginFromRegister").addEventListener("click", () => setAuthMode("login"));
  document.getElementById("backToLoginFromReset").addEventListener("click", () => setAuthMode("login"));
  document.getElementById("registerForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const termsCheck = document.getElementById("registerTermsCheck");
    if (termsCheck && !termsCheck.checked) {
      termsCheck.checked = true;
      const wrap = termsCheck.closest(".auth-consent");
      if (wrap) {
        wrap.classList.remove("is-nudged");
        void wrap.offsetWidth;
        wrap.classList.add("is-nudged");
        setTimeout(() => wrap.classList.remove("is-nudged"), 700);
      }
      try {
        navigator.vibrate?.(10);
      } catch {
        // haptics are optional
      }
      setTimeout(() => form.requestSubmit(), 560);
      return;
    }
    const errorNode = document.getElementById("registerError");
    setFormError(errorNode, null);
    const password = document.getElementById("registerPassword").value;
    const confirm = document.getElementById("registerPasswordConfirm").value;
    if (password !== confirm) {
      errorNode.textContent = "Passwords do not match.";
      return;
    }
    const problem = passwordProblem(password);
    if (problem) {
      errorNode.textContent = problem;
      return;
    }
    const button = event.currentTarget.querySelector("button[type='submit']");
    setButtonBusy(button, true, "Creating account…");
    try {
      const session = await api.post("/api/auth/register", {
        inviteCode: document.getElementById("registerInviteCode").value,
        username: document.getElementById("registerUsername").value,
        password,
        acceptTerms: true,
        client: clientMetadata()
      });
      setCsrfToken(session.csrfToken);
      currentUser = session.user;
      localStorage.setItem("lastUsername", document.getElementById("registerUsername").value.trim());
      const addedBiometric = await showBiometricSignup();
      const fullSession = await api.get("/api/session");
      enterApp({ ...fullSession, user: session.user });
      toast(addedBiometric ? "Crew account created with biometric sign-in." : "Crew account created.");
    } catch (error) {
      setFormError(errorNode, error);
    } finally {
      setButtonBusy(button, false);
    }
  });
  document.getElementById("resetForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorNode = document.getElementById("resetError");
    setFormError(errorNode, null);
    const password = document.getElementById("resetPassword").value;
    const confirm = document.getElementById("resetPasswordConfirm").value;
    if (password !== confirm) {
      errorNode.textContent = "Passwords do not match.";
      return;
    }
    const problem = passwordProblem(password);
    if (problem) {
      errorNode.textContent = problem;
      return;
    }
    const form = event.currentTarget;
    const button = form.querySelector("button[type='submit']");
    setButtonBusy(button, true, "Updating…");
    try {
      await api.post("/api/auth/reset-password", {
        username: document.getElementById("resetUsername").value,
        resetCode: document.getElementById("resetCode").value,
        newPassword: password
      });
      form.reset();
      resetRequirements();
      showResetSuccess();
    } catch (error) {
      setFormError(errorNode, error);
    } finally {
      setButtonBusy(button, false);
    }
  });
  const requestReset = document.getElementById("requestResetCode");
  if (requestReset) {
    requestReset.addEventListener("click", async () => {
      const status = document.getElementById("requestResetStatus");
      const errorNode = document.getElementById("resetError");
      setFormError(errorNode, null);
      if (status) status.textContent = "";
      const staffNumber = document.getElementById("resetUsername").value.trim();
      if (!/^\d{6}$/.test(staffNumber)) {
        errorNode.textContent = "Enter your six-digit staff number first.";
        return;
      }
      setButtonBusy(requestReset, true, "Sending…");
      try {
        await api.post("/api/auth/request-reset", { staffNumber });
        if (status) {
          status.textContent =
            "If this staff number is registered, a code is on its way to your Emirates email. It expires in 30 minutes.";
        }
        toast("Check your Emirates email for the code.");
      } catch (error) {
        setFormError(errorNode, error);
      } finally {
        setButtonBusy(requestReset, false);
      }
    });
  }
  document.getElementById("resetPassword")?.addEventListener("input", resetRequirements);
  resetRequirements();
  document.getElementById("registerPassword")?.addEventListener("input", registerRequirements);
  registerRequirements();
  document.getElementById("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorNode = document.getElementById("loginError");
    setFormError(errorNode, null);
    cancelBiometricPrompt();
    const button = event.currentTarget.querySelector("button[type='submit']");
    setButtonBusy(button, true, "Signing in…");
    try {
      const username = document.getElementById("loginUsername").value.trim();
      const session = await api.login(
        username,
        document.getElementById("loginPassword").value,
        clientMetadata()
      );
      setCsrfToken(session.csrfToken);
      currentUser = session.user;
      localStorage.setItem("lastUsername", username);
      const fullSession = await api.get("/api/session");
      enterApp({ ...fullSession, user: session.user });
    } catch (error) {
      setFormError(errorNode, error);
    } finally {
      setButtonBusy(button, false);
    }
  });
}

function enterApp(session) {
  window.__swapUser = session.user;
  setInboxUser(session.user);
  document.getElementById("loginShell").hidden = true;
  document.getElementById("loginFocusNotice").hidden = true;
  document.getElementById("appShell").hidden = false;
  document.getElementById("headerActions").hidden = false;
  const footerNotice = document.getElementById("footerMarketNotice");
  if (footerNotice) footerNotice.hidden = false;
  document.body.classList.remove("nav-bottom");
  initOnboarding({ user: session.user });
  initBilling(session);
  if (!billingRefreshBound) {
    billingRefreshBound = true;
    const refreshBilling = () => {
      if (document.visibilityState === "hidden") return;
      api
        .get("/api/session")
        .then((next) => {
          if (next?.billing) applyBillingState(next.billing);
        })
        .catch(() => {});
    };
    window.addEventListener("focus", refreshBilling);
    document.addEventListener("visibilitychange", refreshBilling);
  }
  // The session already carries the roster status, so the freeze card renders
  // with the shell. Fall back to a tiny request for login responses.
  const freezeBanner = document.getElementById("freezeBanner");
  if (freezeBanner && session.freeze) {
    renderFreezeCard(freezeBanner, session.freeze, { preview: false });
  } else {
    void api
      .get("/api/freeze")
      .then((data) => {
        if (freezeBanner) renderFreezeCard(freezeBanner, data.freeze, { preview: false });
      })
      .catch(() => {});
  }
  const navBar = document.querySelector(".tabs");
  if (navBar && window.gsap) window.gsap.set(navBar, { clearProps: "transform,opacity" });
  window.__measureTabsFlow?.();
  setTimeout(() => window.__measureTabsFlow?.(), 250);
  document.getElementById("userChip").textContent = userChipLabel(session.user, session.account);
  for (const adminTab of document.querySelectorAll(".tab.admin-only")) {
    adminTab.hidden = session.user.role !== "admin";
  }
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.onclick = () => setView(tab.dataset.view);
  });
  updateTabIndicator(true);
  setTimeout(() => updateTabIndicator(true), 320);
  const staffNumber = session.account?.staffNumber || session.user?.staffNumber;
  if (!hasValidStaffNumber(staffNumber)) {
    showStaffNumberGate();
    return;
  }
  hideStaffNumberGate();
  startPolling();
  if (!modulesInitialized) {
    initMarket();
    initRoster();
    initReferral();
    initChains();
    if (session.user.role === "admin") {
      initReview();
      initReferralTree();
      initStats();
      initAccounts();
      initSettings();
      initConnection();
      initAirlabs();
      initSectionAccordions("#view-review > .admin-block, #view-airlabs > .admin-block");
    }
    modulesInitialized = true;
  }
  setReferralAccount(session.account || null);
  const requested = location.hash.replace(/^#/, "");
  const initial = allowedViews().has(requested) ? requested : "market";
  setView(initial);
  if (new URLSearchParams(location.search).get("focus") === "telegram") {
    focusTelegramCard();
    const cleanUrl = new URL(location.href);
    cleanUrl.searchParams.delete("focus");
    history.replaceState(
      null,
      "",
      `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash || "#settings"}`
    );
  }
  connectEvents();
  window.__swapFeatures = session.features || {};
}

function showLogin() {
  setInboxUser(null);
  hideStaffNumberGate();
  document.querySelectorAll(".modal-backdrop").forEach((node) => {
    node.hidden = true;
  });
  document.getElementById("appShell").hidden = true;
  document.getElementById("headerActions").hidden = true;
  document.getElementById("loginShell").hidden = false;
  const footerNotice = document.getElementById("footerMarketNotice");
  if (footerNotice) footerNotice.hidden = true;
  document.body.classList.remove("nav-bottom");
  setAuthMode("login");
  const focusNotice = document.getElementById("loginFocusNotice");
  if (focusNotice) {
    focusNotice.hidden =
      new URLSearchParams(location.search).get("focus") !== "telegram";
  }
  trackView("login");
  closeEvents();
}

function hasValidStaffNumber(value) {
  return /^\d{6}$/.test(String(value || ""));
}

function bindStaffNumberInputs() {
  for (const id of ["registerUsername", "profileStaffNumber", "gateStaffNumber"]) {
    const input = document.getElementById(id);
    if (!input) continue;
    input.addEventListener("input", () => {
      const digits = input.value.replace(/\D/g, "").slice(0, 6);
      if (input.value !== digits) input.value = digits;
    });
  }
}

function bindStaffGate() {
  if (staffGateBound) return;
  staffGateBound = true;
  const form = document.getElementById("staffNumberGateForm");
  const input = document.getElementById("gateStaffNumber");
  const errorNode = document.getElementById("gateStaffNumberError");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    setFormError(errorNode, null);
    const staffNumber = input.value.trim();
    if (!hasValidStaffNumber(staffNumber)) {
      errorNode.textContent = "Enter exactly six digits.";
      input.focus();
      return;
    }
    const button = form.querySelector("button[type='submit']");
    button.disabled = true;
    try {
      await api.put("/api/auth/profile", { staffNumber });
      window.location.reload();
    } catch (error) {
      setFormError(errorNode, error);
      button.disabled = false;
      input.focus();
    }
  });
  document.getElementById("gateSignOut").addEventListener("click", logout);
}

function showStaffNumberGate() {
  const modal = document.getElementById("staffNumberGate");
  const input = document.getElementById("gateStaffNumber");
  const errorNode = document.getElementById("gateStaffNumberError");
  setFormError(errorNode, null);
  input.value = "";
  modal.hidden = false;
  setTimeout(() => input.focus(), 60);
}

function hideStaffNumberGate() {
  const modal = document.getElementById("staffNumberGate");
  if (modal) modal.hidden = true;
}

function trackView(view) {
  try {
    fetch("/api/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ view }),
      keepalive: true,
      credentials: "same-origin"
    }).catch(() => {});
  } catch {
    // Traffic counting must never block navigation.
  }
}

function setView(view) {
  if (!allowedViews().has(view)) view = "market";
  const previousView = currentView;
  const changed = currentView !== view;
  currentView = view;
  if (previousView === "chains" && view !== "chains") resetChains();
  for (const section of document.querySelectorAll(".view")) section.hidden = true;
  const target = document.getElementById(`view-${view}`);
  if (target) {
    target.hidden = false;
    animateView(target);
  }
  for (const tab of document.querySelectorAll(".tab")) {
    if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  updateTabIndicator();
  const settingsButton = document.getElementById("settingsButton");
  if (settingsButton) {
    settingsButton.setAttribute("aria-pressed", view === "settings" ? "true" : "false");
  }
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  if (changed) window.scrollTo(0, 0);
  trackView(view);
  VIEW_LOADERS[view]?.();
}

let pollingTimer = null;
let pollingRefreshBound = false;

function startPolling() {
  if (!pollingTimer) {
    pollingTimer = setInterval(() => {
      if (!currentUser || document.hidden) return;
      VIEW_LOADERS[currentView]?.();
    }, 8000);
  }
  if (!pollingRefreshBound) {
    pollingRefreshBound = true;
    const refreshVisibleView = () => {
      if (!currentUser || document.hidden) return;
      scheduleRefresh(0);
    };
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshVisibleView();
    });
    window.addEventListener("focus", refreshVisibleView);
    window.addEventListener("online", refreshVisibleView);
  }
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
    if (data.type === "notification") handleNotificationEvent();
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
  await detachPushForLogout();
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
  void detachPushForLogout();
  closeEvents();
  setCsrfToken(null);
  showLogin();
  toast("Session expired. Sign in again.", "error");
  const errorNode = document.getElementById("loginError");
  if (errorNode) errorNode.textContent = "Session expired. Sign in again.";
  const header = document.getElementById("userChip");
  if (header) header.textContent = "";
}

