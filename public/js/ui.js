import { prefersReducedMotion } from "./motion.js";

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "value" || key === "checked" || key === "disabled" || key === "required" || key === "selected") {
      node[key] = value;
    } else if (key === "attrs") {
      for (const [attribute, attributeValue] of Object.entries(value)) {
        if (attributeValue !== false && attributeValue !== null && attributeValue !== undefined) {
          node.setAttribute(attribute, String(attributeValue));
        }
      }
    } else {
      node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function userChipLabel(user, account) {
  const staffNumber =
    account?.staffNumber ||
    user?.staffNumber ||
    (user?.username && /^\d{6}$/.test(String(user.username)) ? String(user.username) : "");
  const raw = String(user?.displayName || "").trim();
  const hasName = Boolean(raw) && !/^\d{6}$/.test(raw);
  const label = hasName ? raw : staffNumber || raw || "Crew";
  return user?.role === "admin" ? `${label} · admin` : label;
}

export function toast(message, type = "info", timeout = 4200) {
  const stack = document.getElementById("toastStack");
  if (!stack) return;
  const node = el("div", { class: `toast ${type === "error" ? "error" : ""}`, text: message });
  stack.appendChild(node);
  if (window.gsap && !prefersReducedMotion()) {
    window.gsap.fromTo(
      node,
      { opacity: 0, y: 10, scale: 0.98 },
      { opacity: 1, y: 0, scale: 1, duration: 0.3, ease: "power2.out" }
    );
  }
  setTimeout(() => {
    if (window.gsap && !prefersReducedMotion()) {
      window.gsap.to(node, {
        opacity: 0,
        y: 8,
        duration: 0.2,
        ease: "power2.in",
        onComplete: () => node.remove()
      });
    } else {
      node.remove();
    }
  }, timeout);
}

const ERROR_MESSAGES = {
  network_error: "Network error. Please try again.",
  backend_not_configured: "Service is not configured yet.",
  backend_url_invalid: "Service address is invalid.",
  backend_url_must_use_https: "Service address must use HTTPS.",
  backend_unreachable: "Can't reach the server right now. Try again.",
  authentication_required: "Please sign in again.",
  admin_required: "Admin access is required.",
  membership_required: "An active membership is required for this.",
  owner_required: "This private roster belongs to another user.",
  duty_not_found: "That duty card no longer exists. Refresh the roster.",
  authorization_required: "Complete the authorization and member-notice acknowledgements first.",
  personal_roster_owner_only: "Private rosters are visible only to their owner.",
  duty_already_has_offer: "This duty already has an offer in review.",
  source_not_retryable: "Only failed sources can be retried.",
  source_already_has_offers: "This source already produced offers; delete it instead of retrying.",
  unknown_duty_requires_correction: "Correct the unknown duty category and fields before publishing.",
  duty_details_required: "A flight offer needs at least a duty code or ordered route before publishing.",
  authorization_and_member_notice_required: "Both authorization and member notice are required.",
  whatsapp_connector_disabled: "WhatsApp ingestion is disabled in this deployment.",
  whatsapp_dependency_missing: "The optional WhatsApp connector is not installed in this image.",
  no_qr_available: "No current QR is available. Start the connector and wait for a fresh QR.",
  qr_expired: "The QR expired. Start again for a fresh code.",
  group_id_required: "Select an eligible group.",
  group_not_in_eligible_matches: "That group was not in the eligible matching set.",
  confirmed_date_range_required: "Confirm a full start and end date before publishing.",
  confirm_year_before_publishing: "The year was inferred. Confirm it before publishing.",
  resolve_staff_id_conflict_first: "Resolve the conflicting staff IDs before publishing.",
  offer_not_awaiting_review: "This offer is no longer awaiting review.",
  duty_too_soon_for_market: "This duty starts too soon to publish on the Market. Fix the dates first.",
  duty_offer_active: "This leg is live on the Market. Withdraw its offer first.",
  capacity: "Upload a smaller file.",
  file_too_large: "The image is larger than the configured limit.",
  invalid_file_signature: "The file signature is not a supported JPEG, PNG, or WebP image.",
  invalid_image: "The image could not be decoded.",
  image_pixel_limit: "The decoded pixel count exceeds the limit.",
  invalid_route: "Enter ordered 3-letter airport codes, e.g. GIG-EZE-GIG.",
  invalid_duty_code: "Duty codes must be 2–4 digits and are kept as text.",
  duty_code_must_be_a_string: "Duty codes must be submitted as text so leading zeroes survive.",
  invalid_start_date: "Use a valid start date.",
  invalid_end_date: "Use a valid end date.",
  date_range_reversed: "The end date is before the start date.",
  watch_route_invalid: "Use a short route code such as FRA.",
  watch_dates_invalid: "Use DD/MM/YYYY dates.",
  watch_dates_reversed: "The start date is after the end date.",
  roster_month_invalid: "Choose the current or next month for this roster.",
  past_roster_read_only: "Past month rosters are view-only.",
  watch_route_or_dates_required: "Add a route, a date, safety pilot, or compensation.",
  watch_limit_reached: "You can keep up to 25 watches. Remove one to add another.",
  watch_not_found: "That watch was already removed.",
  staff_id_must_be_exactly_six_digits: "A staff ID must be exactly six standalone digits.",
  caption_too_long: "The caption is too long.",
  no_editable_fields: "No editable fields were provided.",
  media_deleted: "The source image has passed retention and was removed.",
  media_unavailable: "The media is unavailable.",
  too_many_attempts: "Too many attempts. Wait a minute and try again.",
  http_502: "The server is restarting. Please retry in a moment.",
  http_503: "The server is temporarily unavailable. Please retry in a moment.",
  http_504: "The server took too long to respond. Please retry.",
  too_many_login_attempts: "Too many attempts. Wait a minute and try again.",
  missing_credentials: "Enter your username and password.",
  invalid_invite_code: "That invitation code is not valid.",
  invite_expired: "That invitation code has expired.",
  invite_exhausted: "That invitation code has already been used up.",
  invite_revoked: "That invitation code was revoked.",
  username_taken: "That username is already taken.",
  invalid_username: "Usernames must be exactly six digits (your staff number).",
  staff_number_taken: "That staff number is already linked to another account.",
  staff_number_required: "Add a six-digit staff number to continue.",
  invalid_staff_number: "Staff numbers must be exactly six digits.",
  invite_staff_number_mismatch: "This invitation is for a different staff number.",
  staff_number_or_email_required: "Enter a six-digit staff number or a valid email address.",
  duplicate_account_detected: "An account already exists for this device or network. Contact an admin if this is a mistake.",
  terms_required: "Please accept the Terms of Use and Privacy Policy to continue.",
  offer_has_no_editable_duty: "This offer has no editable duty.",
  invalid_display_name: "Enter a display name up to 80 characters.",
  password_too_short: "Use a password with at least 8 characters.",
  password_needs_letter_and_number: "Use at least one letter and one number in your password.",
  password_too_long: "That password is too long.",
  invalid_current_password: "Your current password is incorrect.",
  invalid_setting_value: "That setting value is outside the allowed range.",
  invalid_settings: "The settings payload is invalid.",
  invalid_invite_uses: "Invitation uses must be between 1 and 20.",
  invalid_invite_expiry: "Invitation expiry must be between 1 and 90 days.",
  invite_not_found: "Invitation not found.",
  user_not_found: "Account not found.",
  user_inactive: "That account is inactive.",
  invalid_reset_code: "That reset code is invalid or expired.",
  reset_email_unavailable: "This account has no six-digit staff number for an Emirates email.",
  reset_email_failed: "The reset email could not be sent. Try again or share the code privately.",
  invalid_credentials: "Incorrect username or password.",
  biometric_not_registered:
    "No biometric sign-in is saved for this staff number on this device. Sign in with your password, then add biometrics in Settings on this device.",
  biometric_wrong_origin:
    "Your biometric was saved for a different site address. Sign in with your password, remove it, and add it again on this address.",
  biometric_no_passkey:
    "No passkey was offered for this device. Enter your staff number and try again, or sign in with your password. If you cancelled the prompt, tap again.",
  biometric_cancelled: "Biometric sign-in was cancelled. Try again or use your password.",
  biometric_failed: "Biometric sign-in failed. Try again or use your password.",
  biometric_no_user_verification:
    "Set up a screen lock, fingerprint, or face unlock on this device before using biometric sign-in.",
  webauthn_not_supported: "This browser does not support biometric sign-in. Use your password.",
  webauthn_challenge_expired: "The sign-in request expired. Try again.",
  webauthn_verification_failed: "Biometric verification failed. Try again or use your password.",
  webauthn_credential_exists: "This device is already registered for biometric sign-in.",
  webauthn_origin_not_allowed:
    "Biometric sign-in is saved for a different site address. Open https://crewsouk.app and try again.",
  invalid_push_subscription: "This browser could not register for notifications. Try again.",
  push_not_subscribed: "No browser notification is set up on this device. Turn it on in Settings first.",
  credential_not_found: "That biometric credential no longer exists. Refresh and try again."
};

export function errorText(error) {
  if (!error) return "Something went wrong.";
  return ERROR_MESSAGES[error.code] || error.message || "Something went wrong.";
}

export function setFormError(node, error) {
  if (!node) return;
  if (error?.code === "duplicate_account_detected") {
    node.innerHTML =
      'An account already exists for this device or network. <a href="mailto:contact@crewsouk.app?subject=CrewSouk%20account%20help">Contact an admin</a> if this is a mistake.';
    return;
  }
  node.textContent = error ? errorText(error) : "";
}

export function formatDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "Date needs confirmation";
  const date = new Date(`${iso}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  }).format(date);
}

export function formatShortDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "Date needs confirmation";
  const date = new Date(`${iso}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  }).format(date);
}

export function formatDateRange(start, end) {
  if (!start) return "Date needs confirmation";
  if (!end || end === start) return formatDate(start);
  return `${formatShortDate(start)} – ${formatDate(end)}`;
}

export function formatWantedDates(dates) {
  if (!Array.isArray(dates) || !dates.length) return "";
  return dates
    .map((range) => {
      if (range.start && /^\d{4}-\d{2}-\d{2}$/.test(range.start)) {
        return formatDateRange(range.start, range.end);
      }
      if (range.startDate) {
        const start = range.startDate;
        const end = range.endDate || start;
        const startText = `${start.day} ${monthName(start.month)}${start.year ? ` ${start.year}` : " (year not stated)"}`;
        if (end.day !== start.day || end.month !== start.month) {
          return `${startText} – ${end.day} ${monthName(end.month)}`;
        }
        return startText;
      }
      return "";
    })
    .filter(Boolean)
    .join("; ");
}

function monthName(month) {
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][
    Math.max(0, Math.min(11, Number(month) - 1))
  ];
}

export function relativeTime(iso) {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const seconds = Math.round((Date.now() - then) / 1000);
  if (seconds < 45) return "just now";
  if (seconds < 90) return "1 min ago";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

export function formatDateTime(iso) {
  if (!iso) return "Not set";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "Not set";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

export function badge(text, kind = "neutral") {
  return el("span", { class: `badge ${kind}`, text });
}

export function matchBadge(match) {
  const verdict = match?.verdict;
  if (verdict === "fit") return badge("Perfect day-for-day match", "fit");
  if (verdict === "conflict") return badge("Conflict", "conflict");
  if (match?.hasRoster) return null;
  return badge("Possible — upload or check your roster", "possible");
}

export function overlayBox(container, image, bbox, sourceWidth, sourceHeight) {
  if (!bbox || !sourceWidth || !sourceHeight) return;
  const box = el("div", { class: "bbox-highlight", attrs: { "aria-hidden": "true" } });
  box.style.left = `${Math.max(0, (bbox.x / sourceWidth) * 100)}%`;
  box.style.top = `${Math.max(0, (bbox.y / sourceHeight) * 100)}%`;
  box.style.width = `${Math.min(100, (bbox.width / sourceWidth) * 100)}%`;
  box.style.height = `${Math.min(100, (bbox.height / sourceHeight) * 100)}%`;
  container.appendChild(box);
}

export function drawCrop(image, canvas, bbox, sourceWidth, sourceHeight) {
  const draw = () => {
    const naturalWidth = image.naturalWidth || sourceWidth;
    const naturalHeight = image.naturalHeight || sourceHeight;
    if (!naturalWidth || !naturalHeight) return;
    const scaleX = naturalWidth / (sourceWidth || naturalWidth);
    const scaleY = naturalHeight / (sourceHeight || naturalHeight);
    let sx = 0;
    let sy = 0;
    let sw = naturalWidth;
    let sh = naturalHeight;
    if (bbox && bbox.width > 0 && bbox.height > 0) {
      const padding = Math.max(12, bbox.height * 0.7);
      sx = Math.max(0, (bbox.x - padding) * scaleX);
      sy = Math.max(0, (bbox.y - padding) * scaleY);
      const right = Math.min(naturalWidth, (bbox.x + bbox.width + padding) * scaleX);
      const bottom = Math.min(naturalHeight, (bbox.y + bbox.height + padding) * scaleY);
      sw = Math.max(1, right - sx);
      sh = Math.max(1, bottom - sy);
    }
    const maxWidth = 720;
    const maxHeight = 480;
    const ratio = Math.min(maxWidth / sw, maxHeight / sh, 1.7);
    canvas.width = Math.max(1, Math.round(sw * ratio));
    canvas.height = Math.max(1, Math.round(sh * ratio));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  };
  if (image.complete && image.naturalWidth) draw();
  else image.addEventListener("load", draw, { once: true });
}

export function selectOptions(options, selected) {
  return options.map((option) =>
    el(
      "option",
      {
        value: option.value,
        selected: String(selected || "") === String(option.value)
      },
      option.label
    )
  );
}

export function confirmAction(message) {
  return window.confirm(message);
}
