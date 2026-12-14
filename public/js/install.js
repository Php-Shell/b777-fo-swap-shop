const DISMISS_KEY = "installBannerDismissedAt";
const DISMISS_DAYS = 14;

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

function isIos() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

function wasDismissed() {
  try {
    const stored = localStorage.getItem(DISMISS_KEY);
    if (stored === "installed") return true;
    const value = Number(stored || 0);
    return value && Date.now() - value < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

export function initInstallBanner() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((registration) => registration.update())
      .catch(() => {});
  }
  if (isStandalone()) return;
  const banner = document.getElementById("installBanner");
  const installButton = document.getElementById("installAppButton");
  const dismissButton = document.getElementById("dismissInstallBanner");
  const message = document.getElementById("installBannerMessage");
  if (!banner || !installButton || !dismissButton || !message) return;

  const hide = () => {
    banner.hidden = true;
  };
  const showChromium = () => {
    if (isStandalone() || wasDismissed()) return;
    message.textContent = "Open it full-screen from your home screen.";
    installButton.hidden = false;
    dismissButton.textContent = "Not now";
    banner.hidden = false;
  };
  const showIos = () => {
    if (isStandalone() || wasDismissed()) return;
    message.textContent = "Tap Share, then Add to Home Screen.";
    installButton.hidden = true;
    dismissButton.textContent = "Got it";
    banner.hidden = false;
  };

  window.addEventListener("install-prompt-ready", showChromium);
  if (window.__deferredInstallPrompt) showChromium();
  if (isIos()) setTimeout(showIos, 1600);

  installButton.addEventListener("click", async () => {
    const prompt = window.__deferredInstallPrompt;
    if (!prompt) return;
    installButton.disabled = true;
    try {
      prompt.prompt();
      const choice = await prompt.userChoice;
      window.__deferredInstallPrompt = null;
      if (choice?.outcome === "accepted") {
        try {
          localStorage.setItem(DISMISS_KEY, "installed");
        } catch {
          // ignore
        }
        hide();
      }
    } finally {
      installButton.disabled = false;
    }
  });
  dismissButton.addEventListener("click", () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    hide();
  });
  window.addEventListener("appinstalled", () => {
    window.__deferredInstallPrompt = null;
    try {
      localStorage.setItem(DISMISS_KEY, "installed");
    } catch {
      // ignore
    }
    hide();
  });
}
