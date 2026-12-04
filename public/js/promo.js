const STORAGE_KEY = "layoverloopPromoDismissedAt";
const DISMISS_DAYS = 7;

export function initLayoverLoopPromo() {
  const promo = document.getElementById("layoverloopPromo");
  const dismiss = document.getElementById("layoverloopDismiss");
  if (!promo || !dismiss) return;
  const dismissedAt = Number(localStorage.getItem(STORAGE_KEY) || 0);
  if (dismissedAt && Date.now() - dismissedAt < DISMISS_DAYS * 86_400_000) {
    promo.hidden = true;
    return;
  }
  dismiss.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
    promo.hidden = true;
  });
}
