// Liquid-glass pointer light: moves the specular highlight with the cursor on
// the main glass surfaces. Purely cosmetic and degrades to the static sheen
// when JS/pointer events are unavailable or reduced motion is requested.
(function () {
  "use strict";
  try {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  } catch (error) {
    // ignore
  }
  const selector =
    ".offer-card, .upload-card, .login-card, .modal-card, .billing-card, .market-paywall-card";
  let frame = 0;
  let pending = null;

  function apply() {
    frame = 0;
    if (!pending) return;
    const { card, x, y } = pending;
    pending = null;
    const rect = card.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    card.style.setProperty("--lg-light-x", `${(((x - rect.left) / rect.width) * 100).toFixed(1)}%`);
    card.style.setProperty("--lg-light-y", `${(((y - rect.top) / rect.height) * 100).toFixed(1)}%`);
  }

  document.addEventListener(
    "pointermove",
    (event) => {
      const card = event.target && event.target.closest ? event.target.closest(selector) : null;
      if (!card) return;
      pending = { card, x: event.clientX, y: event.clientY };
      if (!frame) frame = requestAnimationFrame(apply);
    },
    { passive: true }
  );

  document.addEventListener(
    "pointerout",
    (event) => {
      const card = event.target && event.target.closest ? event.target.closest(selector) : null;
      if (!card) return;
      if (event.relatedTarget && card.contains(event.relatedTarget)) return;
      card.style.removeProperty("--lg-light-x");
      card.style.removeProperty("--lg-light-y");
    },
    { passive: true }
  );
})();
