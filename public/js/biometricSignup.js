import { addBiometric, biometricLabel, biometricsSupported } from "./webauthn.js";
import { setButtonBusy } from "./busy.js";
import { el, errorText, toast } from "./ui.js";

const FINGERPRINT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/></svg>`;
const CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>`;

export function showBiometricSignup() {
  if (!biometricsSupported()) return Promise.resolve(false);
  return new Promise((resolve) => {
    const label = biometricLabel();
    const backdrop = el("div", { class: "modal-backdrop biometric-backdrop" });
    const icon = el("div", { class: "biometric-signup-icon" });
    icon.innerHTML = FINGERPRINT;
    const eyebrow = el("p", { class: "eyebrow", text: "One more step" });
    const title = el("h2", {
      attrs: { id: "biometricSignupTitle" },
      text: "Protect your account"
    });
    const copy = el("p", {
      class: "muted",
      text: `Add ${label} now so you can sign in with your staff number and one tap next time.`
    });
    const note = el("p", {
      class: "fine-print",
      text: "You can add or remove it later in Settings."
    });
    const error = el("p", { class: "form-error", attrs: { role: "alert" } });
    const actions = el("div", { class: "action-row biometric-actions" });
    const add = el("button", { class: "button primary", type: "button" }, `Add ${label}`);
    const skip = el("button", { class: "button ghost", type: "button" }, "Skip for now");
    actions.append(add, skip);
    const card = el(
      "section",
      {
        class: "modal-card biometric-signup",
        attrs: {
          role: "dialog",
          "aria-modal": "true",
          "aria-labelledby": "biometricSignupTitle"
        }
      },
      icon,
      eyebrow,
      title,
      copy,
      note,
      actions,
      error
    );
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    const onKey = (event) => {
      if (event.key === "Escape") close(false);
    };
    const close = (result) => {
      backdrop.remove();
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };
    document.addEventListener("keydown", onKey);

    add.addEventListener("click", async () => {
      error.textContent = "";
      setButtonBusy(add, true, "Waiting for biometrics…");
      try {
        await addBiometric();
        toast("Biometric sign-in added.");
        card.classList.add("is-success");
        icon.innerHTML = CHECK;
        eyebrow.textContent = "Ready";
        title.textContent = "Biometric sign-in added";
        copy.textContent = "Enter your staff number at sign-in, then use the passkey saved here.";
        note.textContent = "";
        actions.hidden = true;
        setTimeout(() => close(true), 800);
      } catch (err) {
        error.textContent = errorText(err);
        setButtonBusy(add, false);
      }
    });
    skip.addEventListener("click", () => close(false));
    setTimeout(() => add.focus(), 60);
  });
}
