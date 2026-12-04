import { el } from "./ui.js";
import { prefersReducedMotion } from "./motion.js";

let overlay = null;
let active = null;

export function setButtonBusy(button, busy, label = "Working…") {
  if (!button) return;
  if (busy) {
    if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent.trim();
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    const spinner = el("span", { class: "button-spinner", attrs: { "aria-hidden": "true" } });
    button.replaceChildren(spinner, document.createTextNode(label));
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    const idle = button.dataset.idleLabel;
    delete button.dataset.idleLabel;
    if (idle) button.textContent = idle;
  }
}

function ensureOverlay() {
  if (overlay) return overlay;
  const ring = el("div", { class: "busy-ring" });
  ring.innerHTML = `
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <defs>
        <linearGradient id="busyGradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="var(--brand-3)"/>
          <stop offset="100%" stop-color="var(--gold)"/>
        </linearGradient>
      </defs>
      <circle class="busy-track" cx="60" cy="60" r="50"/>
      <circle class="busy-value" cx="60" cy="60" r="50"/>
    </svg>
    <span class="busy-percent">0%</span>
    <span class="busy-check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg></span>
    <span class="busy-alert" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v5"/><path d="M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg></span>
  `;
  const eyebrow = el("p", { class: "eyebrow", text: "Working" });
  const title = el("h3", { attrs: { id: "busyTitle" } });
  const message = el("p", { class: "busy-message", attrs: { "aria-live": "polite" } });
  const detail = el("p", { class: "fine-print busy-detail" });
  const dismiss = el("button", {
    class: "button ghost small",
    type: "button",
    text: "Continue in background",
    attrs: { id: "busyDismiss" }
  });
  dismiss.hidden = true;
  const card = el(
    "section",
    {
      class: "busy-card",
      attrs: {
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "busyTitle",
        "aria-busy": "true",
        tabindex: "-1"
      }
    },
    ring,
    el("div", { class: "busy-copy" }, eyebrow, title, message, detail),
    el("div", { class: "busy-actions" }, dismiss)
  );
  const backdrop = el("div", { class: "busy-backdrop", attrs: { id: "busyOverlay" } }, card);
  backdrop.hidden = true;
  document.body.appendChild(backdrop);
  overlay = { backdrop, card, ring, eyebrow, title, message, detail, dismiss };
  dismiss.addEventListener("click", () => {
    if (!active) return;
    const controller = active;
    if (controller.mode === "error") {
      controller.close();
      return;
    }
    controller.close();
    controller.onDismiss?.();
  });
  return overlay;
}

export function openBusy({
  title = "Working…",
  message = "",
  detail = "",
  progress = 0,
  indeterminate = false,
  dismissible = false,
  onDismiss = null
} = {}) {
  const nodes = ensureOverlay();
  const returnFocus = document.activeElement;
  let closed = false;
  const controller = {
    mode: "working",
    isClosed: () => closed,
    onDismiss,
    update(patch = {}) {
      if (closed) return;
      if (patch.title !== undefined) nodes.title.textContent = patch.title;
      if (patch.message !== undefined) nodes.message.textContent = patch.message;
      if (patch.detail !== undefined) nodes.detail.textContent = patch.detail;
      if (patch.progress !== undefined) {
        const value = Math.max(0, Math.min(100, Number(patch.progress) || 0));
        nodes.ring.style.setProperty("--progress", String(value));
        nodes.ring.querySelector(".busy-percent").textContent = `${Math.round(value)}%`;
      }
      if (patch.indeterminate !== undefined) {
        nodes.ring.classList.toggle("is-indeterminate", Boolean(patch.indeterminate));
        nodes.ring.querySelector(".busy-percent").hidden = Boolean(patch.indeterminate);
      }
      if (patch.dismissible !== undefined) {
        nodes.dismiss.hidden = !patch.dismissible;
        if (patch.dismissible) {
          nodes.dismiss.textContent = "Continue in background";
          nodes.dismiss.focus();
        }
      }
    },
    finish(patch = {}) {
      if (closed) return;
      controller.mode = "success";
      nodes.card.classList.remove("is-error", "is-indeterminate-card");
      nodes.card.classList.add("is-success");
      nodes.eyebrow.textContent = "Done";
      nodes.ring.classList.remove("is-indeterminate");
      nodes.ring.querySelector(".busy-percent").hidden = true;
      nodes.dismiss.hidden = true;
      nodes.title.textContent = patch.title || "Ready";
      nodes.message.textContent = patch.message || "";
      nodes.detail.textContent = patch.detail || "";
      nodes.ring.style.setProperty("--progress", "100");
      if (patch.autoClose !== false) {
        setTimeout(() => controller.close(), 1100);
      }
    },
    fail(patch = {}) {
      if (closed) return;
      controller.mode = "error";
      nodes.card.classList.remove("is-success");
      nodes.card.classList.add("is-error");
      nodes.eyebrow.textContent = "Needs attention";
      nodes.ring.classList.remove("is-indeterminate");
      nodes.ring.querySelector(".busy-percent").hidden = true;
      nodes.title.textContent = patch.title || "Something went wrong";
      nodes.message.textContent = patch.message || "Please try again.";
      nodes.detail.textContent = patch.detail || "";
      nodes.dismiss.hidden = false;
      nodes.dismiss.textContent = "Close";
      nodes.dismiss.focus();
    },
    close() {
      if (closed) return;
      closed = true;
      nodes.backdrop.hidden = true;
      nodes.card.classList.remove("is-success", "is-error");
      nodes.ring.classList.remove("is-indeterminate");
      nodes.ring.style.setProperty("--progress", "0");
      nodes.ring.querySelector(".busy-percent").hidden = false;
      nodes.ring.querySelector(".busy-percent").textContent = "0%";
      nodes.dismiss.hidden = true;
      nodes.dismiss.textContent = "Continue in background";
      active = null;
      if (returnFocus && typeof returnFocus.focus === "function") {
        try {
          returnFocus.focus();
        } catch {
          // The trigger may be gone.
        }
      }
    }
  };
  active = controller;
  nodes.card.classList.remove("is-success", "is-error");
  nodes.eyebrow.textContent = "Working";
  nodes.title.textContent = title;
  nodes.message.textContent = message;
  nodes.detail.textContent = detail;
  nodes.ring.classList.toggle("is-indeterminate", Boolean(indeterminate));
  nodes.ring.querySelector(".busy-percent").hidden = Boolean(indeterminate);
  nodes.ring.querySelector(".busy-percent").textContent = `${Math.round(progress)}%`;
  nodes.ring.style.setProperty("--progress", String(progress));
  nodes.dismiss.hidden = !dismissible;
  nodes.dismiss.textContent = "Continue in background";
  nodes.backdrop.hidden = false;
  nodes.card.classList.remove("is-error");
  if (dismissible) nodes.dismiss.focus();
  else nodes.card.focus();
  if (window.gsap && !prefersReducedMotion()) {
    window.gsap.fromTo(
      nodes.backdrop,
      { opacity: 0 },
      { opacity: 1, duration: 0.22, ease: "power2.out", clearProps: "opacity" }
    );
    window.gsap.fromTo(
      nodes.card,
      { opacity: 0, y: 16, scale: 0.96 },
      {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: 0.36,
        ease: "power3.out",
        clearProps: "opacity,transform"
      }
    );
  }
  return controller;
}
