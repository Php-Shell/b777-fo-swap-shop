const STORAGE_KEY = "layoverloopPromoDismissedAt";
const DISMISS_DAYS = 7;
const LAYOVERLOOP_APP_ID = "com.pwa.layoverloop.app";

async function layoverloopIsInstalled() {
  if (typeof navigator.getInstalledRelatedApps !== "function") return false;
  try {
    const apps = await navigator.getInstalledRelatedApps();
    return (apps || []).some(
      (app) => app && app.id === LAYOVERLOOP_APP_ID
    );
  } catch {
    return false;
  }
}

export function initLayoverLoopPromo() {
  const promo = document.getElementById("layoverloopPromo");
  const dismiss = document.getElementById("layoverloopDismiss");
  if (!promo || !dismiss) return;
  const dismissedAt = Number(localStorage.getItem(STORAGE_KEY) || 0);
  if (dismissedAt && Date.now() - dismissedAt < DISMISS_DAYS * 86_400_000) {
    promo.hidden = true;
    return;
  }
  void layoverloopIsInstalled().then((installed) => {
    if (installed) promo.hidden = true;
  });
  dismiss.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
    promo.hidden = true;
  });
}
